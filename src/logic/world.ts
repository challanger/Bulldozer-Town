import { hash2 } from './rng';
import { LOCAL, NEIGHBOR, buildTileProps } from './tileset';
import type { CellPos, TileChange, TileKind, TileProps } from './types';

/** Lookup of gameplay properties by Tiled gid. */
export class TileDefs {
  static readonly UNKNOWN: TileProps = {
    kind: 'grass',
    solid: false,
    demolishable: false,
    slow: 1,
    toughness: 0,
    edges: 0,
  };

  private readonly byGid = new Map<number, TileProps>();
  readonly dirtGids: number[] = [];

  set(gid: number, props: TileProps): void {
    this.byGid.set(gid, props);
    if (props.kind === 'dirt' && !this.dirtGids.includes(gid)) this.dirtGids.push(gid);
  }

  get(gid: number): TileProps {
    return this.byGid.get(gid) ?? TileDefs.UNKNOWN;
  }
}

/** Definitions matching the generated tileset (firstgid = 1). */
export function defaultTileDefs(): TileDefs {
  const defs = new TileDefs();
  for (const { id, props } of buildTileProps()) defs.set(id + 1, props);
  return defs;
}

/** Everything outside the map behaves like rock. */
export const ROCK_PROPS: TileProps = {
  kind: 'rock',
  solid: true,
  demolishable: false,
  slow: 0,
  toughness: 0,
  edges: 0,
};

const CONVERTIBLE: ReadonlySet<TileKind> = new Set<TileKind>(['grass', 'field']);

export interface DemolishOutcome {
  kind: TileKind;
  changes: TileChange[];
}

/**
 * The tile grid: a ground layer (grass, dirt, water...) with a structures layer
 * on top (buildings, roads, walls, trees, rocks). All rules about what blocks,
 * slows, or can be demolished live here, independent of any rendering.
 */
export class World {
  private convertibleTotal = 0;
  private dirtied = 0;
  /** Cells whose grass is currently dirt: cell index -> {time it was last disturbed, original gid}. */
  private readonly dirtCells = new Map<number, { since: number; original: number }>();

  constructor(
    readonly width: number,
    readonly height: number,
    readonly tileSize: number,
    readonly ground: Uint16Array,
    readonly structures: Uint16Array,
    readonly defs: TileDefs,
  ) {
    if (ground.length !== width * height || structures.length !== width * height) {
      throw new Error('Layer size does not match map size');
    }
    if (defs.dirtGids.length === 0) {
      throw new Error('The tileset needs at least one tile with kind "dirt"');
    }
    for (let cy = 0; cy < height; cy++) {
      for (let cx = 0; cx < width; cx++) {
        if (CONVERTIBLE.has(this.defs.get(this.groundAt(cx, cy)).kind) && !this.propsAt(cx, cy).solid) {
          this.convertibleTotal++;
        }
      }
    }
  }

  inBounds(cx: number, cy: number): boolean {
    return cx >= 0 && cy >= 0 && cx < this.width && cy < this.height;
  }

  index(cx: number, cy: number): number {
    return cy * this.width + cx;
  }

  cellOf(px: number): number {
    return Math.floor(px / this.tileSize);
  }

  groundAt(cx: number, cy: number): number {
    return this.inBounds(cx, cy) ? this.ground[this.index(cx, cy)] : 0;
  }

  structureAt(cx: number, cy: number): number {
    return this.inBounds(cx, cy) ? this.structures[this.index(cx, cy)] : 0;
  }

  /** Effective properties of a cell: a structure overrides the ground below it. */
  propsAt(cx: number, cy: number): TileProps {
    if (!this.inBounds(cx, cy)) return ROCK_PROPS;
    const s = this.structures[this.index(cx, cy)];
    if (s !== 0) return this.defs.get(s);
    return this.defs.get(this.ground[this.index(cx, cy)]);
  }

  kindAt(cx: number, cy: number): TileKind {
    return this.propsAt(cx, cy).kind;
  }

  /** Kind of the ground layer only, ignoring any structure on top. */
  groundKindAt(cx: number, cy: number): TileKind {
    return this.inBounds(cx, cy) ? this.defs.get(this.groundAt(cx, cy)).kind : 'rock';
  }

  isSolid(cx: number, cy: number): boolean {
    return this.propsAt(cx, cy).solid;
  }

  slowAt(cx: number, cy: number): number {
    return this.propsAt(cx, cy).slow;
  }

  canDemolish(cx: number, cy: number): boolean {
    const s = this.structureAt(cx, cy);
    return s !== 0 && this.defs.get(s).demolishable;
  }

  /** Dirt tile used for a cell (stable per cell so the trail does not flicker). */
  dirtGidFor(cx: number, cy: number): number {
    const list = this.defs.dirtGids;
    return list[Math.floor(hash2(cx, cy, 99) * list.length)];
  }

  /**
   * Demolishes only this one cell of whatever structure stands here (a
   * multi-tile building loses just this square). Leaves disturbed earth.
   */
  demolish(cx: number, cy: number, now = 0): DemolishOutcome | null {
    if (!this.canDemolish(cx, cy)) return null;
    const i = this.index(cx, cy);
    const kind = this.defs.get(this.structures[i]).kind;
    this.structures[i] = 0;
    const changes: TileChange[] = [{ cx, cy, layer: 'structures', gid: 0 }];
    const dirt = this.convertGround(cx, cy, now);
    if (dirt) changes.push(dirt);
    return { kind, changes };
  }

