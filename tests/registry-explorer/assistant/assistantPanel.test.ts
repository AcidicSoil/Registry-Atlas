import { describe, expect, it } from "vitest";
import { assistantResultHref } from "#app/registry-explorer/ui/assistant/assistantCard";
import {
  applyAssistantEvent,
  beginAssistantTurn,
  finishAssistantTurn,
} from "#app/registry-explorer/ui/assistant/assistantTurn";
import {
  streamAssistantTurn,
  type AssistantCard,
  type AssistantEvent,
} from "#app/registry-explorer/data/assistantClient";
import type { AssistantTurnRequest } from "#app/registry-explorer/core/assistant/assistantContracts";

const generation = "a".repeat(64);

const evidence = {
  sourceUrl: "https://example.com/demo",
  sourceType: "publisher-demo",
  observedAt: "2026-12-10T12:00:00Z",
  excerpt: "<strong>Literal markup</strong>",
  requirement: "Keyboard navigation",
  status: "unverified",
} satisfies AssistantCard["evidence"][number];

const candidate = {
  kind: "atlas",
  id: "@fixture:nested/card",
  generation,
  namespace: "@fixture",
  slug: "nested/card",
  routePath: "/@fixture/components/nested/card",
  title: "Example card",
  publisherUrl: "https://example.com/",
} satisfies AssistantCard["candidate"];

function result(sequence: number, selectionId = "first", resultRevision = 1): AssistantEvent {
  return {
    kind: "result",
    turnId: "turn",
    sequence,
    resultRevision,
    result: { selectionId, candidate, evidence: [], screenshots: [] },
  };
}

const request: AssistantTurnRequest = {
  turnId: "turn",
  conversationId: "conversation",
  catalogGeneration: generation,
  resultRevision: 0,
  message: "Find a card",
  route: { kind: "components" },
  limits: { maxToolCalls: 4, maxPublisherJobs: 2, maxDurationMs: 4000 },
};

describe("assistant turn state", () => {
  it("keeps card order and identity as updates arrive, and rejects stale events", () => {
    const turn = beginAssistantTurn("turn", "Find a card", 0);

    expect(applyAssistantEvent(turn, result(1))).toBe(true);
    expect(applyAssistantEvent(turn, result(2, "second", 2))).toBe(true);
    expect(
      applyAssistantEvent(turn, {
        kind: "evidence",
        sequence: 3,
        turnId: "turn",
        selectionId: "first",
        evidence,
      }),
    ).toBe(true);
    expect(applyAssistantEvent(turn, result(2))).toBe(false);
    expect(applyAssistantEvent(turn, { ...result(4), turnId: "previous" })).toBe(false);
    expect(applyAssistantEvent(turn, result(4))).toBe(false);
    expect(applyAssistantEvent(turn, result(5, "first", 3))).toBe(true);
    expect(
      applyAssistantEvent(turn, {
        kind: "result",
        turnId: "turn",
        sequence: 6,
        resultRevision: 4,
        result: {
          selectionId: "first",
          candidate: { ...candidate, slug: "different" },
          evidence: [],
          screenshots: [],
        },
      }),
    ).toBe(false);
    expect([...turn.cards.keys()]).toEqual(["first", "second"]);
    expect(turn.cards.get("first")?.candidate).toEqual(candidate);
    expect(turn.cards.get("first")?.evidence).toEqual([evidence]);
    expect(turn.resultRevision).toBe(3);
  });

  it("retains available cards when stopped, interrupted, and retried", () => {
    const first = beginAssistantTurn("turn", "Find a card", 0);

    applyAssistantEvent(first, result(1));
    applyAssistantEvent(first, {
      kind: "progress",
      turnId: "turn",
      sequence: 2,
      publisher: "Fixture",
      status: "running",
      message: "Checking the publisher",
    });
    finishAssistantTurn(first, "cancelled");

    expect(first.publishers.get("Fixture")?.status).toBe("cancelled");

    const retry = beginAssistantTurn("retry", first.message, first.resultRevision, first.cards);

    expect(applyAssistantEvent(retry, result(2))).toBe(false);
    expect(applyAssistantEvent(first, result(2))).toBe(false);
    expect(retry.cards.get("first")?.candidate).toEqual(candidate);

    finishAssistantTurn(retry, "interrupted");

    expect(
      applyAssistantEvent(retry, {
        kind: "terminal",
        sequence: 5,
        turnId: "retry",
        status: "complete",
      }),
    ).toBe(false);
    expect(retry.status).toBe("interrupted");
    expect([...retry.cards.keys()]).toEqual(["first"]);
  });

  it.each(["complete", "cancelled", "timeout", "budget-exhausted", "failed"])(
    "reports the %s terminal event and rejects later updates",
    (status) => {
      const turn = beginAssistantTurn("turn", "Find a card", 0);

      applyAssistantEvent(turn, {
        kind: "terminal",
        sequence: 1,
        turnId: "turn",
        // SAFETY: The parameterized cases enumerate the terminal status contract.
        status: status as Extract<AssistantEvent, { kind: "terminal" }>["status"],
        message: "Terminal detail",
      });

      expect(turn.status).toBe(status);
      expect(turn.statusMessage).toBe("Terminal detail");
      expect(applyAssistantEvent(turn, result(2))).toBe(false);
    },
  );
});

