import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  openAtlasCoreDatabase,
  readCatalogSnapshot,
  readDocument,
} from "../lib/storage/atlas-storage.mjs";
import {
  buildSemanticCandidateIndex,
  proposeSemanticLabels,
  selectSemanticReviewItems,
} from "../lib/classification/semantic-candidates.mjs";
import { classifyRegistryCatalog } from "./classify-registry-catalog.mjs";
import {
  catalogArtifactFingerprint,
  evaluateCatalogClassifications,
} from "./evaluate-catalog-classifications.mjs";

const key = (namespace, name) => JSON.stringify([namespace, name]);

async function loadDetails(db, sample) {
  const identities = sample.map((row) => ({ namespace: row.namespace, name: row.item.name }));

  const records = await db.unsafe(
    "SELECT d.namespace,d.name,d.payload_json FROM atlas.atlas_item_details d JOIN jsonb_to_recordset($1::text::jsonb) AS s(namespace text,name text) USING(namespace,name)",
    [JSON.stringify(identities)],
  );

  return new Map(
    records.map((row) => [key(row.namespace, row.name), JSON.parse(row.payload_json)]),
  );
}

function reviewEvidence(detail) {
  if (!detail) return null;

  return {
    title: detail.title ?? null,
    description: detail.description ?? null,
    files: Array.isArray(detail.files)
      ? detail.files.map((file) => ({ path: file.path, type: file.type, content: file.content }))
      : [],
  };
}

async function deterministicBaseline(gold, taxonomy) {
  const items = [];

  for (const row of gold.records) {
    const result = await classifyRegistryCatalog({
      namespace: row.registry,
      items: [
        {
          ...row.item,
          categories: row.sourceHints?.categories,
          sourceGroups: row.sourceHints?.verifiedGroups,
        },
      ],
      taxonomy,
      deterministicOnly: true,
    });

    items.push(...result.items);
  }

  return evaluateCatalogClassifications({ gold, beamItems: items });
}

async function collect(db, previous) {
  const taxonomy = await readDocument(db, "catalog-taxonomy");
  const gold = await readDocument(db, "catalog-gold-set");
  const catalog = await readCatalogSnapshot(db);
  const kindOverrides = (await readDocument(db, "catalog-kind-overrides")) ?? {};
  const index = buildSemanticCandidateIndex(taxonomy);

  const sample = selectSemanticReviewItems(catalog.registries, {
    knownRegistries: gold.records.map((row) => row.registry),
    kindOverrides,
  });

  const details = await loadDetails(db, sample);
  const records = [];
  const review = [];

  for (const row of sample) {
    const identity = key(row.namespace, row.item.name);
    const item = catalog.registries[row.namespace].find((entry) => entry.name === row.item.name);
    const detail = details.get(identity);
    const detailFingerprint = detail ? catalogArtifactFingerprint(detail) : null;
    records.push(
      proposeSemanticLabels({
        namespace: row.namespace,
        item: { ...item, detailFingerprint },
        index,
        previous: previous.get(identity),
      }),
    );
    review.push({ ...row, detailFingerprint, sourceDetails: reviewEvidence(detail) });
  }

  return {
    taxonomy,
    sampleFingerprint: catalogArtifactFingerprint(review),
    records,
    review,
    baseline: await deterministicBaseline(gold, taxonomy),
    catalogCount: Object.values(catalog.registries).reduce(
      (total, items) => total + items.length,
      0,
    ),
  };
}

async function main() {
  const output = process.argv[2] ?? "reports/semantic-classification/v1";
  const previousPath = process.argv[3];

  const previousRecords = previousPath
    ? JSON.parse(await readFile(previousPath, "utf8")).records
    : [];

  const previous = new Map(previousRecords.map((row) => [key(row.namespace, row.name), row]));
  const db = openAtlasCoreDatabase(process.cwd(), { readOnly: true });
  let result;

  try {
    result = await db.begin("isolation level repeatable read read only", (tx) =>
      collect(tx, previous),
    );
  } finally {
    await db.close();
  }

  await mkdir(dirname(output), { recursive: true });
  await mkdir(output);

  const write = (name, data) =>
    writeFile(join(output, name), JSON.stringify(data, null, 2) + "\n", { flag: "wx" });

  for (const split of ["development", "holdout"]) {
    await write("review-" + split + ".json", {
      taxonomy: result.taxonomy,
      sampleFingerprint: result.sampleFingerprint,
      records: result.review.filter((row) => row.split === split),
    });
  }

  await write("candidates.json", {
    sampleFingerprint: result.sampleFingerprint,
    records: result.records,
  });
  await write("legacy-baseline.json", result.baseline);

  const summary = {
    output,
    catalogCount: result.catalogCount,
    sample: result.review.length,
    development: result.review.filter((row) => row.split === "development").length,
    holdout: result.review.filter((row) => row.split === "holdout").length,
    withStoredDetails: result.review.filter((row) => row.sourceDetails !== null).length,
    withSourceCode: result.review.filter((row) =>
      row.sourceDetails?.files.some((file) => file.content),
    ).length,
    candidates: result.records.filter((row) => row.status === "needs-review").length,
    abstained: result.records.filter((row) => row.status === "abstained").length,
    reused: result.records.filter((row) => previous.get(key(row.namespace, row.name)) === row)
      .length,
    baseline: result.baseline.metrics.semantic,
    exactPrimary: result.baseline.metrics.exactPrimary,
  };

  await write("summary.json", summary);
  console.log(JSON.stringify(summary, null, 2));
}

await main();
