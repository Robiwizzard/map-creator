import { Graphics } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../generators/world/pipeline';
import { convertWorld } from '../generators/world/worldModel';
import { worldPreviewLayers } from '../generators/world/worldCommand';
import {
  buildWorld,
  dashedPolyline,
  disposeWorld,
  offsetRight,
  terrainSymbols,
} from './worldGraphics';

const plain = convertWorld(
  generateWorld('render-test', { cellsDesired: 1500, width: 1280, height: 720 }),
);

describe('world graphics', () => {
  it('offsets a coast to its sea side (right of the walking direction)', () => {
    // Walking east on a y-down screen: right is south (larger y).
    const out = offsetRight(
      [
        [0, 0],
        [1, 0],
        [2, 0],
      ],
      false,
      0.5,
    );
    expect(out.map((p) => p[1])).toEqual([0.5, 0.5, 0.5]);
  });

  it('dashes a line: half of a 1:1 dash pattern is drawn', () => {
    const g = new Graphics();
    dashedPolyline(
      g,
      [
        [0, 0],
        [10, 0],
      ],
      1,
      1,
    );
    g.stroke({ width: 0.1, color: 0 });
    const b = g.bounds;
    expect(b.maxX).toBeGreaterThan(8);
    expect(b.minX).toBeLessThan(1);
  });

  it('picks relief and forest symbols by biome and height, in painter order', () => {
    const syms = terrainSymbols(plain.terrain);
    expect(syms.length).toBeGreaterThan(20);
    expect(new Set(syms.map((s) => s.kind)).size).toBeGreaterThan(1);
    for (let i = 1; i < syms.length; i++) expect(syms[i].y).toBeGreaterThanOrEqual(syms[i - 1].y);
    expect(terrainSymbols(plain.terrain)).toBe(syms);
  });

  it('builds the whole world (cached terrain is reused and survives dispose)', () => {
    const layers = worldPreviewLayers(plain);
    const a = buildWorld(layers, { cache: true });
    const terrain = a.children[0];
    expect(a.children.length).toBeGreaterThan(3);
    disposeWorld(a);
    expect(terrain.destroyed).toBe(false);
    const b = buildWorld(layers, { cache: true });
    expect(b.children[0]).toBe(terrain);
    disposeWorld(b);
    const c = buildWorld(layers);
    expect(c.children[0]).not.toBe(terrain);
    c.destroy({ children: true });
  });
});
