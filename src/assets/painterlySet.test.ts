import { describe, expect, it } from 'vitest';
import { parseManifest } from './manifest';
import { wallTextureAssets } from './wallTextures';

const text = Object.values(
  import.meta.glob('../../content/painterly-placeholder/manifest.json', {
    eager: true,
    query: '?raw',
    import: 'default',
  }) as Record<string, string>,
)[0];
const { entries, warnings } = parseManifest(text, 'painterly-placeholder/manifest.json');

const ROOMS = ['tavern', 'bedroom', 'smithy', 'temple', 'kitchen', 'storage', 'hall'];
const FUNCTIONS = [
  'table',
  'chair',
  'bed',
  'bar',
  'counter',
  'shelf',
  'barrel',
  'crate',
  'hearth',
  'altar',
  'anvil',
];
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

describe('painterly placeholder battlemap set', () => {
  it('parses cleanly, is normalised to 70 px/cell and licensed CC0', () => {
    expect(warnings).toEqual([]);
    expect(entries.length).toBeGreaterThan(40);
    for (const e of entries) {
      expect(e.pxPerCell).toBe(70);
      expect(e.license).toBe('CC0-1.0');
      expect(e.variants.length).toBeGreaterThan(0);
      for (const b of e.biomes) expect(BIOMES).toContain(b);
    }
  });

  it('covers every room type and function tag', () => {
    const tags = new Set(entries.flatMap((e) => e.tags));
    for (const t of [...ROOMS, ...FUNCTIONS]) expect(tags.has(t), t).toBe(true);
  });

  it('has floors, walls and biome-tagged nature props', () => {
    expect(entries.filter((e) => e.category === 'floor').length).toBeGreaterThanOrEqual(8);
    expect(entries.filter((e) => e.category === 'wall').length).toBeGreaterThanOrEqual(3);
    const nature = entries.filter((e) => e.category === 'nature');
    expect(nature.length).toBeGreaterThanOrEqual(10);
    const biomes = new Set(nature.flatMap((e) => e.biomes));
    for (const b of BIOMES.filter((x) => x !== 'any')) expect(biomes.has(b), b).toBe(true);
  });

  it('offers wall assets as wall-texture styles', () => {
    const styles = wallTextureAssets(entries);
    expect(styles.length).toBeGreaterThanOrEqual(3);
    expect(styles.every((s) => s.category === 'wall')).toBe(true);
  });
});
