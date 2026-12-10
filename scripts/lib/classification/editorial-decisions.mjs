import { withoutStandaloneIconLabels } from "./catalog-item-kind.mjs";
import { isInputObject, isInputString } from "../input-guards.mjs";
import {
  catalogEditorialSourceFingerprint,
  catalogTaxonomyPaths,
  currentCatalogClassificationEvidence,
  matchesCatalogClassificationEvidence,
  validateCatalogClassificationOverlay,
} from "./overlay.mjs";

const identity = (namespace, name) => JSON.stringify([namespace, name]);

export function prepareEditorialDecisions({
  editorial,
  catalog,
  taxonomy,
  catalogFingerprint,
  taxonomyFingerprint,
  overlay,
  normalizeKind,
}) {
  if (
    editorial?.schema !== "registry-atlas.catalog-editorial-decisions.v1" ||
    !Array.isArray(editorial.items)
  ) {
    throw new Error("Editorial decisions schema is invalid");
  }

  if (
    editorial.catalogFingerprint !== catalogFingerprint ||
    editorial.taxonomyFingerprint !== taxonomyFingerprint
  ) {
    throw new Error(
      "Editorial decisions fingerprint does not match the current catalog and taxonomy",
    );
  }

  const inventory = new Map(
    Object.entries(catalog.registries).map(([namespace, items]) => [
      namespace,
      new Map(items.map((item) => [item.name, item])),
    ]),
  );

  const paths = catalogTaxonomyPaths(taxonomy);
  const decisions = new Map();
  const reviewedIdentities = new Set();

  const save = (row) => {
    if (!decisions.has(row.namespace)) decisions.set(row.namespace, new Map());
    decisions.get(row.namespace).set(row.name, row);
  };

  if (overlay?.taxonomyFingerprint === taxonomyFingerprint) {
    for (const approval of validateCatalogClassificationOverlay(overlay, taxonomy).items) {
      const raw = inventory.get(approval.namespace)?.get(approval.name);

      if (raw && matchesCatalogClassificationEvidence(approval.namespace, raw, approval)) {
        const current = withoutStandaloneIconLabels(approval);
        save({
          ...current,
          method: current === approval ? "retained-approval" : "deterministic-kind",
        });
      }
    }
  }

  for (const item of editorial.items) {
    if (!item || !isInputObject(item) || Array.isArray(item))
      throw new Error("Invalid editorial decision");
    const { namespace, name, primary, labels, reviewer, evidence } = item;
    const raw = inventory.get(namespace)?.get(name);
    const key = identity(namespace, name);

    if (!raw) throw new Error(`Unknown editorial identity: ${key}`);

    if (reviewedIdentities.has(key)) throw new Error(`Duplicate editorial identity: ${key}`);
    reviewedIdentities.add(key);

    if (
      !isInputString(reviewer) ||
      !reviewer.trim() ||
      !isInputString(evidence) ||
      !evidence.trim()
    ) {
      throw new Error(`Editorial reviewer and evidence are required: ${key}`);
    }

    const path = primary === null ? [] : paths.get(primary);

    if (
      !path ||
      !Array.isArray(labels) ||
      new Set(labels).size !== labels.length ||
      labels.some((label) => !paths.has(label)) ||
      (primary === null ? labels.length : !labels.includes(primary))
    ) {
      throw new Error(`Invalid editorial labels or primary: ${key}`);
    }

    const row = {
      namespace,
      name,
      kind: normalizeKind(raw, namespace),
      canonical: { primary, path, labels },
      method: "editorial",
      editorialReview: {
        reviewer: reviewer.trim(),
        evidence: evidence.trim(),
        sourceFingerprint: catalogEditorialSourceFingerprint(raw),
      },
    };

    if (row.kind === "icon" && primary !== null) {
      throw new Error(`Standalone icons have no semantic labels: ${key}`);
    }

    const sourceGroups = decisions.get(namespace)?.get(name)?.sourceGroups;

    if (sourceGroups?.length) row.sourceGroups = sourceGroups;
    save({
      ...row,
      inputFingerprint: currentCatalogClassificationEvidence(namespace, raw, row).fingerprint,
    });
  }

  for (const [namespace, items] of inventory) {
    for (const [name, raw] of items) {
      if (decisions.get(namespace)?.has(name) || normalizeKind(raw, namespace) !== "icon") continue;

      const row = {
        namespace,
        name,
        kind: "icon",
        canonical: { primary: null, path: [] },
        method: "deterministic-kind",
      };

      save({
        ...row,
        inputFingerprint: currentCatalogClassificationEvidence(namespace, raw, row).fingerprint,
      });
    }
  }

  return decisions;
}
