import type { CatalogPolicy } from "../catalog/catalogPolicy";
import { assetKindForCatalogItem } from "../catalog/catalogCollections";
import type { RawJsonInput } from "../jsonInput";
import type { Registry, RegistryCatalogIndex } from "../registry.schema";
import { resolveRegistryItemDetailFromCatalogIndex } from "../registryItemDetail";
import {
  buildCatalogFacetSummary,
  displayLabel,
  queryCatalogComponents,
  type CatalogComponent,
} from "../routes/catalogQuery";
import { catalogRoutePath } from "../routes/catalogRoutes";
import { findRegistryCatalogItem } from "../routes/registryCatalogIndex";
import {
  catalogFacetsRequest,
  catalogItemRequest,
  catalogSearchRequest,
  type CatalogCandidate,
  type CatalogFacetResponse,
  type CatalogItemResponse,
  type CatalogSearchResponse,
  type PinnedCatalogDetails,
} from "./catalogContracts";
import { assistantBrowsePath, validatedBrowseState } from "./catalogRequest";

export interface CatalogToolContext {
  generation: string;
  basePath: string;
  registries: readonly Registry[];
  catalogIndex: RegistryCatalogIndex;
  policy: CatalogPolicy;
  loadDetails: () => Promise<PinnedCatalogDetails>;
}

function requireGeneration(expected: string, actual: string): void {
  if (expected !== actual) throw new Error("Catalog generation mismatch; refresh the catalog");
}

function candidate(
  context: CatalogToolContext,
  fields: Pick<CatalogComponent, "registry" | "item" | "sourcePage" | "description">,
): CatalogCandidate {
  const { registry, item, sourcePage, description } = fields;
  const kind = assetKindForCatalogItem(item, context.policy, registry.name);
  const routeKind = kind === "icon" || kind === "other" ? "component" : kind;

  return {
    kind: "atlas",
    id: registry.name + ":" + item.name,
    generation: context.generation,
    namespace: registry.name,
    slug: item.name,
    routePath: catalogRoutePath(
      { kind: routeKind, namespace: registry.name, slug: item.name },
      context.basePath,
    ),
    title: displayLabel(item),
    description,
    publisherUrl: registry.url,
    sourcePage,
    metadata: item,
  };
}

function searchCatalog(context: CatalogToolContext, raw: RawJsonInput): CatalogSearchResponse {
  const input = catalogSearchRequest.parse(raw);
  requireGeneration(context.generation, input.generation);
  const state = validatedBrowseState(input, context.policy, context.registries);

  const result = queryCatalogComponents(context.registries, context.catalogIndex, {
    ...state,
    policy: context.policy,
    assetKinds: [input.kind],
    search: input.search,
    basePath: context.basePath,
  });

  return {
    generation: context.generation,
    browsePath: assistantBrowsePath(
      input,
      { ...state, page: result.page },
      context.policy,
      context.basePath,
    ),
    total: result.total,
    page: result.page,
    pageSize: result.pageSize,
    pageCount: result.pageCount,
    items: result.items.map((item) => candidate(context, item)),
  };
}

function getCatalogFacets(context: CatalogToolContext, raw: RawJsonInput): CatalogFacetResponse {
  const input = catalogFacetsRequest.parse(raw);
  requireGeneration(context.generation, input.generation);
  const state = validatedBrowseState(input, context.policy, context.registries);

  return {
    generation: context.generation,
    facets: buildCatalogFacetSummary(context.registries, context.catalogIndex, {
      ...state,
      policy: context.policy,
      assetKinds: [input.kind],
      search: input.search,
    }),
  };
}

async function getCatalogItem(
  context: CatalogToolContext,
  raw: RawJsonInput,
): Promise<CatalogItemResponse | null> {
  const input = catalogItemRequest.parse(raw);
  requireGeneration(context.generation, input.generation);

  const registry = context.registries.find(({ name }) => name === input.namespace);

  const item = findRegistryCatalogItem(context.catalogIndex, input.namespace, input.slug);

  if (!registry || !item || item.name !== input.slug) return null;
  const snapshot = await context.loadDetails();

  const detail = resolveRegistryItemDetailFromCatalogIndex(
    context.registries,
    context.catalogIndex,
    registry.name,
    item.name,
    context.policy,
    snapshot.details[registry.name + "/" + item.name],
  );

  const {
    title,
    description,
    source,
    provenance,
    evidenceUrl,
    docsUrl,
    files,
    dependencies,
    registryDependencies,
  } = detail.detail ?? {
    title: null,
    description: null,
    source: null,
    provenance: null,
    evidenceUrl: null,
    docsUrl: null,
    files: [],
    dependencies: [],
    registryDependencies: [],
  };

  return {
    candidate: candidate(context, {
      registry,
      item,
      description: item.description,
      sourcePage: detail.detail?.sourcePage,
    }),
    detail: {
      status: detail.status,
      message: detail.message,
      title,
      description,
      source,
      provenance,
      evidenceUrl,
      docsUrl,
      files,
      dependencies,
      registryDependencies,
    },
  };
}

export function createCatalogTools(context: CatalogToolContext) {
  const { generation, loadDetails } = context;
  let details: Promise<PinnedCatalogDetails> | undefined;

  const pinnedContext: CatalogToolContext = {
    ...context,
    loadDetails: () => {
      details ??= loadDetails()
        .then((snapshot) => {
          requireGeneration(generation, snapshot.generation);

          return snapshot;
        })
        .catch((error) => {
          details = undefined;
          throw error;
        });

      return details;
    },
  };

  return {
    search_catalog: (raw: RawJsonInput) => searchCatalog(pinnedContext, raw),
    get_catalog_facets: (raw: RawJsonInput) => getCatalogFacets(pinnedContext, raw),
    get_catalog_item: (raw: RawJsonInput) => getCatalogItem(pinnedContext, raw),
  };
}
