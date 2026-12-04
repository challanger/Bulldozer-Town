import type { CellPos, TileKind, Vec2 } from './types';
import type { World } from './world';

export interface BulldozerConfig {
  /** Top speed in px/s on open ground. */
  maxSpeed: number;
  accel: number;
  brake: number;
  /** Radians per second. */
  turnRate: number;
  /** Half-size of the square collision box. */
  halfSize: number;
  /** How far in front of the centre the blade sits. */
  bladeReach: number;
  /** Half the blade width. */
  bladeHalfWidth: number;
}

export const DEFAULT_BULLDOZER: BulldozerConfig = {
  maxSpeed: 150,
  accel: 450,
  brake: 1100,
  turnRate: 6,
  halfSize: 11,
  bladeReach: 16,
  bladeHalfWidth: 10,
};

export interface BulldozerState {
  x: number;
  y: number;
  /** Radians, 0 = east. */
  heading: number;
  speed: number;
}

export function createBulldozer(x: number, y: number, heading = 0): BulldozerState {
  return { x, y, heading, speed: 0 };
}

export function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function angleDiff(target: number, current: number): number {
  return normalizeAngle(target - current);
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

function approach(value: number, target: number, maxDelta: number): number {
  if (value < target) return Math.min(target, value + maxDelta);
  return Math.max(target, value - maxDelta);
}

const EPS = 0.001;

export function overlapsSolid(world: World, x: number, y: number, half: number): boolean {
  const ts = world.tileSize;
  const x0 = Math.floor((x - half) / ts);
  const x1 = Math.floor((x + half - 1e-6) / ts);
  const y0 = Math.floor((y - half) / ts);
  const y1 = Math.floor((y + half - 1e-6) / ts);
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      if (world.isSolid(cx, cy)) return true;
    }
  }
  return false;
}

export interface MoveResult {
  x: number;
  y: number;
  hitX: boolean;
  hitY: boolean;
}

/** Moves a square box one axis at a time so it slides along solid tiles. */
export function moveAndCollide(
  world: World,
  x: number,
  y: number,
  dx: number,
  dy: number,
  half: number,
): MoveResult {
  const ts = world.tileSize;
  let nx = x + dx;
  let hitX = false;
  if (dx !== 0 && overlapsSolid(world, nx, y, half)) {
    if (dx > 0) nx = Math.floor((nx + half) / ts) * ts - half - EPS;
    else nx = (Math.floor((nx - half) / ts) + 1) * ts + half + EPS;
    hitX = true;
  }
  let ny = y + dy;
  let hitY = false;
  if (dy !== 0 && overlapsSolid(world, nx, ny, half)) {
    if (dy > 0) ny = Math.floor((ny + half) / ts) * ts - half - EPS;
    else ny = (Math.floor((ny - half) / ts) + 1) * ts + half + EPS;
    hitY = true;
  }
  return { x: nx, y: ny, hitX, hitY };
}

/** Points that touch the world: the body centre and three points across the blade. */
export function probePoints(s: BulldozerState, cfg: BulldozerConfig): Vec2[] {
  const c = Math.cos(s.heading);
  const sn = Math.sin(s.heading);
  const fx = s.x + c * cfg.bladeReach;
  const fy = s.y + sn * cfg.bladeReach;
  const px = -sn * cfg.bladeHalfWidth;
  const py = c * cfg.bladeHalfWidth;
  return [
    { x: s.x, y: s.y },
    { x: fx, y: fy },
    { x: fx + px, y: fy + py },
    { x: fx - px, y: fy - py },
  ];
}

/** Unique cells touched by the body centre and blade. */
export function probeCells(world: World, s: BulldozerState, cfg: BulldozerConfig): CellPos[] {
  const seen = new Set<number>();
  const cells: CellPos[] = [];
  for (const p of probePoints(s, cfg)) {
    const cx = world.cellOf(p.x);
    const cy = world.cellOf(p.y);
    if (!world.inBounds(cx, cy)) continue;
    const key = world.index(cx, cy);
    if (seen.has(key)) continue;
    seen.add(key);
    cells.push({ cx, cy });
  }
  return cells;
}

/** Slowest speed multiplier among the touched cells (solid cells are ignored: they just block). */
export function slowFactor(world: World, cells: CellPos[]): number {
  let slow = 1;
  for (const { cx, cy } of cells) {
    const props = world.propsAt(cx, cy);
    if (props.solid) continue;
    slow = Math.min(slow, props.slow);
  }
  return slow;
}

/** The structure kind that is currently resisting the blade the most, if any. */
export function resistingKind(world: World, cells: CellPos[]): TileKind | null {
  let kind: TileKind | null = null;
  let slow = 1;
  for (const { cx, cy } of cells) {
    if (!world.canDemolish(cx, cy)) continue;
    const props = world.propsAt(cx, cy);
    if (props.slow < slow) {
      slow = props.slow;
      kind = props.kind;
    }
  }
  return kind;
}

export interface StepResult {
  /** Speed multiplier applied this frame (1 = open ground). */
  slow: number;
  /** True if the body ran into something solid. */
  hit: boolean;
  /** Speed before a collision reduced it, for impact sounds. */
  impactSpeed: number;
  /** Cells touched by the body/blade this frame. */
  cells: CellPos[];
}

/**
 * Advances the bulldozer one frame. `input` is a desired direction with
 * magnitude 0..1 (see input.ts). The bulldozer turns toward it at a limited
 * rate, then drives forward, slowed by whatever it is pushing through.
 */
export function stepBulldozer(
  world: World,
  s: BulldozerState,
  input: Vec2,
  dt: number,
  cfg: BulldozerConfig = DEFAULT_BULLDOZER,
): StepResult {
  const mag = Math.min(1, Math.hypot(input.x, input.y));
  let diff = 0;
  if (mag > 0.05) {
    diff = angleDiff(Math.atan2(input.y, input.x), s.heading);
    const maxTurn = cfg.turnRate * dt;
    s.heading = normalizeAngle(s.heading + clamp(diff, -maxTurn, maxTurn));
  }

  const cells = probeCells(world, s, cfg);
  const slow = slowFactor(world, cells);

  let targetSpeed = 0;
  if (mag > 0.05) {
    // Slow right down while still lined up badly, so it turns before it charges off.
    const align = Math.max(0, Math.cos(diff));
    targetSpeed = cfg.maxSpeed * mag * slow * (0.3 + 0.7 * align);
  }
  s.speed = approach(s.speed, targetSpeed, (targetSpeed > s.speed ? cfg.accel : cfg.brake) * dt);

  const impactSpeed = s.speed;
  const ox = s.x;
  const oy = s.y;
  const res = moveAndCollide(
    world,
    s.x,
    s.y,
    Math.cos(s.heading) * s.speed * dt,
    Math.sin(s.heading) * s.speed * dt,
    cfg.halfSize,
  );
  s.x = res.x;
  s.y = res.y;
  const hit = res.hitX || res.hitY;
  if (hit) {
    // Keep only the speed that actually made it through (so sliding along a wall still works).
    const moved = Math.hypot(s.x - ox, s.y - oy) / dt;
    s.speed = Math.min(s.speed, moved);
  }
  return { slow, hit, impactSpeed, cells };
}
