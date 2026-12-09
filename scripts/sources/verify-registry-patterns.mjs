import { isInputCallable, isInputString } from "../lib/input-guards.mjs";
import { openAtlasCoreDatabase } from "../lib/storage/atlas-storage.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { catalogFingerprint } from "../lib/discovery/registry-discovery.mjs";
import { putDocument, readAtlasState, readDocument } from "../lib/storage/atlas-storage.mjs";

const PATTERN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const identity = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[-_/]+/g, " ")
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const validSlug = (value) =>
  isInputString(value) && value.split("/").every((part) => /^[a-z0-9][a-z0-9._-]*$/i.test(part));

function publicHome(raw) {
  try {
    const u = new URL(raw);

    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.port ||
      isIP(u.hostname) ||
      !u.hostname.includes(".") ||
      /(^localhost$|\.local$|\.internal$|\.localhost$)/.test(u.hostname)
    )
      return null;

    return u;
  } catch {
    return null;
  }
}

export function safePage(raw, root) {
  const home = publicHome(root),
    page = publicHome(raw);

  if (
    !home ||
    !page ||
    page.origin !== home.origin ||
    page.hash ||
    /%2f|%5c|%00/i.test(page.pathname) ||
    /\.(?:json|js|css|svg|png|jpe?g|webp|pdf|woff2?|map)\/?$/i.test(page.pathname) ||
    page.pathname.replace(/\/+$/, "") === home.pathname.replace(/\/+$/, "")
  )
    return null;

  return page.href;
}

export function resolvePattern(pattern, slug, homepage) {
  if (
    !validSlug(slug) ||
    !isInputString(pattern.slugPrefix) ||
    !slug.startsWith(pattern.slugPrefix) ||
    !isInputString(pattern.urlTemplate) ||
    !/^(?:[^{}])*(?:\{slug\}|\{leaf\})(?:[^{}])*$/.test(pattern.urlTemplate)
  )
    return null;
  const remainder = slug.slice(pattern.slugPrefix.length);

  if (!validSlug(remainder)) return null;
  const encoded = remainder.split("/").map(encodeURIComponent).join("/");

  return safePage(pattern.urlTemplate.replace(/\{slug\}|\{leaf\}/, encoded), homepage);
}

export async function initializePatternDatabase(db) {
  const result = await db
    .prepare(
      "SELECT 1 AS ok FROM information_schema.tables WHERE table_schema='atlas' AND table_name='route_patterns'",
    )
    .get();

  if (!result) throw Error("PostgreSQL Atlas schema is missing route_patterns");
}

