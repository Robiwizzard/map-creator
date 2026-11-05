import { t } from '../i18n';
import type { Point } from '../editor/grid';
import { composeCommands, type Command } from '../model/commands';
import { placementLayerType, type ObjectAsset } from '../model/objects';
import type { ProjectSession } from '../model/projectIO';
import type {
  FloorFill,
  Layer,
  LayerType,
  Level,
  AreaRun,
  BuildingMeta,
  MapDoc,
  MapObject,
  Opening,
  OpeningKind,
  Visibility,
  Wall,
} from '../model/types';
import type { Area } from './area';
import { buildOccupancy, type Occupancy } from './occupancy';
import { createRng, newSeed, type Rng } from './rng';

/** One parameter control, rendered by the generator panel. Labels are i18n keys. */
export type ParamField =
  | { key: string; labelKey: string; type: 'number'; min?: number; max?: number; step?: number }
  | { key: string; labelKey: string; type: 'boolean' }
  | { key: string; labelKey: string; type: 'text' }
  | {
      key: string;
      labelKey: string;
      type: 'select';
      options: { value: string; labelKey: string }[];
    };

export type ParamsSchema = ParamField[];

export type AssetLookup = ReadonlyMap<string, ObjectAsset>;

export interface GeneratorContext<P> {
  rng: Rng;
  params: P;
  map: MapDoc;
  library: AssetLookup;
  /** Level the output goes to. */
  levelId: string;
  /** What is already on the level, as geometry (grid independent). */
  occupancy: Occupancy;
  /** Local generators: the selected room or area (geometry in grid-cell units). */
  area?: Area;
}

export interface GeneratorTarget {
  session: ProjectSession;
  doc: MapDoc;
  levelId: string;
}

