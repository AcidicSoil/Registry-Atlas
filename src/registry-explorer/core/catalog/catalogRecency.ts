import type { CatalogRecency } from "../registry.schema";
import type { RawJsonInput } from "../jsonInput";
import { isInputObject, isInputString } from "../inputChecks";

export type RecencySort =
  | "recently-added"
  | "recently-updated"
  | "recently-published"
  | "recently-released";

export const RECENCY_SORT_OPTIONS: ReadonlyArray<{ value: RecencySort; label: string }> = [
  { value: "recently-added", label: "Recently added" },
  { value: "recently-updated", label: "Recently updated" },
  { value: "recently-published", label: "Recently published" },
  { value: "recently-released", label: "Recently released" },
];

export function isRecencySort(value: string | null): value is RecencySort {
  return RECENCY_SORT_OPTIONS.some((option) => option.value === value);
}

function dateValue(value: RawJsonInput): string | undefined {
  if (!isInputString(value) || !Number.isFinite(Date.parse(value))) return undefined;

  return new Date(value).toISOString();
}

export function parseCatalogRecency(value: RawJsonInput): CatalogRecency | undefined {
  if (!isInputObject(value) || !value || Array.isArray(value)) return undefined;
  // SAFETY: The guard above establishes a non-array JSON object.
  const record = value as Record<string, RawJsonInput>;

  const publicationSource = isInputString(record.publicationSource)
    ? record.publicationSource
    : undefined;

  const releaseSource = isInputString(record.releaseSource) ? record.releaseSource : undefined;

  return {
    releasedAt: releaseSource ? dateValue(record.releasedAt) : undefined,
    releaseSource,
    releaseSubject: isInputString(record.releaseSubject) ? record.releaseSubject : undefined,
    firstSeenAt: dateValue(record.firstSeenAt),
    firstSeenSource: isInputString(record.firstSeenSource) ? record.firstSeenSource : undefined,
    lastSeenAt: dateValue(record.lastSeenAt),
    lastChangedAt: dateValue(record.lastChangedAt),
    publishedAt: publicationSource ? dateValue(record.publishedAt) : undefined,
    publicationSource,
  };
}

export function recencyDate(
  value: CatalogRecency | undefined,
  sort: RecencySort,
): string | undefined {
  if (sort === "recently-added") return value?.firstSeenAt;

  if (sort === "recently-updated") return value?.lastChangedAt;

  if (sort === "recently-released") return value?.releaseSource ? value.releasedAt : undefined;

  return value?.publicationSource ? value.publishedAt : undefined;
}

export function compareRecency(
  a: CatalogRecency | undefined,
  b: CatalogRecency | undefined,
  sort: RecencySort,
): number {
  const left = Date.parse(recencyDate(a, sort) ?? "");
  const right = Date.parse(recencyDate(b, sort) ?? "");

  if (!Number.isFinite(left)) return Number.isFinite(right) ? 1 : 0;

  if (!Number.isFinite(right)) return -1;

  return right - left;
}

export type RecencyDays = 1 | 7 | 30 | 90;

export const RECENCY_WINDOWS: ReadonlyArray<{ value: RecencyDays; label: string }> = [
  { value: 1, label: "Last 24 hours" },
  { value: 7, label: "Last 7 days" },
  { value: 30, label: "Last 30 days" },
  { value: 90, label: "Last 90 days" },
];

export function parseRecencyDays(value: string | null): RecencyDays | undefined {
  return RECENCY_WINDOWS.find((option) => String(option.value) === value)?.value;
}

export function matchesRecencyWindow(
  recency: CatalogRecency | undefined,
  sort: string,
  days: RecencyDays | undefined,
  now: number,
): boolean {
  if (!days || !isRecencySort(sort)) return true;
  const date = Date.parse(recencyDate(recency, sort) ?? "");

  return date >= now - days * 86400000 && date <= now;
}
