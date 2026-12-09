import { isSafeRegistryItemName, resolveRegistryItemRoute } from "../routes/itemRoutes.ts";
import type { BatchInstallCommandState, InstallActionState } from "../registry.schema.ts";

const NAMESPACE_PATTERN = /^@?[a-z0-9][a-z0-9_-]*$/;

export interface InstallActionInput {
  namespace: string | undefined | null;
  itemSlug: string | undefined | null;
  routeEligible: boolean;
  registryUrlTemplate?: string | undefined | null;
  rawItemUrl?: string | undefined | null;
  isFallbackCandidate?: boolean;
  fallbackReason?: string;
}

export function buildInstallToken(namespace: string, itemSlug: string): string | null {
  const normalizedNamespace = normalizeNamespace(namespace);
  const slug = itemSlug.trim();

  if (!normalizedNamespace || !isSafeRegistryItemName(slug)) {
    return null;
  }

  return `${normalizedNamespace}/${slug}`;
}

export function buildSingleInstallCommand(token: string): string | null {
  if (!isValidInstallToken(token)) return null;

  return `npx shadcn@latest add ${token}`;
}

export function buildInspectCommand(token: string): string | null {
  if (!isValidInstallToken(token)) return null;

  return `npx shadcn@latest view ${token}`;
}

function invalidInstallIdentity(namespace: string, slug: string): string | null {
  if (!namespace) return "Missing registry namespace.";

  if (!normalizeNamespace(namespace)) return "Invalid registry namespace.";

  if (!slug) return "Missing item slug.";

  if (!isSafeRegistryItemName(slug)) return "Invalid item slug.";

  return null;
}

function missingRegistryRouteReason(input: InstallActionInput): string | null {
  if (!input.routeEligible) return "Item is not route eligible in the validated registry catalog.";

  if (!input.registryUrlTemplate?.trim() && !input.rawItemUrl?.trim()) {
    return "Registry mirror/template is unavailable.";
  }

  return null;
}

function unavailableInstallReason(input: InstallActionInput): string | null {
  if (input.isFallbackCandidate) {
    return input.fallbackReason ?? "Inferred/fallback candidate; install command unavailable.";
  }

  return (
    invalidInstallIdentity(input.namespace?.trim() ?? "", input.itemSlug?.trim() ?? "") ??
    missingRegistryRouteReason(input)
  );
}

export function getInstallActionState(input: InstallActionInput): InstallActionState {
  const unavailable = unavailableInstallReason(input);

  if (unavailable) return disabled(unavailable);
  const namespace = input.namespace!.trim();
  const slug = input.itemSlug!.trim();
  const template = input.registryUrlTemplate?.trim() ?? "";

  const token = buildInstallToken(namespace, slug);

  if (!token) return disabled("Invalid install token.");

  const route = resolveRegistryItemRoute(
    normalizeNamespace(namespace) ?? "",
    template,
    slug,
    input.rawItemUrl,
  );

  if (route.status !== "available") {
    return disabled(disabledReasonForRoute(route.status));
  }

  return availableInstallAction(token, route.url);
}

function availableInstallAction(token: string, url: string): InstallActionState {
  const installCommand = buildSingleInstallCommand(token);
  const inspectCommand = buildInspectCommand(token);

  if (!installCommand || !inspectCommand) return disabled("Invalid install token.");

  return {
    status: "enabled",
    token,
    installCommand,
    inspectCommand,
    route: url,
    disabledReason: null,
  };
}

export function buildBatchInstallCommand(tokens: readonly string[]): string | null {
  const deduped = dedupeInstallTokens(tokens);

  if (deduped.length === 0) return null;

  return `npx shadcn@latest add ${deduped.join(" ")}`;
}

export function buildBatchInstallCommandState(tokens: readonly string[]): BatchInstallCommandState {
  const deduped = dedupeInstallTokens(tokens);
  const command = buildBatchInstallCommand(deduped);

  return {
    status: command ? "enabled" : "disabled",
    command,
    disabledReason: command ? null : "Queue is empty or contains no eligible install tokens.",
    tokens: deduped,
  };
}

export function dedupeInstallTokens(tokens: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  tokens.forEach((token) => {
    const normalized = normalizeInstallToken(token);

    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    result.push(normalized);
  });

  return result;
}

export function isValidInstallToken(token: string): boolean {
  const trimmed = token.trim();
  const separator = trimmed.indexOf("/");

  if (separator <= 1) return false;

  const namespace = trimmed.slice(0, separator);
  const itemName = trimmed.slice(separator + 1);

  return (
    namespace.startsWith("@") &&
    normalizeNamespace(namespace) === namespace &&
    isSafeRegistryItemName(itemName)
  );
}

function normalizeInstallToken(token: string): string | null {
  const trimmed = token.trim();

  if (!isValidInstallToken(trimmed)) return null;

  return trimmed;
}

function normalizeNamespace(namespace: string): string | null {
  const trimmed = namespace.trim();

  if (!NAMESPACE_PATTERN.test(trimmed)) return null;

  const withoutAt = trimmed.replace(/^@+/, "");

  if (!withoutAt || !/^[a-z0-9][a-z0-9_-]*$/.test(withoutAt)) return null;

  return `@${withoutAt}`;
}

function disabled(disabledReason: string): InstallActionState {
  return {
    status: "disabled",
    token: null,
    installCommand: null,
    inspectCommand: null,
    route: null,
    disabledReason,
  };
}

function disabledReasonForRoute(status: string): string {
  if (status === "invalid-template") return "Registry route template is invalid.";

  if (status === "invalid-url") return "Resolved item route URL is invalid.";

  if (status === "catalog-not-verified") return "Catalog is not verified.";

  if (status === "unresolved-template")
    return "Registry route template has unresolved placeholders.";

  if (status === "missing-item-slug") return "Missing item slug.";

  if (status === "invalid-item-slug") return "Invalid item slug.";

  return "Item route unavailable.";
}
