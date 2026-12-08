import { z } from "zod";

const instant = z.iso.datetime({ offset: true });

const score = z.number().min(0).max(100);

const rate = z.number().min(0).max(1);

const healthSchema = z.object({
  schemaVersion: z.literal(1),
  scoreVersion: z.number().int().positive(),
  status: z.enum(["observing", "healthy", "degraded", "unavailable"]),
  statusReason: z.object({ code: z.string().max(200), message: z.string().max(1000) }).optional(),
  score: score.optional(),
  breakdown: z
    .object({ reliability: score, correctness: score, installability: score, hygiene: score })
    .optional(),
  availability7d: rate.optional(),
  availability30d: rate.optional(),
  firstObservedAt: instant.nullish(),
  checkedAt: instant,
  lastSuccessfulCheck: instant.nullish(),
  monitoringLimited: z.boolean().optional(),
  hidden: z.boolean().optional(),
});

const rankingSchema = z.object({
  version: z.number().int().positive(),
  score,
  itemCount: z.number().int().nonnegative(),
});

export function registryHealth(registry, now = Date.now()) {
  const health = healthSchema.safeParse(registry?.health);
  const ranking = rankingSchema.safeParse(registry?.ranking);
  const age = health.success ? now - Date.parse(health.data.checkedAt) : Infinity;

  return {
    upstream_health: health.success ? health.data : null,
    upstream_ranking: ranking.success ? ranking.data : null,
    health_fresh: age >= 0 && age <= 6 * 60 * 60 * 1000,
  };
}

export function prioritizeRegistryChecks(registries, previous, now) {
  const priority = (registry) => {
    const health = registryHealth(registry, now);

    if (!health.health_fresh || health.upstream_health.monitoringLimited) return 2;

    if (health.upstream_health.status === "healthy")
      return previous[registry.name]?.status === "available" ? 1 : 0;

    return health.upstream_health.status === "unavailable" ? 3 : 2;
  };

  return [...registries].sort((a, b) => priority(a) - priority(b));
}

export function catalogCompleteness(catalog, registry, previous, now) {
  const count = new Set(catalog.items.filter((item) => item?.name).map((item) => item.name)).size;
  const pagination = catalog.pagination;

  if (
    pagination?.hasMore === true ||
    pagination?.next ||
    pagination?.nextCursor ||
    (Number.isFinite(pagination?.total) && pagination.total > count)
  )
    return "incomplete-catalog";

  const health = registryHealth(registry, now);

  if (
    health.health_fresh &&
    health.upstream_ranking &&
    previous?.item_count > count &&
    health.upstream_ranking.itemCount > count
  )
    return "catalog-count-disagreement";

  return null;
}

export function reconcileRegistryHealth(registry, evidence, failure, attempts, now) {
  const health = registryHealth(registry, now);
  const upstream = health.health_fresh ? health.upstream_health : null;
  const localStatus = evidence?.status ?? "unavailable";
  let disposition = localStatus === "available" ? "verified" : "local-failure";

  if (upstream?.monitoringLimited) disposition = "monitoring-limited";
  else if (upstream?.status === "healthy" && localStatus !== "available")
    disposition = "healthy-local-failure";
  else if (upstream?.status === "unavailable" && localStatus === "available")
    disposition = "upstream-local-disagreement";
  else if (failure && ["http-401", "http-402", "http-403"].includes(failure.reason))
    disposition = "access-restricted";
  else if (failure && ["incomplete-catalog", "catalog-count-disagreement"].includes(failure.reason))
    disposition = "incomplete-catalog";

  return {
    ...health,
    local_status: localStatus,
    last_verified_at: evidence?.synced_at ?? null,
    checked_at: new Date(now).toISOString(),
    disposition,
    failure_reason: failure?.reason ?? null,
    upstream_item_count: health.upstream_ranking?.itemCount ?? null,
    local_item_count: evidence?.item_count ?? null,
    attempts,
  };
}

export function projectRegistryMonitoring(record, reconciliation) {
  if (!reconciliation) return record;

  return { ...record, status: { ...record.status, registry_monitoring: reconciliation } };
}
