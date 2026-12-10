import { isInputObject, isInputString } from "../input-guards.mjs";
import { buildCatalogClassificationState } from "./state.mjs";
import { catalogClassificationInputFingerprint } from "./classifier.mjs";
import { flattenCatalogTaxonomy, validateCatalogTaxonomy } from "../catalog-taxonomy.mjs";
import { catalogArtifactFingerprint } from "./artifact-fingerprint.mjs";
import { withoutStandaloneIconLabels } from "./catalog-item-kind.mjs";

const SCHEMA = "registry-atlas.catalog-classification-overlay.v1";

const FINGERPRINT = /^sha256:[a-f0-9]{64}$/;

const KINDS = new Set(["component", "block", "page", "template", "theme", "icon", "other"]);

function isRecord(value) {
  return isInputObject(value) && value !== null && !Array.isArray(value);
}

function identity(namespace, name) {
  return `${String(namespace).trim().toLowerCase()}\u0000${String(name).trim().toLowerCase()}`;
}

export function catalogTaxonomyPaths(taxonomy) {
  const records = flattenCatalogTaxonomy(taxonomy);
  const byId = new Map(records.map((record) => [record.id, record]));
  const paths = new Map();

  for (const record of records) {
    const path = [];
    let current = record;

    while (current) {
      path.unshift(current.id);
      current = current.parentId ? byId.get(current.parentId) : null;
    }

    paths.set(record.id, path);
  }

  return paths;
}

export function validateCatalogClassificationOverlay(value, taxonomy) {
  const reviewedTaxonomy = validateCatalogTaxonomy(taxonomy);

  if (!isRecord(value) || value.schema !== SCHEMA)
    throw new Error("Classification overlay schema is invalid");

  if (value.taxonomyVersion !== reviewedTaxonomy.version)
    throw new Error("Classification overlay taxonomy version mismatch");

  for (const field of [
    "taxonomyFingerprint",
    "classificationRunFingerprint",
    "evaluationReportFingerprint",
  ]) {
    if (!FINGERPRINT.test(value[field] ?? ""))
      throw new Error(`Classification overlay ${field} is invalid`);
  }

  if (!isInputString(value.approvedBy) || !value.approvedBy.trim())
    throw new Error("Classification overlay approvedBy is required");

  if (!isInputString(value.approvedAt) || Number.isNaN(Date.parse(value.approvedAt)))
    throw new Error("Classification overlay approvedAt is invalid");

  if (!Array.isArray(value.items)) throw new Error("Classification overlay items must be an array");

  const paths = catalogTaxonomyPaths(reviewedTaxonomy);
  const seen = new Set();

  for (const item of value.items) {
    if (
      !isRecord(item) ||
      !isInputString(item.namespace) ||
      !item.namespace.startsWith("@") ||
      !isInputString(item.name) ||
      !item.name.trim()
    ) {
      throw new Error("Classification overlay item identity is invalid");
    }

    const key = identity(item.namespace, item.name);

    if (seen.has(key))
      throw new Error(`Duplicate classification overlay item: ${item.namespace}/${item.name}`);
    seen.add(key);

    if (!KINDS.has(item.kind)) throw new Error("Classification overlay item kind is invalid");

    if (!FINGERPRINT.test(item.inputFingerprint ?? ""))
      throw new Error("Classification overlay item input fingerprint is invalid");

    if (item.editorialReview !== undefined) {
      const review = item.editorialReview;

      if (
        !isRecord(review) ||
        !isInputString(review.reviewer) ||
        !review.reviewer.trim() ||
        !isInputString(review.evidence) ||
        !review.evidence.trim() ||
        !FINGERPRINT.test(review.sourceFingerprint ?? "")
      ) {
        throw new Error("Classification overlay editorial evidence is invalid");
      }
    }

    if (!isRecord(item.canonical) || !Array.isArray(item.canonical.path))
      throw new Error("Classification overlay canonical value is invalid");

    if (item.canonical.primary === null) {
      if (item.canonical.path.length !== 0)
        throw new Error("Classification overlay unclassified canonical path must be empty");
    } else {
      const expected = paths.get(item.canonical.primary);

      if (!expected || JSON.stringify(expected) !== JSON.stringify(item.canonical.path)) {
        throw new Error(
          `Classification overlay canonical path is outside taxonomy: ${item.canonical.primary}`,
        );
      }
    }

    const { labels, primary } = item.canonical;

    if (
      labels !== undefined &&
      (!Array.isArray(labels) ||
        new Set(labels).size !== labels.length ||
        labels.some((id) => !paths.has(id)) ||
        (primary === null ? labels.length !== 0 : !labels.includes(primary)))
    ) {
      throw new Error("Classification overlay canonical labels are invalid");
    }

    if (
      item.sourceGroups !== undefined &&
      (!Array.isArray(item.sourceGroups) ||
        item.sourceGroups.some((group) => !isInputString(group) || !group.trim()))
    ) {
      throw new Error("Classification overlay sourceGroups must be non-empty strings");
    }
  }

  return value;
}

