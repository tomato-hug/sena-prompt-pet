import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CLIP_FRAMES } from './clip_catalog.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SPRITES = path.join(ROOT, 'public', 'sprites');
const allowPartial = process.argv.includes('--allow-partial');
const clipsArg = process.argv.find((arg) => arg.startsWith('--clips='));
const selectedClips = clipsArg
  ? new Set(clipsArg.slice('--clips='.length).split(',').map((item) => item.trim()).filter(Boolean))
  : null;

const skins = [
  { id: 'classic', dir: SPRITES },
  { id: 'qingci', dir: path.join(SPRITES, 'skins', 'qingci') },
  { id: 'jinli', dir: path.join(SPRITES, 'skins', 'jinli') },
  { id: 'shanhai', dir: path.join(SPRITES, 'skins', 'shanhai') },
  { id: 'patissier', dir: path.join(SPRITES, 'skins', 'patissier') },
];

function inspectWebp(file) {
  const output = execFileSync('webpinfo', [file], { encoding: 'utf8' });
  const width = Number(output.match(/Width:\s+(\d+)/)?.[1]);
  const height = Number(output.match(/Height:\s+(\d+)/)?.[1]);
  const alpha = Number(output.match(/Alpha:\s+(\d+)/)?.[1]);
  if (!width || !height) throw new Error(`Cannot read WebP dimensions: ${file}`);
  if (height !== 440) throw new Error(`Expected height 440, received ${height}: ${file}`);
  if (!alpha) throw new Error(`Missing alpha channel: ${file}`);
  return width;
}

let errors = 0;
let checked = 0;
const expectedNames = Object.keys(CLIP_FRAMES);

for (const skin of skins) {
  if (!fs.existsSync(skin.dir)) {
    if (!allowPartial) {
      console.error(`Missing skin directory: ${skin.id}`);
      errors++;
    }
    continue;
  }
  for (const clip of expectedNames) {
    if (selectedClips && !selectedClips.has(clip)) continue;
    const file = path.join(skin.dir, `${clip}.webp`);
    if (!fs.existsSync(file)) {
      if (!allowPartial) {
        console.error(`Missing ${skin.id}/${clip}.webp`);
        errors++;
      }
      continue;
    }
    try {
      const width = inspectWebp(file);
      const expectedWidth = CLIP_FRAMES[clip] * 360;
      if (width !== expectedWidth) {
        throw new Error(`Expected width ${expectedWidth}, received ${width}: ${file}`);
      }
      checked++;
    } catch (error) {
      console.error(String(error instanceof Error ? error.message : error));
      errors++;
    }
  }
}

if (!fs.existsSync(path.join(SPRITES, 'companion_faces.webp'))) {
  console.error('Missing shared companion_faces.webp');
  errors++;
}

if (errors) {
  console.error(`Skin verification failed with ${errors} error(s).`);
  process.exit(1);
}
console.log(`Verified ${checked} WebP strips across ${skins.length} skins.`);
