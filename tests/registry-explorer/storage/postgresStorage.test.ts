import { describe, expect, it, vi } from "vitest";
import { testRouteDatabase } from "../fixtures/postgresFixture";
// @ts-ignore Standalone JavaScript PostgreSQL module.
import * as atlasPostgres from "#scripts/lib/storage/atlas-postgres.mjs";

// @ts-ignore Standalone PostgreSQL storage module.
import { pruneInactiveRegistryState } from "#scripts/lib/storage/prune-registry-state.mjs";
// @ts-ignore Standalone PostgreSQL recency module.
import { migrateRecency } from "#scripts/lib/atlas-recency.mjs";

const {
  transaction,
  replaceRawRegistries,
  readRawRegistries,
  replaceCatalogEvidence,
  readCatalogEvidence,
  replaceCatalogSnapshot,
  readCatalogSnapshot,
  replaceRegistrySnapshot,
  readRegistrySnapshot,
  replaceSourcePages,
  readSourcePages,
  putDocument,
  readDocument,
  replaceItemDetails,
  readItemDetail,
  putClassificationRun,
  putClassificationBatch,
  readClassificationRun,
  readClassificationBatches,
  upsertClassificationRunItems,
  readClassificationRunItems,
  resetClassificationRun,
} = atlasPostgres;

vi.setConfig({ testTimeout: 30000 });

