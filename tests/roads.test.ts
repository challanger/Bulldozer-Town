import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { generateTown, townDefs } from '../src/logic/mapgen';
import { createCar, isCarPark, isDrivable, laneDirection, updateNpc } from '../src/logic/npc';
import { mulberry32 } from '../src/logic/rng';
import { Simulation } from '../src/logic/simulation';
import { LOCAL } from '../src/logic/tileset';
import { PADLOCK, RICH, ROAD, makeWorld } from './helpers';

const E = 0;
const S = 1;
const W = 2;
const N = 3;

describe('opening a barricade restores the road', () => {
  it('puts road tiles back where a padlocked gate stood, joined to the road on both sides', () => {
    const w = makeWorld(['.R.', '.P.', '.R.']);
    const changes = w.clearStructures('gate', { x0: 0, y0: 0, x1: 2, y1: 2 });
    assert.equal(changes.length, 1);
    assert.equal(w.kindAt(1, 1), 'road');
    assert.equal(w.structureAt(1, 1), ROAD, 'north-south road tile (mask N|S)');
    assert.equal(changes[0].gid, ROAD);
  });

  it('uses the neighbours to pick the road tile (east-west and junctions)', () => {
    const w = makeWorld(['RPR']);
    w.clearStructures('gate', { x0: 0, y0: 0, x1: 2, y1: 0 });
    assert.equal(w.structureAt(1, 0) - 1, LOCAL.ROAD_BASE + (2 | 8));
    const t = makeWorld(['.R.', 'RPR', '...']);
    t.clearStructures('gate', { x0: 0, y0: 0, x1: 2, y1: 2 });
    assert.equal(t.structureAt(1, 1) - 1, LOCAL.ROAD_BASE + (1 | 2 | 8));
  });

  it('plain barricades still just disappear', () => {
    const w = makeWorld(['.G.']);
    w.clearStructures('gate', { x0: 0, y0: 0, x1: 2, y1: 0 });
    assert.equal(w.structureAt(1, 0), 0);
  });

  it('leaves no gap in the generated map: after every town opens, the roads are continuous', () => {
    const map = generateTown(7);
    const { world } = map;
    const towns = townDefs();
    const padlocks: Array<[number, number]> = [];
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) if (world.structureAt(x, y) === PADLOCK) padlocks.push([x, y]);
    }
    assert.ok(padlocks.length >= 12, 'roads cross the barricade rings');
    for (const t of towns) world.clearStructures('gate', t);
    for (const [x, y] of padlocks) assert.equal(world.kindAt(x, y), 'road', `gap at ${x},${y}`);
    // every road tile still matches its neighbours (no kerb across a former gate)
    const connects = (x: number, y: number) => ['road', 'bridge'].includes(world.kindAt(x, y));
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        if (world.kindAt(x, y) !== 'road' || world.structureAt(x, y) - 1 >= LOCAL.CROSSWALK_BASE) continue;
        const expected = (connects(x, y - 1) ? 1 : 0) | (connects(x + 1, y) ? 2 : 0) | (connects(x, y + 1) ? 4 : 0) | (connects(x - 1, y) ? 8 : 0);
        assert.equal(world.structureAt(x, y) - 1 - LOCAL.ROAD_BASE, expected, `road tile at ${x},${y}`);
      }
    }
  });
});

