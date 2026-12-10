import { parseCatalogRecency } from "../catalog/catalogRecency";
import type { RawJsonInput } from "../jsonInput";
import { isInputNumber, isInputObject, isInputString } from "../inputChecks";
import { resolveRegistryItemRoute } from "./itemRoutes";
import { catalogTaxonomyNodeMap } from "../catalog/catalogTaxonomy";
import type { CatalogPolicy } from "../catalog/catalogPolicy";
import type {
  CatalogCanonicalKind,
  Registry,
  RegistryCatalogAccess,
  RegistryCatalogCanonical,
  RegistryCatalogIndex,
  RegistryCatalogItem,
  RegistryItemSummary,
  RegistryThemePreview,
  RegistryThemeSwatch,
} from "../registry.schema";

const DISCOVERABLE_REGISTRY_ITEM_TYPES = new Set([
  "registry:block",
  "registry:component",
  "registry:ui",
  "registry:page",
  "registry:item",
  "registry:style",
  "registry:theme",
  "registry:icon",
]);

const CATALOG_CANONICAL_KINDS = new Set<CatalogCanonicalKind>([
  "component",
  "block",
  "page",
  "template",
  "theme",
  "icon",
  "other",
]);

const CANONICAL_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;

const THEME_SWATCH_KEYS: readonly RegistryThemeSwatch[] = [
  "background",
  "foreground",
  "primary",
  "secondary",
  "accent",
  "muted",
  "card",
];

type ParsedCatalogBuckets = Record<string, RegistryCatalogItem[]>;

function parsedCatalogBuckets(
  raw: Record<string, RawJsonInput>,
  policy: CatalogPolicy,
): ParsedCatalogBuckets {
  const registries = new Map<string, RegistryCatalogItem[]>();

  for (const [namespace, rawItems] of Object.entries(raw)) {
    if (!namespace.startsWith("@") || !Array.isArray(rawItems)) {
      throw new Error("Registry catalog index validation failed: invalid registry bucket");
    }

    registries.set(
      namespace,
      rawItems
        .map((item) => parseCatalogItem(item, policy))
        .filter((item): item is RegistryCatalogItem => item !== null),
    );
  }

  return Object.fromEntries(registries);
}

export function parseRegistryCatalogIndex(
  value: RawJsonInput,
  policy: CatalogPolicy,
): RegistryCatalogIndex {
  if (!isRecord(value) || !isRecord(value.meta) || !isRecord(value.registries)) {
    throw new Error(
      "Registry catalog index validation failed: expected meta and registries objects",
    );
  }

  const registryCount = numberValue(value.meta.registry_count);
  const itemCount = numberValue(value.meta.item_count);

  if (registryCount === null || itemCount === null) {
    throw new Error("Registry catalog index validation failed: invalid counts");
  }

  const registries = parsedCatalogBuckets(value.registries, policy);
  const parsedItemCount = Object.values(registries).reduce((sum, items) => sum + items.length, 0);

  if (Object.keys(registries).length !== registryCount || parsedItemCount !== itemCount) {
    throw new Error(
      "Registry catalog index validation failed: metadata counts do not match content",
    );
  }

  return {
    meta: {
      source_url: optionalString(value.meta.source_url),
      source: optionalString(value.meta.source),
      synced_at: optionalString(value.meta.synced_at),
      generated_at: optionalString(value.meta.generated_at),
      registry_count: registryCount,
      item_count: itemCount,
    },
    registries,
  };
}

export function findRegistryCatalogItem(
  index: RegistryCatalogIndex,
  namespace: string,
  slug: string,
): RegistryCatalogItem | undefined {
  const wanted = registryCatalogItemIdentity(slug);

  return index.registries[namespace]?.find(
    (item) => registryCatalogItemIdentity(item.name) === wanted,
  );
}

export function compactCatalogItemToSummary(
  registry: Registry,
  item: RegistryCatalogItem,
): RegistryItemSummary {
  const routeUrl = catalogItemRouteUrl(registry, item);
  const evidenceUrl = registry.atlas?.catalogEvidenceUrl;
  const pathLeaf = item.name.split("/").filter(Boolean).at(-1) ?? item.name;

  return {
    name: item.title ?? pathLeaf,
    slug: item.name,
    title: item.title,
    description: item.description,
    author: item.author,
    type: item.type,
    category: item.categories?.[0],
    source: "registry-catalog-index",
    provenance: evidenceUrl ?? "machine-readable registry catalog",
    catalogStatus: "available",
    confidence: "high",
    routeEligible: routeUrl !== undefined,
    rawItemUrl: routeUrl,
    evidenceUrl,
  };
}

