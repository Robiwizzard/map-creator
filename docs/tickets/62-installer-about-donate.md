# 62: Windows installer, app icon, about/credits screen, donation link

Status: todo
Depends on: 61

## Goal
The app ships as a Windows installer with its own icon, an About screen (version, credits, licenses, third-party notices) and a tips-only donation link.

## Acceptance criteria
- [ ] `npm run tauri build` produces a Windows installer (NSIS and/or MSI) with product name, version from `package.json`, and an app icon (all required sizes generated via `tauri icon` from one source image in `src-tauri/icons/`).
- [ ] The Help → About screen shows the version, a short "free, closed source" statement, links to the Credits screen (ticket 26), the Azgaar MIT notice, third-party npm/Rust license notices (generated, e.g. via `license-checker` / `cargo-about`, into `docs/licenses/third-party.md` and bundled), and a donation link.
- [ ] The donation link text states that tips are voluntary and give no perks. The URL is configured in one place (`src/app/config.ts`).
- [ ] `docs/RUNNING.md` is updated with release build steps and an optional code-signing note.
- [ ] A smoke check, documented in `docs/checks/release.md`: install on a clean Windows user account, launch, create project, close, reopen.

## Notes
- Spec: Phase 11 "Windows installer, app icon, about/credits screen, donation link (tips only, no perks)", §1 Distribution, §8 open checks (code signing optional).
- The donation URL and code-signing decision are open questions (README).
- Do not add any donor-only features.
