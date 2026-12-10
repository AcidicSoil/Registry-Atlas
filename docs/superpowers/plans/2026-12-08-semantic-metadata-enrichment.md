# Semantic metadata enrichment

## Decision

Keep the existing synchronization, canonical taxonomy v1, classification overlay,
System-One provider, and promotion gate intact during evaluation. Raw publisher
categories remain evidence. The new read-only preparation command creates an
isolated review corpus and deterministic multilabel candidates. A candidate is
not an accepted classification, regardless of how exact its alias match is.

The alternative of extending the current winner-takes-all beam directly would
change the meaning of existing classifications before measuring accuracy.
Independent membership decisions are required for multilabel inference; beam
alternatives are competing paths, not proof that both labels apply.

## Reproduce

```sh
node scripts/catalog/prepare-semantic-review.mjs reports/semantic-classification/v1
# Use a new output directory; reuse matching candidate fingerprints.
node scripts/catalog/prepare-semantic-review.mjs reports/semantic-classification/v2 reports/semantic-classification/v1/candidates.json
```

The command uses a read-only repeatable-read PostgreSQL transaction, writes
separate reviewer packets and candidate evidence under ignored reports/, and
refuses to overwrite existing output. Input fingerprints include taxonomy
contents, policy, source metadata and stored detail fingerprint; a metadata or
taxonomy change invalidates the candidate. No runtime publication or promotion
occurs. Unchanged recency metadata is not a classification input.

## Observed baseline, 2026-12-08

- Catalog: 173,044 items.
- Existing gold document: 13 primary-only examples. Independent human review
  provenance is unverified; no retained classification runs exist.
- Historical System-One evaluation: 11/13 exact primary; not a fresh run.
- Fresh deterministic-only baseline: 6 correct labels, zero wrong assigned
  labels, six missed labels, seven pending items. Observed precision 6/6,
  recall 6/12, coverage 6/13, exact-primary 6/13. Pending is not abstention.
- Configured local System-One endpoint 127.0.0.1:18080 is not listening.
- Review packet: 150 development and 150 holdout items, with 75 items in
  each split for each publisher-category availability stratum. Registries
  are disjoint across splits; known legacy gold registries stay in development.
- Candidate mapping: 78 items need review, 222 have no mapped candidate.
  These are not precision or recall results.
- All 300 items have stored detail metadata; none has stored source code.

## Remaining work and acceptance gates

1. Acquire source-code/documentation evidence via the existing supported source
   retrieval path, isolated from active sync. Record source URL, capture date,
   content hash and failure/missing state. Do not infer missing evidence.
2. Freeze the sample and taxonomy. Check cross-registry duplicates, rare
   categories and item-kind coverage; extend the sample in a new version if
   necessary. The balanced review sample is not population-representative.
3. Give two independent reviewers each blind packet, without candidates or
   model answers. For every item, record reviewer ID, timestamp, taxonomy IDs
   that apply, existing primary/path when unambiguous, supporting source
   references and reasoning, or explicit insufficient-evidence disposition.
   Measure reviewer agreement per label; adjudicate disagreements separately.
   Do not count incomplete review as an empty label set. Do not claim that
   model agreement establishes human ground truth.
4. Restore the existing local System-One service and reproduce the original
   classifier on development and subsequently held-out examples. Compare
   deterministic mappings, existing single-label Choice, and independent
   taxonomy membership decisions. Use bounded choices per candidate, permit
   multiple applicable labels, preserve negative and abstention decisions.
   No automatic acceptance thresholds before calibration.
5. Fit calibration/thresholds on development only, then freeze them. Measure
   label-level micro/macro precision, recall and F1, per-label and per-registry
   coverage, abstention, score reliability, and error/coverage trade-offs on
   held-out data. Report sample support and uncertainty. The current evaluator
   exposes micro label metrics and legacy path-score diagnostics; it does not
   fit a calibration model or measure independent multilabel model confidence.
