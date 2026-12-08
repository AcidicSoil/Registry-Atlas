# Evidence-backed catalog recency

## Design

Alternatives: embedding timestamps in replaceable snapshots loses history on deletion; a durable identity ledger in the existing PostgreSQL schema preserves it independently. Choose the ledger, updated only by successful upstream observations, with no foreign key to replaceable rows.

State: historical baseline (unknown first seen) -> observed -> changed or unchanged -> absent -> observed again. Failed/partial fetches do not advance observations. First seen never changes; last seen only advances on successful observation. Compare source payloads, not classification overlays. A changed observation is not an upstream publication date. Publication requires a separate verified source and stays unknown otherwise.

## Sequence

1. Test descending recency and deterministic unknown/tie ordering.
2. Add identity ledger and migration baseline; test repeated observations, changed content, absence/reappearance and transactional rollback.
3. Wire directory and fresh catalog observations into existing sync transactions. Export metadata through the existing versioned snapshot and validate its parsing.
4. Extend existing sort menus and URL state for libraries and components. Show observed dates without claiming publication. Restore newest entry points and add time filters.
5. Verify migration against isolated PostgreSQL, targeted regression tests, lint/typecheck, runtime export and desktop/mobile browser acceptance.

No historical publication dates are inferred. Do not change deployment or run full upstream sync merely to test.
