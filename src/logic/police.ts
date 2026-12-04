import type { Rng } from './rng';
import type { Vec2 } from './types';
import type { World } from './world';

/** A police car chasing the bulldozer. Unlike ordinary traffic it may leave the road. */
export interface Police {
  id: number;
  x: number;
  y: number;
  /** Radians, 0 = east. */
  heading: number;
  /** Current speed in px/s (for the view). */
  speed: number;
}

export interface PoliceConfig {
  /** Chase speed (px/s). The bulldozer is faster on open ground but slows down in buildings. */
  speed: number;
  /** How fast a police car can turn (radians per second). */
  turnRate: number;
  /** Touching the bulldozer: the game is over when the centres are this close (px). */
  catchDistance: number;
  /** Police appear at least this far from the bulldozer (px), i.e. off screen. */
  spawnMin: number;
  spawnMax: number;
  /** Stars needed before the police come. */
  starsForPolice: number;
  /** Police cars sent at the first wave (one from each direction), and for every extra star. */
  firstWave: number;
  perExtraStar: number;
}

export const DEFAULT_POLICE_CONFIG: PoliceConfig = {
  speed: 105,
  turnRate: 5,
  catchDistance: 26,
  spawnMin: 440,
  spawnMax: 800,
  starsForPolice: 3,
  firstWave: 8,
  perExtraStar: 2,
};

/** Police can drive over open ground (grass, dirt, fields), roads and bridges - never through structures. */
export function policeCanDrive(world: World, cx: number, cy: number): boolean {
  if (world.isSolid(cx, cy)) return false;
  if (world.structureAt(cx, cy) === 0) return true;
  const kind = world.kindAt(cx, cy);
  return kind === 'road' || kind === 'bridge';
}