export function currentCatalogClassificationEvidence(namespace, rawItem, overlayItem) {
  const sourceHints = {};

  if (Array.isArray(rawItem.categories) && rawItem.categories.length)
    sourceHints.categories = rawItem.categories;

  if (
    !overlayItem.editorialReview &&
    Array.isArray(rawItem.sourceGroups) &&
    rawItem.sourceGroups.length
  )
    sourceHints.verifiedGroups = rawItem.sourceGroups;

  const state = buildCatalogClassificationState(
    (() => {
      const result = {};
      result.namespace = namespace;
      result.item = (() => {
        const result = {};
        result.name = rawItem.name;

        if (rawItem.title) Object.assign(result, { title: rawItem.title });

        if (rawItem.description) Object.assign(result, { description: rawItem.description });
        result.kind = overlayItem.kind;

        return result;
      })();

      if (Object.keys(sourceHints).length) Object.assign(result, { sourceHints });

      return result;
    })(),
  );

  return { state, fingerprint: catalogClassificationInputFingerprint(state) };
}

export function catalogEditorialSourceFingerprint(rawItem) {
  return catalogArtifactFingerprint({
    type: rawItem.type ?? null,
    url: rawItem.rawItemUrl ?? null,
  });
}

export function matchesCatalogClassificationEvidence(namespace, rawItem, overlayItem) {
  return (
    currentCatalogClassificationEvidence(namespace, rawItem, overlayItem).fingerprint ===
      overlayItem.inputFingerprint &&
    (!overlayItem.editorialReview ||
      catalogEditorialSourceFingerprint(rawItem) === overlayItem.editorialReview.sourceFingerprint)
  );
}

function currentClassificationInputs(catalog) {
  const records = new Map();

  for (const [namespace, items] of Object.entries(catalog)) {
    for (const item of items) {
      if (!isInputString(item?.name)) continue;

      const key = identity(namespace, item.name);
      const matches = records.get(key) ?? [];
      matches.push(item);
      records.set(key, matches);
    }
  }

  return records;
}

/**
 * Remove approvals for identities absent from a successfully fetched catalog.
 * Failed fetches leave historical approvals untouched. The current index alone
 * determines which items are active; fingerprints still protect present items.
 */
