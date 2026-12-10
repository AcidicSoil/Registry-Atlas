# Isolated official registry verifier

Active synchronization, configuration, schedules, storage, and UI remain untouched.

## Design

Use one read-only verifier accepting an official directory entry, optional
publisher-confirmed source evidence, and previous catalog identities. Prefer
the official client for namespace, GitHub and direct manifest retrieval. Do
not create per-registry adapters, infer styles, scrape arbitrary sites for
install commands, or reinterpret incompatible registry formats.

Alternative: change active collector behind a flag. Rejected because it
would change the existing synchronization implementation before cutover.

```mermaid
flowchart TD
  A[Directory entry and prior identities] --> B[Independent homepage observation]
  A --> C[Official client using documented configuration]
  C --> D{Complete catalog retrieved?}
  D -- Yes --> E[Compare identity and type coverage]
  D -- No --> F{Publisher-confirmed alternative?}
  F -- Yes --> C
  F -- No --> G[Report unresolved catalog]
  E --> H[Retrieve one explicitly identified item]
  B --> I[Read-only report]
  G --> I
  H --> I
```

- Homepage response, catalog retrieval and item verification are separate facts.
- HTTP 200 is not proof of publisher identity or rendered usability.
- A missing style is an explicit configuration requirement, not a guessed style.
- Use documented namespace configuration, exact manifest URL, or native GitHub
  address (including an explicit repository homepage). Additional sources must
  match the current directory identity and have publisher evidence.
- Report pagination, duplicate names, missing prior names and changed types.
  Never use a failed/partial result to delete prior data.
- Only retrieve a sample identified by the input; do not infer an item URL
  from an unrelated manifest path. Verify matching name, type and source files.
- Do not install code or execute publisher build scripts.
- A separate local package uses the same official registry library as the
  previous successful shadcn CLI assessment. No production dependency change.
- This prototype does not automatically crawl websites or GitHub trees.
  Arbitrary alternative-source discovery remains an explicit approval decision.

## Implementation and acceptance

1. Add failing deterministic tests for independent observations, style handling,
   documented source fallback, partial/duplicate catalogs, source identity
   drift and sample verification.
2. Implement minimal generic orchestration around the official APIs.
3. Run fixture tests with the real SDK against a local HTTP registry, then
   evaluate the 14 already verified candidate configurations in isolation.
4. Record differences and limitations. No cutover, no live database writes.

## Verification results

Implemented in `tools/official-registry-check/` as a standalone package. The official SDK is pinned at 0.3.1. Eleven real-SDK local HTTP fixture regression tests passed; all 14 publisher-evidence live cases retrieved their catalog and matched one requested source-bearing component. The verifier counts raw items, unlike the earlier Atlas-discoverable total of 2,200. No production writer, dependency, schedule, UI, or active sync path was changed. The tool uses existing pure input guards, not the active collector.

| Registry        | Raw catalog entries | Verified sample       |
| --------------- | ------------------: | --------------------- |
| @abstract       |                  13 | connect-wallet-button |
| @animbits       |                  99 | text-word-carousel    |
| @aniui          |                 167 | accordion             |
| @creative-tim   |                 168 | accordion             |
| @doras-ui       |                   4 | clipboard             |
| @formdef        |                  24 | text-field            |
| @grainly-icons  |                  23 | a-arrow-down          |
| @heatmap        |                   4 | calendar-heatmap      |
| @icons-animated |                1318 | hugeicons-heart       |
| @jalco          |                  36 | github-stars-button   |
| @neobrutalism   |                 127 | accordion             |
| @remotionui     |                 254 | fade-in               |
| @shieldcn       |                   3 | readme-badge          |
| @square-ui      |                  22 | emails                |

Remaining limitations: 50 unresolved source catalogs, no automatic discovery of arbitrary publisher links, no full-corpus parity check, no browser-rendered homepage identity check, and no proof of full installation/dependency resolution. The trusted publisher evidence input is identity-bound but its provenance is reviewed externally. No new source adapter or cutover is authorized.

## Sealambda source reuse — blocked

The operator requested reuse of Sealambda's actual repository discovery logic,
not a new custom resolver. The website links to
https://github.com/sealambda/shadcn-maturity-index, but the anonymous Git
clone could not read the repository. The public repository page, GitHub REST
repository endpoint, and raw main README each returned HTTP 404. The
Sealambda account's public repository listing did not include the project.

The published dataset at https://shadcn.sealambda.com/data/registries.json
was accessible. Its November 15, 2026 snapshot contains 565 registries:
355 html, 82 manual, 10 url, 5 registry, and 113 none source labels. These
labels describe observed output categories, not the resolver's actual
implementation, matching rules, ordering, or ownership checks.

No source code was copied, and no new discovery implementation was introduced.
Obtain the actual source or explicit approval for an independently implemented
equivalent before proceeding. Existing verification and synchronization
remain unchanged. The dataset may provide research leads but must not be
treated as verified publisher ownership or a replacement for live validation.

## Full inventory and duplicate identity recheck — 2026-12-08

The first audit observed all 653 namespaces: 587 compatible, 11 incomplete, 44 failed, eight access-restricted, two rate-limited and one configuration-required. 540 requested source-bearing samples verified. The frozen published baseline matches all 173,044 live PostgreSQL name/type identities and directory homepage/URL pairs, verified by read-only repeatable-read SQL inside the healthy database container. The application host-loopback connection timed out on port 55432.

The incumbent collector resolves duplicate index names against the actual item endpoint. The isolated verifier now supports explicitly supplied duplicate item addresses, using the official SDK to confirm the name and type before replacing ambiguous index rows. Unresolved duplicates remain incompatible. No publisher-specific resolver or production change was introduced.