export async function importRegistryPatterns(
  db,
  { inventory, catalog, curated = {}, raw, now: _now = new Date().toISOString() },
) {
  if (
    inventory?.schema !== "registry-atlas-traversal-inventory/v1" ||
    !Array.isArray(raw) ||
    !catalog?.registries
  )
    throw Error("Invalid traversal inventory");
  await initializePatternDatabase(db);
  const getSource = db.prepare("SELECT homepage,fingerprint FROM sources WHERE namespace=?");

  const sourceSql = db.prepare(`INSERT INTO sources(namespace,homepage,fingerprint) VALUES(?,?,?)
    ON CONFLICT(namespace) DO UPDATE SET homepage=excluded.homepage,fingerprint=excluded.fingerprint`);

  const patternSql = db.prepare(`INSERT INTO route_patterns(namespace,template,prefix,source)
    VALUES(?,?,?,?) ON CONFLICT(namespace,template,prefix) DO UPDATE SET source=excluded.source`);

  const patternId = db.prepare(
    "SELECT id FROM route_patterns WHERE namespace=? AND template=? AND prefix=?",
  );

  const exampleSql = db.prepare(
    "INSERT OR IGNORE INTO examples(pattern_id,slug,url) VALUES(?,?,?)",
  );

  const rowSql = db.prepare("INSERT OR IGNORE INTO item_routes(namespace,slug) VALUES(?,?)");

  const sitemapInsert = db.prepare(
    "INSERT OR IGNORE INTO sitemap_links(namespace,slug,url,observed_at) VALUES(?,?,?,?)",
  );

  const sitemapClear = db.prepare("DELETE FROM sitemap_links WHERE namespace=?");
  await db.exec("BEGIN IMMEDIATE");
  let count = 0;
  const changed = new Set();

  if (isInputString(inventory.generatedAt))
    await db
      .prepare(
        "INSERT INTO metadata(key,value) VALUES('sourceSnapshotAt',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(inventory.generatedAt);

  try {
    for (const reg of raw) {
      const names = [
        ...new Set(
          [
            ...(catalog.registries[reg.name] ?? []).map((x) => x.name),
            ...(curated[reg.name] ?? []).map((x) => x.slug),
          ].filter(validSlug),
        ),
      ].sort();

      const fingerprint = catalogFingerprint(reg, names);
      const prior = await getSource.get(reg.name);

      if (!prior || prior.homepage !== reg.homepage || prior.fingerprint !== fingerprint)
        changed.add(reg.name);

      if (prior && (prior.homepage !== reg.homepage || prior.fingerprint !== fingerprint)) {
        await db.prepare("DELETE FROM item_routes WHERE namespace=?").run(reg.name);
        await db.prepare("DELETE FROM route_patterns WHERE namespace=?").run(reg.name);
      }

      await sourceSql.run(reg.name, reg.homepage, fingerprint);

      for (const slug of names) await rowSql.run(reg.name, slug);

      if (!publicHome(reg.homepage)) {
        count++;
        continue;
      }

      const observed = inventory.registries.find(
        (r) =>
          r.namespace === reg.name &&
          r.homepage === reg.homepage &&
          (!r.catalogFingerprint || r.catalogFingerprint === fingerprint),
      );

      await sitemapClear.run(reg.name);
      const recordedAt = Date.parse(observed?.sitemapSurveyedAt ?? "");

      if (Number.isFinite(recordedAt))
        for (const item of observed?.sitemapPages ?? []) {
          if (!names.includes(item.slug)) continue;
          const url = safePage(item.url, reg.homepage);

          if (url) await sitemapInsert.run(reg.name, item.slug, url, observed.sitemapSurveyedAt);
        }

      const seen = new Set();

      for (const [source, patterns] of [
        ["browser-observed", observed?.patterns ?? []],
        ["official-sitemap", observed?.sitemapPatterns ?? []],
      ])
        for (const pattern of patterns) {
          const key = JSON.stringify([pattern.urlTemplate, pattern.slugPrefix]);

          if (
            seen.has(key) ||
            !resolvePattern(pattern, pattern.slugPrefix + "pattern-test", reg.homepage)
          )
            continue;
          seen.add(key);
          await patternSql.run(reg.name, pattern.urlTemplate, pattern.slugPrefix, source);
          const id = (await patternId.get(reg.name, pattern.urlTemplate, pattern.slugPrefix)).id;
          const next = new Map();

          for (const item of [...(pattern.examples ?? []), ...(observed?.sitemapPages ?? [])]) {
            if (!names.includes(item.slug)) continue;
            const url = resolvePattern(pattern, item.slug, reg.homepage);

            if (url && url === safePage(item.url, reg.homepage))
              next.set(item.slug + "\\0" + url, { slug: item.slug, url });
          }

          const previous = await db
            .prepare("SELECT slug,url FROM examples WHERE pattern_id=?")
            .all(id);

          const before = previous.map((item) => item.slug + "\\0" + item.url).sort();
          const after = [...next.keys()].sort();

          if (JSON.stringify(before) !== JSON.stringify(after)) {
            changed.add(reg.name);
            await db
              .prepare(
                "UPDATE route_patterns SET status='unverified',checked_at=NULL,failure=NULL WHERE id=?",
              )
              .run(id);
            await db.prepare("DELETE FROM examples WHERE pattern_id=?").run(id);
          }

          for (const item of next.values()) await exampleSql.run(id, item.slug, item.url);
        }

      // Old patterns are removed when the inventory no longer describes them.
      for (const previous of await db
        .prepare("SELECT id,template,prefix FROM route_patterns WHERE namespace=?")
        .all(reg.name))
        if (!seen.has(JSON.stringify([previous.template, previous.prefix]))) {
          changed.add(reg.name);
          await db.prepare("DELETE FROM route_patterns WHERE id=?").run(previous.id);
        }

      count++;
    }

    await db.exec("COMMIT");
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }

  for (const namespace of changed) await resolveInferredRoutes(db, namespace);

  return {
    registries: count,
    patterns: (await db.prepare("SELECT COUNT(*) AS n FROM route_patterns").get()).n,
    examples: (await db.prepare("SELECT COUNT(*) AS n FROM examples").get()).n,
  };
}

/** Reconcile official identities after sync without re-importing the retired traversal JSON. */
export async function reconcileRegistryCatalog(db, { raw, catalog, curated = {} }) {
  if (!Array.isArray(raw) || !catalog?.registries) throw Error("Invalid current registry catalog");
  await initializePatternDatabase(db);
  const saved = db.prepare("SELECT namespace,homepage,fingerprint FROM sources WHERE namespace=?");

  const upsert = db.prepare(`INSERT INTO sources(namespace,homepage,fingerprint) VALUES(?,?,?)
    ON CONFLICT(namespace) DO UPDATE SET homepage=excluded.homepage,
      fingerprint=excluded.fingerprint`);

  const insert = db.prepare("INSERT OR IGNORE INTO item_routes(namespace,slug) VALUES(?,?)");
  const remove = db.prepare("DELETE FROM item_routes WHERE namespace=? AND slug=?");

  let registries = 0,
    added = 0,
    removed = 0,
    changedHomepages = 0;

  const affected = new Set();
  await db.exec("BEGIN IMMEDIATE");

  try {
    for (const reg of raw) {
      const name = reg.name;

      if (!isInputString(name) || !isInputString(reg.homepage)) continue;

      const names = [
        ...new Set(
          [
            ...(catalog.registries[name] ?? []).map((x) => x.name),
            ...(curated[name] ?? []).map((x) => x.slug),
          ].filter(validSlug),
        ),
      ].sort();

      const expected = new Set(names);
      const fingerprint = catalogFingerprint(reg, names);
      const prior = await saved.get(name);

      if (prior && prior.homepage !== reg.homepage) {
        await db.prepare("DELETE FROM item_routes WHERE namespace=?").run(name);
        await db.prepare("DELETE FROM route_patterns WHERE namespace=?").run(name);
        await db.prepare("DELETE FROM sitemap_links WHERE namespace=?").run(name);
        changedHomepages++;
        affected.add(name);
      }

      await upsert.run(name, reg.homepage, fingerprint);
      const existing = await db.prepare("SELECT slug FROM item_routes WHERE namespace=?").all(name);

      for (const row of existing) {
        if (expected.has(row.slug)) continue;
        await remove.run(name, row.slug);
        removed++;
        affected.add(name);
      }

      for (const slug of names) {
        if ((await insert.run(name, slug)).changes) {
          added++;
          affected.add(name);
        }
      }

      registries++;
    }

    await db.exec("COMMIT");
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }

  for (const namespace of affected) await resolveInferredRoutes(db, namespace);

  return { registries, added, removed, changedHomepages };
}

export async function mergeDiscoveredPatterns(
  db,
  { namespace, homepage, patterns, source = "browser-observed" } = {},
) {
  await initializePatternDatabase(db);

  if (!isInputString(namespace) || !isInputString(homepage) || !Array.isArray(patterns))
    throw Error("Invalid discovered pattern input");
  const saved = await db.prepare("SELECT homepage FROM sources WHERE namespace=?").get(namespace);

  if (!saved || saved.homepage !== homepage)
    throw Error("Discovery source does not match current registry homepage");

  const insertPattern = db.prepare(`INSERT INTO route_patterns(namespace,template,prefix,source)
    VALUES(?,?,?,?) ON CONFLICT(namespace,template,prefix) DO UPDATE SET source=excluded.source`);

  const getPattern = db.prepare(
    "SELECT id,status FROM route_patterns WHERE namespace=? AND template=? AND prefix=?",
  );

  const hasSlug = db.prepare("SELECT 1 FROM item_routes WHERE namespace=? AND slug=?");

  const insertExample = db.prepare(
    "INSERT OR IGNORE INTO examples(pattern_id,slug,url) VALUES(?,?,?)",
  );

  const reset = db.prepare(
    "UPDATE route_patterns SET status='unverified',checked_at=NULL,failure=NULL WHERE id=? AND status<>'verified'",
  );

  let accepted = 0,
    newPatterns = 0,
    newExamples = 0;

  await db.exec("BEGIN IMMEDIATE");

  try {
    for (const pattern of patterns) {
      if (
        !pattern ||
        !isInputString(pattern.urlTemplate) ||
        !isInputString(pattern.slugPrefix) ||
        !Array.isArray(pattern.examples) ||
        !pattern.examples.length
      )
        continue;
      const usable = [];

      for (const example of pattern.examples) {
        if (
          !example ||
          !isInputString(example.slug) ||
          !isInputString(example.url) ||
          !(await hasSlug.get(namespace, example.slug))
        )
          continue;

        const expected = resolvePattern(
          { urlTemplate: pattern.urlTemplate, slugPrefix: pattern.slugPrefix },
          example.slug,
          homepage,
        );

        if (expected && expected === safePage(example.url, homepage)) usable.push(example);
      }

      if (!usable.length) continue;
      const before = await getPattern.get(namespace, pattern.urlTemplate, pattern.slugPrefix);
      await insertPattern.run(namespace, pattern.urlTemplate, pattern.slugPrefix, source);
      const row = await getPattern.get(namespace, pattern.urlTemplate, pattern.slugPrefix);

      if (!before) newPatterns++;
      let added = 0;

      for (const example of usable) {
        const result = await insertExample.run(row.id, example.slug, example.url);
        added += Number(result.changes || 0);
      }

      if (added) await reset.run(row.id);
      newExamples += added;
      accepted++;
    }

    await db.exec("COMMIT");
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }

  await resolveInferredRoutes(db, namespace);

  return { accepted, newPatterns, newExamples };
}

export async function checkPatternExample(fetchPage, url, slug) {
  try {
    const response = await fetchPage(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(9000),
      headers: { "user-agent": "RegistryAtlas-pattern-verifier/1.0" },
    });

    if (response.status !== 200) return { status: "failed", reason: "http-" + response.status };

    if (response.redirected || (response.url && response.url !== url))
      return { status: "failed", reason: "redirected" };

    if (!response.headers.get("content-type")?.toLowerCase().includes("text/html"))
      return { status: "failed", reason: "not-html" };

    if (Number(response.headers.get("content-length") ?? 0) > 1024 * 1024)
      return { status: "failed", reason: "too-large" };

    const html = (await response.text())
      .slice(0, 1024 * 1024)
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

    const h1 = identity(
      (/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? "").replace(/<[^>]+>/g, " "),
    );

    const title = identity(
      (/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/<[^>]+>/g, " "),
    );

    const wanted = identity(slug.split("/").at(-1));

    if (h1 !== wanted && title !== wanted && !title.startsWith(wanted + " "))
      return { status: "failed", reason: "identity-mismatch" };

    return { status: "verified", reason: null };
  } catch (error) {
    return { status: "failed", reason: "network-" + String(error.message).slice(0, 75) };
  }
}

