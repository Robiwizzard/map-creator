import { useEffect, useRef } from 'react';
import { Application, Graphics } from 'pixi.js';

/** PixiJS canvas that fills its parent and resizes with it. */
export function MapCanvas() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const app = new Application();
    let cancelled = false;
    let ready = false;

    const init = app.init({ resizeTo: el, background: '#e8dcc0', antialias: true }).then(() => {
      ready = true;
      if (cancelled) {
        app.destroy(true);
        return;
      }
      el.appendChild(app.canvas);
      const g = new Graphics().circle(0, 0, 40).fill(0x2b2620);
      app.stage.addChild(g);
      const center = () => g.position.set(app.screen.width / 2, app.screen.height / 2);
      center();
      app.renderer.on('resize', center);
    });

    return () => {
      cancelled = true;
      void init.then(() => {
        if (ready && el.contains(app.canvas)) app.destroy(true);
      });
    };
  }, []);

  return <div ref={host} style={{ position: 'absolute', inset: 0 }} />;
}
