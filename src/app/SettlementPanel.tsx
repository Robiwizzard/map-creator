import { t } from '../i18n';
import { SETTLEMENT_MODES, type SettlementMode } from '../editor/settlementTools';
import { ENTERABLE_LOT_TYPES, NON_ENTERABLE_LOT_TYPES } from '../model/lotTypes';
import type { SettlementPatch } from '../model/settlementEdit';
import type {
  Landmark,
  LandmarkType,
  SettlementItem,
  SettlementKey,
  SettlementLabel,
  Street,
  StreetClass,
  WardType,
  WaterBody,
} from '../model/settlement';
import type { Visibility } from '../model/types';

export type SettlementPanelMode = 'off' | 'select' | SettlementMode;

export interface SettlementSettings {
  closed: boolean;
  towers: boolean;
  streetClass: StreetClass;
  riverWidth: number;
  lotType: string;
  landmarkType: LandmarkType;
  landmarkName: string;
  labelText: string;
  labelAngle: number;
}

export const DEFAULT_SETTLEMENT_SETTINGS: SettlementSettings = {
  closed: true,
  towers: true,
  streetClass: 'street',
  riverWidth: 1.5,
  lotType: 'house',
  landmarkType: 'plaza',
  landmarkName: '',
  labelText: '',
  labelAngle: 0,
};

export interface SelectedSettlementItem {
  key: SettlementKey;
  item: SettlementItem;
}

interface Props {
  mode: SettlementPanelMode;
  settings: SettlementSettings;
  selected: SelectedSettlementItem[];
  onMode: (mode: SettlementPanelMode) => void;
  onSettings: (patch: Partial<SettlementSettings>) => void;
  onPatch: (patch: SettlementPatch) => void;
  /** The drawing tools to offer (default: all); world maps offer rivers and labels. */
  modes?: SettlementMode[];
  /** Panel title (default: the settlement title). */
  title?: string;
}

const WARD_TYPES: WardType[] = [
  'market',
  'craft',
  'residential',
  'rich',
  'slum',
  'docks',
  'temple',
  'military',
];
const STREET_CLASSES: StreetClass[] = ['main', 'street', 'alley'];
const LANDMARK_TYPES: LandmarkType[] = [
  'plaza',
  'temple',
  'citadel',
  'market',
  'well',
  'docks',
  'bridge',
  'outline',
  'other',
];

