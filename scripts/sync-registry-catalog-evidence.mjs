import {
  catalogCompleteness,
  prioritizeRegistryChecks,
  reconcileRegistryHealth,
  projectRegistryMonitoring,
} from "./lib/registry-health.mjs";
import { createConditionalFetch, pruneConditionalCache } from "./lib/temporal/http.mjs";
import {
  collectCatalogTemporalEvidence,
  loadTemporalMappings,
} from "./lib/temporal/collection.mjs";
import { collectItemReleaseDeclarations } from "./lib/temporal/item-releases.mjs";
import { recordTemporalEvidence } from "./lib/temporal/storage.mjs";
import { isInputObject, isInputString } from "./lib/input-guards.mjs";
import {
  effectiveRegistrySource,
  projectRegistrySource,
} from "./lib/registry-source-overrides.mjs";
import { catalogPublicationRows } from "./lib/recency-evidence.mjs";
import {
  seedRecency,
  observeCatalogRecency,
  recordPublicationEvidence,
} from "./lib/atlas-recency.mjs";
import { pathToFileURL } from "node:url";
import { reconcileRefreshedCatalogClassifications } from "./lib/classification/reconciliation.mjs";
import {
  persistRetiredCatalogApprovals,
  persistRevalidatedCatalogApprovals,
} from "./lib/classification/approval-storage.mjs";
import {
  openAtlasCoreDatabase,
  transaction,
  putDocument,
  readAtlasState,
  replaceCatalogEvidence,
  replaceCatalogSnapshot,
  replaceItemDetails,
  replaceRegistrySnapshot,
} from "./lib/atlas-storage.mjs";

export const DISCOVERABLE_REGISTRY_ITEM_TYPES = Object.freeze([
  "registry:block",
  "registry:component",
  "registry:ui",
  "registry:page",
  "registry:item",
  "registry:style",
  "registry:theme",
  "registry:icon",
]);

const COMPACT_DESCRIPTION_MAX = 280;

const COMPACT_AUTHOR_MAX = 120;

const THEME_SWATCH_KEYS = Object.freeze([
  "background",
  "foreground",
  "primary",
  "secondary",
  "accent",
  "muted",
  "card",
]);

function deriveCatalogCandidates(template) {
  if (!isInputString(template) || !template.includes("{name}")) return [];

  const itemTemplates = [];

  if (template.includes("{style}")) {
    itemTemplates.push(
      template.replace(/\/\{style\}(?=\/)/g, ""),
      template.replaceAll("{style}", "new-york-v4"),
      template.replaceAll("{style}", "new-york"),
      template.replaceAll("{style}", "default"),
      template.replaceAll("{style}", "base"),
      template.replaceAll("{style}", "radix"),
      template.replaceAll("{style}", "aria-nova"),
    );
  } else {
    itemTemplates.push(template);
  }

  const candidates = [];

  for (const itemTemplate of itemTemplates) {
    const catalogCandidate = resolveItemUrlFromTemplate(itemTemplate, "registry");

    if (
      !catalogCandidate ||
      candidates.some((candidate) => candidate.catalogUrl === catalogCandidate)
    )
      continue;
    candidates.push({ catalogUrl: catalogCandidate, itemTemplate });
  }

  return candidates;
}

export function deriveCatalogUrls(template) {
  return deriveCatalogCandidates(template).map((candidate) => candidate.catalogUrl);
}

