import { collectCredits, formatCredits } from './credits';
import {
  buildExportScene,
  defaultPxPerCell,
  imageSize,
  type ExportScene,
  type Rasterizer,
} from './pngScene';
import { t } from '../i18n';
import { ProjectError } from '../model/projectIO';
import { filterForPlayer, markersOnLevel, parseTarget } from '../model/visibility';
import type { AssetLibrary, LibraryAsset } from '../assets/library';
import type { ProjectStore } from '../model/projectStore';
import type { MapDoc, Marker, Project } from '../model/types';

/** Where notes go when the project has no vault configured, relative to the project folder. */
export const DEFAULT_NOTES_DIR = 'exports/notes';
export const MAPS_DIR = 'Maps';

/** Strip characters that are not allowed in file names or that break `[[links]]` (`#^[]`). */
export function safeNoteTitle(name: string, fallback: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|#^[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

/** `<mapId>[-<levelId>].png` (file name only). */
export const noteImageName = (mapId: string, levelId?: string): string =>
  `${mapId}${levelId ? `-${levelId}` : ''}.png`;

/** One rendered level of a map: its image file and pixel size. */
export interface NoteLevel {
  /** Heading for multi-level maps; undefined when the map has a single block. */
  heading?: string;
  /** Level whose markers this block shows (unpinned markers show on every level). */
  levelId?: string;
  blockId: string;
  imageName: string;
  width: number;
  height: number;
  pxPerCell: number;
  /** Cell coordinates of the image's top-left corner. */
  originX: number;
  originY: number;
}

const round = (n: number) => String(Math.round(n * 100) / 100);

/** A CSV field: quoted when it holds a comma or quote. */
const csv = (s: string) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** A free-text YAML value: one line, no `#` (comment marker), quoted unless plainly safe. */
export function yamlText(s: string, fallback: string): string {
  const v = oneLine(s.replace(/#/g, ''));
  if (!v) return fallback;
  return /^[A-Za-z0-9][A-Za-z0-9 ._()/-]*$/.test(v) ? v : JSON.stringify(v);
}

function markerLink(project: Project, marker: Marker): string {
  const targetId = marker.target ? parseTarget(marker.target).mapId : null;
  const target = targetId ? project.maps.find((m) => m.id === targetId) : undefined;
  if (target) return `[[${safeNoteTitle(target.name, target.id)}]]`;
  return marker.note ? oneLine(marker.note) : '';
}

/** `marker:` line; lat/lng are pixel coordinates with lat = image height - y. */
export function markerLine(project: Project, marker: Marker, lv: NoteLevel): string {
  const px = (marker.pos[0] - lv.originX) * lv.pxPerCell;
  const py = (marker.pos[1] - lv.originY) * lv.pxPerCell;
  const fields = ['default', round(lv.height - py), round(px), csv(markerLink(project, marker))];
  if (marker.label) fields.push(csv(oneLine(marker.label)));
  return `marker: ${fields.join(', ')}`.replace(/(, )+$/, '');
}

function levelBlock(project: Project, player: MapDoc, lv: NoteLevel): string {
  const grid = player.grid;
  const lines = [
    '```leaflet',
    `id: ${lv.blockId}`,
    `image: [[${lv.imageName}]]`,
    `bounds: [[0, 0], [${lv.height}, ${lv.width}]]`,
    'height: 500px',
    'minZoom: 1',
    'maxZoom: 10',
    'defaultZoom: 5',
    `unit: ${yamlText(grid.unit, 'cell')}`,
    `scale: ${Number((grid.size / lv.pxPerCell).toPrecision(4))}`,
  ];
  for (const m of markersOnLevel(player.markers, lv.levelId))
    lines.push(markerLine(project, m, lv));
  lines.push('```');
  return lines.join('\n');
}

/** The note text. `player` must already be the `filterForPlayer` copy. */
export function buildNoteMarkdown(
  project: Project,
  player: MapDoc,
  levels: NoteLevel[],
  creditsMarkdown: string,
): string {
  const parts: string[] = [];
  const ref = project.maps.find((m) => m.id === player.id);
  const parent = ref?.parent ? project.maps.find((m) => m.id === ref.parent) : undefined;
  if (parent) parts.push(`Parent: [[${safeNoteTitle(parent.name, parent.id)}]]`);
  for (const lv of levels) {
    if (lv.heading) parts.push(`## ${oneLine(lv.heading)}`);
    parts.push(levelBlock(project, player, lv));
  }
  parts.push(creditsMarkdown.trimEnd());
  return parts.join('\n\n') + '\n';
}

export interface LeafletExportOptions {
  project: Project;
  map: MapDoc;
  /** Project folder (reads backgrounds and assets). */
  store: ProjectStore;
  /** Where the note and image are written: the vault folder, or the project folder. */
  outStore: ProjectStore;
  /** Relative to `outStore`. */
  notesFolder: string;
  rasterize: Rasterizer;
  library: AssetLibrary;
  assets?: Map<string, LibraryAsset>;
  pxPerCell?: number;
}

/** Join path parts with "/". A `..` segment is rejected so notes cannot leave the vault. */
const joinPath = (...parts: string[]) => {
  const segments = parts
    .map((p) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
  if (segments.split('/').includes('..')) throw new ProjectError(t('export.badFolder'));
  return segments;
};

/** Resolve the output store and folder from the project's vault setting. */
export function notesTarget(
  project: Project,
  openVault: (path: string) => ProjectStore,
  projectStore: ProjectStore,
): { outStore: ProjectStore; notesFolder: string } {
  const vault = project.vault;
  if (vault?.path.trim())
    return { outStore: openVault(vault.path), notesFolder: joinPath(vault.notesFolder) };
  return { outStore: projectStore, notesFolder: DEFAULT_NOTES_DIR };
}

/**
 * Write the player PNG(s) and the Markdown note for one map. Only the `filterForPlayer` copy is
 * rendered or described, and no GM PNG is ever written here. Re-exporting overwrites the same files.
 * Returns the written paths (relative to `outStore`).
 */
export async function exportLeafletNote(opts: LeafletExportOptions): Promise<string[]> {
  const { project, map, store, outStore, rasterize, library } = opts;
  const player = filterForPlayer(map);
  const pxPerCell = opts.pxPerCell ?? (await defaultPxPerCell(store, map.background));
  const multi = map.kind === 'battlemap' && map.levels.length > 1;
  const levelIds: (string | undefined)[] = multi ? map.levels.map((l) => l.id) : [undefined];
  const folder = opts.notesFolder;
  const imagesDir = joinPath(folder, MAPS_DIR);
  await outStore.mkdir(imagesDir);
  const written: string[] = [];
  const levels: NoteLevel[] = [];
  for (const levelId of levelIds) {
    const scene: ExportScene = buildExportScene(map, levelId, false, opts.assets);
    const bytes = await rasterize(scene, pxPerCell, { store, assets: opts.assets });
    const imageName = noteImageName(map.id, levelId);
    const path = joinPath(imagesDir, imageName);
    await outStore.writeBinary(path, bytes);
    written.push(path);
    const { width, height } = imageSize(scene.bounds, pxPerCell);
    levels.push({
      heading: levelId ? map.levels.find((l) => l.id === levelId)?.name : undefined,
      levelId: levelId ?? map.levels[0]?.id,
      blockId: imageName.replace(/\.png$/, ''),
      imageName,
      width,
      height,
      pxPerCell,
      originX: scene.bounds.minX,
      originY: scene.bounds.minY,
    });
  }
  const credits = formatCredits(collectCredits(player, library, { includeGm: false }));
  const markdown = buildNoteMarkdown(project, player, levels, credits);
  await outStore.mkdir(folder);
  const notePath = joinPath(folder, `${safeNoteTitle(map.name, map.id)}.md`);
  await outStore.writeText(notePath, markdown);
  written.push(notePath);
  return written;
}
