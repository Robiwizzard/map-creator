import { t } from '../i18n';
import type { Command } from './commands';
import { loadMap } from './mapActions';
import { ProjectError, type ProjectSession } from './projectIO';
import type { Background, MapDoc } from './types';

export const BACKGROUND_DIR = 'assets/backgrounds';
/** Width given to a freshly imported image, in cells. */
export const DEFAULT_BACKGROUND_WIDTH_CELLS = 100;

/** Pixel size of a PNG or JPEG, read from its header. Returns null for anything else. */
export function readImageSize(b: Uint8Array): { width: number; height: number } | null {
  const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const u16 = (i: number) => (b[i] << 8) | b[i + 1];
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length >= 24 && png.every((v, i) => b[i] === v)) {
    const width = u32(16);
    const height = u32(20);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1];
      if (marker === 0xff) {
        i++;
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
      if (isSof) {
        const height = u16(i + 5);
        const width = u16(i + 7);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      i += 2 + u16(i + 2);
    }
  }
  return null;
}

/** The background resized to `widthCells`, keeping its aspect ratio. */
export function scaledBackground(bg: Background, widthCells: number): Background {
  return { ...bg, widthCells, heightCells: (widthCells * bg.heightCells) / bg.widthCells };
}

function backgroundCommand(
  session: ProjectSession,
  doc: MapDoc,
  next: Background | undefined,
  label: string,
): Command {
  const prev = doc.background;
  const apply = (bg: Background | undefined) => {
    if (bg) doc.background = { ...bg };
    else delete doc.background;
    session.markDirty(doc.id);
  };
  return { label, do: () => apply(next), undo: () => apply(prev) };
}

export function setBackgroundCommand(
  session: ProjectSession,
  doc: MapDoc,
  bg: Background | undefined,
): Command {
  return backgroundCommand(session, doc, bg, t('history.setBackground'));
}

export function scaleBackgroundCommand(
  session: ProjectSession,
  doc: MapDoc,
  widthCells: number,
): Command {
  if (!doc.background) throw new Error('Map has no background');
  return backgroundCommand(
    session,
    doc,
    scaledBackground(doc.background, widthCells),
    t('history.scaleBackground'),
  );
}

function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'image';
  return base.replace(/[^A-Za-z0-9._-]/g, '_') || 'image';
}

/** Copy an image into assets/backgrounds/ and set it as the map's background (undoable). */
export async function importBackgroundInSession(
  session: ProjectSession,
  mapId: string,
  fileName: string,
  data: Uint8Array,
): Promise<void> {
  const size = readImageSize(data);
  if (!size) throw new ProjectError(t('background.error.unsupported', { file: fileName }));
  const doc = await loadMap(session, mapId);
  await session.store.mkdir(BACKGROUND_DIR);
  const name = safeName(fileName);
  let file = `${BACKGROUND_DIR}/${name}`;
  for (let n = 2; await session.store.exists(file); n++) {
    file = `${BACKGROUND_DIR}/${n}-${name}`;
  }
  await session.store.writeBinary(file, data);
  const widthCells = DEFAULT_BACKGROUND_WIDTH_CELLS;
  const heightCells = (widthCells * size.height) / size.width;
  session
    .historyFor(mapId)
    .execute(setBackgroundCommand(session, doc, { file, widthCells, heightCells }));
  await session.save();
}

export async function scaleBackgroundInSession(
  session: ProjectSession,
  mapId: string,
  widthCells: number,
): Promise<void> {
  const doc = await loadMap(session, mapId);
  if (!doc.background) return;
  session.historyFor(mapId).execute(scaleBackgroundCommand(session, doc, widthCells));
  await session.save();
}
