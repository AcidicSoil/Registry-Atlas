import {
  compareRecency,
  isRecencySort,
  matchesRecencyWindow,
  type RecencyDays,
} from "../catalog/catalogRecency";
import { catalogRoutePath, type CatalogReviewedFilter, type CatalogSort } from "./catalogRoutes";
import { assetKindForCatalogItem, type CatalogAssetKind } from "../catalog/catalogCollections";
import { catalogTaxonomySearchValues } from "../catalog/catalogTaxonomy";
import {
  catalogComponentTypesForItem,
  type CatalogComponentType,
} from "../catalog/catalogComponentTypes";
import type { CatalogPolicy } from "../catalog/catalogPolicy";
import { registryCatalogItemIdentity } from "./registryCatalogIndex";
import { resolveCatalogSourcePage } from "./catalogSourcePage";
import type {
  Registry,
  RegistryCatalogIndex,
  RegistryCatalogItem,
  RegistryItemSummary,
  RegistrySourcePage,
} from "../registry.schema";

export interface CatalogComponent {
  id: string;
  namespace: string;
  registry: Registry;
  slug: string;
  displayName: string;
  title?: string;
  description?: string;
  author?: string;
  type: string;
  categories: readonly string[];
  fileCount?: number;
  themePreview?: RegistryCatalogItem["themePreview"];
  reviewed: boolean;
  reviewedSummary?: RegistryItemSummary;
  item: RegistryCatalogItem;
  routePath: string;
  sourcePage?: RegistrySourcePage;
  docsUrl?: string;
}

export interface CatalogQueryOptions {
  policy: CatalogPolicy;
  search?: string;
  author?: string;
  registryNames?: readonly string[];
  itemTypes?: readonly string[];
  categories?: readonly string[];
  componentTypes?: readonly CatalogComponentType[];
  assetKinds?: readonly CatalogAssetKind[];
  canonicalIds?: readonly string[];
  access?: readonly ("free" | "paid")[];
  reviewed?: CatalogReviewedFilter;
  sort?: CatalogSort;
  recencyDays?: RecencyDays;
  now?: number;
  page?: number;
  pageSize?: number;
  basePath?: string;
}

