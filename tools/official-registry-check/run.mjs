import { readFile } from "node:fs/promises";
import { inspectRegistry } from "./verify.mjs";

const input = JSON.parse(await readFile(process.argv[2], "utf8"));

const result = await inspectRegistry(input.registry, input);

const { items = [], ...catalog } = result.catalog;

console.log(
  JSON.stringify({
    ...result,
    catalog: { ...catalog, itemCount: items.length },
  }),
);
