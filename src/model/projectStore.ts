/** File access for one project folder. Paths are relative to the folder, using "/". */
export interface ProjectStore {
  readText(path: string): Promise<string>;
  writeText(path: string, text: string): Promise<void>;
  readBinary(path: string): Promise<Uint8Array>;
  writeBinary(path: string, data: Uint8Array): Promise<void>;
  /** Create a directory (and parents). No error if it already exists. */
  mkdir(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  /** Delete a file. */
  remove(path: string): Promise<void>;
  /** Names of the files directly inside a directory. */
  list(path: string): Promise<string[]>;
  /** Names of the sub-directories directly inside a directory (empty when it does not exist). */
  listDirs(path: string): Promise<string[]>;
}

export class MemoryProjectStore implements ProjectStore {
  readonly files = new Map<string, string>();
  readonly binaries = new Map<string, Uint8Array>();
  readonly dirs = new Set<string>();

  async readText(path: string): Promise<string> {
    const text = this.files.get(path);
    if (text === undefined) throw new Error(`File not found: ${path}`);
    return text;
  }
  async writeText(path: string, text: string): Promise<void> {
    this.files.set(path, text);
  }
  async readBinary(path: string): Promise<Uint8Array> {
    const data = this.binaries.get(path);
    if (data === undefined) throw new Error(`File not found: ${path}`);
    return data;
  }
  async writeBinary(path: string, data: Uint8Array): Promise<void> {
    this.binaries.set(path, data);
  }
  async mkdir(path: string): Promise<void> {
    this.dirs.add(path);
  }
  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.binaries.has(path) || this.dirs.has(path);
  }
  async remove(path: string): Promise<void> {
    this.files.delete(path);
    this.binaries.delete(path);
  }
  async list(path: string): Promise<string[]> {
    const prefix = `${path}/`;
    return [...this.files.keys()]
      .filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
      .map((k) => k.slice(prefix.length));
  }
  async listDirs(path: string): Promise<string[]> {
    const prefix = `${path}/`;
    const names = new Set<string>();
    const paths = [...this.files.keys(), ...this.binaries.keys(), ...this.dirs];
    for (const k of paths) {
      if (!k.startsWith(prefix)) continue;
      const rest = k.slice(prefix.length);
      const i = rest.indexOf('/');
      if (i > 0) names.add(rest.slice(0, i));
      else if (this.dirs.has(k) && rest) names.add(rest);
    }
    return [...names];
  }
}
