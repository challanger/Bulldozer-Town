import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_BULLDOZER as CFG,
  angleDiff,
  createBulldozer,
  moveAndCollide,
  probeCells,
  slowFactor,
  stepBulldozer,
} from '../src/logic/bulldozer';
import { centre, makeWorld } from './helpers';

const DT = 1 / 60;

/** Drive for `seconds` and return the final speed. */
function drive(world: ReturnType<typeof makeWorld>, s: ReturnType<typeof createBulldozer>, dir: { x: number; y: number }, seconds: number) {
  for (let t = 0; t < seconds; t += DT) stepBulldozer(world, s, dir, DT);
  return s.speed;
}

describe('bulldozer movement', () => {
  it('accelerates toward the input direction and reaches top speed on open ground', () => {
    const w = makeWorld(['...........', '...........', '...........']);
    const c = centre(1, 1);
    const s = createBulldozer(c.x, c.y);
    const speed = drive(w, s, { x: 1, y: 0 }, 1);
    assert.ok(Math.abs(speed - CFG.maxSpeed) < 1, `speed ${speed}`);
    assert.ok(s.x > c.x + 50);
    assert.ok(Math.abs(s.y - c.y) < 1e-6);
  });

  it('stays put with no input', () => {
    const w = makeWorld(['...', '...', '...']);
    const c = centre(1, 1);
    const s = createBulldozer(c.x, c.y);
    drive(w, s, { x: 0, y: 0 }, 1);
    assert.equal(s.x, c.x);
    assert.equal(s.y, c.y);
    assert.equal(s.speed, 0);
  });

  it('limits turn rate: it cannot snap around instantly', () => {
    const w = makeWorld(['.....', '.....', '.....']);
    const c = centre(2, 1);
    const s = createBulldozer(c.x, c.y, 0);
    stepBulldozer(w, s, { x: 0, y: 1 }, DT); // wants to face south (pi/2)
    assert.ok(s.heading > 0 && s.heading <= CFG.turnRate * DT + 1e-9);
    drive(w, s, { x: 0, y: 1 }, 0.5);
    assert.ok(Math.abs(angleDiff(Math.PI / 2, s.heading)) < 1e-6);
  });

  it('is stopped by rock and cannot enter it', () => {
    const w = makeWorld(['#######', '#.....#', '#.....#', '#######']);
    const c = centre(1, 1);
    const s = createBulldozer(c.x, c.y);
    drive(w, s, { x: 1, y: 0 }, 3);
    // Right edge of the box must be flush with the rock column starting at x = 6 tiles.
    assert.ok(s.x + CFG.halfSize <= 6 * 32 + 1e-6, `x=${s.x}`);
    assert.ok(s.x + CFG.halfSize > 6 * 32 - 1, `should be touching the rock, x=${s.x}`);
    assert.ok(s.speed < 1, 'speed is lost on impact');
    drive(w, s, { x: -1, y: 0 }, 0.2);
    assert.ok(s.x < 6 * 32 - CFG.halfSize, 'can drive away again');
  });

  it('cannot cross water but can cross a bridge', () => {
    const blocked = makeWorld(['..~..']);
    const s1 = createBulldozer(centre(0, 0).x, centre(0, 0).y);
    drive(blocked, s1, { x: 1, y: 0 }, 3);
    assert.ok(s1.x + CFG.halfSize <= 2 * 32 + 1e-6, 'stopped at the river');

    const bridged = makeWorld(['..=..']);
    const s2 = createBulldozer(centre(0, 0).x, centre(0, 0).y);
    drive(bridged, s2, { x: 1, y: 0 }, 3);
    assert.ok(s2.x > 3 * 32, 'crossed the bridge');
  });

  it('slides along a wall instead of sticking to it', () => {
    const w = makeWorld(['########', '#......#', '#......#', '#......#', '########']);
    const s = createBulldozer(centre(1, 1).x, centre(1, 1).y, Math.PI / 4);
    // Push diagonally down-right into the bottom wall; x should keep advancing.
    const x0 = s.x;
    drive(w, s, { x: 1, y: 1 }, 1);
    assert.ok(s.x > x0 + 30, `slid along the wall, moved ${s.x - x0}`);
    assert.ok(s.y + CFG.halfSize <= 4 * 32 + 1e-6);
  });

  it('never ends a step inside a solid cell (random driving)', () => {
    const w = makeWorld(['#########', '#...#...#', '#.......#', '#...#...#', '#########']);
    const s = createBulldozer(centre(1, 1).x, centre(1, 1).y);
    let seed = 1;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let dir = { x: 1, y: 0 };
    for (let i = 0; i < 4000; i++) {
      if (i % 40 === 0) {
        const a = rand() * Math.PI * 2;
        dir = { x: Math.cos(a), y: Math.sin(a) };
      }
      stepBulldozer(w, s, dir, DT);
      const cx0 = Math.floor((s.x - CFG.halfSize) / 32);
      const cx1 = Math.floor((s.x + CFG.halfSize - 1e-6) / 32);
      const cy0 = Math.floor((s.y - CFG.halfSize) / 32);
      const cy1 = Math.floor((s.y + CFG.halfSize - 1e-6) / 32);
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) assert.equal(w.isSolid(cx, cy), false);
    }
  });

  it('moveAndCollide snaps flush against a solid cell', () => {
    const w = makeWorld(['..#']);
    const r = moveAndCollide(w, 40, 16, 40, 0, 11);
    assert.equal(r.hitX, true);
    assert.ok(Math.abs(r.x + 11 - 64) < 0.01);
  });
});

