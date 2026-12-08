import { describe, expect, it } from "vitest";
import { evaluateCatalogClassifications } from "../../scripts/evaluate-catalog-classifications.mjs";
import { evaluateSemanticLabels } from "../../scripts/lib/classification/semantic-metrics.mjs";

function row(name, primary, labels) {
  const expected = { primary };

  if (labels !== undefined) expected.labels = labels;

  return { registry: "@example", item: { name }, expected };
}

const prediction = (name, primary, extra = {}) => ({
  namespace: "@example",
  name,
  canonical: { primary },
  ...extra,
});

describe("semantic classification evaluation", () => {
  it("counts missing, pending, abstained and multilabel decisions separately", () => {
    const gold = [
      row("one", "a", ["a", "b"]),
      row("two", "b", ["b"]),
      row("three", "c", ["c"]),
      row("four", null, []),
      row("five", "a", ["a"]),
    ];

    const items = [
      prediction("one", "a", { canonical: { primary: "a", labels: ["a", "c"] } }),
      prediction("two", null, { pendingDecision: true }),
      prediction("four", null),
      prediction("five", "a"),
    ];

    const result = evaluateSemanticLabels(gold, items);
    expect(result.coverage).toEqual({
      total: 5,
      classified: 2,
      abstained: 1,
      pending: 1,
      missing: 1,
      rate: 0.4,
    });
    expect(result.labels).toMatchObject({
      truePositive: 2,
      falsePositive: 1,
      falseNegative: 3,
      precision: 2 / 3,
      recall: 2 / 5,
    });
    expect(result.gold).toEqual({ explicitMultilabel: 5, legacyPrimaryOnly: 0 });
  });

  it("does not invent calibration for deterministic predictions or absent scores", () => {
    const gold = [row("one", "a"), row("two", "b"), row("three", "c")];

    const items = [
      prediction("one", "a", { systemOne: { finalPathScore: 0.8 } }),
      prediction("two", "a", { systemOne: { finalPathScore: 0.8 } }),
      prediction("three", "c"),
    ];

    const result = evaluateSemanticLabels(gold, items);
    expect(result.gold).toEqual({ explicitMultilabel: 0, legacyPrimaryOnly: 3 });
    expect(result.pathScoreReliability).toMatchObject({
      count: 2,
    });
    expect(result.pathScoreReliability.brier).toBeCloseTo(0.34);
    expect(result.pathScoreReliability.expectedCalibrationError).toBeCloseTo(0.3);
    expect(result.pathScoreReliability.bins).toEqual([
      { lower: 0.8, upper: 0.9, count: 2, meanScore: 0.8, observedAccuracy: 0.5 },
    ]);
  });

  it("reports undefined precision and recall without treating them as perfect", () => {
    const result = evaluateSemanticLabels([row("one", null, [])], [prediction("one", null)]);
    expect(result.labels.precision).toBeNull();
    expect(result.labels.recall).toBeNull();
    expect(result.pathScoreReliability.brier).toBeNull();
  });

  it("rejects duplicate identities instead of hiding conflicting predictions", () => {
    expect(() =>
      evaluateSemanticLabels([row("one", "a")], [prediction("one", "a"), prediction("one", "b")]),
    ).toThrow(/duplicate/i);
  });
});

it("never rewards a pending classification as a verified abstention", () => {
  const gold = {
    version: "gold-test",
    taxonomyVersion: "v1",
    records: [
      {
        registry: "@example",
        item: { name: "unknown", kind: "component" },
        expected: { kind: "component", primary: null, path: [], labels: [] },
      },
    ],
  };

  const report = evaluateCatalogClassifications({
    gold,
    beamItems: [prediction("unknown", null, { pendingDecision: true })],
  });

  expect(report.metrics.exactPrimary.correct).toBe(0);
  expect(report.metrics.unclassified.truePositive).toBe(0);
  expect(report.metrics.semantic.coverage.pending).toBe(1);
  expect(report.metrics.semantic.gold.explicitMultilabel).toBe(1);
});
