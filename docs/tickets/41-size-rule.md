# 41: Size rule: small settlements become village battlemaps (with override)

Status: todo
Depends on: 40

## Goal
When a settlement is created or generated below the size threshold, the app creates a village battlemap (ticket 34) instead of a settlement map. The user can override this per marker.

## Acceptance criteria
- [ ] `src/generators/sizeRule.ts` exports `mapKindForSettlement(size, override?)` → `"settlement" | "battlemap"`. Default threshold: `hamlet` and `village` → battlemap; `town`, `city`, `capital` → settlement. The threshold is configurable in project settings.
- [ ] Markers that create settlements carry `sizeOverride?: "settlement" | "battlemap"`, editable in the marker panel. The override wins over the rule.
- [ ] The "Generate settlement" flow from a marker uses the rule: the battlemap path runs the village generator; the settlement path runs tickets 39–40.
- [ ] Vitest: the rule table for all sizes, with and without override, and with a custom threshold.

## Notes
- Spec: §1 Scales ("Small villages are battlemaps; size rule with per-marker override"), Phase 5 "Size rule".
- See the README open question about the exact threshold. The default above is the ticket author's choice.
- Reused by continent local features (ticket 53) and world settlement markers (ticket 50).
