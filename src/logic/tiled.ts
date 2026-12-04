import {
  TILESET_COLUMNS,
  TILESET_IMAGE,
  TILESET_NAME,
  TILESET_TILE_COUNT,
  TILE_SIZE,
  buildTileProps,
} from './tileset';
import { TILE_KINDS } from './types';
import type { TileKind, TileProps, TownDef, Vec2 } from './types';
import { TileDefs, World } from './world';

/**
 * Reading and writing Tiled (https://www.mapeditor.org) JSON maps.
 *
 * Map conventions:
 *  - tile layer "ground":     grass, dirt, water, fields
 *  - tile layer "structures": buildings, roads, walls, trees, rocks, bridges
 *  - object layer "spawns":   point objects with class "player", "person" or "car"
 *  - object layer "towns":    rectangles named after each town, with an int property "order" (1 = first)
 *    Towns after the first are sealed by "gate" tiles until the previous town is cleared.
 *  - the embedded tileset carries gameplay properties (kind, solid, demolishable, slow, toughness)
 */

export interface TiledProperty {
  name: string;
  type?: string;
  value: unknown;
}

export interface TiledObject {
  id: number;
  name: string;
  type?: string;
  class?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  visible: boolean;
  point?: boolean;
  properties?: TiledProperty[];
}

export interface TiledLayer {
  id: number;
  name: string;
  type: 'tilelayer' | 'objectgroup' | string;
  data?: number[] | string;
  objects?: TiledObject[];
  width?: number;
  height?: number;
  opacity: number;
  visible: boolean;
  x: number;
  y: number;
  draworder?: string;
}

export interface TiledTileset {
  firstgid: number;
  name: string;
  image: string;
  imagewidth: number;
  imageheight: number;
  tilewidth: number;
  tileheight: number;
  tilecount: number;
  columns: number;
  margin: number;
  spacing: number;
  tiles?: Array<{ id: number; properties?: TiledProperty[] }>;
}

export interface TiledMapJson {
  type: 'map';
  version: string;
  tiledversion: string;
  orientation: 'orthogonal';
  renderorder: 'right-down';
  infinite: boolean;
  compressionlevel: number;
  width: number;
  height: number;
  tilewidth: number;
  tileheight: number;
  nextlayerid: number;
  nextobjectid: number;
  layers: TiledLayer[];
  tilesets: TiledTileset[];
  properties?: TiledProperty[];
}

export interface Spawns {
  player: Vec2 | null;
  people: Vec2[];
  cars: Vec2[];
}

export interface MapData {
  world: World;
  spawns: Spawns;
  /** Named town areas in unlock order. Optional: a map without towns has no locked areas. */
  towns?: TownDef[];
}

const GID_MASK = 0x1fffffff; // strip Tiled's flip/rotate flag bits

function propsToRecord(list: TiledProperty[] | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of list ?? []) out[p.name] = p.value;
  return out;
}

const isKind = (v: unknown): v is TileKind => TILE_KINDS.includes(v as TileKind);

function readTileLayer(map: TiledMapJson, name: string): Uint16Array {
  const layer = map.layers.find((l) => l.type === 'tilelayer' && l.name === name);
  if (!layer) throw new Error(`Map is missing the tile layer "${name}"`);
  if (!Array.isArray(layer.data)) {
    throw new Error(
      `Tile layer "${name}" is not stored as plain data. In Tiled set Map properties > Tile Layer Format to "CSV".`,
    );
  }
  if (layer.data.length !== map.width * map.height) {
    throw new Error(`Tile layer "${name}" has ${layer.data.length} cells, expected ${map.width * map.height}`);
  }
  return Uint16Array.from(layer.data, (v) => v & GID_MASK);
}

function readSpawns(map: TiledMapJson): Spawns {
  const spawns: Spawns = { player: null, people: [], cars: [] };
  const layer = map.layers.find((l) => l.type === 'objectgroup' && l.name.toLowerCase() === 'spawns');
  for (const o of layer?.objects ?? []) {
    const label = (o.class || o.type || o.name || '').toLowerCase();
    // Point objects use x/y directly; rectangles use their centre.
    const pos = o.point || !o.width || !o.height ? { x: o.x, y: o.y } : { x: o.x + o.width / 2, y: o.y + o.height / 2 };
    if (label === 'player') spawns.player = pos;
    else if (label === 'person' || label === 'people' || label === 'npc') spawns.people.push(pos);
    else if (label === 'car') spawns.cars.push(pos);
  }
  return spawns;
}

function readTowns(map: TiledMapJson): TownDef[] {
  const layer = map.layers.find((l) => l.type === 'objectgroup' && l.name.toLowerCase() === 'towns');
  const ts = map.tilewidth;
  const towns: TownDef[] = [];
  (layer?.objects ?? []).forEach((o, i) => {
    if (!o.width || !o.height) return; // towns must be rectangles
    const props = propsToRecord(o.properties);
    towns.push({
      order: typeof props.order === 'number' ? props.order : i + 1,
      name: o.name || `Town ${i + 1}`,
      x0: Math.floor(o.x / ts),
      y0: Math.floor(o.y / ts),
      x1: Math.ceil((o.x + o.width) / ts) - 1,
      y1: Math.ceil((o.y + o.height) / ts) - 1,
    });
  });
  return towns.sort((a, b) => a.order - b.order);
}

