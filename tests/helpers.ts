import { BROKEN_COLOR, LOCAL, buildingLocal, Piece } from '../src/logic/tileset';
import type { Vec2 } from '../src/logic/types';
import { World, defaultTileDefs } from '../src/logic/world';

import { DEFAULT_POLICE_CONFIG } from '../src/logic/police';
import { DEFAULT_SIM_CONFIG } from '../src/logic/simulation';
import type { SimConfig } from '../src/logic/simulation';

export const TS = 32;

/** No police unless a test asks for them. */
export const RICH: SimConfig = {
  ...DEFAULT_SIM_CONFIG,
  // no police unless a test asks for them
  police: { ...DEFAULT_POLICE_CONFIG, starsForPolice: 1_000_000 },
};

/** gid of a local tile id (firstgid = 1). */
export const g = (local: number): number => local + 1;

export const GRASS = g(LOCAL.GRASS[0]);
export const TREE = g(LOCAL.TREE[0]);
export const ROCK = g(LOCAL.ROCK[0]);
export const WATER = g(LOCAL.WATER[0]);
export const ROAD = g(LOCAL.ROAD_BASE + 5);
export const WALL = g(LOCAL.WALL_BASE);
export const BRIDGE = g(LOCAL.BRIDGE_H);
export const GATE = g(LOCAL.GATE[0]);
/** Barricade with a padlock: stands where a road passes through a town's ring. */
export const PADLOCK = g(LOCAL.GATE[1]);
export const BUILDING = g(buildingLocal(0, Piece.C));
/** A derelict (broken) building square: demolishing the whole building counts toward clearing the town. */
export const BROKEN = g(buildingLocal(BROKEN_COLOR, Piece.C));

/**
 * Builds a small test world from rows of characters:
 *   . grass   # rock   ~ water   T tree   R road   W wall   B building   X broken building   = bridge (over water)   G gate   P padlocked gate
 */
export function makeWorld(rows: string[]): World {
  const h = rows.length;
  const w = rows[0].length;
  const ground = new Uint16Array(w * h);
  const structures = new Uint16Array(w * h);
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      const i = y * w + x;
      ground[i] = ch === '~' || ch === '=' ? WATER : GRASS;
      if (ch === '#') structures[i] = ROCK;
      else if (ch === 'T') structures[i] = TREE;
      else if (ch === 'R') structures[i] = ROAD;
      else if (ch === 'W') structures[i] = WALL;
      else if (ch === 'B') structures[i] = BUILDING;
      else if (ch === 'X') structures[i] = BROKEN;
      else if (ch === '=') structures[i] = BRIDGE;
      else if (ch === 'G') structures[i] = GATE;
      else if (ch === 'P') structures[i] = PADLOCK;
    });
  });
  return new World(w, h, TS, ground, structures, defaultTileDefs());
}

/** Centre of a cell in pixels. */
export const centre = (cx: number, cy: number): Vec2 => ({ x: (cx + 0.5) * TS, y: (cy + 0.5) * TS });
