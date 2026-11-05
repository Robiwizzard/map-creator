import { useCallback, useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { t } from '../i18n';
import { MapCanvas } from '../render/MapCanvas';
import { MapTree } from './MapTree';
import { createMap, deleteMapInSession, loadMap, renameMapInSession } from '../model/mapActions';
import { clearLastProject, getLastProject, setLastProject } from '../model/lastProject';
import { ProjectSession, createProject, openProject } from '../model/projectIO';
import { createTauriStore } from '../model/tauriStore';

interface Opened {
  session: ProjectSession;
  path: string;
}

export function App() {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [lastPath, setLastPath] = useState<string | null>(() => getLastProject(localStorage));
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [, setRev] = useState(0);

  const show = useCallback((session: ProjectSession, path: string) => {
    setLastProject(localStorage, path);
    setOpened({ session, path });
    setActiveId(session.project.rootMap);
    setLastPath(path);
    setMessage(null);
  }, []);

  const fail = (e: unknown) => setMessage(e instanceof Error ? e.message : String(e));

  const openAt = useCallback(
    async (path: string) => {
      try {
        show(await openProject(createTauriStore(path)), path);
      } catch (e) {
        clearLastProject(localStorage);
        setLastPath(null);
        fail(e);
      }
    },
    [show],
  );

  const onOpen = async () => {
    const path = await open({ directory: true });
    if (typeof path === 'string') await openAt(path);
  };

  const onCreate = async () => {
    const path = await open({ directory: true });
    if (typeof path !== 'string' || !name.trim()) return;
    try {
      show(await createProject(createTauriStore(path), name.trim()), path);
      setNaming(false);
      setName('');
    } catch (e) {
      fail(e);
    }
  };

  const run = async (fn: (session: ProjectSession) => Promise<void>) => {
    if (!opened) return;
    try {
      await fn(opened.session);
    } catch (e) {
      fail(e);
    }
    setRev((n) => n + 1);
  };

  const onOpenMap = (id: string) =>
    run(async (s) => {
      await loadMap(s, id);
      setActiveId(id);
    });
  const onCreateMap = (input: Parameters<typeof createMap>[1]) =>
    run(async (s) => {
      const ref = await createMap(s, input);
      setActiveId(ref.id);
    });
  const onRenameMap = (id: string, name: string) => run((s) => renameMapInSession(s, id, name));
  const onDeleteMap = (id: string) =>
    run(async (s) => {
      await deleteMapInSession(s, id);
      if (!s.project.maps.some((m) => m.id === activeId)) setActiveId(s.project.rootMap);
    });

  const onSave = useCallback(async () => {
    if (!opened) return;
    try {
      await opened.session.save();
      setMessage(t('project.saved'));
    } catch (e) {
      fail(e);
    }
  }, [opened]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void onSave();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSave]);

  const mapName = opened?.session.project.maps.find((m) => m.id === activeId)?.name;
  useEffect(() => {
    document.title = mapName
      ? t('project.titleWithMap', { map: mapName, app: t('app.title') })
      : t('app.title');
  }, [mapName]);

  return (
    <div className="shell">
      <header>
        <strong>{mapName ?? t('app.title')}</strong>
        <button onClick={() => setNaming(true)}>{t('project.new')}</button>
        <button onClick={() => void onOpen()}>{t('project.open')}</button>
        <button onClick={() => void onSave()} disabled={!opened}>
          {t('project.save')}
        </button>
        {!opened && lastPath && (
          <button onClick={() => void openAt(lastPath)}>
            {t('project.reopenLast', { path: lastPath })}
          </button>
        )}
        {naming && (
          <span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('project.nameLabel')}
              aria-label={t('project.nameLabel')}
            />
            <button onClick={() => void onCreate()}>{t('project.create')}</button>
            <button onClick={() => setNaming(false)}>{t('project.cancel')}</button>
          </span>
        )}
        {message && <span role="status">{message}</span>}
      </header>
      <div className="body">
        {opened && activeId && (
          <MapTree
            project={opened.session.project}
            activeId={activeId}
            onOpen={(id) => void onOpenMap(id)}
            onCreate={(i) => void onCreateMap(i)}
            onRename={(id, n) => void onRenameMap(id, n)}
            onDelete={(id) => void onDeleteMap(id)}
          />
        )}
        <main aria-label={t('app.canvasLabel')}>
          <MapCanvas />
        </main>
      </div>
    </div>
  );
}
