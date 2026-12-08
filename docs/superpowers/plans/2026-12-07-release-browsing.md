# Release browsing implementation plan

**Goal:** Browse by latest documented release without confusing it with discovery, publication or modification.

**Architecture:** Project the newest unambiguous release observation per exact namespace/name from the existing PostgreSQL evidence ledger into runtime recency fields. Reuse the existing shared sort/window controls and card dates; display the evidence source as a separate safe link, outside the card's navigation anchor.

- [ ] Test identity-scoped projection, latest subject corrections, conflict abstention, and unchanged publication.
- [ ] Test route hydration, date windows, unknown-last ordering, and safe source rendering.
- [ ] Implement the release projection, shared typed recency sort, and existing card rendering.
- [ ] Run focused tests, lint, types, production build, runtime export, and managed-browser acceptance.
 
**Decisions:** Latest documented release across mapped GitHub/npm subjects; no revision fallback, no library-to-item inheritance, no new dependencies or CSS. A repository prerelease is a documented release, not necessarily a stable version. Component release sorting is supported even while no component-specific mappings exist.
