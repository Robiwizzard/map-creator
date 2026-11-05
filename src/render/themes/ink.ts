import type { MapKind } from '../../model/types';

/** Ink & parchment theme for world, continent and settlement maps (spec §1, Phase 2). */
export const INK_THEME = {
  /** Shipped asset id of the tileable parchment texture. */
  parchmentAssetId: 'ink/parchment-01',
  /** Fallback fill while the texture loads, or when it is missing. */
  parchmentColor: 0xe8dcc0,
  inkColor: 0x2b2620,
  /** Stroke widths in grid cells. */
  strokeWidth: { thin: 0.03, base: 0.06, heavy: 0.12 },
  /** Size of one parchment tile in grid cells. */
  parchmentTileCells: 8,
  labelFont: { family: 'Georgia, "Times New Roman", serif', size: 0.5 },
  /** Asset categories that are tinted to the ink colour. */
  tintedCategories: ['symbol', 'decoration'] as readonly string[],
} as const;

/** Battlemaps keep their painterly look; every other scale is ink & parchment. */
export const usesInkTheme = (kind: MapKind | undefined): boolean =>
  kind !== undefined && kind !== 'battlemap';

/** Tint for an asset sprite: the ink colour for symbols/decorations on ink maps, else undefined. */
export function inkTint(kind: MapKind | undefined, category: string): number | undefined {
  return usesInkTheme(kind) && INK_THEME.tintedCategories.includes(category)
    ? INK_THEME.inkColor
    : undefined;
}
