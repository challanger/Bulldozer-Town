import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_NPC_CONFIG as CFG,
  chooseFleeHeading,
  createCar,
  createPerson,
  isDrivable,
  isPersonWalkable,
  updateNpc,
} from '../src/logic/npc';
import { mulberry32 } from '../src/logic/rng';
import { Simulation } from '../src/logic/simulation';
import { centre, makeWorld } from './helpers';

const DT = 1 / 60;
const open = (w: number, h: number) => makeWorld(Array.from({ length: h }, () => '.'.repeat(w)));

describe('what NPCs can walk and drive on', () => {
  it('people avoid buildings, walls, trees, rock and water but use roads and bridges', () => {
    // . grass, B building, W wall, T tree, # rock, ~ water, R road, = bridge over water
    const w = makeWorld(['.BWT#~R=']);
    assert.deepEqual(
      [...Array(8).keys()].map((x) => isPersonWalkable(w, x, 0)),
      [true, false, false, false, false, false, true, true],
    );
  });

  it('people can cross a bridge', () => {
    const w = makeWorld(['~=~']);
    assert.equal(isPersonWalkable(w, 1, 0), true);
    assert.equal(isPersonWalkable(w, 0, 0), false);
  });

  it('cars drive on roads and bridges only: not grass, dirt or structures', () => {
    const w = makeWorld(['.RBT=']);
    w.paintDirt(0, 0);
    assert.equal(isDrivable(w, 0, 0), false, 'dirt');
    assert.equal(isDrivable(w, 1, 0), true, 'road');
    assert.equal(isDrivable(w, 2, 0), false, 'building');
    assert.equal(isDrivable(w, 3, 0), false, 'tree');
    assert.equal(isDrivable(w, 4, 0), true, 'bridge');
    const grass = makeWorld(['.']);
    assert.equal(isDrivable(grass, 0, 0), false, 'grass');
  });
});

describe('people', () => {
  it('run away from the bulldozer when it gets close, and not when it is far', () => {
    const w = open(30, 30);
    const rng = mulberry32(1);
    const p = createPerson(1, centre(15, 15).x, centre(15, 15).y, rng);
    const bulldozer = { x: p.x - 60, y: p.y }; // to the west, within flee radius
    const events = updateNpc(p, w, bulldozer, DT, rng);
    assert.equal(p.fleeing, true);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'startFlee');
    const x0 = p.x;
    for (let i = 0; i < 60; i++) updateNpc(p, w, bulldozer, DT, rng);
    assert.ok(p.x > x0 + 50, `ran east, moved ${p.x - x0}`);

    const calm = createPerson(2, centre(15, 15).x, centre(15, 15).y, rng);
    updateNpc(calm, w, { x: calm.x - 1000, y: calm.y }, DT, rng);
    assert.equal(calm.fleeing, false);
  });

  it('only announce fleeing once, and calm down when the bulldozer leaves', () => {
    const w = open(30, 30);
    const rng = mulberry32(2);
    const p = createPerson(1, centre(15, 15).x, centre(15, 15).y, rng);
    const near = { x: p.x - 40, y: p.y };
    assert.equal(updateNpc(p, w, near, DT, rng).length, 1);
    assert.equal(updateNpc(p, w, near, DT, rng).length, 0);
    updateNpc(p, w, { x: p.x - 5000, y: p.y }, DT, rng);
    assert.equal(p.fleeing, false);
  });

  it('run faster than they walk', () => {
    assert.ok(CFG.personRun > CFG.personWalk * 2);
  });

  it('never step into a solid or structure cell while wandering or fleeing', () => {
    const w = makeWorld([
      '##########',
      '#...W....#',
      '#.BB.W.T.#',
      '#.BB.....#',
      '#........#',
      '##########',
    ]);
    const rng = mulberry32(3);
    const p = createPerson(1, centre(7, 3).x, centre(7, 3).y, rng);
    for (let i = 0; i < 3000; i++) {
      const bulldozer = i % 600 < 300 ? { x: p.x + 30, y: p.y + 10 } : { x: -999, y: -999 };
      updateNpc(p, w, bulldozer, DT, rng);
      assert.equal(isPersonWalkable(w, w.cellOf(p.x), w.cellOf(p.y)), true, `step ${i} at ${p.x},${p.y}`);
    }
  });

  it('chooseFleeHeading heads away from the threat and returns null when cornered', () => {
    const w = open(10, 10);
    const h = chooseFleeHeading(w, 160, 160, 0, 0); // threat is to the west -> flee east (angle 0)
    assert.ok(h !== null && Math.abs(h) < 0.3);

    // Cornered in a dead end with the threat at the open end: nothing walkable leads away.
    const pocket = makeWorld(['#####', '#...#', '#####']);
    // Standing at the west end; the threat is east (so "away" = west = angle pi) but west is rock.
    const cornered = chooseFleeHeading(pocket, 1.5 * 32, 1.5 * 32, Math.PI, Math.PI, 40);
    assert.equal(cornered, null);
  });

  it('keeps fleeing for a while after a honk even if the bulldozer is far away', () => {
    const w = open(30, 30);
    const sim = new Simulation({
      world: w,
      spawns: { player: centre(15, 15), people: [centre(18, 15)], cars: [] },
    });
    sim.honk();
    sim.update(DT, { x: 0, y: 0 });
    assert.equal(sim.npcs[0].fleeing, true);
    for (let t = 0; t < 4; t += DT) sim.update(DT, { x: 0, y: 0 });
    assert.equal(sim.npcs[0].fleeing, false, 'scare time ran out');
  });
});

