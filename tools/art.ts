import { hash2 } from '../src/logic/rng';
import {
  BROKEN_COLOR,
  BUILDING_COLORS,
  BUSINESS_COLORS,
  CHURCH_COLOR,
  GROCERY_COLOR,
  LOCAL,
  NEIGHBOR,
  PIECES_PER_COLOR,
  Piece,
  SCHOOL_COLOR,
  TILESET_COLUMNS,
  TILESET_TILE_COUNT,
  TILE_SIZE,
  buildingLocal,
  crosswalkMask,
  crosswalkTile,
} from '../src/logic/tileset';
import { PixelBuffer, rgb, shade } from './pixel';

/**
 * All artwork is drawn procedurally so the project has no binary art
 * dependencies. Run `npm run assets` to regenerate tileset.png and the sprite
 * sheets; replace the PNGs with hand-drawn art any time (keep the same layout).
 */

const S = TILE_SIZE;
const T = (): PixelBuffer => new PixelBuffer(S, S);

function speckle(b: PixelBuffer, base: number, dark: number, light: number, seed: number, pd = 0.14, pl = 0.1): void {
  for (let y = 0; y < b.h; y++) {
    for (let x = 0; x < b.w; x++) {
      const h = hash2(x, y, seed);
      b.set(x, y, rgb(h < pd ? dark : h > 1 - pl ? light : base));
    }
  }
}

// ---------------------------------------------------------------- ground ---

function grass(variant: number): PixelBuffer {
  const b = T();
  speckle(b, 0x4c9b3b, 0x428f33, 0x5cae48, 100 + variant);
  for (let i = 0; i < 6; i++) {
    const x = 2 + Math.floor(hash2(i, variant, 5) * 27);
    const y = 3 + Math.floor(hash2(i, variant, 6) * 26);
    const c = rgb(0x377c2c);
    b.set(x, y, c);
    b.set(x - 1, y - 1, c);
    b.set(x + 1, y - 1, c);
    b.set(x, y - 2, rgb(0x6cc055));
  }
  if (variant === 2) {
    for (let i = 0; i < 3; i++) {
      const x = 4 + Math.floor(hash2(i, 9, 7) * 24);
      const y = 4 + Math.floor(hash2(i, 9, 8) * 24);
      b.set(x, y, rgb(0xf4e04d));
      b.set(x + 1, y, rgb(0xf4e04d));
      b.set(x, y + 1, rgb(0xffffff));
    }
  }
  return b;
}

/** Park lawn: 0 = flower meadow, 1 = neatly mown stripes. */
function parkLawn(variant: number): PixelBuffer {
  const b = T();
  speckle(b, 0x58a845, 0x4c9b3b, 0x6ac055, 140 + variant, 0.1, 0.12);
  if (variant === 1) {
    for (let y = 0; y < S; y += 8) b.rect(0, y, S, 4, rgb(0x62b34d));
    for (let i = 0; i < 4; i++) b.set(3 + Math.floor(hash2(i, 1, 71) * 26), 3 + Math.floor(hash2(i, 2, 71) * 26), rgb(0xffffff));
  } else {
    const colors = [0xf4e04d, 0xffffff, 0xf08cb4, 0xb48cf0, 0xff9a5a];
    for (let i = 0; i < 12; i++) {
      const x = 2 + Math.floor(hash2(i, 3, 61) * 27);
      const y = 2 + Math.floor(hash2(i, 4, 61) * 27);
      const c = rgb(colors[i % colors.length]);
      b.set(x, y, c);
      b.set(x + 1, y, c);
      b.set(x, y + 1, rgb(0x3a8a30));
    }
  }
  return b;
}

function dirt(variant: number): PixelBuffer {
  const b = T();
  speckle(b, 0x8d5d36, 0x7a4d2b, 0x9e6c40, 200 + variant, 0.18, 0.12);
  for (let i = 0; i < 4; i++) {
    const x = 2 + Math.floor(hash2(i, variant, 15) * 26);
    const y = 2 + Math.floor(hash2(i, variant, 16) * 27);
    b.rect(x, y, 2, 1, rgb(0x9a8f84));
    b.set(x, y - 1, rgb(0xb8aea3));
    b.rect(x, y + 1, 2, 1, rgb(0x6d625a));
  }
  // faint tyre-track lines so a trail reads as "driven over"
  for (let x = 0; x < S; x++) {
    if (hash2(x, variant, 17) < 0.5) b.set(x, 9 + variant, rgb(0x73482a));
    if (hash2(x, variant, 18) < 0.5) b.set(x, 22 - variant, rgb(0x73482a));
  }
  return b;
}

function field(variant: number): PixelBuffer {
  const b = T();
  const ripe = variant === 1;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const a = ripe ? x : y; // rows run horizontally for 0, vertically for 1
      const m = a % 8;
      const base = m < 2 ? 0x84583a : m < 6 ? 0x6e4829 : 0x5e3b20;
      const n = hash2(x, y, 300 + variant);
      b.set(x, y, rgb(n < 0.12 ? shade(base, -0.12) : n > 0.9 ? shade(base, 0.1) : base));
    }
  }
  for (let row = 0; row < 4; row++) {
    for (let k = 0; k < 8; k++) {
      const along = k * 4 + 1 + (row % 2);
      const across = row * 8 + 3;
      const px = ripe ? across : along;
      const py = ripe ? along : across;
      const c1 = ripe ? 0xd8b64a : 0x5fae45;
      const c2 = ripe ? 0xf4de7a : 0x8ad465;
      b.rect(px, py, 2, 2, rgb(c1));
      b.set(px, py, rgb(c2));
    }
  }
  return b;
}

function water(variant: number): PixelBuffer {
  const b = T();
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const v = Math.sin(((2 * x + y + variant * 7) / 32) * Math.PI * 2) + Math.sin(((x - 2 * y) / 32) * Math.PI * 2);
      const n = hash2(x, y, 400 + variant);
      let c = 0x2e78c0;
      if (v > 1.5) c = 0x4a96d8;
      else if (v < -1.5) c = 0x2569ac;
      if (n < 0.05) c = shade(c, -0.08);
      b.set(x, y, rgb(c));
    }
  }
  for (let i = 0; i < 4; i++) {
    const x = Math.floor(hash2(i, variant, 41) * 24);
    const y = 2 + Math.floor(hash2(i, variant, 42) * 28);
    b.rect(x, y, 4 + (i % 2) * 2, 1, rgb(0x9ad6f6));
    b.rect(x + 2, y + 1, 3, 1, rgb(0x6fb7e8));
  }
  return b;
}

// -------------------------------------------------------------- structures ---