function catalogItemRouteUrl(registry: Registry, item: RegistryCatalogItem): string | undefined {
  if (!registry.mirror) return undefined;

  const route = resolveRegistryItemRoute(
    registry.name,
    registry.mirror.registryUrlTemplate,
    item.name,
    item.rawItemUrl,
  );

  return route.status === "available" ? route.url : undefined;
}

function parseStringArray(
  value: RawJsonInput,
  field: "categories" | "sourceGroups",
): string[] | undefined {
  if (value === undefined) return undefined;
  const nonempty = field === "sourceGroups";

  if (
    !Array.isArray(value) ||
    value.some((item) => !isInputString(item) || (nonempty && !item.trim()))
  ) {
    throw new Error(
      field === "categories"
        ? "Registry catalog index validation failed: item categories must be strings"
        : "Registry catalog index validation failed: item sourceGroups must be non-empty strings",
    );
  }

  return value.map((item: string) => item.trim()).filter((value) => nonempty || !!value);
}

function parseItemFileCount(value: RawJsonInput): number | null {
  if (value === undefined) return null;
  const count = numberValue(value);

  if (count === null || !Number.isInteger(count)) {
    throw new Error(
      "Registry catalog index validation failed: item fileCount must be a non-negative integer",
    );
  }

  return count;
}

function optionalCatalogTextFields(
  value: Record<string, RawJsonInput>,
): Pick<RegistryCatalogItem, "rawItemUrl" | "title" | "description" | "author"> {
  const title = optionalString(value.title);
  const rawItemUrl = optionalString(value.rawItemUrl);
  const description = optionalString(value.description);
  const author = optionalString(value.author);

  const fields: Pick<RegistryCatalogItem, "rawItemUrl" | "title" | "description" | "author"> = {};

  if (rawItemUrl) fields.rawItemUrl = rawItemUrl;

  if (title) fields.title = title;

  if (description) fields.description = description;

  if (author) fields.author = author;

  return fields;
}

function optionalTaxonomyFields(
  value: Record<string, RawJsonInput>,
  policy: CatalogPolicy,
): Pick<RegistryCatalogItem, "categories" | "kind" | "canonical"> {
  const categories = parseStringArray(value.categories, "categories");
  const kind = value.kind === undefined ? undefined : parseCanonicalKind(value.kind);

  const canonical =
    value.canonical === undefined ? undefined : parseCanonical(value.canonical, policy);

  const fields: Pick<RegistryCatalogItem, "categories" | "kind" | "canonical"> = {};

  if (categories?.length) fields.categories = categories;

  if (kind) fields.kind = kind;

  if (canonical) fields.canonical = canonical;

  return fields;
}

function optionalSourceFields(
  value: Record<string, RawJsonInput>,
): Pick<RegistryCatalogItem, "sourceGroups" | "access"> {
  const sourceGroups = parseStringArray(value.sourceGroups, "sourceGroups");
  const access = value.access === undefined ? undefined : parseAccess(value.access);

  const fields: Pick<RegistryCatalogItem, "sourceGroups" | "access"> = {};

  if (sourceGroups?.length) fields.sourceGroups = sourceGroups;

  if (access) fields.access = access;

  return fields;
}

function optionalClassificationFields(value: Record<string, RawJsonInput>, policy: CatalogPolicy) {
  return { ...optionalTaxonomyFields(value, policy), ...optionalSourceFields(value) };
}

function optionalPreviewFields(
  value: Record<string, RawJsonInput>,
): Pick<RegistryCatalogItem, "fileCount" | "themePreview"> {
  const fileCount = parseItemFileCount(value.fileCount);

  const themePreview =
    value.themePreview === undefined ? undefined : parseThemePreview(value.themePreview);

  const fields: Pick<RegistryCatalogItem, "fileCount" | "themePreview"> = {};

  if (fileCount !== null) fields.fileCount = fileCount;

  if (themePreview) fields.themePreview = themePreview;

  return fields;
}

