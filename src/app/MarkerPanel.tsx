import { useState } from 'react';
import { t } from '../i18n';
import { MARKER_ICONS, targetMapId, type MarkerPatch } from '../model/markers';
import { SETTLEMENT_SIZES } from '../generators/settlement/settlementStructure';
import { FEATURE_GENERATORS } from '../generators/lazyMarker';
import { isSettlementSize } from '../generators/sizeRule';
import type { GmNote, MapKind, MapRef, Marker, Visibility } from '../model/types';

export type MarkerMode = 'off' | 'marker' | 'note';
const KINDS: MapKind[] = ['battlemap', 'settlement', 'continent', 'world'];
const NEW_CHILD = '__new__';

interface Props {
  mode: MarkerMode;
  maps: MapRef[];
  selectedMarkers: Marker[];
  selectedNotes: GmNote[];
  /** Asset ids of icons (tag "marker-icon") that can be used as marker icons. */
  iconAssetIds?: string[];
  onMode: (mode: MarkerMode) => void;
  onPatch: (patch: MarkerPatch) => void;
  onCreateChild: (name: string, kind: MapKind) => void;
  /** World maps: "Create continent map…" (an empty linked continent map) for the selected marker. */
  onCreateContinentMap?: () => void;
  /** World maps: "Create settlement map…" (size rule + lazy flow) for the selected settlement marker. */
  onCreateSettlementMap?: () => void;
  /** Continent maps: markers may generate a cave, ruins, camp or forest clearing (ticket 53). */
  featureGenerators?: boolean;
  onNoteText: (text: string) => void;
}

const settlementSize = (m: Marker) =>
  isSettlementSize(m.lazy?.params.size) ? (m.lazy!.params.size as string) : 'town';

