import { LOCAL } from './tileset';
import type { TownDef } from './types';
import type { World } from './world';

export interface GuideTarget {
  /** Pixel position the arrow points at. */
  x: number;
  y: number;
}

/**
 * Where the "go here next" arrow should point once `town` has been unlocked: the nearest
 * edge of it, which is the padlocked gate facing `from` (the town that was just cleared), just
 * past any bridge on the road. Call it BEFORE the barricades are removed, while the padlocked
 * gates still mark the entrances. With no gate it points at the middle of the town.
 */
export function findGuideTarget(world: World, town: TownDef, from: TownDef | undefined): GuideTarget | null {
  const padlock = LOCAL.GATE[1] + 1;
  const gates: Array<{ cx: number; cy: number }> = [];
  for (let cy = town.y0; cy <= town.y1; cy++) {
    for (let cx = town.x0; cx <= town.x1; cx++) {
      if (world.structureAt(cx, cy) === padlock) gates.push({ cx, cy });
    }
  }
  const ts = world.tileSize;
  const px = (c: number) => (c + 0.5) * ts;
  if (gates.length === 0) {
    return { x: ((town.x0 + town.x1 + 1) / 2) * ts, y: ((town.y0 + town.y1 + 1) / 2) * ts };
  }

  // The entrance facing the cleared town: the gate closest to it.
  const fx = from ? ((from.x0 + from.x1 + 1) / 2) * ts : 0;
  const fy = from ? ((from.y0 + from.y1 + 1) / 2) * ts : 0;
  let best = gates[0];
  let bestD = Infinity;
  for (const g of gates) {
    const d = Math.hypot(px(g.cx) - fx, px(g.cy) - fy);
    if (d < bestD) {
      bestD = d;
      best = g;
    }
  }

  // The gate sits on the town's edge, just past the bridge, so point there.
  return { x: px(best.cx), y: px(best.cy) };
}
