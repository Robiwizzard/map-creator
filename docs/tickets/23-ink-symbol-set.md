# 23: Ink & parchment symbol set (curation + manifests)

Status: todo
Depends on: 22

## Goal
The app ships a coherent ink symbol set for world, continent and settlement maps, plus POI marker icons, all with manifests that pass validation.

## Acceptance criteria
- [ ] Packs added under `content/`, each with license file and manifest:
  - `kenney-cartography` (CC0)
  - `azgaar-icons`: only icons with a CC0 or CC BY note, credited per icon
  - `british-library-decorations`: compass roses, cartouches, sea creatures (public domain), with Flickr source URLs
  - `game-icons` POI marker icons (CC BY 3.0, author per icon)
  - `own-ink`: own vector symbols (SVG) to fill gaps (mountains, hills, forest, town, city, capital, castle, port, ruins, cave, camp)
- [ ] Manifests tag each symbol with `biomes` and settlement types where relevant (e.g. `tags: ["mountain"]`, `biomes: ["hills-mountains"]`).
- [ ] The marker tool (ticket 15) can use `game-icons` icons as marker icons.
- [ ] `npm run validate-assets` passes.
- [ ] Symbols render in the unified ink style from ticket 22.
- [ ] SVG symbols load and stay crisp: the editor (`MapCanvas` `getTexture`) and export (`preloadTextures`) loaders route `.svg` files through `rasterizeSvg` at a `rasterSizeFor(...)` bucket (`src/render/crispness.ts`) instead of `createImageBitmap(new Blob(...))`, and the editor re-rasterises when the bucket changes on zoom. Test: an `own-ink` SVG loads to a texture (not the missing placeholder) and a zoom change across a bucket boundary triggers a re-rasterise. See `docs/decisions.md` (ticket 22).

## Notes
- Spec: Phase 2 ink & parchment symbol set, §4.2 Sources per scale, §4.4 coverage checklist.
- **Human input needed:** downloading the source packs. The implementer may download free CC0/CC BY/PD files directly. Any icon whose license is unclear is left out and listed in `docs/licenses/unclear.md` (see §8 open checks).
- Biome vocabulary (use exactly): `temperate-forest, grassland, hills-mountains, desert, swamp, tundra-snow, jungle, coast-sea, volcanic, any`.
