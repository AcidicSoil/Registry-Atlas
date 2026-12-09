# Verification

Registry Atlas uses local verification as the authoritative project gate. Run verification from the canonical checkout or from the worktree whose changes you are validating; do not use GitHub Actions as a substitute for the repository's local checks.

## Full gate

```bash
mise run verify
```

The full gate runs source type-checking, test type-checking, the Vitest suite, generated registry-data validation, and the production build using the Node and pnpm versions pinned in `mise.toml`. It validates the current generated mirror but does not refresh registry data.

For a narrower test-only check:

```bash
mise run test
```

The underlying `pnpm verify` and `pnpm test` scripts remain available; mise is the preferred project entrypoint so local and CI toolchains stay aligned.

## Primary commands

Registry Atlas follows PAB's declarative task layout. `mise.toml` owns
all commands and ordered workflows; `package.json` exposes only nine primary
entrypoints. No separate command dispatcher is needed.

```bash
mise tasks ls               # Discover all named operations
mise run check              # Lint and typecheck
mise run lint               # All static lint gates, formatting check, and audit
mise run lint:design        # Tailwind and stylesheet ownership gates
mise run format:write       # Format authored files
mise run typecheck          # Application and test typechecking
mise run test               # Vitest, contract, gate proofs, and browser E2E
mise run test:local         # Offline test subset
mise run test:e2e           # Production build and browser tests
mise run test:browser       # Managed browser acceptance
mise run test:contract      # Product contract
mise run build              # Catalog validation and production build
mise run build:prepare-runtime-data # Explicit PostgreSQL export
mise run build:validate-data # Validate catalog data
mise run build:source-pages # Generate source-page index
mise run verify             # Complete PostgreSQL-backed verification
mise run verify:local       # CI-safe offline verification
mise run dev:preview        # Preview built website
mise run sync               # Refresh registries, catalog evidence, and icons
mise run sync:import --source /path/to/catalog.json # Reviewed import
mise run db                 # Database status and consistency check
mise run db:restore-check /path/to/backup.dump
```

Use `mise run <task>` for granular commands, such as `mise run test:contract`
and `mise run lint:design`. The nine primary commands work through either
`pnpm <group>` or `mise run <group>`. `pnpm sync` and `mise run sync` refresh official
registries, catalog evidence, and registry icons. `pnpm db` checks database
status and health. Mutating maintenance actions are explicitly named, such as
`mise run db:up` and `mise run db:migrate`.
The registry refresh already includes catalog-evidence collection, so the
standalone `sync:catalog-evidence` task is not repeated. `sync:import` requires a
reviewed `--source` file and remains explicit. Similarly, formatting writes,
commit-only checks, interactive watch/preview modes, and database migrations
remain named operations. `test:browser` requires a managed PinchTab session;
network-backed source audits and source-page indexing are explicit tasks.
The normal lint dependency scan covers module boundaries as well.

Full verification exports current local PostgreSQL runtime data first. Offline
verification uses existing published files without connecting to PostgreSQL.
Neither verification command refreshes upstream registries.

## Git worktree isolation

Root Vitest discovery intentionally excludes `**/.worktrees/**` through `vitest.config.ts`. This keeps verification for one checkout from silently collecting tests from sibling development worktrees stored beneath the repository.

This boundary matters when multiple implementation or documentation lanes are active at once: a test file that exists only in another `.worktrees/...` checkout is not part of the current checkout's test result. Validate each worktree from inside that worktree when its changes need verification.

The exclusion was added after canonical root discovery was shown to collect a duplicate test surface from an active sibling worktree. The regression check confirmed that a deliberately failing test under `.worktrees/` was excluded while the canonical test set still ran normally.

## Data refresh is separate

Verification does not synchronize the upstream registry mirror. Refresh it
explicitly, inspect the results, then run the maintainer gate:

```bash
mise run sync
mise run build:validate-data
mise run verify
```

See `docs/registry-explorer-data.md` for data authority and maintenance. The
dated reports below record historical verification and may refer to previously
exposed command aliases.

## Phase 5A catalog-policy verification (2026-11-04)

`data/loadRegistries.ts` returns one validated `LoadedRegistryData.policy` which `entry.ts` passes into the application shell. All policy-dependent core queries, route/query serialization, registry comparisons, source-page resolution, item detail loads and renderers take explicit `CatalogPolicy`. Shared mutable catalog configuration APIs were removed. `tests/registry-explorer/fixtures/testCatalogPolicy.ts` builds the test policy from the existing PostgreSQL-backed reference fixtures.

