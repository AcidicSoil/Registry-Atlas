import type { CatalogPolicy } from "../catalog/catalogPolicy";
import type { Registry } from "../registry.schema";
import {
  catalogRoutePath,
  parseCatalogBrowseQuery,
  serializeCatalogBrowseQuery,
  type CatalogBrowseQueryState,
} from "../routes/catalogRoutes";
import type { CatalogFacetsRequest, CatalogSearchRequest } from "./catalogContracts";

type CatalogBrowseRequest = CatalogFacetsRequest &
  Partial<Pick<CatalogSearchRequest, "categories" | "componentTypes" | "page">>;

function appendFacet(params: URLSearchParams, key: string, values: readonly string[]): void {
  for (const value of values) params.append(key, value);
}

export function validatedBrowseState(
  input: CatalogBrowseRequest,
  policy: CatalogPolicy,
  registries: readonly Registry[],
): CatalogBrowseQueryState {
  const { categories = [], componentTypes = [], page = 1 } = input;

  if (input.kind !== "component" && componentTypes.length) {
    throw new Error("Component type facets require the components view");
  }

  const params = new URLSearchParams({ page: String(page) });
  appendFacet(params, "registry", input.registryNames);
  appendFacet(params, "componentType", componentTypes);
  appendFacet(params, "category", categories);
  appendFacet(params, "canonical", input.canonicalIds);
  appendFacet(params, "access", input.access);
  const state = parseCatalogBrowseQuery(params, policy);

  const pairs = [
    [input.registryNames, state.registryNames],
    [componentTypes, state.componentTypes],
    [categories, state.categories],
    [input.canonicalIds, state.canonicalIds],
    [input.access, state.access],
  ];

  if (pairs.some(([requested, parsed]) => requested.length !== parsed.length)) {
    throw new Error("Invalid or duplicate catalog facet");
  }

  const absentRegistry = state.registryNames.find(
    (name) => !registries.some((registry) => registry.name === name),
  );

  if (absentRegistry) throw new Error("Registry is absent from this catalog generation");

  return state;
}

export function assistantBrowsePath(
  input: CatalogSearchRequest,
  state: CatalogBrowseQueryState,
  policy: CatalogPolicy,
  basePath: string,
): string {
  const kind = {
    component: "components",
    block: "blocks",
    page: "pages",
    template: "templates",
    theme: "themes",
    icon: "icons",
  } as const;

  const path = catalogRoutePath({ kind: kind[input.kind] }, basePath);
  const params = serializeCatalogBrowseQuery(state, policy);

  if (input.search) params.set("q", input.search);
  const query = params.toString();

  return query ? path + "?" + query : path;
}
