import { describe, expect, it } from 'vitest';
import { buildLibrary, projectManifestSources } from '../assets/library';
import { loadMap } from '../model/mapActions';
import { openProject, serialize } from '../model/projectIO';
import { MemoryProjectStore } from '../model/projectStore';
import { exportLeafletNote } from './leafletNote';
import { buildExportScene } from './pngScene';
import { collectSettlement } from '../model/settlement';
import { buildVerticalSlice, GM_SECRETS, type SliceImages } from './verticalSlice.fixture';

// docs/sample-project/ is bundled by Vite: text files raw, PNGs as base64 data URLs.
const PREFIX = '../../docs/sample-project/';
const texts = import.meta.glob('../../docs/sample-project/**/*.json', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;
const pngs = import.meta.glob('../../docs/sample-project/**/*.png', {
  eager: true,
  query: '?inline',
  import: 'default',
}) as Record<string, string>;
const decode = (dataUrl: string) =>
  Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
const bytes = (rel: string) => decode(pngs[PREFIX + rel]);
const images: SliceImages = {
  world: bytes('assets/backgrounds/world.png'),
  settlement: bytes('assets/backgrounds/settlement.png'),
  assets: {
    'table.png': bytes('assets/sample-pack/table.png'),
    'barrel.png': bytes('assets/sample-pack/barrel.png'),
    'gm-chest.png': bytes('assets/sample-pack/gm-chest.png'),
  },
  manifestText: texts[PREFIX + 'assets/sample-pack/manifest.json'],
};
const rasterize = async () => new Uint8Array([137, 80, 78, 71]);

async function exportAll(store: MemoryProjectStore) {
  const session = await openProject(store);
  const library = buildLibrary(await projectManifestSources(store));
  const notes: Record<string, string> = {};
  for (const ref of session.project.maps) {
    const map = await loadMap(session, ref.id);
    await exportLeafletNote({
      project: session.project,
      map,
      store,
      outStore: store,
      notesFolder: 'exports/notes',
      rasterize,
      library,
    });
    notes[ref.name] = await store.readText(`exports/notes/${ref.name}.md`);
  }
  return { session, notes };
}

function expectNoGmContent(notes: Record<string, string>) {
  expect(Object.keys(notes).sort()).toEqual(['Settlement', 'Tavern', 'World']);
  expect(notes.World).toContain('[[Settlement]]');
  expect(notes.Settlement).toContain('[[Tavern]]');
  expect(notes.Tavern.match(/```leaflet/g)).toHaveLength(2);
  for (const text of Object.values(notes)) {
    for (const secret of Object.values(GM_SECRETS)) expect(text).not.toContain(secret);
  }
}

describe('Phase 1 vertical slice: World -> Settlement -> Tavern', () => {
  it('builds, exports three notes with drill-down links and no GM content', async () => {
    const store = new MemoryProjectStore();
    await buildVerticalSlice(store, images);
    const { session, notes } = await exportAll(store);

    expectNoGmContent(notes);
    expect(notes.Settlement).toContain('Parent: [[World]]');
    expect(notes.Tavern).toContain('Parent: [[Settlement]]');
    expect(notes.Tavern).toContain('id: tavern-ground');
    expect(notes.Tavern).toContain('id: tavern-upper-1');
    expect(notes.Tavern).toContain('## Upper 1');
    expect(notes.World).toContain('bounds: [[0, 0], [300, 400]]');

    // The GM content does exist in the project itself.
    const tavern = await loadMap(session, 'tavern');
    expect(tavern.markers.some((m) => m.label === GM_SECRETS.marker)).toBe(true);
    // The player-visible table is credited; the GM-only chest is not.
    expect(notes.Tavern).toContain('Map Creator project');
    // No GM PNG is written anywhere.
    const written = [...store.binaries.keys(), ...store.files.keys()];
    expect(written.some((k) => k.includes('-gm'))).toBe(false);
  });

  it('matches the files in docs/sample-project (structure; marker ids are random)', async () => {
    const store = new MemoryProjectStore();
    const session = await buildVerticalSlice(store, images);
    const expected = new Map<string, string>([['project.json', serialize(session.project)]]);
    for (const ref of session.project.maps) {
      expected.set(ref.file, serialize(await loadMap(session, ref.id)));
    }
    const shape = (json: string) => {
      const d = JSON.parse(json);
      return d.maps
        ? d.maps.map((m: { id: string; parent?: string }) => [m.id, m.parent])
        : [
            d.id,
            d.kind,
            d.levels.map((l: { id: string }) => l.id),
            d.markers.map((m: { label: string }) => m.label),
          ];
    };
    for (const [file, text] of expected) {
      expect(shape(texts[PREFIX + file]), file).toEqual(shape(text));
    }
  });

  it('opens docs/sample-project from disk and exports it the same way', async () => {
    const store = new MemoryProjectStore();
    for (const [path, text] of Object.entries(texts)) {
      store.files.set(path.slice(PREFIX.length), text);
    }
    for (const [path, url] of Object.entries(pngs)) {
      store.binaries.set(path.slice(PREFIX.length), decode(url));
    }
    const { notes } = await exportAll(store);
    expectNoGmContent(notes);
  });
  it('exports the fixture settlement: player scene and note carry no GM settlement items', async () => {
    const store = new MemoryProjectStore();
    for (const [path, text] of Object.entries(texts)) {
      store.files.set(path.slice(PREFIX.length), text);
    }
    for (const [path, url] of Object.entries(pngs)) {
      store.binaries.set(path.slice(PREFIX.length), decode(url));
    }
    const session = await openProject(store);
    const map = await loadMap(session, 'settlement');

    const gm = collectSettlement(buildExportScene(map, undefined, true).layers);
    expect(gm.walls).toHaveLength(1);
    expect(gm.lots.length).toBeGreaterThan(0);
    expect(gm.streets.some((x) => x.id === GM_SECRETS.settlementStreet)).toBe(true);
    expect(gm.labels.some((x) => x.text === GM_SECRETS.settlementLabel)).toBe(true);

    const player = buildExportScene(map, undefined, false);
    const ps = collectSettlement(player.layers);
    expect(ps.streets.map((x) => x.id)).not.toContain(GM_SECRETS.settlementStreet);
    expect(ps.labels.map((x) => x.text)).not.toContain(GM_SECRETS.settlementLabel);
    expect(ps.streets.length).toBe(gm.streets.length - 1);
    expect(ps.labels.length).toBe(gm.labels.length - 1);
    expect(JSON.stringify(player)).not.toContain(GM_SECRETS.settlementLabel);

    // The Leaflet note path rasterises only the player scene.
    const scenes: { kind?: string; json: string }[] = [];
    await exportLeafletNote({
      project: session.project,
      map,
      store,
      outStore: store,
      notesFolder: 'exports/notes',
      rasterize: async (scene) => {
        scenes.push({ kind: scene.kind, json: JSON.stringify(scene.layers) });
        return new Uint8Array([137, 80, 78, 71]);
      },
      library: buildLibrary(await projectManifestSources(store)),
    });
    expect(scenes.length).toBeGreaterThan(0);
    for (const sc of scenes) {
      expect(sc.kind).toBe('settlement');
      expect(sc.json).toContain('street-main');
      expect(sc.json).not.toContain(GM_SECRETS.settlementStreet);
      expect(sc.json).not.toContain(GM_SECRETS.settlementLabel);
    }
    const note = await store.readText('exports/notes/Settlement.md');
    expect(note).not.toContain(GM_SECRETS.settlementLabel);
  });
});
