# Sample project

A small Map Creator project for the Phase 1 vertical slice: World (image) -> Settlement (image)
-> Tavern (battlemap, levels `ground` and `upper-1`). Open this folder as a project in the app.

- All pictures are self-made flat-colour placeholders (no third-party art).
- It contains GM-only content on purpose: two markers, a GM note and a GM-only object with its
  own credit. None of it may appear in an export.
- `src/export/verticalSlice.test.ts` builds the same project in memory with
  `src/export/verticalSlice.fixture.ts`, exports it and checks the notes. If the fixture changes,
  update these files to match (the test compares their structure).
- Manual check: `docs/checks/phase1-obsidian-quartz.md`.
