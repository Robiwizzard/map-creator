import { useEffect, useRef, useState } from 'react';
import { Application, Container, Graphics, Sprite, Texture } from 'pixi.js';
import { t } from '../i18n';
import { INK_THEME } from './themes/ink';
import { rasterizeSvg, rasterSizeFor } from './crispness';
import symbolPng from '../../content/dev-placeholder/symbol-mountain-01.png?url';

/** Dev page (open with `?crispness` under `npm run dev`): ink symbols and lines at 0.25x-8x zoom. */
const ZOOMS = [0.25, 0.5, 1, 2, 4, 8];
const BASE_PX = 70; // screen pixels per cell at 1x
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M8 88 L38 30 L52 54 L64 38 L92 88 Z M38 30 L44 46 L32 50 M64 38 L68 50" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg>`;

export function CrispnessPage() {
  const host = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  const apply = useRef<(z: number) => void>(() => undefined);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const app = new Application();
    let cancelled = false;
    const ink = INK_THEME.inkColor;
    const init = app
      .init({ resizeTo: el, background: INK_THEME.parchmentColor, antialias: true })
      .then(async () => {
        if (cancelled) {
          app.destroy(true);
          return;
        }
        el.appendChild(app.canvas);
        const world = new Container();
        app.stage.addChild(world);
        // Vector line art: redrawn by Pixi from geometry, so stays sharp when the world is scaled.
        const lines = new Graphics();
        lines
          .moveTo(-2, 1.4)
          .lineTo(2, 1.4)
          .stroke({ width: INK_THEME.strokeWidth.thin, color: ink });
        lines
          .moveTo(-2, 1.6)
          .lineTo(2, 1.6)
          .stroke({ width: INK_THEME.strokeWidth.base, color: ink });
        lines
          .moveTo(-2, 1.9)
          .lineTo(2, 1.9)
          .stroke({ width: INK_THEME.strokeWidth.heavy, color: ink });
        lines.circle(0, 0, 1.2).stroke({ width: INK_THEME.strokeWidth.base, color: ink });
        // Left: PNG sprite scaled up (blurs when magnified). Right: SVG rasterised at zoom resolution.
        const png = new Sprite(Texture.EMPTY);
        const svgSprite = new Sprite(Texture.EMPTY);
        for (const [s, x] of [
          [png, -1.5],
          [svgSprite, 1.5],
        ] as const) {
          s.anchor.set(0.5);
          s.position.set(x, -0.2);
          s.tint = ink;
          s.width = s.height = 1.6;
        }
        world.addChild(lines, png, svgSprite);
        const pngBitmap = await createImageBitmap(await (await fetch(symbolPng)).blob());
        png.texture = Texture.from(pngBitmap);
        png.width = png.height = 1.6;
        let rastered = 0;
        apply.current = (z) => {
          world.position.set(app.screen.width / 2, app.screen.height / 2);
          world.scale.set(BASE_PX * z);
          const px = rasterSizeFor(1.6, BASE_PX * z, window.devicePixelRatio || 1);
          if (px === rastered) return;
          rastered = px;
          void rasterizeSvg(SVG, px).then((tex) => {
            if (cancelled) return;
            svgSprite.texture = tex;
            svgSprite.width = svgSprite.height = 1.6;
          });
        };
        apply.current(zoomRef.current);
      });
    return () => {
      cancelled = true;
      apply.current = () => undefined;
      void init.then(() => {
        if (app.renderer) app.destroy(true);
      });
    };
  }, []);

  useEffect(() => {
    zoomRef.current = zoom;
    apply.current(zoom);
  }, [zoom]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
      <div role="toolbar" style={{ padding: 8, display: 'flex', gap: 8 }}>
        <span>{t('crispness.title')}</span>
        {ZOOMS.map((z) => (
          <button key={z} onClick={() => setZoom(z)} aria-pressed={zoom === z}>
            {t('crispness.zoom', { z })}
          </button>
        ))}
        <span>{t('crispness.legend')}</span>
      </div>
      <div ref={host} style={{ flex: 1, minHeight: 0 }} />
    </div>
  );
}
