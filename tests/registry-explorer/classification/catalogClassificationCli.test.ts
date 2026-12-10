import { vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonInput } from "#app/registry-explorer/core/jsonInput";

vi.setConfig({ testTimeout: 30000 });

import { testRouteDatabase } from "../fixtures/postgresFixture";
import { describe, expect, it } from "vitest";
// @ts-ignore Standalone Node ESM script intentionally has no TypeScript declaration.
import * as catalogClassificationCli from "#scripts/catalog/classify-registry-catalog.mjs";

const {
  classifyRegistryCatalog,
  main,
  parseCatalogClassificationArgs,
  runCatalogClassificationBatches,
} = catalogClassificationCli;

// @ts-ignore Standalone Node ESM module.
import { validateCatalogTaxonomy } from "#scripts/lib/catalog-taxonomy.mjs";
// @ts-ignore Standalone Node ESM module.
import * as atlasDatabase from "#scripts/lib/storage/atlas-postgres.mjs";

const { putDocument, readClassificationRun, readClassificationRunItems, replaceCatalogSnapshot } =
  atlasDatabase;

const fixtureTaxonomy = validateCatalogTaxonomy({
  version: "fixture-v1",
  roots: [
    {
      id: "application",
      label: "Application",
      aliases: [],
      what: "Application surfaces.",
      notFor: [],
      examples: [],
      children: [
        {
          id: "application/app-shell",
          label: "App Shell",
          aliases: ["app shell"],
          what: "App frame.",
          notFor: [],
          examples: [],
          children: [],
        },
      ],
    },
    {
      id: "controls",
      label: "Controls",
      aliases: [],
      what: "Controls.",
      notFor: [],
      examples: [],
      children: [
        {
          id: "controls/button",
          label: "Button",
          aliases: ["button"],
          what: "Button control.",
          notFor: [],
          examples: [],
          children: [],
        },
      ],
    },
  ],
});

async function fixtureDatabase() {
  const db = await testRouteDatabase();
  const dir = process.cwd();
  await replaceCatalogSnapshot(db, {
    meta: { registry_count: 2, item_count: 3 },
    registries: {
      "@alpha": [
        { name: "app-shell", title: "App Shell", type: "registry:block" },
        { name: "mystery", title: "Mystery Workspace", type: "registry:block" },
      ],
      "@beta": [{ name: "button", title: "Button", type: "registry:ui" }],
    },
  });
  await putDocument(db, "catalog-taxonomy", "taxonomy", fixtureTaxonomy);
  await putDocument(db, "catalog-kind-overrides", "taxonomy-support", { registryDefaults: {} });

  return { dir, db };
}

describe("catalog classification CLI arguments", () => {
  it("parses database-backed local classification controls and bounded defaults", () => {
    expect(
      parseCatalogClassificationArgs([
        "--run-id",
        "fixture-run",
        "--deterministic-only",
        "--all-batches",
        "--resume",
      ]),
    ).toMatchObject({
      runId: "fixture-run",
      maxRegistries: 20,
      deterministicOnly: true,
      allBatches: true,
      resume: true,
    });
  });

  it("rejects browser/profile flags, missing run ids, and invalid resume use", () => {
    expect(() => parseCatalogClassificationArgs(["--profile", "anything"])).toThrow(/unknown/i);
    expect(() => parseCatalogClassificationArgs(["--run-id", "fixture", "--resume"])).toThrow(
      /all-batches/i,
    );
    expect(() => parseCatalogClassificationArgs(["--deterministic-only"])).toThrow(/run-id/i);
  });

  it("dry-plans the database catalog without browser arguments or a run id", async () => {
    const fixture = await fixtureDatabase();
    const result = await main(["--dry-run", "--max-registries", "1"], fixture.dir, fixture.db);
    expect(result).toMatchObject({
      dryRun: true,
      totalRegistries: 2,
      batchSize: 1,
      nextCursor: "@alpha",
    });
    expect(result.registries).toEqual([{ namespace: "@alpha", itemCount: 2 }]);
  }, 30_000);
});

