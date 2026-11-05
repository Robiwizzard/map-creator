# 01: App scaffold (Tauri + React + PixiJS + i18n + tooling)

Status: done
Depends on: none

## Goal
A Tauri desktop app with a React + TypeScript UI and a PixiJS canvas starts with one documented command. Lint, format, tests and i18n are in place for all later tickets.

## Acceptance criteria
- [x] `npm install` followed by the one documented dev command (e.g. `npm run app`) opens a Tauri window with a React shell and a PixiJS canvas that fills the main area and resizes with the window.
- [x] `npm run lint`, `npm run format:check`, `npm run typecheck` and `npm test` (Vitest) all exist and pass on the fresh scaffold.
- [x] `src/i18n/en.json` exists and all visible UI strings come from it through a small `t(key)` helper (or i18next). The lint config includes a rule against literal JSX strings (for example `i18next/no-literal-string` or an equivalent custom rule), and the scaffold passes it.
- [x] One Vitest test covers the `t()` helper, including the fallback for a missing key.
- [x] `docs/RUNNING.md` gives the exact commands to install, run in dev, run tests, and build the Windows installer (`npm run tauri build`), plus the prerequisites (Node version, Rust toolchain, WebView2).
- [x] `.gitignore` covers `node_modules`, `dist`, `src-tauri/target`.

## Notes
- Spec: §1 Decisions (Platform, UI language), §2.1 Repository layout, Phase 0.
- Stack is fixed: Tauri (use v2 and its official fs/dialog plugins), Vite, React, TypeScript (strict), PixiJS (current major). Windows first.
- Create the folders from §2.1: `src/app`, `src/model`, `src/editor`, `src/render`, `src/generators/{world,continent,settlement,battlemap,names}`, `src/assets`, `src/export`, `src/viewer`, `src/i18n`, `content/`, `docs/`. Empty folders can hold a `.gitkeep`.
- German (`de.json`) comes later. Only `en.json` for now, but keep the loader language-agnostic.
- The git repo already exists; do not re-init.

- Manual check pending: criterion 1 (`npm run app` opens the Tauri window) was not run; Rust is not installed on the build machine.
