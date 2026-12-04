import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BuildingTracker, findBuildings } from '../src/logic/buildings';
import { generateTown } from '../src/logic/mapgen';
import { LOCAL, PIECES_PER_COLOR, Piece } from '../src/logic/tileset';
import { World, defaultTileDefs } from '../src/logic/world';
import { makeWorld } from './helpers';

/** Builds a world from explicit building pieces so tests can place neighbouring buildings. */
function pieceWorld(rows: (number | null)[][]): World {
  const h = rows.length;
  const w = rows[0].length;
  const ground = new Uint16Array(w * h).fill(LOCAL.GRASS[0] + 1);
  const structures = new Uint16Array(w * h);
  rows.forEach((row, y) =>
    row.forEach((piece, x) => {
      if (piece !== null) structures[y * w + x] = LOCAL.BUILDING_BASE + piece + 1;
    }),
  );
  return new World(w, h, 32, ground, structures, defaultTileDefs());
}

const { TL, T, TR, L, R, BL, B, BR } = Piece;
const N = null;

describe('findBuildings', () => {
  it('groups the squares of one building together', () => {
    const w = pieceWorld([
      [TL, T, TR],
      [BL, B, BR],
    ]);
    const found = findBuildings(w);
    assert.equal(found.length, 1);
    assert.equal(found[0].cells.length, 6);
    assert.equal(found[0].remaining, 6);
  });

  it('keeps two touching buildings separate, using each piece\'s edges', () => {
    // two 2x2 buildings side by side with no gap, and one stacked underneath
    const w = pieceWorld([
      [TL, TR, TL, TR],
      [BL, BR, BL, BR],
      [TL, TR, N, N],
      [BL, BR, N, N],
    ]);
    const found = findBuildings(w);
    assert.equal(found.length, 3);
    assert.deepEqual(
      found.map((b) => b.cells.length),
      [4, 4, 4],
    );
  });

  it('separates buildings of different colours that touch', () => {
    const second = PIECES_PER_COLOR; // next colour's TL
    const w = pieceWorld([
      [TL, TR, second + TL, second + TR],
      [BL, BR, second + BL, second + BR],
    ]);
    assert.equal(findBuildings(w).length, 2);
  });

  it('ignores trees, walls and other non-building structures', () => {
    const w = makeWorld(['.T.W.R']);
    assert.equal(findBuildings(w).length, 0);
  });

  it('finds the centre of a building in pixels', () => {
    const w = pieceWorld([
      [N, TL, TR],
      [N, BL, BR],
    ]);
    const [b] = findBuildings(w);
    assert.equal(b.x, 2 * 32); // between columns 1 and 2
    assert.equal(b.y, 1 * 32);
  });
});

describe('BuildingTracker', () => {
  const rows = [
    [TL, T, TR],
    [L, Piece.C, R],
    [BL, B, BR],
  ];

  it('only reports a building as destroyed when its last square falls', () => {
    const w = pieceWorld(rows);
    const t = new BuildingTracker(w);
    const cells: Array<[number, number]> = [];
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) cells.push([x, y]);
    cells.forEach(([x, y], i) => {
      const result = t.squareDemolished(x, y);
      if (i < cells.length - 1) assert.equal(result, null, `square ${i} is not the last`);
      else assert.ok(result && result.destroyed);
    });
  });

  it('does not report the same building twice', () => {
    const w = pieceWorld([[TL, TR], [BL, BR]]);
    const t = new BuildingTracker(w);
    t.squareDemolished(0, 0);
    t.squareDemolished(1, 0);
    t.squareDemolished(0, 1);
    assert.ok(t.squareDemolished(1, 1));
    assert.equal(t.squareDemolished(1, 1), null);
  });
});

describe('buildings in the generated map', () => {
  const { world } = generateTown(7);
  const buildings = findBuildings(world);

  it('finds exactly one building per top-left roof corner', () => {
    let corners = 0;
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        const id = world.structureAt(x, y) - 1;
        if (id >= LOCAL.BUILDING_BASE && id < LOCAL.TRAFFIC_LIGHT && (id - LOCAL.BUILDING_BASE) % PIECES_PER_COLOR === TL) corners++;
      }
    }
    assert.ok(corners >= 30);
    assert.equal(buildings.length, corners);
  });

  it('every building is a solid rectangle of squares', () => {
    for (const b of buildings) {
      const xs = b.cells.map((i) => i % world.width);
      const ys = b.cells.map((i) => Math.floor(i / world.width));
      const w = Math.max(...xs) - Math.min(...xs) + 1;
      const h = Math.max(...ys) - Math.min(...ys) + 1;
      assert.equal(w * h, b.cells.length, `building ${b.id} is not a full rectangle`);
      assert.ok(w >= 2 && h >= 2, 'buildings span several squares');
    }
  });
});
