import { describe, expect, it } from 'vitest';
import { buildLibrary } from '../assets/library';
import { MemoryProjectStore } from '../model/projectStore';
import { exportLeafletNote, notesTarget, safeNoteTitle, yamlText } from './leafletNote';
import type { Layer, MapDoc, Marker, Project } from '../model/types';

const layer = (type: Layer['type'], extra: Partial<Layer> = {}): Layer => ({
  id: type,
  name: type,
  type,
  base: true,
  visible: true,
  visibility: 'player',
  ...extra,
});

const mk = (
  id: string,
  pos: [number, number],
  visibility: 'gm' | 'player',
  extra = {},
): Marker => ({
  id,
  pos,
  visibility,
  ...extra,
});

const tavern: MapDoc = {
  version: 1,
  id: 'tavern',
  kind: 'battlemap',
  name: 'The: Tavern?',
  parentChangedAt: null,
  grid: { type: 'square', size: 5, unit: 'ft' },
  levels: [
    {
      id: 'l1',
      name: 'Ground',
      layers: [layer('floor', { cells: { '0,0': { fill: { color: '#fff' } } } })],
    },
    { id: 'l2', name: 'Upstairs', layers: [layer('floor')] },
  ],
  markers: [
    mk('a', [1, 1], 'player', { label: 'Cellar, deep', target: 'cellar#l1' }),
    mk('b', [2, 0], 'player', { label: 'Notice board', note: '[[Rumours]]' }),
    mk('c', [3, 3], 'gm', { label: 'Secret stash', target: 'cellar' }),
    mk('d', [0, 0], 'player'),
  ],
};

const project: Project = {
  version: 1,
  name: 'p',
  rootMap: 'town',
  grid: { type: 'square', size: 5, unit: 'ft' },
  maps: [
    { id: 'town', kind: 'settlement', file: 'maps/town.json', name: 'Town' },
    {
      id: 'tavern',
      kind: 'battlemap',
      parent: 'town',
      file: 'maps/tavern.json',
      name: tavern.name,
    },
    { id: 'cellar', kind: 'battlemap', parent: 'tavern', file: 'maps/cellar.json', name: 'Cellar' },
  ],
};

const library = buildLibrary([]);
const rasterize = async () => new Uint8Array([1, 2, 3]);

