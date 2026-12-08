import { z } from "zod";
import { evidenceDate } from "../recency-evidence.mjs";

const base = z.object({
  namespace: z.string().regex(/^@[^\s/]+$/),
  name: z.string(),
  evidenceUrl: z.url().refine((value) => value.startsWith("https://")),
});

const repo = z
  .string()
  .regex(/^[\w.-]+\/[\w.-]+$/)
  .refine((value) => !value.split("/").some((part) => part === "." || part === ".."));

const ref = z.string().min(1);

const mappingSchema = z.union([
  base
    .extend({
      provider: z.literal("github"),
      kind: z.literal("release"),
      repository: repo,
      tag: ref.optional(),
    })
    .refine((value) => value.tag || !value.name),
  base.extend({
    provider: z.literal("github"),
    kind: z.literal("revision"),
    repository: repo,
    ref,
    path: z
      .string()
      .min(1)
      .refine((value) => !value.startsWith("/") && !value.split("/").includes("..")),
  }),
  base
    .extend({
      provider: z.literal("npm"),
      kind: z.literal("release"),
      repository: repo.optional(),
      package: z.string().regex(/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/),
      version: z
        .string()
        .regex(/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/)
        .optional(),
    })
    .refine((value) => value.version || !value.name),
]);

export function parseTemporalMappings(value) {
  return z.array(mappingSchema).parse(value);
}

export function githubCatalogPath(registry, catalogUrl) {
  try {
    const home = new URL(registry.homepage);
    const raw = new URL(catalogUrl);

    if (
      home.origin !== "https://github.com" ||
      raw.origin !== "https://raw.githubusercontent.com" ||
      raw.search ||
      raw.hash
    )
      return null;
    const repository = home.pathname.replace(/^\/|\/$/g, "");
    const [owner, project, branch, ...parts] = raw.pathname.slice(1).split("/");

    if (repository.toLowerCase() !== (owner + "/" + project).toLowerCase()) return null;

    if (registry.url.replace("{name}", "registry") !== catalogUrl) return null;

    const mapping = mappingSchema.safeParse({
      namespace: registry.name,
      name: "",
      provider: "github",
      kind: "revision",
      repository,
      ref: branch,
      path: parts.join("/"),
      evidenceUrl: catalogUrl,
    });

    return mapping.success ? mapping.data : null;
  } catch {
    return null;
  }
}

function requestFor(mapping) {
  if (mapping.provider === "npm")
    return "https://registry.npmjs.org/" + encodeURIComponent(mapping.package);
  const baseUrl = "https://api.github.com/repos/" + mapping.repository;

  if (mapping.kind === "release")
    return mapping.tag
      ? baseUrl + "/releases/tags/" + encodeURIComponent(mapping.tag)
      : baseUrl + "/releases?per_page=20";
  const query = new URLSearchParams({ sha: mapping.ref, path: mapping.path, per_page: "1" });

  return baseUrl + "/commits?" + query.toString();
}

function claimFor(mapping, payload, url) {
  if (mapping.provider === "npm") {
    const resolvedVersion = mapping.version ?? payload?.["dist-tags"]?.latest;
    const version = payload?.versions?.[resolvedVersion];

    if (
      payload?.name !== mapping.package ||
      version?.name !== mapping.package ||
      version.version !== resolvedVersion
    )
      return null;

    if (
      mapping.repository &&
      version.repository?.url !== "git+https://github.com/" + mapping.repository + ".git"
    )
      return null;

    return {
      value: payload.time?.[resolvedVersion],
      subject: mapping.package + "@" + resolvedVersion,
      source: url + "#/time/" + resolvedVersion,
    };
  }

  if (mapping.kind === "release") {
    if (payload?.tag_name !== mapping.tag || payload.draft !== false) return null;

    return {
      value: payload.published_at,
      subject: mapping.repository + "@" + mapping.tag,
      source: url + "#/published_at",
    };
  }

  const commit = Array.isArray(payload) ? payload[0] : null;

  if (!/^[0-9a-f]{40}$/i.test(commit?.sha ?? "")) return null;

  return {
    value: commit.commit?.committer?.date,
    subject: mapping.repository + "@" + mapping.ref + ":" + mapping.path,
    source: "https://github.com/" + mapping.repository + "/commit/" + commit.sha,
  };
}

export async function collectMappedTemporalEvidence(
  mappings,
  fetchImpl = fetch,
  now = new Date().toISOString(),
) {
  const rows = [];
  const failures = [];
  const requests = new Map();

  for (const candidate of mappings) {
    const parsed = mappingSchema.safeParse(candidate);

    if (!parsed.success) {
      failures.push({ namespace: candidate?.namespace ?? null, reason: "invalid-mapping" });
      continue;
    }

    const mapping = parsed.data;

    try {
      const url = requestFor(mapping);

      if (!requests.has(url)) {
        requests.set(
          url,
          (async () => {
            const response = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });

            if (!response.ok) throw Error("http-" + response.status);

            return response.json();
          })(),
        );
      }

      const payload = await requests.get(url);

      const claims =
        mapping.provider === "github" && mapping.kind === "release" && !mapping.tag
          ? Array.isArray(payload)
            ? payload
                .filter((release) => release?.draft === false && release?.tag_name)
                .map((release) =>
                  claimFor(
                    { ...mapping, tag: release.tag_name },
                    release,
                    requestFor({ ...mapping, tag: release.tag_name }),
                  ),
                )
            : []
          : [claimFor(mapping, payload, url)];

      const accepted = [];

      for (const claim of claims) {
        const date = evidenceDate(claim?.value, now);

        if (date)
          accepted.push([
            mapping.namespace,
            mapping.name,
            mapping.kind,
            mapping.provider,
            claim.subject,
            date,
            claim.value.length === 10 ? "day" : "instant",
            claim.source,
            mapping.evidenceUrl,
          ]);
      }

      if (!accepted.length) throw Error("missing-or-mismatched-evidence");
      rows.push(...accepted);
    } catch (error) {
      failures.push({
        namespace: mapping.namespace,
        name: mapping.name,
        provider: mapping.provider,
        reason: error.message,
      });
    }
  }

  return { rows, failures, requestCount: requests.size };
}
