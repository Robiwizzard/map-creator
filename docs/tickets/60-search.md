# 60: Search across maps, markers and labels

Status: todo
Depends on: 59

## Goal
The user can search all maps, markers and labels in the project and jump straight to a result.

## Acceptance criteria
- [ ] Ctrl+F (or a search box in the header) opens a search with results grouped as Maps / Markers / Labels / Notes-links, showing the map path (breadcrumb) per result.
- [ ] The index covers map names, marker labels and notes, labels on every scale (world/settlement labels, GM notes for GM only), burg/state names and lot building types.
- [ ] Choosing a result opens the map (and level), centres and zooms on the item, and briefly highlights it.
- [ ] In View mode with Player toggle on, GM-only items are not returned.
- [ ] The index updates incrementally on commands. Search in a project with 50 maps and 10 000 items returns in under 100 ms.
- [ ] Vitest: index build plus queries (prefix and fuzzy match, player filtering).

## Notes
- Spec: §1 Viewer ("search"), Phase 11 "Search across all maps, markers and labels; jump to result".