export async function resolveInferredRoutes(db, namespace) {
  const patterns = await db
    .prepare(
      "SELECT id,template,prefix FROM route_patterns WHERE namespace=? AND status='verified'",
    )
    .all(namespace);

  const examples = await db
    .prepare(`SELECT e.pattern_id,e.slug,e.url FROM examples e
    JOIN route_patterns p ON p.id=e.pattern_id WHERE p.namespace=? AND p.status='verified'`)
    .all(namespace);

  const root = (await db.prepare("SELECT homepage FROM sources WHERE namespace=?").get(namespace))
    .homepage;

  const update = db.prepare(
    "UPDATE item_routes SET source_url=?,status=?,pattern_id=? WHERE namespace=? AND slug=?",
  );

  await db.exec("BEGIN IMMEDIATE");

  try {
    for (const { slug } of await db
      .prepare("SELECT slug FROM item_routes WHERE namespace=?")
      .all(namespace)) {
      const direct = examples.filter((e) => e.slug === slug);

      if (direct.length && new Set(direct.map((e) => e.url)).size === 1) {
        await update.run(direct[0].url, "pattern-observed", direct[0].pattern_id, namespace, slug);
        continue;
      }

      const possible = patterns
        .map((p) => ({
          ...p,
          url: resolvePattern(
            {
              urlTemplate: p.template,
              slugPrefix: p.prefix,
            },
            slug,
            root,
          ),
        }))
        .filter((p) => p.url);

      if (possible.length === 1)
        await update.run(possible[0].url, "pattern-inferred", possible[0].id, namespace, slug);
      else await update.run(null, "unverified", null, namespace, slug);
    }

    await db.exec("COMMIT");
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}

export function retryEligibleFailure(reason) {
  return (
    reason === "identity-mismatch" ||
    String(reason ?? "").startsWith("network-") ||
    String(reason ?? "").startsWith("browser-error-") ||
    /^http-(?:408|429|5\d\d)$/.test(reason ?? "")
  );
}

export async function verifyRegistryPatterns(
  db,
  {
    registry,
    samples = 2,
    fetchPage = fetch,
    checkedAt = new Date().toISOString(),
    browserPage = null,
    repairFailed = false,
    maxAttempts = 3,
  } = {},
) {
  if (!Number.isSafeInteger(samples) || samples < 1 || samples > 12)
    throw Error("Invalid sample count");

  const registries = registry
    ? await db.prepare("SELECT namespace FROM sources WHERE namespace=?").all(registry)
    : await db.prepare("SELECT namespace FROM sources ORDER BY namespace").all();

  if (registry && !registries.length) throw Error("Unknown registry " + registry);
  const list = db.prepare("SELECT * FROM route_patterns WHERE namespace=? ORDER BY id");
  const examples = db.prepare("SELECT slug,url FROM examples WHERE pattern_id=? ORDER BY slug");

  const log = db.prepare(
    "INSERT INTO pattern_checks(pattern_id,slug,url,status,reason,checked_at) VALUES(?,?,?,?,?,?)",
  );

  const save = db.prepare("UPDATE route_patterns SET status=?,checked_at=?,failure=? WHERE id=?");

  let checkedPatterns = 0,
    verifiedPatterns = 0,
    failedPatterns = 0,
    missingSamples = 0;

  for (const { namespace } of registries) {
    for (const p of await list.all(namespace)) {
      if (
        repairFailed &&
        p.status === "failed" &&
        (!retryEligibleFailure(p.failure) ||
          (
            await db
              .prepare(
                "SELECT COUNT(*) AS n FROM pattern_checks WHERE pattern_id=? AND status='failed'",
              )
              .get(p.id)
          ).n >= maxAttempts)
      )
        continue;

      if (
        p.status === "verified" &&
        p.checked_at &&
        Date.parse(checkedAt) >= Date.parse(p.checked_at) &&
        Date.parse(checkedAt) - Date.parse(p.checked_at) < PATTERN_MAX_AGE_MS
      )
        continue;
      const all = await examples.all(p.id);

      if (all.length < samples) {
        missingSamples++;
        await save.run("unverified", checkedAt, "insufficient-examples", p.id);
        continue;
      }

      // Spread representative tests across the known route family instead of crawling every item.
      const chosen =
        samples === 1
          ? [all[0]]
          : Array.from(
              { length: samples },
              (_, i) => all[Math.floor((i * (all.length - 1)) / (samples - 1))],
            );

      checkedPatterns++;
      let reason = null;

      for (const item of chosen) {
        let response = await checkPatternExample(
          fetchPage,
          item.url,
          item.slug.slice(p.prefix.length),
        );

        if (response.reason === "identity-mismatch" && isInputCallable(browserPage)) {
          const root = (
            await db.prepare("SELECT homepage FROM sources WHERE namespace=?").get(namespace)
          ).homepage;

          const observed = await browserPage(
            item.url,
            item.slug.slice(p.prefix.length),
            root,
          ).catch((error) => ({
            status: "failed",
            reason: "browser-error-" + String(error.message).slice(0, 75),
          }));

          if (
            observed?.status === "verified" &&
            observed.observedUrl === item.url &&
            identity(observed.observedIdentity) === identity(item.slug.slice(p.prefix.length))
          )
            response = { status: "verified", reason: null };
          else
            response = {
              status: "failed",
              reason: observed?.reason ?? "browser-identity-mismatch",
            };
        }

        await log.run(p.id, item.slug, item.url, response.status, response.reason, checkedAt);

        if (response.status !== "verified") {
          reason = response.reason;
          break;
        }
      }

      await save.run(reason ? "failed" : "verified", checkedAt, reason, p.id);

      if (reason) failedPatterns++;
      else verifiedPatterns++;
    }

    await resolveInferredRoutes(db, namespace);
  }

  return { checkedPatterns, verifiedPatterns, failedPatterns, missingSamples };
}

export async function exportPatternCoverage(db, raw = []) {
  const sources = await db
    .prepare(`SELECT s.namespace,s.homepage,
    (SELECT COUNT(*) FROM route_patterns p WHERE p.namespace=s.namespace AND p.status='verified') AS verifiedPatterns,
    (SELECT COUNT(*) FROM route_patterns p WHERE p.namespace=s.namespace) AS patternCount,
    (SELECT COUNT(*) FROM item_routes i WHERE i.namespace=s.namespace AND i.status='unverified') AS unverifiedItems,
    (SELECT COUNT(*) FROM item_routes i WHERE i.namespace=s.namespace) AS itemCount
    FROM sources s ORDER BY s.namespace`)
    .all();

  const withReasons = sources.map((source) =>
    !publicHome(source.homepage) ? { ...source, reason: "non-public-https-homepage" } : source,
  );

  const covered = new Set(sources.map((source) => source.namespace));

  const excluded = raw
    .filter((source) => !covered.has(source.name))
    .map((source) => ({
      namespace: source.name,
      homepage: source.homepage,
      verifiedPatterns: 0,
      patternCount: 0,
      unverifiedItems: null,
      itemCount: null,
      reason: "non-public-https-homepage",
    }));

  return {
    schema: "registry-atlas-pattern-coverage/v1",
    registries: sources.length + excluded.length,
    totals: Object.fromEntries(
      (await db.prepare("SELECT status,COUNT(*) AS n FROM item_routes GROUP BY status").all()).map(
        (r) => [r.status, r.n],
      ),
    ),
    unverifiedRegistries: [
      ...withReasons.filter((r) => r.unverifiedItems > 0 || r.reason),
      ...excluded,
    ],
  };
}

export async function exportPatternLinkSnapshot(db) {
  const fingerprints = Object.fromEntries(
    (await db.prepare("SELECT namespace,fingerprint FROM sources ORDER BY namespace").all()).map(
      (row) => [row.namespace, row.fingerprint],
    ),
  );

  return {
    schema: "registry-atlas-pattern-links/v1",
    sourceSnapshotAt:
      (await db.prepare("SELECT value FROM metadata WHERE key='sourceSnapshotAt'").get())?.value ??
      null,
    fingerprints,
    sitemapFingerprints: (await readDocument(db, "official-sitemap-fingerprints")) ?? {},
    sitemapLinks: await db
      .prepare(
        "SELECT namespace,slug,url,observed_at AS observedAt FROM sitemap_links ORDER BY namespace,slug,url",
      )
      .all(),
    links: await db
      .prepare(`SELECT i.namespace,i.slug,i.source_url,i.status,p.checked_at AS checkedAt
      FROM item_routes i JOIN route_patterns p ON p.id=i.pattern_id AND p.status='verified'
      WHERE i.source_url IS NOT NULL AND p.checked_at IS NOT NULL
      ORDER BY i.namespace,i.slug`)
      .all(),
    verifiedPages: (await db
      .prepare(
        "SELECT 1 FROM information_schema.tables WHERE table_schema='atlas' AND table_name='component_url_checks'",
      )
      .get())
      ? await db
          .prepare(`SELECT namespace,slug,url,checked_at AS checkedAt FROM component_url_checks
        WHERE status='verified' AND url IS NOT NULL ORDER BY namespace,slug`)
          .all()
      : [],
    missingPages: (await db
      .prepare(
        "SELECT 1 FROM information_schema.tables WHERE table_schema='atlas' AND table_name='component_url_checks'",
      )
      .get())
      ? await db
          .prepare(`SELECT namespace,slug,url FROM component_url_checks
        WHERE status='missing' AND url IS NOT NULL ORDER BY namespace,slug`)
          .all()
      : [],
  };
}

export async function pendingRegistryNames(
  db,
  minExamples = 2,
  max = 5,
  now = new Date().toISOString(),
  { retryFailed = false, maxAttempts = 3 } = {},
) {
  if (
    !Number.isSafeInteger(minExamples) ||
    minExamples < 1 ||
    minExamples > 12 ||
    !Number.isSafeInteger(max) ||
    max < 1 ||
    max > 408 ||
    !Number.isSafeInteger(maxAttempts) ||
    maxAttempts < 1 ||
    maxAttempts > 20
  )
    throw Error("Invalid batch limits");
  const at = Date.parse(now);

  if (!Number.isFinite(at)) throw Error("Invalid verification time");
  const olderThan = new Date(at - PATTERN_MAX_AGE_MS).toISOString();

  return (
    await db
      .prepare(`SELECT p.namespace FROM route_patterns p
    WHERE (p.status='unverified'
      OR (p.status='verified' AND (p.checked_at IS NULL OR p.checked_at<=?))
      OR (?=1 AND p.status='failed'
        AND (p.failure='identity-mismatch' OR p.failure LIKE 'network-%'
           OR p.failure LIKE 'browser-error-%' OR p.failure='http-408'
           OR p.failure='http-429' OR p.failure ~ '^http-5[0-9][0-9]$')
        AND (SELECT COUNT(*) FROM pattern_checks c WHERE c.pattern_id=p.id
           AND c.status='failed')<?))
      AND (SELECT COUNT(*) FROM examples e WHERE e.pattern_id=p.id)>=?
    GROUP BY p.namespace ORDER BY p.namespace LIMIT ?`)
      .all(olderThan, retryFailed ? 1 : 0, maxAttempts, minExamples, max)
  ).map((x) => x.namespace);
}

export async function exportPatternRepairQueue(db, { maxAttempts = 3 } = {}) {
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20)
    throw Error("Invalid repair attempt limit");

  const patterns = await Promise.all(
    (
      await db
        .prepare(`
    SELECT p.id,p.namespace,s.homepage,p.template,p.prefix,p.status,p.failure,
      (SELECT COUNT(*) FROM examples e WHERE e.pattern_id=p.id) AS examples,
      (SELECT COUNT(*) FROM pattern_checks c WHERE c.pattern_id=p.id
        AND c.status='failed') AS attempts
    FROM route_patterns p JOIN sources s ON s.namespace=p.namespace
      WHERE p.status<>'verified'
    ORDER BY p.namespace,p.id`)
        .all()
    ).map(async (row) => {
      const strategy =
        row.examples < 2
          ? "discover-more-examples"
          : row.failure === "identity-mismatch"
            ? "browser-rendered-identity"
            : row.failure === "browser-url-mismatch" || row.failure === "browser-identity-mismatch"
              ? "rediscover-route-family"
              : row.failure?.startsWith("network-") ||
                  /^http-(?:408|429|5\d\d)$/.test(row.failure ?? "")
                ? "retry-transient"
                : /^http-3\d\d$/.test(row.failure ?? "")
                  ? "inspect-redirect"
                  : row.failure?.startsWith("http-")
                    ? "check-removed-or-moved"
                    : "verify-representative-pages";

      const examples = await db
        .prepare("SELECT slug,url FROM examples WHERE pattern_id=? ORDER BY slug LIMIT 3")
        .all(row.id);

      return { ...row, examples, strategy, exhausted: row.attempts >= maxAttempts };
    }),
  );

  const counts = {};

  for (const row of patterns) counts[row.strategy] = (counts[row.strategy] ?? 0) + 1;

  return {
    schema: "registry-atlas-pattern-repair-queue/v1",
    maxAttempts,
    totals: { patterns: patterns.length, ...counts },
    patterns,
  };
}

