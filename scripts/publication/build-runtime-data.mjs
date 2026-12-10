import { mkdir, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import postgres from "postgres";
import { localPostgresUrl } from "../lib/storage/local-postgres-url.mjs";
import { readLatestReleaseRows } from "../lib/temporal/storage.mjs";
import { publishRuntimeSnapshots, pruneRuntimeGenerations } from "../lib/runtime-publication.mjs";
import { withoutStandaloneIconLabels } from "../lib/classification/catalog-item-kind.mjs";

function projectRelease(payload, release) {
  if (!release) return payload;

  return {
    ...payload,
    recency: {
      ...payload.recency,
      releasedAt: new Date(release.released_at).toISOString(),
      releaseSource: release.source,
      releaseSubject: release.subject,
    },
  };
}

export function projectRuntimePayloads({
  registryMeta,
  registryRows,
  catalogMeta,
  namespaceRows,
  catalogRows,
  documents,
  sourcePages,
  routes,
  patterns,
  details,
  releaseRows = [],
}) {
  const releases = new Map(
    releaseRows.map((row) => [JSON.stringify([row.namespace, row.name]), row]),
  );

  const catalog = { meta: JSON.parse(catalogMeta), registries: Object.create(null) };

  for (const { namespace } of namespaceRows) catalog.registries[namespace] = [];

  for (const { namespace, payload_json } of catalogRows) {
    const item = withoutStandaloneIconLabels(JSON.parse(payload_json));

    (catalog.registries[namespace] ??= []).push(
      projectRelease(item, releases.get(JSON.stringify([namespace, item.name]))),
    );
  }

  const docs = Object.fromEntries(
    documents.map(({ name, payload_json }) => [name, JSON.parse(payload_json)]),
  );

  const pages = Object.fromEntries(
    sourcePages.map(({ namespace, slug, payload_json }) => [
      namespace + "/" + slug,
      JSON.parse(payload_json),
    ]),
  );

  const itemRoutes = Object.fromEntries(
    routes
      .filter((r) => r.source_url)
      .map((r) => [r.namespace + "/" + r.slug, { url: r.source_url, status: r.status }]),
  );

  const routePatterns = Object.create(null);

  for (const r of patterns) {
    (routePatterns[r.namespace] ??= []).push(
      (() => {
        const result = {};
        result.urlTemplate = r.template;
        result.slugPrefix = r.prefix;
        result.source = r.source;

        if (r.checked_at) Object.assign(result, { checkedAt: r.checked_at });

        return result;
      })(),
    );
  }

  const detailItems = Object.fromEntries(
    details.map(({ namespace, name, payload_json }) => [
      namespace + "/" + name,
      JSON.parse(payload_json),
    ]),
  );

  const sourcePageMeta = docs["source-page-index-meta"];
  const previousCoverage = sourcePageMeta?.coverage;
  const levels = Object.values(pages);

  const coverage = previousCoverage
    ? {
        ...previousCoverage,
        published: levels.length,
        reviewed: levels.filter((page) => page.level === "reviewed").length,
        sitemap: levels.filter((page) => page.level === "sitemap").length,
        pattern: levels.filter((page) => page.level === "pattern").length,
        observed: levels.filter((page) => page.level === "observed").length,
        missing: previousCoverage.distinctIndexed - levels.length,
      }
    : undefined;

  const sourcePageManifest = { ...sourcePageMeta, pages };

  if (coverage) sourcePageManifest.coverage = coverage;

  return {
    core: {
      mirror: {
        meta: JSON.parse(registryMeta),
        registries: registryRows.map((r) => {
          const registry = JSON.parse(r.payload_json);

          return projectRelease(
            registry,
            releases.get(JSON.stringify([registry.official.name, ""])),
          );
        }),
      },
      catalog,
      taxonomy: docs["catalog-taxonomy"],
      kindOverrides: docs["catalog-kind-overrides"],
      registryIcons: docs["registry-icons"] ?? null,
      sourcePageManifest,
      itemRoutes,
      routePatterns,
    },
    details: detailItems,
  };
}

/** Read one coherent database generation for both published runtime assets. */
export async function readRuntimePayloads(sql) {
  return sql.begin("isolation level repeatable read read only", async (tx) => {
    const [counts] = await tx.unsafe(
      "SELECT (SELECT COUNT(*) FROM atlas.atlas_catalog_items)::int AS catalog, (SELECT COUNT(*) FROM atlas.atlas_item_details)::int AS details",
    );

    if (!counts.catalog || counts.catalog !== counts.details)
      throw new Error("PostgreSQL catalog/detail counts differ");

    const meta = await tx.unsafe(
      "SELECT key,value FROM atlas.atlas_meta WHERE key IN ('registry_snapshot_meta','catalog_snapshot_meta')",
    );

    const metadata = Object.fromEntries(meta.map((r) => [r.key, r.value]));

    if (!metadata.registry_snapshot_meta || !metadata.catalog_snapshot_meta)
      throw new Error("Missing PostgreSQL catalog metadata");

    const registryRows = await tx.unsafe(
      "SELECT  (CASE WHEN r.namespace IS NULL THEN c.payload_json::jsonb ELSE c.payload_json::jsonb || jsonb_build_object('recency',jsonb_strip_nulls(jsonb_build_object('firstSeenAt',r.first_seen_at,'firstSeenSource',r.first_seen_source,'lastSeenAt',r.last_seen_at,'lastChangedAt',r.last_changed_at,'publishedAt',r.published_at,'publicationSource',r.publication_source))) END)::text AS payload_json FROM atlas.atlas_registries c LEFT JOIN atlas.atlas_recency r ON r.namespace=c.namespace AND r.name='' ORDER BY c.namespace",
    );

    const namespaceRows = await tx.unsafe(
      "SELECT namespace FROM atlas.atlas_catalog_namespaces ORDER BY namespace",
    );

    const catalogRows = await tx.unsafe(
      "SELECT c.namespace, (CASE WHEN r.namespace IS NULL THEN c.payload_json::jsonb ELSE c.payload_json::jsonb || jsonb_build_object('recency',jsonb_strip_nulls(jsonb_build_object('firstSeenAt',r.first_seen_at,'firstSeenSource',r.first_seen_source,'lastSeenAt',r.last_seen_at,'lastChangedAt',r.last_changed_at,'publishedAt',r.published_at,'publicationSource',r.publication_source))) END)::text AS payload_json FROM atlas.atlas_catalog_items c LEFT JOIN atlas.atlas_recency r ON r.namespace=c.namespace AND r.name=c.name ORDER BY c.namespace,c.name",
    );

    const releaseRows = await readLatestReleaseRows(tx);

    const documents = await tx.unsafe("SELECT name,payload_json FROM atlas.atlas_documents");

    const sourcePages = await tx.unsafe(
      "SELECT namespace,slug,payload_json FROM atlas.atlas_source_pages ORDER BY namespace,slug",
    );

    const routes = await tx.unsafe(
      "SELECT namespace,slug,source_url,status FROM atlas.item_routes WHERE source_url IS NOT NULL ORDER BY namespace,slug",
    );

    const patterns = await tx.unsafe(
      "SELECT namespace,template,prefix,source,checked_at FROM atlas.route_patterns WHERE status='verified' ORDER BY namespace,template,prefix",
    );

    const details = await tx.unsafe(
      "SELECT namespace,name,payload_json FROM atlas.atlas_item_details ORDER BY namespace,name",
    );

    if (catalogRows.length !== counts.catalog || details.length !== counts.details)
      throw new Error("Incomplete PostgreSQL runtime query");

    const payloads = projectRuntimePayloads({
      registryMeta: metadata.registry_snapshot_meta,
      catalogMeta: metadata.catalog_snapshot_meta,
      registryRows,
      namespaceRows,
      catalogRows,
      documents,
      sourcePages,
      routes,
      patterns,
      details,
      releaseRows,
    });

    return { payloads, counts, documents };
  });
}

export async function buildRuntimeData({
  databaseUrl = process.env.DATABASE_URL,
  outputDir = "public/data",
} = {}) {
  databaseUrl = localPostgresUrl(databaseUrl);

  const sql = postgres(databaseUrl, { max: 1, connect_timeout: 20 });

  try {
    const output = resolve(outputDir);

    await sql.unsafe("SELECT pg_advisory_lock(hashtext($1))", [
      "registry-atlas:publication:" + output,
    ]);

    const { payloads, counts, documents } = await readRuntimePayloads(sql);

    await mkdir(output, { recursive: true });
    await mkdir(".instance", { recursive: true });
    await writeFile(
      ".instance/atlas-test-documents.json",
      JSON.stringify(
        Object.fromEntries(
          documents.map(({ name, payload_json }) => [name, JSON.parse(payload_json)]),
        ),
      ),
    );
    const result = await publishRuntimeSnapshots(output, payloads);

    await pruneRuntimeGenerations(output, result.manifest);

    // Remove legacy cache from the output directory, not from historical recovery files.
    for (const stale of [
      "registry-atlas.sqlite",
      "registry-details.sqlite",
      "registry-atlas.sqlite.gz",
      "registry-details.sqlite.gz",
    ]) {
      await rm(join(output, stale), { force: true });
    }

    return { ...result, catalogItems: counts.catalog, detailCount: counts.details };
  } finally {
    await sql.end({ timeout: 10 });
  }
}

if (process.argv[1] && import.meta.url === new URL("file://" + resolve(process.argv[1])).href) {
  buildRuntimeData()
    .then((r) => console.log(JSON.stringify(r)))
    .catch((e) => {
      console.error(e.code || "BUILD_RUNTIME_DATA_FAILED", e.message);
      process.exitCode = 1;
    });
}
