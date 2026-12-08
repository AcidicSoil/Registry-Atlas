import { isRegistryHealthStatus, type RegistryHealthStatus } from "../core/registryMonitoring";
import { isRecencySort, parseRecencyDays, type RecencyDays } from "../core/catalogRecency";
import type { Registry } from "../core/registry.schema";
import type { CatalogPolicy } from "../core/catalogPolicy";
import {
  catalogRoutePath,
  parseCatalogBrowseQuery,
  parseCatalogRoute,
  serializeCatalogBrowseQuery,
  type CatalogBrowseQueryState,
  type CatalogReviewedFilter,
  type CatalogRoute,
  type CatalogSort,
} from "../core/catalogRoutes";
import type { CatalogAssetKind } from "../core/catalogCollections";
import type { CatalogComponentType } from "../core/catalogComponentTypes";
import type { RegistryCatalogCoverage, RegistryDirectorySort } from "../core/registryDirectory";
import type { RegistryDirectoryLayout } from "./registryDirectoryView";

export interface BrowseRouteState {
  route: CatalogRoute;
  authorIdentity: string | null;
  compareRegistryNames: string[];
  searchTerm: string;
  discoveryPage: number;
  catalogSort: CatalogSort;
  recencyDays?: RecencyDays;
  catalogRegistryNames: string[];
  catalogItemTypes: string[];
  catalogCategories: string[];
  catalogComponentTypes: CatalogComponentType[];
  catalogAssetKinds: CatalogAssetKind[];
  catalogCanonicalIds: string[];
  catalogAccess: Array<"free" | "paid">;
  catalogReviewed: CatalogReviewedFilter;
  registryCoverage: RegistryCatalogCoverage[];
  registryHealth: RegistryHealthStatus[];
  registrySort: RegistryDirectorySort;
  registryLayout: RegistryDirectoryLayout;
  catalogLayout: RegistryDirectoryLayout;
}

export const RESET_BROWSE_STATE = {
  searchTerm: "",
  catalogRegistryNames: [],
  catalogItemTypes: [],
  catalogCategories: [],
  catalogComponentTypes: [],
  catalogAssetKinds: [],
  catalogCanonicalIds: [],
  catalogAccess: [],
  catalogSort: "name",
  recencyDays: undefined,
  catalogReviewed: "all",
  registrySort: "name",
  registryCoverage: [],
  registryHealth: [],
} satisfies Partial<BrowseRouteState>;

function routeFromLocation(
  params: URLSearchParams,
  pathname: string,
  basePath: string,
): CatalogRoute {
  if (params.has("view")) return legacyRoute(params);

  return (
    parseCatalogRoute(pathname, basePath) ?? {
      kind: "not-found",
      path: pathname,
    }
  );
}

function searchTermFromLocation(params: URLSearchParams, route: CatalogRoute): string {
  const query = params.get("q")?.trim();

  if (query) return query;

  if (route.kind === "components" && route.pathSearchTerm) return route.pathSearchTerm;

  if (params.has("view")) return params.get("component")?.trim() ?? "";

  return "";
}

function sortRegistriesFromLocation(params: URLSearchParams): RegistryDirectorySort {
  const sort = params.get("registrySort");

  if (isRecencySort(sort) || sort === "upstream-rank" || sort === "health-score") return sort;

  return sort === "item-count-desc" || sort === "item-count-asc" ? "item-count-desc" : "name";
}

export function hydrateBrowseRouteState(
  pathname: string,
  search: string,
  basePath: string,
  registries: readonly Registry[],
  policy: CatalogPolicy,
): BrowseRouteState {
  const params = new URLSearchParams(search);
  const browse = parseCatalogBrowseQuery(params, policy);
  const route = routeFromLocation(params, pathname, basePath);
  const searchTerm = searchTermFromLocation(params, route);

  const registryCoverage = params
    .getAll("coverage")
    .filter((value): value is RegistryCatalogCoverage =>
      ["current", "stale", "empty", "failed"].includes(value),
    );

  const newest = pathname.split("/").filter(Boolean).at(-1) === "newest";

  const registrySort =
    newest && route.kind === "registries" && !params.has("registrySort")
      ? "recently-added"
      : sortRegistriesFromLocation(params);

  const catalogSort =
    newest && route.kind === "components" && !params.has("sort") ? "recently-added" : browse.sort;

  const activeSort = route.kind === "registries" ? registrySort : catalogSort;
  const recencyDays = isRecencySort(activeSort) ? parseRecencyDays(params.get("days")) : undefined;

  const browseLayout: RegistryDirectoryLayout = params.get("layout") === "list" ? "list" : "grid";

  const compareRegistryNames = [...new Set(params.getAll("compareRegistry"))]
    .filter((name) => registries.some((registry) => registry.name === name))
    .slice(0, 4);

  return {
    route,
    authorIdentity:
      route.kind === "authors" ? params.get("author")?.trim().slice(0, 256) || null : null,
    compareRegistryNames,
    searchTerm,
    discoveryPage: browse.page,
    catalogSort,
    recencyDays,
    catalogRegistryNames: browse.registryNames.filter((name) =>
      registries.some((registry) => registry.name === name),
    ),
    catalogItemTypes: browse.itemTypes,
    catalogCategories: browse.categories,
    catalogComponentTypes: browse.componentTypes,
    catalogAssetKinds: browse.assetKinds,
    catalogCanonicalIds: browse.canonicalIds,
    catalogAccess: browse.access,
    catalogReviewed: browse.reviewed,
    registryCoverage,
    registryHealth: [...new Set(params.getAll("health").filter(isRegistryHealthStatus))],
    registrySort,
    registryLayout: browseLayout,
    catalogLayout: browseLayout,
  };
}

