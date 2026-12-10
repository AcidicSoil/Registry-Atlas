const identity = (namespace, name) => JSON.stringify([namespace, name]);

const ratio = (numerator, denominator) => (denominator ? numerator / denominator : null);

function labelSet(value) {
  if (Array.isArray(value?.labels)) return new Set(value.labels);

  return new Set(value?.primary ? [value.primary] : []);
}

function indexPredictions(items) {
  const predictions = new Map();

  for (const item of items) {
    const key = identity(item.namespace, item.name);

    if (predictions.has(key)) throw new Error("Duplicate classification prediction: " + key);
    predictions.set(key, item);
  }

  return predictions;
}

function decisionStatus(actual) {
  if (!actual) return "missing";

  if (actual.pendingDecision) return "pending";

  if (actual.method === "source-backed") return "sourceOnly";

  return labelSet(actual.canonical).size ? "classified" : "abstained";
}

function labelCounts(rows) {
  let truePositive = 0;
  let falsePositive = 0;
  let falseNegative = 0;

  for (const { row, actual, status } of rows) {
    const expected = labelSet(row.expected);
    const predicted = status === "classified" ? labelSet(actual.canonical) : new Set();

    for (const label of predicted) {
      if (expected.has(label)) truePositive += 1;
      else falsePositive += 1;
    }

    for (const label of expected) {
      if (!predicted.has(label)) falseNegative += 1;
    }
  }

  return {
    truePositive,
    falsePositive,
    falseNegative,
    precision: ratio(truePositive, truePositive + falsePositive),
    recall: ratio(truePositive, truePositive + falseNegative),
    f1: ratio(2 * truePositive, 2 * truePositive + falsePositive + falseNegative),
  };
}

function pathScoreReliability(rows) {
  const samples = rows.flatMap(({ row, actual, status }) => {
    const score = actual?.systemOne?.finalPathScore;

    if (status !== "classified" || !Number.isFinite(score) || score < 0 || score > 1) return [];

    return [{ score, correct: Number(actual.canonical.primary === row.expected.primary) }];
  });

  const bins = [];

  for (let index = 0; index < 10; index += 1) {
    const members = samples.filter(({ score }) => Math.min(9, Math.floor(score * 10)) === index);

    if (!members.length) continue;
    bins.push({
      lower: index / 10,
      upper: (index + 1) / 10,
      count: members.length,
      meanScore: members.reduce((sum, sample) => sum + sample.score, 0) / members.length,
      observedAccuracy: members.reduce((sum, sample) => sum + sample.correct, 0) / members.length,
    });
  }

  return {
    count: samples.length,
    brier: ratio(
      samples.reduce((sum, { score, correct }) => sum + (score - correct) ** 2, 0),
      samples.length,
    ),
    expectedCalibrationError: ratio(
      bins.reduce(
        (sum, bin) => sum + bin.count * Math.abs(bin.meanScore - bin.observedAccuracy),
        0,
      ),
      samples.length,
    ),
    bins,
  };
}

/** Raw path scores are evaluated as scores, not asserted to be calibrated probabilities. */
export function evaluateSemanticLabels(records, items) {
  const indexed = indexPredictions(items);

  const rows = records.map((row) => {
    const actual = indexed.get(identity(row.registry, row.item.name));

    return { row, actual, status: decisionStatus(actual) };
  });

  const coverage = { total: rows.length, classified: 0, abstained: 0, pending: 0, missing: 0 };

  for (const { status } of rows) coverage[status] = (coverage[status] ?? 0) + 1;
  const explicit = rows.filter(({ row }) => Array.isArray(row.expected.labels));
  const legacy = rows.filter(({ row }) => !Array.isArray(row.expected.labels));
  // A primary-only gold record cannot establish whether extra labels are wrong.

  const legacyPrimaryRows = legacy.map(({ row, actual, status }) => ({
    row,
    status,
    actual: actual ? { canonical: { primary: actual.canonical?.primary } } : null,
  }));

  return {
    gold: { explicitMultilabel: explicit.length, legacyPrimaryOnly: legacy.length },
    coverage: { ...coverage, rate: ratio(coverage.classified, coverage.total) },
    labelMetricScope: explicit.length ? "explicit-multilabel" : "legacy-primary-only",
    labels: labelCounts(explicit.length ? explicit : legacyPrimaryRows),
    legacyPrimary: labelCounts(legacyPrimaryRows),
    pathScoreReliability: pathScoreReliability(rows),
  };
}
