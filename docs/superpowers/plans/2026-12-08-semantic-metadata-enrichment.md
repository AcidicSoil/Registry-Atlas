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
node scripts/prepare-semantic-review.mjs reports/semantic-classification/v1
# Use a new output directory; reuse matching candidate fingerprints.
node scripts/prepare-semantic-review.mjs reports/semantic-classification/v2 reports/semantic-classification/v1/candidates.json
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