Rechecked 16 cases (11 incomplete, two rate-limited, three HTTP 503). Nine duplicate cases resolved: @aceternity, @sudokw, @ssych, @systaliko-ui, @blocks-so, @paceui, @designali, @roiui, @svgl. Kanpeki retains an unresolved duplicate; NavUI still lacks three previous names. The transient failures persisted. Combined result: 596 compatible registries covering 164,853 of 173,044 previous item identities. Evidence: reports/official-sdk-compatibility/v1/ and v2/. These are mixed-time observations, not a fresh full rerun or proof of installability. Cutover remains blocked.

## Schema-validation and individual item parity — 2026-12-08

Confirmed @shadcn/registry 0.3.1 is the published latest version. All five
catalog PARSE_ERROR cases reproduce with both getRegistry and searchRegistries.
The public registryItemSchema was also applied individually to the observed
index entries, solely for diagnosis; no malformed input was normalized.

| Namespace   | Catalog problem                            | Baseline items | Matching item responses | Source-bearing |
| ----------- | ------------------------------------------ | -------------: | ----------------------: | -------------: |
| @blockforge | 23 page entries lack required file targets |            211 |                      44 |             44 |
| @launchui   | One index item lacks seven file targets    |             24 |                      24 |             15 |
| @nexus-labs | One font entry lacks font configuration    |            104 |                     104 |            104 |
| @uitripled  | Root name and homepage absent              |            282 |                     282 |            282 |
| @uui        | Invalid CSS property structure on one item |              6 |                       5 |              5 |
| Total       |                                            |            627 |                     459 |            450 |

Blockforge returned HTTP 401 for 167 individual items; UUI's remaining item
failed schema validation. Nine matching LaunchUI items contained no inlined
source. A successful item response is not installation/dependency proof.
The 107 Nexus index entries include three non-Atlas baseline entries; the
malformed font entry is outside the prior discoverable set. UI Tripled has
282 individually schema-valid index entries, but the root remains invalid.

Two other incomplete catalogs were examined: Kanpeki's sole duplicate is
toggle-group-demo, an example excluded by Atlas's existing discoverable-type
policy. NavUI's three prior names absent from the index all still return
matching name/type at their recorded item URLs. Neither observation makes
the raw catalog complete and valid; do not silently erase the discrepancies.

The five malformed roots and two incomplete catalogs remain in the 57
unresolved cases. Proposed approval boundary: an isolated, generic read-only
index evidence fallback using the official item schema and SDK for individual
retrieval, retaining rejected entries and root violations explicitly. Keep
old identities if an endpoint or index is incomplete; never invent targets,
font configuration or CSS values. Do not install or execute publisher code,
bypass authorization, alter production synchronization or claim full parity.
Approval for custom fallback behavior is required by AGENTS.md.

Evidence: reports/official-sdk-compatibility/v3/ (schema-results.json,
search-results.json, item-results.jsonl, per-registry index observations,
summary.json, navui-results.json and diagnostic scripts).
Official API/schema documentation:
https://ui.shadcn.com/docs/registry/api-reference
https://ui.shadcn.com/docs/registry/registry-json
https://ui.shadcn.com/docs/registry/registry-item-json

## Approved schema-evidence fallback

Operator approved the generic fallback after the v3 audit. Implemented in
`tools/official-registry-check/schema-evidence.mjs` and wired into the isolated
verifier only. An explicit identity-bound manifest must first fail official
SDK parsing; HTTP access failures do not trigger fallback. The envelope and
entries are validated separately with the official schemas, since nested
invalid fields can mask envelope issues. Explicit prior item URLs are
optionally checked with the SDK, without inventing URLs or metadata.
Schema-partial remains incompatible for complete-catalog replacement.

The v4 live rerun completed all five registries and all 627 recorded prior
item addresses. It reproduced 459 matching identities, 450 source-bearing,
167 access-restricted and one schema failure. It retained 604 valid index
entries, 26 rejected entries and two root issues; raw catalog coverage
remains unapproved. Reports: reports/official-sdk-compatibility/v4/.
All 15 isolated verifier tests passed, targeted lint and formatting passed;
deslop still reports eight existing findings. Production sync, source
overrides, database and shared model configuration remain unchanged.

## Collector-first correction — 2026-12-08

The official SDK is an optional validation/retrieval tool, not a replacement for the existing discovery and recovery flow. The isolated compare command now runs the incumbent collector and applies the SDK schema to the same response. Collector results remain authoritative; strict validation is advisory. Independent endpoint failures are not replacement regressions.

The live comparison of the remaining 47 registries found four working incumbent catalogs with strict SDK schema rejection (Blockforge, LaunchUI, UI Tripled, UUI; 523 items). The other 43 also failed the incumbent refresh; all 6,934 previously indexed items in those namespaces retained their counts. These failures are separate from SDK adoption. No production cutover or sync change occurred. Evidence: reports/official-sdk-compatibility/v6/. Schema validity alone does not establish installation or metadata parity. Tests: 17 isolated and 22 incumbent collector tests passed; targeted lint passed; eight existing architectural findings remain.

## Current-only catalog policy (2026-12-08)

Operator superseded historical catalog preservation and alternate recovery
lists. Publish only the current successful catalog responses from the
official directory; failed namespaces have no component rows. Restore
components by fetching a fresh catalog when the endpoint returns. Previous
item counts cannot veto a valid smaller catalog. The existing collector is
not replaced with an SDK-only synchronization path.
