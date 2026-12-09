import { isInputString } from "../lib/input-guards.mjs";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { validateCatalogRuntimeContract } from "../lib/catalog-runtime-contract.mjs";
import { openAtlasCoreDatabase, readAtlasState } from "../lib/storage/atlas-storage.mjs";

const root = process.cwd();

const failures = [];

function read(relative) {
  return readFileSync(path.join(root, relative), "utf8");
}

function assert(condition, message) {
  if (!condition) failures.push(message);
}

const routeSource = read("src/registry-explorer/core/routes/catalogRoutes.ts");

const rendererSource = read("src/registry-explorer/ui/shell/shellRenderer.ts");

const browseRouteSource = read("src/registry-explorer/ui/shell/browseRouteState.ts");

const componentViewSource = read("src/registry-explorer/ui/catalog/catalogComponentsView.ts");

const sidebarNavigationSource = read(
  "src/registry-explorer/ui/navigation/catalogSidebarNavigation.ts",
);

const registryDirectorySource = read("src/registry-explorer/ui/registry/registryDirectoryView.ts");

const detailViewSource = read("src/registry-explorer/ui/detail/itemDetailView.ts");

const promptSource = read("src/registry-explorer/core/install/itemPrompts.ts");

const indexSource = read("index.html");

for (const token of [
  'kind: "home"',
  'kind: "components"',
  'kind: "blocks"',
  'kind: "pages"',
  'kind: "explore"',
  'kind: "registries"',
  'kind: "registry"',
  'kind: "component"',
  'kind: "block"',
  'kind: "page"',
  'kind: "templates"',
  'kind: "template"',
  'kind: "themes"',
  'kind: "theme"',
  'kind: "theme-editor"',
  'kind: "icons"',
  'kind: "icon-family"',
  'kind: "icon-category"',
  'kind: "compare"',
]) {
  assert(routeSource.includes(token), `canonical route contract is missing ${token}`);
}

