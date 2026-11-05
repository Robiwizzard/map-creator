# 25: Asset browser (search, tag / biome / culture filters, commercial-safe filter)

Status: done
Depends on: 24

## Goal
The simple library panel becomes a full asset browser with search, filters and a commercial-safe-only toggle.

## Acceptance criteria
- [x] The browser shows a thumbnail grid with full-text search over id, tags, author and pack. It has multi-select filters for category, tags, biomes, cultures and pack/source.
- [x] The "Commercial-safe only" toggle hides every asset that is not commercial-safe. Commercial-safe = license in {`CC0-1.0`, `CC-BY-3.0`, `CC-BY-4.0`, `public-domain`}, or `written-permission` with `commercialUse: true`. It always hides `CC-BY-NC-*` and `user-supplied`.
- [x] The toggle state persists per project.
- [x] Hovering an asset shows license, author and source.
- [x] Vitest: `isCommercialSafe(entry)` for each license value; filter function combining search, tags and commercial-safe returns the expected ids on a fixture library. With the filter on, no CC-BY-NC asset is returned.

## Notes
- Spec: Phase 2 "Asset browser … **commercial-safe only** filter", Phase 2 done-when.
- See the README open question on whether written-permission art counts as commercial-safe. The default above treats it as unsafe unless flagged.
- Replaces the panel from ticket 11. Keep drag-to-canvas working.
