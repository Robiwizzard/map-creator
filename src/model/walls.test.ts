import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from './projectStore';
import { createProject, openProject } from './projectIO';
import { createMap, loadMap, redoActive, undoActive } from './mapActions';
import { addLayerInSession, layerItemCount } from './layers';
import {
  addOpeningCommand,
  addWallCommand,
  deleteWallCommand,
  deleteWallsCommand,
  moveVertexCommand,
  setWallTextureCommand,
  runWallInSession,
  wallSpans,
} from './walls';

async function setup(gridType?: 'hex-flat' | 'none') {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'B', kind: 'battlemap', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  if (gridType) doc.grid = { ...doc.grid, type: gridType };
  const layer = () => doc.levels[0].layers.find((l) => l.id === 'walls')!;
  return { s, id: ref.id, doc, layer };
}

const L: [number, number][] = [
  [0, 0],
  [4, 0],
  [4, 3],
];

describe('walls and openings', () => {
  it('stores a wall in the walls layer, counts it, and undoes/redoes', async () => {
    const { s, id, doc, layer } = await setup();
    await runWallInSession(s, id, {}, (d, w) =>
      addWallCommand(s, d, { ...w, points: L, closed: true }),
    );
    const wall = layer().walls![0];
    expect(wall).toMatchObject({ closed: true, style: 'solid', visibility: 'player' });
    expect(wall.points).toEqual(L);
    expect(layerItemCount(doc, 'walls')).toBe(1);
    undoActive(s, id);
    expect(layer().walls).toBeUndefined();
    redoActive(s, id);
    expect(layer().walls).toHaveLength(1);
  });

  it('computes segment and t for a click, and secret doors default to gm', async () => {
    const { s, id, layer } = await setup('none');
    await runWallInSession(s, id, {}, (d, w) => addWallCommand(s, d, { ...w, points: L }));
    const op = await runWallInSession(s, id, {}, (d, w) =>
      addOpeningCommand(s, d, { ...w, point: [4.1, 1.5], kind: 'door' }),
    );
    const o = layer().openings![0];
    expect(o.id).toBe(op.openingId);
    expect(o.segment).toBe(1);
    expect(o.t).toBeCloseTo(0.5);
    expect(o.visibility).toBe('player');
    await runWallInSession(s, id, {}, (d, w) =>
      addOpeningCommand(s, d, { ...w, point: [1, 0], kind: 'secret-door' }),
    );
    const secret = layer().openings![1];
    expect(secret).toMatchObject({ segment: 0, kind: 'secret-door', visibility: 'gm' });
    expect(secret.t).toBeCloseTo(0.25);
    await expect(
      runWallInSession(s, id, {}, (d, w) =>
        addOpeningCommand(s, d, { ...w, point: [9, 9], kind: 'window' }),
      ),
    ).rejects.toThrow();
  });

  it('keeps openings on the same segment when a vertex moves; delete removes them (undoable)', async () => {
    const { s, id, layer } = await setup('hex-flat');
    await runWallInSession(s, id, {}, (d, w) => addWallCommand(s, d, { ...w, points: L }));
    await runWallInSession(s, id, {}, (d, w) =>
      addOpeningCommand(s, d, { ...w, point: [2, 0], kind: 'window' }),
    );
    const wallId = layer().walls![0].id;
    await runWallInSession(s, id, {}, (d, w) =>
      moveVertexCommand(s, d, { ...w, wallId, index: 1, to: [6, 2] }),
    );
    expect(layer().walls![0].points[1]).toEqual([6, 2]);
    expect(layer().openings![0]).toMatchObject({ segment: 0, wallId });
    expect(layer().openings![0].t).toBeCloseTo(0.5);
    undoActive(s, id);
    expect(layer().walls![0].points[1]).toEqual([4, 0]);
    await runWallInSession(s, id, {}, (d, w) => deleteWallCommand(s, d, { ...w, wallId }));
    expect(layer().walls).toBeUndefined();
    expect(layer().openings).toBeUndefined();
    undoActive(s, id);
    expect(layer().walls).toHaveLength(1);
    expect(layer().openings).toHaveLength(1);
  });

  it('deletes several walls and their openings in one undoable step', async () => {
    const { s, id, layer } = await setup('none');
    await runWallInSession(s, id, {}, (d, w) => addWallCommand(s, d, { ...w, points: L }));
    await runWallInSession(s, id, {}, (d, w) =>
      addWallCommand(s, d, {
        ...w,
        points: [
          [10, 10],
          [14, 10],
        ],
      }),
    );
    await runWallInSession(s, id, {}, (d, w) =>
      addOpeningCommand(s, d, { ...w, point: [12, 10], kind: 'door' }),
    );
    const wallIds = layer().walls!.map((w) => w.id);
    expect(wallIds).toHaveLength(2);
    await runWallInSession(s, id, {}, (d, w) =>
      deleteWallsCommand(s, d, { levelId: w.levelId, wallIds }),
    );
    expect(layer().walls).toBeUndefined();
    expect(layer().openings).toBeUndefined();
    undoActive(s, id);
    expect(layer().walls).toHaveLength(2);
    expect(layer().openings).toHaveLength(1);
    redoActive(s, id);
    expect(layer().walls).toBeUndefined();
  });

  it('moves and deletes a wall that is not on the active layer', async () => {
    const { s, id, layer } = await setup();
    await runWallInSession(s, id, {}, (d, w) => addWallCommand(s, d, { ...w, points: L }));
    const wallId = layer().walls![0].id;
    const custom = await addLayerInSession(s, id, 'Extra');
    const opts = { activeLayerId: custom };
    await runWallInSession(s, id, opts, (d, w) =>
      moveVertexCommand(s, d, { ...w, wallId, index: 1, to: [6, 2] }),
    );
    expect(layer().walls![0].points[1]).toEqual([6, 2]);
    await runWallInSession(s, id, opts, (d, w) =>
      addOpeningCommand(s, d, { ...w, point: [3, 1], kind: 'door' }),
    );
    expect(layer().openings).toHaveLength(1);
    await runWallInSession(s, id, opts, (d, w) => deleteWallCommand(s, d, { ...w, wallId }));
    expect(layer().walls).toBeUndefined();
    await expect(
      runWallInSession(s, id, opts, (d, w) => deleteWallCommand(s, d, { ...w, wallId })),
    ).rejects.toThrow();
  });

  it('cuts a gap in the wall for an opening', () => {
    const wall = {
      id: 'w',
      points: [
        [0, 0],
        [4, 0],
      ] as [number, number][],
      closed: false,
      thickness: 0.15,
      style: 'solid' as const,
      visibility: 'player' as const,
    };
    const spans = wallSpans(wall, [
      { id: 'o', wallId: 'w', segment: 0, t: 0.5, width: 1, kind: 'door', visibility: 'player' },
    ]);
    expect(spans).toEqual([
      [
        [0, 0],
        [1.5, 0],
      ],
      [
        [2.5, 0],
        [4, 0],
      ],
    ]);
  });

  it('sets a wall texture via add and set commands, undoable and surviving reload', async () => {
    const { s, id, layer } = await setup();
    await runWallInSession(s, id, {}, (d, w) =>
      addWallCommand(s, d, { ...w, points: L, textureId: 'wall-stone-01' }),
    );
    expect(layer().walls![0].textureId).toBe('wall-stone-01');
    const wallId = layer().walls![0].id;
    await runWallInSession(s, id, {}, (d, w) =>
      setWallTextureCommand(s, d, { ...w, wallId, textureId: 'wall-wood-01' }),
    );
    expect(layer().walls![0].textureId).toBe('wall-wood-01');
    const reloaded = await loadMap(await openProject(s.store), id);
    expect(reloaded.levels[0].layers.find((l) => l.id === 'walls')!.walls![0].textureId).toBe(
      'wall-wood-01',
    );
    undoActive(s, id);
    expect(layer().walls![0].textureId).toBe('wall-stone-01');
    await runWallInSession(s, id, {}, (d, w) =>
      setWallTextureCommand(s, d, { ...w, wallId, textureId: undefined }),
    );
    expect(layer().walls![0].textureId).toBeUndefined();
  });
});