The 14 directly affected unit-test files passed (148 tests). Source and test TypeScript checks, `pnpm check`, and a fresh `pnpm build` passed. Browser verification against that build passed 3/3 desktop navigation/grid/directory tests, 3/3 mobile sidebar/grid tests and 3/3 isolated infinite-scroll tests. The earlier combined-run infinite-scroll timing variance remains an open baseline risk; isolated green tests do not resolve it. Formal independent PPM design-review and stale stack/feature-map evidence remain separately outstanding. See `docs/refactor/plan.md` and `docs/refactor/baseline.md`.

## Phase 5B runtime boundary verification (2026-11-04)

`data/runtimeJson.ts` parses decoded JSON through a caller-supplied validating callback; the main snapshot loader checks required object envelopes and validates the mirror before traversing records. The lazy details loader checks for an object map and clears rejected cache promises. `registryLoader.test.ts` covers missing/malformed top-level data, malformed mirror registries, invalid route-map shapes, successful gzip loading, and recovery after invalid detail payloads. `registryItemDetail.test.ts` retains item-detail fallback coverage. The PostgreSQL and compressed asset formats are unchanged. The impact-scoped verification passed 170/170 unit tests across 17 files, both TypeScript checks, `pnpm check`, the production build, three desktop browser checks, and three mobile browser checks. No full test suite was run. See `docs/refactor/plan.md` for remaining phases and certification blockers.

## Browser release checks

Automated verification does not replace a release browser/accessibility check. Build first, then run the existing desktop navigation, card actions, sidebar, setup-cart, and component-preview E2E tests:

```bash
pnpm build
pnpm exec e2e run tests/browser/catalog-navigation.e2e.ts tests/browser/card-navigation-actions.e2e.ts tests/browser/grouped-sidebar.e2e.ts tests/browser/setup-cart.e2e.ts tests/browser/catalog-link-preview.e2e.ts
```

For release acceptance, also inspect keyboard focus, narrow-width overflow, source links, and browser console errors. The previous `.planning/phases/04-install-actions-release-hardening/04-BROWSER-A11Y-SMOKE.md` reference pointed to a missing file and is no longer used.

## Updated PPM bootstrap (2026-11-02)

`project_bootstrap.py --project . --write` applied the Stackforge TypeScript, CSS, StyleX and Shadcn setups, generated mise tasks and Oxfmt 0.74.0. Its next preview has zero failures and reports unchanged mise/Oxfmt setup. StyleX is active through matching `@stylexjs/stylex@0.19.1` runtime and `@stylexjs/unplugin@0.19.1` Vite compiler, with native `*.stylex.ts` components and a first-party StyleX lint gate. Only Shadcn/Tailwind-v4 lint remains staged because the application does not use Tailwind. React Doctor scans the application but excludes backend maintenance scripts via `doctor.config.json`; the strict anti-slop Oxlint gate still checks authored scripts.

The approved Oxfmt 0.74.0 migration resolved **288 formatting differences**. `pnpm format:check` and the combined `pnpm check` both pass. The deterministic `scripts/quality/verify-oxfmt-migration.mjs` compares the changed code against the pre-migration commit using TypeScript AST nodes, CSS selectors/declarations, and parsed configuration values. Only five machine-owned historical evidence artifacts are excluded from formatting by explicit paths in `.oxfmtrc.json`; review approvals are not excluded. Oxlint's spacing autofixer and Stylelint's rule-spacing fixer restore mandatory readability without changing formatter settings or weakening rules. Source-linked PPM evidence hashes are refreshed only after their affected checks pass, without manufacturing new approvals.

For a later replay, run `node scripts/quality/verify-oxfmt-migration.mjs c81d56c` to compare current code with the pre-migration baseline.

## Historical StyleX-native UI verification (superseded)

The following historical checkpoint is superseded by the Resend/Tailwind migration. Current authority: DESIGN.md; run `mise run lint:design` and `mise run lint:styles`. The only application stylesheets are globals.css and tokens.css.

**Authority:** https://stylexjs.com/docs/llm-resources. For this project, official StyleX APIs and compiler behavior override local skill examples or generic CSS-to-StyleX conventions. No Tailwind runtime or React rewrite is involved.

