import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { inspectRegistry } from "./verify.mjs";

let server;

let origin;

const button = { name: "button", type: "registry:ui" };

const card = { name: "card", type: "registry:ui" };

const catalog = (items, extra = {}) => ({ name: "fixture", homepage: origin, items, ...extra });

const requests = [];

before(async () => {
  server = createServer((req, res) => {
    requests.push(req.url);
    const path = req.url.split("?")[0];

    const data = {
      "/complete/registry.json": catalog([button, card]),
      "/malformed/registry.json": {
        items: [button, { ...card, files: [{ path: "card.tsx", type: "registry:file" }] }],
      },
      "/malformed/button.json": {
        ...button,
        files: [{ path: "button.tsx", type: "registry:ui", content: "export const Button = 1;" }],
      },
      "/partial/registry.json": catalog([button], {
        pagination: { total: 2, offset: 0, limit: 1, hasMore: true },
      }),
      "/duplicate/registry.json": catalog([button, { ...button, type: "registry:block" }]),
      "/duplicate/button.json": {
        ...button,
        files: [{ path: "button.tsx", type: "registry:ui", content: "export const Button = 1;" }],
      },
      "/changed/registry.json": catalog([{ ...button, type: "registry:block" }]),
      "/base-nova/registry.json": catalog([button]),
      "/complete/button.json": {
        ...button,
        files: [{ path: "button.tsx", type: "registry:ui", content: "export const Button = 1;" }],
      },
      "/complete/card.json": {
        ...button,
        files: [{ path: "button.tsx", type: "registry:ui", content: "export const Button = 1;" }],
      },
    }[path];

    if (path === "/") return res.end("homepage");

    if (!data) {
      res.statusCode = path.startsWith("/restricted") ? 402 : 404;

      return res.end("not found");
    }

    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(data));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + server.address().port;
});

after(() => new Promise((resolve) => server.close(resolve)));

const entry = (path) => ({
  name: "@fixture",
  homepage: origin,
  url: origin + path + "/{name}.json",
});

const source = (registry, catalog, config) => ({
  namespace: registry.name,
  listedHomepage: registry.homepage,
  directoryUrl: registry.url,
  catalog,
  config,
  evidenceUrl: registry.homepage + "/installation",
});

test("homepage success never changes failed catalog into availability", async () => {
  const result = await inspectRegistry(entry("/missing"));
  assert.equal(result.website.httpStatus, 200);
  assert.equal(result.catalog.status, "failed");
  assert.equal(result.item.status, "not-checked");
});

test("uses supplied style and never guesses style values", async () => {
  const registry = entry("/{style}");
  const start = requests.length;
  const unresolved = await inspectRegistry(registry);
  assert.equal(unresolved.catalog.status, "configuration-required");
  assert.ok(!requests.slice(start).some((path) => path.includes("registry.json")));

  const result = await inspectRegistry(registry, {
    source: source(registry, registry.name, {
      style: "base-nova",
      registries: { [registry.name]: registry.url },
    }),
  });

  assert.equal(result.catalog.status, "retrieved");
  assert.equal(result.catalog.items.length, 1);
});

test("official explicit manifest fallback works for arbitrary namespace", async () => {
  const registry = entry("/missing");

  const result = await inspectRegistry(registry, {
    source: source(registry, origin + "/complete/registry.json"),
    previous: [button, card],
    sample: { address: origin + "/complete/button.json", name: "button" },
  });

  assert.equal(result.catalog.status, "retrieved");
  assert.equal(result.catalog.attempts.length, 2);
  assert.equal(result.item.status, "verified");
  assert.equal(result.catalog.comparison.missing.length, 0);
});

test("stale publisher evidence is ignored when directory identity changes", async () => {
  const registry = entry("/missing");
  const stale = source(entry("/old"), origin + "/complete/registry.json");
  const result = await inspectRegistry(registry, { source: stale });
  assert.equal(result.catalog.status, "failed");
  assert.equal(result.catalog.attempts.length, 1);
  assert.equal(result.sourceEvidence, "identity-mismatch");
});

test("partial catalogs cannot authorize removal of previously indexed identities", async () => {
  const result = await inspectRegistry(entry("/partial"), { previous: [button, card] });
  assert.equal(result.catalog.status, "incomplete");
  assert.deepEqual(result.catalog.comparison.missing, ["card"]);
  assert.equal(result.catalog.coverageCompatible, false);
});

test("duplicate and type-changed identities are not equivalent coverage", async () => {
  const duplicate = await inspectRegistry(entry("/duplicate"));
  assert.equal(duplicate.catalog.status, "incomplete");
  assert.deepEqual(duplicate.catalog.comparison.duplicates, ["button"]);
  const changed = await inspectRegistry(entry("/changed"), { previous: [button] });
  assert.equal(changed.catalog.status, "incomplete");
  assert.deepEqual(changed.catalog.comparison.typeChanged, ["button"]);
});

test("sample must match the requested catalog identity and contain source", async () => {
  const result = await inspectRegistry(entry("/complete"), {
    sample: { address: origin + "/complete/card.json", name: "card" },
  });

  assert.equal(result.catalog.status, "retrieved");
  assert.equal(result.item.status, "mismatch");
});

test("access restrictions remain distinct from missing endpoints", async () => {
  const result = await inspectRegistry(entry("/restricted"));
  assert.equal(result.catalog.status, "access-restricted");
  assert.equal(result.website.httpStatus, 200);
});

test("equal counts cannot conceal replaced catalog identities", async () => {
  const result = await inspectRegistry(entry("/complete"), {
    previous: [button, { name: "input", type: "registry:ui" }],
  });

  assert.equal(result.catalog.status, "incomplete");
  assert.deepEqual(result.catalog.comparison.missing, ["input"]);
  assert.equal(result.catalog.coverageCompatible, false);
});

test("does not read local item files or credential-bearing source URLs", async () => {
  const registry = entry("/complete");

  const local = await inspectRegistry(registry, {
    sample: { address: "/not-a-registry-item.json", name: "button" },
  });

  assert.equal(local.item.status, "invalid-address");
  const missing = entry("/missing");

  const invalid = await inspectRegistry(missing, {
    source: source(missing, "https://secret:password@example.com/registry.json"),
  });

  assert.equal(invalid.sourceEvidence, "invalid-source");
  assert.equal(invalid.catalog.attempts.length, 1);
});

test("invalid homepage does not prevent independent catalog retrieval", async () => {
  const result = await inspectRegistry({ ...entry("/complete"), homepage: "not a URL" });
  assert.equal(result.website.status, "invalid-address");
  assert.equal(result.catalog.status, "retrieved");
});

test("resolves duplicate names only through explicitly recorded item addresses", async () => {
  const result = await inspectRegistry(entry("/duplicate"), {
    previous: [button],
    duplicateAddresses: { button: origin + "/duplicate/button.json" },
  });

  assert.equal(result.catalog.status, "retrieved");
  assert.deepEqual(result.catalog.comparison.duplicates, []);
  assert.deepEqual(result.catalog.resolvedDuplicates, [
    { name: "button", type: "registry:ui", address: origin + "/duplicate/button.json" },
  ]);
  assert.equal(result.catalog.items.length, 1);
});

test("unverified duplicate addresses cannot authorize compatibility", async () => {
  for (const address of [origin + "/missing/button.json", "/local/button.json"]) {
    const result = await inspectRegistry(entry("/duplicate"), {
      previous: [button],
      duplicateAddresses: { button: address },
    });

    assert.equal(result.catalog.status, "incomplete");
    assert.deepEqual(result.catalog.comparison.duplicates, ["button"]);
  }
});

test("malformed catalog preserves valid evidence and explicitly reports invalid entries", async () => {
  const registry = entry("/malformed");

  const result = await inspectRegistry(registry, {
    source: source(registry, origin + "/malformed/registry.json"),
    previous: [button, card],
    previousItemAddresses: {
      button: origin + "/malformed/button.json",
      card: origin + "/restricted/card.json",
    },
    sample: { name: "button", address: origin + "/malformed/button.json" },
  });

  assert.equal(result.catalog.status, "schema-partial");
  assert.equal(result.catalog.coverageCompatible, false);
  assert.deepEqual(
    result.catalog.items.map((item) => item.name),
    ["button"],
  );
  assert.deepEqual(result.catalog.comparison.missing, ["card"]);
  assert.deepEqual(
    result.catalog.schemaEvidence.rejected.map((item) => item.name),
    ["card"],
  );
  assert.deepEqual(
    result.catalog.schemaEvidence.rootIssues.map((issue) => issue.path),
    [["name"], ["homepage"]],
  );
  assert.equal(result.item.status, "verified");
  assert.deepEqual(
    result.catalog.schemaEvidence.priorItems.map(({ name, status }) => ({ name, status })),
    [
      { name: "button", status: "matched" },
      { name: "card", status: "access-restricted" },
    ],
  );
});

test("schema fallback does not invent a catalog source or bypass access", async () => {
  const registry = entry("/malformed");
  const missingEvidence = await inspectRegistry(registry, { previous: [button] });
  assert.equal(missingEvidence.catalog.status, "failed");
  const restricted = entry("/restricted");

  const result = await inspectRegistry(restricted, {
    source: source(restricted, origin + "/restricted/registry.json"),
  });

  assert.equal(result.catalog.status, "access-restricted");
  assert.equal(result.catalog.schemaEvidence, undefined);
});
