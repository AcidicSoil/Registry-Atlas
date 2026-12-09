import { catalogRoutePath } from "./catalogRoutes";
import { resolveCatalogSourcePage } from "./catalogSourcePage";
import { assetKindForCatalogItem } from "../catalog/catalogCollections";
import type { CatalogPolicy } from "../catalog/catalogPolicy";
import { registryCatalogItemIdentity } from "./registryCatalogIndex";
import type {
  Registry,
  RegistryCatalogIndex,
  RegistryCatalogItem,
  RegistrySourcePage,
} from "../registry.schema";

interface CatalogCompareCell {
  namespace: string;
  present: boolean;
  routePath?: string;
  routeKind?: "component" | "block" | "page" | "template" | "theme";
  sourcePage?: RegistrySourcePage;
  registryHomepage?: string;
  docsUrl?: string;
}

interface CatalogCompareRow {
  identity: string;
  slug: string;
  displayName: string;
  presentIn: string[];
  cells: CatalogCompareCell[];
}

export interface CatalogCompareOptions {
  policy: CatalogPolicy;
  search?: string;
  page?: number;
  pageSize?: number;
  basePath?: string;
}

export interface CatalogCompareResult {
  selectedRegistryNames: string[];
  rows: CatalogCompareRow[];
  unionCount: number;
  intersectionCount: number;
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

interface UnionRecord {
  slug: string;
  displayName: string;
  itemsByNamespace: Map<string, RegistryCatalogItem>;
}

const DEFAULT_PAGE_SIZE = 40;

function mergeRegistryItems(
  index: RegistryCatalogIndex,
  namespaces: readonly string[],
): Map<string, UnionRecord> {
  const union = new Map<string, UnionRecord>();

  for (const namespace of namespaces) {
    for (const item of index.registries[namespace] ?? []) {
      const identity = registryCatalogItemIdentity(item.name);

      const record = union.get(identity) ?? {
        slug: item.name,
        displayName: item.title ?? item.name,
        itemsByNamespace: new Map<string, RegistryCatalogItem>(),
      };

      record.itemsByNamespace.set(namespace, item);

      if (!record.displayName && item.title) record.displayName = item.title;
      union.set(identity, record);
    }
  }

  return union;
}

function buildComparisonCell(
  namespace: string,
  item: RegistryCatalogItem | undefined,
  registry: Registry | undefined,
  index: RegistryCatalogIndex,
  basePath: string,
  policy: CatalogPolicy,
): CatalogCompareCell {
  if (!item) return { namespace, present: false };
  const routeKind = comparisonRouteKind(item, namespace, policy);

  return {
    namespace,
    present: true,
    routeKind,
    routePath: catalogRoutePath({ kind: routeKind, namespace, slug: item.name }, basePath),
    registryHomepage: registry?.url,
    sourcePage: registry ? resolveCatalogSourcePage(index, registry, item, policy) : undefined,
    docsUrl: registry?.itemSummaries?.find((summary) => summary.slug === item.name)?.docsUrl,
  };
}

function buildComparisonRow(
  identity: string,
  record: UnionRecord,
  namespaces: readonly string[],
  byName: ReadonlyMap<string, Registry>,
  index: RegistryCatalogIndex,
  basePath: string,
  policy: CatalogPolicy,
): CatalogCompareRow {
  return {
    identity,
    slug: record.slug,
    displayName: record.displayName,
    presentIn: namespaces.filter((namespace) => record.itemsByNamespace.has(namespace)),
    cells: namespaces.map((namespace) =>
      buildComparisonCell(
        namespace,
        record.itemsByNamespace.get(namespace),
        byName.get(namespace),
        index,
        basePath,
        policy,
      ),
    ),
  };
}

export function buildCatalogComparison(
  registries: readonly Registry[],
  index: RegistryCatalogIndex,
  registryNames: readonly string[],
  options: CatalogCompareOptions,
): CatalogCompareResult {
  const available = new Set(registries.map((registry) => registry.name));
  const registryByName = new Map(registries.map((registry) => [registry.name, registry]));

  const selectedRegistryNames = [...new Set(registryNames)]
    .filter((name) => available.has(name))
    .slice(0, 4);

  const union = mergeRegistryItems(index, selectedRegistryNames);

  const unionCount = union.size;

  const intersectionCount =
    selectedRegistryNames.length === 0
      ? 0
      : [...union.values()].filter(
          (record) => record.itemsByNamespace.size === selectedRegistryNames.length,
        ).length;

  const query = normalize(options.search ?? "");

  const matching = [...union.entries()]
    .filter(
      ([, record]) =>
        !query ||
        normalize(record.slug).includes(query) ||
        normalize(record.displayName).includes(query),
    )
    .sort((a, b) => a[1].slug.localeCompare(b[1].slug));

  const page = positiveInteger(options.page, 1);
  const pageSize = Math.min(positiveInteger(options.pageSize, DEFAULT_PAGE_SIZE), 100);
  const total = matching.length;
  const pageCount = total === 0 ? 0 : Math.ceil(total / pageSize);
  const start = (page - 1) * pageSize;

  const rows = matching
    .slice(start, start + pageSize)
    .map(([identity, record]) =>
      buildComparisonRow(
        identity,
        record,
        selectedRegistryNames,
        registryByName,
        index,
        options.basePath ?? "/Registry-Atlas/",
        options.policy,
      ),
    );

  return {
    selectedRegistryNames,
    rows,
    unionCount,
    intersectionCount,
    total,
    page,
    pageSize,
    pageCount,
  };
}

function comparisonRouteKind(
  item: RegistryCatalogItem,
  namespace: string,
  policy: CatalogPolicy,
): "component" | "block" | "page" | "template" | "theme" {
  const kind = assetKindForCatalogItem(item, policy, namespace);

  return kind === "block" || kind === "page" || kind === "template" || kind === "theme"
    ? kind
    : "component";
}

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase();
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return Number.isInteger(value) && Number(value) > 0 ? Number(value) : fallback;
}
