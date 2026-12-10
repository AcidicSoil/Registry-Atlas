import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { validateCatalogTaxonomy } from "../lib/catalog-taxonomy.mjs";
import { catalogArtifactFingerprint } from "../lib/classification/artifact-fingerprint.mjs";
import {
  matchesCatalogClassificationEvidence,
  validateCatalogClassificationOverlay,
} from "../lib/classification/overlay.mjs";
import {
  normalizeCatalogItemKind,
  withoutStandaloneIconLabels,
} from "../lib/classification/catalog-item-kind.mjs";
import {
  buildSemanticCandidateIndex,
  proposeSemanticLabels,
} from "../lib/classification/semantic-candidates.mjs";
import {
  openAtlasCoreDatabase,
  readCatalogSnapshot,
  readClassificationOverlay,
  readDocument,
} from "../lib/storage/atlas-storage.mjs";

const identity = (namespace, name) => JSON.stringify([namespace, name]);

async function readSnapshot() {
  const db = openAtlasCoreDatabase(process.cwd(), { readOnly: true });

  try {
    return await db.begin("isolation level repeatable read read only", async (tx) => {
      const taxonomy = validateCatalogTaxonomy(await readDocument(tx, "catalog-taxonomy"));
      const catalog = await readCatalogSnapshot(tx);
      const overlay = await readClassificationOverlay(tx);
      const kindOverrides = (await readDocument(tx, "catalog-kind-overrides")) ?? {};

      return { taxonomy, catalog, overlay, kindOverrides };
    });
  } finally {
    await db.close();
  }
}

function candidateStatus({ candidates, ambiguous }) {
  if (ambiguous.length) return "ambiguous-alias";

  if (candidates.length > 1) return "multiple-exact-labels";

  if (candidates.length === 1) return "one-exact-label";

  return "no-exact-label";
}

function* candidateLines({
  catalog,
  taxonomy,
  approvals,
  currentTaxonomy,
  kindOverrides,
  summary,
}) {
  const index = buildSemanticCandidateIndex(taxonomy);

  const approvalByIdentity = new Map(
    approvals.map((row) => [identity(row.namespace, row.name), row]),
  );

  for (const [namespace, items] of Object.entries(catalog.registries)) {
    for (const item of items) {
      const previous = approvalByIdentity.get(identity(namespace, item.name));
      const kind = normalizeCatalogItemKind(item, namespace, kindOverrides);
      const proposal = proposeSemanticLabels({ namespace, item: { ...item, kind }, index });
      const { candidates, ambiguous, evidence, inputFingerprint } = proposal;
      const standaloneIcon = proposal.status === "standalone-icon";
      const status = standaloneIcon ? proposal.status : candidateStatus(proposal);
      const counts = summary.candidates[status];
      let approved = null;

      if (previous) {
        if (currentTaxonomy && matchesCatalogClassificationEvidence(namespace, item, previous)) {
          approved = previous;
          summary.currentApprovals += 1;

          if (withoutStandaloneIconLabels(previous) !== previous) summary.legacyIconLabels += 1;
        } else {
          summary.staleApprovals += 1;
        }
      }

      summary.items += 1;
      counts.items += 1;

      if (!approved && standaloneIcon) summary.automaticUnlabeled += 1;

      if (!approved && !standaloneIcon) counts.requiresReview += 1;

      if (candidates.length) summary.itemsWithExactCandidates += 1;

      if (ambiguous.length) summary.itemsWithAmbiguousAliases += 1;

      yield (
        JSON.stringify({
          namespace,
          name: item.name,
          candidateStatus: status,
          inputFingerprint,
          evidence,
          candidates,
          ambiguous,
          approvalStatus: approved ? "current" : previous ? "stale" : "none",
          approved,
        }) + "\n"
      );
    }
  }
}

async function main([output = "reports/semantic-classification/backfill-reviewed", ...extra]) {
  if (output.startsWith("--") || extra.length) {
    throw new Error("Usage: node scripts/catalog/prepare-semantic-backfill.mjs [output-directory]");
  }

  const { taxonomy, catalog, overlay, kindOverrides } = await readSnapshot();
  const taxonomyFingerprint = catalogArtifactFingerprint(taxonomy);
  const catalogFingerprint = catalogArtifactFingerprint(catalog);
  const currentTaxonomy = overlay?.taxonomyFingerprint === taxonomyFingerprint;
  const approvals = overlay?.items ?? [];

  if (currentTaxonomy) validateCatalogClassificationOverlay(overlay, taxonomy);

  const summary = {
    catalogFingerprint,
    taxonomyFingerprint,
    taxonomyVersion: taxonomy.version,
    sourceSyncedAt: catalog.meta.synced_at ?? null,
    registries: Object.keys(catalog.registries).length,
    items: 0,
    currentApprovals: 0,
    staleApprovals: 0,
    automaticUnlabeled: 0,
    legacyIconLabels: 0,
    itemsWithExactCandidates: 0,
    itemsWithAmbiguousAliases: 0,
    candidates: {
      "one-exact-label": { items: 0, requiresReview: 0 },
      "multiple-exact-labels": { items: 0, requiresReview: 0 },
      "ambiguous-alias": { items: 0, requiresReview: 0 },
      "no-exact-label": { items: 0, requiresReview: 0 },
      "standalone-icon": { items: 0, requiresReview: 0 },
    },
  };

  await mkdir(dirname(output), { recursive: true });
  await mkdir(output);
  await pipeline(
    candidateLines({ catalog, taxonomy, approvals, currentTaxonomy, kindOverrides, summary }),
    createWriteStream(join(output, "candidates.jsonl"), { flags: "wx" }),
  );

  const write = (name, value) =>
    writeFile(join(output, name), JSON.stringify(value, null, 2) + "\n", { flag: "wx" });

  await write("editorial-decisions.json", {
    schema: "registry-atlas.catalog-editorial-decisions.v1",
    catalogFingerprint,
    taxonomyFingerprint,
    items: [],
  });
  await write("summary.json", {
    ...summary,
    requiresReview: summary.items - summary.currentApprovals - summary.automaticUnlabeled,
    approvalsAbsentFromCatalog:
      approvals.length - summary.currentApprovals - summary.staleApprovals,
  });
  console.log(`Wrote ${summary.items} current catalog candidates to ${output}`);
}

await main(process.argv.slice(2));
