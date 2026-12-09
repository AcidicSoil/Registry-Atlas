import { registrySchema } from "@shadcn/registry/schema";
import { syncCatalogEvidenceForRegistries } from "../../scripts/sync/sync-registry-catalog-evidence.mjs";

async function observeSchema(response) {
  try {
    const parsed = registrySchema.safeParse(await response.clone().json());

    return parsed.success
      ? { status: "valid" }
      : {
          status: "rejected",
          issues: parsed.error.issues.map(({ path, code, message }) => ({ path, code, message })),
        };
  } catch {
    return { status: "not-checked" };
  }
}

export async function inspectCollectorCompatibility(registries, options = {}) {
  const observations = new Map();
  const fetchImpl = options.fetchImpl ?? fetch;

  const collector = await syncCatalogEvidenceForRegistries(registries, {
    ...options,
    fetchImpl: async (url, init) => {
      const response = await fetchImpl(url, init);

      if (response.ok) {
        observations.set(response.url || String(url), await observeSchema(response));
      }

      return response;
    },
  });

  const results = registries.map((registry) => {
    const namespace = registry.name;
    const monitoring = collector.report.reconciliation[namespace];
    const available = monitoring.local_status === "available";
    const evidence = collector.evidence[namespace];

    const sdkSchema = available
      ? (observations.get(evidence.catalog_url) ?? { status: "not-checked" })
      : { status: "not-checked" };

    return {
      namespace,
      status: available ? "collector-available" : "collector-unavailable",
      retainedItems: collector.itemsByNamespace[namespace]?.length ?? 0,
      sdkSchema,
      sdkReplacementRegression: available && sdkSchema.status === "rejected",
      monitoring,
    };
  });

  return { collector, registries: results };
}
