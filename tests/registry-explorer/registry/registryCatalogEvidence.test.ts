import { describe, expect, it } from "vitest";
import {
  buildCatalogCoverageFacts,
  buildCatalogEvidence,
  buildCompactCatalogItems,
  buildRegistryItemDetailBundle,
  classifyCatalogFailureReason,
  deriveCatalogUrl,
  deriveCatalogUrls,
  DISCOVERABLE_REGISTRY_ITEM_TYPES,
  syncCatalogEvidenceForRegistries,
  // @ts-ignore Executable Node .mjs script has no TypeScript declaration file.
} from "#scripts/sync/sync-registry-catalog-evidence.mjs";

describe("registry catalog evidence sync", () => {
  it("promotes real catalog availability without synthesizing taxonomy tags", () => {
    const atlas = buildCatalogCoverageFacts(
      { coverage_status: "unverified", confidence: "unknown" },
      [],
      {
        namespace: "@example",
        catalog_url: "https://example.com/r/registry.json",
        item_count: 2,
        status: "available",
      },
    );

    expect(atlas).toEqual({
      coverage_status: "verified",
      confidence: "high",
      comparison_evidence: "catalog",
      catalog_item_count: 2,
      catalog_evidence_url: "https://example.com/r/registry.json",
    });
    expect(atlas).not.toHaveProperty("component_tags");
  });

  it("derives the standard registry catalog URL from an item URL template", () => {
    expect(deriveCatalogUrl("https://example.com/r/{name}.json")).toBe(
      "https://example.com/r/registry.json",
    );
    expect(deriveCatalogUrl("https://example.com/r/{name}")).toBe("https://example.com/r/registry");
    expect(deriveCatalogUrl("https://example.com/r/{style}/{name}.json")).toBe(
      "https://example.com/r/registry.json",
    );
    expect(deriveCatalogUrl("https://example.com/r/button.json")).toBeNull();
  });

  it("derives bounded style-aware registry catalog candidates", () => {
    expect(deriveCatalogUrls("https://example.com/r/{style}/{name}.json")).toEqual([
      "https://example.com/r/registry.json",
      "https://example.com/r/new-york-v4/registry.json",
      "https://example.com/r/new-york/registry.json",
      "https://example.com/r/default/registry.json",
      "https://example.com/r/base/registry.json",
      "https://example.com/r/radix/registry.json",
      "https://example.com/r/aria-nova/registry.json",
    ]);
  });

  it("falls through style candidates until a real registry catalog is found", async () => {
    const seen: string[] = [];

    const result = await syncCatalogEvidenceForRegistries(
      [{ name: "@style", url: "https://example.com/r/{style}/{name}.json" }],
      {
        concurrency: 1,
        timeoutMs: 1000,
        fetchImpl: async (url: string | URL | Request) => {
          seen.push(String(url));

          if (String(url).includes("/new-york-v4/")) {
            return new Response(
              JSON.stringify({
                items: [{ name: "button", type: "registry:ui" }],
              }),
              {
                status: 200,
                headers: { "content-type": "application/json" },
              },
            );
          }

          return new Response("missing", { status: 404 });
        },
      },
    );

    expect(seen).toEqual([
      "https://example.com/r/registry.json",
      "https://example.com/r/new-york-v4/registry.json",
    ]);
    expect(result.report.failure_count).toBe(0);
    expect(result.itemsByNamespace["@style"]).toEqual([
      {
        name: "button",
        type: "registry:ui",
        rawItemUrl: "https://example.com/r/new-york-v4/button.json",
      },
    ]);
  });

  it("classifies catalog failures for maintenance reporting", () => {
    expect(classifyCatalogFailureReason("http-404")).toBe("catalog-root-unavailable");
    expect(classifyCatalogFailureReason("http-429")).toBe("transient-network");
    expect(classifyCatalogFailureReason("timeout")).toBe("transient-network");
    expect(classifyCatalogFailureReason("network-error")).toBe("transient-network");
    expect(classifyCatalogFailureReason("invalid-json")).toBe("invalid-response");
    expect(classifyCatalogFailureReason("http-401")).toBe("access-restricted");
    expect(classifyCatalogFailureReason("http-402")).toBe("access-restricted");
    expect(classifyCatalogFailureReason("http-403")).toBe("access-restricted");
  });

  it("builds catalog evidence without inferred component vocabulary or source payloads", () => {
    const evidence = buildCatalogEvidence(
      "@example",
      "https://example.com/r/{name}.json",
      {
        name: "example",
        items: [
          {
            name: "button",
            title: "Button",
            description: "A button control.",
            type: "registry:ui",
          },
          {
            name: "input",
            title: "Input",
            files: [{ path: "input.tsx", content: "large source payload" }],
          },
        ],
      },
      "2026-08-27T00:00:00.000Z",
    );

    expect(evidence).toEqual({
      namespace: "@example",
      catalog_url: "https://example.com/r/registry.json",
      item_count: 2,
      status: "available",
      synced_at: "2026-08-27T00:00:00.000Z",
    });
    expect(JSON.stringify(evidence)).not.toContain("large source payload");
    expect(evidence).not.toHaveProperty("component_tags");
  });

  it("syncs exact compact items and coverage evidence from the supplied directory snapshot", async () => {
    const fetchImpl = async (url: string) =>
      new Response(
        JSON.stringify({
          name: "example",
          items: [{ name: url.includes("alpha") ? "button" : "input", type: "registry:ui" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const result = await syncCatalogEvidenceForRegistries(
      [
        { name: "@alpha", url: "https://alpha.example/r/{name}.json" },
        { name: "@beta", url: "https://beta.example/r/{name}.json" },
      ],
      { fetchImpl, concurrency: 2, timeoutMs: 1000, previous: {} },
    );

    expect(result.report.registry_count).toBe(2);
    expect(result.report.fetched_catalog_count).toBe(2);
    expect(result.itemsByNamespace["@alpha"]).toEqual([
      {
        name: "button",
        type: "registry:ui",
        rawItemUrl: "https://alpha.example/r/button.json",
      },
    ]);
    expect(result.itemsByNamespace["@beta"]).toEqual([
      {
        name: "input",
        type: "registry:ui",
        rawItemUrl: "https://beta.example/r/input.json",
      },
    ]);
    expect(result.evidence["@alpha"]).not.toHaveProperty("component_tags");
    expect(result.evidence["@beta"]).not.toHaveProperty("component_tags");
  });

  it("resolves conflicting index identities through the official item JSON", async () => {
    const urls: string[] = [];

    const result = await syncCatalogEvidenceForRegistries(
      [{ name: "@example", url: "https://example.com/r/{name}.json" }],
      {
        fetchImpl: async (url: string | URL | Request) => {
          const location = String(url);

          urls.push(location);

          if (location.endsWith("registry.json")) {
            return new Response(
              JSON.stringify({
                items: [
                  { name: "watchlist", type: "registry:ui", title: "UI listing" },
                  { name: "watchlist", type: "registry:block", title: "Paid listing" },
                ],
              }),
              { status: 200 },
            );
          }

          return new Response(
            JSON.stringify({ name: "watchlist", type: "registry:ui", title: "Official item" }),
            { status: 200 },
          );
        },
      },
    );

    expect(urls).toEqual([
      "https://example.com/r/registry.json",
      "https://example.com/r/watchlist.json",
    ]);
    expect(result.itemsByNamespace["@example"]).toEqual([
      {
        name: "watchlist",
        type: "registry:ui",
        title: "Official item",
        rawItemUrl: "https://example.com/r/watchlist.json",
      },
    ]);
    expect(result.report.failure_count).toBe(0);
  });

  it("refuses ambiguous duplicates when the official item cannot be verified", async () => {
    const result = await syncCatalogEvidenceForRegistries(
      [{ name: "@example", url: "https://example.com/r/{name}.json" }],
      {
        fetchImpl: async (url: string | URL | Request) =>
          String(url).endsWith("registry.json")
            ? new Response(
                JSON.stringify({
                  items: [
                    { name: "button", type: "registry:ui" },
                    { name: "button", type: "registry:block" },
                  ],
                }),
                { status: 200 },
              )
            : new Response("missing", { status: 404 }),
      },
    );

    expect(result.report.failure_count).toBe(1);
    expect(result.itemsByNamespace["@example"]).toBeUndefined();
  });

  it("keeps only user-facing registry item types in the compact catalog index", () => {
    expect(DISCOVERABLE_REGISTRY_ITEM_TYPES).toEqual([
      "registry:block",
      "registry:component",
      "registry:ui",
      "registry:page",
      "registry:item",
      "registry:style",
      "registry:theme",
      "registry:icon",
    ]);

    expect(
      buildCompactCatalogItems({
        items: [
          {
            name: "hero-grid",
            title: "Hero Grid",
            type: "registry:block",
            categories: ["marketing"],
          },
          { name: "button", type: "registry:ui", category: "forms" },
          { name: "theme", type: "registry:theme" },
          { name: "icons", type: "registry:icon", category: "icons" },
          { name: "helpers", type: "registry:lib" },
        ],
      }),
    ).toEqual([
      { name: "hero-grid", title: "Hero Grid", type: "registry:block", categories: ["marketing"] },
      { name: "button", type: "registry:ui", categories: ["forms"] },
      { name: "theme", type: "registry:theme" },
      { name: "icons", type: "registry:icon", categories: ["icons"] },
    ]);
  });

  it("derives exact raw item URLs from the resolved catalog URL without guessing style placeholders", () => {
    expect(
      buildCompactCatalogItems(
        {
          items: [
            { name: "c-aspect-ratio-3", type: "registry:block" },
            { name: "nested/example", type: "registry:page" },
          ],
        },
        "https://reui.io/r/styles/base-nova/registry.json?v=build-123",
      ),
    ).toEqual([
      {
        name: "c-aspect-ratio-3",
        type: "registry:block",
        rawItemUrl: "https://reui.io/r/styles/base-nova/c-aspect-ratio-3.json?v=build-123",
      },
      {
        name: "nested/example",
        type: "registry:page",
        rawItemUrl: "https://reui.io/r/styles/base-nova/nested/example.json?v=build-123",
      },
    ]);

    expect(
      buildCompactCatalogItems(
        {
          items: [{ name: "button", type: "registry:ui" }],
        },
        "https://example.com/api/catalog.json",
      ),
    ).toEqual([{ name: "button", type: "registry:ui" }]);
  });

  it("promotes bounded native compact metadata and structured theme swatches", () => {
    const longDescription = "d".repeat(320);
    const longAuthor = "a".repeat(140);

    const items = buildCompactCatalogItems({
      items: [
        {
          name: "midnight",
          title: "Midnight",
          description: longDescription,
          author: longAuthor,
          type: "registry:theme",
          categories: ["dark"],
          files: [{ path: "theme.ts", type: "registry:theme", content: "must not leak" }],
          cssVars: {
            light: { background: "#ffffff", primary: "#111111", radius: "1rem" },
            dark: { background: "#000000", foreground: "#ffffff", custom: "ignore-me" },
          },
        },
      ],
    });

    expect(items).toEqual([
      {
        name: "midnight",
        title: "Midnight",
        description: "d".repeat(280),
        author: "a".repeat(120),
        type: "registry:theme",
        categories: ["dark"],
        fileCount: 1,
        themePreview: {
          light: { background: "#ffffff", primary: "#111111" },
          dark: { background: "#000000", foreground: "#ffffff" },
        },
      },
    ]);
    expect(JSON.stringify(items)).not.toContain("must not leak");
    expect(JSON.stringify(items)).not.toContain("radius");
    expect(JSON.stringify(items)).not.toContain("custom");
  });

  it("builds a safe same-origin detail bundle without source file contents", () => {
    expect(
      buildRegistryItemDetailBundle({
        items: [
          {
            name: "accordion",
            title: "Accordion",
            description: "Expandable sections.",
            type: "registry:ui",
            categories: ["navigation"],
            dependencies: ["react"],
            devDependencies: ["typescript"],
            registryDependencies: ["button"],
            files: [
              {
                path: "registry/accordion.tsx",
                type: "registry:ui",
                target: "components/accordion.tsx",
                content: "source must not be persisted",
              },
            ],
          },
        ],
      }),
    ).toEqual([
      {
        name: "accordion",
        title: "Accordion",
        description: "Expandable sections.",
        type: "registry:ui",
        categories: ["navigation"],
        dependencies: ["react"],
        devDependencies: ["typescript"],
        registryDependencies: ["button"],
        files: [
          {
            path: "registry/accordion.tsx",
            type: "registry:ui",
            target: "components/accordion.tsx",
          },
        ],
      },
    ]);
  });

  it("drops evidence for registries removed from the official directory", async () => {
    const result = await syncCatalogEvidenceForRegistries(
      [
        { name: "@current", url: "https://example.com/r/{name}.json" },
        { name: "@unavailable", url: "https://missing.example/r/{name}.json" },
      ],
      {
        previous: {
          "@removed": { namespace: "@removed", status: "available", item_count: 15 },
          "@unavailable": { namespace: "@unavailable", status: "available", item_count: 4 },
        },
        fetchImpl: async (url: string | URL | Request) =>
          String(url).includes("missing.example")
            ? new Response("not found", { status: 404 })
            : Response.json({ items: [{ name: "button", type: "registry:ui" }] }),
      },
    );

    expect(Object.keys(result.evidence).sort()).toEqual(["@current"]);
    expect(result.evidence["@unavailable"]).toBeUndefined();
    expect(result.evidence["@removed"]).toBeUndefined();
    expect(result.report.stale_registry_count).toBe(0);
  });
});

it("collects mapped release evidence without assigning library dates to components", async () => {
  const result = await syncCatalogEvidenceForRegistries(
    [{ name: "@example", url: "https://example.test/r/{name}.json" }],
    {
      temporalMappings: [
        {
          namespace: "@example",
          name: "",
          provider: "github",
          kind: "release",
          repository: "owner/repo",
          tag: "v1.0.0",
          evidenceUrl: "https://github.com/owner/repo",
        },
        {
          namespace: "@example",
          name: "missing",
          provider: "npm",
          kind: "release",
          package: "example",
          version: "1.0.0",
          evidenceUrl: "https://www.npmjs.com/package/example",
        },
      ],
      fetchImpl: async (url: string) =>
        url.includes("api.github.com")
          ? Response.json({
              tag_name: "v1.0.0",
              draft: false,
              published_at: "2026-11-01T00:00:00Z",
            })
          : Response.json({
              items: [{ name: "button", type: "registry:ui", meta: { publishedAt: "2026-11-03" } }],
            }),
    },
  );

  expect(result.temporal).toHaveLength(1);
  expect(result.temporal[0].slice(0, 4)).toEqual(["@example", "", "release", "github"]);
  expect(result.publication[0].slice(0, 3)).toEqual([
    "@example",
    "button",
    "2026-11-03T00:00:00.000Z",
  ]);
  expect(result.report.temporal_evidence.request_count).toBe(1);
});

it("collects explicit item release dates without root inheritance, invalid dates or ambiguous identities", async () => {
  const result = await syncCatalogEvidenceForRegistries(
    [{ name: "@example", url: "https://example.test/r/{name}.json" }],
    {
      temporalMappings: [],
      fetchImpl: async (url: string) =>
        url.endsWith("/duplicate.json")
          ? Response.json({ name: "duplicate", type: "registry:ui" })
          : Response.json({
              meta: { released: "2026-11-01" },
              items: [
                {
                  name: "dated",
                  type: "registry:ui",
                  meta: { released: "2026-11-03", version: "1.2.3" },
                },
                { name: "icon", type: "registry:icon", meta: { releaseDate: "2026-11-04" } },
                {
                  name: "version-only",
                  type: "registry:ui",
                  meta: { version: "1.2.3", updated: "2026-11-05" },
                },
                { name: "future", type: "registry:ui", meta: { released: "2099-01-01" } },
                { name: "duplicate", type: "registry:ui", meta: { released: "2026-11-05" } },
                { name: "duplicate", type: "registry:block", meta: { released: "2026-11-05" } },
                { name: "example", type: "registry:example", meta: { released: "2026-11-05" } },
              ],
            }),
    },
  );

  expect(result.temporal.map((row: string[]) => [row[1], row[2], row[3], row[5], row[6]])).toEqual([
    ["dated", "release", "registry-json", "2026-11-03T00:00:00.000Z", "day"],
    ["icon", "release", "registry-json", "2026-11-04T00:00:00.000Z", "day"],
  ]);
  expect(result.publication).toEqual([]);
  expect(result.temporal[0][7]).toContain("#/items/0/meta/released");
});

it("collects publisher-declared item versions with exact dated changelog and package releases", async () => {
  const requests: string[] = [];

  const catalogs = [
    { name: "@ballmac", url: "https://ui.ballmac.com/r/{name}.json" },
    { name: "@fancy-ui", url: "https://fancy-ui.rama.app/r/{name}.json" },
    { name: "@signoff-ui", url: "https://signoff-ui.vercel.app/r/{name}.json" },
  ];

  const result = await syncCatalogEvidenceForRegistries(catalogs, {
    temporalMappings: [],
    fetchImpl: async (url: string) => {
      requests.push(url);

      if (url.includes("ui.ballmac.com"))
        return Response.json({
          items: [
            {
              name: "button",
              type: "registry:ui",
              meta: {
                version: "1.1.0",
                changelog: [
                  { version: "1.0.0", date: "2026-10-01" },
                  { version: "1.1.0", date: "2026-11-01" },
                ],
              },
            },
            {
              name: "unknown",
              type: "registry:ui",
              meta: { version: "1.1.0", changelog: [{ version: "1.0.0", date: "2026-10-01" }] },
            },
          ],
        });

      if (url.includes("fancy-ui.rama.app"))
        return Response.json({
          items: [
            {
              name: "button",
              type: "registry:ui",
              meta: { package: "fancy-ui-react", version: "0.8.0" },
            },
            {
              name: "dialog",
              type: "registry:ui",
              meta: { package: "fancy-ui-react", version: "0.8.0" },
            },
            { name: "dependency", type: "registry:ui", dependencies: ["fancy-ui-react@0.8.0"] },
          ],
        });

      if (url.includes("signoff-ui.vercel.app"))
        return Response.json({
          homepage: "https://github.com/dgesteves/signoff-ui",
          items: [
            {
              name: "diff-review",
              type: "registry:component",
              meta: { version: "0.14.1", unreleasedChanges: false },
            },
            {
              name: "draft",
              type: "registry:component",
              meta: { version: "0.14.1", unreleasedChanges: true },
            },
          ],
        });

      if (url.endsWith("/signoff-ui"))
        return Response.json({
          name: "signoff-ui",
          versions: {
            "0.14.1": {
              name: "signoff-ui",
              version: "0.14.1",
              repository: { url: "git+https://github.com/dgesteves/signoff-ui.git" },
            },
          },
          time: { "0.14.1": "2026-11-03T00:00:00Z" },
        });

      if (url.includes("registry.npmjs.org"))
        return Response.json({
          name: "fancy-ui-react",
          versions: { "0.8.0": { name: "fancy-ui-react", version: "0.8.0" } },
          time: { "0.8.0": "2026-11-02T00:00:00Z" },
        });

      return Response.json({
        tag_name: "signoff-ui@0.14.1",
        draft: false,
        published_at: "2026-11-03T00:00:00Z",
      });
    },
  });

  expect(result.temporal.map((row: string[]) => [row[0], row[1], row[3], row[5]]).sort()).toEqual([
    ["@ballmac", "button", "registry-json", "2026-11-01T00:00:00.000Z"],
    ["@fancy-ui", "button", "npm", "2026-11-02T00:00:00.000Z"],
    ["@fancy-ui", "dialog", "npm", "2026-11-02T00:00:00.000Z"],
    ["@signoff-ui", "diff-review", "npm", "2026-11-03T00:00:00.000Z"],
  ]);
  expect(requests.filter((url) => url.endsWith("/fancy-ui-react"))).toHaveLength(1);
  expect(result.temporal.find((row: string[]) => row[0] === "@fancy-ui")[8]).toContain("#/items/");
});

it("uses fresh official health as advisory evidence and prioritizes local disagreements", async () => {
  const checkedAt = new Date().toISOString();

  const health = {
    schemaVersion: 1,
    scoreVersion: 1,
    status: "healthy",
    checkedAt,
    score: 95,
    hidden: false,
    monitoringLimited: false,
    statusReason: { code: "healthy_thresholds", message: "Recent checks pass" },
  };

  const requests: string[] = [];

  const result = await syncCatalogEvidenceForRegistries(
    [
      {
        name: "@offline",
        url: "https://offline.test/r/{name}.json",
        health: { ...health, status: "unavailable", hidden: true },
      },
      {
        name: "@healthy",
        url: "https://healthy.test/r/{name}.json",
        health,
        ranking: { version: 1, score: 90, itemCount: 2 },
      },
      {
        name: "@old",
        url: "https://old.test/r/{name}.json",
        health: { ...health, checkedAt: "2020-01-01T00:00:00Z" },
      },
    ],
    {
      concurrency: 1,
      previous: {
        "@healthy": {
          namespace: "@healthy",
          status: "available",
          item_count: 2,
          catalog_url: "https://healthy.test/r/registry.json",
        },
      },
      previousItems: { "@healthy": [{ name: "old", type: "registry:ui" }] },
      fetchImpl: async (url: string) => {
        requests.push(url);

        return url.includes("healthy.test")
          ? new Response("not found", { status: 404 })
          : Response.json({ items: [{ name: "button", type: "registry:ui" }] });
      },
    },
  );

  expect(requests[0]).toContain("healthy.test");
  expect(result.evidence["@healthy"]).toBeUndefined();
  expect(result.itemsByNamespace["@healthy"]).toBeUndefined();
  expect(result.report.reconciliation["@healthy"]).toMatchObject({
    upstream_health: { status: "healthy" },
    upstream_ranking: { itemCount: 2 },
    health_fresh: true,
    local_status: "unavailable",
    disposition: "healthy-local-failure",
  });
  expect(result.report.reconciliation["@offline"]).toMatchObject({
    local_status: "available",
    disposition: "upstream-local-disagreement",
  });
  expect(result.report.reconciliation["@old"]).toMatchObject({
    health_fresh: false,
    local_status: "available",
  });
});

it("excludes incomplete responses from the current catalog", async () => {
  const result = await syncCatalogEvidenceForRegistries(
    [
      {
        name: "@partial",
        url: "https://partial.test/r/{name}.json",
        health: {
          schemaVersion: 1,
          scoreVersion: 1,
          status: "healthy",
          checkedAt: new Date().toISOString(),
        },
        ranking: { version: 1, score: 90, itemCount: 2 },
      },
    ],
    {
      previous: { "@partial": { namespace: "@partial", status: "available", item_count: 2 } },
      previousItems: {
        "@partial": [
          { name: "one", type: "registry:ui" },
          { name: "two", type: "registry:ui" },
        ],
      },
      fetchImpl: async () =>
        Response.json({
          items: [{ name: "one", type: "registry:ui" }],
          pagination: { hasMore: true },
        }),
    },
  );

  expect(result.evidence["@partial"]).toBeUndefined();
  expect(result.itemsByNamespace["@partial"]).toBeUndefined();
  expect(result.report.failures[0].reason).toBe("incomplete-catalog");
});

it("discovers current style variants and keeps evidence for every attempted endpoint", async () => {
  const result = await syncCatalogEvidenceForRegistries(
    [{ name: "@style", url: "https://example.test/r/{style}/{name}.json" }],
    {
      fetchImpl: async (url: string) =>
        url.includes("/base/")
          ? Response.json({ items: [{ name: "button", type: "registry:ui" }] })
          : new Response("missing", { status: 404 }),
    },
  );

  expect(result.evidence["@style"].catalog_url).toContain("/base/");
  expect(result.report.reconciliation["@style"].attempts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ reason: "http-404" }),
      expect.objectContaining({
        reason: "verified",
        requested_url: "https://example.test/r/base/registry.json",
      }),
    ]),
  );
});

it("removes failed and removed namespaces, then fetches current items after recovery", async () => {
  const registry = { name: "@example", url: "https://example.test/r/{name}.json" };
  const previous = { "@example": { namespace: "@example", status: "available", item_count: 2 } };

  const previousItems = {
    "@example": [{ name: "old", type: "registry:ui" }],
    "@removed": [{ name: "gone", type: "registry:ui" }],
  };

  const failed = await syncCatalogEvidenceForRegistries([registry], {
    previous,
    previousItems,
    fetchImpl: async () => new Response("missing", { status: 404 }),
  });

  expect(failed.itemsByNamespace).toEqual({});
  expect(failed.evidence).toEqual({});
  expect(failed.report.reconciliation["@example"].local_status).toBe("unavailable");

  const restored = await syncCatalogEvidenceForRegistries([registry], {
    previous: failed.evidence,
    previousItems: failed.itemsByNamespace,
    fetchImpl: async () => Response.json({ items: [{ name: "new", type: "registry:ui" }] }),
  });

  expect(restored.itemsByNamespace["@example"]).toEqual([
    { name: "new", type: "registry:ui", rawItemUrl: "https://example.test/r/new.json" },
  ]);
  expect(restored.report.reconciliation["@example"].local_status).toBe("available");
});

it("accepts a smaller current catalog even when historical counts were higher", async () => {
  const result = await syncCatalogEvidenceForRegistries(
    [
      {
        name: "@example",
        url: "https://example.test/r/{name}.json",
        health: {
          schemaVersion: 1,
          scoreVersion: 1,
          status: "healthy",
          checkedAt: new Date().toISOString(),
        },
        ranking: { version: 1, score: 90, itemCount: 2 },
      },
    ],
    {
      previous: { "@example": { namespace: "@example", status: "available", item_count: 2 } },
      fetchImpl: async () => Response.json({ items: [{ name: "remaining", type: "registry:ui" }] }),
    },
  );

  expect(result.report.failure_count).toBe(0);
  expect(result.itemsByNamespace["@example"]).toHaveLength(1);
});
