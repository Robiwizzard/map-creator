import { t } from '../i18n';
import type { Command } from './commands';
import { ENTERABLE_LOT_TYPES } from './lotTypes';
import type { ProjectSession } from './projectIO';
import { collectSettlement, type Lot } from './settlement';
import { polygonCentroid } from './settlementGeometry';
import type { Grid, MapDoc, Marker } from './types';

/**
 * Lazy building markers for settlement lots (ticket 42). A lot with an enterable building type
 * gets a marker (`lotId` set, `lazy` = building generator spec) at its centre; clicking it
 * creates the interior battlemap through the lazy mechanism of lazyMarker.ts.
 *
 * Children never change on their own: once a marker's building is generated (`lazy` gone) or
 * a preview is linked (`target` set), editing or deleting the lot leaves that marker alone.
 */

type Pt = [number, number];

const FEET_PER_UNIT: Record<string, number> = {
  ft: 1,
  foot: 1,
  feet: 1,
  m: 3.28084,
  meter: 3.28084,
  meters: 3.28084,
  metre: 3.28084,
  metres: 3.28084,
  yd: 3,
  yard: 3,
  yards: 3,
};

/** Feet in one grid cell; null when the unit is not a known length. */
function cellFeet(grid: Grid): number | null {
  const per = FEET_PER_UNIT[grid.unit.trim().toLowerCase()];
  return per ? grid.size * per : null;
}

const warned = new Set<string>();
/** Battlemap cells (5 ft) per settlement cell. Non-length units: 1 cell = 5 ft, with a warning. */
export function settlementToBattlemapScale(grid: Grid): number {
  const feet = cellFeet(grid);
  if (feet !== null) return feet / 5;
  if (!warned.has(grid.unit)) {
    warned.add(grid.unit);
    console.warn(t('lots.warn.unit', { unit: grid.unit }));
  }
  return 1;
}

/** A lot outline in battlemap cells (scaled about the origin, rounded to 1/1000). */
export function lotFootprint(points: Pt[], grid: Grid): Pt[] {
  const k = settlementToBattlemapScale(grid);
  const r = (v: number) => Math.round(v * k * 1000) / 1000;
  return points.map((p): Pt => [r(p[0]), r(p[1])]);
}

export const isEnterableLot = (lot: Lot): boolean => ENTERABLE_LOT_TYPES.includes(lot.buildingType);

/** Not generated yet: still lazy and no map linked (not even a pending preview). */
const isOpenLotMarker = (m: Marker, lotId: string): boolean =>
  m.lotId === lotId && !!m.lazy && !m.target;

function lazyFor(lot: Lot, grid: Grid): Marker['lazy'] {
  return {
    generator: 'building',
    params: { type: lot.buildingType, footprint: lotFootprint(lot.points, grid) },
  };
}

function centre(lot: Lot): Pt {
  const c = polygonCentroid(lot.points);
  return [c[0], c[1]];
}

export interface LotMarkerSync {
  levelId?: string;
  /** Lots whose marker is made, updated or dropped to match the lot as it is when the step runs. */
  syncIds: string[] | (() => string[]);
  /** Lots that are gone: their not yet generated markers are removed. */
  removeIds?: string[];
}

/**
 * One undoable step that keeps the lot markers in line with the lots. Put it after the
 * settlement edit in a composed command. Undo reverts only this step's own marker changes (by id).
 */
export function lotMarkersCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: LotMarkerSync,
): Command {
  let added: Marker[] = [];
  let removed: Marker[] = [];
  let replaced: { before: Marker; after: Marker }[] = [];
  const madeIds = new Map<string, string>();
  return {
    label: t('history.setSettlementProps'),
    do() {
      const level = doc.levels.find((l) => l.id === opts.levelId) ?? doc.levels[0];
      const wanted = new Set(typeof opts.syncIds === 'function' ? opts.syncIds() : opts.syncIds);
      const gone = new Set(opts.removeIds ?? []);
      const lots = new Map(collectSettlement(level.layers).lots.map((l) => [l.id, l]));
      const used = new Set(doc.markers.map((m) => m.id));
      let next = doc.markers.filter(
        (m) => !(m.lotId && gone.has(m.lotId) && isOpenLotMarker(m, m.lotId)),
      );
      for (const id of wanted) {
        const lot = lots.get(id);
        if (!lot) continue;
        const have = next.filter((m) => m.lotId === id);
        const open = have.find((m) => isOpenLotMarker(m, id));
        if (!isEnterableLot(lot)) {
          if (open) next = next.filter((m) => m !== open);
          continue;
        }
        if (open) {
          next = next.map((m) =>
            m === open
              ? {
                  ...m,
                  pos: centre(lot),
                  label: lot.buildingType,
                  lazy: lazyFor(lot, doc.grid),
                }
              : m,
          );
        } else if (!have.length) {
          let mid = madeIds.get(id);
          if (!mid) {
            do mid = `marker-${Math.random().toString(36).slice(2, 9)}`;
            while (used.has(mid));
            madeIds.set(id, mid);
          }
          used.add(mid);
          next.push({
            id: mid,
            pos: centre(lot),
            levelId: level.id,
            label: lot.buildingType,
            target: null,
            note: null,
            visibility: lot.visibility,
            lotId: id,
            lazy: lazyFor(lot, doc.grid),
          });
        }
      }
      const old = new Map(doc.markers.map((m) => [m.id, m]));
      const now = new Set(next.map((m) => m.id));
      added = next.filter((m) => !old.has(m.id));
      removed = doc.markers.filter((m) => !now.has(m.id));
      replaced = next
        .filter((m) => old.has(m.id) && old.get(m.id) !== m)
        .map((m) => ({ before: old.get(m.id)!, after: m }));
      doc.markers = next;
      session.markDirty(doc.id);
    },
    undo() {
      // Id-based: markers changed meanwhile by other histories (link, finalize) stay as they are.
      const addedIds = new Set(added.map((m) => m.id));
      const back = new Map(replaced.map((r) => [r.after.id, r]));
      const kept = doc.markers
        .filter((m) => !addedIds.has(m.id))
        .map((m) => {
          const r = back.get(m.id);
          if (!r) return m;
          // revert only the fields this step changed, and only where they still hold its result
          const out = { ...m } as Record<string, unknown>;
          const cur = m as unknown as Record<string, unknown>;
          const a = r.after as unknown as Record<string, unknown>;
          const b = r.before as unknown as Record<string, unknown>;
          for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
            if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
            if (JSON.stringify(cur[k]) !== JSON.stringify(a[k])) continue;
            if (k in b) out[k] = b[k];
            else delete out[k];
          }
          return out as unknown as Marker;
        });
      const have = new Set(kept.map((m) => m.id));
      doc.markers = [...kept, ...removed.filter((m) => !have.has(m.id))];
      session.markDirty(doc.id);
    },
  };
}
