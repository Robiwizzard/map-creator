import type { ProjectStore } from './projectStore';

/**
 * ProjectStore backed by the browser's File System Access API (Chrome and Edge), rooted at a
 * folder the user picked. Used when the app runs in a plain browser tab instead of Tauri.
 */
export function createBrowserStore(root: FileSystemDirectoryHandle): ProjectStore {
  const split = (p: string) => p.split('/').filter(Boolean);
  const dirAt = async (parts: string[], create: boolean) => {
    let dir = root;
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
    return dir;
  };
  const fileAt = async (path: string, create: boolean) => {
    const parts = split(path);
    const name = parts.pop();
    if (!name) throw new Error(`Not a file path: ${path}`);
    return (await dirAt(parts, create)).getFileHandle(name, { create });
  };
  const write = async (path: string, data: string | Uint8Array) => {
    const out = await (await fileAt(path, true)).createWritable();
    await out.write(data as string | Uint8Array<ArrayBuffer>);
    await out.close();
  };
  const entries = async (path: string, kind: FileSystemHandleKind) => {
    const names: string[] = [];
    for await (const [name, handle] of (await dirAt(split(path), false)).entries()) {
      if (handle.kind === kind) names.push(name);
    }
    return names;
  };
  const isDir = (path: string) =>
    dirAt(split(path), false).then(
      () => true,
      () => false,
    );
  return {
    readText: async (p) => (await (await fileAt(p, false)).getFile()).text(),
    writeText: write,
    readBinary: async (p) =>
      new Uint8Array(await (await (await fileAt(p, false)).getFile()).arrayBuffer()),
    writeBinary: write,
    mkdir: async (p) => void (await dirAt(split(p), true)),
    exists: (p) =>
      fileAt(p, false).then(
        () => true,
        () => isDir(p),
      ),
    remove: async (p) => {
      const parts = split(p);
      const name = parts.pop();
      if (name) await (await dirAt(parts, false)).removeEntry(name);
    },
    list: (p) => entries(p, 'file'),
    listDirs: async (p) => ((await isDir(p)) ? entries(p, 'directory') : []),
  };
}

type DirectoryPicker = (options?: {
  mode?: 'read' | 'readwrite';
}) => Promise<FileSystemDirectoryHandle>;

const directoryPicker = (): DirectoryPicker | undefined =>
  (globalThis as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker;

/** True when this browser can read and write a folder the user picks. */
export function browserFoldersSupported(): boolean {
  return typeof directoryPicker() === 'function';
}

/** Show the browser's folder picker. Resolves to null when the user cancels. */
export async function pickBrowserFolder(
  mode: 'read' | 'readwrite',
): Promise<FileSystemDirectoryHandle | null> {
  const pick = directoryPicker();
  if (!pick) throw new Error('This browser has no folder picker.');
  try {
    return await pick({ mode });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null;
    throw e;
  }
}