function resolveItemUrlFromTemplate(template, itemName) {
  if (!isInputString(template) || !isInputString(itemName)) return null;
  const trimmedName = itemName.trim();

  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(trimmedName)) return null;

  const encodedName = trimmedName
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");

  const candidate = template.replaceAll("{name}", encodedName);

  if (/\{[^}]+\}/.test(candidate)) return null;

  try {
    const url = new URL(candidate);

    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export function deriveCatalogUrl(template) {
  return deriveCatalogUrls(template)[0] ?? null;
}

export function buildCatalogEvidence(
  namespace,
  template,
  catalog,
  syncedAt = new Date().toISOString(),
  resolvedCatalogUrl = null,
) {
  const catalogUrl = resolvedCatalogUrl || deriveCatalogUrl(template);

  if (!catalogUrl || !catalog || !Array.isArray(catalog.items)) return null;

  return {
    namespace,
    catalog_url: catalogUrl,
    item_count: catalog.items.length,
    status: "available",
    synced_at: syncedAt,
  };
}

export function rawItemUrlFromCatalogUrl(catalogUrl, itemName) {
  if (!isInputString(catalogUrl) || !isInputString(itemName)) return null;
  const trimmedName = itemName.trim();

  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(trimmedName)) return null;

  try {
    const url = new URL(catalogUrl);

    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const lastSlash = url.pathname.lastIndexOf("/");

    if (lastSlash < 0) return null;
    const leaf = url.pathname.slice(lastSlash + 1);

    if (leaf !== "registry.json" && leaf !== "registry") return null;

    const encodedName = trimmedName
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");

    url.pathname = `${url.pathname.slice(0, lastSlash + 1)}${encodedName}${leaf.endsWith(".json") ? ".json" : ""}`;

    return url.href;
  } catch {
    return null;
  }
}

export function buildCompactCatalogItems(catalog, resolvedCatalogUrl = null) {
  const allowedTypes = new Set(DISCOVERABLE_REGISTRY_ITEM_TYPES);
  const items = [];

  for (const item of Array.isArray(catalog?.items) ? catalog.items : []) {
    if (!item || !isInputObject(item)) continue;
    const name = isInputString(item.name) ? item.name.trim() : "";
    const type = isInputString(item.type) ? item.type.trim() : "";

    if (!name || !allowedTypes.has(type)) continue;

    const compact = { name, type };
    const rawItemUrl = rawItemUrlFromCatalogUrl(resolvedCatalogUrl, name);

    if (rawItemUrl) compact.rawItemUrl = rawItemUrl;

    if (isInputString(item.title) && item.title.trim()) compact.title = item.title.trim();
    const description = boundedText(item.description, COMPACT_DESCRIPTION_MAX);

    if (description) compact.description = description;
    const author = boundedText(item.author, COMPACT_AUTHOR_MAX);

    if (author) compact.author = author;

    if (Array.isArray(item.files) && item.files.length > 0) compact.fileCount = item.files.length;
    const themePreview = buildThemePreview(type, item.cssVars);

    if (themePreview) compact.themePreview = themePreview;

    const categories = [
      ...(Array.isArray(item.categories) ? item.categories : []),
      ...(isInputString(item.category) ? [item.category] : []),
    ].flatMap((value) => (isInputString(value) && value.trim() ? [value.trim()] : []));

    if (categories.length) compact.categories = [...new Set(categories)];

    items.push(compact);
  }

  return items;
}

function boundedText(value, maxCodePoints) {
  if (!isInputString(value)) return "";
  const trimmed = value.trim();

  if (!trimmed) return "";

  return Array.from(trimmed).slice(0, maxCodePoints).join("");
}

function buildThemePreview(type, cssVars) {
  if (type !== "registry:theme" && type !== "registry:style") return null;

  if (!cssVars || !isInputObject(cssVars) || Array.isArray(cssVars)) return null;
  const preview = {};

  for (const mode of ["light", "dark"]) {
    const source = cssVars[mode];

    if (!source || !isInputObject(source) || Array.isArray(source)) continue;
    const swatches = {};

    for (const key of THEME_SWATCH_KEYS) {
      const value = boundedText(source[key], 160);

      if (value) swatches[key] = value;
    }

    if (Object.keys(swatches).length > 0) preview[mode] = swatches;
  }

  return Object.keys(preview).length > 0 ? preview : null;
}

function sanitizeCssVars(cssVars) {
  if (!cssVars || !isInputObject(cssVars) || Array.isArray(cssVars)) return null;
  const output = {};

  for (const mode of ["theme", "light", "dark"]) {
    const source = cssVars[mode];

    if (!source || !isInputObject(source) || Array.isArray(source)) continue;

    const entries = Object.entries(source)
      .filter(([key, value]) => key && isInputString(value) && value.trim())
      .map(([key, value]) => [key, value.trim()]);

    if (entries.length) output[mode] = Object.fromEntries(entries);
  }

  return Object.keys(output).length > 0 ? output : null;
}

