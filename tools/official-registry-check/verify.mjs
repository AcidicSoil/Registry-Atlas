import { getRegistry, getRegistryItems } from "@shadcn/registry";
import { isInputString } from "../../scripts/lib/input-guards.mjs";
import { inspectIndexEvidence, inspectPriorItems } from "./schema-evidence.mjs";

function httpUrl(value) {
  try {
    const url = new URL(value);

    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}

function registryAddress(value, namespace) {
  if (!isInputString(value)) return false;

  return Boolean(
    httpUrl(value) ||
    value === namespace ||
    value.startsWith(namespace + "/") ||
    /^[\w.-]+\/[\w.-]+(?:\/[\w./-]+)?(?:#[\w./-]+)?$/.test(value),
  );
}

async function observeWebsite(homepage) {
  if (!httpUrl(homepage)) return { status: "invalid-address" };

  try {
    const response = await fetch(homepage, {
      signal: AbortSignal.timeout(10000),
      credentials: "omit",
    });

    await response.body?.cancel();

    return {
      status: response.ok ? "responded" : "http-error",
      httpStatus: response.status,
      finalUrl: response.url,
    };
  } catch (error) {
    return { status: "transport-error", code: error.cause?.code ?? error.name };
  }
}

function compareCatalog(items, previous, pagination) {
  const names = new Map();
  const duplicates = new Set();

  for (const item of items) {
    if (names.has(item.name)) duplicates.add(item.name);
    names.set(item.name, item.type);
  }

  const missing = previous.filter((item) => !names.has(item.name)).map((item) => item.name);

  const typeChanged = previous
    .filter((item) => names.has(item.name) && names.get(item.name) !== item.type)
    .map((item) => item.name);

  const paginated = Boolean(
    pagination?.hasMore || pagination?.offset > 0 || pagination?.total > names.size,
  );

  return { missing, typeChanged, duplicates: [...duplicates], paginated };
}

function failure(error) {
  const status = error.statusCode;
  const code = error.code ?? error.name;

  const kind =
    [401, 402, 403].includes(status) || ["UNAUTHORIZED", "FORBIDDEN"].includes(code)
      ? "access-restricted"
      : status === 429
        ? "rate-limited"
        : "failed";

  return { status: kind, code, httpStatus: status ?? null, coverageCompatible: false };
}

function publicRepo(homepage) {
  const url = httpUrl(homepage);

  if (!url) return null;
  const match = url.pathname.match(/^\/([\w.-]+)\/([\w.-]+)\/?$/);

  return url.origin === "https://github.com" && !url.search && !url.hash && match
    ? match[1] + "/" + match[2]
    : null;
}

function validConfig(config, namespace) {
  if (!config) return true;

  return (
    Object.keys(config).every((key) => ["style", "registries"].includes(key)) &&
    (config.style === undefined || isInputString(config.style)) &&
    Object.entries(config.registries ?? {}).every(
      ([key, value]) => key === namespace && isInputString(value) && Boolean(httpUrl(value)),
    )
  );
}

function catalogSources(registry, source) {
  const matches = Boolean(
    source &&
    source.namespace === registry.name &&
    source.listedHomepage === registry.homepage &&
    source.directoryUrl === registry.url &&
    httpUrl(source.evidenceUrl),
  );

  const primary = {
    catalog: registry.name,
    config: { registries: { [registry.name]: registry.url } },
  };

  const candidates = [primary];
  const repo = publicRepo(registry.homepage);

  if (repo) candidates.push({ catalog: repo });

  const valid =
    matches &&
    registryAddress(source.catalog, registry.name) &&
    validConfig(source.config, registry.name);

  if (valid) candidates.push({ catalog: source.catalog, config: source.config });

  const sourceEvidence = !source
    ? "absent"
    : !matches
      ? "identity-mismatch"
      : valid
        ? "supplied"
        : "invalid-source";

  return { candidates, sourceEvidence };
}

// Duplicate index entries are ambiguous until the documented item endpoint
// confirms one of their declared identities. Never guess a replacement URL.
async function resolveDuplicates(registry, candidate, items, addresses) {
  const duplicates = compareCatalog(items, [], null).duplicates;
  const resolved = new Map();

  for (const name of duplicates) {
    const address = Object.hasOwn(addresses, name) ? addresses[name] : null;

    if (!registryAddress(address, registry.name)) continue;

    try {
      const actual = await getRegistryItems([address], {
        config: candidate.config,
        useCache: false,
      });

      const matches = actual.filter((item) => item.name === name);

      if (matches.length !== 1) continue;
      const item = matches[0];

      if (!items.some((entry) => entry.name === name && entry.type === item.type)) continue;
      resolved.set(name, { item, address });
    } catch {
      // Leave unresolved entries intact so coverage remains blocked.
    }
  }

  const kept = new Set();

  const normalized = items.flatMap((item) => {
    if (!resolved.has(item.name)) return [item];

    if (kept.has(item.name)) return [];
    kept.add(item.name);

    return [resolved.get(item.name).item];
  });

  return {
    items: normalized,
    resolvedDuplicates: [...resolved].map(([name, { item, address }]) => ({
      name,
      type: item.type,
      address,
    })),
  };
}

async function retrieveCatalog(registry, candidate, previous, duplicateAddresses) {
  if (
    !registryAddress(candidate.catalog, registry.name) ||
    !validConfig(candidate.config, registry.name)
  )
    return { status: "invalid-address", coverageCompatible: false };

  if (
    candidate.catalog === registry.name &&
    candidate.config?.registries?.[registry.name]?.includes("{style}") &&
    !candidate.config?.style
  )
    return { status: "configuration-required", coverageCompatible: false };

  try {
    const catalog = await getRegistry(candidate.catalog, {
      config: candidate.config,
      useCache: false,
    });

    const { items, resolvedDuplicates } = await resolveDuplicates(
      registry,
      candidate,
      catalog.items,
      duplicateAddresses,
    );

    const comparison = compareCatalog(items, previous, catalog.pagination);

    const incomplete =
      comparison.paginated ||
      comparison.missing.length ||
      comparison.typeChanged.length ||
      comparison.duplicates.length;

    return {
      status: incomplete ? "incomplete" : "retrieved",
      items,
      resolvedDuplicates,
      comparison,
      declaredHomepage: catalog.homepage,
      coverageCompatible: !incomplete,
    };
  } catch (error) {
    return failure(error);
  }
}

async function verifySample(namespace, sample, catalog, config) {
  if (!sample || !catalog.items) return { status: "not-checked" };

  if (!registryAddress(sample.address, namespace)) return { status: "invalid-address" };
  const expected = catalog.items.find((item) => item.name === sample.name);

  if (!expected) return { status: "mismatch" };

  try {
    const items = await getRegistryItems([sample.address], { config, useCache: false });
    const actual = items.find((item) => item.name === expected.name && item.type === expected.type);

    if (!actual?.files?.some((file) => isInputString(file.content) && file.content.length > 0))
      return { status: "mismatch" };

    return { status: "verified", name: actual.name, type: actual.type, files: actual.files.length };
  } catch (error) {
    return failure(error);
  }
}

export async function inspectRegistry(
  registry,
  { source, previous = [], sample, duplicateAddresses = {}, previousItemAddresses = {} } = {},
) {
  const websitePromise = observeWebsite(registry.homepage);
  const { candidates, sourceEvidence } = catalogSources(registry, source);
  const attempts = [];
  let catalog;
  let selected;

  for (const candidate of candidates) {
    const result = await retrieveCatalog(registry, candidate, previous, duplicateAddresses);
    attempts.push({
      address: candidate.catalog,
      status: result.status,
      code: result.code,
      httpStatus: result.httpStatus,
    });

    if (!catalog?.items || result.status === "retrieved") {
      catalog = result;
      selected = candidate;
    }

    if (result.status === "retrieved") break;
  }

  // Only the identity-bound explicit manifest may be used as raw index evidence.
  // An access failure, transport failure, or missing source is not a schema exception.
  if (
    !catalog.items &&
    sourceEvidence === "supplied" &&
    httpUrl(source.catalog) &&
    attempts.some((attempt) => attempt.address === source.catalog && attempt.code === "PARSE_ERROR")
  ) {
    try {
      const evidence = await inspectIndexEvidence(source.catalog);

      const addresses = new Map(
        previous.flatMap(({ name }) =>
          Object.hasOwn(previousItemAddresses, name) && httpUrl(previousItemAddresses[name])
            ? [[name, previousItemAddresses[name]]]
            : [],
        ),
      );

      const priorItems = await inspectPriorItems(previous, addresses, source.config);

      catalog = {
        status: "schema-partial",
        code: "PARSE_ERROR",
        items: evidence.items,
        comparison: compareCatalog(evidence.items, previous, evidence.pagination),
        schemaEvidence: { ...evidence.schemaEvidence, priorItems },
        coverageCompatible: false,
      };
      selected = { catalog: source.catalog, config: source.config };
    } catch (error) {
      catalog = { ...catalog, schemaFallbackError: error.name };
    }
  }

  const verifiedSample =
    sourceEvidence === "identity-mismatch" || sourceEvidence === "invalid-source"
      ? undefined
      : sample;

  const item = await verifySample(registry.name, verifiedSample, catalog, selected.config);

  return {
    namespace: registry.name,
    website: await websitePromise,
    catalog: { ...catalog, address: selected.catalog, attempts },
    item,
    sourceEvidence,
  };
}
