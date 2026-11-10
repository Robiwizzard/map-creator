import { useCallback, useEffect, useMemo, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import {
  canPickProjectFolder,
  pickFile,
  pickProjectFolder,
  type PickedProjectFolder,
} from './pickFiles';
import { t } from '../i18n';
import { MapCanvas } from '../render/MapCanvas';
import { MapTree } from './MapTree';
import { ViewBar } from './ViewBar';
import {
  breadcrumbs,
  filterLayersForPlayer,
  filterMarkersForPlayer,
  markersOnLevel,
  parseTarget,
} from '../model/visibility';
import { GridSettings } from './GridSettings';
import { VaultSettings } from './VaultSettings';
import { SizeRuleSettings } from './SizeRuleSettings';
import { BackgroundSettings } from './BackgroundSettings';
import { LayerPanel } from './LayerPanel';
import { AssetLibraryPanel, ASSET_DRAG_TYPE } from './AssetLibraryPanel';
import { CreditsScreen } from './CreditsScreen';
import { isCommercialSafe } from '../assets/browse';
import { ObjectPanel, type ObjectMode } from './ObjectPanel';
import { LightPanel } from './LightPanel';
import { SettlementPanel } from './SettlementPanel';
import { useSettlementEditor } from './useSettlementEditor';
import { WorldPanel } from './WorldPanel';
import { useWorldEditor } from './useWorldEditor';
import {
  createContinentMapForMarker,
  createSettlementMapForMarker,
} from '../generators/world/worldMarkerEdit';
import {
  worldDeleteBurgsAndItems,
  worldMarkerPatchCommand,
  worldMoveBurgsAndItems,
} from './worldComposite';
import { GeneratorPanel } from './GeneratorPanel';
import { AreaPanel, type AreaPanelMode } from './AreaPanel';
import {
  AreaError,
  polygonAreaFrom,
  strokeArea,
  rectArea,
  selectRoom,
  wandArea,
  type Area,
} from '../generators/area';
import { listGenerators } from '../generators/framework';
import {
  cancelLazy,
  finalizeLazy,
  isLazyMarker,
  openLazyMarker,
  type PendingLazy,
} from '../generators/lazyMarker';
import '../generators/battlemap/furnishRoom';
import '../generators/battlemap/buildingLayout';
import '../generators/battlemap/dungeon';
import '../generators/battlemap/cave';
import '../generators/battlemap/outdoorScatter';
import '../generators/settlement/villageLayout';
import '../generators/settlement/settlementStructure';
import '../generators/world/worldGenerator';
import '../generators/world/continentGenerator';
import '../generators/world/continentFeaturesGenerator';
import type { Layer } from '../model/types';
import { MarkerPanel, type MarkerMode } from './MarkerPanel';
import { LicensesPanel } from './LicensesPanel';
import { AssetImportPanel } from './AssetImportPanel';
import { loadAssetLibrary, type AssetLibrary } from '../assets/library';
import { LevelSwitcher } from './LevelSwitcher';
import { FloorPanel, type FloorMode } from './FloorPanel';
import { wallTextureAssets } from '../assets/wallTextures';
import { WallPanel, type WallMode } from './WallPanel';
import {
  collectWalls,
  addOpeningCommand,
  addWallCommand,
  setWallTextureCommand,
  deleteWallCommand,
  deleteWallsCommand,
  moveVertexCommand,
  runWallInSession,
} from '../model/walls';
import { snapPoint } from '../editor/snap';
import { hideWorldContent } from '../model/world';
import { idsOfKind, type Selection } from '../editor/selection';
import { composeCommands } from '../model/commands';
import { collectSettlement, itemPoints, type SettlementItem } from '../model/settlement';
import {
  deleteSettlementItemsCommand,
  duplicateSettlementItemsCommand,
  isDuplicable,
  moveSettlementItemsCommand,
} from '../model/settlementEdit';
import {
  FREE_ROTATE_STEP,
  collectObjects,
  deleteObjectsCommand,
  duplicateObjectsCommand,
  moveObjectsCommand,
  objectSize,
  placeObjectInSession,
  rotateObjectsCommand,
  setObjectPropsCommand,
  snapObjectPos,
  type ObjectPatch,
} from '../model/objects';
import {
  collectLights,
  deleteLightsCommand,
  duplicateLightsCommand,
  moveLightsCommand,
  placeLightInSession,
  setLightPropsCommand,
  type LightPatch,
} from '../model/lights';
import {
  createChildMapFromMarkerInSession,
  deleteMarkersCommand,
  moveMarkersCommand,
  placeMarkerInSession,
  setMarkerPropsCommand,
  targetMapId,
  type MarkerPatch,
} from '../model/markers';
import {
  collectNotes,
  deleteNotesCommand,
  moveNotesCommand,
  placeNoteInSession,
  setNoteTextCommand,
} from '../model/gmNotes';
import type { AreaPick, SelectionAction } from '../render/MapCanvas';
import type { FloorFill, MapKind, OpeningKind } from '../model/types';
import { paintFloorInSession, fillColor, FLOOR_PALETTE } from '../model/floor';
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
  dismissParentChanged,
  loadMap,
  redoActive,
  renameMapInSession,
  setGridInSession,
  undoActive,
} from '../model/mapActions';
import { Autosaver } from '../model/autosave';
import { takeSnapshot } from '../model/snapshot';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauri } from '@tauri-apps/api/core';
import { clearLastProject, getLastProject, setLastProject } from '../model/lastProject';
import type { Grid, VaultConfig, Visibility } from '../model/types';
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
  const [lastPath, setLastPath] = useState<string | null>(() =>
    // Only the desktop app can reopen a project from its saved folder path.
    isTauri() ? getLastProject(localStorage) : null,
  );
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
  const [floorFill, setFloorFill] = useState<FloorFill>({ color: FLOOR_PALETTE[0].color });
  const [objectMode, setObjectMode] = useState<ObjectMode>('off');
  const [pickedAsset, setPickedAsset] = useState<string | null>(null);
  const [showCredits, setShowCredits] = useState(false);
  const [selection, setSelection] = useState<Selection>([]);
  const [lightPlacing, setLightPlacing] = useState(false);
  const [previewLayers, setPreviewLayers] = useState<Layer[]>([]);
  const [pendingLazy, setPendingLazy] = useState<PendingLazy | null>(null);
  const [markerMode, setMarkerMode] = useState<MarkerMode>('off');
  const [areaMode, setAreaMode] = useState<AreaPanelMode>('off');
  const [area, setArea] = useState<Area | null>(null);
  const [areaError, setAreaError] = useState<string | null>(null);
  const [wallMode, setWallMode] = useState<WallMode>('off');
  const [wallClosed, setWallClosed] = useState(false);
  const [wallTextureId, setWallTextureId] = useState('');
  const [openingKind, setOpeningKind] = useState<OpeningKind>('door');
  const [rev, setRev] = useState(0);
  const [viewMode, setViewMode] = useState(false);
  const [playerView, setPlayerView] = useState(false);

  /** `reopenable`: `path` is a real folder path (desktop app), so "reopen last" can use it. */
  const show = useCallback((session: ProjectSession, path: string, reopenable = true) => {
    if (reopenable) {
      setLastProject(localStorage, path);
      setLastPath(path);
    }
    setOpened((prev) => {
      prev?.autosaver.dispose();
      return { session, path, autosaver: new Autosaver(session) };
    });
    setActiveId(session.project.rootMap);
    setPendingLazy(null);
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

  /** Ask for a project folder: a Tauri dialog in the desktop app, the browser's picker otherwise. */
  const pickFolder = async (): Promise<PickedProjectFolder | null> => {
    if (!canPickProjectFolder()) {
      setMessage(t('project.error.desktopOnly'));
      return null;
    }
    try {
      return await pickProjectFolder();
    } catch (e) {
      fail(e);
      return null;
    }
  };

  const onOpen = async () => {
    const picked = await pickFolder();
    if (!picked) return;
    try {
      show(await openProject(picked.store), picked.label, picked.reopenable);
    } catch (e) {
      fail(e);
    }
  };

  const onCreate = async () => {
    if (!name.trim()) {
      setMessage(t('project.error.nameRequired'));
      return;
    }
    const picked = await pickFolder();
    if (!picked) return;
    try {
      show(await createProject(picked.store, name.trim()), picked.label, picked.reopenable);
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

  const onSetVault = (vault: VaultConfig | undefined) => {
    void run(async (s) => {
      s.project = { ...s.project, vault };
      s.markProjectDirty();
    });
  };
  const onSetBattlemapMax = (battlemapMaxSize: string) => {
    void run(async (s) => {
      s.project = { ...s.project, battlemapMaxSize };
      s.markProjectDirty();
    });
  };
  const onPickVault = async () => {
    // The vault is stored as a folder path, which a browser tab cannot reach.
    if (!isTauri()) {
      setMessage(t('vault.error.desktopOnly'));
      return null;
    }
    const path = await open({ directory: true });
    return typeof path === 'string' ? path : null;
  };

  const onSetGrid = (grid: Grid) => {
    if (activeId) void run((s) => setGridInSession(s, activeId, grid));
  };

  const onImportBackground = async () => {
    if (!activeId) return;
    const file = await pickFile(t('background.import'), ['png', 'jpg', 'jpeg']).catch((e) => {
      fail(e);
      return null;
    });
    if (!file) return;
    await run((s) => importBackgroundInSession(s, activeId, file.name, file.data));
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
    activeDoc?.kind === 'battlemap' &&
    floorMode !== 'off' &&
    wallMode === 'off' &&
    !lightPlacing &&
    markerMode === 'off' &&
    objectMode === 'off'
      ? { mode: floorMode, size: brushSize }
      : null;
  const floorHex = fillColor(floorFill);
  const commercialSafeOnly = opened?.session.project.commercialSafeOnly ?? false;
  /** Library assets, minus non-commercial-safe ones when the project toggle is on. */
  const pickableAssets = useMemo(
    () =>
      assetLibrary
        ? [...assetLibrary.assets.values()].filter(
            (a) => !commercialSafeOnly || isCommercialSafe(a),
          )
        : [],
    [assetLibrary, commercialSafeOnly],
  );
  /** Full library for generators (footprints of existing objects must stay known); each
   * generator applies the project's commercial-safe setting itself. */
  const generatorLibrary = useMemo(
    () => new Map([...(assetLibrary?.assets.values() ?? [])].map((a) => [a.id, a] as const)),
    [assetLibrary],
  );
  const floorAssets = useMemo(
    () => pickableAssets.filter((a) => a.category === 'floor'),
    [pickableAssets],
  );
  const objectTool = activeDoc && objectMode !== 'off' ? { mode: objectMode } : null;
  const markerTool = markerMode !== 'off' ? { mode: markerMode } : null;
  const lightTool =
    activeDoc?.kind === 'battlemap' && lightPlacing ? { mode: 'place' as const } : null;
  // Drop selected ids that no longer exist (deleted, undone, other level).
  const levelLayers = level?.layers;
  const isWorld = activeDoc?.kind === 'world';
  const markersHidden = levelLayers?.some((l) => l.type === 'markers' && l.visible === false);
  const docMarkers = activeDoc?.markers;
  const pendingHere =
    pendingLazy !== null &&
    activeDoc?.id === pendingLazy.mapId &&
    !!opened?.session.maps.has(pendingLazy.mapId);
  const asPlayer = viewMode && playerView;
  const docLevels = activeDoc?.levels;
  const visibleMarkers = useMemo(() => {
    if (markersHidden) return [];
    const onLevel = markersOnLevel(docMarkers ?? [], levelId);
    if (!asPlayer) return onLevel;
    return filterMarkersForPlayer(
      onLevel,
      (docLevels ?? []).flatMap((lv) => lv.layers),
    );
  }, [markersHidden, docMarkers, docLevels, asPlayer, levelId]);
  const validSelection = useMemo(() => {
    if (!levelLayers) return [];
    const objs = new Set(collectObjects(levelLayers).map((o) => o.id));
    const lightIdSet = new Set(collectLights(levelLayers).map((l) => l.id));
    const { walls, openings } = collectWalls(levelLayers);
    const wallIds = new Set(walls.map((w) => w.id));
    const openingIds = new Set(openings.map((o) => o.id));
    const markerIdSet = new Set(visibleMarkers.map((m) => m.id));
    const noteIdSet = new Set(collectNotes(levelLayers).map((n) => n.id));
    const settlementIdSet = new Set(
      Object.values(collectSettlement(levelLayers)).flatMap((items: { id: string }[]) =>
        items.map((i) => i.id),
      ),
    );
    return selection.filter(
      (i) =>
        (i.kind === 'object' && objs.has(i.id)) ||
        (i.kind === 'light' && lightIdSet.has(i.id)) ||
        (i.kind === 'marker' && markerIdSet.has(i.id)) ||
        (i.kind === 'note' && noteIdSet.has(i.id)) ||
        (i.kind === 'settlement' && settlementIdSet.has(i.id)) ||
        (i.kind === 'wall' && wallIds.has(i.id)) ||
        (i.kind === 'opening' && openingIds.has(i.id)),
    );
  }, [selection, levelLayers, visibleMarkers]);
  const selectedWall = validSelection.find((i) => i.kind === 'wall')?.id ?? null;
  const setSelectedWall = (id: string | null) => setSelection(id ? [{ kind: 'wall', id }] : []);
  const selectedObjects = useMemo(() => {
    const ids = new Set(idsOfKind(validSelection, 'object'));
    return collectObjects(levelLayers).filter((o) => ids.has(o.id));
  }, [validSelection, levelLayers]);
  const selectedLights = useMemo(() => {
    const ids = new Set(idsOfKind(validSelection, 'light'));
    return collectLights(levelLayers).filter((l) => ids.has(l.id));
  }, [validSelection, levelLayers]);
  const selectedMarkers = useMemo(() => {
    const ids = new Set(idsOfKind(validSelection, 'marker'));
    return visibleMarkers.filter((m) => ids.has(m.id));
  }, [validSelection, visibleMarkers]);
  const selectedNotes = useMemo(() => {
    const ids = new Set(idsOfKind(validSelection, 'note'));
    return collectNotes(levelLayers).filter((n) => ids.has(n.id));
  }, [validSelection, levelLayers]);
  const wallTextures = useMemo(
    () => wallTextureAssets(pickableAssets).map((a) => ({ id: a.id, name: a.id })),
    [pickableAssets],
  );
  // Clear tool picks that the commercial-safe toggle has hidden.
  useEffect(() => {
    if (!commercialSafeOnly || !assetLibrary) return;
    const hidden = (id: string) => {
      const a = assetLibrary.assets.get(id);
      return !!a && !isCommercialSafe(a);
    };
    if (wallTextureId && hidden(wallTextureId)) setWallTextureId('');
    if ('assetId' in floorFill && hidden(floorFill.assetId))
      setFloorFill({ color: FLOOR_PALETTE[0].color });
    if (pickedAsset && hidden(pickedAsset)) setPickedAsset(null);
  }, [commercialSafeOnly, assetLibrary, wallTextureId, floorFill, pickedAsset]);
  const selectedWallTexture =
    collectWalls(levelLayers).walls.find((w) => w.id === selectedWall)?.textureId ?? '';
  const wallTool =
    activeDoc?.kind === 'battlemap' && wallMode !== 'off'
      ? { mode: wallMode, closed: wallClosed }
      : null;
  const settle = useSettlementEditor({
    activeId,
    doc: activeDoc,
    levelId,
    activeLayerId,
    layers: levelLayers,
    selection: validSelection,
    setSelection,
    run,
    selectActive: objectMode === 'select',
    activateSelect: () => {
      setObjectMode('select');
      setFloorMode('off');
      setWallMode('off');
      setLightPlacing(false);
      setMarkerMode('off');
      setAreaMode('off');
    },
    deactivateSelect: () => setObjectMode('off'),
    deactivateOthers: () => {
      setObjectMode('off');
      setFloorMode('off');
      setWallMode('off');
      setLightPlacing(false);
      setMarkerMode('off');
      setAreaMode('off');
      worldEdit.reset();
    },
  });
  const worldEdit = useWorldEditor({
    activeId,
    doc: activeDoc,
    levelId,
    hasTerrain: !!levelLayers?.some((l) => l.terrain),
    run,
    setSelection,
    deactivateOthers: () => {
      setObjectMode('off');
      setFloorMode('off');
      setWallMode('off');
      setLightPlacing(false);
      setMarkerMode('off');
      setAreaMode('off');
      settle.reset();
    },
  });
  const anyOtherTool =
    floorMode !== 'off' ||
    wallMode !== 'off' ||
    objectMode !== 'off' ||
    markerMode !== 'off' ||
    lightPlacing;
  // Picking another tool ends the area tool (the area itself stays selected).
  useEffect(() => {
    if (anyOtherTool) {
      setAreaMode('off');
      settle.reset();
      worldEdit.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyOtherTool]);
  // An area belongs to one map level.
  const areaKey = `${activeId}/${levelId}`;
  useEffect(() => {
    setArea(null);
    setAreaError(null);
    setAreaMode('off');
  }, [areaKey]);
  const areaTool =
    activeDoc?.kind === 'battlemap' && areaMode !== 'off' && !anyOtherTool
      ? { mode: areaMode, size: brushSize }
      : null;
  const onAreaPick = (pick: AreaPick) => {
    if (!activeDoc || !level) return;
    try {
      const g = activeDoc.grid;
      let next: Area;
      if (pick.mode === 'room') next = selectRoom(level, g, pick.point);
      else if (pick.mode === 'wand') next = wandArea(level, g, pick.point);
      else if (pick.mode === 'rect') next = rectArea(pick.from, pick.to, g);
      else if (pick.mode === 'stroke') next = strokeArea(pick.points, pick.size, g);
      else next = polygonAreaFrom(pick.points, g);
      setArea(next);
      setAreaError(null);
    } catch (e) {
      if (!(e instanceof AreaError)) throw e;
      setAreaError(e.message);
    }
  };
  const wallOp = (build: Parameters<typeof runWallInSession>[3]) => {
    if (!activeId) return;
    void run(async (s) => {
      await runWallInSession(s, activeId, { levelId, activeLayerId }, build);
    });
  };
  const onWallTexture = (id: string) => {
    if (wallMode === 'select' && selectedWall && opened) {
      wallOp((d, w) =>
        setWallTextureCommand(opened.session, d, {
          ...w,
          wallId: selectedWall,
          textureId: id || undefined,
        }),
      );
    } else setWallTextureId(id);
  };
  const onWallDraw = (points: [number, number][], closed: boolean) => {
    if (!activeId) return;
    void run(async (s) => {
      const cmd = await runWallInSession(s, activeId, { levelId, activeLayerId }, (d, w) =>
        addWallCommand(s, d, { ...w, points, closed, textureId: wallTextureId || undefined }),
      );
      setSelectedWall(cmd.wallId);
    });
  };
  const snapFn = (p: [number, number]) =>
    activeDoc ? snapPoint(p, activeDoc.grid, { enabled: snap, mode: 'vertex' }) : p;
  const rawBelow =
    showBelow && activeDoc && levelId ? levelBelow(activeDoc, levelId)?.layers : undefined;
  const belowLayers = asPlayer && rawBelow ? filterLayersForPlayer(rawBelow) : rawBelow;
  const shownLayers = asPlayer && level ? filterLayersForPlayer(level.layers) : level?.layers;
  const crumbs = opened && activeId ? breadcrumbs(opened.session.project, activeId) : [];
  const parentId = crumbs.length > 1 ? crumbs[crumbs.length - 2].id : undefined;
  const toggleMode = () => {
    setViewMode((v) => !v);
    setSelection([]);
    setFloorMode('off');
    setObjectMode('off');
    setLightPlacing(false);
    setMarkerMode('off');
    setWallMode('off');
    settle.reset();
    worldEdit.reset();
  };
  const onStroke = (cells: string[], erase: boolean) => {
    if (!activeId) return;
    void run((s) =>
      paintFloorInSession(s, activeId, {
        levelId,
        activeLayerId,
        cells,
        fill: erase ? null : floorFill,
      }),
    );
  };
  const objectIds = () => idsOfKind(validSelection, 'object');
  const onPlace = (point: [number, number], assetId?: string) => {
    const asset = assetLibrary?.assets.get(assetId ?? pickedAsset ?? '');
    if (!activeId || !asset || asset.category === 'floor') return;
    void run(async (s) => {
      const id = await placeObjectInSession(s, activeId, {
        levelId,
        activeLayerId,
        assetId: asset.id,
        category: asset.category,
        pos: point,
        asset,
        snap,
      });
      setSelection([{ kind: 'object', id }]);
    });
  };
  const lightIds = () => idsOfKind(validSelection, 'light');
  const onPlaceLight = (point: [number, number]) => {
    if (!activeDoc || !activeId) return;
    const pos = snapObjectPos(point, [1, 1], 0, activeDoc.grid, snap);
    void run(async (s) => {
      const id = await placeLightInSession(s, activeId, { levelId, activeLayerId, pos });
      setSelection([{ kind: 'light', id }]);
    });
  };
  const onLightPatch = (patch: LightPatch) => {
    const ids = lightIds();
    if (!activeId || !ids.length) return;
    void run((s) =>
      runLayerCommand(s, activeId, (d) => setLightPropsCommand(s, d, { levelId, ids, patch })),
    );
  };
  const markerIds = () => idsOfKind(validSelection, 'marker');
  const noteIds = () => idsOfKind(validSelection, 'note');
  const onPlaceMarker = (point: [number, number], mode: 'marker' | 'note') => {
    if (!activeDoc || !activeId) return;
    const pos = snapObjectPos(point, [1, 1], 0, activeDoc.grid, snap);
    void run(async (s) => {
      if (mode === 'marker') {
        const id = await placeMarkerInSession(s, activeId, { pos });
        setSelection([{ kind: 'marker', id }]);
      } else {
        const id = await placeNoteInSession(s, activeId, { levelId, activeLayerId, pos });
        setSelection([{ kind: 'note', id }]);
      }
    });
  };
  const onMarkerPatch = (patch: MarkerPatch) => {
    const ids = markerIds();
    if (!activeId || !ids.length) return;
    void run((s) =>
      runLayerCommand(s, activeId, (d) =>
        // A world burg's name is its label item and a panel edit protects it (ticket 50).
        isWorld && levelId
          ? worldMarkerPatchCommand(s, d, { levelId, ids, patch })
          : setMarkerPropsCommand(s, d, { ids, patch }),
      ),
    );
  };
  const onNoteText = (text: string) => {
    const ids = noteIds();
    if (!activeId || !ids.length) return;
    void run((s) =>
      runLayerCommand(s, activeId, (d) => setNoteTextCommand(s, d, { levelId, ids, text })),
    );
  };
  const onCreateChildFromMarker = (name: string, kind: MapKind) => {
    const id = markerIds()[0];
    if (!activeId || !id) return;
    void run(async (s) => {
      await createChildMapFromMarkerInSession(s, activeId, id, { name, kind });
    });
  };
  const onCreateContinentMap = () => {
    const id = markerIds()[0];
    if (!activeId || !id) return;
    void run(async (s) => {
      await createContinentMapForMarker(s, activeId, id);
    });
  };
  const onCreateSettlementMap = () => {
    const id = markerIds()[0];
    if (!activeId || !id) return;
    void run(async (s) => {
      const r = await createSettlementMapForMarker(s, activeId, id, {
        library: generatorLibrary,
        commercialSafeOnly,
        // View mode keeps the result; Edit mode previews it for re-roll / accept / cancel.
        accept: viewMode,
      });
      if (!r) return;
      if (r.pending) setPendingLazy(r.pending);
      setActiveId(r.mapId);
    });
  };
  const onOpenMarker = (id: string) => {
    const marker = activeDoc?.markers.find((m) => m.id === id);
    if (activeId && marker && isLazyMarker(marker)) {
      const parentId = activeId;
      void run(async (s) => {
        const r = await openLazyMarker(s, parentId, id, {
          library: generatorLibrary,
          commercialSafeOnly,
          // View mode keeps the result; Edit mode previews it for re-roll / accept / cancel.
          accept: viewMode,
        });
        if (!r) return;
        if (r.pending) setPendingLazy(r.pending);
        setActiveId(r.mapId);
      });
      return;
    }
    const raw = activeDoc?.markers.find((m) => m.id === id)?.target;
    const target = targetMapId(raw);
    if (target && opened?.session.project.maps.some((m) => m.id === target)) {
      const { levelId: lid } = parseTarget(raw ?? '');
      void run(async (s) => {
        const doc = await loadMap(s, target);
        if (lid && doc.levels.some((l) => l.id === lid)) {
          setActiveLevels((m) => ({ ...m, [target]: lid }));
        }
        setActiveId(target);
      });
    }
  };
  const onObjectsMove = (rawDelta: [number, number]) => {
    const ids = objectIds();
    const lIds = lightIds();
    const mIds = markerIds();
    const nIds = noteIds();
    const sIds = settle.ids;
    if (
      !activeId ||
      !activeDoc ||
      (!ids.length && !lIds.length && !mIds.length && !nIds.length && !sIds.length)
    )
      return;
    let delta = rawDelta;
    const primary = selectedObjects[0];
    const primaryLight = selectedLights[0] ?? selectedMarkers[0] ?? selectedNotes[0];
    const settlementRef =
      settle.selected[0] && itemPoints(settle.selected[0].item as SettlementItem)[0];
    if (snap && !primary && !primaryLight && settlementRef) {
      const to = snapObjectPos(
        [settlementRef[0] + rawDelta[0], settlementRef[1] + rawDelta[1]],
        [1, 1],
        0,
        activeDoc.grid,
        true,
      );
      delta = [to[0] - settlementRef[0], to[1] - settlementRef[1]];
    } else if (snap && !primary && primaryLight) {
      const to = snapObjectPos(
        [primaryLight.pos[0] + rawDelta[0], primaryLight.pos[1] + rawDelta[1]],
        [1, 1],
        0,
        activeDoc.grid,
        true,
      );
      delta = [to[0] - primaryLight.pos[0], to[1] - primaryLight.pos[1]];
    } else if (snap && primary) {
      const to = snapObjectPos(
        [primary.pos[0] + rawDelta[0], primary.pos[1] + rawDelta[1]],
        objectSize(assetLibrary?.assets.get(primary.assetId), primary.scale),
        primary.rotation,
        activeDoc.grid,
        true,
      );
      delta = [to[0] - primary.pos[0], to[1] - primary.pos[1]];
    }
    void run((s) =>
      runLayerCommand(s, activeId, (d) =>
        composeCommands(t('history.moveObjects'), [
          ...(ids.length ? [moveObjectsCommand(s, d, { levelId, ids, delta })] : []),
          ...(lIds.length ? [moveLightsCommand(s, d, { levelId, ids: lIds, delta })] : []),
          ...(nIds.length ? [moveNotesCommand(s, d, { levelId, ids: nIds, delta })] : []),
          ...(isWorld && levelId
            ? worldMoveBurgsAndItems(s, d, {
                levelId,
                markerIds: mIds,
                settlementIds: sIds,
                delta,
              })
            : [
                ...(mIds.length ? [moveMarkersCommand(s, d, { ids: mIds, delta })] : []),
                ...(sIds.length
                  ? [moveSettlementItemsCommand(s, d, { levelId, ids: sIds, delta })]
                  : []),
              ]),
        ]),
      ),
    );
  };
  const onObjectPatch = (patch: ObjectPatch) => {
    const ids = objectIds();
    if (!activeId || !ids.length) return;
    void run((s) =>
      runLayerCommand(s, activeId, (d) => setObjectPropsCommand(s, d, { levelId, ids, patch })),
    );
  };
  const onSelectionAction = (action: SelectionAction) => {
    const ids = objectIds();
    const lIds = lightIds();
    const wallIds = validSelection.filter((i) => i.kind === 'wall').map((i) => i.id);
    const mIds = markerIds();
    const nIds = noteIds();
    const sIds = settle.ids;
    const sDup = activeDoc ? sIds.filter((id) => isDuplicable(activeDoc, levelId, id)) : [];
    const any =
      ids.length || wallIds.length || lIds.length || mIds.length || nIds.length || sIds.length;
    if (!activeId || !opened || !any) return;
    if (!ids.length && (action === 'rotate90' || action === 'rotateFree')) return;
    if (!ids.length && !lIds.length && !sDup.length && action === 'duplicate') return;
    void run((s) =>
      runLayerCommand(s, activeId, (d) => {
        if (action === 'delete') {
          const cmds = [
            ...(ids.length ? [deleteObjectsCommand(s, d, { levelId, ids })] : []),
            ...(lIds.length ? [deleteLightsCommand(s, d, { levelId, ids: lIds })] : []),
            ...(wallIds.length ? [deleteWallsCommand(s, d, { levelId, wallIds })] : []),
            ...(nIds.length ? [deleteNotesCommand(s, d, { levelId, ids: nIds })] : []),
            ...(isWorld && levelId
              ? worldDeleteBurgsAndItems(s, d, { levelId, markerIds: mIds, settlementIds: sIds })
              : [
                  ...(mIds.length ? [deleteMarkersCommand(s, d, { ids: mIds })] : []),
                  ...(sIds.length
                    ? [deleteSettlementItemsCommand(s, d, { levelId, ids: sIds })]
                    : []),
                ]),
          ];
          setSelection([]);
          return composeCommands(t('history.deleteSelection'), cmds);
        }
        if (action === 'duplicate') {
          const objCmd = ids.length ? duplicateObjectsCommand(s, d, { levelId, ids }) : null;
          const lightCmd = lIds.length
            ? duplicateLightsCommand(s, d, { levelId, ids: lIds })
            : null;
          const settleCmd = sDup.length
            ? duplicateSettlementItemsCommand(s, d, { levelId, ids: sDup })
            : null;
          setSelection([
            ...(objCmd?.newIds ?? []).map((id) => ({ kind: 'object' as const, id })),
            ...(lightCmd?.newIds ?? []).map((id) => ({ kind: 'light' as const, id })),
            ...(settleCmd?.newIds ?? []).map((id) => ({ kind: 'settlement' as const, id })),
          ]);
          return composeCommands(
            t('history.duplicateObjects'),
            [objCmd, lightCmd, settleCmd].filter((c) => c !== null),
          );
        }
        const degrees = action === 'rotate90' ? 90 : FREE_ROTATE_STEP;
        return rotateObjectsCommand(s, d, { levelId, ids, degrees });
      }),
    );
  };
  const onWallDelete = () => {
    const wallId = selectedWall;
    if (!wallId || !opened) return;
    setSelection([]);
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
    if (isTauri()) {
      getCurrentWindow()
        .onCloseRequested(async () => {
          await autosaver.flush().catch(() => undefined);
        })
        .then((fn) => (unlisten = fn))
        .catch(() => undefined);
    }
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

  const [exportGm, setExportGm] = useState(false);
  const [exportPx, setExportPx] = useState('');
  const onExportPng = async () => {
    if (!opened || !activeDoc) return;
    let pxPerCell: number | undefined;
    if (exportPx.trim() !== '') {
      pxPerCell = Number(exportPx);
      if (!Number.isFinite(pxPerCell) || pxPerCell <= 0) {
        setMessage(t('export.pngPxInvalid'));
        return;
      }
    }
    try {
      const { exportMapPng } = await import('../export/pngScene');
      const { rasterizeScene } = await import('../export/pngRaster');
      const files = await exportMapPng(opened.session.store, activeDoc, rasterizeScene, {
        levelId: activeDoc.kind === 'battlemap' ? levelId : undefined,
        includeGm: exportGm,
        pxPerCell,
        assets: assetLibrary?.assets,
      });
      setMessage(t('export.pngDone', { files: files.join(', ') }));
    } catch (e) {
      fail(e);
    }
  };

  const onExportObsidian = async () => {
    if (!opened || !activeDoc || !assetLibrary) return;
    if (!isTauri() && opened.session.project.vault?.path.trim()) {
      setMessage(t('vault.error.desktopOnly'));
      return;
    }
    try {
      const { exportLeafletNote, notesTarget } = await import('../export/leafletNote');
      const { rasterizeScene } = await import('../export/pngRaster');
      const { session } = opened;
      const files = await exportLeafletNote({
        project: session.project,
        map: activeDoc,
        store: session.store,
        ...notesTarget(session.project, createTauriStore, session.store),
        rasterize: rasterizeScene,
        library: assetLibrary,
        assets: assetLibrary.assets,
      });
      setMessage(t('export.obsidianDone', { files: files.join(', ') }));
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
      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        toggleMode();
        return;
      }
      if (viewMode) {
        if (e.key === 'Backspace' && parentId) {
          e.preventDefault();
          void onOpenMap(parentId);
        }
        return;
      }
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onSave, opened, activeId, viewMode, parentId]);

  const mapName = opened?.session.project.maps.find((m) => m.id === activeId)?.name;
  useEffect(() => {
    document.title = mapName
      ? t('project.titleWithMap', { map: mapName, app: t('app.title') })
      : t('app.title');
  }, [mapName]);

  return (
    <div className="shell">
      {showCredits && (
        <CreditsScreen library={assetLibrary} onClose={() => setShowCredits(false)} />
      )}
      <header>
        <strong>{mapName ?? t('app.title')}</strong>
        {opened && activeId && opened.session.parentChanged.has(activeId) && (
          <span className="parent-changed-badge" role="status">
            {t('parentChanged.badge')}{' '}
            <button
              onClick={() => {
                const id = activeId;
                void run((s) => dismissParentChanged(s, id));
              }}
            >
              {t('parentChanged.dismiss')}
            </button>
          </span>
        )}
        <button onClick={() => setNaming(true)}>{t('project.new')}</button>
        <button onClick={() => void onOpen()}>{t('project.open')}</button>
        <button onClick={() => void onSave()} disabled={!opened || viewMode}>
          {t('project.save')}
        </button>
        <button onClick={() => void onSnapshot()} disabled={!opened || viewMode}>
          {t('project.snapshot')}
        </button>
        <button onClick={() => void onExportPng()} disabled={!opened || !activeDoc}>
          {t('export.png')}
        </button>
        <button
          onClick={() => void onExportObsidian()}
          disabled={!opened || !activeDoc || !assetLibrary}
        >
          {t('export.obsidian')}
        </button>
        <button onClick={() => setShowCredits(true)}>{t('help.credits')}</button>
        <input
          type="number"
          min={1}
          step="any"
          value={exportPx}
          onChange={(e) => setExportPx(e.target.value)}
          placeholder={t('export.pngPxPlaceholder')}
          aria-label={t('export.pngPx')}
          title={t('export.pngPx')}
          style={{ width: '7em' }}
        />
        <label>
          <input
            type="checkbox"
            checked={exportGm}
            onChange={(e) => setExportGm(e.target.checked)}
          />
          {t('export.pngGm')}
        </label>
        <button
          onClick={toggleMode}
          aria-pressed={viewMode}
          disabled={!opened}
          title={t('view.switch')}
        >
          {viewMode ? t('view.view') : t('view.edit')}
        </button>
        <button
          onClick={() => setSnap((v) => !v)}
          aria-pressed={snap}
          disabled={!opened || viewMode}
        >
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
              readOnly={viewMode}
              flagged={new Set(opened.session.parentChanged.keys())}
            />
            {!viewMode && activeDoc && <GridSettings grid={activeDoc.grid} onChange={onSetGrid} />}
            {!viewMode && opened && (
              <VaultSettings
                vault={opened.session.project.vault}
                onChange={onSetVault}
                onPick={onPickVault}
              />
            )}
            {!viewMode && opened && (
              <SizeRuleSettings
                battlemapMaxSize={opened.session.project.battlemapMaxSize}
                onChange={onSetBattlemapMax}
              />
            )}
            {!viewMode && activeDoc && opened && level && activeDoc.kind === 'battlemap' && (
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
            {!viewMode && activeDoc?.kind === 'battlemap' && (
              <FloorPanel
                mode={floorMode}
                size={brushSize}
                fill={floorFill}
                floorAssets={floorAssets}
                onMode={(m) => {
                  setFloorMode(m);
                  if (m !== 'off') {
                    setObjectMode('off');
                    setLightPlacing(false);
                    setMarkerMode('off');
                  }
                }}
                onSize={setBrushSize}
                onFill={setFloorFill}
              />
            )}
            {!viewMode && activeDoc && (
              <ObjectPanel
                mode={objectMode}
                pickedId={pickedAsset}
                selected={selectedObjects}
                assets={assetLibrary?.assets}
                onMode={(m) => {
                  setObjectMode(m);
                  if (m !== 'off') {
                    setFloorMode('off');
                    setWallMode('off');
                    setLightPlacing(false);
                    setMarkerMode('off');
                  }
                }}
                onPatch={onObjectPatch}
              />
            )}
            {!viewMode && activeDoc?.kind === 'settlement' && (
              <SettlementPanel
                mode={settle.panelMode}
                settings={settle.settings}
                selected={settle.selected}
                onMode={settle.onMode}
                onSettings={settle.onSettings}
                onPatch={settle.onPatch}
              />
            )}
            {!viewMode && activeDoc?.kind === 'world' && levelLayers?.some((l) => l.terrain) && (
              <>
                <WorldPanel
                  editor={worldEdit}
                  states={levelLayers.find((l) => l.terrain)?.terrain?.stateList ?? []}
                  provinces={levelLayers.find((l) => l.terrain)?.terrain?.provinceList ?? []}
                />
                <SettlementPanel
                  title={t('world.edit.features')}
                  modes={['river', 'label']}
                  mode={settle.panelMode}
                  settings={settle.settings}
                  selected={settle.selected}
                  onMode={settle.onMode}
                  onSettings={settle.onSettings}
                  onPatch={settle.onPatch}
                />
              </>
            )}
            {!viewMode && activeDoc?.kind === 'battlemap' && (
              <LightPanel
                placing={lightPlacing}
                selected={selectedLights}
                onPlacing={(on) => {
                  setLightPlacing(on);
                  if (on) {
                    setFloorMode('off');
                    setObjectMode('off');
                    setWallMode('off');
                    setMarkerMode('off');
                  }
                }}
                onPatch={onLightPatch}
              />
            )}
            {!viewMode && activeDoc?.kind === 'battlemap' && (
              <AreaPanel
                mode={areaMode}
                area={area}
                gridless={activeDoc.grid.type === 'none'}
                error={areaError}
                onMode={(m) => {
                  setAreaMode(m);
                  setAreaError(null);
                  if (m !== 'off') {
                    setFloorMode('off');
                    setObjectMode('off');
                    setWallMode('off');
                    setMarkerMode('off');
                    setLightPlacing(false);
                  }
                }}
                onClear={() => {
                  setArea(null);
                  setAreaError(null);
                }}
              />
            )}
            {!viewMode && activeDoc && opened && levelId && listGenerators().length > 0 && (
              <GeneratorPanel
                key={`${activeDoc.id}/${levelId}`}
                generators={listGenerators()}
                session={opened.session}
                doc={activeDoc}
                levelId={levelId}
                library={generatorLibrary}
                commercialSafeOnly={commercialSafeOnly}
                area={pendingHere ? pendingLazy.plan.area : area}
                pending={
                  pendingHere
                    ? {
                        generatorId: pendingLazy.plan.generator.id,
                        params: pendingLazy.plan.params,
                        onCancel: () => {
                          const pl = pendingLazy;
                          setPendingLazy(null);
                          void run(async (s) => {
                            const clean = await cancelLazy(s, pl);
                            if (!clean) setMessage(t('lazy.cancel.deleted'));
                            setActiveId(pl.parentId);
                          });
                        },
                      }
                    : undefined
                }
                onPreview={setPreviewLayers}
                onAccepted={() => {
                  const pl = pendingHere ? pendingLazy : null;
                  setPendingLazy(null);
                  void run((s) => (pl ? finalizeLazy(s, pl.parentId, pl.markerId) : s.save()));
                }}
                onError={fail}
              />
            )}
            {!viewMode && activeDoc && (
              <MarkerPanel
                mode={markerMode}
                maps={opened.session.project.maps}
                selectedMarkers={selectedMarkers}
                selectedNotes={selectedNotes}
                iconAssetIds={pickableAssets
                  .filter((a) => a.tags.includes('marker-icon'))
                  .map((a) => a.id)}
                onMode={(m) => {
                  setMarkerMode(m);
                  if (m !== 'off') {
                    setFloorMode('off');
                    setObjectMode('off');
                    setWallMode('off');
                    setLightPlacing(false);
                  }
                }}
                onPatch={onMarkerPatch}
                onCreateChild={onCreateChildFromMarker}
                onCreateContinentMap={isWorld ? onCreateContinentMap : undefined}
                onCreateSettlementMap={isWorld ? onCreateSettlementMap : undefined}
                featureGenerators={activeDoc.kind === 'continent'}
                onNoteText={onNoteText}
              />
            )}
            {!viewMode && activeDoc?.kind === 'battlemap' && (
              <WallPanel
                mode={wallMode}
                closed={wallClosed}
                kind={openingKind}
                hasSelection={!!selectedWall}
                textures={wallTextures}
                textureId={wallMode === 'select' ? selectedWallTexture : wallTextureId}
                onTexture={onWallTexture}
                onMode={(m) => {
                  setWallMode(m);
                  if (m !== 'off') {
                    setFloorMode('off');
                    setObjectMode('off');
                    setLightPlacing(false);
                    setMarkerMode('off');
                  }
                }}
                onClosed={setWallClosed}
                onKind={setOpeningKind}
                onDelete={onWallDelete}
              />
            )}
            {!viewMode && activeDoc && opened && (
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
            {!viewMode && activeDoc && (
              <LicensesPanel doc={activeDoc} library={assetLibrary} rev={rev} />
            )}
            {!viewMode && (
              <AssetImportPanel
                store={opened.session.store}
                library={assetLibrary}
                onChanged={reloadAssets}
              />
            )}
            {!viewMode && (
              <AssetLibraryPanel
                library={assetLibrary}
                store={opened?.session.store}
                pickedId={pickedAsset}
                commercialSafeOnly={commercialSafeOnly}
                onClearPick={() => setPickedAsset(null)}
                onCommercialSafeChange={(value) => {
                  void run(async (s) => {
                    s.project = { ...s.project, commercialSafeOnly: value };
                    s.markProjectDirty();
                  });
                }}
                onPick={(id) => {
                  setPickedAsset(id);
                  setObjectMode('place');
                  setFloorMode('off');
                  setWallMode('off');
                  setLightPlacing(false);
                  setMarkerMode('off');
                }}
              />
            )}
            {!viewMode && activeDoc && (
              <BackgroundSettings
                background={activeDoc.background}
                onImport={() => void onImportBackground()}
                onScale={onScaleBackground}
              />
            )}
          </div>
        )}
        <main aria-label={t('app.canvasLabel')}>
          {viewMode && (
            <ViewBar
              crumbs={crumbs}
              playerView={playerView}
              onOpen={(id) => void onOpenMap(id)}
              onBack={() => parentId && void onOpenMap(parentId)}
              onPlayerView={setPlayerView}
              levels={activeDoc?.kind === 'battlemap' ? activeDoc.levels : undefined}
              activeLevelId={levelId}
              onLevel={(id) => activeDoc && setActiveLevels((m) => ({ ...m, [activeDoc.id]: id }))}
            />
          )}
          {activeDoc && opened && (
            <MapCanvas
              viewMode={viewMode}
              mapId={activeDoc.id}
              kind={activeDoc.kind}
              grid={activeDoc.grid}
              background={activeDoc.background}
              store={opened.session.store}
              layers={
                previewLayers.length
                  ? [
                      // A world preview replaces the map's own world while it is shown.
                      ...(previewLayers.some((l) => l.terrain)
                        ? hideWorldContent(shownLayers ?? [])
                        : (shownLayers ?? [])),
                      ...previewLayers,
                    ]
                  : shownLayers
              }
              belowLayers={belowLayers}
              tool={floorTool}
              toolColor={floorHex}
              onStroke={onStroke}
              wallTool={wallTool}
              snap={snapFn}
              selectedWallId={selectedWall}
              assets={assetLibrary?.assets}
              objectTool={objectTool}
              selection={validSelection}
              areaTool={areaTool}
              onAreaPick={onAreaPick}
              areaHighlight={area}
              lightTool={lightTool}
              onPlaceLight={onPlaceLight}
              markers={visibleMarkers}
              markerTool={markerTool}
              settlementTool={settle.tool}
              onSettlementPick={settle.onPick}
              onSettlementVertexMove={settle.onVertexMove}
              worldTool={viewMode ? null : worldEdit.tool}
              onWorldEdit={worldEdit.onEdit}
              onWorldRegion={worldEdit.onRegion}
              onWorldPlace={worldEdit.onPlace}
              onWorldRegionSelect={worldEdit.onRegionSelect}
              onPlaceMarker={onPlaceMarker}
              onOpenMarker={onOpenMarker}
              onPlace={onPlace}
              onSelect={setSelection}
              onObjectsMove={onObjectsMove}
              onSelectionAction={onSelectionAction}
              dragType={ASSET_DRAG_TYPE}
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
