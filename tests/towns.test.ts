import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findBuildings } from '../src/logic/buildings';
import { MAP_HEIGHT, MAP_WIDTH, STARTER_NAME, TOWN_HEIGHT, TOWN_NAMES, TOWN_WIDTH, generateTown, townDefs } from '../src/logic/mapgen';
import { Simulation } from '../src/logic/simulation';
import type { SimEvent } from '../src/logic/simulation';
import { exportTiledMap, parseTiledMap } from '../src/logic/tiled';
import { TownProgress } from '../src/logic/towns';
import type { TownDef } from '../src/logic/types';
import { centre, makeWorld } from './helpers';

const DT = 1 / 60;

/**
 * Two towns split by a barricade column (x = 6, part of town B):
 *   town A: x 0-5      town B: x 6-12
 * Each has one 2x2 building (written as B squares).
 */
const ROWS = [
  '#############',
  '#.XX..G..XX.#',
  '#.XX..G..XX.#',
  '#.....G.....#',
  '#.....G.....#',
  '#############',
];
const TOWNS: TownDef[] = [
  { order: 1, name: 'Alpha', x0: 0, y0: 0, x1: 5, y1: 5 },
  { order: 2, name: 'Beta', x0: 6, y0: 0, x1: 12, y1: 5 },
];

function makeSim(start: { x: number; y: number }) {
  const world = makeWorld(ROWS);
  return new Simulation({ world, spawns: { player: start, people: [], cars: [] }, towns: TOWNS });
}

function run(sim: Simulation, dir: { x: number; y: number }, seconds: number): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = 0; t < seconds; t += DT) events.push(...sim.update(DT, dir));
  return events;
}

const ofType = <T extends SimEvent['type']>(events: SimEvent[], type: T) =>
  events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

describe('TownProgress', () => {
  it('counts buildings per town and unlocks only the first town at the start', () => {
    const world = makeWorld(ROWS);
    const p = new TownProgress(TOWNS, findBuildings(world), 32);
    assert.deepEqual(
      p.towns.map((t) => [t.def.name, t.total, t.unlocked, t.cleared]),
      [
        ['Alpha', 1, true, false],
        ['Beta', 1, false, false],
      ],
    );
  });

  it('unlocks the next town only when every building in the previous town is gone', () => {
    const world = makeWorld(['.XX..', '.XX..', '.....', '..XX.', '..XX.']);
    const towns: TownDef[] = [
      { order: 1, name: 'One', x0: 0, y0: 0, x1: 4, y1: 1 },
      { order: 2, name: 'Two', x0: 0, y0: 2, x1: 4, y1: 4 },
    ];
    const buildings = findBuildings(world);
    const p = new TownProgress(towns, buildings, 32);
    assert.equal(p.towns[1].unlocked, false);
    const r = p.buildingDestroyed(buildings[0]);
    assert.equal(r.cleared, true);
    assert.deepEqual(r.unlocked.map((t) => t.def.name), ['Two']);
    assert.equal(p.towns[1].unlocked, true);
  });

  it('a town with no buildings does not hold up the chain', () => {
    const world = makeWorld(['.....', '..XX.', '..XX.']);
    const towns: TownDef[] = [
      { order: 1, name: 'Empty', x0: 0, y0: 0, x1: 4, y1: 0 },
      { order: 2, name: 'Full', x0: 0, y0: 1, x1: 4, y1: 2 },
    ];
    const p = new TownProgress(towns, findBuildings(world), 32);
    assert.equal(p.towns[1].unlocked, true);
  });

  it('orders towns by their order number, not their position in the list', () => {
    const world = makeWorld(['.....']);
    const p = new TownProgress([{ ...TOWNS[1] }, { ...TOWNS[0] }], findBuildings(world), 32);
    assert.deepEqual(p.towns.map((t) => t.def.name), ['Alpha', 'Beta']);
  });
});

