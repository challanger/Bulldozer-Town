import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/logic/simulation';
import type { SimEvent } from '../src/logic/simulation';
import { exportTiledMap, parseTiledMap } from '../src/logic/tiled';
import { BROKEN_COLOR, LOCAL, Piece, buildingLocal, healthyGid } from '../src/logic/tileset';
import { generateTown } from '../src/logic/mapgen';
import { BROKEN, BUILDING, RICH, makeWorld } from './helpers';

const DT = 1 / 60;
const cfg = DEFAULT_SIM_CONFIG;
const ofType = <T extends SimEvent['type']>(events: SimEvent[], type: T) =>
  events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/**
 * A 2x2 building (healthy 'B' or broken 'X') with the bulldozer on the line between its rows.
 * A second broken building stands far away so flattening the first one does not win the game.
 */
function makeSim(ch: 'B' | 'X') {
  const world = makeWorld([`..${ch}${ch}.....XX`, `..${ch}${ch}.....XX`, '...........']);
  return new Simulation({ world, spawns: { player: { x: 32, y: 32 }, people: [], cars: [] }, towns: [] }, RICH);
}

/** Parks the bulldozer well away from the 2x2 building (which is at cells 2-3). */
function moveAway(sim: Simulation): void {
  sim.bulldozer.x = 6.5 * 32;
  sim.bulldozer.y = 2.5 * 32;
}

function run(sim: Simulation, dir: { x: number; y: number }, seconds: number): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = 0; t < seconds; t += DT) events.push(...sim.update(DT, dir));
  return events;
}

/** Drives through the building and stops once it is flat. */
function flatten(sim: Simulation): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = 0; t < 12 && !sim.buildings.buildings[0].destroyed; t += DT) {
    events.push(...sim.update(DT, { x: 1, y: 0 }));
  }
  assert.ok(sim.buildings.buildings[0].destroyed, 'building was flattened');
  return events;
}

describe('broken vs healthy buildings', () => {
  it('counts only the demolition of a broken building', () => {
    const sim = makeSim('X');
    const events = flatten(sim);
    assert.equal(sim.buildingsDestroyed, 1);
    assert.equal(ofType(events, 'buildingDestroyed').length, 1);
    assert.equal(ofType(events, 'buildingDamaged').length, 0, 'no penalty for a broken building');
  });

  it('records damage once for a healthy building, and never counts it as cleared', () => {
    const sim = makeSim('B');
    const events = flatten(sim);
    const damaged = ofType(events, 'buildingDamaged');
    assert.equal(damaged.length, 1, 'charged once even though several squares fell');
    assert.equal(sim.buildingsDestroyed, 0);
    assert.equal(ofType(events, 'buildingDestroyed').length, 0);
    assert.equal(sim.buildingsDamaged, 1);
  });

  it('records the damage as soon as the first square of a healthy building falls', () => {
    const sim = makeSim('B');
    const events: SimEvent[] = [];
    for (let t = 0; t < 12 && ofType(events, 'buildingDamaged').length === 0; t += DT) {
      events.push(...sim.update(DT, { x: 1, y: 0 }));
    }
    assert.equal(sim.buildingsDamaged, 1);
    assert.equal(sim.buildings.buildings[0].destroyed, false, 'building not even flat yet');
  });

  it('does not record damage for walls and trees', () => {
    const world = makeWorld(['.TTWW.....']);
    const sim = new Simulation({ world, spawns: { player: { x: 16, y: 16 }, people: [], cars: [] }, towns: [] }, RICH);
    run(sim, { x: 1, y: 0 }, 4);
    assert.equal(sim.buildingsDamaged, 0);
  });
});

