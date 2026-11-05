import { t } from '../../i18n';
import { cellCenter, type Point } from '../../editor/grid';
import { parseCellKey } from '../../editor/floor';
import { isCommercialSafe } from '../../assets/browse';
import type { AssetEntry } from '../../assets/manifest';
import { composeCommands, type Command } from '../../model/commands';
import type { ObjectAsset } from '../../model/objects';
import type { FloorFill, Marker } from '../../model/types';
import { rectArea } from '../area';
import {
  plainDataCommand,
  plainPreviewLayers,
  registerGenerator,
  type Generator,
  type GeneratorTarget,
  type PlainObject,
  type PlainWall,
} from '../framework';
import { pointInPoly, polysOverlap, rectPoly, type Poly } from '../occupancy';
import { BIOMES, outdoorScatterGenerator } from '../battlemap/outdoorScatter';

export const VILLAGE_BUILDING_TYPES = ['house', 'tavern-inn', 'smithy', 'shop', 'temple'] as const;
export type VillageBuildingType = (typeof VILLAGE_BUILDING_TYPES)[number];

export interface VillageParams {
  /** Number of houses, 4 to 20. */
  size: number;
  biome: string;
  /** Filters roof assets by their `cultures` tags (falls back to `generic`, then to all). */
  culture: string;
  river: boolean;
  crossroads: boolean;
  /** Map size in cells. */
  widthCells: number;
  heightCells: number;
  /** Only use commercial-safe assets (the app also filters the library it passes in). */
  commercialSafeOnly: boolean;
}

export interface VillageHouse {
  type: VillageBuildingType;
  /** Building outline in grid-cell units. */
  footprint: Poly;
  /** The plot the house stands on. It touches the path network. */
  plot: Poly;
  center: Point;
}

export interface VillageFloor {
  cells: string[];
  fill: FloorFill;
}

export interface VillageMarker {
  pos: Point;
  label: string;
  lazy: { generator: 'building'; type: string; footprint: [number, number][] };
}

export interface VillageOutput {
  /** Street and door-path polygons (grid independent). */
  paths: Poly[];
  /** Street polygons only (first is the main street); a subset of `paths`. */
  streets: Poly[];
  plots: Poly[];
  houses: VillageHouse[];
  fields: Poly[];
  /** River pieces (convex quads); empty without a river. */
  river: Poly[];
  objects: PlainObject[];
  /** Footprint outlines for houses when the library has no roof asset. */
  walls: PlainWall[];
  /** Path, river, field and ground floor fills (empty on gridless maps). */
  floors: VillageFloor[];
  markers: VillageMarker[];
  warnings: string[];
}

type VAsset = ObjectAsset &
  Partial<
    Pick<AssetEntry, 'tags' | 'biomes' | 'category' | 'cultures' | 'license' | 'commercialUse'>
  > & {
    id: string;
  };

const HALF = 1; // half street width
const GAP = 1; // path-to-house distance (holds the door path)
const YARD = 1; // side yard of a plot
const BACK = 1.5; // back yard of a plot
const FALLBACK_ROOF: Point = [4, 3];
const COLORS = { path: '#a58a63', river: '#4f7fa8', field: '#b09a4a' };

