import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { generateTown } from '../src/logic/mapgen';
import { createCar, createPerson, updateNpc } from '../src/logic/npc';
import { ChaseField, DEFAULT_POLICE_CONFIG, policeCanDrive, sectorOf } from '../src/logic/police';
import { mulberry32 } from '../src/logic/rng';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/logic/simulation';
import type { SimEvent } from '../src/logic/simulation';
import { RICH, makeWorld } from './helpers';

const DT = 1 / 60;
const WITH_POLICE = { ...RICH, police: DEFAULT_POLICE_CONFIG };
const grass = (w: number, h: number, extra: Record<string, string> = {}) => {
  const rows = Array.from({ length: h }, () => '.'.repeat(w).split(''));
  for (const [k, v] of Object.entries(extra)) {
    const [x, y] = k.split(',').map(Number);
    rows[y][x] = v;
  }
  return rows.map((r) => r.join(''));
};

function sim(rows: string[], player: { x: number; y: number }, config = WITH_POLICE) {
  return new Simulation({ world: makeWorld(rows), spawns: { player, people: [], cars: [] }, towns: [] }, config);
}

function run(s: Simulation, dir: { x: number; y: number }, seconds: number, until?: () => boolean): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = 0; t < seconds && s.state === 'playing' && !(until && until()); t += DT) events.push(...s.update(DT, dir));
  return events;
}

describe('stars', () => {
  it('start at zero', () => {
    assert.equal(new Simulation(generateTown(7)).stars, 0);
  });

  it('give one star for each square of a healthy building you destroy', () => {
    // a 3x2 healthy building, driven through along the line between its rows
    const s = sim(grass(14, 6, { '4,1': 'B', '5,1': 'B', '6,1': 'B', '4,2': 'B', '5,2': 'B', '6,2': 'B' }), { x: 3 * 32, y: 2 * 32 });
    const events = run(s, { x: 1, y: 0 }, 10, () => s.buildings.buildings[0].destroyed);
    const earned = events.filter((e) => e.type === 'starEarned');
    assert.equal(earned.length, 3, 'stars stop at three');
    assert.equal(s.stars, 3);
  });

  it('give nothing for broken buildings, trees or walls', () => {
    const s = sim(grass(14, 6, { '4,1': 'X', '5,1': 'X', '4,2': 'X', '5,2': 'X', '8,2': 'T', '9,2': 'W' }), { x: 3 * 32, y: 2 * 32 });
    run(s, { x: 1, y: 0 }, 6);
    assert.equal(s.stars, 0);
  });
});

