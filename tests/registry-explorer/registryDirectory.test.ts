import {
  parseRegistryMonitoring,
  registryHealthStatus,
} from "../../src/registry-explorer/core/registryMonitoring";
import { TEST_CATALOG_POLICY } from "./testCatalogPolicy";
import { describe, expect, it } from "vitest";
import {
  buildRegistryDirectory,
  registryCatalogCoverage,
} from "../../src/registry-explorer/core/registryDirectory";
import type {
  Registry,
  RegistryCatalogIndex,
} from "../../src/registry-explorer/core/registry.schema";

function registry(
  name: string,
  comparisonEvidence: "catalog" | "stale-catalog" | "none" = "catalog",
): Registry {
  return {
    name,
    url: `https://example.test/${name.slice(1)}`,
    description: `Description for ${name}`,
    atlas: {
      aliases: [],
      coverageStatus: "verified",
      confidence: "high",
      notes: "",
      catalogStatus: "available",
      comparisonEvidence,
    },
    mirror: {
      officialName: name,
      registryUrlTemplate: "https://example.test/r/{name}.json",
      sourceUrl: "https://example.test/registries.json",
      syncedAt: "2026-09-28T00:00:00.000Z",
      upstreamCount: 4,
      localCount: 4,
      warnings: [],
    },
    itemSummaries: [],
  };
}

function index(registries: RegistryCatalogIndex["registries"]): RegistryCatalogIndex {
  return {
    meta: {
      registry_count: Object.keys(registries).length,
      item_count: Object.values(registries).reduce((sum, items) => sum + items.length, 0),
    },
    registries,
  };
}

describe("registryDirectory", () => {
  it("counts distinct component identities on a registry profile without altering the raw import", () => {
    const catalog = index({
      "@alpha": [
        { name: "button", type: "registry:ui" },
        { name: "button", type: "registry:ui" },
        { name: "forms/button", type: "registry:ui" },
      ],
    });

    expect(catalog.meta.item_count).toBe(3);
    expect(
      buildRegistryDirectory([registry("@alpha")], catalog, { policy: TEST_CATALOG_POLICY })
        .entries[0].itemCount,
    ).toBe(2);
  });

  it("uses compact-index bucket counts instead of reviewed item summaries", () => {
    const catalog = index({
      "@large": Array.from({ length: 125 }, (_, i) => ({
        name: `item-${i}`,
        type: "registry:component",
      })),
    });

    const result = buildRegistryDirectory([registry("@large")], catalog, {
      policy: TEST_CATALOG_POLICY,
    });

    expect(result.entries[0]).toMatchObject({
      itemCount: 125,
      coverage: "current",
    });
    expect(result.coverageCounts).toEqual({
      current: 1,
      stale: 0,
      empty: 0,
      failed: 0,
    });
  });

  it("distinguishes current, stale, empty, and failed catalog coverage", () => {
    const catalog = index({
      "@current": [{ name: "button", type: "registry:ui" }],
      "@stale": [{ name: "card", type: "registry:ui" }],
      "@empty": [],
    });

    expect(registryCatalogCoverage(registry("@current"), catalog)).toBe("current");
    expect(registryCatalogCoverage(registry("@stale", "stale-catalog"), catalog)).toBe("stale");
    expect(registryCatalogCoverage(registry("@empty"), catalog)).toBe("empty");
    expect(registryCatalogCoverage(registry("@failed", "none"), catalog)).toBe("failed");
  });

  it("searches registry identity/description and paginates the directory", () => {
    const registries = Array.from({ length: 65 }, (_, i) =>
      registry(`@registry-${String(i).padStart(2, "0")}`),
    );

    const catalog = index(
      Object.fromEntries(
        registries.map((item) => [item.name, [{ name: "button", type: "registry:ui" }]]),
      ),
    );

    const page = buildRegistryDirectory(registries, catalog, {
      policy: TEST_CATALOG_POLICY,
      page: 3,
      pageSize: 20,
    });

    expect(page.total).toBe(65);
    expect(page.pageCount).toBe(4);
    expect(page.entries[0]?.registry.name).toBe("@registry-40");

    const searched = buildRegistryDirectory(registries, catalog, {
      policy: TEST_CATALOG_POLICY,
      search: "registry-12",
    });

    expect(searched.entries.map((entry) => entry.registry.name)).toEqual(["@registry-12"]);
  });
});

