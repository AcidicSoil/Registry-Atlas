import { withoutStandaloneIconLabels } from "./catalog-item-kind.mjs";
import {
  currentCatalogClassificationEvidence,
  matchesCatalogClassificationEvidence,
  projectReviewedCatalogClassifications,
  validateCatalogClassificationOverlay,
} from "./overlay.mjs";
import { isInputString } from "../input-guards.mjs";
import {
  findDeterministicAliasClassification,
  findDeterministicKindClassification,
} from "./classifier.mjs";

const identity = (value) => value.trim().toLowerCase();

/** Targeted fetches replace only refreshed namespaces, never the untouched catalog. */
export function mergeRefreshedCatalog(previous, refreshed) {
  return { ...previous, ...refreshed };
}

function currentByIdentity(catalog, verifiedNamespaces) {
  const byNamespace = new Map();

  for (const namespace of verifiedNamespaces) {
    const items = catalog[namespace];

    if (!Array.isArray(items) || !items.length)
      throw new Error(`Verified source catalog missing or empty: ${namespace}`);

    const records = new Map();

    for (const item of items) {
      if (!isInputString(item?.name) || !item.name.trim())
        throw new Error(`Invalid current source catalog identity: ${namespace}`);

      const key = identity(item.name);

      if (records.has(key))
        throw new Error(`Duplicate current source identity: ${namespace}/${item.name}`);

      records.set(key, item);
    }

    byNamespace.set(identity(namespace), records);
  }

  return byNamespace;
}

function retire(review, reason, source = null) {
  return { ...review, retirementReason: reason, currentSourceUrl: source?.rawItemUrl ?? null };
}

/** Reconcile active approvals against verified current sources, without inferring approvals. */
export function planCatalogApprovalReconciliation({
  catalog,
  reviews,
  taxonomy,
  verifiedNamespaces = [],
  absentNamespaces = [],
}) {
  const current = currentByIdentity(catalog, verifiedNamespaces);
  const absent = new Set(absentNamespaces.map(identity));
  const active = [];
  const retired = [];
  const revalidated = [];
  let retained = 0;

  for (const review of reviews) {
    const namespace = identity(review.namespace);

    if (absent.has(namespace)) {
      retired.push(retire(review, "absent-from-current-directory"));
      continue;
    }

    const records = current.get(namespace);

    if (!records) {
      active.push(review);
      retained += 1;
      continue;
    }

    const raw = records.get(identity(review.name));

    if (!raw) {
      retired.push(retire(review, "absent-from-current-index"));
      continue;
    }

    if (matchesCatalogClassificationEvidence(review.namespace, raw, review)) {
      const updated = withoutStandaloneIconLabels(review);
      active.push(updated);

      if (updated === review) retained += 1;
      else {
        revalidated.push({
          review: updated,
          oldFingerprint: review.inputFingerprint,
          method: "deterministic-kind",
          sourceUrl: raw.rawItemUrl ?? null,
        });
      }

      continue;
    }

    const evidence = currentCatalogClassificationEvidence(review.namespace, raw, review);

    const resolved = review.editorialReview
      ? null
      : (findDeterministicKindClassification(evidence.state, taxonomy) ??
        findDeterministicAliasClassification(evidence.state, taxonomy));

    if (
      (review.canonical.labels?.length ?? 0) <= 1 &&
      resolved?.primary === review.canonical.primary &&
      JSON.stringify(resolved.path) === JSON.stringify(review.canonical.path)
    ) {
      const updated = { ...review, inputFingerprint: evidence.fingerprint };

      active.push(updated);
      revalidated.push({
        review: updated,
        oldFingerprint: review.inputFingerprint,
        method: resolved.method,
        sourceUrl: raw.rawItemUrl ?? null,
      });
      continue;
    }

    retired.push(retire(review, "changed-input-unverified", raw));
  }

  return {
    active,
    retired,
    revalidated,
    summary: { retained, revalidated: revalidated.length, retired: retired.length },
  };
}

/** Reconcile only verified refreshed sources before publishing their catalog snapshot. */
export function reconcileRefreshedCatalogClassifications(
  catalog,
  { taxonomy, overlay = null, accessRules = {}, refreshedNamespaces = [] } = {},
) {
  if (!overlay) {
    return {
      ...projectReviewedCatalogClassifications(catalog, { taxonomy, accessRules }),
      revalidated: [],
    };
  }

  const reviewed = validateCatalogClassificationOverlay(overlay, taxonomy);
  const reviewedNamespaces = new Set(reviewed.items.map((item) => identity(item.namespace)));

  const plan = planCatalogApprovalReconciliation({
    catalog,
    reviews: reviewed.items,
    taxonomy,
    verifiedNamespaces: refreshedNamespaces.filter((namespace) =>
      reviewedNamespaces.has(identity(namespace)),
    ),
  });

  const projected = projectReviewedCatalogClassifications(catalog, {
    taxonomy,
    overlay: { ...reviewed, items: plan.active },
    accessRules,
  });

  return { ...projected, retired: plan.retired, revalidated: plan.revalidated };
}