export function buildRegistryItemDetailBundle(catalog) {
  const allowedTypes = new Set(DISCOVERABLE_REGISTRY_ITEM_TYPES);
  const details = [];

  for (const item of Array.isArray(catalog?.items) ? catalog.items : []) {
    if (!item || !isInputObject(item)) continue;
    const name = isInputString(item.name) ? item.name.trim() : "";
    const type = isInputString(item.type) ? item.type.trim() : "";

    if (!name || !allowedTypes.has(type)) continue;

    const detail = { name, type };

    if (isInputString(item.title) && item.title.trim()) detail.title = item.title.trim();

    if (isInputString(item.description) && item.description.trim())
      detail.description = item.description.trim();

    if (isInputString(item.author) && item.author.trim()) detail.author = item.author.trim();
    const cssVars = sanitizeCssVars(item.cssVars);

    if (cssVars) detail.cssVars = cssVars;

    const categories = [
      ...(Array.isArray(item.categories) ? item.categories : []),
      ...(isInputString(item.category) ? [item.category] : []),
    ].flatMap((value) => (isInputString(value) && value.trim() ? [value.trim()] : []));

    if (categories.length) detail.categories = [...new Set(categories)];

    for (const field of ["dependencies", "devDependencies", "registryDependencies"]) {
      const values = Array.isArray(item[field])
        ? item[field]
            .filter((value) => isInputString(value) && value.trim())
            .map((value) => value.trim())
        : [];

      if (values.length) detail[field] = values;
    }

    const files = Array.isArray(item.files)
      ? item.files
          .filter((file) => file && isInputObject(file))
          .map((file) => {
            const pathValue = isInputString(file.path) ? file.path.trim() : "";
            const typeValue = isInputString(file.type) ? file.type.trim() : "";

            const target =
              isInputString(file.target) && file.target.trim() ? file.target.trim() : null;

            if (!pathValue || !typeValue) return null;

            return target
              ? { path: pathValue, type: typeValue, target }
              : { path: pathValue, type: typeValue };
          })
          .filter(Boolean)
      : [];

    if (files.length) detail.files = files;

    details.push(detail);
  }

  return details;
}

export function mergeCatalogItems(previous = {}, fresh = {}, failures = []) {
  const output = { ...fresh };

  for (const failure of failures) {
    const namespace = failure?.namespace;

    if (!namespace || fresh[namespace] || !previous[namespace]) continue;
    output[namespace] = previous[namespace];
  }

  return Object.fromEntries(Object.entries(output).sort(([a], [b]) => a.localeCompare(b)));
}

export function buildCatalogCoverageFacts(atlas = {}, itemSummaries = [], evidence = null) {
  const hasReviewedItems = Array.isArray(itemSummaries) && itemSummaries.length > 0;
  const hasCatalogEvidence = evidence?.status === "available" || evidence?.status === "stale";

  const coverageStatus =
    hasReviewedItems || hasCatalogEvidence
      ? "verified"
      : isInputString(atlas.coverage_status)
        ? atlas.coverage_status
        : "unverified";

  const confidence =
    hasReviewedItems || hasCatalogEvidence
      ? "high"
      : isInputString(atlas.confidence)
        ? atlas.confidence
        : "unknown";

  const evidenceStatus =
    evidence?.status === "available"
      ? "catalog"
      : evidence?.status === "stale"
        ? "stale-catalog"
        : "none";

  return {
    coverage_status: coverageStatus,
    confidence,
    comparison_evidence: evidenceStatus,
    catalog_item_count: Number.isFinite(evidence?.item_count) ? evidence.item_count : 0,
    catalog_evidence_url: isInputString(evidence?.catalog_url) ? evidence.catalog_url : "",
  };
}

