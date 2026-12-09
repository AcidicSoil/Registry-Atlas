import { exec, putDocument, readDocument } from "./atlas-postgres.mjs";

const NAMESPACE_TABLES = [
  "atlas_recency",
  "atlas_temporal_evidence",
  "atlas_source_pages",
  "atlas_classifications",
  "atlas_classification_run_items",
  "component_url_checks",
  "item_routes",
  "sitemap_links",
  "route_patterns",
  "sources",
];

export async function pruneInactiveRegistryState(tx) {
  for (const table of NAMESPACE_TABLES) {
    await exec(
      tx,
      "DELETE FROM atlas." +
        table +
        " WHERE NOT EXISTS (SELECT 1 FROM atlas.atlas_raw_registries r WHERE r.namespace=" +
        table +
        ".namespace)",
    );
  }

  const names = new Set(
    (await exec(tx, "SELECT namespace FROM atlas.atlas_raw_registries")).map(
      (row) => row.namespace,
    ),
  );

  const retain = (records) =>
    Object.fromEntries(Object.entries(records ?? {}).filter(([name]) => names.has(name)));

  const icons = await readDocument(tx, "registry-icons");

  if (icons) {
    const current = retain(icons.icons);

    const missing = (icons.missing ?? []).filter((entry) => names.has(entry.namespace));

    await putDocument(tx, "registry-icons", "registry-enrichment", {
      ...icons,
      icons: current,
      missing,
      summary: {
        registryCount: names.size,
        found: Object.keys(current).length,
        missing: missing.length,
      },
    });
  }

  const fingerprints = await readDocument(tx, "official-sitemap-fingerprints");

  if (fingerprints)
    await putDocument(tx, "official-sitemap-fingerprints", "source-evidence", retain(fingerprints));

  await exec(
    tx,
    "DELETE FROM atlas.atlas_documents WHERE name IN ('catalog-targeted-evidence-report','catalog-evidence-report','registry-sync-report','catalog-import-report','catalog-classification-projection-report')",
  );
}
