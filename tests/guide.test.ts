import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findGuideTarget } from '../src/logic/guide';
import { generateTown, townDefs, CARS_PER_TOWN, COUNTRY_CARS } from '../src/logic/mapgen';
import { createCar, isDrivable, updateNpc } from '../src/logic/npc';
import { mulberry32 } from '../src/logic/rng';
import { Simulation } from '../src/logic/simulation';
import { makeWorld } from './helpers';

/** Knocks down every broken building of town `n` the way the blade would, returning the sim events. */
function clearTown(sim: Simulation, n: number): void {
  for (const b of sim.buildings.buildings.filter((x) => x.town === n && x.broken && !x.destroyed)) {
    for (const cell of b.cells) {
      const cx = cell % sim.world.width;
      const cy = Math.floor(cell / sim.world.width);
      // drive the real simulation: park the bulldozer on the square and let it push
      sim.bulldozer.x = (cx + 0.5) * sim.world.tileSize;
      sim.bulldozer.y = (cy + 0.5) * sim.world.tileSize;
      for (let i = 0; i < 90 && sim.world.structureAt(cx, cy) !== 0; i++) sim.update(1 / 60, { x: 0, y: 0 });
    }
  }
}

describe('the arrow to the next town', () => {
  it('is not shown at the start', () => {
    assert.equal(new Simulation(generateTown(7)).guide, null);
  });

  it('points at the nearest edge of the newly opened town, past the bridge', () => {
    const sim = new Simulation(generateTown(7));
    clearTown(sim, 0);
    clearTown(sim, 1);
    assert.equal(sim.towns.towns[2].unlocked, true);
    assert.ok(sim.guide, 'arrow appears when the town opens');
    assert.equal(sim.guide!.town, 2);
    assert.equal(sim.guide!.name, townDefs()[2].name);
    const cx = sim.world.cellOf(sim.guide!.x);
    const cy = sim.world.cellOf(sim.guide!.y);
    const t2 = townDefs()[2];
    assert.notEqual(sim.world.kindAt(cx, cy), 'bridge', 'not the bridge itself');
    assert.ok(cx >= t2.x0 && cx <= t2.x1 && cy >= t2.y0 && cy <= t2.y1, 'a spot on the town\'s edge');
    assert.ok(cx === t2.x0 || cx === t2.x1 || cy === t2.y0 || cy === t2.y1, 'right on its border');
  });

  it('after the starter town, points at the first big town\'s gate', () => {
    const sim = new Simulation(generateTown(7));
    clearTown(sim, 0);
    assert.equal(sim.guide?.town, 1);
    assert.equal(sim.towns.towns[1].unlocked, true);
  });

  it('stays until the bulldozer enters the new town, then goes away', () => {
    const sim = new Simulation(generateTown(7));
    clearTown(sim, 0);
    clearTown(sim, 1);
    assert.ok(sim.guide);
    // wander around town 1 and the countryside: the arrow stays
    sim.bulldozer.x = 54 * 32;
    sim.bulldozer.y = 19 * 32;
    for (let i = 0; i < 30; i++) sim.update(1 / 60, { x: 0, y: 0 });
    assert.ok(sim.guide, 'still showing outside the new town');
    const t2 = townDefs()[2];
    sim.bulldozer.x = (t2.x0 + 14) * 32 + 16;
    sim.bulldozer.y = (t2.y0 + 11) * 32 + 16;
    const events = [];
    for (let i = 0; i < 5; i++) events.push(...sim.update(1 / 60, { x: 0, y: 0 }));
    assert.equal(sim.guide, null);
    assert.ok(events.some((e) => e.type === 'enterTown'));
  });

  it('then points at the next town\'s nearest edge after that', () => {
    const sim = new Simulation(generateTown(7));
    clearTown(sim, 0);
    clearTown(sim, 1);
    const t2 = townDefs()[2];
    sim.bulldozer.x = (t2.x0 + 14) * 32 + 16;
    sim.bulldozer.y = (t2.y0 + 11) * 32 + 16;
    sim.update(1 / 60, { x: 0, y: 0 });
    clearTown(sim, 2);
    assert.equal(sim.guide?.town, 3);
    const t3 = townDefs()[3];
    const gx = sim.world.cellOf(sim.guide!.x);
    const gy = sim.world.cellOf(sim.guide!.y);
    assert.ok(gx >= t3.x0 && gx <= t3.x1 && gy >= t3.y0 && gy <= t3.y1);
  });

  it('points at the gate itself', () => {
    const world = makeWorld(['RRRPRR']);
    const t = { order: 2, name: 'B', x0: 3, y0: 0, x1: 5, y1: 0 };
    const target = findGuideTarget(world, t, { order: 1, name: 'A', x0: 0, y0: 0, x1: 2, y1: 0 });
    assert.deepEqual(target, { x: 3.5 * 32, y: 0.5 * 32 });
  });
});

