import { exec, putDocument, readDocument } from "../storage/atlas-postgres.mjs";

const RETIREMENT_AUDIT = {
  name: "catalog-retired-classification-approvals",
  schema: "registry-atlas.catalog-approval-retirement.v1",
  kind: "classification-retirement",
};

const REVALIDATION_AUDIT = {
  name: "catalog-revalidated-classification-approvals",
  schema: "registry-atlas.catalog-approval-revalidation.v1",
  kind: "classification-revalidation",
};

async function appendAudit(tx, config, entries) {
  const previous = await readDocument(tx, config.name);

  if (previous && (previous.schema !== config.schema || !Array.isArray(previous.entries))) {
    throw new Error(`Invalid existing approval audit: ${config.name}`);
  }

  await putDocument(tx, config.name, config.kind, {
    schema: config.schema,
    entries: [...(previous?.entries ?? []), ...entries],
  });
}

/** Record and remove obsolete approvals atomically with the source update. */
export async function persistRetiredCatalogApprovals(tx, retired, evidence = {}) {
  if (retired.length === 0) return 0;

  const at = new Date().toISOString();

  const entries = retired.map((review) => ({
    namespace: review.namespace,
    name: review.name,
    inputFingerprint: review.inputFingerprint,
    approvedCanonicalPrimary: review.canonical.primary,
    retiredAt: at,
    reason: review.retirementReason ?? "absent-from-current-index",
    sourceCatalogUrl: evidence[review.namespace]?.catalog_url ?? null,
    itemSourceUrl: review.currentSourceUrl ?? null,
  }));

  await appendAudit(tx, RETIREMENT_AUDIT, entries);

  for (const review of retired) {
    const deleted = await exec(
      tx,
      "DELETE FROM atlas.atlas_classifications WHERE namespace=$1 AND name=$2 RETURNING name",
      [review.namespace, review.name],
    );

    if (deleted.length !== 1) throw new Error("Reviewed classification changed during retirement");
  }

  return retired.length;
}

/** Revalidate independently reproduced decisions without claiming new human approval. */
export async function persistRevalidatedCatalogApprovals(tx, revalidated) {
  if (revalidated.length === 0) return 0;

  const at = new Date().toISOString();

  const entries = revalidated.map(({ review, oldFingerprint, method, sourceUrl }) => ({
    namespace: review.namespace,
    name: review.name,
    oldFingerprint,
    newFingerprint: review.inputFingerprint,
    verifiedCanonicalPrimary: review.canonical.primary,
    method,
    sourceUrl,
    revalidatedAt: at,
  }));

  await appendAudit(tx, REVALIDATION_AUDIT, entries);

  const rows = revalidated.map(({ review, oldFingerprint }) => ({
    namespace: review.namespace,
    name: review.name,
    old_fingerprint: oldFingerprint,
    payload: JSON.stringify(review),
  }));

  const result = await exec(
    tx,
    `UPDATE atlas.atlas_classifications AS current SET payload_json = changes.payload
     FROM jsonb_to_recordset($1::text::jsonb) AS changes(namespace text, name text, old_fingerprint text, payload text)
     WHERE current.namespace = changes.namespace AND current.name = changes.name
       AND (current.payload_json::jsonb)->>'inputFingerprint' = changes.old_fingerprint`,
    [JSON.stringify(rows)],
  );

  if (result.count !== rows.length)
    throw new Error("Reviewed classification changed during revalidation");

  return revalidated.length;
}
