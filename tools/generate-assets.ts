/**
 * Generates everything in public/assets:
 *   tileset.png, bulldozer.png, people.png, cars.png, police.png, exclaim.png  (pixel art)
 *   town.json                                                       (Tiled map)
 *
 * Usage: npm run assets
 *
 * WARNING: this overwrites town.json. Once you start editing the map in Tiled,
 * do not run this again unless you want to start over (use `npm run assets -- --art-only`
 * to refresh only the PNGs).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateTown } from '../src/logic/mapgen';
import { exportTiledMap } from '../src/logic/tiled';
import { buildTileset, bulldozerSheet, carsSheet, exclaim, peopleSheet, policeSheet } from './art';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'assets');
mkdirSync(out, { recursive: true });

const artOnly = process.argv.includes('--art-only');

writeFileSync(join(out, 'tileset.png'), buildTileset().toPNG());
writeFileSync(join(out, 'bulldozer.png'), bulldozerSheet().toPNG());
writeFileSync(join(out, 'people.png'), peopleSheet().toPNG());
writeFileSync(join(out, 'cars.png'), carsSheet().toPNG());
writeFileSync(join(out, 'police.png'), policeSheet().toPNG());
writeFileSync(join(out, 'exclaim.png'), exclaim().toPNG());

if (!artOnly) {
  const map = exportTiledMap(generateTown(7));
  writeFileSync(join(out, 'town.json'), JSON.stringify(map));
  console.log(`Wrote town.json (${map.width}x${map.height} tiles)`);
}

// A Tiled project file so the folder opens nicely in Tiled.
writeFileSync(
  join(root, 'bulldozer-town.tiled-project'),
  JSON.stringify(
    {
      automappingRulesFile: '',
      commands: [],
      compatibilityVersion: 1100,
      extensionsPath: 'extensions',
      folders: ['public/assets'],
      propertyTypes: [],
    },
    null,
    2,
  ),
);
console.log('Wrote art to', out);
