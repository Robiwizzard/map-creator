import { useMemo, useState } from 'react';
import { idsOfKind, type Selection } from '../editor/selection';
import type { SettlementPick, SettlementTool } from '../editor/settlementTools';
import type { Command } from '../model/commands';
import {
  SETTLEMENT_KEYS,
  collectSettlement,
  type SettlementItem,
  type SettlementKey,
} from '../model/settlement';
import {
  addGateCommand,
  addSettlementItemCommand,
  moveSettlementVertexCommand,
  runSettlementInSession,
  setSettlementPropsCommand,
  splitBlockCommand,
  type NewSettlementItem,
  type SettlementPatch,
} from '../model/settlementEdit';
import type { ProjectSession } from '../model/projectIO';
import type { Layer, MapDoc } from '../model/types';
import {
  DEFAULT_SETTLEMENT_SETTINGS,
  type SelectedSettlementItem,
  type SettlementPanelMode,
  type SettlementSettings,
} from './SettlementPanel';

interface Ctx {
  activeId: string | null;
  doc: MapDoc | undefined;
  levelId: string | undefined;
  activeLayerId: string | undefined;
  layers: Layer[] | undefined;
  selection: Selection;
  setSelection: (s: Selection) => void;
  run: (fn: (session: ProjectSession) => Promise<void>) => Promise<void>;
  /** Turn every other tool off (a settlement tool was picked). */
  deactivateOthers: () => void;
  /** The object tool's select mode is active (it also edits settlement items). */
  selectActive: boolean;
  activateSelect: () => void;
  /** Turn the object tool off (leaving select mode). */
  deactivateSelect: () => void;
}

/** Settlement editor state and handlers: tool picks, vertex edits, properties. */
export function useSettlementEditor(ctx: Ctx) {
  const { activeId, doc, levelId, activeLayerId, layers, selection } = ctx;
  const [mode, setModeState] = useState<Exclude<SettlementPanelMode, 'select'>>('off');
  const [settings, setSettings] = useState<SettlementSettings>(DEFAULT_SETTLEMENT_SETTINGS);
  const isSettlement = doc?.kind === 'settlement';

  const tool: SettlementTool | null =
    isSettlement && mode !== 'off'
      ? { mode, closed: settings.closed, landmarkType: settings.landmarkType }
      : null;
  const panelMode: SettlementPanelMode = tool ? tool.mode : ctx.selectActive ? 'select' : 'off';

  const ids = useMemo(() => idsOfKind(selection, 'settlement'), [selection]);
  const selected = useMemo<SelectedSettlementItem[]>(() => {
    if (!ids.length) return [];
    const wanted = new Set(ids);
    const all = collectSettlement(layers);
    return SETTLEMENT_KEYS.flatMap((key: SettlementKey) =>
      (all[key] as SettlementItem[])
        .filter((item) => wanted.has((item as { id: string }).id))
        .map((item) => ({ key, item })),
    );
  }, [ids, layers]);

  const onMode = (m: SettlementPanelMode) => {
    if (m === 'select') {
      setModeState('off');
      ctx.activateSelect();
    } else if (m === 'off') {
      setModeState('off');
      if (ctx.selectActive) ctx.deactivateSelect();
    } else {
      ctx.deactivateOthers();
      setModeState(m);
    }
  };

  const exec = <R extends Command>(
    build: (s: ProjectSession, d: MapDoc) => R,
    after?: (cmd: R) => void,
  ) => {
    if (!activeId) return;
    void ctx.run(async (s) => {
      const cmd = await runSettlementInSession(s, activeId, (d) => build(s, d));
      after?.(cmd);
    });
  };

  const addItem = (spec: NewSettlementItem) =>
    exec(
      (s, d) => addSettlementItemCommand(s, d, { levelId, activeLayerId, spec }),
      (cmd) => ctx.setSelection([{ kind: 'settlement', id: cmd.itemId }]),
    );

  const onPick = (pick: SettlementPick) => {
    if (pick.shape === 'line') {
      exec(
        (s, d) =>
          splitBlockCommand(s, d, {
            levelId,
            line: [pick.from, pick.to],
            buildingType: settings.lotType,
          }),
        (cmd) => ctx.setSelection(cmd.lotIds.map((id) => ({ kind: 'settlement', id }))),
      );
      return;
    }
    if (pick.shape === 'click') {
      const point = pick.point;
      if (pick.mode === 'gate') {
        exec(
          (s, d) => addGateCommand(s, d, { levelId, point }),
          (cmd) => ctx.setSelection([{ kind: 'settlement', id: cmd.gateId }]),
        );
      } else if (pick.mode === 'label') {
        addItem({
          kind: 'label',
          text: settings.labelText,
          pos: point,
          angle: settings.labelAngle,
        });
      } else if (pick.mode === 'landmark') {
        addItem({
          kind: 'landmark',
          type: settings.landmarkType,
          name: settings.landmarkName || undefined,
          pos: point,
        });
      }
      return;
    }
    const points = pick.points;
    switch (pick.mode) {
      case 'wall':
        return addItem({
          kind: 'wall',
          points,
          closed: settings.closed,
          towers: settings.towers,
        });
      case 'street':
        return addItem({ kind: 'street', points, class: settings.streetClass });
      case 'river':
        return addItem({ kind: 'river', points, width: settings.riverWidth });
      case 'block':
        return addItem({ kind: 'block', points });
      case 'lot':
        return addItem({ kind: 'lot', points, buildingType: settings.lotType });
      case 'lake':
      case 'coast':
        return addItem({ kind: 'water', waterKind: pick.mode, points });
      case 'landmark':
        return addItem({
          kind: 'landmark',
          type: settings.landmarkType,
          name: settings.landmarkName || undefined,
          points,
        });
    }
  };

  const onVertexMove = (id: string, index: number, to: [number, number]) =>
    exec((s, d) => moveSettlementVertexCommand(s, d, { levelId, id, index, to }));

  const onPatch = (patch: SettlementPatch) => {
    if (!ids.length) return;
    exec((s, d) => setSettlementPropsCommand(s, d, { levelId, ids, patch }));
  };

  return {
    tool,
    panelMode,
    settings,
    onSettings: (patch: Partial<SettlementSettings>) => setSettings((v) => ({ ...v, ...patch })),
    onMode,
    /** Leave the drawing tool (another tool or View mode took over). */
    reset: () => setModeState('off'),
    drawing: mode !== 'off',
    onPick,
    onVertexMove,
    onPatch,
    ids,
    selected,
  };
}