describe('two-lane roads', () => {
  const { world } = generateTown(7);
  const roadish = (x: number, y: number) => isDrivable(world, x, y) || world.structureAt(x, y) === PADLOCK;

  it('every road and bridge is two tiles wide: no one-tile roads anywhere', () => {
    let roads = 0;
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        if (!roadish(x, y)) continue;
        roads++;
        const n = roadish(x, y - 1);
        const e = roadish(x + 1, y);
        const s = roadish(x, y + 1);
        const w = roadish(x - 1, y);
        assert.equal(e && w && !n && !s, false, `one-wide east-west road at ${x},${y}`);
        assert.equal(n && s && !e && !w, false, `one-wide north-south road at ${x},${y}`);
      }
    }
    assert.ok(roads > 800);
  });

  it('bridges come in lane pairs with a rail only on the outer side', () => {
    let bridges = 0;
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        const id = world.structureAt(x, y) - 1;
        if (id === LOCAL.BRIDGE_H_N) {
          bridges++;
          // the other lane is a bridge too, or plain road where it meets the bank
          assert.ok(['bridge', 'road'].includes(world.kindAt(x, y + 1)), `lane below ${x},${y}`);
          if (world.kindAt(x, y + 1) === 'bridge') assert.equal(world.structureAt(x, y + 1) - 1, LOCAL.BRIDGE_H_S);
        }
        if (id === LOCAL.BRIDGE_V_W) {
          bridges++;
          assert.ok(['bridge', 'road'].includes(world.kindAt(x + 1, y)), `lane beside ${x},${y}`);
          if (world.kindAt(x + 1, y) === 'bridge') assert.equal(world.structureAt(x + 1, y) - 1, LOCAL.BRIDGE_V_E);
        }
        if (id === LOCAL.BRIDGE_H_N || id === LOCAL.BRIDGE_H_S || id === LOCAL.BRIDGE_V_W || id === LOCAL.BRIDGE_V_E) {
          assert.equal(world.kindAt(x, y), 'bridge');
        }
      }
    }
    assert.ok(bridges >= 8, 'several bridge crossings');
  });

  it('the road lanes are wide enough for the bulldozer', () => {
    // The body is 22px wide and a lane is one 32px tile.
    assert.ok(world.tileSize >= 22 + 4);
  });
});

describe('lanes and cars', () => {
  // A two-lane east-west road: row 0 is the north lane, row 1 the south lane.
  const road = () => makeWorld(['RRRRRRRRRR', 'RRRRRRRRRR', '..........']);

  it('traffic keeps right: south lane east, north lane west; west lane south, east lane north', () => {
    const w = road();
    assert.equal(laneDirection(w, 4, 1), E);
    assert.equal(laneDirection(w, 4, 0), W);
    const v = makeWorld(['..RR..', '..RR..', '..RR..']);
    assert.equal(laneDirection(v, 2, 1), S);
    assert.equal(laneDirection(v, 3, 1), N);
  });

  it('junctions and dead ends are free', () => {
    const w = makeWorld(['..RR..', 'RRRRRR', 'RRRRRR', '..RR..']);
    assert.equal(laneDirection(w, 2, 1), null);
    assert.equal(laneDirection(w, 3, 2), null);
    assert.equal(laneDirection(w, 0, 1), null, 'end of the road');
    assert.equal(laneDirection(w, 0, 0), null, 'not a road');
  });

  it('a car stays in its lane and on the road, turning round at the end', () => {
    const w = road();
    const rng = mulberry32(5);
    const far = { x: 9999, y: 9999 };
    const car = createCar(1, w, 2, 1, rng);
    const seen = { east: 0, west: 0 };
    for (let i = 0; i < 60 * 40; i++) {
      updateNpc(car, w, far, 1 / 60, rng);
      const cx = w.cellOf(car.x);
      const cy = w.cellOf(car.y);
      assert.ok(isDrivable(w, cx, cy), `car left the road at ${cx},${cy}`);
      const dx = car.to.cx - car.from.cx;
      const dy = car.to.cy - car.from.cy;
      if (dy === 0 && dx > 0 && car.speed > 0) {
        seen.east++;
        assert.equal(car.to.cy, 1, 'eastbound traffic uses the south lane');
      }
      if (dy === 0 && dx < 0 && car.speed > 0) {
        seen.west++;
        assert.equal(car.to.cy, 0, 'westbound traffic uses the north lane');
      }
    }
    assert.ok(seen.east > 100 && seen.west > 100, 'drove both ways');
  });

  it('cars never drive onto the dirt trail the bulldozer leaves', () => {
    const w = makeWorld(['RRRR....', 'RRRR....']);
    for (let x = 4; x < 8; x++) {
      w.paintDirt(x, 0);
      w.paintDirt(x, 1);
    }
    const rng = mulberry32(9);
    const car = createCar(1, w, 1, 1, rng);
    for (let i = 0; i < 60 * 30; i++) {
      updateNpc(car, w, { x: 9999, y: 9999 }, 1 / 60, rng);
      assert.ok(w.cellOf(car.x) <= 3, `car drove onto the dirt at x=${car.x}`);
    }
  });

  it('on the generated map every car stays on a road or bridge, and keeps to its lane when calm', () => {
    const map = generateTown(7);
    const sim = new Simulation(map);
    sim.bulldozer.x = 3.5 * 32; // park the bulldozer in a far corner, away from the cars
    sim.bulldozer.y = 3.5 * 32;
    const fled = new Set<number>();
    let checked = 0;
    for (let i = 0; i < 60 * 60; i++) {
      sim.update(1 / 60, { x: 0, y: 0 });
      for (const npc of sim.npcs) {
        if (npc.kind !== 'car') continue;
        const cx = sim.world.cellOf(npc.x);
        const cy = sim.world.cellOf(npc.y);
        assert.ok(isDrivable(sim.world, cx, cy) || isCarPark(sim.world, cx, cy), `car ${npc.id} off the road`);
        if (npc.fleeing) fled.add(npc.id);
        if (fled.has(npc.id) || npc.speed === 0 || npc.visit) continue; // pulling into a driveway is not a lane move
        const dx = Math.sign(npc.to.cx - npc.from.cx);
        const dy = Math.sign(npc.to.cy - npc.from.cy);
        const dir = dx === 1 ? E : dx === -1 ? W : dy === 1 ? S : N;
        for (const c of [npc.from, npc.to]) {
          const lane = laneDirection(sim.world, c.cx, c.cy);
          assert.ok(lane === null || lane === dir, `car ${npc.id} against traffic at ${c.cx},${c.cy}`);
        }
        checked++;
      }
    }
    assert.ok(checked > 1000, 'the cars were actually driving');
  });
});

