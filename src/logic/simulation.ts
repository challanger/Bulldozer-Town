import { BuildingTracker } from './buildings';
import type { Bounds } from './buildings';
import {
  DEFAULT_BULLDOZER,
  createBulldozer,
  resistingKind,
  stepBulldozer,
} from './bulldozer';
import type { BulldozerConfig, BulldozerState } from './bulldozer';
import { DEFAULT_DAMAGE, randomizeDamage } from './damage';
import type { DamageConfig } from './damage';
import { findGuideTarget } from './guide';
import { Demolisher } from './demolition';
import { DEFAULT_NPC_CONFIG, createCar, createPerson, updateNpc } from './npc';
import type { Npc, NpcConfig, NpcKind } from './npc';
import { TrafficSignals } from './traffic';
import { ChaseField, DEFAULT_POLICE_CONFIG, pickSpawns, updatePolice } from './police';
import type { Police, PoliceConfig } from './police';
import { mulberry32 } from './rng';
import type { Rng } from './rng';
import type { MapData } from './tiled';
import { TownProgress } from './towns';
import type { TileChange, TileKind, Vec2 } from './types';
import type { World } from './world';

/** The wanted level never goes above this. */
export const MAX_STARS = 3;

export interface SimConfig {
  bulldozer: BulldozerConfig;
  npc: NpcConfig;
  police: PoliceConfig;
  /** How close the bulldozer must be to run over a person (cars: +6) in px. */
  npcHitRadius: number;
  /** Pick which buildings are derelict at random when a game starts (the starter town is never touched). */
  randomDamage: boolean;
  damage: DamageConfig;
  /** Seed for everything random in a game (damage, people). Use a different one each play. */
  seed: number;
  /** Every n-th car is a police car on patrol (0 = none). */
  patrolEvery: number;
  /** How far past the crew's work site (px) the bulldozer counts as running into them. */
  crewHitMargin: number;
  /** Radius (px) in which the horn scares people and cars. */
  hornRadius: number;
  /** Seconds before bulldozed grass turns green again. */
  regrowDelay: number;
  /** A star wears off this many seconds after the last one was earned, then another every so often. */
  starDecay: number;
  /** Seconds after a building is flattened before the repair crew arrives. */
  rebuildDelay: number;
  /** Seconds the crew spends rebuilding. */
  rebuildTime: number;
  /** The crew will not start or finish while the bulldozer is this close (px) to the building's edge. */
  rebuildClearance: number;
}

export const DEFAULT_SIM_CONFIG: SimConfig = {
  bulldozer: DEFAULT_BULLDOZER,
  npc: DEFAULT_NPC_CONFIG,
  police: DEFAULT_POLICE_CONFIG,
  npcHitRadius: 16,
  randomDamage: true,
  damage: DEFAULT_DAMAGE,
  seed: 12345,
  patrolEvery: 6,
  crewHitMargin: 12,
  hornRadius: 220,
  regrowDelay: 2,
  starDecay: 120,
  rebuildDelay: 4,
  rebuildTime: 6,
  rebuildClearance: 40,
};

/** Things the view needs to react to (tile updates, sounds, particles, messages). */
export type SimEvent =
  | { type: 'tiles'; changes: TileChange[] }
  | { type: 'demolish'; kind: TileKind; cx: number; cy: number; x: number; y: number }
  | { type: 'buildingDestroyed'; id: number; town: number; x: number; y: number }
  | { type: 'buildingDamaged'; id: number; town: number; x: number; y: number }
  | { type: 'crewArrive'; id: number; town: number; x: number; y: number; duration: number; bounds: Bounds }
  | { type: 'buildingRebuilt'; id: number; town: number; x: number; y: number }
  | { type: 'townCleared'; town: number; name: string }
  | { type: 'townUnlocked'; town: number; name: string }
  | { type: 'enterTown'; town: number; name: string }
  | { type: 'gateBlocked'; town: number; name: string; needs: string }
  | { type: 'bump'; speed: number }
  | { type: 'npcFlee'; id: number; kind: NpcKind; x: number; y: number }
  | { type: 'honk' }
  | { type: 'starEarned'; stars: number; x: number; y: number }
  | { type: 'crewHit'; id: number; x: number; y: number }
  | { type: 'npcHit'; id: number; kind: 'person' | 'car'; x: number; y: number }
  | { type: 'policeArrive'; count: number; stars: number }
  | { type: 'starLost'; stars: number }
  | { type: 'policeLeave' }
  | { type: 'gameOver'; reason: 'police' }
  | { type: 'victory' };

