import type { Rng } from './rng';
import type { CellPos, Vec2 } from './types';
import { LOCAL } from './tileset';
import type { World } from './world';

export type NpcKind = 'person' | 'car';

export interface Npc {
  id: number;
  kind: NpcKind;
  x: number;
  y: number;
  /** Radians, 0 = east. */
  heading: number;
  /** Sprite variant (shirt colour / car colour). */
  variant: number;
  fleeing: boolean;
  /** Seconds of forced fleeing left (set by the horn). */
  scare: number;
  /** Time until a wandering person picks a new direction. */
  timer: number;
  paused: boolean;
  /** Current speed in px/s, for animation. */
  speed: number;
  // Cars travel cell-to-cell along `from` -> `to`.
  from: CellPos;
  to: CellPos;
  reverseCooldown: number;
  /** The last two cell-to-cell moves (direction indices), to stop cars looping back through a junction. */
  moves?: number[];
  /** Waiting for the bulldozer to move (or queued behind a car that is): never creeps through the jam. */
  holding?: boolean;
  /** A car pulling into a driveway or car park: it drives in, waits a while, then backs out. */
  visit?: { dir: number; left: number; phase: 'in' | 'wait' | 'out'; wait: number };
  /** A police car on patrol: drives about like any car, never runs away, and joins the chase at 3 stars. */
  police?: boolean;
}

export interface NpcConfig {
  personWalk: number;
  personRun: number;
  carDrive: number;
  carFlee: number;
  /** Start fleeing when the bulldozer gets this close (px). */
  fleeRadius: number;
  /** Calm down again once the bulldozer is this far away (px). */
  calmRadius: number;
  /** How long the horn keeps nearby NPCs running (seconds). */
  scareTime: number;
  /** People and cars only run away while the bulldozer is moving faster than this (px/s). */
  movingSpeed: number;
  /** Calm people and cars stop when the bulldozer is this close (px) straight ahead of them. */
  personStopDistance: number;
  carStopDistance: number;
  /** Chance that a passing car turns into a driveway or car park it goes by (0 = never). */
  visitChance?: number;
}

/** The bulldozer as the NPCs see it: where it is, and (optionally) how fast it is going. */
export type Threat = Vec2 & { speed?: number };

/** Is the bulldozer moving? (Without a speed we assume it is.) */
const isMoving = (player: Threat, cfg: NpcConfig): boolean => player.speed === undefined || player.speed > cfg.movingSpeed;

export const DEFAULT_NPC_CONFIG: NpcConfig = {
  personWalk: 26,
  personRun: 105,
  carDrive: 55,
  carFlee: 125,
  fleeRadius: 110,
  calmRadius: 170,
  scareTime: 2.5,
  movingSpeed: 20,
  personStopDistance: 30,
  carStopDistance: 50,
  visitChance: 0.2,
};

export type NpcEvent = { type: 'startFlee'; id: number; kind: NpcKind; x: number; y: number };

const DIRS: readonly CellPos[] = [
  { cx: 1, cy: 0 },
  { cx: 0, cy: 1 },
  { cx: -1, cy: 0 },
  { cx: 0, cy: -1 },
];

/** People walk on open ground, dirt, fields, roads and bridges - not through structures. */
export function isPersonWalkable(world: World, cx: number, cy: number): boolean {
  if (world.isSolid(cx, cy)) return false;
  if (world.structureAt(cx, cy) === 0) return true;
  const kind = world.kindAt(cx, cy);
  return kind === 'road' || kind === 'bridge';
}

/** Cars stay on roads and bridges: never on grass, dirt or fields. */
/** A driveway or car park cell that a car may pull into. */
export function isCarPark(world: World, cx: number, cy: number): boolean {
  if (!world.inBounds(cx, cy) || world.structureAt(cx, cy) !== 0) return false;
  const id = world.groundAt(cx, cy) - 1;
  return id === LOCAL.DRIVEWAY || id === LOCAL.PARKING[0] || id === LOCAL.PARKING[1];
}

export function isDrivable(world: World, cx: number, cy: number): boolean {
  const kind = world.kindAt(cx, cy);
  return kind === 'road' || kind === 'bridge';
}