function rock(variant: number): PixelBuffer {
  const b = T();
  speckle(b, 0x5d6169, 0x50545b, 0x6b6f78, 500 + variant, 0.2, 0.1);
  const count = 4 + variant;
  for (let i = 0; i < count; i++) {
    const r = 5 + Math.floor(hash2(i, variant, 51) * 5);
    const cx = r + 1 + Math.floor(hash2(i, variant, 52) * (S - 2 * r - 2));
    const cy = r + 1 + Math.floor(hash2(i, variant, 53) * (S - 2 * r - 2));
    b.circle(cx + 1, cy + 2, r, rgb(0x3f4248));
    b.circle(cx, cy, r, rgb(0x7d828b));
    b.circle(cx - 1, cy - 1, r - 2, rgb(0x8f959e));
    b.circle(cx - 2, cy - 2, Math.max(1, Math.floor(r / 2.4)), rgb(0xadb3bc));
    b.line(cx + r - 2, cy - 2, cx + r - 2, cy + 2, rgb(0x666b73));
  }
  return b;
}

function tree(variant: number): PixelBuffer {
  const b = T();
  b.ellipse(18, 21, 12, 8, rgb(0x000000, 70));
  if (variant === 1) {
    // pine: dark star
    b.circle(16, 15, 12, rgb(0x163f27));
    b.circle(16, 15, 11, rgb(0x1f5a35));
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      b.line(16, 15, 16 + Math.cos(a) * 10, 15 + Math.sin(a) * 10, rgb(0x2f7a45));
      b.line(16, 14, 16 + Math.cos(a + 0.4) * 7, 14 + Math.sin(a + 0.4) * 7, rgb(0x3a8e52));
    }
    b.circle(16, 15, 3, rgb(0x2f7a45));
    b.circle(15, 14, 1.5, rgb(0x5cb06f));
    return b;
  }
  const autumn = variant === 2;
  const pal = autumn
    ? { dark: 0x7a3414, mid: 0xb4561f, light: 0xd9822b, hi: 0xf0b040, out: 0x4a1f0c }
    : { dark: 0x2b6a2a, mid: 0x3a8a34, light: 0x4d9f40, hi: 0x6cc055, out: 0x1d4a1e };
  b.circle(16, 15, 13, rgb(pal.out));
  b.circle(16, 15, 12, rgb(pal.dark));
  b.circle(12, 12, 7, rgb(pal.mid));
  b.circle(20, 13, 7, rgb(pal.mid));
  b.circle(16, 19, 7, rgb(pal.mid));
  b.circle(12, 10, 5, rgb(pal.light));
  b.circle(19, 11, 4, rgb(pal.light));
  b.circle(11, 9, 2.5, rgb(pal.hi));
  b.circle(18, 10, 1.8, rgb(pal.hi));
  for (let i = 0; i < 40; i++) {
    const x = 4 + Math.floor(hash2(i, variant, 61) * 24);
    const y = 3 + Math.floor(hash2(i, variant, 62) * 24);
    if (Math.hypot(x - 16, y - 15) > 11) continue;
    const n = hash2(i, variant, 63);
    b.set(x, y, rgb(n < 0.5 ? pal.dark : pal.hi));
  }
  return b;
}

function road(mask: number): PixelBuffer {
  const b = T();
  speckle(b, 0x4b4e57, 0x44474f, 0x53565f, 600, 0.15, 0.1);
  const curb = (x: number, y: number, w: number, h: number, edge: 'n' | 'e' | 's' | 'w') => {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const n = hash2(xx, yy, 601);
        b.set(xx, yy, rgb(n < 0.2 ? 0xb4b0a4 : 0xc4c0b4));
      }
    }
    // darker kerb line where the sidewalk meets the asphalt
    if (edge === 'n') b.rect(x, y + h - 1, w, 1, rgb(0x8f8b80));
    if (edge === 's') b.rect(x, y, w, 1, rgb(0x8f8b80));
    if (edge === 'w') b.rect(x + w - 1, y, 1, h, rgb(0x8f8b80));
    if (edge === 'e') b.rect(x, y, 1, h, rgb(0x8f8b80));
  };
  if (!(mask & NEIGHBOR.N)) curb(0, 0, S, 5, 'n');
  if (!(mask & NEIGHBOR.S)) curb(0, S - 5, S, 5, 's');
  if (!(mask & NEIGHBOR.W)) curb(0, 0, 5, S, 'w');
  if (!(mask & NEIGHBOR.E)) curb(S - 5, 0, 5, S, 'e');

  // Roads are two tiles wide: each tile is one lane, and the dashed centre line runs along the
  // edge it shares with the other lane (the two halves together make a 2px line).
  const n = (mask & NEIGHBOR.N) !== 0;
  const e = (mask & NEIGHBOR.E) !== 0;
  const s = (mask & NEIGHBOR.S) !== 0;
  const w = (mask & NEIGHBOR.W) !== 0;
  const dash = rgb(0xe5c43c);
  if (e && w && n !== s) {
    // east-west road: the line is on the south edge of the top lane / north edge of the bottom lane
    const y = s ? S - 1 : 0;
    for (let x = 0; x < S; x++) if (x % 8 < 4) b.set(x, y, dash);
  }
  if (n && s && e !== w) {
    const x = e ? S - 1 : 0;
    for (let y = 0; y < S; y++) if (y % 8 < 4) b.set(x, y, dash);
  }
  return b;
}

/** Sidewalk: pale concrete slabs with joints. */
function sidewalk(): PixelBuffer {
  const b = T();
  speckle(b, 0xcbc7ba, 0xc1bdb0, 0xd6d2c6, 620, 0.12, 0.1);
  b.rect(0, 15, S, 1, rgb(0xaaa698));
  b.rect(15, 0, 1, S, rgb(0xaaa698));
  b.rect(0, 0, S, 1, rgb(0xd9d5c9));
  return b;
}

/** Half-width sidewalk: a 16px band along each road side given by `mask`, grass on the rest. */
function sidewalkEdge(mask: number): PixelBuffer {
  const b = grass(0);
  const full = sidewalk();
  const H = S / 2;
  const bands: Array<[number, number, number, number, number]> = [
    [NEIGHBOR.N, 0, 0, S, H],
    [NEIGHBOR.E, H, 0, H, S],
    [NEIGHBOR.S, 0, H, S, H],
    [NEIGHBOR.W, 0, 0, H, S],
  ];
  for (const [bit, x0, y0, w, h] of bands) {
    if (!(mask & bit)) continue;
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) b.set(x, y, full.get(x, y));
  }
  // a thin shadow line where the paving meets the lawn
  return b;
}

