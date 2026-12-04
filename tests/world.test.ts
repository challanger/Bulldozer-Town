import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BUILDING, GATE, GRASS, ROCK, makeWorld } from './helpers';

describe('World', () => {
  it('treats everything outside the map as solid rock', () => {
    const w = makeWorld(['...', '...']);
    assert.equal(w.isSolid(-1, 0), true);
    assert.equal(w.isSolid(3, 0), true);
    assert.equal(w.isSolid(0, 2), true);
    assert.equal(w.kindAt(-5, -5), 'rock');
  });

  it('lets a structure override the ground underneath it', () => {
    const w = makeWorld(['.T', '~=']);
    assert.equal(w.kindAt(0, 0), 'grass');
    assert.equal(w.kindAt(1, 0), 'tree');
    assert.equal(w.kindAt(0, 1), 'water');
    assert.equal(w.isSolid(0, 1), true);
    // A bridge on water is walkable.
    assert.equal(w.kindAt(1, 1), 'bridge');
    assert.equal(w.isSolid(1, 1), false);
  });

  it('marks rock and water solid but buildings, trees, walls and roads passable', () => {
    const w = makeWorld(['#~BTWR']);
    assert.deepEqual(
      [0, 1, 2, 3, 4, 5].map((x) => w.isSolid(x, 0)),
      [true, true, false, false, false, false],
    );
  });

  it('orders slowdown: building slowest, then wall, tree, then open ground and roads', () => {
    const w = makeWorld(['BWT.R']);
    const slow = [0, 1, 2, 3].map((x) => w.slowAt(x, 0));
    for (let i = 0; i < slow.length - 1; i++) {
      assert.ok(slow[i] < slow[i + 1], `slow[${i}]=${slow[i]} should be < slow[${i + 1}]=${slow[i + 1]}`);
    }
    assert.equal(slow[3], 1);
    assert.equal(w.slowAt(4, 0), 1, 'roads do not slow you down');
  });

  it('demolishes only the requested cell of a multi-cell building', () => {
    const w = makeWorld(['BBB', 'BBB']);
    const out = w.demolish(1, 0);
    assert.ok(out);
    assert.equal(out.kind, 'building');
    assert.equal(w.structureAt(1, 0), 0);
    for (const [x, y] of [
      [0, 0],
      [2, 0],
      [0, 1],
      [1, 1],
      [2, 1],
    ]) {
      assert.equal(w.structureAt(x, y), BUILDING, `cell ${x},${y} should be untouched`);
    }
  });

  it('turns the ground to dirt when a structure is demolished', () => {
    const w = makeWorld(['T']);
    const out = w.demolish(0, 0);
    assert.ok(out);
    assert.equal(w.kindAt(0, 0), 'dirt');
    assert.deepEqual(
      out.changes.map((c) => c.layer).sort(),
      ['ground', 'structures'],
    );
  });

  it('refuses to demolish rock, bridges, or empty ground', () => {
    const w = makeWorld(['#.=']);
    assert.equal(w.demolish(0, 0), null);
    assert.equal(w.demolish(1, 0), null);
    assert.equal(w.demolish(2, 0), null);
    assert.equal(w.structureAt(0, 0), ROCK);
  });

  it('paints dirt on grass once, and never under a structure or on water', () => {
    const w = makeWorld(['.T~']);
    assert.ok(w.paintDirt(0, 0));
    assert.equal(w.kindAt(0, 0), 'dirt');
    assert.equal(w.paintDirt(0, 0), null, 'already dirt');
    assert.equal(w.paintDirt(1, 0), null, 'structure on top');
    assert.equal(w.paintDirt(2, 0), null, 'water');
    assert.equal(w.groundAt(1, 0), GRASS, 'ground below the tree is unchanged until it is demolished');
  });

  it('reports dirt progress from 0 to 1', () => {
    const w = makeWorld(['..', '#.']);
    // The rock cell sits on grass but is solid, so it does not count: 3 reachable cells.
    assert.equal(w.convertibleCount, 3);
    assert.equal(w.dirtProgress, 0);
    w.paintDirt(0, 0);
    assert.ok(Math.abs(w.dirtProgress - 1 / 3) < 1e-9);
    w.paintDirt(1, 0);
    w.paintDirt(1, 1);
    assert.equal(w.dirtProgress, 1);
  });

  it('uses a stable dirt tile per cell', () => {
    const w = makeWorld(['..']);
    assert.equal(w.dirtGidFor(1, 0), w.dirtGidFor(1, 0));
    assert.ok(w.defs.dirtGids.includes(w.dirtGidFor(0, 0)));
  });

  it('gates are solid, indestructible and removable with clearStructures', () => {
    const w = makeWorld(['.G.', '.G.']);
    assert.equal(w.isSolid(1, 0), true);
    assert.equal(w.kindAt(1, 0), 'gate');
    assert.equal(w.demolish(1, 0), null);
    assert.equal(w.structureAt(1, 0), GATE);
    const before = w.convertibleCount;
    const changes = w.clearStructures('gate', { x0: 0, y0: 0, x1: 2, y1: 1 });
    assert.equal(changes.length, 2);
    assert.equal(w.isSolid(1, 0), false);
    assert.equal(w.convertibleCount, before + 2, 'opened ground counts toward dirt progress');
  });

  it('clearStructures only touches the requested kind inside the rectangle', () => {
    const w = makeWorld(['GTG', 'GBG']);
    const changes = w.clearStructures('gate', { x0: 0, y0: 0, x1: 1, y1: 1 });
    assert.equal(changes.length, 2, 'the two gates in columns 0-1');
    assert.equal(w.kindAt(2, 0), 'gate', 'gate outside the rectangle stays');
    assert.equal(w.kindAt(1, 0), 'tree');
  });
});