describe('locked towns', () => {
  it('block the bulldozer at the barricade until the previous town is cleared', () => {
    const sim = makeSim(centre(1, 4)); // bottom row: no buildings in the way
    const events = run(sim, { x: 1, y: 0 }, 4);
    const x = sim.bulldozer.x;
    assert.ok(x + 11 <= 6 * 32 + 1e-6, `stopped at the barricade, x=${x}`);
    assert.ok(x + 11 > 6 * 32 - 2, 'actually reached it');
    assert.equal(sim.world.kindAt(6, 4), 'gate');
    assert.equal(sim.towns.towns[1].unlocked, false);
    const blocked = ofType(events, 'gateBlocked');
    assert.ok(blocked.length > 0);
    assert.equal(blocked[0].name, 'Beta');
    assert.equal(blocked[0].needs, 'Alpha');
  });

  it('stay locked while even one building square of the previous town remains', () => {
    // Drive along row 1 only: that knocks down just the top two squares of the 2x2 building.
    const sim = makeSim(centre(1, 1));
    run(sim, { x: 1, y: 0 }, 6);
    assert.equal(sim.world.structureAt(2, 1), 0);
    assert.notEqual(sim.world.structureAt(2, 2), 0, 'bottom squares still stand');
    assert.equal(sim.buildingsDestroyed, 0);
    assert.equal(sim.towns.towns[0].destroyed, 0);
    assert.equal(sim.world.kindAt(6, 1), 'gate');
  });

  it('open up once the last building of the previous town falls, and the bulldozer can drive in', () => {
    // Drive along the line between rows 1 and 2 so the blade takes both rows at once.
    const sim = makeSim({ x: 1.5 * 32, y: 2 * 32 });
    const events = run(sim, { x: 1, y: 0 }, 5);

    const destroyed = ofType(events, 'buildingDestroyed');
    assert.ok(destroyed.length >= 1);
    assert.equal(destroyed[0].town, 0);
    assert.equal(sim.towns.towns[0].cleared, true);
    assert.equal(ofType(events, 'townCleared')[0].name, 'Alpha');
    assert.equal(ofType(events, 'townUnlocked')[0].name, 'Beta');

    for (let y = 1; y <= 4; y++) assert.equal(sim.world.structureAt(6, y), 0, `gate at 6,${y} is gone`);
    assert.ok(sim.bulldozer.x > 7 * 32, `drove into Beta, x=${sim.bulldozer.x}`);
    assert.equal(ofType(events, 'enterTown').pop()?.name, 'Beta');
  });

  it('tells the view to remove the gate tiles', () => {
    const sim = makeSim({ x: 1.5 * 32, y: 2 * 32 });
    const events = run(sim, { x: 1, y: 0 }, 4);
    const removed = ofType(events, 'tiles')
      .flatMap((e) => e.changes)
      .filter((c) => c.layer === 'structures' && c.gid === 0 && c.cx === 6);
    assert.equal(removed.length, 4);
  });
});

