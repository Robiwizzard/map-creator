import { useEffect, useRef, useState } from 'react';
import { Application, Container, Graphics, Sprite, Texture } from 'pixi.js';
import { t } from '../i18n';
import { gridSegments } from '../editor/grid';
import { DEFAULT_VIEWPORT, panBy, screenToCell, zoomAt, type Viewport } from '../editor/viewport';
import type { Background, Grid } from '../model/types';
import type { ProjectStore } from '../model/projectStore';

interface Props {
  /** Identifies the map; each map remembers its own pan and zoom. */
  mapId: string;
  grid: Grid;
  background?: Background;
  store: ProjectStore;
}

/** Below this many screen pixels per cell the overlay is skipped (it would be a grey blur). */
const MIN_GRID_PX = 6;

/** PixiJS canvas with pan (middle mouse or Space+drag), cursor-centred wheel zoom and the grid overlay. */
export function MapCanvas({ mapId, grid, background, store }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewports = useRef(new Map<string, Viewport>());
  const latest = useRef({ mapId, grid, background });
  const texture = useRef<Texture | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const redraw = useRef<() => void>(() => undefined);
  const [scale, setScale] = useState(DEFAULT_VIEWPORT.scale);

  useEffect(() => {
    latest.current = { mapId, grid, background };
    redraw.current();
  }, [mapId, grid, background]);

  const file = background?.file;
  useEffect(() => {
    let cancelled = false;
    texture.current = null;
    setMissing(null);
    redraw.current();
    if (!file) return;
    void (async () => {
      try {
        const bytes = await store.readBinary(file);
        const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
        if (cancelled) return;
        texture.current = Texture.from(bitmap);
      } catch {
        if (cancelled) return;
        texture.current = null;
        setMissing(file);
      }
      redraw.current();
    })();
    return () => {
      cancelled = true;
    };
  }, [file, store, mapId]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const app = new Application();
    let cancelled = false;
    let ready = false;
    let offEvents: (() => void) | undefined;

    const init = app.init({ resizeTo: el, background: '#e8dcc0', antialias: true }).then(() => {
      ready = true;
      if (cancelled) {
        app.destroy(true);
        return;
      }
      el.appendChild(app.canvas);
      const world = new Container();
      const gridGfx = new Graphics();
      const bgSprite = new Sprite();
      const bgPlaceholder = new Graphics();
      world.addChild(bgPlaceholder, bgSprite);
      world.addChild(new Graphics().circle(0.5, 0.5, 0.6).fill(0x2b2620));
      app.stage.addChild(world, gridGfx);

      const getVp = () => {
        const id = latest.current.mapId;
        let vp = viewports.current.get(id);
        if (!vp) {
          vp = { ...DEFAULT_VIEWPORT, x: app.screen.width / 2, y: app.screen.height / 2 };
          viewports.current.set(id, vp);
        }
        return vp;
      };
      const setVp = (vp: Viewport) => viewports.current.set(latest.current.mapId, vp);

      const draw = () => {
        const vp = getVp();
        world.position.set(vp.x, vp.y);
        world.scale.set(vp.scale);
        setScale(vp.scale);
        const bg = latest.current.background;
        const tex = texture.current;
        bgSprite.visible = !!bg && !!tex;
        bgPlaceholder.clear();
        bgPlaceholder.visible = !!bg && !tex;
        if (bg) {
          if (tex) {
            bgSprite.texture = tex;
            bgSprite.position.set(-bg.widthCells / 2, -bg.heightCells / 2);
            bgSprite.width = bg.widthCells;
            bgSprite.height = bg.heightCells;
          } else {
            bgPlaceholder
              .rect(-bg.widthCells / 2, -bg.heightCells / 2, bg.widthCells, bg.heightCells)
              .fill({ color: 0x8a8070, alpha: 0.5 })
              .stroke({ width: 2 / vp.scale, color: 0x8a2b20 });
          }
        }
        gridGfx.clear();
        const g = latest.current.grid;
        if (g.type === 'none' || g.overlay === false || vp.scale < MIN_GRID_PX) return;
        const [minX, minY] = screenToCell([0, 0], vp);
        const [maxX, maxY] = screenToCell([app.screen.width, app.screen.height], vp);
        for (const [x1, y1, x2, y2] of gridSegments(g, { minX, minY, maxX, maxY })) {
          gridGfx.moveTo(x1 * vp.scale + vp.x, y1 * vp.scale + vp.y);
          gridGfx.lineTo(x2 * vp.scale + vp.x, y2 * vp.scale + vp.y);
        }
        gridGfx.stroke({ width: 1, color: 0x2b2620, alpha: 0.35 });
      };
      redraw.current = draw;
      draw();
      app.renderer.on('resize', draw);

      let spaceDown = false;
      let panning = false;
      const canvas = app.canvas;
      const onKeyDown = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (e.code === 'Space' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          spaceDown = true;
          e.preventDefault();
        }
      };
      const onKeyUp = (e: KeyboardEvent) => {
        if (e.code === 'Space') spaceDown = false;
      };
      const onDown = (e: PointerEvent) => {
        if (e.button === 1 || (e.button === 0 && spaceDown)) {
          panning = true;
          canvas.setPointerCapture(e.pointerId);
          e.preventDefault();
        }
      };
      const onMove = (e: PointerEvent) => {
        if (!panning) return;
        setVp(panBy(getVp(), e.movementX, e.movementY));
        draw();
      };
      const onUp = (e: PointerEvent) => {
        if (!panning) return;
        panning = false;
        canvas.releasePointerCapture(e.pointerId);
      };
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const cursor: [number, number] = [e.clientX - rect.left, e.clientY - rect.top];
        setVp(zoomAt(getVp(), cursor, Math.exp(-e.deltaY * 0.0015)));
        draw();
      };
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      canvas.addEventListener('pointerdown', onDown);
      canvas.addEventListener('pointermove', onMove);
      canvas.addEventListener('pointerup', onUp);
      canvas.addEventListener('wheel', onWheel, { passive: false });
      offEvents = () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
      };
    });

    return () => {
      cancelled = true;
      redraw.current = () => undefined;
      offEvents?.();
      void init.then(() => {
        if (ready && el.contains(app.canvas)) app.destroy(true);
      });
    };
  }, []);

  const readout =
    grid.type === 'none'
      ? t('grid.scaleNone')
      : t('grid.scale', { size: grid.size, unit: grid.unit });

  return (
    <>
      <div ref={host} style={{ position: 'absolute', inset: 0 }} />
      {missing && (
        <div className="background-warning" role="alert">
          {t('background.missing', { file: missing })}
        </div>
      )}
      <div className="scale-readout" role="status">
        <span
          className="scale-bar"
          style={{ width: grid.type === 'none' ? 0 : Math.min(240, Math.max(8, scale)) }}
        />
        {readout} ·{' '}
        {t('grid.zoom', { percent: Math.round((scale / DEFAULT_VIEWPORT.scale) * 100) })}
      </div>
    </>
  );
}
