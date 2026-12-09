import { bulkInsert, exec, transaction } from "../storage/atlas-postgres.mjs";

export async function migrateTemporalEvidence(db) {
  await exec(
    db,
    `CREATE TABLE IF NOT EXISTS atlas.atlas_temporal_evidence (
    namespace text NOT NULL, name text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('publication','release','revision')),
    provider text NOT NULL CHECK (provider IN ('legacy','registry-json','github','npm')),
    subject text NOT NULL, value_at timestamptz NOT NULL,
    precision text NOT NULL CHECK (precision IN ('day','instant','unknown')),
    source text NOT NULL, mapping_source text, observed_at timestamptz NOT NULL,
    PRIMARY KEY(namespace,name,kind,provider,subject,observed_at,value_at,source)
  )`,
  );
  await exec(
    db,
    `INSERT INTO atlas.atlas_temporal_evidence(namespace,name,kind,provider,subject,value_at,precision,source,observed_at)
    SELECT r.namespace,r.name,'publication','legacy',split_part(r.publication_source,'#',1),
      r.published_at,'unknown',r.publication_source,now()
    FROM atlas.atlas_recency r
    WHERE r.published_at IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM atlas.atlas_temporal_evidence e WHERE e.namespace=r.namespace AND e.name=r.name AND e.kind='publication'
    ) ON CONFLICT DO NOTHING`,
  );
}

async function projectPublication(db) {
  await exec(
    db,
    `WITH ranked AS (
    SELECT *, dense_rank() OVER (
      PARTITION BY namespace,name,provider,subject ORDER BY observed_at DESC
    ) AS freshness
    FROM atlas.atlas_temporal_evidence WHERE kind='publication'
  ), prioritized AS (
    SELECT *, max(CASE WHEN provider='legacy' THEN 0 ELSE 1 END)
      OVER (PARTITION BY namespace,name) AS priority
    FROM ranked WHERE freshness=1
  ), resolved AS (
    SELECT namespace,name,
      CASE WHEN count(DISTINCT value_at)=1 THEN min(value_at) END AS value_at,
      CASE WHEN count(DISTINCT value_at)=1 THEN min(source) END AS source
    FROM prioritized WHERE priority=CASE WHEN provider='legacy' THEN 0 ELSE 1 END
    GROUP BY namespace,name
  )
  INSERT INTO atlas.atlas_recency(namespace,name,published_at,publication_source)
  SELECT namespace,name,value_at,source FROM resolved
  ON CONFLICT(namespace,name) DO UPDATE SET
    published_at=excluded.published_at,publication_source=excluded.publication_source
  WHERE (atlas_recency.published_at,atlas_recency.publication_source)
    IS DISTINCT FROM (excluded.published_at,excluded.publication_source)`,
  );
}

export async function recordTemporalEvidence(db, rows, observedAt) {
  if (!rows.length) return;
  await transaction(db, async (tx) => {
    await bulkInsert(
      tx,
      "atlas_temporal_evidence",
      [
        "namespace",
        "name",
        "kind",
        "provider",
        "subject",
        "value_at",
        "precision",
        "source",
        "mapping_source",
        "observed_at",
      ],
      rows.map((row) => [...row.slice(0, 8), row[8] ?? null, observedAt]),
      { conflict: "ON CONFLICT DO NOTHING" },
    );

    if (rows.some((row) => row[2] === "publication")) await projectPublication(tx);
  });
}

export async function readLatestReleaseRows(db) {
  return exec(
    db,
    `WITH ranked AS (
    SELECT *, dense_rank() OVER (
      PARTITION BY namespace,name,provider,subject ORDER BY observed_at DESC
    ) AS freshness
    FROM atlas.atlas_temporal_evidence WHERE kind='release'
  ), resolved AS (
    SELECT namespace,name,provider,subject,min(value_at) AS released_at,min(source) AS source
    FROM ranked WHERE freshness=1
    GROUP BY namespace,name,provider,subject
    HAVING count(DISTINCT value_at)=1
  )
  SELECT DISTINCT ON (namespace,name) namespace,name,subject,released_at,source
  FROM resolved
  ORDER BY namespace,name,released_at DESC,provider,subject,source`,
  );
}
