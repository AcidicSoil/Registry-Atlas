# Registry Atlas data

**The authoritative database is self-hosted PostgreSQL 18.** The service runs under Docker Compose on this machine, bound only to `127.0.0.1:55432`. All 23 Atlas tables, classification records and evidence are stored in a persistent Docker volume. No managed database or paid provider is used by any supported command.

## Runtime assets

`mise run build:prepare-runtime-data` exports two compressed files from PostgreSQL to `public/data/generations/<sha256>/`. The publisher then replaces `public/data/runtime-manifest.json` to select that generation:

- `registry-atlas.json.gz` contains the registry mirror, catalog, taxonomy, and source-page evidence.
- `registry-details.json.gz` contains item details, which the browser loads when needed.

The optional `component-previews.json` screenshot manifest and its three reviewed WebP examples were removed from `public/data/`. The browser's optional preview loader now returns an empty lookup when the file is absent. No screenshot collector or fallback source-image generator runs during registry sync.

The two compressed PostgreSQL snapshots are ignored by Git and contain no credentials. The builder also creates `.instance/atlas-test-documents.json` for tests. Browser routes do not connect to PostgreSQL.

`loadRegistries()` parses a snapshot-local `CatalogPolicy` from the taxonomy and reviewed kind overrides, and returns it as `LoadedRegistryData.policy`. The catalog-index parser validates canonical taxonomy paths against this same policy. `entry.ts` passes it to `ui/shell.ts`, which passes it explicitly to query, routing, comparison, detail/source-page resolution and component renderers. No process-wide catalog configuration or fallback API remains. The static JSON format and PostgreSQL tables are unchanged. Coverage and version checks remain at their existing validation boundaries. See `docs/refactor/plan.md` for the verified migration and remaining independent design-certification work.

The browser JSON reader now requires a parser callback before returning typed snapshot data, rather than asserting an unchecked generic JSON type. `loadRegistries()` validates the main envelope and mirror structure before accessing registry records. The lazy detail reader rejects non-object top-level payloads and resets failed cache promises so a later request can retry. The existing catalog, taxonomy, source-page, and individual item-detail validators retain ownership of their nested data. These checks do not modify the generated asset format.

## Common commands

```sh
mise run db:setup              # Create owner-only local credentials if needed
mise run db:up                 # Start the local PostgreSQL container
mise run db:status             # Check container health
pnpm dev                   # Start Vite using existing local assets
mise run build:prepare-runtime-data # Explicit refresh from local PostgreSQL
mise run verify:local           # Offline subset: local assets, non-DB tests, build
pnpm verify                # Full local PostgreSQL checks, all tests, and build
mise run db:backup             # Produce and verify a timestamped PostgreSQL dump
mise run db:down               # Stop container without deleting its volume
```

The PostgreSQL URLs are stored in ignored, mode-600 files under `.instance/`: `local-postgres-url` for the authoritative database and `local-postgres-test-url` for the isolated test database. All database entrypoints reject non-loopback connections. Legacy provider credential files are ignored and never read.

The local test database must contain the same schema as the authoritative database, but no production records. A fresh machine can create it after restoring the authoritative database:

```sh
docker exec registry-atlas-local-database-1 createdb -U atlas -O atlas atlas_test
docker exec registry-atlas-local-database-1 pg_dump -U atlas -d atlas --schema=atlas --schema-only --no-owner | docker exec -i registry-atlas-local-database-1 psql -v ON_ERROR_STOP=1 -U atlas -d atlas_test
```

## Current registry indexes and reviewed approvals

The official registry directory's current `{name}` URL template determines the authoritative catalog index and item routes, except for exact, source-attributed maintainer-repository overrides in `scripts/lib/registry-source-overrides.mjs`. Raw directory records remain unchanged. A replacement is projected only after its HTTPS registry index is fetched successfully; upstream HTTP observations are reported as resolved only while that evidence and the projected URLs agree. Refresh an affected namespace with `node scripts/sync/sync-registry-catalog-evidence.mjs --namespace @shadcn-map --namespace @wandry-ui` without replacing other catalogs. Both sync commands reconcile verified refreshed sources through `scripts/lib/classification/reconciliation.mjs` before projecting reviewed classifications. Changed fingerprints are renewed only when deterministic evidence reproduces the same approved category and path; unverified changed approvals are retired with audit provenance for review. The catalog, renewed fingerprints and retirement records commit together. Following a successful nonempty index refresh, they retire approvals for items no longer listed within the same PostgreSQL transaction as the catalog update. Failed fetches retain the previous catalog and approvals **only for registries still listed in the official directory**; removed namespaces cascade-delete their catalog evidence through the PostgreSQL foreign key. Directory refresh updates surviving registry rows in place. Items still present remain protected by SHA-256 input fingerprints. Replacing an authoritative catalog snapshot also prunes detail rows for identities no longer present (including removed registry namespaces) in the same transaction; active item details are retained.

Do not ingest superseded version indexes to make old approvals appear valid. The source-backed reconciliation command handles the entire changed/missing queue, preserving untouched namespaces and rejecting incomplete refreshes:

