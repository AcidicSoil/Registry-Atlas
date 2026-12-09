import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { loadRegistries as loadRegistriesFromRuntime } from "#app/registry-explorer/data/loadRegistries";
import { assetKindForCatalogItem } from "#app/registry-explorer/core/catalog/catalogCollections";
import {
  loadDetailRuntimeData as loadDetailsFromRuntime,
  resetRuntimeDataCachesForTests,
} from "#app/registry-explorer/data/runtimeJson";

// Existing fixture cases cover the pre-manifest deployment contract.
function legacySnapshotFetch(fetchImpl: typeof fetch): typeof fetch {
  return (input, init) =>
    String(input).endsWith("/data/runtime-manifest.json")
      ? Promise.resolve(new Response(null, { status: 404 }))
      : fetchImpl(input, init);
}

function loadRegistries(fetchImpl: typeof fetch) {
  return loadRegistriesFromRuntime(legacySnapshotFetch(fetchImpl));
}

function loadDetailRuntimeData(fetchImpl: typeof fetch) {
  return loadDetailsFromRuntime(legacySnapshotFetch(fetchImpl));
}

afterEach(() => resetRuntimeDataCachesForTests());

describe("loadRegistries PostgreSQL static JSON runtime", () => {
  it("fetches one runtime database from the Vite base path and maps registry state", async () => {
    const fixture = await runtimeFixture();
    const calls: string[] = [];

    const data = await loadRegistries(async (input) => {
      calls.push(String(input));

      return gzipResponse(fixture.coreGzipPath);
    });

    expect(calls).toEqual(["/data/registry-atlas.json.gz"]);
    expect(data.meta.source_url).toBe("https://ui.shadcn.com/r/registries.json");
    expect(data.policy.taxonomy.version).toBe("v1");
    expect(data.policy.taxonomy.roots[0]?.id).toBe("application");
    expect(data.registries).toEqual([
      expect.objectContaining({
        name: "@example",
        url: "https://example.com",
        description: "Example registry.",
        atlas: expect.objectContaining({
          aliases: ["example-ui"],
          coverageStatus: "inferred",
          confidence: "medium",
          catalogStatus: "partial",
          catalogItemCount: 1,
        }),
        itemSummaries: [
          expect.objectContaining({
            slug: "button",
            rawItemUrl: "https://example.com/r/button.json",
            docsUrl: "https://example.com/components/button",
          }),
        ],
      }),
    ]);
    expect(data.catalogIndex.registries["@example"]?.[0]).toMatchObject({
      name: "button",
      type: "registry:ui",
    });
    expect(data.catalogIndex.sourcePages?.["@example/button"]).toMatchObject({
      url: "https://example.com/components/button",
      level: "reviewed",
      source: "component-page-verified",
    });
  }, 30_000);

  it("accepts a gzip transport response whose body was already decoded by fetch", async () => {
    const fixture = await runtimeFixture();
    const compressed = await readFile(fixture.coreGzipPath);

    const data = await loadRegistries(
      async () =>
        new Response(gunzipSync(compressed), {
          status: 200,
          headers: {
            "content-encoding": "gzip",
            "content-type": "application/octet-stream",
          },
        }),
    );

    expect(data.registries[0]?.name).toBe("@example");
    expect(data.catalogIndex.registries["@example"]?.[0]?.name).toBe("button");
  }, 30_000);

  it("excludes empty catalog namespaces from the public catalog", async () => {
    const fixture = await runtimeFixture({ includeEmptyNamespace: true });
    const data = await loadRegistries(async () => gzipResponse(fixture.coreGzipPath));

    expect(data.catalogIndex.meta.registry_count).toBe(1);
    expect(data.catalogIndex.registries["@empty"]).toBeUndefined();
  }, 30_000);

  it("exposes only registries with current nonempty catalogs", async () => {
    const fixture = await runtimeFixture();
    const payload = JSON.parse(gunzipSync(await readFile(fixture.coreGzipPath)).toString("utf8"));

    const original = payload.mirror.registries[0];

    for (const [name, status, evidence] of [
      ["@balick", "unavailable", "none"],
      ["@empty", "available", "catalog"],
      ["@stale", "available", "stale-catalog"],
    ]) {
      payload.mirror.registries.push({
        ...original,
        official: { ...original.official, name },
        atlas: {
          ...original.atlas,
          catalog_status: status,
          comparison_evidence: evidence,
          catalog_item_count: name === "@stale" ? 1 : 0,
          item_summaries: [],
        },
      });
    }

    for (const key of ["upstream_count", "registry_count", "local_count"]) {
      payload.mirror.meta[key] = 4;
    }

    payload.catalog.registries["@empty"] = [];
    payload.catalog.registries["@stale"] = [{ name: "old", type: "registry:ui" }];
    payload.catalog.meta.registry_count = 3;
    payload.catalog.meta.item_count = 2;

    const data = await loadRegistries(async () => Response.json(payload));

    expect(data.registries.map((registry) => registry.name)).toEqual(["@example"]);
    expect(Object.keys(data.catalogIndex.registries)).toEqual(["@example"]);
    expect(data.catalogIndex.meta).toMatchObject({ registry_count: 1, item_count: 1 });
  });

  it("surfaces mirror validation warnings from database-backed records", async () => {
    const fixture = await runtimeFixture({ homepage: "http://example.com" });
    const data = await loadRegistries(async () => gzipResponse(fixture.coreGzipPath));

    expect(data.warnings.map((warning) => warning.code)).toContain("url-http");
  }, 30_000);

  it("rejects an incomplete snapshot without mirror metadata", async () => {
    const fixture = await runtimeFixture();
    const payload = JSON.parse(gunzipSync(await readFile(fixture.coreGzipPath)).toString("utf8"));

    delete payload.mirror;

    await expect(loadRegistries(async () => new Response(JSON.stringify(payload)))).rejects.toThrow(
      "Runtime snapshot validation failed",
    );
  });

  it("rejects invalid top-level snapshots at the data boundary", async () => {
    for (const payload of [null, [], "not-an-object"]) {
      await expect(
        loadRegistries(async () => new Response(JSON.stringify(payload))),
      ).rejects.toThrow("Runtime snapshot validation failed");
    }
  });

  it("validates mirror registries before reading them", async () => {
    const fixture = await runtimeFixture();
    const payload = JSON.parse(gunzipSync(await readFile(fixture.coreGzipPath)).toString("utf8"));

    payload.mirror.registries = null;

    await expect(loadRegistries(async () => new Response(JSON.stringify(payload)))).rejects.toThrow(
      "Registry mirror validation failed",
    );
  });

  it("rejects malformed route lookup maps in a snapshot", async () => {
    const fixture = await runtimeFixture();
    const payload = JSON.parse(gunzipSync(await readFile(fixture.coreGzipPath)).toString("utf8"));

    payload.itemRoutes = [];

    await expect(loadRegistries(async () => new Response(JSON.stringify(payload)))).rejects.toThrow(
      "Runtime snapshot validation failed",
    );
  });

  it("rejects invalid detail envelope shapes without caching them", async () => {
    for (const payload of [null, [], "not-an-object"]) {
      await expect(
        loadDetailRuntimeData(async () => new Response(JSON.stringify(payload))),
      ).rejects.toThrow("Runtime detail validation failed");
    }

    await expect(
      loadDetailRuntimeData(
        async () => new Response(JSON.stringify({ "@example/button": { name: "button" } })),
      ),
    ).resolves.toEqual({ "@example/button": { name: "button" } });
  });

  it("keeps loaded policies isolated after another snapshot is read", async () => {
    const iconFixture = await runtimeFixture({ registryKind: "icon" });
    const pageFixture = await runtimeFixture({ registryKind: "page" });
    const icons = await loadRegistries(async () => gzipResponse(iconFixture.coreGzipPath));
    const pages = await loadRegistries(async () => gzipResponse(pageFixture.coreGzipPath));
    const item = icons.catalogIndex.registries["@example"]?.[0];

    expect(item).toBeDefined();

    if (!item) return;

    expect(assetKindForCatalogItem(item, icons.policy, "@example")).toBe("icon");
    expect(assetKindForCatalogItem(item, pages.policy, "@example")).toBe("page");
  });

  it("fails when the runtime database cannot be fetched", async () => {
    await expect(
      loadRegistries(
        async () =>
          new Response("", {
            status: 404,
            statusText: "Not Found",
          }),
      ),
    ).rejects.toThrow("Runtime data fetch failed");
  });
});

