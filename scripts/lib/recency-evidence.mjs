import { isInputString } from "./input-guards.mjs";

const PUBLICATION_KEYS = ["publishedAt", "datePublished", "published_at"];

export function evidenceDate(value, now = new Date().toISOString()) {
  if (
    !isInputString(value) ||
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)
  )
    return null;

  const day = value.slice(0, 10);
  const midnight = new Date(day + "T00:00:00Z");

  if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== day)
    return null;
  const date = new Date(value);

  if (!Number.isFinite(date.getTime()) || date.getTime() > Date.parse(now)) return null;

  return date.toISOString();
}

function publicationClaims(payload, sourceUrl, pointer = "", now = new Date().toISOString()) {
  let url;

  try {
    url = new URL(sourceUrl);
  } catch {
    return [];
  }

  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return [];
  const claims = [];

  for (const [prefix, record] of [
    ["", payload],
    ["/meta", payload?.meta],
  ]) {
    for (const key of PUBLICATION_KEYS) {
      if (record?.[key] === undefined) continue;
      const date = evidenceDate(record[key], now);

      if (!date) return [];
      claims.push({
        date,
        pointer: pointer + prefix + "/" + key,
        precision: record[key].length === 10 ? "day" : "instant",
      });
    }
  }

  return claims.map((claim) => {
    url.hash = claim.pointer;

    return { publishedAt: claim.date, source: url.toString(), precision: claim.precision };
  });
}

export function publicationEvidence(
  payload,
  sourceUrl,
  pointer = "",
  now = new Date().toISOString(),
) {
  const claims = publicationClaims(payload, sourceUrl, pointer, now);

  if (!claims.length || claims.some((claim) => claim.publishedAt !== claims[0].publishedAt))
    return null;

  return claims[0];
}

export function catalogPublicationRows(namespace, catalog, sourceUrl, allowedTypes, now) {
  const rows = [];
  const roots = publicationClaims(catalog, sourceUrl, "", now);

  for (const root of roots)
    rows.push([namespace, "", root.publishedAt, root.source, root.precision]);

  const counts = new Map();

  for (const item of catalog.items ?? []) {
    const name = isInputString(item?.name) ? item.name.trim() : "";

    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }

  for (const [index, item] of (catalog.items ?? []).entries()) {
    if (
      !allowedTypes.includes(item?.type) ||
      !isInputString(item.name) ||
      counts.get(item.name.trim()) !== 1
    )
      continue;
    const claims = publicationClaims(item, sourceUrl, "/items/" + index, now);

    for (const claim of claims)
      rows.push([namespace, item.name.trim(), claim.publishedAt, claim.source, claim.precision]);
  }

  return rows;
}

export function earliestPresence(rows) {
  const earliest = new Map();

  for (const row of rows) {
    const [namespace, name, date] = row;
    const key = JSON.stringify([namespace, name]);
    const previous = earliest.get(key);

    if (!previous || date < previous[2]) earliest.set(key, row);
  }

  return [...earliest.values()];
}

export function snapshotPresence(snapshot, source) {
  const rows = [];
  const registryAt = evidenceDate(snapshot.mirror?.meta?.synced_at);

  const catalogAt = evidenceDate(
    snapshot.catalog?.meta?.synced_at ?? snapshot.catalog?.meta?.generated_at,
  );

  if (!registryAt || !catalogAt)
    throw Error("Historical snapshot requires explicit observation timestamps");

  for (const record of snapshot.mirror.registries) {
    if (record.official?.name) rows.push([record.official.name, "", registryAt, source]);
  }

  for (const [namespace, items] of Object.entries(snapshot.catalog.registries)) {
    for (const item of items) {
      if (item.name) rows.push([namespace, item.name, catalogAt, source]);
    }
  }

  return rows;
}