describe('cars', () => {
  const cross = [
    '.....R.....',
    '.....R.....',
    '.....R.....',
    '.....R.....',
    'RRRRRRRRRRR',
    '.....R.....',
    '.....R.....',
    '.....R.....',
    '.....R.....',
  ];

  it('stay on the road', () => {
    const w = makeWorld(cross);
    const rng = mulberry32(4);
    const car = createCar(1, w, 5, 1, rng);
    const far = { x: -5000, y: -5000 };
    for (let i = 0; i < 6000; i++) {
      updateNpc(car, w, far, DT, rng);
      const onRoad = isDrivable(w, w.cellOf(car.x), w.cellOf(car.y));
      assert.ok(onRoad, `left the road at ${car.x},${car.y} (step ${i})`);
    }
  });

  it('keep moving rather than parking, and turn around at dead ends', () => {
    const w = makeWorld(['RRRR']);
    const rng = mulberry32(5);
    const car = createCar(1, w, 0, 0, rng);
    let maxX = 0;
    let minXAfter = Infinity;
    for (let i = 0; i < 1200; i++) {
      updateNpc(car, w, { x: -5000, y: 0 }, DT, rng);
      maxX = Math.max(maxX, car.x);
      if (maxX > 3 * 32) minXAfter = Math.min(minXAfter, car.x);
    }
    assert.ok(maxX >= 3.4 * 32, 'reached the far end');
    assert.ok(minXAfter < 2 * 32, 'came back after the dead end');
  });

  it('speed up and flee, picking the road leading away from the bulldozer', () => {
    const w = makeWorld(cross);
    const rng = mulberry32(6);
    // Car arrives at the crossroads heading east; the bulldozer is to the south.
    const car = createCar(1, w, 4, 4, rng);
    car.from = { cx: 4, cy: 4 };
    car.to = { cx: 5, cy: 4 };
    const bulldozer = centre(5, 7);
    const events = updateNpc(car, w, bulldozer, DT, rng);
    assert.equal(car.fleeing, true);
    assert.equal(events[0]?.type, 'startFlee');
    for (let i = 0; i < 120; i++) updateNpc(car, w, bulldozer, DT, rng);
    assert.ok(car.y < centre(5, 4).y + 1, `drove north away from the bulldozer, y=${car.y}`);
  });

  it('turn around when the bulldozer is straight ahead', () => {
    const w = makeWorld(['RRRRRRRRRRRR']);
    const rng = mulberry32(7);
    const car = createCar(1, w, 3, 0, rng);
    car.from = { cx: 3, cy: 0 };
    car.to = { cx: 4, cy: 0 };
    car.x = centre(3, 0).x + 10;
    const bulldozer = centre(7, 0);
    updateNpc(car, w, bulldozer, DT, rng);
    assert.deepEqual(car.to, { cx: 3, cy: 0 }, 'reversed toward the cell behind it');
    const x0 = car.x;
    for (let i = 0; i < 30; i++) updateNpc(car, w, bulldozer, DT, rng);
    assert.ok(car.x < x0, 'drives away');
  });

  it('cannot use a dirt trail cut by the bulldozer', () => {
    const w = makeWorld(['R.R']);
    w.paintDirt(1, 0);
    assert.equal(isDrivable(w, 1, 0), false);
  });
});
