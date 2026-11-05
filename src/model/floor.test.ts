import { describe, expect, it } from 'vitest';
import { MemoryProjectStore } from './projectStore';
import { createProject } from './projectIO';
import { createMap, redoActive, undoActive } from './mapActions';
import { paintFloorInSession } from './floor';
import {
  addLayerInSession,
  layerItemCount,
  runLayerCommand,
  setLayerVisibleCommand,
} from './layers';
import { brushCells, rectCells, strokeCells } from '../editor/floor';
import type { Grid } from './types';

const square: Grid = { type: 'square', size: 5, unit: 'ft' };
const hex: Grid = { type: 'hex-flat', size: 5, unit: 'ft' };

async function setup() {
  const s = await createProject(new MemoryProjectStore(), 'W');
  const ref = await createMap(s, { name: 'B', kind: 'battlemap', parent: 'world' });
  const doc = s.maps.get(ref.id)!;
  const floor = () => doc.levels[0].layers.find((l) => l.id === 'floor')!;
  return { s, id: ref.id, doc, floor };
}

describe('floor brush geometry', () => {
  it('covers 1, 9 and 25 square cells and 1, 7, 19 hex cells', () => {
    const c = { a: 0, b: 0 };
    expect([1, 3, 5].map((n) => brushCells(c, n as 1 | 3 | 5, square).length)).toEqual([1, 9, 25]);
    expect([1, 3, 5].map((n) => brushCells(c, n as 1 | 3 | 5, hex).length)).toEqual([1, 7, 19]);
  });

  it('fills a rectangle of cells, square and hex', () => {
    expect(rectCells([0.5, 0.5], [3.5, 2.5], square).size).toBe(12);
    const cells = rectCells([0, 0], [3, 3], hex);
    expect(cells.size).toBeGreaterThan(2);
  });

  it('leaves no gaps in a fast stroke', () => {
    expect(
      strokeCells(
        [
          [0.5, 0.5],
          [9.5, 0.5],
        ],
        1,
        square,
      ).size,
    ).toBe(10);
  });
});

describe('paintFloor', () => {
  it('paints cells with a fill, erases them, and undoes each stroke', async () => {
    const { s, id, floor } = await setup();
    const fill = { color: '#8d8a84' };
    await paintFloorInSession(s, id, { cells: ['0,0', '1,0', '0,1'], fill });
    expect(Object.keys(floor().cells!).sort()).toEqual(['0,0', '0,1', '1,0']);
    expect(floor().cells!['0,0']).toEqual({ fill });

    await paintFloorInSession(s, id, { cells: ['1,0'], fill: null });
    expect(Object.keys(floor().cells!).sort()).toEqual(['0,0', '0,1']);

    undoActive(s, id);
    expect(Object.keys(floor().cells!).sort()).toEqual(['0,0', '0,1', '1,0']);
    undoActive(s, id);
    expect(floor().cells).toBeUndefined();
    redoActive(s, id);
    expect(Object.keys(floor().cells!)).toHaveLength(3);
  });

  it('overwrites an existing fill and restores it on undo', async () => {
    const { s, id, floor } = await setup();
    await paintFloorInSession(s, id, { cells: ['0,0'], fill: { color: '#111111' } });
    await paintFloorInSession(s, id, { cells: ['0,0'], fill: { assetId: 'floor.stone' } });
    expect(floor().cells!['0,0'].fill).toEqual({ assetId: 'floor.stone' });
    undoActive(s, id);
    expect(floor().cells!['0,0'].fill).toEqual({ color: '#111111' });
  });

  it('survives an unrelated layer command on undo', async () => {
    const { s, id, doc, floor } = await setup();
    await paintFloorInSession(s, id, { cells: ['2,2'], fill: { color: '#222222' } });
    await runLayerCommand(s, id, (d) => setLayerVisibleCommand(s, d, 'floor', false));
    undoActive(s, id);
    expect(floor().visible).toBe(true);
    expect(floor().cells!['2,2']).toBeDefined();
    expect(doc.levels[0].layers.find((l) => l.id === 'floor')!.cells).toBeDefined();
  });

  it('writes into the active custom layer, otherwise the floor layer', async () => {
    const { s, id, doc, floor } = await setup();
    const custom = await addLayerInSession(s, id, 'Rugs');
    await paintFloorInSession(s, id, {
      activeLayerId: custom,
      cells: ['0,0'],
      fill: { color: '#aa0000' },
    });
    expect(doc.levels[0].layers.find((l) => l.id === custom)!.cells!['0,0']).toBeDefined();
    expect(floor().cells).toBeUndefined();
    await paintFloorInSession(s, id, {
      activeLayerId: 'walls',
      cells: ['1,1'],
      fill: { color: '#000000' },
    });
    expect(floor().cells!['1,1']).toBeDefined();
  });

  it('counts painted cells on a custom layer for delete confirmation', async () => {
    const { s, id, doc } = await setup();
    const custom = await addLayerInSession(s, id, 'Rugs');
    const levelId = doc.levels[0].id;
    expect(layerItemCount(doc, custom, levelId)).toBe(0);
    await paintFloorInSession(s, id, {
      activeLayerId: custom,
      cells: ['0,0', '1,0'],
      fill: { color: '#aa0000' },
    });
    expect(layerItemCount(doc, custom, levelId)).toBe(2);
    expect(layerItemCount(doc, custom)).toBe(2);
  });
});