describe('leaflet note export', () => {
  it('makes file names safe', () => {
    expect(safeNoteTitle('A/B:C*D?"E"<F>|G', 'x')).toBe('ABCDEFG');
    expect(safeNoteTitle('///', 'fallback')).toBe('fallback');
  });

  it('strips link-breaking characters from note titles', () => {
    expect(safeNoteTitle('A#B^C[D]E', 'x')).toBe('ABCDE');
  });

  it('quotes or sanitizes free-text YAML values', () => {
    expect(yamlText('ft', 'cell')).toBe('ft');
    expect(yamlText('  ', 'cell')).toBe('cell');
    expect(yamlText('mi: x', 'cell')).toBe('"mi: x"');
    expect(yamlText('ft # secret', 'cell')).toBe('ft secret');
    expect(yamlText('line\none', 'cell')).toBe('line one');
    expect(yamlText('- x', 'cell')).toBe('"- x"');
  });

  it('rejects ".." in the notes folder', async () => {
    const store = new MemoryProjectStore();
    const run = (notesFolder: string) =>
      exportLeafletNote({
        project,
        map: tavern,
        store,
        outStore: store,
        notesFolder,
        rasterize,
        library,
      });
    await expect(run('../outside')).rejects.toThrow();
    await expect(run('a/../../b')).rejects.toThrow();
    expect(store.files.size + store.binaries.size).toBe(0);
    const bad = { ...project, vault: { path: 'V:/v', notesFolder: '..\\x' } };
    expect(() => notesTarget(bad, () => store, store)).toThrow();
  });

  it('writes a quoted unit into the block', async () => {
    const store = new MemoryProjectStore();
    const map = { ...tavern, grid: { ...tavern.grid, unit: 'ft: "x" # y' } };
    await exportLeafletNote({
      project,
      map,
      store,
      outStore: store,
      notesFolder: 'n',
      rasterize,
      library,
    });
    const md = await store.readText('n/The Tavern.md');
    expect(md).toContain('unit: "ft: \\"x\\" y"');
  });

  it('writes each level-pinned marker only in its own level block', async () => {
    const store = new MemoryProjectStore();
    const map: MapDoc = {
      ...tavern,
      markers: [
        mk('p1', [1, 1], 'player', { label: 'OnlyGround', levelId: 'l1' }),
        mk('p2', [1, 1], 'player', { label: 'OnlyUpper', levelId: 'l2' }),
        mk('p3', [1, 1], 'player', { label: 'Everywhere' }),
      ],
    };
    await exportLeafletNote({
      project,
      map,
      store,
      outStore: store,
      notesFolder: 'n',
      rasterize,
      library,
    });
    const md = await store.readText('n/The Tavern.md');
    const [ground, upper] = md.split('## Upstairs');
    expect(ground).toContain('OnlyGround');
    expect(ground).not.toContain('OnlyUpper');
    expect(ground).toContain('Everywhere');
    expect(upper).toContain('OnlyUpper');
    expect(upper).not.toContain('OnlyGround');
    expect(upper).toContain('Everywhere');
  });

  it('writes player PNGs and a note; GM markers never appear (snapshot)', async () => {
    const store = new MemoryProjectStore();
    const written = await exportLeafletNote({
      project,
      map: tavern,
      store,
      outStore: store,
      notesFolder: 'exports/notes',
      rasterize,
      library,
    });
    expect(written).toContain('exports/notes/Maps/tavern-l1.png');
    expect(written).toContain('exports/notes/Maps/tavern-l2.png');
    const md = await store.readText('exports/notes/The Tavern.md');
    expect(md).not.toContain('Secret stash');
    expect(md).not.toContain('[[Cellar]]\n\n```');
    expect(md).toMatchInlineSnapshot(`
      "Parent: [[Town]]

      ## Ground

      \`\`\`leaflet
      id: tavern-l1
      image: [[tavern-l1.png]]
      bounds: [[0, 0], [210, 210]]
      height: 500px
      minZoom: 1
      maxZoom: 10
      defaultZoom: 5
      unit: ft
      scale: 0.07143
      marker: default, 70, 140, [[Cellar]], "Cellar, deep"
      marker: default, 140, 210, [[Rumours]], Notice board
      marker: default, 140, 70
      \`\`\`

      ## Upstairs

      \`\`\`leaflet
      id: tavern-l2
      image: [[tavern-l2.png]]
      bounds: [[0, 0], [700, 700]]
      height: 500px
      minZoom: 1
      maxZoom: 10
      defaultZoom: 5
      unit: ft
      scale: 0.07143
      marker: default, 280, 420, [[Cellar]], "Cellar, deep"
      marker: default, 350, 490, [[Rumours]], Notice board
      marker: default, 350, 350
      \`\`\`

      ## Credits
      "
    `);
  });

  it('overwrites on re-export and never writes GM files', async () => {
    const store = new MemoryProjectStore();
    const run = () =>
      exportLeafletNote({
        project,
        map: tavern,
        store,
        outStore: store,
        notesFolder: 'n',
        rasterize,
        library,
      });
    await run();
    const files = [...store.files.keys(), ...store.binaries.keys()].sort();
    await run();
    expect([...store.files.keys(), ...store.binaries.keys()].sort()).toEqual(files);
    expect(files.some((f) => f.includes('-gm'))).toBe(false);
  });

  it('chooses the vault or the project export folder', () => {
    const store = new MemoryProjectStore();
    const vaultStore = new MemoryProjectStore();
    const open = (p: string) => (p === 'V:/vault' ? vaultStore : store);
    expect(notesTarget(project, open, store)).toEqual({
      outStore: store,
      notesFolder: 'exports/notes',
    });
    const withVault = { ...project, vault: { path: 'V:/vault', notesFolder: '/Maps Notes/' } };
    expect(notesTarget(withVault, open, store)).toEqual({
      outStore: vaultStore,
      notesFolder: 'Maps Notes',
    });
  });
});
