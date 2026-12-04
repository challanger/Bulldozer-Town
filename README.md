# Bulldozer Town

A top-down pixel-art bulldozer game made with **Phaser 3** and **TypeScript**. Drive through a small
town and flatten it: every square you drive over turns from grass to dirt, and buildings, walls,
trees and roads fall one square at a time. People and cars run away from you.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests for the game logic (no browser needed)
npm run build      # typecheck + production build in dist/
```

## Controls

| Input | Action |
| --- | --- |
| WASD / arrow keys | Drive |
| Hold left mouse button | Steer toward the cursor |
| Touch (phones/tablets) | Touch and drag anywhere for a joystick, **HORN** button to honk |
| Space | Horn (scares people and cars nearby) |
| M / SND button | Mute |

## Gameplay rules

- A rock border surrounds the map and cannot be passed. Rivers are impassable except on bridges.
- Grass and fields turn brown under the bulldozer and **grow back after 2 seconds**
  (`regrowDelay`). Roads are never bulldozed and do not slow you down.
- Walls and trees are demolished when the blade pushes through them, **only the squares you
  touch**. They are not tracked or rewarded.
- Pushing slows you down: **building (25% speed) < wall (45%) < tree (60%)**. Bigger things also
  take longer to knock down.
- The map has **four towns** (Pebblebrook, Millhaven, Oakridge, Crumbleton). Only the first is open;
  the others are ringed by striped barricades (padlocked where roads enter).
- About **25% of each town's buildings are broken** (grey, cracked, falling down). Demolishing a
  whole broken building (every square) counts toward the
  town. Flatten all of a town's broken buildings to unlock the next town; a cleared town stays cleared.
- There is no money. Flattening a **healthy** building earns nothing, counts as damage (shown on the
  success screen) and adds a star (see below).
- 4 seconds after a building is flattened (`rebuildDelay`) a **repair crew** walks in, wanders about
  the site (marked with pylons, with a progress bar in the middle) and rebuilds it over 6 seconds
  (`rebuildTime`). It comes back healthy, so it can no longer count
  toward the town. The crew waits while the bulldozer is parked on the site.
- **Game over:** when the police catch you (3 stars brings them).
- **Success:** once every broken building in every town has been demolished you win. Both end
  screens have a **Restart** button (or press Enter / R).
- Roads and bridges are **two tiles wide** (one lane each way). The bulldozer and the cars each fit
  in one lane. Cars stay on roads and bridges (never grass or dirt) and **keep to the right**.
  Panicking cars may swerve across lanes. People walk around town and flee when you get close.
  Nobody gets hurt.
- When a town is cleared, an **arrow** points to the bridge on the road into the newly opened town
  (at the screen edge, or over the bridge once it is in view) until you drive into that town.
- Plenty of **traffic**: 8 cars per town plus cars on the roads between towns. Cars queue behind
  each other (`CARS_PER_TOWN` / `COUNTRY_CARS` in `mapgen.ts`).
- When a town's barricades open, the road underneath is restored (padlocked gates sit on roads).

## Editing the map in Tiled

The map is `public/assets/town.json`, a normal [Tiled](https://www.mapeditor.org) map (open
`bulldozer-town.tiled-project` or the JSON directly).

- **Layers:** `ground` (grass, dirt, water, fields) and `structures` (buildings, roads, walls,
  trees, rocks, bridges). A structure on top overrides the ground below it (a bridge on water is
  passable).
- **Towns:** the `towns` object layer holds one rectangle per town with a custom `order` property
  (1 = first, open from the start) and a name. Buildings are assigned to the town whose rectangle
  contains them. Barricade (`gate`) tiles placed on a town's border are removed when it unlocks.
- **Building tile properties:** `broken` (bool) marks the derelict tiles (the 5th colour in the
  tileset); only buildings made of broken tiles count. `edges` (N=1, E=2, S=4, W=8) marks the sides of a piece that face the
  outside, so touching buildings are still counted separately. Leave the defaults when painting.
- **Spawns:** the `spawns` object layer holds point objects with class `player` (one), `person`
  and `car` (cars should sit on road tiles). Add/move/delete them freely.
- **Tile rules are tile properties:** open the tileset (Edit Tileset) and change `kind`, `solid`,
  `demolishable`, `slow` (speed multiplier while pushing) and `toughness` (seconds to demolish).
  The game reads these from the map at startup, so changes take effect immediately.
- **Buildings** are made of pieces (corners, edges, centre, door, chimney, skylight) in four
  colours; place any rectangle you like. Roads and walls come in 16 auto-tile variants named by
  neighbour mask (N=1, E=2, S=4, W=8), so you can use Tiled's terrain/auto-mapping if you wish.
- **Save with** *Map properties > Tile Layer Format = CSV* (Phaser cannot read compressed layers;
  the game shows an error message telling you this if you forget).

`npm run preview:map` renders the map to `preview/map.png` without a browser.

## Art

All pixel art (tileset, bulldozer, people, cars) is drawn by code in `tools/art.ts` and written to
PNGs by `npm run assets`. You can replace the PNGs in `public/assets/` with hand-drawn art that
uses the same layout (32px tiles, 16 columns). `npm run assets -- --art-only` regenerates only the
PNGs and leaves your edited `town.json` alone; **without `--art-only` it regenerates `town.json`
and overwrites your map edits.**

## Project layout

```
src/logic/        Game rules, no Phaser (tested): world grid, bulldozer movement and collision,
                  demolition, NPC behaviour, input maths, map generator, Tiled import/export
