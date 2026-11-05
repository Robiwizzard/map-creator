import { mapFileFor, ROOT_MAP_ID } from './projectIO';
import type { MapDoc, MapKind, MapRef, Project } from './types';

export interface NewMapInput {
  name: string;
  kind: MapKind;
  parent: string;
}

export interface TreeNode {
  ref: MapRef;
  children: TreeNode[];
}

export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function uniqueId(project: Project, name: string, kind: MapKind): string {
  const base = slugify(name) || kind;
  const taken = new Set(project.maps.map((m) => m.id));
  if (!taken.has(base)) return base;
  for (;;) {
    const id = `${base}-${Math.random().toString(36).slice(2, 6)}`;
    if (!taken.has(id)) return id;
  }
}

/** Add a map as a child of `parent`. Any kind may be the child of any kind. */
export function addMap(project: Project, input: NewMapInput): { project: Project; ref: MapRef } {
  const id = uniqueId(project, input.name, input.kind);
  const ref: MapRef = {
    id,
    kind: input.kind,
    parent: input.parent,
    file: mapFileFor(input.kind, id),
    name: input.name,
  };
  return { project: { ...project, maps: [...project.maps, ref] }, ref };
}

/** Change the display name only; id and file stay stable. */
export function renameMap(project: Project, id: string, name: string): Project {
  return { ...project, maps: project.maps.map((m) => (m.id === id ? { ...m, name } : m)) };
}

/**
 * Remove a map: children move to its parent, and markers (in the given docs)
 * that targeted it get `target: null`. The root map cannot be deleted.
 */
export function deleteMap(
  project: Project,
  docs: MapDoc[],
  id: string,
): { project: Project; docs: MapDoc[]; removed: MapRef } {
  const removed = project.maps.find((m) => m.id === id);
  if (!removed) throw new Error(`Unknown map: ${id}`);
  if (id === project.rootMap || id === ROOT_MAP_ID)
    throw new Error('The root map cannot be deleted');
  const maps = project.maps
    .filter((m) => m.id !== id)
    .map((m) => (m.parent === id ? { ...m, parent: removed.parent } : m));
  const out = docs.map((d) =>
    d.markers.some((mk) => mk.target === id)
      ? { ...d, markers: d.markers.map((mk) => (mk.target === id ? { ...mk, target: null } : mk)) }
      : d,
  );
  return { project: { ...project, maps }, docs: out as MapDoc[], removed };
}

export function buildTree(project: Project): TreeNode[] {
  const nodes = new Map<string, TreeNode>(
    project.maps.map((m) => [m.id, { ref: m, children: [] }]),
  );
  const roots: TreeNode[] = [];
  for (const m of project.maps) {
    const parent = m.parent ? nodes.get(m.parent) : undefined;
    (parent ? parent.children : roots).push(nodes.get(m.id)!);
  }
  return roots;
}