describe('the repair crew', () => {
  it('arrives after the rebuild delay and not before', () => {
    const sim = makeSim('X');
    flatten(sim);
    moveAway(sim);
    const early = run(sim, { x: 0, y: 0 }, cfg.rebuildDelay - 1);
    assert.equal(ofType(early, 'crewArrive').length, 0);
    const later = run(sim, { x: 0, y: 0 }, 2);
    const arrive = ofType(later, 'crewArrive');
    assert.equal(arrive.length, 1);
    assert.equal(arrive[0].duration, cfg.rebuildTime);
    assert.equal(sim.buildings.buildings[0].destroyed, true, 'still rubble while the crew works');
  });

  it('waits while the bulldozer is still sitting on the site, then rebuilds without penalising it', () => {
    const sim = makeSim('X');
    flatten(sim);
    const stuck = run(sim, { x: 0, y: 0 }, cfg.rebuildDelay + cfg.rebuildTime + 5);
    assert.equal(ofType(stuck, 'crewArrive').length, 0, 'crew does not move in on top of the bulldozer');
    assert.equal(sim.buildingsRebuilt, 0);
    moveAway(sim);
    const after = run(sim, { x: 0, y: 0 }, 1);
    assert.equal(ofType(after, 'crewArrive').length, 1);
    run(sim, { x: 0, y: 0 }, cfg.rebuildTime + 1);
    assert.equal(sim.buildingsRebuilt, 1);
    assert.equal(sim.buildingsDamaged, 0, 'no damage was recorded');
  });

  it('rebuilds the whole building a little later, as a healthy building', () => {
    const sim = makeSim('X');
    flatten(sim);
    moveAway(sim);
    const events = run(sim, { x: 0, y: 0 }, cfg.rebuildDelay + cfg.rebuildTime + 1);
    assert.equal(ofType(events, 'buildingRebuilt').length, 1);
    assert.equal(sim.buildingsRebuilt, 1);
    const b = sim.buildings.buildings[0];
    assert.equal(b.destroyed, false);
    assert.equal(b.broken, false);
    assert.equal(b.remaining, b.cells.length);
    for (const cell of b.cells) {
      const cx = cell % sim.world.width;
      const cy = Math.floor(cell / sim.world.width);
      assert.equal(sim.world.kindAt(cx, cy), 'building');
      assert.equal(sim.world.propsAt(cx, cy).broken, false, 'the crew builds a healthy building');
    }
    const restored = ofType(events, 'tiles').flatMap((e) => e.changes).filter((c) => c.layer === 'structures' && c.gid !== 0);
    assert.equal(restored.length, 4);
  });

  it('a rebuilt building is a healthy one: flattening it again counts as damage', () => {
    const sim = makeSim('X');
    flatten(sim);
    assert.equal(sim.buildingsDamaged, 0);
    moveAway(sim);
    run(sim, { x: 0, y: 0 }, cfg.rebuildDelay + cfg.rebuildTime + 1);
    assert.equal(sim.buildingsDamaged, 0, 'rebuilding is not damage');
    // Drive back through it from the west.
    sim.bulldozer.x = 32;
    sim.bulldozer.y = 32;
    flatten(sim);
    assert.equal(sim.buildingsDestroyed, 1, 'not counted a second time');
    assert.equal(sim.buildingsDamaged, 1);
  });

  it('also rebuilds healthy buildings that were flattened', () => {
    const sim = makeSim('B');
    flatten(sim);
    moveAway(sim);
    run(sim, { x: 0, y: 0 }, cfg.rebuildDelay + cfg.rebuildTime + 1);
    assert.equal(sim.buildingsRebuilt, 1);
    assert.equal(sim.buildings.buildings[0].destroyed, false);
  });

  it('keeps a cleared town cleared and its gates open after the rebuild', () => {
    const world = makeWorld(['#############', '#.XX..G..XX.#', '#.XX..G..XX.#', '#.....G.....#', '#############']);
    const towns = [
      { order: 1, name: 'A', x0: 0, y0: 0, x1: 5, y1: 4 },
      { order: 2, name: 'B', x0: 6, y0: 0, x1: 12, y1: 4 },
    ];
    const sim = new Simulation({ world, spawns: { player: { x: 1.5 * 32, y: 2 * 32 }, people: [], cars: [] }, towns }, RICH);
    assert.equal(sim.towns.towns[0].total, 1, 'only the broken building counts');
    assert.equal(sim.towns.towns[1].total, 1);
    for (let t = 0; t < 8 && !sim.towns.towns[0].cleared; t += DT) sim.update(DT, { x: 1, y: 0 });
    assert.equal(sim.towns.towns[0].cleared, true);
    assert.equal(sim.towns.towns[1].cleared, false);
    moveAway(sim);
    run(sim, { x: 0, y: 0 }, cfg.rebuildDelay + cfg.rebuildTime + 1);
    assert.equal(sim.buildingsRebuilt >= 1, true);
    assert.equal(sim.towns.towns[0].cleared, true, 'stays cleared');
    assert.equal(sim.world.structureAt(6, 1), 0, 'gates stay open');
  });
});

