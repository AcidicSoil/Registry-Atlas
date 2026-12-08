import { z } from "zod";
import type { RawJsonInput } from "./jsonInput";

const healthStatuses = ["healthy", "degraded", "unavailable", "observing"] as const;

const healthSchema = z.object({
  schemaVersion: z.literal(1),
  status: z.enum(healthStatuses),
  checkedAt: z.iso.datetime({ offset: true }),
  score: z.number().min(0).max(100).nullish(),
  hidden: z.boolean().optional(),
  monitoringLimited: z.boolean().optional(),
});

const rankSchema = z.object({
  version: z.literal(1),
  score: z.number().min(0).max(100),
  itemCount: z.number().int().nonnegative(),
});

const envelope = z.object({ upstream_health: z.unknown(), upstream_ranking: z.unknown() });

export type RegistryHealthStatus = (typeof healthStatuses)[number] | "unknown";

export const REGISTRY_HEALTH_LABELS: Record<RegistryHealthStatus, string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  unavailable: "Unavailable",
  observing: "Observing",
  unknown: "Unknown",
};

export interface RegistryMonitoring {
  health?: Omit<z.infer<typeof healthSchema>, "schemaVersion">;
  ranking?: Omit<z.infer<typeof rankSchema>, "version">;
}

export function parseRegistryMonitoring(input: RawJsonInput): RegistryMonitoring | undefined {
  const parsed = envelope.safeParse(input);

  if (!parsed.success) return undefined;
  const health = healthSchema.safeParse(parsed.data.upstream_health);
  const ranking = rankSchema.safeParse(parsed.data.upstream_ranking);

  return {
    health: health.success ? health.data : undefined,
    ranking: ranking.success ? ranking.data : undefined,
  };
}

export function isRegistryHealthStatus(value: RawJsonInput): value is RegistryHealthStatus {
  return z.enum([...healthStatuses, "unknown"]).safeParse(value).success;
}

export function currentHealth(monitoring: RegistryMonitoring | undefined, now = Date.now()) {
  const health = monitoring?.health;
  const age = now - Date.parse(health?.checkedAt ?? "");

  return health && age >= 0 && age <= 6 * 60 * 60 * 1000 ? health : undefined;
}

export function registryHealthStatus(
  monitoring: RegistryMonitoring | undefined,
  now = Date.now(),
): RegistryHealthStatus {
  return currentHealth(monitoring, now)?.status ?? "unknown";
}
