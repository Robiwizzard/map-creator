import { t } from '../../i18n';
import { cellCorners, type Point } from '../../editor/grid';
import { parseCellKey } from '../../editor/floor';
import { isCommercialSafe } from '../../assets/browse';
import type { AssetEntry } from '../../assets/manifest';
import { composeCommands } from '../../model/commands';
import type { ObjectAsset } from '../../model/objects';
import { polygonArea } from '../area';
import {
  plainDataCommand,
  plainPreviewLayers,
  registerGenerator,
  type Generator,
  type PlainObject,
} from '../framework';
import { inRegion, insideArea, polysOverlap, rectPoly, type Poly } from '../occupancy';
import type { Rng } from '../rng';

export const BIOMES = [
  'temperate-forest',
  'grassland',
  'hills-mountains',
  'desert',
  'swamp',
  'tundra-snow',
  'jungle',
  'coast-sea',
  'volcanic',
] as const;

export interface ScatterParams {
  biome: string;
  /** 0 to 100: how much of the area the props cover. */
  density: number;
  clearingCount: number;
  /** Clearing diameter in cells. */
  clearingSize: number;
  /** Keep props off cells already painted as path or road floor. */
  keepPathsClear: boolean;
  /** Camp props (tents, campfire, bedrolls: tags tent, campfire, camp, bedroll) placed around the first clearing. 0: none. */
  campProps?: number;
  /** Only use commercial-safe assets (the app also filters the library it passes in). */
  commercialSafeOnly: boolean;
}

export interface Clearing {
  center: Point;
  /** Radius in cells. */
  radius: number;
}

export interface ScatterOutput {
  objects: PlainObject[];
  /** Ground texture fills: each group lands as floor cells (empty cells only). */
  ground: { assetId: string; cells: string[] }[];
  clearings: Clearing[];
  warnings: string[];
}

type ScatterAsset = ObjectAsset &
  Partial<Pick<AssetEntry, 'tags' | 'biomes' | 'category' | 'license' | 'commercialUse'>> & {
    id: string;
  };

type Kind = 'tree' | 'bush' | 'rock';
/** Share of the covered area per kind, among the kinds the biome has assets for. */
const SHARE: Record<Kind, number> = { tree: 0.5, bush: 0.3, rock: 0.2 };
/** Fraction of the area the props cover at 100 % density. */
const MAX_COVER = 0.35;
const PATH_TAGS = ['path', 'road', 'street', 'cobble'];
export const CAMP_TAGS = ['tent', 'campfire', 'camp', 'bedroll'];

function kindOf(a: ScatterAsset): Kind {
  const tags = a.tags ?? [];
  if (tags.includes('tree')) return 'tree';
  if (tags.some((x) => x === 'rock' || x === 'boulder' || x === 'stone')) return 'rock';
  return 'bush';
}

const inBiome = (a: ScatterAsset, biome: string): boolean =>
  (a.biomes ?? []).some((b) => b === biome || b === 'any');

/** Circumscribed polygon of a circle (conservative: it never under-covers the circle). */
export function circlePoly(c: Point, r: number): Poly {
  const n = 24;
  const R = r / Math.cos(Math.PI / n);
  return Array.from({ length: n }, (_, i): Point => {
    const a = (2 * Math.PI * i) / n;
    return [c[0] + Math.cos(a) * R, c[1] + Math.sin(a) * R];
  });
}

function floorArea(area: { polygon: Poly; holes: Poly[] }): number {
  return (
    Math.abs(polygonArea(area.polygon)) -
    area.holes.reduce((s, h) => s + Math.abs(polygonArea(h)), 0)
  );
}

/**
 * Ground textures for the empty cells of the area: mostly one texture of the biome, with
 * patches of the others. Painted cells are skipped. Empty on gridless maps (no cells).
 */
function fillGround(
  cells: string[],
  painted: Set<string>,
  assets: ScatterAsset[],
  biome: string,
  rng: Rng,
): { assetId: string; cells: string[] }[] {
  const grounds = assets.filter(
    (a) => a.category === 'floor' && (a.tags ?? []).includes('ground') && inBiome(a, biome),
  );
  if (grounds.length === 0) return [];
  const [main, ...rest] = rng.shuffle(grounds);
  const groups = new Map<string, string[]>();
  for (const key of cells) {
    if (painted.has(key)) continue;
    const a = rest.length > 0 && rng.chance(0.25) ? rng.pick(rest) : main;
    const g = groups.get(a.id);
    if (g) g.push(key);
    else groups.set(a.id, [key]);
  }
  return [...groups].map(([assetId, cs]) => ({ assetId, cells: cs }));
}