describe("registry asset-type filters", () => {
  it("ignores unsupported item types when filtering components", () => {
    const items = index({ "@unknown": [{ name: "unknown", type: "registry:unsupported" }] });
    expect(
      buildRegistryDirectory([registry("@unknown")], items, {
        policy: TEST_CATALOG_POLICY,
        assetKinds: ["component"],
      }).total,
    ).toBe(0);
  });

  it("matches any selected asset type and uses the approved alphabetical sort", () => {
    const regs = [
      registry("@components"),
      registry("@templates"),
      registry("@themes"),
      registry("@mixed"),
    ];

    const data = index({
      "@components": [{ name: "button", type: "registry:ui" }],
      "@templates": [{ name: "landing", type: "registry:page" }],
      "@themes": [{ name: "tint", type: "registry:theme" }],
      "@mixed": [
        { name: "button", type: "registry:ui" },
        { name: "landing", type: "registry:page" },
      ],
    });

    const filtered = buildRegistryDirectory(regs, data, {
      policy: TEST_CATALOG_POLICY,
      assetKinds: ["page", "theme"],
      sort: "name",
    });

    expect(filtered.entries.map((entry) => entry.registry.name)).toEqual([
      "@mixed",
      "@templates",
      "@themes",
    ]);
  });
});

describe("corrective registry controls", () => {
  it("filters coverage before pagination and sorts by indexed item count", () => {
    const regs = [
      registry("@small"),
      registry("@large"),
      registry("@stale", "stale-catalog"),
      registry("@failed", "none"),
    ];

    const catalog = index({
      "@small": [{ name: "one", type: "registry:ui" }],
      "@large": [
        { name: "one", type: "registry:ui" },
        { name: "two", type: "registry:ui" },
        { name: "three", type: "registry:ui" },
      ],
      "@stale": [{ name: "old", type: "registry:ui" }],
    });

    const current = buildRegistryDirectory(regs, catalog, {
      policy: TEST_CATALOG_POLICY,
      coverage: ["current"],
      sort: "item-count-desc",
      pageSize: 1,
    });

    expect(current.total).toBe(2);
    expect(current.entries.map((entry) => entry.registry.name)).toEqual(["@large"]);

    const unavailable = buildRegistryDirectory(regs, catalog, {
      policy: TEST_CATALOG_POLICY,
      coverage: ["failed"],
    });

    expect(unavailable.entries.map((entry) => entry.registry.name)).toEqual(["@failed"]);
  });
});

it("sorts recently added libraries with unknown dates last", () => {
  const libraries = [
    registry("@aaa"),
    { ...registry("@older"), recency: { firstSeenAt: "2026-12-01T00:00:00.000Z" } },
    { ...registry("@newer"), recency: { firstSeenAt: "2026-12-07T00:00:00.000Z" } },
  ];

  const result = buildRegistryDirectory(libraries, index({}), {
    policy: TEST_CATALOG_POLICY,
    sort: "recently-added",
  });

  expect(result.entries.map((entry) => entry.registry.name)).toEqual(["@newer", "@older", "@aaa"]);
});

it("filters libraries by the selected recency dimension", () => {
  const libraries = [
    {
      ...registry("@old"),
      recency: {
        firstSeenAt: "2026-11-01T00:00:00.000Z",
        lastChangedAt: "2026-12-06T00:00:00.000Z",
      },
    },
    { ...registry("@new"), recency: { firstSeenAt: "2026-12-06T00:00:00.000Z" } },
  ];

  const result = buildRegistryDirectory(libraries, index({}), {
    policy: TEST_CATALOG_POLICY,
    sort: "recently-updated",
    recencyDays: 7,
    now: Date.parse("2026-12-07T00:00:00.000Z"),
  });

  expect(result.entries.map((entry) => entry.registry.name)).toEqual(["@old"]);
});