describe("authoritative PostgreSQL storage", () => {
  it("persists related catalog, registry, source-page and detail records atomically", async () => {
    const db = await testRouteDatabase();

    try {
      await transaction(db, async (tx: any) => {
        await replaceRawRegistries(tx, [{ name: "@demo", homepage: "https://demo.test" }]);
        await replaceRegistrySnapshot(tx, {
          meta: { registry_count: 1 },
          registries: [{ official: { name: "@demo" }, atlas: { item_summaries: [] } }],
        });
        await replaceCatalogSnapshot(tx, {
          meta: { registry_count: 1, item_count: 1 },
          registries: { "@demo": [{ name: "button", type: "registry:ui" }] },
        });
        await replaceItemDetails(tx, "@demo", [{ name: "button", dependencies: ["react"] }]);
        await replaceSourcePages(tx, {
          "@demo/button": { url: "https://demo.test/components/button", level: "reviewed" },
        });
        await putDocument(tx, "catalog-taxonomy", "taxonomy", { version: "v1", roots: [] });
      });
      expect(await readRawRegistries(db)).toHaveLength(1);
      expect((await readCatalogSnapshot(db)).registries["@demo"]).toHaveLength(1);
      expect((await readRegistrySnapshot(db)).registries[0].official.name).toBe("@demo");
      expect(await readItemDetail(db, "@demo", "button")).toEqual({
        name: "button",
        dependencies: ["react"],
      });
      expect((await readSourcePages(db))["@demo/button"].level).toBe("reviewed");
      expect(await readDocument(db, "catalog-taxonomy")).toEqual({ version: "v1", roots: [] });
    } finally {
      await db.close();
    }
  });

  it("cascades removed registry evidence but keeps current registry evidence", async () => {
    const db = await testRouteDatabase();

    try {
      await replaceRawRegistries(db, [
        { name: "@current", homepage: "https://current.example" },
        { name: "@removed", homepage: "https://removed.example" },
      ]);
      await replaceCatalogEvidence(db, {
        "@current": { namespace: "@current", status: "available" },
        "@removed": { namespace: "@removed", status: "available" },
      });

      await replaceRawRegistries(db, [{ name: "@current", homepage: "https://current.example" }]);

      expect(await readCatalogEvidence(db)).toEqual({
        "@current": { namespace: "@current", status: "available" },
      });

      await expect(
        replaceCatalogEvidence(db, {
          "@impossible": { namespace: "@impossible", status: "available" },
        }),
      ).rejects.toMatchObject({ code: "23503" });
    } finally {
      await db.close();
    }
  });

  it("removes orphan detail rows after an official registry disappears", async () => {
    const db = await testRouteDatabase();

    try {
      await replaceCatalogSnapshot(db, {
        meta: {},
        registries: {
          "@active": [{ name: "button" }],
          "@removed": [{ name: "retired-button" }],
        },
      });
      await replaceItemDetails(db, "@active", [{ name: "button" }]);
      await replaceItemDetails(db, "@removed", [{ name: "retired-button" }]);

      await replaceCatalogSnapshot(db, {
        meta: {},
        registries: { "@active": [{ name: "button" }] },
      });

      expect(await readItemDetail(db, "@removed", "retired-button")).toBeNull();
      expect(await readItemDetail(db, "@active", "button")).toEqual({ name: "button" });
    } finally {
      await db.close();
    }
  });

  it("rolls back all nested writes when the outer transaction fails", async () => {
    const db = await testRouteDatabase();

    try {
      await expect(
        transaction(db, async (tx: any) => {
          await replaceCatalogSnapshot(tx, {
            meta: {},
            registries: { "@demo": [{ name: "button" }] },
          });
          await replaceItemDetails(tx, "@demo", [{ name: "button" }]);
          await putDocument(tx, "rollback-check", "test", { ok: true });
          throw Error("intentional rollback");
        }),
      ).rejects.toThrow("intentional rollback");
      expect((await readCatalogSnapshot(db)).registries["@demo"]).toBeUndefined();
      expect(await readItemDetail(db, "@demo", "button")).toBeNull();
      expect(await readDocument(db, "rollback-check")).toBeNull();
    } finally {
      await db.close();
    }
  });

  it("upserts and resets resumable classification batches without duplicate records", async () => {
    const db = await testRouteDatabase();

    try {
      await putClassificationRun(db, "fixture", { status: "running" });
      await putClassificationRun(db, "fixture", { status: "paused" });
      await putClassificationBatch(db, "fixture", 1, { completed: 1 });
      await putClassificationBatch(db, "fixture", 1, { completed: 2 });
      await upsertClassificationRunItems(db, "fixture", [
        { namespace: "@demo", name: "button", method: "pending" },
      ]);
      await upsertClassificationRunItems(db, "fixture", [
        { namespace: "@demo", name: "button", method: "deterministic" },
      ]);
      expect(await readClassificationRun(db, "fixture")).toEqual({ status: "paused" });
      expect(await readClassificationBatches(db, "fixture")).toEqual([{ completed: 2 }]);
      expect(await readClassificationRunItems(db, "fixture")).toEqual([
        { namespace: "@demo", name: "button", method: "deterministic" },
      ]);
      await resetClassificationRun(db, "fixture");
      expect(await readClassificationRun(db, "fixture")).toBeNull();
      expect(await readClassificationBatches(db, "fixture")).toEqual([]);
      expect(await readClassificationRunItems(db, "fixture")).toEqual([]);
    } finally {
      await db.close();
    }
  });
});