describe("assistant links", () => {
  it("only opens exact Atlas item routes and public HTTP(S) publisher links", () => {
    expect(assistantResultHref(candidate, generation, "/Registry-Atlas/")).toBe(
      "/Registry-Atlas/@fixture/components/nested/card",
    );
    expect(
      assistantResultHref(
        { ...candidate, routePath: "//example.com/@fixture/components/nested/card" },
        generation,
        "/",
      ),
    ).toBeNull();
    expect(assistantResultHref({ ...candidate, slug: "another" }, generation, "/")).toBeNull();
    expect(assistantResultHref(candidate, "b".repeat(64), "/")).toBeNull();

    const web = {
      kind: "web",
      title: "<b>External</b>",
      publisherUrl: "https://example.com/",
    } as const;

    expect(
      assistantResultHref({ ...web, sourceUrl: "https://example.com/docs?q=1" }, generation, "/"),
    ).toBe("https://example.com/docs?q=1");
    expect(
      assistantResultHref({ ...web, sourceUrl: "javascript:alert(1)" }, generation, "/"),
    ).toBeNull();
    expect(
      assistantResultHref({ ...web, sourceUrl: "https://user@example.com/docs" }, generation, "/"),
    ).toBeNull();
  });
});

describe("assistant streaming client", () => {
  const endpoint = new URL("https://atlas.example/api/ask-atlas/turn");
  const headers = { "Content-Type": "application/x-ndjson" };

  it("yields an early event across network chunks before the final record", async () => {
    const channel = new TransformStream<Uint8Array>();
    const writer = channel.writable.getWriter();
    const encoder = new TextEncoder();
    const signal = new AbortController().signal;

    const fetchFixture: typeof fetch = async (url, options) => {
      expect(url).toEqual(endpoint);
      expect(options).toMatchObject({ method: "POST", credentials: "include", signal });
      expect(JSON.parse(String(options?.body))).toEqual(request);

      return new Response(channel.readable, { headers });
    };

    const stream = streamAssistantTurn(endpoint, request, signal, fetchFixture);
    const early = stream.next();
    const first = JSON.stringify(result(1));

    await writer.write(encoder.encode(first.slice(0, 40)));
    await writer.write(encoder.encode(first.slice(40) + "\r\n"));
    expect((await early).value).toEqual(result(1));

    const final = stream.next();

    await writer.write(
      encoder.encode(
        JSON.stringify({ kind: "terminal", turnId: "turn", sequence: 2, status: "complete" }),
      ),
    );
    await writer.close();
    expect((await final).value).toMatchObject({ kind: "terminal", status: "complete" });
    expect((await stream.next()).done).toBe(true);
  });

  it("bounds valid events and retains the results decoded before interruption", async () => {
    const updates = Array.from({ length: 512 }, (_, index) =>
      JSON.stringify({ kind: "text", turnId: "turn", sequence: index + 2, text: "a" }),
    );

    const body = [JSON.stringify(result(1)), ...updates].join("\n");
    const fetchFixture: typeof fetch = async () => new Response(body, { headers });
    const turn = beginAssistantTurn(request.turnId, request.message, 0);

    const stream = streamAssistantTurn(
      endpoint,
      request,
      new AbortController().signal,
      fetchFixture,
    );

    async function read(): Promise<void> {
      for await (const event of stream) applyAssistantEvent(turn, event);
    }

    await expect(read()).rejects.toThrow("Assistant stream exceeds the update limit");
    finishAssistantTurn(turn, "interrupted");

    expect(turn.cards.get("first")?.candidate).toEqual(candidate);
    expect(turn.text).toHaveLength(511);
    expect(turn.status).toBe("interrupted");
  });

  it("rejects invalid events after yielding already decoded results", async () => {
    const body =
      JSON.stringify(result(1)) +
      "\n" +
      JSON.stringify({ kind: "result", turnId: "turn", sequence: 2 });

    const fetchFixture: typeof fetch = async () => new Response(body, { headers });

    const stream = streamAssistantTurn(
      endpoint,
      request,
      new AbortController().signal,
      fetchFixture,
    );

    expect((await stream.next()).value).toEqual(result(1));
    await expect(stream.next()).rejects.toThrow();
  });
});
