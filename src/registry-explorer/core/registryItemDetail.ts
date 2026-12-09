import type { RawJsonInput } from "./jsonInput";

/** Named map contract for dynamic keys in this module. */
type OutputLookupContract = {
  theme?: Record<string, string>;
  light?: Record<string, string>;
  dark?: Record<string, string>;
};

import { isInputObject, isInputString } from "./inputChecks";
import { getInstallActionState } from "./install/installActions.ts";
import { resolveCatalogSourcePage } from "./routes/catalogSourcePage.ts";
import type { CatalogPolicy } from "./catalog/catalogPolicy";
import {
  compactCatalogItemToSummary,
  findRegistryCatalogItem,
} from "./routes/registryCatalogIndex.ts";
import { resolveRegistryItemRoute, type ResolvedItemRoute } from "./routes/itemRoutes.ts";
import type {
  InstallActionState,
  CoverageConfidence,
  Registry,
  RegistryCatalogIndex,
  RegistryCssVars,
  RegistryItemSummary,
  RegistrySourcePage,
  RegistryItemSummaryFile,
} from "./registry.schema.ts";

type RegistryItemDetailErrorStatus =
  | "route-unavailable"
  | "not-found"
  | "fetch-error"
  | "invalid-json"
  | "invalid-schema";

export interface RegistryItemDetail {
  registry: Registry;
  summary: RegistryItemSummary;
  namespace: string;
  slug: string;
  name: string;
  title: string;
  description: string | null;
  author: string | null;
  cssVars: RegistryCssVars | null;
  type: string | null;
  category: string | null;
  catalogStatus: RegistryItemSummary["catalogStatus"];
  confidence: CoverageConfidence | "unknown";
  source: string;
  provenance: string;
  route: ResolvedItemRoute;
  installAction: InstallActionState;
  docsUrl: string | null;
  sourcePage?: RegistrySourcePage;
  evidenceUrl: string | null;
  componentPageUrl: string | null;
  dependencies: readonly string[];
  devDependencies: readonly string[];
  registryDependencies: readonly string[];
  files: readonly RegistryItemSummaryFile[];
  warnings: readonly string[];
  loadedFromJson: boolean;
  /** Internal agent/maintainer data only. Do not render this in the normal user UI. */
  rawSource?: unknown;
}

export type RegistryItemDetailResult =
  | {
      status: "loaded";
      detail: RegistryItemDetail;
      message: null;
    }
  | {
      status: "summary-only";
      detail: RegistryItemDetail;
      message: string;
    }
  | {
      status: RegistryItemDetailErrorStatus;
      detail: RegistryItemDetail | null;
      message: string;
      reason: string;
    };

interface NormalizedRegistryItemDetailJson {
  name?: string;
  title?: string;
  description?: string;
  author?: string;
  cssVars?: RegistryCssVars;
  type?: string;
  category?: string;
  dependencies: readonly string[];
  devDependencies: readonly string[];
  registryDependencies: readonly string[];
  files: readonly RegistryItemSummaryFile[];
}

function resolvedDetailPayload(
  base: RegistryItemDetail,
  sourceJson?: RawJsonInput,
): RegistryItemDetailResult {
  if (base.route.status !== "available") {
    return {
      status: "route-unavailable",
      detail: base,
      message: "Item route unavailable.",
      reason: base.route.status,
    };
  }

  if (sourceJson === undefined) {
    return {
      status: "summary-only",
      detail: base,
      message: "Full item JSON was not loaded; showing catalog summary details.",
    };
  }

  const normalized = normalizeRegistryItemDetailJson(sourceJson);

  if (!normalized.valid) {
    return {
      status: "invalid-schema",
      detail: base,
      message: "Registry item data did not match the expected safe shape.",
      reason: normalized.reason,
    };
  }

  return {
    status: "loaded",
    detail: mergeDetailJson(base, normalized.item, sourceJson),
    message: null,
  };
}

