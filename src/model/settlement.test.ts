import { describe, expect, it } from 'vitest';
import type { Command } from './commands';
import { layerItemCount } from './layers';
import { createMap, loadMap } from './mapActions';
import { placeMarkerInSession } from './markers';
import { createProject, readMapFile, serialize } from './projectIO';
import { MemoryProjectStore } from './projectStore';
import { collectSettlement, hatchSegments, type SettlementContent } from './settlement';
import { filterForPlayer } from './visibility';

const sq = (x: number, y: number, s: number): [number, number][] => [
  [x, y],
  [x + s, y],
  [x + s, y + s],
  [x, y + s],
];

const content = (): SettlementContent => ({
  walls: [
    { id: 'w-p', points: sq(0, 0, 10), closed: true, towers: [[0, 0]], visibility: 'player' },
    { id: 'w-g', points: sq(20, 0, 5), closed: true, towers: [], visibility: 'gm' },
  ],
  gates: [
    { id: 'g-p', wallId: 'w-p', pos: [5, 0], roadId: 's1', visibility: 'player' },
    { id: 'g-on-gm', wallId: 'w-g', pos: [22, 0], visibility: 'player' },
  ],
  streets: [
    {
      id: 's1',
      points: [
        [5, 0],
        [5, 10],
      ],
      width: 0.6,
      class: 'street',
      visibility: 'player',
    },
    {
      id: 's2',
      points: [
        [0, 5],
        [10, 5],
      ],
      width: 0.3,
      class: 'alley',
      visibility: 'gm',
    },
  ],
  blocks: [
    { id: 'b-p', points: sq(1, 1, 3), visibility: 'player' },
    { id: 'b-g', points: sq(6, 6, 3), visibility: 'gm' },
  ],
  lots: [
    { id: 'l1', points: sq(1, 1, 1), buildingType: 'house', blockId: 'b-p', visibility: 'player' },
    { id: 'l2', points: sq(6, 6, 1), buildingType: 'house', blockId: 'b-g', visibility: 'player' },
    { id: 'l3', points: sq(2, 2, 1), buildingType: 'inn', blockId: 'b-p', visibility: 'gm' },
  ],
  landmarks: [
    { id: 'lm1', type: 'plaza', points: sq(3, 3, 2), visibility: 'player' },
    { id: 'lm2', type: 'well', pos: [4, 4], visibility: 'gm' },
  ],
  rivers: [
    {
      id: 'r1',
      points: [
        [0, 12],
        [10, 13],
      ],
      width: 1,
      visibility: 'player',
    },
  ],
  waterBodies: [{ id: 'wb1', kind: 'lake', points: sq(12, 12, 3), visibility: 'gm' }],
  labels: [
    { id: 't1', text: 'Town', pos: [5, -1], angle: 0, size: 1, visibility: 'player' },
    { id: 't2', text: 'Secret', pos: [5, 11], angle: 10, size: 1, visibility: 'gm' },
  ],
});

async function setup() {
  const store = new MemoryProjectStore();
  const s = await createProject(store, 'W');
  const ref = await createMap(s, { name: 'Town', kind: 'settlement', parent: 'world' });
  const doc = await loadMap(s, ref.id);
  const layer = (id: string) => doc.levels[0].layers.find((l) => l.id === id)!;
  return { store, s, ref, doc, layer };
}

const SETTLEMENT_ORDER = [
  'background',
  'water',
  'streets',
  'blocks',
  'walls',
  'landmarks',
  'symbols',
  'labels',
  'markers',
  'gm-notes',
];