export function mergeCatalogEvidence(previous = {}, fresh = {}, failures = []) {
  const output = {};

  for (const [namespace, entry] of Object.entries(previous)) {
    if (!entry || !isInputObject(entry)) continue;
    const { component_tags: _retired, ...safe } = entry;
    output[namespace] = safe;
  }

  for (const [namespace, entry] of Object.entries(fresh)) {
    if (!entry || !isInputObject(entry)) continue;
    const { component_tags: _retired, ...safe } = entry;
    output[namespace] = safe;
  }

  for (const failure of failures) {
    const namespace = failure?.namespace;

    if (!namespace || fresh[namespace] || !output[namespace]) continue;
    output[namespace] = { ...output[namespace], status: "stale" };
  }

  return Object.fromEntries(Object.entries(output).sort(([a], [b]) => a.localeCompare(b)));
}

function normalizeNamespace(value) {
  if (!isInputString(value) || !value.trim()) return "";
  const valueLower = value.trim().toLowerCase();

  return valueLower.startsWith("@") ? valueLower : `@${valueLower}`;
}

/** Resolve duplicate index names against their single official item endpoint. */
async function resolveDuplicateCatalogItems(catalog, catalogUrl, fetchImpl) {
  const supported = new Set(DISCOVERABLE_REGISTRY_ITEM_TYPES);
  const byName = new Map();

  for (const item of catalog.items) {
    if (!isInputString(item?.name) || !supported.has(item.type)) continue;
    const matches = byName.get(item.name) ?? [];

    matches.push(item);
    byName.set(item.name, matches);
  }

  const duplicates = [...byName].filter(([, items]) => items.length > 1);

  if (!duplicates.length) return catalog;

  const replacements = new Map();

  for (const [name, candidates] of duplicates) {
    const itemUrl = rawItemUrlFromCatalogUrl(catalogUrl, name);

    if (!itemUrl) throw new Error("ambiguous-registry-identity");

    const response = await fetchImpl(itemUrl);

    if (!response.ok) throw new Error("ambiguous-registry-identity");

    const authoritative = await response.json();

    if (
      authoritative?.name !== name ||
      !candidates.some((candidate) => candidate.type === authoritative.type)
    ) {
      throw new Error("ambiguous-registry-identity");
    }

    replacements.set(name, authoritative);
  }

  const kept = new Set();

  const items = catalog.items.flatMap((item) => {
    if (!replacements.has(item.name)) return [item];

    if (kept.has(item.name)) return [];

    kept.add(item.name);

    return [replacements.get(item.name)];
  });

  return { ...catalog, items };
}