```sh
node scripts/audits/reconcile-catalog-queue.mjs
node scripts/audits/reconcile-catalog-queue.mjs --apply
```

The first command is read-only against PostgreSQL and writes its detailed plan to `.instance/reviews/catalog-queue-reconciliation.json`. The second requires all affected current indexes to be fetched successfully. Duplicate index identities are resolved from the exact official per-item JSON; an unresolved ambiguity blocks the refresh. In a single transaction, the command updates refreshed catalog/details, keeps independently reproduced classifications with new fingerprints, and retires absent or unverified approvals. Every renewal and retirement is recorded in audit documents. Those audit documents are historical evidence, not fallback catalogs or sources of active approvals.

On November 10 the atomic reconciliation fetched 31 registries, retained **429 independently validated category decisions**, and retired **149** obsolete or unverified approvals. Of those, 138 were missing from current indexes, six belonged to namespaces no longer in the official directory, and five had changed input without a verifiable deterministic classification. The original approvals for those five remain auditable but are not active. The result is **26,427 active approvals with zero stale and zero missing identities**, and 120,407 current catalog/detail pairs. The database backup preceded the update, and a repeated run returns `alreadyCurrent: true`.

## Recovery and backups

Historical, pre-provider SQLite files can be extracted from commit `42f3c2a^`. The one-time SQLite importer accepts separate core and detail files in `.instance/legacy-recovery/` and refuses to overwrite an existing `atlas` schema. The local recovered PostgreSQL database was reconciled against the latest available runtime snapshot using `scripts/database/reconcile-runtime-source-evidence.mjs`, with a dry-run before `--apply`. The current recovery policy treats PostgreSQL as authoritative: a dry-run reports missing/conflicting source pages and documents, while an apply inserts only missing records and aborts the whole transaction on any existing conflict. It never overwrites existing database evidence.

The two regenerated compressed runtime files match the previous runtime files byte-for-byte. The recovered database contains 91,716 catalog/detail pairs and 46,390 source-page records. Historical operational records outside those runtime files cannot be independently compared with the former provider while it is unavailable.

`mise run db:backup` writes a custom-format PostgreSQL dump to **`I:\Backups\Registry-Atlas\PostgreSQL`** (`/mnt/i/Backups/Registry-Atlas/PostgreSQL` from WSL). I: is a separate physical NVMe disk from G:, which stores Docker Desktop's database volume. The command verifies the dump structure and writes a `.sha256` checksum beside each dump. It refuses to fall back to the WSL filesystem if I: is disconnected, and it never deletes older backups. To use another destination intentionally, set `ATLAS_BACKUP_DIR`.

Verify a complete restore with `mise run db:restore-check /mnt/i/Backups/Registry-Atlas/PostgreSQL/<backup-file>.dump`; it validates any accompanying checksum, restores into a temporary database, checks record counts, and deletes only that temporary database. The current I: backup has been successfully tested this way.

**A second physical drive protects against failure of the database drive, but not against theft, fire, ransomware, or whole-machine failure.** Backups on I: are local and not automatically replicated off-site. Backups are not yet scheduled; use `mise run db:backup` after significant updates, and set up a separate scheduled job if daily backups are needed. Monitor free space on I: and regularly test restores.

## CI and publishing

The public repository's hosted CI runs code-quality checks without accessing local PostgreSQL. CI restores `tests/fixtures/ci-runtime.tar`, a pinned immutable runtime snapshot and only four public policy documents (taxonomy, kind overrides, access rules, gold set). The archive has no database connection files, reviewer audit documents, or backups. Update it explicitly with `mise run ci:fixture` after reviewing a fresh trusted local runtime export; committed fixture updates are independent of routine upstream registry sync. CI's `verify:local` checks this fixture and excludes tests requiring live PostgreSQL; a separate isolated PostgreSQL 18 service runs `mise run test:postgres` with a schema-only fixture. See [isolated PostgreSQL CI](architecture/postgres-ci.md). The maintainer's `verify` retains the complete local database-backed checks. Publishing is manual through **Actions → Deploy GitHub Pages → Run workflow (main)**. The workflow verifies the pinned public fixture and deploys `dist/`; routine pushes and pull requests only run CI. The last successfully deployed site stays online until a manual release succeeds. See [Pages release statechart](architecture/pages-release.md). Do **not** put the database credentials or an unrestricted self-hosted runner into a public pull-request workflow. GitHub's security guidance warns that self-hosted runners in public repositories can be compromised by untrusted PR code.

The manual publisher builds and validates `dist/` from the pinned public fixture, without accessing PostgreSQL. To publish fresh registry data, first run `mise run build:prepare-runtime-data` on the trusted workstation, review the generated snapshot, run `mise run ci:fixture`, commit the updated fixture, and dispatch the release from `main`. The live database never enters GitHub Actions. The site's hosting provider may impose limits even though the database itself has none.

## PostgreSQL maintenance

Maintenance commands use the PostgreSQL data layer `scripts/lib/storage/atlas-postgres.mjs`
with normal PostgreSQL transactions. CLI scripts update the canonical database for:

