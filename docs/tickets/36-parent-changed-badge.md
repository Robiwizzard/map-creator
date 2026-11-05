# 36: Parent-changed badge

Status: todo
Depends on: 35

## Goal
When a parent map is edited in the area linked to a child map, the child is flagged with a badge. The child's data never changes automatically.

## Acceptance criteria
- [ ] Each linking marker has an optional `linkArea` polygon (in parent coordinates). Default: the lazy footprint if present, otherwise a circle of radius 2 cells around the marker.
- [ ] Every command reports its affected bounds. When a committed command on the parent intersects a child's `linkArea` (or moves/deletes the linking marker), the child's `parentChangedAt` is set to the current ISO timestamp.
- [ ] A badge shows on the child in the sidebar and in the child's title bar ("Parent changed – review"). The "Dismiss" action sets `parentChangedAt` back to `null`.
- [ ] The child map's content is never modified by this.
- [ ] Vitest: an edit inside `linkArea` sets the flag; an edit outside does not; undoing the edit does not clear the flag (dismiss only).

## Notes
- Spec: §1 Generators ("children never auto-change"), §2.3 `parentChangedAt` ("set when the parent changes later (badge only)"), Phase 4 "Parent-changed badge".
- See the README open question: the spec does not define "linked area". The default above is the ticket author's choice.
