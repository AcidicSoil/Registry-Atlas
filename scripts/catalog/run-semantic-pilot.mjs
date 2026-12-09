import { readFile, open } from "node:fs/promises";
import { createHash } from "node:crypto";
import { flattenCatalogTaxonomy } from "../lib/catalog-taxonomy.mjs";
import { preparePilotRows } from "../lib/classification/semantic-pilot.mjs";
import {
  buildSemanticMembershipQuestions,
  scoreSemanticMembership,
  SEMANTIC_MEMBERSHIP_POLICY,
} from "../lib/systemone/semantic-membership.mjs";
import { DEFAULT_CATALOG_SYSTEMONE_ENDPOINT } from "../lib/systemone/endpoint.mjs";

const gateway = new URL(DEFAULT_CATALOG_SYSTEMONE_ENDPOINT).origin;

async function prepareModel(model) {
  const response = await fetch(gateway + "/models/load", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model }),
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });

  if (!response.ok) throw new Error("Model preparation failed: HTTP " + response.status);

  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await fetch(gateway + "/v1/models", {
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });

    if (!response.ok) throw new Error("Model discovery failed: HTTP " + response.status);
    const catalog = await response.json();
    const entry = catalog.data.find((item) => item.id === model);

    if (entry?.status?.value === "loaded") return entry;

    if (!entry || entry.status?.value === "failed") throw new Error("Model not ready: " + model);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error("Model preparation timed out: " + model);
}

async function runRows(rows, options, model, append) {
  let ready = false;
  let failed = false;

  for (const row of rows) {
    if (row.status !== "ready" || failed) {
      await append({ ...row, model, status: row.status === "ready" ? "not-run" : row.status });
      continue;
    }

    try {
      if (!ready) {
        await prepareModel(model);
        ready = true;
      }

      const started = performance.now();
      const result = await scoreSemanticMembership({ evidence: row.evidence, options, model });
      await append({ ...row, ...result, elapsedMs: Math.round(performance.now() - started) });
    } catch (error) {
      failed = true;
      await append({ ...row, model, status: "failed", error: error.message });
    }
  }

  return failed;
}

async function main() {
  const [packetPath, outputPath, model, selection] = process.argv.slice(2);

  if (!packetPath || !outputPath || !["droid/kev", "droid/julia"].includes(model) || !selection) {
    throw new Error(
      "Usage: run-semantic-pilot.mjs <development-packet> <new-output.jsonl> <droid/kev|droid/julia> <comma-separated-indices>",
    );
  }

  const raw = await readFile(packetPath, "utf8");
  const packet = JSON.parse(raw);

  if (!/^\d+(,\d+)*$/.test(selection)) throw new Error("Invalid comma-separated pilot indices");
  const indices = selection.split(",").map(Number);
  const rows = preparePilotRows(packet, indices);
  const options = flattenCatalogTaxonomy(packet.taxonomy);
  const out = await open(outputPath, "wx");

  const append = async (record) => {
    await out.writeFile(JSON.stringify(record) + "\n");
    console.log(
      JSON.stringify({
        index: record.index,
        model: record.model,
        status: record.status,
        elapsedMs: record.elapsedMs,
        error: record.error,
      }),
    );
  };

  try {
    await append({
      type: "manifest",
      policy: SEMANTIC_MEMBERSHIP_POLICY,
      evidencePolicy: "compact-description.v1",
      model,
      indices,
      packetFingerprint: "sha256:" + createHash("sha256").update(raw).digest("hex"),
      sampleFingerprint: packet.sampleFingerprint,
      taxonomy: packet.taxonomy,
      questions: buildSemanticMembershipQuestions(options),
    });

    if (await runRows(rows, options, model, append)) process.exitCode = 1;
  } finally {
    await out.close();
  }
}

await main();
