# Official registry client — isolated assessment

Baseline captured: 2026-12-08T03:21:44.01582+00:00. Official package: `shadcn@4.24.1`. Active sync unchanged; no cutover.

## Results

- 78 namespaces: all 65 locally unavailable/stale plus 13 current samples.
- 36 problem-registry homepage requests returned HTTP 200; 35 of those still failed catalog retrieval. A 200 response, including after redirects, does not establish publisher identity, rendered website usability, or item installability.
- Default official client succeeded for 11/78 (10 current samples and @cubby-ui). The existing three verified source configurations succeeded using the official client.
- All 13 previously current samples retained 27,826 exact discoverable names/types and normalized detail records with those configurations. This is a sample, not complete corpus parity.
- @cubby-ui: 83 raw items, 74 discoverable items, exact identity and detail parity.
- @neobrutalism: official GitHub registry API retrieved 127 discoverable items from ekmas/neobrutalism-components, whose catalog homepage is https://neobrutalism.dev. No production recovery performed.
- @square-ui: documented GitHub registry lookup of lndev-ui/square-ui failed to read registry.json; the SDK reported using gh credentials during this failed lookup. Do not treat this as an anonymous test; future public-only probes must isolate credential discovery.
- Official directory retrieval returned 653 identities but stripped all health/ranking fields. Direct official directory JSON retained 653 health and 615 ranking records.
- Official search returned two distinct pages (2 + 2 results, total 471); this tests the official search contract, not arbitrary upstream pagination. @registrydirectory returned 27,840 raw entries and pagination with hasMore=false.
- Individual @alexandrejoly/lightbox retrieval succeeded.

## Metadata compatibility (same cached payload before/after official schema parsing)

| Registry    | Publication claims raw/parsed | Release claims raw/parsed | Version mappings raw/parsed |
| ----------- | ----------------------------: | ------------------------: | --------------------------: |
| @craftui    |                       184/184 |                       0/0 |                         0/0 |
| @litt       |                           0/0 |                   161/161 |                         0/0 |
| @ballmac    |                           0/0 |                     58/58 |                         0/0 |
| @fancy-ui   |                           0/0 |                       0/0 |                     160/160 |
| @signoff-ui |                           0/0 |                       0/0 |                       13/13 |
| @soralabs   |                           0/0 |                       6/6 |                         0/0 |

All six payloads passed the official schema. Exact release rows and mapping declarations matched. Publication counts matched; full publication claim identity parity was not measured.

## Per-registry observations