describe('police', () => {
  it('do not come before 3 stars', () => {
    const s = sim(grass(40, 40), { x: 20 * 32, y: 20 * 32 });
    s.stars = 2;
    run(s, { x: 0, y: 0 }, 1);
    assert.equal(s.police.length, 0);
  });

  it('come from every direction at 3 stars', () => {
    const s = sim(grass(60, 60), { x: 30 * 32, y: 30 * 32 });
    s.stars = 3;
    const events = run(s, { x: 0, y: 0 }, 0.1);
    assert.equal(s.police.length, DEFAULT_POLICE_CONFIG.firstWave);
    assert.equal(events.filter((e) => e.type === 'policeArrive').length, 1);
    const sectors = new Set(s.police.map((p) => sectorOf(Math.atan2(p.y - s.bulldozer.y, p.x - s.bulldozer.x))));
    assert.equal(sectors.size, 8, 'one car from each of the eight directions');
    for (const p of s.police) {
      assert.ok(Math.hypot(p.x - s.bulldozer.x, p.y - s.bulldozer.y) >= DEFAULT_POLICE_CONFIG.spawnMin - 40, 'they start off screen');
      assert.ok(policeCanDrive(s.world, s.world.cellOf(p.x), s.world.cellOf(p.y)));
    }
  });

  it('send the first wave only once, and stars cap at 3', () => {
    const s = sim(grass(60, 60), { x: 30 * 32, y: 30 * 32 });
    s.stars = 3;
    run(s, { x: 0, y: 0 }, 0.05);
    run(s, { x: 0, y: 0 }, 0.05);
    assert.equal(s.police.length, 8);
  });

  it('never give more than 3 stars from buildings', () => {
    const s = sim(grass(14, 6, { '4,1': 'B', '5,1': 'B', '6,1': 'B', '4,2': 'B', '5,2': 'B', '6,2': 'B' }), { x: 3 * 32, y: 2 * 32 }, RICH);
    run(s, { x: 1, y: 0 }, 10, () => s.buildings.buildings[0].destroyed);
    assert.equal(s.stars, 3);
  });

  it('hitting a person or car removes them and gives a star', () => {
    const world = makeWorld(grass(20, 20));
    const s = new Simulation({ world, spawns: { player: { x: 200, y: 200 }, people: [{ x: 205, y: 200 }], cars: [] }, towns: [] }, RICH);
    const events = s.update(DT, { x: 0, y: 0 });
    assert.equal(s.npcs.length, 0);
    assert.equal(s.stars, 1);
    assert.equal(events.filter((e) => e.type === 'npcHit').length, 1);
    s.stars = 3;
    s.npcs.push(createPerson(9, 200, 200, mulberry32(1)));
    s.update(DT, { x: 0, y: 0 });
    assert.equal(s.npcs.length, 0);
    assert.equal(s.stars, 3, 'capped');
  });

  it('start the chase when the third star is earned by flattening a building', () => {
    const s = sim(grass(50, 40, { '4,1': 'B', '5,1': 'B', '4,2': 'B', '5,2': 'B' }), { x: 3 * 32, y: 2 * 32 });
    run(s, { x: 1, y: 0 }, 10, () => s.stars >= 3);
    run(s, { x: 0, y: 0 }, 0.05);
    assert.ok(s.stars >= 3);
    assert.ok(s.police.length >= 8);
  });

  it('catch the bulldozer when they touch it: game over', () => {
    const s = sim(grass(60, 60), { x: 30 * 32, y: 30 * 32 });
    s.stars = 3;
    const events = run(s, { x: 0, y: 0 }, 30);
    assert.equal(s.state, 'lost');
    assert.equal(s.lostReason, 'police');
    const over = events.filter((e) => e.type === 'gameOver') as Array<Extract<SimEvent, { type: 'gameOver' }>>;
    assert.equal(over.length, 1);
    assert.equal(over[0].reason, 'police');
    assert.deepEqual(s.update(DT, { x: 1, y: 0 }), [], 'everything freezes');
  });

  it('cannot drive through buildings, walls or trees', () => {
    // a solid wall of trees across the whole map splits it in two: police on the far side never arrive
    const rows = grass(40, 20);
    for (let y = 0; y < 20; y++) rows[y] = rows[y].slice(0, 20) + 'T' + rows[y].slice(21);
    const s = sim(rows, { x: 5 * 32, y: 10 * 32 });
    s.police.push({ id: 99, x: 35 * 32, y: 10 * 32, heading: Math.PI, speed: 0 });
    s.stars = 3;
    let minX = Infinity;
    for (let i = 0; i < 60 * 30 && s.state === 'playing'; i++) {
      s.update(DT, { x: 0, y: 0 });
      const car = s.police.find((p) => p.id === 99)!;
      minX = Math.min(minX, car.x);
      assert.equal(s.world.structureAt(s.world.cellOf(car.x), s.world.cellOf(car.y)), 0, 'never inside a tree');
    }
    assert.ok(minX > 21 * 32, `the car stayed on its own side (x=${minX})`);
  });

  it('drive on roads, grass and dirt but not on water or through buildings', () => {
    const w = makeWorld(['.R=~', 'BWT#']);
    assert.equal(policeCanDrive(w, 0, 0), true, 'grass');
    assert.equal(policeCanDrive(w, 1, 0), true, 'road');
    assert.equal(policeCanDrive(w, 2, 0), true, 'bridge');
    assert.equal(policeCanDrive(w, 3, 0), false, 'water');
    for (let x = 0; x < 4; x++) assert.equal(policeCanDrive(w, x, 1), false, `structure at ${x}`);
  });

  it('find their way round a wall to the bulldozer', () => {
    const w = makeWorld(['.....', '.TTT.', '.....']);
    const f = new ChaseField(w);
    f.compute(2, 2);
    assert.equal(f.at(2, 0), 6, 'round the end of the wall, not through it');
    assert.equal(f.at(2, 1), -1, 'trees are not drivable');
  });

  it('a chase on the generated map ends in a catch when you stand still', () => {
    const s = new Simulation(generateTown(7), WITH_POLICE);
    s.stars = 3;
    run(s, { x: 0, y: 0 }, 90);
    assert.equal(s.state, 'lost');
    assert.equal(s.lostReason, 'police');
  });
});

