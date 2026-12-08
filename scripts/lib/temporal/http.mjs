import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

const MAX_ENTRY = 8 * 1024 * 1024;

const MAX_WAIT = 2000;

const entrySchema = z.object({
  url: z.url(),
  body: z.string(),
  etag: z.string().nullable(),
  modified: z.string().nullable(),
});

async function readEntry(path) {
  if (!path) return null;

  try {
    return entrySchema.parse(JSON.parse(await readFile(path, "utf8")));
  } catch {
    return null;
  }
}

function responseFromEntry(entry) {
  const response = new Response(entry.body, {
    status: 200,
    headers: { "content-type": "application/json" },
  });

  Object.defineProperty(response, "url", { value: entry.url });

  return response;
}

async function limitedText(response) {
  const reader = response.clone().body?.getReader();

  if (!reader) return null;
  const chunks = [];
  let bytes = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();

      if (done) break;
      bytes += value.byteLength;

      if (bytes > MAX_ENTRY) return null;
      chunks.push(value);
    }

    return Buffer.concat(chunks).toString("utf8");
  } finally {
    void reader.cancel().catch(() => {});
  }
}

async function storeEntry(path, url, response) {
  if (!path || response.status !== 200) return;
  const etag = response.headers.get("etag");
  const modified = response.headers.get("last-modified");

  if (
    (!etag && !modified) ||
    response.headers.get("cache-control")?.match(/(?:no-store|private)/i) ||
    response.headers.get("vary") === "*"
  ) {
    await rm(path, { force: true });

    return;
  }

  const body = await limitedText(response);

  if (body === null) return;
  const temp = path + "." + randomUUID();

  try {
    JSON.parse(body);
    await writeFile(temp, JSON.stringify({ url: response.url || url, body, etag, modified }), {
      mode: 0o600,
    });
    await rename(temp, path);
  } catch {
    await rm(temp, { force: true }).catch(() => {});
  }
}

function retryDelay(response, now) {
  if (response && response.status !== 429 && response.status < 500) return null;
  const retry = response?.headers.get("retry-after");

  if (!retry) return 500;
  const seconds = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - now;

  if (!Number.isFinite(seconds) || seconds > MAX_WAIT) return null;

  return Math.max(500, seconds);
}

export function createConditionalFetch({
  cacheDir,
  fetchImpl = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  timeoutMs = 8000,
} = {}) {
  return async (url, options = {}) => {
    const headers = new Headers(options.headers);
    const cacheable = cacheDir && !headers.has("authorization") && !headers.has("cookie");

    const path = cacheable
      ? join(cacheDir, createHash("sha256").update(url).digest("hex") + ".json")
      : null;

    if (path) await mkdir(cacheDir, { recursive: true, mode: 0o700 }).catch(() => {});
    const cached = await readEntry(path);

    if (cached?.etag) headers.set("if-none-match", cached.etag);

    if (cached?.modified) headers.set("if-modified-since", cached.modified);

    for (let attempt = 0; attempt < 2; attempt++) {
      let response;

      try {
        response = await fetchImpl(url, {
          ...options,
          headers,
          signal: options.signal ?? AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (attempt || options.signal?.aborted) throw error;
        await sleep(500);
        continue;
      }

      if (response.status === 304 && cached) {
        if (!response.url || response.url === cached.url) return responseFromEntry(cached);
        headers.delete("if-none-match");
        headers.delete("if-modified-since");

        if (attempt === 0) continue;
      }

      if (
        attempt === 0 &&
        !options.signal?.aborted &&
        cached &&
        (cached.etag || cached.modified) &&
        [404, 412].includes(response.status)
      ) {
        headers.delete("if-none-match");
        headers.delete("if-modified-since");
        void response.body?.cancel().catch(() => {});
        continue;
      }

      const delay =
        attempt === 0 && !options.signal?.aborted ? retryDelay(response, Date.now()) : null;

      if (delay !== null) {
        void response.body?.cancel().catch(() => {});
        await sleep(delay);
        continue;
      }

      await storeEntry(path, url, response).catch(() => {});

      return response;
    }

    throw Error("request-attempts-exhausted");
  };
}

export async function pruneConditionalCache(cacheDir, maxBytes = 256 * 1024 * 1024) {
  if (!cacheDir) return;

  try {
    const entries = await readdir(cacheDir);
    const records = [];

    for (const name of entries) {
      if (!/^[0-9a-f]{64}\.json$/.test(name)) continue;
      const path = join(cacheDir, name);
      const info = await stat(path).catch(() => null);

      if (info?.isFile()) records.push({ path, size: info.size, at: info.mtimeMs });
    }

    records.sort((a, b) => b.at - a.at || a.path.localeCompare(b.path));
    let total = 0;

    for (const record of records) {
      total += record.size;

      if (total > maxBytes || record.at < Date.now() - 30 * 86400000)
        await rm(record.path, { force: true });
    }
  } catch {
    // The HTTP cache is optional; catalog synchronization remains authoritative.
  }
}