export function managedBrowserPatternProof({ profile, server, tab, exec = execFileSync }) {
  if (!profile || !server || !tab) throw Error("Browser proof requires profile, server and tab");

  const status = JSON.parse(
    exec("pinchtab-profile-manager", [profile, "status", "--json"], {
      encoding: "utf8",
      timeout: 12000,
    }),
  );

  if (
    !status.ok ||
    !status.data?.instances?.some((i) => i.status === "running" && i.url === server)
  )
    throw Error("Source browser does not belong to the requested managed profile");
  const allowed = status.data.settings?.allowedDomains ?? [];

  const call = (...args) =>
    JSON.parse(
      exec("pinchtab", ["--server", server, ...args, "--tab", tab, "--json"], {
        encoding: "utf8",
        timeout: 30000,
        maxBuffer: 8 * 1024 * 1024,
      }),
    );

  return async (url, slug, home, expectedTitle = null) => {
    if (!safePage(url, home)) return { status: "failed", reason: "unsafe-browser-url" };
    const hostname = new URL(url).hostname;

    if (
      !allowed.some(
        (domain) =>
          domain === "*" ||
          domain === hostname ||
          (domain.startsWith("*.") && hostname.endsWith(domain.slice(1))),
      )
    )
      return { status: "failed", reason: "source-domain-not-allowed" };

    try {
      call("nav", url);
      let snap = call("snap");
      let final = call("url").url;

      if (final !== url || snap.url !== url)
        return { status: "failed", reason: "browser-url-mismatch" };

      let headings = (snap.nodes ?? [])
        .filter((n) => n.role === "heading")
        .map((n) => identity(n.name));

      const wanted = [slug.split("/").at(-1), expectedTitle].flatMap((value) => {
        const name = identity(value);

        return name ? [name] : [];
      });

      if (!headings.some((heading) => wanted.includes(heading))) {
        // A bounded retry allows common client-rendered docs to hydrate.
        try {
          call(
            "wait",
            "--fn",
            "document.querySelector('h1')?.innerText?.trim().length > 0",
            "--timeout",
            "4000",
          );
        } catch {}

        snap = call("snap");
        final = call("url").url;
        headings = (snap.nodes ?? [])
          .filter((n) => n.role === "heading")
          .map((n) => identity(n.name));
      }

      if (final !== url || snap.url !== url)
        return { status: "failed", reason: "browser-url-mismatch" };
      const observedHeading = headings.find((heading) => wanted.includes(heading));

      if (!observedHeading) return { status: "failed", reason: "browser-identity-mismatch" };

      return {
        status: "verified",
        reason: null,
        observedUrl: final,
        observedIdentity: slug,
        observedHeading,
      };
    } catch (error) {
      return { status: "failed", reason: "browser-error-" + String(error.message).slice(0, 75) };
    }
  };
}

