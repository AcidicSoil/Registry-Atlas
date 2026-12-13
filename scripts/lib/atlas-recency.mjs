import { createHash } from "node:crypto";
import { migrateTemporalEvidence, recordTemporalEvidence } from "./temporal/storage.mjs";
import { bulkInsert, exec } from "./storage/atlas-postgres.mjs";
import { isInputObject } from "./input-guards.mjs";

export async function migrateRecency(db) {
  await exec(
    db,
    `DO $$
    BEGIN
      IF to_regclass('atlas.atlas_recency') IS NULL THEN
        CREATE TABLE IF NOT EXISTS atlas.atlas_recency (
          namespace text NOT NULL,
          name text NOT NULL,
          first_seen_at timestamptz,
          first_seen_source text,
          last_seen_at timestamptz,
          last_changed_at timestamptz,
          fingerprint text,
          published_at timestamptz,
          publication_source text,
          PRIMARY KEY (namespace, name),
          CHECK ((published_at IS NULL) = (publication_source IS NULL))
        );
      ELSIF NOT EXISTS (
        SELECT 1 FROM pg_attribute
        WHERE attrelid = 'atlas.atlas_recency'::regclass
          AND attname = 'first_seen_source'
          AND NOT attisdropped
      ) THEN
        ALTER TABLE atlas.atlas_recency ADD COLUMN IF NOT EXISTS first_seen_source text;
      END IF;
    END;
    $$`,
  );
  await seedRecency(db);
  await migrateTemporalEvidence(db);
}

export async function seedRecency(db) {
  await exec(
    db,
    `INSERT INTO atlas.atlas_recency(namespace,name)
    SELECT namespace,'' FROM atlas.atlas_raw_registries
    UNION SELECT namespace,name FROM atlas.atlas_catalog_items
    ON CONFLICT DO NOTHING`,
  );
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);

  if (!value || !isInputObject(value)) return value;

  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonical(value[key])]),
  );
}

function fingerprint(payload) {
  return createHash("sha256")
    .update(JSON.stringify(canonical(payload)))
    .digest("hex");
}

function observation(namespace, name, payload, at) {
  return [namespace, name, at, "upstream-sync", at, fingerprint(payload)];
}

function registryContent(registry) {
  const { health: _health, ranking: _ranking, ...content } = registry;

  return content;
}

async function rebaseLegacyRegistryFingerprints(db) {
  const previous = await exec(
    db,
    "SELECT r.namespace,r.payload_json FROM atlas.atlas_raw_registries r JOIN atlas.atlas_recency c ON c.namespace=r.namespace AND c.name='' WHERE c.fingerprint IS NOT NULL",
  );

  const migrations = previous
    .map((row) => {
      const raw = JSON.parse(row.payload_json);

      return [row.namespace, fingerprint(raw), fingerprint(registryContent(raw))];
    })
    .filter((row) => row[1] !== row[2]);

  if (!migrations.length) return;

  await exec(
    db,
    `UPDATE atlas.atlas_recency c SET fingerprint=m.current_hash
    FROM unnest($1::text[],$2::text[],$3::text[]) AS m(namespace,legacy_hash,current_hash)
    WHERE c.namespace=m.namespace AND c.name='' AND c.fingerprint=m.legacy_hash`,
    [
      migrations.map((row) => row[0]),
      migrations.map((row) => row[1]),
      migrations.map((row) => row[2]),
    ],
  );
}

async function observe(db, rows) {
  await bulkInsert(
    db,
    "atlas_recency",
    ["namespace", "name", "first_seen_at", "first_seen_source", "last_seen_at", "fingerprint"],
    rows,
    {
      conflict: `ON CONFLICT(namespace,name) DO UPDATE SET
      last_seen_at=excluded.last_seen_at,
      last_changed_at=CASE WHEN atlas_recency.fingerprint IS NOT NULL
        AND atlas_recency.fingerprint IS DISTINCT FROM excluded.fingerprint
        THEN excluded.last_seen_at ELSE atlas_recency.last_changed_at END,
      fingerprint=excluded.fingerprint
      WHERE atlas_recency.last_seen_at IS NULL OR excluded.last_seen_at > atlas_recency.last_seen_at`,
    },
  );
}

export async function observeRegistryRecency(db, registries, at) {
  await rebaseLegacyRegistryFingerprints(db);
  const rows = new Map();

  for (const registry of registries) {
    const name = registry.name;

    if (!name) continue;
    const namespace = name.startsWith("@") ? name : "@" + name;

    if (!rows.has(namespace))
      rows.set(namespace, observation(namespace, "", registryContent(registry), at));
  }

  await observe(db, [...rows.values()]);
}

export async function observeCatalogRecency(db, freshDetails, at) {
  const rows = [];

  for (const [namespace, details] of Object.entries(freshDetails)) {
    const names = new Set();

    for (const detail of details) {
      if (!detail.name || names.has(detail.name)) continue;
      names.add(detail.name);
      rows.push(observation(namespace, detail.name, detail, at));
    }
  }

  await observe(db, rows);
}

export async function backfillPresence(db, rows) {
  await bulkInsert(
    db,
    "atlas_recency",
    ["namespace", "name", "first_seen_at", "first_seen_source"],
    rows,
    {
      conflict: `ON CONFLICT(namespace,name) DO UPDATE SET
      first_seen_at=excluded.first_seen_at,
      first_seen_source=excluded.first_seen_source
      WHERE atlas_recency.first_seen_at IS NULL OR excluded.first_seen_at < atlas_recency.first_seen_at`,
    },
  );
}

export async function recordPublicationEvidence(db, rows, observedAt = new Date().toISOString()) {
  await recordTemporalEvidence(
    db,
    rows.map(([namespace, name, date, source, precision = "unknown"]) => [
      namespace,
      name,
      "publication",
      "registry-json",
      source.split("#")[0],
      date,
      precision,
      source,
    ]),
    observedAt,
  );
}