export const outdoorScatterGenerator: Generator<ScatterParams, ScatterOutput> = {
  id: 'outdoor-scatter',
  scope: 'local',
  nameKey: 'generators.scatter.name',
  paramsSchema: [
    {
      key: 'biome',
      labelKey: 'generators.scatter.biome',
      type: 'select',
      options: BIOMES.map((b) => ({ value: b, labelKey: `generators.scatter.biome.${b}` })),
    },
    { key: 'density', labelKey: 'generators.scatter.density', type: 'number', min: 0, max: 100 },
    {
      key: 'clearingCount',
      labelKey: 'generators.scatter.clearingCount',
      type: 'number',
      min: 0,
      max: 20,
    },
    {
      key: 'clearingSize',
      labelKey: 'generators.scatter.clearingSize',
      type: 'number',
      min: 1,
      max: 30,
    },
    { key: 'keepPathsClear', labelKey: 'generators.scatter.keepPathsClear', type: 'boolean' },
    {
      key: 'campProps',
      labelKey: 'generators.scatter.campProps',
      type: 'number',
      min: 0,
      max: 20,
    },
  ],
  defaults: {
    biome: 'temperate-forest',
    density: 50,
    clearingCount: 1,
    clearingSize: 4,
    keepPathsClear: true,
    campProps: 0,
    commercialSafeOnly: false,
  },
  run(ctx) {
    const { area, rng, params, map, library } = ctx;
    if (!area) throw new Error(t('generators.error.noArea'));
    const warnings: string[] = [];
    const assets = [...library.entries()]
      .map(([id, a]): ScatterAsset => ({ ...(a as object), id }) as ScatterAsset)
      .filter((a) => !params.commercialSafeOnly || isCommercialSafe(a as AssetEntry))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const density = Math.min(100, Math.max(0, params.density));

    // Cells already painted (ground fill leaves them alone) and path/road cells (kept clear).
    const level = map.levels.find((l) => l.id === ctx.levelId);
    const painted = new Set<string>();
    const pathPolys: Poly[] = [];
    for (const layer of level?.layers ?? []) {
      if (layer.type !== 'floor' || !layer.cells) continue;
      for (const [k, cell] of Object.entries(layer.cells)) {
        painted.add(k);
        if (!params.keepPathsClear || !('assetId' in cell.fill)) continue;
        const tags = (library.get(cell.fill.assetId) as ScatterAsset | undefined)?.tags ?? [];
        if (tags.some((x) => PATH_TAGS.includes(x)))
          pathPolys.push(cellCorners(parseCellKey(k), map.grid));
      }
    }

    // Clearings: circles with no props.
    const clearings: Clearing[] = [];
    const clearPolys: Poly[] = [];
    const radius = Math.max(0.5, params.clearingSize / 2);
    const wantClearings = Math.max(0, Math.floor(params.clearingCount));
    for (let i = 0; i < wantClearings; i++) {
      for (let attempt = 0; attempt < 60; attempt++) {
        const c: Point = [
          rng.range(area.bbox.minX, area.bbox.maxX),
          rng.range(area.bbox.minY, area.bbox.maxY),
        ];
        if (!inRegion(c, area)) continue;
        if (
          clearings.some(
            (o) => Math.hypot(o.center[0] - c[0], o.center[1] - c[1]) < o.radius + radius,
          )
        )
          continue;
        clearings.push({ center: c, radius });
        clearPolys.push(circlePoly(c, radius));
        break;
      }
    }
    if (clearings.length < wantClearings)
      warnings.push(
        t('generators.scatter.clearingsShort', { placed: clearings.length, wanted: wantClearings }),
      );

    // Camp props: tents and a campfire around the first clearing (or the middle of the area).
    const objects: PlainObject[] = [];
    const placed: { c: Point; r: number }[] = [];
    const wantCamp = Math.max(0, Math.floor(params.campProps ?? 0));
    if (wantCamp > 0) {
      const tagged = assets.filter((a) => (a.tags ?? []).some((x) => CAMP_TAGS.includes(x)));
      const plain = tagged.filter((a) => !(a.tags ?? []).includes('marker-icon'));
      const campPool = plain.length ? plain : tagged;
      if (campPool.length === 0) warnings.push(t('generators.scatter.noCampProps'));
      const mid: Point = [
        (area.bbox.minX + area.bbox.maxX) / 2,
        (area.bbox.minY + area.bbox.maxY) / 2,
      ];
      const hub = clearings[0]?.center ?? mid;
      const reach = Math.max(1.5, clearings[0]?.radius ?? 3);
      const fire = campPool.find((a) => (a.tags ?? []).some((x) => x === 'campfire'));
      for (let i = 0; campPool.length > 0 && i < wantCamp; i++) {
        const asset = i === 0 && fire ? fire : rng.pick(campPool);
        const [fw, fh] = asset.footprint;
        for (let attempt = 0; attempt < 40; attempt++) {
          const ang = rng.range(0, Math.PI * 2);
          const d = i === 0 ? 0 : rng.range(0.4, 1) * reach;
          const c: Point = [hub[0] + Math.cos(ang) * d, hub[1] + Math.sin(ang) * d];
          const rot = i === 0 ? 0 : rng.int(0, 359);
          const poly = rectPoly(c[0], c[1], fw, fh, rot);
          if (!inRegion(c, area) || !insideArea(poly, area)) continue;
          if (ctx.occupancy.overlaps(poly)) continue;
          ctx.occupancy.add(poly);
          placed.push({ c, r: Math.max(fw, fh) / 2 });
          objects.push({ assetId: asset.id, pos: c, rotation: rot });
          break;
        }
      }
    }

    // Props: large first (trees), then bushes and rocks. Poisson-disc spacing scaled by footprint.
    const pool = assets.filter((a) => a.category === 'nature' && inBiome(a, params.biome));
    const byKind: Record<Kind, ScatterAsset[]> = { tree: [], bush: [], rock: [] };
    for (const a of pool) byKind[kindOf(a)].push(a);
    const kinds = (['tree', 'bush', 'rock'] as Kind[]).filter((k) => byKind[k].length > 0);
    if (kinds.length === 0) warnings.push(t('generators.scatter.noProps', { biome: params.biome }));
    const shareTotal = kinds.reduce((s, k) => s + SHARE[k], 0);
    const cover = (density / 100) * MAX_COVER * floorArea(area);
    const spacing = 1.2 - 0.5 * (density / 100);
    for (const kind of kinds) {
      const list = byKind[kind];
      const meanArea = list.reduce((s, a) => s + a.footprint[0] * a.footprint[1], 0) / list.length;
      const want = Math.round(((SHARE[kind] / shareTotal) * cover) / meanArea);
      let got = 0;
      for (let attempt = 0; got < want && attempt < want * 30 + 30; attempt++) {
        const asset = rng.pick(list);
        const [fw, fh] = asset.footprint;
        const c: Point = [
          rng.range(area.bbox.minX, area.bbox.maxX),
          rng.range(area.bbox.minY, area.bbox.maxY),
        ];
        if (!inRegion(c, area)) continue;
        const rot = kind === 'tree' ? 0 : rng.int(0, 359);
        const r = Math.max(fw, fh) / 2;
        if (placed.some((p) => Math.hypot(p.c[0] - c[0], p.c[1] - c[1]) < (p.r + r) * spacing))
          continue;
        const poly = rectPoly(c[0], c[1], fw, fh, rot);
        if (!insideArea(poly, area)) continue;
        if (clearPolys.some((z) => polysOverlap(poly, z))) continue;
        if (pathPolys.some((z) => polysOverlap(poly, z))) continue;
        if (ctx.occupancy.overlaps(poly)) continue;
        ctx.occupancy.add(poly);
        placed.push({ c, r });
        const variant = rng.int(0, asset.variants.length);
        objects.push({ assetId: asset.id, pos: c, rotation: rot, ...(variant ? { variant } : {}) });
        got++;
      }
    }

    // Ground textures only exist where there are grid cells.
    const ground = fillGround(area.cells, painted, assets, params.biome, rng);
    if (map.grid.type === 'none') warnings.push(t('generators.scatter.noGround'));
    else if (ground.length === 0)
      warnings.push(t('generators.scatter.noGroundAssets', { biome: params.biome }));
    if (warnings.length) console.warn(warnings.join(' '));
    return { objects, ground, clearings, warnings };
  },
  toCommand(out, target) {
    const floors = out.ground.length ? out.ground : [null];
    const cmds = floors.map((g, i) =>
      plainDataCommand(target, {
        ...(i === 0 ? { objects: out.objects } : {}),
        ...(g ? { floor: { cells: g.cells, fill: { assetId: g.assetId } } } : {}),
      }),
    );
    return composeCommands(t('generators.history.accept'), cmds);
  },
  preview(out, target) {
    const layers = plainPreviewLayers(target.doc, { objects: out.objects });
    out.ground.forEach((g, i) => {
      const floor = { cells: g.cells, fill: { assetId: g.assetId } };
      for (const l of plainPreviewLayers(target.doc, { floor }))
        layers.push({ ...l, id: `${l.id}-${i}` });
    });
    return layers;
  },
};

registerGenerator(outdoorScatterGenerator);