describe("catalog classification batching", () => {
  it("resumes after the first batch is interrupted and rejects a different policy", async () => {
    const database = await testRouteDatabase();

    const options = {
      database,
      runId: "first-batch-interrupted",
      taxonomyFingerprint: "sha256:tax",
      catalogFingerprint: "sha256:catalog",
      policyFingerprint: "sha256:policy",
    };

    const row = { namespace: "@alpha", name: "app-shell" };

    try {
      await expect(
        runCatalogClassificationBatches({
          ...options,
          executeBatch: async () => {
            await atlasDatabase.upsertClassificationRunItems(database, options.runId, [row]);
            throw new Error("interrupted");
          },
        }),
      ).rejects.toThrow("interrupted");
      expect(await readClassificationRun(database, options.runId)).toMatchObject({
        status: "running",
        batches: 0,
      });

      const executeBatch = vi.fn(async () => ({
        completed: 1,
        failed: 0,
        totalRegistries: 1,
        nextCursor: null,
      }));

      await expect(
        runCatalogClassificationBatches({
          ...options,
          resume: true,
          policyFingerprint: "different",
          executeBatch,
        }),
      ).rejects.toThrow(/policy mismatch/);
      expect(executeBatch).not.toHaveBeenCalled();
      expect(
        await runCatalogClassificationBatches({ ...options, resume: true, executeBatch }),
      ).toMatchObject({ status: "completed", batches: 1 });
      expect(await readClassificationRunItems(database, options.runId)).toEqual([row]);
    } finally {
      await database.close();
    }
  });

  it("persists resumable state and fingerprints in PostgreSQL", async () => {
    const database = await testRouteDatabase();
    const seen: Array<string | undefined> = [];

    await runCatalogClassificationBatches({
      database,
      runId: "fixture-run",
      initialCursor: undefined,
      resume: false,
      taxonomyVersion: "fixture-v1",
      taxonomyFingerprint: "sha256:tax",
      catalogFingerprint: "sha256:catalog",
      stopAfterBatches: 1,
      executeBatch: async (cursor: string | undefined) => {
        seen.push(cursor);

        return {
          completed: 1,
          failed: 0,
          totalRegistries: 2,
          nextCursor: "@alpha",
          results: [],
        };
      },
    });

    const resumed: Array<string | undefined> = [];

    const result = await runCatalogClassificationBatches({
      database,
      runId: "fixture-run",
      initialCursor: undefined,
      resume: true,
      taxonomyVersion: "fixture-v1",
      taxonomyFingerprint: "sha256:tax",
      catalogFingerprint: "sha256:catalog",
      executeBatch: async (cursor: string | undefined) => {
        resumed.push(cursor);

        return {
          completed: 1,
          failed: 0,
          totalRegistries: 2,
          nextCursor: null,
          results: [],
        };
      },
    });

    expect(seen).toEqual([undefined]);
    expect(resumed).toEqual(["@alpha"]);
    expect(result).toMatchObject({
      status: "completed",
      batches: 2,
      completed: 2,
      failed: 0,
      nextCursor: null,
    });
    expect(await readClassificationRun(database, "fixture-run")).toMatchObject({
      taxonomyFingerprint: "sha256:tax",
      catalogFingerprint: "sha256:catalog",
    });

    await expect(
      runCatalogClassificationBatches({
        database,
        runId: "fixture-run",
        resume: true,
        taxonomyFingerprint: "sha256:changed",
        catalogFingerprint: "sha256:catalog",
        executeBatch: async () => ({ completed: 0, failed: 0, nextCursor: null, results: [] }),
      }),
    ).rejects.toThrow(/fingerprint/i);
    await database.close();
  });
});