export function retireMissingCatalogApprovals(catalog, reviews, refreshedNamespaces) {
  const current = new Map();
  const reviewedNamespaces = new Set(reviews.map((review) => review.namespace.toLowerCase()));

  for (const namespace of refreshedNamespaces) {
    if (!reviewedNamespaces.has(namespace.toLowerCase())) continue;
    const items = catalog[namespace];

    if (!Array.isArray(items)) throw new Error(`Refreshed catalog missing namespace: ${namespace}`);

    if (!items.some((item) => isInputString(item?.name) && item.name.trim()))
      throw new Error(`Refreshed catalog is empty: ${namespace}`);

    current.set(
      namespace.toLowerCase(),
      new Set(
        items
          .filter((item) => isInputString(item?.name) && item.name.trim())
          .map((item) => identity(namespace, item.name)),
      ),
    );
  }

  const active = [];
  const retired = [];

  for (const review of reviews) {
    const available = current.get(review.namespace.toLowerCase());

    if (available && !available.has(identity(review.namespace, review.name))) retired.push(review);
    else active.push(review);
  }

  return { active, retired };
}

/** Apply approvals only to items in the current verified registry indexes. */
export function projectReviewedCatalogClassifications(
  itemsByNamespace,
  { taxonomy, overlay = null, accessRules = {}, refreshedNamespaces = [] } = {},
) {
  const stripped = stripCatalogClassificationFields(itemsByNamespace);

  if (!overlay) {
    return {
      itemsByNamespace: stripped,
      report: { applied: 0, stale: 0, missing: 0 },
      activeOverlay: null,
      retired: [],
    };
  }

  const reviewed = validateCatalogClassificationOverlay(overlay, taxonomy);

  const { active, retired } = retireMissingCatalogApprovals(
    stripped,
    reviewed.items,
    refreshedNamespaces,
  );

  const activeOverlay = retired.length ? { ...reviewed, items: active } : reviewed;
  const projection = applyCatalogClassificationOverlay(stripped, activeOverlay, accessRules);

  return { ...projection, activeOverlay, retired };
}

function changedClassificationRow(base, item, fingerprints, variantsCount) {
  return {
    ...base,
    currentFingerprint: fingerprints[0],
    currentTitle: item.title ?? null,
    currentDescription: item.description ?? null,
    currentCategories: item.categories ?? [],
    sourceUrl: item.rawItemUrl ?? null,
    variantCount: variantsCount,
  };
}

/** Read-only evidence for changes requiring a fresh classification review. */
export function catalogClassificationDriftReport(catalog, reviewedItems) {
  const currentByIdentity = currentClassificationInputs(catalog);
  const stale = [];
  const missing = [];
  let matched = 0;

  for (const review of reviewedItems) {
    const variants = currentByIdentity.get(identity(review.namespace, review.name)) ?? [];

    const base = {
      namespace: review.namespace,
      name: review.name,
      kind: review.kind,
      approvedCanonicalPrimary: review.canonical.primary,
      reviewedFingerprint: review.inputFingerprint,
    };

    if (!variants.length) {
      missing.push(base);
      continue;
    }

    const fingerprints = variants.map(
      (item) => currentCatalogClassificationEvidence(review.namespace, item, review).fingerprint,
    );

    if (
      variants.some((item) => matchesCatalogClassificationEvidence(review.namespace, item, review))
    ) {
      matched += 1;
      continue;
    }

    stale.push(changedClassificationRow(base, variants[0], fingerprints, variants.length));
  }

  return {
    summary: {
      reviewed: reviewedItems.length,
      matched,
      stale: stale.length,
      missing: missing.length,
    },
    stale,
    missing,
  };
}

function explicitAccess(namespace, labels, accessRules) {
  const registryRules = accessRules?.registries?.[namespace];

  const normalizedRules =
    registryRules && isInputObject(registryRules) && !Array.isArray(registryRules)
      ? new Map(
          Object.entries(registryRules).map(([label, normalized]) => [
            label.trim().toLowerCase(),
            normalized,
          ]),
        )
      : new Map();

  const matches = [];

  for (const label of labels) {
    if (!isInputString(label) || !label.trim()) continue;
    const normalized = normalizedRules.get(label.trim().toLowerCase());

    if (normalized === "free" || normalized === "paid")
      matches.push({ normalized, sourceLabel: label.trim() });
  }

  const normalizedValues = new Set(matches.map((match) => match.normalized));

  if (normalizedValues.size > 1)
    throw new Error(`Conflicting explicit access labels for ${namespace}`);

  if (matches[0]) return matches[0];

  const fallback = accessRules?.registryDefaults?.[namespace];

  if (!fallback || !isInputObject(fallback) || Array.isArray(fallback)) return undefined;

  if (
    (fallback.normalized !== "free" && fallback.normalized !== "paid") ||
    !isInputString(fallback.sourceLabel) ||
    !fallback.sourceLabel.trim()
  ) {
    throw new Error(`Invalid registry-level access rule for ${namespace}`);
  }

  return {
    normalized: fallback.normalized,
    sourceLabel: fallback.sourceLabel.trim(),
  };
}