- `src/registry-explorer/ui/tokens.stylex.ts` owns shared semantic values via `stylex.defineVars`, compiled into stable document-level custom properties so remaining global CSS consumes the same source of truth.
- `vite.config.ts` applies `@stylexjs/unplugin` to the HTML-entry Vite build. `vitest.config.ts` shares the same plugin, and the Vite test-specific hook disables only unnecessary long-lived CSS-update middleware so the tests exit reliably.
- Every migrated renderer uses official `stylex.attrs()` with `renderStyleXAttributes()` for escaped HTML-string output. Behavior uses `data-*`, ARIA and native element semantics, never generated atomic class names.
- Converted component CSS is deleted as each owner migrates; remaining `*.css` is still checked by Stylelint. Source-tree tests `stylexArchitecture.test.ts`, `stylexAttributes.test.ts`, and `stylexTokenLint.test.mjs` plus browser tests `stylex-registry-icon.e2e.ts`, `stylex-directory-layout.e2e.ts`, and desktop/mobile `stylex-catalog-grid.e2e.ts` cover integration, token validation, layout variants and stable browser output.
- **Not yet converted:** remaining global document/shell/navigation/setup CSS is intentionally still loaded until the corresponding markup/state ownership moves into StyleX. Migrated UI is not evidence that the entire application is StyleX-only. Historical design-review approval in `.design/standards.json` remains independently gated.

## Component-specific hover-preview redesign (2026-11-04)

The prior 236-entry URL image mapping is retired: 227 entries were from Aceternity, and the browser acceptance test only proved a .NET logo. The approved replacement uses three publisher-supplied component screenshots, manually reviewed for component-specific content and copied into `public/data/component-previews/`. The versioned `component-previews.json` records original item identity/source, publisher screenshot URL, verified timestamp and SHA-256. `componentPreviews.ts` accepts only local reviewed screenshots for exact source links; no icon/direct-image fallback, inferred OG image, iframe or new crawler remains. Missing evidence shows nothing. See `docs/architecture/component-visual-previews.md` for the actual data/provenance contract, pilot identities and limitations.

```bash
pnpm exec vitest run tests/registry-explorer/catalog-views/componentPreviews.test.ts tests/registry-explorer/catalog-views/catalogLinkPreview.test.ts
pnpm typecheck
mise run typecheck:tests
pnpm check
pnpm build
pnpm exec e2e run tests/browser/catalog-link-preview.e2e.ts
```

### Current pilot verification

The production build and both TypeScript checks passed. `pnpm check` passed anti-slop Oxlint, Stylelint, StyleX ESLint, Knip, dependency-cruiser, React Doctor, complexity and Oxfmt gates. Impact-scoped Vitest passed **26/26 tests** across `componentPreviews`, `catalogLinkPreview`, and `itemDetailView`. The production browser run passed **4/4 tests**: exact local previews for `@aceternity/animated-testimonials` (Components), `@reui/sheet-16` (Blocks), and `@shadcnblocks/about1` (item detail), plus a negative logo case. Each test checked the original source `href`, local image path, successful image decoding/visible paint and Escape dismissal. Screenshots were examined visually; they show actual UI specimens, not icons. Source identity and exact SHA-256 of all three tracked WebP files were checked against the runtime snapshot. This verifies the pilot, **not** broad catalog coverage or live interactive demonstrations.

The independent PPM project-standards closing check is **not** globally compliant: it reports a stale project stack/feature-map baseline and a missing independent source-linked `designReview` assessment. Those approval/evidence tasks were not rewritten or bypassed by this pilot.

### Earlier baseline (not remediated in this preview change)

The previous source navigation/database work passed 86 relevant unit tests and two browser tests, but those browser tests did **not** establish non-icon preview quality. `mise run test:contract` had five outstanding failures: four brittle shell/navigation source-text assertions and 432 stale reviewed-overlay input fingerprints in local canonical data. They are not part of the current component-preview change. The project also already had 41 package scripts against an existing limit of 40; this change does not add scripts or alter that test limit. Do not claim either the product-contract gate or the full suite is green without new evidence.

### Runtime source-coverage reconciliation

