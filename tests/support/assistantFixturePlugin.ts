import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import type {
  AssistantTurnRequest,
  AssistantUpdate,
} from "../../src/registry-explorer/core/assistant/assistantContracts";

const route = "/api/ask-atlas/";

const resultId = "fixture-dotnet";

const publisher = "LogoForge";

const demoUrl = "https://logoforge.dev/";

async function readTurn(request: IncomingMessage): Promise<AssistantTurnRequest> {
  request.setEncoding("utf8");
  let body = "";

  for await (const chunk of request) body += String(chunk);

  return JSON.parse(body);
}

function initialResult(turn: AssistantTurnRequest): AssistantUpdate {
  return {
    kind: "result",
    turnId: turn.turnId,
    sequence: 1,
    resultRevision: turn.resultRevision + 1,
    result: {
      selectionId: resultId,
      candidate: {
        kind: "atlas",
        id: "@logoforge:dotnet",
        generation: turn.catalogGeneration,
        namespace: "@logoforge",
        slug: "dotnet",
        routePath: "/@logoforge/components/dotnet",
        title: ".NET logo",
        description: "LogoForge’s .NET mark is available in the Atlas catalog.",
        publisherUrl: demoUrl,
        metadata: { name: "dotnet", type: "registry:ui" },
      },
      evidence: [],
      screenshots: [],
    },
  };
}

function publish(response: ServerResponse, event: AssistantUpdate): void {
  response.write(JSON.stringify(event) + "\n");
}

function streamFindings(response: ServerResponse, turnId: string, sequence: number): void {
  publish(response, {
    kind: "evidence",
    turnId,
    sequence,
    selectionId: resultId,
    evidence: {
      sourceUrl: demoUrl,
      sourceType: "publisher-docs",
      observedAt: "2026-12-10T12:00:00Z",
      requirement: "Keyboard navigation",
      excerpt: "Publisher notes contain <em>literal markup</em>.",
      status: "unverified",
    },
  });

  for (const [offset, artifactId] of ["fixture-mobile", "unavailable"].entries()) {
    publish(response, {
      kind: "screenshot",
      turnId,
      sequence: sequence + offset + 1,
      selectionId: resultId,
      screenshot: {
        artifactId,
        sourceUrl: demoUrl,
        viewport: { width: 390, height: 844 },
        state: offset === 0 ? "Publisher demo" : "Expanded details",
        capturedAt: "2026-12-10T12:00:00Z",
      },
    });
  }

  publish(response, {
    kind: "progress",
    turnId,
    sequence: sequence + 3,
    publisher,
    status: "complete",
    message: "Publisher inspection finished.",
  });
  publish(response, { kind: "terminal", turnId, sequence: sequence + 4, status: "complete" });
  response.end();
}

async function streamFixture(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const turn = await readTurn(request);

  response.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
  publish(response, {
    kind: "text",
    turnId: turn.turnId,
    sequence: 0,
    text: "I found an Atlas result.",
  });
  publish(response, initialResult(turn));
  publish(response, {
    kind: "progress",
    turnId: turn.turnId,
    sequence: 2,
    publisher,
    status: "running",
    message: "Checking publisher evidence.",
  });
  let sequence = 3;
  const benchmark = turn.message.toLowerCase().includes("benchmark");
  const hold = turn.message.toLowerCase().includes("hold") && turn.resultRevision === 0;

  const updates = benchmark
    ? setInterval(() => {
        publish(response, {
          kind: "progress",
          turnId: turn.turnId,
          sequence,
          publisher,
          status: "running",
          message: "Checking publisher evidence " + sequence + "…",
        });
        sequence += 1;
      }, 80)
    : undefined;

  const finish = setTimeout(
    () => streamFindings(response, turn.turnId, sequence),
    benchmark || hold ? 35_000 : 250,
  );

  response.once("close", () => {
    clearTimeout(finish);
    clearInterval(updates);
  });
}

async function handleFixtureRoute(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (request.method === "POST" && request.url === route + "turn") {
    await streamFixture(request, response);

    return;
  }

  if (request.method === "GET" && request.url === route + "artifacts/fixture-mobile") {
    const image = await readFile(resolve("tests/fixtures/preview-test-pattern.webp"));

    response.writeHead(200, { "Content-Type": "image/webp", "Cache-Control": "no-store" });
    response.end(image);

    return;
  }

  response.writeHead(404).end();
}

export function assistantFixturePlugin(): Plugin {
  function middleware(request: IncomingMessage, response: ServerResponse, next: () => void): void {
    if (!request.url?.startsWith(route)) {
      next();

      return;
    }

    void handleFixtureRoute(request, response).catch(() => {
      if (response.headersSent) response.destroy();
      else response.writeHead(400).end();
    });
  }

  return {
    name: "ask-atlas-fixture",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
