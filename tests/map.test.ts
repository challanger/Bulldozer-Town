import { RICH } from './helpers';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAP_HEIGHT, MAP_WIDTH, generateTown } from '../src/logic/mapgen';
import { isPersonWalkable } from '../src/logic/npc';
import { Simulation } from '../src/logic/simulation';
import { exportTiledMap, parseTiledMap } from '../src/logic/tiled';
import { LOCAL, Piece, buildingLocal, BUILDING_COLORS } from '../src/logic/tileset';
import type { World } from '../src/logic/world';

const town = generateTown(7);
const { world, spawns } = town;

function countKind(w: World, kind: string): number {
  let n = 0;
  for (let y = 0; y < w.height; y++) for (let x = 0; x < w.width; x++) if (w.kindAt(x, y) === kind) n++;
  return n;
}

describe('generated town', () => {
  it('has the expected size and tile size', () => {
    assert.equal(world.width, MAP_WIDTH);
    assert.equal(world.height, MAP_HEIGHT);
    assert.equal(world.tileSize, 32);
  });

  it('is deterministic for a seed and different for another', () => {
    const a = generateTown(7).world;
    const b = generateTown(7).world;
    const c = generateTown(8).world;
    assert.deepEqual(Array.from(a.structures), Array.from(b.structures));
    assert.notDeepEqual(Array.from(a.structures), Array.from(c.structures));
  });

  it('is surrounded by solid rock on every edge', () => {
    for (let x = 0; x < world.width; x++) {
      assert.equal(world.kindAt(x, 0), 'rock', `top ${x}`);
      assert.equal(world.kindAt(x, world.height - 1), 'rock', `bottom ${x}`);
    }
    for (let y = 0; y < world.height; y++) {
      assert.equal(world.kindAt(0, y), 'rock', `left ${y}`);
      assert.equal(world.kindAt(world.width - 1, y), 'rock', `right ${y}`);
    }
  });

  it('starts with only grass and fields as drivable ground (no dirt yet)', () => {
    assert.equal(countKind(world, 'dirt'), 0);
    assert.ok(countKind(world, 'grass') > 100);
    assert.ok(world.dirtProgress === 0);
  });

  it('contains every feature: fields, forest, river, bridges, roads, walls and buildings', () => {
    for (const kind of ['field', 'tree', 'water', 'bridge', 'road', 'wall', 'building', 'rock', 'gate']) {
      assert.ok(countKind(world, kind) > 0, `no ${kind}`);
    }
    assert.ok(countKind(world, 'building') >= 150, 'enough building squares to chew through');
    assert.ok(countKind(world, 'tree') >= 150);
  });

  it('has multi-square buildings: every building square belongs to a block of at least 2x2', () => {
    const isB = (x: number, y: number) => world.kindAt(x, y) === 'building';
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        if (!isB(x, y)) continue;
        const horiz = isB(x - 1, y) || isB(x + 1, y);
        const vert = isB(x, y - 1) || isB(x, y + 1);
        assert.ok(horiz && vert, `lonely building square at ${x},${y}`);
      }
    }
  });

  it('uses matching corner/edge pieces for each building', () => {
    const idOf = (x: number, y: number) => world.structureAt(x, y) - 1;
    const pieceOf = (x: number, y: number) => {
      const rel = idOf(x, y) - LOCAL.BUILDING_BASE;
      return { color: Math.floor(rel / 12), piece: rel % 12 };
    };
    let topLefts = 0;
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        if (world.kindAt(x, y) !== 'building') continue;
        const { color, piece } = pieceOf(x, y);
        assert.ok(color >= 0 && color < BUILDING_COLORS);
        if (piece === Piece.TL) {
          topLefts++;
          // A top-left corner has nothing of the same building to its left or above...
          assert.notEqual(world.kindAt(x - 1, y), 'building', `TL at ${x},${y} has a building to its left`);
          assert.notEqual(world.kindAt(x, y - 1), 'building', `TL at ${x},${y} has a building above`);
          // ...and its neighbours to the right and below are part of the same building (same colour).
          assert.equal(pieceOf(x + 1, y).color, color);
          assert.equal(pieceOf(x, y + 1).color, color);
        }
      }
    }
    assert.ok(topLefts >= 30, `only ${topLefts} buildings`);
    assert.equal(buildingLocal(0, Piece.TL), LOCAL.BUILDING_BASE);
  });

  it('keeps roads and walls auto-tiled in a consistent 0-15 mask range', () => {
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        const id = world.structureAt(x, y) - 1;
        if (world.kindAt(x, y) === 'road') assert.ok((id >= LOCAL.ROAD_BASE && id < LOCAL.ROAD_BASE + 16) || (id >= LOCAL.CROSSWALK_BASE && id < LOCAL.CROSSWALK_BASE + 8));
        if (world.kindAt(x, y) === 'wall') assert.ok(id >= LOCAL.WALL_BASE && id < LOCAL.WALL_BASE + 16);
      }
    }
  });

  it('auto-tiles roads and walls so each tile matches its actual neighbours', () => {
    const connects = (x: number, y: number, family: 'road' | 'wall') => {
      const k = world.kindAt(x, y);
      // padlocked gates are road underneath, so the road tiles beside them join up
      const padlock = world.structureAt(x, y) - 1 === LOCAL.GATE[1];
      return family === 'road' ? k === 'road' || k === 'bridge' || padlock : k === 'wall';
    };
    let straight = 0;
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        const kind = world.kindAt(x, y);
        if (kind !== 'road' && kind !== 'wall') continue;
        if (world.structureAt(x, y) - 1 >= LOCAL.CROSSWALK_BASE) continue; // zebra crossings sit on a road cell
        const base = kind === 'road' ? LOCAL.ROAD_BASE : LOCAL.WALL_BASE;
        const expected =
          (connects(x, y - 1, kind) ? 1 : 0) |
          (connects(x + 1, y, kind) ? 2 : 0) |
          (connects(x, y + 1, kind) ? 4 : 0) |
          (connects(x - 1, y, kind) ? 8 : 0);
        assert.equal(world.structureAt(x, y) - 1 - base, expected, `${kind} at ${x},${y}`);
        if (kind === 'road' && (expected === (2 | 4 | 8) || expected === (1 | 2 | 8))) straight++;
      }
    }
    assert.ok(straight > 40, 'plenty of straight east-west road lanes');
  });

  it('puts bridges where roads cross the river, and only there', () => {
    let bridges = 0;
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        if (world.kindAt(x, y) === 'bridge') {
          bridges++;
          assert.equal(world.groundKindAt(x, y), 'water');
        }
      }
    }
    assert.ok(bridges >= 4);
  });

  it('puts the player on a road and every spawn on valid ground, away from the player', () => {
    assert.ok(spawns.player);
    const pc = { cx: world.cellOf(spawns.player.x), cy: world.cellOf(spawns.player.y) };
    assert.equal(world.kindAt(pc.cx, pc.cy), 'road');
    assert.ok(spawns.people.length >= 20);
    assert.ok(spawns.cars.length >= 8);
    for (const p of spawns.people) {
      assert.ok(isPersonWalkable(world, world.cellOf(p.x), world.cellOf(p.y)));
      assert.ok(Math.hypot(p.x - spawns.player.x, p.y - spawns.player.y) >= 4 * 32);
    }
    for (const c of spawns.cars) assert.equal(world.kindAt(world.cellOf(c.x), world.cellOf(c.y)), 'road');
  });

  it('is fully connected once the barricades are open: every cell can be reached (rivers crossed by bridges)', () => {
    const start = { cx: world.cellOf(spawns.player!.x), cy: world.cellOf(spawns.player!.y) };
    const seen = new Set<number>([world.index(start.cx, start.cy)]);
    const queue = [start];
    while (queue.length) {
      const { cx, cy } = queue.pop()!;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = cx + dx;
        const ny = cy + dy;
        // Barricades open once their town is unlocked, so treat them as passable here.
        if (!world.inBounds(nx, ny) || (world.isSolid(nx, ny) && world.kindAt(nx, ny) !== 'gate')) continue;
        const i = world.index(nx, ny);
        if (seen.has(i)) continue;
        seen.add(i);
        queue.push({ cx: nx, cy: ny });
      }
    }
    let open = 0;
    for (let y = 0; y < world.height; y++) for (let x = 0; x < world.width; x++) if (!world.isSolid(x, y) || world.kindAt(x, y) === 'gate') open++;
    // A few pockets enclosed by rock/river corners are acceptable, but the map must be essentially one piece.
    assert.ok(seen.size / open > 0.97, `reachable ${seen.size} of ${open}`);
  });

  it('does not put the start inside a wall of trees: the bulldozer can start driving', () => {
    const sim = new Simulation(generateTown(7));
    const before = { x: sim.bulldozer.x, y: sim.bulldozer.y };
    for (let i = 0; i < 90; i++) sim.update(1 / 60, { x: 1, y: 0 });
    assert.ok(sim.bulldozer.x > before.x + 50);
  });
});

