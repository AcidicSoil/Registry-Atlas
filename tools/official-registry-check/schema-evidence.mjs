import { createHash } from "node:crypto";
import { getRegistryItems } from "@shadcn/registry";
import { registrySchema, registryItemSchema } from "@shadcn/registry/schema";
import { isInputString } from "../../scripts/lib/input-guards.mjs";

const issues = (error) => error.issues.map(({ path, code, message }) => ({ path, code, message }));

export async function inspectIndexEvidence(address) {
  const response = await fetch(address, {
    credentials: "omit",
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) throw Error("Index evidence HTTP " + response.status);
  const raw = await response.text();
  const index = JSON.parse(raw);

  if (!Array.isArray(index?.items)) throw Error("Index evidence has no item array");
  // Validate the envelope separately: nested validation can mask root issues.
  const parsed = registrySchema.safeParse({ ...index, items: [] });
  const items = [];
  const rejected = [];

  for (const [position, entry] of index.items.entries()) {
    const result = registryItemSchema.safeParse(entry);

    if (result.success) items.push(result.data);
    else {
      rejected.push({
        position,
        name: isInputString(entry?.name) ? entry.name : null,
        type: isInputString(entry?.type) ? entry.type : null,
        issues: issues(result.error),
      });
    }
  }

  return {
    items,
    pagination: index.pagination,
    schemaEvidence: {
      address,
      finalUrl: response.url,
      capturedAt: new Date().toISOString(),
      sha256: createHash("sha256").update(raw).digest("hex"),
      rawCount: index.items.length,
      rootIssues: parsed.success
        ? []
        : issues(parsed.error).filter((issue) => issue.path[0] !== "items"),
      rejected,
    },
  };
}

async function inspectPriorItem(item, address, config) {
  const identity = { name: item.name, type: item.type };

  if (!address) return { ...identity, status: "not-checked" };

  try {
    const items = await getRegistryItems([address], { config, useCache: false });

    const matches = items.filter(
      (candidate) => candidate.name === item.name && candidate.type === item.type,
    );

    if (matches.length !== 1) return { ...identity, address, status: "identity-mismatch" };

    const sourceFiles =
      matches[0].files?.filter((file) => isInputString(file.content) && file.content.length > 0)
        .length ?? 0;

    return { ...identity, address, status: "matched", sourceFiles };
  } catch (error) {
    const httpStatus = error.statusCode ?? null;
    const code = error.code ?? error.name;

    const status =
      [401, 402, 403].includes(httpStatus) || ["UNAUTHORIZED", "FORBIDDEN"].includes(code)
        ? "access-restricted"
        : httpStatus === 429
          ? "rate-limited"
          : "failed";

    return { ...identity, address, status, code, httpStatus };
  }
}

export async function inspectPriorItems(previous, addresses, config) {
  const results = Array(previous.length);
  let cursor = 0;

  await Promise.all(
    Array.from({ length: Math.min(3, previous.length) }, async () => {
      while (cursor < previous.length) {
        const i = cursor++;
        results[i] = await inspectPriorItem(previous[i], addresses.get(previous[i].name), config);
      }
    }),
  );

  return results;
}
