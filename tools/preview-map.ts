/**
 * Renders public/assets/town.json with the generated tileset to preview/map.png
 * (no browser needed). Handy for checking the map after editing it in Tiled.
 *
 * Usage: npm run preview:map
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTiledMap } from '../src/logic/tiled';
import { TILESET_COLUMNS, TILE_SIZE } from '../src/logic/tileset';
import { PixelBuffer } from './pixel';
import { buildTileset, CAR_H, CAR_W, PERSON_SIZE, bulldozerSheet, carsSheet, peopleSheet } from './art';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const map = parseTiledMap(JSON.parse(readFileSync(join(root, 'public/assets/town.json'), 'utf8')));
const { world, spawns } = map;
const sheet = buildTileset();

const canvas = new PixelBuffer(world.width * TILE_SIZE, world.height * TILE_SIZE);
const drawTile = (gid: number, cx: number, cy: number) => {
  if (gid === 0) return;
  const id = gid - 1;
  const sx = (id % TILESET_COLUMNS) * TILE_SIZE;
  const sy = Math.floor(id / TILESET_COLUMNS) * TILE_SIZE;
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) canvas.set(cx * TILE_SIZE + x, cy * TILE_SIZE + y, sheet.get(sx + x, sy + y));
  }
};
for (let cy = 0; cy < world.height; cy++) {
  for (let cx = 0; cx < world.width; cx++) {
    drawTile(world.groundAt(cx, cy), cx, cy);
    drawTile(world.structureAt(cx, cy), cx, cy);
  }
}

const crop = (src: PixelBuffer, x: number, y: number, w: number, h: number) => {
  const out = new PixelBuffer(w, h);
  for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) out.set(xx, yy, src.get(x + xx, y + yy));
  return out;
};
const dozer = crop(bulldozerSheet(), 0, 0, 32, 24);
if (spawns.player) canvas.blit(dozer, Math.round(spawns.player.x - 16), Math.round(spawns.player.y - 12));
const people = peopleSheet();
spawns.people.forEach((p, i) =>
  canvas.blit(crop(people, (i % 6) * 2 * PERSON_SIZE, 0, PERSON_SIZE, PERSON_SIZE), Math.round(p.x - 6), Math.round(p.y - 6)),
);
const cars = carsSheet();
spawns.cars.forEach((p, i) =>
  canvas.blit(crop(cars, (i % 6) * CAR_W, 0, CAR_W, CAR_H), Math.round(p.x - CAR_W / 2), Math.round(p.y - CAR_H / 2)),
);

mkdirSync(join(root, 'preview'), { recursive: true });
writeFileSync(join(root, 'preview', 'map.png'), canvas.toPNG());
console.log('Wrote preview/map.png', canvas.w, 'x', canvas.h);