it("sorts documented releases independently of publication and excludes unknown dates with a window", () => {
  const releaseSource = "https://github.com/example/repo/releases/tag/v1";

  const libraries = [
    {
      ...registry("@undated"),
      recency: {
        publishedAt: "2026-12-06T00:00:00Z",
        publicationSource: "https://example.test/published",
      },
    },
    { ...registry("@older"), recency: { releasedAt: "2026-11-01T00:00:00Z", releaseSource } },
    { ...registry("@newer"), recency: { releasedAt: "2026-12-06T00:00:00Z", releaseSource } },
    { ...registry("@unsupported"), recency: { releasedAt: "2026-12-07T00:00:00Z" } },
  ];

  const options = { policy: TEST_CATALOG_POLICY, sort: "recently-released" as const };

  expect(
    buildRegistryDirectory(libraries, index({}), options).entries.map(
      (entry) => entry.registry.name,
    ),
  ).toEqual(["@newer", "@older", "@undated", "@unsupported"]);
  expect(
    buildRegistryDirectory(libraries, index({}), {
      ...options,
      recencyDays: 7,
      now: Date.parse("2026-12-07T00:00:00Z"),
    }).entries.map((entry) => entry.registry.name),
  ).toEqual(["@newer"]);
});

it("filters official health separately from local coverage and sorts recorded ranking", () => {
  const now = Date.parse("2026-12-07T23:00:00Z");

  const healthy = {
    ...registry("@healthy", "stale-catalog"),
    monitoring: {
      health: { status: "healthy" as const, checkedAt: "2026-12-07T22:00:00Z", score: 98 },
      ranking: { score: 72, itemCount: 1 },
    },
  };

  const degraded = {
    ...registry("@degraded"),
    monitoring: {
      health: { status: "degraded" as const, checkedAt: "2026-12-07T22:00:00Z", score: 40 },
      ranking: { score: 90, itemCount: 1 },
    },
  };

  const outdated = {
    ...registry("@old"),
    monitoring: {
      health: { status: "healthy" as const, checkedAt: "2026-12-06T22:00:00Z", score: 100 },
    },
  };

  const regs = [outdated, healthy, degraded, registry("@missing")];

  const data = index({
    "@healthy": [{ name: "old", type: "registry:ui" }],
    "@degraded": [{ name: "new", type: "registry:ui" }],
  });

  const options = { policy: TEST_CATALOG_POLICY, now };
  expect(
    buildRegistryDirectory(regs, data, { ...options, sort: "upstream-rank" }).entries.map(
      (e) => e.registry.name,
    ),
  ).toEqual(["@degraded", "@healthy", "@missing", "@old"]);
  expect(
    buildRegistryDirectory(regs, data, { ...options, sort: "health-score" }).entries.map(
      (e) => e.registry.name,
    ),
  ).toEqual(["@healthy", "@degraded", "@missing", "@old"]);
  expect(
    buildRegistryDirectory(regs, data, {
      ...options,
      health: ["healthy"],
      coverage: ["stale"],
    }).entries.map((e) => e.registry.name),
  ).toEqual(["@healthy"]);
  expect(
    buildRegistryDirectory(regs, data, { ...options, health: ["unknown"] }).entries.map(
      (e) => e.registry.name,
    ),
  ).toEqual(["@missing", "@old"]);
});

it("validates runtime telemetry versions, timestamps and score ranges independently", () => {
  const now = Date.parse("2026-12-07T23:00:00Z");

  const monitoring = parseRegistryMonitoring({
    upstream_health: {
      schemaVersion: 1,
      status: "healthy",
      checkedAt: "2026-12-08T00:00:00Z",
      score: 99,
    },
    upstream_ranking: { version: 1, score: 101, itemCount: 4 },
  });

  expect(registryHealthStatus(monitoring, now)).toBe("unknown");
  expect(monitoring?.ranking).toBeUndefined();
  expect(
    parseRegistryMonitoring({
      upstream_health: { schemaVersion: 2, status: "healthy", checkedAt: "2026-12-07T22:00:00Z" },
      upstream_ranking: { version: 1, score: 90, itemCount: 4 },
    }),
  ).toMatchObject({ health: undefined, ranking: { score: 90, itemCount: 4 } });
});
