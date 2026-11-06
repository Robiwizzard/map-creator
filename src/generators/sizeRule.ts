import { SETTLEMENT_SIZES, type SettlementSize } from './settlement/settlementStructure';

export type SettlementMapKind = 'settlement' | 'battlemap';

/** Largest size that still becomes a battlemap (README decision: hamlet and village). */
export const DEFAULT_BATTLEMAP_MAX_SIZE: SettlementSize = 'village';

export const isSettlementSize = (v: unknown): v is SettlementSize =>
  (SETTLEMENT_SIZES as readonly unknown[]).includes(v);

/**
 * The size rule: sizes up to and including `battlemapMax` become a village battlemap, larger
 * ones a settlement map. A per-marker `override` wins over the rule. Unknown values fall back
 * to the defaults.
 */
export function mapKindForSettlement(
  size: SettlementSize,
  override?: SettlementMapKind | null,
  battlemapMax?: string | null,
): SettlementMapKind {
  if (override === 'settlement' || override === 'battlemap') return override;
  const max = isSettlementSize(battlemapMax) ? battlemapMax : DEFAULT_BATTLEMAP_MAX_SIZE;
  return SETTLEMENT_SIZES.indexOf(size) <= SETTLEMENT_SIZES.indexOf(max)
    ? 'battlemap'
    : 'settlement';
}