6. Persist validated versioned decisions with evidence references, model and
   policy versions, input fingerprints, raw scores, calibrated confidence,
   reviewer/approval provenance, and explicit status. Extend the existing
   reviewed promotion gate and reclassification reconciliation only after
   review and acceptance. Verify identical source payloads, source identities,
   recency history, sync schedule and last-known-good failure handling.
7. Keep an immutable held-out regression suite and rerun it on classifier,
   taxonomy, evidence-policy or model changes. Require operator-approved
   thresholds and zero source-data regressions before runtime cutover.

The initial sample size and equal strata are engineering defaults for review
preparation, not acceptance thresholds or a representative performance estimate.

## Independent membership pilot (2026-12-08)

Use the existing local Jev-Droid gateway (8775, droid/clef), not a new
provider. Start with exhaustive independent Noul questions per taxonomy node,
batched per item; measure candidate recall before introducing a Choice-based
shortlist. A separate evidence-sufficiency question prevents forced positives
from being treated as supported. Model results remain uncalibrated review
evidence; no acceptance threshold or publication is enabled. Failed requests
remain failures, not negative labels. Keep the holdout untouched until the
development policy and independently reviewed gold are frozen.

### Smaller-model smoke comparison

Operator requested Kev or Julia instead of Clef for the pilot. Both were
loaded through the existing gateway and each returned 83 independent
taxonomy scores plus evidence sufficiency for the same five development
items (indices 1, 8, 10, 13, 23). Raw results and backend identities are
retained in reports/semantic-classification/v1/kev-julia-paired-pilot.json.
Median elapsed time: Kev 1447 ms, Julia 253 ms. Kev ranked chart, button and
carousel first for the corresponding examples; Julia ranked color, carousel
and call-to-action first. Both produced unsupported high-scoring categories.
These hand-selected examples are a smoke check, not independent gold or an
accuracy estimate. Prefer Kev for the next development experiment; investigate
question formatting and backend parity before comparing model quality or
calibrating thresholds. No production defaults or holdout data changed.

### Decision usage validation and repeatable development pilot

Before blaming a model, verify the question, supplied evidence, API encoding,
artifact identity and native backend. The publisher model cards describe
independent per-question scoring, not guaranteed in-domain calibration:
https://huggingface.co/jaredpalmer/kev-0.8b and
https://huggingface.co/SupersonicLabs/Julia-1. Julia's reference runtime accepts
2–20 options per question with a 48-token option limit in its documented
configuration; it recommends strict encoding. The installed llama.cpp Laya
decision path instead truncates its question/options to GGUF head budgets.
Do not assume that the reference runtime and GGUF backend are interchangeable.

- The paired v2 rerun completed for both models (five development items,
  83 membership scores each). Both had unsupported scores. Julia also showed
  substantial batch/order variation on the earlier controlled probe. Its
  configured snapshot 16fee179... is absent; Droid resolves the sole cached
  snapshot 28ada039... by filename. The model identity in results identifies
  the actual resolved artifact. Native/reference parity has not been proven.
- The pilot now sends only title and description rather than publisher tags,
  URLs, namespaces and technical identifiers. Raw evidence remains in receipts.
  Missing descriptions are explicitly deferred. At the time of the pilot,
  the deterministic kind rule mapped individual icons to foundation/iconography.
  The current rule keeps standalone icons unlabeled and skips them during review.
  [Current taxonomy workflow](../../architecture/catalog-taxonomy-and-enrichment.md)
- Reusable development-only command, with explicit model and selection:
  `node scripts/catalog/run-semantic-pilot.mjs reports/semantic-classification/v1/review-development.json reports/semantic-classification/v1/kev-compact-pilot-next.jsonl droid/kev 1,8,10,13,23`.
  It prepares the exact model, refuses existing output, writes question and
  sample provenance, and stops scheduling model requests after failure.
  Holdout input is rejected. Two icon cases were routed to conflict review;
  the three remaining cases were scored. No publication occurs.
