/** True for files that must be rasterised from SVG instead of decoded as a bitmap. */
export const isSvgFile = (file: string): boolean => /\.svg$/i.test(file);

interface Entry<T> {
  /** SVG markup; null once loading failed. */
  svg?: string | null;
  loadingSvg: boolean;
  /** Raster size most recently asked for. */
  wanted: number;
  /** Rasterisation in flight for this size. */
  pending?: number;
  current?: { px: number; tex: T };
}

export interface SvgTextureCacheOptions<T> {
  /** Fetch the SVG markup for a cache key. */
  loadSvg: (key: string) => Promise<string>;
  /** Rasterise markup to a square texture of `px` pixels. */
  rasterize: (svg: string, px: number) => Promise<T>;
  /** Called when a new texture is ready (callers rebuild their sprites here). */
  onChange: () => void;
  /** Called with a texture that was replaced by a newer bucket. */
  dispose?: (tex: T) => void;
}

/**
 * Crisp SVG textures at a zoom-dependent raster size (see `rasterSizeFor`). `get` is synchronous:
 * it returns the texture for the wanted size, else the previous bucket (slightly soft, never a
 * placeholder), and starts a re-rasterise whenever the wanted size changes.
 */
export class SvgTextureCache<T> {
  private entries = new Map<string, Entry<T>>();
  /** Number of rasterisations started (tests). */
  rasterCount = 0;

  constructor(private opts: SvgTextureCacheOptions<T>) {}

  /** Texture for `key` at `px`; undefined while nothing is ready or when loading failed. */
  get(key: string, px: number): T | undefined {
    let e = this.entries.get(key);
    if (!e) {
      e = { loadingSvg: false, wanted: px };
      this.entries.set(key, e);
    }
    e.wanted = px;
    if (e.current?.px === px) return e.current.tex;
    if (e.svg === null) return undefined;
    if (e.svg === undefined) {
      if (!e.loadingSvg) this.loadText(key, e);
    } else if (e.pending !== px) this.raster(key, e, px);
    return e.current?.tex;
  }

  private loadText(key: string, e: Entry<T>): void {
    e.loadingSvg = true;
    void this.opts
      .loadSvg(key)
      .then(
        (svg) => (e.svg = svg),
        () => (e.svg = null),
      )
      .then(() => {
        e.loadingSvg = false;
        if (e.svg) this.raster(key, e, e.wanted);
        else this.opts.onChange();
      });
  }

  private raster(key: string, e: Entry<T>, px: number): void {
    e.pending = px;
    this.rasterCount++;
    void this.opts.rasterize(e.svg as string, px).then(
      (tex) => {
        if (e.pending === px) e.pending = undefined;
        if (px !== e.wanted) {
          this.opts.dispose?.(tex);
          // The zoom moved on while this was rendering; make sure the wanted size gets done.
          if (e.pending === undefined && e.current?.px !== e.wanted) this.raster(key, e, e.wanted);
          return;
        }
        const old = e.current;
        e.current = { px, tex };
        this.opts.onChange();
        if (old) this.opts.dispose?.(old.tex);
      },
      () => {
        if (e.pending === px) e.pending = undefined;
        e.svg = null;
        this.opts.onChange();
      },
    );
  }
}
