import { describe, expect, it } from 'vitest';
import { createBrowserStore } from './browserStore';
import { createProject, openProject } from './projectIO';

/** Minimal in-memory stand-in for a FileSystemDirectoryHandle. */
class FakeDir {
  readonly kind = 'directory';
  readonly dirs = new Map<string, FakeDir>();
  readonly files = new Map<string, Uint8Array>();

  async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
    let dir = this.dirs.get(name);
    if (!dir) {
      if (!opts?.create || this.files.has(name)) throw new Error(`NotFound: ${name}`);
      dir = new FakeDir();
      this.dirs.set(name, dir);
    }
    return dir;
  }
  async getFileHandle(name: string, opts?: { create?: boolean }) {
    if (this.dirs.has(name)) throw new Error(`TypeMismatch: ${name}`);
    if (!this.files.has(name)) {
      if (!opts?.create) throw new Error(`NotFound: ${name}`);
      this.files.set(name, new Uint8Array());
    }
    return {
      kind: 'file',
      getFile: async () => {
        const data = this.files.get(name)!;
        return {
          text: async () => new TextDecoder().decode(data),
          arrayBuffer: async () => data.slice().buffer,
        };
      },
      createWritable: async () => {
        let next = new Uint8Array();
        return {
          write: async (data: string | Uint8Array) => {
            next = typeof data === 'string' ? new TextEncoder().encode(data) : data.slice();
          },
          close: async () => void this.files.set(name, next),
        };
      },
    };
  }
  async removeEntry(name: string) {
    if (!this.files.delete(name) && !this.dirs.delete(name)) throw new Error(`NotFound: ${name}`);
  }
  async *entries() {
    for (const [name, dir] of this.dirs) yield [name, dir] as const;
    for (const name of this.files.keys()) yield [name, { kind: 'file' }] as const;
  }
}

const storeOn = (dir: FakeDir) => createBrowserStore(dir as unknown as FileSystemDirectoryHandle);

describe('createBrowserStore', () => {
  it('reads back text and binary files, creating parent folders', async () => {
    const store = storeOn(new FakeDir());
    await store.writeText('maps/world.json', '{"a":1}');
    await store.writeBinary('assets/img/a.png', new Uint8Array([1, 2, 3]));
    expect(await store.readText('maps/world.json')).toBe('{"a":1}');
    expect([...(await store.readBinary('assets/img/a.png'))]).toEqual([1, 2, 3]);
  });

  it('reports files, folders and missing paths', async () => {
    const store = storeOn(new FakeDir());
    await store.mkdir('exports/notes');
    await store.writeText('project.json', '{}');
    expect(await store.exists('project.json')).toBe(true);
    expect(await store.exists('exports/notes')).toBe(true);
    expect(await store.exists('maps/none.json')).toBe(false);
    await expect(store.readText('maps/none.json')).rejects.toThrow();
  });

  it('lists files and sub-folders separately and removes files', async () => {
    const store = storeOn(new FakeDir());
    await store.writeText('assets/a.json', '1');
    await store.writeText('assets/pack/b.json', '2');
    expect(await store.list('assets')).toEqual(['a.json']);
    expect(await store.listDirs('assets')).toEqual(['pack']);
    expect(await store.listDirs('missing')).toEqual([]);
    await store.remove('assets/a.json');
    expect(await store.exists('assets/a.json')).toBe(false);
  });

  it('holds a project that can be created and opened again', async () => {
    const dir = new FakeDir();
    await createProject(storeOn(dir), 'Browser world');
    const session = await openProject(storeOn(dir));
    expect(session.project.name).toBe('Browser world');
    expect(session.rootMap.kind).toBe('world');
  });
});
