# Registry catalog evidence lifecycle

The official directory supplies registry namespace identities. A namespace is eligible for publication when its current catalog fetch succeeds and produces at least one supported item.

```mermaid
stateDiagram-v2
  [*] --> Current: Fresh directory listing and successful nonempty catalog
  Current --> Current: Successful nonempty catalog refresh
  Current --> [*]: Prune namespace and records when catalog is unavailable or empty or registry is delisted
```

A failed directory request aborts the refresh before writing a new snapshot. After a successful directory request, the selector keeps only registries with available evidence and nonempty supported catalogs. The transaction updates surviving registry rows, deletes ineligible identities, and prunes their dependent operational records. Foreign keys cascade catalog evidence deletion. Future eligibility comes from a fresh directory request and a current catalog fetch. [Selector](../../scripts/sync/current-registry-state.mjs) · [Sync](../../scripts/sync/sync-shadcn-registries.mjs) · [Pruning](../../scripts/lib/storage/prune-registry-state.mjs)