async function main(args) {
  if (args.includes("--help")) {
    console.log(
      "Usage: [--db FILE] [--verify-only | --report-only | --import-only --inventory FILE] [--registry NAME] [--samples 2] [--max-registries 5] [--passes 1] [--delay-ms 1200] [--repair-failed --profile NAME --browser-server URL --browser-tab ID --max-attempts 3] [--report FILE] [--repair-report FILE] [--links FILE]",
    );

    return;
  }

  const get = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
  const verifyOnly = args.includes("--verify-only");
  const reportOnly = args.includes("--report-only");

  if (
    (!verifyOnly && !reportOnly && !get("--inventory")) ||
    ((verifyOnly || reportOnly) && args.includes("--import-only"))
  )
    throw Error("Missing or conflicting arguments");

  const max = Number(get("--max-registries") ?? 5),
    samples = Number(get("--samples") ?? 2);

  const passes = Number(get("--passes") ?? 1);
  const delayMs = Number(get("--delay-ms") ?? 1200);
  const maxAttempts = Number(get("--max-attempts") ?? 3);
  const repairFailed = args.includes("--repair-failed");

  if (repairFailed && (!get("--profile") || !get("--browser-server") || !get("--browser-tab")))
    throw Error(
      "Repairing failed patterns requires an authorized managed browser profile/server/tab",
    );

  if (
    !Number.isSafeInteger(max) ||
    max < 1 ||
    max > 408 ||
    !Number.isSafeInteger(passes) ||
    passes < 1 ||
    passes > 408 ||
    !Number.isSafeInteger(delayMs) ||
    delayMs < 0 ||
    delayMs > 60000
  )
    throw Error("Invalid batch, pass, or delay limit");

  if (get("--db")) throw Error("--db is obsolete; use PostgreSQL DATABASE_URL");
  const db = openAtlasCoreDatabase();

  try {
    const state = await readAtlasState(db);

    const inventory = get("--inventory")
      ? JSON.parse(await readFile(get("--inventory"), "utf8"))
      : null;

    if (
      verifyOnly &&
      !(await db
        .prepare(
          "SELECT table_name AS name FROM information_schema.tables WHERE table_schema='atlas' AND table_name='sources'",
        )
        .get())
    )
      throw Error(
        "Pattern database not initialized; first run --import-only with the source inventory",
      );
    await initializePatternDatabase(db);

    const inputs = inventory
      ? { inventory, catalog: state.catalog, raw: state.rawRegistries, curated: state.curated }
      : null;

    const imported = inputs
      ? await importRegistryPatterns(db, inputs)
      : {
          registries: (await db.prepare("SELECT COUNT(*) AS n FROM sources").get()).n,
          patterns: (await db.prepare("SELECT COUNT(*) AS n FROM route_patterns").get()).n,
          examples: (await db.prepare("SELECT COUNT(*) AS n FROM examples").get()).n,
        };

    const browserPage = repairFailed
      ? managedBrowserPatternProof({
          profile: get("--profile"),
          server: get("--browser-server"),
          tab: get("--browser-tab"),
        })
      : null;

    const checked = [];
    const noOp = args.includes("--import-only") || reportOnly;

    for (let pass = 0; pass < (noOp ? 0 : passes); pass++) {
      const chosen = get("--registry")
        ? pass === 0
          ? [get("--registry")]
          : []
        : await pendingRegistryNames(db, samples, max, new Date().toISOString(), {
            retryFailed: repairFailed,
            maxAttempts,
          });

      if (chosen.length === 0) break;

      for (const registry of chosen) {
        checked.push({
          namespace: registry,
          pass: pass + 1,
          ...(await verifyRegistryPatterns(db, {
            registry,
            samples,
            browserPage,
            repairFailed,
            maxAttempts,
          })),
        });

        if (delayMs) await new Promise((done) => setTimeout(done, delayMs));
      }
    }

    const coverage = await exportPatternCoverage(db, state.rawRegistries);
    const repairQueue = await exportPatternRepairQueue(db, { maxAttempts });
    const links = await exportPatternLinkSnapshot(db);
    await putDocument(db, "registry-pattern-coverage", "verification-report", coverage);
    await putDocument(db, "registry-pattern-repair-queue", "verification-report", repairQueue);
    await putDocument(db, "registry-pattern-links", "verification-report", links);

    if (get("--report")) await writeFile(get("--report"), JSON.stringify(coverage, null, 2) + "\n");

    if (get("--repair-report"))
      await writeFile(get("--repair-report"), JSON.stringify(repairQueue, null, 2) + "\n");

    if (get("--links")) await writeFile(get("--links"), JSON.stringify(links) + "\n");
    console.log(
      JSON.stringify(
        {
          imported,
          checked,
          coverage: {
            registries: coverage.registries,
            unverifiedRegistries: coverage.unverifiedRegistries.length,
            totals: coverage.totals,
          },
        },
        null,
        2,
      ),
    );
  } finally {
    await db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
