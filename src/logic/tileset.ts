import type { TileKind, TileProps } from './types';

/**
 * Layout of tileset.png (16 columns, 32px tiles). "local" ids are 0-based
 * positions in the image; Tiled "gids" are local + 1 (firstgid = 1).
 */
export const TILE_SIZE = 32;
export const TILESET_COLUMNS = 16;
export const TILESET_TILE_COUNT = 256;
export const TILESET_NAME = 'tileset';
export const TILESET_IMAGE = 'tileset.png';

export const LOCAL = {
  GRASS: [0, 1, 2] as number[],
  /** Park lawn (flowers / mown stripes): still grass, used inside parks. */
  PARK: [11, 12] as number[],
  /** Paved ground: sidewalks along the roads, driveways and car parks. Never turns to dirt. */
  SIDEWALK: 13,
  /** Half-width sidewalk: a 16px band on the road side(s), grass behind. SIDEWALK_EDGE + neighbour mask (1-15). */
  SIDEWALK_EDGE: 200,
  DRIVEWAY: 14,
  PARKING: [15, 62] as number[],
  /** Street light (on a sidewalk) and traffic light (at a corner of an intersection). */
  LAMP: 63,
  TRAFFIC_LIGHT: 192,
  /** Park furniture (props): benches and a playground. */
  BENCH_H: 216,
  BENCH_V: 217,
  SWINGS: 218,
  SLIDE: 219,
  SANDBOX: 220,
  /** Road with a zebra crossing: CROSSWALK_BASE + side * 2 + lane (see crosswalkTile). */
  CROSSWALK_BASE: 193,
  DIRT: [3, 4, 5] as number[],
  FIELD: [6, 7] as number[],
  WATER: [8, 9, 10] as number[],
  /** 16 road variants, ROAD_BASE + neighbour bitmask. */
  ROAD_BASE: 16,
  /** 16 wall variants, WALL_BASE + neighbour bitmask. */
  WALL_BASE: 32,
  TREE: [48, 49, 50] as number[],
  ROCK: [51, 52, 53] as number[],
  BRIDGE_H: 54,
  BRIDGE_V: 55,
  /** Two-wide bridges: each lane has a rail on its outer side only. */
  BRIDGE_H_N: 58,
  BRIDGE_H_S: 59,
  BRIDGE_V_W: 60,
  BRIDGE_V_E: 61,
  /** Town gates: 56 = barricade, 57 = barricade with a padlock (used where a road passes through). */
  GATE: [56, 57] as number[],
  /** BUILDING_BASE + color * PIECES_PER_COLOR + piece. */
  BUILDING_BASE: 64,
};

/** Every bridge tile id. */
export const BRIDGE_LOCALS: number[] = [54, 55, 58, 59, 60, 61];

/**
 * Building colours: four house colours (0-3), one falling-down "ruin" colour (4), then the
 * special buildings: school, church, grocery store and two kinds of business.
 */
export const HEALTHY_COLORS = 4;
export const BROKEN_COLOR = 4;
export const SCHOOL_COLOR = 5;
export const CHURCH_COLOR = 6;
export const GROCERY_COLOR = 7;
export const BUSINESS_COLORS: number[] = [8, 9];
export const BUILDING_COLORS = 10;
export const PIECES_PER_COLOR = 12;

/** Roof/facade pieces that make up a building footprint. */
export const Piece = {
  TL: 0,
  T: 1,
  TR: 2,
  L: 3,
  C: 4,
  R: 5,
  BL: 6,
  B: 7,
  BR: 8,
  DOOR: 9,
  VENT: 10,
  SKY: 11,
} as const;

/** Neighbour bitmask used by auto-tiled roads and walls. */
export const NEIGHBOR = { N: 1, E: 2, S: 4, W: 8 } as const;

/** Which sides of the building each roof piece ends on (see TileProps.edges). */
export const PIECE_EDGES: Record<number, number> = {
  [Piece.TL]: NEIGHBOR.N | NEIGHBOR.W,
  [Piece.T]: NEIGHBOR.N,
  [Piece.TR]: NEIGHBOR.N | NEIGHBOR.E,
  [Piece.L]: NEIGHBOR.W,
  [Piece.C]: 0,
  [Piece.R]: NEIGHBOR.E,
  [Piece.BL]: NEIGHBOR.S | NEIGHBOR.W,
  [Piece.B]: NEIGHBOR.S,
  [Piece.BR]: NEIGHBOR.S | NEIGHBOR.E,
  [Piece.DOOR]: NEIGHBOR.S,
  [Piece.VENT]: 0,
  [Piece.SKY]: 0,
};

export const gid = (local: number): number => local + 1;
export const buildingLocal = (color: number, piece: number): number =>
  LOCAL.BUILDING_BASE + color * PIECES_PER_COLOR + piece;

