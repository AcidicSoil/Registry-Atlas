# Official registry client migration — proposed

Status: policy adopted; implementation requires approval. Existing collection
code, source overrides, database, runtime export, and dependencies remain intact.

**Cutover gate:** The active synchronization method remains unchanged until
the discovery and verification issue is fully resolved. Research and
candidate implementations run independently of the active sync, with
read-only comparisons or isolated test data. Do not redirect scheduled
syncs, remove overrides, or write candidate results to the live database
before verified acceptance and explicit cutover approval.

## Evidence and limits

A temporary isolated test on 2026-12-07 used the published
`@shadcn/registry@0.3.1` package. It is not installed in this repository.
The client returned 653 registry identities, but omitted health and ranking
metadata. A search with a limit of two returned two items and pagination
metadata. These results do not establish universal upstream pagination support.

| Representative registry | Official client result                                                 |
| ----------------------- | ---------------------------------------------------------------------- |
| @cubby-ui               | 83 items                                                               |
| @alexandrejoly          | 14 items                                                               |
| @dotquilt               | 6 items                                                                |
| @neobrutalism           | Catalog 404                                                            |
| @square-ui              | Catalog 404                                                            |
| @shadcn-table           | Default new-york-v4 catalog 404; existing verified base endpoint works |
| @shadcn-map             | HTTP 402                                                               |
| @wandry-ui              | Expired TLS certificate                                                |

The November 24 source overrides in `scripts/lib/registry-source-overrides.mjs`
map @shadcn-map and @wandry-ui to maintainer repositories. Neither override
should be presumed necessary forever, nor removed without verifying replacement
coverage and recording the effect on existing items.

References to recheck at implementation time:

- https://ui.shadcn.com/docs/registry/api-reference
- https://ui.shadcn.com/docs/registry/namespace
- https://ui.shadcn.com/docs/registry/github
- https://ui.shadcn.com/docs/registry/health

## Proposed work

1. Inventory existing discovery, URL resolution, fetching, validation, search,
   duplicate resolution, caching, pagination handling, overrides, and source
   evidence. Identify the official client function or schema that can replace
   each responsibility. Leave Atlas-specific storage, classification, recency,
   and evidence projection outside the client migration.
2. Verify current package versions, documented configuration and public API.
   Test standard catalogs, style variants, unavailable endpoints, valid
   individual items, documented dynamic search, and access restrictions in an
   isolated environment. Compare normalized item identities and details with
   the incumbent collector. Check whether schema parsing drops metadata needed
   for release and publication evidence.
3. Propose the smallest supported replacement: use official retrieval and
   validation where compatible; retain direct official directory retrieval
   for health/ranking if the client still omits them. Do not interpret a
   catalog retrieval error as website unavailability. Do not assume all
   registries support search pagination or alternate catalog paths.
4. Present any incompatible cases with the established alternatives, item
   coverage impact, and exact requested exception. Obtain explicit approval
   before implementing custom behavior. Do not bypass payment, authentication,
   rate limits, or TLS validation. Do not add per-registry adapters to chase
   missing catalogs.
5. After implementation approval, build and test the candidate independently
   of the active sync pipeline. Use targeted regression tests and read-only
   comparisons to resolve compatibility, discovery, verification, and coverage
   discrepancies. Preserve last-known-good data, item provenance, temporal
   evidence, and the upstream/local health distinction. Report unresolved
   differences individually; retain all active collection behavior.
6. Verify focused tests, lint, typechecks, database invariants, runtime
   export, and production build. Back up before any live data migration.
   Present acceptance evidence and a rollback plan. Obtain explicit cutover
   approval before switching the active pipeline. Retire redundant code only
   after verified cutover and separate authorization. Do not commit or deploy
   without authorization.

## Acceptance criteria

- Existing synchronization remains operational until verified resolution and approved cutover.

- Official supported client APIs own compatible retrieval and validation.
- Directory health and ranking evidence remain intact.
- No verified items disappear because the client cannot retrieve their catalog.
- Representative item identities, details, and release evidence are preserved.
- Unsupported cases are explicit; every new custom exception has approval.
- No generic pagination subsystem or publisher-specific adapters are introduced
  without demonstrated need and authorization.

## Approved isolated assessment

Use the documented public `shadcn/registry` and `shadcn/schema` imports
from the current published shadcn package. Prefer an isolated temporary
package over a new dependency in Atlas. The alternative of switching the
existing collector behind a feature flag is rejected: even a disabled switch
would modify the active pipeline. No production adapter is authorized.

- Read the current catalog snapshot in a PostgreSQL read-only transaction.
- Test all locally stale/unavailable registries and representative current
  registries (style, source override, large catalog, release evidence).
- Compare exact discoverable names and types, normalized details, upstream
  health/ranking preservation, and publisher metadata using existing Atlas
  projection functions only for comparison.
- Probe the listed homepage independently using bounded HTTP requests;
  an HTTP response is not a rendered-site or installability guarantee.
- Exercise documented official item retrieval, configured styles, GitHub
  registry support and search where relevant. Do not synthesize endpoint
  guesses or bypass access restrictions.
- Persist a diagnostic report, not a candidate production snapshot. A
  failed or partial request is a reported observation, never a deletion.
  Diagnostic failures do not change the current sync. Unknowns and coverage
  differences block cutover; actual cutover remains a separate decision.

## Assessment outcome

See [isolated assessment](2026-12-07-official-registry-client-assessment.md) for measured compatibility and all 78 observations. Candidate evaluation is complete for this sample; replacement and cutover are not approved or ready. Preserve the current sync.

## Remaining-source recovery assessment

See [recovery report](2026-12-07-official-registry-recovery-report.md) and [isolated candidate inputs](2026-12-07-official-registry-recovery-candidates.json). All 64 prior default failures revisited; 14 verified catalogs, 2,200 discoverable entries, 14 matching source-bearing samples. Fifty catalog cases remain unresolved. Existing synchronization remains active; no candidate is used by production.
