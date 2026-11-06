import { t } from '../i18n';
import { HISTORY_LIMIT, History } from './commands';
import { affectedChildren } from './parentChanged';
import type { ProjectStore } from './projectStore';
import { baseLayers, ensureLayers } from './layers';
import { PROJECT_VERSION, type Grid, type MapDoc, type MapRef, type Project } from './types';

export const PROJECT_FILE = 'project.json';
export const ROOT_MAP_ID = 'world';
export const PROJECT_DIRS = ['maps', 'assets', 'exports', 'snapshots'];
export const DEFAULT_GRID: Grid = { type: 'square', size: 5, unit: 'ft' };
/** New settlement maps: one cell is 10 m (about 6.5 battlemap cells), so lots make roomy buildings. */
export const SETTLEMENT_DEFAULT_GRID: Grid = { type: 'square', size: 10, unit: 'm' };

/** New continent maps: a hex-flat overlay, one hex = 6 miles (a world cell split 4 x 4; ticket 51). */
export const CONTINENT_DEFAULT_GRID: Grid = { type: 'hex-flat', size: 6, unit: 'mi' };

/** New world maps: a hex-flat overlay, one hex = 24 miles (one map cell; ticket 48). */
export const WORLD_DEFAULT_GRID: Grid = { type: 'hex-flat', size: 24, unit: 'mi' };

/** Error whose message is already a localized, user-facing string. */
export class ProjectError extends Error {}

const FIRST_KEYS = ['version', 'id', 'kind', 'name'];

function order(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(order);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort((a, b) => {
      const ia = FIRST_KEYS.indexOf(a);
      const ib = FIRST_KEYS.indexOf(b);
      if (ia >= 0 || ib >= 0) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      return a < b ? -1 : a > b ? 1 : 0;
    });
    const out: Record<string, unknown> = {};
    for (const k of keys) if (obj[k] !== undefined) out[k] = order(obj[k]);
    return out;
  }
  return value;
}

/** Formatted JSON with a stable key order. */
export function serialize(value: unknown): string {
  return JSON.stringify(order(value), null, 2) + '\n';
}

export function mapFileFor(kind: string, id: string): string {
  return id === ROOT_MAP_ID ? 'maps/world.json' : `maps/${kind}-${id}.json`;
}

async function readJson(store: ProjectStore, file: string): Promise<Record<string, unknown>> {
  let raw: string;
  try {
    raw = await store.readText(file);
  } catch {
    throw new ProjectError(t('project.error.missingFile', { file }));
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new ProjectError(t('project.error.invalidJson', { file }));
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ProjectError(t('project.error.invalidJson', { file }));
  }
  const version = (data as { version?: unknown }).version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new ProjectError(t('project.error.unknownVersion', { file }));
  }
  if (version > PROJECT_VERSION) {
    throw new ProjectError(
      t('project.error.newerVersion', { file, version, supported: PROJECT_VERSION }),
    );
  }
  return data as Record<string, unknown>;
}

export function newMapDoc(ref: Pick<MapRef, 'id' | 'kind' | 'name'>, grid: Grid): MapDoc {
  return {
    version: PROJECT_VERSION,
    id: ref.id,
    kind: ref.kind,
    name: ref.name,
    parentChangedAt: null,
    grid: { ...grid },
    levels: [{ id: 'ground', name: 'Ground', layers: baseLayers(ref.kind) }],
    markers: [],
  };
}

/** An open project: the project file plus loaded maps, and which maps need saving. */
export class ProjectSession {
  readonly dirty = new Set<string>();
  /** Map files to delete on the next save (maps removed by a command). */
  readonly pendingRemove = new Set<string>();
  /** Per-map undo history, created on demand. */
  readonly histories = new Map<string, History>();
  /** History for tree operations (create/delete map). */
  readonly projectHistory = new History();
  /** Maps flagged "parent changed" (id -> ISO time), loaded or not: drives the badges. */
  readonly parentChanged = new Map<string, string>();
  /** Flags for maps that are not loaded yet: applied when loaded or saved. */
  readonly pendingFlags = new Map<string, string>();
  private projectDirty = false;
  private listeners = new Set<() => void>();

  constructor(
    readonly store: ProjectStore,
    public project: Project,
    readonly maps: Map<string, MapDoc>,
  ) {}

  get rootMap(): MapDoc {
    const doc = this.maps.get(this.project.rootMap);
    if (!doc) {
      throw new ProjectError(t('project.error.missingFile', { file: this.project.rootMap }));
    }
    return doc;
  }

  historyFor(mapId: string): History {
    let h = this.histories.get(mapId);
    if (!h) {
      h = new History(HISTORY_LIMIT, (_cmd, _step, run) => {
        const doc = this.maps.get(mapId);
        if (!doc) return run();
        this.flagParentChanged(affectedChildren(this, doc, run));
      });
      this.histories.set(mapId, h);
    }
    return h;
  }