The local push hook opted into the full suite independently of this feature-scoped test plan. It uncovered a stale three-tier assertion in `sourcePageArtifact.test.ts`, now corrected for the new `observed` evidence level. `build-runtime-data.mjs` now recomputes source-page coverage from exported PostgreSQL rows and includes `observed` counts, rather than publishing the older coverage document unchanged after independently reviewed source-row additions. An impact-scoped projection test and generated-snapshot test pass.

The hook also reported the existing `projectTasks.test.ts` package-script limit failure: **41** scripts against a limit of **40**. The obsolete media collector is now removed, and no new package alias was introduced. Resolving this baseline remains separate.

## Approved refactor continuation verification (2026-11-04)

- The 5C route codec and browser-history separation has focused tests in `browseRouteState.test.ts` and `browseHistory.test.ts`. Earlier in this session, routing/history/shell tests passed **56/56**, production navigation and infinite scrolling passed **4/4** browser tests against a fresh build, and TypeScript and project quality gates passed.
- The approved 5E importer change was developed against a failing regression test and then passed **12/12** tests in `registryCatalogImport.test.ts` and `postgresStorage.test.ts`, including isolated PostgreSQL rollback on a failing provenance write; test TypeScript passed.
- No production PostgreSQL writes, reviewer decision resets, classification-hash rewrites, schema migration, or full-suite run accompanied these changes. The original read-only source reconciliation reported 46,397 source pages and zero proposed changes.
- The remaining 432 stale classifications and 131 missing review identities, 5D StyleX work, multi-asset atomic publication, and independent PPM design/standards review remain **open** until evidenced and verified separately. Source-evidence conflict protection was added separately on November 6.

## Phase 5E: read-only snapshot consistency verification (2026-11-04)

`readRuntimePayloads` now executes every PostgreSQL source query inside a single repeatable-read, read-only transaction. The focused regression test failed first when the function was absent, then passed with the transaction implementation. The actual local PostgreSQL export and static artifact integrity check passed for 118,643 catalog and detail records; **7/7** related projection, runtime flow and source-page artifact tests passed. The transaction provides a coherent database read generation but does not make the two output files an atomic publication unit. No database mutations, migration or full-suite run occurred.

## Complete lint gate remediation (2026-11-07)

`pnpm lint` now calls the canonical Mise lint workflow. This preserves dependency-cruiser coverage of `src` and `tests`, and runs the canonical Oxlint/anti-slop, Stylelint, StyleX ESLint, Knip, dependency-boundary, React Doctor, CCCC, and Oxfmt gates without recursively calling lint. The script contract in `projectTasks.test.ts` asserts this wiring.

The project CCCC policy remains strict at **maximum cognitive 10** and **maximum cyclomatic 8**, without exceptions. Source-backed refactors in `src/registry-explorer/core/`, `data/`, `entry.ts`, and `ui/` resolved **42 existing per-function threshold violations** through named validation, route, rendering, and event-handler helpers. The current CCCC report covers 61 files and 723 functions, with maximum cognitive **10**, maximum cyclomatic **8**, and zero parser errors. `qualityToolingContract.test.ts` now asserts these configured limits rather than the superseded 15/10 baseline.

Verified: `pnpm lint` exited **0**, including the no-issues React Doctor run; source and test TypeScript checks passed. Impact-scoped Vitest suites were run throughout the core, data, and shell refactor, including the shell's sidebar disclosure and focus behavior. The refreshed production build and test TypeScript check passed. Six browser E2E checks passed across catalog navigation, card navigation/copy controls, grouped sidebar and setup cart (4 files, 6 tests). The old 15/10 contract assertion in `qualityToolingContract.test.ts` was updated to 10/8 and its three focused tests passed. The full unit suite then passed **638 tests** (94 files passed, 1 file skipped; 8 live tests intentionally skipped) with zero failures. The package build, including runtime-data validation and SBOM generation, passed. The independent PPM design assessment and reviewed classification fingerprints remain outside the scope of the lint gate and are not represented as certified.

## Repowise-generated guidance and formatting ownership (2026-11-07)

The installed Repowise post-commit hook refreshes `AGENTS.md` and `.github/copilot-instructions.md`, including the indexed commit and its generated Markdown structure. Oxfmt reformatted those managed sections differently, so the next post-commit regeneration immediately reintroduced pre-push `format:check` failures. `.oxfmtrc.json` now excludes only those two Repowise-owned outputs; it continues checking project source, tests, and hand-written documentation. The quality-tooling contract asserts these exclusions. No source lint, complexity, type-check, test, or build gates were relaxed.

