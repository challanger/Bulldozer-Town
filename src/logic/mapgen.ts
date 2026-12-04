import { armCells, findJunctions, lightCorners } from './junctions';
import { isDrivable, isPersonWalkable } from './npc';
import { hash2, mulberry32, randInt, valueNoise } from './rng';
import type { Rng } from './rng';
import type { MapData, Spawns } from './tiled';
import {
  BRIDGE_LOCALS,
  BROKEN_COLOR,
  BUSINESS_COLORS,
  CHURCH_COLOR,
  GROCERY_COLOR,
  HEALTHY_COLORS,
  SCHOOL_COLOR,
  LOCAL,
  NEIGHBOR,
  crosswalkTile,
  Piece,
  TILE_SIZE,
  buildingLocal,
} from './tileset';
import type { TownDef } from './types';
import { World, defaultTileDefs } from './world';

/** Straight-line distance. (Math.hypot can differ in its last bit between Node versions, which would change the generated map; sqrt is exact.) */
const dist = (dx: number, dy: number): number => Math.sqrt(dx * dx + dy * dy);

/** The four big towns sit in a 132x108 block; the starter town's valley is added to the left of it. */
const MAIN_WIDTH = 132;
export const STARTER_PAD = 24;
export const MAP_WIDTH = MAIN_WIDTH + STARTER_PAD;
export const MAP_HEIGHT = 108;
export const TOWN_WIDTH = 48;
export const TOWN_HEIGHT = 38;

/** Towns in unlock order: top-left -> top-right -> bottom-right -> bottom-left. */
export const TOWN_NAMES = ['Pebblebrook', 'Millhaven', 'Oakridge', 'Crumbleton'];
const TOWN_ORIGINS: Array<[number, number]> = [
  [10, 8],
  [74, 8],
  [74, 62],
  [10, 62],
];

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The tiny first town: one healthy building and one broken one. */
export const STARTER_NAME = 'Sprout Hill';
const STARTER: TownDef = { order: 0, name: STARTER_NAME, x0: 4, y0: 12, x1: 19, y1: 25 };

/** Every town in unlock order: the starter town first, then the four big ones. */
export function townDefs(): TownDef[] {
  return [{ ...STARTER }, ...mainTownDefs().map((t) => ({ ...t, x0: t.x0 + STARTER_PAD, x1: t.x1 + STARTER_PAD }))];
}

function mainTownDefs(): TownDef[] {
  return TOWN_ORIGINS.map(([x0, y0], i) => ({
    order: i + 1,
    name: TOWN_NAMES[i],
    x0,
    y0,
    x1: x0 + TOWN_WIDTH - 1,
    y1: y0 + TOWN_HEIGHT - 1,
  }));
}

/** Street layout inside a town: an outer loop, plus one main road each way through the middle. */
function streets(t: TownDef) {
  return {
    left: t.x0 + 2,
    right: t.x1 - 2,
    top: t.y0 + 2,
    bottom: t.y1 - 2,
    mainCol: t.x0 + Math.floor(TOWN_WIDTH / 2),
    mainRow: t.y0 + Math.floor(TOWN_HEIGHT / 2),
  };
}

/** Farm plots in the countryside around the towns. */
const PLOTS: Rect[] = [
  { x0: 3, y0: 10, x1: 8, y1: 17 },
  { x0: 3, y0: 20, x1: 8, y1: 27 },
  { x0: 3, y0: 30, x1: 8, y1: 37 },
  { x0: 3, y0: 64, x1: 8, y1: 71 },
  { x0: 3, y0: 74, x1: 8, y1: 81 },
  { x0: 3, y0: 84, x1: 8, y1: 91 },
  { x0: 123, y0: 10, x1: 128, y1: 17 },
  { x0: 123, y0: 20, x1: 128, y1: 27 },
  { x0: 123, y0: 64, x1: 128, y1: 71 },
  { x0: 123, y0: 74, x1: 128, y1: 81 },
  { x0: 123, y0: 84, x1: 128, y1: 91 },
  { x0: 12, y0: 2, x1: 23, y1: 5 },
  { x0: 78, y0: 2, x1: 89, y1: 5 },
  { x0: 12, y0: 102, x1: 23, y1: 105 },
  { x0: 78, y0: 102, x1: 89, y1: 105 },
];

/** Centre lines of the two rivers that run between the towns. */
const RIVERS: Array<Array<[number, number]>> = [
  [
    [66, -2],
    [64, 16],
    [67, 32],
    [65, 48],
    [68, 64],
    [65, 80],
    [66, 96],
    [65, 112],
  ],
  [
    [-2, 53],
    [20, 51],
    [44, 54],
    [66, 52],
    [90, 55],
    [112, 52],
    [134, 53],
  ],
];

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return dist(px - (ax + t * dx), py - (ay + t * dy));
}

function riverDistance(px: number, py: number): number {
  let best = Infinity;
  for (const line of RIVERS) {
    for (let i = 0; i < line.length - 1; i++) {
      const [ax, ay] = line[i];
      const [bx, by] = line[i + 1];
      best = Math.min(best, distToSegment(px, py, ax, ay, bx, by));
    }
  }
  return best;
}

