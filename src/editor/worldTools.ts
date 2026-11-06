import { BRUSH_OPS, type BrushOp } from '../generators/world/worldEdit';

/** World terrain tools (ticket 49): the heightmap and land/sea brushes, and the coastline vertex editor. */
export type WorldToolMode = BrushOp | 'coast';
export const WORLD_TOOL_MODES: readonly WorldToolMode[] = [...BRUSH_OPS, 'coast'];

export interface WorldTool {
  mode: WorldToolMode;
  /** Brush radius in cells. */
  radius: number;
  strength: number;
}

export const WORLD_RADIUS_RANGE = { min: 0.5, max: 8, step: 0.5 } as const;
export const WORLD_STRENGTH_RANGE = { min: 1, max: 30, step: 1 } as const;
export const DEFAULT_WORLD_SETTINGS = { radius: 2, strength: 6 } as const;
