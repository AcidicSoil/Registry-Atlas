import { z } from "zod";
import type { CatalogFacetSummary } from "../routes/catalogQuery";
import { isSafeCatalogItemSlug } from "../routes/catalogRoutes";
import type {
  RegistryCatalogItem,
  RegistrySourcePage,
  RegistryItemSummaryFile,
} from "../registry.schema";
import type { RegistryItemDetailResult } from "../registryItemDetail";
import type { JsonInput } from "../jsonInput";

const generation = z.string().regex(/^[a-f0-9]{64}$/);

const facetValues = z.array(z.string().min(1).max(96)).max(32).default([]);

const categoryValues = z.array(z.string().trim().min(1).max(96)).max(32).default([]);

export const catalogSearchRequest = z.strictObject({
  generation,
  search: z.string().trim().max(300).default(""),
  kind: z.enum(["component", "block", "page", "template", "theme", "icon"]).default("component"),
  registryNames: facetValues,
  componentTypes: facetValues,
  categories: categoryValues,
  canonicalIds: facetValues,
  access: facetValues,
  page: z.number().int().positive().max(100000).default(1),
});

export const catalogFacetsRequest = catalogSearchRequest.pick({
  generation: true,
  search: true,
  kind: true,
  registryNames: true,
  canonicalIds: true,
  access: true,
});

export const catalogItemRequest = z.strictObject({
  generation,
  namespace: z.string().regex(/^@[A-Za-z0-9][A-Za-z0-9._-]*$/),
  slug: z.string().refine(isSafeCatalogItemSlug, "Invalid catalog item slug"),
});

export type CatalogSearchRequest = z.infer<typeof catalogSearchRequest>;

export type CatalogFacetsRequest = z.infer<typeof catalogFacetsRequest>;

export interface CatalogCandidate {
  kind: "atlas";
  id: string;
  generation: string;
  namespace: string;
  slug: string;
  routePath: string;
  title: string;
  description?: string;
  publisherUrl: string;
  sourcePage?: RegistrySourcePage;
  metadata: RegistryCatalogItem;
}

export interface CatalogSearchResponse {
  generation: string;
  browsePath: string;
  items: CatalogCandidate[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface CatalogFacetResponse {
  generation: string;
  facets: CatalogFacetSummary;
}

export interface PinnedCatalogDetails {
  generation: string;
  details: Readonly<Record<string, JsonInput>>;
}

export interface CatalogItemResponse {
  candidate: CatalogCandidate;
  detail: {
    status: RegistryItemDetailResult["status"];
    message: string | null;
    title: string | null;
    description: string | null;
    source: string | null;
    provenance: string | null;
    evidenceUrl: string | null;
    docsUrl: string | null;
    files: readonly RegistryItemSummaryFile[];
    dependencies: readonly string[];
    registryDependencies: readonly string[];
  };
}
