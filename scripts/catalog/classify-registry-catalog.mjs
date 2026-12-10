import { DEFAULT_CATALOG_SYSTEMONE_ENDPOINT } from "../lib/systemone/endpoint.mjs";
import { isInputCallable, isInputObject, isInputString } from "../lib/input-guards.mjs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildCatalogClassificationState } from "../lib/classification/state.mjs";
import {
  catalogClassificationInputFingerprint,
  classifyCatalogItem,
  findDeterministicAliasClassification,
  findDeterministicKindClassification,
} from "../lib/classification/classifier.mjs";
import { validateCatalogTaxonomy } from "../lib/catalog-taxonomy.mjs";
import { catalogArtifactFingerprint } from "../lib/classification/artifact-fingerprint.mjs";
import { normalizeCatalogItemKind } from "../lib/classification/catalog-item-kind.mjs";
import { prepareEditorialDecisions } from "../lib/classification/editorial-decisions.mjs";
import {
  openAtlasCoreDatabase,
  putClassificationBatch,
  putClassificationRun,
  readCatalogSnapshot,
  readClassificationOverlay,
  readClassificationRun,
  readClassificationRunItems,
  readDocument,
  resetClassificationRun,
  transaction,
  upsertClassificationRunItems,
} from "../lib/storage/atlas-storage.mjs";
import { catalogClassificationRunLock, exec } from "../lib/storage/atlas-postgres.mjs";
import { chooseTaxonomyOption } from "../lib/systemone/taxonomy.mjs";

const SCHEMA = "registry-atlas.catalog-classification.v1";

const DEFAULT_DECISION_URL = DEFAULT_CATALOG_SYSTEMONE_ENDPOINT;

const VALUE_FLAGS = new Set([
  "--run-id",
  "--cursor",
  "--max-registries",
  "--decision-url",
  "--editorial-decisions",
]);

const BOOLEAN_FLAGS = new Set([
  "--dry-run",
  "--deterministic-only",
  "--all-batches",
  "--resume",
  "--keep-source-only",
]);

function boundedInteger(raw, flag, fallback, min, max) {
  if (raw === undefined) return fallback;
  const value = Number(raw);

  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error(`Invalid ${flag}`);

  return value;
}