  /**
   * Set parentChangedAt on child maps (badge only; never undoable, never touches their
   * content). A child that is not loaded is patched in its file on the next save, or when loaded.
   */
  flagParentChanged(ids: string[], at = new Date().toISOString()): void {
    for (const id of ids) {
      if (!this.project.maps.some((m) => m.id === id)) continue;
      this.parentChanged.set(id, at);
      const doc = this.maps.get(id);
      if (doc) {
        doc.parentChangedAt = at;
        this.dirty.add(id);
      } else this.pendingFlags.set(id, at);
    }
    if (ids.length) this.listeners.forEach((fn) => fn());
  }

  /** Clear the badge (Dismiss). The map must be loaded. */
  clearParentChanged(id: string): void {
    this.parentChanged.delete(id);
    this.pendingFlags.delete(id);
    const doc = this.maps.get(id);
    if (doc) doc.parentChangedAt = null;
    this.markDirty(id);
  }

  get isDirty(): boolean {
    return (
      this.projectDirty ||
      this.dirty.size > 0 ||
      this.pendingRemove.size > 0 ||
      this.pendingFlags.size > 0
    );
  }

  /** Called after every change that needs saving. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  markDirty(mapId: string): void {
    this.dirty.add(mapId);
    this.listeners.forEach((fn) => fn());
  }

  markProjectDirty(): void {
    this.projectDirty = true;
    this.listeners.forEach((fn) => fn());
  }

  /** Write project.json and every dirty map file. */
  async save(): Promise<void> {
    await this.store.writeText(PROJECT_FILE, serialize(this.project));
    for (const id of [...this.dirty]) {
      const ref = this.project.maps.find((m) => m.id === id);
      const doc = this.maps.get(id);
      if (!ref || !doc) continue;
      await this.store.writeText(ref.file, serialize(doc));
      this.dirty.delete(id);
    }
    for (const [id, at] of [...this.pendingFlags]) {
      const ref = this.project.maps.find((m) => m.id === id);
      if (ref && !this.maps.has(id) && (await this.store.exists(ref.file))) {
        // Patch the one field in the raw file: nothing else about the map changes.
        const raw = await readJson(this.store, ref.file);
        raw.parentChangedAt = at;
        await this.store.writeText(ref.file, serialize(raw));
      }
      this.pendingFlags.delete(id);
    }
    for (const file of [...this.pendingRemove]) {
      if (await this.store.exists(file)) await this.store.remove(file);
      this.pendingRemove.delete(file);
    }
    this.projectDirty = false;
  }
}

/** Create a new project in the store's folder: project.json, maps/world.json, empty dirs. */
export async function createProject(store: ProjectStore, name: string): Promise<ProjectSession> {
  if (await store.exists(PROJECT_FILE)) {
    throw new ProjectError(t('project.error.alreadyExists'));
  }
  for (const dir of PROJECT_DIRS) await store.mkdir(dir);
  const ref: MapRef = {
    id: ROOT_MAP_ID,
    kind: 'world',
    file: mapFileFor('world', ROOT_MAP_ID),
    name,
  };
  const project: Project = {
    version: PROJECT_VERSION,
    name,
    rootMap: ROOT_MAP_ID,
    maps: [ref],
    grid: { ...DEFAULT_GRID },
  };
  const session = new ProjectSession(
    store,
    project,
    new Map([[ref.id, newMapDoc(ref, WORLD_DEFAULT_GRID)]]),
  );
  session.markDirty(ref.id);
  await session.save();
  return session;
}

export async function readMapFile(store: ProjectStore, file: string): Promise<MapDoc> {
  return ensureLayers((await readJson(store, file)) as unknown as MapDoc);
}

/** Load project.json and the root map. Other maps load on demand (later tickets). */
export async function openProject(store: ProjectStore): Promise<ProjectSession> {
  const project = (await readJson(store, PROJECT_FILE)) as unknown as Project;
  const ref = project.maps?.find((m) => m.id === project.rootMap);
  if (!ref) {
    throw new ProjectError(t('project.error.missingFile', { file: String(project.rootMap) }));
  }
  const doc = ensureLayers((await readJson(store, ref.file)) as unknown as MapDoc);
  const session = new ProjectSession(store, project, new Map([[doc.id, doc]]));
  // Badges need to know every map's flag, loaded or not.
  for (const m of project.maps) {
    try {
      const at = (await readJson(store, m.file)).parentChangedAt;
      if (typeof at === 'string') session.parentChanged.set(m.id, at);
    } catch {
      /* a missing or broken map file is reported when that map is opened */
    }
  }
  return session;
}
