import { Container, Sprite, Texture } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { buildMarkers, markerIconAsset } from '../render/MapCanvas';
import { SvgTextureCache, isSvgFile } from '../render/svgTextures';
import { parseManifest } from './manifest';
import type { LibraryAsset } from './library';

const BIOMES = [
  'temperate-forest',
  'grassland',
  'hills-mountains',
  'desert',
  'swamp',
  'tundra-snow',
  'jungle',
  'coast-sea',
  'volcanic',
  'any',
];
const manifests = import.meta.glob('../../content/*/manifest.json', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;
const ownInkSvgs = import.meta.glob('../../content/own-ink/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;
const svgFile = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const pack = (id: string) =>
  parseManifest(manifests[`../../content/${id}/manifest.json`], `${id}/manifest.json`);
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('ink symbol set', () => {
  const PACKS = ['kenney-cartography', 'azgaar-icons', 'game-icons', 'own-ink'];

  it.each(PACKS)('%s: manifest parses cleanly with the biome vocabulary', (id) => {
    const { entries, warnings } = pack(id);
    expect(warnings).toEqual([]);
    expect(entries.length).toBeGreaterThan(5);
    for (const e of entries) {
      expect(e.biomes.length, e.id).toBeGreaterThan(0);
      for (const b of e.biomes) expect(BIOMES, `${e.id}: ${b}`).toContain(b);
    }
  });

  it('own-ink covers the spec §4.4 symbols, tagged by biome', () => {
    const { entries } = pack('own-ink');
    const has = (tag: string) => entries.some((e) => e.tags.includes(tag));
    for (const tag of [
      'mountain',
      'hills',
      'forest',
      'town',
      'city',
      'capital',
      'castle',
      'port',
      'ruins',
      'cave',
      'camp',
    ])
      expect(has(tag), tag).toBe(true);
    expect(entries.find((e) => e.id === 'own-ink/mountain-01')?.biomes).toEqual([
      'hills-mountains',
    ]);
    for (const e of entries) {
      expect(isSvgFile(e.file)).toBe(true);
      expect(Object.keys(ownInkSvgs).map(svgFile), e.file).toContain(e.file);
    }
  });

  it('game-icons entries are CC BY 3.0 with an author each and marker-icon tag', () => {
    for (const e of pack('game-icons').entries) {
      expect(e.license).toBe('CC-BY-3.0');
      expect(['Lorc', 'Delapouite']).toContain(e.author);
      expect(e.tags).toContain('marker-icon');
    }
  });

  it('every own-ink SVG loads to a texture (not the missing placeholder)', async () => {
    const svgs = Object.keys(ownInkSvgs).map(svgFile);
    expect(svgs.length).toBeGreaterThan(10);
    const cache = new SvgTextureCache<string>({
      loadSvg: async (key) => ownInkSvgs[`../../content/own-ink/${key}`],
      rasterize: async (svg, px) => {
        expect(svg).toContain('<svg');
        return `t${px}`;
      },
      onChange: () => undefined,
    });
    for (const f of svgs) cache.get(f, 128);
    await flush();
    for (const f of svgs) expect(cache.get(f, 128)).toBe('t128');
  });

  it('marker tool can use a game-icons asset as the marker icon', () => {
    const entry = pack('game-icons').entries[0];
    const asset = { ...entry, origin: 'shipped', dir: 'content/game-icons' } as LibraryAsset;
    const assets = new Map([[asset.id, asset]]);
    expect(markerIconAsset(asset.id, assets)).toBe(asset);
    expect(markerIconAsset('pin', assets)).toBeUndefined();
    const markers = [{ id: 'm', pos: [1, 1], icon: asset.id, visibility: 'player' }] as never;
    const root: Container = buildMarkers(markers, undefined, 'world', assets, () => Texture.WHITE);
    expect(root.children.some((c) => c instanceof Sprite)).toBe(true);
    // Without a loaded texture it falls back to a drawn pin instead of failing.
    const pending = buildMarkers(markers, undefined, 'world', assets, () => undefined);
    expect(pending.children.length).toBe(1);
    expect(pending.children[0] instanceof Sprite).toBe(false);
  });
});