describe('grass regrowth', () => {
  it('turns dirt back into the original grass after the delay', () => {
    const w = makeWorld(['..']);
    const before = w.groundAt(0, 0);
    assert.ok(w.paintDirt(0, 0, 10));
    assert.equal(w.kindAt(0, 0), 'dirt');
    assert.deepEqual(w.regrow(15.9, 6), []);
    const changes = w.regrow(16, 6);
    assert.equal(changes.length, 1);
    assert.equal(changes[0].gid, before);
    assert.equal(w.kindAt(0, 0), 'grass');
    assert.equal(w.dirtiedCount, 0);
  });

  it('restarts the timer when the bulldozer drives over the dirt again', () => {
    const w = makeWorld(['.']);
    w.paintDirt(0, 0, 0);
    w.paintDirt(0, 0, 5);
    assert.equal(w.regrow(8, 6).length, 0);
    assert.equal(w.regrow(11, 6).length, 1);
  });

  it('can be dug up again after it has grown back', () => {
    const w = makeWorld(['.']);
    w.paintDirt(0, 0, 0);
    w.regrow(10, 6);
    assert.ok(w.paintDirt(0, 0, 11));
    assert.equal(w.kindAt(0, 0), 'dirt');
  });

  it('works end to end in the simulation: the trail turns green again', () => {
    const world = makeWorld(['...........']);
    const sim = new Simulation({ world, spawns: { player: { x: 16, y: 16 }, people: [], cars: [] }, towns: [] }, RICH);
    const events = run(sim, { x: 1, y: 0 }, 1);
    assert.equal(world.kindAt(2, 0), 'dirt');
    sim.bulldozer.x = 9 * 32; // park it away from the trail
    const later = run(sim, { x: 0, y: 0 }, cfg.regrowDelay + 1);
    assert.equal(world.kindAt(2, 0), 'grass');
    assert.ok(ofType(later, 'tiles').length > 0, 'the view is told to repaint the ground');
    void events;
  });

  it('roads are never bulldozed and do not slow the bulldozer', () => {
    const world = makeWorld(['.RRRRRR....']);
    const sim = new Simulation({ world, spawns: { player: { x: 16, y: 16 }, people: [], cars: [] }, towns: [] }, RICH);
    run(sim, { x: 1, y: 0 }, 3);
    for (let x = 1; x <= 6; x++) assert.equal(world.kindAt(x, 0), 'road');
    assert.equal(sim.slow, 1);
  });
});

describe('broken building tiles', () => {
  it('map pieces keep their shape: a broken tile has the same edges as its healthy twin', () => {
    const w = makeWorld(['BX']);
    assert.equal(w.propsAt(0, 0).edges, w.propsAt(1, 0).edges);
    assert.equal(w.propsAt(0, 0).broken, false);
    assert.equal(w.propsAt(1, 0).broken, true);
    assert.equal(w.structureAt(0, 0), BUILDING);
    assert.equal(w.structureAt(1, 0), BROKEN);
  });

  it('healthyGid converts every broken piece into a healthy piece of the same shape', () => {
    for (let piece = 0; piece < 12; piece++) {
      const broken = buildingLocal(BROKEN_COLOR, piece) + 1;
      const fixed = healthyGid(broken, 7);
      assert.equal((fixed - 1 - LOCAL.BUILDING_BASE) % 12, piece);
      assert.notEqual(fixed, broken);
    }
    assert.equal(healthyGid(buildingLocal(BROKEN_COLOR, Piece.DOOR) + 1, 1), buildingLocal(1, Piece.DOOR) + 1);
  });

  it('the Tiled export keeps the broken property so it can be edited in Tiled', () => {
    const map = generateTown(7);
    const back = parseTiledMap(JSON.parse(JSON.stringify(exportTiledMap(map))));
    assert.equal(back.world.defs.get(BROKEN).broken, true);
    assert.equal(back.world.defs.get(BUILDING).broken, false);
  });

  it('about 40% of each big town is broken, whatever the seed', () => {
    for (const seed of [1, 7, 42]) {
      const sim = new Simulation(generateTown(seed));
      for (const t of sim.towns.towns) {
        const all = sim.buildings.buildings.filter((b) => b.town === t.index);
        const share = t.total / all.length;
        if (t.index === 0) {
          assert.equal(`${t.total}/${all.length}`, '1/4', 'the starter town: one broken of four');
          continue;
        }
        assert.ok(t.total >= 8 && share >= 0.3 && share <= 0.55, `seed ${seed} ${t.def.name}: ${t.total}/${all.length}`);
        for (const b of all.filter((x) => x.broken)) {
          // broken buildings are broken all the way through
          assert.ok(b.cells.every((c) => sim.world.defs.get(sim.world.structures[c]).broken === true));
        }
      }
    }
  });
});

describe('timings and the building site', () => {
  it('grass regrows after 2 seconds and the crew arrives after 4', () => {
    assert.equal(DEFAULT_SIM_CONFIG.regrowDelay, 2);
    assert.equal(DEFAULT_SIM_CONFIG.rebuildDelay, 4);
  });

  it('tells the view the footprint of the building so it can mark out the site', () => {
    const sim = makeSim('X');
    flatten(sim);
    moveAway(sim);
    const events = run(sim, { x: 0, y: 0 }, cfg.rebuildDelay + 1);
    const arrive = ofType(events, 'crewArrive')[0];
    // the building covers cells 2-3 across and rows 0-1 down (32px tiles)
    assert.deepEqual(arrive.bounds, { x0: 64, y0: 0, x1: 128, y1: 64 });
  });
});
