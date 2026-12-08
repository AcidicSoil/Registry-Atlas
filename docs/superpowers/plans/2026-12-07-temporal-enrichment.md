# Temporal metadata enrichment implementation plan

**Goal:** Collect independently typed, source-backed publication, version release and path revision evidence without treating discovery or Git commits as publication.

**Architecture:** Extend the existing catalog refresh and PostgreSQL ledger. Keep append-only observations and reconcile the publication projection by the latest observation per stable source, using legacy records only when no new claims exist. Store release/revision records separately. External mappings must identify an exact catalog identity, source subject and supporting URL; never fan repository timestamps out to components.

**Tech stack:** Node ESM, PostgreSQL, Vitest, existing mise workflow.

## Global constraints

- No new service, database, packages or UI redesign.
- Existing discovery and observed-change semantics unchanged.
- Invalid or absent evidence remains unknown; equal-priority contradictions suppress publication projection.
- Explicit mappings are versioned configuration, not guessed from names. Raw GitHub catalog URLs can establish exact catalog-path identity.
- Partial refresh reports source failures; no stale cache presented as fresh.
- No commit or deployment without separate authorization.

## Tasks

1. Evidence storage: test correction, conflict, replay, independent kinds; add temporal evidence table and migration of existing publication rows; project current publication from newest claims by source and preserve precision. Verify real PostgreSQL tests.
2. Source adapters: test exact GitHub tag, exact npm version and path-scoped commit identity, invalid/mismatched responses; use bounded requests and explicit mapping records; report unsupported identities. Keep release/revision independent.
3. HTTP transport: test validator headers, 304 replay, cache persistence, retry bounds and non-retryable failures. Use ignored filesystem cache, bounded response size, retry-after handling, no tokens or stale fallback. Integrate into existing sync entrypoints.
4. Sync wiring: collect mapped evidence for successful catalogs; retain failures separately; write observations transactionally; report coverage and failures. Run isolated DB tests, changed-file lint, typecheck, build, real source smoke, and migration/backup. Preserve previous uncommitted work.

## Decisions

No automatic guessed package/tag mappings; only exact identity evidence. Source corrections supersede earlier observations from that source; competing latest explicit claims abstain. Date-only claims have day precision. GitHub releases and npm versions describe releases, not initial publication. Path-scoped commits describe revisions, not publication. No new sorting mode until release/revision coverage warrants it.
