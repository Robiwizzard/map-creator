const KEY = 'mapCreator.lastProject';

type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function getLastProject(storage: KV): string | null {
  return storage.getItem(KEY);
}
export function setLastProject(storage: KV, path: string): void {
  storage.setItem(KEY, path);
}
export function clearLastProject(storage: KV): void {
  storage.removeItem(KEY);
}
