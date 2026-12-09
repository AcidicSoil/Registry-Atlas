import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { basename } from "node:path";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { gunzipSync } from "node:zlib";
import { openAtlasCoreDatabase, transaction, one } from "../lib/storage/atlas-postgres.mjs";
import { backfillPresence, migrateRecency } from "../lib/atlas-recency.mjs";
import { earliestPresence, snapshotPresence, evidenceDate } from "../lib/recency-evidence.mjs";

async function sha256(path) {
  const hash = createHash("sha256");

  for await (const chunk of createReadStream(path)) hash.update(chunk);

  return hash.digest("hex");
}

function captureDate(path) {
  const match = /^registry-atlas-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.dump$/.exec(
    basename(path),
  );

  if (!match) throw Error("Expected a timestamped Registry Atlas backup: " + basename(path));
  const [, year, month, day, hour, minute, second] = match;

  const date = evidenceDate(
    year + "-" + month + "-" + day + "T" + hour + ":" + minute + ":" + second + "Z",
  );

  if (!date) throw Error("Invalid archive capture date");

  return date;
}

async function dumpPresence(path, date, source) {
  const child = spawn(
    "docker",
    [
      "exec",
      "-i",
      "registry-atlas-local-database-1",
      "pg_restore",
      "-a",
      "-f",
      "-",
      "-t",
      "atlas_raw_registries",
      "-t",
      "atlas_catalog_items",
    ],
    { stdio: ["pipe", "pipe", "inherit"] },
  );

  const finished = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0 ? resolve() : reject(Error("pg_restore failed: " + code)),
    );
  });

  const input = createReadStream(path);
  input.on("error", (error) => child.stdin.destroy(error));
  child.stdin.on("error", () => input.destroy());
  input.pipe(child.stdin);
  const rows = [];
  const tables = new Set();
  let table = "";

  for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
    if (line.startsWith("COPY atlas.atlas_raw_registries (namespace,")) {
      table = "registry";
      tables.add(table);
    } else if (line.startsWith("COPY atlas.atlas_catalog_items (namespace, name,")) {
      table = "item";
      tables.add(table);
    } else if (line === "\\.") {
      table = "";
    } else if (table) {
      const [namespace, name] = line.split("\t", 2);

      if (
        !namespace ||
        namespace.includes("\\") ||
        (table === "item" && (!name || name.includes("\\")))
      )
        throw Error("Unsupported escaped archive identity");
      rows.push([namespace, table === "registry" ? "" : name, date, source]);
    }
  }

  await finished;

  if (tables.size !== 2) throw Error("Archive lacks both catalog identity tables");

  return rows;
}

async function archivePresence(path) {
  const digest = await sha256(path);
  const source = "archive:" + basename(path) + "#sha256:" + digest;

  if (path.endsWith(".json.gz"))
    return snapshotPresence(JSON.parse(gunzipSync(readFileSync(path))), source);

  const expected = readFileSync(path + ".sha256", "utf8").split(/\s+/)[0];

  if (digest !== expected) throw Error("Backup checksum mismatch: " + basename(path));

  return dumpPresence(path, captureDate(path), source);
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const paths = args.filter((arg) => arg !== "--apply");

  if (!paths.length || paths.some((path) => path.startsWith("--")))
    throw Error(
      "Usage: node scripts/database/backfill-catalog-recency.mjs [--apply] <archive.json.gz|timestamped.dump> ...",
    );
  const evidence = [];

  for (const path of paths) {
    const rows = await archivePresence(path);
    evidence.push(rows);
    console.log(JSON.stringify({ archive: basename(path), identities: rows.length }));
  }

  const rows = earliestPresence(evidence.flat());
  console.log(JSON.stringify({ mode: apply ? "apply" : "preview", uniqueIdentities: rows.length }));

  if (!apply) return;
  const db = openAtlasCoreDatabase();

  try {
    await transaction(db, async (tx) => {
      await migrateRecency(tx);
      await backfillPresence(tx, rows);
    });
    console.log(
      await one(
        db,
        "SELECT count(*)::int AS identities, count(first_seen_at)::int AS dated, count(published_at)::int AS publication_dated FROM atlas.atlas_recency",
      ),
    );
  } finally {
    await db.close();
  }
}

await main();
