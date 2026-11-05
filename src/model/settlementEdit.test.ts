import { describe, expect, it } from 'vitest';
import buildingTypes from '../generators/battlemap/buildingTypes.json';
import { settlementHit } from '../editor/settlementHit';
import type { Command } from './commands';
import { createMap, loadMap, redoActive, undoActive } from './mapActions';
import { createProject, ProjectError } from './projectIO';
import { MemoryProjectStore } from './projectStore';
import { addWallCommand } from './walls';
import { collectSettlement, type SettlementContent } from './settlement';
import {
  addGateCommand,
  addSettlementItemCommand,
  deleteSettlementItemsCommand,
  duplicateSettlementItemsCommand,
  moveSettlementItemsCommand,
  moveSettlementVertexCommand,
  runSettlementInSession,
  setSettlementPropsCommand,
  splitBlockCommand,
} from './settlementEdit';
import { polygonArea, snapToWalls, splitPolygon, type Pt } from './settlementGeometry';
import { ENTERABLE_LOT_TYPES, LOT_BUILDING_TYPES } from './lotTypes';
import { affectedChildren } from './parentChanged';
import { filterForPlayer } from './visibility';

const sq = (x: number, y: number, s: number): Pt[] => [
  [x, y],
  [x + s, y],
  [x + s, y + s],
  [x, y + s],
];
// An L shape (concave), area 12.
const L: Pt[] = [
  [0, 0],
  [4, 0],
  [4, 2],
  [2, 2],
  [2, 4],
  [0, 4],
];
const seg = (a: Pt, b: Pt): [Pt, Pt] => [a, b];
const line2 = (pts: Pt[]) => pts;

async function setup(kind: 'settlement' | 'battlemap' = 'settlement') {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'T', kind, parent: 'world' });
  const doc = await loadMap(s, ref.id);
  const layer = (id: string) => doc.levels[0].layers.find((l) => l.id === id)!;
  const run = <C extends Command>(build: (d: typeof doc) => C) =>
    runSettlementInSession(s, ref.id, build);
  const content = () => collectSettlement(doc.levels[0].layers);
  return { s, id: ref.id, doc, layer, run, content };
}
type T = Awaited<ReturnType<typeof setup>>;

const add = (t: T, spec: Parameters<typeof addSettlementItemCommand>[2]['spec']) =>
  t.run((d) => addSettlementItemCommand(t.s, d, { spec }));
const relErr = (sum: number, area: number) => Math.abs(sum - area) / area;

describe('lot building types', () => {
  it('enterable types match the battlemap building types, plus non-enterable ones', () => {
    expect([...ENTERABLE_LOT_TYPES].sort()).toEqual(Object.keys(buildingTypes).sort());
    expect(LOT_BUILDING_TYPES).toEqual(expect.arrayContaining(['yard', 'garden', 'warehouse']));
  });
});

describe('splitPolygon', () => {
  it('splits a convex block into two parts whose areas sum to the block (+-0.1%)', () => {
    const parts = splitPolygon(sq(0, 0, 10), [-1, 3], [11, 4])!;
    expect(parts).toHaveLength(2);
    expect(relErr(polygonArea(parts[0]) + polygonArea(parts[1]), 100)).toBeLessThan(0.001);
    expect(polygonArea(parts[0])).toBeGreaterThan(1);
    expect(polygonArea(parts[1])).toBeGreaterThan(1);
  });

  it('splits a concave (L) block into two parts that cover it (+-0.1%)', () => {
    const lines: [Pt, Pt][] = [
      seg([1, -1], [1, 1]), // across the lower arm only
      seg([-1, 1], [5, 1]), // across both arms near the corner
      seg([-1, 3], [3, 3]), // across the upper arm
      seg([-1, 5], [5, -1]), // diagonal through the notch
      seg([3, -1], [3, 5]), // crosses the L four times
    ];
    for (const [a, b] of lines) {
      const parts = splitPolygon(L, a, b)!;
      expect(parts).toHaveLength(2);
      expect(relErr(polygonArea(parts[0]) + polygonArea(parts[1]), 12)).toBeLessThan(0.001);
      expect(Math.min(polygonArea(parts[0]), polygonArea(parts[1]))).toBeGreaterThan(0.1);
    }
  });

  it('returns null when the line misses the block', () => {
    expect(splitPolygon(sq(0, 0, 2), [5, 0], [5, 3])).toBeNull();
  });
});

