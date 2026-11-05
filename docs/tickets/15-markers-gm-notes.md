# 15: Markers (label, child-map link, note link, visibility) + GM notes

Status: todo
Depends on: 14

## Goal
On any map the user places markers that carry a label and can link to a child map and/or an Obsidian note, each with GM/player visibility. GM-only text notes can be placed too.

## Acceptance criteria
- [ ] The marker tool places `{ id, pos, label, icon, target: mapId | "mapId#levelId" | null, note: "[[Title]]" | null, visibility }` into `markers` (map-level array per §2.3, rendered in the `markers` layer).
- [ ] The marker properties panel has a label field, a target picker (existing maps, plus "Create new child map…", which creates a map via ticket 03 with this map as parent and links it), a free-text note field in `[[Wiki link]]` form (the vault-aware picker comes in ticket 57) and a visibility toggle.
- [ ] Markers render with icon and label and are selectable, movable and deletable via the shared selection.
- [ ] The GM note tool places a text note `{ id, pos, text, visibility: "gm" }` in the `gm-notes` layer, rendered as a sticky label.
- [ ] Double-clicking a marker with a target in edit mode opens the target map.
- [ ] Vitest: marker create/link/unlink commands; "create child map from marker" adds the map with the correct parent and sets `target`.

## Notes
- Spec: §1 Linking, §1 Layers (marker/GM-note layers), §2.3 marker example, Phase 1 "Markers".
- `target` may point to a level of a battlemap (`mapId#levelId`). Used for stairs in ticket 33.
- Marker icons: a few built-in ones for now; game-icons.net symbols arrive with ticket 23.
