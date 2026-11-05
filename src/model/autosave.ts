import type { ProjectSession } from './projectIO';

export const AUTOSAVE_DELAY_MS = 2000;
export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error';

/** Debounced autosave: writes dirty maps `delay` ms after the last change. */
export class Autosaver {
  status: SaveStatus = 'saved';
  private timer: ReturnType<typeof setTimeout> | undefined;
  private unsubscribe: () => void;
  private listeners = new Set<() => void>();

  constructor(
    private session: ProjectSession,
    private delay = AUTOSAVE_DELAY_MS,
  ) {
    this.unsubscribe = session.subscribe(() => this.schedule());
  }

  onStatus(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(status: SaveStatus) {
    this.status = status;
    this.listeners.forEach((fn) => fn());
  }

  private schedule() {
    clearTimeout(this.timer);
    this.set('unsaved');
    this.timer = setTimeout(() => void this.flush(), this.delay);
  }

  /** Save now if anything is dirty (also used on app close and manual save). */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.session.isDirty) {
      this.set('saved');
      return;
    }
    this.set('saving');
    try {
      await this.session.save();
      this.set(this.session.isDirty ? 'unsaved' : 'saved');
    } catch (e) {
      this.set('error');
      throw e;
    }
  }

  dispose() {
    clearTimeout(this.timer);
    this.unsubscribe();
    this.listeners.clear();
  }
}
