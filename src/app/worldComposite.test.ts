import { describe, expect, it } from 'vitest';
import { composeCommands } from '../model/commands';
import { createProject } from '../model/projectIO';
import { MemoryProjectStore } from '../model/projectStore';
import { GeneratorRun } from '../generators/framework';
import { worldGenerator } from '../generators/world/worldGenerator';
import { placeBurgCommand } from '../generators/world/worldMarkerEdit';
import {
  settlementModeAllowed,
  worldDeleteBurgsAndItems,
  worldMarkerPatchCommand,
  worldMoveBurgsAndItems,
} from './worldComposite';

async function setup() {
  const session = await createProject(new MemoryProjectStore(), 'W');
  const doc = session.rootMap;
  const level = doc.levels[0];
  const acc = (seed: string) => {
    const run = new GeneratorRun(
      worldGenerator,
      { session, doc, levelId: level.id, library: new Map() },
      seed,
      { template: 'continents', cellsDesired: 2000, size: 'small' } as never,
    );
    run.preview();
    run.accept();
  };
  acc('a');
  const labels = () =>
    (level.layers.find((l) => l.id === 'labels')!.settlement?.labels ?? []) as {
      id: string;
      pos: [number, number];
    }[];
  const h = () => session.historyFor(doc.id);
  const p = placeBurgCommand(session, doc, {
    levelId: level.id,
    name: 'X',
    size: 'town',
    pos: [5, 5],
  });
  h().execute(p);
  return { session, doc, level, labels, acc, h, p };
}

describe('world composites', () => {
  it('only river and label settlement modes are allowed on a world', () => {
    expect(settlementModeAllowed(true, 'river')).toBe(true);
    expect(settlementModeAllowed(true, 'label')).toBe(true);
    expect(settlementModeAllowed(true, 'lot')).toBe(false);
    expect(settlementModeAllowed(false, 'lot')).toBe(true);
  });

  it('a panel patch on a generated burg protects it from re-accept', async () => {
    const w = await setup();
    const g = w.doc.markers.find((m) => m.burg !== undefined && !m.labelId)!;
    const cmd = worldMarkerPatchCommand(w.session, w.doc, {
      levelId: w.level.id,
      ids: [g.id],
      patch: { label: 'MyTown' },
    });
    w.h().execute(cmd);
    expect(w.doc.markers.find((m) => m.id === g.id)!.edited).toBe(true);
    w.h().undo();
    expect(w.doc.markers.find((m) => m.id === g.id)!.label).toBe(g.label);
    expect(w.doc.markers.find((m) => m.id === g.id)!.edited).toBeUndefined();
    w.h().redo();
    w.acc('b');
    expect(w.doc.markers.find((m) => m.id === g.id)?.label).toBe('MyTown');
  });

  it('deleting a burg with its own label undoes to one label', async () => {
    const w = await setup();
    const cmds = worldDeleteBurgsAndItems(w.session, w.doc, {
      levelId: w.level.id,
      markerIds: [w.p.markerId],
      settlementIds: [w.p.labelId],
    });
    w.h().execute(composeCommands('del', cmds));
    expect(w.labels().filter((l) => l.id === w.p.labelId)).toHaveLength(0);
    w.h().undo();
    expect(w.labels().filter((l) => l.id === w.p.labelId)).toHaveLength(1);
    expect(w.doc.markers.some((m) => m.id === w.p.markerId)).toBe(true);
  });

  it('moving a burg with its own label moves and restores the label once', async () => {
    const w = await setup();
    const cmds = worldMoveBurgsAndItems(w.session, w.doc, {
      levelId: w.level.id,
      markerIds: [w.p.markerId],
      settlementIds: [w.p.labelId],
      delta: [2, 0],
    });
    const label = () => w.labels().find((l) => l.id === w.p.labelId)!;
    const before = [...label().pos];
    w.h().execute(composeCommands('mv', cmds));
    expect(w.doc.markers.find((m) => m.id === w.p.markerId)!.pos).toEqual([7, 5]);
    expect(label().pos[0]).toBeCloseTo(before[0] + 2);
    w.h().undo();
    expect(w.doc.markers.find((m) => m.id === w.p.markerId)!.pos).toEqual([5, 5]);
    expect(label().pos).toEqual(before);
  });
});
