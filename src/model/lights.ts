import { t } from '../i18n';
import type { Point } from '../editor/grid';
import type { Command } from './commands';
import { targetLayer } from './layers';
import { loadMap } from './mapActions';
import { ProjectError, type ProjectSession } from './projectIO';
import type { Layer, Light, MapDoc, Visibility } from './types';

export const MIN_LIGHT_RADIUS = 0.5;
export const MAX_LIGHT_RADIUS = 50;
export const DEFAULT_LIGHT_RADIUS = 4;
export const DEFAULT_LIGHT_COLOR = '#ffcc66';
export const DEFAULT_LIGHT_INTENSITY = 0.8;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function newId(taken: Set<string>): string {
  let id: string;
  do id = `light-${Math.random().toString(36).slice(2, 9)}`;
  while (taken.has(id));
  return id;
}

function allLightIds(doc: MapDoc): Set<string> {
  return new Set(
    doc.levels.flatMap((lv) => lv.layers.flatMap((l) => (l.lights ?? []).map((o) => o.id))),
  );
}

function levelOf(doc: MapDoc, levelId?: string) {
  const level = levelId ? doc.levels.find((l) => l.id === levelId) : doc.levels[0];
  if (!level) throw new ProjectError(t('levels.error.missing'));
  return level;
}

/** Replace the lights of the given layers (look the layer up afresh: layer commands replace layers). */
function setLayerLights(
  session: ProjectSession,
  doc: MapDoc,
  levelId: string,
  data: Map<string, Light[]>,
) {
  const level = doc.levels.find((l) => l.id === levelId);
  if (!level) return;
  level.layers = level.layers.map((l) => {
    const lights = data.get(l.id);
    if (!lights) return l;
    return { ...l, lights: lights.length ? lights : undefined };
  });
  session.markDirty(doc.id);
}

/**
 * One command that rewrites the lights of every layer holding one of `ids` (plus
 * `extraLayerId`) in a single pass. Throws when an id is not found on the level.
 */
function lightsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; extraLayerId?: string },
  label: string,
  change: (layer: Layer, lights: Light[]) => Light[],
): Command {
  const level = levelOf(doc, opts.levelId);
  const wanted = new Set(opts.ids);
  const found = new Set<string>();
  const before = new Map<string, Light[]>();
  const after = new Map<string, Light[]>();
  for (const layer of level.layers) {
    const lights = layer.lights ?? [];
    for (const o of lights) if (wanted.has(o.id)) found.add(o.id);
    if (!lights.some((o) => wanted.has(o.id)) && layer.id !== opts.extraLayerId) continue;
    before.set(layer.id, lights);
    after.set(layer.id, change(layer, lights));
  }
  if (found.size !== wanted.size || (!opts.extraLayerId && wanted.size === 0))
    throw new ProjectError(t('lights.error.missing'));
  return {
    label,
    do: () => setLayerLights(session, doc, level.id, after),
    undo: () => setLayerLights(session, doc, level.id, before),
  };
}

export interface LightOptions {
  radius?: number;
  color?: string;
  intensity?: number;
  visibility?: Visibility;
}

export interface AddLightOptions extends LightOptions {
  levelId?: string;
  layerId: string;
  pos: Point;
}

/** Add one light to a lights (or custom) layer. */
export function addLightCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: AddLightOptions,
): Command & { lightId: string } {
  const level = levelOf(doc, opts.levelId);
  const layer = level.layers.find((l) => l.id === opts.layerId);
  if (!layer) throw new ProjectError(t('layers.error.missing'));
  if (layer.type !== 'lights' && layer.type !== 'custom')
    throw new ProjectError(t('lights.error.layer'));
  const light: Light = {
    id: newId(allLightIds(doc)),
    pos: [opts.pos[0], opts.pos[1]],
    radius: clamp(opts.radius ?? DEFAULT_LIGHT_RADIUS, MIN_LIGHT_RADIUS, MAX_LIGHT_RADIUS),
    color: opts.color ?? DEFAULT_LIGHT_COLOR,
    intensity: clamp(opts.intensity ?? DEFAULT_LIGHT_INTENSITY, 0, 1),
    visibility: opts.visibility ?? 'player',
  };
  const cmd = lightsCommand(
    session,
    doc,
    { levelId: level.id, ids: [], extraLayerId: layer.id },
    t('history.addLight'),
    (_l, lights) => [...lights, light],
  );
  return Object.assign(cmd, { lightId: light.id });
}

/** Place a light in the lights layer of the active level (any grid type), and save. */
export async function placeLightInSession(
  session: ProjectSession,
  mapId: string,
  opts: Omit<AddLightOptions, 'layerId'> & { activeLayerId?: string },
): Promise<string> {
  const doc = await loadMap(session, mapId);
  const level = levelOf(doc, opts.levelId);
  const layer = targetLayer(level, opts.activeLayerId, 'lights');
  const cmd = addLightCommand(session, doc, { ...opts, levelId: level.id, layerId: layer.id });
  session.historyFor(mapId).execute(cmd);
  await session.save();
  return cmd.lightId;
}

/** Move lights by a delta in cells. One undoable command, whatever layers they sit in. */
export function moveLightsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; delta: Point },
): Command {
  const ids = new Set(opts.ids);
  return lightsCommand(session, doc, opts, t('history.moveLights'), (_l, lights) =>
    lights.map((o) =>
      ids.has(o.id) ? { ...o, pos: [o.pos[0] + opts.delta[0], o.pos[1] + opts.delta[1]] } : o,
    ),
  );
}

export type LightPatch = Partial<Pick<Light, 'radius' | 'color' | 'intensity' | 'visibility'>>;

/** Edit radius, colour, intensity or visibility of lights. */
export function setLightPropsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; patch: LightPatch },
): Command {
  const ids = new Set(opts.ids);
  const patch: LightPatch = { ...opts.patch };
  if (patch.radius !== undefined)
    patch.radius = clamp(patch.radius, MIN_LIGHT_RADIUS, MAX_LIGHT_RADIUS);
  if (patch.intensity !== undefined) patch.intensity = clamp(patch.intensity, 0, 1);
  return lightsCommand(session, doc, opts, t('history.setLightProps'), (_l, lights) =>
    lights.map((o) => (ids.has(o.id) ? { ...o, ...patch } : o)),
  );
}

export function deleteLightsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[] },
): Command {
  const ids = new Set(opts.ids);
  return lightsCommand(session, doc, opts, t('history.deleteLights'), (_l, lights) =>
    lights.filter((o) => !ids.has(o.id)),
  );
}

/** Copy lights (same layer, offset by `offset` cells). `newIds` lists the copies in order. */
export function duplicateLightsCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId?: string; ids: string[]; offset?: Point },
): Command & { newIds: string[] } {
  const ids = new Set(opts.ids);
  const offset = opts.offset ?? [1, 1];
  const taken = allLightIds(doc);
  const newIds: string[] = [];
  const cmd = lightsCommand(session, doc, opts, t('history.duplicateLights'), (_l, lights) => [
    ...lights,
    ...lights
      .filter((o) => ids.has(o.id))
      .map((o) => {
        const id = newId(taken);
        taken.add(id);
        newIds.push(id);
        return { ...o, id, pos: [o.pos[0] + offset[0], o.pos[1] + offset[1]] as Point };
      }),
  ]);
  return Object.assign(cmd, { newIds });
}

/** All lights of the visible layers of a level (hidden layers contribute none). */
export function collectLights(layers: Layer[] | undefined): Light[] {
  const out: Light[] = [];
  for (const l of layers ?? []) if (l.visible !== false) out.push(...(l.lights ?? []));
  return out;
}
