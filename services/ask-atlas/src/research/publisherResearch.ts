import type { RawJsonInput } from "#app/registry-explorer/core/jsonInput";
import { load } from "cheerio";
import type { AssistantEvidence } from "#app/registry-explorer/core/assistant/assistantContracts";
import type { CaptureDemo } from "./chromiumCapture.ts";
import { readPublicPage, type ReadPublicPage } from "./publicReader.ts";
import { publisherJob, type PublisherJob, type ResearchResult } from "./publisherInput.ts";
import { publicWebUrl, scopedPublisherUrl } from "./publisherUrls.ts";
import type { ScreenshotStore } from "./screenshotStore.ts";

function documentEvidence(
  body: Buffer,
  sourceUrl: string,
  requirements: PublisherJob["requirements"],
) {
  const html = load(body.toString("utf8"));
  html("script, style, noscript, template, nav, footer, [hidden], [aria-hidden=true]").remove();
  const main = html("main, article").first();
  const root = main.length ? main : html("body");

  const blocks = root
    .find("p, li, h1, h2, h3, h4, td, dd")
    .toArray()
    .map((node) => html(node).text().replace(/\s+/g, " ").trim());

  const observedAt = new Date().toISOString();

  return requirements.map(({ requirement, phrase }): AssistantEvidence => {
    const excerpt = blocks.find((value) => value.toLowerCase().includes(phrase.toLowerCase()));

    return {
      sourceUrl,
      sourceType: "publisher-docs",
      observedAt,
      excerpt: excerpt?.slice(0, 500) ?? "",
      requirement,
      status: "unverified",
    };
  });
}

async function inspectDocumentation(job: PublisherJob, read: ReadPublicPage, signal: AbortSignal) {
  if (!job.docsUrl) return { documentation: { status: "not-requested" }, evidence: [] } as const;

  try {
    const response = await read(scopedPublisherUrl(job.docsUrl, job.publisher), {
      signal,
      publisher: job.publisher,
    });

    if (response.status < 200 || response.status >= 300)
      throw new Error("Documentation unavailable");

    const sourceUrl = response.url.href;

    return {
      documentation: { status: "available", sourceUrl },
      evidence: documentEvidence(response.body, sourceUrl, job.requirements),
    } as const;
  } catch {
    return { documentation: { status: "unavailable" }, evidence: [] } as const;
  }
}

async function capturePublisherDemo(
  job: PublisherJob,
  sessionId: string,
  capture: CaptureDemo,
  screenshots: ScreenshotStore,
  signal: AbortSignal,
): Promise<ResearchResult["capture"]> {
  if (!job.demo) return { status: "not-requested" };

  try {
    const image = await capture(job.demo, job.publisher, signal);
    signal.throwIfAborted();

    return { status: "available", screenshot: screenshots.save(sessionId, image) };
  } catch {
    return { status: "unavailable" };
  }
}

interface ResearchDependencies {
  capture: CaptureDemo;
  screenshots: ScreenshotStore;
  read?: ReadPublicPage;
}

export function createPublisherResearch({
  capture,
  screenshots,
  read = readPublicPage,
}: ResearchDependencies) {
  return async (
    sessionId: string,
    input: RawJsonInput,
    signal: AbortSignal,
  ): Promise<ResearchResult> => {
    const job = publisherJob.parse(input);
    const publisherUrl = publicWebUrl(job.publisher.origin).href;
    signal.throwIfAborted();

    const [documentation, screenshot] = await Promise.all([
      inspectDocumentation(job, read, signal),
      capturePublisherDemo(job, sessionId, capture, screenshots, signal),
    ]);

    return {
      publisher: job.publisher.publisher,
      publisherUrl,
      documentation: documentation.documentation,
      evidence: [...documentation.evidence],
      capture: screenshot,
    };
  };
}