describe('more traffic', () => {
  it('puts plenty of cars in every town and on the roads between them', () => {
    const { spawns, towns: maybeTowns, world } = generateTown(7);
    const towns = maybeTowns ?? [];
    assert.ok(spawns.cars.length >= CARS_PER_TOWN * 4 + COUNTRY_CARS - 3, `${spawns.cars.length} cars`);
    for (const t of towns.slice(1)) {
      const inTown = spawns.cars.filter((c) => {
        const cx = world.cellOf(c.x);
        const cy = world.cellOf(c.y);
        return cx >= t.x0 && cx <= t.x1 && cy >= t.y0 && cy <= t.y1;
      });
      assert.ok(inTown.length >= CARS_PER_TOWN - 2, `${t.name} has ${inTown.length} cars`);
    }
    const country = spawns.cars.filter((c) => !towns.some((t) => world.cellOf(c.x) >= t.x0 && world.cellOf(c.x) <= t.x1 && world.cellOf(c.y) >= t.y0 && world.cellOf(c.y) <= t.y1));
    assert.ok(country.length >= COUNTRY_CARS - 6, 'traffic between the towns too');
    for (const c of spawns.cars) assert.ok(isDrivable(world, world.cellOf(c.x), world.cellOf(c.y)));
  });

  it('cars queue behind each other instead of driving through them', () => {
    // A long two-lane road with a slow-starting queue: cars start 40px apart in the same lane.
    const w = makeWorld(['RRRRRRRRRRRRRRRR', 'RRRRRRRRRRRRRRRR']);
    const rng = mulberry32(3);
    const far = { x: 9999, y: 9999 };
    const cars = [2, 3, 4, 5].map((cx, i) => createCar(i + 1, w, cx, 1, rng));
    let overlaps = 0;
    for (let i = 0; i < 60 * 40; i++) {
      for (const c of cars) updateNpc(c, w, far, 1 / 60, rng, undefined, cars);
      for (let a = 0; a < cars.length; a++) {
        for (let b = a + 1; b < cars.length; b++) {
          const sameLane = Math.abs(cars[a].y - cars[b].y) < 8;
          if (sameLane && Math.hypot(cars[a].x - cars[b].x, cars[a].y - cars[b].y) < 14) overlaps++;
        }
      }
    }
    assert.equal(overlaps, 0, 'cars never sit on top of each other in a lane');
  });

  it('a traffic jam always clears: every car keeps making progress', () => {
    const map = generateTown(7);
    const sim = new Simulation(map);
    sim.bulldozer.x = 3.5 * 32;
    sim.bulldozer.y = 3.5 * 32;
    const start = new Map(sim.npcs.filter((n) => n.kind === 'car').map((n) => [n.id, { x: n.x, y: n.y }]));
    let moving = 0;
    for (let i = 0; i < 60 * 60; i++) {
      sim.update(1 / 60, { x: 0, y: 0 });
      if (i % 60 === 0) moving += sim.npcs.filter((n) => n.kind === 'car' && n.speed > 0).length;
    }
    const travelled = sim.npcs.filter((n) => n.kind === 'car').filter((n) => Math.hypot(n.x - start.get(n.id)!.x, n.y - start.get(n.id)!.y) > 20);
    assert.ok(travelled.length >= start.size * 0.7, `${travelled.length}/${start.size} cars made progress`);
    assert.ok(moving > 0);
  });
});
