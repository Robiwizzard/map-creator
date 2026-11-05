import { useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { readDir, readFile } from '@tauri-apps/plugin-fs';
import { t } from '../i18n';
import { ASSET_CATEGORIES, type AssetCategory, type AssetEntry } from '../assets/manifest';
import {
  COMMON_LICENSES,
  DEFAULT_PX_PER_CELL,
  importPack,
  loadPackEntries,
  PackExistsError,
  saveManifest,
} from '../assets/byoImport';
import type { AssetLibrary } from '../assets/library';
import type { ProjectStore } from '../model/projectStore';

interface Props {
  store: ProjectStore;
  library: AssetLibrary | null;
  /** Called after the project's assets changed so the library can reload. */
  onChanged: () => void;
}

const csv = (v: string) =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const num = (v: string, fallback: number) => (Number(v) > 0 ? Number(v) : fallback);

function EntryEditor({
  entry,
  onChange,
}: {
  entry: AssetEntry;
  onChange: (e: AssetEntry) => void;
}) {
  const set = (patch: Partial<AssetEntry>) => onChange({ ...entry, ...patch });
  return (
    <li className="asset-entry-editor">
      <strong>{entry.file}</strong>
      <label>
        {t('assets.field.id')}
        <input value={entry.id} onChange={(e) => set({ id: e.target.value })} />
      </label>
      <label>
        {t('assets.field.category')}
        <select
          value={entry.category}
          onChange={(e) => set({ category: e.target.value as AssetCategory })}
        >
          {ASSET_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t(`assets.category.${c}`)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('assets.field.tags')}
        <input
          defaultValue={entry.tags.join(', ')}
          onBlur={(e) => set({ tags: csv(e.target.value) })}
        />
      </label>
      <label>
        {t('assets.field.biomes')}
        <input
          defaultValue={entry.biomes.join(', ')}
          onBlur={(e) => set({ biomes: csv(e.target.value) })}
        />
      </label>
      <label>
        {t('assets.field.cultures')}
        <input
          defaultValue={entry.cultures.join(', ')}
          onBlur={(e) => set({ cultures: csv(e.target.value) })}
        />
      </label>
      <label>
        {t('assets.field.footprint')}
        <input
          type="number"
          min={1}
          value={entry.footprint[0]}
          onChange={(e) => set({ footprint: [num(e.target.value, 1), entry.footprint[1]] })}
        />
        <input
          type="number"
          min={1}
          value={entry.footprint[1]}
          onChange={(e) => set({ footprint: [entry.footprint[0], num(e.target.value, 1)] })}
        />
      </label>
      <label>
        {t('assets.field.pxPerCell')}
        <input
          type="number"
          min={1}
          value={entry.pxPerCell}
          onChange={(e) => set({ pxPerCell: num(e.target.value, DEFAULT_PX_PER_CELL) })}
        />
      </label>
      <label>
        {t('assets.field.license')}
        <input
          list="asset-licenses"
          value={entry.license}
          onChange={(e) => set({ license: e.target.value })}
        />
      </label>
      <label>
        {t('assets.field.author')}
        <input value={entry.author} onChange={(e) => set({ author: e.target.value })} />
      </label>
    </li>
  );
}

/** "Import asset folder" dialog and per-pack manifest editor. */
export function AssetImportPanel({ store, library, onChanged }: Props) {
  const [importing, setImporting] = useState(false);
  const [pack, setPack] = useState('');
  const [pxPerCell, setPxPerCell] = useState(String(DEFAULT_PX_PER_CELL));
  const [license, setLicense] = useState('');
  const [author, setAuthor] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [editDir, setEditDir] = useState('');
  const [entries, setEntries] = useState<AssetEntry[] | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const packDirs = [
    ...new Set(
      [...(library?.assets.values() ?? [])].filter((a) => a.origin === 'project').map((a) => a.dir),
    ),
  ].sort();

  useEffect(() => {
    if (!editDir) {
      setEntries(null);
      return;
    }
    let cancelled = false;
    loadPackEntries(store, editDir)
      .then((e) => !cancelled && setEntries(e))
      .catch(() => !cancelled && setEntries(null));
    return () => {
      cancelled = true;
    };
  }, [store, editDir, reloadKey]);

  const onImport = async () => {
    if (!pack.trim() || !license.trim() || !author.trim()) {
      setMessage(t('assets.import.required'));
      return;
    }
    try {
      const folder = await open({ directory: true });
      if (typeof folder !== 'string') return;
      const sep = folder.replace(/[\\/]+$/, '');
      const names = (await readDir(folder)).filter((e) => e.isFile && /\.png$/i.test(e.name));
      const files = [];
      for (const n of names) files.push({ name: n.name, data: await readFile(`${sep}/${n.name}`) });
      const res = await importPack(store, files, {
        pack,
        pxPerCell: num(pxPerCell, DEFAULT_PX_PER_CELL),
        license,
        author,
      });
      setMessage(t('assets.import.done', { count: res.entries.length, dir: res.dir }));
      setImporting(false);
      setEditDir(res.dir);
      setReloadKey((k) => k + 1);
      onChanged();
    } catch (err) {
      setMessage(
        err instanceof PackExistsError
          ? t('assets.import.exists', { pack })
          : t('assets.import.failed'),
      );
    }
  };

  const onSave = async () => {
    if (!entries) return;
    try {
      await saveManifest(store, editDir, entries);
      setMessage(t('assets.edit.saved'));
      onChanged();
    } catch {
      setMessage(t('assets.edit.invalid'));
    }
  };

  const setEntry = (i: number, e: AssetEntry) =>
    setEntries((list) => list && list.map((x, j) => (j === i ? e : x)));

  return (
    <fieldset className="grid-settings asset-import">
      <legend>{t('assets.import.title')}</legend>
      <datalist id="asset-licenses">
        {COMMON_LICENSES.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
      <button onClick={() => setImporting((v) => !v)}>{t('assets.import.command')}</button>
      {importing && (
        <div className="asset-import-form">
          <label>
            {t('assets.import.packName')}
            <input value={pack} onChange={(e) => setPack(e.target.value)} />
          </label>
          <label>
            {t('assets.field.pxPerCell')}
            <input
              type="number"
              min={1}
              value={pxPerCell}
              onChange={(e) => setPxPerCell(e.target.value)}
            />
          </label>
          <label>
            {t('assets.field.license')}
            <input
              list="asset-licenses"
              value={license}
              onChange={(e) => setLicense(e.target.value)}
            />
          </label>
          <label>
            {t('assets.field.author')}
            <input value={author} onChange={(e) => setAuthor(e.target.value)} />
          </label>
          <small>{t('assets.import.userSuppliedHint')}</small>
          <button onClick={() => void onImport()}>{t('assets.import.choose')}</button>
        </div>
      )}
      {packDirs.length > 0 && (
        <label>
          {t('assets.edit.pack')}
          <select value={editDir} onChange={(e) => setEditDir(e.target.value)}>
            <option value="">{t('assets.edit.none')}</option>
            {packDirs.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
      )}
      {entries && (
        <>
          <ul className="asset-entry-list">
            {entries.map((e, i) => (
              <EntryEditor
                key={`${editDir}/${e.file}`}
                entry={e}
                onChange={(n) => setEntry(i, n)}
              />
            ))}
          </ul>
          <button onClick={() => void onSave()}>{t('assets.edit.save')}</button>
        </>
      )}
      {message && <small role="status">{message}</small>}
    </fieldset>
  );
}
