import { isInputObject } from "../lib/input-guards.mjs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  matchesCatalogClassificationEvidence,
  validateCatalogClassificationOverlay,
} from "../lib/classification/overlay.mjs";
import {
  openAtlasCoreDatabase,
  readCatalogSnapshot,
  transaction,
  readClassificationOverlay,
  readClassificationRun,
  readClassificationRunItems,
  readDocument,
  replaceClassificationOverlay,
} from "../lib/storage/atlas-storage.mjs";
import {
  catalogClassificationRunLock,
  exec,
  lockCatalogPublication,
} from "../lib/storage/atlas-postgres.mjs";
import { validateCatalogTaxonomy } from "../lib/catalog-taxonomy.mjs";
import {
  catalogArtifactFingerprint,
  validatePromotionReview,
} from "./evaluate-catalog-classifications.mjs";

function evaluationFingerprint(value) {
  const base = { ...value };
  delete base.evaluationReportFingerprint;

  return catalogArtifactFingerprint(base);
}

function compareIdentities(a, b) {
  return a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name);
}

export function buildReviewedClassificationOverlay({
  taxonomy,
  classifications,
  evaluation,
  review,
} = {}) {
  const reviewedTaxonomy = validateCatalogTaxonomy(taxonomy);

  if (!Array.isArray(classifications)) throw new Error("Reviewed classifications must be an array");
  const approved = validatePromotionReview(review);

  if (
    approved.taxonomyVersion !== reviewedTaxonomy.version ||
    evaluation?.taxonomyVersion !== reviewedTaxonomy.version
  ) {
    throw new Error("Promotion taxonomy version does not match reviewed taxonomy");
  }

  const runFingerprint = catalogArtifactFingerprint(classifications);

  if (
    evaluation?.classificationRunFingerprint !== runFingerprint ||
    approved.classificationRunFingerprint !== runFingerprint
  ) {
    throw new Error("Promotion classification run fingerprint mismatch");
  }

  const computedEvaluationFingerprint = evaluationFingerprint(evaluation ?? {});

  if (
    evaluation?.evaluationReportFingerprint !== computedEvaluationFingerprint ||
    approved.evaluationReportFingerprint !== computedEvaluationFingerprint
  ) {
    throw new Error("Promotion evaluation report fingerprint mismatch");
  }

  const items = classifications
    .flatMap((item) => {
      if (!item || !isInputObject(item) || item.pendingDecision) {
        throw new Error("Promotion cannot include pending or invalid classification items");
      }

      if (
        !item.canonical ||
        !Object.hasOwn(item.canonical, "primary") ||
        !Array.isArray(item.canonical.path) ||
        (item.canonical.labels !== undefined && !Array.isArray(item.canonical.labels))
      ) {
        throw new Error("Promotion requires an explicit canonical outcome");
      }

      if (item.taxonomyVersion !== reviewedTaxonomy.version) {
        throw new Error(`Promotion item taxonomy mismatch for ${item?.namespace}/${item?.name}`);
      }

      if (item.kind === "icon" && item.canonical.primary !== null) {
        throw new Error("Standalone icons have no semantic labels; rebuild the classification run");
      }

      if (item.method === "source-backed") {
        if (
          item.canonical.primary !== null ||
          item.canonical.path.length ||
          item.canonical.labels?.length ||
          item.editorialReview !== undefined ||
          item.sourceGroups !== undefined
        ) {
          throw new Error("A source-only item cannot carry an approved classification");
        }

        return [];
      }

      return (() => {
        const result = {};
        result.namespace = item.namespace;
        result.name = item.name;
        result.kind = item.kind;
        result.canonical = {
          primary: item.canonical?.primary ?? null,
          path: [...(item.canonical?.path ?? [])],
        };

        if (item.canonical.labels !== undefined)
          result.canonical.labels = [...item.canonical.labels];

        result.inputFingerprint = item.inputFingerprint;

        if (item.editorialReview !== undefined) result.editorialReview = item.editorialReview;

        if (Array.isArray(item.sourceGroups) && item.sourceGroups.length)
          Object.assign(result, { sourceGroups: [...item.sourceGroups] });

        return result;
      })();
    })
    .sort(compareIdentities);

  const overlay = {
    schema: "registry-atlas.catalog-classification-overlay.v1",
    taxonomyVersion: reviewedTaxonomy.version,
    taxonomyFingerprint: catalogArtifactFingerprint(reviewedTaxonomy),
    classificationRunFingerprint: runFingerprint,
    evaluationReportFingerprint: computedEvaluationFingerprint,
    approvedBy: approved.reviewer,
    approvedAt: approved.approvedAt,
    items,
  };

  return validateCatalogClassificationOverlay(overlay, reviewedTaxonomy);
}

