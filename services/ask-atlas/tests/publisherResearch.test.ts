import { describe, expect, it } from "vitest";
import { createPublisherResearch } from "../src/research/publisherResearch.ts";
import { createScreenshotStore } from "../src/research/screenshotStore.ts";
import { readPublicPage, type ReadPublicPage } from "../src/research/publicReader.ts";
import type { CaptureDemo } from "../src/research/chromiumCapture.ts";

const publisher = { publisher: "Fixtures UI", origin: "https://fixtures-ui.com" };

const docsUrl = "https://fixtures-ui.com/docs";

const demo = {
  url: "https://fixtures-ui.com/demo",
  viewport: { width: 390, height: 844 },
  state: { kind: "initial", visibleText: "Choose demo files" },
};

const signal = new AbortController().signal;

const png = Buffer.from("screenshot-bytes");

const readDocs: ReadPublicPage = async (url) => ({
  url,
  status: 200,
  headers: { "content-type": "text/html" },
  body: Buffer.from(`
    <nav><p>Supports multiple files in the menu.</p></nav>
    <main>
      <p hidden>Supports multiple files in hidden text.</p>
      <p aria-hidden="true">Supports multiple files in another hidden branch.</p>
      <p>This version does not support <strong>multiple files</strong>.</p>
      <p>Choose a file to see its preview.</p>
      <script>const promise = "Uploads directories";</script>
    </main>
  `),
});

const captureDemo: CaptureDemo = async (input) => ({
  sourceUrl: input.url,
  viewport: input.viewport,
  state: input.state.visibleText,
  capturedAt: "2026-12-10T18:00:00Z",
  png,
});

describe("publisher research", () => {
  it("preserves publisher provenance and gives only the owning session the captured image", async () => {
    let now = 0;
    const screenshots = createScreenshotStore(() => now);
    const research = createPublisherResearch({ read: readDocs, capture: captureDemo, screenshots });

    const result = await research(
      "session-a",
      {
        publisher,
        docsUrl,
        demo,
        requirements: [
          { requirement: "Select several files", phrase: "multiple files" },
          { requirement: "Upload directories", phrase: "uploads directories" },
        ],
      },
      signal,
    );

    expect(result.publisher).toBe("Fixtures UI");
    expect(result.publisherUrl).toBe("https://fixtures-ui.com/");
    expect(result.documentation).toEqual({ status: "available", sourceUrl: docsUrl });
    expect(result.evidence).toMatchObject([
      {
        sourceUrl: docsUrl,
        sourceType: "publisher-docs",
        excerpt: "This version does not support multiple files.",
        requirement: "Select several files",
        status: "unverified",
      },
      { excerpt: "", requirement: "Upload directories", status: "unverified" },
    ]);
    expect(result.capture.status).toBe("available");

    if (result.capture.status !== "available") throw new Error("Expected a captured image");
    const screenshot = result.capture.screenshot;
    expect(screenshot).toMatchObject({
      sourceUrl: demo.url,
      viewport: demo.viewport,
      state: "Choose demo files",
      capturedAt: "2026-12-10T18:00:00Z",
    });
    expect(screenshots.read("session-b", screenshot.artifactId)).toBeUndefined();
    expect(screenshots.read("session-a", screenshot.artifactId)).toEqual(png);
    now += 10 * 60_000;
    expect(screenshots.read("session-a", screenshot.artifactId)).toBeUndefined();
  });

  it("returns available documentation when a demo fails", async () => {
    const research = createPublisherResearch({
      read: readDocs,
      capture: async () => {
        throw new Error("The requested state did not appear");
      },
      screenshots: createScreenshotStore(),
    });

    const result = await research("session-a", { publisher, docsUrl, demo }, signal);
    expect(result).toMatchObject({
      publisher: "Fixtures UI",
      documentation: { sourceUrl: docsUrl },
      capture: { status: "unavailable" },
    });
    expect(result.capture).not.toHaveProperty("screenshot");
  });

  it("keeps published documentation for a docs-only job", async () => {
    const research = createPublisherResearch({
      read: readDocs,
      capture: captureDemo,
      screenshots: createScreenshotStore(),
    });

    const result = await research("session-a", { publisher, docsUrl }, signal);

    expect(result.documentation).toEqual({ status: "available", sourceUrl: docsUrl });
    expect(result.capture).toEqual({ status: "not-requested" });
  });

  it("keeps completed evidence when a pending capture is cancelled", async () => {
    const controller = new AbortController();

    const research = createPublisherResearch({
      read: readDocs,
      capture: async (_, _publisher, captureSignal) => {
        await new Promise<void>((resolve) => {
          captureSignal.addEventListener("abort", () => resolve(), { once: true });
        });
        captureSignal.throwIfAborted();
        throw new Error("Expected cancellation");
      },
      screenshots: createScreenshotStore(),
    });

    const pending = research("session-a", { publisher, docsUrl, demo }, controller.signal);
    controller.abort();
    const result = await pending;

    expect(result.documentation).toEqual({ status: "available", sourceUrl: docsUrl });
    expect(result.capture).toEqual({ status: "unavailable" });
  });

  it("rejects a document outside the requested publisher hosts", async () => {
    const read: ReadPublicPage = async () => {
      throw new Error("The scoped URL should have failed before reaching the reader");
    };

    const research = createPublisherResearch({
      read,
      capture: captureDemo,
      screenshots: createScreenshotStore(),
    });

    const result = await research(
      "session-a",
      { publisher, docsUrl: "https://unrelated-ui.com/docs" },
      signal,
    );

    expect(result.documentation).toEqual({ status: "unavailable" });
    expect(result.evidence).toEqual([]);
  });
});

describe("public publisher reader", () => {
  it.each([
    "https://127.0.0.1/docs",
    "http://[::1]/",
    "http://localhost/",
    "file:///robots.txt",
    "https://example.com:8123/docs",
    "https://user:password@example.com/docs",
  ])("rejects %s before issuing an HTTP request", async (source) => {
    await expect(readPublicPage(new URL(source), { signal })).rejects.toThrow(
      "Research requires a public",
    );
  });
});
