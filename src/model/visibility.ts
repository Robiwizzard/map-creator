import { filterSettlement, pruneSettlementDependents } from './settlement';
import type { Layer, MapDoc, Marker, Project } from './types';

const isPlayer = (x: { visibility: string }) => x.visibility === 'player';

/** Player view of one layer's content: every `gm` item is removed. The layer itself must be a player layer. */
function filterLayer(layer: Layer): Layer {
  const out: Layer = { ...layer };
  if (layer.walls) {
    out.walls = layer.walls.filter(isPlayer);
    const ids = new Set(out.walls.map((w) => w.id));
    out.openings = (layer.openings ?? []).filter((o) => isPlayer(o) && ids.has(o.wallId));
  } else if (layer.openings) {
    out.openings = layer.openings.filter(isPlayer);
  }
  if (layer.objects) out.objects = layer.objects.filter(isPlayer);
  if (layer.lights) out.lights = layer.lights.filter(isPlayer);
  if (layer.notes) out.notes = layer.notes.filter(isPlayer);
  if (layer.settlement) out.settlement = filterSettlement(layer.settlement);
  return out;
}

/** Layers a player may see: `gm` layers are dropped, the rest lose their `gm` items. */
export function filterLayersForPlayer(layers: Layer[]): Layer[] {
  return pruneSettlementDependents(layers.filter(isPlayer).map(filterLayer));
}

/**
 * Markers live on the map but each level has a `markers` layer: if any of the given (unfiltered)
 * layers is a `gm` markers layer, all markers are hidden; otherwise `gm` markers are dropped.
 */
export function filterMarkersForPlayer(markers: Marker[], layers: Layer[]): Marker[] {
  if (layers.some((l) => l.type === 'markers' && l.visibility === 'gm')) return [];
  return markers.filter(isPlayer);
}

/** Markers shown on a level: those without a `levelId` and those pinned to this level. */
export function markersOnLevel(markers: Marker[], levelId: string | undefined): Marker[] {
  return markers.filter((m) => !m.levelId || m.levelId === levelId);
}

/**
 * The player's copy of a map (the input is not modified). All exports and the View-mode
 * Player toggle go through this.
 */
export function filterForPlayer(map: MapDoc): MapDoc {
  return {
    ...map,
    levels: map.levels.map((lv) => ({ ...lv, layers: filterLayersForPlayer(lv.layers) })),
    markers: filterMarkersForPlayer(
      map.markers,
      map.levels.flatMap((lv) => lv.layers),
    ),
  };
}

/** Maps from the root to `mapId`, following the `parent` chain (cycle-safe). */
export function breadcrumbs(project: Project, mapId: string): Project['maps'] {
  const chain: Project['maps'] = [];
  const seen = new Set<string>();
  let cur = project.maps.find((m) => m.id === mapId);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    cur = cur.parent ? project.maps.find((m) => m.id === cur!.parent) : undefined;
  }
  return chain;
}

/** Split a marker target into map id and optional level id. */
export function parseTarget(target: string): { mapId: string; levelId?: string } {
  const [mapId, levelId] = target.split('#');
  return { mapId, levelId: levelId || undefined };
}
