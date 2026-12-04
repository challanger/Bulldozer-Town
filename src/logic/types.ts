export type TileKind =
  | 'grass'
  | 'dirt'
  | 'field'
  | 'water'
  | 'rock'
  | 'road'
  | 'wall'
  | 'tree'
  | 'building'
  | 'bridge'
  | 'gate'
  | 'paved'
  | 'prop';

export const TILE_KINDS: readonly TileKind[] = [
  'grass',
  'dirt',
  'field',
  'water',
  'rock',
  'road',
  'wall',
  'tree',
  'building',
  'bridge',
  'gate',
  'paved',
  'prop',
];

/**
 * Gameplay properties of a tile. These are stored as custom properties on each
 * tile in the Tiled tileset, so they can be edited in Tiled.
 */
export interface TileProps {
  kind: TileKind;
  /** Blocks the bulldozer completely. */
  solid: boolean;
  /** Can be knocked down by the blade. */
  demolishable: boolean;
  /** Speed multiplier while the bulldozer pushes through this tile (1 = no slowdown). */
  slow: number;
  /** Seconds of pushing needed to demolish. */
  toughness: number;
  /**
   * Building pieces only: bitmask of the sides (N=1, E=2, S=4, W=8) where the
   * building ENDS. Two neighbouring building tiles belong to the same building
   * unless one of them has an edge facing the other.
   */
  edges: number;
  /** Building pieces only: a derelict, falling-down building (the only kind that earns coins). */
  broken?: boolean;
}

/** A named town area (a rectangle of cells, inclusive). Towns unlock in `order`. */
export interface TownDef {
  order: number;
  name: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface CellPos {
  cx: number;
  cy: number;
}

export type LayerName = 'ground' | 'structures';

export interface TileChange {
  cx: number;
  cy: number;
  layer: LayerName;
  /** Tiled gid to place. 0 clears the cell. */
  gid: number;
}