/** Driveway: darker concrete with a seam. */
function driveway(): PixelBuffer {
  const b = T();
  speckle(b, 0xa9a69d, 0x9f9c93, 0xb4b1a8, 630, 0.12, 0.08);
  b.rect(0, 15, S, 1, rgb(0x8a877e));
  b.rect(0, 0, 1, S, rgb(0x93908a));
  b.rect(S - 1, 0, 1, S, rgb(0x93908a));
  return b;
}

/** Car park asphalt: 0 = with a white bay line, 1 = plain with oil stains. */
function parking(variant: number): PixelBuffer {
  const b = T();
  speckle(b, 0x4b4e57, 0x44474f, 0x53565f, 640 + variant, 0.15, 0.1);
  if (variant === 0) {
    b.rect(0, 0, 2, S, rgb(0xdadada));
    b.rect(0, S - 3, S, 1, rgb(0x6a6d76));
  } else {
    for (let i = 0; i < 3; i++) b.rect(6 + i * 9, 9 + (i % 2) * 8, 4, 3, rgb(0x383b42));
  }
  return b;
}

/** Street light: a pole with a glowing lamp, standing on the sidewalk. */
function streetLamp(): PixelBuffer {
  const b = T();
  b.rect(12, 20, 9, 4, rgb(0x000000, 50)); // shadow
  b.rect(15, 11, 2, 12, rgb(0x2e3238));
  b.rect(15, 11, 1, 12, rgb(0x4a5058));
  b.rect(11, 9, 10, 2, rgb(0x2e3238));
  b.rect(10, 5, 12, 5, rgb(0xffe9a0, 90)); // glow
  b.rect(12, 6, 8, 3, rgb(0xfff3c4));
  b.rect(13, 7, 6, 1, rgb(0xffffff));
  return b;
}

/** Traffic light pole. */
function trafficLight(): PixelBuffer {
  // just the pole and its base: the game draws the signal head (it changes with the light)
  const b = T();
  b.rect(11, 22, 10, 4, rgb(0x000000, 50));
  b.rect(15, 17, 2, 9, rgb(0x2e3238));
  b.rect(13, 24, 6, 2, rgb(0x3a3f47));
  return b;
}

/** Park bench seen from above: slats on a frame, with the backrest on one side. */
function bench(horizontal: boolean): PixelBuffer {
  const b = T();
  const wood = rgb(0x9a6a3a);
  const dark = rgb(0x6e4a28);
  const iron = rgb(0x3a3d44);
  if (horizontal) {
    b.rect(5, 12, 22, 9, rgb(0x000000, 40));
    b.rect(4, 10, 24, 3, dark); // backrest
    b.rect(4, 14, 24, 6, wood);
    for (let x = 4; x < 28; x += 6) b.rect(x, 14, 1, 6, dark);
    b.rect(5, 20, 2, 2, iron);
    b.rect(25, 20, 2, 2, iron);
  } else {
    b.rect(12, 5, 9, 22, rgb(0x000000, 40));
    b.rect(10, 4, 3, 24, dark);
    b.rect(14, 4, 6, 24, wood);
    for (let y = 4; y < 28; y += 6) b.rect(14, y, 6, 1, dark);
    b.rect(20, 5, 2, 2, iron);
    b.rect(20, 25, 2, 2, iron);
  }
  return b;
}

/** Swing set from above: a frame bar with two seats. */
function swings(): PixelBuffer {
  const b = T();
  b.rect(3, 22, 26, 5, rgb(0x000000, 40));
  b.rect(3, 6, 26, 3, rgb(0xd04a3a)); // top bar
  b.rect(3, 6, 2, 18, rgb(0xb03a2c));
  b.rect(27, 6, 2, 18, rgb(0xb03a2c));
  for (const x of [10, 20]) {
    b.rect(x, 9, 1, 11, rgb(0x8a8d94)); // chains
    b.rect(x + 3, 9, 1, 11, rgb(0x8a8d94));
    b.rect(x - 1, 20, 6, 3, rgb(0x2f6fd0)); // seat
  }
  return b;
}

/** Slide from above: a ladder end and a long yellow chute. */
function slide(): PixelBuffer {
  const b = T();
  b.rect(8, 6, 18, 24, rgb(0x000000, 40));
  b.rect(6, 4, 8, 6, rgb(0xd04a3a)); // platform
  b.rect(7, 5, 6, 4, rgb(0xe8685a));
  for (let y = 5; y < 9; y += 2) b.rect(7, y, 6, 1, rgb(0x8a3228)); // ladder rungs
  b.rect(8, 10, 5, 18, rgb(0xf2c230)); // chute
  b.rect(8, 10, 1, 18, rgb(0xc99a1c));
  b.rect(12, 10, 1, 18, rgb(0xc99a1c));
  b.rect(8, 26, 5, 2, rgb(0xfadf72));
  return b;
}

/** Sandbox from above: a wooden frame round a patch of sand with a bucket. */
function sandbox(): PixelBuffer {
  const b = T();
  b.rect(5, 6, 23, 22, rgb(0x000000, 40));
  b.rect(3, 4, 26, 24, rgb(0x8a5a30));
  b.rect(5, 6, 22, 20, rgb(0xe3cf94));
  for (let i = 0; i < 14; i++) b.set(6 + Math.floor(hash2(i, 1, 81) * 20), 7 + Math.floor(hash2(i, 2, 81) * 18), rgb(0xcdb677));
  b.rect(19, 12, 4, 4, rgb(0x2f9ed0)); // bucket
  b.rect(19, 12, 4, 1, rgb(0x7fd0f2));
  return b;
}

/** A road tile with a zebra crossing on the side that faces the intersection. */
function crosswalk(side: number, lane: number): PixelBuffer {
  const b = road(crosswalkMask(LOCAL.CROSSWALK_BASE + side * 2 + lane));
  const white = rgb(0xe8e8e8);
  const band = 9;
  if (side === 0 || side === 1) {
    const x0 = side === 0 ? S - band : 0;
    for (let y = 1; y < S - 1; y++) if (y % 6 < 3) b.rect(x0, y, band, 1, white);
  } else {
    const y0 = side === 2 ? S - band : 0;
    for (let x = 1; x < S - 1; x++) if (x % 6 < 3) b.rect(x, y0, 1, band, white);
  }
  return b;
}

