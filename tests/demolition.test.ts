import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_BULLDOZER, createBulldozer, stepBulldozer } from '../src/logic/bulldozer';
import { Demolisher } from '../src/logic/demolition';
import { Simulation } from '../src/logic/simulation';
import { BUILDING, centre, makeWorld, RICH } from './helpers';

const DT = 1 / 60;

describe('Demolisher', () => {
  it('needs the structure toughness worth of pushing time', () => {
    const w = makeWorld(['T']);
    const d = new Demolisher(w);
    const toughness = w.propsAt(0, 0).toughness;
    let t = 0;
    let gone = false;
    while (!gone && t < 5) {
      gone = d.update([{ cx: 0, cy: 0 }], DT).demolished.length > 0;
      t += DT;
    }
    assert.ok(gone);
    assert.ok(Math.abs(t - toughness) < 2 * DT, `took ${t}s, toughness ${toughness}s`);
    assert.equal(w.structureAt(0, 0), 0);
  });

  it('takes longer to demolish a building than a wall or a tree; roads cannot be demolished', () => {
    const w = makeWorld(['BWTR']);
    assert.ok(w.propsAt(0, 0).toughness > w.propsAt(1, 0).toughness);
    assert.ok(w.propsAt(1, 0).toughness > w.propsAt(2, 0).toughness);
    assert.equal(w.canDemolish(3, 0), false, 'roads stay');
  });

  it('only destroys the touched square of a multi-square building', () => {
    const w = makeWorld(['BBBB', 'BBBB', 'BBBB']);
    const d = new Demolisher(w);
    for (let i = 0; i < 120; i++) d.update([{ cx: 1, cy: 1 }], DT);
    assert.equal(w.structureAt(1, 1), 0);
    let remaining = 0;
    for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) if (w.structureAt(x, y) === BUILDING) remaining++;
    assert.equal(remaining, 11);
  });

  it('reports what is being pushed before it falls', () => {
    const w = makeWorld(['W']);
    const d = new Demolisher(w);
    const first = d.update([{ cx: 0, cy: 0 }], DT);
    assert.deepEqual(first.pushing, ['wall']);
    assert.equal(first.demolished.length, 0);
    assert.ok(d.progressAt(0, 0) > 0 && d.progressAt(0, 0) < 1);
  });

  it('ignores rock, water and empty cells', () => {
    const w = makeWorld(['#~.']);
    const d = new Demolisher(w);
    const res = d.update([{ cx: 0, cy: 0 }, { cx: 1, cy: 0 }, { cx: 2, cy: 0 }], 10);
    assert.equal(res.demolished.length, 0);
    assert.equal(res.pushing.length, 0);
  });
});

describe('demolition tuning', () => {
  it('every square falls before the blade edge can leave it (no half-demolished buildings)', () => {
    const w = makeWorld(['BWT']);
    for (let x = 0; x < 3; x++) {
      const p = w.propsAt(x, 0);
      const crossing = w.tileSize / (DEFAULT_BULLDOZER.maxSpeed * p.slow);
      assert.ok(p.toughness < crossing * 0.8, `${p.kind}: toughness ${p.toughness}s vs ${crossing.toFixed(2)}s crossing`);
    }
  });
});