/**
 * Which way traffic flows on a road cell, as an index into DIRS (0 = east, 1 = south, 2 = west,
 * 3 = north), or null where any direction is fine (junctions, corners, dead ends).
 * Roads are two cells wide and traffic keeps to the right: on an east-west road the south lane
 * runs east and the north lane runs west; on a north-south road the west lane runs south and the
 * east lane runs north.
 */
export function laneDirection(world: World, cx: number, cy: number): number | null {
  if (!isDrivable(world, cx, cy)) return null;
  const n = isDrivable(world, cx, cy - 1);
  const e = isDrivable(world, cx + 1, cy);
  const s = isDrivable(world, cx, cy + 1);
  const w = isDrivable(world, cx - 1, cy);
  if (e && w && n !== s) return s ? 2 : 0; // top lane -> west, bottom lane -> east
  if (n && s && e !== w) return e ? 1 : 3; // left lane -> south, right lane -> north
  return null;
}

/** Can a car in the cell step to the neighbouring cell `dir` without driving against traffic? */
function laneAllows(world: World, cx: number, cy: number, dir: number): boolean {
  const from = laneDirection(world, cx, cy);
  const to = laneDirection(world, cx + DIRS[dir].cx, cy + DIRS[dir].cy);
  return (from === null || from === dir) && (to === null || to === dir);
}

function walkableAtPoint(world: World, x: number, y: number): boolean {
  return isPersonWalkable(world, world.cellOf(x), world.cellOf(y));
}

export function createPerson(id: number, x: number, y: number, rng: Rng): Npc {
  return {
    id,
    kind: 'person',
    x,
    y,
    heading: rng() * Math.PI * 2 - Math.PI,
    variant: Math.floor(rng() * 6),
    fleeing: false,
    scare: 0,
    timer: rng() * 2,
    paused: false,
    speed: 0,
    from: { cx: 0, cy: 0 },
    to: { cx: 0, cy: 0 },
    reverseCooldown: 0,
  };
}

export function createCar(id: number, world: World, cx: number, cy: number, rng: Rng): Npc {
  const options = DIRS.filter(
    (d, i) => isDrivable(world, cx + d.cx, cy + d.cy) && laneAllows(world, cx, cy, i),
  );
  const dir = options.length > 0 ? options[Math.floor(rng() * options.length)] : { cx: 0, cy: 0 };
  const to = { cx: cx + dir.cx, cy: cy + dir.cy };
  return {
    id,
    kind: 'car',
    x: (cx + 0.5) * world.tileSize,
    y: (cy + 0.5) * world.tileSize,
    heading: Math.atan2(dir.cy, dir.cx),
    variant: Math.floor(rng() * 6),
    fleeing: false,
    scare: 0,
    timer: 0,
    paused: false,
    speed: 0,
    from: { cx, cy },
    to,
    reverseCooldown: 0,
  };
}

/**
 * Picks a heading that moves away from the threat but stays on walkable ground.
 * Returns null when cornered (nothing walkable that is not toward the threat).
 */
export function chooseFleeHeading(
  world: World,
  x: number,
  y: number,
  awayAngle: number,
  currentHeading: number,
  look = 12,
): number | null {
  let best: number | null = null;
  let bestScore = -Infinity;
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8 - Math.PI;
    const away = Math.cos(a - awayAngle);
    if (away < -0.15) continue;
    if (!walkableAtPoint(world, x + Math.cos(a) * look, y + Math.sin(a) * look)) continue;
    const score = away + 0.1 * Math.cos(a - currentHeading);
    if (score > bestScore) {
      bestScore = score;
      best = a;
    }
  }
  return best;
}

function pickWanderHeading(world: World, npc: Npc, rng: Rng): void {
  for (let i = 0; i < 8; i++) {
    const a = rng() * Math.PI * 2 - Math.PI;
    if (walkableAtPoint(world, npc.x + Math.cos(a) * 14, npc.y + Math.sin(a) * 14)) {
      npc.heading = a;
      return;
    }
  }
}

/** Is the bulldozer right in front of something heading `(hx, hy)`, closer than `stop` px? */
function playerInWay(npc: Npc, player: Vec2, hx: number, hy: number, stop: number): boolean {
  const dx = player.x - npc.x;
  const dy = player.y - npc.y;
  const along = dx * hx + dy * hy;
  const across = Math.abs(-dx * hy + dy * hx);
  return along > 0 && along < stop && across < 26;
}

