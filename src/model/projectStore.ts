/** File access for one project folder. Paths are relative to the folder, using "/". */
export interface ProjectStore {
  readText(path: string): Promise<string>;
  writeText(path: string, text: string): Promise<void>;
  /** Create a directory (and parents). No error if it already exists. */
  mkdir(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  /** Delete a file. */
  remove(path: string): Promise<void>;
}

export class MemoryProjectStore implements ProjectStore {
  readonly files = new Map<string, string>();
  readonly dirs = new Set<string>();

  async readText(path: string): Promise<string> {
    const text = this.files.get(path);
    if (text === undefined) throw new Error(`File not found: ${path}`);
    return text;
  }
  async writeText(path: string, text: string): Promise<void> {
    this.files.set(path, text);
  }
  async mkdir(path: string): Promise<void> {
    this.dirs.add(path);
  }
  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.dirs.has(path);
  }
  async remove(path: string): Promise<void> {
    this.files.delete(path);
  }
}
