import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TrafficSignals } from '../src/logic/traffic';
import { updateNpc, DEFAULT_NPC_CONFIG, isCarPark } from '../src/logic/npc';
import { generateTown } from '../src/logic/mapgen';
import { makeWorld } from './helpers';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/logic/simulation';

describe('traffic lights', () => {
  it('finds the intersections of the generated map', () => {
    const t = new TrafficSignals(generateTown(7).world);
    assert.ok(t.junctions.length >= 20, `${t.junctions.length} junctions`);
  });

  it('lets north-south go together, then east-west, with an all-red gap between', () => {
    const t = new TrafficSignals(generateTown(7).world);
    const order: string[] = [];
    for (let i = 0; i < t.cycle * 40; i++) {
      const ns = t.state(0, false);
      const ew = t.state(0, true);
      assert.ok(ns === 'red' || ew === 'red');
      const key = ns !== 'red' ? 'ns' : ew !== 'red' ? 'ew' : 'none';
      if (order[order.length - 1] !== key) order.push(key);
      t.update(0.05);
    }
    // never goes straight from one direction to the other
    for (let i = 1; i < order.length; i++) assert.ok(order[i] === 'none' || order[i - 1] === 'none');
    assert.ok(order.includes('ns') && order.includes('ew'));
  });

  it('every junction is a crossing or a T, with lights and crossings the right way', () => {
    const t = new TrafficSignals(generateTown(7).world);
    assert.ok(t.junctions.some((j) => j.missing), 'there are T junctions');
    assert.ok(t.junctions.some((j) => !j.missing), 'and crossings');
    for (const j of t.junctions) assert.equal(j.arms.length, j.missing ? 3 : 4);
  });

  it('never shows green both ways, and cycles green, yellow, red', () => {
    const t = new TrafficSignals(generateTown(7).world);
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const a = t.state(0, true);
      const b = t.state(0, false);
      assert.ok(!(a === 'green' && b === 'green'));
      assert.ok(!(a !== 'red' && b !== 'red'), 'one direction is always held at red');
      seen.add(a);
      t.update(0.05);
    }
    assert.deepEqual([...seen].sort(), ['green', 'red', 'yellow']);
  });

  it('only stops cars entering an intersection from outside', () => {
    const w = generateTown(7).world;
    const t = new TrafficSignals(w);
    const j = t.junctions.find((q) => !q.missing)!;
    const [cx, cy] = [j.x0, j.y0];
    // entering from the west: held while the east-west light is not green
    let held = 0;
    let free = 0;
    for (let i = 0; i < 400; i++) {
      t.mustStop(cx - 2, cy, cx - 1, cy) ? held++ : free++;
      t.update(0.1);
    }
    assert.ok(held > 0 && free > 0);
    assert.equal(t.mustStop(cx, cy, cx + 1, cy), false, 'cars already inside carry on');
  });

  it('makes a car wait at the line on red and go on green', () => {
    const w = makeWorld(['.RRR.', '.RRR.', '.RRR.']);
    const car = {
      id: 1, kind: 'car', x: 16 + 32, y: 48, from: { cx: 1, cy: 1 }, to: { cx: 2, cy: 1 }, heading: 0,
    } as never;
    let red = true;
    const signals = { mustStop: () => red };
    const x0 = (car as { x: number }).x;
    for (let i = 0; i < 60; i++) updateNpc(car, w, { x: -999, y: -999, speed: 0 } as never, 1 / 60, () => 0.5, DEFAULT_NPC_CONFIG, [], signals);
    assert.equal((car as { x: number }).x, x0, 'waits on red');
    red = false;
    for (let i = 0; i < 60; i++) updateNpc(car, w, { x: -999, y: -999, speed: 0 } as never, 1 / 60, () => 0.5, DEFAULT_NPC_CONFIG, [], signals);
    assert.ok((car as { x: number }).x > x0, 'drives off on green');
  });

  it('cars turn left or right at a junction, they never loop round it in a U-turn', () => {
    const sim = new Simulation(generateTown(7), { ...DEFAULT_SIM_CONFIG, randomDamage: false });
    sim.bulldozer.x = 5 * 32;
    sim.bulldozer.y = 5 * 32;
    const trail = new Map<number, Array<[number, number]>>();
    let moves = 0;
    for (let i = 0; i < 60 * 150; i++) {
      sim.update(1 / 60, { x: 0, y: 0 });
      for (const n of sim.npcs) {
        if (n.kind !== 'car' || n.police || n.fleeing) continue;
        const h = trail.get(n.id) ?? [];
        const last = h[h.length - 1];
        if (last && last[0] === n.from.cx && last[1] === n.from.cy) continue;
        h.push([n.from.cx, n.from.cy]);
        if (h.length > 4) h.shift();
        trail.set(n.id, h);
        moves++;
        if (h.length < 4) continue;
        const [p, q, r, t] = h;
        const d1 = [q[0] - p[0], q[1] - p[1]];
        const d2 = [r[0] - q[0], r[1] - q[1]];
        const d3 = [t[0] - r[0], t[1] - r[1]];
        const uTurn = d3[0] === -d1[0] && d3[1] === -d1[1] && (d2[0] !== d1[0] || d2[1] !== d1[1]);
        const inJunction = sim.signals.isIntersection(q[0], q[1]) || sim.signals.isIntersection(r[0], r[1]);
        assert.ok(!(uTurn && inJunction), `U-turn at ${q} ${r}`);
      }
    }
    assert.ok(moves > 2000);
  });

  it('cars pull into driveways and car parks, wait, and drive out again', () => {
    const sim = new Simulation(generateTown(7), { ...DEFAULT_SIM_CONFIG, randomDamage: false });
    sim.bulldozer.x = 5 * 32;
    sim.bulldozer.y = 5 * 32;
    const inLot = new Map<number, number>();
    let visits = 0;
    let longest = 0;
    for (let i = 0; i < 60 * 300; i++) {
      sim.update(1 / 60, { x: 0, y: 0 });
      for (const n of sim.npcs) {
        if (n.kind !== 'car') continue;
        const parked = isCarPark(sim.world, sim.world.cellOf(n.x), sim.world.cellOf(n.y));
        if (parked) {
          const t = (inLot.get(n.id) ?? 0) + 1;
          if (t === 1) visits++;
          inLot.set(n.id, t);
          longest = Math.max(longest, t);
        } else inLot.delete(n.id);
      }
    }
    assert.ok(visits >= 5, `${visits} visits`);
    assert.ok(longest < 60 * 40, 'nobody gets stuck in a car park');
  });
});
