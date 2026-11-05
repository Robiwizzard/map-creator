# Phase 1 manual check: Obsidian and Quartz drill-down

This is the human half of ticket 20. The automated half is `src/export/verticalSlice.test.ts`,
which builds the same project in memory and checks the exported notes. Nothing below has been
run by the agent that wrote this file: tick the results table yourself.

The sample project is `docs/sample-project/`: World (image) -> Settlement (image) -> Tavern
(battlemap with levels `ground` and `upper-1`). The pictures are self-made flat-colour
placeholders. The project holds GM-only content that must never be exported:

| GM content                                                                     | Where                   |
| ------------------------------------------------------------------------------ | ----------------------- |
| Marker "Smugglers Cellar Hatch (world)"                                        | World map               |
| Marker "Smugglers Cellar Hatch", note `[[GM Cellar Plans]]`                    | Tavern map              |
| GM note "The innkeeper is a vampire"                                           | Tavern, level `ground`  |
| Object `sample/gm-chest` (author "Secret Chest Artist", source `secret-chest`) | Tavern, level `upper-1` |

## 0. Prerequisites

- Obsidian with the Leaflet plugin (`obsidian-leaflet-plugin`) installed and enabled.
- Node 22+ and npm 10.9+ for the Quartz v5 test site.
- The Tauri app cannot be built without Rust. If you cannot run it, skip part 1 and use the
  notes produced by the automated test instead (see "Without the app" at the end).

## 1. Export from Map Creator

1. Start the app (`docs/RUNNING.md`), open the folder `docs/sample-project` as a project.
   (Copy it somewhere first if you do not want exports inside the repo.)
2. In the vault settings, choose a new empty folder as the Obsidian vault, for example
   `D:\vaults\phase1-check`, and keep the notes folder as the default or set it to `Maps Notes`.
3. Open each map in turn (World, Settlement, Tavern) and press **Export to Obsidian**.
   The export writes one map at a time, so all three are needed for the links to resolve.
4. Check the vault now holds `<notes folder>/World.md`, `Settlement.md`, `Tavern.md` and a `Maps/`
   folder with `world.png`-style player images (`tavern-ground.png`, `tavern-upper-1.png`).
5. Search the vault for `Smugglers`, `vampire`, `Secret Chest Artist` and `GM Cellar Plans`.
   There must be no hit. Also confirm the vault contains no `*-gm.png` file.

## 2. Obsidian

1. Open the vault folder in Obsidian as a vault. A new folder has no plugins, so go to Settings >
   Community plugins, turn off Restricted mode, install and enable "Obsidian Leaflet". (Or export
   into an existing vault that already has it enabled.)
2. Open `World`. The Leaflet map shows the world image with one pin, "Hollowbrook".
3. Click the pin. The link `[[Settlement]]` opens the Settlement note with its map, which shows
   a pin "The Tavern" and a `Parent: [[World]]` link at the top.
4. Click "The Tavern". The Tavern note opens with two headings, **Ground** and **Upper 1**, each
   with its own Leaflet map. "Stairs up" is on both maps.
5. Follow `Parent:` links back up to World.
6. The Credits section at the bottom of each note lists only player-visible assets.

## 3. Quartz v5 test site

The test site is `D:\Projects\quartz-leaflet-testsite` and the plugin is `D:\Projects\quartz-leaflet`.
Do not change either project. Use a copy of the exported vault as the site content.

1. Build the plugin once: in `D:\Projects\quartz-leaflet` run `npm run build`.
2. Confirm `quartz.config.yaml` in the test site lists `D:/Projects/quartz-leaflet` with
   `order: 15` and `showUnlinkedMarkers: true` (it does at the time of writing).
3. Quartz needs a home page: add an `index.md` containing `[[World]]` to the vault copy.
4. From `D:\Projects\quartz-leaflet-testsite` build against the vault copy, with the Leaflet
   `data.json` path left as configured (a missing file is fine):

   ```powershell
   npx quartz build -d D:\vaults\phase1-check --serve
   ```

   The build must finish without errors. The exporter writes `unit:` and `scale:` in every block
   and quartz-leaflet ignores them, so the only expected `[quartz-leaflet]` warnings are the
   ignored-key warnings for `unit` and `scale` (one per key per build). Any other warning is a
   problem.

5. Open the URL Quartz prints. Open the World page, click the "Hollowbrook" pin, then "The
   Tavern". Both Tavern level maps render, and the pins link on.
6. Quartz copies every image in the content folder to the site, so confirm no GM PNG is in the
   vault (part 1, step 5).
7. Search the built `public/` folder for the GM strings from the table above. There must be no
   hit:

   ```powershell
   Select-String -Path D:\Projects\quartz-leaflet-testsite\public\* -Pattern 'Smugglers','vampire','Secret Chest Artist','GM Cellar' -Recurse
   ```

   (Run it with `Get-ChildItem -Recurse public | Select-String ...` if the path form above fails.)

## 4. Results

Tick each row when it holds. Note the date, Obsidian and Quartz versions and any deviation.

| #   | Check                                                                        | Result |
| --- | ---------------------------------------------------------------------------- | ------ |
| 1   | Three notes exported (World, Settlement, Tavern)                             | [ ]    |
| 2   | Tavern note has two leaflet blocks, one per level                            | [ ]    |
| 3   | Obsidian: World pin opens Settlement                                         | [ ]    |
| 4   | Obsidian: Settlement pin opens Tavern                                        | [ ]    |
| 5   | Obsidian: both Tavern level maps render                                      | [ ]    |
| 6   | Quartz build: no errors; only `[quartz-leaflet]` warnings are `unit`/`scale` | [ ]    |
| 7   | Quartz: World -> Settlement -> Tavern drill-down works                       | [ ]    |
| 8   | Quartz: both Tavern level maps render                                        | [ ]    |
| 9   | No GM marker, GM note text, GM asset credit or `-gm.png` in the vault        | [ ]    |
| 10  | No GM strings in the Quartz `public/` output                                 | [ ]    |

Notes:

- Date and tester:
- Obsidian / Leaflet plugin version:
- Quartz / quartz-leaflet version:
- Problems found:

## Without the app

The automated test builds the project and writes the notes to an in-memory store. To look at the
notes in Obsidian anyway, temporarily make the test write them to disk, or recreate the three
notes by hand from the `leaflet` blocks shown in `src/export/leafletNote.test.ts`.
