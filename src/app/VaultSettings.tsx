import { useState } from 'react';
import { t } from '../i18n';
import type { VaultConfig } from '../model/types';

interface Props {
  vault?: VaultConfig;
  onChange: (vault: VaultConfig | undefined) => void;
  /** Opens the folder picker; resolves to the chosen path or null. */
  onPick: () => Promise<string | null>;
}

/** Project settings: the Obsidian vault folder and the notes folder inside it. */
export function VaultSettings({ vault, onChange, onPick }: Props) {
  const [folder, setFolder] = useState(vault?.notesFolder ?? '');
  const [prev, setPrev] = useState(vault);
  if (prev !== vault) {
    setPrev(vault);
    setFolder(vault?.notesFolder ?? '');
  }
  const pick = async () => {
    const path = await onPick();
    if (path) onChange({ path, notesFolder: vault?.notesFolder ?? '' });
  };
  const commitFolder = () => {
    if (vault && folder !== vault.notesFolder) onChange({ ...vault, notesFolder: folder.trim() });
  };
  return (
    <fieldset className="vault-settings">
      <legend>{t('vault.settings')}</legend>
      <div>
        {t('vault.path')}: <span>{vault?.path || t('vault.pathNone')}</span>
      </div>
      <button onClick={() => void pick()}>{t('vault.choose')}</button>
      {vault && <button onClick={() => onChange(undefined)}>{t('vault.clear')}</button>}
      {vault && (
        <label>
          {t('vault.notesFolder')}
          <input
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            onBlur={commitFolder}
            onKeyDown={(e) => e.key === 'Enter' && commitFolder()}
          />
        </label>
      )}
    </fieldset>
  );
}
