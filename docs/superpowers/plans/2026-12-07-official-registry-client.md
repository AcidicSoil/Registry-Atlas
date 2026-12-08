# Official registry client migration — proposed

Status: policy adopted; implementation requires approval. Existing collection
code, source overrides, database, runtime export, and dependencies remain intact.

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
5. After approval, implement verified replacements in the existing sync
   pipeline. Use targeted regression tests and a read-only comparison before
   writing a new snapshot. Preserve last-known-good data, item provenance,
   temporal evidence, and the upstream/local health distinction. Retire only
   code proven redundant; report any remaining legacy paths individually.
6. Verify focused tests, lint, typechecks, database invariants, runtime
   export, and production build. Back up before any live data migration.
   Do not commit, deploy, or remove existing overrides without authorization.

## Acceptance criteria

- Official supported client APIs own compatible retrieval and validation.
- Directory health and ranking evidence remain intact.
- No verified items disappear because the client cannot retrieve their catalog.
- Representative item identities, details, and release evidence are preserved.
- Unsupported cases are explicit; every new custom exception has approval.
- No generic pagination subsystem or publisher-specific adapters are introduced
  without demonstrated need and authorization.
