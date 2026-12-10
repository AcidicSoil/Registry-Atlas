import { describe, expect, it } from "vitest";
import { prepareEditorialDecisions } from "#scripts/lib/classification/editorial-decisions.mjs";
import { normalizeCatalogItemKind } from "#scripts/lib/classification/catalog-item-kind.mjs";
import {
  buildSemanticCandidateIndex,
  proposeSemanticLabels,
  selectSemanticReviewItems,
} from "#scripts/lib/classification/semantic-candidates.mjs";

const node = (id, label, aliases = []) => ({
  id,
  label,
  aliases,
  what: label,
  notFor: [],
  examples: [],
  children: [],
});

const taxonomy = {
  version: "v1",
  roots: [node("forms", "Forms", ["form"]), node("navigation", "Navigation", ["nav"])],
};

describe("semantic evidence candidates", () => {
  it("stages an unlabeled icon when editors have supplied no decisions", () => {
    const item = { name: "form-icon", type: "registry:icon", title: "Form" };
    const catalogFingerprint = "catalog";
    const taxonomyFingerprint = "taxonomy";

    const decisions = prepareEditorialDecisions({
      editorial: {
        schema: "registry-atlas.catalog-editorial-decisions.v1",
        catalogFingerprint,
        taxonomyFingerprint,
        items: [],
      },
      catalog: { registries: { "@example": [item] } },
      taxonomy,
      catalogFingerprint,
      taxonomyFingerprint,
      normalizeKind: normalizeCatalogItemKind,
    });

    expect(decisions.get("@example").get("form-icon")).toMatchObject({
      method: "deterministic-kind",
      kind: "icon",
      canonical: { primary: null, path: [] },
    });
  });

  it("keeps standalone icons out of candidates and independent review samples", () => {
    const item = { name: "form-icon", type: "registry:icon", title: "Form" };
    const index = buildSemanticCandidateIndex(taxonomy);

    expect(proposeSemanticLabels({ namespace: "@example", item, index })).toMatchObject({
      status: "standalone-icon",
      candidates: [],
    });
    expect(selectSemanticReviewItems({ "@example": [item] })).toEqual([]);
  });

  it("maps multiple publisher labels without accepting them as classifications", () => {
    const index = buildSemanticCandidateIndex(taxonomy);

    const item = {
      name: "example",
      categories: ["Form", "nav", "unmapped"],
      rawItemUrl: "https://example.com/item.json",
    };

    const result = proposeSemanticLabels({ namespace: "@example", item, index });

    expect(result.status).toBe("needs-review");
    expect(result.candidates.map((candidate) => candidate.label)).toEqual(["forms", "navigation"]);
    expect(result.candidates[0].evidence).toEqual([
      { field: "categories", value: "Form", sourceUrl: item.rawItemUrl },
    ]);
    expect(result.evidence.categories).toEqual(item.categories);
    expect(result.canonical).toBeUndefined();
  });

  it("reuses unchanged candidates but invalidates changed evidence and taxonomy", () => {
    const index = buildSemanticCandidateIndex(taxonomy);
    const input = { namespace: "@example", item: { name: "example", categories: ["Form"] }, index };
    const previous = proposeSemanticLabels(input);

    expect(proposeSemanticLabels({ ...input, previous })).toBe(previous);
    expect(
      proposeSemanticLabels({ ...input, item: { ...input.item, updatedAt: "today" }, previous }),
    ).toBe(previous);
    expect(
      proposeSemanticLabels({
        ...input,
        item: { ...input.item, description: "Changed purpose" },
        previous,
      }).inputFingerprint,
    ).not.toBe(previous.inputFingerprint);
    expect(
      proposeSemanticLabels({
        ...input,
        index: buildSemanticCandidateIndex({ ...taxonomy, version: "v2" }),
        previous,
      }).inputFingerprint,
    ).not.toBe(previous.inputFingerprint);
    expect(proposeSemanticLabels({ ...input, item: { name: "unknown" } }).status).toBe("abstained");
  });

  it("keeps ambiguous alias mappings out of candidate labels", () => {
    const index = buildSemanticCandidateIndex({
      version: "v1",
      roots: [node("forms", "Shared"), node("navigation", "Shared")],
    });

    const result = proposeSemanticLabels({
      namespace: "@example",
      item: { name: "item", categories: ["Shared"] },
      index,
    });

    expect(result.candidates).toEqual([]);
    expect(result.ambiguous[0].labels).toEqual(["forms", "navigation"]);
    expect(result.status).toBe("needs-review");
  });
});

describe("independent review sampling", () => {
  it("keeps registries disjoint, limits repeated sources, and excludes prediction evidence", () => {
    const registries = Object.fromEntries(
      Array.from({ length: 30 }, (_, n) => [
        "@registry-" + n,
        Array.from({ length: 10 }, (_, i) => ({
          name: "item-" + i,
          categories: i % 2 ? ["form"] : [],
          canonical: { primary: "forms" },
        })),
      ]),
    );

    const result = selectSemanticReviewItems(registries, {
      perStratum: 10,
      knownRegistries: ["@registry-0"],
    });

    expect(result).toEqual(
      selectSemanticReviewItems(registries, { perStratum: 10, knownRegistries: ["@registry-0"] }),
    );
    expect(result).toHaveLength(40);

    const dev = new Set(
      result.filter((row) => row.split === "development").map((row) => row.namespace),
    );

    const heldOut = result.filter((row) => row.split === "holdout");

    expect(heldOut.every((row) => !dev.has(row.namespace) && row.namespace !== "@registry-0")).toBe(
      true,
    );
    expect(
      result.every((row) => row.item.canonical === undefined && row.item.categories === undefined),
    ).toBe(true);
  });
});