async function runtimeFixture(
  options: {
    homepage?: string;
    includeEmptyNamespace?: boolean;
    registryKind?: "icon" | "page";
  } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), "registry-atlas-loader-"));
  const coreGzipPath = join(dir, "registry-atlas.json.gz");

  const mirror = {
    meta: {
      source_url: "https://ui.shadcn.com/r/registries.json",
      synced_at: "2026-10-07T00:00:00.000Z",
      upstream_count: 1,
      registry_count: 1,
      local_count: 1,
      validation_status: "not_run",
      report_path: "database:registry-sync-report",
    },
    registries: [
      {
        official: {
          name: "@example",
          homepage: options.homepage ?? "https://example.com",
          registry_url_template: "https://example.com/r/{name}.json",
          description: "Example registry.",
        },
        atlas: {
          aliases: ["example-ui"],
          coverage_status: "inferred",
          confidence: "medium",
          notes: "Fixture notes",
          catalog_status: "partial",
          comparison_evidence: "catalog",
          catalog_item_count: 1,
          catalog_evidence_url: "https://example.com/r/registry.json",
          item_summaries: [
            {
              name: "Button",
              slug: "button",
              source: "known-catalog",
              provenance: "fixture",
              catalog_status: "available",
              route_eligible: true,
              raw_item_url: "https://example.com/r/button.json",
              docs_url: "https://example.com/components/button",
              evidence_url: "https://example.com/r/registry.json",
            },
          ],
        },
        status: { warnings: [] },
      },
    ],
  };

  const payload = {
    mirror,
    catalog: {
      meta: {
        source_url: "https://ui.shadcn.com/r/registries.json",
        registry_count: options.includeEmptyNamespace ? 2 : 1,
        item_count: 1,
      },
      registries: {
        "@example": [{ name: "button", type: "registry:ui", categories: ["controls"] }],
        ...Object.fromEntries(options.includeEmptyNamespace ? [["@empty", []]] : []),
      },
    },
    taxonomy: taxonomyFixture(),
    kindOverrides: {
      registryDefaults: options.registryKind ? { "@example": options.registryKind } : {},
    },
    registryIcons: null,
    sourcePageManifest: {
      schema: "registry-atlas-source-page-index/v1",
      sourceSnapshotAt: "2026-10-07T00:00:00.000Z",
      coverage: {},
      pages: {
        "@example/button": {
          url: "https://example.com/components/button",
          level: "reviewed",
          source: "component-page-verified",
          // Reviewed evidence expires after 30 days; fixtures must remain fresh.
          observedAt: new Date().toISOString(),
        },
      },
    },
    itemRoutes: {},
    routePatterns: {},
  };

  await writeFile(coreGzipPath, gzipSync(JSON.stringify(payload)));

  return { coreGzipPath };
}

function taxonomyFixture() {
  return {
    version: "v1",
    roots: [
      {
        id: "application",
        label: "Application",
        aliases: ["app"],
        what: "Application surfaces",
        notFor: [],
        examples: [],
        children: [],
      },
    ],
  };
}

async function gzipResponse(path: string): Promise<Response> {
  return new Response(await readFile(path), {
    status: 200,
    headers: { "content-type": "application/gzip" },
  });
}