function stoneRect(b: PixelBuffer, x: number, y: number, w: number, h: number, seed: number, horizontal: boolean): void {
  b.rect(x, y, w, h, rgb(0x9d9a94));
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      const n = hash2(xx, yy, seed);
      if (n < 0.15) b.set(xx, yy, rgb(0x8c8983));
      else if (n > 0.9) b.set(xx, yy, rgb(0xaeaba4));
    }
  }
  // mortar
  if (horizontal) {
    for (let xx = x; xx < x + w; xx++) if ((xx - x) % 7 === 3) b.rect(xx, y + 1, 1, h - 2, rgb(0x84817b));
  } else {
    for (let yy = y; yy < y + h; yy++) if ((yy - y) % 6 === 2) b.rect(x + 1, yy, w - 2, 1, rgb(0x84817b));
  }
}

function wall(mask: number): PixelBuffer {
  const b = T();
  const shadow = new PixelBuffer(S, S);
  const drawShape = (target: PixelBuffer, flat: boolean) => {
    const arm = (x: number, y: number, w: number, h: number, horizontal: boolean) => {
      if (flat) target.rect(x, y, w, h, rgb(0x000000, 70));
      else {
        stoneRect(target, x, y, w, h, 700, horizontal);
        // dark outline on the long sides only, so neighbouring tiles join seamlessly
        if (horizontal) {
          target.rect(x, y, w, 1, rgb(0xc2bfb8));
          target.rect(x, y + h - 1, w, 1, rgb(0x6c6963));
        } else {
          target.rect(x, y, 1, h, rgb(0xb4b1aa));
          target.rect(x + w - 1, y, 1, h, rgb(0x6c6963));
        }
      }
    };
    if (mask & NEIGHBOR.N) arm(12, 0, 8, 16, false);
    if (mask & NEIGHBOR.S) arm(12, 16, 8, 16, false);
    if (mask & NEIGHBOR.W) arm(0, 12, 16, 8, true);
    if (mask & NEIGHBOR.E) arm(16, 12, 16, 8, true);
    if (flat) target.rect(10, 10, 12, 12, rgb(0x000000, 70));
    else {
      target.rect(9, 9, 14, 14, rgb(0x5f5c57));
      target.rect(10, 10, 12, 12, rgb(0xaaa7a0));
      target.rect(10, 10, 12, 2, rgb(0xcdcac3));
      target.rect(10, 10, 2, 12, rgb(0xbdbab3));
      target.rect(20, 10, 2, 12, rgb(0x8a8781));
      target.rect(10, 20, 12, 2, rgb(0x8a8781));
      target.rect(13, 13, 6, 6, rgb(0xb9b6af));
      target.rect(13, 13, 6, 1, rgb(0xd6d3cc));
    }
  };
  drawShape(shadow, true);
  b.blit(shadow, 2, 3);
  drawShape(b, false);
  return b;
}

/**
 * One lane of a two-wide bridge: planks, with a rail only on the outer side.
 * `side` 0 = north/west lane, 1 = south/east lane.
 */
function bridgeLane(horizontal: boolean, side: 0 | 1): PixelBuffer {
  const b = bridge(horizontal);
  // Repaint the planks on the rail that faces the other lane.
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const a = horizontal ? x : y;
      const across = horizontal ? y : x;
      const inner = side === 0 ? across >= S - 4 : across < 4;
      if (!inner) continue;
      const plank = Math.floor(a / 4);
      let base = plank % 2 === 0 ? 0x8a5b30 : 0x7c5028;
      if (a % 4 === 3) base = 0x5e3a1c;
      const nn = hash2(x, y, 800);
      b.set(x, y, rgb(nn < 0.12 ? shade(base, -0.12) : nn > 0.9 ? shade(base, 0.1) : base));
    }
  }
  return b;
}

function bridge(horizontal: boolean): PixelBuffer {
  const b = T();
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const a = horizontal ? x : y; // position along the travel direction
      const plank = Math.floor(a / 4);
      let base = plank % 2 === 0 ? 0x8a5b30 : 0x7c5028;
      if (a % 4 === 3) base = 0x5e3a1c;
      const n = hash2(x, y, 800);
      b.set(x, y, rgb(n < 0.12 ? shade(base, -0.12) : n > 0.9 ? shade(base, 0.1) : base));
    }
  }
  // rails along both sides
  for (let i = 0; i < S; i++) {
    const post = i % 8 < 2;
    for (let k = 0; k < 4; k++) {
      const c = k === 0 ? 0x9b6a3a : k === 3 ? 0x3d2511 : 0x5b3a1e;
      const lift = post ? 0x18 : 0;
      const col = rgb(Math.min(255, ((c >> 16) & 255) + lift) << 16 | Math.min(255, ((c >> 8) & 255) + lift) << 8 | Math.min(255, (c & 255) + lift));
      if (horizontal) {
        b.set(i, k, col);
        b.set(i, S - 1 - k, col);
      } else {
        b.set(k, i, col);
        b.set(S - 1 - k, i, col);
      }
    }
  }
  return b;
}

/** Striped barricade block. With `padlock` a lock plate is drawn on it (used where roads pass through). */
function gate(padlock: boolean): PixelBuffer {
  const b = T();
  b.rect(3, 6, 29, 25, rgb(0x000000, 70)); // ground shadow
  const x0 = 1;
  const y0 = 3;
  const w = 29;
  const h = 25;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const stripe = ((x + y) >> 3) & 1;
      b.set(x0 + x, y0 + y, rgb(stripe ? 0xf08a1c : 0xf4f1e8));
    }
  }
  b.rect(x0, y0, w, 2, rgb(0xffffff, 110)); // top highlight
  b.rect(x0, y0 + h - 3, w, 3, rgb(0x000000, 70)); // lower shade
  // dark frame
  const frame = rgb(0x2b2b30);
  b.rect(x0, y0, w, 1, frame);
  b.rect(x0, y0 + h - 1, w, 1, frame);
  b.rect(x0, y0, 1, h, frame);
  b.rect(x0 + w - 1, y0, 1, h, frame);
  // rivets
  for (const [rx, ry] of [
    [3, 5],
    [27, 5],
    [3, 24],
    [27, 24],
  ]) b.rect(rx, ry, 2, 2, rgb(0x55555d));
  if (padlock) {
    b.rect(8, 8, 15, 15, rgb(0x2b2b30));
    b.rect(9, 9, 13, 13, rgb(0x3d3d46));
    // shackle
    b.rect(12, 10, 7, 2, rgb(0xc8ccd2));
    b.rect(12, 10, 2, 6, rgb(0xc8ccd2));
    b.rect(17, 10, 2, 6, rgb(0xc8ccd2));
    // body
    b.rect(11, 15, 9, 7, rgb(0xf2b705));
    b.rect(11, 15, 9, 1, rgb(0xffd84a));
    b.rect(11, 21, 9, 1, rgb(0xc98f00));
    b.rect(15, 17, 1, 3, rgb(0x2b2b30)); // keyhole
  }
  return b;
}