function optionalCatalogMetadataFields(value: Record<string, RawJsonInput>, policy: CatalogPolicy) {
  return { ...optionalClassificationFields(value, policy), ...optionalPreviewFields(value) };
}

function optionalCatalogItemFields(value: Record<string, RawJsonInput>, policy: CatalogPolicy) {
  return { ...optionalCatalogTextFields(value), ...optionalCatalogMetadataFields(value, policy) };
}

function parseCatalogItem(value: RawJsonInput, policy: CatalogPolicy): RegistryCatalogItem | null {
  if (!isRecord(value)) {
    throw new Error("Registry catalog index validation failed: item is not an object");
  }

  const type = optionalString(value.type);

  if (!type) {
    throw new Error("Registry catalog index validation failed: item requires a type");
  }

  if (!DISCOVERABLE_REGISTRY_ITEM_TYPES.has(type)) return null;

  const name = optionalString(value.name);

  if (!name) {
    throw new Error("Registry catalog index validation failed: discoverable item requires a name");
  }

  const recency = parseCatalogRecency(value.recency);

  const item: RegistryCatalogItem = { name, type, ...optionalCatalogItemFields(value, policy) };

  if (recency) item.recency = recency;

  return item;
}

function isApprovedCanonicalKind(value: string): value is CatalogCanonicalKind {
  return [...CATALOG_CANONICAL_KINDS].some((kind) => kind === value);
}

function parseCanonicalKind(value: RawJsonInput): CatalogCanonicalKind {
  if (!isInputString(value) || !isApprovedCanonicalKind(value)) {
    throw new Error("Registry catalog index validation failed: item kind is invalid");
  }

  return value;
}

function validatedCanonicalPrimary(value: RawJsonInput): string | null {
  if (value === null) return null;
  const primary = optionalString(value);

  if (!primary)
    throw new Error("Registry catalog index validation failed: item canonical primary is invalid");

  return primary;
}

function validatedCanonicalPath(value: RawJsonInput): string[] {
  if (
    !Array.isArray(value) ||
    value.some((id) => !isInputString(id) || !CANONICAL_ID_PATTERN.test(id))
  ) {
    throw new Error("Registry catalog index validation failed: item canonical path is invalid");
  }

  // SAFETY: The value is checked against the matching supported schema or finite enum before this narrow type is used.
  return [...value] as string[];
}

function verifyCanonicalAncestors(path: string[]): void {
  for (let index = 0; index < path.length; index += 1) {
    verifyCanonicalAncestor(path[index]!, path[index - 1]);
  }
}

function verifyCanonicalAncestor(id: string, parent: string | undefined): void {
  if (parent === undefined) {
    if (id.includes("/"))
      throw new Error(
        "Registry catalog index validation failed: item canonical path must start at a root",
      );

    return;
  }

  if (!id.startsWith(parent + "/") || id.split("/").length !== parent.split("/").length + 1)
    throw new Error(
      "Registry catalog index validation failed: item canonical path must be hierarchical",
    );
}

function verifyCanonicalHierarchy(path: string[], primary: string | null): void {
  if (primary === null) {
    if (path.length)
      throw new Error(
        "Registry catalog index validation failed: item canonical path must be empty when primary is null",
      );

    return;
  }

  if (!CANONICAL_ID_PATTERN.test(primary) || !path.length || path.at(-1) !== primary) {
    throw new Error(
      "Registry catalog index validation failed: item canonical path must end at primary",
    );
  }

  verifyCanonicalAncestors(path);
}

function verifyApprovedCanonicalPath(
  path: string[],
  primary: string | null,
  policy: CatalogPolicy,
): void {
  const taxonomy = policy.taxonomy;

  if (!taxonomy || primary === null) return;
  const approved = catalogTaxonomyNodeMap(taxonomy).get(primary);

  if (!approved)
    throw new Error("Registry catalog index validation failed: unknown canonical taxonomy node");

  const approvedPath = primary
    .split("/")
    .map((_, index, parts) => parts.slice(0, index + 1).join("/"));

  if (approvedPath.length !== path.length || approvedPath.some((id, index) => id !== path[index])) {
    throw new Error(
      "Registry catalog index validation failed: item canonical path does not match approved taxonomy",
    );
  }
}

