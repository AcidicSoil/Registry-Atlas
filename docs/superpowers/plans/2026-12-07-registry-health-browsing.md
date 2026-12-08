# Registry health browsing

Assumptions: existing directory controls, card markup, layout and tokens remain; registry-only filters are independent of component browsing. No new CSS or dependencies.

1. Parse the existing runtime monitoring record; validate upstream status and numeric scores, retain observation time. Missing, stale or future telemetry is unknown (six-hour window). Rank is the published recorded ranking, not a live health guarantee.
2. Extend directory query with upstream health and local coverage filters; add descending official ranking and health score sorts with unknown last and stable namespace ties.
3. Round-trip filters/sorts in URLs, reset paging and preserve focus using existing delegated interactions. Render distinct text labels and scores on registry cards; preserve empty-state controls.
4. Test parsing, stale/invalid data, filtering, order, URL and interaction, then verify existing managed desktop/mobile views, lint, types, build.