export type GameState = 'playing' | 'won' | 'lost';

/**
 * The whole game, with no rendering: the world grid, the bulldozer, the
 * demolition rules, building/town progress, the wanted level, and the wandering people
 * and cars. Phaser just calls `update()` every frame and draws the result.
 */
export class Simulation {
  readonly world: World;
  readonly bulldozer: BulldozerState;
  readonly npcs: Npc[] = [];
  readonly demolisher: Demolisher;
  readonly buildings: BuildingTracker;
  readonly towns: TownProgress;
  /** Broken buildings demolished (whole buildings, not squares). */
  buildingsDestroyed = 0;
  /** Healthy buildings that were damaged (each counted once). */
  buildingsDamaged = 0;
  /** Buildings the repair crew has rebuilt. */
  buildingsRebuilt = 0;
  /** 'lost' once the police catch the bulldozer, 'won' when every broken building has been demolished. */
  state: GameState = 'playing';
  /** Why the game was lost. */
  lostReason: 'police' | null = null;
  /** Wanted level: one star for every square of a healthy building flattened. */
  stars = 0;
  /** Seconds since a star was last earned (or last wore off). */
  private starTimer = 0;
  /** Police cars chasing the bulldozer (they come once there are enough stars). */
  readonly police: Police[] = [];
  /** Broken buildings still standing (any square left). */
  brokenRemaining = 0;
  /** Broken buildings at the start. */
  readonly brokenTotal: number;
  /** Structure currently being pushed through (drives engine load / grinding sounds). */
  pushing: TileKind | null = null;
  /** Speed multiplier applied last frame. */
  slow = 1;
  time = 0;
  /** Index of the town the bulldozer is in, or -1. */
  currentTown = -1;
  /**
   * The "go here next" arrow: set when a town is unlocked, it points at the bridge on the road
   * into that town and goes away once the bulldozer enters the town.
   */
  guide: { town: number; name: string; x: number; y: number } | null = null;
  /** Tile changes the view must apply once at startup (gates of towns that begin unlocked). */
  readonly startupChanges: TileChange[] = [];

  private readonly rng: Rng;
  /** Traffic lights at every intersection. */
  readonly signals: TrafficSignals;
  private readonly chase: ChaseField;
  private chaseTimer = 0;
  private chaseCell = -1;
  private nextPoliceId = 1;
  private policeSent = 0;

  constructor(
    map: MapData,
    readonly config: SimConfig = DEFAULT_SIM_CONFIG,
  ) {
    this.rng = mulberry32(config.seed);
    this.world = map.world;
    this.chase = new ChaseField(map.world);
    this.signals = new TrafficSignals(map.world);
    this.demolisher = new Demolisher(this.world);
    this.buildings = new BuildingTracker(this.world);
    if (config.randomDamage) {
      this.startupChanges.push(...randomizeDamage(this.world, this.buildings.buildings, map.towns ?? [], this.rng, config.damage));
    }
    this.brokenTotal = this.brokenRemaining = this.buildings.buildings.filter((b) => b.broken).length;
    this.towns = new TownProgress(map.towns ?? [], this.buildings.buildings, this.world.tileSize);
    // A town that starts unlocked (e.g. the one before it has no buildings) has no barricades.
    for (const t of this.towns.towns) {
      if (t.unlocked) this.startupChanges.push(...this.world.clearStructures('gate', t.def));
    }

    const ts = this.world.tileSize;
    const start =
      map.spawns.player ??
      (() => {
        const c = this.world.findOpenCell();
        return { x: (c.cx + 0.5) * ts, y: (c.cy + 0.5) * ts };
      })();
    this.bulldozer = createBulldozer(start.x, start.y);
    this.currentTown = this.towns.indexAt(this.world.cellOf(start.x), this.world.cellOf(start.y));

    let id = 1;
    for (const p of map.spawns.people) this.npcs.push(createPerson(id++, p.x, p.y, this.rng));
    let carNo = 0;
    for (const p of map.spawns.cars) {
      const car = createCar(id++, this.world, this.world.cellOf(p.x), this.world.cellOf(p.y), this.rng);
      if (this.config.patrolEvery > 0 && carNo++ % this.config.patrolEvery === 0) {
        car.police = true;
        car.variant = 0;
      }
      this.npcs.push(car);
    }
  }

