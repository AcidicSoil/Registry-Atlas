# Runtime-generation consistency

```mermaid
stateDiagram-v2
  [*] --> StageCore
  StageCore --> StageDetails
  StageDetails --> InstallGeneration: atomic directory rename
  InstallGeneration --> SwitchManifest: atomic manifest rename
  SwitchManifest --> PruneOldAssets
  PruneOldAssets --> [*]
```

The browser chooses a generation once per fetch function, then reads catalog and lazily loaded details from that pinned generation. The runtime publisher stages both files, installs the generation with a directory rename, switches the manifest with a second rename, and prunes obsolete generations under the publisher lock. The formal model allows individual old-file removals because recursive deletion can overlap browser reads. Across all interleavings of two generations, one publisher, and one client, the manifest points to a complete generation and successful catalog and detail reads use the same generation.

Pruning introduced in `1485127` can leave an open browser without lazy details. The browser pins the old generation, the publisher switches the manifest, and the browser reads old core before pruning removes old details. The detail request still uses the old generation. Replaying this sequence against the publisher and browser loader with filesystem-backed requests produced HTTP 404 for the old client and successful core and detail reads for a fresh client.

Run `mise run test:formal` to check the current safety invariants and require counterexamples for early manifest publication, reselecting a generation for details, and pruning pending details. GitHub Actions runs the same script in a Java 21 job. The formal results cover local asset visibility within these bounds. Disk durability, concurrency between publishers, and CDN delivery are outside the model.
