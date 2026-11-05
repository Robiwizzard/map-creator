# 11: Asset library v0 (load folders + manifests)

Status: done
Depends on: 10

## Goal
The app loads assets from shipped and project asset folders through manifests, rejects entries without license info, and shows them in a simple library panel.

## Acceptance criteria
- [x] `src/assets/manifest.ts` defines the `AssetEntry` type exactly as in spec §2.4: `id, file, category, tags, biomes, cultures, footprint, pxPerCell, variants, license, author, source`.
- [x] The loader reads every `manifest.json` under `content/` (shipped) and `<project>/assets/` (bring-your-own) and builds an in-memory library keyed by `id`.
- [x] Entries missing `license` or `author` are rejected and listed in a warnings panel. Duplicate ids produce a warning, and the first one wins.
- [x] The library panel lists assets with thumbnails, grouped by category, with a plain text search on id and tags (the full browser comes in ticket 25).
- [x] `content/` contains a small dev placeholder pack (a few own/CC0 images, e.g. simple shapes) with a valid manifest, so tickets 12–15 have something to place.
- [x] Vitest: manifest parsing and validation (valid entry, missing license, missing author, duplicate id).

## Notes
- Spec: §2.4 Asset manifest entry, Phase 1 "Asset library v0", §4.1 Licensing rules, §7 ("Manifest requires license + author for every asset").
- Categories: `floor | wall | object | nature | symbol | decoration`.
- Asset ids are namespaced (`2mt/furniture/table-round-01`). BYO packs use the namespace `user/<pack-folder>/…`.
- Placeholder art must be self-made or CC0. Record it in the manifest with `author` and `license: CC0-1.0`.
