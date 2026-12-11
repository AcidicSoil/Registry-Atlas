import type { Route } from "playwright-core";
import type { PublisherScope } from "./publisherInput.ts";
import { type PublicResponse, type ReadPublicPage, redirectLocation } from "./publicReader.ts";
import { publicWebUrl } from "./publisherUrls.ts";

const maxConcurrentRequests = 8;

const maxRequests = 128;

const maxBytes = 24 * 1024 * 1024;

const responseHeaderNames = new Set([
  "access-control-allow-credentials",
  "access-control-allow-origin",
  "content-encoding",
  "content-security-policy",
  "content-type",
  "cross-origin-embedder-policy",
  "cross-origin-opener-policy",
  "cross-origin-resource-policy",
  "referrer-policy",
  "x-content-type-options",
]);

function responseHeaders(response: PublicResponse) {
  const headers: Record<string, string> = {};

  for (const [name, value] of Object.entries(response.headers)) {
    if (value && responseHeaderNames.has(name)) {
      headers[name] = Array.isArray(value) ? value.join(", ") : value;
    }
  }

  return headers;
}

interface CaptureResources {
  document: PublicResponse;
  publisher: PublisherScope;
  read: ReadPublicPage;
  signal: AbortSignal;
}

export function captureResourceHandler({ document, publisher, read, signal }: CaptureResources) {
  const pending = new Set<Promise<void>>();
  let bytesRemaining = maxBytes - document.body.length;
  let requestsRemaining = maxRequests;

  function consumeBytes(bytes: number) {
    bytesRemaining -= bytes;

    if (bytesRemaining < 0) throw new Error("Demo exceeded the download budget");
  }

  async function fulfill(route: Route) {
    const request = route.request();
    const url = publicWebUrl(request.url());
    const isDocument = request.isNavigationRequest();

    const response =
      isDocument && url.href === document.url.href
        ? document
        : await read(url, {
            signal,
            publisher: isDocument ? publisher : undefined,
            mode: "manual",
            consumeBytes,
          });

    if (redirectLocation(response)) throw new Error("Demo secondary resource redirected");
    await route.fulfill({
      status: response.status,
      headers: responseHeaders(response),
      body: response.body,
    });
  }

  return async (route: Route) => {
    try {
      if (--requestsRemaining < 0 || route.request().method() !== "GET") {
        await route.abort("blockedbyclient");

        return;
      }

      while (pending.size >= maxConcurrentRequests) {
        await Promise.race(pending);
      }

      signal.throwIfAborted();

      const active = fulfill(route).catch(async () => {
        await route.abort("blockedbyclient").catch(() => undefined);
      });

      pending.add(active);

      try {
        await active;
      } finally {
        pending.delete(active);
      }
    } catch {
      await route.abort("blockedbyclient").catch(() => undefined);
    }
  };
}
