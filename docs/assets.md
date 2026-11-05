# Shipped assets (`content/`)

Art that ships with the app lives in `content/`, one folder per pack:

```
content/<pack-id>/
  manifest.json        asset entries (spec 2.4)
  LICENSE.txt          or license.md: the pack's license text / attribution
  <image files>…       png, jpg, jpeg, webp, svg, gif (subfolders allowed)
```

## Manifest entry

`id`, `file`, `category`, `pxPerCell`, `license`, `author` and `source` are required.
Optional: `tags`, `biomes`, `cultures`, `footprint`, `variants`, `notes`, and for
`license: "written-permission"`: `permissionRef` (required) and `commercialUse` (boolean).

`permissionRef` is a file name in `docs/licenses/permissions/` (the saved permission email or letter).

## Validation

`npm run validate-assets` (also run first by `npm test`) exits non-zero with a report when:

- an image under `content/` is not referenced by exactly one entry (`file` or `variants`), or an entry points at a missing file
- an entry lacks `license`, `author` or `source`
- `license` is not one of `CC0-1.0`, `CC-BY-3.0`, `CC-BY-4.0`, `CC-BY-NC-4.0`, `public-domain`, `written-permission`
- `written-permission` has no `permissionRef`, or the file is not in `docs/licenses/permissions/`
- the author or source mentions Forgotten Adventures, ProFantasy, Campaign Cartographer or Inkarnate (bring-your-own only, never shipped)
- a pack folder has no `manifest.json` or no license file

The script imports TypeScript directly, so it needs Node 22.18+ (type stripping; developed on 24).
Only `content/` is checked; bring-your-own project assets are validated when loaded.

## Normalising a pack's pixel scale

`npm run normalize-assets -- <pack> [--px 70] [--dry-run]` rescales every PNG in `content/<pack>/` (entry `file` and `variants`) from the entry's `pxPerCell` to the target (default 70) and rewrites `pxPerCell` and `footprint` in the manifest. Set the entries' `pxPerCell` to the real source resolution first.
