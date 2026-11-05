import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from './projectStore';
import { createProject, ProjectError } from './projectIO';
import { createMap, redoActive, undoActive } from './mapActions';
import { addLayerInSession, layerItemCount, setLayerVisibleCommand } from './layers';
import { composeCommands } from './commands';
import {
  addLightCommand,
  collectLights,
  deleteLightsCommand,
  duplicateLightsCommand,
  moveLightsCommand,
  placeLightInSession,
  setLightPropsCommand,
} from './lights';
import { boxHits, boxOf, hitTest } from '../editor/selection';
import type { Grid } from './types';

async function setup(grid?: Grid) {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'B', kind: 'battlemap', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  if (grid) doc.grid = grid;
  const layer = (id: string) => doc.levels[0].layers.find((l) => l.id === id)!;
  return { s, id: ref.id, doc, layer };
}

describe('lights', () => {
  it('places a light on every grid type, with undo/redo', async () => {
    for (const type of ['square', 'hex-flat', 'none'] as const) {
      const b = await setup({ type, size: 5, unit: 'ft' });
      const id = await placeLightInSession(b.s, b.id, { pos: [2.5, 3.5], radius: 3 });
      expect(b.layer('lights').lights![0]).toMatchObject({
        id,
        pos: [2.5, 3.5],
        radius: 3,
        color: '#ffcc66',
        visibility: 'player',
      });
      expect(layerItemCount(b.doc, 'lights')).toBe(1);
      undoActive(b.s, b.id);
      expect(b.layer('lights').lights).toBeUndefined();
      redoActive(b.s, b.id);
      expect(b.layer('lights').lights).toHaveLength(1);
    }
  });

  it('rejects wall layers', async () => {
    const b = await setup();
    expect(() => addLightCommand(b.s, b.doc, { layerId: 'walls', pos: [0, 0] })).toThrow(
      ProjectError,
    );
  });

  it('edits, moves, duplicates and deletes with undo; clamps values', async () => {
    const b = await setup();
    const a = await placeLightInSession(b.s, b.id, { pos: [0, 0] });
    const custom = await addLayerInSession(b.s, b.id, 'Extra');
    const c = await placeLightInSession(b.s, b.id, { pos: [5, 5], activeLayerId: custom });
    const h = b.s.historyFor(b.id);
    h.execute(
      setLightPropsCommand(b.s, b.doc, {
        ids: [a, c],
        patch: { radius: 999, intensity: 2, color: '#112233', visibility: 'gm' },
      }),
    );
    expect(b.layer('lights').lights![0]).toMatchObject({
      radius: 50,
      intensity: 1,
      color: '#112233',
      visibility: 'gm',
    });
    expect(b.layer(custom).lights![0].visibility).toBe('gm');
    h.undo();
    expect(b.layer(custom).lights![0].visibility).toBe('player');

    h.execute(moveLightsCommand(b.s, b.doc, { ids: [a, c], delta: [1, 2] }));
    expect(b.layer('lights').lights![0].pos).toEqual([1, 2]);
    expect(b.layer(custom).lights![0].pos).toEqual([6, 7]);
    h.undo();
    expect(b.layer(custom).lights![0].pos).toEqual([5, 5]);

    const dup = duplicateLightsCommand(b.s, b.doc, { ids: [a, c] });
    h.execute(dup);
    expect(dup.newIds).toHaveLength(2);
    expect(layerItemCount(b.doc, 'lights') + layerItemCount(b.doc, custom)).toBe(4);
    h.undo();

    h.execute(composeCommands('x', [deleteLightsCommand(b.s, b.doc, { ids: [a, c] })]));
    expect(collectLights(b.doc.levels[0].layers)).toHaveLength(0);
    h.undo();
    expect(collectLights(b.doc.levels[0].layers)).toHaveLength(2);
  });

  it('throws for unknown ids', async () => {
    const b = await setup();
    expect(() => deleteLightsCommand(b.s, b.doc, { ids: ['nope'] })).toThrow(ProjectError);
    expect(() => deleteLightsCommand(b.s, b.doc, { ids: [] })).toThrow(ProjectError);
  });

  it('hides lights when the layer is hidden', async () => {
    const b = await setup();
    await placeLightInSession(b.s, b.id, { pos: [0, 0] });
    b.s.historyFor(b.id).execute(setLayerVisibleCommand(b.s, b.doc, 'lights', false));
    expect(collectLights(b.doc.levels[0].layers)).toHaveLength(0);
  });

  it('is selectable by click and box', async () => {
    const b = await setup();
    const id = await placeLightInSession(b.s, b.id, { pos: [3, 3] });
    const lights = collectLights(b.doc.levels[0].layers);
    const d = { objects: [], walls: [], openings: [], lights, assets: () => undefined, px: 0.02 };
    expect(hitTest([3.1, 3], d)).toEqual({ kind: 'light', id });
    expect(hitTest([6, 6], d)).toBeNull();
    expect(boxHits(boxOf([2, 2], [4, 4]), d)).toEqual([{ kind: 'light', id }]);
  });
});