async function fetchCatalog(registry, fetchImpl, previous, now) {
  const namespace = normalizeNamespace(registry?.name);
  const candidates = deriveCatalogCandidates(registry?.url);
  const attempts = [];
  const prior = candidates.findIndex((candidate) => candidate.catalogUrl === previous?.catalog_url);

  if (prior > 0) candidates.unshift(...candidates.splice(prior, 1));

  if (!namespace || candidates.length === 0) {
    return { failure: { namespace, reason: "unsupported-template" }, attempts };
  }

  let lastFailure = { namespace, reason: "fetch-error", catalog_url: candidates[0].catalogUrl };

  for (const candidate of candidates) {
    const { catalogUrl } = candidate;
    let finalUrl = catalogUrl;

    const fail = (reason) => {
      lastFailure = { namespace, reason, catalog_url: finalUrl };
      attempts.push({ requested_url: catalogUrl, resolved_url: finalUrl, reason });
    };

    try {
      const response = await fetchImpl(catalogUrl);
      finalUrl = response.url || catalogUrl;

      if (!response.ok) {
        fail(`http-${response.status}`);

        if ([401, 402, 403, 429].includes(response.status)) break;

        continue;
      }

      let catalog;

      try {
        catalog = await response.json();
      } catch {
        fail(
          response.url && new URL(response.url).origin !== new URL(catalogUrl).origin
            ? "redirect-non-catalog"
            : "invalid-json",
        );
        continue;
      }

      if (!Array.isArray(catalog?.items)) {
        fail("invalid-registry-catalog");
        continue;
      }

      const incomplete = catalogCompleteness(catalog, registry, previous, now);

      if (incomplete) {
        fail(incomplete);
        continue;
      }

      const resolvedCatalogUrl = finalUrl;

      const resolved = await resolveDuplicateCatalogItems(catalog, resolvedCatalogUrl, fetchImpl);

      attempts.push({ requested_url: catalogUrl, resolved_url: finalUrl, reason: "verified" });

      return {
        attempts,
        evidence: buildCatalogEvidence(
          namespace,
          registry.url,
          resolved,
          new Date().toISOString(),
          resolvedCatalogUrl,
        ),
        items: buildCompactCatalogItems(resolved, resolvedCatalogUrl),
        details: buildRegistryItemDetailBundle(resolved),
        itemReleases: collectItemReleaseDeclarations(
          namespace,
          catalog,
          resolvedCatalogUrl,
          DISCOVERABLE_REGISTRY_ITEM_TYPES,
        ),
        publication: catalogPublicationRows(
          namespace,
          catalog,
          resolvedCatalogUrl,
          DISCOVERABLE_REGISTRY_ITEM_TYPES,
        ),
      };
    } catch (error) {
      const errorName =
        error?.message === "ambiguous-registry-identity"
          ? "ambiguous-registry-identity"
          : (error?.name ?? "fetch-error");

      const reason =
        errorName === "TimeoutError"
          ? "timeout"
          : errorName === "TypeError"
            ? "network-error"
            : errorName;

      fail(reason);
    }
  }

  return { failure: lastFailure, attempts };
}

export function classifyCatalogFailureReason(reason) {
  if (reason === "unsupported-template") return "template-unsupported";

  if (reason === "redirect-non-catalog") return "endpoint-changed";

  if (["incomplete-catalog", "catalog-count-disagreement"].includes(reason))
    return "incomplete-catalog";

  if (
    reason === "invalid-json" ||
    reason === "invalid-registry-catalog" ||
    reason === "ambiguous-registry-identity"
  )
    return "invalid-response";

  if (["http-401", "http-402", "http-403"].includes(reason)) return "access-restricted";

  if (
    reason === "http-429" ||
    reason === "timeout" ||
    reason === "network-error" ||
    /^http-5\d\d$/.test(reason)
  ) {
    return "transient-network";
  }

  if (reason === "http-400" || reason === "http-404") return "catalog-root-unavailable";

  return "other";
}