## Registry icon and install-queue cleanup (2026-11-09)

- `registryIcon.stylex.ts` now renders transparent, borderless logo shells without altering dimensions, source-image candidates, or initial-letter fallbacks. The unused `--registry-icon-surface` token was removed. The before/after directory-card computed styles and screenshots are recorded under `.design/evidence/registry-icon-card-2026-11-09.json` and its paired PNGs. The scoped PPM prework check passed; this is **not** a global standards certification.
- `installActions.ts` now owns `dedupeInstallTokens`; `installQueue.ts` re-exports it for compatibility rather than maintaining a second implementation. The UI shell's DOM attribute reader was renamed `readRegistryIconCandidates` to distinguish parsing from source URL generation.
- TDD: `installQueue.test.ts` initially failed because the canonical helper was not exported, then passed after consolidation. Four affected Vitest files passed **59/59** tests. Source/test TypeScript, targeted Oxlint and Oxfmt checks passed; the production build passed. A fresh build passed **2/2** browser E2E checks (`setup-cart.e2e.ts` and `stylex-registry-icon.e2e.ts`). The root `pnpm lint` run reached `format:check` and initially found one formatting issue in the new evidence JSON; it was corrected, its recorded hash was refreshed, and `oxfmt --check .` passed. `pnpm lint` was not rerun in full after that format-only correction.
- **5D StyleX ownership review:** migrated registry icons, directory cards and catalog-card primitives remain owned by the respective `*.stylex.ts` files. Global and feature CSS still own document, shell, navigation, and setup styling. `catalog-browse.css` and `app-shell-core.css` both target the unavailable-component placeholder, but their declarations serve different states; no CSS was deleted without independent rendered parity.
- The first 5E review found two independent gzip writes and no shared generation resolver. It required a manifest and failure tests, which the next section covers. That earlier cleanup did not change the publisher.

## Phase 5E: runtime publication checks (2026-11-09)

The new publisher writes both gzip files before it replaces `runtime-manifest.json`. The browser uses the selected generation for catalog and lazy detail requests. It falls back to legacy filenames only when the manifest returns HTTP 404.

- All 77 affected Vitest tests passed across eight files. The new tests cover concurrent publishers, serialization failures, abandoned staging directories, invalid manifests, missing files, manifest retries, and generation integrity.
- Three production-browser tests passed after `pnpm build`: `runtime-generation.e2e.ts`, `catalog-navigation.e2e.ts`, and `stylex-registry-icon.e2e.ts`. The first test checks the catalog and detail URLs selected by the manifest.
- `mise run build:prepare-runtime-data` exported 118,643 catalog records and 118,643 details. `mise run build:check-runtime-data` verified both counts, the generation digest, and 16 documents. The source-evidence dry run found 46,397 matching pages, with no missing records or conflicts. None of these steps wrote to PostgreSQL.
- Source and test TypeScript checks, dependency-cruiser, Oxlint, Knip, Oxfmt, CCCC, and the production build passed.

The manifest selects a complete local generation; it does not control the order of concurrent exports. Older generations stay on disk for open clients. The hosting system must also retain those assets. This work did not deploy the site, run the full unit suite, or certify the entire project against PPM standards.

## System One module organization (2026-11-09)

`scripts/lib/systemone/` owns the three private decision adapters: `identity.mjs`, `group.mjs`, and `taxonomy.mjs`. `endpoint.mjs` owns their shared local-URL validation and the catalog decision endpoint used by group and taxonomy. The identity adapter keeps its separate port 8080 default; catalog decisions retain port 8775. There is no barrel file or old-path wrapper because these are internal modules with updated in-repository consumers.

The stable CLI entrypoints remain `scripts/catalog/classify-registry-catalog.mjs` and `scripts/sources/survey-registry-catalog-structure.mjs`. Unit tests stay in `tests/registry-explorer/` to match the project's test layout. Historical `docs/superpowers/` plans retain their original paths as records of the earlier implementation.

The three adapter tests, shared endpoint tests, classifier tests, catalog CLI tests, runtime-contract tests, and survey tests passed **67/67** across eight files. A test targeting each new adapter path failed before the files moved; a dedicated shared-endpoint test failed before the common validator was implemented. The combined lint, TypeScript checks, and production build passed after the initial move. Scoped checks were rerun after endpoint-constant deduplication. The full test suite and live System One model tests were not run.

