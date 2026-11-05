import { useCallback, useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { readFile } from '@tauri-apps/plugin-fs';
import { t } from '../i18n';
import { MapCanvas } from '../render/MapCanvas';
import { MapTree } from './MapTree';
import { GridSettings } from './GridSettings';
import { BackgroundSettings } from './BackgroundSettings';
import { LayerPanel } from './LayerPanel';
import { AssetLibraryPanel } from './AssetLibraryPanel';
import { AssetImportPanel } from './AssetImportPanel';
import { loadAssetLibrary, type AssetLibrary } from '../assets/library';
import { LevelSwitcher } from './LevelSwitcher';
import { FloorPanel, type FloorMode } from './FloorPanel';
import { WallPanel, type WallMode } from './WallPanel';
import {
  addOpeningCommand,
  addWallCommand,
  deleteWallCommand,
  moveVertexCommand,
  runWallInSession,
} from '../model/walls';
import { snapPoint } from '../editor/snap';
import type { OpeningKind } from '../model/types';
import { paintFloorInSession, FLOOR_PALETTE } from '../model/floor';
import type { BrushSize } from '../editor/floor';
import {
  addLayerInSession,
  deleteLayerCommand,
  layerItemCount,
  moveLayerCommand,
  renameLayerCommand,
  runLayerCommand,
  setLayerVisibilityCommand,
  setLayerVisibleCommand,
} from '../model/layers';
import {
  addLevelInSession,
  levelBelow,
  deleteLevelCommand,
  moveLevelCommand,
  renameLevelCommand,
  runLevelCommand,
} from '../model/levels';
import { importBackgroundInSession, scaleBackgroundInSession } from '../model/background';
import {
  createMap,
  deleteMapInSession,
  loadMap,
  redoActive,
  renameMapInSession,
  setGridInSession,
  undoActive,
} from '../model/mapActions';
import { Autosaver } from '../model/autosave';
import { takeSnapshot } from '../model/snapshot';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { clearLastProject, getLastProject, setLastProject } from '../model/lastProject';
import type { Grid, Visibility } from '../model/types';
import { ProjectSession, createProject, openProject } from '../model/projectIO';
import { createTauriStore } from '../model/tauriStore';

interface Opened {
  session: ProjectSession;
  path: string;
  autosaver: Autosaver;
}

export function App() {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [assetLibrary, setAssetLibrary] = useState<AssetLibrary | null>(null);
  const assetStore = opened?.session.store;
  const [assetRev, setAssetRev] = useState(0);
  const reloadAssets = useCallback(() => setAssetRev((n) => n + 1), []);
  useEffect(() => {
    let cancelled = false;
    loadAssetLibrary(assetStore)
      .then((lib) => !cancelled && setAssetLibrary(lib))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [assetStore, assetRev]);
  const [lastPath, setLastPath] = useState<string | null>(() => getLastProject(localStorage));
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [snap, setSnap] = useState(false);
  const [activeLayers, setActiveLayers] = useState<Record<string, string>>({});
  const [activeLevels, setActiveLevels] = useState<Record<string, string>>({});
  const [showBelow, setShowBelow] = useState(false);
  const [floorMode, setFloorMode] = useState<FloorMode>('off');
  const [brushSize, setBrushSize] = useState<BrushSize>(1);
  const [floorColor, setFloorColor] = useState(FLOOR_PALETTE[0].id);
  const [wallMode, setWallMode] = useState<WallMode>('off');
  const [wallClosed, setWallClosed] = useState(false);
  const [openingKind, setOpeningKind] = useState<OpeningKind>('door');
  const [selectedWall, setSelectedWall] = useState<string | null>(null);
  const [, setRev] = useState(0);

  const show = useCallback((session: ProjectSession, path: string) => {
    setLastProject(localStorage, path);
    setOpened((prev) => {
      prev?.autosaver.dispose();
      return { session, path, autosaver: new Autosaver(session) };
    });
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

  const onSetGrid = (grid: Grid) => {
    if (activeId) void run((s) => setGridInSession(s, activeId, grid));
  };

  const onImportBackground = async () => {
    if (!activeId) return;
    const path = await open({
      filters: [{ name: t('background.import'), extensions: ['png', 'jpg', 'jpeg'] }],
    });
    if (typeof path !== 'string') return;
    await run(async (s) => {
      await importBackgroundInSession(s, activeId, path, await readFile(path));
    });
  };
  const onScaleBackground = (w: number) => {
    if (activeId) void run((s) => scaleBackgroundInSession(s, activeId, w));
  };

  const activeDoc = activeId ? opened?.session.maps.get(activeId) : undefined;
  const level =
    activeDoc?.levels.find((l) => l.id === activeLevels[activeDoc.id]) ?? activeDoc?.levels[0];
  const levelId = level?.id;
  const layerOp = (build: Parameters<typeof runLayerCommand>[2]) => {
    if (activeId) void run((s) => runLayerCommand(s, activeId, build));
  };
  const levelOp = (build: Parameters<typeof runLevelCommand>[2]) => {
    if (activeId) void run((s) => runLevelCommand(s, activeId, build));
  };
  const activeLayerId = activeDoc ? activeLayers[`${activeDoc.id}/${levelId}`] : undefined;
  const floorTool =
    activeDoc?.kind === 'battlemap' && floorMode !== 'off' && wallMode === 'off'
      ? { mode: floorMode, size: brushSize }
      : null;
  const floorHex = FLOOR_PALETTE.find((c) => c.id === floorColor)?.color ?? FLOOR_PALETTE[0].color;
  const wallTool =
    activeDoc?.kind === 'battlemap' && wallMode !== 'off'
      ? { mode: wallMode, closed: wallClosed }
      : null;
  const wallOp = (build: Parameters<typeof runWallInSession>[3]) => {
    if (!activeId) return;
    void run(async (s) => {
      await runWallInSession(s, activeId, { levelId, activeLayerId }, build);
    });
  };
  const onWallDraw = (points: [number, number][], closed: boolean) => {
    if (!activeId) return;
    void run(async (s) => {
      const cmd = await runWallInSession(s, activeId, { levelId, activeLayerId }, (d, w) =>
        addWallCommand(s, d, { ...w, points, closed }),
      );
      setSelectedWall(cmd.wallId);
    });
  };
  const snapFn = (p: [number, number]) =>
    activeDoc ? snapPoint(p, activeDoc.grid, { enabled: snap, mode: 'vertex' }) : p;
  const belowLayers =
    showBelow && activeDoc && levelId ? levelBelow(activeDoc, levelId)?.layers : undefined;
  const onStroke = (cells: string[], erase: boolean) => {
    if (!activeId) return;
    void run((s) =>
      paintFloorInSession(s, activeId, {
        levelId,
        activeLayerId,
        cells,
        fill: erase ? null : { color: floorHex },
      }),
    );
  };
  const onWallDelete = () => {
    const wallId = selectedWall;
    if (!wallId || !opened) return;
    setSelectedWall(null);
    wallOp((d, w) => deleteWallCommand(opened.session, d, { ...w, wallId }));
  };
  const onAddLevel = () => {
    if (!activeId) return;
    void run(async (s) => {
      const doc = await loadMap(s, activeId);
      const lid = await addLevelInSession(
        s,
        activeId,
        t('levels.custom', { n: doc.levels.length + 1 }),
      );
      setActiveLevels((m) => ({ ...m, [activeId]: lid }));
    });
  };
  const onRenameLevel = (id: string) => {
    const cur = activeDoc?.levels.find((l) => l.id === id);
    if (!cur || !opened) return;
    const name = window.prompt(t('levels.rename'), cur.name)?.trim();
    if (name) levelOp((d) => renameLevelCommand(opened.session, d, id, name));
  };
  const onDeleteLevel = (id: string) => {
    const cur = activeDoc?.levels.find((l) => l.id === id);
    if (!cur || !opened || !activeDoc || activeDoc.levels.length <= 1) return;
    if (!window.confirm(t('levels.confirmDelete', { name: cur.name }))) return;
    levelOp((d) => deleteLevelCommand(opened.session, d, id));
  };
  const onAddLayer = () => {
    if (!activeId) return;
    void run(async (s) => {
      const doc = await loadMap(s, activeId);
      const layers = (doc.levels.find((l) => l.id === levelId) ?? doc.levels[0])?.layers ?? [];
      const n = layers.filter((l) => !l.base).length + 1;
      const id = await addLayerInSession(s, activeId, t('layers.custom', { n }), {
        levelId,
        index: Math.max(0, layers.length - 1),
      });
      setActiveLayers((m) => ({ ...m, [`${activeId}/${levelId}`]: id }));
    });
  };
  const onDeleteLayer = (id: string) => {
    if (!activeDoc || !opened) return;
    const count = layerItemCount(activeDoc, id, levelId);
    const name = level?.layers.find((l) => l.id === id)?.name ?? id;
    if (count > 0 && !window.confirm(t('layers.confirmDelete', { name, count }))) return;
    layerOp((d) => deleteLayerCommand(opened.session, d, id, levelId));
  };

  useEffect(() => {
    if (!opened) return;
    const { autosaver } = opened;
    const off = autosaver.onStatus(() => setRev((n) => n + 1));
    const flush = () => void autosaver.flush().catch(() => undefined);
    window.addEventListener('beforeunload', flush);
    let unlisten: (() => void) | undefined;
    getCurrentWindow()
      .onCloseRequested(async () => {
        await autosaver.flush().catch(() => undefined);
      })
      .then((fn) => (unlisten = fn))
      .catch(() => undefined);
    return () => {
      off();
      window.removeEventListener('beforeunload', flush);
      unlisten?.();
    };
  }, [opened]);

  const onSnapshot = async () => {
    if (!opened) return;
    try {
      await opened.autosaver.flush();
      setMessage(t('project.snapshotTaken', { name: await takeSnapshot(opened.session.store) }));
    } catch (e) {
      fail(e);
    }
  };

  const onSave = useCallback(async () => {
    if (!opened) return;
    try {
      await opened.autosaver.flush();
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
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !opened || !activeId) return;
      if (e.key.toLowerCase() === 'g' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        setSnap((v) => !v);
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      const isUndo = key === 'z' && !e.shiftKey;
      const isRedo = key === 'y' || (key === 'z' && e.shiftKey);
      if (!isUndo && !isRedo) return;
      e.preventDefault();
      const s = opened.session;
      (isUndo ? undoActive : redoActive)(s, activeId);
      if (!s.project.maps.some((m) => m.id === activeId)) setActiveId(s.project.rootMap);
      setRev((n) => n + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSave, opened, activeId]);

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
        <button onClick={() => void onSnapshot()} disabled={!opened}>
          {t('project.snapshot')}
        </button>
        <button onClick={() => setSnap((v) => !v)} aria-pressed={snap} disabled={!opened}>
          {t('grid.snap')}
        </button>
        {opened && (
          <span role="status" aria-live="polite" data-save-status={opened.autosaver.status}>
            {t(`save.${opened.autosaver.status}`)}
          </span>
        )}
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
          <div className="sidebar-column">
            <MapTree
              project={opened.session.project}
              activeId={activeId}
              onOpen={(id) => void onOpenMap(id)}
              onCreate={(i) => void onCreateMap(i)}
              onRename={(id, n) => void onRenameMap(id, n)}
              onDelete={(id) => void onDeleteMap(id)}
            />
            {activeDoc && <GridSettings grid={activeDoc.grid} onChange={onSetGrid} />}
            {activeDoc && opened && level && activeDoc.kind === 'battlemap' && (
              <LevelSwitcher
                levels={activeDoc.levels}
                activeId={level.id}
                showBelow={showBelow}
                onActive={(id) => setActiveLevels((m) => ({ ...m, [activeDoc.id]: id }))}
                onAdd={onAddLevel}
                onRename={onRenameLevel}
                onDelete={onDeleteLevel}
                onMove={(id, i) => levelOp((d) => moveLevelCommand(opened.session, d, id, i))}
                onShowBelow={setShowBelow}
              />
            )}
            {activeDoc?.kind === 'battlemap' && (
              <FloorPanel
                mode={floorMode}
                size={brushSize}
                colorId={floorColor}
                onMode={setFloorMode}
                onSize={setBrushSize}
                onColor={setFloorColor}
              />
            )}
            {activeDoc?.kind === 'battlemap' && (
              <WallPanel
                mode={wallMode}
                closed={wallClosed}
                kind={openingKind}
                hasSelection={!!selectedWall}
                onMode={(m) => {
                  setWallMode(m);
                  if (m !== 'off') setFloorMode('off');
                }}
                onClosed={setWallClosed}
                onKind={setOpeningKind}
                onDelete={onWallDelete}
              />
            )}
            {activeDoc && opened && (
              <LayerPanel
                layers={level?.layers ?? []}
                activeId={activeLayers[`${activeDoc.id}/${levelId}`]}
                onActive={(id) =>
                  setActiveLayers((m) => ({ ...m, [`${activeDoc.id}/${levelId}`]: id }))
                }
                onAdd={onAddLayer}
                onRename={(id, n) =>
                  layerOp((d) => renameLayerCommand(opened.session, d, id, n, levelId))
                }
                onDelete={onDeleteLayer}
                onMove={(id, i) =>
                  layerOp((d) => moveLayerCommand(opened.session, d, id, i, levelId))
                }
                onVisible={(id, v) =>
                  layerOp((d) => setLayerVisibleCommand(opened.session, d, id, v, levelId))
                }
                onVisibility={(id, v: Visibility) =>
                  layerOp((d) => setLayerVisibilityCommand(opened.session, d, id, v, levelId))
                }
              />
            )}
            <AssetImportPanel
              store={opened.session.store}
              library={assetLibrary}
              onChanged={reloadAssets}
            />
            <AssetLibraryPanel library={assetLibrary} store={opened?.session.store} />
            {activeDoc && (
              <BackgroundSettings
                background={activeDoc.background}
                onImport={() => void onImportBackground()}
                onScale={onScaleBackground}
              />
            )}
          </div>
        )}
        <main aria-label={t('app.canvasLabel')}>
          {activeDoc && opened && (
            <MapCanvas
              mapId={activeDoc.id}
              grid={activeDoc.grid}
              background={activeDoc.background}
              store={opened.session.store}
              layers={level?.layers}
              belowLayers={belowLayers}
              tool={floorTool}
              toolColor={floorHex}
              onStroke={onStroke}
              wallTool={wallTool}
              snap={snapFn}
              selectedWallId={selectedWall}
              onWallDraw={onWallDraw}
              onVertexMove={(wallId, index, to) =>
                wallOp((d, w) => moveVertexCommand(opened.session, d, { ...w, wallId, index, to }))
              }
              onWallSelect={setSelectedWall}
              onOpening={(point) =>
                wallOp((d, w) =>
                  addOpeningCommand(opened.session, d, { ...w, point, kind: openingKind }),
                )
              }
              onWallDelete={onWallDelete}
            />
          )}
        </main>
      </div>
    </div>
  );
}