export function parsePromotionArgs(argv) {
  const options = {
    runId: null,
    evaluationDocument: "catalog-classification-evaluation",
    reviewDocument: "catalog-promotion-review",
    reviewFile: null,
  };

  const seen = new Set();

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];

    if (
      !["--run-id", "--evaluation-document", "--review-document", "--review-file"].includes(flag)
    ) {
      throw new Error(`Unknown argument: ${flag}`);
    }

    if (seen.has(flag)) throw new Error(`Repeated argument: ${flag}`);
    seen.add(flag);

    const value = argv[++index];

    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${flag}`);

    if (flag === "--run-id") options.runId = value;
    else if (flag === "--evaluation-document") options.evaluationDocument = value;
    else if (flag === "--review-file") options.reviewFile = value;
    else options.reviewDocument = value;
  }

  if (!options.runId) throw new Error("Missing required --run-id");

  if (options.reviewFile && seen.has("--review-document")) {
    throw new Error("Use one promotion review source");
  }

  return options;
}

function validateCompleteRun(run, catalog, taxonomy, classifications) {
  const namespaces = Object.entries(catalog.registries);

  if (
    run.failed !== 0 ||
    run.completed !== namespaces.length ||
    run.totalRegistries !== namespaces.length
  ) {
    throw new Error("Classification run is incomplete");
  }

  if (
    run.taxonomyFingerprint !== catalogArtifactFingerprint(taxonomy) ||
    run.catalogFingerprint !== catalogArtifactFingerprint(catalog)
  ) {
    throw new Error("Classification run is stale");
  }

  const remaining = new Map(
    classifications.map((item) => [JSON.stringify([item.namespace, item.name]), item]),
  );

  for (const [namespace, items] of namespaces) {
    for (const raw of items) {
      const key = JSON.stringify([namespace, raw.name]);
      const item = remaining.get(key);

      if (!item) throw new Error("Classification run is incomplete: " + key);

      if (!matchesCatalogClassificationEvidence(namespace, raw, item)) {
        throw new Error("Classification item is stale: " + key);
      }

      remaining.delete(key);
    }
  }

  if (remaining.size) throw new Error("Classification run has unexpected items");
}

export async function main(
  argv = process.argv.slice(2),
  cwd = process.cwd(),
  providedDatabase = null,
) {
  const options = parsePromotionArgs(argv);

  const reviewFile = options.reviewFile
    ? validatePromotionReview(JSON.parse(await readFile(resolve(cwd, options.reviewFile), "utf8")))
    : null;

  const database = providedDatabase ?? openAtlasCoreDatabase(cwd);

  try {
    return await transaction(database, async (tx) => {
      await lockCatalogPublication(tx, { wait: false });
      await exec(tx, "LOCK TABLE atlas.atlas_documents IN SHARE ROW EXCLUSIVE MODE NOWAIT");

      const [runLock] = await exec(
        tx,
        "SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked",
        [catalogClassificationRunLock(tx, options.runId)],
      );

      if (!runLock.locked)
        throw new Error(`Classification run already in progress: ${options.runId}`);

      const taxonomyValue = await readDocument(tx, "catalog-taxonomy");

      if (!taxonomyValue) throw new Error("Catalog taxonomy is missing from the Atlas database");
      const taxonomy = validateCatalogTaxonomy(taxonomyValue);
      const run = await readClassificationRun(tx, options.runId);

      if (!run || run.status !== "completed") {
        throw new Error(`Classification run is not complete: ${options.runId}`);
      }

      const classifications = await readClassificationRunItems(tx, options.runId);
      validateCompleteRun(run, await readCatalogSnapshot(tx), taxonomy, classifications);
      const evaluation = await readDocument(tx, options.evaluationDocument);
      const review = reviewFile ?? (await readDocument(tx, options.reviewDocument));

      if (!evaluation)
        throw new Error(`Evaluation document is missing: ${options.evaluationDocument}`);

      if (!review)
        throw new Error(`Promotion review document is missing: ${options.reviewDocument}`);

      if (evaluation.beamRunId !== options.runId) {
        throw new Error("Evaluation document belongs to a different classification run");
      }

      const overlay = buildReviewedClassificationOverlay({
        taxonomy,
        classifications,
        evaluation,
        review,
      });

      if (run.baseOverlayFingerprint !== undefined) {
        const prior = await readClassificationOverlay(tx);
        const current = catalogArtifactFingerprint(prior);

        if (
          prior &&
          catalogArtifactFingerprint({
            ...prior,
            items: [...prior.items].sort(compareIdentities),
          }) === catalogArtifactFingerprint(overlay)
        )
          return overlay;

        if (current !== run.baseOverlayFingerprint)
          throw new Error("Classification run is stale: the approved overlay changed");
      }

      await replaceClassificationOverlay(tx, overlay);

      return overlay;
    });
  } finally {
    if (!providedDatabase) await database.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((error) => {
      console.error(String(error?.message ?? error));
      process.exitCode = 1;
    });
}
