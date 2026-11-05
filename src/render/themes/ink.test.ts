import { describe, expect, it } from 'vitest';
import { Container, Sprite, Texture } from 'pixi.js';
import { INK_THEME, inkTint, usesInkTheme } from './ink';
import { buildObjects } from '../MapCanvas';
import type { LibraryAsset } from '../../assets/library';
import type { Layer } from '../../model/types';

const asset = (category: LibraryAsset['category']): LibraryAsset =>
  ({
    id: 'a',
    file: 'a.png',
    category,
    tags: [],
    biomes: [],
    cultures: [],
    footprint: [1, 1],
    pxPerCell: 70,
    variants: [],
    license: 'CC0-1.0',
    author: 'x',
    source: 'x',
    origin: 'shipped',
    dir: 'content/x',
  }) as LibraryAsset;

const layers = [
  {
    objects: [
      {
        id: 'o1',
        assetId: 'a',
        pos: [0, 0],
        rotation: 0,
        scale: 1,
        flip: { x: false, y: false },
        variant: 0,
        visibility: 'player',
      },
    ],
  },
] as unknown as Layer[];

const sprite = (c: Container) => c.children[0] as Sprite;
const tex = () => Texture.WHITE;

describe('ink theme', () => {
  it('applies to non-battlemap kinds only', () => {
    expect(usesInkTheme('world')).toBe(true);
    expect(usesInkTheme('continent')).toBe(true);
    expect(usesInkTheme('settlement')).toBe(true);
    expect(usesInkTheme('battlemap')).toBe(false);
  });

  it('tints symbols and decorations to the ink colour on non-battlemaps', () => {
    for (const kind of ['world', 'continent', 'settlement'] as const)
      for (const cat of ['symbol', 'decoration'] as const) {
        const root = buildObjects(layers, new Map([['a', asset(cat)]]), tex, kind);
        expect(sprite(root).tint).toBe(INK_THEME.inkColor);
      }
  });

  it('does not tint on battlemaps or other categories', () => {
    const sym = new Map([['a', asset('symbol')]]);
    expect(sprite(buildObjects(layers, sym, tex, 'battlemap')).tint).toBe(0xffffff);
    expect(sprite(buildObjects(layers, sym, tex)).tint).toBe(0xffffff);
    const obj = new Map([['a', asset('object')]]);
    expect(sprite(buildObjects(layers, obj, tex, 'world')).tint).toBe(0xffffff);
    expect(inkTint('world', 'nature')).toBeUndefined();
  });
});
