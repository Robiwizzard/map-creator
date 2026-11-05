# 55: Custom name lists per culture (edit, import, save in project)

Status: todo
Depends on: 54

## Goal
The user can create, edit and import name lists per culture inside the app. They are saved in the project and used by the name generator.

## Acceptance criteria
- [ ] A "Cultures & names" panel lists the shipped and project cultures. The user can create a culture, edit its base name list (one name per line) and its tavern/shop word lists, and preview 20 generated names.
- [ ] Project cultures are saved in `project.json` under `cultures[]` (or `names/<culture>.json` in the project folder, referenced from `project.json`) and override shipped cultures with the same id.
- [ ] Import: a `.txt` (one name per line) or `.json` file becomes a new culture or replaces a list.
- [ ] Changes are undoable (project-level history).
- [ ] Vitest: an imported list is used by `nameFor` for that culture (generated names are drawn from that list's distribution, e.g. ≥ 90 % of bigrams appear in the list); a project culture overrides a shipped one.

## Notes
- Spec: Phase 8 "Custom name lists per culture (e.g. for Hexa x Fate settings), editable in the app and saved in the project", done-when ("your own list can be imported and used").