function parseCanonicalLabels(
  value: RawJsonInput,
  primary: string | null,
  policy: CatalogPolicy,
): string[] {
  if (!Array.isArray(value)) {
    throw new Error("Registry catalog index validation failed: canonical labels must be an array");
  }

  const labels = validatedCanonicalPath(value);
  const nodes = catalogTaxonomyNodeMap(policy.taxonomy);

  if (
    new Set(labels).size !== labels.length ||
    labels.some((id) => !nodes.has(id)) ||
    (primary === null ? labels.length !== 0 : !labels.includes(primary))
  ) {
    throw new Error("Registry catalog index validation failed: invalid canonical labels");
  }

  return labels;
}

function parseCanonical(value: RawJsonInput, policy: CatalogPolicy): RegistryCatalogCanonical {
  if (!isRecord(value)) {
    throw new Error("Registry catalog index validation failed: item canonical must be an object");
  }

  const taxonomyVersion = optionalString(value.taxonomyVersion);

  if (!taxonomyVersion) {
    throw new Error(
      "Registry catalog index validation failed: item canonical taxonomyVersion is required",
    );
  }

  const configuredTaxonomy = policy.taxonomy;

  if (configuredTaxonomy && taxonomyVersion !== configuredTaxonomy.version) {
    throw new Error(
      "Registry catalog index validation failed: item canonical taxonomy version is not the approved runtime taxonomy",
    );
  }

  const primary = validatedCanonicalPrimary(value.primary);
  const path = validatedCanonicalPath(value.path);
  verifyCanonicalHierarchy(path, primary);
  verifyApprovedCanonicalPath(path, primary, policy);

  const labels =
    value.labels === undefined ? undefined : parseCanonicalLabels(value.labels, primary, policy);

  const result: RegistryCatalogCanonical = { taxonomyVersion, primary, path };

  if (labels !== undefined) result.labels = labels;

  return result;
}

function parseAccess(value: RawJsonInput): RegistryCatalogAccess {
  if (!isRecord(value) || (value.normalized !== "free" && value.normalized !== "paid")) {
    throw new Error(
      "Registry catalog index validation failed: item access normalized value is invalid",
    );
  }

  const sourceLabel = optionalString(value.sourceLabel);

  if (!sourceLabel) {
    throw new Error(
      "Registry catalog index validation failed: item access sourceLabel is required",
    );
  }

  return { normalized: value.normalized, sourceLabel };
}

function parseThemeSwatches(
  value: RawJsonInput,
  mode: "light" | "dark",
): Partial<Record<RegistryThemeSwatch, string>> | undefined {
  if (value === undefined) return undefined;

  if (!isRecord(value)) {
    throw new Error(
      `Registry catalog index validation failed: themePreview.${mode} must be an object`,
    );
  }

  const swatches: Partial<Record<RegistryThemeSwatch, string>> = {};

  for (const [key, raw] of Object.entries(value)) {
    if (!isThemeSwatch(key)) {
      throw new Error(`Registry catalog index validation failed: unsupported theme swatch ${key}`);
    }

    const swatch = optionalString(raw);

    if (!swatch)
      throw new Error(
        `Registry catalog index validation failed: theme swatch ${key} must be a string`,
      );
    swatches[key] = swatch;
  }

  return Object.keys(swatches).length ? swatches : undefined;
}

function parseThemePreview(value: RawJsonInput): RegistryThemePreview | undefined {
  if (!isRecord(value)) {
    throw new Error(
      "Registry catalog index validation failed: item themePreview must be an object",
    );
  }

  const light = parseThemeSwatches(value.light, "light");
  const dark = parseThemeSwatches(value.dark, "dark");

  if (!light && !dark) return undefined;
  const preview: RegistryThemePreview = {};

  if (light) preview.light = light;

  if (dark) preview.dark = dark;

  return preview;
}

export function registryCatalogItemIdentity(value: string): string {
  return value.trim().toLowerCase();
}

function optionalString(value: RawJsonInput): string | undefined {
  return isInputString(value) && value.trim() ? value.trim() : undefined;
}

function isThemeSwatch(value: string): value is RegistryThemeSwatch {
  return THEME_SWATCH_KEYS.some((key) => key === value);
}

function numberValue(value: RawJsonInput): number | null {
  return isInputNumber(value) && Number.isFinite(value) && value >= 0 ? value : null;
}

function isRecord(value: RawJsonInput): value is Record<string, RawJsonInput> {
  return isInputObject(value) && value !== null && !Array.isArray(value);
}