describe('running away only when the bulldozer is moving', () => {
  const open = makeWorld(Array.from({ length: 30 }, () => '.'.repeat(30)));
  const rng = mulberry32(2);

  it('people stand their ground when the bulldozer is parked next to them', () => {
    const p = createPerson(1, 300, 300, rng);
    const events = updateNpc(p, open, { x: 330, y: 300, speed: 0 }, DT, rng);
    assert.equal(p.fleeing, false);
    assert.equal(events.length, 0);
  });

  it('people run when the bulldozer is moving, and calm down when it stops', () => {
    const p = createPerson(1, 300, 300, rng);
    updateNpc(p, open, { x: 330, y: 300, speed: 120 }, DT, rng);
    assert.equal(p.fleeing, true);
    updateNpc(p, open, { x: 330, y: 300, speed: 0 }, DT, rng);
    assert.equal(p.fleeing, false);
  });

  it('cars do the same', () => {
    const road = makeWorld(['RRRRRRRRRRRR', 'RRRRRRRRRRRR']);
    const car = createCar(1, road, 5, 1, rng);
    updateNpc(car, road, { x: car.x + 40, y: car.y, speed: 0 }, DT, rng);
    assert.equal(car.fleeing, false);
    updateNpc(car, road, { x: car.x + 40, y: car.y, speed: 100 }, DT, rng);
    assert.equal(car.fleeing, true);
  });

  it('the horn still scares everyone, even from a parked bulldozer', () => {
    const s = sim(grass(20, 20), { x: 200, y: 200 }, RICH);
    const p = createPerson(1, 220, 200, rng);
    s.npcs.push(p);
    s.honk();
    s.update(DT, { x: 0, y: 0 });
    assert.equal(p.fleeing, true);
  });

  it('a simulation with a parked bulldozer leaves people alone', () => {
    const world = makeWorld(grass(20, 20));
    const s = new Simulation({ world, spawns: { player: { x: 200, y: 200 }, people: [{ x: 280, y: 200 }], cars: [] }, towns: [] }, DEFAULT_SIM_CONFIG);
    for (let i = 0; i < 60; i++) s.update(DT, { x: 0, y: 0 });
    assert.equal(s.npcs[0].fleeing, false);
    for (let i = 0; i < 6; i++) s.update(DT, { x: 1, y: 0 });
    assert.equal(s.npcs[0].fleeing, true, 'it runs once the bulldozer drives');
  });
});

