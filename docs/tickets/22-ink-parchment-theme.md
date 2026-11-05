# 22: Ink & parchment render theme (prototype + crispness check)

Status: done
Depends on: 21

## Goal
World, continent and settlement maps render in a unified ink-on-parchment style (parchment background, single ink colour and stroke width), and the ink line art looks crisp at all zoom levels.

## Acceptance criteria
- [x] `src/render/themes/ink.ts` defines theme constants: parchment texture/colour, ink colour, base stroke widths, label font. Used by all non-battlemap renderers.
- [x] A parchment background (CC0 texture from Kenney/Poly Haven/ambientCG, added to `content/` with a manifest) renders under world/continent/settlement maps when no image background is set.
- [x] Symbol assets (`category: symbol | decoration`) are tinted to the ink colour on these scales, so mixed sources look unified.
- [x] Crispness check: a test page/dev route renders sample ink symbols and lines at zoom 0.25×–8×. If PixiJS sprite scaling looks blurry, symbols are rasterised from SVG at the zoom-appropriate resolution (the fallback named in spec §7). The chosen approach is recorded in `docs/decisions.md`.
- [x] Vitest: theme tint applied to symbol sprites on non-battlemap kinds and not on battlemaps.

## Notes
- Spec: §1 Style ("Ink & parchment for world/continent/settlement"), Phase 2 ("unified ink color and stroke width"), §7 PixiJS crispness risk.
- Painterly style for these scales is out of scope (§5).
