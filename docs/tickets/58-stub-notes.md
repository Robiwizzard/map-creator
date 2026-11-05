# 58: Stub notes for new places

Status: todo
Depends on: 57

## Goal
The app creates stub notes in the vault for new places (markers and maps without an existing note), with title, parent link and map embed.

## Acceptance criteria
- [ ] "Create stub note" (per marker, and automatically on export for markers flagged in ticket 57) writes `<notesFolder>/<Title>.md` with:
  - frontmatter `{ tags: [place], map-creator-id: <mapId or markerId> }`
  - `# <Title>`
  - `Parent: [[<Parent map/place note>]]`
  - an embed of the target map's image (`![[<mapId>.png]]`) if the marker targets a map
- [ ] It never overwrites an existing note. If the title exists, it links to it instead.
- [ ] Map notes from ticket 19 are recognised as the place note for that map (no duplicate stub).
- [ ] Vitest: a stub is created with the expected content; an existing note is left untouched; the second run creates nothing.

## Notes
- Spec: Phase 10 "Create stub notes for new places (title, parent link, map embed)", §1 Obsidian ("stub notes").
- Stub notes contain no GM content (they are published by Quartz).