function legacyRoute(params: URLSearchParams): CatalogRoute {
  const view = params.get("view");

  if (view === "compare" || view === "matrix") return { kind: "compare" };

  return legacyRegistryRoute(view, params.get("registry")?.trim(), params.get("item")?.trim());
}

function legacyRegistryRoute(
  view: string | null,
  registry: string | undefined,
  item: string | undefined,
): CatalogRoute {
  if (view === "registries")
    return registry ? { kind: "registry", namespace: registry } : { kind: "registries" };

  if (view === "item" && registry && item)
    return { kind: "component", namespace: registry, slug: item };

  return { kind: "components" };
}

function catalogBrowseStateForUrl(state: BrowseRouteState): CatalogBrowseQueryState {
  return {
    page: state.discoveryPage,
    sort: state.catalogSort,
    recencyDays: state.recencyDays,
    registryNames: state.catalogRegistryNames,
    itemTypes: [],
    categories: state.catalogCategories,
    componentTypes: state.catalogComponentTypes,
    assetKinds: state.catalogAssetKinds,
    canonicalIds: state.catalogCanonicalIds,
    access: state.catalogAccess,
    reviewed: "all",
  };
}

const CATALOG_BROWSE_ROUTE_KINDS = new Set<CatalogRoute["kind"]>([
  "explore",
  "blocks",
  "pages",
  "templates",
  "themes",
  "icons",
  "icon-family",
  "icon-category",
]);

function searchAwareRoute(state: BrowseRouteState): CatalogRoute {
  const route = state.route;

  if (route.kind !== "components") return route;
  const search = state.searchTerm.trim();

  if (!search || state.searchTerm.includes("/")) return route;

  return { kind: "components", pathSearchTerm: search };
}

function paramsForBrowseRoute(
  route: CatalogRoute,
  state: BrowseRouteState,
  policy: CatalogPolicy,
): URLSearchParams | null {
  if (route.kind === "components") return componentQueryParams(route, state, policy);

  if (route.kind === "registry" || route.kind === "registry-assets")
    return registryQueryParams(state, policy);

  if (!CATALOG_BROWSE_ROUTE_KINDS.has(route.kind)) return null;
  const params = serializeCatalogBrowseQuery(catalogBrowseStateForUrl(state), policy);

  if (state.searchTerm.trim()) params.set("q", state.searchTerm.trim());

  return params;
}

function componentQueryParams(
  route: Extract<CatalogRoute, { kind: "components" }>,
  state: BrowseRouteState,
  policy: CatalogPolicy,
): URLSearchParams {
  const params = paramsForFilteredRoute(state, policy, false);

  if (!route.pathSearchTerm && state.searchTerm.trim()) params.set("q", state.searchTerm.trim());

  return params;
}

function registryQueryParams(state: BrowseRouteState, policy: CatalogPolicy): URLSearchParams {
  const params = paramsForFilteredRoute(state, policy, true);

  if (state.searchTerm.trim()) params.set("q", state.searchTerm.trim());

  return params;
}

function paramsForFilteredRoute(
  state: BrowseRouteState,
  policy: CatalogPolicy,
  clearRegistryFilter: boolean,
): URLSearchParams {
  return serializeCatalogBrowseQuery(
    {
      ...catalogBrowseStateForUrl(state),
      registryNames: clearRegistryFilter ? [] : state.catalogRegistryNames,
      itemTypes: state.catalogItemTypes,
      reviewed: state.catalogReviewed,
    },
    policy,
  );
}

function appendDirectoryQuery(params: URLSearchParams, state: BrowseRouteState): void {
  if (state.discoveryPage > 1) params.set("page", String(state.discoveryPage));

  if (state.searchTerm.trim()) params.set("q", state.searchTerm.trim());
}

function paramsForOtherRoute(route: CatalogRoute, state: BrowseRouteState): URLSearchParams {
  const params = new URLSearchParams();

  if (route.kind === "authors") {
    if (state.authorIdentity) params.set("author", state.authorIdentity);
    appendDirectoryQuery(params, state);
  } else if (route.kind === "registries") {
    appendDirectoryQuery(params, state);
    state.catalogAssetKinds.forEach((value) => params.append("asset", value));
    state.registryCoverage.forEach((value) => params.append("coverage", value));
    state.registryHealth.forEach((value) => params.append("health", value));

    if (state.registrySort !== "name") params.set("registrySort", state.registrySort);

    if (isRecencySort(state.registrySort) && state.recencyDays)
      params.set("days", String(state.recencyDays));

    if (state.registryLayout !== "grid") params.set("layout", state.registryLayout);
  } else if (route.kind === "compare") {
    appendDirectoryQuery(params, state);
    state.compareRegistryNames.forEach((name) => params.append("compareRegistry", name));
  }

  return params;
}

export function formatBrowseRouteUrl(
  state: BrowseRouteState,
  basePath: string,
  hash: string,
  policy: CatalogPolicy,
): string | null {
  if (state.route.kind === "not-found") return null;
  const route = searchAwareRoute(state);
  const params = paramsForBrowseRoute(route, state, policy) ?? paramsForOtherRoute(route, state);

  if (
    state.catalogLayout === "list" &&
    route.kind !== "registries" &&
    [
      "components",
      "registry",
      "registry-assets",
      "explore",
      "blocks",
      "pages",
      "templates",
      "themes",
      "icons",
      "icon-family",
      "icon-category",
    ].includes(route.kind)
  )
    params.set("layout", "list");
  const pathname = catalogRoutePath(route, basePath);
  const query = params.toString();

  return pathname + (query ? "?" + query : "") + hash;
}
