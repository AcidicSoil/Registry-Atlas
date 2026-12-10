import { describe, expect, it, vi } from "vitest";
import { readRepositoryDocument } from "../fixtures/testAtlasDatabase";
// @ts-ignore Standalone Node catalog planner.
import {
  mergeRefreshedCatalog,
  planCatalogApprovalReconciliation,
  // @ts-ignore Standalone Node catalog planner.
} from "#scripts/lib/classification/reconciliation.mjs";
// @ts-ignore Standalone Node classifier.
import { buildCatalogClassificationState } from "#scripts/lib/classification/state.mjs";
// @ts-ignore Standalone Node classifier.
import { catalogClassificationInputFingerprint } from "#scripts/lib/classification/classifier.mjs";

const taxonomy = readRepositoryDocument("catalog-taxonomy");

const primary = "controls/button";

const path = ["controls", "controls/button"];

function reviewed(name: string, title: string, namespace = "@example") {
  const state = buildCatalogClassificationState({
    namespace,
    item: { name, title, kind: "component" },
  });

  return {
    namespace,
    name,
    kind: "component",
    canonical: { primary, path },
    inputFingerprint: catalogClassificationInputFingerprint(state),
  };
}

const { catalogEditorialSourceFingerprint } = await vi.importActual<{
  catalogEditorialSourceFingerprint(item: { type: string; rawItemUrl: string }): string;
}>("#scripts/lib/classification/overlay.mjs");

describe("reviewed classification queue reconciliation", () => {
  it("preserves untouched namespace snapshots during targeted fetches", () => {
    const result = mergeRefreshedCatalog(
      { "@a": [{ name: "old" }], "@b": [{ name: "preserved" }] },
      { "@a": [{ name: "new" }] },
    );

    expect(result).toEqual({
      "@a": [{ name: "new" }],
      "@b": [{ name: "preserved" }],
    });
  });

  it("revalidates only independently matching deterministic classifications", () => {
    const prior = reviewed("button", "Old button label");

    const result = planCatalogApprovalReconciliation({
      catalog: { "@example": [{ name: "button", title: "Button" }] },
      reviews: [prior],
      taxonomy,
      verifiedNamespaces: ["@example"],
    });

    expect(result.summary).toEqual({ retained: 0, revalidated: 1, retired: 0 });
    expect(result.revalidated[0].review.inputFingerprint).not.toBe(prior.inputFingerprint);
    expect(result.revalidated[0].review.canonical).toEqual(prior.canonical);
    expect(result.revalidated[0].method).toBe("deterministic-alias");
  });

  it("retires unproven changes without forging a new approval", () => {
    const prior = reviewed("uncertain-widget", "Button");

    const result = planCatalogApprovalReconciliation({
      catalog: { "@example": [{ name: "uncertain-widget", title: "Unknown widget" }] },
      reviews: [prior],
      taxonomy,
      verifiedNamespaces: ["@example"],
    });

    expect(result.summary).toEqual({ retained: 0, revalidated: 0, retired: 1 });
    expect(result.retired[0].retirementReason).toBe("changed-input-unverified");
    expect(result.active).toEqual([]);
  });

  it("retires an editorial decision when the publisher item type changes", () => {
    const source = {
      name: "button",
      title: "Button",
      type: "registry:ui",
      rawItemUrl: "https://example.org/r/button.json",
    };

    const prior = {
      ...reviewed(source.name, source.title),
      editorialReview: {
        reviewer: "editor",
        evidence: "Reviewed the publisher button primitive",
        sourceFingerprint: catalogEditorialSourceFingerprint(source),
      },
    };

    const result = planCatalogApprovalReconciliation({
      catalog: { "@example": [{ ...source, type: "registry:block" }] },
      reviews: [prior],
      taxonomy,
      verifiedNamespaces: ["@example"],
    });

    expect(result.active).toEqual([]);
    expect(result.retired[0]).toMatchObject({ retirementReason: "changed-input-unverified" });
  });

  it("replaces the old standalone icon label once and retains the asset approval", () => {
    const source = { name: "camera", title: "Camera", type: "registry:icon" };

    const state = buildCatalogClassificationState({
      namespace: "@example",
      item: { name: source.name, title: source.title, kind: "icon" },
    });

    const review = {
      namespace: "@example",
      name: source.name,
      kind: "icon",
      inputFingerprint: catalogClassificationInputFingerprint(state),
      canonical: {
        primary: "foundation/iconography",
        path: ["foundation", "foundation/iconography"],
      },
    };

    const input = { catalog: { "@example": [source] }, taxonomy, verifiedNamespaces: ["@example"] };
    const result = planCatalogApprovalReconciliation({ ...input, reviews: [review] });

    expect(result.summary).toEqual({ retained: 0, revalidated: 1, retired: 0 });
    expect(result.active[0]).toEqual({
      ...review,
      canonical: { primary: null, path: [], labels: [] },
    });
    expect(planCatalogApprovalReconciliation({ ...input, reviews: result.active }).summary).toEqual(
      { retained: 1, revalidated: 0, retired: 0 },
    );
  });

  it("retires absent identities from verified indexes", () => {
    const result = planCatalogApprovalReconciliation({
      catalog: { "@example": [{ name: "other", title: "Other" }] },
      reviews: [reviewed("old-button", "Button")],
      taxonomy,
      verifiedNamespaces: ["@example"],
    });

    expect(result.retired[0].retirementReason).toBe("absent-from-current-index");
  });

  it("retires absent registry namespaces from the authoritative directory", () => {
    const result = planCatalogApprovalReconciliation({
      catalog: {},
      reviews: [reviewed("old-button", "Button", "@no-registry")],
      taxonomy,
      absentNamespaces: ["@no-registry"],
    });

    expect(result.retired[0].retirementReason).toBe("absent-from-current-directory");
  });

  it("leaves unverified namespaces untouched after source failures", () => {
    const prior = reviewed("button", "Old button label");

    const result = planCatalogApprovalReconciliation({
      catalog: { "@example": [{ name: "button", title: "Button" }] },
      reviews: [prior],
      taxonomy,
    });

    expect(result.active).toEqual([prior]);
    expect(result.summary).toEqual({ retained: 1, revalidated: 0, retired: 0 });
  });

  it("rejects ambiguous current identities", () => {
    expect(() =>
      planCatalogApprovalReconciliation({
        catalog: { "@example": [{ name: "button" }, { name: "button" }] },
        reviews: [reviewed("button", "Button")],
        taxonomy,
        verifiedNamespaces: ["@example"],
      }),
    ).toThrow(/duplicate/i);
  });
});