export function parseTiledMap(json: unknown): MapData {
  const map = json as TiledMapJson;
  if (!map || typeof map !== 'object' || !Array.isArray(map.layers) || !Array.isArray(map.tilesets)) {
    throw new Error('Not a Tiled JSON map');
  }
  if (map.infinite) throw new Error('Infinite maps are not supported (turn off "Infinite" in the map properties)');
  if (map.tilewidth !== map.tileheight) throw new Error('Tiles must be square');

  const defs = new TileDefs();
  for (const ts of map.tilesets) {
    for (const tile of ts.tiles ?? []) {
      const p = propsToRecord(tile.properties);
      if (!isKind(p.kind)) continue;
      const demolishable = p.demolishable === true;
      const props: TileProps = {
        kind: p.kind,
        solid: p.solid === true,
        demolishable,
        slow: typeof p.slow === 'number' ? p.slow : 1,
        toughness: typeof p.toughness === 'number' ? p.toughness : demolishable ? 0.5 : 0,
        edges: typeof p.edges === 'number' ? p.edges : 0,
        broken: p.broken === true,
      };
      defs.set(ts.firstgid + tile.id, props);
    }
  }

  const world = new World(
    map.width,
    map.height,
    map.tilewidth,
    readTileLayer(map, 'ground'),
    readTileLayer(map, 'structures'),
    defs,
  );
  return { world, spawns: readSpawns(map), towns: readTowns(map) };
}

export function exportTiledMap(data: MapData): TiledMapJson {
  const { world, spawns } = data;
  const towns = data.towns ?? [];
  const rows = Math.ceil(TILESET_TILE_COUNT / TILESET_COLUMNS);

  const tileLayer = (id: number, name: string, cells: Uint16Array): TiledLayer => ({
    id,
    name,
    type: 'tilelayer',
    width: world.width,
    height: world.height,
    data: Array.from(cells),
    opacity: 1,
    visible: true,
    x: 0,
    y: 0,
  });

  let nextObjectId = 1;
  const point = (kind: string, p: Vec2): TiledObject => ({
    id: nextObjectId++,
    name: '',
    type: kind,
    class: kind,
    x: Math.round(p.x),
    y: Math.round(p.y),
    width: 0,
    height: 0,
    rotation: 0,
    visible: true,
    point: true,
  });
  const objects: TiledObject[] = [];
  if (spawns.player) objects.push(point('player', spawns.player));
  for (const p of spawns.people) objects.push(point('person', p));
  for (const p of spawns.cars) objects.push(point('car', p));

  const townObjects: TiledObject[] = towns.map((t) => ({
    id: nextObjectId++,
    name: t.name,
    type: 'town',
    class: 'town',
    x: t.x0 * world.tileSize,
    y: t.y0 * world.tileSize,
    width: (t.x1 - t.x0 + 1) * world.tileSize,
    height: (t.y1 - t.y0 + 1) * world.tileSize,
    rotation: 0,
    visible: true,
    properties: [{ name: 'order', type: 'int', value: t.order }],
  }));

  return {
    type: 'map',
    version: '1.10',
    tiledversion: '1.10.2',
    orientation: 'orthogonal',
    renderorder: 'right-down',
    infinite: false,
    compressionlevel: -1,
    width: world.width,
    height: world.height,
    tilewidth: world.tileSize,
    tileheight: world.tileSize,
    nextlayerid: 5,
    nextobjectid: nextObjectId,
    layers: [
      tileLayer(1, 'ground', world.ground),
      tileLayer(2, 'structures', world.structures),
      {
        id: 3,
        name: 'spawns',
        type: 'objectgroup',
        objects,
        opacity: 1,
        visible: true,
        x: 0,
        y: 0,
        draworder: 'topdown',
      },
      {
        id: 4,
        name: 'towns',
        type: 'objectgroup',
        objects: townObjects,
        opacity: 1,
        visible: true,
        x: 0,
        y: 0,
        draworder: 'topdown',
      },
    ],
    tilesets: [
      {
        firstgid: 1,
        name: TILESET_NAME,
        image: TILESET_IMAGE,
        imagewidth: TILESET_COLUMNS * TILE_SIZE,
        imageheight: rows * TILE_SIZE,
        tilewidth: TILE_SIZE,
        tileheight: TILE_SIZE,
        tilecount: TILESET_TILE_COUNT,
        columns: TILESET_COLUMNS,
        margin: 0,
        spacing: 0,
        tiles: buildTileProps().map(({ id, props }) => ({
          id,
          properties: [
            { name: 'kind', type: 'string', value: props.kind },
            { name: 'solid', type: 'bool', value: props.solid },
            { name: 'demolishable', type: 'bool', value: props.demolishable },
            { name: 'slow', type: 'float', value: props.slow },
            { name: 'toughness', type: 'float', value: props.toughness },
            ...(props.kind === 'building'
              ? [
                  { name: 'edges', type: 'int', value: props.edges },
                  { name: 'broken', type: 'bool', value: props.broken === true },
                ]
              : []),
          ],
        })),
      },
    ],
  };
}
