# 19: Leaflet / Obsidian note export per map

Status: done
Depends on: 18

## Goal
Exporting a map writes its player PNG and a Markdown note with a `leaflet` code block (inline markers linking to child-map notes) and a credits section into the configured Obsidian vault folder.

## Acceptance criteria
- [x] Project settings get a vault section: `vault.path` (folder picker) and `vault.notesFolder` (relative path). Without a vault, export goes to `<project>/exports/notes/`.
- [x] "Export to Obsidian" for the current map writes:
  - `<notesFolder>/Maps/<mapId>[-<levelId>].png` (player version from ticket 18)
  - `<notesFolder>/<Map Name>.md` containing a `leaflet` block with `id`, `image: [[<png>]]`, `bounds` matching the image pixel size, `height`, `minZoom`/`maxZoom`, `defaultZoom`, `unit` and `scale` from the map grid, and one `marker:` line per **player-visible** marker. A marker with a target map links to `[[<Target Map Name>]]`; a marker with only a note links to its note.
  - For battlemaps with several levels: one leaflet block per level under a `## <Level name>` heading.
  - A `## Credits` section from ticket 16 (player assets only).
  - A `Parent: [[<Parent Map Name>]]` line when the map has a parent.
- [x] GM-visible markers, GM notes and GM objects never appear in the note or the PNG.
- [x] Re-export overwrites the same files (no duplicates).
- [x] Vitest snapshot test of the generated Markdown for a map with player + GM markers, a child link and a note link.

## Notes
- Spec: §1 Obsidian ("Note per map with image + `leaflet` block (inline markers) + vault-aware marker links and stub notes. No plugin"), Phase 1 "Leaflet export".
- Target syntax: the Obsidian Leaflet plugin (javalent/obsidian-leaflet) code block. Marker line format: `marker: <type>, <lat>, <lng>, [[Link]], <description>`. For image maps, lat/lng are pixel coordinates (`lat` = image height − y). The output must also render in the human's quartz-leaflet plugin (Quartz v5) at `D:\Projects\quartz-leaflet`: read its README.md and EXAMPLES.md and use only syntax it supports (README answered question 1). Do not modify that project.
- Map name → note title must be filesystem-safe. Strip `\/:*?"<>|`.
- Whole-project export and stub notes come later (tickets 58, 59).
