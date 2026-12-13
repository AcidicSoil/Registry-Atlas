import { isInputString } from "../lib/input-guards.mjs";
import { validateStoredCatalogRuntimeContract } from "../lib/catalog-runtime-contract.mjs";
import { openAtlasCoreDatabase, readAtlasState } from "../lib/storage/atlas-storage.mjs";

const root = process.cwd();

const failures = [];

function assert(condition, message) {
  if (!condition) failures.push(message);
}

const core = openAtlasCoreDatabase(root, { readOnly: true });

let enrichmentCoverage = {
  total: 0,
  description: 0,
  author: 0,
  fileCount: 0,
  themePreview: 0,
};

try {
  const state = await readAtlasState(core);
  assert(Boolean(state.taxonomy), "catalog taxonomy is missing from the Atlas database");
  assert(
    Boolean(state.classificationOverlay),
    "reviewed canonical classification overlay is missing from the Atlas database",
  );

  if (state.taxonomy && state.classificationOverlay) {
    const canonicalContract = validateStoredCatalogRuntimeContract({
      taxonomy: state.taxonomy,
      overlay: state.classificationOverlay,
      catalog: state.catalog,
      accessRules: state.accessRules,
    });

    for (const error of canonicalContract.errors) {
      failures.push(`canonical runtime contract: ${error}`);
    }
  }

  const allowedThemeSwatches = new Set([
    "background",
    "foreground",
    "primary",
    "secondary",
    "accent",
    "muted",
    "card",
  ]);

  for (const [namespace, items] of Object.entries(state.catalog?.registries ?? {})) {
    assert(Array.isArray(items), `catalog namespace must be an array: ${namespace}`);

    if (!Array.isArray(items)) continue;

    for (const item of items) {
      enrichmentCoverage.total += 1;

      if (isInputString(item.description)) {
        enrichmentCoverage.description += 1;
        assert(
          Array.from(item.description).length <= 280,
          `compact description exceeds 280 code points: ${namespace}/${item.name}`,
        );
      }

      if (isInputString(item.author)) {
        enrichmentCoverage.author += 1;
        assert(
          Array.from(item.author).length <= 120,
          `compact author exceeds 120 code points: ${namespace}/${item.name}`,
        );
      }

      if (item.fileCount !== undefined) {
        enrichmentCoverage.fileCount += 1;
        assert(
          Number.isInteger(item.fileCount) && item.fileCount >= 0,
          `compact fileCount is invalid: ${namespace}/${item.name}`,
        );
      }

      if (item.themePreview !== undefined) {
        enrichmentCoverage.themePreview += 1;

        for (const mode of Object.keys(item.themePreview)) {
          assert(
            mode === "light" || mode === "dark",
            `compact themePreview mode is unsupported: ${namespace}/${item.name}/${mode}`,
          );

          for (const swatch of Object.keys(item.themePreview[mode] ?? {})) {
            assert(
              allowedThemeSwatches.has(swatch),
              `compact themePreview swatch is unsupported: ${namespace}/${item.name}/${swatch}`,
            );
          }
        }
      }
    }
  }

  // Validate every JSON document inside PostgreSQL. Transferring the full
  // detail table solely to inspect one prohibited key wastes bandwidth.
  const detailSummary = await core
    .prepare(`
    SELECT COUNT(*)::integer AS n,
      COUNT(*) FILTER (
        WHERE jsonb_exists(payload_json::jsonb, 'content')
      )::integer AS source_code_items
    FROM atlas_item_details
  `)
    .get();

  assert(detailSummary.n > 0, "Atlas detail database is empty");

  if (detailSummary.source_code_items > 0) {
    const examples = await core
      .prepare(`
      SELECT namespace,name FROM atlas_item_details
      WHERE jsonb_exists(payload_json::jsonb, 'content')
      ORDER BY namespace,name LIMIT 20
    `)
      .all();

    for (const row of examples) {
      assert(
        false,
        `detail database must not persist source-code content: ${row.namespace}/${row.name}`,
      );
    }

    if (detailSummary.source_code_items > examples.length) {
      assert(
        false,
        `${detailSummary.source_code_items - examples.length} additional detail records contain source-code content`,
      );
    }
  }

  const catalogNamespaceCount = Number(
    (await core.prepare("SELECT COUNT(*) AS n FROM atlas_catalog_namespaces").get()).n,
  );

  const catalogItemCount = Number(
    (await core.prepare("SELECT COUNT(*) AS n FROM atlas_catalog_items").get()).n,
  );

  assert(
    catalogNamespaceCount === state.catalog.meta.registry_count,
    "catalog namespace metadata must match persisted database namespaces",
  );
  assert(
    catalogItemCount === state.catalog.meta.item_count,
    "catalog item metadata must match persisted database identities",
  );
} finally {
  await core.close();
}

if (failures.length > 0) {
  console.error("Registry Atlas product contract failed:");

  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log("Registry Atlas product contract passed.");

console.log(
  `Catalog enrichment coverage: ${enrichmentCoverage.description}/${enrichmentCoverage.total} descriptions, ` +
    `${enrichmentCoverage.author}/${enrichmentCoverage.total} authors, ` +
    `${enrichmentCoverage.fileCount}/${enrichmentCoverage.total} file counts, ` +
    `${enrichmentCoverage.themePreview}/${enrichmentCoverage.total} theme previews.`,
);