  /**
   * Removes every structure of `kind` inside a rectangle of cells (inclusive).
   * Used to open the barricades around a town once it is unlocked.
   */
  clearStructures(kind: TileKind, r: { x0: number; y0: number; x1: number; y1: number }): TileChange[] {
    const changes: TileChange[] = [];
    // A padlocked gate stands where a road passes through: opening it puts the road back.
    const padlock = LOCAL.GATE[1] + 1;
    const roadish = (cx: number, cy: number) => {
      const s = this.structureAt(cx, cy);
      return s === padlock || (s !== 0 && ['road', 'bridge'].includes(this.defs.get(s).kind));
    };
    const roadGid = new Map<number, number>();
    if (kind === 'gate') {
      for (let cy = r.y0; cy <= r.y1; cy++) {
        for (let cx = r.x0; cx <= r.x1; cx++) {
          if (this.structureAt(cx, cy) !== padlock) continue;
          const mask =
            (roadish(cx, cy - 1) ? NEIGHBOR.N : 0) |
            (roadish(cx + 1, cy) ? NEIGHBOR.E : 0) |
            (roadish(cx, cy + 1) ? NEIGHBOR.S : 0) |
            (roadish(cx - 1, cy) ? NEIGHBOR.W : 0);
          roadGid.set(this.index(cx, cy), LOCAL.ROAD_BASE + mask + 1);
        }
      }
    }
    for (let cy = r.y0; cy <= r.y1; cy++) {
      for (let cx = r.x0; cx <= r.x1; cx++) {
        if (!this.inBounds(cx, cy)) continue;
        const i = this.index(cx, cy);
        const s = this.structures[i];
        if (s === 0 || this.defs.get(s).kind !== kind) continue;
        const wasSolid = this.defs.get(s).solid;
        const road = roadGid.get(i);
        if (road !== undefined) {
          this.structures[i] = road;
          changes.push({ cx, cy, layer: 'structures', gid: road });
          continue;
        }
        this.structures[i] = 0;
        changes.push({ cx, cy, layer: 'structures', gid: 0 });
        // Newly reachable grass counts toward the dirt progress.
        if (wasSolid && CONVERTIBLE.has(this.defs.get(this.ground[i]).kind) && !this.propsAt(cx, cy).solid) {
          this.convertibleTotal++;
        }
      }
    }
    return changes;
  }

  /**
   * Turns grass/field under the bulldozer into dirt (it grows back later, see `regrow`).
   * Driving over dirt again restarts its regrowth timer. Returns the change, if any.
   */
  paintDirt(cx: number, cy: number, now = 0): TileChange | null {
    if (!this.inBounds(cx, cy)) return null;
    if (this.structures[this.index(cx, cy)] !== 0) return null;
    return this.convertGround(cx, cy, now);
  }

  private convertGround(cx: number, cy: number, now: number): TileChange | null {
    const i = this.index(cx, cy);
    const known = this.dirtCells.get(i);
    if (known) {
      known.since = now;
      return null;
    }
    if (!CONVERTIBLE.has(this.defs.get(this.ground[i]).kind)) return null;
    const gid = this.dirtGidFor(cx, cy);
    this.dirtCells.set(i, { since: now, original: this.ground[i] });
    this.ground[i] = gid;
    this.dirtied++;
    return { cx, cy, layer: 'ground', gid };
  }

  /** Turns dirt that has been left alone for `delay` seconds back into its original grass. */
  regrow(now: number, delay: number): TileChange[] {
    const changes: TileChange[] = [];
    for (const [i, d] of this.dirtCells) {
      if (now - d.since < delay) continue;
      this.dirtCells.delete(i);
      this.ground[i] = d.original;
      this.dirtied--;
      changes.push({ cx: i % this.width, cy: Math.floor(i / this.width), layer: 'ground', gid: d.original });
    }
    return changes;
  }

  /** Puts a structure tile on a cell (used when the repair crew rebuilds a building). */
  setStructure(cx: number, cy: number, gid: number): TileChange {
    this.structures[this.index(cx, cy)] = gid;
    return { cx, cy, layer: 'structures', gid };
  }

  /** Share (0..1) of drivable grass/field that is dirt right now (it regrows over time). */
  get dirtProgress(): number {
    return this.convertibleTotal === 0 ? 1 : this.dirtied / this.convertibleTotal;
  }

  get dirtiedCount(): number {
    return this.dirtied;
  }

  get convertibleCount(): number {
    return this.convertibleTotal;
  }

  /** First non-solid cell found scanning outward from the map centre. */
  findOpenCell(): CellPos {
    const mx = Math.floor(this.width / 2);
    const my = Math.floor(this.height / 2);
    for (let r = 0; r < Math.max(this.width, this.height); r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (!this.isSolid(mx + dx, my + dy)) return { cx: mx + dx, cy: my + dy };
        }
      }
    }
    return { cx: mx, cy: my };
  }
}
