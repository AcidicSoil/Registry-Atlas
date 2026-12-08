import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { scoreSemanticMembership } from "../../scripts/lib/systemone/semantic-membership.mjs";

const options = [
  {
    id: "forms",
    label: "Forms",
    what: "Data entry forms",
    notFor: ["Navigation"],
    examples: ["Contact form"],
  },
  { id: "navigation", label: "Navigation", what: "Navigation controls", notFor: [], examples: [] },
];

const evidence = {
  name: "form-nav",
  description: "A form with navigation tabs",
  categories: ["Forms"],
};

async function withServer(handler, run) {
  const server = createServer(async (req, res) => {
    const chunks = [];

    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const result = handler(body);
    res.writeHead(result.status ?? 200, { "content-type": "application/json" });
    res.end(JSON.stringify(result.body));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    await run("http://127.0.0.1:" + server.address().port + "/v1/systemone");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe("independent taxonomy membership", () => {
  it("preserves multiple positives, negatives, and uncalibrated scores", async () => {
    let request;

    await withServer(
      (body) => {
        request = body;

        return {
          body: {
            model: "test-v1",
            answers: {
              evidence: { type: "noul", noul: 0.9 },
              forms: { type: "noul", noul: 0.92 },
              navigation: { type: "noul", noul: 0.85 },
            },
          },
        };
      },
      async (endpoint) => {
        const result = await scoreSemanticMembership({
          evidence,
          options,
          endpoint,
          model: "test-v1",
        });

        expect(request.state.item).toEqual(evidence);
        expect(Object.values(request.questions).every((q) => q.type === "noul")).toBe(true);
        expect(request.questions.forms.instructions).toContain("Forms");
        expect(request.questions.forms.criteria).toEqual({
          true: "Data entry forms Contact form",
          false: "The described functionality does not include Forms. Navigation",
        });
        expect(request.questions.evidence.criteria.true).toContain("functionality");

        expect(result).toMatchObject({
          model: "test-v1",
          evidenceProbability: 0.9,
          scores: { forms: 0.92, navigation: 0.85 },
          status: "needs-review",
        });
        expect(result.canonical).toBeUndefined();
      },
    );
  });

  it("rejects incomplete and malformed answers instead of treating them as negatives", async () => {
    await withServer(
      () => ({
        body: {
          model: "test-v1",
          answers: {
            evidence: { type: "noul", noul: 0.9 },
            forms: { type: "noul", noul: -1 },
          },
        },
      }),
      async (endpoint) => {
        await expect(
          scoreSemanticMembership({ evidence, options, endpoint, model: "test-v1" }),
        ).rejects.toThrow(/invalid|missing/i);
      },
    );
  });

  it("surfaces service errors and rejects external endpoints", async () => {
    await withServer(
      () => ({ status: 409, body: { error: "model_not_ready" } }),
      async (endpoint) => {
        await expect(scoreSemanticMembership({ evidence, options, endpoint })).rejects.toThrow(
          /409/,
        );
      },
    );
    await expect(
      scoreSemanticMembership({ evidence, options, endpoint: "https://example.org/v1/systemone" }),
    ).rejects.toThrow(/local/);
  });
});