describe("catalog classification artifacts", () => {
  it("stores every deterministic registry result in PostgreSQL and marks model-required items pending", async () => {
    const fixture = await fixtureDatabase();

    const result = await main(
      [
        "--run-id",
        "deterministic-run",
        "--max-registries",
        "1",
        "--all-batches",
        "--deterministic-only",
      ],
      fixture.dir,
      fixture.db,
    );

    expect(result).toMatchObject({ status: "completed", completed: 2, failed: 0, batches: 2 });

    const items = await readClassificationRunItems(fixture.db, "deterministic-run");
    const state = await readClassificationRun(fixture.db, "deterministic-run");
    await fixture.db.close();

    expect(items).toHaveLength(3);
    expect(
      items.find((item: any) => item.namespace === "@alpha" && item.name === "app-shell"),
    ).toMatchObject({
      kind: "block",
      taxonomyVersion: "fixture-v1",
      canonical: {
        primary: "application/app-shell",
        path: ["application", "application/app-shell"],
      },
      method: "deterministic-alias",
    });
    expect(
      items.find((item: any) => item.namespace === "@alpha" && item.name === "mystery"),
    ).toMatchObject({
      kind: "block",
      canonical: { primary: null, path: [] },
      method: "unclassified",
      pendingDecision: true,
    });
    expect(state).toMatchObject({
      status: "completed",
      completed: 2,
      failed: 0,
      taxonomyVersion: "fixture-v1",
    });
  }, 30_000);

  it("keeps publisher icon assets in Icons and accepts an icon system's exact label", async () => {
    const iconTaxonomy = validateCatalogTaxonomy({
      version: "icon-v1",
      roots: [
        {
          id: "foundation",
          label: "Foundation",
          aliases: [],
          what: "Foundational design assets.",
          notFor: [],
          examples: [],
          children: [
            {
              id: "foundation/iconography",
              label: "Iconography",
              aliases: ["icons"],
              what: "Icon systems and usage rules.",
              notFor: [],
              examples: [],
              children: [],
            },
          ],
        },
      ],
    });

    const artifact = await classifyRegistryCatalog({
      namespace: "@keyline",
      items: [
        {
          name: "accessibility",
          title: "Accessibility",
          type: "registry:component",
          description: "An icon drawing on a 24×24 grid.",
        },
        {
          name: "icon-system",
          title: "Iconography",
          type: "registry:component",
          kind: "component",
        },
      ],
      taxonomy: iconTaxonomy,
      taxonomyFingerprint: "sha256:tax",
      catalogFingerprint: "sha256:catalog",
      deterministicOnly: true,
      kindOverrides: { registryDefaults: { "@keyline": "icon" } },
    });

    expect(artifact.items[0]).toMatchObject({
      namespace: "@keyline",
      name: "accessibility",
      kind: "icon",
      method: "deterministic-kind",
      canonical: {
        primary: null,
        path: [],
      },
    });
    expect(artifact.items[0]).not.toHaveProperty("pendingDecision");
    expect(artifact.items[1]).toMatchObject({
      kind: "component",
      canonical: { primary: "foundation/iconography" },
    });
  });

  it("records System One model and decision traces when classification requires a choice", async () => {
    const artifact = await classifyRegistryCatalog({
      namespace: "@demo",
      items: [
        { name: "assistant-workspace", title: "Assistant Workspace", type: "registry:block" },
      ],
      taxonomy: fixtureTaxonomy,
      taxonomyFingerprint: "sha256:tax",
      catalogFingerprint: "sha256:catalog",
      deterministicOnly: false,
      choose: async ({ node }: any) => {
        if (node === null)
          return {
            choice: "application",
            probabilities: { application: 0.7, controls: 0.2, UNCLASSIFIED: 0.1 },
            confidence: 0.3,
            model: "fixture-model",
          };

        if (node.id === "application")
          return {
            choice: "application/app-shell",
            probabilities: { "application/app-shell": 0.8, THIS_CATEGORY: 0.2 },
            confidence: 0.4,
            model: "fixture-model",
          };

        return {
          choice: "THIS_CATEGORY",
          probabilities: { "controls/button": 0.4, THIS_CATEGORY: 0.6 },
          confidence: 0.1,
          model: "fixture-model",
        };
      },
    });

    expect(artifact.items[0]).toMatchObject({
      method: "system-one",
      canonical: { primary: "application/app-shell" },
      systemOne: { model: "fixture-model", beamWidth: 2 },
    });
    expect(artifact.items[0].systemOne.decisions.length).toBeGreaterThan(0);
  });
});

