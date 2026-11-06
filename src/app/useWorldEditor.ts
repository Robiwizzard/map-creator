import { useState } from 'react';
import { DEFAULT_WORLD_SETTINGS, type WorldTool, type WorldToolMode } from '../editor/worldTools';
import type { TerrainEdit } from '../generators/world/worldEdit';
import { runTerrainEditInSession } from '../generators/world/worldEditCommand';
import type { ProjectSession } from '../model/projectIO';
import type { MapDoc } from '../model/types';

interface Ctx {
  activeId: string | null;
  doc: MapDoc | undefined;
  levelId: string | undefined;
  /** The map has terrain to edit. */
  hasTerrain: boolean;
  run: (fn: (session: ProjectSession) => Promise<void>) => Promise<void>;
  /** Turn every other tool off (a world tool was picked). */
  deactivateOthers: () => void;
}

export type WorldPanelMode = 'off' | WorldToolMode;

/** World terrain editor state and handlers: the picked tool, brush size and strength, committing a stroke. */
export function useWorldEditor(ctx: Ctx) {
  const [mode, setMode] = useState<WorldPanelMode>('off');
  const [radius, setRadius] = useState<number>(DEFAULT_WORLD_SETTINGS.radius);
  const [strength, setStrength] = useState<number>(DEFAULT_WORLD_SETTINGS.strength);
  const active = ctx.doc?.kind === 'world' && ctx.hasTerrain && mode !== 'off';
  const tool: WorldTool | null = active ? { mode: mode as WorldToolMode, radius, strength } : null;

  const onEdit = (edit: TerrainEdit) => {
    const { activeId, levelId } = ctx;
    if (!activeId || !levelId) return;
    void ctx.run(async (s) => {
      await runTerrainEditInSession(s, activeId, levelId, edit);
    });
  };

  return {
    tool,
    mode,
    radius,
    strength,
    onMode: (m: WorldPanelMode) => {
      if (m !== 'off') ctx.deactivateOthers();
      setMode(m);
    },
    onRadius: setRadius,
    onStrength: setStrength,
    /** Leave the tool (another tool or View mode took over). */
    reset: () => setMode('off'),
    onEdit,
  };
}
