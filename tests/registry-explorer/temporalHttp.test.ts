import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
// @ts-expect-error Standalone ESM HTTP module.
import { createConditionalFetch } from "../../scripts/lib/temporal/http.mjs";

it("persists validators and replays an explicitly revalidated body after restart", async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), "atlas-http-"));
  const url = "https://example.test/catalog.json";

  try {
    const first = createConditionalFetch({
      cacheDir,
      fetchImpl: async () => Response.json({ items: [] }, { headers: { etag: '"v1"' } }),
    });

    expect(await (await first(url)).json()).toEqual({ items: [] });

    const second = createConditionalFetch({
      cacheDir,
      fetchImpl: async (_url: string, options: RequestInit) => {
        expect(new Headers(options.headers).get("if-none-match")).toBe('"v1"');

        return new Response(null, { status: 304 });
      },
    });

    expect(await (await second(url)).json()).toEqual({ items: [] });
  } finally {
    await rm(cacheDir, { recursive: true, force: true });
  }
});

it("retries transient failures once, never permanent failures or stale fallback", async () => {
  let attempts = 0;
  const wait: number[] = [];

  const request = createConditionalFetch({
    sleep: async (ms: number) => {
      wait.push(ms);
    },
    fetchImpl: async () => {
      attempts++;

      return new Response(null, { status: 503 });
    },
  });

  expect((await request("https://example.test/source")).status).toBe(503);
  expect(attempts).toBe(2);
  expect(wait).toEqual([500]);
  attempts = 0;

  const permanent = createConditionalFetch({
    fetchImpl: async () => {
      attempts++;

      return new Response(null, { status: 403 });
    },
  });

  expect((await permanent("https://example.test/source")).status).toBe(403);
  expect(attempts).toBe(1);
});

it("does not retry before a server's long Retry-After deadline", async () => {
  let attempts = 0;

  const request = createConditionalFetch({
    fetchImpl: async () => {
      attempts++;

      return new Response(null, { status: 429, headers: { "retry-after": "60" } });
    },
  });

  expect((await request("https://example.test/source")).status).toBe(429);
  expect(attempts).toBe(1);
});

it("rechecks false conditional 404s without validators, never substituting the cached body", async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), "atlas-http-"));
  const url = "https://example.test/catalog.json";
  const attempts: Array<string | null> = [];

  try {
    const seed = createConditionalFetch({
      cacheDir,
      fetchImpl: async () => Response.json({ items: ["old"] }, { headers: { etag: '"v1"' } }),
    });

    await seed(url);

    const request = createConditionalFetch({
      cacheDir,
      fetchImpl: async (_url: string, options: RequestInit) => {
        const tag = new Headers(options.headers).get("if-none-match");

        attempts.push(tag);

        return tag
          ? new Response(null, { status: 404 })
          : Response.json({ items: ["new"] }, { headers: { etag: '"v2"' } });
      },
    });

    expect(await (await request(url)).json()).toEqual({ items: ["new"] });
    expect(attempts).toEqual(['"v1"', null]);

    let failures = 0;

    const missing = createConditionalFetch({
      cacheDir,
      fetchImpl: async () => {
        failures++;

        return new Response(null, { status: 404 });
      },
    });

    expect((await missing(url)).status).toBe(404);
    expect(failures).toBe(2);

    let denied = 0;

    const restricted = createConditionalFetch({
      cacheDir,
      fetchImpl: async () => {
        denied++;

        return new Response(null, { status: 403 });
      },
    });

    expect((await restricted(url)).status).toBe(403);
    expect(denied).toBe(1);
  } finally {
    await rm(cacheDir, { recursive: true, force: true });
  }
});