| Namespace          | Stored state | Homepage HTTP | Default SDK result | Indexed baseline | SDK discoverable | Existing verified configuration |
| ------------------ | ------------ | ------------: | ------------------ | ---------------: | ---------------: | ------------------------------- |
| @abstract          | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @aevr              | unavailable  |           402 | FETCH_ERROR        |                5 |                — | —                               |
| @agentui           | unavailable  |           404 | NOT_FOUND          |               21 |                — | —                               |
| @ai-blocks         | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @alexandrejoly     | available    |           200 | OK                 |               14 |               14 | —                               |
| @amicro            | unavailable  |           429 | FETCH_ERROR        |              162 |                — | —                               |
| @animbits          | unavailable  |           200 | NOT_FOUND          |               84 |                — | —                               |
| @aniui             | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @arc               | unavailable  |           404 | NOT_FOUND          |                2 |                — | —                               |
| @balick            | unavailable  |           402 | FETCH_ERROR        |               83 |                — | —                               |
| @ballmac           | available    |           200 | OK                 |              218 |              218 | —                               |
| @blockdex          | unavailable  |           200 | SyntaxError        |              358 |                — | —                               |
| @blockus           | unavailable  |           200 | SyntaxError        |                0 |                — | —                               |
| @craftui           | available    |           200 | OK                 |              185 |              185 | —                               |
| @creative-tim      | unavailable  |           200 | FETCH_ERROR        |                0 |                — | —                               |
| @cubby-ui          | stale        |           200 | OK                 |               74 |               74 | —                               |
| @darx              | unavailable  |   no response | Error              |                0 |                — | —                               |
| @doras-ui          | unavailable  |           200 | FETCH_ERROR        |                0 |                — | —                               |
| @dotquilt          | available    |           200 | OK                 |                6 |                6 | —                               |
| @elevenlabs-ui     | unavailable  |           429 | FETCH_ERROR        |                0 |                — | —                               |
| @emailcn           | unavailable  |           503 | FETCH_ERROR        |              286 |                — | —                               |
| @emerald-ui        | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @evex              | unavailable  |           404 | NOT_FOUND          |               23 |                — | —                               |
| @evilbuttons       | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @fancy-ui          | available    |           200 | OK                 |              160 |              160 | —                               |
| @fluent2-react-kit | unavailable  |   no response | Error              |               36 |                — | —                               |
| @fonttrio          | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @formdef           | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @grainly-icons     | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @headcodecms       | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @heatmap           | unavailable  |           200 | SyntaxError        |                0 |                — | —                               |
| @hexui             | available    |           200 | OK                 |               34 |               34 | —                               |
| @heyompatil        | unavailable  |   no response | Error              |               71 |                — | —                               |
| @icons-animated    | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @inferencesh       | unavailable  |           200 | NOT_FOUND          |               14 |                — | —                               |
| @jalco             | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @jolyui            | unavailable  |           200 | FETCH_ERROR        |               47 |                — | —                               |
| @litt              | available    |           200 | OK                 |              176 |              176 | —                               |
| @livedocs          | unavailable  |   no response | Error              |               40 |                — | —                               |
| @loadercn          | unavailable  |           503 | FETCH_ERROR        |               89 |                — | —                               |
| @lumiui            | unavailable  |           402 | FETCH_ERROR        |               65 |                — | —                               |
| @moleculeui        | unavailable  |   no response | Error              |                0 |                — | —                               |
| @motion-menu       | unavailable  |           404 | NOT_FOUND          |                0 |                — | —                               |
| @n3wth             | unavailable  |           200 | SyntaxError        |                0 |                — | —                               |
| @neobrutalism      | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @nessra-ui         | unavailable  |           404 | NOT_FOUND          |                0 |                — | —                               |
| @nexus-elements    | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @nysgpt            | unavailable  |           401 | UNAUTHORIZED       |                0 |                — | —                               |
| @openpolicy        | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @pacekit           | unavailable  |   no response | Error              |              299 |                — | —                               |
| @phucbm            | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @pulkitxm          | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @pureui            | unavailable  |   no response | Error              |                0 |                — | —                               |
| @ratneshc          | unavailable  |           402 | FETCH_ERROR        |                4 |                — | —                               |
| @react-easy-modals | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @registrydirectory | available    |           200 | OK                 |            26751 |            26751 | —                               |
| @remotionui        | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @saaskit           | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @sabraman          | unavailable  |   no response | Error              |                0 |                — | —                               |
| @scrollxui         | unavailable  |           402 | FETCH_ERROR        |              179 |                — | —                               |
| @shadcn-exchange   | unavailable  |           503 | FETCH_ERROR        |             5155 |                — | —                               |
| @shadcn-map        | available    |           402 | FETCH_ERROR        |                1 |                — | OK (1)                          |
| @shadcn-table      | available    |           200 | NOT_FOUND          |              162 |                — | OK (162)                        |
| @shark             | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @shieldcn          | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @signoff-ui        | available    |           200 | OK                 |               13 |               13 | —                               |
| @slidecn           | unavailable  |           404 | NOT_FOUND          |               22 |                — | —                               |
| @soralabs          | available    |           200 | OK                 |               72 |               72 | —                               |
| @square-ui         | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @stacklyui         | unavailable  |   no response | Error              |               48 |                — | —                               |
| @tailwind-builder  | unavailable  |           200 | NOT_FOUND          |                0 |                — | —                               |
| @taki              | unavailable  |           200 | SyntaxError        |              169 |                — | —                               |
| @tour              | unavailable  |           402 | FETCH_ERROR        |                1 |                — | —                               |
| @untld             | unavailable  |   no response | Error              |                0 |                — | —                               |
| @venusui           | unavailable  |           402 | FETCH_ERROR        |              262 |                — | —                               |
| @w3-kit            | unavailable  |           200 | FETCH_ERROR        |                0 |                — | —                               |
| @wandry-ui         | available    |   no response | Error              |               34 |                — | OK (34)                         |
| @xcn               | unavailable  |           200 | FETCH_ERROR        |                0 |                — | —                               |

## Decision gate

Prefer the documented client with ordinary namespace configuration and native GitHub retrieval where supported. Retain raw official directory retrieval for telemetry. Keep Atlas-specific projections, evidence, storage and sync behavior intact. Separate homepage HTTP observations from catalog retrieval and item verification in a future approved implementation. Do not infer that untested items are installable, or treat failed catalog retrieval as retirement. No custom adapter, endpoint guessing, TLS bypass, or generic pagination system is proposed.

Cutover remains blocked: the full corpus has not been compared; 64 of the 65 problem registries failed default catalog retrieval, one of those has a separately verified native GitHub recovery, and others remain unresolved. Investigate the outstanding cases with documented official capabilities before requesting approval for any custom exception. The existing sync must continue.

## Reproduction and verification

Isolated diagnostic working directory: `/tmp/ra-official-assessment.gJvpSo` (temporary, not a repository dependency). Run `node --test compare.test.mjs` for identity/duplicate comparison tests; `node assess.mjs` and `node supplementary.mjs` repeat bounded read-only observations using the captured baseline. The baseline was exported with PostgreSQL default_transaction_read_only=on. Diagnostic files are not active sync inputs. No dependency, schedule, source override, or live database write was made by this assessment.

Official references: https://ui.shadcn.com/docs/registry/api-reference, https://ui.shadcn.com/docs/registry/github, https://ui.shadcn.com/docs/registry/health, https://ui.shadcn.com/docs/changelog/2026-07-dynamic-search.
