import { z } from "zod";
import type { AssistantTurnRequest, AssistantUpdate } from "../core/assistant/assistantContracts";

const identifier = z.string().regex(/^[\w-][\w.-]{0,127}$/);

const evidence = z.object({
  sourceUrl: z.string(),
  sourceType: z.enum([
    "catalog",
    "publisher-docs",
    "publisher-demo",
    "registry-interface",
    "third-party",
  ]),
  observedAt: z.string(),
  excerpt: z.string(),
  requirement: z.string(),
  status: z.enum(["supported", "contradicted", "unverified"]),
});

const screenshot = z.object({
  artifactId: identifier,
  sourceUrl: z.string(),
  viewport: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }),
  state: z.string(),
  capturedAt: z.string(),
});

const candidate = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("atlas"),
    id: z.string().min(1),
    generation: z.string().regex(/^[a-f0-9]{64}$/),
    namespace: z.string(),
    slug: z.string(),
    routePath: z.string(),
    title: z.string(),
    description: z.string().optional(),
    publisherUrl: z.string(),
  }),
  z.object({
    kind: z.literal("web"),
    publisherUrl: z.string(),
    title: z.string(),
    sourceUrl: z.string(),
  }),
]);

const result = z.object({
  selectionId: z.string().min(1).max(256),
  candidate,
  evidence: z.array(evidence),
  screenshots: z.array(screenshot),
});

const envelope = { turnId: identifier, sequence: z.number().int().nonnegative() };

const revision = z.number().int().nonnegative();

const update = z.discriminatedUnion("kind", [
  z.object({ ...envelope, kind: z.literal("text"), text: z.string() }),
  z.object({ ...envelope, kind: z.literal("result"), resultRevision: revision, result }),
  z.object({
    ...envelope,
    kind: z.literal("evidence"),
    selectionId: z.string().min(1).max(256),
    evidence,
  }),
  z.object({
    ...envelope,
    kind: z.literal("screenshot"),
    selectionId: z.string().min(1).max(256),
    screenshot,
  }),
  z.object({
    ...envelope,
    kind: z.literal("progress"),
    publisher: z.string(),
    status: z.enum(["queued", "running", "complete", "unavailable", "cancelled"]),
    message: z.string(),
  }),
  z.object({
    ...envelope,
    kind: z.literal("action"),
    action: z.union([
      z.object({
        kind: z.enum(["open", "add-to-setup"]),
        selectionId: z.string().min(1).max(256),
        resultRevision: revision,
      }),
      z.object({ kind: z.literal("browse"), browsePath: z.string() }),
    ]),
  }),
  z.object({
    ...envelope,
    kind: z.literal("terminal"),
    status: z.enum(["complete", "cancelled", "timeout", "budget-exhausted", "failed"]),
    message: z.string().optional(),
  }),
]);

export type AssistantCard = z.infer<typeof result>;

export type AssistantEvent = z.infer<typeof update> & { kind: AssistantUpdate["kind"] };

const maxLineLength = 512 * 1024;

const maxStreamBytes = 4 * 1024 * 1024;

const maxUpdates = 512;

function decodeUpdate(line: string): AssistantEvent {
  if (line.length > maxLineLength) throw new Error("Assistant update exceeds the stream limit");

  return update.parse(JSON.parse(line));
}

function streamBudget(): TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>> {
  let size = 0;

  return new TransformStream({
    transform(chunk, controller) {
      size += chunk.byteLength;

      if (size > maxStreamBytes) throw new Error("Assistant stream exceeds the byte limit");

      controller.enqueue(chunk);
    },
  });
}

async function* readNdjson(body: ReadableStream<Uint8Array<ArrayBuffer>>): AsyncGenerator<string> {
  const reader = body
    .pipeThrough(streamBudget())
    .pipeThrough(new TextDecoderStream("utf-8", { fatal: true }))
    .getReader();

  let pending = "";

  try {
    let chunk = await reader.read();

    while (!chunk.done) {
      const lines = (pending + chunk.value).split("\n");

      pending = lines.pop() ?? "";
      yield* lines;

      if (pending.length > maxLineLength)
        throw new Error("Assistant update exceeds the stream limit");
      chunk = await reader.read();
    }

    yield pending;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function* streamAssistantTurn(
  endpoint: URL,
  request: AssistantTurnRequest,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): AsyncGenerator<AssistantEvent> {
  const response = await fetchImpl(endpoint, {
    method: "POST",
    credentials: "include",
    redirect: "error",
    headers: { Accept: "application/x-ndjson", "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });

  if (!response.ok || !response.body) throw new Error("Assistant service is unavailable");

  if (!/^application\/x-ndjson(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
    await response.body.cancel();

    throw new Error("Assistant response is not a stream");
  }

  let updates = 0;

  for await (const line of readNdjson(response.body)) {
    if (!line.trim()) continue;

    updates += 1;

    if (updates > maxUpdates) throw new Error("Assistant stream exceeds the update limit");

    yield decodeUpdate(line);
  }
}

const maxScreenshotBytes = 8 * 1024 * 1024;

async function readImage(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  contentType: string,
): Promise<Blob> {
  const reader = body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let loadedBytes = 0;

  try {
    let chunk = await reader.read();

    while (!chunk.done) {
      loadedBytes += chunk.value.byteLength;

      if (loadedBytes > maxScreenshotBytes) throw new Error("Screenshot exceeds the size limit");

      chunks.push(new Uint8Array(chunk.value));
      chunk = await reader.read();
    }

    return new Blob(chunks, { type: contentType });
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function readAssistantScreenshot(
  endpoint: URL,
  artifactId: string,
  signal: AbortSignal,
): Promise<string> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);

  const response = await fetch(new URL("artifacts/" + encodeURIComponent(artifactId), endpoint), {
    credentials: "include",
    redirect: "error",
    signal: deadline,
  });

  const contentType = response.headers.get("content-type")?.split(";")[0];

  if (
    !response.ok ||
    !response.body ||
    !contentType ||
    !/^image\/(png|jpeg|webp|avif)$/.test(contentType)
  ) {
    await response.body?.cancel();
    throw new Error("Screenshot unavailable");
  }

  return URL.createObjectURL(await readImage(response.body, contentType));
}
