import {
  currentHealth,
  registryHealthStatus,
  type RegistryHealthStatus,
} from "./registryMonitoring";
import {
  compareRecency,
  isRecencySort,
  matchesRecencyWindow,
  type RecencyDays,
  type RecencySort,
} from "./catalogRecency";
import type { Registry, RegistryCatalogIndex } from "./registry.schema";
import { assetKindForCatalogItem, type CatalogAssetKind } from "./catalogCollections";
import type { CatalogPolicy } from "./catalogPolicy";
import { catalogItemCountForRegistry } from "./catalogQuery";

export type RegistryCatalogCoverage = "current" | "stale" | "empty" | "failed";

export type RegistryDirectorySort =
  | "name"
  | "item-count-desc"
  | "upstream-rank"
  | "health-score"
  | RecencySort;

export interface RegistryDirectoryEntry {
  registry: Registry;
  itemCount: number;
  coverage: RegistryCatalogCoverage;
}

export interface RegistryDirectoryOptions {
  policy: CatalogPolicy;
  search?: string;
  coverage?: readonly RegistryCatalogCoverage[];
  health?: readonly RegistryHealthStatus[];
  assetKinds?: readonly CatalogAssetKind[];
  sort?: RegistryDirectorySort;
  recencyDays?: RecencyDays;
  now?: number;
  page?: number;
  pageSize?: number;
}

export interface RegistryDirectoryResult {
  entries: RegistryDirectoryEntry[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
  coverageCounts: Record<RegistryCatalogCoverage, number>;
}

const DEFAULT_PAGE_SIZE = 32;

const MAX_PAGE_SIZE = 100;

export function registryCatalogCoverage(
  registry: Registry,
  index: RegistryCatalogIndex,
): RegistryCatalogCoverage {
  if (!Object.prototype.hasOwnProperty.call(index.registries, registry.name)) return "failed";

  if (registry.atlas?.comparisonEvidence === "stale-catalog") return "stale";

  return (index.registries[registry.name]?.length ?? 0) > 0 ? "current" : "empty";
}

function registryMatchesSearch(registry: Registry, query: string): boolean {
  if (!query) return true;

  return [
    registry.name,
    registry.description,
    registry.url,
    ...(registry.atlas?.aliases ?? []),
  ].some((value) => value.toLocaleLowerCase().includes(query));
}

function registryMatchesAssets(
  registry: Registry,
  index: RegistryCatalogIndex,
  assetFilter: ReadonlySet<CatalogAssetKind>,
  policy: CatalogPolicy,
): boolean {
  if (!assetFilter.size) return true;

  return (index.registries[registry.name] ?? []).some((item) => {
    const kind = assetKindForCatalogItem(item, policy, registry.name);

    return kind !== null && assetFilter.has(kind);
  });
}

export function buildRegistryDirectory(
  registries: readonly Registry[],
  index: RegistryCatalogIndex,
  options: RegistryDirectoryOptions,
): RegistryDirectoryResult {
  const query = (options.search ?? "").trim().toLocaleLowerCase();
  const requestedPage = positiveInteger(options.page, 1);
  const pageSize = Math.min(positiveInteger(options.pageSize, DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE);
  const coverageFilter = new Set(options.coverage ?? []);
  const healthFilter = new Set(options.health ?? []);
  const assetFilter = new Set(options.assetKinds ?? []);
  const sort = options.sort ?? "name";
  const now = options.now ?? Date.now();

  const entries = registries
    .flatMap((registry) => {
      if (!registryMatchesSearch(registry, query)) return [];

      if (healthFilter.size && !healthFilter.has(registryHealthStatus(registry.monitoring, now)))
        return [];

      if (!matchesRecencyWindow(registry.recency, sort, options.recencyDays, now)) return [];

      const entry = {
        registry,
        itemCount: catalogItemCountForRegistry(index, registry.name),
        coverage: registryCatalogCoverage(registry, index),
      };

      if (coverageFilter.size && !coverageFilter.has(entry.coverage)) return [];

      if (!registryMatchesAssets(registry, index, assetFilter, options.policy)) return [];

      return [entry];
    })
    .sort((a, b) => compareEntries(a, b, sort, now));

  const coverageCounts: Record<RegistryCatalogCoverage, number> = {
    current: 0,
    stale: 0,
    empty: 0,
    failed: 0,
  };

  entries.forEach((entry) => {
    coverageCounts[entry.coverage] += 1;
  });

  const total = entries.length;
  const pageCount = total === 0 ? 0 : Math.ceil(total / pageSize);
  const page = pageCount === 0 ? 1 : Math.min(requestedPage, pageCount);
  const start = (page - 1) * pageSize;

  return {
    entries: entries.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    pageCount,
    hasPreviousPage: page > 1 && total > 0,
    hasNextPage: page < pageCount,
    coverageCounts,
  };
}

function compareEntries(
  a: RegistryDirectoryEntry,
  b: RegistryDirectoryEntry,
  sort: RegistryDirectorySort,
  now: number,
): number {
  if (sort === "upstream-rank" || sort === "health-score") {
    const score = (entry: RegistryDirectoryEntry) =>
      sort === "upstream-rank"
        ? entry.registry.monitoring?.ranking?.score
        : currentHealth(entry.registry.monitoring, now)?.score;

    return (score(b) ?? -1) - (score(a) ?? -1) || a.registry.name.localeCompare(b.registry.name);
  }

  if (isRecencySort(sort)) {
    return (
      compareRecency(a.registry.recency, b.registry.recency, sort) ||
      a.registry.name.localeCompare(b.registry.name)
    );
  }

  if (sort === "item-count-desc") {
    return b.itemCount - a.itemCount || a.registry.name.localeCompare(b.registry.name);
  }

  return a.registry.name.localeCompare(b.registry.name);
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return Number.isInteger(value) && Number(value) > 0 ? Number(value) : fallback;
}