export const KIND_DEFAULTS: Record<TileKind, Omit<TileProps, 'kind'>> = {
  grass: { solid: false, demolishable: false, slow: 1, toughness: 0, edges: 0 },
  dirt: { solid: false, demolishable: false, slow: 1, toughness: 0, edges: 0 },
  field: { solid: false, demolishable: false, slow: 0.9, toughness: 0, edges: 0 },
  water: { solid: true, demolishable: false, slow: 0, toughness: 0, edges: 0 },
  rock: { solid: true, demolishable: false, slow: 0, toughness: 0, edges: 0 },
  // Slowdown order (slowest first): building < wall < tree. Roads are no longer demolished or slowed.
  // Keep `toughness` below the time the blade's outer edge spends crossing one square at that
  // slowdown (32px / (150px/s * slow): building 0.85s, wall 0.47s, tree 0.36s, road 0.28s) so a
  // square is never left standing along the blade's edges.
  road: { solid: false, demolishable: false, slow: 1, toughness: 0, edges: 0 },
  wall: { solid: false, demolishable: true, slow: 0.45, toughness: 0.35, edges: 0 },
  tree: { solid: false, demolishable: true, slow: 0.6, toughness: 0.25, edges: 0 },
  building: { solid: false, demolishable: true, slow: 0.25, toughness: 0.6, edges: 0 },
  bridge: { solid: false, demolishable: false, slow: 1, toughness: 0, edges: 0 },
  gate: { solid: true, demolishable: false, slow: 0, toughness: 0, edges: 0 },
  paved: { solid: false, demolishable: false, slow: 1, toughness: 0, edges: 0 },
  prop: { solid: false, demolishable: true, slow: 0.75, toughness: 0.2, edges: 0 },
};

/** Which kind a local tile id represents (null for unused slots). */
export function kindOfLocal(id: number): TileKind | null {
  if ((id >= 0 && id <= 2) || id === 11 || id === 12) return 'grass';
  if (id === 13 || id === 14 || id === 15 || id === 62 || (id >= 201 && id <= 215)) return 'paved';
  if (id === 63 || id === 192 || (id >= 216 && id <= 220)) return 'prop';
  if (id >= 193 && id <= 200) return 'road';
  if (id >= 3 && id <= 5) return 'dirt';
  if (id >= 6 && id <= 7) return 'field';
  if (id >= 8 && id <= 10) return 'water';
  if (id >= LOCAL.ROAD_BASE && id < LOCAL.ROAD_BASE + 16) return 'road';
  if (id >= LOCAL.WALL_BASE && id < LOCAL.WALL_BASE + 16) return 'wall';
  if (id >= 48 && id <= 50) return 'tree';
  if (id >= 51 && id <= 53) return 'rock';
  if (BRIDGE_LOCALS.includes(id)) return 'bridge';
  if (id === LOCAL.GATE[0] || id === LOCAL.GATE[1]) return 'gate';
  if (id >= LOCAL.BUILDING_BASE && id < LOCAL.BUILDING_BASE + BUILDING_COLORS * PIECES_PER_COLOR) {
    return 'building';
  }
  return null;
}

/** All tile property rows, used when writing the Tiled tileset. */
export function buildTileProps(): Array<{ id: number; props: TileProps }> {
  const rows: Array<{ id: number; props: TileProps }> = [];
  for (let id = 0; id < TILESET_TILE_COUNT; id++) {
    const kind = kindOfLocal(id);
    if (!kind) continue;
    const props: TileProps = { kind, ...KIND_DEFAULTS[kind] };
    if (kind === 'building') {
      props.edges = PIECE_EDGES[(id - LOCAL.BUILDING_BASE) % PIECES_PER_COLOR];
      props.broken = Math.floor((id - LOCAL.BUILDING_BASE) / PIECES_PER_COLOR) === BROKEN_COLOR;
    }
    rows.push({ id, props });
  }
  return rows;
}

/** The healthy-coloured equivalent of a building tile gid (what the repair crew builds). */
export function healthyGid(gidValue: number, color: number): number {
  const piece = (gidValue - 1 - LOCAL.BUILDING_BASE) % PIECES_PER_COLOR;
  return buildingLocal(color % HEALTHY_COLORS, piece) + 1;
}

/**
 * A road tile with a zebra crossing on the side facing an intersection.
 * `side` is where the intersection is (0 east, 1 west, 2 south, 3 north); `lane` says which of
 * the two lanes of the two-wide road the tile is (0 = the lane that has its partner to the
 * south / east, 1 = to the north / west).
 */
export function crosswalkTile(side: number, lane: number): number {
  return LOCAL.CROSSWALK_BASE + side * 2 + lane;
}

/** The plain road mask a crosswalk tile was made from. */
export function crosswalkMask(local: number): number {
  const i = local - LOCAL.CROSSWALK_BASE;
  const side = Math.floor(i / 2);
  const lane = i % 2;
  if (side < 2) return NEIGHBOR.E | NEIGHBOR.W | (lane === 0 ? NEIGHBOR.S : NEIGHBOR.N);
  return NEIGHBOR.N | NEIGHBOR.S | (lane === 0 ? NEIGHBOR.E : NEIGHBOR.W);
}