function updatePerson(
  npc: Npc,
  world: World,
  player: Threat,
  dt: number,
  rng: Rng,
  cfg: NpcConfig,
): NpcEvent[] {
  const events: NpcEvent[] = [];
  const dx = npc.x - player.x;
  const dy = npc.y - player.y;
  const dist = Math.hypot(dx, dy);
  const threatened = npc.scare > 0 || (isMoving(player, cfg) && dist < (npc.fleeing ? cfg.calmRadius : cfg.fleeRadius));
  if (threatened && !npc.fleeing) {
    events.push({ type: 'startFlee', id: npc.id, kind: npc.kind, x: npc.x, y: npc.y });
  }
  npc.fleeing = threatened;
  npc.scare = Math.max(0, npc.scare - dt);

  let speed: number;
  if (npc.fleeing) {
    const away = dist > 0.001 ? Math.atan2(dy, dx) : npc.heading;
    const h = chooseFleeHeading(world, npc.x, npc.y, away, npc.heading);
    if (h !== null) npc.heading = h;
    speed = h !== null ? cfg.personRun : 0;
    npc.paused = false;
  } else {
    npc.timer -= dt;
    if (npc.timer <= 0) {
      pickWanderHeading(world, npc, rng);
      npc.timer = 1 + rng() * 3;
      npc.paused = rng() < 0.25;
    }
    speed = npc.paused ? 0 : cfg.personWalk;
    // Never walk into the bulldozer: stop and wait.
    if (playerInWay(npc, player, Math.cos(npc.heading), Math.sin(npc.heading), cfg.personStopDistance)) speed = 0;
  }

  const c = Math.cos(npc.heading);
  const s = Math.sin(npc.heading);
  if (speed > 0 && walkableAtPoint(world, npc.x + c * 5, npc.y + s * 5)) {
    npc.x += c * speed * dt;
    npc.y += s * speed * dt;
    npc.speed = speed;
  } else {
    npc.speed = 0;
    if (!npc.fleeing && speed > 0) npc.timer = 0; // bumped into something: choose a new way next frame
  }
  return events;
}