  get position(): Vec2 {
    return { x: this.bulldozer.x, y: this.bulldozer.y };
  }

  /** Advance one frame. `drive` is the desired direction, magnitude 0..1. */
  update(dt: number, drive: Vec2): SimEvent[] {
    if (this.state !== 'playing') return []; // the game is over: everything freezes
    dt = Math.min(dt, 0.05);
    this.time += dt;
    const events: SimEvent[] = [];
    const changes: TileChange[] = [];
    const b = this.bulldozer;
    const ts = this.world.tileSize;

    const step = stepBulldozer(this.world, b, drive, dt, this.config.bulldozer);
    this.slow = step.slow;
    if (step.hit && step.impactSpeed > 40) events.push({ type: 'bump', speed: step.impactSpeed });
    if (step.hit) {
      const gate = step.cells.find((c) => this.world.kindAt(c.cx, c.cy) === 'gate');
      const town = gate ? this.towns.townAt(gate.cx, gate.cy) : null;
      if (town && !town.unlocked) {
        const prev = this.towns.towns[town.index - 1];
        events.push({ type: 'gateBlocked', town: town.index, name: town.def.name, needs: prev?.def.name ?? '' });
      }
    }

    // Wherever the bulldozer goes, the grass turns to dirt.
    const cx = this.world.cellOf(b.x);
    const cy = this.world.cellOf(b.y);
    const dirt = this.world.paintDirt(cx, cy, this.time);
    if (dirt) changes.push(dirt);
    changes.push(...this.world.regrow(this.time, this.config.regrowDelay));

    // Push through whatever the body/blade is touching.
    const { demolished } = this.demolisher.update(step.cells, dt, this.time);
    this.pushing = resistingKind(this.world, step.cells);
    for (const d of demolished) {
      changes.push(...d.changes);
      events.push({
        type: 'demolish',
        kind: d.kind,
        cx: d.cx,
        cy: d.cy,
        x: (d.cx + 0.5) * ts,
        y: (d.cy + 0.5) * ts,
      });
      if (d.kind !== 'building') continue; // walls and trees fall, but only buildings count

      const hit = this.buildings.buildingAt(d.cx, d.cy);
      if (hit && !hit.broken) this.starTimer = 0; // still causing trouble
      if (hit && !hit.broken && this.stars < MAX_STARS) {
        // Every square of a good building you flatten adds a star to your wanted level.
        this.stars++;
        events.push({ type: 'starEarned', stars: this.stars, x: (d.cx + 0.5) * ts, y: (d.cy + 0.5) * ts });
      }
      if (hit && this.buildings.markDamaged(hit)) {
        this.buildingsDamaged++; // counted once per building
        events.push({
          type: 'buildingDamaged',
          id: hit.id,
          town: hit.town,
          x: (d.cx + 0.5) * ts,
          y: (d.cy + 0.5) * ts,
        });
      }

      const building = this.buildings.squareDemolished(d.cx, d.cy);
      if (!building) continue;
      building.destroyedAt = this.time;
      building.repair = 'waiting'; // a repair crew will come back for every flattened building
      if (!building.broken) continue; // flattening a healthy building earns nothing

      this.buildingsDestroyed++;
      this.brokenRemaining--;
      events.push({
        type: 'buildingDestroyed',
        id: building.id,
        town: building.town,
        x: building.x,
        y: building.y,
      });
      const result = this.towns.buildingDestroyed(building);
      if (result.cleared && result.town) {
        events.push({ type: 'townCleared', town: result.town.index, name: result.town.def.name });
      }
      for (const t of result.unlocked) {
        const target = findGuideTarget(this.world, t.def, this.towns.towns[t.index - 1]?.def);
        if (target) this.guide = { town: t.index, name: t.def.name, ...target };
        changes.push(...this.world.clearStructures('gate', t.def));
        events.push({ type: 'townUnlocked', town: t.index, name: t.def.name });
      }
    }

    // The repair crew: arrives some time after a building was flattened, then rebuilds it.
    for (const bd of this.buildings.buildings) {
      if (bd.repair === null || bd.destroyedAt === null) continue;
      // Driving into a crew at work scatters them (they vanish, the building stays flattened)
      // and the police are after you at once.
      const m = this.config.crewHitMargin;
      if (
        bd.repair === 'building' &&
        b.x > bd.bounds.x0 - m && b.x < bd.bounds.x1 + m &&
        b.y > bd.bounds.y0 - m && b.y < bd.bounds.y1 + m
      ) {
        bd.repair = null;
        events.push({ type: 'crewHit', id: bd.id, x: bd.x, y: bd.y });
        this.starTimer = 0;
        if (this.stars < MAX_STARS) {
          this.stars = MAX_STARS;
          events.push({ type: 'starEarned', stars: this.stars, x: b.x, y: b.y });
        }
        continue;
      }
      const arrive = bd.destroyedAt + this.config.rebuildDelay;
      // Never rebuild on top of the bulldozer: the crew waits until it has moved away.
      const blocked = Math.hypot(bd.x - b.x, bd.y - b.y) < bd.radius + this.config.rebuildClearance;
      if (blocked) continue;
      if (bd.repair === 'waiting' && this.time >= arrive) {
        bd.repair = 'building';
        events.push({
          type: 'crewArrive',
          id: bd.id,
          town: bd.town,
          x: bd.x,
          y: bd.y,
          duration: this.config.rebuildTime,
          bounds: bd.bounds,
        });
      } else if (bd.repair === 'building' && this.time >= arrive + this.config.rebuildTime) {
        changes.push(...this.buildings.rebuild(bd));
        this.buildingsRebuilt++;
        events.push({ type: 'buildingRebuilt', id: bd.id, town: bd.town, x: bd.x, y: bd.y });
      }
    }
    if (changes.length > 0) events.unshift({ type: 'tiles', changes });

    // The game is won when no broken building is left standing (it is lost when the police catch you).
    if (this.brokenTotal > 0 && this.brokenRemaining === 0) {
      this.state = 'won';
      events.push({ type: 'victory' });
      return events;
    }

    const here = this.towns.indexAt(cx, cy);
    if (here !== this.currentTown) {
      this.currentTown = here;
      if (this.guide && here === this.guide.town) this.guide = null; // arrived: the arrow has done its job
      if (here >= 0) events.push({ type: 'enterTown', town: here, name: this.towns.towns[here].def.name });
    }

    this.signals.update(dt);
    this.decayStars(dt, events);
    this.updatePolice(dt, events);
    if (this.state !== 'playing') return events;

    // People and cars only run from a bulldozer that is moving.
    // Patrol cars never run away (speed 0 = "not moving") but still stop short of the bulldozer.
    const PATROL_VIEW = { x: b.x, y: b.y, speed: 0 };
    const threat = { x: b.x, y: b.y, speed: b.speed };
    for (const npc of this.npcs) {
      if (npc.police) npc.scare = 0; // police do not run from anybody
      for (const e of updateNpc(npc, this.world, npc.police ? PATROL_VIEW : threat, dt, this.rng, this.config.npc, this.npcs, this.signals)) {
        events.push({ type: 'npcFlee', id: e.id, kind: e.kind, x: e.x, y: e.y });
      }
    }
    // Running into a person or car removes them and earns a star.
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const n = this.npcs[i];
      const reach = n.kind === 'car' ? this.config.npcHitRadius + 6 : this.config.npcHitRadius;
      if (Math.hypot(n.x - b.x, n.y - b.y) < reach) {
        this.npcs.splice(i, 1);
        events.push({ type: 'npcHit', id: n.id, kind: n.kind, x: n.x, y: n.y });
        this.starTimer = 0;
        if (this.stars < MAX_STARS) {
          this.stars++;
          events.push({ type: 'starEarned', stars: this.stars, x: n.x, y: n.y });
        }
      }
    }
    return events;
  }

  /** Test helper: as if a star had just been earned. */
  addStarForTest(): void {
    this.starTimer = 0;
    if (this.stars < MAX_STARS) this.stars++;
  }

  /** Stars wear off one at a time; below the police threshold the chase is called off. */
  private decayStars(dt: number, events: SimEvent[]): void {
    if (this.stars === 0) {
      this.starTimer = 0;
      return;
    }
    this.starTimer += dt;
    if (this.starTimer < this.config.starDecay) return;
    this.starTimer = 0;
    this.stars--;
    events.push({ type: 'starLost', stars: this.stars });
    if (this.stars < this.config.police.starsForPolice && (this.police.length > 0 || this.policeSent > 0)) {
      this.police.length = 0;
      this.policeSent = 0;
      events.push({ type: 'policeLeave' });
    }
  }

  /** Police cars wanted for the current number of stars. */
  get policeWanted(): number {
    const c = this.config.police;
    return this.stars < c.starsForPolice ? 0 : c.firstWave + c.perExtraStar * (this.stars - c.starsForPolice);
  }

  /**
   * Sends `count` police cars from all round the bulldozer (called when the stars go up; also
   * handy for tests). They start off screen, spread over the compass.
   */
  spawnPolice(count: number): void {
    const b = this.bulldozer;
    this.chase.compute(this.world.cellOf(b.x), this.world.cellOf(b.y));
    const spots = pickSpawns(this.world, this.chase, { x: b.x, y: b.y }, count, this.config.police, this.rng, this.police.length % 8);
    for (const p of spots) {
      this.police.push({ id: this.nextPoliceId++, x: p.x, y: p.y, heading: Math.atan2(b.y - p.y, b.x - p.x), speed: 0 });
    }
  }

  private updatePolice(dt: number, events: SimEvent[]): void {
    const b = this.bulldozer;
    const wanted = this.policeWanted;
    if (wanted > this.policeSent) {
      // Patrol cars join the chase where they are; more come in from every direction to make up the wave.
      let joined = 0;
      for (let i = this.npcs.length - 1; i >= 0; i--) {
        const n = this.npcs[i];
        if (!n.police) continue;
        this.npcs.splice(i, 1);
        this.police.push({ id: this.nextPoliceId++, x: n.x, y: n.y, heading: n.heading, speed: 0 });
        joined++;
      }
      this.spawnPolice(Math.max(0, wanted - this.policeSent - joined));
      this.policeSent = wanted;
      events.push({ type: 'policeArrive', count: this.police.length, stars: this.stars });
    }
    if (this.police.length === 0) return;

    // Keep the "way to the bulldozer" map fresh.
    this.chaseTimer -= dt;
    const cell = this.world.index(this.world.cellOf(b.x), this.world.cellOf(b.y));
    if (this.chaseTimer <= 0 || cell !== this.chaseCell) {
      this.chase.compute(this.world.cellOf(b.x), this.world.cellOf(b.y));
      this.chaseCell = cell;
      this.chaseTimer = 0.25;
    }
    for (const car of this.police) {
      updatePolice(car, this.world, this.chase, { x: b.x, y: b.y }, dt, this.police, this.config.police);
      if (Math.hypot(car.x - b.x, car.y - b.y) < this.config.police.catchDistance) {
        this.state = 'lost';
        this.lostReason = 'police';
        events.push({ type: 'gameOver', reason: 'police' });
        return;
      }
    }
  }

  /** Beep the horn: everyone nearby panics for a moment. */
  honk(): SimEvent[] {
    const { x, y } = this.position;
    for (const npc of this.npcs) {
      if (Math.hypot(npc.x - x, npc.y - y) <= this.config.hornRadius) {
        npc.scare = this.config.npc.scareTime;
      }
    }
    return [{ type: 'honk' }];
  }
}
