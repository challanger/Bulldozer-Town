import type { Building } from './buildings';
import { randInt } from './rng';
import type { Rng } from './rng';
import { BROKEN_COLOR, LOCAL, PIECES_PER_COLOR, buildingLocal } from './tileset';
import type { TileChange, TownDef } from './types';
import type { World } from './world';

/** How much of each big town falls into disrepair at the start of a game. */
export interface DamageConfig {
  /** Share of a town's buildings that are derelict: a random value between these two. */
  minShare: number;
  maxShare: number;
  /** Never fewer than this many per town. */
  minBroken: number;
}

export const DEFAULT_DAMAGE: DamageConfig = { minShare: 0.35, maxShare: 0.45, minBroken: 8 };

/**
 * Turns a building into a ruin. The tile art changes, but the building keeps the gids it was
 * built with so that the repair crew puts the same kind of building back.
 */
export function breakBuilding(world: World, b: Building): TileChange[] {
  b.broken = true;
  return b.cells.map((cell, i) => {
    const piece = (b.gids[i] - 1 - LOCAL.BUILDING_BASE) % PIECES_PER_COLOR;
    return world.setStructure(cell % world.width, Math.floor(cell / world.width), buildingLocal(BROKEN_COLOR, piece) + 1);
  });
}

/**
 * Picks which buildings are derelict this time. Every town except the first (the starter town,
 * which is always the same) gets a random 35-45% of its buildings broken - on top of any the map
 * already had broken. Returns the tile changes so the view can show them.
 */
export function randomizeDamage(
  world: World,
  buildings: Building[],
  towns: TownDef[],
  rng: Rng,
  cfg: DamageConfig = DEFAULT_DAMAGE,
): TileChange[] {
  const changes: TileChange[] = [];
  const sorted = [...towns].sort((a, b) => a.order - b.order).slice(1);
  for (const t of sorted) {
    const inTown = buildings.filter((b) => {
      const cx = Math.floor(b.x / world.tileSize);
      const cy = Math.floor(b.y / world.tileSize);
      return cx >= t.x0 && cx <= t.x1 && cy >= t.y0 && cy <= t.y1;
    });
    const share = cfg.minShare + rng() * (cfg.maxShare - cfg.minShare);
    const target = Math.min(inTown.length, Math.max(cfg.minBroken, Math.round(inTown.length * share)));
    const healthy = inTown.filter((b) => !b.broken);
    for (let i = healthy.length - 1; i > 0; i--) {
      const j = randInt(rng, 0, i);
      [healthy[i], healthy[j]] = [healthy[j], healthy[i]];
    }
    const need = target - (inTown.length - healthy.length);
    for (const b of healthy.slice(0, Math.max(0, need))) changes.push(...breakBuilding(world, b));
  }
  return changes;
}