// --------------------------------------------------------------- buildings ---

const ROOFS = [
  { base: 0xb5472f, dark: 0x8f3523, light: 0xd0624a, edge: 0x5a2418 },
  { base: 0x4c6a8c, dark: 0x3a5272, light: 0x6688ab, edge: 0x24354b },
  { base: 0xc4a05a, dark: 0x9c7e40, light: 0xdcbc78, edge: 0x6a5326 },
  { base: 0x5b8a6e, dark: 0x44705a, light: 0x74a88a, edge: 0x2b4a3b },
  // 4 = ruin: faded, mossy and grey
  { base: 0x7a6d62, dark: 0x5a4f46, light: 0x94867a, edge: 0x2e2620 },
  // 5 = school (orange brick), 6 = church (pale stone), 7 = grocery (teal), 8-9 = businesses
  { base: 0xd2793a, dark: 0xa95d28, light: 0xe79456, edge: 0x6a3515 },
  { base: 0xb4b1a9, dark: 0x8d8a83, light: 0xd0cdc5, edge: 0x55524c },
  { base: 0x2f9c95, dark: 0x237d77, light: 0x4cb8b0, edge: 0x14504c },
  { base: 0x6d7c8c, dark: 0x55626f, light: 0x8798a9, edge: 0x2c353e },
  { base: 0x7a5c8a, dark: 0x5f456e, light: 0x9777a8, edge: 0x3a2746 },
];
const FACADES = [0xe9dfc6, 0xd9d4c8, 0xeadbb6, 0xe2e0d2, 0xaba294, 0xe0c28c, 0xf0eadc, 0xf0f0e6, 0xb9c6d4, 0xcfc3dc];

const FACADE_H = 8;

/** Damage overlay for the derelict building colour: holes, cracks, boards, rubble, moss. */
function ruin(b: PixelBuffer, piece: number, bottom: boolean): void {
  const seed = 4000 + piece * 17;
  const hole = rgb(0x1f1a17);
  const rim = rgb(0x4a3a2c);
  // holes torn in the roof (blobs with a splintered rim)
  const holes = piece === Piece.C || piece === Piece.VENT || piece === Piece.SKY ? 2 : 1;
  for (let h = 0; h < holes; h++) {
    const cx = 6 + Math.floor(hash2(h, 1, seed) * 18);
    const cy = 5 + Math.floor(hash2(h, 2, seed) * (bottom ? 8 : 16));
    const r = 3 + Math.floor(hash2(h, 3, seed) * 3);
    for (let y = -r - 1; y <= r + 1; y++) {
      for (let x = -r - 1; x <= r + 1; x++) {
        const d = Math.hypot(x, y) + (hash2(cx + x, cy + y, seed) - 0.5) * 2.2;
        if (d < r - 0.8) b.set(cx + x, cy + y, hole);
        else if (d < r + 0.6) b.set(cx + x, cy + y, rim);
      }
    }
    // rafters poking through the hole
    b.line(cx - r, cy, cx + r - 1, cy + 1, rgb(0x7a5a38));
  }
  // cracks
  for (let c = 0; c < 2; c++) {
    let x = Math.floor(hash2(c, 5, seed) * 30);
    let y = 0;
    for (let i = 0; i < 28; i++) {
      b.set(x, y, rgb(0x241d19));
      y++;
      x += Math.floor(hash2(i, c, seed + 3) * 3) - 1;
      if (x < 0 || x > 31 || y > 31) break;
    }
  }
  // moss and missing shingles
  for (let i = 0; i < 28; i++) {
    const x = Math.floor(hash2(i, 7, seed) * 32);
    const y = Math.floor(hash2(i, 8, seed) * 32);
    b.set(x, y, rgb(i % 3 === 0 ? 0x4f6b3c : 0x3c3228));
  }
  if (bottom) {
    // boarded-up window / door and rubble along the foot of the wall
    b.rect(2, 26, 12, 3, rgb(0x7a5a38));
    b.rect(3, 26, 10, 1, rgb(0x9a7648));
    b.line(3, 24, 13, 29, rgb(0x6a4a2c));
    if (piece === Piece.DOOR) {
      b.rect(9, 22, 14, 9, rgb(0x2a1e16));
      b.line(9, 23, 22, 29, rgb(0x8a6a40));
      b.line(9, 29, 22, 23, rgb(0x8a6a40));
    }
    for (let i = 0; i < 10; i++) {
      b.set(Math.floor(hash2(i, 9, seed) * 32), 28 + Math.floor(hash2(i, 10, seed) * 3), rgb(0x8c857a));
    }
  }
}

