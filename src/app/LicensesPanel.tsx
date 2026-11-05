import { useMemo, useState } from 'react';
import { t } from '../i18n';
import type { AssetLibrary } from '../assets/library';
import { collectCredits, formatCredits, hasNonCommercial, licenseUrl } from '../export/credits';
import type { MapDoc } from '../model/types';

interface Props {
  doc: MapDoc;
  library: AssetLibrary | null;
  /** Changes whenever the map is edited, so the list refreshes. */
  rev?: number;
}

/** "Licenses used" panel: grouped credits for the open map and a copy button. */
export function LicensesPanel({ doc, library, rev }: Props) {
  const [includeGm, setIncludeGm] = useState(true);
  const [copied, setCopied] = useState(false);
  const credits = useMemo(
    () => (library ? collectCredits(doc, library, { includeGm }) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, library, includeGm, rev],
  );
  const copy = () => {
    void navigator.clipboard.writeText(formatCredits(credits)).then(() => setCopied(true));
  };
  return (
    <fieldset className="grid-settings licenses-panel">
      <legend>{t('licenses.title')}</legend>
      <label>
        <input
          type="checkbox"
          checked={includeGm}
          onChange={(e) => {
            setIncludeGm(e.target.checked);
            setCopied(false);
          }}
        />
        {t('licenses.includeGm')}
      </label>
      {credits.length === 0 ? (
        <p>{t('licenses.empty')}</p>
      ) : (
        <ul>
          {credits.map((c) => (
            <li key={`${c.license}|${c.author}|${c.source}`}>
              <strong>
                {licenseUrl(c.license) ? (
                  <a href={licenseUrl(c.license)} target="_blank" rel="noreferrer">
                    {c.license}
                  </a>
                ) : (
                  c.license
                )}
              </strong>
              {`: ${c.author} (${t('licenses.assetCount', { count: c.assetIds.length })})`}
            </li>
          ))}
        </ul>
      )}
      {hasNonCommercial(credits) && <p role="note">{t('credits.ncNotice')}</p>}
      <button onClick={copy} disabled={credits.length === 0}>
        {copied ? t('licenses.copied') : t('licenses.copy')}
      </button>
    </fieldset>
  );
}
