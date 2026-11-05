import { useMemo } from 'react';
import { t } from '../i18n';
import type { AssetLibrary } from '../assets/library';
import { CODE_NOTICES, buildCreditsScreen } from '../assets/creditsScreen';
import { licenseUrl } from '../export/credits';

interface Props {
  library: AssetLibrary | null;
  onClose: () => void;
}

const isUrl = (s: string) => /^https?:\/\//i.test(s);

/** Help -> Credits: every shipped asset by author and license, plus third-party code notices. */
export function CreditsScreen({ library, onClose }: Props) {
  const authors = useMemo(() => (library ? buildCreditsScreen(library) : []), [library]);
  return (
    <div className="credits-screen" role="dialog" aria-label={t('credits.screen.title')}>
      <h2>{t('credits.screen.title')}</h2>
      <button onClick={onClose}>{t('credits.screen.close')}</button>
      <h3>{t('credits.screen.assets')}</h3>
      {authors.length === 0 && <p>{t('credits.screen.empty')}</p>}
      {authors.map((a) => (
        <section key={a.author}>
          <h4>
            {a.author} ({t('licenses.assetCount', { count: a.assetCount })})
          </h4>
          {a.licenses.map((l) => (
            <div key={l.license}>
              <strong>
                {licenseUrl(l.license) ? (
                  <a href={licenseUrl(l.license)} target="_blank" rel="noreferrer">
                    {l.license}
                  </a>
                ) : (
                  l.license
                )}
              </strong>
              {l.packs.map((p) => (
                <details key={p.pack}>
                  <summary>
                    {p.pack} ({t('licenses.assetCount', { count: p.assetIds.length })})
                  </summary>
                  <p>
                    {p.sources.map((s) =>
                      isUrl(s) ? (
                        <a key={s} href={s} target="_blank" rel="noreferrer">
                          {s}{' '}
                        </a>
                      ) : (
                        <span key={s}>{s} </span>
                      ),
                    )}
                  </p>
                  <ul>
                    {p.assetIds.map((id) => (
                      <li key={id}>{id}</li>
                    ))}
                  </ul>
                </details>
              ))}
            </div>
          ))}
        </section>
      ))}
      <h3>{t('credits.screen.code')}</h3>
      {CODE_NOTICES.length === 0 && <p>{t('credits.screen.codePlaceholder')}</p>}
      {CODE_NOTICES.map((n) => (
        <details key={n.name}>
          <summary>
            {n.name} ({n.license})
          </summary>
          <pre>{n.text}</pre>
        </details>
      ))}
    </div>
  );
}