describe('driving through structures', () => {
  function run(rows: string[], startCell: [number, number], seconds: number) {
    const w = makeWorld(rows);
    const sim = new Simulation({ world: w, spawns: { player: centre(...startCell), people: [], cars: [] } }, { ...RICH, regrowDelay: 1000 });
    const events = [];
    for (let t = 0; t < seconds; t += DT) events.push(...sim.update(DT, { x: 1, y: 0 }));
    return { w, sim, events };
  }

  it('leaves a dirt trail, clears trees and walls, but leaves roads alone', () => {
    const { w, sim } = run(['.TW.R....'], [0, 0], 4);
    for (const x of [1, 2]) assert.equal(w.structureAt(x, 0), 0, `cell ${x} should be cleared`);
    assert.notEqual(w.structureAt(4, 0), 0, 'the road is still there');
    assert.equal(w.kindAt(2, 0), 'dirt');
    assert.equal(w.kindAt(4, 0), 'road');
    // Only whole buildings are tracked: trees and walls fall but are not counted.
    assert.equal(sim.buildingsDestroyed, 0);
  });

  it('turns every grass cell it passes over into dirt, but not untouched cells', () => {
    const { w } = run(['.......', '.......', '.......'], [0, 1], 2);
    assert.equal(w.kindAt(0, 1), 'dirt');
    assert.equal(w.kindAt(3, 1), 'dirt');
    assert.equal(w.kindAt(3, 0), 'grass', 'a row away from the path is untouched');
    assert.equal(w.kindAt(3, 2), 'grass');
  });

  it('eats through a building a square at a time and leaves the rest standing', () => {
    // A 3x3 building with the bulldozer driving through the middle row.
    const { w } = run(['.....BBB....', '.....BBB....', '.....BBB....'], [0, 1], 6);
    for (let x = 5; x <= 7; x++) assert.equal(w.structureAt(x, 1), 0, `middle row cell ${x}`);
    // The blade is 20px wide so rows above/below stay (the bulldozer is only ~1 cell wide).
    assert.equal(w.structureAt(6, 0), BUILDING);
    assert.equal(w.structureAt(6, 2), BUILDING);
  });

  it('takes out two full rows when driving along the line between them', () => {
    // Start on the line between rows 1 and 2 so the blade straddles both.
    const world = makeWorld(['.....BBBB...', '.....BBBB...', '.....BBBB...']);
    const sim = new Simulation({ world, spawns: { player: { x: 16, y: 64 }, people: [], cars: [] } }, { ...RICH, regrowDelay: 1000 });
    for (let t = 0; t < 8; t += DT) sim.update(DT, { x: 1, y: 0 });
    for (let x = 5; x <= 8; x++) {
      assert.equal(world.structureAt(x, 1), 0, `row 1 col ${x}`);
      assert.equal(world.structureAt(x, 2), 0, `row 2 col ${x}`);
    }
    assert.equal(world.structureAt(6, 0), BUILDING, 'the row above the blade is untouched');
  });

  it('is slowed while pushing through a building, then speeds up again', () => {
    const w = makeWorld(['.....BBBBB.......']);
    const sim = new Simulation({ world: w, spawns: { player: centre(0, 0), people: [], cars: [] } }, { ...RICH, regrowDelay: 1000 });
    let minSlow = 1;
    let sawPush = false;
    for (let t = 0; t < 8; t += DT) {
      sim.update(DT, { x: 1, y: 0 });
      minSlow = Math.min(minSlow, sim.slow);
      if (sim.pushing === 'building') sawPush = true;
    }
    assert.ok(sawPush);
    assert.ok(minSlow <= 0.25 + 1e-9);
    assert.equal(sim.slow, 1, 'back to full speed after the building');
  });

  it('emits a demolish event with the kind and pixel position', () => {
    const { events } = run(['.T...'], [0, 0], 2);
    const d = events.find((e) => e.type === 'demolish');
    assert.ok(d && d.type === 'demolish');
    assert.equal(d.kind, 'tree');
    assert.equal(d.cx, 1);
    assert.equal(d.x, 1.5 * 32);
  });

  it('emits tile changes for the view to apply', () => {
    const { events } = run(['.T...'], [0, 0], 2);
    const tiles = events.filter((e) => e.type === 'tiles');
    assert.ok(tiles.length > 0);
    const all = tiles.flatMap((e) => (e.type === 'tiles' ? e.changes : []));
    assert.ok(all.some((c) => c.layer === 'structures' && c.gid === 0 && c.cx === 1));
    assert.ok(all.some((c) => c.layer === 'ground'));
  });

  it('keeps the whole-map dirt progress in sync', () => {
    const { w } = run(['......'], [0, 0], 3);
    assert.ok(w.dirtProgress > 0.5);
    assert.ok(DEFAULT_BULLDOZER.maxSpeed > 0 && createBulldozer(0, 0).speed === 0);
    assert.ok(typeof stepBulldozer === 'function');
  });
});