type FixtureDatabase = Awaited<ReturnType<typeof testRouteDatabase>>;

const { catalogArtifactFingerprint, main: evaluateMain } = await vi.importActual<{
  catalogArtifactFingerprint(value: JsonInput): string;
  main(
    args: string[],
    cwd: string,
    db: FixtureDatabase,
  ): Promise<{
    beamRunId: string;
    greedyRunId?: string;
    classificationRunFingerprint: string;
    evaluationReportFingerprint: string;
  }>;
}>("#scripts/catalog/evaluate-catalog-classifications.mjs");

const { main: promoteMain } = await vi.importActual<{
  main(
    args: string[],
    cwd: string,
    db: FixtureDatabase,
  ): Promise<{
    items: Array<{ canonical: JsonInput }>;
  }>;
}>("#scripts/catalog/promote-catalog-classifications.mjs");

const { replaceClassificationOverlay } = await vi.importActual<{
  replaceClassificationOverlay(
    db: FixtureDatabase,
    overlay: { [field: string]: JsonInput },
  ): Promise<void>;
}>("#scripts/lib/storage/atlas-storage.mjs");

describe("classification promotion lifecycle", () => {
  it("promotes a complete run while leaving source-only items outside the reviewed overlay", async () => {
    const { db, dir } = await fixtureDatabase();
    const temp = await mkdtemp(join(tmpdir(), "atlas-source-only-"));
    const decisions = join(temp, "decisions.json");

    const choose = vi.fn(() => {
      throw new Error("Unexpected model request");
    });

    try {
      const fingerprints = await main(["--dry-run"], dir, db);
      const { taxonomyFingerprint, catalogFingerprint } = fingerprints;
      const primary = "application/app-shell";
      await writeFile(
        decisions,
        JSON.stringify({
          schema: "registry-atlas.catalog-editorial-decisions.v1",
          taxonomyFingerprint,
          catalogFingerprint,
          items: [
            {
              namespace: "@alpha",
              name: "app-shell",
              primary,
              labels: [primary],
              reviewer: "fixture",
              evidence: "Publisher collection",
            },
          ],
        }),
      );
      const args = ["--editorial-decisions", decisions, "--keep-source-only"];
      expect(await main(["--dry-run", ...args], dir, db)).toMatchObject({
        editorial: { decisions: 1, pending: 0, sourceOnly: 2 },
      });
      await main(["--run-id", "source-only", "--all-batches", ...args], dir, db, choose);
      const rows = await readClassificationRunItems(db, "source-only");
      expect(rows.map((row: { method: string }) => row.method)).toEqual([
        "editorial",
        "source-backed",
        "source-backed",
      ]);
      expect(choose).not.toHaveBeenCalled();

      await putDocument(db, "catalog-gold-set", "taxonomy-gold", {
        version: "fixture-gold",
        taxonomyVersion: "fixture-v1",
        records: [
          {
            registry: "@alpha",
            item: { name: "mystery", kind: "block" },
            expected: { kind: "block", primary: null, path: [] },
          },
        ],
      });
      const evaluation = await evaluateMain(["--beam-run", "source-only"], dir, db);
      expect(evaluation).toMatchObject({
        metrics: { exactPrimary: { correct: 0 }, confusions: [{ actual: "SOURCE_ONLY" }] },
      });
      await putDocument(db, "catalog-promotion-review", "taxonomy-review", {
        schema: "registry-atlas.catalog-promotion-review.v1",
        approved: true,
        taxonomyVersion: "fixture-v1",
        classificationRunFingerprint: evaluation.classificationRunFingerprint,
        evaluationReportFingerprint: evaluation.evaluationReportFingerprint,
        reviewer: "fixture-operator",
        approvedAt: "2026-12-10T00:00:00Z",
      });
      const overlay = await promoteMain(["--run-id", "source-only"], dir, db);
      expect(overlay.items).toMatchObject([
        { namespace: "@alpha", name: "app-shell", canonical: { primary } },
      ]);
      expect((await atlasDatabase.readCatalogSnapshot(db)).registries["@alpha"]).toHaveLength(2);
    } finally {
      await db.close();
      await rm(temp, { recursive: true, force: true });
    }
  });

  it("cannot reinsert a draft result when a publisher becomes ineligible mid-run", async () => {
    const { db, dir } = await fixtureDatabase();

    const url =
      process.env.ATLAS_TEST_DATABASE_URL ||
      (await readFile(join(dir, ".instance/local-postgres-test-url"), "utf8")).trim();

    const refresh = atlasDatabase.openAtlasCoreDatabase(dir, { databaseUrl: url });
    refresh.__atlasSchema = db.__atlasSchema;

    try {
      await expect(
        main(["--run-id", "removed", "--all-batches"], dir, db, async () => {
          await atlasDatabase.transaction(refresh, async (tx: FixtureDatabase) => {
            await atlasDatabase.lockCatalogPublication(tx);
            await replaceCatalogSnapshot(tx, {
              meta: {},
              registries: { "@beta": [{ name: "button", title: "Button", type: "registry:ui" }] },
            });
          });
          throw new Error("mock provider failed");
        }),
      ).rejects.toThrow(/membership changed/);
      expect(await readClassificationRunItems(db, "removed")).toEqual([]);
    } finally {
      await refresh.close();
      await db.close();
    }
  });

  it("accepts reviewed secondary labels and explicit unlabeled outcomes while retaining current approvals", async () => {
    const { db, dir } = await fixtureDatabase();
    const temp = await mkdtemp(join(tmpdir(), "atlas-editorial-"));
    const decisions = join(temp, "decisions.json");
    const args = ["--run-id", "editorial", "--all-batches", "--editorial-decisions", decisions];

    const review = {
      schema: "registry-atlas.catalog-promotion-review.v1",
      approved: true,
      taxonomyVersion: "fixture-v1",
      reviewer: "operator",
      approvedAt: "2026-12-09T00:00:00Z",
    };

    const fp = catalogArtifactFingerprint("fixture");

    const impossibleProvider = vi.fn(() => {
      throw new Error("Unexpected model request");
    });

    try {
      const fingerprints = await main(["--dry-run"], dir, db);
      const { taxonomyFingerprint, catalogFingerprint } = fingerprints;
      await main(["--run-id", "baseline", "--all-batches", "--deterministic-only"], dir, db);
      const baseline = await readClassificationRunItems(db, "baseline");
      const prior = baseline.find((item: { name: string }) => item.name === "button");
      await replaceClassificationOverlay(db, {
        schema: "registry-atlas.catalog-classification-overlay.v1",
        taxonomyVersion: review.taxonomyVersion,
        taxonomyFingerprint,
        classificationRunFingerprint: fp,
        evaluationReportFingerprint: fp,
        approvedBy: "prior",
        approvedAt: review.approvedAt,
        items: [prior],
      });

      const writeEditorial = (items: unknown[], overrides = {}) =>
        writeFile(
          decisions,
          JSON.stringify({
            schema: "registry-atlas.catalog-editorial-decisions.v1",
            taxonomyFingerprint,
            catalogFingerprint,
            items,
            ...overrides,
          }),
        );

      const shell = {
        namespace: "@alpha",
        name: "app-shell",
        primary: "application/app-shell",
        labels: ["application/app-shell", "controls"],
        reviewer: "editor",
        evidence: "Source confirms both functions",
      };

      const mystery = {
        ...shell,
        name: "mystery",
        primary: null,
        labels: [],
        evidence: "Reviewed source fits no label",
      };

      await writeEditorial([shell], { catalogFingerprint: fp });
      await expect(main(args, dir, db)).rejects.toThrow(/fingerprint/);
      await writeEditorial([{ ...shell, labels: "controls" }]);
      await expect(main(args, dir, db)).rejects.toThrow(/labels/);
      await writeEditorial([shell]);
      await main(args, dir, db, impossibleProvider);
      expect((await readClassificationRunItems(db, "editorial"))[1]).toMatchObject({
        pendingDecision: true,
      });
      await writeEditorial([shell, mystery]);
      await expect(main([...args, "--resume"], dir, db)).rejects.toThrow(/policy mismatch/);
      await main(args, dir, db, impossibleProvider);
      expect(impossibleProvider).not.toHaveBeenCalled();
      const rows = await readClassificationRunItems(db, "editorial");
      expect(rows).toMatchObject([
        {
          canonical: { primary: shell.primary, labels: shell.labels },
          editorialReview: { reviewer: "editor" },
        },
        { canonical: { primary: null, path: [], labels: [] }, method: "editorial" },
        {
          canonical: prior.canonical,
          inputFingerprint: prior.inputFingerprint,
          method: "retained-approval",
        },
      ]);
      expect(rows[1]).not.toHaveProperty("pendingDecision");

      const goldFile = join(temp, "holdout.json");
      await writeFile(
        goldFile,
        JSON.stringify({
          version: "fixture-gold",
          taxonomyVersion: "fixture-v1",
          records: [
            {
              registry: shell.namespace,
              item: { name: shell.name, kind: "block" },
              expected: {
                kind: "block",
                primary: shell.primary,
                path: ["application", shell.primary],
                labels: shell.labels,
              },
            },
          ],
        }),
      );

      const report = await evaluateMain(
        ["--beam-run", "editorial", "--gold-file", goldFile],
        dir,
        db,
      );

      const reviewFile = join(temp, "approval.json");
      await writeFile(
        reviewFile,
        JSON.stringify({
          ...review,
          classificationRunFingerprint: report.classificationRunFingerprint,
          evaluationReportFingerprint: report.evaluationReportFingerprint,
        }),
      );
      const promotion = ["--run-id", "editorial", "--review-file", reviewFile];

      const url =
        process.env.ATLAS_TEST_DATABASE_URL ||
        (await readFile(join(dir, ".instance/local-postgres-test-url"), "utf8")).trim();

      const competing = atlasDatabase.openAtlasCoreDatabase(dir, { databaseUrl: url });
      competing.__atlasSchema = db.__atlasSchema;

      try {
        await atlasDatabase.transaction(competing, async (tx: FixtureDatabase) => {
          await atlasDatabase.lockCatalogPublication(tx);
          await expect(promoteMain(promotion, dir, db)).rejects.toMatchObject({ code: "55P03" });
        });
        await atlasDatabase.transaction(competing, async (tx: FixtureDatabase) => {
          await atlasDatabase.exec(tx, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
            atlasDatabase.catalogClassificationRunLock(tx, "editorial"),
          ]);
          await expect(promoteMain(promotion, dir, db)).rejects.toThrow(/already in progress/);
        });
      } finally {
        await competing.close();
      }

      const overlay = await promoteMain(promotion, dir, db);
      expect(overlay.items.map((item: { canonical: unknown }) => item.canonical)).toEqual(
        rows.map((item: { canonical: unknown }) => item.canonical),
      );
      expect(await promoteMain(promotion, dir, db)).toEqual(overlay);
    } finally {
      await db.close();
      await rm(temp, { recursive: true, force: true });
    }
  });

  it.each([false, true])(
    "retries failures and promotes a complete reviewed run (greedy: %s)",
    async (greedy) => {
      const { db, dir } = await fixtureDatabase();
      const args = ["--run-id", "reviewed", "--max-registries", "1", "--all-batches"];
      const previous = { marker: "existing", items: [] };

      const { readDocument, readCatalogSnapshot, upsertClassificationRunItems, exec } =
        atlasDatabase;

      try {
        await replaceClassificationOverlay(db, previous);

        const failed = await main(args, dir, db, async () => {
          throw Error("fixture provider failure");
        });

        expect(failed).toMatchObject({ status: "failed", completed: 0, failed: 1 });
        const saved = await readClassificationRunItems(db, "reviewed");
        expect(saved.map((item: { name: string }) => item.name)).toEqual(["app-shell"]);
        await expect(promoteMain(["--run-id", "reviewed"], dir, db)).rejects.toThrow(/complete/i);
        expect(await readDocument(db, "catalog-classification-overlay")).toEqual({
          marker: "existing",
        });

        const resumed = await main(
          [...args, "--resume"],
          dir,
          db,
          async ({ node, options }: { node: unknown; options: { id: string }[] }) => ({
            model: "fixture",
            choice: node ? "THIS_CATEGORY" : "UNCLASSIFIED",
            probabilities: Object.fromEntries([
              ...options.map(({ id }) => [id, 0.001]),
              [node ? "THIS_CATEGORY" : "UNCLASSIFIED", 0.998],
            ]),
          }),
        );

        expect(resumed).toMatchObject({ status: "completed", completed: 2, failed: 0 });
        const rows = await readClassificationRunItems(db, "reviewed");
        expect(rows).toHaveLength(3);
        expect(rows[0]).toEqual(saved[0]);
        expect(rows[1]).toMatchObject({
          canonical: { primary: null, path: [] },
          method: "unclassified",
        });
        expect(rows[1].pendingDecision).toBeUndefined();
        await putDocument(db, "catalog-gold-set", "taxonomy-gold", {
          version: "fixture-gold",
          taxonomyVersion: "fixture-v1",
          records: [
            {
              registry: "@alpha",
              item: { name: "app-shell", kind: "block" },
              expected: {
                kind: "block",
                primary: "application/app-shell",
                path: ["application", "application/app-shell"],
              },
            },
          ],
        });

        const report = await evaluateMain(
          ["--beam-run", "reviewed", ...(greedy ? ["--greedy-run", "reviewed"] : [])],
          dir,
          db,
        );

        expect(report.beamRunId).toBe("reviewed");
        expect(report.greedyRunId).toBe(greedy ? "reviewed" : undefined);
        await putDocument(db, "catalog-promotion-review", "taxonomy-review", {
          schema: "registry-atlas.catalog-promotion-review.v1",
          approved: true,
          taxonomyVersion: "fixture-v1",
          classificationRunFingerprint: report.classificationRunFingerprint,
          evaluationReportFingerprint: report.evaluationReportFingerprint,
          reviewer: "fixture-reviewer",
          approvedAt: "2026-12-09T00:00:00Z",
        });
        await exec(
          db,
          "DELETE FROM atlas.atlas_classification_run_items WHERE run_id = $1 AND name = $2",
          ["reviewed", "button"],
        );
        await expect(promoteMain(["--run-id", "reviewed"], dir, db)).rejects.toThrow(/incomplete/i);
        expect(await readDocument(db, "catalog-classification-overlay")).toEqual({
          marker: "existing",
        });
        await upsertClassificationRunItems(db, "reviewed", [rows[2]]);
        const catalog = await readCatalogSnapshot(db);
        const changed = structuredClone(catalog);
        changed.registries["@alpha"][0].title = "Changed";
        await replaceCatalogSnapshot(db, changed);
        await expect(promoteMain(["--run-id", "reviewed"], dir, db)).rejects.toThrow(/stale/i);
        expect(await readDocument(db, "catalog-classification-overlay")).toEqual({
          marker: "existing",
        });
        await replaceCatalogSnapshot(db, catalog);
        const overlay = await promoteMain(["--run-id", "reviewed"], dir, db);
        expect(overlay.items).toHaveLength(3);
        expect(await atlasDatabase.readClassifications(db)).toEqual(overlay.items);
      } finally {
        await db.close();
      }
    },
  );
});