describe('crews and patrol cars', () => {
  it('hitting a working repair crew jumps to 3 stars and the crew vanishes', () => {
    const world = makeWorld(['..XX.....XX', '..XX.....XX', '...........']);
    const s = new Simulation({ world, spawns: { player: { x: 32, y: 32 }, people: [], cars: [] }, towns: [] }, RICH);
    const bd = s.buildings.buildings[0];
    run(s, { x: 1, y: 0 }, 12, () => bd.destroyed);
    s.bulldozer.x = 6.5 * 32;
    s.bulldozer.y = 2.5 * 32;
    run(s, { x: 0, y: 0 }, 12, () => bd.repair === 'building');
    assert.equal(bd.repair, 'building');
    assert.equal(s.stars, 0);
    s.bulldozer.x = bd.x;
    s.bulldozer.y = bd.y;
    const events = s.update(DT, { x: 0, y: 0 });
    assert.equal(events.filter((e) => e.type === 'crewHit').length, 1);
    assert.equal(s.stars, 3);
    assert.equal(bd.repair, null, 'no rebuild any more');
  });

  it('some cars are police on patrol: they do not flee, then join the chase at 3 stars', () => {
    const road = Array.from({ length: 60 }, (_, y) => (y === 30 || y === 31 ? 'R'.repeat(60) : '.'.repeat(60)));
    const world = makeWorld(road);
    const cars = [{ x: 10 * 32, y: 30.5 * 32 }, { x: 50 * 32, y: 31.5 * 32 }];
    const s = new Simulation({ world, spawns: { player: { x: 30 * 32, y: 10 * 32 }, people: [], cars }, towns: [] }, WITH_POLICE);
    assert.equal(s.npcs.filter((n) => n.police).length, 1, 'the first car is a patrol car');
    s.honk();
    s.update(DT, { x: 0, y: 0 });
    assert.equal(s.npcs.find((n) => n.police)!.fleeing, false);
    s.stars = 3;
    s.update(DT, { x: 0, y: 0 });
    assert.equal(s.npcs.filter((n) => n.police).length, 0);
    assert.equal(s.police.length, DEFAULT_POLICE_CONFIG.firstWave, 'the wave still has 8 cars in all');
  });
});

describe('stopping before running into the bulldozer', () => {
  const open = makeWorld(Array.from({ length: 30 }, () => '.'.repeat(30)));
  const parked = { x: 400, y: 300, speed: 0 };

  it('a person walking toward a parked bulldozer stops short of it', () => {
    const rng = mulberry32(5);
    const p = createPerson(1, 340, 300, rng);
    p.heading = 0;
    p.timer = 1000;
    p.paused = false;
    let closest = Infinity;
    for (let i = 0; i < 60 * 6; i++) {
      updateNpc(p, open, parked, DT, rng);
      closest = Math.min(closest, Math.hypot(p.x - parked.x, p.y - parked.y));
    }
    assert.ok(closest > 22, `stopped ${closest}px away`);
    assert.equal(p.speed, 0);
  });

  it('a car driving toward a parked bulldozer stops short of it, then drives on when it leaves', () => {
    const road = makeWorld(['RRRRRRRRRRRRRRRRRRRR', 'RRRRRRRRRRRRRRRRRRRR']);
    const rng = mulberry32(5);
    const car = createCar(1, road, 2, 1, rng);
    car.from = { cx: 2, cy: 1 };
    car.to = { cx: 3, cy: 1 };
    car.heading = 0;
    const bull = { x: 12 * 32, y: 1.5 * 32, speed: 0 };
    let closest = Infinity;
    for (let i = 0; i < 60 * 15; i++) {
      updateNpc(car, road, bull, DT, rng);
      closest = Math.min(closest, Math.hypot(car.x - bull.x, car.y - bull.y));
    }
    assert.ok(closest > 30, `stopped ${closest}px away`);
    assert.equal(car.speed, 0);
    const far = { x: 5000, y: 5000, speed: 0 };
    for (let i = 0; i < 60; i++) updateNpc(car, road, far, DT, rng);
    assert.ok(car.speed > 0, 'moves again once the way is clear');
  });
});

