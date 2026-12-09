# Official registry revisit — 2026-12-08

All 57 unresolved listed homepages were requested with bounded public HTTP GET, redirects and linked documentation observations. These are HTTP visits, not full browser-rendered acceptance. The current official directory still lists the same homepage and registry URL pairs for all 57. All 57 were rechecked through the credential-isolated official SDK. Public publisher-linked GitHub trees and externally discovered publisher repositories were checked for actual manifests and generated item files. No production synchronization, database, schedules, or overrides changed.

**Result:** 10 additional catalog-coverage-compatible registries with verified source-bearing samples; 606/653 compatible, 165,587/173,044 prior identities covered. Remaining 47 cases: {'failed': 33, 'access-restricted': 9, 'schema-partial': 4, 'configuration-required': 1}. Results merge time-separated observations; they are not a simultaneous complete corpus or installability test.

## Per-registry observations

| Namespace | Homepage HTTP / final destination | SDK result | Prior items | Evidence / remaining action |
| --- | --- | --- | ---: | --- |
| @aevr | 402 https://ui.aevr.online/ | access-restricted | 5 | Official health: index_unavailable; FETCH_ERROR |
| @agentui | 404 https://www.agentui.pro/ | failed | 21 | Official health: index_unavailable; NOT_FOUND |
| @ai-blocks | 200 https://webllm.org/blocks | failed | 0 | Official health: index_unavailable; NOT_FOUND |
| @amicro | 429 https://amicro.vercel.app/ | retrieved | 162 | Verified https://raw.githubusercontent.com/Subhan-code/Amicro--Micro-transitions-/fa5f8ffbe39537a8db191806066b8773c47c82e9/public/r/registry.json; source-bearing sample |
| @arc | 404 https://www.witharc.co/components | failed | 2 | Official health: index_unavailable; NOT_FOUND |
| @balick | 402 https://ui.balick.me/ | access-restricted | 83 | Official health: index_unavailable; FETCH_ERROR |
| @blockdex | 200 https://kyisaiah47.dev/tools/block-finder/ | failed | 358 | Official health: recovery_pending; SyntaxError |
| @blockforge | 200 https://blockforge.terravidhal.me/ | schema-partial | 211 | Malformed index; publisher documents licensed pro access; 167 prior items require authorization |
| @blockus | 200 https://www.shadcnblocks.com/ | failed | 0 | Official health: index_schema_invalid; SyntaxError |
| @darx | 0 https://darshitdev.in/arts | failed | 0 | Official health: index_unavailable; Error |
| @elevenlabs-ui | 429 https://ui.elevenlabs.io/ | retrieved | 0 | Verified https://raw.githubusercontent.com/elevenlabs/ui/e104e48c52abe19479b613ee1e6009daa8384847/apps/www/public/r/registry.json; source-bearing sample |
| @emailcn | 503 https://emailcn.vercel.app/ | failed | 286 | Publisher documents emailcn.run; alternate index also 503 |
| @emerald-ui | 200 https://www.emerald-ui.com/ | failed | 0 | Official health: index_unavailable; NOT_FOUND |
| @evex | 404 https://evex.sh/ | failed | 23 | Official health: index_unavailable; NOT_FOUND |
| @evilbuttons | 402 https://evilbuttons.radiumcoders.com/docs | access-restricted | 0 | Official health: index_unavailable; FETCH_ERROR |
| @fluent2-react-kit | 200 https://fluent2-react-kit.graund.io/ | retrieved | 36 | Verified @fluent2-react-kit; source-bearing sample |
| @fonttrio | 200 https://www.fonttrio.xyz/ | failed | 0 | Official health: index_unavailable; NOT_FOUND |
| @headcodecms | 200 https://headcodecms.com/ | failed | 0 | Official health: index_unavailable; NOT_FOUND |
| @heyompatil | 0 https://heyompatil.me/components | failed | 71 | Official health: index_unavailable; Error |
| @inferencesh | 200 https://inference.sh/ | failed | 14 | Official health: index_unavailable; NOT_FOUND |
| @jolyui | 200 https://www.jolyui.dev/ | retrieved | 47 | Verified https://raw.githubusercontent.com/Johuniq/jolyui/a889dac1d8b18bc70eac69c0245ca65579381293/docs/public/r/registry.json; source-bearing sample |
| @kanpeki | 200 https://kanpeki.vercel.app/ | retrieved | 57 | Verified @kanpeki; source-bearing sample |
| @launchui | 200 https://www.launchuicomponents.com/ | schema-partial | 24 | Approved schema fallback preserves evidence; complete catalog invalid |
| @livedocs | 0 https://livedocs.xyz/ | failed | 40 | Official health: index_unavailable; Error |
| @loadercn | 503 https://loadercn.vercel.app/ | retrieved | 89 | Verified https://raw.githubusercontent.com/mnove/loadercn/1407140fd1bd45e8d1fa2a632e8a9c811f789c4d/public/r/registry.json; source-bearing sample |
| @lumiui | 402 https://www.lumiui.dev/ | access-restricted | 65 | Official health: index_unavailable; FETCH_ERROR |
| @moleculeui | 0 https://www.moleculeui.design/ | failed | 0 | Official health: index_unavailable; Error |
| @motion-menu | 404 https://motion-menu-two.vercel.app/ | failed | 0 | Official health: index_unavailable; NOT_FOUND |
| @n3wth | 200 https://n3wth.com/projects/ui | failed | 0 | Official health: collecting_baseline; SyntaxError |
| @navui | 200 https://www.navui.dev/ | retrieved | 66 | Verified https://raw.githubusercontent.com/Navdeepannu/navui/039fad817cf644518474df5d9865014042676b89/registry.json; source-bearing sample |
| @nessra-ui | 404 https://nessra-ui.vercel.app/ | failed | 0 | Official health: index_unavailable; NOT_FOUND |
| @nexus-elements | 200 https://widgets.availproject.org/ | failed | 0 | Official health: index_unavailable; NOT_FOUND |
| @nexus-labs | 200 https://www.nexus-ui.com/ | retrieved | 104 | Verified @nexus-labs; source-bearing sample |
| @nysgpt | 401 https://gov.nysgpt.com/ | access-restricted | 0 | Official health: index_unavailable; UNAUTHORIZED |
| @openpolicy | 200 https://www.policystack.dev/ | failed | 0 | Official health: index_unavailable; NOT_FOUND |
| @pacekit | 0 https://ui.pacekit.dev/ | failed | 299 | Official health: index_unavailable; Error |
| @phucbm | 200 https://phucbm.com/oss | failed | 0 | Official health: collecting_baseline; NOT_FOUND |
| @pulkitxm | 200 https://pulkit.page/ | failed | 0 | Official health: index_unavailable; NOT_FOUND |
| @pureui | 0 https://pure.kam-ui.com/ | failed | 0 | Official health: index_unavailable; Error |
| @ratneshc | 200 https://ratneshc.com/components | retrieved | 4 | Verified @ratneshc; source-bearing sample |
| @react-easy-modals | 200 https://react-easy-modals.alexandrejoly.me/ | configuration-required | 0 | Publisher now documents @alexandrejoly; alias requires explicit identity decision |
| @saaskit | 200 https://saaskit-theta.vercel.app/ | failed | 0 | Official health: index_unavailable; NOT_FOUND |
| @sabraman | 0 https://sabraman.ru/components | failed | 0 | Official health: index_unavailable; Error |
| @scrollxui | 402 https://www.scrollxui.dev/ | access-restricted | 179 | Official health: index_unavailable; FETCH_ERROR |
| @shadcn-exchange | 503 https://shadcn.exchange/ | failed | 5155 | Official health: index_unavailable; FETCH_ERROR |
| @shark | 200 https://shark-ui.com/ | failed | 0 | Official health: index_unavailable; NOT_FOUND |
| @slidecn | 404 https://slidecn.vercel.app/ | failed | 22 | Official health: index_unavailable; NOT_FOUND |
| @stacklyui | 0 https://dev.stacklyui.in/ | failed | 48 | Official health: index_unavailable; Error |
| @tailwind-builder | 200 https://tailwindbuilder.ai/ | failed | 0 | Official health: index_unavailable; NOT_FOUND |
| @taki | 200 https://taki-ui.com/ | retrieved | 169 | Verified https://raw.githubusercontent.com/jsartisan/taki-ui/da0603fcf718e8a5e098089232558156578cb708/apps/v1/public/r/registry.json; source-bearing sample |
| @tour | 402 https://onboarding-tour.vercel.app/ | access-restricted | 1 | Official health: index_unavailable; FETCH_ERROR |
| @uitripled | 200 https://ui.tripled.work/ | schema-partial | 282 | Approved schema fallback preserves evidence; complete catalog invalid |
| @untld | 0 https://ui.untldlabs.com/ | failed | 0 | Official health: index_unavailable; Error |
| @uui | 200 https://uui.app/ | schema-partial | 6 | Approved schema fallback preserves evidence; complete catalog invalid |
| @venusui | 402 https://venusui.com/ | access-restricted | 262 | Official health: index_unavailable; FETCH_ERROR |
| @w3-kit | 200 https://w3-kit.com/ | failed | 0 | Official health: index_unavailable; FETCH_ERROR |
| @xcn | 402 https://ui.radiumcoders.com/ | access-restricted | 0 | Official health: index_unavailable; FETCH_ERROR |

## Reusable verified evidence

See 2026-12-08-official-registry-revisit-candidates.json for identity-bound configurations. GitHub sources are pinned to observed commits; continuous refresh of refs and complete item/dependency parity remain separate requirements. Do not replace a registry with an unrelated redirect or infer retirement from a failed GET. Local raw receipts and scripts: reports/official-sdk-compatibility/v5/.
