import { isTauri } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { readDir, readFile } from '@tauri-apps/plugin-fs';
import {
  browserFoldersSupported,
  createBrowserStore,
  pickBrowserFolder,
} from '../model/browserStore';
import type { ProjectStore } from '../model/projectStore';
import { createTauriStore } from '../model/tauriStore';

/**
 * File and folder pickers that work both in the desktop app (Tauri dialogs) and in a plain
 * browser tab (File System Access API / file input). Every picker resolves to null on cancel.
 */

export interface PickedFile {
  name: string;
  data: Uint8Array;
}

export interface PickedProjectFolder {
  store: ProjectStore;
  /** Absolute path in the desktop app; only the folder name in a browser. */
  label: string;
  /** True when `label` is a path the project can be reopened from later. */
  reopenable: boolean;
}

/** False in a browser that cannot write to a picked folder (Firefox, Safari). */
export function canPickProjectFolder(): boolean {
  return isTauri() || browserFoldersSupported();
}

export async function pickProjectFolder(): Promise<PickedProjectFolder | null> {
  if (isTauri()) {
    const path = await open({ directory: true });
    if (typeof path !== 'string') return null;
    return { store: createTauriStore(path), label: path, reopenable: true };
  }
  const handle = await pickBrowserFolder('readwrite');
  return handle && { store: createBrowserStore(handle), label: handle.name, reopenable: false };
}

const hasExtension = (name: string, extensions: string[]) =>
  extensions.some((ext) => name.toLowerCase().endsWith(`.${ext}`));

/** Pick one file with one of the given extensions (lower case, no dot). */
export async function pickFile(label: string, extensions: string[]): Promise<PickedFile | null> {
  if (isTauri()) {
    const path = await open({ filters: [{ name: label, extensions }] });
    if (typeof path !== 'string') return null;
    return { name: path.split(/[\\/]/).pop() ?? path, data: await readFile(path) };
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = extensions.map((ext) => `.${ext}`).join(',');
  const file = await new Promise<File | null>((resolve) => {
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
  if (!file || !hasExtension(file.name, extensions)) return null;
  return { name: file.name, data: new Uint8Array(await file.arrayBuffer()) };
}

/** Pick a folder and read the files directly inside it that have one of the extensions. */
export async function pickFolderFiles(extensions: string[]): Promise<PickedFile[] | null> {
  const files: PickedFile[] = [];
  if (isTauri()) {
    const folder = await open({ directory: true });
    if (typeof folder !== 'string') return null;
    const root = folder.replace(/[\\/]+$/, '');
    for (const entry of await readDir(folder)) {
      if (!entry.isFile || !hasExtension(entry.name, extensions)) continue;
      files.push({ name: entry.name, data: await readFile(`${root}/${entry.name}`) });
    }
    return files;
  }
  const handle = await pickBrowserFolder('read');
  if (!handle) return null;
  const store = createBrowserStore(handle);
  for (const name of await store.list('')) {
    if (hasExtension(name, extensions)) files.push({ name, data: await store.readBinary(name) });
  }
  return files;
}