function buildingPiece(color: number, piece: number): PixelBuffer {
  const b = T();
  const roof = ROOFS[color];
  const wallColor = FACADES[color];
  const left = piece === Piece.TL || piece === Piece.L || piece === Piece.BL;
  const right = piece === Piece.TR || piece === Piece.R || piece === Piece.BR;
  const top = piece === Piece.TL || piece === Piece.T || piece === Piece.TR;
  const bottom = piece === Piece.BL || piece === Piece.B || piece === Piece.BR || piece === Piece.DOOR;
  const roofH = bottom ? S - FACADE_H : S;

  // shingles (pattern period divides the tile size, so pieces join seamlessly)
  for (let y = 0; y < roofH; y++) {
    for (let x = 0; x < S; x++) {
      const row = Math.floor(y / 4);
      const sx = (x + (row % 2) * 4) % 8;
      let c = roof.base;
      if (y % 4 === 3) c = roof.dark;
      else if (sx === 0) c = roof.dark;
      else if (y % 4 === 0) c = roof.light;
      const n = hash2(x, y, 900 + color);
      if (n < 0.08) c = shade(c, -0.1);
      else if (n > 0.94) c = shade(c, 0.1);
      b.set(x, y, rgb(c));
    }
  }

  // eaves / outline on outer edges
  const edge = rgb(roof.edge);
  if (top) {
    b.rect(0, 0, S, 1, edge);
    b.rect(0, 1, S, 1, rgb(roof.light));
  }
  if (left) {
    b.rect(0, 0, 1, roofH, edge);
    b.rect(1, top ? 2 : 0, 1, roofH, rgb(shade(roof.light, 0.1)));
  }
  if (right) {
    b.rect(S - 1, 0, 1, roofH, edge);
    b.rect(S - 2, 0, 1, roofH, rgb(roof.dark));
  }
  if (!bottom && piece !== Piece.C) {
    /* nothing extra for middle rows */
  }

  if (bottom) {
    // shaded overhang, then the front wall with windows and a door
    b.rect(0, roofH, S, 1, edge);
    b.rect(0, roofH + 1, S, 2, rgb(shade(wallColor, -0.28)));
    b.rect(0, roofH + 3, S, FACADE_H - 3, rgb(wallColor));
    b.rect(0, S - 1, S, 1, rgb(0x6e6a60));
    if (left) b.rect(0, roofH, 1, FACADE_H, edge);
    if (right) b.rect(S - 1, roofH, 1, FACADE_H, edge);
    const glass = (x: number) => {
      b.rect(x - 1, roofH + 2, 8, 6, rgb(0xf4f1e8));
      b.rect(x, roofH + 3, 6, 4, rgb(0x35506b));
      b.rect(x, roofH + 3, 6, 1, rgb(0x6f93b8));
      b.rect(x + 3, roofH + 3, 1, 4, rgb(0xf4f1e8));
    };
    if (piece === Piece.DOOR && color === SCHOOL_COLOR) {
      b.rect(7, roofH + 1, 18, FACADE_H - 1, rgb(0x1f3f7a)); // double doors
      b.rect(8, roofH + 2, 8, FACADE_H - 2, rgb(0x2e5aa8));
      b.rect(17, roofH + 2, 8, FACADE_H - 2, rgb(0x2e5aa8));
      b.rect(8, roofH + 2, 16, 1, rgb(0x5a86d0));
      b.set(15, roofH + 5, rgb(0xe8c84a));
      b.set(17, roofH + 5, rgb(0xe8c84a));
    } else if (piece === Piece.DOOR && color === CHURCH_COLOR) {
      b.rect(9, roofH, 14, FACADE_H, rgb(0x3a2a2a)); // tall arched door
      b.rect(10, roofH + 1, 12, FACADE_H - 1, rgb(0x6e2a2a));
      b.rect(11, roofH, 10, 1, rgb(0x6e2a2a));
      b.rect(15, roofH + 1, 2, FACADE_H - 1, rgb(0x3a2a2a));
      b.set(14, roofH + 5, rgb(0xe8c84a));
      b.set(17, roofH + 5, rgb(0xe8c84a));
    } else if (piece === Piece.DOOR && color === GROCERY_COLOR) {
      b.rect(8, roofH + 3, 16, FACADE_H - 3, rgb(0x9fd3e6)); // glass doors
      b.rect(15, roofH + 3, 2, FACADE_H - 3, rgb(0xffffff));
      for (let x = 4; x < 28; x += 4) {
        b.rect(x, roofH, 4, 3, rgb((x / 4) % 2 === 0 ? 0xd9362f : 0xffffff)); // striped awning
      }
    } else if (piece === Piece.DOOR && BUSINESS_COLORS.includes(color)) {
      b.rect(9, roofH + 1, 14, FACADE_H - 1, rgb(0x2a3a4e)); // glass entrance
      b.rect(10, roofH + 2, 5, FACADE_H - 2, rgb(0x6fa8d0));
      b.rect(17, roofH + 2, 5, FACADE_H - 2, rgb(0x6fa8d0));
      b.rect(15, roofH + 1, 2, FACADE_H - 1, rgb(0xdddddd));
    } else if (piece === Piece.DOOR) {
      b.rect(10, roofH + 1, 12, FACADE_H - 1, rgb(0x4a2d15));
      b.rect(11, roofH + 2, 10, FACADE_H - 2, rgb(0x6b4423));
      b.rect(11, roofH + 2, 10, 1, rgb(0x8a5a30));
      b.set(19, roofH + 5, rgb(0xe8c84a));
      b.rect(9, S - 2, 14, 1, rgb(0xa8a49a));
    } else {
      if (!left) glass(4);
      if (!right) glass(22);
      if (left) glass(8);
      if (right) glass(18);
    }
  }

  if (color === BROKEN_COLOR) ruin(b, piece, bottom);

  if (piece === Piece.VENT && color === SCHOOL_COLOR) {
    // a flagpole with a flag
    b.rect(13, 12, 6, 14, rgb(0x000000, 60));
    b.rect(10, 6, 2, 20, rgb(0xd8d8d8));
    b.rect(12, 7, 11, 7, rgb(0xd62f2f));
    b.rect(12, 7, 11, 1, rgb(0xf06a6a));
    b.rect(12, 10, 11, 1, rgb(0xffffff));
    b.rect(8, 24, 6, 3, rgb(0x6e6a60));
  } else if (piece === Piece.VENT && color === CHURCH_COLOR) {
    // a cross on the roof
    b.rect(15, 9, 5, 18, rgb(0x000000, 70));
    b.rect(13, 5, 4, 20, rgb(0xf4f0e4));
    b.rect(8, 10, 14, 4, rgb(0xf4f0e4));
    b.rect(13, 5, 1, 20, rgb(0xffffff));
    b.rect(16, 5, 1, 20, rgb(0xc9c3b3));
    b.rect(8, 13, 14, 1, rgb(0xc9c3b3));
  } else if (piece === Piece.VENT && color === GROCERY_COLOR) {
    // a roof sign with a shopping cart
    b.rect(8, 11, 20, 14, rgb(0x000000, 70));
    b.rect(5, 7, 20, 14, rgb(0xf4f4ec));
    b.rect(6, 8, 18, 12, rgb(0x1f7a3a));
    b.line(8, 10, 10, 10, rgb(0xffffff));
    b.line(10, 10, 12, 16, rgb(0xffffff));
    b.line(12, 16, 20, 16, rgb(0xffffff));
    b.line(11, 12, 21, 12, rgb(0xffffff));
    b.line(20, 12, 20, 16, rgb(0xffffff));
    b.rect(12, 18, 2, 2, rgb(0xffffff));
    b.rect(19, 18, 2, 2, rgb(0xffffff));
  } else if (piece === Piece.VENT && BUSINESS_COLORS.includes(color)) {
    // rooftop air-conditioning units and an antenna
    b.rect(10, 12, 18, 14, rgb(0x000000, 70));
    b.rect(6, 8, 18, 14, rgb(0xcfd4d9));
    b.rect(6, 8, 18, 2, rgb(0xeef1f3));
    b.rect(8, 11, 14, 9, rgb(0x8a9299));
    b.rect(11, 13, 8, 5, rgb(0x3c4249));
    b.rect(13, 14, 4, 3, rgb(0x6a7279));
    b.rect(22, 2, 1, 8, rgb(0x2a2a2a));
  } else if (piece === Piece.VENT && color !== BROKEN_COLOR) {
    b.rect(13, 13, 12, 12, rgb(0x000000, 80));
    b.rect(10, 9, 12, 12, rgb(0x3a2a24));
    b.rect(11, 10, 10, 10, rgb(0x9a4a3a));
    for (let y = 10; y < 20; y += 3) b.rect(11, y + 2, 10, 1, rgb(0x7b3a2d));
    for (let y = 10; y < 20; y += 6) b.rect(15, y, 1, 3, rgb(0x7b3a2d));
    b.rect(13, 12, 6, 6, rgb(0x2a1e1a));
    b.rect(13, 12, 6, 1, rgb(0x120d0b));
  } else if (piece === Piece.SKY && color !== BROKEN_COLOR) {
    b.rect(11, 11, 14, 11, rgb(0x000000, 70));
    b.rect(8, 8, 14, 11, rgb(0xdedede));
    b.rect(9, 9, 12, 9, rgb(0x8cc8e8));
    b.rect(9, 9, 12, 1, rgb(0xb5dff3));
    b.line(11, 17, 17, 10, rgb(0xffffff));
    b.line(13, 17, 19, 10, rgb(0xd6eefa));
    b.rect(14, 9, 1, 9, rgb(0xdedede));
  }
  return b;
}

