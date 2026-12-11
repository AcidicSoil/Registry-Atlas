import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { beforeAll, describe, expect, expectTypeOf, it } from "vitest";
import { isInputString } from "#app/registry-explorer/core/inputChecks";
import { loadPinnedRegistries } from "#app/registry-explorer/data/loadRegistries";
import { loadPinnedDetailRuntimeData } from "#app/registry-explorer/data/runtimeJson";
import {
  buildCatalogFacetSummary,
  queryCatalogComponents,
} from "#app/registry-explorer/core/routes/catalogQuery";
import {
  parseCatalogBrowseQuery,
  parseCatalogRoute,
} from "#app/registry-explorer/core/routes/catalogRoutes";
import { createCatalogTools } from "#app/registry-explorer/core/assistant/catalogTools";
import type {
  AssistantAction,
  AssistantCandidate,
  AssistantEvidence,
  AssistantLimits,
  AssistantResult,
  AssistantScreenshot,
  WebCandidate,
  AssistantSearchIntent,
  AssistantTurnRequest,
  AssistantUpdate,
} from "#app/registry-explorer/core/assistant/assistantContracts";

const basePath = "/Registry-Atlas/";

it("rejects an HTTP redirect to a different pinned generation", async () => {
  const generation = "a".repeat(64);
  const nextGeneration = "b".repeat(64);
  const pinnedPath = basePath + "data/generations/" + generation + "/registry-details.json.gz";
  const redirectedPath = pinnedPath.replace(generation, nextGeneration);
  const requests: Array<string | undefined> = [];

  const server = createServer((request, response) => {
    requests.push(request.url);

    if (request.url === pinnedPath) {
      response.writeHead(302, { location: redirectedPath }).end();

      return;
    }

    response.end(JSON.stringify({ "@fixture/example": { title: "A different generation" } }));
  });

  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;

  try {
    const address = server.address();

    if (!address || isInputString(address)) throw new Error("Missing fixture server port");

    await expect(
      loadPinnedDetailRuntimeData(generation, "http://127.0.0.1:" + address.port + basePath),
    ).rejects.toThrow();
    expect(requests).toEqual([pinnedPath]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

const fixtureFetch: typeof fetch = async (input) => {
  const path = new URL(String(input), "https://fixture.test").pathname.replace(basePath, "/");

  return new Response(new Uint8Array(await readFile("public" + path)));
};

let snapshot: Awaited<ReturnType<typeof loadPinnedRegistries>>;

let generation: string;

let fixtureTools: ReturnType<typeof createCatalogTools>;

const pinnedRequests: string[] = [];

const fetchPinnedFixture: typeof fetch = (input) => {
  pinnedRequests.push(String(input));

  return fixtureFetch(input);
};

beforeAll(async () => {
  const manifest = await (await fixtureFetch("/data/runtime-manifest.json")).json();
  generation = manifest.generation;
  snapshot = await loadPinnedRegistries(generation, basePath, fetchPinnedFixture);

  fixtureTools = createCatalogTools({
    ...snapshot,
    basePath,
    loadDetails: () => loadPinnedDetailRuntimeData(generation, basePath, fetchPinnedFixture),
  });
}, 60_000);

describe("Ask Atlas catalog tools", () => {
  it("keeps web-only discoveries separate from installable Atlas identities", () => {
    expectTypeOf<Extract<AssistantCandidate, { kind: "web" }>>().not.toHaveProperty("namespace");
    expectTypeOf<Extract<AssistantCandidate, { kind: "web" }>>().not.toHaveProperty("slug");
    expectTypeOf<WebCandidate>().not.toHaveProperty("generation");
    expectTypeOf<AssistantTurnRequest>().toHaveProperty("resultRevision");
    expectTypeOf<AssistantLimits["maxDurationMs"]>().toEqualTypeOf<number>();
    expectTypeOf<AssistantEvidence["status"]>().toEqualTypeOf<
      "supported" | "contradicted" | "unverified"
    >();
    expectTypeOf<AssistantScreenshot["artifactId"]>().toEqualTypeOf<string>();
    expectTypeOf<AssistantResult["candidate"]>().toEqualTypeOf<AssistantCandidate>();
    expectTypeOf<Extract<AssistantAction, { kind: "open" | "add-to-setup" }>>().not.toHaveProperty(
      "installToken",
    );
    expectTypeOf<AssistantSearchIntent>().toHaveProperty("requirements");
    expectTypeOf<Extract<AssistantUpdate, { kind: "result" }>>().toHaveProperty("resultRevision");
  });

  it("matches the native File Upload query, counts and routes", () => {
    const options = {
      policy: snapshot.policy,
      assetKinds: ["component"] as const,
      componentTypes: ["file-upload"] as const,
      basePath,
    };

    const native = queryCatalogComponents(snapshot.registries, snapshot.catalogIndex, options);
    const result = fixtureTools.search_catalog({ generation, componentTypes: ["file-upload"] });
    expect(native.total).toBeGreaterThan(0);
    expect(result.total).toBe(native.total);
    expect(result.items.map((item) => item.routePath)).toEqual(
      native.items.map((item) => item.routePath),
    );
    const url = new URL(result.browsePath, "https://fixture.test");
    const state = parseCatalogBrowseQuery(url.searchParams, snapshot.policy);
    expect(state.componentTypes).toEqual(["file-upload"]);

    for (const item of result.items) {
      expect(parseCatalogRoute(item.routePath, basePath)).toEqual({
        kind: "component",
        namespace: item.namespace,
        slug: item.slug,
      });
    }

    expect(fixtureTools.get_catalog_facets({ generation }).facets).toEqual(
      buildCatalogFacetSummary(snapshot.registries, snapshot.catalogIndex, {
        policy: snapshot.policy,
        assetKinds: ["component"],
      }),
    );
  });

  it("finds terms present only in publisher metadata", () => {
    const catalogIndex = {
      ...snapshot.catalogIndex,
      registries: {
        "@logoforge": [
          {
            name: "source-only",
            type: "registry:ui",
            title: "Bespoke widget",
            description: "Source phrase unique to this publisher",
            sourceGroups: ["Intake controls"],
          },
        ],
      },
      sourcePages: {
        "@logoforge/source-only": {
          url: "https://logoforge.terravidhal.me/source-only",
          level: "observed",
          source: "documented-anchor",
        },
      },
    } satisfies typeof snapshot.catalogIndex;

    const local = createCatalogTools({
      ...snapshot,
      catalogIndex,
      generation,
      basePath,
      loadDetails: async () => ({ generation, details: {} }),
    });

    const result = local.search_catalog({ generation, search: "Intake controls" });
    expect(result.total).toBe(1);
    expect(result.items[0]?.slug).toBe("source-only");
    expect(result.items[0]?.description).toContain("Source phrase");
    expect(result.items[0]?.sourcePage).toEqual(catalogIndex.sourcePages["@logoforge/source-only"]);
    expect(
      local.get_catalog_facets({ generation, search: "Intake controls" }).facets.registries,
    ).toEqual([{ value: "@logoforge", count: 1 }]);
  });

  it("keeps the native icon browse route and links to the exact component detail", async () => {
    const result = fixtureTools.search_catalog({
      generation,
      kind: "icon",
      registryNames: ["@heroicons-animated"],
      search: "academic-cap",
    });

    const candidate = result.items.find(({ slug }) => slug === "academic-cap");
    const url = new URL(result.browsePath, "https://fixture.test");

    expect(parseCatalogRoute(url.pathname, basePath)).toEqual({ kind: "icons" });
    expect(candidate?.routePath).toBe(basePath + "@heroicons-animated/components/academic-cap");

    const detail = await fixtureTools.get_catalog_item({
      generation,
      namespace: "@heroicons-animated",
      slug: "academic-cap",
    });

    expect(detail?.candidate).toEqual(candidate);
  });

  it("accepts the exact slug returned by the native theme route", async () => {
    const detail = await fixtureTools.get_catalog_item({
      generation,
      namespace: "@videojs",
      slug: "_style-audio",
    });

    expect(detail?.candidate.routePath).toBe(basePath + "@videojs/themes/_style-audio");
  });

  it("rejects an absent registry instead of emitting a link that drops the filter", () => {
    const input = { generation, registryNames: ["@not-in-generation"] };

    expect(() => fixtureTools.search_catalog(input)).toThrow(/registry/i);
    expect(() => fixtureTools.get_catalog_facets(input)).toThrow(/registry/i);
  });

  it("rejects unsupported facets, invalid input and stale generations", () => {
    for (const input of [
      { generation, canonicalIds: ["invented/category"] },
      { generation, componentTypes: ["unknown"] },
      { generation, registryNames: ["../bad"] },
      { generation, categories: ["   "] },
      { generation, page: 0 },
      { generation, arbitrary: true },
      { generation: "f".repeat(64) },
    ])
      expect(() => fixtureTools.search_catalog(input)).toThrow();
  });

  it("rejects filters that native facet counts do not apply", () => {
    for (const input of [
      { generation, componentTypes: ["file-upload"] },
      { generation, categories: ["runtimes"] },
      { generation, page: 2 },
    ]) {
      expect(() => fixtureTools.get_catalog_facets(input)).toThrow();
    }
  });

  it("trims publisher categories before querying and serializing the browse path", () => {
    const result = fixtureTools.search_catalog({
      generation,
      registryNames: ["@logoforge"],
      categories: [" runtimes "],
    });

    expect(result.items.some(({ slug }) => slug === "dotnet")).toBe(true);
    expect(new URL(result.browsePath, "https://fixture.test").searchParams.get("category")).toBe(
      "runtimes",
    );
  });

  it("loads exact item details without crossing generations or falling back to a publisher", async () => {
    const request = { generation, namespace: "@logoforge", slug: "dotnet" };
    const result = await fixtureTools.get_catalog_item(request);
    expect(result?.candidate.slug).toBe("dotnet");
    expect(result?.candidate.routePath).toBe(basePath + "@logoforge/components/dotnet");
    expect(result?.detail.status).toBe("loaded");
    expect(await fixtureTools.get_catalog_item({ ...request, slug: "DOTNET" })).toBeNull();

    const stale = createCatalogTools({
      ...snapshot,
      generation,
      basePath,
      loadDetails: async () => ({ generation: "f".repeat(64), details: {} }),
    });

    await expect(stale.get_catalog_item(request)).rejects.toThrow(/generation/i);
  });

  it("reuses one pinned detail snapshot and rejects unsafe identities", async () => {
    let reads = 0;

    const local = createCatalogTools({
      ...snapshot,
      generation,
      basePath,
      loadDetails: async () => {
        reads += 1;

        return { generation, details: {} };
      },
    });

    const request = { generation, namespace: "@logoforge", slug: "dotnet" };

    const results = await Promise.all([
      local.get_catalog_item(request),
      local.get_catalog_item(request),
    ]);

    expect(results.map((result) => result?.detail.status)).toEqual([
      "summary-only",
      "summary-only",
    ]);
    expect(reads).toBe(1);
    await expect(local.get_catalog_item({ ...request, slug: "../dotnet" })).rejects.toThrow(
      /slug/i,
    );
    await expect(
      local.get_catalog_item({ ...request, generation: "f".repeat(64) }),
    ).rejects.toThrow(/generation/i);
    expect(reads).toBe(1);
  });

  it("loads the catalog and item details from the explicitly requested generation", async () => {
    const item = await fixtureTools.get_catalog_item({
      generation,
      namespace: "@logoforge",
      slug: "dotnet",
    });

    expect(snapshot.generation).toBe(generation);
    expect(item?.candidate.generation).toBe(generation);
    expect(item?.detail.status).toBe("loaded");
    expect(pinnedRequests).toEqual([
      basePath + "data/generations/" + generation + "/registry-atlas.json.gz",
      basePath + "data/generations/" + generation + "/registry-details.json.gz",
    ]);
  });

  it("does not use the current generation if the requested detail asset is missing", async () => {
    const requests: string[] = [];

    const local = createCatalogTools({
      ...snapshot,
      basePath,
      loadDetails: () =>
        loadPinnedDetailRuntimeData(generation, basePath, async (input) => {
          requests.push(String(input));

          return new Response(null, { status: 404 });
        }),
    });

    await expect(
      local.get_catalog_item({ generation, namespace: "@logoforge", slug: "dotnet" }),
    ).rejects.toThrow(/404/);
    expect(requests).toEqual([
      basePath + "data/generations/" + generation + "/registry-details.json.gz",
    ]);
  });
});