const STEPS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const AROUND: ReadonlyArray<readonly [number, number]> = [...STEPS, [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** Distance (in cells) from every drivable cell to the target, by the way police can actually drive. */
export class ChaseField {
  dist: Int32Array;

  constructor(private readonly world: World) {
    this.dist = new Int32Array(world.width * world.height).fill(-1);
  }

  /** Recomputes the field toward a target cell (the target itself counts even if police cannot enter it). */
  compute(tx: number, ty: number): void {
    const w = this.world;
    this.dist.fill(-1);
    if (!w.inBounds(tx, ty)) return;
    const queue: number[] = [w.index(tx, ty)];
    this.dist[queue[0]] = 0;
    for (let head = 0; head < queue.length; head++) {
      const i = queue[head];
      const cx = i % w.width;
      const cy = Math.floor(i / w.width);
      for (const [dx, dy] of STEPS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!w.inBounds(nx, ny)) continue;
        const ni = w.index(nx, ny);
        if (this.dist[ni] !== -1 || !policeCanDrive(w, nx, ny)) continue;
        this.dist[ni] = this.dist[i] + 1;
        queue.push(ni);
      }
    }
  }

  at(cx: number, cy: number): number {
    return this.world.inBounds(cx, cy) ? this.dist[this.world.index(cx, cy)] : -1;
  }
}

/** Index 0..7 of the 45-degree sector an angle falls in. */
export const sectorOf = (angle: number): number =>
  ((Math.floor(((angle + Math.PI) / (Math.PI * 2)) * 8) % 8) + 8) % 8;

/**
 * Picks where `count` police cars appear: spread round the bulldozer so they come from every
 * direction, on cells they can drive on and reach the bulldozer from, outside the screen.
 */
export function pickSpawns(
  world: World,
  field: ChaseField,
  target: Vec2,
  count: number,
  cfg: PoliceConfig,
  rng: Rng,
  firstSector = 0,
): Vec2[] {
  const ts = world.tileSize;
  const bySector: Array<Array<{ x: number; y: number }>> = Array.from({ length: 8 }, () => []);
  const gather = (min: number, max: number) => {
    for (const s of bySector) s.length = 0;
    for (let cy = 0; cy < world.height; cy++) {
      for (let cx = 0; cx < world.width; cx++) {
        if (field.at(cx, cy) <= 0) continue;
        const x = (cx + 0.5) * ts;
        const y = (cy + 0.5) * ts;
        const d = Math.hypot(x - target.x, y - target.y);
        if (d < min || d > max) continue;
        bySector[sectorOf(Math.atan2(y - target.y, x - target.x))].push({ x, y });
      }
    }
  };
  gather(cfg.spawnMin, cfg.spawnMax);
  if (bySector.every((s) => s.length === 0)) gather(160, 2000); // a tiny map: come from anywhere

  const out: Vec2[] = [];
  for (let i = 0; i < count; i++) {
    // Go round the compass one sector at a time; skip sectors with nowhere to drive from.
    for (let k = 0; k < 8; k++) {
      const list = bySector[(firstSector + i + k) % 8];
      if (list.length === 0) continue;
      out.push(list[Math.floor(rng() * list.length)]);
      break;
    }
  }
  return out;
}

const norm = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Moves one police car a step toward the bulldozer along the chase field. */
export function updatePolice(
  car: Police,
  world: World,
  field: ChaseField,
  target: Vec2,
  dt: number,
  others: readonly Police[],
  cfg: PoliceConfig,
): void {
  const ts = world.tileSize;
  const cx = world.cellOf(car.x);
  const cy = world.cellOf(car.y);
  const here = field.at(cx, cy);

  // Which way to go: toward the neighbouring cell that is closer to the bulldozer; straight at it
  // for the last stretch.
  let aimX = target.x;
  let aimY = target.y;
  if (here > 1) {
    let best = here;
    for (const [dx, dy] of AROUND) {
      const d = field.at(cx + dx, cy + dy);
      if (d < 0 || d >= best) continue;
      // no cutting corners past a building
      if (dx !== 0 && dy !== 0 && (!policeCanDrive(world, cx + dx, cy) || !policeCanDrive(world, cx, cy + dy))) continue;
      best = d;
      aimX = (cx + dx + 0.5) * ts;
      aimY = (cy + dy + 0.5) * ts;
    }
  }
  const want = Math.atan2(aimY - car.y, aimX - car.x);
  const diff = norm(want - car.heading);
  const turn = cfg.turnRate * dt;
  car.heading = norm(car.heading + Math.max(-turn, Math.min(turn, diff)));

  // Slow right down for sharp turns so the cars do not skid into walls.
  const speed = cfg.speed * (Math.abs(diff) > 1.2 ? 0.45 : 1);
  const step = speed * dt;
  const mx = Math.cos(car.heading) * step;
  const my = Math.sin(car.heading) * step;
  const ok = (x: number, y: number) => {
    const px = Math.cos(car.heading) * 9;
    const py = Math.sin(car.heading) * 9;
    return policeCanDrive(world, world.cellOf(x + px), world.cellOf(y + py)) && policeCanDrive(world, world.cellOf(x), world.cellOf(y));
  };
  if (ok(car.x + mx, car.y + my)) {
    car.x += mx;
    car.y += my;
    car.speed = speed;
  } else if (ok(car.x + mx, car.y)) {
    car.x += mx;
    car.speed = speed * 0.6;
  } else if (ok(car.x, car.y + my)) {
    car.y += my;
    car.speed = speed * 0.6;
  } else car.speed = 0;

  // Keep the cars from stacking on top of each other.
  for (const o of others) {
    if (o === car) continue;
    const dx = car.x - o.x;
    const dy = car.y - o.y;
    const d = Math.hypot(dx, dy);
    if (d > 0.001 && d < 20) {
      const push = (20 - d) / 2;
      const nx = car.x + (dx / d) * push;
      const ny = car.y + (dy / d) * push;
      if (policeCanDrive(world, world.cellOf(nx), world.cellOf(ny))) {
        car.x = nx;
        car.y = ny;
      }
    }
  }
}