function chooseNextCell(npc: Npc, world: World, player: Vec2, rng: Rng, cfg: NpcConfig): void {
  const here = npc.to;
  const prev = npc.from;
  // Pulling into / backing out of a driveway or car park.
  const visit = npc.visit;
  if (visit && isDrivable(world, here.cx, here.cy)) npc.visit = undefined; // back on the road
  else if (visit) {
    const d = DIRS[visit.dir];
    const ahead = { cx: here.cx + d.cx, cy: here.cy + d.cy };
    const back = { cx: here.cx - d.cx, cy: here.cy - d.cy };
    if (visit.phase === 'in' && !npc.fleeing) {
      if (visit.left > 0 && isCarPark(world, ahead.cx, ahead.cy)) {
        visit.left--;
        npc.from = here;
        npc.to = ahead;
      } else {
        visit.phase = 'wait';
        visit.wait = 3 + rng() * 5;
        npc.from = here;
        npc.to = here;
      }
      return;
    }
    visit.phase = 'out';
    npc.from = here;
    npc.to = back;
    return;
  }
  if (!npc.fleeing && !npc.police && (cfg.visitChance ?? 0) > 0 && isDrivable(world, here.cx, here.cy)) {
    // a driveway or car park beside the road: sometimes pull in
    for (let i = 0; i < 4; i++) {
      const c = { cx: here.cx + DIRS[i].cx, cy: here.cy + DIRS[i].cy };
      if (!isCarPark(world, c.cx, c.cy) || rng() > cfg.visitChance!) continue;
      npc.visit = { dir: i, left: Math.floor(rng() * 3), phase: 'in', wait: 0 };
      npc.from = here;
      npc.to = c;
      return;
    }
  }
  // Calm cars keep to their lane; panicking cars may swerve into any road cell.
  const around = DIRS.map((d, i) => ({ cx: here.cx + d.cx, cy: here.cy + d.cy, i })).filter((c) =>
    isDrivable(world, c.cx, c.cy),
  );
  let options = npc.fleeing ? around : around.filter((c) => laneAllows(world, here.cx, here.cy, c.i));
  if (options.length === 0) options = around; // never get stuck: break the lane rule instead
  const forward = options.filter((c) => !(c.cx === prev.cx && c.cy === prev.cy));
  if (forward.length > 0) options = forward;
  // Remember the move that brought the car here, and never let a calm car finish a U-turn through
  // a junction (east, north, west) when it could turn left or right properly instead.
  const done = DIRS.findIndex((d) => d.cx === here.cx - prev.cx && d.cy === here.cy - prev.cy);
  if (done >= 0) npc.moves = [...(npc.moves ?? []), done].slice(-2);
  if (!npc.fleeing && npc.moves?.length === 2 && npc.moves[0] !== npc.moves[1]) {
    const opposite = (npc.moves[0] + 2) % 4;
    const noUTurn = options.filter((c) => c.i !== opposite);
    if (noUTurn.length > 0) options = noUTurn;
  }
  if (!npc.fleeing && done >= 0) {
    // Look one cell ahead: don't turn into a cell whose only way on is a U-turn (the top row of a
    // T-junction, say, where the lane runs the opposite way).
    const viable = options.filter((c) => {
      for (let i2 = 0; i2 < 4; i2++) {
        if (i2 === (c.i + 2) % 4) continue; // straight back where it came from
        if (c.i !== done && i2 === (done + 2) % 4) continue; // the second half of a U-turn
        if (isDrivable(world, c.cx + DIRS[i2].cx, c.cy + DIRS[i2].cy) && laneAllows(world, c.cx, c.cy, i2)) return true;
      }
      return false;
    });
    if (viable.length > 0) options = viable;
  }
  if (options.length === 0) {
    npc.from = here;
    npc.to = here;
    return;
  }

  let next: CellPos;
  if (npc.fleeing) {
    const ts = world.tileSize;
    let bestDist = -1;
    next = options[0];
    for (const c of options) {
      const d = Math.hypot((c.cx + 0.5) * ts - player.x, (c.cy + 0.5) * ts - player.y);
      if (d > bestDist) {
        bestDist = d;
        next = c;
      }
    }
  } else {
    // Prefer going straight on.
    const dirX = here.cx - prev.cx;
    const dirY = here.cy - prev.cy;
    const weights = options.map((c) => (c.cx - here.cx === dirX && c.cy - here.cy === dirY ? 4 : 1));
    let roll = rng() * weights.reduce((a, b) => a + b, 0);
    next = options[options.length - 1];
    for (let i = 0; i < options.length; i++) {
      roll -= weights[i];
      if (roll <= 0) {
        next = options[i];
        break;
      }
    }
  }
  npc.from = here;
  npc.to = next;
}

/** Is another car close ahead of this one in the same lane? */
function carAhead(npc: Npc, others: readonly Npc[], gap: number): Npc | null {
  const hx = Math.cos(npc.heading);
  const hy = Math.sin(npc.heading);
  for (const o of others) {
    if (o === npc || o.kind !== 'car') continue;
    const dx = o.x - npc.x;
    const dy = o.y - npc.y;
    const along = dx * hx + dy * hy;
    const across = Math.abs(-dx * hy + dy * hx);
    if (along > 0 && along < gap && across < 14) return o;
  }
  return null;
}

/** Traffic lights, as far as cars are concerned. */
export interface Signals {
  mustStop(fromCx: number, fromCy: number, toCx: number, toCy: number): boolean;
}