## Reviewed preview recovery and classification-drift audit (2026-11-09)

The November 8 removal of preview assets left `entry.ts` requesting a manifest that no longer existed. This change restores the three **previously reviewed** WebP captures and manifest from commit `3bda23b0`, plus the removed source-hover browser test. It does not capture new imagery or expand the three-item pilot. The regression test first failed with `ENOENT`, then passed after restoring the original assets. Each asset's bytes match its recorded SHA-256 and the source URL matches the currently generated source-page manifest. All four source-hover browser tests passed against a fresh production build, including the icon-negative case.

The read-only `node scripts/audits/report-classification-drift.mjs` command now writes `.instance/reviews/catalog-classification-drift.json` with reviewed identities, current source metadata, old input fingerprints and computed current fingerprints. The resulting queue has **26,603 reviewed identities: 26,040 matched, 432 stale, and 131 absent**. A regression test covers stale, missing, matching and duplicate-variant cases. The original classification-run rows are no longer present in PostgreSQL; the reporter does **not** reapprove classifications, rewrite fingerprints or mutate database records. `mise run test:contract` and `mise run build:validate-data` must continue to fail until the changed inputs are reviewed and the approved classifications are promoted through the existing gate.

The obsolete `.planning/` browser-smoke link was replaced with runnable desktop E2E commands. `TODO.md` now records current PostgreSQL-era tasks instead of the superseded SQLite worktree. Hosted publication and complete CSS/StyleX ownership remain outside this recovery.

## Current-index classification retirement (2026-11-10)

The official Animate UI source at `https://animate-ui.com/r/registry.json` and PostgreSQL each contain 789 current items. Its old v1 registry is not imported. The 27 old reviewed identities are absent from the current index; their approvals were retired rather than resurrecting outdated components.

`scripts/lib/classification/overlay.mjs` now uses each successfully refreshed source index to identify absent approvals. Both sync entrypoints use the same projector and record retirements in the catalog transaction. The now-retired single-namespace reconciliation command confirmed that the upstream and local identity sets matched before applying the targeted Animate UI retirement. A read-only dry-run preceded the 27-row change. A repeated dry-run found no remaining Animate UI retirements.

The retirement audit records prior identities and fingerprints but is not used as a fallback catalog. PostgreSQL still contains all 789 current Animate UI items and 118,643 matching catalog/detail pairs across 469 namespaces. The updated report has 26,576 active reviewed classifications: 26,040 matching, 432 input-changed, and 104 missing elsewhere. `mise run test:contract` still fails on the 432 genuine input mismatches. No approval fingerprint was rewritten.

Tests exercised failed and successful refreshes, empty-index rejection, source/database disagreement, idempotence, projection, and isolated PostgreSQL commit/rollback. Independent changes already staged or deleted under `.gitignore` and `tools/` were not modified.

## Complete current-source classification reconciliation (2026-11-10)

A live source audit found 432 changed approved inputs and 104 absent identities across several registries. The scoped reconciler `scripts/audits/reconcile-catalog-queue.mjs` combines all affected registries in one dry-run/transaction workflow. The source fetch confirmed 31 current indexes and two namespaces absent from the official registry directory. A duplicate upstream `@ssych/market-watchlist` index identity was resolved against the single official item JSON; its two index records disagreed in type. The importer now resolves such conflicts from the authoritative same-source item endpoint and fails closed if that endpoint is unavailable.

The pre-change PostgreSQL backup completed at `/mnt/i/Backups/Registry-Atlas/PostgreSQL/registry-atlas-20261110T201515Z.dump`. The dry run projected zero stale and zero missing references. The apply transaction revalidated 429 classifications whose canonical categories were independently reproduced from current source fields, retired 138 identities absent from official indexes, retired six identities from two removed registry namespaces, and retired five changed classifications that could not be deterministically verified. The retirement and revalidation audits preserve prior fingerprints, reasons, and source provenance; they are **not** alternative catalogs or approvals.