export function resolveRegistryItemDetailFromSummary(
  registries: readonly Registry[],
  namespace: string | null | undefined,
  itemSlug: string | null | undefined,
  sourceJson?: RawJsonInput,
): RegistryItemDetailResult {
  const registryName = namespace?.trim() ?? "";
  const slug = itemSlug?.trim() ?? "";

  const registry = registries.find((item) => item.name === registryName);

  if (!registry) {
    return notFound("Registry not found.", "missing-registry");
  }

  const summary = registry.itemSummaries?.find((item) => item.slug === slug);

  if (!summary) {
    return notFound("Item not found in registry catalog.", "missing-item");
  }

  return resolvedDetailPayload(buildBaseDetail(registry, summary), sourceJson);
}

function sourcePageForSummary(
  registry: Registry,
  compact: ReturnType<typeof findRegistryCatalogItem>,
  catalogIndex: RegistryCatalogIndex,
  namespace: string,
  slug: string,
  policy: CatalogPolicy,
): RegistrySourcePage | undefined {
  return compact
    ? resolveCatalogSourcePage(catalogIndex, registry, compact, policy)
    : catalogIndex.sourcePages?.[namespace + "/" + slug];
}

export function resolveRegistryItemDetailFromCatalogIndex(
  registries: readonly Registry[],
  catalogIndex: RegistryCatalogIndex,
  namespace: string | null | undefined,
  itemSlug: string | null | undefined,
  policy: CatalogPolicy,
  sourceJson?: RawJsonInput,
): RegistryItemDetailResult {
  const registryName = normalizedDetailIdentity(namespace);
  const slug = normalizedDetailIdentity(itemSlug);
  const registry = registries.find((item) => item.name === registryName);

  if (!registry) return notFound("Registry not found.", "missing-registry");

  const compactItem = findRegistryCatalogItem(catalogIndex, registryName, slug);

  if (registry.itemSummaries?.some((item) => item.slug === slug)) {
    return withSourcePage(
      resolveRegistryItemDetailFromSummary(registries, registryName, slug, sourceJson),
      sourcePageForSummary(registry, compactItem, catalogIndex, registryName, slug, policy),
    );
  }

  if (!compactItem) return notFound("Item not found in registry catalog.", "missing-item");

  return resolvedCompactCatalogDetail(registry, compactItem, catalogIndex, policy, sourceJson);
}

