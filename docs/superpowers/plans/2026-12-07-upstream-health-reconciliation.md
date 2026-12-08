# Health-aware registry reconciliation

## Contract

Official health/ranking are advisory evidence, never a substitute for locally verified catalogs. Preserve the raw directory and project validated versioned telemetry separately from Atlas catalog availability. A monitor challenge, hidden flag, or failed request does not prove retirement. Use the documented six-hour health freshness window. No new UI layout, dependencies, or table migrations.

## State transitions

- Current health + local success → locally available; independently report upstream disagreement.
- Current health + local failure → stale last-known-good or unavailable; prioritize healthy disagreements.
- Old/missing/unsupported health → unknown, not healthy or retired.
- Explicit incomplete response or suspicious shrink against recent official unique count → retain previous snapshot and report for investigation.
- Directory removal → existing directory membership semantics; never infer removal from health flags.

## Work

1. Test validated telemetry, stale timestamps, independent local status, priority, and recency isolation.
2. Extend bounded existing style resolution and retain requested/final endpoint and all attempt outcomes.
3. Wire normalized status and reconciliation report through both sync commands; preserve previous evidence on incomplete responses.
4. Verify live healthy discrepancies, database/runtime export, focused regressions, lint, types, build and backup.

Official contract: https://ui.shadcn.com/docs/registry/health
Publisher variants: https://www.shadcn-table.com/docs/getting-started/install