describe('patrol cars', () => {
  it('stop before driving into the bulldozer, and never run away', () => {
    const road = Array.from({ length: 40 }, (_, y) => (y === 20 || y === 21 ? 'R'.repeat(40) : '.'.repeat(40)));
    const world = makeWorld(road);
    const s = new Simulation({ world, spawns: { player: { x: 20 * 32, y: 21.5 * 32 }, people: [], cars: [{ x: 8 * 32, y: 21.5 * 32 }] }, towns: [] }, WITH_POLICE);
    const car = s.npcs[0];
    assert.equal(car.police, true);
    car.from = { cx: 8, cy: 21 };
    car.to = { cx: 9, cy: 21 };
    let closest = Infinity;
    for (let i = 0; i < 60 * 20 && s.state === 'playing'; i++) {
      s.update(DT, { x: 0, y: 0 });
      closest = Math.min(closest, Math.hypot(car.x - s.bulldozer.x, car.y - s.bulldozer.y));
      assert.equal(car.fleeing, false);
    }
    assert.equal(s.npcs.includes(car), true, 'never ran into the bulldozer');
    assert.ok(closest > 30, `stopped ${closest}px away`);
    assert.equal(s.stars, 0);
  });
});

describe('cars waiting for the bulldozer', () => {
  it('queue up behind each other and never stack on top of one another', () => {
    const road = makeWorld(['RRRRRRRRRRRRRRRRRRRRRRRR', 'RRRRRRRRRRRRRRRRRRRRRRRR']);
    const rng = mulberry32(9);
    const cars = [2, 4, 6, 8].map((cx, i) => {
      const c = createCar(i + 1, road, cx, 1, rng);
      c.from = { cx: cx - 1, cy: 1 };
      c.to = { cx, cy: 1 };
      c.heading = 0;
      return c;
    });
    const bull = { x: 20 * 32, y: 1.5 * 32, speed: 0 };
    let closest = Infinity;
    for (let i = 0; i < 60 * 60; i++) {
      for (const c of cars) updateNpc(c, road, bull, DT, rng, undefined, cars);
      for (let a = 0; a < cars.length; a++) {
        for (let b = a + 1; b < cars.length; b++) closest = Math.min(closest, Math.hypot(cars[a].x - cars[b].x, cars[a].y - cars[b].y));
      }
    }
    assert.ok(closest > 24, `cars came within ${closest}px of each other`);
  });
});

describe('stars wear off', () => {
  const field = grass(40, 10);
  const player = { x: 5 * 32, y: 5 * 32 };

  it('one star every two minutes', () => {
    const s = sim(field, player, RICH);
    s.stars = 3;
    const events = run(s, { x: 0, y: 0 }, 119);
    assert.equal(s.stars, 3);
    events.push(...run(s, { x: 0, y: 0 }, 2.5));
    assert.equal(s.stars, 2);
    assert.deepEqual(events.filter((e) => e.type === 'starLost'), [{ type: 'starLost', stars: 2 }]);
    run(s, { x: 0, y: 0 }, 121);
    assert.equal(s.stars, 1);
    run(s, { x: 0, y: 0 }, 121);
    assert.equal(s.stars, 0);
  });

  it('earning a star starts the two minutes again', () => {
    const s = sim(field, player, RICH);
    s.stars = 2;
    run(s, { x: 0, y: 0 }, 100);
    s.addStarForTest();
    run(s, { x: 0, y: 0 }, 100);
    assert.equal(s.stars, 3, 'the clock restarted');
  });

  it('the police give up when the stars drop below three, and come back at three', () => {
    const s = sim(field, player, { ...WITH_POLICE, starDecay: 3 }); // quick wear-off, before they arrive
    s.stars = 3;
    run(s, { x: 0, y: 0 }, 1);
    assert.ok(s.police.length > 0);
    const events = run(s, { x: 0, y: 0 }, 5, () => s.stars < 3);
    events.push(...run(s, { x: 0, y: 0 }, 0.1));
    assert.equal(s.stars, 2);
    assert.equal(s.police.length, 0);
    assert.ok(events.some((e) => e.type === 'policeLeave'));
    s.stars = 3;
    run(s, { x: 0, y: 0 }, 1);
    assert.ok(s.police.length > 0, 'they return at three stars');
  });
});
