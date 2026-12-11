import { captureResourceHandler } from "./captureResources.ts";
import { chromium, type Browser, type Page } from "playwright-core";
import type { DemoCapture, PublisherScope } from "./publisherInput.ts";
import { readPublicPage, type ReadPublicPage } from "./publicReader.ts";
import { scopedPublisherUrl } from "./publisherUrls.ts";

export interface CapturedDemo {
  sourceUrl: string;
  viewport: DemoCapture["viewport"];
  state: string;
  capturedAt: string;
  png: Buffer;
}

export type CaptureDemo = (
  demo: DemoCapture,
  publisher: PublisherScope,
  signal: AbortSignal,
) => Promise<CapturedDemo>;

export function launchResearchBrowser() {
  return chromium.launch({
    chromiumSandbox: true,
    env: { PATH: process.env.PATH, LANG: "C.UTF-8", TMPDIR: process.env.TMPDIR },
    proxy: { server: "http://127.0.0.1:1", bypass: "<-loopback>" },
    args: [
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--disable-quic",
    ],
  });
}

async function renderState(page: Page, state: DemoCapture["state"]): Promise<string> {
  if (state.kind === "files-selected") {
    const files = Array.from({ length: state.files }, (_, index) => ({
      name: `atlas-sample-${index + 1}.txt`,
      mimeType: "text/plain",
      buffer: Buffer.from("Sample file for an Ask Atlas demo."),
    }));

    await page.getByLabel(state.inputLabel, { exact: true }).setInputFiles(files);
  }

  const target = page
    .getByText(state.visibleText, { exact: true })
    .filter({ visible: true })
    .first();

  await target.scrollIntoViewIfNeeded();

  return state.visibleText;
}

export function createChromiumCapture(
  browser: Browser,
  read: ReadPublicPage = readPublicPage,
): CaptureDemo {
  return async (demo, publisher, callerSignal) => {
    const resources = new AbortController();
    const signal = AbortSignal.any([callerSignal, resources.signal, AbortSignal.timeout(15_000)]);
    signal.throwIfAborted();
    const source = scopedPublisherUrl(demo.url, publisher);
    const document = await read(source, { signal, publisher });

    if (document.status < 200 || document.status >= 300) throw new Error("Demo page unavailable");

    const context = await browser.newContext({
      viewport: demo.viewport,
      acceptDownloads: false,
      serviceWorkers: "block",
    });

    const close = () => context.close({ reason: "Publisher capture ended" });

    const abort = () => {
      void close().catch(() => undefined);
    };

    signal.addEventListener("abort", abort, { once: true });

    try {
      signal.throwIfAborted();
      await context.route("**/*", captureResourceHandler({ document, publisher, read, signal }));
      await context.routeWebSocket("**/*", (socket) => socket.close());
      const page = await context.newPage();
      await page.goto(document.url.href, { waitUntil: "domcontentloaded" });
      const state = await renderState(page, demo.state);
      const sourceUrl = scopedPublisherUrl(page.url(), publisher).href;
      const png = await page.screenshot({ animations: "disabled" });

      return {
        sourceUrl,
        viewport: demo.viewport,
        state,
        capturedAt: new Date().toISOString(),
        png,
      };
    } finally {
      signal.removeEventListener("abort", abort);
      resources.abort();
      await close();
    }
  };
}