describe('building tracking', () => {
  it('counts whole buildings, not squares, and counts once per building', () => {
    const sim = makeSim({ x: 1.5 * 32, y: 2 * 32 });
    const events: SimEvent[] = [];
    for (let t = 0; t < 10 && sim.buildingsDestroyed === 0; t += DT) events.push(...sim.update(DT, { x: 1, y: 0 }));
    const squares = ofType(events, 'demolish').filter((e) => e.kind === 'building').length;
    assert.ok(squares >= 4, 'several squares fell');
    assert.equal(sim.buildingsDestroyed, 1, 'but that is one building');
    assert.equal(ofType(events, 'buildingDestroyed').length, 1);
  });

  it('tracks destroyed buildings per town', () => {
    const sim = makeSim({ x: 1.5 * 32, y: 2 * 32 });
    run(sim, { x: 1, y: 0 }, 12); // through Alpha's building, then Beta's
    assert.deepEqual(
      sim.towns.towns.map((t) => [t.def.name, t.destroyed, t.total]),
      [
        ['Alpha', 1, 1],
        ['Beta', 1, 1],
      ],
    );
    assert.equal(sim.buildingsDestroyed, 2);
    assert.equal(sim.towns.towns[1].cleared, true);
  });

  it('does not track trees and walls', () => {
    const world = makeWorld(['.TTWW......']);
    const sim = new Simulation({ world, spawns: { player: centre(0, 0), people: [], cars: [] }, towns: [] });
    const events = run(sim, { x: 1, y: 0 }, 5);
    assert.ok(ofType(events, 'demolish').length >= 4, 'trees and walls fell');
    assert.equal(sim.buildingsDestroyed, 0);
    assert.equal(ofType(events, 'buildingDestroyed').length, 0);
  });

  it('counts a building that stands outside every town (but tracks no town for it)', () => {
    const world = makeWorld(['..XX....', '..XX....']);
    const sim = new Simulation({ world, spawns: { player: { x: 32, y: 32 }, people: [], cars: [] }, towns: [] });
    const events = run(sim, { x: 1, y: 0 }, 6);
    assert.equal(sim.buildingsDestroyed, 1);
    assert.equal(ofType(events, 'buildingDestroyed')[0].town, -1);
  });

  it('announces entering a town only when the town changes', () => {
    const sim = makeSim({ x: 1.5 * 32, y: 2 * 32 });
    const events = run(sim, { x: 1, y: 0 }, 12);
    const entered = ofType(events, 'enterTown').map((e) => e.name);
    assert.deepEqual(entered, ['Beta']);
    assert.equal(sim.currentTown, 1);
  });
});

