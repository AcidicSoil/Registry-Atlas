import { expect, it } from "vitest";
import {
  publicationEvidence,
  earliestPresence,
  snapshotPresence,
  catalogPublicationRows,
  // @ts-expect-error Standalone ESM evidence module.
} from "../../scripts/lib/recency-evidence.mjs";

it("accepts explicit source publication dates only when valid and consistent", () => {
  const url = "https://example.test/r/registry.json";
  const now = "2026-12-07T20:00:00Z";

  expect(
    publicationEvidence({ meta: { publishedAt: "2026-11-01" } }, url, "/items/0", now),
  ).toEqual({
    publishedAt: "2026-11-01T00:00:00.000Z",
    source: url + "#/items/0/meta/publishedAt",
    precision: "day",
  });
  expect(publicationEvidence({ createdAt: "2026-11-01" }, url, "", now)).toBeNull();
  expect(publicationEvidence({ publishedAt: "2026-12-08" }, url, "", now)).toBeNull();
  expect(publicationEvidence({ datePublished: "2026-02-30" }, url, "", now)).toBeNull();
  expect(
    publicationEvidence({ publishedAt: "2026-11-01", datePublished: "2026-11-02" }, url, "", now),
  ).toBeNull();
});

it("keeps the earliest archived identity without mistaking it for publication", () => {
  const rows = earliestPresence([
    ["@a", "button", "2026-12-07T00:00:00.000Z", "later"],
    ["@a", "button", "2026-10-07T00:00:00.000Z", "older"],
    ["@b", "button", "2026-11-07T00:00:00.000Z", "other"],
  ]);

  expect(rows).toEqual([
    ["@a", "button", "2026-10-07T00:00:00.000Z", "older"],
    ["@b", "button", "2026-11-07T00:00:00.000Z", "other"],
  ]);
});

it("uses independently dated archived catalog and directory snapshots", () => {
  const rows = snapshotPresence(
    {
      mirror: {
        meta: { synced_at: "2026-10-07T00:00:00Z" },
        registries: [{ official: { name: "@a" } }],
      },
      catalog: {
        meta: { synced_at: "2026-10-09T00:00:00Z" },
        registries: { "@a": [{ name: "button" }] },
      },
    },
    "sha256:fixture",
  );

  expect(rows).toEqual([
    ["@a", "", "2026-10-07T00:00:00.000Z", "sha256:fixture"],
    ["@a", "button", "2026-10-09T00:00:00.000Z", "sha256:fixture"],
  ]);
});

it("collects exact raw catalog pointers, excluding ambiguous duplicate identities", () => {
  const rows = catalogPublicationRows(
    "@example",
    {
      meta: { publishedAt: "2026-10-01" },
      items: [
        { name: "duplicate", type: "registry:ui", publishedAt: "2026-11-01" },
        { name: "duplicate", type: "registry:block", publishedAt: "2026-11-01" },
        { name: "button", type: "registry:ui", datePublished: "2026-11-02" },
      ],
    },
    "https://example.test/r/registry.json",
    ["registry:ui", "registry:block"],
    "2026-12-07T00:00:00Z",
  );

  expect(rows.map((row: string[]) => row[1])).toEqual(["", "button"]);
  expect(rows[1][3]).toContain("#/items/2/datePublished");
});

it("retains contradictory publisher declarations for conflict reconciliation", () => {
  const rows = catalogPublicationRows(
    "@example",
    {
      items: [
        {
          name: "button",
          type: "registry:ui",
          publishedAt: "2026-11-01",
          meta: { datePublished: "2026-11-02" },
        },
      ],
    },
    "https://example.test/r/registry.json",
    ["registry:ui"],
    "2026-12-07T00:00:00Z",
  );

  expect(rows.map((row: string[]) => row[2])).toEqual([
    "2026-11-01T00:00:00.000Z",
    "2026-11-02T00:00:00.000Z",
  ]);
});