After the transaction, `node scripts/audits/report-classification-drift.mjs` reported **26,427 reviewed, 26,427 matching, zero stale, zero missing**. `mise run db:check` verified 120,407 catalog entries and 120,407 matching details across 469 namespaces. `mise run test:contract`, `mise run build:validate-data`, `mise run build:prepare-runtime-data`, and `mise run build:check-runtime-data` passed. Data validation retained four existing official-directory HTTP URL warnings. The generated runtime generation is `87b34032f8f9266a99579e56bd61a4797101d8093983c8aa9165556781b56a8f`. A repeated reconciliation returned `alreadyCurrent: true`.

The five unverified changed items are `@d2/alert`, `@d2/card`, `@d2/progress`, `@kokonutui/card-stack`, and `@mewo/marquee`. Their categories were not silently reapproved. Full source/visual review is required before restoring classifications for them. The same database transaction updated only the current catalog and active approval records; no superseded registry index or shadow database was added.

## P1 Desktop/mobile UX acceptance (2026-11-10)

Fresh `pnpm build` assets were served by the production-preview runner. **16 desktop browser cases passed** across `card-navigation-actions` (2), `catalog-navigation` (1), `grouped-sidebar` (2), `stylex-directory-layout` (1), `app-shell-panels` (4), `catalog-link-preview` (4), `refactor-baseline` (1), and `stylex-catalog-grid` (1). **Seven mobile cases passed** using the separate `e2e.mobile.config.ts` at 390×844: `card-navigation-actions` (1), `grouped-sidebar` (2), `native-sidebar` (2), `stylex-catalog-grid` (1), and `refactor-baseline` (1).

- **Routes and card/source links:** desktop catalog navigation, card actions, and upstream preview links passed; mobile card actions passed.
- **Filters and keyboard/focus behavior:** desktop/mobile grouped-sidebar selection and Enter/Escape; keyboard-adjustable desktop panels; mobile modal dismissal and focus restoration passed.
- **Overflow and layout:** desktop 1440×900 three-column catalog and mobile 390×844 single-column grid/viewport checks passed; the StyleX directory sidebar computed layout retained grid, 0px gap, and 18px bottom padding.
- **Visual evidence:** fresh desktop and mobile screenshots were inspected, not reused from historical review runs. Accepted local captures: `.e2e/proof/ux-20261110-desktop/results/` and `.e2e/proof/ux-20261110-mobile/results/`. Desktop content/sidebar remained legible without apparent clipping; the mobile navigation modal stayed within its viewport with a scrim behind it.

The test-based UX acceptance is complete for the selected routes and interactions. **This is not formal WCAG certification or production-release acceptance**; those are separate tasks. The generated `.design/standards.json` still includes historical source inventory references and must be refreshed through the PPM-owned standards workflow when that certification proceeds; do not falsify those review records.

## P1 StyleX ownership and official HTTP-source findings (2026-11-10)

- The 67-line `catalog-library-cards.css` contained one live registry-directory sidebar wrapper and several unused selectors. The wrapper and shared catalog navigation roots are now styled by `sidebarNavigation.stylex.ts`; the dead stylesheet, HTML import, and redundant CSS selector were removed. `renderRegistryDirectorySidebar` retains the shared navigation class only for still-active global navigation rules, and its owner supplies the StyleX attributes. `stylexArchitecture`, `stylesheetOwnership`, and `registryDirectoryView` regression tests passed (13 total). This is one verified migration slice, **not** full StyleX conversion.
- The canonical registry directory at `https://ui.shadcn.com/r/registries.json` still publishes `http://shadcn-map.vercel.app/r/{name}.json` and `http://ui.wandry.com.ua/`. The former redirects to a valid HTTPS endpoint; the latter redirects to HTTPS with an expired TLS certificate. Neither should be overwritten locally as if the upstream source had been repaired. Validation now deduplicates only exact HTTP warnings from mirrored raw/official fields: **two distinct warnings remain**, with HTTP severity and raw-source provenance unchanged. Registry-mirror tests cover both exact mirrored values and divergent official values. These two upstream fixes remain blocked on publisher action.
- The root script ownership review covers all 33 root `*.mjs` commands; see `docs/architecture/scripts.md`. No path was relocated without proven redundancy and caller-safe migration.

## Grouped taxonomy StyleX and standards refresh (2026-11-11)