export async function syncCatalogEvidenceForRegistries(
  registries,
  {
    previous = {},
    previousItems = {},
    concurrency = 16,
    timeoutMs = 8000,
    fetchImpl = fetch,
    cacheDir,
    temporalMappings,
  } = {},
) {
  if (!Array.isArray(registries)) throw new Error("Registry directory must be an array.");
  const request = createConditionalFetch({ cacheDir, fetchImpl, timeoutMs });
  const now = Date.now();
  const queue = prioritizeRegistryChecks(registries, previous, now);
  const attemptsByNamespace = new Map();
  const fresh = {};
  const freshItems = {};
  const freshDetails = {};
  const publication = [];
  const itemReleaseRows = [];
  const itemReleaseMappings = [];
  const failures = [];
  let itemCount = 0;

  async function worker() {
    while (queue.length > 0) {
      const registry = queue.shift();
      const namespace = normalizeNamespace(registry.name);

      const result = await fetchCatalog(
        effectiveRegistrySource(registry),
        request,
        previous[namespace],
        now,
      );

      attemptsByNamespace.set(namespace, result.attempts);

      if (result.evidence) {
        fresh[result.evidence.namespace] = result.evidence;
        freshItems[result.evidence.namespace] = result.items ?? [];
        freshDetails[result.evidence.namespace] = result.details ?? [];
        publication.push(...(result.publication ?? []));
        itemReleaseRows.push(...result.itemReleases.rows);
        itemReleaseMappings.push(...result.itemReleases.mappings);
        itemCount += result.evidence.item_count;
      } else if (result.failure) failures.push(result.failure);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, registries.length) }, worker));
  const officialNames = new Set(registries.map((registry) => normalizeNamespace(registry.name)));

  const currentEvidence = Object.fromEntries(
    Object.entries(previous).filter(([namespace]) => officialNames.has(namespace)),
  );

  const evidence = mergeCatalogEvidence(currentEvidence, fresh, failures);
  const itemsByNamespace = mergeCatalogItems(previousItems, freshItems, failures);
  const staleCount = Object.values(evidence).filter((item) => item.status === "stale").length;

  const discoverableItemCount = Object.values(itemsByNamespace).reduce(
    (count, items) => count + (Array.isArray(items) ? items.length : 0),
    0,
  );

  const sortedFailures = failures
    .map((failure) => ({
      ...failure,
      failure_class: classifyCatalogFailureReason(failure.reason),
    }))
    .sort((a, b) => String(a.namespace).localeCompare(String(b.namespace)));

  const failureClassCounts = {};

  for (const failure of sortedFailures) {
    failureClassCounts[failure.failure_class] =
      (failureClassCounts[failure.failure_class] ?? 0) + 1;
  }

  const external = temporalMappings
    ? await collectCatalogTemporalEvidence(
        registries,
        fresh,
        freshItems,
        temporalMappings,
        request,
        itemReleaseMappings,
      )
    : {
        rows: [],
        report: {
          mapped_registry_count: 0,
          request_count: 0,
          unique_request_count: 0,
          accepted_claim_count: 0,
          failure_count: 0,
          failures: [],
        },
      };

  await pruneConditionalCache(cacheDir);

  const failureByNamespace = new Map(sortedFailures.map((failure) => [failure.namespace, failure]));

  const reconciliation = Object.fromEntries(
    registries.map((registry) => {
      const name = normalizeNamespace(registry.name);

      return [
        name,
        reconcileRegistryHealth(
          registry,
          evidence[name],
          failureByNamespace.get(name),
          attemptsByNamespace.get(name) ?? [],
          now,
        ),
      ];
    }),
  );

  const report = {
    reconciliation,
    temporal_evidence: {
      ...external.report,
      publication_claim_count: publication.length,
      item_release_claim_count:
        itemReleaseRows.length +
        external.rows.filter((row) => row[1] && row[2] === "release").length,
    },
    generated_at: new Date().toISOString(),
    registry_count: registries.length,
    fetched_catalog_count: Object.keys(fresh).length,
    fetched_item_count: itemCount,
    discoverable_item_count: discoverableItemCount,
    evidence_registry_count: Object.keys(evidence).length,
    stale_registry_count: staleCount,
    failure_count: sortedFailures.length,
    failure_class_counts: failureClassCounts,
    failures: sortedFailures,
  };

  return {
    evidence,
    itemsByNamespace,
    freshDetailsByNamespace: freshDetails,
    publication,
    temporal: [...itemReleaseRows, ...external.rows],
    report,
  };
}

function parseArgs(argv) {
  const options = { concurrency: 16, timeoutMs: 8000, namespaces: [] };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--concurrency")
      options.concurrency = Math.max(1, Number(argv[++index]) || options.concurrency);
    else if (arg === "--timeout-ms")
      options.timeoutMs = Math.max(1000, Number(argv[++index]) || options.timeoutMs);
    else if (arg === "--namespace") {
      const namespace = argv[++index];

      if (!namespace?.startsWith("@")) throw new Error("--namespace requires an @namespace");

      options.namespaces.push(namespace);
    } else throw new Error(`Unknown argument: ${arg}`);
  }

  return options;
}

