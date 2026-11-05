import {
  exists,
  mkdir,
  readDir,
  readFile,
  readTextFile,
  remove,
  writeFile,
  writeTextFile,
} from '@tauri-apps/plugin-fs';
import type { ProjectStore } from './projectStore';

/** ProjectStore backed by the Tauri fs plugin, rooted at an absolute folder path. */
export function createTauriStore(root: string): ProjectStore {
  const abs = (p: string) => `${root.replace(/[\\/]+$/, '')}/${p}`;
  return {
    readText: (p) => readTextFile(abs(p)),
    writeText: (p, text) => writeTextFile(abs(p), text),
    readBinary: (p) => readFile(abs(p)),
    writeBinary: (p, data) => writeFile(abs(p), data),
    mkdir: (p) => mkdir(abs(p), { recursive: true }),
    exists: (p) => exists(abs(p)),
    remove: (p) => remove(abs(p)),
    list: async (p) => (await readDir(abs(p))).filter((e) => e.isFile).map((e) => e.name),
    listDirs: async (p) => {
      const dir = abs(p);
      if (!(await exists(dir))) return [];
      return (await readDir(dir)).filter((e) => e.isDirectory).map((e) => e.name);
    },
  };
}