it("preserves observed recency across historical baselines, changes, and reappearance", async () => {
  // Standalone ESM storage module.
  const { migrateRecency, observeRegistryRecency, observeCatalogRecency } =
    // @ts-expect-error Standalone ESM module has no TypeScript declaration.
    await import("#scripts/lib/atlas-recency.mjs");

  const db = await testRouteDatabase();
  const first = "2026-12-01T00:00:00.000Z";
  const second = "2026-12-02T00:00:00.000Z";
  const third = "2026-12-03T00:00:00.000Z";

  try {
    await replaceRawRegistries(db, [{ name: "@old" }]);
    await replaceCatalogSnapshot(db, {
      registries: { "@old": [{ name: "existing", type: "registry:ui" }] },
    });
    await migrateRecency(db);
    await observeRegistryRecency(db, [{ name: "@old" }, { name: "@new" }], first);
    await observeCatalogRecency(
      db,
      { "@old": [{ name: "existing" }, { name: "new", title: "Original" }] },
      first,
    );
    await observeCatalogRecency(db, { "@old": [{ title: "Original", name: "new" }] }, second);
    await observeCatalogRecency(db, {}, third);
    await observeCatalogRecency(db, { "@old": [{ name: "new", title: "Changed" }] }, third);

    const rows = await atlasPostgres.exec(
      db,
      "SELECT namespace,name,first_seen_at,last_seen_at,last_changed_at FROM atlas.atlas_recency ORDER BY namespace,name",
    );

    const lookup = (namespace: string, name: string) =>
      rows.find(
        (row: { namespace: string; name: string }) =>
          row.namespace === namespace && row.name === name,
      );

    expect(lookup("@old", "")?.first_seen_at).toBeNull();
    expect(lookup("@old", "existing")?.first_seen_at).toBeNull();
    expect(new Date(lookup("@new", "")?.first_seen_at).toISOString()).toBe(first);
    expect(new Date(lookup("@old", "new")?.first_seen_at).toISOString()).toBe(first);
    expect(new Date(lookup("@old", "new")?.last_seen_at).toISOString()).toBe(third);
    expect(new Date(lookup("@old", "new")?.last_changed_at).toISOString()).toBe(third);
  } finally {
    await db.close();
  }
});

it("backfills the earliest archived presence without changing observation or publication", async () => {
  const { migrateRecency, backfillPresence, observeCatalogRecency, recordPublicationEvidence } =
    // @ts-expect-error Standalone ESM module has no TypeScript declaration.
    await import("#scripts/lib/atlas-recency.mjs");

  const db = await testRouteDatabase();
  const original = "2026-11-10T00:00:00.000Z";
  const earlier = "2026-10-07T00:00:00.000Z";

  try {
    await atlasPostgres.exec(
      db,
      `CREATE TABLE atlas.atlas_recency (
        namespace text NOT NULL,
        name text NOT NULL,
        first_seen_at timestamptz,
        last_seen_at timestamptz,
        last_changed_at timestamptz,
        fingerprint text,
        published_at timestamptz,
        publication_source text,
        PRIMARY KEY (namespace, name)
      )`,
    );
    await migrateRecency(db);
    await observeCatalogRecency(db, { "@example": [{ name: "button" }] }, original);
    await backfillPresence(db, [["@example", "button", earlier, "archive:older"]]);
    await backfillPresence(db, [["@example", "button", original, "archive:newer"]]);
    await recordPublicationEvidence(db, [
      [
        "@example",
        "button",
        earlier,
        "https://example.test/r/registry.json#/items/0/meta/publishedAt",
      ],
    ]);
    await recordPublicationEvidence(db, [
      ["@example", "button", original, "https://example.test/other.json"],
    ]);

    const row = await atlasPostgres.one(
      db,
      "SELECT * FROM atlas.atlas_recency WHERE namespace=$1 AND name=$2",
      ["@example", "button"],
    );

    expect(new Date(row.first_seen_at).toISOString()).toBe(earlier);
    expect(row.first_seen_source).toBe("archive:older");
    expect(new Date(row.last_seen_at).toISOString()).toBe(original);
    expect(row.published_at).toBeNull();
    expect(row.publication_source).toBeNull();
  } finally {
    await db.close();
  }
});