export interface Generator<P, Out> {
  id: string;
  /**
   * `map` (default): seed and params are recorded on the map. `local`: the generator works on
   * an area, so they are recorded as an entry of the map's `areaRuns` instead.
   */
  scope?: 'map' | 'local';
  /** i18n key of the generator's name. */
  nameKey: string;
  paramsSchema: ParamsSchema;
  defaults: P;
  /** Pure: must not touch the map. Same seed and params give the same output. */
  run(ctx: GeneratorContext<P>): Out;
  /** The single undoable command that writes `out` as plain data. */
  toCommand(out: Out, target: GeneratorTarget): Command;
  /** Temporary layers drawn as the preview overlay. Never written to the map. */
  preview?(out: Out, target: GeneratorTarget): Layer[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyGenerator = Generator<any, any>;

const registry = new Map<string, AnyGenerator>();
export function registerGenerator(gen: AnyGenerator): void {
  registry.set(gen.id, gen);
}
export function unregisterGenerator(id: string): void {
  registry.delete(id);
}
export function listGenerators(): AnyGenerator[] {
  return [...registry.values()];
}

/** Plain data a generator may produce. Everything lands as ordinary, editable map items. */
export interface PlainObject {
  assetId: string;
  pos: Point;
  rotation?: number;
  scale?: number;
  flip?: { x: boolean; y: boolean };
  variant?: number;
  visibility?: Visibility;
  /** Target layer id; default is the level's base objects/symbols layer. */
  layerId?: string;
  building?: BuildingMeta;
}
export interface PlainWall {
  /** Local key that openings refer to. */
  key: string;
  points: Point[];
  closed: boolean;
  thickness?: number;
  visibility?: Visibility;
  layerId?: string;
}
export interface PlainOpening {
  wallKey: string;
  segment: number;
  t: number;
  width: number;
  kind: OpeningKind;
  visibility?: Visibility;
}
export interface PlainOutput {
  objects?: PlainObject[];
  walls?: PlainWall[];
  openings?: PlainOpening[];
  floor?: { cells: string[]; fill: FloorFill; layerId?: string };
  lights?: { pos: Point; radius: number; color: string; intensity: number; layerId?: string }[];
}

const DEFAULT_WALL_THICKNESS = 0.15;

/** Ids of temporary preview layers start with this. They are never selectable. */
export const PREVIEW_LAYER_PREFIX = 'preview-';
export const isPreviewLayer = (l: Pick<Layer, 'id'>): boolean =>
  l.id.startsWith(PREVIEW_LAYER_PREFIX);

function uid(prefix: string, taken: Set<string>): string {
  let id: string;
  do id = `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
  while (taken.has(id));
  taken.add(id);
  return id;
}

interface Built {
  objects: Map<string, MapObject[]>;
  walls: Map<string, Wall[]>;
  openings: Map<string, Opening[]>;
  cells: Map<string, Record<string, { fill: FloorFill }>>;
  lights: Map<string, NonNullable<Layer['lights']>>;
}

/** Layer types an explicit `layerId` may name, per kind of output (as the matching commands allow). */
const ALLOWED_LAYERS: Partial<Record<LayerType, LayerType[]>> = {
  objects: ['objects', 'symbols', 'custom'],
  symbols: ['objects', 'symbols', 'custom'],
  walls: ['walls', 'custom'],
  floor: ['floor'],
  lights: ['lights', 'custom'],
};

function layerFor(level: Level, explicit: string | undefined, type: LayerType): Layer {
  if (explicit) {
    const l = level.layers.find((x) => x.id === explicit);
    if (!l) throw new Error(t('layers.error.missing'));
    if (!(ALLOWED_LAYERS[type] ?? [type]).includes(l.type))
      throw new Error(t('generators.error.layerType'));
    return l;
  }
  const l = level.layers.find((x) => x.base && x.type === type);
  if (!l) throw new Error(t('layers.error.missing'));
  return l;
}

function push<V>(m: Map<string, V[]>, key: string, v: V) {
  const list = m.get(key);
  if (list) list.push(v);
  else m.set(key, [v]);
}

function buildPlain(doc: MapDoc, level: Level, out: PlainOutput): Built {
  const taken = new Set(
    doc.levels.flatMap((lv) =>
      lv.layers.flatMap((l) => [
        ...(l.objects ?? []).map((o) => o.id),
        ...(l.walls ?? []).map((w) => w.id),
        ...(l.openings ?? []).map((o) => o.id),
        ...(l.lights ?? []).map((o) => o.id),
      ]),
    ),
  );
  const b: Built = {
    objects: new Map(),
    walls: new Map(),
    openings: new Map(),
    cells: new Map(),
    lights: new Map(),
  };
  const objType = placementLayerType('object', doc.kind);
  for (const o of out.objects ?? []) {
    const layer = layerFor(level, o.layerId, objType);
    push(b.objects, layer.id, {
      id: uid('obj', taken),
      assetId: o.assetId,
      pos: [o.pos[0], o.pos[1]],
      rotation: o.rotation ?? 0,
      scale: o.scale ?? 1,
      flip: o.flip ?? { x: false, y: false },
      ...(o.variant ? { variant: o.variant } : {}),
      visibility: o.visibility ?? 'player',
      layerId: layer.id,
      ...(o.building ? { building: o.building } : {}),
    });
  }
  const wallIds = new Map<string, { id: string; layerId: string }>();
  for (const w of out.walls ?? []) {
    const layer = layerFor(level, w.layerId, 'walls');
    const id = uid('wall', taken);
    wallIds.set(w.key, { id, layerId: layer.id });
    push(b.walls, layer.id, {
      id,
      points: w.points.map((p) => [p[0], p[1]] as [number, number]),
      closed: w.closed,
      thickness: w.thickness ?? DEFAULT_WALL_THICKNESS,
      style: 'solid',
      visibility: w.visibility ?? 'player',
    });
  }
  for (const o of out.openings ?? []) {
    const wall = wallIds.get(o.wallKey);
    if (!wall) throw new Error(t('layers.error.missing'));
    push(b.openings, wall.layerId, {
      id: uid('opening', taken),
      wallId: wall.id,
      segment: o.segment,
      t: o.t,
      width: o.width,
      kind: o.kind,
      visibility: o.visibility ?? 'player',
    });
  }
  if (out.floor) {
    const layer = layerFor(level, out.floor.layerId, 'floor');
    const cells: Record<string, { fill: FloorFill }> = {};
    for (const k of out.floor.cells) cells[k] = { fill: { ...out.floor.fill } };
    b.cells.set(layer.id, cells);
  }
  for (const l of out.lights ?? []) {
    const layer = layerFor(level, l.layerId, 'lights');
    push(b.lights, layer.id, {
      id: uid('light', taken),
      pos: [l.pos[0], l.pos[1]],
      radius: l.radius,
      color: l.color,
      intensity: l.intensity,
      visibility: 'player',
    });
  }
  return b;
}

type Slot = 'objects' | 'walls' | 'openings' | 'lights' | 'cells';

/**
 * One command that adds plain data to a level. Item ids are made on the first run and reused on
 * redo. Each layer is rewritten once, from the layer found at run time, so it composes safely
 * with other commands. Undo puts back exactly what each touched layer held before.
 */
export function plainDataCommand(target: GeneratorTarget, out: PlainOutput): Command {
  const { session, doc, levelId } = target;
  let built: Built | undefined;
  let before: Map<string, Pick<Layer, Slot>> | undefined;
  const find = () => {
    const level = doc.levels.find((l) => l.id === levelId);
    if (!level) throw new Error(t('levels.error.missing'));
    return level;
  };
  return {
    label: t('generators.history.accept'),
    do: () => {
      const level = find();
      built ??= buildPlain(doc, level, out);
      const b = built;
      const touched = new Set<string>([
        ...b.objects.keys(),
        ...b.walls.keys(),
        ...b.openings.keys(),
        ...b.lights.keys(),
        ...b.cells.keys(),
      ]);
      const saved = new Map<string, Pick<Layer, Slot>>();
      level.layers = level.layers.map((l) => {
        if (!touched.has(l.id)) return l;
        saved.set(l.id, {
          objects: l.objects,
          walls: l.walls,
          openings: l.openings,
          lights: l.lights,
          cells: l.cells,
        });
        const next: Layer = { ...l };
        const o = b.objects.get(l.id);
        if (o) next.objects = [...(l.objects ?? []), ...o];
        const w = b.walls.get(l.id);
        if (w) next.walls = [...(l.walls ?? []), ...w];
        const op = b.openings.get(l.id);
        if (op) next.openings = [...(l.openings ?? []), ...op];
        const li = b.lights.get(l.id);
        if (li) next.lights = [...(l.lights ?? []), ...li];
        const c = b.cells.get(l.id);
        // Generators only fill empty cells: painted cells stay as they are.
        if (c) next.cells = { ...c, ...(l.cells ?? {}) };
        return next;
      });
      before = saved;
      session.markDirty(doc.id);
    },
    undo: () => {
      const level = find();
      const prev = before;
      if (!prev) return;
      level.layers = level.layers.map((l) => {
        const p = prev.get(l.id);
        return p ? { ...l, ...p } : l;
      });
      session.markDirty(doc.id);
    },
  };
}

/** Temporary layers showing a plain output, for the preview overlay. Never touches the map. */
export function plainPreviewLayers(doc: MapDoc, out: PlainOutput): Layer[] {
  const base = (id: string, type: LayerType): Layer => ({
    id: `${PREVIEW_LAYER_PREFIX}${id}`,
    name: id,
    type,
    base: false,
    visible: true,
    visibility: 'player',
  });
  const layers: Layer[] = [];
  const taken = new Set<string>();
  if (out.floor) {
    const cells: Record<string, { fill: FloorFill }> = {};
    for (const k of out.floor.cells) cells[k] = { fill: out.floor.fill };
    layers.push({ ...base('floor', 'floor'), cells });
  }
  if (out.walls?.length) {
    const keys = new Map<string, string>();
    const walls = out.walls.map((w) => {
      const id = uid('pw', taken);
      keys.set(w.key, id);
      return {
        id,
        points: w.points as [number, number][],
        closed: w.closed,
        thickness: w.thickness ?? DEFAULT_WALL_THICKNESS,
        style: 'solid' as const,
        visibility: 'player' as const,
      };
    });
    const openings = (out.openings ?? []).flatMap((o) => {
      const wallId = keys.get(o.wallKey);
      return wallId
        ? [
            {
              id: uid('po', taken),
              wallId,
              segment: o.segment,
              t: o.t,
              width: o.width,
              kind: o.kind,
              visibility: 'player' as const,
            },
          ]
        : [];
    });
    layers.push({ ...base('walls', 'walls'), walls, openings });
  }
  if (out.objects?.length)
    layers.push({
      ...base('objects', placementLayerType('object', doc.kind)),
      objects: out.objects.map((o) => ({
        id: uid('pobj', taken),
        assetId: o.assetId,
        pos: o.pos,
        rotation: o.rotation ?? 0,
        scale: o.scale ?? 1,
        flip: o.flip ?? { x: false, y: false },
        ...(o.variant ? { variant: o.variant } : {}),
        visibility: o.visibility ?? 'player',
        layerId: `${PREVIEW_LAYER_PREFIX}objects`,
      })),
    });
  if (out.lights?.length)
    layers.push({
      ...base('lights', 'lights'),
      lights: out.lights.map((l) => ({
        id: uid('pl', taken),
        pos: l.pos,
        radius: l.radius,
        color: l.color,
        intensity: l.intensity,
        visibility: 'player' as const,
      })),
    });
  return layers;
}

/** Sets the map's `seed` and `generator` fields (reference only: nothing re-runs from them). */
function metadataCommand(
  session: ProjectSession,
  doc: MapDoc,
  seed: string,
  generator: NonNullable<MapDoc['generator']>,
): Command {
  let prev: Pick<MapDoc, 'seed' | 'generator'> | undefined;
  return {
    label: t('generators.history.accept'),
    do: () => {
      prev = { seed: doc.seed, generator: doc.generator };
      doc.seed = seed;
      doc.generator = generator;
      session.markDirty(doc.id);
    },
    undo: () => {
      if (!prev) return;
      if (prev.seed === undefined) delete doc.seed;
      else doc.seed = prev.seed;
      if (prev.generator === undefined) delete doc.generator;
      else doc.generator = prev.generator;
      session.markDirty(doc.id);
    },
  };
}

/** Records an accepted local run (seed, params, area) on the map's `areaRuns`. */
function areaRunCommand(session: ProjectSession, doc: MapDoc, run: AreaRun): Command {
  let prev: AreaRun[] | undefined;
  let had = false;
  return {
    label: t('generators.history.accept'),
    do: () => {
      had = doc.areaRuns !== undefined;
      prev = doc.areaRuns;
      doc.areaRuns = [...(doc.areaRuns ?? []), run];
      session.markDirty(doc.id);
    },
    undo: () => {
      if (had) doc.areaRuns = prev;
      else delete doc.areaRuns;
      session.markDirty(doc.id);
    },
  };
}

export interface GeneratorRunDeps {
  session: ProjectSession;
  doc: MapDoc;
  levelId: string;
  library: AssetLookup;
  area?: Area;
}

/**
 * One generate -> preview -> re-roll -> accept/cancel cycle. Previewing only calls `run`; the
 * map changes only in `accept`, through one command on the map's history.
 */
export class GeneratorRun<P, Out> {
  params: P;
  seed: string;
  output: Out | null = null;

  constructor(
    readonly gen: Generator<P, Out>,
    private readonly deps: GeneratorRunDeps,
    seed: string = newSeed(),
    params?: P,
  ) {
    this.seed = seed;
    this.params = params ?? { ...gen.defaults };
  }

  setSeed(seed: string): void {
    this.seed = seed;
    this.output = null;
  }

  setParams(params: P): void {
    this.params = params;
    this.output = null;
  }

  reroll(): string {
    this.setSeed(newSeed());
    return this.seed;
  }

  /** Run the generator with the current seed and params. Does not change the map. */
  preview(): Out {
    const { doc, levelId, library, area } = this.deps;
    this.output = this.gen.run({
      rng: createRng(this.seed),
      params: this.params,
      map: doc,
      library,
      levelId,
      occupancy: buildOccupancy(doc, levelId, (id) => library.get(id)),
      area,
    });
    return this.output;
  }

  previewLayers(): Layer[] {
    if (!this.output || !this.gen.preview) return [];
    return this.gen.preview(this.output, this.deps);
  }

  /** Drop the preview. The map was never touched. */
  cancel(): void {
    this.output = null;
  }

  /** Apply the previewed output as one undoable step and record seed + generator. */
  accept(): Command {
    const out = this.output ?? this.preview();
    const { session, doc } = this.deps;
    const main = this.gen.toCommand(out, this.deps);
    const cmd = composeCommands(main.label, [
      main,
      this.gen.scope === 'local'
        ? areaRunCommand(session, doc, {
            generator: this.gen.id,
            seed: this.seed,
            params: { ...(this.params as Record<string, unknown>) },
            ...(this.deps.area
              ? { area: { source: this.deps.area.source, bbox: this.deps.area.bbox } }
              : {}),
            levelId: this.deps.levelId,
          })
        : metadataCommand(session, doc, this.seed, {
            id: this.gen.id,
            params: { ...(this.params as Record<string, unknown>) },
            accepted: true,
          }),
    ]);
    session.historyFor(doc.id).execute(cmd);
    this.output = null;
    return cmd;
  }
}
