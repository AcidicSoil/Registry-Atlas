import { expect, it } from "vitest";
import {
  collectMappedTemporalEvidence,
  githubCatalogPath,
  // @ts-expect-error Standalone ESM adapter.
} from "../../scripts/lib/temporal/adapters.mjs";

it("maps only a matching raw GitHub catalog endpoint to a path and ref", () => {
  expect(
    githubCatalogPath(
      {
        name: "@example",
        homepage: "https://github.com/owner/repo",
        url: "https://raw.githubusercontent.com/owner/repo/main/r/{name}.json",
      },
      "https://raw.githubusercontent.com/owner/repo/main/r/registry.json",
    ),
  ).toEqual({
    namespace: "@example",
    name: "",
    provider: "github",
    kind: "revision",
    repository: "owner/repo",
    ref: "main",
    path: "r/registry.json",
    evidenceUrl: "https://raw.githubusercontent.com/owner/repo/main/r/registry.json",
  });
  expect(
    githubCatalogPath(
      {
        name: "@example",
        homepage: "https://github.com/other/repo",
        url: "https://raw.githubusercontent.com/owner/repo/main/r/{name}.json",
      },
      "https://raw.githubusercontent.com/owner/repo/main/r/registry.json",
    ),
  ).toBeNull();
});

it("keeps exact release, version and path revision evidence separate from publication", async () => {
  const requests: string[] = [];

  const result = await collectMappedTemporalEvidence(
    [
      {
        namespace: "@example",
        name: "",
        provider: "github",
        kind: "release",
        repository: "owner/repo",
        tag: "v1.0.0",
        evidenceUrl: "https://github.com/owner/repo/releases/tag/v1.0.0",
      },
      {
        namespace: "@example",
        name: "button",
        provider: "npm",
        kind: "release",
        package: "@owner/button",
        version: "1.0.0",
        evidenceUrl: "https://www.npmjs.com/package/@owner/button/v/1.0.0",
      },
      {
        namespace: "@example",
        name: "button",
        provider: "github",
        kind: "revision",
        repository: "owner/repo",
        ref: "main",
        path: "r/button.json",
        evidenceUrl: "https://raw.githubusercontent.com/owner/repo/main/r/button.json",
      },
    ],
    async (url: string) => {
      requests.push(url);

      if (url.includes("/releases/"))
        return Response.json({
          tag_name: "v1.0.0",
          draft: false,
          published_at: "2026-11-01T00:00:00Z",
          html_url: "https://github.com/owner/repo/releases/tag/v1.0.0",
        });

      if (url.includes("registry.npmjs.org"))
        return Response.json({
          name: "@owner/button",
          versions: { "1.0.0": { name: "@owner/button", version: "1.0.0" } },
          time: { "1.0.0": "2026-11-02T00:00:00Z" },
        });

      return Response.json([
        {
          sha: "0123456789abcdef0123456789abcdef01234567",
          commit: { committer: { date: "2026-11-03T00:00:00Z" } },
          html_url: "https://github.com/owner/repo/commit/0123456789abcdef0123456789abcdef01234567",
        },
      ]);
    },
    "2026-12-07T00:00:00Z",
  );

  expect(result.failures).toEqual([]);
  expect(result.rows.map((row: string[]) => [row[1], row[2], row[3], row[5]])).toEqual([
    ["", "release", "github", "2026-11-01T00:00:00.000Z"],
    ["button", "release", "npm", "2026-11-02T00:00:00.000Z"],
    ["button", "revision", "github", "2026-11-03T00:00:00.000Z"],
  ]);
  expect(requests[2]).toContain("path=r%2Fbutton.json");
});

it("rejects mismatched version and draft release evidence", async () => {
  const mappings = [
    {
      namespace: "@example",
      name: "",
      provider: "github",
      kind: "release",
      repository: "owner/repo",
      tag: "v1.0.0",
      evidenceUrl: "https://github.com/owner/repo/releases/tag/v1.0.0",
    },
    {
      namespace: "@example",
      name: "button",
      provider: "npm",
      kind: "release",
      package: "@owner/button",
      version: "1.0.0",
      evidenceUrl: "https://www.npmjs.com/package/@owner/button/v/1.0.0",
    },
  ];

  const result = await collectMappedTemporalEvidence(mappings, async (url: string) =>
    Response.json(
      url.includes("github")
        ? { tag_name: "v1.0.0", draft: true, published_at: "2026-11-01T00:00:00Z" }
        : { name: "@owner/other", time: { "1.0.0": "2026-11-01T00:00:00Z" } },
    ),
  );

  expect(result.rows).toEqual([]);
  expect(result.failures).toHaveLength(2);
});

it("collects newly released versions for explicitly mapped libraries", async () => {
  const mapping = {
    namespace: "@example",
    name: "",
    provider: "github",
    kind: "release",
    repository: "owner/repo",
    evidenceUrl: "https://github.com/owner/repo",
  };

  const result = await collectMappedTemporalEvidence([mapping], async () =>
    Response.json([
      { tag_name: "v2.0.0", draft: false, published_at: "2026-11-03T00:00:00Z" },
      { tag_name: "v1.0.0", draft: false, published_at: "2026-11-01T00:00:00Z" },
      { tag_name: "v3.0.0", draft: true, published_at: null },
    ]),
  );

  expect(result.rows.map((row: string[]) => row[4])).toEqual([
    "owner/repo@v2.0.0",
    "owner/repo@v1.0.0",
  ]);
});