The PPM-owned standards stage archived the old selected OrchestKit catalog in `.design/backups/`, replaced the active selected catalog with project-owned policies, and narrowed the current task to navigation, sidebars, and visual styling. The archive matches the pre-refresh committed baseline byte-for-byte; Oxfmt excludes only `.design/backups/standards-catalog-*.json` to preserve that source evidence, while the active `.design/standards.json` remains generated by the PPM owner. The previous user-approved design record was revalidated against seven unchanged source and rendered-evidence digests, the same existing decision reference, and the current official Google `DESIGN.md` linter (zero errors/warnings). This restores **targeted prework** without claiming project-wide design certification. The unified `pinchtab-profile-manager tooling refresh` preview remains blocked by independent tooling configuration review for React Doctor and Oxlint; that stage was not forcibly applied or overwritten.

`sidebarTaxonomy.stylex.ts` now owns grouped taxonomy layout, selected color, counts, nested row dimensions, native `<details open>` chevron rotation, and reduced-motion transition. The catalog navigation renderer applies the group marker and typed StyleX attributes directly. The 59-line `sidebar-taxonomy.css` and its HTML link were removed; no parallel CSS fallback was added.

A failing architecture test preceded implementation, then all 11 initial grouped-navigation/architecture tests passed. Source and test TypeScript, StyleX ESLint, Stylelint, and the production build passed. Production-browser checks passed two desktop tests (expanded chevron computed transform, native disclosure, routing, and filter history) and two mobile tests (filter selection and Escape modal dismissal). Remaining legacy CSS outside this component retains its existing owners.

## Catalog card actions — modern web guidance audit (2026-11-13)

The project-owned `modern-web-guidance` CLI (skill version `2026_11_09-5bcc021b`) was searched for accessible copy buttons, clipboard text copying, and interactive card actions. The retrieved `copy-button`, `accessibility`, and `form-factor-adaptation` guides were checked against the **catalog card and shared copy handler**; this does not certify unrelated frontend pages.

- The catalog card's copy-name button now directly follows **Registry homepage**, before the optional **Source** link. Removing its automatic start margin keeps the actions visually adjacent in grid and list layouts.
- `copyName` uses logical minimum target dimensions (32px, 44px for coarse pointers). The footer links use 24px minimum block sizing, increasing to 44px for coarse pointers. Native semantic anchors/buttons and the existing visible, `role="status"` copy feedback remain unchanged. No additional clipboard invocation path or deprecated `execCommand` fallback was introduced.
- The primary card navigation link previously suppressed `:focus-visible` outlines. It now receives a 2px primary-color outline inset within the card's clipped surface.
- Red/green rendering regression: copy-name ordering failed before implementation; 22 card-rendering tests now pass. Focused card, shell, and StyleX suite: 63 passing. Production build passed. Desktop card browser regression: 2 passing; mobile viewport regression: 1 passing. E2E asserts action adjacency, independently interactive links, clipboard feedback, target dimensions, and no mobile horizontal overflow. The first desktop E2E attempt timed out while the app showed `Loading catalog...`; fresh browser diagnostics confirmed a successful HTTP 200 catalog request and a subsequent run passed. This startup variability is not claimed fixed.

## Progressive results and source-preview follow-up (2026-11-13)

The `modern-web-guidance` `accessibility`, `dynamic-sort`, `hovercard`, `interest-triggered-tooltips`, and `viewport-aware-dropdowns` guides were reviewed against progressive result feeds and source-link previews. Existing preview code keeps the source anchor's native navigation, uses reviewed local imagery, exposes a tooltip description on focus, and supports Escape dismissal. It remains a cross-browser JavaScript positioning fallback rather than introducing limited-support Interest Invokers and multiple polyfills.

The progressive loader replaced the focused **Load more items** control on rerender, dropping keyboard focus. The red/green browser regression demonstrated the failure and verified the fix. `shellBrowseFeed.ts` now restores focus to the equivalent new button only when the old button held focus, using `preventScroll`; observer-driven loads without that focus do not move it. `tests/browser/infinite-scroll.e2e.ts` covers keyboard activation and automatic loading; `tests/browser/catalog-link-preview.e2e.ts` verifies focus, accessible description, and Escape dismissal.

Two historical preview fixtures, `@reui/sheet-16` and `@shadcnblocks/about1`, still have source-page records observed on October 12. The loader rejects their sitemap evidence after 30 days, so their original source links are currently withheld. The November 4/9 browser claims about those links do not represent today's data. The source-page validation contract was preserved; refreshing upstream source evidence is separate from this frontend audit.
