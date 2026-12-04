import { armCells, findJunctions } from './junctions';
import type { Junction } from './junctions';
import type { World } from './world';

export type LightState = 'green' | 'yellow' | 'red';

/** How long each part of a traffic-light cycle lasts (seconds). */
export interface SignalTiming {
  green: number;
  yellow: number;
  /** Both directions red, so the junction can clear before the other way goes. */
  allRed: number;
}

export const DEFAULT_SIGNAL_TIMING: SignalTiming = { green: 7, yellow: 1.5, allRed: 1 };

/**
 * Traffic lights. Every junction (a crossing or a T) lets the north-south traffic go together,
 * then, after a yellow and a moment of all-red, the east-west traffic together, and so on. Each
 * junction starts at a different point of the cycle. Cars (see npc.ts) stop before the zebra
 * crossing on red or yellow; nothing else is affected.
 */
export class TrafficSignals {
  readonly junctions: Junction[];
  /** Junction number for every cell of a junction square (-1 elsewhere). */
  readonly group: Int32Array;
  /** Junction number for the square and the zebra-crossing cells leading into it. */
  private readonly zone: Int32Array;
  private time = 0;
  private readonly offsets: number[] = [];

  constructor(
    private readonly world: World,
    private readonly timing: SignalTiming = DEFAULT_SIGNAL_TIMING,
  ) {
    const n = world.width * world.height;
    this.group = new Int32Array(n).fill(-1);
    this.zone = new Int32Array(n).fill(-1);
    this.junctions = findJunctions(world.width, world.height, (x, y) => world.kindAt(x, y) === 'road');
    this.junctions.forEach((j, id) => {
      for (let y = j.y0; y <= j.y1; y++) {
        for (let x = j.x0; x <= j.x1; x++) {
          this.group[world.index(x, y)] = id;
          this.zone[world.index(x, y)] = id;
        }
      }
      for (const d of j.arms) {
        for (const [x, y] of armCells(j, d)) if (world.inBounds(x, y)) this.zone[world.index(x, y)] = id;
      }
      this.offsets.push((((j.x0 * 7 + j.y0 * 13) % 17) / 17) * this.cycle);
    });
  }

  /** The time from the start of one direction's green to the start of the other's. */
  private get half(): number {
    return this.timing.green + this.timing.yellow + this.timing.allRed;
  }

  get cycle(): number {
    return 2 * this.half;
  }

  update(dt: number): void {
    this.time += dt;
  }

  /** The light for east-west traffic (`horizontal`) or north-south traffic at a junction. */
  state(junction: number, horizontal: boolean): LightState {
    const { green, yellow } = this.timing;
    const t = (this.time + this.offsets[junction] + (horizontal ? 0 : this.half)) % this.cycle;
    if (t < green) return 'green';
    if (t < green + yellow) return 'yellow';
    return 'red';
  }

  /** Is the cell inside a junction square? */
  isIntersection(cx: number, cy: number): boolean {
    return this.world.inBounds(cx, cy) && this.group[this.world.index(cx, cy)] !== -1;
  }

  private zoneOf(cx: number, cy: number): number {
    return this.world.inBounds(cx, cy) ? this.zone[this.world.index(cx, cy)] : -1;
  }

  /**
   * Must a car about to drive from one cell into the next wait? Only when it is entering a
   * junction's zone (the zebra crossing and the square) from outside it, on a red or yellow.
   */
  mustStop(fromCx: number, fromCy: number, toCx: number, toCy: number): boolean {
    const id = this.zoneOf(toCx, toCy);
    if (id < 0 || this.zoneOf(fromCx, fromCy) === id) return false;
    return this.state(id, toCy === fromCy) !== 'green';
  }
}