describe('settlement commands', () => {
  it('splitBlockCommand makes two lots covering the block, undoable (convex and concave)', async () => {
    for (const block of [sq(0, 0, 10), L]) {
      const t = await setup();
      await add(t, { kind: 'block', points: block });
      const cmd = await t.run((d) =>
        splitBlockCommand(t.s, d, { line: seg([1, -1], [1, 5]), buildingType: 'house' }),
      );
      const lots = t.content().lots;
      expect(lots).toHaveLength(2);
      expect(cmd.lotIds.sort()).toEqual(lots.map((l) => l.id).sort());
      const sum = lots.reduce((n, l) => n + polygonArea(l.points), 0);
      expect(relErr(sum, polygonArea(block))).toBeLessThan(0.001);
      expect(lots.every((l) => l.blockId === t.content().blocks[0].id)).toBe(true);
      await undoActive(t.s, t.id);
      expect(t.content().lots).toHaveLength(0);
      await redoActive(t.s, t.id);
      expect(t.content().lots).toHaveLength(2);
    }
  });

  it('splitting a block that already has lots splits the lot under the line', async () => {
    const t = await setup();
    await add(t, { kind: 'block', points: sq(0, 0, 10) });
    await t.run((d) =>
      splitBlockCommand(t.s, d, { line: seg([5, -1], [5, 11]), buildingType: 'shop' }),
    );
    await t.run((d) =>
      splitBlockCommand(t.s, d, { line: seg([-1, 5], [4, 5]), buildingType: 'yard' }),
    );
    const lots = t.content().lots;
    expect(lots).toHaveLength(3);
    expect(
      relErr(
        lots.reduce((n, l) => n + polygonArea(l.points), 0),
        100,
      ),
    ).toBeLessThan(0.001);
    expect(lots.every((l) => l.buildingType === 'shop')).toBe(true);
    expect(() =>
      splitBlockCommand(t.s, t.doc, { line: seg([-1, 20], [11, 20]), buildingType: 'x' }),
    ).toThrow(ProjectError);
  });

  it('gate placement snaps to the nearest wall segment, grid independent', async () => {
    const t = await setup();
    await add(t, { kind: 'wall', points: sq(0, 0, 10), closed: true });
    await add(t, {
      kind: 'wall',
      points: line2([
        [20, 0],
        [30, 0],
      ]),
    });
    await add(t, {
      kind: 'street',
      class: 'street',
      points: line2([
        [3.37, -5],
        [3.37, 0],
      ]),
    });
    const cmd = await t.run((d) => addGateCommand(t.s, d, { point: [3.37, -0.8] }));
    const gate = t.content().gates.find((g) => g.id === cmd.gateId)!;
    expect(gate.pos[0]).toBeCloseTo(3.37);
    expect(gate.pos[1]).toBeCloseTo(0);
    expect(gate.wallId).toBe(t.content().walls[0].id);
    expect(gate.roadId).toBe(t.content().streets[0].id);
    const far = await t.run((d) => addGateCommand(t.s, d, { point: [24.2, 1.1] }));
    const g2 = t.content().gates.find((g) => g.id === far.gateId)!;
    expect(g2.wallId).toBe(t.content().walls[1].id);
    expect(g2.pos).toEqual([24.2, 0]);
    expect(() => addGateCommand(t.s, t.doc, { point: [100, 100] })).toThrow(ProjectError);
    await undoActive(t.s, t.id);
    expect(t.content().gates).toHaveLength(1);
  });

  it('wall tool places towers at vertices on request and moves them with vertices', async () => {
    const t = await setup();
    const c = await add(t, { kind: 'wall', points: sq(0, 0, 4), closed: true, towers: true });
    expect(t.content().walls[0].towers).toEqual(sq(0, 0, 4));
    await t.run((d) => addGateCommand(t.s, d, { point: [2, 0.2] }));
    await t.run((d) =>
      moveSettlementVertexCommand(t.s, d, { id: c.itemId, index: 0, to: [-1, -1] }),
    );
    const w = t.content().walls[0];
    expect(w.points[0]).toEqual([-1, -1]);
    expect(w.towers[0]).toEqual([-1, -1]);
    expect(snapToWalls(t.content().walls, t.content().gates[0].pos)!.distance).toBeLessThan(1e-9);
    await undoActive(t.s, t.id);
    expect(t.content().walls[0].points[0]).toEqual([0, 0]);
    expect(t.content().gates[0].pos).toEqual([2, 0]);
  });

  it('delete removes dependents across layers and unlinks roads, in one undo step', async () => {
    const t = await setup();
    const w = await add(t, { kind: 'wall', points: sq(0, 0, 10), closed: true });
    const st = await add(t, {
      kind: 'street',
      class: 'main',
      points: line2([
        [5, -4],
        [5, 0],
      ]),
    });
    const g = await t.run((d) => addGateCommand(t.s, d, { point: [5, 0] }));
    const b = await add(t, { kind: 'block', points: sq(1, 1, 3) });
    const lot = await add(t, { kind: 'lot', points: sq(1, 1, 1), buildingType: 'house' });
    expect(t.content().lots[0].blockId).toBe(b.itemId);
    await t.run((d) => deleteSettlementItemsCommand(t.s, d, { ids: [st.itemId] }));
    expect(t.content().gates[0].roadId).toBeUndefined();
    await undoActive(t.s, t.id);
    expect(t.content().gates[0].roadId).toBe(st.itemId);
    await t.run((d) => deleteSettlementItemsCommand(t.s, d, { ids: [b.itemId, w.itemId] }));
    expect(t.content().lots).toHaveLength(0);
    expect(t.content().gates).toHaveLength(0);
    await undoActive(t.s, t.id);
    expect(t.content().lots.map((l) => l.id)).toEqual([lot.itemId]);
    expect(t.content().gates.map((x) => x.id)).toEqual([g.gateId]);
    expect(() => deleteSettlementItemsCommand(t.s, t.doc, { ids: ['nope'] })).toThrow(ProjectError);
    expect(() => deleteSettlementItemsCommand(t.s, t.doc, { ids: [] })).toThrow(ProjectError);
  });

  it('moves several items across layers as one step; wall gates follow', async () => {
    const t = await setup();
    const w = await add(t, { kind: 'wall', points: sq(0, 0, 10), closed: true, towers: true });
    await t.run((d) => addGateCommand(t.s, d, { point: [5, 0] }));
    const lm = await add(t, { kind: 'landmark', type: 'well', pos: [3, 3] });
    await t.run((d) =>
      moveSettlementItemsCommand(t.s, d, { ids: [w.itemId, lm.itemId], delta: [2, 1] }),
    );
    expect(t.content().walls[0].points[0]).toEqual([2, 1]);
    expect(t.content().walls[0].towers[0]).toEqual([2, 1]);
    expect(t.content().gates[0].pos).toEqual([7, 1]);
    expect(t.content().landmarks[0].pos).toEqual([5, 4]);
    await undoActive(t.s, t.id);
    expect(t.content().gates[0].pos).toEqual([5, 0]);
    expect(t.content().landmarks[0].pos).toEqual([3, 3]);
  });

  it('edits properties: lot building type, street class, label text', async () => {
    const t = await setup();
    await add(t, { kind: 'block', points: sq(0, 0, 4) });
    const lot = await add(t, { kind: 'lot', points: sq(1, 1, 1), buildingType: 'house' });
    const st = await add(t, {
      kind: 'street',
      class: 'street',
      points: line2([
        [0, 0],
        [3, 0],
      ]),
    });
    const lb = await add(t, { kind: 'label', text: 'Old', pos: [1, 1], angle: 0 });
    const patch = (ids: string[], p: Parameters<typeof setSettlementPropsCommand>[2]['patch']) =>
      t.run((d) => setSettlementPropsCommand(t.s, d, { ids, patch: p }));
    await patch([lot.itemId], { buildingType: 'garden' });
    await patch([st.itemId], { class: 'alley' });
    await patch([lb.itemId], { text: 'New', angle: 30 });
    expect(t.content().lots[0].buildingType).toBe('garden');
    expect(t.content().streets[0]).toMatchObject({ class: 'alley', width: 0.3 });
    expect(t.content().labels[0]).toMatchObject({ text: 'New', angle: 30 });
    expect(() =>
      setSettlementPropsCommand(t.s, t.doc, { ids: [lot.itemId], patch: { class: 'main' } }),
    ).toThrow(ProjectError);
    await undoActive(t.s, t.id);
    expect(t.content().labels[0].text).toBe('Old');
  });

  it('duplicates a wall with its gates and a block with its lots, re-linked', async () => {
    const t = await setup();
    const w = await add(t, { kind: 'wall', points: sq(0, 0, 10), closed: true });
    await t.run((d) => addGateCommand(t.s, d, { point: [5, 0] }));
    const b = await add(t, { kind: 'block', points: sq(1, 1, 3) });
    await add(t, { kind: 'lot', points: sq(1, 1, 1), buildingType: 'house' });
    const dup = await t.run((d) =>
      duplicateSettlementItemsCommand(t.s, d, { ids: [w.itemId, b.itemId], offset: [20, 0] }),
    );
    const c = t.content();
    expect(c.walls).toHaveLength(2);
    expect(c.gates).toHaveLength(2);
    expect(c.lots).toHaveLength(2);
    const [copyWall, copyBlock] = dup.newIds;
    expect(c.gates.find((g) => g.wallId === copyWall)!.pos).toEqual([25, 0]);
    expect(c.lots.find((l) => l.blockId === copyBlock)).toBeTruthy();
    await undoActive(t.s, t.id);
    expect(t.content().walls).toHaveLength(1);
    expect(t.content().gates).toHaveLength(1);
    const g = t.content().gates[0].id;
    expect(() => duplicateSettlementItemsCommand(t.s, t.doc, { ids: [g] })).toThrow(ProjectError);
  });

  it('rejects lots outside any block and outlines that are too short', async () => {
    const t = await setup();
    expect(() =>
      addSettlementItemCommand(t.s, t.doc, {
        spec: { kind: 'lot', points: sq(0, 0, 1), buildingType: 'house' },
      }),
    ).toThrow(ProjectError);
    expect(() =>
      addSettlementItemCommand(t.s, t.doc, {
        spec: { kind: 'street', class: 'main', points: [[0, 0]] },
      }),
    ).toThrow(ProjectError);
  });

  it('draws water, rivers and landmarks on their own base layers', async () => {
    const t = await setup();
    await add(t, {
      kind: 'river',
      width: 2,
      points: line2([
        [0, 0],
        [5, 5],
      ]),
    });
    await add(t, { kind: 'water', waterKind: 'lake', points: sq(10, 10, 3) });
    await add(t, { kind: 'landmark', type: 'plaza', points: sq(3, 3, 2) });
    expect(t.layer('water').settlement!.rivers).toHaveLength(1);
    expect(t.layer('water').settlement!.waterBodies).toHaveLength(1);
    expect(t.layer('landmarks').settlement!.landmarks).toHaveLength(1);
  });

  it('keeps battlemap wall commands off settlement maps', async () => {
    const t = await setup();
    const points: [number, number][] = [
      [0, 0],
      [1, 0],
    ];
    expect(() => addWallCommand(t.s, t.doc, { layerId: 'walls', points })).toThrow(ProjectError);
    const b = await setup('battlemap');
    expect(() => addWallCommand(b.s, b.doc, { layerId: 'walls', points })).not.toThrow();
  });
});