assert(
  /\bkind:\s*["']not-found["']/.test(browseRouteSource),
  "route hydration must preserve unsupported paths as not-found state",
);

assert(
  !/parseCatalogRoute[\s\S]{0,500}\?\?\s*\{\s*kind:\s*['"]components['"]/.test(browseRouteSource),
  "unsupported canonical paths must not default to Components",
);

assert(
  indexSource.includes('id="searchInput"') && indexSource.includes('placeholder="Search catalog"'),
  "Catalog browse must expose one persistent global search input",
);

assert(
  indexSource.includes('id="browseToolbar"') &&
    sidebarNavigationSource.includes("renderCatalogToolbarControls") &&
    sidebarNavigationSource.includes("data-catalog-sort-value") &&
    sidebarNavigationSource.includes("data-catalog-canonical-value") &&
    sidebarNavigationSource.includes("sidebar-nav-row") &&
    sidebarNavigationSource.includes("sidebar-nav-section-label"),
  "Catalog browse controls must live in the content toolbar with category navigation retained",
);

assert(
  !sidebarNavigationSource.includes("data-catalog-registry-checkbox") &&
    !sidebarNavigationSource.includes("data-sidebar-registry-search") &&
    !sidebarNavigationSource.includes("data-sidebar-search-root") &&
    !sidebarNavigationSource.includes('type="checkbox"') &&
    !sidebarNavigationSource.includes('type="radio"') &&
    !sidebarNavigationSource.includes("<select"),
  "Catalog browse must not reintroduce checkbox/radio/select walls or a second sidebar search input",
);

assert(
  registryDirectorySource.includes("data-registry-sort-value") &&
    registryDirectorySource.includes("data-registry-asset-value") &&
    registryDirectorySource.includes("sidebar-nav-row") &&
    !registryDirectorySource.includes('type="checkbox"') &&
    !registryDirectorySource.includes('type="radio"'),
  "Registry directory controls must retain the source-backed option rows",
);

assert(
  componentViewSource.includes("catalog-results-context") &&
    componentViewSource.includes("catalog-applied-filter"),
  "Results may expose applied-filter context without duplicating selection controls",
);

assert(
  !componentViewSource.includes("data-catalog-search") &&
    !componentViewSource.includes("data-catalog-registry-select") &&
    !componentViewSource.includes("data-catalog-access-select") &&
    !componentViewSource.includes("data-catalog-sort-select") &&
    !componentViewSource.includes("data-catalog-sort-reset") &&
    !componentViewSource.includes("data-catalog-sort-value") &&
    !componentViewSource.includes("catalog-filter-menu") &&
    !componentViewSource.includes("<summary>Filters"),
  "Catalog results must expose only applied filter context; sorting belongs in the toolbar",
);

assert(
  !componentViewSource.includes("Preview not published"),
  "browse cards must not expose preview placeholders",
);

assert(
  !componentViewSource.includes("catalog-component-preview") &&
    !componentViewSource.includes("data-component-demo") &&
    !componentViewSource.includes("<iframe"),
  "browse cards must not render fake/local component preview surfaces",
);

assert(
  !detailViewSource.includes("data-source-sandbox") &&
    !detailViewSource.includes("data-local-build-preview") &&
    !detailViewSource.includes("<iframe"),
  "item detail must not expose fake/local component previews",
);

assert(
  componentViewSource.includes("sourcePageNavigation") &&
    componentViewSource.includes("data-catalog-open") &&
    componentViewSource.includes("renderCardRegistryHomepage(registryHomepage") &&
    componentViewSource.includes("Source ") &&
    !componentViewSource.includes("catalog-component-deeplink") &&
    !componentViewSource.includes("View item JSON"),
  "catalog cards retain their internal card link and only one external homepage action, keeping upstream Source links independent",
);

assert(
  detailViewSource.includes("sourcePageNavigation") &&
    detailViewSource.includes("verifiedRegistryHomepage") &&
    detailViewSource.includes("item-origin-line") &&
    !detailViewSource.includes("View item JSON") &&
    !detailViewSource.includes("Item JSON") &&
    !detailViewSource.includes("registryItemSourceUrl"),
  "item detail identity links must open official registry and source pages, without exposing item JSON links",
);

assert(
  read("src/registry-explorer/ui/catalog/catalogBreadcrumbs.ts").includes(
    'aria-label="Breadcrumb"',
  ) &&
    routeSource.includes('"registry-assets"') &&
    rendererSource.includes("renderCatalogBreadcrumbs"),
  "registry and component routes must preserve parent-library breadcrumb navigation",
);

assert(
  componentViewSource.includes("renderRegistryIcon") &&
    detailViewSource.includes("renderRegistryIcon"),
  "catalog and item detail surfaces must render registry identity icons",
);

assert(
  promptSource.includes("buildSetupPrompt") &&
    promptSource.includes("Install command:") &&
    !promptSource.includes("buildInspectionPrompt"),
  "setup instructions must be generated from selected install commands, without inspection prompts",
);

const navigationLinksByGroup = new Map(
  [
    ...indexSource.matchAll(
      /<nav\b[^>]*class="primary-nav[^"]*"[^>]*aria-label="([^"]+)"[^>]*>([\s\S]*?)<\/nav>/g,
    ),
  ].map(([, group, markup]) => [
    group,
    [...markup.matchAll(/<a\b[^>]*>[\s\S]*?<\/a\s*>/g)].map(([link]) => link),
  ]),
);

for (const [group, view, path, label] of [
  ["Explore", "home", "/Registry-Atlas/", "Featured"],
  ["Explore", "authors", "/Registry-Atlas/authors", "Authors"],
  ["Explore", "registries", "/Registry-Atlas/registries", "Libraries"],
  ["Library", "discover", "/Registry-Atlas/components", "Components"],
  ["Library", "blocks", "/Registry-Atlas/blocks", "Blocks"],
  ["Library", "pages", "/Registry-Atlas/pages", "Pages"],
  ["Library", "templates", "/Registry-Atlas/templates", "Templates"],
  ["Library", "themes", "/Registry-Atlas/themes", "Themes"],
  ["Library", "icons", "/Registry-Atlas/icons", "Icons"],
  ["Explore", "compare", "/Registry-Atlas/compare", "Compare"],
]) {
  assert(
    (navigationLinksByGroup.get(group) ?? []).some(
      (link) =>
        link.includes(`data-view="${view}"`) &&
        link.includes(`href="${path}"`) &&
        new RegExp(`>\\s*${label}(?:\\s|<)`).test(link),
    ),
    `${group} navigation is missing its ${label} route link`,
  );
}

assert(
  !componentViewSource.includes("data-catalog-type-select") &&
    !componentViewSource.includes("data-catalog-category-select") &&
    !componentViewSource.includes("data-catalog-reviewed"),
  "Results must not expose legacy or route-local browse controls",
);

const retiredFiles = [
  "src/registry-explorer/core/catalogFacets.ts",
  "src/registry-explorer/core/catalogSort.ts",
  "src/registry-explorer/core/compare.ts",
  "src/registry-explorer/core/componentEvidence.ts",
  "src/registry-explorer/core/componentFilters.ts",
  "src/registry-explorer/core/componentPeek.ts",
  "src/registry-explorer/core/componentTaxonomy.ts",
  "src/registry-explorer/core/discovery.ts",
  "src/registry-explorer/core/grouping.ts",
  "src/registry-explorer/core/labels.ts",
  "src/registry-explorer/core/matrixColumns.ts",
  "src/registry-explorer/core/registryBrowse.ts",
  "src/registry-explorer/core/registryProfile.ts",
  "src/registry-explorer/core/urlState.ts",
  "src/registry-explorer/ui/compareView.ts",
  "src/registry-explorer/ui/componentPeekView.ts",
  "src/registry-explorer/ui/discoveryView.ts",
  "src/registry-explorer/ui/registriesView.ts",
  "src/registry-explorer/ui/registryProfileView.ts",
  "src/registry-explorer/ui/componentPreview.ts",
  "src/registry-explorer/ui/liveRegistryPreview.ts",
  "src/registry-explorer/ui/sourcePreviewStatus.ts",
  "src/registry-explorer/ui/visualReference.ts",
  "src/registry-explorer/data/component-demo-manifest.json",
  "public/data/previews",
  "public/component-demos",
  "tools/component-preview-host",
];

for (const file of retiredFiles) {
  assert(
    !existsSync(path.join(root, file)),
    `retired inferred/preview system still exists: ${file}`,
  );
}

const sourceFiles = [];

function walk(relative) {
  const absolute = path.join(root, relative);

  if (!existsSync(absolute)) return;

  for (const entry of readdirSync(absolute, { withFileTypes: true })) {
    const child = path.join(relative, entry.name);

    if (entry.isDirectory()) walk(child);
    else if (/\.(?:ts|mjs)$/.test(entry.name)) sourceFiles.push(child);
  }
}

walk("src");

walk("scripts");

const retiredModulePattern =
  /(?:componentTaxonomy|componentEvidence|componentFilters|componentPeek|catalogFacets|matrixColumns|registryBrowse|registryProfile|componentPreview|liveRegistryPreview|sourcePreviewStatus|visualReference|\/discovery|\/grouping|\/urlState)(?:['".]|$)/;

for (const file of sourceFiles) {
  if (file === "scripts/quality/check-product-contract.mjs") continue;
  const text = read(file);
  assert(
    !retiredModulePattern.test(text),
    `active source references a retired inferred/preview module: ${file}`,
  );
}

const schema = read("src/registry-explorer/core/registry.schema.ts");

for (const token of [
  "component_tags",
  "primary_focus",
  "ComponentTag",
  "PrimaryFocus",
  "MatrixRow",
  "ComponentCandidate",
  "RegistryVisualReference",
]) {
  assert(!schema.includes(token), `runtime schema still exposes retired token: ${token}`);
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
    const canonicalContract = validateCatalogRuntimeContract({
      sourceTaxonomy: state.taxonomy,
      runtimeTaxonomy: state.taxonomy,
      overlay: state.classificationOverlay,
      runtimeCatalog: state.catalog,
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

  const serializedCanonicalState = JSON.stringify({
    runtime: state.runtime,
    curated: state.curated,
    evidence: state.catalogEvidence,
    catalog: state.catalog,
  });

  for (const key of [
    '"component_tags"',
    '"primary_focus"',
    '"component_tags_existing"',
    '"component_tags_proposed"',
  ]) {
    assert(
      !serializedCanonicalState.includes(key),
      `Atlas database still persists retired inferred taxonomy key ${key}`,
    );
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
