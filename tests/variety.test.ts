import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BuildingTracker } from '../src/logic/buildings';
import { breakBuilding } from '../src/logic/damage';
import { generateTown } from '../src/logic/mapgen';
import { DEFAULT_SIM_CONFIG, Simulation } from '../src/logic/simulation';
import {
  BUSINESS_COLORS,
  CHURCH_COLOR,
  GROCERY_COLOR,
  HEALTHY_COLORS,
  LOCAL,
  PIECES_PER_COLOR,
  SCHOOL_COLOR,
} from '../src/logic/tileset';

const colourOf = (gid: number) => Math.floor((gid - 1 - LOCAL.BUILDING_BASE) / PIECES_PER_COLOR);
const play = (seed: number) => new Simulation(generateTown(7), { ...DEFAULT_SIM_CONFIG, seed });
const brokenIds = (s: Simulation) => s.buildings.buildings.filter((b) => b.broken).map((b) => b.id).join(',');

describe('random damage', () => {
  it('differs from one game to the next, and repeats for the same seed', () => {
    assert.notEqual(brokenIds(play(1)), brokenIds(play(2)));
    assert.notEqual(brokenIds(play(3)), brokenIds(play(4)));
    assert.equal(brokenIds(play(5)), brokenIds(play(5)));
  });

  it('never changes the starter town, and breaks 35-45% of every other town', () => {
    for (const seed of [1, 2, 3, 4]) {
      const s = play(seed);
      const plain = new Simulation(generateTown(7), { ...DEFAULT_SIM_CONFIG, randomDamage: false });
      const starter = (sim: Simulation) => sim.buildings.buildings.filter((b) => b.town === 0).map((b) => `${b.id}:${b.broken}`).join();
      assert.equal(starter(s), starter(plain), 'the first town is always the same');
      for (const t of s.towns.towns.slice(1)) {
        const inTown = s.buildings.buildings.filter((b) => b.town === t.index);
        assert.ok(t.total >= 8 && t.total / inTown.length >= 0.34 && t.total / inTown.length <= 0.5, `${t.def.name} ${t.total}/${inTown.length}`);
      }
    }
  });

  it('shows the ruins in the tiles the view is told about, keeping the world in step', () => {
    const s = play(9);
    assert.ok(s.startupChanges.length > 0);
    for (const c of s.startupChanges) {
      assert.equal(s.world.structures[s.world.index(c.cx, c.cy)], c.gid);
      assert.equal(s.world.defs.get(c.gid).broken, true);
    }
  });

  it('a ruined school is rebuilt as a school', () => {
    const world = generateTown(7).world;
    const tracker = new BuildingTracker(world);
    const school = tracker.buildings.find((b) => colourOf(b.gids[0]) === SCHOOL_COLOR)!;
    const before = [...school.gids];
    breakBuilding(world, school);
    assert.equal(world.defs.get(world.structures[school.cells[0]]).broken, true);
    tracker.rebuild(school);
    assert.deepEqual(school.gids, before);
    school.cells.forEach((c, i) => assert.equal(world.structures[c], before[i]));
  });
});

describe('what is in each town', () => {
  const map = generateTown(7);
  const sim = new Simulation(map, { ...DEFAULT_SIM_CONFIG, randomDamage: false });
  const world = map.world;

  for (const t of sim.towns.towns.slice(1)) {
    it(`${t.def.name} has a school, church, grocery, businesses, houses and parks`, () => {
      const kinds = sim.buildings.buildings.filter((b) => b.town === t.index).map((b) => colourOf(b.gids[0]));
      const count = (f: (c: number) => boolean) => kinds.filter(f).length;
      assert.equal(count((c) => c === SCHOOL_COLOR), 1, 'one school');
      assert.ok(count((c) => c === CHURCH_COLOR) >= 1, 'a church (or two)');
      assert.equal(count((c) => c === GROCERY_COLOR), 1, 'one grocery store');
      assert.ok(count((c) => BUSINESS_COLORS.includes(c)) >= 3, 'several businesses');
      assert.ok(count((c) => c < HEALTHY_COLORS) >= 6, 'plenty of houses');

      // parks: separate patches of park lawn
      const seen = new Set<number>();
      let parks = 0;
      for (let y = t.def.y0; y <= t.def.y1; y++) {
        for (let x = t.def.x0; x <= t.def.x1; x++) {
          const i = world.index(x, y);
          if (seen.has(i) || !LOCAL.PARK.includes(world.ground[i] - 1)) continue;
          let size = 0;
          const stack = [[x, y]];
          seen.add(i);
          while (stack.length) {
            const [cx, cy] = stack.pop()!;
            size++;
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              const j = world.inBounds(cx + dx, cy + dy) ? world.index(cx + dx, cy + dy) : -1;
              if (j < 0 || seen.has(j) || !LOCAL.PARK.includes(world.ground[j] - 1)) continue;
              seen.add(j);
              stack.push([cx + dx, cy + dy]);
            }
          }
          if (size >= 12) parks++;
        }
      }
      assert.ok(parks >= 2, `${t.def.name} has ${parks} parks`);
    });
  }
});