- Eight synthetic controls, six category questions each: v2 yielded 8 TP,
  32 TN, 8 FP, 0 FN; definition-only wording yielded 8 TP, 8 TN, 32 FP,
  0 FN; contrastive wording yielded 8 TP, 33 TN, 7 FP, 0 FN. These diagnostic
  counts use 0.5 only to compare formats; no operational threshold was chosen.
  Brier scores were 0.144, 0.479, and 0.132 respectively. Retain v2 pending
  independent labels rather than tuning to these synthetic controls.
- Official @shadcn/registry getRegistryItems retrieved the radar-chart source
  (one file, 6554 bytes), but two other selected endpoints returned
  UNAUTHORIZED under credential isolation. Source capture is stored with
  exact identity, URL, timestamp and content hashes. The same Kev question
  pack ranked the chart second using metadata alone (0.638) and first using
  metadata plus source (0.624), with evidence score 0.542 to 0.670. This is
  one evidence ablation, not a measured accuracy gain.

Reports (ignored, local): kev-julia-paired-pilot-v2-prepared.json,
kev-compact-pilot.jsonl, kev-wording-probe.json, official-source-pilot.json,
kev-source-ablation.json, and the controlled contract probe script and results.

### Julia publisher/reference parity (completed diagnostic)

Pinned the publisher checkpoint and Python runtime at
`9c4e0c5870f7841fb74a23033eab723b3fea7bd7`. Its verified safetensors SHA-256
is `df853bf7fe424420011f3d0c47a05d7341aa9eefa7fb9f203ea4aada4ad95b72`.
The GGUF conversion revision `28ada03933a77bd332c197dc86fc2cb24e43b8f9`
explicitly records that same upstream revision in .src_sha. Tested the
publisher's CPU torch runtime with Transformers 5.0.0, PyTorch 2.15.0,
strict encoding, head length 512, and max length 8192. Dependencies and
weights were isolated in the local Registry Atlas cache; no shared tool
environment or production profile was modified.

Reused the four original synthetic states and six questions per state.
They exercise literal Noul, described Noul and binary Choice, not the
complete taxonomy. Repeated the same state/questions in a standalone
llama.cpp build 12774 (171527522), with prompt caching disabled, comparing
Q8_0 with one and four slots and BF16 with four slots. Each temporary
server was stopped after the experiment.

| Runtime          | Matching reference decisions / 24 | Mean probability delta | Max delta | Max reversed-order delta | Max single-question delta |
| ---------------- | --------------------------------: | ---------------------: | --------: | -----------------------: | ------------------------: |
| Q8, one slot     |                                23 |                0.05257 |   0.56048 |                        0 |                         0 |
| Q8, four slots   |                                22 |                0.05611 |   0.49522 |                  0.46335 |                   0.46335 |
| BF16, four slots |                                24 |                0.01017 |   0.10376 |                  0.07260 |                   0.04559 |

Publisher reference had zero reversed-order delta and a maximum
single-question delta of 0.00000718. Its synthetic correctness was only
14/24 (plain 5/8, described 5/8, Choice 4/8). BF16 matched all reference
decisions on these controls but does not establish numerical parity or
production accuracy. Q8 single-slot reproducibility and the much smaller
BF16 deviations isolate differences associated with slot configuration
and precision; they do not prove the underlying kernel-level root cause.
Continue using Kev for the existing pilot; BF16 or the publisher runtime
is the preferable Julia comparison arm if used again. Do not change the
shared Julia model profile without operator approval.

Evidence: `reports/semantic-classification/v1/julia-reference-parity.json`,
`julia-native-parity.json`, and the two Python reproduction scripts in
the same directory. The BF16 and reference artifacts remain in
`~/.cache/registry-atlas/julia-reference-9c4e0c5` for reproducibility.
No automatic acceptance, holdout evaluation, or live catalog changes.
