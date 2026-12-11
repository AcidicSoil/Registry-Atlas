import { deepStrictEqual, ok } from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import type { Browser } from "playwright-core";
import {
  createChromiumCapture,
  launchResearchBrowser,
  type CapturedDemo,
} from "../src/research/chromiumCapture.ts";
import { createPublisherResearch } from "../src/research/publisherResearch.ts";
import { createScreenshotStore } from "../src/research/screenshotStore.ts";
import type { PublicResponse } from "../src/research/publicReader.ts";
import type { DemoCapture } from "../src/research/publisherInput.ts";

const fixtureUrl = "https://fixtures-ui.com/demo";

const viewport = { width: 390, height: 844 };

const fixture: DemoCapture = {
  url: fixtureUrl,
  viewport,
  state: {
    kind: "files-selected",
    inputLabel: "Choose demo files",
    files: 2,
    visibleText: "Selected 2 sample files",
  },
};

function checkPng(png: Buffer) {
  deepStrictEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  deepStrictEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [viewport.width, viewport.height]);
}

async function directCapture(browser: Browser, document: PublicResponse) {
  const context = await browser.newContext({
    viewport,
    serviceWorkers: "block",
    acceptDownloads: false,
  });

  try {
    await context.route("**/*", (route) =>
      route.fulfill({ status: 200, headers: { "content-type": "text/html" }, body: document.body }),
    );

    const page = await context.newPage();
    await page.goto(fixtureUrl, { waitUntil: "domcontentloaded" });

    await page.getByLabel("Choose demo files", { exact: true }).setInputFiles(
      [1, 2].map((index) => ({
        name: `atlas-sample-${index}.txt`,
        mimeType: "text/plain",
        buffer: Buffer.from("Sample file for an Ask Atlas demo."),
      })),
    );
    await page.getByText("Selected 2 sample files", { exact: true }).scrollIntoViewIfNeeded();

    return await page.screenshot({ animations: "disabled" });
  } finally {
    await context.close();
  }
}

async function timeCapture(capture: () => Promise<Buffer>) {
  const start = performance.now();

  const png = await capture();

  const milliseconds = performance.now() - start;
  checkPng(png);

  return { milliseconds, bytes: png.length };
}

function p95(samples: Array<{ milliseconds: number }>) {
  const times = samples.map(({ milliseconds }) => milliseconds).sort((a, b) => a - b);

  return times[Math.ceil(times.length * 0.95) - 1];
}

async function verifyFixture(browser: Browser, output: string) {
  const body = await readFile(new URL("./fixtures/file-upload.html", import.meta.url));

  const fixtureDocument = {
    url: new URL(fixtureUrl),
    headers: { "content-type": "text/html" },
    status: 200,
    body,
  };

  const capture = createChromiumCapture(browser, async () => fixtureDocument);

  async function captureWithAdapter(): Promise<CapturedDemo> {
    return capture(
      fixture,
      { publisher: "Fixtures UI", origin: fixtureUrl, sourceHosts: [] },
      AbortSignal.timeout(20_000),
    );
  }

  const first = await captureWithAdapter();
  deepStrictEqual(first.state, "Selected 2 sample files");
  await writeFile(output, first.png);
  await timeCapture(() => directCapture(browser, fixtureDocument));

  const direct = [];
  const adapter = [];

  for (let i = 0; i < 10; i++) {
    direct.push(await timeCapture(() => directCapture(browser, fixtureDocument)));
    adapter.push(await timeCapture(async () => (await captureWithAdapter()).png));
  }

  const overhead = p95(adapter) - p95(direct);
  console.log(JSON.stringify({ direct, adapter, overhead }));
  ok(overhead <= 500, "Capture adapter added more than 500 ms at p95");
}

async function verifyPublic(browser: Browser, output: string) {
  const screenshots = createScreenshotStore();

  const research = createPublisherResearch({
    capture: createChromiumCapture(browser),
    screenshots,
  });

  const uploadUrl = "https://uploadcn.dev/docs/components/file-upload";
  const start = performance.now();

  const upload = await research(
    "public-demo",
    {
      publisher: { publisher: "UploadCN", origin: uploadUrl },
      docsUrl: uploadUrl,
      requirements: [{ requirement: "Allows multiple files", phrase: "multiple files" }],
      demo: {
        url: "https://uploadcn.dev/view/basic-upload",
        viewport,
        state: { kind: "initial", visibleText: "Drop files here or click to browse" },
      },
    },
    AbortSignal.timeout(20_000),
  );

  console.log(JSON.stringify({ upload, milliseconds: performance.now() - start }));
  ok(upload.publisher === "UploadCN" && upload.documentation.status === "available");
  ok(upload.evidence[0]?.excerpt);
  ok(upload.capture.status === "available");
  const png = screenshots.read("public-demo", upload.capture.screenshot.artifactId);
  ok(png);
  checkPng(png);
  await writeFile(output, png);

  const context = await browser.newContext({ viewport });

  try {
    const page = await context.newPage();
    await page.goto("data:image/png;base64," + png.toString("base64"));

    const dimensions = await page.locator("img").evaluate((image: HTMLImageElement) => ({
      width: image.naturalWidth,
      height: image.naturalHeight,
    }));

    deepStrictEqual(dimensions, viewport);
  } finally {
    await context.close();
  }

  const avaraUrl = "https://avaraui.com/docs/nextjs/file-upload";

  const avara = await research(
    "public-demo",
    {
      publisher: { publisher: "Avara UI", origin: avaraUrl },
      docsUrl: avaraUrl,
      requirements: [
        { requirement: "Uploads files to storage", phrase: "does not upload anything" },
      ],
      demo: {
        url: "https://avaraui.com/view/file-upload",
        viewport,
        state: { kind: "initial", visibleText: "Uploaded to storage" },
      },
    },
    AbortSignal.timeout(6_500),
  );

  console.log(JSON.stringify({ avara }));
  ok(avara.publisher === "Avara UI" && avara.documentation.status === "available");
  ok(avara.evidence[0]?.excerpt);
  deepStrictEqual(avara.capture, { status: "unavailable" });
}

const [, , target, output] = process.argv;

ok(
  (target === "fixture" || target === "public") && output,
  "Use fixture or public with an output PNG filename",
);

const browser = await launchResearchBrowser();

try {
  await (target === "fixture" ? verifyFixture : verifyPublic)(browser, output);
} finally {
  await browser.close();
}
