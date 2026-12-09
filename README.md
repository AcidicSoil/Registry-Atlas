# Registry Atlas

A component-first explorer for the [shadcn/ui community registry](https://ui.shadcn.com/docs/directory) ecosystem.

Registry Atlas mirrors real upstream registry catalogs into a local, evidence-backed index so you can browse exact component identities, inspect registry libraries, open canonical item routes, compare coverage, and distinguish missing evidence from unavailable data without synthesized fallback components.

## Features

- **Components**: Search real catalog items, browse catalog-backed component-type facets with live counts and canonical groups, sort by name, registry, or recency, and share filtered URLs. Adding a browse type does not require reviewed-classification changes.
- **Collections**: Explore explicit category collections, templates, themes, and registry-backed icon-related assets without inventing popularity, recency, author, or review rankings.
- **Registries**: Filter by asset type (components, templates, themes, or icon-related items), sort alphabetically, by item count, or by recency, and open each registry's catalog. Sync status remains informational, not a primary filter.
- **Original registry pages on every item route**: Home, Components, filtered collections, Authors, registry inventories, template/theme/icon listings, item details, related items and Compare use exact identity-backed upstream URLs. Reviewed pages show **View original**; links seen only in the official sitemap show **View sitemap-listed page**, not a verification claim. Official homepages and installable item JSON remain distinct, and Atlas never constructs documentation links from guessed slugs.
- **Compare**: Compare exact catalog identities across registries rather than inferred component families.
- **Authors and unavailable routes**: Authors lists exact attribution names published in source item metadata, not inferred creator accounts. Featured remains retired because Atlas does not invent popularity rankings. Newest sorts by recorded discovery, observed changes, or verified publication dates; unknown dates sort last. The theme editor explains why editing is not yet supported.
- **Responsive catalog UI**: Full-width desktop layout with a persistent navigation sidebar, compact content controls, and a mobile off-canvas drawer with no horizontal document overflow.

## Data architecture and original-page evidence

**Self-hosted PostgreSQL 18** is authoritative for registry directories, catalogs, item details, classifications, and source-page evidence. The `atlas` schema runs on a loopback-only Docker Compose service. Neither the database nor its credentials are committed or accessible from GitHub Actions.

GitHub Pages serves a **static export**, not a live database connection. `mise run build:prepare-runtime-data` publishes a matching catalog and detail pair in `public/data/generations/<sha256>/` and atomically updates `public/data/runtime-manifest.json`. The browser loads the generation selected by that manifest. These `.json.gz` assets are disposable database exports, not a second source of truth.

The public CI and Pages workflows restore the versioned, sanitized `tests/fixtures/ci-runtime.tar` fixture; they do not connect to PostgreSQL. Site updates are **manual**, not automatic after every push.

For reviewed, source-backed original-page links, run `mise run test:component-pages` and `mise run build:source-pages`. An HTTP 200 alone does not establish component identity. See [data operations](docs/registry-explorer-data.md).

## Getting Started

### Prerequisites

- mise

The project configures Node LTS and pnpm through `mise.toml`.

### Installation

```bash
mise run install
```

### Running Locally

Start the Vite development server:

```bash
mise run dev
```

Visit `http://localhost:5173/Registry-Atlas/` in your browser.

### Verification

Validate generated registry data:

```bash
mise run build:validate-data
```

Run the test suite:

```bash
mise run test
```

Check the canonical product contract:

```bash
mise run test:contract
```

Type-check source and tests:

```bash
mise run typecheck
```

Run the full maintainer verification gate:

```bash
mise run verify
```

`mise run verify` refreshes the local static export from PostgreSQL, runs lint, test TypeScript checks, the unit suite, database and product contracts, runtime-data validation, and the production build. It does not fetch upstream registries. GitHub Actions runs `mise run verify:local` with the pinned public fixture and runs `mise run test:postgres` against an isolated PostgreSQL 18 service loaded from a schema-only fixture. Neither job connects to the authoritative workstation database.

Runtime publication and browser-generation consistency are also model-checked in CI. Run `mise run test:formal` to check the safe TLA+ model and require counterexamples for both historical broken variants. See [the project-local formal verification skill](skills/registry-runtime-generation/SKILL.md) and [statechart](docs/architecture/runtime-generation-formal.md).

The managed browser acceptance matrix is exposed as:

```bash
mise run test:browser
```

It exercises the canonical route family at desktop and 390px mobile widths and checks route identity, expected unavailable/not-found states, exact catalog items, horizontal overflow, basic accessible labeling, browser exceptions, and unexpected 5xx responses.

### Refreshing Registry Data

Start local PostgreSQL with `mise run db:up` and use the ignored `.instance/local-postgres-url` connection file (or a loopback-only `DATABASE_URL`). No managed database credentials are supported.

```bash
mise run db:backup             # Back up authoritative PostgreSQL before changes
mise run db:migrate            # Apply schema updates, including discovery history
mise run sync                  # Refresh official directory, catalogs, and icons
mise run db:check
mise run build:prepare-runtime-data
mise run build:check-runtime-data
```

`mise run sync` first refreshes registry catalogs and then discovers registry icons. It preserves earlier catalog evidence when an **existing** registry is temporarily unavailable, but removes evidence for registries no longer in the official directory. The catalog sync follows published item URL templates (including supported style variants); it does not invent alternative catalog paths. Missing or invalid upstream indexes remain reported as failures.

Recency tracks when Atlas first sees an identity and when its observed source metadata changes. Historical discovery is the earliest retained, dated evidence of an identity in Atlas, not its original launch date. The archive backfill stores checksummed provenance. Successful synchronization records new identities and explicit upstream publication declarations (publishedAt, datePublished, or published_at); unsupported, conflicting, invalid, and future claims are not inferred. The time-range filter excludes unknown dates.

Icon discovery prefers explicit website links and linked web manifests, then checks the same-origin `/favicon.ico` path for a valid ICO file. An HTML fallback with HTTP 200 does not count as an icon. Registries publishing no verifiable asset remain marked missing.

For approved, reviewed imports, use `mise run sync:import --source /path/to/catalog.json`. Route patterns, component URLs, and classification runs are also kept in PostgreSQL. See [data operations](docs/registry-explorer-data.md) for reconciliation, error handling, and backup details.

### Building for Production

`mise run build` type-checks source files and builds the Vite bundle. The generated `dist/` directory is ignored; regenerate it instead of editing or committing build output.

```bash
mise run build
mise run dev:preview
```

### Publishing GitHub Pages

The site is available at [Registry Atlas on GitHub Pages](https://acidicsoil.github.io/Registry-Atlas/). Production deployments run **only** when the [Deploy GitHub Pages](https://github.com/AcidicSoil/Registry-Atlas/actions/workflows/deploy-pages.yml) workflow is manually dispatched on `main`.

To publish a new database snapshot from the trusted workstation:

```bash
mise run build:prepare-runtime-data # Export the current PostgreSQL snapshot
mise run ci:fixture                 # Refresh the reviewed public CI fixture
# Review and commit tests/fixtures/ci-runtime.tar, then push main.
gh workflow run deploy-pages.yml --ref main
```

The workflow restores that fixture, runs offline verification, builds `dist/`, and publishes it with GitHub Pages. Pushing to `main` runs CI but does not deploy. A fresh runtime export alone does not change the live website. See [release workflow](docs/architecture/pages-release.md).

## Architecture

Registry Atlas uses modular vanilla TypeScript with PostgreSQL-backed static runtime data and no heavy frontend framework.

The canonical browser surface is:

- `index.html` — static shell loaded by Vite and production builds.
- `src/styles/globals.css` — Tailwind initialization and document foundations.
- `src/styles/tokens.css` — centralized Resend design tokens.
- `src/registry-explorer/ui/` — component-owned Tailwind utilities and UI SDK behavior.
- `src/registry-explorer/entry.ts` — bootstrap and runtime data loading.
- `src/registry-explorer/ui/shell/shell.ts` — composition root for state transitions, navigation, and delegated DOM events.

### Shell Ownership

The shell composes focused controllers through typed dependencies. **`shell.ts` is the sole application-state owner**; extracted modules do not maintain competing route state or separate application entrypoints.

- `shellState.ts` — shared state and focus identity contracts.
- `shellInteractions.ts` — delegated catalog controls and selection.
- `shellBrowseFeed.ts` — pagination, observers, and scroll restoration.
- `shellSetup.ts` — queue, replacement, draft persistence, and clipboard.
- `shellSidebar.ts` — sidebar counts, facets, and taxonomy expansion.
- `shellCatalogViews.ts` — catalog landing, collections, profiles, and icons.
- `shellDetailViews.ts` — item-detail loading and comparisons.
- `shellRenderer.ts` — route dispatch, headers, tabs, and render fallback.

The public bootstrap remains `initRegistryExplorer` from `ui/shell.ts`. It returns an idempotent `dispose()` controller for UI teardown: attached listeners and scroll observers are released, and pending detail responses cannot render after disposal. Shell tests dispose instances before restoring mocked browser globals. The Resend migration changes styling ownership without replacing the shell state model. Run `pnpm exec vitest run tests/registry-explorer/shell/shell.test.ts tests/registry-explorer/shell/shellDomContract.test.ts tests/registry-explorer/shell/shellInteractions.test.ts tests/registry-explorer/shell/shellSetup.test.ts` for focused coverage; use the existing browser tests for route, sidebar, setup, and infinite-scroll behavior.

### Directory Structure

```txt
src/registry-explorer/
├── core/
│   ├── registry.schema.ts       # Runtime catalog/registry/install contracts
│   ├── catalogRoutes.ts         # Canonical route parser/serializer
│   ├── catalogQuery.ts          # Exact identity search/filter/sort/pagination
│   ├── catalogCollections.ts    # Evidence-backed asset kinds and collections
│   ├── catalogCompare.ts        # Exact catalog comparison
│   ├── registryCatalogIndex.ts  # Compact index parsing/lookups
│   ├── registryDirectory.ts     # Registry search/status/sort/pagination
│   └── registryItemDetail.ts    # Safe exact-item detail resolution
├── data/
│   ├── loadRegistries.ts
│   └── loadRegistryItemDetail.ts
├── ui/
│   ├── shell.ts
│   ├── catalogLandingView.ts
│   ├── catalogComponentsView.ts
│   ├── catalogCollectionView.ts
│   ├── registryDirectoryView.ts
│   ├── registryCollectionView.ts
│   ├── catalogCompareView.ts
│   └── itemDetailView.ts
└── entry.ts
```

### Core Concepts

- **Exact catalog identity**: every browse result maps to a real upstream `namespace + item name`.
- **Canonical routes**: landing, components, collections, registries, typed assets, exact details, and Compare are represented by one route model rather than catch-all fallback behavior.
- **Evidence-backed classification**: Components/Templates/Themes/Icons are derived only from explicit item type/category facts.
- **Same-origin detail data**: safe normalized item metadata is generated during sync and loaded lazily from the compressed runtime detail JSON asset, so detail correctness does not depend on third-party browser CORS.
- **Explicit coverage state**: registries distinguish current, stale, empty, and unavailable catalogs.
- **No inferred inventory**: the retired component taxonomy/discovery/matrix stack is not part of the active runtime contract.

## Maintenance

Use `mise run db:migrate` to apply the idempotent PostgreSQL route
constraints and sequences to a newly imported database. The initial SQLite import
utility is retained only to read legacy snapshots; it is not an active data writer.

Changes to crawled data are made in PostgreSQL, not edited into runtime files.
After imports or synchronization, run `mise run verify` and the managed browser acceptance checks before publishing a new fixture and dispatching a release.

See [PostgreSQL data and maintenance](docs/registry-explorer-data.md).

## License

MIT

### Temporal evidence

Registry Atlas retains independent publication, package/repository release and path-scoped revision observations in PostgreSQL's `atlas_temporal_evidence` table. Source observations include the exact subject, date precision, evidence URL, observation time and mapping evidence. The publication projection uses the latest claim per source; competing equally authoritative dates become unknown, and old claims remain auditable. Replaying the same observation is idempotent. Removing an optional date field does not retract a historical positive declaration.

Both registry sync commands use public conditional HTTP requests (ETag/Last-Modified), bounded retries and a local disposable `.instance/temporal-http-cache` (8 MiB per response; 256 MiB retained after refresh). Only a successful response or explicitly revalidated cache entry counts as fresh evidence. Existing failure reports retain unsupported, restricted and unavailable sources.

`scripts/lib/temporal/source-mappings.json` contains explicitly verified repository/package associations. A library mapping can collect the newest 20 public GitHub release records or the npm latest tag resolved to an exact version. Component release mappings require an explicit version/tag and verified catalog identity; revisions require an exact repository, ref and path. Matching raw GitHub registry endpoints can establish catalog-path revision evidence automatically. No library timestamp is copied onto its components. The Recently released sort uses the latest documented release for each exact registry or item identity. Release dates and source links appear on eligible cards; undated entries sort last and are excluded by a time filter. Revision records remain separately queryable and the publication sort never substitutes release or revision dates.

```sh
mise run db:migrate
mise run sync:catalog-evidence
mise run build:prepare-runtime-data
```

Component release dates come from explicit item-level release-date fields, publisher-documented dated version changelogs (Ballmac), or exact package/version associations (Fancy UI and Signoff UI). The collector rejects future dates, ambiguous item identities, conflicting version declarations and marked unreleased changes. External package and tag requests are shared within a refresh, while every accepted item retains its own mapping evidence. These dates are documented release observations, not necessarily original component launch dates. A registry-wide release or dependency alone never supplies an item date.

Registry health is supplementary evidence from the official shadcn directory, not an Atlas availability or security guarantee. Each normalized registry contains `status.registry_monitoring` with versioned upstream health/ranking, freshness at the time of reconciliation, local catalog status, last verification, failure reason, and attempted endpoints. The full `catalog-evidence-report` contains per-registry reconciliation decisions. Healthy discrepancies receive priority, known supported styles are tried without inventing identities, and previously verified catalogs survive failed or evidently incomplete refreshes. The standalone catalog sync uses the last stored official directory observation; the directory sync fetches current telemetry. Official hidden/monitoring-limited flags never delete a registry. Catalog size is advisory, and health-only changes do not update registry content recency. Unknown pagination is reported as incomplete rather than silently ingested. A conditional HTTP 404 or 412 with cached validators triggers one unconditional request; the new response must still pass catalog verification.

The registry directory exposes independent **Upstream health** and **Atlas coverage** filters, plus **Official ranking** and **Health score** sorting. Health is evaluated against the recorded check timestamp (six-hour freshness window); missing or outdated health is Unknown. Ranking uses the last recorded official score, not a live health guarantee. Missing scores sort last. Filters and sorts survive reload via the directory URL; component browsing and the default sort are unchanged.
