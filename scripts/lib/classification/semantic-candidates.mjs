import { createHash } from "node:crypto";
import { isInputString } from "../input-guards.mjs";
import { flattenCatalogTaxonomy, validateCatalogTaxonomy } from "../catalog-taxonomy.mjs";
import { normalizeCatalogItemKind } from "./catalog-item-kind.mjs";

const POLICY = "registry-atlas.semantic-candidates.v2";

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

const normalized = (value) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export function buildSemanticCandidateIndex(taxonomy) {
  const validated = validateCatalogTaxonomy(taxonomy);
  const aliases = new Map();

  for (const record of flattenCatalogTaxonomy(validated)) {
    for (const value of [record.label, ...record.aliases]) {
      const key = normalized(value);

      if (!key) continue;
      const labels = aliases.get(key) ?? new Set();
      labels.add(record.id);
      aliases.set(key, labels);
    }
  }

  return { version: validated.version, fingerprint: hash(validated), aliases };
}

function sourceEvidence(item) {
  return {
    name: item.name,
    type: item.type ?? null,
    kind: item.kind ?? null,
    title: item.title ?? null,
    description: item.description ?? null,
    sourceUrl: item.rawItemUrl ?? null,
    detailFingerprint: item.detailFingerprint ?? null,
    categories: item.categories ?? [],
    sourceGroups: item.sourceGroups ?? [],
  };
}

function aliasEvidence(evidence) {
  const entries = [];

  for (const [field, values] of [
    ["title", [evidence.title]],
    ["categories", Array.isArray(evidence.categories) ? evidence.categories : []],
    ["sourceGroups", Array.isArray(evidence.sourceGroups) ? evidence.sourceGroups : []],
  ]) {
    for (const value of values) {
      if (isInputString(value) && value.trim()) {
        entries.push({ field, value, sourceUrl: evidence.sourceUrl });
      }
    }
  }

  return entries;
}

/** Candidate mappings are review evidence, never canonical assignments. */
export function proposeSemanticLabels({ namespace, item, index, previous }) {
  const evidence = sourceEvidence(item);
  const inputFingerprint = "sha256:" + hash([POLICY, namespace, index.fingerprint, evidence]);

  if (previous?.inputFingerprint === inputFingerprint) return previous;
  const standaloneIcon = normalizeCatalogItemKind(item, namespace) === "icon";
  const matches = new Map();
  const ambiguous = [];

  for (const entry of standaloneIcon ? [] : aliasEvidence(evidence)) {
    const labels = [...(index.aliases.get(normalized(entry.value)) ?? [])].sort();

    if (labels.length === 0) continue;

    if (labels.length > 1) {
      ambiguous.push({ evidence: entry, labels });
      continue;
    }

    const label = labels[0];
    const sources = matches.get(label) ?? [];
    sources.push(entry);
    matches.set(label, sources);
  }

  const candidates = [...matches.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, entries]) => ({ label, method: "exact-alias", evidence: entries }));

  return {
    schema: POLICY,
    namespace,
    name: item.name,
    taxonomyVersion: index.version,
    taxonomyFingerprint: index.fingerprint,
    inputFingerprint,
    evidence,
    candidates,
    ambiguous,
    status: standaloneIcon
      ? "standalone-icon"
      : candidates.length || ambiguous.length
        ? "needs-review"
        : "abstained",
  };
}

function reviewRow(namespace, item, split) {
  const evidence = sourceEvidence(item);

  return {
    namespace,
    split,
    item: {
      name: evidence.name,
      type: evidence.type,
      kind: evidence.kind,
      title: evidence.title,
      description: evidence.description,
      sourceUrl: evidence.sourceUrl,
    },
  };
}

function boundedSample(rows, limit) {
  const selected = [];
  const counts = new Map();

  for (const row of rows.sort((a, b) => a.rank.localeCompare(b.rank))) {
    if (selected.length === limit) break;
    const count = counts.get(row.namespace) ?? 0;

    if (count >= 2) continue;
    counts.set(row.namespace, count + 1);
    selected.push(reviewRow(row.namespace, row.item, row.split));
  }

  return selected;
}

/** Balance publisher metadata availability and keep registry families out of both splits. */
export function selectSemanticReviewItems(
  registries,
  { perStratum = 75, knownRegistries = [], kindOverrides = {} } = {},
) {
  if (!Number.isSafeInteger(perStratum) || perStratum < 1)
    throw new Error("Invalid review sample size");
  const known = new Set(knownRegistries);
  const strata = new Map();

  for (const [namespace, items] of Object.entries(registries)) {
    const split =
      known.has(namespace) || parseInt(hash(namespace).slice(0, 8), 16) % 2 === 0
        ? "development"
        : "holdout";

    for (const item of items) {
      if (!isInputString(item.name) || !item.name.trim()) continue;

      if (normalizeCatalogItemKind(item, namespace, kindOverrides) === "icon") continue;
      const categorized = Array.isArray(item.categories) && item.categories.length > 0;
      const key = JSON.stringify([split, categorized]);
      const rows = strata.get(key) ?? [];
      rows.push({ namespace, item, split, rank: hash([namespace, item.name]) });
      strata.set(key, rows);
    }
  }

  return [...strata.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([, rows]) => boundedSample(rows, perStratum));
}
