import { BRUSH_OPS, type BrushOp } from '../generators/world/worldEdit';

/** World terrain tools (ticket 49): the heightmap and land/sea brushes, and the coastline vertex editor. */
export type TerrainToolMode = BrushOp | 'coast';
export const TERRAIN_TOOL_MODES: readonly TerrainToolMode[] = [...BRUSH_OPS, 'coast'];

/** World feature tools (ticket 50): the state / province brush, and placing settlements and points of interest; `region` (ticket 51) drags a rectangle to crop into a continent map. Rivers and labels use the settlement tools. */
export type FeatureToolMode = 'border' | 'burg' | 'poi' | 'region';
export const FEATURE_TOOL_MODES: readonly FeatureToolMode[] = ['border', 'burg', 'poi', 'region'];

export type WorldToolMode = TerrainToolMode | FeatureToolMode;
export const WORLD_TOOL_MODES: readonly WorldToolMode[] = [
  ...TERRAIN_TOOL_MODES,
  ...FEATURE_TOOL_MODES,
];

export const isFeatureMode = (m: WorldToolMode): m is FeatureToolMode =>
  (FEATURE_TOOL_MODES as readonly string[]).includes(m);

export interface WorldTool {
  mode: WorldToolMode;
  /** Brush radius in cells. */
  radius: number;
  strength: number;
  /** The region tool has a selected region (the pointer drops its own preview when this turns false). */
  hasRegion?: boolean;
}

export const WORLD_RADIUS_RANGE = { min: 0.5, max: 8, step: 0.5 } as const;
export const WORLD_STRENGTH_RANGE = { min: 1, max: 30, step: 1 } as const;
export const DEFAULT_WORLD_SETTINGS = { radius: 2, strength: 6 } as const;