/** Marker / GM note tools plus the properties of the selected markers and notes. */
export function MarkerPanel(p: Props) {
  const first = p.selectedMarkers[0];
  const [creating, setCreating] = useState(false);
  const [childName, setChildName] = useState('');
  const [childKind, setChildKind] = useState<MapKind>('battlemap');
  const mixed = (pick: (m: Marker) => unknown) =>
    p.selectedMarkers.some((m) => pick(m) !== pick(first));
  const note = p.selectedNotes[0];
  const modes: MarkerMode[] = ['off', 'marker', 'note'];
  return (
    <fieldset className="grid-settings floor-panel object-panel">
      <legend>{t('markers.title')}</legend>
      <div className="floor-row">
        {modes.map((m) => (
          <button key={m} aria-pressed={p.mode === m} onClick={() => p.onMode(m)}>
            {t(`markers.tool.${m}`)}
          </button>
        ))}
      </div>
      {p.mode === 'marker' && <small>{t('markers.placing')}</small>}
      {p.mode === 'note' && <small>{t('notes.placing')}</small>}
      {first && (
        <div className="object-props">
          <strong>{t('markers.props.title', { count: p.selectedMarkers.length })}</strong>
          <label>
            {t('markers.props.label')}
            <input
              type="text"
              key={`l-${first.id}-${first.label}`}
              defaultValue={mixed((m) => m.label) ? '' : (first.label ?? '')}
              onBlur={(e) => {
                if (e.target.value !== (first.label ?? '')) p.onPatch({ label: e.target.value });
              }}
            />
          </label>
          <label>
            {t('markers.props.icon')}
            <select
              value={mixed((m) => m.icon) ? '' : (first.icon ?? 'pin')}
              onChange={(e) => p.onPatch({ icon: e.target.value })}
            >
              {mixed((m) => m.icon) && <option value="" disabled />}
              {MARKER_ICONS.map((i) => (
                <option key={i} value={i}>
                  {t(`markers.icon.${i}`)}
                </option>
              ))}
              {!!p.iconAssetIds?.length && (
                <optgroup label={t('markers.icon.group.assets')}>
                  {p.iconAssetIds.map((id) => (
                    <option key={id} value={id}>
                      {id.slice(id.indexOf('/') + 1)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          <label>
            {t('markers.props.target')}
            <select
              disabled={p.selectedMarkers.some((m) => m.lazy)}
              value={creating ? NEW_CHILD : mixed((m) => m.target) ? '' : (first.target ?? '')}
              onChange={(e) => {
                if (e.target.value === NEW_CHILD) setCreating(true);
                else {
                  setCreating(false);
                  p.onPatch({ target: e.target.value || null });
                }
              }}
            >
              {mixed((m) => m.target) && <option value="" disabled />}
              <option value="">{t('markers.props.noTarget')}</option>
              {p.maps.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
              {first.target && !p.maps.some((m) => m.id === targetMapId(first.target)) && (
                <option value={first.target}>{first.target}</option>
              )}
              {p.selectedMarkers.length === 1 && (
                <option value={NEW_CHILD}>{t('markers.props.newChild')}</option>
              )}
            </select>
          </label>
          {creating && p.selectedMarkers.length === 1 && !first.lazy && (
            <div className="floor-row">
              <input
                type="text"
                value={childName}
                placeholder={t('markers.props.newChildName')}
                aria-label={t('markers.props.newChildName')}
                onChange={(e) => setChildName(e.target.value)}
              />
              <select
                value={childKind}
                aria-label={t('markers.props.newChildKind')}
                onChange={(e) => setChildKind(e.target.value as MapKind)}
              >
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`markers.props.kind.${k}`)}
                  </option>
                ))}
              </select>
              <button
                disabled={!childName.trim()}
                onClick={() => {
                  p.onCreateChild(childName.trim(), childKind);
                  setCreating(false);
                  setChildName('');
                }}
              >
                {t('project.create')}
              </button>
            </div>
          )}
          {p.selectedMarkers.length === 1 && p.onCreateContinentMap && !first.target && (
            <div className="floor-row">
              <button onClick={p.onCreateContinentMap}>{t('world.link.continent')}</button>
              {first.size && p.onCreateSettlementMap && (
                <button onClick={p.onCreateSettlementMap}>{t('world.link.settlement')}</button>
              )}
            </div>
          )}
          {p.selectedMarkers.every((m) => m.lazy?.generator === 'settlement') ? (
            <>
              <label>
                {t('markers.settlement.size')}
                <select
                  value={mixed((m) => m.lazy?.params.size) ? '' : settlementSize(first)}
                  onChange={(e) =>
                    p.onPatch({
                      lazy: { generator: 'settlement', params: { size: e.target.value } },
                    })
                  }
                >
                  {mixed((m) => m.lazy?.params.size) && <option value="" disabled />}
                  {SETTLEMENT_SIZES.map((v) => (
                    <option key={v} value={v}>
                      {t(`generators.settlement.size.${v}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('markers.settlement.createAs')}
                <select
                  value={mixed((m) => m.sizeOverride) ? '' : (first.sizeOverride ?? '')}
                  onChange={(e) =>
                    p.onPatch({
                      sizeOverride: (e.target.value || null) as Marker['sizeOverride'] | null,
                    })
                  }
                >
                  {mixed((m) => m.sizeOverride) && <option value="" disabled />}
                  <option value="">{t('markers.settlement.createAs.auto')}</option>
                  <option value="battlemap">{t('markers.settlement.createAs.battlemap')}</option>
                  <option value="settlement">{t('markers.settlement.createAs.settlement')}</option>
                </select>
              </label>
              <button onClick={() => p.onPatch({ lazy: null, sizeOverride: null })}>
                {t('markers.settlement.remove')}
              </button>
            </>
          ) : (
            <button
              disabled={creating || p.selectedMarkers.some((m) => m.target || m.lazy)}
              onClick={() =>
                p.onPatch({ lazy: { generator: 'settlement', params: { size: 'town' } } })
              }
            >
              {t('markers.settlement.make')}
            </button>
          )}
          {p.featureGenerators &&
            (p.selectedMarkers.every((m) =>
              (FEATURE_GENERATORS as readonly string[]).includes(m.lazy?.generator ?? ''),
            ) ? (
              <button onClick={() => p.onPatch({ lazy: null })}>
                {t('markers.feature.remove')}
              </button>
            ) : (
              !p.selectedMarkers.some((m) => m.target || m.lazy) && (
                <div className="floor-row">
                  {FEATURE_GENERATORS.map((g) => (
                    <button
                      key={g}
                      onClick={() => p.onPatch({ lazy: { generator: g, params: {} } })}
                    >
                      {t(`markers.feature.make.${g}`)}
                    </button>
                  ))}
                </div>
              )
            ))}
          <label>
            {t('markers.props.note')}
            <input
              type="text"
              key={`n-${first.id}-${first.note}`}
              placeholder={t('markers.props.notePlaceholder')}
              defaultValue={mixed((m) => m.note) ? '' : (first.note ?? '')}
              onBlur={(e) => {
                if (e.target.value !== (first.note ?? '')) p.onPatch({ note: e.target.value });
              }}
            />
          </label>
          <label>
            {t('markers.props.visibility')}
            <select
              value={mixed((m) => m.visibility) ? '' : first.visibility}
              onChange={(e) => p.onPatch({ visibility: e.target.value as Visibility })}
            >
              {mixed((m) => m.visibility) && <option value="" disabled />}
              <option value="player">{t('markers.props.visibility.player')}</option>
              <option value="gm">{t('markers.props.visibility.gm')}</option>
            </select>
          </label>
        </div>
      )}
      {note && (
        <div className="object-props">
          <strong>{t('notes.props.title', { count: p.selectedNotes.length })}</strong>
          <label>
            {t('notes.props.text')}
            <textarea
              key={`t-${note.id}-${note.text}`}
              defaultValue={note.text}
              onBlur={(e) => {
                if (e.target.value !== note.text) p.onNoteText(e.target.value);
              }}
            />
          </label>
        </div>
      )}
    </fieldset>
  );
}
