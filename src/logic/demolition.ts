import type { CellPos, TileChange, TileKind } from './types';
import type { World } from './world';

export interface DemolishResult {
  cx: number;
  cy: number;
  kind: TileKind;
  changes: TileChange[];
}

export interface DemolishUpdate {
  demolished: DemolishResult[];
  /** Kinds of structure being pushed against this frame (not yet destroyed). */
  pushing: TileKind[];
}

/**
 * Tracks how long the blade has been pushing on each structure cell. A cell is
 * demolished once the accumulated time reaches its tile "toughness". Only the
 * touched cell is destroyed, so a large building is eaten one square at a time.
 */
export class Demolisher {
  private readonly progress = new Map<number, number>();

  constructor(private readonly world: World) {}

  /** Fraction (0..1) of demolition completed for a cell. */
  progressAt(cx: number, cy: number): number {
    const p = this.progress.get(this.world.index(cx, cy)) ?? 0;
    const s = this.world.structureAt(cx, cy);
    if (s === 0) return 0;
    const t = this.world.defs.get(s).toughness;
    return t > 0 ? Math.min(1, p / t) : 1;
  }

  update(cells: CellPos[], dt: number, now = 0): DemolishUpdate {
    const demolished: DemolishResult[] = [];
    const pushing: TileKind[] = [];
    for (const { cx, cy } of cells) {
      if (!this.world.canDemolish(cx, cy)) continue;
      const props = this.world.propsAt(cx, cy);
      const key = this.world.index(cx, cy);
      const total = (this.progress.get(key) ?? 0) + dt;
      if (total >= props.toughness) {
        this.progress.delete(key);
        const outcome = this.world.demolish(cx, cy, now);
        if (outcome) demolished.push({ cx, cy, kind: outcome.kind, changes: outcome.changes });
      } else {
        this.progress.set(key, total);
        pushing.push(props.kind);
      }
    }
    return { demolished, pushing };
  }
}
