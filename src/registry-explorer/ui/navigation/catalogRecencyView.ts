import {
  isRecencySort,
  RECENCY_WINDOWS,
  type RecencyDays,
} from "../../core/catalog/catalogRecency";
import type { CatalogRecency } from "../../core/registry.schema";
import { renderBrowseFacetPopover } from "./browseFacetPopover";
import { sidebarNavigationStyles } from "./sidebarNavigation.classes";
import { cn } from "../primitives/cn";
import { escapeHtml, renderExternalLink, toSafeExternalUrl } from "../renderSafety";

export function renderRecencyWindow(sort: string, days: RecencyDays | undefined): string {
  if (!isRecencySort(sort)) return "";
  const options = [{ value: undefined, label: "All time" }, ...RECENCY_WINDOWS];

  return renderBrowseFacetPopover(
    "Time range",
    options
      .map((option) => {
        const selected = option.value === days;

        return `<button type="button" class="${cn(sidebarNavigationStyles.row, sidebarNavigationStyles.rowWithoutIcon, selected && sidebarNavigationStyles.rowActive)}" data-recency-days="${option.value ?? "all"}" aria-pressed="${selected}"><span class="${sidebarNavigationStyles.label}">${option.label}</span></button>`;
      })
      .join(""),
    options.find((option) => option.value === days)?.label,
  );
}

export function renderRecencyDates(recency: CatalogRecency | undefined): string {
  const dates = [
    { label: "First seen", value: recency?.firstSeenAt },
    { label: "Changed", value: recency?.lastChangedAt },
    { label: "Published", value: recency?.publicationSource ? recency.publishedAt : undefined },
    { label: "Released", value: recency?.releaseSource ? recency.releasedAt : undefined },
  ].filter((entry) => entry.value && Number.isFinite(Date.parse(entry.value)));

  if (!dates.length) return "";

  return `<span class="flex flex-wrap gap-x-2 text-xs text-atlas-muted-foreground" data-recency-dates>${dates.map(({ label, value }) => `<span>${label} <time datetime="${escapeHtml(value ?? "")}">${escapeHtml(new Date(value ?? "").toISOString().slice(0, 10))}</time></span>`).join("")}</span>`;
}

export function renderReleaseSource(recency: CatalogRecency | undefined): string {
  if (
    !recency?.releasedAt ||
    !recency.releaseSource ||
    !Number.isFinite(Date.parse(recency.releasedAt))
  )
    return "";
  const url = releaseSourceUrl(recency.releaseSource);

  if (!url) return "";

  return renderExternalLink(
    url.href,
    "Release source",
    "text-xs text-atlas-muted-foreground hover:underline",
  );
}

function releaseSourceUrl(source: string): URL | null {
  const url = toSafeExternalUrl(source);

  if (!url || url.username || url.password || url.protocol !== "https:") return null;

  return url;
}
