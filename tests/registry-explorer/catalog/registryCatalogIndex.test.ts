import { TEST_CATALOG_POLICY } from "../fixtures/testCatalogPolicy";
import type { RawJsonInput } from "#app/registry-explorer/core/jsonInput";
import { describe, expect, it } from "vitest";
import { parseRegistryCatalogIndex } from "#app/registry-explorer/core/routes/registryCatalogIndex";

function rawIndex(item: Record<string, RawJsonInput>) {
  return {
    meta: { registry_count: 1, item_count: 1 },
    registries: { "@demo": [item] },
  };
}

describe("registry catalog canonical fields", () => {
  it("parses promoted kind, canonical, source groups, and explicit access metadata", () => {
    const parsed = parseRegistryCatalogIndex(
      rawIndex({
        name: "button",
        type: "registry:ui",
        categories: ["source-controls"],
        kind: "component",
        canonical: {
          taxonomyVersion: "v1",
          primary: "controls/button",
          path: ["controls", "controls/button"],
        },
        sourceGroups: ["Controls"],
        access: { normalized: "free", sourceLabel: "Free" },
      }),
      TEST_CATALOG_POLICY,
    );

    expect(parsed.registries["@demo"]?.[0]).toEqual({
      name: "button",
      type: "registry:ui",
      categories: ["source-controls"],
      kind: "component",
      canonical: {
        taxonomyVersion: "v1",
        primary: "controls/button",
        path: ["controls", "controls/button"],
      },
      sourceGroups: ["Controls"],
      access: { normalized: "free", sourceLabel: "Free" },
    });
  });

  it("keeps legacy catalog items backward-compatible when canonical fields are absent", () => {
    const parsed = parseRegistryCatalogIndex(
      rawIndex({ name: "card", type: "registry:block" }),
      TEST_CATALOG_POLICY,
    );

    expect(parsed.registries["@demo"]?.[0]).toEqual({ name: "card", type: "registry:block" });
  });

  it("rejects unsupported promoted kinds", () => {
    expect(() =>
      parseRegistryCatalogIndex(
        rawIndex({
          name: "card",
          type: "registry:block",
          kind: "widget",
        }),
        TEST_CATALOG_POLICY,
      ),
    ).toThrow(/kind/i);
  });

  it("rejects canonical nodes that are not present in the approved runtime taxonomy", () => {
    expect(() =>
      parseRegistryCatalogIndex(
        rawIndex({
          name: "card",
          type: "registry:block",
          canonical: {
            taxonomyVersion: "v1",
            primary: "application/not-real",
            path: ["application", "application/not-real"],
          },
        }),
        TEST_CATALOG_POLICY,
      ),
    ).toThrow(/canonical.*taxonomy|unknown canonical/i);
  });

  it("rejects malformed canonical paths and primary/path disagreement", () => {
    expect(() =>
      parseRegistryCatalogIndex(
        rawIndex({
          name: "card",
          type: "registry:block",
          canonical: {
            taxonomyVersion: "v1",
            primary: "content-media/card",
            path: ["marketing", "content-media/card"],
          },
        }),
        TEST_CATALOG_POLICY,
      ),
    ).toThrow(/canonical.*path/i);

    expect(() =>
      parseRegistryCatalogIndex(
        rawIndex({
          name: "card",
          type: "registry:block",
          canonical: { taxonomyVersion: "v1", primary: null, path: ["content-media"] },
        }),
        TEST_CATALOG_POLICY,
      ),
    ).toThrow(/canonical.*path/i);
  });

  it("rejects malformed access and source-group fields", () => {
    expect(() =>
      parseRegistryCatalogIndex(
        rawIndex({
          name: "card",
          type: "registry:block",
          access: { normalized: "unknown", sourceLabel: "Unknown" },
        }),
        TEST_CATALOG_POLICY,
      ),
    ).toThrow(/access/i);
    expect(() =>
      parseRegistryCatalogIndex(
        rawIndex({
          name: "card",
          type: "registry:block",
          sourceGroups: ["Blocks", 3],
        }),
        TEST_CATALOG_POLICY,
      ),
    ).toThrow(/sourceGroups/i);
  });
});

describe("reviewed multilabel runtime contract", () => {
  const canonical = {
    taxonomyVersion: "v1",
    primary: "application/settings",
    path: ["application", "application/settings"],
    labels: ["application/settings", "feedback/dialog"],
  };

  const parse = (labels: string[]) =>
    parseRegistryCatalogIndex(
      rawIndex({
        name: "settings-dialog",
        type: "registry:block",
        canonical: { ...canonical, labels },
      }),
      TEST_CATALOG_POLICY,
    );

  it("preserves approved labels and primary navigation", () => {
    expect(parse(canonical.labels).registries["@demo"]?.[0]?.canonical).toEqual(canonical);
  });
  it.each([
    ["feedback/dialog"],
    ["application/settings", "application/settings"],
    ["application/settings", "application/not-real"],
  ])("rejects invalid label set %j", (...labels) => {
    expect(() => parse(labels)).toThrow(/canonical.*label/i);
  });
});