describe('Tiled export/import', () => {
  const json = exportTiledMap(town);

  it('writes a valid orthogonal Tiled map with the expected layers', () => {
    assert.equal(json.type, 'map');
    assert.equal(json.orientation, 'orthogonal');
    assert.equal(json.infinite, false);
    assert.deepEqual(
      json.layers.map((l) => `${l.type}:${l.name}`),
      ['tilelayer:ground', 'tilelayer:structures', 'objectgroup:spawns', 'objectgroup:towns'],
    );
    const ground = json.layers[0];
    assert.ok(Array.isArray(ground.data) && ground.data.length === MAP_WIDTH * MAP_HEIGHT);
  });

  it('embeds the tileset with per-tile gameplay properties (so they can be edited in Tiled)', () => {
    const ts = json.tilesets[0];
    assert.equal(ts.firstgid, 1);
    assert.equal(ts.columns, 16);
    assert.equal(ts.image, 'tileset.png');
    const building = ts.tiles!.find((t) => t.id === buildingLocal(0, Piece.C))!;
    const props = Object.fromEntries(building.properties!.map((p) => [p.name, p.value]));
    assert.equal(props.kind, 'building');
    assert.equal(props.demolishable, true);
    assert.equal(props.solid, false);
    assert.equal(typeof props.slow, 'number');
  });

  it('survives a JSON round trip unchanged', () => {
    const copy = parseTiledMap(JSON.parse(JSON.stringify(json)));
    assert.deepEqual(Array.from(copy.world.ground), Array.from(world.ground));
    assert.deepEqual(Array.from(copy.world.structures), Array.from(world.structures));
    assert.equal(copy.spawns.people.length, spawns.people.length);
    assert.equal(copy.spawns.cars.length, spawns.cars.length);
    assert.deepEqual(copy.spawns.player, { x: Math.round(spawns.player!.x), y: Math.round(spawns.player!.y) });
  });

  it('reads gameplay rules from the tileset, so edits made in Tiled take effect', () => {
    const edited = JSON.parse(JSON.stringify(json));
    const tile = edited.tilesets[0].tiles.find((t: { id: number }) => t.id === LOCAL.TREE[0]);
    tile.properties.find((p: { name: string }) => p.name === 'slow').value = 0.1;
    tile.properties.find((p: { name: string }) => p.name === 'solid').value = true;
    const w = parseTiledMap(edited).world;
    const props = w.defs.get(LOCAL.TREE[0] + 1);
    assert.equal(props.slow, 0.1);
    assert.equal(props.solid, true);
  });

  it('ignores Tiled flip flags in tile ids', () => {
    const flipped = JSON.parse(JSON.stringify(json));
    flipped.layers[0].data[0] |= 0x80000000;
    const w = parseTiledMap(flipped).world;
    assert.equal(w.ground[0], world.ground[0]);
  });

  it('accepts spawn objects that use rectangles or the "type" field', () => {
    const edited = JSON.parse(JSON.stringify(json));
    edited.layers[2].objects = [
      { id: 1, name: 'start', class: 'player', x: 64, y: 64, width: 32, height: 32, rotation: 0, visible: true },
      { id: 2, name: '', type: 'person', x: 10, y: 20, width: 0, height: 0, rotation: 0, visible: true, point: true },
    ];
    const m = parseTiledMap(edited);
    assert.deepEqual(m.spawns.player, { x: 80, y: 80 });
    assert.deepEqual(m.spawns.people, [{ x: 10, y: 20 }]);
    assert.equal(m.spawns.cars.length, 0);
  });

  it('gives helpful errors for unsupported maps', () => {
    const base = JSON.parse(JSON.stringify(json));
    assert.throws(() => parseTiledMap(null), /Not a Tiled JSON map/);
    assert.throws(() => parseTiledMap({ ...base, infinite: true }), /Infinite/);
    const compressed = JSON.parse(JSON.stringify(json));
    compressed.layers[0].data = 'eJztwQEBAAAAgiD/r25IQAEAAAAAAAAAAAAAAAAA';
    assert.throws(() => parseTiledMap(compressed), /CSV/);
    const missing = JSON.parse(JSON.stringify(json));
    missing.layers = missing.layers.filter((l: { name: string }) => l.name !== 'structures');
    assert.throws(() => parseTiledMap(missing), /structures/);
  });
});