async function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  const options = parseArgs(argv);
  const core = openAtlasCoreDatabase(cwd);

  try {
    const state = await readAtlasState(core);
    const registries = state.rawRegistries;

    if (!Array.isArray(registries) || registries.length === 0) {
      throw new Error("The Atlas database does not contain the official registry directory");
    }

    const selected = options.namespaces.length
      ? registries.filter((registry) => options.namespaces.includes(registry.name))
      : registries;

    if (options.namespaces.some((name) => !selected.some((registry) => registry.name === name)))
      throw new Error("Unknown registry namespace");

    const result = await syncCatalogEvidenceForRegistries(selected, {
      previous: state.catalogEvidence,
      previousItems: state.catalog?.registries ?? {},
      concurrency: options.concurrency,
      timeoutMs: options.timeoutMs,
      cacheDir: ".instance/temporal-http-cache",
      temporalMappings: loadTemporalMappings(),
    });

    if (options.namespaces.length) {
      if (result.report.failure_count) throw new Error("Targeted source refresh failed");
      result.evidence = { ...state.catalogEvidence, ...result.evidence };
      result.itemsByNamespace = { ...state.catalog.registries, ...result.itemsByNamespace };
      result.report.discoverable_item_count = Object.values(result.itemsByNamespace).reduce(
        (count, items) => count + items.length,
        0,
      );
    }

    const projected = reconcileRefreshedCatalogClassifications(result.itemsByNamespace, {
      taxonomy: state.taxonomy,
      overlay: state.classificationOverlay,
      accessRules: state.accessRules ?? {},
      refreshedNamespaces: Object.keys(result.freshDetailsByNamespace),
    });

    await transaction(core, async (tx) => {
      await seedRecency(tx);
      await observeCatalogRecency(tx, result.freshDetailsByNamespace, result.report.generated_at);
      await recordPublicationEvidence(tx, result.publication, result.report.generated_at);
      await recordTemporalEvidence(tx, result.temporal, result.report.generated_at);
      await replaceCatalogEvidence(tx, result.evidence);
      await replaceCatalogSnapshot(tx, {
        meta: {
          source_url: state.runtime?.meta?.source_url ?? "database:raw-registries",
          generated_at: result.report.generated_at,
          registry_count: Object.keys(projected.itemsByNamespace).length,
          item_count: result.report.discoverable_item_count,
        },
        registries: projected.itemsByNamespace,
      });

      for (const [namespace, rows] of Object.entries(result.freshDetailsByNamespace)) {
        await replaceItemDetails(tx, namespace, rows);
      }

      await persistRetiredCatalogApprovals(tx, projected.retired, result.evidence);
      await persistRevalidatedCatalogApprovals(tx, projected.revalidated);
      const rawByNamespace = new Map(selected.map((registry) => [registry.name, registry]));

      const nextRegistries = state.runtime.registries.map((record) => {
        const raw = rawByNamespace.get(record.official.name);

        if (!raw) return record;

        const sourceEvidence = result.evidence[raw.name];

        const updated = projectRegistryMonitoring(
          projectRegistrySource(record, raw, sourceEvidence),
          result.report.reconciliation[raw.name],
        );

        return {
          ...updated,
          atlas: {
            ...updated.atlas,
            ...buildCatalogCoverageFacts(
              updated.atlas,
              updated.atlas?.item_summaries,
              sourceEvidence,
            ),
            catalog_status:
              sourceEvidence?.status === "available" || sourceEvidence?.status === "stale"
                ? "available"
                : updated.atlas?.item_summaries?.length
                  ? updated.atlas.catalog_status
                  : "unavailable",
          },
        };
      });

      if (nextRegistries.some((record, index) => record !== state.runtime.registries[index]))
        await replaceRegistrySnapshot(tx, { ...state.runtime, registries: nextRegistries });

      await putDocument(
        tx,
        options.namespaces.length ? "catalog-targeted-evidence-report" : "catalog-evidence-report",
        "sync-report",
        result.report,
      );
      await putDocument(
        tx,
        "catalog-classification-projection-report",
        "sync-report",
        projected.report,
      );
    });

    console.log(
      `Fetched ${result.report.fetched_catalog_count}/${result.report.registry_count} registry catalogs (${result.report.fetched_item_count} items).`,
    );
    console.log(
      `Comparable evidence retained for ${result.report.evidence_registry_count} registries; stale: ${result.report.stale_registry_count}; failures: ${result.report.failure_count}.`,
    );
  } finally {
    await core.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