/**
 * Builds the whole map procedurally: a rock border, then fields, forest and
 * two rivers around four towns joined by roads and bridges. Towns 2-4 are
 * sealed by a ring of barricade tiles until the previous town is cleared.
 * The result is exported to a Tiled map by tools/generate-assets.ts so it can
 * be edited by hand afterwards.
 */
function generateMainTown(seed: number): MapData {
  const W = MAIN_WIDTH;
  const H = MAP_HEIGHT;
  const rng: Rng = mulberry32(seed);
  const ground = new Uint16Array(W * H);
  const structures = new Uint16Array(W * H);
  const towns = mainTownDefs();

  const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;
  const gi = (x: number, y: number) => y * W + x;
  /** Structure local id at a cell, or -1 when empty / out of bounds. */
  const localAt = (x: number, y: number) => (inb(x, y) ? structures[gi(x, y)] - 1 : -1);
  const setS = (x: number, y: number, local: number) => {
    if (inb(x, y)) structures[gi(x, y)] = local + 1;
  };
  const isWater = (x: number, y: number) => inb(x, y) && LOCAL.WATER.includes(ground[gi(x, y)] - 1);
  const inRect = (r: Rect, x: number, y: number, m = 0) =>
    x >= r.x0 - m && x <= r.x1 + m && y >= r.y0 - m && y <= r.y1 + m;
  const inAnyTown = (x: number, y: number, m = 0) => towns.some((t) => inRect(t, x, y, m));

  // 1. Grass everywhere, with a little variation.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      ground[gi(x, y)] = LOCAL.GRASS[Math.floor(hash2(x, y, seed) * LOCAL.GRASS.length)] + 1;
    }
  }

  // 2. Rivers.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const halfWidth = 1.5 + valueNoise(x * 0.25, y * 0.25, seed + 3) * 0.9;
      if (riverDistance(x + 0.5, y + 0.5) < halfWidth) {
        ground[gi(x, y)] = LOCAL.WATER[Math.floor(hash2(x, y, seed + 1) * LOCAL.WATER.length)] + 1;
      }
    }
  }

  // 3. Farm plots with stone-wall fences.
  PLOTS.forEach((plot, i) => {
    for (let y = plot.y0; y <= plot.y1; y++) {
      for (let x = plot.x0; x <= plot.x1; x++) {
        ground[gi(x, y)] = LOCAL.FIELD[i % LOCAL.FIELD.length] + 1;
        const edge = x === plot.x0 || x === plot.x1 || y === plot.y0 || y === plot.y1;
        if (edge && hash2(x, y, seed + 5) < 0.85) setS(x, y, LOCAL.WALL_BASE);
      }
    }
  });

  // 4. Forest in the countryside.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (inAnyTown(x, y, 1) || PLOTS.some((p) => inRect(p, x, y, 1)) || isWater(x, y)) continue;
      const n = valueNoise(x * 0.13, y * 0.13, seed + 7);
      if (n > 0.42 && hash2(x, y, seed + 9) < 0.85) {
        const r = hash2(x, y, seed + 11);
        setS(x, y, r < 0.55 ? LOCAL.TREE[0] : r < 0.9 ? LOCAL.TREE[1] : LOCAL.TREE[2]);
      }
    }
  }

  // 5. Roads (a road that meets water becomes a bridge).
  // Every road is two tiles wide (one lane each way) so cars and the bulldozer fit in one lane.
  // hRoad(y, x0, x1) covers rows y..y+1 and columns x0..x1+1; vRoad(x, y0, y1) the mirror image.
  const roadCell = (x: number, y: number, horizontal: boolean, half: 0 | 1) => {
    if (!inb(x, y)) return;
    if (isWater(x, y)) {
      const bridge = horizontal
        ? half === 0 ? LOCAL.BRIDGE_H_N : LOCAL.BRIDGE_H_S
        : half === 0 ? LOCAL.BRIDGE_V_W : LOCAL.BRIDGE_V_E;
      setS(x, y, bridge);
    } else setS(x, y, LOCAL.ROAD_BASE);
  };
  const hRoad = (y: number, x0: number, x1: number) => {
    for (let x = x0; x <= x1 + 1; x++) {
      roadCell(x, y, true, 0);
      roadCell(x, y + 1, true, 1);
    }
  };
  const vRoad = (x: number, y0: number, y1: number) => {
    for (let y = y0; y <= y1 + 1; y++) {
      roadCell(x, y, false, 0);
      roadCell(x + 1, y, false, 1);
    }
  };
  for (const t of towns) {
    const s = streets(t);
    for (const x of [s.left, s.mainCol, s.right]) vRoad(x, s.top, s.bottom);
    for (const y of [s.top, s.mainRow, s.bottom]) hRoad(y, s.left, s.right);
  }
  // Connect the four towns in a loop (the roads cross the rivers on bridges).
  const [t1, t2, t3, t4] = towns.map(streets);
  hRoad(t1.mainRow, t1.left, t2.right);
  hRoad(t4.mainRow, t4.left, t3.right);
  vRoad(t1.mainCol, t1.top, t4.bottom);
  vRoad(t2.mainCol, t2.top, t3.bottom);

  // 6. Buildings, walls, trees and parks inside the town blocks.
  /** Column of the front door of the building placed last (its driveway starts there). */
  let doorX = 0;
  const placeBuilding = (x0: number, y0: number, w: number, h: number, color: number, special = false) => {
    const doorCol = w >= 3 ? randInt(rng, 1, w - 2) : -1;
    doorX = x0 + Math.max(0, doorCol);
    // Special buildings (school, church, ...) get one signature roof piece in the middle.
    const sigR = Math.floor((h - 1) / 2) === 0 ? 1 : Math.floor((h - 1) / 2);
    const sigC = Math.floor((w - 1) / 2) === 0 ? 1 : Math.floor((w - 1) / 2);
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const top = r === 0;
        const bottom = r === h - 1;
        const left = c === 0;
        const right = c === w - 1;
        let piece: number;
        if (top) piece = left ? Piece.TL : right ? Piece.TR : Piece.T;
        else if (bottom) piece = left ? Piece.BL : right ? Piece.BR : c === doorCol ? Piece.DOOR : Piece.B;
        else if (left) piece = Piece.L;
        else if (right) piece = Piece.R;
        else if (special) piece = r === sigR && c === sigC ? Piece.VENT : Piece.C;
        else {
          const roll = rng();
          piece = roll < 0.18 ? Piece.VENT : roll < 0.3 ? Piece.SKY : Piece.C;
        }
        setS(x0 + c, y0 + r, buildingLocal(color, piece));
      }
    }
  };

  const isBuildingLocal = (local: number) => local >= LOCAL.BUILDING_BASE;
  const isPaved = (x: number, y: number) => {
    const g = inb(x, y) ? ground[gi(x, y)] - 1 : -1;
    return g === LOCAL.SIDEWALK || g === LOCAL.DRIVEWAY || LOCAL.PARKING.includes(g);
  };
  const isFree = (x: number, y: number) =>
    inb(x, y) && localAt(x, y) === -1 && !isPaved(x, y) && !LOCAL.PARK.includes(ground[gi(x, y)] - 1);
  const pave = (x: number, y: number, local: number) => {
    if (inb(x, y)) ground[gi(x, y)] = local + 1;
  };

  /** Finds a spot for a w x h building inside `inner` with a free cell all round it. */
  const findSpot = (inner: Rect, w: number, h: number): Rect | null => {
    if (inner.x1 - inner.x0 + 1 < w || inner.y1 - inner.y0 + 1 < h) return null;
    for (let attempt = 0; attempt < 60; attempt++) {
      const x = randInt(rng, inner.x0, inner.x1 - w + 1);
      const y = randInt(rng, inner.y0, inner.y1 - h + 1);
      let clear = true;
      for (let yy = y - 1; yy <= y + h && clear; yy++) {
        for (let xx = x - 1; xx <= x + w; xx++) {
          if (isBuildingLocal(localAt(xx, yy))) {
            clear = false;
            break;
          }
        }
      }
      if (clear) return { x0: x, y0: y, x1: x + w - 1, y1: y + h - 1 };
    }
    return null;
  };

  const shrink = (r: Rect, m = 1): Rect => ({ x0: r.x0 + m, y0: r.y0 + m, x1: r.x1 - m, y1: r.y1 - m });

  type LotRole = 'school' | 'church' | 'grocery' | 'business' | 'park' | 'houses';

  /** Scatter trees over whatever is still empty in a lot (more in parks). */
  const plantTrees = (area: Rect, density: number, parkNoise: boolean) => {
    for (let y = area.y0; y <= area.y1; y++) {
      for (let x = area.x0; x <= area.x1; x++) {
        if (localAt(x, y) !== -1 || isPaved(x, y)) continue;
        const park = parkNoise && valueNoise(x * 0.35, y * 0.35, seed + 21) > 0.62;
        if (hash2(x, y, seed + 23) < (park ? 0.5 : density)) {
          setS(x, y, LOCAL.TREE[hash2(x, y, seed + 25) < 0.7 ? 0 : 1]);
        }
      }
    }
  };

  /** Adds up to `n` small houses wherever there is room (used to fill the space around big buildings). */
  /** Parking bays south of a building (`rows` deep), then a driveway from the front door to the sidewalk. */
  const driveFrom = (b: Rect, door: number, area: Rect, rows: number) => {
    const bottom = area.y1 - 1; // last row inside the sidewalk
    const bays = Math.min(rows, bottom - b.y1);
    for (let r = 1; r <= bays; r++) {
      for (let x = b.x0; x <= b.x1; x++) {
        if (x > area.x0 && x < area.x1 && isFree(x, b.y1 + r)) pave(x, b.y1 + r, LOCAL.PARKING[(x + r) % 2]);
      }
    }
    // the driveway runs on down to the sidewalk (and across it to the kerb)
    for (let y = b.y1 + 1; y <= area.y1; y++) {
      if (isPaved(door, y) && ground[gi(door, y)] - 1 !== LOCAL.SIDEWALK) continue;
      if (y < area.y1 && !isFree(door, y)) break;
      pave(door, y, LOCAL.DRIVEWAY);
    }
  };

  const fillLot = (area: Rect, role: LotRole) => {
    // A sidewalk all round the lot, next to the roads.
    for (let y = area.y0; y <= area.y1; y++) {
      for (let x = area.x0; x <= area.x1; x++) {
        if (x === area.x0 || x === area.x1 || y === area.y0 || y === area.y1) {
          setS(x, y, -1);
          pave(x, y, LOCAL.SIDEWALK);
        }
      }
    }
    const lotInner = shrink(area);
    // Buildings keep their last row free, so there is room for a driveway or car park in front.
    const inner: Rect = { ...lotInner, y1: lotInner.y1 - 1 };
    const buildings: Rect[] = [];
    const doors: number[] = [];
    const specials: boolean[] = [];
    const put = (w: number, h: number, color: number, special: boolean): boolean => {
      const spot = findSpot(inner, w, h);
      if (!spot) return false;
      placeBuilding(spot.x0, spot.y0, w, h, color, special);
      buildings.push(spot);
      doors.push(doorX);
      specials.push(special);
      return true;
    };
    /** Driveways (and car parks for the bigger buildings), then trees on what is left. */
    const driveAll = () => buildings.forEach((b, i) => driveFrom(b, doors[i], area, specials[i] ? 2 : 0));
    const finish = (density: number, parkNoise: boolean) => {
      driveAll();
      plantTrees(lotInner, density, parkNoise);
    };
    switch (role) {
      case 'school':
        // a long school building, tried at a few sizes
        for (const [w, h] of [[7, 4], [6, 4], [6, 3], [5, 3], [4, 3]]) if (put(w, h, SCHOOL_COLOR, true)) break;
        for (let i = 0; i < 6; i++) put(randInt(rng, 2, 3), 2, randInt(rng, 0, HEALTHY_COLORS - 1), false);
        finish(0.08, false);
        break;
      case 'church':
        for (const [w, h] of [[4, 5], [4, 4], [3, 4], [3, 3]]) if (put(w, h, CHURCH_COLOR, true)) break;
        for (let i = 0; i < 6; i++) put(randInt(rng, 2, 3), 2, randInt(rng, 0, HEALTHY_COLORS - 1), false);
        finish(0.1, true);
        break;
      case 'grocery':
        for (const [w, h] of [[6, 3], [5, 3], [4, 3]]) if (put(w, h, GROCERY_COLOR, true)) break;
        for (let i = 0; i < 6; i++) put(randInt(rng, 2, 3), 2, randInt(rng, 0, HEALTHY_COLORS - 1), false);
        finish(0.06, false);
        break;
      case 'business': {
        const n = randInt(rng, 3, 4);
        for (let i = 0; i < n; i++) {
          const color = BUSINESS_COLORS[randInt(rng, 0, BUSINESS_COLORS.length - 1)];
          const w = randInt(rng, 3, 4);
          const h = randInt(rng, 3, 4);
          for (const [bw, bh] of [[w, h], [3, 3], [3, 2], [2, 2]]) if (put(bw, bh, color, true)) break;
        }
        finish(0.05, false);
        break;
      }
      case 'park': {
        for (let y = lotInner.y0; y <= lotInner.y1; y++) {
          for (let x = lotInner.x0; x <= lotInner.x1; x++) {
            if (localAt(x, y) === -1) ground[gi(x, y)] = LOCAL.PARK[hash2(x, y, seed + 61) < 0.55 ? 0 : 1] + 1;
          }
        }
        // a playground (swings, sandbox, slide) somewhere in the middle...
        const setIn = lotInner;
        const isFree = (x: number, y: number) => inb(x, y) && localAt(x, y) === -1 && !isPaved(x, y);
        const wide = setIn.x1 - setIn.x0 + 1;
        const tall = setIn.y1 - setIn.y0 + 1;
        const play = [LOCAL.SWINGS, LOCAL.SANDBOX, LOCAL.SLIDE];
        for (let attempt = 0; attempt < 40 && wide >= 5 && tall >= 3; attempt++) {
          const x = randInt(rng, setIn.x0 + 1, setIn.x1 - 3);
          const y = randInt(rng, setIn.y0 + 1, setIn.y1 - 1);
          if (!play.every((_, k) => isFree(x + k, y))) continue;
          play.forEach((tile, k) => setS(x + k, y, tile));
          break;
        }
        // ...and a few benches along the paths round the edge
        const benches: Array<[number, number]> = [];
        for (let attempt = 0; attempt < 60 && benches.length < 4; attempt++) {
          const onTop = rng() < 0.5;
          const sideways = rng() < 0.5;
          const x = sideways ? (onTop ? setIn.x0 : setIn.x1) : randInt(rng, setIn.x0, setIn.x1);
          const y = sideways ? randInt(rng, setIn.y0, setIn.y1) : onTop ? setIn.y0 : setIn.y1;
          if (!isFree(x, y) || benches.some(([bx, by]) => dist(bx - x, by - y) < 5)) continue;
          setS(x, y, sideways ? LOCAL.BENCH_V : LOCAL.BENCH_H);
          benches.push([x, y]);
        }
        finish(0.1, true);
        break;
      }
      default: {
        // houses: several small buildings, some with walled yards
        const want = randInt(rng, 4, 7);
        for (let i = 0; i < want * 4 && buildings.length < want; i++) {
          put(randInt(rng, 2, 3), randInt(rng, 2, 3), randInt(rng, 0, HEALTHY_COLORS - 1), false);
        }
        driveAll();
        buildings.forEach((f, bi) => {
          if (rng() > 0.35) return;
          const ring: Array<[number, number]> = [];
          let ok = true;
          for (let y = f.y0 - 1; y <= f.y1 + 1 && ok; y++) {
            for (let x = f.x0 - 1; x <= f.x1 + 1; x++) {
              const onRing = x === f.x0 - 1 || x === f.x1 + 1 || y === f.y0 - 1 || y === f.y1 + 1;
              if (!onRing) continue;
              if (!inRect(lotInner, x, y)) {
                ok = false;
                break;
              }
              const l = localAt(x, y);
              if ((l !== -1 && l !== LOCAL.WALL_BASE) || (isPaved(x, y) && !(y === f.y1 + 1 && x === doors[bi]))) {
                ok = false;
                break;
              }
              ring.push([x, y]);
            }
          }
          if (!ok) return;
          for (const [x, y] of ring) {
            if (y === f.y1 + 1 && x === doors[bi]) continue; // the gate is where the driveway starts
            setS(x, y, LOCAL.WALL_BASE);
          }
        });
        // a free-standing garden wall or two
        for (let i = 0; i < 2; i++) {
          const horizontal = rng() < 0.5;
          const len = randInt(rng, 3, 5);
          const x = randInt(rng, lotInner.x0, lotInner.x1);
          const y = randInt(rng, lotInner.y0, lotInner.y1);
          const cells: Array<[number, number]> = [];
          for (let k = 0; k < len; k++) cells.push([x + (horizontal ? k : 0), y + (horizontal ? 0 : k)]);
          if (cells.every(([cx, cy]) => inRect(lotInner, cx, cy) && isFree(cx, cy))) {
            for (const [cx, cy] of cells) setS(cx, cy, LOCAL.WALL_BASE);
          }
        }
        finish(0.07, true);
      }
    }
  };

  const area = (r: Rect) => (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);

  for (const t of towns) {
    const s = streets(t);
    const columns: Array<[number, number]> = [
      [s.left + 2, s.mainCol - 1],
      [s.mainCol + 2, s.right - 1],
    ];
    const rows: Array<[number, number]> = [
      [s.top + 2, s.mainRow - 1],
      [s.mainRow + 2, s.bottom - 1],
    ];
    // Each block gets a street down the middle and a side street across, making four lots.
    const lots: Rect[] = [];
    // ...and one side street per row of blocks, for the same reason
    const sideStreets = rows.map(([by0]) => randInt(rng, by0 + 6, by0 + 7));
    for (const [bx0, bx1] of columns) {
      // one middle street per column of blocks, so it lines up across the main road
      const ax = randInt(rng, bx0 + 8, bx1 - 9);
      rows.forEach(([by0, by1], ri) => {
        vRoad(ax, by0, by1 - 1);
        const halves: Rect[] = [
          { x0: bx0, y0: by0, x1: ax - 1, y1: by1 },
          { x0: ax + 2, y0: by0, x1: bx1, y1: by1 },
        ];
        {
          const ay = sideStreets[ri];
          hRoad(ay, bx0, bx1 - 1);
          for (const h of halves) {
            lots.push({ ...h, y1: ay - 1 }, { ...h, y0: ay + 2 });
          }
        }
      });
    }

    // Hand out the roles: the biggest lots go to the school, grocery store and churches.
    const roles: LotRole[] = ['school', 'grocery', 'church'];
    if (rng() < 0.5) roles.push('church');
    roles.push('business', 'business', 'business', 'park', 'park');
    if (rng() < 0.6) roles.push('park');
    // Biggest lots first, with a little noise. The noise is drawn once per lot, up front: calling rng()
    // inside the comparator would make the result depend on how this Node version's sort works.
    const sizeKey = lots.map((l) => area(l) + (rng() - 0.5) * 6);
    const bySize = lots.map((_, i) => i).sort((a, b) => sizeKey[b] - sizeKey[a] || a - b);
    const assigned: LotRole[] = lots.map(() => 'houses');
    // the big three first, then the rest of the roles in random lots
    const order = [...bySize];
    roles.slice(0, 3).forEach((r, i) => (assigned[order[i]] = r));
    const rest = order.slice(3);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = randInt(rng, 0, i);
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    roles.slice(3).forEach((r, i) => {
      // leave at least two lots for houses
      if (i < rest.length - 2) assigned[rest[i]] = r;
    });
    lots.forEach((lot, i) => fillLot(lot, assigned[i]));

    // A few trees in the strip between the town's barricade ring and its outer road.
    for (let y = t.y0 + 1; y <= t.y1 - 1; y++) {
      for (let x = t.x0 + 1; x <= t.x1 - 1; x++) {
        const strip = x === t.x0 + 1 || x === t.x1 - 1 || y === t.y0 + 1 || y === t.y1 - 1;
        if (strip && localAt(x, y) === -1 && hash2(x, y, seed + 27) < 0.12) setS(x, y, LOCAL.TREE[0]);
      }
    }
  }

  // 7. Barricades around towns 2-4 (a padlock where a road passes through).
  for (const t of towns.slice(1)) {
    for (let y = t.y0; y <= t.y1; y++) {
      for (let x = t.x0; x <= t.x1; x++) {
        if (x !== t.x0 && x !== t.x1 && y !== t.y0 && y !== t.y1) continue;
        setS(x, y, LOCAL.GATE[localAt(x, y) === LOCAL.ROAD_BASE ? 1 : 0]);
      }
    }
  }

  // 8. Rock border all the way round (one or two tiles thick).
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.min(x, y, W - 1 - x, H - 1 - y);
      if (d === 0 || (d === 1 && hash2(x, y, seed + 31) < 0.55)) {
        setS(x, y, LOCAL.ROCK[Math.floor(hash2(x, y, seed + 33) * LOCAL.ROCK.length)]);
      }
    }
  }

  // 9. Auto-tile roads and walls by their neighbours.
  const snapshot = Uint16Array.from(structures);
  const original = (x: number, y: number) => (inb(x, y) ? snapshot[gi(x, y)] - 1 : -1);
  const connectsRoad = (x: number, y: number) => {
    const l = original(x, y);
    // Padlocked gates are road underneath: count them so the road tiles beside them join up.
    return l === LOCAL.ROAD_BASE || l === LOCAL.GATE[1] || BRIDGE_LOCALS.includes(l);
  };
  const connectsWall = (x: number, y: number) => original(x, y) === LOCAL.WALL_BASE;
  const mask = (connects: (x: number, y: number) => boolean, x: number, y: number) =>
    (connects(x, y - 1) ? NEIGHBOR.N : 0) |
    (connects(x + 1, y) ? NEIGHBOR.E : 0) |
    (connects(x, y + 1) ? NEIGHBOR.S : 0) |
    (connects(x - 1, y) ? NEIGHBOR.W : 0);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const l = original(x, y);
      if (l === LOCAL.ROAD_BASE) setS(x, y, LOCAL.ROAD_BASE + mask(connectsRoad, x, y));
      else if (l === LOCAL.WALL_BASE) setS(x, y, LOCAL.WALL_BASE + mask(connectsWall, x, y));
    }
  }

  const world = new World(W, H, TILE_SIZE, ground, structures, defaultTileDefs());
  // Which buildings are derelict is decided when a game starts (see damage.ts), so it differs every time.

  return { world, spawns: placeSpawns(world, rng, towns), towns };
}