// ----------------------------------------------------------------- tileset ---

export function buildTileset(): PixelBuffer {
  const rows = Math.ceil(TILESET_TILE_COUNT / TILESET_COLUMNS);
  const sheet = new PixelBuffer(TILESET_COLUMNS * S, rows * S);
  const put = (id: number, tile: PixelBuffer) => sheet.blit(tile, (id % TILESET_COLUMNS) * S, Math.floor(id / TILESET_COLUMNS) * S);

  LOCAL.GRASS.forEach((id, i) => put(id, grass(i)));
  LOCAL.PARK.forEach((id, i) => put(id, parkLawn(i)));
  put(LOCAL.SIDEWALK, sidewalk());
  for (let m = 1; m < 16; m++) put(LOCAL.SIDEWALK_EDGE + m, sidewalkEdge(m));
  put(LOCAL.DRIVEWAY, driveway());
  LOCAL.PARKING.forEach((id, i) => put(id, parking(i)));
  put(LOCAL.LAMP, streetLamp());
  put(LOCAL.BENCH_H, bench(true));
  put(LOCAL.BENCH_V, bench(false));
  put(LOCAL.SWINGS, swings());
  put(LOCAL.SLIDE, slide());
  put(LOCAL.SANDBOX, sandbox());
  put(LOCAL.TRAFFIC_LIGHT, trafficLight());
  for (let side = 0; side < 4; side++) for (let lane = 0; lane < 2; lane++) put(crosswalkTile(side, lane), crosswalk(side, lane));
  LOCAL.DIRT.forEach((id, i) => put(id, dirt(i)));
  LOCAL.FIELD.forEach((id, i) => put(id, field(i)));
  LOCAL.WATER.forEach((id, i) => put(id, water(i)));
  for (let m = 0; m < 16; m++) {
    put(LOCAL.ROAD_BASE + m, road(m));
    put(LOCAL.WALL_BASE + m, wall(m));
  }
  LOCAL.TREE.forEach((id, i) => put(id, tree(i)));
  LOCAL.ROCK.forEach((id, i) => put(id, rock(i)));
  put(LOCAL.BRIDGE_H, bridge(true));
  put(LOCAL.BRIDGE_V, bridge(false));
  put(LOCAL.BRIDGE_H_N, bridgeLane(true, 0));
  put(LOCAL.BRIDGE_H_S, bridgeLane(true, 1));
  put(LOCAL.BRIDGE_V_W, bridgeLane(false, 0));
  put(LOCAL.BRIDGE_V_E, bridgeLane(false, 1));
  put(LOCAL.GATE[0], gate(false));
  put(LOCAL.GATE[1], gate(true));
  for (let c = 0; c < BUILDING_COLORS; c++) {
    for (let p = 0; p < PIECES_PER_COLOR; p++) put(buildingLocal(c, p), buildingPiece(c, p));
  }
  return sheet;
}

// ----------------------------------------------------------------- sprites ---

const OUTLINE = rgb(0x1a1a1f);

/** Bulldozer, 32x24, facing east. Two frames animate the tracks. */
export const DOZER_W = 32;
export const DOZER_H = 24;

function bulldozerFrame(frame: number): PixelBuffer {
  const b = new PixelBuffer(DOZER_W, DOZER_H);
  // tracks
  for (const y0 of [0, 18]) {
    b.rect(3, y0, 22, 6, rgb(0x26262b));
    b.rect(2, y0 + 1, 24, 4, rgb(0x26262b));
    for (let x = 3; x < 25; x++) {
      if ((x + frame * 2) % 4 < 2) b.rect(x, y0 + 1, 1, 4, rgb(0x4a4a52));
    }
    b.rect(3, y0, 22, 1, rgb(0x3b3b42));
  }
  // body
  b.rect(4, 5, 21, 14, rgb(0xf2b705));
  b.rect(4, 17, 21, 2, rgb(0xc98f00));
  b.rect(4, 5, 21, 1, rgb(0xffd02e));
  // hood with vents
  b.rect(14, 7, 11, 10, rgb(0xffc61a));
  for (const x of [16, 19, 22]) b.rect(x, 8, 1, 8, rgb(0xc98f00));
  b.circle(12.5, 8.5, 1.2, rgb(0x222226)); // exhaust stack
  b.rect(12, 7, 2, 1, rgb(0x555560));
  // cab
  b.rect(5, 6, 9, 12, rgb(0xd99a00));
  b.rect(6, 7, 7, 10, rgb(0xe9ab10));
  b.rect(12, 8, 2, 8, rgb(0x9bd3ee));
  b.rect(12, 8, 1, 8, rgb(0xcdeefa));
  // blade arms and blade
  b.rect(24, 3, 5, 2, rgb(0x6e7580));
  b.rect(24, 19, 5, 2, rgb(0x6e7580));
  b.rect(28, 1, 4, 22, rgb(0x9aa3ad));
  b.rect(28, 1, 1, 22, rgb(0x6c747d));
  b.rect(31, 1, 1, 22, rgb(0xd6dde3));
  b.rect(29, 1, 2, 22, rgb(0xaab3bd));
  for (let y = 2; y < 22; y += 4) b.rect(29, y, 2, 1, rgb(0xf2b705));
  b.outline(OUTLINE);
  return b;
}

export function bulldozerSheet(): PixelBuffer {
  const sheet = new PixelBuffer(DOZER_W * 2, DOZER_H);
  for (let f = 0; f < 2; f++) sheet.blit(bulldozerFrame(f), f * DOZER_W, 0);
  return sheet;
}