describe('slowdown while pushing through structures', () => {
  /** Steady-state top speed when driving through a long strip of one tile type. */
  function steadySpeed(tile: string): number {
    const w = makeWorld([tile.repeat(40)]);
    const s = createBulldozer(centre(2, 0).x, centre(2, 0).y);
    // Keep the structure intact: we only care about the speed cap while touching it.
    let max = 0;
    for (let i = 0; i < 20; i++) {
      stepBulldozer(w, s, { x: 1, y: 0 }, DT);
      max = Math.max(max, s.speed);
    }
    return s.speed;
  }

  it('is slower in a building than a wall, a tree, or open ground (roads are not slowed)', () => {
    const open = steadySpeed('.');
    const road = steadySpeed('R');
    const tree = steadySpeed('T');
    const wall = steadySpeed('W');
    const building = steadySpeed('B');
    assert.ok(building < wall, `building ${building} < wall ${wall}`);
    assert.ok(wall < tree, `wall ${wall} < tree ${tree}`);
    assert.ok(tree < open, `tree ${tree} < open ${open}`);
    assert.equal(road, open, 'roads do not slow the bulldozer');
  });

  it('building slows the bulldozer to roughly a quarter of top speed', () => {
    const w = makeWorld(['BBBBBBBB']);
    const s = createBulldozer(centre(1, 0).x, centre(1, 0).y);
    for (let i = 0; i < 15; i++) stepBulldozer(w, s, { x: 1, y: 0 }, DT);
    assert.ok(s.speed <= CFG.maxSpeed * 0.25 + 1e-6, `speed ${s.speed}`);
  });

  it('slowFactor uses the slowest touched cell and ignores solid cells', () => {
    const w = makeWorld(['B#.']);
    assert.equal(slowFactor(w, [{ cx: 0, cy: 0 }, { cx: 1, cy: 0 }, { cx: 2, cy: 0 }]), w.slowAt(0, 0));
    assert.equal(slowFactor(w, [{ cx: 1, cy: 0 }, { cx: 2, cy: 0 }]), 1);
  });

  it('probes the cell in front of the blade as well as under the body', () => {
    const w = makeWorld(['.........']);
    const s = createBulldozer(centre(1, 0).x + 14, centre(1, 0).y, 0); // near the right edge of cell 1
    const cells = probeCells(w, s, CFG).map((c) => c.cx);
    assert.ok(cells.includes(1));
    assert.ok(cells.includes(2), 'blade reaches into the next cell');
  });
});