it("reconciles corrected publication claims, abstains on conflicts, and preserves observation history", async () => {
  const { migrateRecency, recordPublicationEvidence } =
    // @ts-expect-error Standalone ESM storage module.
    await import("#scripts/lib/atlas-recency.mjs");

  const db = await testRouteDatabase();
  const source = "https://example.test/r/registry.json";
  const first = "2026-11-01T00:00:00.000Z";
  const corrected = "2026-11-02T00:00:00.000Z";
  const observation = "2026-12-07T00:00:00.000Z";

  try {
    await migrateRecency(db);
    await recordPublicationEvidence(
      db,
      [["@test", "button", first, source + "#/items/0/meta/publishedAt"]],
      observation,
    );
    await recordPublicationEvidence(
      db,
      [["@test", "button", corrected, source + "#/items/1/meta/publishedAt"]],
      "2026-12-08T00:00:00Z",
    );

    const query = () =>
      atlasPostgres.one(
        db,
        "SELECT published_at FROM atlas.atlas_recency WHERE namespace='@test' AND name='button'",
      );

    expect(new Date((await query()).published_at).toISOString()).toBe(corrected);
    await recordPublicationEvidence(
      db,
      [["@test", "button", first, "https://other.test/catalog.json"]],
      "2026-12-09T00:00:00Z",
    );
    expect((await query()).published_at).toBeNull();

    const count = await atlasPostgres.one(
      db,
      "SELECT count(*)::int AS count FROM atlas.atlas_temporal_evidence WHERE namespace='@test'",
    );

    expect(count.count).toBe(3);
  } finally {
    await db.close();
  }
});

it("replays identical release evidence without duplicate observations or publication", async () => {
  const { migrateRecency } =
    // @ts-expect-error Standalone ESM storage module.
    await import("#scripts/lib/atlas-recency.mjs");

  const { recordTemporalEvidence } =
    // @ts-expect-error Standalone ESM storage module.
    await import("#scripts/lib/temporal/storage.mjs");

  const db = await testRouteDatabase();

  try {
    await migrateRecency(db);

    const rows = [
      [
        "@test",
        "",
        "release",
        "npm",
        "example@1.0.0",
        "2026-11-01T00:00:00Z",
        "instant",
        "https://registry.npmjs.org/example#/time/1.0.0",
        "https://www.npmjs.com/package/example",
      ],
    ];

    const observed = "2026-12-07T00:00:00Z";

    await recordTemporalEvidence(db, rows, observed);
    await recordTemporalEvidence(db, rows, observed);

    const evidence = await atlasPostgres.one(
      db,
      "SELECT count(*)::int AS count, min(mapping_source) AS mapping_source FROM atlas.atlas_temporal_evidence WHERE namespace='@test'",
    );

    const publication = await atlasPostgres.one(
      db,
      "SELECT published_at FROM atlas.atlas_recency WHERE namespace='@test'",
    );

    expect(evidence.count).toBe(1);
    expect(evidence.mapping_source).toBe("https://www.npmjs.com/package/example");
    expect(publication).toBeNull();
  } finally {
    await db.close();
  }
});

it("selects the latest unambiguous release per exact catalog identity", async () => {
  const { migrateRecency } =
    // @ts-expect-error Standalone ESM storage module.
    await import("#scripts/lib/atlas-recency.mjs");

  const { recordTemporalEvidence, readLatestReleaseRows } =
    // @ts-expect-error Standalone ESM storage module.
    await import("#scripts/lib/temporal/storage.mjs");

  const db = await testRouteDatabase();
  const source = "https://api.github.com/repos/example/repo/releases/tags/v1";

  const row = (name: string, subject: string, date: string, kind = "release") => [
    "@example",
    name,
    kind,
    "github",
    subject,
    date,
    "instant",
    source,
    "https://github.com/example/repo",
  ];

  try {
    await migrateRecency(db);
    await recordTemporalEvidence(
      db,
      [
        row("", "repo@v1", "2026-11-01T00:00:00Z"),
        row("", "repo@v2", "2026-11-10T00:00:00Z"),
        row("", "repo:registry.json", "2026-12-06T00:00:00Z", "revision"),
        row("button", "repo@v1", "2026-11-03T00:00:00Z"),
      ],
      "2026-12-01T00:00:00Z",
    );
    await recordTemporalEvidence(
      db,
      [row("", "repo@v2", "2026-11-02T00:00:00Z"), row("", "repo@v2", "2026-11-04T00:00:00Z")],
      "2026-12-02T00:00:00Z",
    );
    const rows = await readLatestReleaseRows(db);
    expect(
      rows.map((entry: { namespace: string; name: string; released_at: Date; subject: string }) => [
        entry.namespace,
        entry.name,
        entry.released_at.toISOString(),
        entry.subject,
      ]),
    ).toEqual([
      ["@example", "", "2026-11-01T00:00:00.000Z", "repo@v1"],
      ["@example", "button", "2026-11-03T00:00:00.000Z", "repo@v1"],
    ]);
    await recordTemporalEvidence(
      db,
      [row("", "repo@v2", "2026-11-05T00:00:00Z")],
      "2026-12-03T00:00:00Z",
    );
    expect((await readLatestReleaseRows(db))[0].subject).toBe("repo@v2");
  } finally {
    await db.close();
  }
});