function normalizedDetailIdentity(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

function resolvedCompactCatalogDetail(
  registry: Registry,
  compactItem: NonNullable<ReturnType<typeof findRegistryCatalogItem>>,
  catalogIndex: RegistryCatalogIndex,
  policy: CatalogPolicy,
  sourceJson?: RawJsonInput,
): RegistryItemDetailResult {
  const summary = compactCatalogItemToSummary(registry, compactItem);
  const base = buildBaseDetail(registry, summary);
  base.sourcePage = resolveCatalogSourcePage(catalogIndex, registry, compactItem, policy);

  return resolvedDetailPayload(base, sourceJson);
}

function withSourcePage(
  result: RegistryItemDetailResult,
  sourcePage: RegistrySourcePage | undefined,
): RegistryItemDetailResult {
  if (!sourcePage || !result.detail) return result;

  return { ...result, detail: { ...result.detail, sourcePage } };
}

function routeForSummary(registry: Registry, summary: RegistryItemSummary) {
  return summary.routeEligible
    ? resolveRegistryItemRoute(
        registry.name,
        registry.mirror?.registryUrlTemplate ?? "",
        summary.slug,
        summary.rawItemUrl,
      )
    : {
        status: "catalog-not-verified" as const,
        label: "Catalog not verified" as const,
        url: null,
      };
}

function summaryDisplayAttributes(summary: RegistryItemSummary) {
  return {
    name: summary.name,
    title: summary.title ?? summary.name,
    description: summary.description ?? null,
    author: summary.author ?? null,
    type: summary.type ?? null,
    category: summary.category ?? null,
  };
}

function summaryProvenanceAttributes(registry: Registry, summary: RegistryItemSummary) {
  const docsUrl = summary.docsUrl ?? null;

  return {
    catalogStatus: summary.catalogStatus,
    confidence: summary.confidence ?? registry.atlas?.confidence ?? "unknown",
    source: summary.source,
    provenance: summary.provenance,
    docsUrl,
    evidenceUrl: summary.evidenceUrl ?? null,
    componentPageUrl: docsUrl,
  };
}

function summaryDependencyAttributes(summary: RegistryItemSummary) {
  return {
    dependencies: summary.dependencies ?? [],
    devDependencies: summary.devDependencies ?? [],
    registryDependencies: summary.registryDependencies ?? [],
    files: summary.files ?? [],
    warnings: summary.warnings ?? [],
  };
}

function buildBaseDetail(registry: Registry, summary: RegistryItemSummary): RegistryItemDetail {
  const route = routeForSummary(registry, summary);

  const installAction = getInstallActionState({
    namespace: registry.name,
    itemSlug: summary.slug,
    routeEligible: summary.routeEligible,
    registryUrlTemplate: registry.mirror?.registryUrlTemplate,
    rawItemUrl: summary.rawItemUrl,
  });

  return {
    registry,
    summary,
    namespace: registry.name,
    slug: summary.slug,
    ...summaryDisplayAttributes(summary),
    cssVars: null,
    ...summaryProvenanceAttributes(registry, summary),
    ...summaryDependencyAttributes(summary),
    route,
    installAction,
    loadedFromJson: false,
  };
}

export function normalizeRegistryItemDetailJson(
  value: RawJsonInput,
): { valid: true; item: NormalizedRegistryItemDetailJson } | { valid: false; reason: string } {
  if (!isRecord(value)) {
    return { valid: false, reason: "item-json-not-object" };
  }

  const files = normalizeFiles(value.files);

  if (!files.valid) return { valid: false, reason: files.reason };

  const dependencies = normalizeStringArray(value.dependencies, "dependencies");

  if (!dependencies.valid) return { valid: false, reason: dependencies.reason };

  const devDependencies = normalizeStringArray(value.devDependencies, "devDependencies");

  if (!devDependencies.valid) return { valid: false, reason: devDependencies.reason };

  const registryDependencies = normalizeStringArray(
    value.registryDependencies,
    "registryDependencies",
  );

  if (!registryDependencies.valid) return { valid: false, reason: registryDependencies.reason };

  const cssVars = normalizeCssVars(value.cssVars);

  if (!cssVars.valid) return { valid: false, reason: cssVars.reason };

  return {
    valid: true,
    item: {
      name: optionalString(value.name),
      title: optionalString(value.title),
      description: optionalString(value.description),
      author: optionalString(value.author),
      cssVars: cssVars.value,
      type: optionalString(value.type),
      category: optionalString(value.category),
      dependencies: dependencies.items,
      devDependencies: devDependencies.items,
      registryDependencies: registryDependencies.items,
      files: files.items,
    },
  };
}

export function invalidJsonResult(
  detail: RegistryItemDetail | null,
  reason = "invalid-json",
): RegistryItemDetailResult {
  return {
    status: "invalid-json",
    detail,
    message: "Registry item JSON could not be parsed safely.",
    reason,
  };
}

export function fetchErrorResult(
  detail: RegistryItemDetail | null,
  reason = "fetch-error",
): RegistryItemDetailResult {
  return {
    status: "fetch-error",
    detail,
    message: "Registry item could not be loaded from the network.",
    reason,
  };
}

function mergeDetailJson(
  detail: RegistryItemDetail,
  item: NormalizedRegistryItemDetailJson,
  rawSource: RawJsonInput,
): RegistryItemDetail {
  return {
    ...detail,
    ...detailDisplayFields(detail, item),
    ...detailClassificationFields(detail, item),
    dependencies: item.dependencies,
    devDependencies: item.devDependencies,
    registryDependencies: item.registryDependencies,
    files: item.files,
    loadedFromJson: true,
    rawSource,
  };
}

function detailDisplayFields(detail: RegistryItemDetail, item: NormalizedRegistryItemDetailJson) {
  return {
    name: item.name ?? detail.name,
    title: item.title ?? item.name ?? detail.title,
    description: item.description ?? detail.description,
    author: item.author ?? detail.author,
  };
}

function detailClassificationFields(
  detail: RegistryItemDetail,
  item: NormalizedRegistryItemDetailJson,
) {
  return {
    cssVars: item.cssVars ?? detail.cssVars,
    type: item.type ?? detail.type,
    category: item.category ?? detail.category,
  };
}

function notFound(message: string, reason: string): RegistryItemDetailResult {
  return {
    status: "not-found",
    detail: null,
    message,
    reason,
  };
}

function normalizeStringArray(
  value: RawJsonInput,
  field: string,
): { valid: true; items: readonly string[] } | { valid: false; reason: string } {
  if (value === undefined) return { valid: true, items: [] };

  if (!Array.isArray(value)) return { valid: false, reason: `${field}-not-array` };

  if (!value.every((item) => isInputString(item)))
    return { valid: false, reason: `${field}-contains-non-string` };

  return { valid: true, items: value };
}

function normalizedCssVarMode(
  source: RawJsonInput,
  mode: "theme" | "light" | "dark",
):
  | { valid: true; swatches: Record<string, string> | undefined }
  | { valid: false; reason: string } {
  if (source === undefined) return { valid: true, swatches: undefined };

  if (!isRecord(source)) return { valid: false, reason: "css-vars-" + mode + "-not-object" };
  const swatches: Record<string, string> = {};

  for (const [key, item] of Object.entries(source)) {
    if (!key.trim() || !isInputString(item) || !item.trim()) {
      return { valid: false, reason: "css-vars-" + mode + "-contains-invalid-value" };
    }

    swatches[key] = item.trim();
  }

  return { valid: true, swatches: Object.keys(swatches).length ? swatches : undefined };
}

function normalizeCssVars(
  value: RawJsonInput,
): { valid: true; value: RegistryCssVars | undefined } | { valid: false; reason: string } {
  if (value === undefined) return { valid: true, value: undefined };

  if (!isRecord(value)) return { valid: false, reason: "css-vars-not-object" };

  const output: OutputLookupContract = {};

  for (const mode of ["theme", "light", "dark"] as const) {
    const parsed = normalizedCssVarMode(value[mode], mode);

    if (!parsed.valid) return { valid: false, reason: parsed.reason };

    if (parsed.swatches) output[mode] = parsed.swatches;
  }

  return { valid: true, value: Object.keys(output).length ? output : undefined };
}

function normalizeFiles(
  value: RawJsonInput,
): { valid: true; items: readonly RegistryItemSummaryFile[] } | { valid: false; reason: string } {
  if (value === undefined) return { valid: true, items: [] };

  if (!Array.isArray(value)) return { valid: false, reason: "files-not-array" };

  const files: RegistryItemSummaryFile[] = [];

  for (const file of value) {
    if (!isRecord(file)) return { valid: false, reason: "files-contains-non-object" };
    const path = optionalString(file.path);
    const type = optionalString(file.type);
    const target = optionalString(file.target);

    if (!path || !type) return { valid: false, reason: "file-missing-path-or-type" };
    files.push(target ? { path, type, target } : { path, type });
  }

  return { valid: true, items: files };
}

function optionalString(value: RawJsonInput): string | undefined {
  return isInputString(value) && value.trim().length > 0 ? value : undefined;
}

function isRecord(value: RawJsonInput): value is Record<string, RawJsonInput> {
  return isInputObject(value) && value !== null && !Array.isArray(value);
}