describe('the game ends', () => {
  const W3 = ['..BB.....XX', '..BB.....XX', '...........'];

  function sim(rows: string[], config = RICH) {
    const world = makeWorld(rows);
    return new Simulation({ world, spawns: { player: { x: 32, y: 32 }, people: [], cars: [] }, towns: [] }, config);
  }

  it('freezes everything once it is over', () => {
    const s = sim(W3);
    for (let t = 0; t < 10 && s.state === 'playing'; t += 1 / 60) s.update(1 / 60, { x: 1, y: 0 });
    assert.equal(s.state, 'won');
    const x = s.bulldozer.x;
    const time = s.time;
    assert.deepEqual(s.update(1 / 60, { x: 1, y: 0 }), []);
    assert.equal(s.bulldozer.x, x);
    assert.equal(s.time, time);
  });

  it('is a success once every broken building has been demolished (and not before)', () => {
    const s = sim(['..XX.....XX', '..XX.....XX', '...........']);
    assert.equal(s.brokenTotal, 2);
    const events = [];
    for (let t = 0; t < 4 && s.buildingsDestroyed < 1; t += 1 / 60) events.push(...s.update(1 / 60, { x: 1, y: 0 }));
    assert.equal(s.state, 'playing', 'one of two is not enough');
    for (let t = 0; t < 12 && s.state === 'playing'; t += 1 / 60) events.push(...s.update(1 / 60, { x: 1, y: 0 }));
    assert.equal(s.state, 'won');
    assert.equal(s.brokenRemaining, 0);
    assert.equal(events.filter((e) => e.type === 'victory').length, 1);
    assert.deepEqual(s.update(1 / 60, { x: 1, y: 0 }), []);
  });

  it('healthy buildings do not count toward the success', () => {
    const s = sim(['..BB.....XX', '..BB.....XX', '...........']);
    for (let t = 0; t < 12 && s.state === 'playing'; t += 1 / 60) s.update(1 / 60, { x: 1, y: 0 });
    assert.equal(s.state, 'won');
    assert.equal(s.buildingsDestroyed, 1);
  });

  it('a map with nothing to demolish is not an instant win', () => {
    const s = sim(['......']);
    for (let i = 0; i < 30; i++) s.update(1 / 60, { x: 0, y: 0 });
    assert.equal(s.state, 'playing');
  });

  it('the generated map can be won by demolishing all its broken buildings', () => {
    const s = new Simulation(generateTown(7), RICH);
    for (const b of s.buildings.buildings.filter((x) => x.broken)) {
      for (const cell of b.cells) {
        const cx = cell % s.world.width;
        const cy = Math.floor(cell / s.world.width);
        s.world.demolish(cx, cy);
        const done = s.buildings.squareDemolished(cx, cy);
        if (done) s.brokenRemaining--;
      }
    }
    assert.equal(s.brokenRemaining, 0);
    assert.equal(s.brokenTotal, s.towns.towns.reduce((n, t) => n + t.total, 0));
  });
});
