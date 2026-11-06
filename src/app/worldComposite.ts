import { composeCommands, type Command } from '../model/commands';
import type { MapDoc } from '../model/types';
import type { ProjectSession } from '../model/projectIO';
import { setMarkerPropsCommand, type MarkerPatch } from '../model/markers';
import { moveSettlementItemsCommand, deleteSettlementItemsCommand } from '../model/settlementEdit';
import { userEditCommand } from '../generators/world/worldFeatureEdit';
import {
  deleteBurgsCommand,
  moveBurgsCommand,
  renameBurgCommand,
} from '../generators/world/worldMarkerEdit';
import { t } from '../i18n';

/** Settlement-tool modes that make sense on a world map. */
export function settlementModeAllowed(isWorld: boolean, mode: string): boolean {
  return isWorld ? mode === 'river' || mode === 'label' : true;
}

/** Settlement item ids minus the label items owned by the selected markers (moved/deleted with them). */
export function withoutOwnLabels(
  doc: MapDoc,
  markerIds: string[],
  settlementIds: string[],
): string[] {
  const own = new Set(
    doc.markers.flatMap((m) => (markerIds.includes(m.id) && m.labelId ? [m.labelId] : [])),
  );
  return settlementIds.filter((id) => !own.has(id));
}

/** Marks the given generated burgs `edited` (undo restores each previous flag). */
function markBurgsEditedCommand(session: ProjectSession, doc: MapDoc, ids: string[]): Command {
  const before = new Map<string, boolean | undefined>();
  const set = (flag: (id: string) => boolean | undefined) => {
    doc.markers = doc.markers.map((m) => {
      if (!ids.includes(m.id) || m.burg === undefined) return m;
      const next = { ...m };
      const v = flag(m.id);
      if (v === undefined) delete next.edited;
      else next.edited = v;
      return next;
    });
    session.markDirty(doc.id);
  };
  return {
    label: t('history.setMarkerProps'),
    do() {
      for (const m of doc.markers) if (ids.includes(m.id)) before.set(m.id, m.edited);
      set(() => true);
    },
    undo: () => set((id) => before.get(id)),
  };
}

/** Marker-panel patch on a world map: a generated burg touched this way is marked `edited`. */
export function worldMarkerPatchCommand(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId: string; ids: string[]; patch: MarkerPatch },
): Command {
  const { levelId, ids, patch } = opts;
  const set = setMarkerPropsCommand(session, doc, { ids, patch });
  const named = patch.label?.trim();
  const withLabel = ids.length === 1 && named ? doc.markers.find((m) => m.id === ids[0]) : null;
  if (withLabel?.labelId) {
    const { label: _label, ...rest } = patch;
    void _label;
    return composeCommands(set.label, [
      renameBurgCommand(session, doc, { levelId, id: ids[0], name: named! }),
      ...(Object.keys(rest).length
        ? [setMarkerPropsCommand(session, doc, { ids, patch: rest })]
        : []),
    ]);
  }
  const burgIds = ids.filter((id) => doc.markers.find((m) => m.id === id)?.burg !== undefined);
  return burgIds.length
    ? composeCommands(set.label, [set, markBurgsEditedCommand(session, doc, burgIds)])
    : set;
}

/** Move a world map's selected burgs and settlement items; a burg's own label moves once. */
export function worldMoveBurgsAndItems(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId: string; markerIds: string[]; settlementIds: string[]; delta: [number, number] },
): Command[] {
  const { levelId, markerIds, delta } = opts;
  const sIds = withoutOwnLabels(doc, markerIds, opts.settlementIds);
  return [
    ...(sIds.length
      ? [
          userEditCommand(
            session,
            doc,
            { levelId, ids: sIds },
            moveSettlementItemsCommand(session, doc, { levelId, ids: sIds, delta }),
          ),
        ]
      : []),
    ...(markerIds.length
      ? [moveBurgsCommand(session, doc, { levelId, ids: markerIds, delta })]
      : []),
  ];
}

/** Delete a world map's selected burgs and settlement items; a burg's own label goes once. */
export function worldDeleteBurgsAndItems(
  session: ProjectSession,
  doc: MapDoc,
  opts: { levelId: string; markerIds: string[]; settlementIds: string[] },
): Command[] {
  const { levelId, markerIds } = opts;
  const sIds = withoutOwnLabels(doc, markerIds, opts.settlementIds);
  return [
    ...(sIds.length ? [deleteSettlementItemsCommand(session, doc, { levelId, ids: sIds })] : []),
    ...(markerIds.length ? [deleteBurgsCommand(session, doc, { levelId, ids: markerIds })] : []),
  ];
}
