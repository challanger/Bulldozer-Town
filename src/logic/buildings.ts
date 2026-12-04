import { BROKEN_COLOR, LOCAL, NEIGHBOR, PIECES_PER_COLOR, healthyGid } from './tileset';
import type { TileChange } from './types';
import type { World } from './world';

/** A building's footprint in pixels. */
export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** One whole building: a group of building squares that belong together. */
export interface Building {
  id: number;
  /** Cell indices (world.index) of every square of the building. */
  cells: number[];
  /** Squares still standing. */
  remaining: number;
  destroyed: boolean;
  /** Centre of the building in pixels. */
  x: number;
  y: number;
  /** Footprint in pixels (top-left and bottom-right corners). */
  bounds: Bounds;
  /** Distance (px) from the centre to its farthest corner. */
  radius: number;
  /** Index of the town it stands in (set by TownProgress), or -1 for none. */
  town: number;
  /** A derelict building: demolishing it earns coins and counts toward clearing the town. */
  broken: boolean;
  /** A healthy building that has already been hit (so the penalty is charged once). */
  damaged: boolean;
  /** Tile gid of every square (parallel to `cells`) as first placed. */
  gids: number[];
  /** Simulation time at which it was fully demolished (null while standing). */
  destroyedAt: number | null;
  /** Repair crew progress: null = not scheduled, 'waiting' or 'building'. */
  repair: null | 'waiting' | 'building';
}

const SIDES = [
  { dx: 1, dy: 0, from: NEIGHBOR.E, to: NEIGHBOR.W },
  { dx: -1, dy: 0, from: NEIGHBOR.W, to: NEIGHBOR.E },
  { dx: 0, dy: 1, from: NEIGHBOR.S, to: NEIGHBOR.N },
  { dx: 0, dy: -1, from: NEIGHBOR.N, to: NEIGHBOR.S },
];

/**
 * Finds every building in the world. Neighbouring building squares belong to
 * the same building unless one of them has an `edges` side facing the other, so
 * two buildings standing side by side stay separate buildings.
 */
export function findBuildings(world: World): Building[] {
  const isBuilding = (cx: number, cy: number) => world.canDemolish(cx, cy) && world.kindAt(cx, cy) === 'building';
  const edgesOf = (cx: number, cy: number) => world.propsAt(cx, cy).edges;
  const seen = new Uint8Array(world.width * world.height);
  const buildings: Building[] = [];

  for (let y = 0; y < world.height; y++) {
    for (let x = 0; x < world.width; x++) {
      if (seen[world.index(x, y)] || !isBuilding(x, y)) continue;
      const cells: number[] = [];
      const stack: Array<[number, number]> = [[x, y]];
      seen[world.index(x, y)] = 1;
      let sx = 0;
      let sy = 0;
      while (stack.length > 0) {
        const [cx, cy] = stack.pop()!;
        cells.push(world.index(cx, cy));
        sx += cx;
        sy += cy;
        for (const s of SIDES) {
          const nx = cx + s.dx;
          const ny = cy + s.dy;
          if (!world.inBounds(nx, ny) || seen[world.index(nx, ny)] || !isBuilding(nx, ny)) continue;
          if (edgesOf(cx, cy) & s.from || edgesOf(nx, ny) & s.to) continue;
          seen[world.index(nx, ny)] = 1;
          stack.push([nx, ny]);
        }
      }
      buildings.push({
        id: buildings.length + 1,
        cells,
        remaining: cells.length,
        destroyed: false,
        x: (sx / cells.length + 0.5) * world.tileSize,
        y: (sy / cells.length + 0.5) * world.tileSize,
        bounds: {
          x0: Math.min(...cells.map((c) => c % world.width)) * world.tileSize,
          y0: Math.min(...cells.map((c) => Math.floor(c / world.width))) * world.tileSize,
          x1: (Math.max(...cells.map((c) => c % world.width)) + 1) * world.tileSize,
          y1: (Math.max(...cells.map((c) => Math.floor(c / world.width))) + 1) * world.tileSize,
        },
        radius: Math.hypot(Math.max(...cells.map((c) => Math.abs(((c % world.width) + 0.5) * world.tileSize - (sx / cells.length + 0.5) * world.tileSize))) + world.tileSize / 2, Math.max(...cells.map((c) => Math.abs((Math.floor(c / world.width) + 0.5) * world.tileSize - (sy / cells.length + 0.5) * world.tileSize))) + world.tileSize / 2),
        town: -1,
        broken: cells.some((c) => world.defs.get(world.structures[c]).broken === true),
        damaged: false,
        gids: cells.map((c) => world.structures[c]),
        destroyedAt: null,
        repair: null,
      });
    }
  }
  return buildings;
}

/** Knows which building each square belongs to, and when a whole building has fallen. */
export class BuildingTracker {
  readonly buildings: Building[];
  private readonly byCell = new Map<number, Building>();

  constructor(private readonly world: World) {
    this.buildings = findBuildings(world);
    for (const b of this.buildings) for (const c of b.cells) this.byCell.set(c, b);
  }

  buildingAt(cx: number, cy: number): Building | undefined {
    return this.byCell.get(this.world.index(cx, cy));
  }

  /**
   * Call when a building square has been demolished. Returns the building only
   * if that was its last standing square (the building is now destroyed).
   */
  squareDemolished(cx: number, cy: number): Building | null {
    const key = this.world.index(cx, cy);
    const b = this.byCell.get(key);
    if (!b || b.destroyed) return null;
    this.byCell.delete(key);
    b.remaining--;
    if (b.remaining > 0) return null;
    b.destroyed = true;
    return b;
  }

  /** Marks a healthy building as hit. True only the first time. */
  markDamaged(b: Building): boolean {
    if (b.broken || b.damaged || b.destroyed) return false;
    b.damaged = true;
    return true;
  }

  /**
   * Puts the building back (always in a healthy colour) and returns the tile
   * changes. It can be demolished again afterwards, but it is no longer broken.
   */
  rebuild(b: Building): TileChange[] {
    const changes: TileChange[] = [];
    b.cells.forEach((cell, i) => {
      const cx = cell % this.world.width;
      const cy = Math.floor(cell / this.world.width);
      // A ruin that was a real building keeps its kind (school, church...); a map-made ruin gets a house colour.
      const isRuinArt = Math.floor((b.gids[i] - 1 - LOCAL.BUILDING_BASE) / PIECES_PER_COLOR) === BROKEN_COLOR;
      const gid = b.broken && isRuinArt ? healthyGid(b.gids[i], b.id) : b.gids[i];
      b.gids[i] = gid;
      changes.push(this.world.setStructure(cx, cy, gid));
      this.byCell.set(cell, b);
    });
    b.remaining = b.cells.length;
    b.destroyed = false;
    b.destroyedAt = null;
    b.broken = false;
    b.damaged = false;
    b.repair = null;
    return changes;
  }
}