it("does not mistake upstream health changes for registry metadata updates", async () => {
  const { migrateRecency, observeRegistryRecency } =
    // @ts-expect-error Standalone ESM module.
    await import("#scripts/lib/atlas-recency.mjs");

  const { createHash } = await import("node:crypto");
  const db = await testRouteDatabase();
  const previous = { health: { score: 80 }, name: "@health", ranking: { score: 90 } };

  try {
    await replaceRawRegistries(db, [previous]);
    await migrateRecency(db);
    const legacy = createHash("sha256").update(JSON.stringify(previous)).digest("hex");

    await atlasPostgres.exec(
      db,
      "UPDATE atlas.atlas_recency SET fingerprint=$1,last_seen_at=$2 WHERE namespace='@health' AND name=''",
      [legacy, "2026-12-01T00:00:00Z"],
    );
    await observeRegistryRecency(
      db,
      [{ ...previous, health: { score: 99 }, ranking: { score: 100 } }],
      "2026-12-02T00:00:00Z",
    );

    const [afterHealth] = await atlasPostgres.exec(
      db,
      "SELECT last_changed_at FROM atlas.atlas_recency WHERE namespace='@health' AND name=''",
    );

    expect(afterHealth.last_changed_at).toBeNull();

    await observeRegistryRecency(
      db,
      [{ ...previous, description: "Updated" }],
      "2026-12-03T00:00:00Z",
    );

    const [afterMetadata] = await atlasPostgres.exec(
      db,
      "SELECT last_changed_at FROM atlas.atlas_recency WHERE namespace='@health' AND name=''",
    );

    expect(afterMetadata.last_changed_at.toISOString()).toBe("2026-12-03T00:00:00.000Z");
  } finally {
    await db.close();
  }
});

it("deletes inactive registry tracking while preserving current registry evidence", async () => {
  const db = await testRouteDatabase();

  try {
    await migrateRecency(db);
    await replaceRawRegistries(db, [{ name: "@live" }]);
    await db.exec("INSERT INTO atlas_recency(namespace,name) VALUES ('@gone',''),('@live','')");
    await replaceSourcePages(db, {
      "@gone/button": { url: "https://gone.test/button", level: "reviewed" },
      "@live/button": { url: "https://live.test/button", level: "reviewed" },
    });
    await putDocument(db, "registry-icons", "registry-enrichment", {
      icons: { "@gone": {}, "@live": {} },
      missing: [{ namespace: "@gone" }],
    });
    await putDocument(db, "catalog-evidence-report", "sync-report", { failures: ["@gone"] });
    await transaction(db, pruneInactiveRegistryState);

    expect(Object.keys(await readSourcePages(db))).toEqual(["@live/button"]);
    expect(await db.exec("SELECT namespace FROM atlas_recency")).toEqual([{ namespace: "@live" }]);
    expect(Object.keys((await readDocument(db, "registry-icons")).icons)).toEqual(["@live"]);
    expect(await readDocument(db, "catalog-evidence-report")).toBeNull();
  } finally {
    await db.close();
  }
});
