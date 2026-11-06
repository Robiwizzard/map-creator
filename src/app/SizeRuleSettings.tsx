import { t } from '../i18n';
import { SETTLEMENT_SIZES } from '../generators/settlement/settlementStructure';
import { DEFAULT_BATTLEMAP_MAX_SIZE, isSettlementSize } from '../generators/sizeRule';

interface Props {
  battlemapMaxSize?: string;
  onChange: (size: string) => void;
}

/** Project settings: the largest settlement size that is created as a village battlemap. */
export function SizeRuleSettings({ battlemapMaxSize, onChange }: Props) {
  const value = isSettlementSize(battlemapMaxSize) ? battlemapMaxSize : DEFAULT_BATTLEMAP_MAX_SIZE;
  return (
    <fieldset className="vault-settings">
      <legend>{t('sizeRule.title')}</legend>
      <label>
        {t('sizeRule.battlemapMax')}
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {SETTLEMENT_SIZES.map((v) => (
            <option key={v} value={v}>
              {t(`generators.settlement.size.${v}`)}
            </option>
          ))}
        </select>
      </label>
    </fieldset>
  );
}