/** How much traffic there is. */
export const CARS_PER_TOWN = 12;
export const COUNTRY_CARS = 12;
export const PEOPLE_PER_TOWN = 8;

function placeSpawns(world: World, rng: Rng, towns: TownDef[]): Spawns {
  const ts = world.tileSize;
  const centre = (cx: number, cy: number) => ({ x: (cx + 0.5) * ts, y: (cy + 0.5) * ts });
  const first = streets(towns[0]);
  const player = centre(first.mainCol, first.mainRow);
  const far = (cx: number, cy: number, from: Array<{ x: number; y: number }>, minCells: number) =>
    from.every((p) => dist(p.x - (cx + 0.5) * ts, p.y - (cy + 0.5) * ts) >= minCells * ts);
  const taken = [player];

  const cars: Spawns['cars'] = [];
  const people: Spawns['people'] = [];

  /** Tries to put a car on a road cell (not a bridge) with a real choice of ways to go. */
  const tryCar = (cx: number, cy: number, spacing: number): boolean => {
    if (world.kindAt(cx, cy) !== 'road') return false;
    const exits = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ].filter(([dx, dy]) => isDrivable(world, cx + dx, cy + dy)).length;
    if (exits < 2 || !far(cx, cy, taken, 4) || !far(cx, cy, cars, spacing)) return false;
    const p = centre(cx, cy);
    cars.push(p);
    taken.push(p);
    return true;
  };

  for (const t of towns) {
    // Busy streets: CARS_PER_TOWN cars on the town's roads.
    let placed = 0;
    for (let attempt = 0; attempt < 3000 && placed < CARS_PER_TOWN; attempt++) {
      if (tryCar(randInt(rng, t.x0 + 2, t.x1 - 2), randInt(rng, t.y0 + 2, t.y1 - 2), 3)) placed++;
    }
    // People strolling about.
    placed = 0;
    for (let attempt = 0; attempt < 2000 && placed < PEOPLE_PER_TOWN; attempt++) {
      const cx = randInt(rng, t.x0 + 2, t.x1 - 2);
      const cy = randInt(rng, t.y0 + 2, t.y1 - 2);
      if (!isPersonWalkable(world, cx, cy) || !far(cx, cy, taken, 4)) continue;
      const p = centre(cx, cy);
      people.push(p);
      taken.push(p);
      placed++;
    }
  }

  // Traffic on the roads between the towns too.
  let outside = 0;
  for (let attempt = 0; attempt < 6000 && outside < COUNTRY_CARS; attempt++) {
    const cx = randInt(rng, 3, world.width - 4);
    const cy = randInt(rng, 3, world.height - 4);
    if (towns.some((t) => cx >= t.x0 - 1 && cx <= t.x1 + 1 && cy >= t.y0 - 1 && cy <= t.y1 + 1)) continue;
    if (tryCar(cx, cy, 2)) outside++;
  }

  // A few farmers and walkers in the countryside.
  for (let attempt = 0; attempt < 2000 && people.length < PEOPLE_PER_TOWN * 4 + 12; attempt++) {
    const cx = randInt(rng, 4, world.width - 5);
    const cy = randInt(rng, 4, world.height - 5);
    if (towns.some((t) => cx >= t.x0 && cx <= t.x1 && cy >= t.y0 && cy <= t.y1)) continue;
    if (!isPersonWalkable(world, cx, cy) || !far(cx, cy, taken, 4)) continue;
    const p = centre(cx, cy);
    people.push(p);
    taken.push(p);
  }

  return { player, people, cars };
}