function stripCatalogClassificationFields(itemsByNamespace) {
  if (!itemsByNamespace || !isInputObject(itemsByNamespace) || Array.isArray(itemsByNamespace)) {
    throw new Error("Catalog overlay input must be registry item buckets");
  }

  return Object.fromEntries(
    Object.entries(itemsByNamespace).map(([namespace, items]) => {
      if (!Array.isArray(items))
        throw new Error(`Catalog overlay registry bucket ${namespace} must be an array`);

      return [
        namespace,
        items.map((item) => {
          if (!item || !isInputObject(item) || Array.isArray(item)) return item;

          const {
            kind: _kind,
            canonical: _canonical,
            sourceGroups: _sourceGroups,
            access: _access,
            ...raw
          } = item;

          return raw;
        }),
      ];
    }),
  );
}

export function applyCatalogClassificationOverlay(itemsByNamespace, overlay, accessRules = {}) {
  if (!itemsByNamespace || !isInputObject(itemsByNamespace) || Array.isArray(itemsByNamespace)) {
    throw new Error("Catalog overlay input must be registry item buckets");
  }

  const stripped = stripCatalogClassificationFields(itemsByNamespace);

  const overlayByIdentity = new Map(
    overlay.items.map((item) => [identity(item.namespace, item.name), item]),
  );

  const matchedOverlay = new Set();
  let applied = 0;
  let stale = 0;
  const output = {};

  for (const [namespace, items] of Object.entries(stripped)) {
    if (!Array.isArray(items))
      throw new Error(`Catalog overlay registry bucket ${namespace} must be an array`);
    output[namespace] = items.map((rawItem) => {
      if (!rawItem || !isInputString(rawItem.name)) return rawItem;
      const key = identity(namespace, rawItem.name);
      const approval = overlayByIdentity.get(key);

      if (!approval) return { ...rawItem };
      const reviewed = withoutStandaloneIconLabels(approval);
      matchedOverlay.add(key);

      if (!matchesCatalogClassificationEvidence(namespace, rawItem, reviewed)) {
        stale += 1;

        return { ...rawItem };
      }

      const labels = [
        ...(Array.isArray(rawItem.categories) ? rawItem.categories : []),
        ...(Array.isArray(reviewed.sourceGroups) ? reviewed.sourceGroups : []),
      ];

      const access = explicitAccess(namespace, labels, accessRules);
      applied += 1;

      return (() => {
        const result = {};
        Object.assign(result, rawItem);
        result.kind = reviewed.kind;
        result.canonical = {
          taxonomyVersion: overlay.taxonomyVersion,
          primary: reviewed.canonical.primary,
          path: [...reviewed.canonical.path],
        };

        if (reviewed.canonical.labels !== undefined)
          result.canonical.labels = [...reviewed.canonical.labels];

        if (reviewed.sourceGroups?.length)
          Object.assign(result, { sourceGroups: [...reviewed.sourceGroups] });

        if (access) Object.assign(result, { access });

        return result;
      })();
    });
  }

  return {
    itemsByNamespace: output,
    report: {
      applied,
      stale,
      missing: [...overlayByIdentity.keys()].filter((key) => !matchedOverlay.has(key)).length,
    },
  };
}
