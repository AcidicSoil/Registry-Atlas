import { readFile } from "node:fs/promises";
import { inspectCollectorCompatibility } from "./collector-compatibility.mjs";

const { registries, previous } = JSON.parse(await readFile(process.argv[2], "utf8"));

const result = await inspectCollectorCompatibility(registries, { previous });

console.log(JSON.stringify({ registries: result.registries, report: result.collector.report }));
