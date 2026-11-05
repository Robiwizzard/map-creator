import type { LandmarkType } from '../model/settlement';
import type { Point } from './grid';

/** The settlement drawing tools (ticket 38). */
export type SettlementMode =
  | 'wall'
  | 'gate'
  | 'street'
  | 'block'
  | 'lot'
  | 'splitBlock'
  | 'landmark'
  | 'river'
  | 'lake'
  | 'coast'
  | 'label';

export const SETTLEMENT_MODES: SettlementMode[] = [
  'wall',
  'gate',
  'street',
  'block',
  'lot',
  'splitBlock',
  'landmark',
  'river',
  'lake',
  'coast',
  'label',
];

export interface SettlementTool {
  mode: SettlementMode;
  /** Wall mode: finish the polyline as a closed polygon. */
  closed: boolean;
  /** Landmark mode: the type decides whether it is a click or an outline. */
  landmarkType: LandmarkType;
}

/** How a tool collects input: points then finish, one click, or a dragged line. */
export type PickShape = 'polyline' | 'polygon' | 'click' | 'line';

export function shapeOf(tool: Pick<SettlementTool, 'mode' | 'landmarkType'>): PickShape {
  switch (tool.mode) {
    case 'wall':
    case 'street':
    case 'river':
      return 'polyline';
    case 'block':
    case 'lot':
    case 'lake':
    case 'coast':
      return 'polygon';
    case 'landmark':
      return tool.landmarkType === 'plaza' ? 'polygon' : 'click';
    case 'splitBlock':
      return 'line';
    default:
      return 'click';
  }
}

/** What the canvas hands to the app when a tool finishes. */
export type SettlementPick =
  | { mode: SettlementMode; shape: 'points'; points: Point[] }
  | { mode: SettlementMode; shape: 'click'; point: Point }
  | { mode: 'splitBlock'; shape: 'line'; from: Point; to: Point };

/** Drop points that repeat the previous one (a double-click adds the last point twice). */
export function dedupePoints(points: Point[]): Point[] {
  return points.filter(
    (p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-6,
  );
}

/** Points needed to finish a draft of this shape. */
export const minPoints = (shape: PickShape): number => (shape === 'polygon' ? 3 : 2);

/** Finish a polyline / polygon draft: the pick to report, or null when it is too short. */
export function finishDraft(
  tool: Pick<SettlementTool, 'mode' | 'landmarkType'>,
  draft: Point[],
): SettlementPick | null {
  const shape = shapeOf(tool);
  if (shape !== 'polyline' && shape !== 'polygon') return null;
  const points = dedupePoints(draft);
  return points.length >= minPoints(shape) ? { mode: tool.mode, shape: 'points', points } : null;
}
