# 50: World editing II: rivers, borders, labels, settlements & POIs

Status: done
Depends on: 49

## Goal
The user can draw and redraw rivers, edit borders and labels, and place or move settlements and points of interest. Every settlement marker can link to a continent or settlement map.

## Acceptance criteria
- [x] River tool: draw a new river (polyline, auto-width option), edit vertices of an existing river, delete a river.
- [x] Border tool: reassign cells to a state/province with a brush, which redraws the border polygons. Rename states and provinces.
- [x] Label tool works on the world (reuses the settlement label tool from ticket 38): move, rotate, edit text and size.
- [x] Settlement/POI tool: place, move and delete burgs and POIs (POI types: ruins, cave, camp, dungeon, landmark), each as a marker with size/type.
- [x] Each settlement marker's panel offers "Link to existing map" and "Create continent map…" / "Create settlement map…". The settlement option applies the size rule (ticket 41) and generates via tickets 39–40 or 34.
- [x] All edits are undoable.
- [x] Vitest: redraw-river command replaces only the edited river; moving a burg moves its marker and label; creating a settlement map from a `town` marker yields a `settlement` child and from a `hamlet` marker a `battlemap` child.

## Notes
- Spec: Phase 6 "river draw/edit, borders, labels, place/move settlements and points of interest", done-when ("redraw a river … each settlement shows a marker that can be linked to a continent or settlement map").
- "Create continent map" here just creates an empty linked continent map. The real crop flow is ticket 51.

- Carry-over from ticket 48 review: re-accepting a generated world replaces all world labels/rivers and removes burg markers, including ones the user has since edited or linked (`target`/`note` set). Now that world items become editable, keep user-edited/linked items (or warn before replacing). Also type `Marker.size` with the settlement size union instead of `string`.
