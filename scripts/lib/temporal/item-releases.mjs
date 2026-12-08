import { isInputString } from "../input-guards.mjs";
import { evidenceDate } from "../recency-evidence.mjs";
import { parseTemporalMappings } from "./adapters.mjs";

const RELEASE_KEYS = ["releaseDate", "releasedAt", "released_at", "released"];

function sourcePointer(url, pointer) {
  const source = new URL(url);
  source.hash = pointer;

  return source.href;
}

function versionOf(item) {
  const versions = [item.version, item.meta?.version].filter((value) => value !== undefined);

  if (versions.some((value) => !isInputString(value) || !value.trim() || value.length > 128))
    return null;

  if (new Set(versions).size > 1) return null;

  return versions[0] ?? "";
}

function itemReleaseClaims(namespace, item, url, pointer, version, now) {
  const candidates = [];

  for (const [prefix, record] of [
    ["", item],
    ["/meta", item.meta],
  ]) {
    for (const key of RELEASE_KEYS) {
      if (record?.[key] !== undefined) candidates.push([record[key], pointer + prefix + "/" + key]);
    }
  }

  // Ballmac publishes dated entries for individual component versions.
  if (
    namespace === "@ballmac" &&
    url.origin === "https://ui.ballmac.com" &&
    version &&
    Array.isArray(item.meta?.changelog)
  ) {
    for (const [index, entry] of item.meta.changelog.entries()) {
      if (entry?.version === version)
        candidates.push([entry.date, pointer + "/meta/changelog/" + index + "/date"]);
    }
  }

  if (candidates.some(([value]) => !evidenceDate(value, now))) return [];

  return candidates.map(([value, field]) => [
    namespace,
    item.name.trim(),
    "release",
    "registry-json",
    namespace + "/" + item.name.trim() + "@" + (version || "unversioned"),
    evidenceDate(value, now),
    value.length === 10 ? "day" : "instant",
    sourcePointer(url, field),
    sourcePointer(url, pointer),
  ]);
}

function explicitVersionMapping(namespace, item, catalog, url, pointer, version) {
  if (!version || item.meta?.unreleasedChanges === true) return [];

  const base = {
    namespace,
    name: item.name.trim(),
    kind: "release",
    evidenceUrl: sourcePointer(url, pointer + "/meta"),
  };

  if (
    namespace === "@fancy-ui" &&
    url.origin === "https://fancy-ui.rama.app" &&
    ["fancy-ui-react", "fancy-ui-vue"].includes(item.meta?.package)
  ) {
    return [{ ...base, provider: "npm", package: item.meta.package, version }];
  }

  if (
    namespace === "@signoff-ui" &&
    url.origin === "https://signoff-ui.vercel.app" &&
    catalog.homepage === "https://github.com/dgesteves/signoff-ui" &&
    item.meta?.unreleasedChanges === false
  ) {
    return [
      {
        ...base,
        provider: "npm",
        repository: "dgesteves/signoff-ui",
        package: "signoff-ui",
        version,
      },
    ];
  }

  return [];
}

export function collectItemReleaseDeclarations(
  namespace,
  catalog,
  sourceUrl,
  allowedTypes,
  now = new Date().toISOString(),
) {
  const rows = [];
  const mappings = [];
  let url;

  try {
    url = new URL(sourceUrl);
  } catch {
    return { rows, mappings };
  }

  if (url.protocol !== "https:" || url.username || url.password) return { rows, mappings };
  const counts = new Map();

  for (const item of catalog.items) {
    if (!isInputString(item?.name)) continue;
    const name = item.name.trim();

    counts.set(name, (counts.get(name) ?? 0) + 1);
  }

  for (const [index, item] of catalog.items.entries()) {
    if (
      !allowedTypes.includes(item?.type) ||
      !isInputString(item.name) ||
      !item.name.trim() ||
      counts.get(item.name.trim()) !== 1
    )
      continue;
    const version = versionOf(item);

    if (version === null || item.meta?.unreleasedChanges === true) continue;
    const pointer = "/items/" + index;

    rows.push(...itemReleaseClaims(namespace, item, url, pointer, version, now));

    for (const mapping of explicitVersionMapping(namespace, item, catalog, url, pointer, version)) {
      try {
        mappings.push(...parseTemporalMappings([mapping]));
      } catch {
        /* Invalid version is not evidence. */
      }
    }
  }

  return { rows, mappings };
}