- registry directory and catalog synchronization, catalog imports, and icon discovery
- registry route patterns, crawler observations, and component URL verification
- classification batches, decision outcomes, evaluated overlays, and promotion
- exact source-page evidence and linked operational reports

Run `mise run db:migrate` to apply route uniqueness, foreign keys,
ID sequences, and defaults after an initial import. Run
`mise run db:check`, `mise run test:contract`, and `mise run build:validate-data`
to check authoritative data before building the site.

Maintenance connects only to the loopback-bound PostgreSQL service. Database integration tests use the separate local `atlas_test` database, create temporary schemas there, and remove them after each suite. They must not modify production catalog records. Public GitHub-hosted CI does not connect to the workstation database.

### Fresh original-page discovery

1. Start the approved `registry-atlas-source-audit` profile and inspect its **current** instance URL. Do not reuse an old port or tab ID.
2. Run `node scripts/sources/survey-registry-sitemaps.mjs --profile registry-atlas-source-audit --server <current-instance-url> --output-dir "$PWD/.instance/source-sitemaps" --max-registries 408`. Continue from its reported `nextCursor` until every currently eligible official registry has been surveyed. Use `--registry @namespace` to refresh one source.
3. Review survey errors and results. Run `node scripts/sources/import-official-sitemap-surveys.mjs "$PWD/.instance/source-sitemaps" --dry-run`, then omit `--dry-run` to atomically import only eligible official URLs. Conflicting older URLs are held for investigation. It **never** erases route patterns, redoes the SQLite migration, or promotes a sitemap candidate to individually verified status.
4. Run `node scripts/sources/build-source-page-index.mjs`, then `mise run build:prepare-runtime-data` to rebuild the disposable static assets.

The importer stores a separate current sitemap catalog fingerprint in PostgreSQL so newer sitemap evidence does not incorrectly revalidate historic route-pattern observations. Official `https://www.` canonical redirects may be followed only when the origin responds with a permanent 308 to the identical sitemap path; the published same-origin link remains a provisional sitemap link. If a source does not publish an item-level page, keep it unresolved. Its installable registry JSON is **not** a human-readable source page.

The SQLite import utility remains for one-time import of historical snapshots.
It does not participate in current updates or website builds.

## Storage and recovery

There is no Git LFS file in the current tree and no canonical database in Git. PostgreSQL provides transactions and managed backup/recovery options. Keep independent exports when required by the project's recovery policy, and test restores before deleting the last known-good source. No new shadow JSON database or release-asset publication system is required.

## Source-page evidence and component captures (2026-11-04)

`ui/sourcePageLink.ts` now selects labels using generic `reviewed`, `sitemap`, `pattern`, or `observed` evidence, rather than hardcoded registry namespaces. Seven previously observed documentation anchors were inserted into authoritative PostgreSQL source-page rows using `level=observed` and `source=documented-anchor` and the compressed runtime snapshot was exported afterward. The source-page provenance gate recognizes this level while retaining its existing source URL and identity checks. Other registries require no code additions for original-page links.

The earlier component-capture review is documented in `docs/architecture/component-visual-previews.md`. A 236-image legacy manifest and its incremental OG-metadata crawler were retired after component-content verification proved insufficient. The subsequent three manually reviewed specimens and their manifest have also been removed from `public/data/`; optional preview loading now returns no images. No imagery is inferred from URL patterns or downloaded on hover.

Runtime source-page metadata is reconciled from the exported PostgreSQL source rows at build time. Coverage reports now include the `observed` level; published, reviewed, sitemap, pattern, observed, and missing totals describe the same snapshot rather than an earlier source-index document.

## Imported-catalog provenance atomicity (2026-11-04)

`import-registry-catalog.mjs` persists the imported curated item summaries and `catalog-import-report` inside a single PostgreSQL transaction. If the report cannot be written, neither the imported records nor the report is committed. The isolated PostgreSQL rollback test in `registryCatalogImport.test.ts` verifies this contract. Existing `--dry-run` leaves the database unchanged. Other pipeline publishing and reconciliation issues are tracked in `docs/refactor/plan.md`; this importer fix does not assert their completion.

## Runtime snapshot publication

`scripts/publication/build-runtime-data.mjs` reads registry, catalog, detail, source-page, route, and document rows in one read-only PostgreSQL transaction with `REPEATABLE READ` isolation. Both gzip files therefore come from the same database state.

`scripts/lib/runtime-publication.mjs` writes and verifies both files before replacing `public/data/runtime-manifest.json`. The manifest selects a SHA-256 generation directory. `src/registry-explorer/data/runtimeJson.ts` reads the manifest once per fetch function, so the catalog and later detail requests use the same generation.

`mise run build:check-runtime-data` checks the generation digest, catalog and detail counts, and exported documents. An HTTP 404 for the manifest selects the legacy fixed-name files. An invalid manifest or missing generation file causes an error instead of a fallback.

The publisher keeps old generation directories for clients that have already selected them. A static host must retain those files or deploy the entire site atomically. The publisher does not change PostgreSQL records or schema.
