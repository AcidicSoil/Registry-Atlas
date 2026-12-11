import type { AssistantCard } from "../../data/assistantClient";
import { catalogRoutePath, parseCatalogRoute } from "../../core/routes/catalogRoutes";
import { toSafeExternalUrl } from "../renderSafety";

type Candidate = AssistantCard["candidate"];

type Evidence = AssistantCard["evidence"][number];

type Screenshot = AssistantCard["screenshots"][number];

export type LoadScreenshot = (artifactId: string, signal: AbortSignal) => Promise<Blob>;

const evidenceLabels = {
  supported: "Supported",
  contradicted: "Contradicted",
  unverified: "Unverified",
} satisfies Record<Evidence["status"], string>;

export function assistantElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);

  element.className = className;

  if (text !== undefined) element.textContent = text;

  return element;
}

function publisherUrl(value: string): URL | null {
  const url = toSafeExternalUrl(value);

  if (!url || url.username || url.password) return null;

  return url;
}

function atlasItemHref(
  candidate: Extract<Candidate, { kind: "atlas" }>,
  basePath: string,
): string | null {
  const route =
    parseCatalogRoute(candidate.routePath, basePath) ?? parseCatalogRoute(candidate.routePath);

  if (
    !route ||
    !("slug" in route) ||
    route.slug !== candidate.slug ||
    route.namespace !== candidate.namespace
  ) {
    return null;
  }

  const href = catalogRoutePath(route, basePath);

  return [href, catalogRoutePath(route)].includes(candidate.routePath) ? href : null;
}

export function assistantResultHref(
  candidate: Candidate,
  generation: string,
  basePath: string,
): string | null {
  if (candidate.kind === "web") return publisherUrl(candidate.sourceUrl)?.href ?? null;

  return candidate.generation === generation ? atlasItemHref(candidate, basePath) : null;
}

function configureExternalLink(link: HTMLAnchorElement, url: URL): void {
  link.href = url.href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
}

function citation(sourceUrl: string): HTMLAnchorElement | null {
  const url = publisherUrl(sourceUrl);

  if (!url) return null;

  const link = assistantElement(
    "a",
    "break-all text-sm underline underline-offset-2",
    url.hostname,
  );

  configureExternalLink(link, url);

  return link;
}

function evidenceRow(evidence: Evidence): HTMLElement {
  const row = assistantElement("li", "grid gap-1 border-t border-atlas-border pt-2");
  const requirement = assistantElement("strong", "text-sm", evidence.requirement);

  const status = assistantElement(
    "span",
    "text-xs text-atlas-muted-foreground",
    evidenceLabels[evidence.status],
  );

  const excerpt = assistantElement(
    "p",
    "m-0 whitespace-pre-wrap break-words text-sm",
    evidence.excerpt,
  );

  const source = citation(evidence.sourceUrl);

  row.append(requirement, status, excerpt);

  if (source) row.append(source);

  return row;
}

function setScreenshotSource(image: HTMLImageElement, blob: Blob): () => void {
  const url = URL.createObjectURL(blob);

  image.src = url;

  return () => URL.revokeObjectURL(url);
}

function screenshotPreview(screenshot: Screenshot, loadScreenshot: LoadScreenshot): HTMLElement {
  const preview = assistantElement(
    "details",
    "grid gap-2 rounded-md border border-atlas-border px-2 py-1",
  );

  const label =
    screenshot.viewport.width + " × " + screenshot.viewport.height + " · " + screenshot.state;

  const toggle = assistantElement(
    "summary",
    "cursor-pointer break-words py-1 text-sm",
    "Screenshot · " + label,
  );

  const status = assistantElement("p", "my-1 text-sm text-atlas-muted-foreground");
  const source = citation(screenshot.sourceUrl);

  preview.setAttribute("data-assistant-screenshot", "");
  status.setAttribute("role", "status");
  preview.append(toggle, status);

  if (source) preview.append(source);

  let controller: AbortController | undefined;
  let releaseImage: (() => void) | undefined;
  let image: HTMLImageElement | undefined;

  function resetPreview(): void {
    controller?.abort();
    controller = undefined;
    image?.remove();
    image = undefined;

    releaseImage?.();
    releaseImage = undefined;
  }

  async function showScreenshot(request: AbortController): Promise<void> {
    status.textContent = "Loading screenshot…";

    try {
      const blob = await loadScreenshot(screenshot.artifactId, request.signal);

      if (request.signal.aborted) return;

      image = assistantElement("img", "my-2 max-h-96 w-full rounded-md object-contain");
      image.alt = label;
      releaseImage = setScreenshotSource(image, blob);
      image.addEventListener(
        "error",
        () => {
          resetPreview();
          status.textContent = "Screenshot unavailable.";
        },
        { once: true },
      );
      preview.append(image);
      status.textContent = "";
    } catch {
      if (!request.signal.aborted) status.textContent = "Screenshot unavailable.";
    }
  }

  preview.addEventListener("assistant-close", () => {
    resetPreview();
    preview.open = false;
  });
  preview.addEventListener("toggle", () => {
    if (preview.open) {
      controller = new AbortController();
      void showScreenshot(controller);
    } else {
      resetPreview();
    }
  });

  return preview;
}

export function createAssistantCard(
  generation: string,
  basePath: string,
  loadScreenshot: LoadScreenshot,
) {
  const element = assistantElement(
    "article",
    "grid gap-2 rounded-lg border border-atlas-border bg-atlas-card p-3",
  );

  const heading = assistantElement("h3", "m-0 break-words text-sm");
  const openLink = assistantElement("a", "break-words underline underline-offset-2");
  const unavailable = assistantElement("span", "break-words");

  const meta = assistantElement(
    "p",
    "m-0 break-words text-xs text-atlas-muted-foreground empty:hidden",
  );

  const description = assistantElement("p", "m-0 break-words text-sm empty:hidden");
  const evidence = assistantElement("ul", "m-0 grid list-none gap-2 p-0 empty:hidden");
  const previews = assistantElement("div", "grid gap-2 empty:hidden");
  const renderedEvidence = new Set<string>();
  const renderedScreenshots = new Set<string>();

  heading.append(openLink, unavailable);
  element.append(heading, meta, description, evidence, previews);

  function updateCandidate(candidate: Candidate): void {
    const href = assistantResultHref(candidate, generation, basePath);

    openLink.hidden = !href;
    unavailable.hidden = Boolean(href);
    openLink.textContent = candidate.title;
    unavailable.textContent = candidate.title;

    if (href) openLink.setAttribute("href", href);
    else openLink.removeAttribute("href");

    if (candidate.kind === "web") {
      openLink.target = "_blank";
      openLink.rel = "noopener noreferrer";
      meta.textContent = publisherUrl(candidate.publisherUrl)?.hostname ?? "Web result";
      description.textContent = "";
    } else {
      openLink.removeAttribute("target");
      openLink.removeAttribute("rel");
      meta.textContent = candidate.namespace;
      description.textContent = candidate.description ?? "";
    }
  }

  function update(card: AssistantCard): void {
    updateCandidate(card.candidate);

    for (const source of card.evidence) {
      const key = JSON.stringify(source);

      if (renderedEvidence.has(key)) continue;
      renderedEvidence.add(key);
      evidence.append(evidenceRow(source));
    }

    for (const screenshot of card.screenshots) {
      if (renderedScreenshots.has(screenshot.artifactId)) continue;
      renderedScreenshots.add(screenshot.artifactId);
      previews.append(screenshotPreview(screenshot, loadScreenshot));
    }
  }

  return { element, update };
}