/** People, 12x12 per frame: 6 shirt colours x 2 walking frames, facing east. */
export const PERSON_SIZE = 12;
const SHIRTS = [0xd94a4a, 0x4a7fd9, 0x4cb863, 0x9b59b6, 0xf0922b, 0xeeeeee];
const HAIR = [0x3b2a1a, 0x1e1e1e, 0xc9a24a, 0x7a3b1c, 0x3b2a1a, 0x8a8a8a];

function personFrame(variant: number, step: number): PixelBuffer {
  const b = new PixelBuffer(PERSON_SIZE, PERSON_SIZE);
  const shirt = SHIRTS[variant];
  // arms swing opposite to each other
  const reach = step === 0 ? 3 : 1;
  b.rect(5, 1, reach + 2, 2, rgb(0xf1c9a5));
  b.rect(5, 9, 5 - reach, 2, rgb(0xf1c9a5));
  // torso
  b.rect(4, 2, 4, 8, rgb(shirt));
  b.rect(4, 2, 2, 8, rgb(shade(shirt, -0.2)));
  // head
  b.circle(7, 6, 3, rgb(HAIR[variant]));
  b.circle(8, 6, 2, rgb(0xf1c9a5));
  b.outline(rgb(0x201a1a));
  return b;
}

export function peopleSheet(): PixelBuffer {
  const sheet = new PixelBuffer(PERSON_SIZE * SHIRTS.length * 2, PERSON_SIZE);
  for (let v = 0; v < SHIRTS.length; v++) {
    for (let s = 0; s < 2; s++) sheet.blit(personFrame(v, s), (v * 2 + s) * PERSON_SIZE, 0);
  }
  return sheet;
}

/** Cars, 28x16 per frame: 6 colours, facing east. */
export const CAR_W = 28;
export const CAR_H = 16;
const CAR_COLORS = [0xd23b3b, 0x3b6fd2, 0x3fae5a, 0xe6c230, 0xe8e8ec, 0x2f2f38];

function carFrame(variant: number): PixelBuffer {
  const b = new PixelBuffer(CAR_W, CAR_H);
  const body = CAR_COLORS[variant];
  // wheels poke out from under the body
  for (const x of [5, 19]) {
    b.rect(x, 1, 5, 2, rgb(0x1b1b1f));
    b.rect(x, 13, 5, 2, rgb(0x1b1b1f));
  }
  b.rect(2, 2, 24, 12, rgb(body));
  b.rect(2, 2, 24, 1, rgb(shade(body, 0.25)));
  b.rect(2, 13, 24, 1, rgb(shade(body, -0.3)));
  // rounded corners
  for (const [x, y] of [
    [2, 2],
    [25, 2],
    [2, 13],
    [25, 13],
  ]) b.set(x, y, rgb(0x000000, 0));
  // hood / trunk shading
  b.rect(19, 3, 6, 10, rgb(shade(body, 0.12)));
  b.rect(3, 3, 3, 10, rgb(shade(body, -0.12)));
  // cabin
  b.rect(7, 4, 11, 8, rgb(shade(body, 0.3)));
  b.rect(7, 4, 11, 1, rgb(shade(body, 0.45)));
  b.rect(17, 4, 3, 8, rgb(0x2a3b52));
  b.rect(17, 4, 1, 8, rgb(0x5d7ea3));
  b.rect(6, 5, 2, 6, rgb(0x2a3b52));
  // lights
  b.rect(25, 3, 1, 2, rgb(0xffe27a));
  b.rect(25, 11, 1, 2, rgb(0xffe27a));
  b.rect(2, 3, 1, 2, rgb(0xd13030));
  b.rect(2, 11, 1, 2, rgb(0xd13030));
  b.outline(OUTLINE);
  return b;
}

export function carsSheet(): PixelBuffer {
  const sheet = new PixelBuffer(CAR_W * CAR_COLORS.length, CAR_H);
  for (let v = 0; v < CAR_COLORS.length; v++) sheet.blit(carFrame(v), v * CAR_W, 0);
  return sheet;
}

/** Police car: black and white with a red/blue light bar that flashes (frame 0 = red on the left side, 1 = blue, 2 = lights off). */
function policeFrame(flash: number): PixelBuffer {
  const b = carFrame(0);
  b.rect(2, 2, 24, 12, rgb(0x1c1f26));
  b.rect(2, 2, 24, 1, rgb(0x3a3f4a));
  b.rect(2, 13, 24, 1, rgb(0x0a0b0e));
  for (const [x, y] of [[2, 2], [25, 2], [2, 13], [25, 13]]) b.set(x, y, rgb(0x000000, 0));
  // white doors
  b.rect(8, 3, 9, 10, rgb(0xf2f2f2));
  b.rect(8, 3, 9, 1, rgb(0xffffff));
  // windscreen / rear window
  b.rect(18, 4, 3, 8, rgb(0x2a3b52));
  b.rect(18, 4, 1, 8, rgb(0x5d7ea3));
  b.rect(5, 5, 2, 6, rgb(0x2a3b52));
  // light bar across the roof
  const off = flash === 2; // lights off: on patrol
  const left = off ? 0x555a66 : flash === 0 ? 0xff3030 : 0x3050ff;
  const right = off ? 0x555a66 : flash === 0 ? 0x3050ff : 0xff3030;
  b.rect(12, 2, 3, 5, rgb(left));
  b.rect(12, 9, 3, 5, rgb(right));
  b.rect(12, 7, 3, 2, rgb(0xdddddd));
  // headlights / tail lights
  b.rect(25, 3, 1, 2, rgb(0xffe27a));
  b.rect(25, 11, 1, 2, rgb(0xffe27a));
  b.rect(2, 3, 1, 2, rgb(0xd13030));
  b.rect(2, 11, 1, 2, rgb(0xd13030));
  b.outline(OUTLINE);
  return b;
}

export function policeSheet(): PixelBuffer {
  const sheet = new PixelBuffer(CAR_W * 3, CAR_H);
  for (let f = 0; f < 3; f++) sheet.blit(policeFrame(f), f * CAR_W, 0);
  return sheet;
}

/** "!" bubble shown above fleeing people and cars. */
export function exclaim(): PixelBuffer {
  const b = new PixelBuffer(7, 11);
  b.rect(2, 1, 3, 6, rgb(0xe23b3b));
  b.rect(2, 8, 3, 2, rgb(0xe23b3b));
  b.rect(3, 1, 1, 6, rgb(0xff8a8a));
  b.outline(rgb(0xffffff));
  return b;
}