function LotTypeSelect(p: { value: string; onChange: (v: string) => void }) {
  const known = [...ENTERABLE_LOT_TYPES, ...NON_ENTERABLE_LOT_TYPES].includes(p.value);
  return (
    <select value={p.value} onChange={(e) => p.onChange(e.target.value)}>
      {p.value === '' && <option value="" />}
      {!known && p.value !== '' && <option value={p.value}>{p.value}</option>}
      <optgroup label={t('settlement.lot.type.enterable')}>
        {ENTERABLE_LOT_TYPES.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </optgroup>
      <optgroup label={t('settlement.lot.type.other')}>
        {NON_ENTERABLE_LOT_TYPES.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

const common = <T,>(values: T[]): T | '' =>
  values.length && values.every((v) => v === values[0]) ? values[0] : '';

/** Properties of the selected settlement items (lot building type, street class, ...). */
function Properties({ selected, onPatch }: Pick<Props, 'selected' | 'onPatch'>) {
  const of = <T,>(key: SettlementKey) =>
    selected.filter((s) => s.key === key).map((s) => s.item as unknown as T);
  const lots = of<{ buildingType: string }>('lots');
  const streets = of<Street>('streets');
  const rivers = of<{ width: number }>('rivers');
  const labels = of<SettlementLabel>('labels');
  const landmarks = of<Landmark>('landmarks');
  const water = of<WaterBody>('waterBodies');
  const wards = of<{ wardType: WardType }>('wards');
  const walls = of<{ points: unknown[]; towers: unknown[] }>('walls');
  return (
    <>
      <small>{t('settlement.props.title', { count: selected.length })}</small>
      <label className="floor-row">
        {t('settlement.props.visibility')}
        <select
          value={common(selected.map((s) => (s.item as { visibility: Visibility }).visibility))}
          onChange={(e) => onPatch({ visibility: e.target.value as Visibility })}
        >
          <option value="" disabled hidden />
          <option value="player">{t('settlement.props.visibility.player')}</option>
          <option value="gm">{t('settlement.props.visibility.gm')}</option>
        </select>
      </label>
      {lots.length > 0 && (
        <label className="floor-row">
          {t('settlement.lot.type')}
          <LotTypeSelect
            value={common(lots.map((l) => l.buildingType))}
            onChange={(buildingType) => onPatch({ buildingType })}
          />
        </label>
      )}
      {wards.length > 0 && (
        <label className="floor-row">
          {t('settlement.ward.type')}
          <select
            value={common(wards.map((w) => w.wardType))}
            onChange={(e) => onPatch({ wardType: e.target.value as WardType })}
          >
            <option value="" disabled hidden />
            {WARD_TYPES.map((v) => (
              <option key={v} value={v}>
                {t(`settlement.ward.type.${v}`)}
              </option>
            ))}
          </select>
        </label>
      )}
      {streets.length > 0 && (
        <>
          <label className="floor-row">
            {t('settlement.street.class')}
            <select
              value={common(streets.map((s) => s.class))}
              onChange={(e) => onPatch({ class: e.target.value as StreetClass })}
            >
              <option value="" disabled hidden />
              {STREET_CLASSES.map((c) => (
                <option key={c} value={c}>
                  {t(`settlement.street.class.${c}`)}
                </option>
              ))}
            </select>
          </label>
          <WidthInput
            value={common(streets.map((s) => s.width))}
            onChange={(width) => onPatch({ width })}
          />
        </>
      )}
      {rivers.length > 0 && (
        <WidthInput
          value={common(rivers.map((r) => r.width))}
          onChange={(width) => onPatch({ width })}
        />
      )}
      {water.length > 0 && (
        <label className="floor-row">
          {t('settlement.water.kind')}
          <select
            value={common(water.map((w) => w.kind))}
            onChange={(e) => onPatch({ waterKind: e.target.value as 'coast' | 'lake' })}
          >
            <option value="" disabled hidden />
            <option value="lake">{t('settlement.water.kind.lake')}</option>
            <option value="coast">{t('settlement.water.kind.coast')}</option>
          </select>
        </label>
      )}
      {landmarks.length > 0 && (
        <>
          <label className="floor-row">
            {t('settlement.landmark.type')}
            <select
              value={common(landmarks.map((l) => l.type))}
              onChange={(e) => onPatch({ type: e.target.value as LandmarkType })}
            >
              <option value="" disabled hidden />
              {LANDMARK_TYPES.map((v) => (
                <option key={v} value={v}>
                  {t(`settlement.landmark.${v}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="floor-row">
            {t('settlement.landmark.name')}
            <input
              type="text"
              key={landmarks.map((l) => l.id).join()}
              defaultValue={common(landmarks.map((l) => l.name ?? ''))}
              onBlur={(e) => onPatch({ name: e.target.value })}
            />
          </label>
        </>
      )}
      {labels.length > 0 && (
        <>
          <label className="floor-row">
            {t('settlement.label.text')}
            <input
              type="text"
              key={labels.map((l) => l.id).join()}
              defaultValue={common(labels.map((l) => l.text))}
              onBlur={(e) => e.target.value.trim() && onPatch({ text: e.target.value })}
            />
          </label>
          <label className="floor-row">
            {t('settlement.label.angle')}
            <input
              type="number"
              step={15}
              value={common(labels.map((l) => l.angle))}
              onChange={(e) => onPatch({ angle: Number(e.target.value) })}
            />
          </label>
          <label className="floor-row">
            {t('settlement.label.size')}
            <input
              type="number"
              step={0.25}
              min={0.25}
              value={common(labels.map((l) => l.size))}
              onChange={(e) => onPatch({ size: Number(e.target.value) })}
            />
          </label>
        </>
      )}
      {walls.length > 0 && (
        <label className="floor-row">
          <input
            type="checkbox"
            checked={walls.every((w) => w.towers.length >= w.points.length)}
            onChange={(e) => onPatch({ towers: e.target.checked })}
          />
          {t('settlement.wall.towers')}
        </label>
      )}
    </>
  );
}

function WidthInput(p: { value: number | ''; onChange: (w: number) => void }) {
  return (
    <label className="floor-row">
      {t('settlement.width')}
      <input
        type="number"
        step={0.1}
        min={0.1}
        value={p.value}
        onChange={(e) => e.target.value !== '' && p.onChange(Number(e.target.value))}
      />
    </label>
  );
}

/** Settlement tools: draw walls, gates, streets, blocks, lots, landmarks, water and labels. */
export function SettlementPanel(p: Props) {
  const s = p.settings;
  const set = p.onSettings;
  return (
    <fieldset className="grid-settings floor-panel settlement-panel">
      <legend>{p.title ?? t('settlement.title')}</legend>
      <div className="floor-row">
        {(['off', 'select', ...(p.modes ?? SETTLEMENT_MODES)] as SettlementPanelMode[]).map((m) => (
          <button key={m} aria-pressed={p.mode === m} onClick={() => p.onMode(m)}>
            {t(`settlement.tool.${m}`)}
          </button>
        ))}
      </div>
      {p.mode === 'wall' && (
        <>
          <label className="floor-row">
            <input
              type="checkbox"
              checked={s.closed}
              onChange={(e) => set({ closed: e.target.checked })}
            />
            {t('settlement.wall.closed')}
          </label>
          <label className="floor-row">
            <input
              type="checkbox"
              checked={s.towers}
              onChange={(e) => set({ towers: e.target.checked })}
            />
            {t('settlement.wall.towers')}
          </label>
        </>
      )}
      {p.mode === 'street' && (
        <label className="floor-row">
          {t('settlement.street.class')}
          <select
            value={s.streetClass}
            onChange={(e) => set({ streetClass: e.target.value as StreetClass })}
          >
            {STREET_CLASSES.map((c) => (
              <option key={c} value={c}>
                {t(`settlement.street.class.${c}`)}
              </option>
            ))}
          </select>
        </label>
      )}
      {p.mode === 'river' && (
        <WidthInput value={s.riverWidth} onChange={(riverWidth) => set({ riverWidth })} />
      )}
      {(p.mode === 'lot' || p.mode === 'splitBlock') && (
        <label className="floor-row">
          {t('settlement.lot.type')}
          <LotTypeSelect value={s.lotType} onChange={(lotType) => set({ lotType })} />
        </label>
      )}
      {p.mode === 'landmark' && (
        <>
          <label className="floor-row">
            {t('settlement.landmark.type')}
            <select
              value={s.landmarkType}
              onChange={(e) => set({ landmarkType: e.target.value as LandmarkType })}
            >
              {LANDMARK_TYPES.filter((v) => v !== 'outline').map((v) => (
                <option key={v} value={v}>
                  {t(`settlement.landmark.${v}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="floor-row">
            {t('settlement.landmark.name')}
            <input
              type="text"
              value={s.landmarkName}
              onChange={(e) => set({ landmarkName: e.target.value })}
            />
          </label>
        </>
      )}
      {p.mode === 'label' && (
        <>
          <label className="floor-row">
            {t('settlement.label.text')}
            <input
              type="text"
              value={s.labelText}
              onChange={(e) => set({ labelText: e.target.value })}
            />
          </label>
          <label className="floor-row">
            {t('settlement.label.angle')}
            <input
              type="number"
              step={15}
              value={s.labelAngle}
              onChange={(e) => set({ labelAngle: Number(e.target.value) })}
            />
          </label>
        </>
      )}
      {p.mode !== 'off' && p.mode !== 'select' && (
        <small>
          {p.mode === 'gate'
            ? t('settlement.hint.gate')
            : p.mode === 'splitBlock'
              ? t('settlement.hint.split')
              : p.mode === 'label' || (p.mode === 'landmark' && s.landmarkType !== 'plaza')
                ? t('settlement.hint.click')
                : t('settlement.hint.polyline')}
        </small>
      )}
      {p.selected.length > 0 && <Properties selected={p.selected} onPatch={p.onPatch} />}
    </fieldset>
  );
}
