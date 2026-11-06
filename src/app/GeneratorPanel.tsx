import { useEffect, useMemo, useState } from 'react';
import { t } from '../i18n';
import {
  GeneratorRun,
  type AnyGenerator,
  type AssetLookup,
  type ParamField,
} from '../generators/framework';
import type { Area } from '../generators/area';
import type { ProjectSession } from '../model/projectIO';
import type { Layer, MapDoc } from '../model/types';

interface Props {
  generators: AnyGenerator[];
  session: ProjectSession;
  doc: MapDoc;
  levelId: string;
  library: AssetLookup;
  /** Project setting, copied into a generator's own `commercialSafeOnly` param (if it has one). */
  commercialSafeOnly?: boolean;
  /** The selected room or area, passed to generators as `ctx.area`. */
  area?: Area | null;
  /** Temporary overlay layers (empty when there is no preview). */
  onPreview: (layers: Layer[]) => void;
  /** Called after Accept ran the command, so the caller can save. */
  onAccepted: () => void;
  onError: (e: unknown) => void;
  /** First click on a lazy marker in Edit mode: a fixed generator with its params, previewed at once. */
  pending?: { generatorId: string; params: object; onCancel: () => void };
}

function Field(p: {
  field: ParamField;
  value: unknown;
  onChange: (v: number | boolean | string) => void;
}) {
  const { field } = p;
  const label = t(field.labelKey);
  if (field.type === 'boolean')
    return (
      <label>
        <input
          type="checkbox"
          checked={Boolean(p.value)}
          onChange={(e) => p.onChange(e.target.checked)}
        />
        {label}
      </label>
    );
  if (field.type === 'select')
    return (
      <label>
        {label}
        <select value={String(p.value)} onChange={(e) => p.onChange(e.target.value)}>
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {t(o.labelKey)}
            </option>
          ))}
        </select>
      </label>
    );
  if (field.type === 'text')
    return (
      <label>
        {label}
        <input
          type="text"
          value={String(p.value ?? '')}
          onChange={(e) => p.onChange(e.target.value)}
        />
      </label>
    );
  return (
    <label>
      {label}
      <input
        type="number"
        min={field.min}
        max={field.max}
        step={field.step}
        value={Number(p.value)}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) p.onChange(v);
        }}
      />
    </label>
  );
}

/** Generator controls from a params schema, with seed, Re-roll, Preview, Accept and Cancel. */
export function GeneratorPanel(p: Props) {
  const generators = p.generators.filter((g) => !g.mapKinds || g.mapKinds.includes(p.doc.kind));
  const [genId, setGenId] = useState(p.pending?.generatorId ?? generators[0]?.id);
  const gen = generators.find((g) => g.id === genId);
  const [, setRev] = useState(0);
  const bump = () => setRev((n) => n + 1);
  const run = useMemo(
    () =>
      gen
        ? new GeneratorRun(
            gen,
            {
              session: p.session,
              doc: p.doc,
              levelId: p.levelId,
              library: p.library,
              area: p.area ?? undefined,
            },
            undefined,
            p.pending && gen?.id === p.pending.generatorId ? { ...p.pending.params } : undefined,
          )
        : null,
    // A new run (and seed) per generator, map and level.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gen, p.session, p.doc, p.levelId, p.area],
  );
  // Keep the generator's commercial-safe param in step with the project toggle.
  const safe = p.commercialSafeOnly ?? false;
  if (
    run &&
    'commercialSafeOnly' in (run.params as object) &&
    (run.params as { commercialSafeOnly?: boolean }).commercialSafeOnly !== safe
  )
    run.setParams({ ...(run.params as object), commercialSafeOnly: safe } as never);
  const { onPreview } = p;
  useEffect(() => () => onPreview([]), [onPreview, run]);
  const autoPreview = !!p.pending;
  useEffect(() => {
    if (!autoPreview || !run) return;
    try {
      run.preview();
      onPreview(run.previewLayers());
    } catch (e) {
      p.onError(e);
    }
    bump();
    // Once per run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, autoPreview]);
  if (!gen || !run) return null;

  const show = () => {
    try {
      run.preview();
      p.onPreview(run.previewLayers());
    } catch (e) {
      p.onError(e);
    }
    bump();
  };
  const cancel = () => {
    run.cancel();
    p.onPreview([]);
    bump();
  };

  return (
    <fieldset className="grid-settings floor-panel generator-panel">
      <legend>{t('generators.title')}</legend>
      {generators.length > 1 && (
        <select value={gen.id} disabled={!!p.pending} onChange={(e) => setGenId(e.target.value)}>
          {generators.map((g) => (
            <option key={g.id} value={g.id}>
              {t(g.nameKey)}
            </option>
          ))}
        </select>
      )}
      {gen.paramsSchema.map((f) => (
        <Field
          key={f.key}
          field={f}
          value={(run.params as Record<string, unknown>)[f.key]}
          onChange={(v) => {
            run.setParams({ ...(run.params as object), [f.key]: v });
            p.onPreview([]);
            bump();
          }}
        />
      ))}
      <label>
        {t('generators.seed')}
        <input
          type="text"
          value={run.seed}
          onChange={(e) => {
            run.setSeed(e.target.value);
            p.onPreview([]);
            bump();
          }}
        />
      </label>
      <div className="floor-row">
        <button onClick={() => void navigator.clipboard?.writeText(run.seed)}>
          {t('generators.copySeed')}
        </button>
        <button
          onClick={() => {
            run.reroll();
            show();
          }}
        >
          {t('generators.reroll')}
        </button>
        <button onClick={show}>{t('generators.preview')}</button>
      </div>
      {((run.output as { warnings?: string[] } | null)?.warnings ?? []).map((w) => (
        <p key={w} role="alert">
          {w}
        </p>
      ))}
      <div className="floor-row">
        <button
          disabled={!run.output}
          onClick={() => {
            try {
              run.accept();
              p.onPreview([]);
              p.onAccepted();
            } catch (e) {
              p.onError(e);
            }
            bump();
          }}
        >
          {t('generators.accept')}
        </button>
        {p.pending ? (
          <button
            onClick={() => {
              cancel();
              p.pending?.onCancel();
            }}
          >
            {t('lazy.cancel')}
          </button>
        ) : (
          <button disabled={!run.output} onClick={cancel}>
            {t('generators.cancel')}
          </button>
        )}
      </div>
    </fieldset>
  );
}
