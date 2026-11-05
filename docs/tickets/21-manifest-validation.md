# 21: Shipped content structure + asset validation script

Status: done
Depends on: 20

## Goal
Shipped art lives in a defined `content/` structure, and a validation command fails the build if any shipped file lacks a manifest entry with license and author, or uses a forbidden license or source.

## Acceptance criteria
- [x] `content/` layout: `content/<pack-id>/{manifest.json, LICENSE.txt or license.md, files…}`, documented in `docs/assets.md`.
- [x] `npm run validate-assets` checks:
  - every image file under `content/` is referenced by exactly one manifest entry (`file` or `variants`)
  - every entry has `license`, `author` and `source`
  - `license` is in the allow-list `CC0-1.0`, `CC-BY-3.0`, `CC-BY-4.0`, `CC-BY-NC-4.0`, `public-domain`, `written-permission` (the last requires a `permissionRef` field pointing to a file in `docs/licenses/permissions/`)
  - authors/sources on a deny-list (Forgotten Adventures, ProFantasy, Campaign Cartographer, Inkarnate) are rejected
  - every pack folder has a license file
  It exits non-zero with a readable report.
- [x] `npm test` (or CI script) runs `validate-assets`.
- [x] The manifest type gains optional `commercialUse?: boolean` (for written-permission entries) and `notes?`.
- [x] Vitest tests for the validator with fixture folders (valid, unreferenced file, missing author, denied source, NC license accepted).

## Notes
- Spec: §4.1 Licensing rules, §2.4, Phase 2 done-when ("every shipped file has a manifest entry with license + author"), §7 License mistakes.
- The validator works on `content/` only. BYO project assets are validated at load (ticket 11).
