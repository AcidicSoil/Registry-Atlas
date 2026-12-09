import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { inspectCollectorCompatibility } from "./collector-compatibility.mjs";

let server;

let origin;

const button = { name: "button", type: "registry:ui", description: "Publisher evidence" };

before(async () => {
  server = createServer((request, response) => {
    if (request.url === "/style/new-york-v4/registry.json") {
      response.setHeader("content-type", "application/json");

      return response.end(JSON.stringify({ items: [button] }));
    }

    response.statusCode = request.url.includes("/restricted/") ? 402 : 404;
    response.end("unavailable");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + server.address().port;
});

after(() => new Promise((resolve) => server.close(resolve)));

test("keeps working collector recovery even when strict SDK parsing rejects the catalog", async () => {
  const result = await inspectCollectorCompatibility([
    { name: "@fixture", url: origin + "/style/{style}/{name}.json" },
  ]);

  assert.equal(result.collector.evidence["@fixture"].status, "available");
  assert.equal(result.collector.itemsByNamespace["@fixture"][0].description, button.description);
  assert.equal(result.registries[0].status, "collector-available");
  assert.equal(result.registries[0].sdkSchema.status, "rejected");
  assert.equal(result.registries[0].sdkReplacementRegression, true);
});

test("publisher access failures remove prior data and are not SDK regressions", async () => {
  const previous = {
    "@fixture": {
      status: "available",
      catalog_url: origin + "/restricted/registry.json",
      item_count: 1,
    },
  };

  const previousItems = { "@fixture": [button] };

  const result = await inspectCollectorCompatibility(
    [{ name: "@fixture", url: origin + "/restricted/{name}.json" }],
    { previous, previousItems },
  );

  assert.equal(result.collector.evidence["@fixture"], undefined);
  assert.equal(result.collector.itemsByNamespace["@fixture"], undefined);
  assert.equal(result.registries[0].status, "collector-unavailable");
  assert.equal(result.registries[0].sdkReplacementRegression, false);
});
