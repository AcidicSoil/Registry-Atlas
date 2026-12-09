import { describe, expect, it } from "vitest";
// @ts-ignore Standalone Node ESM synchronization module.
import { selectCurrentRegistryState } from "#scripts/sync/current-registry-state.mjs";

describe("current registry membership", () => {
  it("keeps only successful nonempty catalogs and rediscovers returning registries", () => {
    const directory = ["@live", "@offline", "@empty"].map((name) => ({ name }));

    const catalog = {
      evidence: {
        "@live": { status: "available" },
        "@empty": { status: "available" },
      },
      itemsByNamespace: { "@live": [{ name: "button" }], "@empty": [] },
      freshDetailsByNamespace: { "@live": [{ name: "button" }], "@empty": [] },
      publication: [
        ["@empty", ""],
        ["@live", "button"],
      ],
      temporal: [
        ["@offline", ""],
        ["@live", ""],
      ],
    };

    const first = selectCurrentRegistryState(directory, catalog);
    expect(first.registries.map((r: { name: string }) => r.name)).toEqual(["@live"]);
    expect(Object.keys(first.evidence)).toEqual(["@live"]);
    expect(Object.keys(first.itemsByNamespace)).toEqual(["@live"]);
    expect(Object.keys(first.freshDetailsByNamespace)).toEqual(["@live"]);
    expect(first.publication).toEqual([["@live", "button"]]);
    expect(first.temporal).toEqual([["@live", ""]]);

    const restored = selectCurrentRegistryState(directory, {
      ...catalog,
      evidence: { ...catalog.evidence, "@offline": { status: "available" } },
      itemsByNamespace: { ...catalog.itemsByNamespace, "@offline": [{ name: "fresh" }] },
    });

    expect(restored.registries.map((r: { name: string }) => r.name)).toEqual(["@live", "@offline"]);
  });
});