function updateCar(
  npc: Npc,
  world: World,
  player: Threat,
  dt: number,
  rng: Rng,
  cfg: NpcConfig,
  others: readonly Npc[],
  signals?: Signals,
): NpcEvent[] {
  const events: NpcEvent[] = [];
  const dist = Math.hypot(npc.x - player.x, npc.y - player.y);
  const fleeR = cfg.fleeRadius * 1.2;
  const calmR = cfg.calmRadius * 1.2;
  const threatened = npc.scare > 0 || (isMoving(player, cfg) && dist < (npc.fleeing ? calmR : fleeR));
  if (threatened && !npc.fleeing) {
    events.push({ type: 'startFlee', id: npc.id, kind: npc.kind, x: npc.x, y: npc.y });
  }
  npc.fleeing = threatened;
  npc.scare = Math.max(0, npc.scare - dt);
  npc.reverseCooldown = Math.max(0, npc.reverseCooldown - dt);

  // If the bulldozer is ahead, turn around instead of driving at it.
  if (npc.fleeing && npc.reverseCooldown === 0) {
    const ts = world.tileSize;
    const tx = (npc.to.cx + 0.5) * ts - (npc.from.cx + 0.5) * ts;
    const ty = (npc.to.cy + 0.5) * ts - (npc.from.cy + 0.5) * ts;
    const ahead = tx * (player.x - npc.x) + ty * (player.y - npc.y);
    if (ahead > 0 && isDrivable(world, npc.from.cx, npc.from.cy)) {
      const tmp = npc.from;
      npc.from = npc.to;
      npc.to = tmp;
      npc.reverseCooldown = 1.2;
    }
  }

  // Parked in a driveway or car park: wait, then back out (at once if the bulldozer comes close).
  if (npc.visit?.phase === 'wait') {
    npc.visit.wait -= dt;
    if (npc.visit.wait > 0 && !npc.fleeing) {
      npc.speed = 0;
      npc.holding = false;
      return events;
    }
    const d = DIRS[npc.visit.dir];
    npc.visit.phase = 'out';
    npc.from = npc.to;
    npc.to = { cx: npc.to.cx - d.cx, cy: npc.to.cy - d.cy };
  }

  // Queue behind the car in front. `timer` is how long this car has waited; after a while it
  // creeps on regardless (timer < 0 = ignoring the car ahead), so jams always clear.
  let blocked = false;
  const lead = npc.fleeing ? null : carAhead(npc, others, 36);
  const leadHolds = lead?.holding === true;
  if (leadHolds) {
    // The car ahead is waiting for the bulldozer: wait behind it, however long it takes.
    blocked = true;
    npc.timer = 0;
  } else if (npc.timer < 0) npc.timer = Math.min(0, npc.timer + dt);
  else if (lead) {
    blocked = true;
    npc.timer += dt;
    if (npc.timer > 2.5) npc.timer = -2;
  } else npc.timer = 0;

  const stopForPlayer =
    !npc.fleeing &&
    playerInWay(npc, player, Math.sign(npc.to.cx - npc.from.cx), Math.sign(npc.to.cy - npc.from.cy), cfg.carStopDistance);
  // Wait at a red light: only a car that is still at the start of its move into the junction.
  const fromX = (npc.from.cx + 0.5) * world.tileSize;
  const fromY = (npc.from.cy + 0.5) * world.tileSize;
  const atLine = Math.abs(npc.x - fromX) < 1 && Math.abs(npc.y - fromY) < 1;
  const redLight =
    !npc.fleeing && atLine && !!signals && signals.mustStop(npc.from.cx, npc.from.cy, npc.to.cx, npc.to.cy);
  npc.holding = stopForPlayer || redLight || (blocked && leadHolds);
  const speed = blocked || stopForPlayer || redLight ? 0 : npc.fleeing ? cfg.carFlee : cfg.carDrive;
  const ts = world.tileSize;
  const tx = (npc.to.cx + 0.5) * ts;
  const ty = (npc.to.cy + 0.5) * ts;
  const vx = tx - npc.x;
  const vy = ty - npc.y;
  const d = Math.hypot(vx, vy);
  const stepLen = speed * dt;
  if (d <= stepLen) {
    npc.x = tx;
    npc.y = ty;
    chooseNextCell(npc, world, player, rng, cfg);
    npc.speed = npc.from.cx === npc.to.cx && npc.from.cy === npc.to.cy ? 0 : speed;
  } else {
    npc.x += (vx / d) * stepLen;
    npc.y += (vy / d) * stepLen;
    npc.speed = speed;
  }
  const hx = npc.to.cx - npc.from.cx;
  const hy = npc.to.cy - npc.from.cy;
  if (hx !== 0 || hy !== 0) npc.heading = Math.atan2(hy, hx);
  return events;
}

export function updateNpc(
  npc: Npc,
  world: World,
  player: Threat,
  dt: number,
  rng: Rng,
  cfg: NpcConfig = DEFAULT_NPC_CONFIG,
  others: readonly Npc[] = [],
  signals?: Signals,
): NpcEvent[] {
  return npc.kind === 'person'
    ? updatePerson(npc, world, player, dt, rng, cfg)
    : updateCar(npc, world, player, dt, rng, cfg, others, signals);
}