const round3 = (v: number) => Math.round(v * 1000) / 1000;
const box = (x0: number, y0: number, x1: number, y1: number): Poly =>
  rectPoly((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0);
const bounds = (p: Poly) => ({
  x0: Math.min(...p.map((q) => q[0])),
  x1: Math.max(...p.map((q) => q[0])),
  y0: Math.min(...p.map((q) => q[1])),
  y1: Math.max(...p.map((q) => q[1])),
});

interface Street {
  axis: 'h' | 'v';
  /** Centre line coordinate across the street. */
  c: number;
  a: number;
  b: number;
  poly: Poly;
}
const street = (axis: 'h' | 'v', c: number, a: number, b: number): Street => ({
  axis,
  c,
  a,
  b,
  poly: axis === 'h' ? box(a, c - HALF, b, c + HALF) : box(c - HALF, a, c + HALF, b),
});

interface Item {
  kind: 'house' | 'well';
  type: VillageBuildingType;
  asset?: VAsset;
  scale: number;
  /** Size along the street and across it. */
  along: number;
  depth: number;
}

/** Types by village size: mostly houses, with the larger buildings as the village grows. */
function typeList(n: number): VillageBuildingType[] {
  const list: VillageBuildingType[] = [];
  if (n >= 6) list.push('smithy');
  if (n >= 8) list.push('tavern-inn');
  if (n >= 10) list.push('shop');
  if (n >= 12) list.push('temple');
  if (n >= 16) list.push('shop');
  if (n >= 18) list.push('tavern-inn');
  while (list.length < n) list.push('house');
  return list;
}

const SCALE: Record<VillageBuildingType, [number, number]> = {
  house: [0.85, 1.1],
  shop: [1, 1.2],
  smithy: [1, 1.2],
  'tavern-inn': [1.4, 1.6],
  temple: [1.5, 1.7],
};

const ROOF_TAG: Partial<Record<VillageBuildingType, string>> = {
  'tavern-inn': 'tavern',
  temple: 'temple',
  smithy: 'smithy',
  shop: 'shop',
};

function cultureFilter(list: VAsset[], culture: string): VAsset[] {
  const exact = list.filter((a) => (a.cultures ?? []).includes(culture));
  if (exact.length) return exact;
  const generic = list.filter(
    (a) =>
      !(a.cultures ?? []).length || (a.cultures ?? []).some((c) => c === 'generic' || c === 'any'),
  );
  return generic.length ? generic : list;
}

const inBiome = (a: VAsset, biome: string) =>
  (a.biomes ?? []).some((b) => b === biome || b === 'any');

export const villageLayoutGenerator: Generator<VillageParams, VillageOutput> = {
  id: 'village-layout',
  nameKey: 'generators.village.name',
  paramsSchema: [
    { key: 'size', labelKey: 'generators.village.size', type: 'number', min: 4, max: 20, step: 1 },
    {
      key: 'biome',
      labelKey: 'generators.scatter.biome',
      type: 'select',
      options: BIOMES.map((b) => ({ value: b, labelKey: `generators.scatter.biome.${b}` })),
    },
    { key: 'culture', labelKey: 'generators.village.culture', type: 'text' },
    { key: 'river', labelKey: 'generators.village.river', type: 'boolean' },
    { key: 'crossroads', labelKey: 'generators.village.crossroads', type: 'boolean' },
    { key: 'widthCells', labelKey: 'generators.village.width', type: 'number', min: 30, max: 150 },
    {
      key: 'heightCells',
      labelKey: 'generators.village.height',
      type: 'number',
      min: 24,
      max: 150,
    },
  ],
  defaults: {
    size: 10,
    biome: 'temperate-forest',
    culture: 'generic',
    river: false,
    crossroads: true,
    widthCells: 60,
    heightCells: 40,
    commercialSafeOnly: false,
  },
  run(ctx) {
    const { rng, params, map, library, occupancy } = ctx;
    const warnings: string[] = [];
    const W = Math.max(30, Math.round(params.widthCells));
    const H = Math.max(24, Math.round(params.heightCells));
    const n = Math.min(20, Math.max(4, Math.round(params.size)));
    const gridded = map.grid.type !== 'none';
    const all = [...library.entries()]
      .map(([id, a]): VAsset => ({ ...(a as object), id }) as VAsset)
      .filter((a) => !params.commercialSafeOnly || isCommercialSafe(a as AssetEntry))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const withTag = (tag: string, category?: string): VAsset[] => {
      const list = all.filter(
        (a) => (a.tags ?? []).includes(tag) && (!category || a.category === category),
      );
      const here = list.filter((a) => inBiome(a, params.biome));
      return here.length ? here : list;
    };
    const roofs = cultureFilter(withTag('roof'), params.culture);
    const wells = withTag('well');
    const fences = withTag('fence');
    const pathAssets = ['path', 'road', 'street', 'cobble']
      .map((tag) => withTag(tag, 'floor'))
      .find((l) => l.length);
    const fieldAssets = withTag('field', 'floor');
    const waterAssets = withTag('water', 'floor');
    if (!roofs.length) warnings.push(t('generators.village.noRoofs'));
    if (!wells.length) warnings.push(t('generators.village.noWell'));
    if (!fences.length) warnings.push(t('generators.village.noFence'));
    if (!gridded) warnings.push(t('generators.village.noGrid'));

    // ---- river and usable region ----
    const margin = 2;
    const riverPolys: Poly[] = [];
    let top = margin;
    if (params.river) {
      const y = (x: number) => 2.8 + 0.5 * Math.sin(x / 5);
      for (let x = 0; x < W; x += 3) {
        const x1 = Math.min(W, x + 3);
        riverPolys.push([
          [x, y(x) - 1.5],
          [x1, y(x1) - 1.5],
          [x1, y(x1) + 1.5],
          [x, y(x) + 1.5],
        ]);
      }
      top = 5;
    }
    const inBounds = (p: Poly) => {
      const b = bounds(p);
      return b.x0 >= 1 && b.x1 <= W - 1 && b.y0 >= top && b.y1 <= H - 1;
    };

    // ---- items to place (houses plus wells) ----
    const queue: Item[] = typeList(n).map((type): Item => {
      const tag = ROOF_TAG[type];
      const tagged = tag ? roofs.filter((a) => (a.tags ?? []).includes(tag)) : [];
      const asset = roofs.length ? rng.pick(tagged.length ? tagged : roofs) : undefined;
      const fp = asset?.footprint ?? FALLBACK_ROOF;
      const scale = round3(rng.range(...SCALE[type]));
      return { kind: 'house', type, asset, scale, along: fp[0] * scale, depth: fp[1] * scale };
    });
    rng.shuffle(queue).forEach((it, i) => (queue[i] = it));
    const wellCount = wells.length ? (n >= 12 ? 2 : 1) : 0;
    for (let i = 0; i < wellCount; i++) {
      const asset = rng.pick(wells);
      queue.splice(rng.int(0, Math.min(3, queue.length)), 0, {
        kind: 'well',
        type: 'house',
        asset,
        scale: 1,
        along: asset.footprint[0],
        depth: asset.footprint[1],
      });
    }
    const plotAlong = (it: Item) => it.along + (it.kind === 'house' ? 2 * YARD : 2);
    const plotDepth = (it: Item) =>
      it.kind === 'house' ? GAP + it.depth + BACK : 1 + it.depth + 0.5 + 0.5;
    const meanPlot = queue.reduce((s, it) => s + plotAlong(it), 0) / queue.length;

    // ---- street network ----
    const usable = H - top;
    const mainC = Math.round(top + usable / 2 + rng.range(-1, 1));
    const streets: Street[] = [street('h', mainC, 0, W)];
    const crossX = Math.round(W / 2 + rng.range(-W / 8, W / 8));
    if (params.crossroads) streets.push(street('v', crossX, top, H));
    const capacity = () =>
      streets.reduce((s, st) => s + 2 * Math.floor((st.b - st.a - 2) / meanPlot) * 0.7, 0);
    const plots: Poly[] = [];
    const tryAddSpur = (): Street | null => {
      const verticals = streets.filter((s) => s.axis === 'v');
      const xs = rng
        .shuffle(Array.from({ length: Math.max(0, W - 14) }, (_, i) => i + 7))
        .filter((x) => verticals.every((v) => Math.abs(v.c - x) >= 16));
      for (const x of xs) {
        const up = rng.chance(0.5);
        for (const dir of [up, !up]) {
          const s = dir ? street('v', x, top, mainC) : street('v', x, mainC, H);
          if (s.b - s.a < 8) continue;
          if (plots.some((p) => polysOverlap(s.poly, p))) continue;
          streets.push(s);
          return s;
        }
      }
      return null;
    };
    while (capacity() < queue.length * 1.2 && tryAddSpur());

    // ---- place plots along the streets ----
    interface Side {
      st: Street;
      side: 1 | -1;
      cursor: number;
      done: boolean;
    }
    const sideOf = (st: Street): Side[] => [
      { st, side: -1, cursor: st.a + 1, done: false },
      { st, side: 1, cursor: st.a + 1, done: false },
    ];
    let sides = rng.shuffle(streets.flatMap(sideOf));
    const pathPolys = (): Poly[] => streets.map((s) => s.poly);
    const walkways: Poly[] = [];
    const houses: VillageHouse[] = [];
    const objects: PlainObject[] = [];
    const walls: PlainWall[] = [];
    const markers: VillageMarker[] = [];
    const placedPlots: { poly: Poly; st: Street; side: 1 | -1; along0: number; item: Item }[] = [];
    const wellPolys: Poly[] = [];

    const plotPoly = (st: Street, side: 1 | -1, pos: number, pa: number, pd: number): Poly => {
      const c0 = st.c + side * HALF;
      const c1 = st.c + side * (HALF + pd);
      const [lo, hi] = c0 < c1 ? [c0, c1] : [c1, c0];
      return st.axis === 'h' ? box(pos, lo, pos + pa, hi) : box(lo, pos, hi, pos + pa);
    };
    const world = (st: Street, along: number, cross: number): Point =>
      st.axis === 'h' ? [along, cross] : [cross, along];

    const place = (s: Side, item: Item): boolean => {
      const pa = plotAlong(item);
      const pd = plotDepth(item);
      for (let pos = s.cursor; pos + pa <= s.st.b - 1 + 1e-9; pos += 0.5) {
        const plot = plotPoly(s.st, s.side, pos, pa, pd);
        if (!inBounds(plot)) continue;
        if (pathPolys().some((p) => polysOverlap(plot, p))) continue;
        if (placedPlots.some((p) => polysOverlap(plot, p.poly))) continue;
        if (riverPolys.some((p) => polysOverlap(plot, p))) continue;
        if (occupancy.overlaps(plot)) continue;
        placedPlots.push({ poly: plot, st: s.st, side: s.side, along0: pos, item });
        s.cursor = pos + pa + (rng.chance(0.3) ? rng.int(1, 2) : 0);
        const alongC = pos + pa / 2;
        const rotation = s.st.axis === 'h' ? 0 : 90;
        if (item.kind === 'well') {
          const centre = world(s.st, alongC, s.st.c + s.side * (HALF + 0.5 + item.depth / 2));
          objects.push({ assetId: item.asset!.id, pos: centre, rotation });
          wellPolys.push(rectPoly(centre[0], centre[1], item.along, item.depth, rotation));
          return true;
        }
        const crossC = s.st.c + s.side * (HALF + GAP + item.depth / 2);
        const center = world(s.st, alongC, crossC);
        const footprint = rectPoly(center[0], center[1], item.along, item.depth, rotation).map(
          (p): Point => [round3(p[0]), round3(p[1])],
        );
        const door = s.st.c + s.side * (HALF + GAP / 2);
        const dc = world(s.st, alongC, door);
        walkways.push(
          rectPoly(dc[0], dc[1], 1.5, GAP, s.st.axis === 'h' ? 0 : 90).map((p): Point => [
            round3(p[0]),
            round3(p[1]),
          ]),
        );
        houses.push({ type: item.type, footprint, plot, center });
        const lazy = { generator: 'building' as const, type: item.type, footprint };
        markers.push({ pos: center, label: item.type, lazy });
        if (item.asset) {
          const building = { type: item.type, footprint };
          objects.push({
            assetId: item.asset.id,
            pos: center,
            rotation,
            scale: item.scale,
            ...(item.asset.variants.length && rng.chance(0.5)
              ? { variant: rng.int(1, item.asset.variants.length) }
              : {}),
            building,
          });
        } else walls.push({ key: `house-${houses.length}`, points: footprint, closed: true });
        return true;
      }
      return false;
    };

    for (;;) {
      let progress = false;
      for (const s of sides) {
        if (s.done || !queue.length) continue;
        if (place(s, queue[0])) {
          queue.shift();
          progress = true;
        } else s.done = true;
      }
      if (!queue.length) break;
      if (!progress && sides.every((s) => s.done)) {
        const spur = tryAddSpur();
        if (!spur) break;
        sides = sideOf(spur);
      }
    }
    const unplaced = queue.filter((i) => i.kind === 'house').length;
    if (unplaced)
      warnings.push(t('generators.village.noRoom', { placed: houses.length, wanted: n }));
    if (wells.length && !wellPolys.length) warnings.push(t('generators.village.noWellRoom'));

    // ---- fences around some plots (three sides: the front stays open) ----
    if (fences.length) {
      for (const p of placedPlots) {
        if (p.item.kind !== 'house' || !rng.chance(0.4)) continue;
        const fence = rng.pick(fences);
        const [fw, fh] = fence.footprint;
        const b = bounds(p.poly);
        const i = 0.2;
        const horizontal = p.st.axis === 'h';
        // Edges as [from, to] in world space; the front (street side) is left open.
        const x0 = b.x0 + i;
        const x1 = b.x1 - i;
        const y0 = b.y0 + i;
        const y1 = b.y1 - i;
        const back = p.side === 1;
        const edges: [Point, Point][] = horizontal
          ? [
              [
                [x0, y0],
                [x0, y1],
              ],
              [
                [x1, y0],
                [x1, y1],
              ],
              back
                ? [
                    [x0, y1],
                    [x1, y1],
                  ]
                : [
                    [x0, y0],
                    [x1, y0],
                  ],
            ]
          : [
              [
                [x0, y0],
                [x1, y0],
              ],
              [
                [x0, y1],
                [x1, y1],
              ],
              back
                ? [
                    [x1, y0],
                    [x1, y1],
                  ]
                : [
                    [x0, y0],
                    [x0, y1],
                  ],
            ];
        for (const [a, e] of edges) {
          const len = Math.hypot(e[0] - a[0], e[1] - a[1]);
          const count = Math.max(1, Math.round(len / fw));
          const rot = a[0] === e[0] ? 90 : 0;
          for (let k = 0; k < count; k++) {
            const f = (k + 0.5) / count;
            const pos: Point = [a[0] + (e[0] - a[0]) * f, a[1] + (e[1] - a[1]) * f];
            objects.push({
              assetId: fence.id,
              pos: [round3(pos[0]), round3(pos[1])],
              rotation: rot,
            });
            occupancy.add(rectPoly(pos[0], pos[1], fw, fh, rot));
          }
        }
      }
    }

    // ---- reserve what is placed, then fields on the outskirts ----
    const plotPolys = placedPlots.map((p) => p.poly);
    const paths = [...pathPolys(), ...walkways];
    for (const p of [...plotPolys, ...pathPolys(), ...riverPolys, ...wellPolys]) occupancy.add(p);
    const fields: Poly[] = [];
    if (houses.length) {
      const cx = houses.reduce((s, h) => s + h.center[0], 0) / houses.length;
      const cy = houses.reduce((s, h) => s + h.center[1], 0) / houses.length;
      const wantFields = Math.min(4, Math.max(1, Math.round(n / 5)));
      const cands: { poly: Poly; d: number }[] = [];
      for (let i = 0; i < 120; i++) {
        const w = rng.int(7, 11);
        const h = rng.int(5, 8);
        const x = rng.int(1, Math.max(1, W - 1 - w));
        const y = rng.int(top, Math.max(top, H - 1 - h));
        const poly = box(x, y, x + w, y + h);
        if (!inBounds(poly) || occupancy.overlaps(poly)) continue;
        cands.push({ poly, d: Math.hypot(x + w / 2 - cx, y + h / 2 - cy) });
      }
      cands.sort((a, b) => b.d - a.d);
      for (const c of cands) {
        if (fields.length >= wantFields) break;
        if (occupancy.overlaps(c.poly)) continue;
        occupancy.add(c.poly);
        fields.push(c.poly);
      }
      if (!fields.length) warnings.push(t('generators.village.noFieldRoom'));
    }

    // ---- floor cells (grid maps only) ----
    const area = rectArea([0, 0], [W, H], map.grid);
    const floors: VillageFloor[] = [];
    const taken = new Set<string>();
    const cellsIn = (polys: Poly[]): string[] => {
      const out: string[] = [];
      for (const k of area.cells) {
        if (taken.has(k)) continue;
        const c = cellCenter(parseCellKey(k), map.grid);
        if (polys.some((p) => pointInPoly(c, p))) out.push(k);
      }
      for (const k of out) taken.add(k);
      return out;
    };
    const addFloor = (polys: Poly[], assets: VAsset[] | undefined, color: string, key: string) => {
      if (!gridded || !polys.length) return;
      const asset = assets?.length ? rng.pick(assets) : undefined;
      if (!asset) warnings.push(t('generators.village.noFloorAsset', { what: t(key) }));
      const cells = cellsIn(polys);
      if (cells.length) floors.push({ cells, fill: asset ? { assetId: asset.id } : { color } });
    };
    addFloor(paths, pathAssets, COLORS.path, 'generators.village.path');
    addFloor(riverPolys, waterAssets, COLORS.river, 'generators.village.riverName');
    addFloor(fields, fieldAssets, COLORS.field, 'generators.village.field');

    // ---- the rest: outdoor scatter over the whole map (ticket 31) ----
    const scatter = outdoorScatterGenerator.run({
      ...ctx,
      rng: rng.fork('scatter'),
      area,
      params: {
        ...outdoorScatterGenerator.defaults,
        biome: params.biome,
        density: 35,
        clearingCount: 0,
        keepPathsClear: false,
        commercialSafeOnly: params.commercialSafeOnly,
      },
    });
    objects.push(...scatter.objects);
    for (const g of scatter.ground) {
      const cells = g.cells.filter((k) => !taken.has(k));
      if (cells.length) floors.push({ cells, fill: { assetId: g.assetId } });
    }
    for (const w of scatter.warnings)
      if (!(gridded === false && w === t('generators.scatter.noGround'))) warnings.push(w);
    if (warnings.length) console.warn(warnings.join(' '));

    return {
      paths,
      streets: pathPolys(),
      plots: plotPolys,
      houses,
      fields,
      river: riverPolys,
      objects,
      walls,
      floors,
      markers,
      warnings,
    };
  },
  toCommand(out, target) {
    const cmds: Command[] = [
      plainDataCommand(target, { objects: out.objects, walls: out.walls }),
      markersCommand(out, target),
      ...out.floors.map((f) =>
        plainDataCommand(target, { floor: { cells: f.cells, fill: f.fill } }),
      ),
    ];
    return composeCommands(t('generators.history.accept'), cmds);
  },
  preview(out, target) {
    const layers = plainPreviewLayers(target.doc, { objects: out.objects, walls: out.walls });
    out.floors.forEach((f, i) => {
      for (const l of plainPreviewLayers(target.doc, { floor: { cells: f.cells, fill: f.fill } }))
        layers.push({ ...l, id: `${l.id}-${i}` });
    });
    return layers;
  },
};

/** Adds the lazy building markers (player-visible, no target). Ids are made on the first run. */
function markersCommand(out: VillageOutput, target: GeneratorTarget): Command {
  const { session, doc, levelId } = target;
  let made: Marker[] | undefined;
  return {
    label: t('generators.history.accept'),
    do: () => {
      if (!made) {
        const used = new Set(doc.markers.map((m) => m.id));
        made = out.markers.map((m): Marker => {
          let id: string;
          do id = `marker-${Math.random().toString(36).slice(2, 9)}`;
          while (used.has(id));
          used.add(id);
          return {
            id,
            pos: [m.pos[0], m.pos[1]],
            levelId,
            label: m.label,
            target: null,
            note: null,
            visibility: 'player',
            lazy: m.lazy,
          };
        });
      }
      doc.markers = [...doc.markers, ...made];
      session.markDirty(doc.id);
    },
    undo: () => {
      if (!made) return;
      const ids = new Set(made.map((m) => m.id));
      doc.markers = doc.markers.filter((m) => !ids.has(m.id));
      session.markDirty(doc.id);
    },
  };
}

registerGenerator(villageLayoutGenerator);
