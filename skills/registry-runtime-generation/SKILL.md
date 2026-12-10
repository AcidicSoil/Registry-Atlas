---
name: registry-runtime-generation-formal
description: Check atomic runtime publication, generation pinning, and the effect of pruning on lazy detail availability with TLA+. Use when changing runtime publication, pruning, manifest reads, or lazy detail loading.
---

# Runtime-generation formal verification

The manifest must point to a generation with both assets, and successful core and detail reads by one client must use the same generation. Check whether a client that already loaded core can still fetch its pinned details after a publication.

Run `mise run test:formal` from the repository root. The script downloads TLC 2.19 from the pinned TLA+ v1.7.4 release, verifies its SHA-256 checksum, checks the safety invariants against current pruning, and requires three specific counterexamples. A tool failure or missing counterexample fails the command and CI.

## Source coverage

- `scripts/lib/runtime-publication.mjs` stages both files, installs them with a directory rename, and publishes the manifest with a separate rename. `pruneRuntimeGenerations` verifies the selected generation before removing obsolete assets.
- `scripts/publication/build-runtime-data.mjs` calls publication, then pruning, under the publisher's lock.
- `src/registry-explorer/data/runtimeJson.ts` pins the first manifest across core and lazy detail reads. A missing asset makes the read fail.
- `formal/runtime-generation/RuntimeGeneration.tla` models pruning as individual obsolete-file removals after the manifest switch.
- `tests/registry-explorer/storage/runtimePublication.test.ts` and `runtimeGenerationLoader.test.ts` exercise real filesystem and client behavior.

The model starts with a complete generation and explores one replacement publish across **two generations, one publisher, and one client**. Its results cover local asset visibility, with disk durability, concurrent publishers, legacy clients, and remote CDN behavior outside the modeled scope.

## Check outcomes

- `safe` passes `ManifestReady` and `ClientConsistent` with pruning enabled.
- `early-manifest` publishes the pointer before the generation is installed and violates `ManifestReady`.
- `unpinned-details` reads the new manifest for details and violates `ClientConsistent`. The two historical mutants guard the publication and pinning behavior fixed in `255d260`.
- `pruned-details` violates `PendingDetailsAvailable` under current pruning. The client pins the old manifest, the publisher switches to the new manifest, the client reads old core, and pruning removes old details. A filesystem replay using the real publisher and loader returned HTTP 404 for the pinned detail request while a fresh client read both new assets. Commit `1485127` introduced pruning.

## Maintenance

Last source-conformance review at `25a1673`. The review covered commits `14535fa`, `1485127`, `9ac3c79`, and `da6d1d7` since `a9f18ed`. Pruning in `1485127` added the modeled asset removals. The other changes kept the modeled action boundaries.

Before updating the reference, review changes to the covered code, match transitions to the source action boundaries, and run all four configurations. Replay any new counterexample against the runtime code. If the runtime semantics change, update the model first and run the filesystem and client tests.
