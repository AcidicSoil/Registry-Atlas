import { readFileSync } from "node:fs";
import {
  collectMappedTemporalEvidence,
  githubCatalogPath,
  parseTemporalMappings,
} from "./adapters.mjs";
import { effectiveRegistrySource } from "../registry-source-overrides.mjs";

export function loadTemporalMappings() {
  return parseTemporalMappings(
    JSON.parse(readFileSync(new URL("./source-mappings.json", import.meta.url), "utf8")),
  );
}

export async function collectCatalogTemporalEvidence(
  registries,
  fresh,
  freshItems,
  mappings,
  request,
  itemMappings = [],
) {
  const selected = new Set(registries.map((registry) => registry.name));

  const eligible = mappings.filter(
    (mapping) =>
      selected.has(mapping.namespace) &&
      (!mapping.name || freshItems[mapping.namespace]?.some((item) => item.name === mapping.name)),
  );

  const automatic = registries.flatMap((registry) => {
    const catalogUrl = fresh[registry.name]?.catalog_url;

    const mapped = catalogUrl
      ? githubCatalogPath(effectiveRegistrySource(registry), catalogUrl)
      : null;

    return mapped ? [mapped] : [];
  });

  const all = [...eligible, ...automatic, ...itemMappings];
  const result = await collectMappedTemporalEvidence(all, request);

  return {
    ...result,
    report: {
      mapped_registry_count: new Set(all.map((mapping) => mapping.namespace)).size,
      request_count: all.length,
      unique_request_count: result.requestCount,
      accepted_claim_count: result.rows.length,
      failure_count: result.failures.length,
      failures: result.failures,
    },
  };
}