export interface CatalogQueryResult {
  items: CatalogComponent[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
}

interface CatalogFacetOption {
  value: string;
  count: number;
}

export interface CatalogFacetSummary {
  registries: CatalogFacetOption[];
  itemTypes: CatalogFacetOption[];
  categories: CatalogFacetOption[];
  componentTypes: CatalogFacetOption[];
  canonical: CatalogFacetOption[];
  access?: CatalogFacetOption[];
  reviewedCount: number;
  unreviewedCount: number;
}

const DEFAULT_PAGE_SIZE = 32;

const MAX_PAGE_SIZE = 100;

interface CatalogMatch {
  registry: Registry;
  item: RegistryCatalogItem;
  reviewed?: RegistryItemSummary;
}

/** The raw import retains duplicate source rows for integrity reporting. */
function* distinctCatalogItems(
  items: readonly RegistryCatalogItem[],
): Generator<RegistryCatalogItem> {
  const seen = new Set<string>();

  for (const item of items) {
    const key = registryCatalogItemIdentity(item.name);

    if (seen.has(key)) continue;
    seen.add(key);
    yield item;
  }
}

type CatalogFilters = {
  policy: CatalogPolicy;
  registryNames: ReadonlySet<string>;
  itemTypes: ReadonlySet<string>;
  categories: ReadonlySet<string>;
  componentTypes: ReadonlySet<CatalogComponentType>;
  assetKinds: ReadonlySet<CatalogAssetKind>;
  canonicalIds: ReadonlySet<string>;
  access: ReadonlySet<"free" | "paid">;
  reviewed: CatalogReviewedFilter;
  search: string;
};

function normalizedValues(values: readonly string[] | undefined, lowercase = false): Set<string> {
  return new Set(
    (values ?? []).map((value) => (lowercase ? normalize(value) : value.trim())).filter(Boolean),
  );
}

function queryFilters(options: CatalogQueryOptions): CatalogFilters {
  return {
    policy: options.policy,
    registryNames: normalizedValues(options.registryNames),
    itemTypes: normalizedValues(options.itemTypes, true),
    categories: normalizedValues(options.categories, true),
    componentTypes: new Set(options.componentTypes ?? []),
    assetKinds: new Set(options.assetKinds ?? []),
    canonicalIds: new Set(options.canonicalIds ?? []),
    access: new Set(options.access ?? []),
    reviewed: options.reviewed ?? "all",
    search: normalize(options.search ?? ""),
  };
}

function registryCatalogMatches(
  registry: Registry,
  items: readonly RegistryCatalogItem[],
  filters: CatalogFilters,
  author: string | undefined,
): CatalogMatch[] {
  const reviewed = reviewedSummaryMap(registry);
  const matches: CatalogMatch[] = [];

  for (const item of distinctCatalogItems(items)) {
    if (author !== undefined && item.author?.trim() !== author) continue;
    const overlay = reviewed.get(registryCatalogItemIdentity(item.name));

    if (!matchesFilters(item, registry.name, filters, Boolean(overlay))) continue;
    const match: CatalogMatch = { registry, item };

    if (overlay) match.reviewed = overlay;
    matches.push(match);
  }

  return matches;
}

function findCatalogMatches(
  registries: readonly Registry[],
  index: RegistryCatalogIndex,
  filters: CatalogFilters,
  author: string | undefined,
): CatalogMatch[] {
  const byRegistry = new Map(registries.map((registry) => [registry.name, registry]));
  const matches: CatalogMatch[] = [];

  for (const namespace of Object.keys(index.registries).sort((a, b) => a.localeCompare(b))) {
    if (filters.registryNames.size && !filters.registryNames.has(namespace)) continue;
    const registry = byRegistry.get(namespace);

    if (!registry) continue;
    matches.push(
      ...registryCatalogMatches(registry, index.registries[namespace] ?? [], filters, author),
    );
  }

  return matches;
}

export function queryCatalogComponents(
  registries: readonly Registry[],
  index: RegistryCatalogIndex,
  options: CatalogQueryOptions,
): CatalogQueryResult {
  const requestedPage = positiveInteger(options.page, 1);
  const pageSize = Math.min(positiveInteger(options.pageSize, DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE);
  const sort = options.sort ?? "name";
  const now = options.now ?? Date.now();

  const matches = findCatalogMatches(
    registries,
    index,
    queryFilters(options),
    options.author,
  ).filter((match) => matchesRecencyWindow(match.item.recency, sort, options.recencyDays, now));

  matches.sort((a, b) => compareCatalogMatches(a, b, sort));
  const total = matches.length;
  const pageCount = total === 0 ? 0 : Math.ceil(total / pageSize);
  const page = pageCount === 0 ? 1 : Math.min(requestedPage, pageCount);
  const start = (page - 1) * pageSize;

  const items = matches
    .slice(start, start + pageSize)
    .map((match) =>
      toCatalogComponent(
        match.registry,
        match.item,
        match.reviewed,
        options.basePath,
        resolveCatalogSourcePage(index, match.registry, match.item, options.policy),
      ),
    );

  return {
    items,
    total,
    page,
    pageSize,
    pageCount,
    hasPreviousPage: page > 1 && total > 0,
    hasNextPage: page < pageCount,
  };
}

type FacetCounts = {
  registries: Map<string, number>;
  types: Map<string, number>;
  categories: Map<string, number>;
  componentTypes: Map<string, number>;
  canonical: Map<string, number>;
  access: Map<string, number>;
  reviewed: number;
  unreviewed: number;
};

function createFacetCounts(): FacetCounts {
  return {
    registries: new Map(),
    types: new Map(),
    categories: new Map(),
    componentTypes: new Map(),
    canonical: new Map(),
    access: new Map(),
    reviewed: 0,
    unreviewed: 0,
  };
}

function incrementAll(counts: Map<string, number>, values: readonly string[]): void {
  for (const value of values) increment(counts, value);
}

function canonicalFacetIds(item: RegistryCatalogItem): readonly string[] {
  const canonical = item.canonical;

  if (!canonical?.labels) return canonical?.path ?? [];

  return [
    ...new Set(
      canonical.labels.flatMap((id) =>
        id.split("/").map((_, index, parts) => parts.slice(0, index + 1).join("/")),
      ),
    ),
  ];
}

function collectCatalogFacet(
  counts: FacetCounts,
  namespace: string,
  item: RegistryCatalogItem,
  reviewed: boolean,
): void {
  increment(counts.registries, namespace);
  increment(counts.types, item.type);

  incrementAll(counts.categories, item.categories ?? []);
  incrementAll(counts.componentTypes, catalogComponentTypesForItem(item));
  incrementAll(counts.canonical, canonicalFacetIds(item));

  if (item.access) increment(counts.access, item.access.normalized);

  if (reviewed) counts.reviewed += 1;
  else counts.unreviewed += 1;
}

function includeCanonicalAndAccessFacet(
  item: RegistryCatalogItem,
  filters: Pick<CatalogFilters, "canonicalIds" | "access">,
): boolean {
  if (
    filters.canonicalIds.size &&
    !canonicalFacetIds(item).some((id) => filters.canonicalIds.has(id))
  )
    return false;

  return !filters.access.size || (!!item.access && filters.access.has(item.access.normalized));
}

function matchesAssetKindFacet(
  item: RegistryCatalogItem,
  namespace: string,
  filters: Pick<CatalogFilters, "assetKinds" | "policy">,
): boolean {
  return (
    !filters.assetKinds.size ||
    filters.assetKinds.has(assetKindForCatalogItem(item, filters.policy, namespace))
  );
}

function includeCatalogFacet(
  item: RegistryCatalogItem,
  namespace: string,
  filters: Pick<CatalogFilters, "assetKinds" | "canonicalIds" | "access" | "search" | "policy">,
): boolean {
  if (!matchesAssetKindFacet(item, namespace, filters)) return false;

  if (!includeCanonicalAndAccessFacet(item, filters)) return false;

  return !filters.search || matchesSearch(item, namespace, filters.search, filters.policy);
}

function facetSummaryFromCounts(counts: FacetCounts): CatalogFacetSummary {
  const summary: CatalogFacetSummary = {
    registries: facetOptions(counts.registries),
    itemTypes: facetOptions(counts.types),
    categories: facetOptions(counts.categories),
    componentTypes: facetOptions(counts.componentTypes),
    canonical: facetOptions(counts.canonical),
    reviewedCount: counts.reviewed,
    unreviewedCount: counts.unreviewed,
  };

  if (counts.access.size) summary.access = facetOptions(counts.access);

  return summary;
}

export function buildCatalogFacetSummary(
  registries: readonly Registry[],
  index: RegistryCatalogIndex,
  options: Pick<
    CatalogQueryOptions,
    "search" | "registryNames" | "assetKinds" | "canonicalIds" | "access" | "policy"
  >,
): CatalogFacetSummary {
  const filters = queryFilters(options);
  const namespaces = new Map(registries.map((registry) => [registry.name, registry]));
  const counts = createFacetCounts();

  for (const [namespace, items] of Object.entries(index.registries)) {
    if (filters.registryNames.size && !filters.registryNames.has(namespace)) continue;
    const registry = namespaces.get(namespace);

    if (!registry) continue;
    collectRegistryFacets(counts, namespace, items, registry, filters);
  }

  return facetSummaryFromCounts(counts);
}

function collectRegistryFacets(
  counts: FacetCounts,
  namespace: string,
  items: readonly RegistryCatalogItem[],
  registry: Registry,
  filters: CatalogFilters,
): void {
  const reviewed = reviewedSummaryMap(registry);

  for (const item of distinctCatalogItems(items)) {
    if (!includeCatalogFacet(item, namespace, filters)) continue;
    collectCatalogFacet(
      counts,
      namespace,
      item,
      reviewed.has(registryCatalogItemIdentity(item.name)),
    );
  }
}

export function catalogDistinctItemCount(index: RegistryCatalogIndex): number {
  return Object.keys(index.registries).reduce(
    (count, namespace) => count + catalogItemCountForRegistry(index, namespace),
    0,
  );
}

export function catalogItemCountForRegistry(
  index: RegistryCatalogIndex,
  namespace: string,
): number {
  return [...distinctCatalogItems(index.registries[namespace] ?? [])].length;
}

function catalogDisplayFields(
  item: RegistryCatalogItem,
  reviewed?: RegistryItemSummary,
): Pick<CatalogComponent, "title" | "description" | "author"> {
  const fields: Pick<CatalogComponent, "title" | "description" | "author"> = {};
  const description = item.description ?? reviewed?.description;

  if (item.title) fields.title = item.title;

  if (description) fields.description = description;

  if (item.author) fields.author = item.author;

  return fields;
}

function catalogSupplementaryFields(
  item: RegistryCatalogItem,
  reviewed?: RegistryItemSummary,
): Pick<CatalogComponent, "fileCount" | "themePreview" | "docsUrl"> {
  const fields: Pick<CatalogComponent, "fileCount" | "themePreview" | "docsUrl"> = {};

  if (item.fileCount !== undefined) fields.fileCount = item.fileCount;

  if (item.themePreview) fields.themePreview = item.themePreview;

  if (reviewed?.docsUrl) fields.docsUrl = reviewed.docsUrl;

  return fields;
}

function toCatalogComponent(
  registry: Registry,
  item: RegistryCatalogItem,
  reviewed: RegistryItemSummary | undefined,
  basePath = "/Registry-Atlas/",
  sourcePage?: RegistrySourcePage,
): CatalogComponent {
  const component: CatalogComponent = {
    id: `${registry.name}:${item.name}`,
    namespace: registry.name,
    registry,
    slug: item.name,
    displayName: displayLabel(item),
    ...catalogDisplayFields(item, reviewed),
    ...catalogSupplementaryFields(item, reviewed),
    type: item.type,
    categories: item.categories ?? [],
    reviewed: Boolean(reviewed),
    item,
    routePath: catalogRoutePath(
      { kind: "component", namespace: registry.name, slug: item.name },
      basePath,
    ),
  };

  if (reviewed) component.reviewedSummary = reviewed;

  if (sourcePage) component.sourcePage = sourcePage;

  return component;
}

function reviewedSummaryMap(registry: Registry): Map<string, RegistryItemSummary> {
  return new Map(
    (registry.itemSummaries ?? []).map((summary) => [
      registryCatalogItemIdentity(summary.slug),
      summary,
    ]),
  );
}

const naturalOrder = new Intl.Collator(undefined, { numeric: true });

function compareFileCounts(a: CatalogMatch, b: CatalogMatch, descending: boolean): number {
  const left = a.item.fileCount;
  const right = b.item.fileCount;

  if (left === undefined) return right === undefined ? 0 : 1;

  if (right === undefined) return -1;

  return descending ? right - left : left - right;
}

function compareCatalogOrder(
  a: CatalogMatch,
  b: CatalogMatch,
  primary: "name" | "registry",
  descending: boolean,
): number {
  const nameOrder = naturalOrder.compare(displayName(a), displayName(b));
  const registryOrder = naturalOrder.compare(a.registry.name, b.registry.name);
  const first = primary === "name" ? nameOrder : registryOrder;
  const second = primary === "name" ? registryOrder : nameOrder;

  return (descending ? -first : first) || second || a.item.name.localeCompare(b.item.name);
}

function compareCatalogMatches(a: CatalogMatch, b: CatalogMatch, sort: CatalogSort): number {
  if (isRecencySort(sort)) {
    return (
      compareRecency(a.item.recency, b.item.recency, sort) ||
      compareCatalogOrder(a, b, "name", false)
    );
  }

  switch (sort) {
    case "registry":
    case "registry-desc":
      return compareCatalogOrder(a, b, "registry", sort === "registry-desc");
    case "files-asc":
    case "files-desc":
      return (
        compareFileCounts(a, b, sort === "files-desc") || compareCatalogOrder(a, b, "name", false)
      );
    default:
      return compareCatalogOrder(a, b, "name", sort === "name-desc");
  }
}

function displayName(match: CatalogMatch): string {
  return displayLabel(match.item);
}

function pathDisplayLabel(path: string): string {
  const segments = path.split("/").filter(Boolean);
  const leaf = segments.at(-1) ?? path;

  if (leaf !== "all" || segments.length < 2) return leaf;
  const parent = segments.at(-2) ?? leaf;

  return parent.replaceAll("-", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function displayLabel(item: RegistryCatalogItem): string {
  return item.title?.trim() || pathDisplayLabel(item.name);
}

function matchesCategoryAndAccess(item: RegistryCatalogItem, filters: CatalogFilters): boolean {
  return (
    matchesCategoryFacet(item, filters.categories) &&
    matchesCanonicalFacet(item, filters.canonicalIds) &&
    (!filters.access.size || (!!item.access && filters.access.has(item.access.normalized)))
  );
}

function matchesCategoryFacet(item: RegistryCatalogItem, selected: ReadonlySet<string>): boolean {
  return (
    !selected.size ||
    (item.categories ?? []).map(normalize).some((category) => selected.has(category))
  );
}

function matchesCanonicalFacet(item: RegistryCatalogItem, selected: ReadonlySet<string>): boolean {
  return !selected.size || canonicalFacetIds(item).some((id) => selected.has(id));
}

function matchesReviewStatus(expected: CatalogReviewedFilter, actual: boolean): boolean {
  if (expected === "reviewed") return actual;

  if (expected === "unreviewed") return !actual;

  return true;
}

function matchesComponentTypeFacet(
  item: RegistryCatalogItem,
  selected: ReadonlySet<CatalogComponentType>,
): boolean {
  return !selected.size || catalogComponentTypesForItem(item).some((type) => selected.has(type));
}

function matchesFilters(
  item: RegistryCatalogItem,
  namespace: string,
  filters: CatalogFilters,
  isReviewed: boolean,
): boolean {
  if (filters.itemTypes.size && !filters.itemTypes.has(normalize(item.type))) return false;

  if (!matchesAssetKindFacet(item, namespace, filters)) return false;

  if (!matchesCategoryAndAccess(item, filters)) return false;

  if (!matchesComponentTypeFacet(item, filters.componentTypes)) return false;

  if (!matchesReviewStatus(filters.reviewed, isReviewed)) return false;

  return !filters.search || matchesSearch(item, namespace, filters.search, filters.policy);
}

function matchesSearch(
  item: RegistryCatalogItem,
  namespace: string,
  query: string,
  policy: CatalogPolicy,
): boolean {
  const ids = canonicalFacetIds(item);
  const canonicalValues = ids.length ? catalogTaxonomySearchValues(policy.taxonomy, ids) : [];

  return (
    [
      item.name,
      item.title ?? "",
      item.description ?? "",
      item.author ?? "",
      item.type,
      namespace,
      ...(item.categories ?? []),
      ...canonicalValues,
    ].some((value) => normalize(value).includes(query)) ||
    (item.sourceGroups?.some((value) => normalize(value).includes(query)) ?? false)
  );
}

function increment(counts: Map<string, number>, value: string): void {
  const normalized = value.trim();

  if (!normalized) return;
  counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
}

function facetOptions(counts: ReadonlyMap<string, number>): CatalogFacetOption[] {
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase();
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return Number.isInteger(value) && Number(value) > 0 ? Number(value) : fallback;
}
