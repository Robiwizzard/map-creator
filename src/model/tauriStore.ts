import { exists, mkdir, readTextFile, remove, writeTextFile } from '@tauri-apps/plugin-fs';
import type { ProjectStore } from './projectStore';

/** ProjectStore backed by the Tauri fs plugin, rooted at an absolute folder path. */
export function createTauriStore(root: string): ProjectStore {
  const abs = (p: string) => `${root.replace(/[\\/]+$/, '')}/${p}`;
  return {
    readText: (p) => readTextFile(abs(p)),
    writeText: (p, text) => writeTextFile(abs(p), text),
    mkdir: (p) => mkdir(abs(p), { recursive: true }),
    exists: (p) => exists(abs(p)),
    remove: (p) => remove(abs(p)),
  };
}