describe('the generated map (a starter town and four big towns)', () => {
  const map = generateTown(7);
  const { world } = map;
  const defs = townDefs();

  it('has five named towns in order that fit on the map without overlapping', () => {
    assert.deepEqual(defs.map((t) => t.name), [STARTER_NAME, ...TOWN_NAMES]);
    assert.deepEqual(defs.map((t) => t.order), [0, 1, 2, 3, 4]);
    assert.equal(new Set(defs.map((t) => t.name)).size, 5);
    for (const t of defs) {
      assert.ok(t.x0 > 1 && t.y0 > 1 && t.x1 < MAP_WIDTH - 2 && t.y1 < MAP_HEIGHT - 2);
    }
    for (let i = 0; i < defs.length; i++) {
      for (let j = i + 1; j < defs.length; j++) {
        const a = defs[i];
        const b = defs[j];
        const overlap = a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
        assert.equal(overlap, false, `${a.name} overlaps ${b.name}`);
      }
    }
  });

  it('has plenty of buildings in every town and none outside the towns', () => {
    const sim = new Simulation(generateTown(7));
    const every = sim.buildings.buildings;
    const starter = sim.towns.towns[0];
    const tiny = every.filter((b) => b.town === 0);
    assert.equal(tiny.length, 4, 'the starter town has four small buildings');
    assert.equal(tiny.filter((b) => b.broken).length, 1, 'one of them is broken');
    assert.equal(starter.total, 1);
    for (const t of sim.towns.towns.slice(1)) {
      const inTown = every.filter((b) => b.town === t.index);
      assert.ok(inTown.length >= 15, `${t.def.name} has only ${inTown.length} buildings`);
      assert.equal(t.total, inTown.filter((b) => b.broken).length);
      assert.ok(t.total >= 8, `${t.def.name} needs plenty of broken buildings to demolish`);
      const share = t.total / inTown.length;
      assert.ok(share >= 0.3 && share <= 0.55, `${t.def.name}: ${Math.round(share * 100)}% broken, expected about 40%`);
    }
    assert.equal(sim.buildings.buildings.filter((b) => b.town < 0).length, 0);
  });

  it('starts with only the first town open and the player inside it', () => {
    const sim = new Simulation(generateTown(7));
    assert.deepEqual(sim.towns.towns.map((t) => t.unlocked), [true, false, false, false, false]);
    assert.equal(sim.currentTown, 0);
    // the only startup changes are buildings falling into ruin - no barricade is opened
    assert.ok(sim.startupChanges.length > 0);
    assert.ok(sim.startupChanges.every((c) => sim.world.defs.get(c.gid).kind === 'building'));
  });

  it('seals the four big towns completely with barricades, and the starter town not at all', () => {
    for (const [i, t] of defs.entries()) {
      let gates = 0;
      for (let y = t.y0; y <= t.y1; y++) {
        for (let x = t.x0; x <= t.x1; x++) {
          const edge = x === t.x0 || x === t.x1 || y === t.y0 || y === t.y1;
          const isGate = world.kindAt(x, y) === 'gate';
          if (i === 0) assert.equal(isGate, false);
          else if (edge) assert.equal(isGate, true, `${t.name} ring has a hole at ${x},${y}`);
          else assert.equal(isGate, false);
          if (isGate) gates++;
        }
      }
      assert.equal(gates, i === 0 ? 0 : 2 * (TOWN_WIDTH + TOWN_HEIGHT) - 4);
    }
  });

  it('cannot be entered by walking around: the locked towns are unreachable until opened', () => {
    const start = { cx: world.cellOf(map.spawns.player!.x), cy: world.cellOf(map.spawns.player!.y) };
    const seen = new Set<number>([world.index(start.cx, start.cy)]);
    const queue = [start];
    while (queue.length) {
      const { cx, cy } = queue.pop()!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!world.inBounds(nx, ny) || world.isSolid(nx, ny) || seen.has(world.index(nx, ny))) continue;
        seen.add(world.index(nx, ny));
        queue.push({ cx: nx, cy: ny });
      }
    }
    // Every cell strictly inside towns 2-4 is cut off...
    for (const t of defs.slice(1)) {
      for (let y = t.y0 + 1; y < t.y1; y++) {
        for (let x = t.x0 + 1; x < t.x1; x++) {
          if (!world.isSolid(x, y)) assert.equal(seen.has(world.index(x, y)), false, `${t.name} reachable at ${x},${y}`);
        }
      }
    }
    // ...but the starter town and its valley are open.
    const t1 = defs[0];
    assert.ok(seen.has(world.index(t1.x0 + 8, t1.y0 + 7)));
  });

  it('unlocks in order: clearing town N opens only town N+1', () => {
    const sim = new Simulation(generateTown(7));
    const buildings = sim.buildings.buildings;
    for (let n = 0; n < 4; n++) {
      for (const b of buildings.filter((x) => x.town === n && x.broken && !x.destroyed)) {
        // knock the building down square by square through the tracker + world, like the blade does
        for (const idx of b.cells) {
          const cx = idx % world.width;
          const cy = Math.floor(idx / world.width);
          const outcome = sim.world.demolish(cx, cy);
          assert.ok(outcome);
          const done = sim.buildings.squareDemolished(cx, cy);
          if (done) {
            const res = sim.towns.buildingDestroyed(done);
            for (const t of res.unlocked) sim.world.clearStructures('gate', t.def);
          }
        }
      }
      assert.deepEqual(
        sim.towns.towns.map((t) => t.unlocked),
        [0, 1, 2, 3, 4].map((i) => i <= n + 1),
        `after clearing town ${n + 1}`,
      );
      const next = defs[n + 1];
      assert.equal(sim.world.kindAt(next.x0, next.y0), n + 1 <= n + 1 ? 'grass' : 'gate', 'ring opened');
      if (n + 2 < 5) assert.equal(sim.world.kindAt(defs[n + 2].x0, defs[n + 2].y0), 'gate', 'the one after is still sealed');
    }
  });

  it('exports and re-imports the five named towns through Tiled JSON', () => {
    const json = exportTiledMap(map);
    const layer = json.layers.find((l) => l.name === 'towns')!;
    assert.equal(layer.type, 'objectgroup');
    assert.equal(layer.objects!.length, 5);
    const back = parseTiledMap(JSON.parse(JSON.stringify(json)));
    assert.deepEqual(back.towns, defs);
  });
});
