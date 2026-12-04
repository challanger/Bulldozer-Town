export type Dir = 'n' | 'e' | 's' | 'w';

export interface Junction {
  /** Middle cells: road with road on all four sides. */
  cores: Array<[number, number]>;
  /** The whole crossing square (inclusive), including the row/column a T-junction shares with its bar. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Which ways a road leaves the square. */
  arms: Dir[];
  /** For a T: the side with no road (the long, unbroken side of the T). null for a crossing. */
  missing: Dir | null;
}

const STEP: Record<Dir, [number, number]> = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };

/**
 * Finds the junctions of a grid of two-tile-wide roads. A crossing has four middle cells and a T
 * has two; a single middle cell is just a bend in the road, so it is not a junction.
 */
export function findJunctions(width: number, height: number, isRoad: (x: number, y: number) => boolean): Junction[] {
  const road = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && isRoad(x, y);
  const core = (x: number, y: number) => road(x, y) && road(x + 1, y) && road(x - 1, y) && road(x, y + 1) && road(x, y - 1);
  const seen = new Uint8Array(width * height);
  const out: Junction[] = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      if (seen[y * width + x] || !core(x, y)) continue;
      const cores: Array<[number, number]> = [];
      const stack: Array<[number, number]> = [[x, y]];
      seen[y * width + x] = 1;
      while (stack.length) {
        const [cx, cy] = stack.pop()!;
        cores.push([cx, cy]);
        for (const [dx, dy] of Object.values(STEP)) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height || seen[ny * width + nx] || !core(nx, ny)) continue;
          seen[ny * width + nx] = 1;
          stack.push([nx, ny]);
        }
      }
      if (cores.length < 2) continue; // a bend
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const [cx, cy] of cores) {
        x0 = Math.min(x0, cx);
        y0 = Math.min(y0, cy);
        x1 = Math.max(x1, cx);
        y1 = Math.max(y1, cy);
      }
      // is there road two cells beyond the middle cells on each side?
      const arms: Dir[] = [];
      const missing: Dir[] = [];
      for (const d of ['n', 'e', 's', 'w'] as Dir[]) {
        const px = d === 'e' ? x1 + 2 : d === 'w' ? x0 - 2 : x0;
        const py = d === 's' ? y1 + 2 : d === 'n' ? y0 - 2 : y0;
        (road(px, py) ? arms : missing).push(d);
      }
      if (missing.length > 1) continue;
      const m = missing[0] ?? null;
      // a T shares one row or column with its bar: the square grows towards the missing side
      if (m === 'n' && y1 - y0 < 1) y0--;
      if (m === 's' && y1 - y0 < 1) y1++;
      if (m === 'w' && x1 - x0 < 1) x0--;
      if (m === 'e' && x1 - x0 < 1) x1++;
      if (x1 - x0 !== 1 || y1 - y0 !== 1) continue; // not a tidy two-wide junction
      out.push({ cores, x0, y0, x1, y1, arms, missing: m });
    }
  }
  return out;
}

/** Cells just outside the square on one side, across the full width of the road. */
export function armCells(j: Junction, d: Dir): Array<[number, number]> {
  if (d === 'n') return [[j.x0, j.y0 - 1], [j.x1, j.y0 - 1]];
  if (d === 's') return [[j.x0, j.y1 + 1], [j.x1, j.y1 + 1]];
  if (d === 'w') return [[j.x0 - 1, j.y0], [j.x0 - 1, j.y1]];
  return [[j.x1 + 1, j.y0], [j.x1 + 1, j.y1]];
}

/** Sidewalk corners where the traffic lights stand: all four for a crossing, the long side for a T. */
export function lightCorners(j: Junction): Array<[number, number]> {
  const all: Array<[Dir, Dir, number, number]> = [
    ['n', 'w', j.x0 - 1, j.y0 - 1],
    ['n', 'e', j.x1 + 1, j.y0 - 1],
    ['s', 'w', j.x0 - 1, j.y1 + 1],
    ['s', 'e', j.x1 + 1, j.y1 + 1],
  ];
  return all.filter(([a, b]) => !j.missing || a === j.missing || b === j.missing).map(([, , x, y]) => [x, y] as [number, number]);
}