src/game/         Phaser scenes: Boot (loading), Game (rendering), UI (HUD, joystick, buttons),
                  audio.ts (Web Audio synthesised sound effects)
tools/            Pixel-art generator, asset/map exporter, map preview
tests/            Unit tests (node:test, run with tsx)
public/assets/    tileset.png, sprite sheets, town.json
```

Sound effects are synthesised at runtime with the Web Audio API (engine that reacts to speed and
load, a different crash for each structure type, car horns, startled people, bumps).


## Stars and police

- Every square of a *healthy* building you flatten earns one star (broken buildings, walls, trees give none). Running over a person or car also removes them and earns a star. Driving into a repair crew at work scatters them (the building stays flattened) and jumps you straight to 3 stars. Stars last for the whole run and cap at 3.
- At **3 stars** police cars appear from all eight directions and chase you (they may drive on roads, grass and dirt, but not through buildings, walls or trees).
- If a police car touches the bulldozer the game is over ("BUSTED!").
- People and cars only run away while the bulldozer is moving (the horn still scares them). Logic lives in `src/logic/police.ts`; tests in `tests/police.test.ts`.
- Some cars are police cars on patrol (lights off, driving like normal traffic). At 3 stars they join the chase and more come in from every direction.

## Starter town

The game starts in **Sprout Hill**, a tiny town with four small buildings: three healthy, one broken. Flatten the broken one to open the first big town, Pebblebrook (a padlocked gate on the road leads out of the valley); the rest unlock in order as before. The intro is a short welcome message instead of a rules list.
- Calm people and cars stop before walking or driving into the bulldozer, and carry on once it moves away.

## Bigger towns, random damage

- The four big towns are 48x38 tiles. Each has a school (with a flag), one or two churches (cross on the roof), a grocery store (cart sign), several businesses, lots of houses, and a few parks (flower/striped lawn with trees). The starter town is unchanged.
- **Which buildings are derelict is random every game**: when a game starts (and on restart) 35-45% of the buildings in each big town (at least 8) are turned into ruins (`src/logic/damage.ts`). The rebuild crew puts back the same kind of building. Buildings you mark as ruins in Tiled also stay ruins.
- Tests use fixed seeds (`SimConfig.seed`) so they stay repeatable; set `randomDamage: false` to switch the random damage off.


## Streets and lots

- Every lot has a sidewalk around it. Houses get a driveway out to the road; the school, church, grocery and
  businesses get a car park in front.
- Roads meet in intersections with zebra crossings, a traffic light on each corner, and street lights
  along the sidewalks. Lights and lamps are props: the bulldozer can knock them down.
- Traffic lights (`src/logic/traffic.ts`) alternate east-west and north-south; cars wait at the line on
  red or yellow. People and chased cars ignore them.
- The arrow to the next town points at the town's nearest edge (its gate, just past the bridge), and the
  distance is shown in kilometres (one square = 50 m).
- Junctions (`src/logic/junctions.ts`): crossings have a light on every corner; T-junctions have lights
  on their long side and zebra crossings across every road that leaves them, full width.
- Lights run north-south together, then (after yellow and a moment of all-red) east-west together. Each
  post shows both: left lamp stack east-west, right stack north-south. Cars stop before the crossing.
- Parks have a playground (swings, sandbox, slide) and benches round the edge.
- Cars sometimes pull into a driveway or car park they pass, wait a few seconds, then back out onto the road.
  Car parks are only as wide as their building.
- Stars show at the top middle of the screen, only while you have at least one. A star wears off two minutes after
  the last one was earned (or the last offence), then one more every two minutes. Drop below 3 stars and the police
  give up the chase.
