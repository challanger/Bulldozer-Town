import type { Building } from './buildings';
import type { TownDef } from './types';

export interface TownState {
  def: TownDef;
  /** Position in the unlock order (0 = first town). */
  index: number;
  /** Broken (derelict) buildings in the town: the ones that must be demolished. */
  total: number;
  /** Broken buildings demolished so far. */
  destroyed: number;
  /** Every broken building demolished (stays cleared once reached). */
  cleared: boolean;
  /** The player may enter (its barricades are open). */
  unlocked: boolean;
}

export interface BuildingDestroyedResult {
  /** The town the building was in (null if it stood outside every town). */
  town: TownState | null;
  /** True if this destroyed the last building of the town. */
  cleared: boolean;
  /** Towns that this opened up. */
  unlocked: TownState[];
}

/**
 * Per-town building counts and the unlock chain: the first town is open from
 * the start, and each next town opens once every broken building in the
 * previous town has been demolished.
 */
export class TownProgress {
  readonly towns: TownState[];

  constructor(defs: TownDef[], buildings: Building[], tileSize: number) {
    this.towns = [...defs]
      .sort((a, b) => a.order - b.order)
      .map((def, index) => ({ def, index, total: 0, destroyed: 0, cleared: false, unlocked: false }));
    for (const b of buildings) {
      b.town = this.indexAt(Math.floor(b.x / tileSize), Math.floor(b.y / tileSize));
      if (b.town >= 0 && b.broken) this.towns[b.town].total++;
    }
    this.refresh();
  }

  indexAt(cx: number, cy: number): number {
    return this.towns.findIndex((t) => cx >= t.def.x0 && cx <= t.def.x1 && cy >= t.def.y0 && cy <= t.def.y1);
  }

  townAt(cx: number, cy: number): TownState | null {
    return this.towns[this.indexAt(cx, cy)] ?? null;
  }

  /** Towns that are open right now. */
  get unlockedTowns(): TownState[] {
    return this.towns.filter((t) => t.unlocked);
  }

  buildingDestroyed(b: Building): BuildingDestroyedResult {
    const town = b.town >= 0 ? this.towns[b.town] : null;
    if (!town) return { town: null, cleared: false, unlocked: [] };
    town.destroyed++;
    const wasCleared = town.cleared;
    const unlocked = this.refresh();
    return { town, cleared: town.cleared && !wasCleared, unlocked };
  }

  /** Recomputes cleared/unlocked flags; returns the towns that just became unlocked. */
  private refresh(): TownState[] {
    const newlyUnlocked: TownState[] = [];
    this.towns.forEach((t, i) => {
      t.cleared = t.cleared || t.destroyed >= t.total;
      const open = i === 0 || this.towns[i - 1].cleared;
      if (open && !t.unlocked) {
        t.unlocked = true;
        if (i > 0) newlyUnlocked.push(t);
      }
    });
    return newlyUnlocked;
  }
}