describe('settlement model', () => {
  it('has the settlement base layers in order', async () => {
    const { doc } = await setup();
    expect(doc.levels[0].layers.map((l) => l.id)).toEqual(SETTLEMENT_ORDER);
  });

  it('round-trips through serialisation', async () => {
    const { store, doc, layer } = await setup();
    layer('blocks').settlement = content();
    store.files.set('maps/x.json', serialize(doc));
    const back = await readMapFile(store, 'maps/x.json');
    expect(back.levels[0].layers.find((l) => l.id === 'blocks')!.settlement).toEqual(content());
  });

  it('counts settlement items in layerItemCount', async () => {
    const { doc, layer } = await setup();
    layer('streets').settlement = { streets: content().streets };
    expect(layerItemCount(doc, 'streets')).toBe(2);
  });

  it('collects only visible layers', async () => {
    const { doc, layer } = await setup();
    layer('streets').settlement = { streets: content().streets };
    expect(collectSettlement(doc.levels[0].layers).streets).toHaveLength(2);
    layer('streets').visible = false;
    expect(collectSettlement(doc.levels[0].layers).streets).toHaveLength(0);
  });

  it('filterForPlayer drops every gm settlement item and their dependents', async () => {
    const { doc, layer } = await setup();
    layer('blocks').settlement = content();
    const player = filterForPlayer(doc);
    const s = player.levels[0].layers.find((l) => l.id === 'blocks')!.settlement!;
    expect(s.walls!.map((w) => w.id)).toEqual(['w-p']);
    expect(s.gates!.map((g) => g.id)).toEqual(['g-p']); // a gate on a gm wall goes too
    expect(s.streets!.map((x) => x.id)).toEqual(['s1']);
    expect(s.blocks!.map((b) => b.id)).toEqual(['b-p']);
    expect(s.lots!.map((l) => l.id)).toEqual(['l1']); // lot of a gm block and gm lot go
    expect(s.landmarks!.map((l) => l.id)).toEqual(['lm1']);
    expect(s.rivers!.map((r) => r.id)).toEqual(['r1']);
    expect(s.waterBodies).toEqual([]);
    expect(s.labels!.map((l) => l.id)).toEqual(['t1']);
    expect(JSON.stringify(player)).not.toContain('Secret');
    // The input is untouched.
    expect(layer('blocks').settlement!.walls).toHaveLength(2);
  });

  it('filterForPlayer drops a whole gm layer with its settlement items', async () => {
    const { doc, layer } = await setup();
    layer('streets').settlement = { streets: content().streets };
    layer('streets').visibility = 'gm';
    const player = filterForPlayer(doc);
    expect(player.levels[0].layers.some((l) => l.id === 'streets')).toBe(false);
  });

  it('hatchSegments stays inside the polygon', () => {
    const segs = hatchSegments(sq(0, 0, 4), 1, 45);
    expect(segs.length).toBeGreaterThan(3);
    for (const [x1, y1, x2, y2] of segs)
      for (const v of [x1, y1, x2, y2]) {
        expect(v).toBeGreaterThanOrEqual(-1e-9);
        expect(v).toBeLessThanOrEqual(4 + 1e-9);
      }
    expect(
      hatchSegments(
        [
          [0, 0],
          [1, 1],
        ],
        1,
      ),
    ).toEqual([]);
  });

  it('inserts the missing base layers into an old settlement map', async () => {
    const { store } = await setup();
    const old = {
      version: 1,
      id: 'o',
      kind: 'settlement',
      name: 'O',
      parentChangedAt: null,
      grid: { size: 5, type: 'square', unit: 'ft' },
      markers: [],
      levels: [
        {
          id: 'ground',
          name: 'Ground',
          layers: ['background', 'symbols', 'labels', 'markers', 'gm-notes'].map((id) => ({
            id,
            name: id,
            type: id,
            base: true,
            visibility: id === 'gm-notes' ? 'gm' : 'player',
            visible: true,
          })),
        },
      ],
    };
    store.files.set('maps/o.json', JSON.stringify(old));
    const doc = await readMapFile(store, 'maps/o.json');
    expect(doc.levels[0].layers.map((l) => l.id)).toEqual(SETTLEMENT_ORDER);
  });

  it('parent-changed tracker detects a settlement item change near a linking marker', async () => {
    const { s, ref, doc } = await setup();
    const child = await createMap(s, { name: 'Inn', kind: 'battlemap', parent: ref.id });
    await placeMarkerInSession(s, ref.id, { pos: [20, 20], target: child.id });
    const street = (pts: [number, number][]): Command => {
      const layer = doc.levels[0].layers.find((l) => l.id === 'streets')!;
      const prev = layer.settlement;
      return {
        label: 'street',
        do: () => {
          layer.settlement = {
            streets: [{ id: 's', points: pts, width: 0.6, class: 'street', visibility: 'player' }],
          };
          s.markDirty(doc.id);
        },
        undo: () => {
          layer.settlement = prev;
        },
      };
    };
    const h = s.historyFor(ref.id);
    h.execute(
      street([
        [100, 100],
        [110, 100],
      ]),
    );
    expect(s.parentChanged.has(child.id)).toBe(false);
    h.execute(
      street([
        [19, 20],
        [25, 20],
      ]),
    );
    expect(s.parentChanged.has(child.id)).toBe(true);
  });
});