/** Builds the whole map: the starter town's valley on the left, then the four big towns. */
export function generateTown(seed = 7): MapData {
  const main = generateMainTown(seed);
  const PAD = STARTER_PAD;
  const W = MAP_WIDTH;
  const H = MAP_HEIGHT;
  const old = main.world;
  const ground = new Uint16Array(W * H);
  const structures = new Uint16Array(W * H);
  const gi = (x: number, y: number) => y * W + x;
  const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;

  // The old map, moved right; fresh grass in the new valley.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (x < PAD) ground[gi(x, y)] = LOCAL.GRASS[Math.floor(hash2(x, y, seed + 41) * LOCAL.GRASS.length)] + 1;
      else {
        ground[gi(x, y)] = old.ground[y * old.width + (x - PAD)];
        structures[gi(x, y)] = old.structures[y * old.width + (x - PAD)];
      }
    }
  }
  const towns = townDefs();
  const [starter, pebblebrook] = towns;
  const setS = (x: number, y: number, local: number) => {
    if (inb(x, y)) structures[gi(x, y)] = local + 1;
  };
  const localAt = (x: number, y: number) => (inb(x, y) ? structures[gi(x, y)] - 1 : -1);

  // Trees in the valley (not in the town itself).
  for (let y = 2; y < H - 2; y++) {
    for (let x = 2; x < PAD; x++) {
      if (x >= starter.x0 - 1 && x <= starter.x1 + 1 && y >= starter.y0 - 1 && y <= starter.y1 + 1) continue;
      if (valueNoise(x * 0.17, y * 0.17, seed + 51) > 0.5 && hash2(x, y, seed + 53) < 0.8) setS(x, y, LOCAL.TREE[hash2(x, y, seed + 55) < 0.6 ? 0 : 1]);
    }
  }
  // Clear the town's own area of trees and give it a lawn border.
  for (let y = starter.y0; y <= starter.y1; y++) for (let x = starter.x0; x <= starter.x1; x++) setS(x, y, -1);

  // Roads (two tiles wide): a small loop, with the middle street running on to the first big town.
  const road = (x: number, y: number) => setS(x, y, LOCAL.ROAD_BASE);
  const hRoad = (y: number, x0: number, x1: number) => {
    for (let x = x0; x <= x1 + 1; x++) {
      road(x, y);
      road(x, y + 1);
    }
  };
  const vRoad = (x: number, y0: number, y1: number) => {
    for (let y = y0; y <= y1 + 1; y++) {
      road(x, y);
      road(x + 1, y);
    }
  };
  const leftCol = pebblebrook.x0 + 2; // the first big town's outer road
  hRoad(13, 7, 16);
  hRoad(23, 7, 16);
  vRoad(7, 13, 23);
  vRoad(16, 13, 23);
  hRoad(18, 7, leftCol - 1);

  // Two buildings: a healthy one up top and a broken one below, with a few trees around.
  const building = (x0: number, y0: number, w: number, h: number, color: number) => {
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const top = r === 0;
        const bottom = r === h - 1;
        const left = c === 0;
        const right = c === w - 1;
        let piece: number;
        if (top) piece = left ? Piece.TL : right ? Piece.TR : Piece.T;
        else if (bottom) piece = left ? Piece.BL : right ? Piece.BR : c === 1 ? Piece.DOOR : Piece.B;
        else if (left) piece = Piece.L;
        else if (right) piece = Piece.R;
        else piece = Piece.C;
        setS(x0 + c, y0 + r, buildingLocal(color, piece));
      }
    }
  };
  building(9, 15, 3, 2, 1); // healthy
  building(13, 15, 3, 2, 2); // healthy
  building(9, 20, 3, 2, BROKEN_COLOR); // the broken one
  building(13, 20, 3, 2, 3); // healthy
  // A short driveway from each front door out to the road.
  for (const [x0, y0] of [[9, 15], [13, 15], [9, 20], [13, 20]]) {
    for (let y = y0 + 2; y <= (y0 < 18 ? 17 : 22); y++) ground[gi(x0 + 1, y)] = LOCAL.DRIVEWAY + 1;
  }
  for (const [x, y] of [[5, 15], [5, 23], [18, 15], [18, 23]]) setS(x, y, LOCAL.TREE[0]);

  // The first big town is sealed by barricades until this one is cleared (a padlock where the road enters).
  const roadLocal = (l: number) => l >= LOCAL.ROAD_BASE && l < LOCAL.ROAD_BASE + 16;
  for (let y = pebblebrook.y0; y <= pebblebrook.y1; y++) {
    for (let x = pebblebrook.x0; x <= pebblebrook.x1; x++) {
      if (x !== pebblebrook.x0 && x !== pebblebrook.x1 && y !== pebblebrook.y0 && y !== pebblebrook.y1) continue;
      setS(x, y, LOCAL.GATE[roadLocal(localAt(x, y)) ? 1 : 0]);
    }
  }

  // Rock border round the new valley.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < PAD; x++) {
      const d = Math.min(x, y, H - 1 - y);
      if (d === 0 || (d === 1 && hash2(x, y, seed + 31) < 0.55)) {
        setS(x, y, LOCAL.ROCK[Math.floor(hash2(x, y, seed + 33) * LOCAL.ROCK.length)]);
      }
    }
  }
  // ...and the old left border stays as a rock pass with the road running through it.

  // Re-join the road and wall tiles by their neighbours (the new road changed some of them).
  const snap = Uint16Array.from(structures);
  const at = (x: number, y: number) => (inb(x, y) ? snap[gi(x, y)] - 1 : -1);
  const joinsRoad = (x: number, y: number) => {
    const l = at(x, y);
    return roadLocal(l) || l === LOCAL.GATE[1] || BRIDGE_LOCALS.includes(l);
  };
  const joinsWall = (x: number, y: number) => {
    const l = at(x, y);
    return l >= LOCAL.WALL_BASE && l < LOCAL.WALL_BASE + 16;
  };
  const mask = (j: (x: number, y: number) => boolean, x: number, y: number) =>
    (j(x, y - 1) ? NEIGHBOR.N : 0) | (j(x + 1, y) ? NEIGHBOR.E : 0) | (j(x, y + 1) ? NEIGHBOR.S : 0) | (j(x - 1, y) ? NEIGHBOR.W : 0);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const l = at(x, y);
      if (roadLocal(l)) setS(x, y, LOCAL.ROAD_BASE + mask(joinsRoad, x, y));
      else if (l >= LOCAL.WALL_BASE && l < LOCAL.WALL_BASE + 16) setS(x, y, LOCAL.WALL_BASE + mask(joinsWall, x, y));
    }
  }

  // Road furniture, now the roads are final: crossings where roads meet, with a traffic light on
  // each corner, and street lights along the sidewalks.
  const roadAt = (x: number, y: number) => roadLocal(localAt(x, y));
  const sidewalkAt = (x: number, y: number) => inb(x, y) && ground[gi(x, y)] - 1 === LOCAL.SIDEWALK && structures[gi(x, y)] === 0;
  // Junctions: a crossing has a light on each corner, a T has them on its long side; zebra crossings
  // span the full width of every road that leaves the junction.
  for (const j of findJunctions(W, H, roadAt)) {
    // no sidewalk on the long side (the edge of a town)? then use the other corners
    let corners = lightCorners(j).filter(([x, y]) => sidewalkAt(x, y));
    if (corners.length === 0) corners = lightCorners({ ...j, missing: null }).filter(([x, y]) => sidewalkAt(x, y));
    for (const [x, y] of corners) setS(x, y, LOCAL.TRAFFIC_LIGHT);
    for (const d of j.arms) {
      for (const [ax, ay] of armCells(j, d)) {
        const l = localAt(ax, ay);
        if (!roadLocal(l)) continue;
        const m = l - LOCAL.ROAD_BASE;
        if (d === 'e' || d === 'w') {
          if (!(m & NEIGHBOR.E) || !(m & NEIGHBOR.W) || !!(m & NEIGHBOR.N) === !!(m & NEIGHBOR.S)) continue;
          setS(ax, ay, crosswalkTile(d === 'e' ? 1 : 0, m & NEIGHBOR.S ? 0 : 1));
        } else {
          if (!(m & NEIGHBOR.N) || !(m & NEIGHBOR.S) || !!(m & NEIGHBOR.E) === !!(m & NEIGHBOR.W)) continue;
          setS(ax, ay, crosswalkTile(d === 's' ? 3 : 2, m & NEIGHBOR.E ? 0 : 1));
        }
      }
    }
  }
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      if (!sidewalkAt(x, y) || (x + y) % 8 !== 0) continue;
      const kerb = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => localAt(x + dx, y + dy) >= 0 && (roadLocal(localAt(x + dx, y + dy)) || localAt(x + dx, y + dy) >= LOCAL.CROSSWALK_BASE));
      if (kerb) setS(x, y, LOCAL.LAMP);
    }
  }

  // Narrow the sidewalks: only the strip beside the road stays paved.
  const roadish = (x: number, y: number) => {
    const l = localAt(x, y);
    return roadLocal(l) || (l >= LOCAL.CROSSWALK_BASE && l < LOCAL.CROSSWALK_BASE + 8);
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (ground[gi(x, y)] - 1 !== LOCAL.SIDEWALK) continue;
      const m =
        (roadish(x, y - 1) ? NEIGHBOR.N : 0) | (roadish(x + 1, y) ? NEIGHBOR.E : 0) | (roadish(x, y + 1) ? NEIGHBOR.S : 0) | (roadish(x - 1, y) ? NEIGHBOR.W : 0);
      if (m !== 0) ground[gi(x, y)] = LOCAL.SIDEWALK_EDGE + m + 1;
    }
  }

  const world = new World(W, H, TILE_SIZE, ground, structures, defaultTileDefs());
  const ts = world.tileSize;
  const centre = (cx: number, cy: number) => ({ x: (cx + 0.5) * ts, y: (cy + 0.5) * ts });
  const spawns: Spawns = {
    player: centre(12, 19),
    people: [...main.spawns.people.map((p) => ({ x: p.x + PAD * ts, y: p.y })).filter((p) => isPersonWalkable(world, world.cellOf(p.x), world.cellOf(p.y))), centre(5, 21), centre(5, 17), centre(15, 24)],
    cars: [...main.spawns.cars.map((p) => ({ x: p.x + PAD * ts, y: p.y })), centre(8, 15)],
  };
  return { world, spawns, towns };
}
