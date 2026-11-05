# 57: Vault folder per project + marker note picker with autocomplete

Status: todo
Depends on: 56

## Goal
The user picks an Obsidian vault folder per project, and the marker note field autocompletes from the vault's note titles.

## Acceptance criteria
- [ ] Project settings: choose a vault folder (folder picker) and a notes folder inside it. This extends ticket 19's settings, and the vault folder is validated (contains `.obsidian/` or a warning is shown).
- [ ] The vault index scans all `.md` files (titles = file names without extension, plus `aliases` from frontmatter) and refreshes on focus or on demand. Scanning 5 000 notes takes under 1 s.
- [ ] The marker note field becomes a picker: typing shows fuzzy-matched titles and aliases; choosing one stores `[[Title]]`; an option "Create new note '<text>'" marks the marker for stub creation (ticket 58).
- [ ] Markers whose note does not exist in the vault show a warning icon in the editor.
- [ ] Vitest: index building from a fixture folder (titles, aliases, nested folders); fuzzy match ranking.

## Notes
- Spec: Phase 10 "Choose a vault folder per project", "Marker → note picker with autocomplete from vault note titles", §1 Obsidian ("vault-aware marker links"). No Obsidian plugin (§5).