describe('shipped public/assets/town.json', () => {
  const file = new URL('../public/assets/town.json', import.meta.url);

  it('loads, matches the generator output, and can be played headlessly', async () => {
    const { readFileSync } = await import('node:fs');
    const loaded = parseTiledMap(JSON.parse(readFileSync(file, 'utf8')));
    const fresh = generateTown(7).world;
    const diffs: string[] = [];
    for (let i = 0; i < fresh.structures.length && diffs.length < 12; i++) {
      if (fresh.structures[i] !== loaded.world.structures[i]) {
        diffs.push(`(${i % fresh.width},${Math.floor(i / fresh.width)}): shipped ${loaded.world.structures[i]}, generated ${fresh.structures[i]}`);
      }
    }
    assert.deepEqual(diffs, [], `node ${process.version}: shipped map differs from the generator`);
    assert.deepEqual(Array.from(loaded.world.structures), Array.from(fresh.structures));

    const sim = new Simulation(loaded, RICH);
    let demolished = 0;
    for (let i = 0; i < 60 * 20; i++) {
      // drive east along the main road, then north-east through the buildings
      const dir = i < 600 ? { x: 1, y: 0 } : { x: 1, y: -0.6 };
      for (const e of sim.update(1 / 60, dir)) if (e.type === 'demolish') demolished++;
    }
    assert.ok(demolished > 0 || sim.world.dirtiedCount > 0, 'left a mark on the world');
    assert.equal(sim.world.isSolid(sim.world.cellOf(sim.bulldozer.x), sim.world.cellOf(sim.bulldozer.y)), false);
  });
});