export function parseCatalogClassificationArgs(argv) {
  const values = {};
  const booleans = new Set();

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];

    if (BOOLEAN_FLAGS.has(flag)) {
      if (booleans.has(flag) || Object.hasOwn(values, flag))
        throw new Error(`Repeated argument: ${flag}`);
      booleans.add(flag);
      continue;
    }

    if (!VALUE_FLAGS.has(flag)) throw new Error(`Unknown argument: ${flag}`);

    if (Object.hasOwn(values, flag) || booleans.has(flag))
      throw new Error(`Repeated argument: ${flag}`);
    const value = argv[++index];

    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${flag}`);
    values[flag] = value;
  }

  const result = (() => {
    const result = {};

    if (values["--run-id"]) Object.assign(result, { runId: values["--run-id"] });

    if (values["--cursor"]) Object.assign(result, { cursor: values["--cursor"] });

    if (values["--editorial-decisions"])
      result.editorialDecisions = values["--editorial-decisions"];
    result.maxRegistries = boundedInteger(
      values["--max-registries"],
      "--max-registries",
      20,
      1,
      10000,
    );
    result.decisionUrl = values["--decision-url"] ?? DEFAULT_DECISION_URL;
    result.dryRun = booleans.has("--dry-run");
    result.deterministicOnly = booleans.has("--deterministic-only");
    result.allBatches = booleans.has("--all-batches");
    result.resume = booleans.has("--resume");
    result.keepSourceOnly = booleans.has("--keep-source-only");

    return result;
  })();

  if (result.resume && !result.allBatches) throw new Error("--resume requires --all-batches");

  if (result.keepSourceOnly && !result.editorialDecisions) {
    throw new Error("--keep-source-only requires --editorial-decisions");
  }

  if (result.editorialDecisions && (values["--decision-url"] || result.cursor)) {
    throw new Error(
      "--editorial-decisions requires full catalog coverage and uses no decision URL",
    );
  }

  if (!result.dryRun && !result.runId) throw new Error("Missing required --run-id");

  if (result.runId && !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(result.runId)) {
    throw new Error("Classification run id is invalid");
  }

  return result;
}

function validateCatalog(value) {
  if (
    !value ||
    !isInputObject(value) ||
    Array.isArray(value) ||
    !value.registries ||
    !isInputObject(value.registries) ||
    Array.isArray(value.registries)
  ) {
    throw new Error("Catalog classification input requires a registries object");
  }

  for (const [namespace, items] of Object.entries(value.registries)) {
    if (!namespace.startsWith("@") || !Array.isArray(items)) {
      throw new Error("Catalog classification input contains an invalid registry bucket");
    }
  }

  return value;
}

function sourceHintsFor(item) {
  const hints = {};

  if (Array.isArray(item?.categories) && item.categories.length) hints.categories = item.categories;

  if (Array.isArray(item?.sourceGroups) && item.sourceGroups.length)
    hints.verifiedGroups = item.sourceGroups;

  return Object.keys(hints).length ? hints : undefined;
}

function pendingClassification(state, taxonomyVersion) {
  return {
    taxonomyVersion,
    primary: null,
    path: [],
    method: "unclassified",
    inputFingerprint: catalogClassificationInputFingerprint(state),
    pendingDecision: true,
  };
}

export async function classifyRegistryCatalog({
  namespace,
  items,
  taxonomy,
  taxonomyFingerprint,
  catalogFingerprint,
  deterministicOnly = false,
  choose,
  kindOverrides = {},
  editorialDecisions,
  keepSourceOnly = false,
  onItem,
} = {}) {
  if (!isInputString(namespace) || !namespace.startsWith("@")) {
    throw new Error("Classification namespace is invalid");
  }

  if (!Array.isArray(items)) throw new Error("Classification items must be an array");
  const generatedAt = new Date().toISOString();
  const outputItems = [];

  for (const item of items) {
    if (!item || !isInputString(item.name) || !item.name.trim()) continue;
    const editorial = editorialDecisions?.get(item.name);

    if (editorial) {
      const row = { ...editorial, taxonomyVersion: taxonomy.version, generatedAt };
      outputItems.push(row);

      if (onItem) await onItem(row);
      continue;
    }

    const kind = normalizeCatalogItemKind(item, namespace, kindOverrides);

    const state = buildCatalogClassificationState(
      (() => {
        const result = {};
        result.namespace = namespace;
        result.item = (() => {
          const result = {};
          result.name = item.name;

          if (item.title) Object.assign(result, { title: item.title });

          if (item.description) Object.assign(result, { description: item.description });
          result.kind = kind;

          return result;
        })();

        if (sourceHintsFor(item)) Object.assign(result, { sourceHints: sourceHintsFor(item) });

        return result;
      })(),
    );

    let classification = findDeterministicKindClassification(state, taxonomy);

    if (!classification && !editorialDecisions) {
      classification = findDeterministicAliasClassification(state, taxonomy);
    }

    if (!classification) {
      if (keepSourceOnly) {
        classification = {
          taxonomyVersion: taxonomy.version,
          primary: null,
          path: [],
          method: "source-backed",
          inputFingerprint: catalogClassificationInputFingerprint(state),
        };
      } else if (deterministicOnly || editorialDecisions) {
        classification = pendingClassification(state, taxonomy.version);
      } else {
        classification = await classifyCatalogItem({ state, taxonomy, choose });
      }
    }

    outputItems.push(
      (() => {
        const result = {};
        result.namespace = namespace;
        result.name = item.name;
        result.kind = kind;
        result.taxonomyVersion = classification.taxonomyVersion;
        result.canonical = { primary: classification.primary, path: classification.path };
        result.method = classification.method;
        result.inputFingerprint = classification.inputFingerprint;

        if (classification.pendingDecision) Object.assign(result, { pendingDecision: true });

        if (classification.systemOne)
          Object.assign(result, { systemOne: classification.systemOne });
        result.generatedAt = generatedAt;

        return result;
      })(),
    );

    if (onItem) await onItem(outputItems.at(-1));
  }

  return {
    schema: SCHEMA,
    namespace,
    taxonomyVersion: taxonomy.version,
    taxonomyFingerprint,
    catalogFingerprint,
    generatedAt,
    summary: {
      items: outputItems.length,
      deterministic: outputItems.filter(
        (item) => item.method === "deterministic-alias" || item.method === "deterministic-kind",
      ).length,
      systemOne: outputItems.filter((item) => item.method === "system-one").length,
      unclassified: outputItems.filter((item) => item.method === "unclassified").length,
      pendingDecision: outputItems.filter((item) => item.pendingDecision).length,
      sourceOnly: outputItems.filter((item) => item.method === "source-backed").length,
    },
    items: outputItems,
  };
}

function planCatalog(catalog, { cursor, maxRegistries = 20 } = {}) {
  const namespaces = Object.keys(catalog.registries).sort((a, b) => a.localeCompare(b));
  let start = 0;

  if (cursor) {
    const index = namespaces.indexOf(cursor);

    if (index < 0) throw new Error(`Unknown classification cursor: ${cursor}`);
    start = index + 1;
  }

  const batch = namespaces.slice(start, start + maxRegistries);
  const hasMore = start + batch.length < namespaces.length;

  return {
    totalRegistries: namespaces.length,
    batch,
    nextCursor: hasMore && batch.length ? batch.at(-1) : null,
  };
}

export async function runCatalogClassificationBatches({
  database,
  runId,
  initialCursor,
  resume = false,
  taxonomyVersion = null,
  taxonomyFingerprint,
  catalogFingerprint,
  policyFingerprint = null,
  baseOverlayFingerprint,
  executeBatch,
  stopAfterBatches = Number.POSITIVE_INFINITY,
} = {}) {
  if (!database) throw new Error("Classification database is required");

  if (!runId) throw new Error("Classification run id is required");

  if (!isInputCallable(executeBatch)) throw new Error("executeBatch is required");

  if (!(stopAfterBatches > 0)) throw new Error("stopAfterBatches must be positive");

  const previous = resume ? await readClassificationRun(database, runId) : null;

  if (resume && !previous) throw new Error("No resumable classification state found");

  if (
    previous &&
    (previous.taxonomyFingerprint !== taxonomyFingerprint ||
      previous.catalogFingerprint !== catalogFingerprint)
  ) {
    throw new Error("Classification resume fingerprint mismatch");
  }

  if (previous && (previous.policyFingerprint ?? null) !== policyFingerprint) {
    throw new Error(
      "Classification resume policy mismatch; use the original options or a new run ID",
    );
  }

  if (previous?.status === "completed" && previous.failed === 0) return previous;

  if (previous?.status === "completed") throw new Error("Legacy failed run requires a new run ID");

  const identity = {
    schema: SCHEMA,
    runId,
    taxonomyVersion,
    taxonomyFingerprint,
    catalogFingerprint,
    policyFingerprint,
  };

  if (baseOverlayFingerprint !== undefined)
    identity.baseOverlayFingerprint = baseOverlayFingerprint;

  if (!resume) {
    await resetClassificationRun(database, runId, {
      ...identity,
      status: "running",
      batches: 0,
      completed: 0,
      failed: 0,
      totalRegistries: null,
      cursor: initialCursor ?? null,
      nextCursor: initialCursor ?? null,
      updatedAt: new Date().toISOString(),
    });
  }

  let cursor = resume ? (previous.nextCursor ?? initialCursor) : initialCursor;
  let batches = previous?.batches ?? 0;
  let completed = previous?.completed ?? 0;
  let failed = previous?.failed ?? 0;
  let totalRegistries = previous?.totalRegistries ?? null;
  let executed = 0;

  while (executed < stopAfterBatches) {
    const batch = await executeBatch(cursor);
    batches += 1;
    executed += 1;
    failed = batch.failed ?? 0;

    if (!failed) completed += batch.completed ?? 0;
    totalRegistries = batch.totalRegistries ?? totalRegistries;
    const nextCursor = failed ? (cursor ?? null) : (batch.nextCursor ?? null);

    const batchRecord = {
      ...batch,
      batch: batches,
      cursor: cursor ?? null,
      nextCursor,
      taxonomyVersion,
      taxonomyFingerprint,
      catalogFingerprint,
    };

    const status = failed
      ? "failed"
      : nextCursor === null
        ? "completed"
        : executed >= stopAfterBatches
          ? "paused"
          : "running";

    const state = {
      ...identity,
      status,
      batches,
      completed,
      failed,
      totalRegistries,
      cursor: cursor ?? null,
      nextCursor,
      updatedAt: new Date().toISOString(),
    };

    await transaction(database, async (tx) => {
      await putClassificationBatch(tx, runId, batches, batchRecord);
      await putClassificationRun(tx, runId, state, state.updatedAt);
    });

    if (failed || nextCursor === null || executed >= stopAfterBatches) return state;
    cursor = nextCursor;
  }

  throw new Error("Classification batch runner stopped unexpectedly");
}

export async function main(
  argv = process.argv.slice(2),
  cwd = process.cwd(),
  providedDatabase = null,
  providedChoose = null,
) {
  const options = parseCatalogClassificationArgs(argv);
  const database = providedDatabase ?? openAtlasCoreDatabase(cwd);

  try {
    if (options.dryRun) return await classifyCatalog(database, options, cwd, providedChoose);
    const session = await database.reserve();
    session.__atlasSchema = database.__atlasSchema;

    try {
      const lockName = catalogClassificationRunLock(session, options.runId);

      const [lock] = await exec(
        session,
        "SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked",
        [lockName],
      );

      if (!lock.locked) throw new Error(`Classification run already in progress: ${options.runId}`);

      try {
        return await classifyCatalog(session, options, cwd, providedChoose);
      } finally {
        await exec(session, "SELECT pg_advisory_unlock(hashtextextended($1, 0))", [lockName]);
      }
    } finally {
      session.release();
    }
  } finally {
    if (!providedDatabase) await database.close();
  }
}

async function classifyCatalog(database, options, cwd, providedChoose) {
  const snapshot = await transaction(database, async (tx) => {
    await exec(tx, "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");

    return {
      taxonomy: await readDocument(tx, "catalog-taxonomy"),
      catalog: await readCatalogSnapshot(tx),
      kindOverrides: (await readDocument(tx, "catalog-kind-overrides")) ?? {},
      overlay: options.editorialDecisions ? await readClassificationOverlay(tx) : null,
    };
  });

  if (!snapshot.taxonomy) throw new Error("Catalog taxonomy is missing from the Atlas database");
  const taxonomy = validateCatalogTaxonomy(snapshot.taxonomy);
  const catalog = validateCatalog(snapshot.catalog);
  const taxonomyFingerprint = catalogArtifactFingerprint(taxonomy);
  const catalogFingerprint = catalogArtifactFingerprint(catalog);
  const { kindOverrides, overlay } = snapshot;

  const editorial = options.editorialDecisions
    ? JSON.parse(await readFile(resolve(cwd, options.editorialDecisions), "utf8"))
    : null;

  const decisions = options.editorialDecisions
    ? prepareEditorialDecisions({
        editorial,
        catalog,
        taxonomy,
        catalogFingerprint,
        taxonomyFingerprint,
        overlay,
        normalizeKind: (item, namespace) =>
          normalizeCatalogItemKind(item, namespace, kindOverrides),
      })
    : null;

  const dryPlan = planCatalog(catalog, {
    cursor: options.cursor,
    maxRegistries: options.maxRegistries,
  });

  if (options.dryRun) {
    const result = {
      schema: SCHEMA,
      dryRun: true,
      taxonomyVersion: taxonomy.version,
      taxonomyFingerprint,
      catalogFingerprint,
      totalRegistries: dryPlan.totalRegistries,
      batchSize: dryPlan.batch.length,
      nextCursor: dryPlan.nextCursor,
      registries: dryPlan.batch.map((namespace) => ({
        namespace,
        itemCount: catalog.registries[namespace].length,
      })),
    };

    if (decisions) {
      const decided = [...decisions.values()].flatMap((rows) => [...rows.values()]);

      const total = Object.values(catalog.registries).reduce(
        (count, items) => count + items.length,
        0,
      );

      const undecided = total - decided.length;
      result.editorial = {
        decisions: editorial.items.length,
        retained: decided.filter((row) => row.method === "retained-approval").length,
        standaloneIcons: decided.filter((row) => row.method === "deterministic-kind").length,
        pending: options.keepSourceOnly ? 0 : undecided,
      };

      if (options.keepSourceOnly) result.editorial.sourceOnly = undecided;
    }

    return result;
  }

  const choose =
    options.deterministicOnly || decisions
      ? undefined
      : (providedChoose ??
        ((request) =>
          chooseTaxonomyOption({
            ...request,
            endpoint: options.decisionUrl,
          })));

  const saved = options.resume ? await readClassificationRunItems(database, options.runId) : [];
  const savedByRegistry = new Map();

  for (const item of saved) {
    if (!savedByRegistry.has(item.namespace)) savedByRegistry.set(item.namespace, new Set());
    savedByRegistry.get(item.namespace).add(item.name);
  }

  const executeBatch = async (cursor) => {
    const plan = planCatalog(catalog, { cursor, maxRegistries: options.maxRegistries });
    const results = [];

    for (const namespace of plan.batch) {
      let buffer = [];

      const flush = async () => {
        if (!buffer.length) return;
        await transaction(database, async (tx) => {
          await exec(tx, "LOCK TABLE atlas.atlas_catalog_items IN SHARE MODE");

          const [current] = await exec(
            tx,
            `SELECT count(*)::integer AS count
            FROM atlas.atlas_catalog_items
            JOIN jsonb_to_recordset($1::text::jsonb) AS wanted(namespace text, name text)
            USING (namespace, name)`,
            [JSON.stringify(buffer.map(({ namespace, name }) => ({ namespace, name })))],
          );

          if (current.count !== buffer.length)
            throw new Error("Catalog membership changed during classification; start a new run");
          await upsertClassificationRunItems(tx, options.runId, buffer);
        });
        buffer = [];
      };

      try {
        const artifact = await classifyRegistryCatalog({
          namespace,
          items: catalog.registries[namespace].filter(
            (item) => !savedByRegistry.get(namespace)?.has(item.name),
          ),
          taxonomy,
          taxonomyFingerprint,
          catalogFingerprint,
          deterministicOnly: options.deterministicOnly,
          choose,
          kindOverrides,
          editorialDecisions: decisions ? (decisions.get(namespace) ?? new Map()) : undefined,
          keepSourceOnly: options.keepSourceOnly,
          onItem: async (item) => {
            buffer.push(item);

            if (buffer.length >= 100) await flush();
          },
        });

        await flush();
        results.push({
          namespace,
          outcome: "completed",
          summary: artifact.summary,
        });
      } catch (error) {
        await flush();
        results.push({
          namespace,
          outcome: "failed",
          reason: String(error?.message ?? error).slice(0, 250),
        });
      }
    }

    return {
      schema: SCHEMA,
      totalRegistries: plan.totalRegistries,
      completed: results.filter((result) => result.outcome === "completed").length,
      failed: results.filter((result) => result.outcome === "failed").length,
      nextCursor: plan.nextCursor,
      results,
    };
  };

  const mode = options.keepSourceOnly
    ? "editorial-source-only"
    : decisions
      ? "editorial"
      : options.deterministicOnly
        ? "deterministic"
        : "legacy-model";

  return await runCatalogClassificationBatches({
    database,
    runId: options.runId,
    initialCursor: options.cursor,
    resume: options.resume,
    taxonomyVersion: taxonomy.version,
    taxonomyFingerprint,
    catalogFingerprint,
    baseOverlayFingerprint: decisions ? catalogArtifactFingerprint(overlay) : undefined,
    policyFingerprint: catalogArtifactFingerprint({
      schema: "registry-atlas.classification-policy.v2",
      mode,
      decisionUrl: decisions || options.deterministicOnly ? null : options.decisionUrl,
      initialCursor: options.cursor ?? null,
      kindOverrides,
      editorial,
      overlay,
    }),
    executeBatch,
    stopAfterBatches: options.allBatches ? Number.POSITIVE_INFINITY : 1,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));

      if (result.status === "failed") process.exitCode = 1;
    })
    .catch((error) => {
      console.error("Catalog classification failed: " + String(error?.message ?? error));
      process.exitCode = 1;
    });
}
