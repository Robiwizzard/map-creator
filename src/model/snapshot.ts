import type { ProjectStore } from './projectStore';
import { PROJECT_FILE } from './projectIO';

const pad = (n: number) => String(n).padStart(2, '0');

/** Local time as YYYY-MM-DD_HH-mm-ss. */
export function snapshotName(d: Date): string {
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`
  );
}

/** Copy project.json and maps/ into snapshots/<timestamp>/. Returns the folder name. */
export async function takeSnapshot(store: ProjectStore, now = new Date()): Promise<string> {
  const name = snapshotName(now);
  const root = `snapshots/${name}`;
  await store.mkdir(`${root}/maps`);
  await store.writeText(`${root}/${PROJECT_FILE}`, await store.readText(PROJECT_FILE));
  for (const entry of await store.list('maps')) {
    await store.writeText(`${root}/maps/${entry}`, await store.readText(`maps/${entry}`));
  }
  return name;
}