describe('settlement hit test', () => {
  it('picks the topmost item and falls through to blocks', async () => {
    const t = await setup();
    await add(t, { kind: 'block', points: sq(0, 0, 10) });
    const st = await add(t, {
      kind: 'street',
      class: 'street',
      points: line2([
        [0, 5],
        [10, 5],
      ]),
    });
    const s = t.content();
    expect(settlementHit([5, 5.05], s, 0.02)).toBe(st.itemId);
    expect(settlementHit([5, 2], s, 0.02)).toBe(s.blocks[0].id);
    expect(settlementHit([50, 50], s, 0.02)).toBeNull();
  });
});

describe('player view and parent tracking', () => {
  it('prunes gates and lots whose wall/block is gone level-wide, and unlinks roads', async () => {
    const t = await setup();
    const content: SettlementContent = {
      gates: [
        { id: 'g1', wallId: 'w-gm', pos: [0, 0], visibility: 'player' },
        { id: 'g2', wallId: 'w-ok', pos: [0, 0], roadId: 's-gm', visibility: 'player' },
      ],
      lots: [
        {
          id: 'l1',
          points: sq(0, 0, 1),
          buildingType: 'house',
          blockId: 'b-gm',
          visibility: 'player',
        },
        {
          id: 'l2',
          points: sq(0, 0, 1),
          buildingType: 'house',
          blockId: 'b-ok',
          visibility: 'player',
        },
      ],
      blocks: [{ id: 'b-ok', points: sq(0, 0, 2), visibility: 'player' }],
    };
    t.layer('blocks').settlement = content;
    t.layer('walls').settlement = {
      walls: [{ id: 'w-ok', points: sq(0, 0, 2), closed: true, towers: [], visibility: 'player' }],
    };
    t.layer('streets').settlement = {
      streets: [{ id: 's-gm', points: sq(0, 0, 1), width: 1, class: 'main', visibility: 'gm' }],
    };
    const lay = filterForPlayer(t.doc).levels[0].layers.find((l) => l.id === 'blocks')!;
    expect(lay.settlement!.gates!.map((g) => g.id)).toEqual(['g2']);
    expect(lay.settlement!.gates![0].roadId).toBeUndefined();
    expect(lay.settlement!.lots!.map((l) => l.id)).toEqual(['l2']);
    // A gate on another layer than its (player) wall survives.
    t.layer('walls').settlement!.gates = [
      { id: 'g3', wallId: 'w-ok', pos: [1, 0], visibility: 'player' },
    ];
    const walls = filterForPlayer(t.doc).levels[0].layers.find((l) => l.id === 'walls')!;
    expect(walls.settlement!.gates!.map((g) => g.id)).toEqual(['g3']);
  });

  it('pads wide rivers by half their width when flagging a linked child map', async () => {
    const t = await setup();
    const child = await createMap(t.s, { name: 'Inn', kind: 'battlemap', parent: t.id });
    t.doc.markers.push({ id: 'm', pos: [10, 0], target: child.id, visibility: 'player' });
    const cmd = addSettlementItemCommand(t.s, t.doc, {
      spec: {
        kind: 'river',
        width: 16,
        points: line2([
          [0, 0],
          [0, 5],
        ]),
      },
    });
    // The river is 16 wide: its bank reaches x=8, and the marker's 2-cell reach touches it.
    expect(affectedChildren(t.s, t.doc, () => cmd.do())).toEqual([child.id]);
  });
});
