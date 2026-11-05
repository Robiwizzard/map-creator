# Running Map Creator

## Prerequisites (Windows 10/11)

- **Node.js** 20 or newer (developed on 24) and npm.
- **Rust toolchain** (stable, via [rustup](https://rustup.rs)) with the MSVC target, plus the
  "Desktop development with C++" workload of Visual Studio Build Tools.
- **WebView2 runtime** (preinstalled on Windows 11; otherwise install the Evergreen runtime from Microsoft).

## Commands

```
npm install          # install dependencies
npm run app          # run the desktop app in dev mode (Tauri window, hot reload)
npm run dev          # frontend only, in a browser at http://localhost:1420
npm test             # Vitest unit tests
npm run lint         # ESLint (includes the no-literal-JSX-string i18n rule)
npm run format:check # Prettier check (npm run format to fix)
npm run typecheck    # TypeScript strict check
npm run tauri build  # build the Windows installer (NSIS), output in src-tauri/target/release/bundle/
```

The first `npm run app` compiles the Rust side and takes a few minutes.

## UI strings

All visible text lives in `src/i18n/en.json` and is read with `t(key)` from `src/i18n`.
Literal strings in JSX fail `npm run lint`.
