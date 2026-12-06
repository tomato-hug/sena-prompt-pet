import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SPRITES = path.join(ROOT, 'public', 'sprites');
const OUT = path.join(ROOT, 'guochao_skins_v1', 'rig_previews');
const ACTIONS_OUT = path.join(OUT, 'actions');
const DWEBS = fs.existsSync('/opt/homebrew/bin/dwebp') ? '/opt/homebrew/bin/dwebp' : 'dwebp';
const FFMPEG = fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg';

const skins = [
  { id: 'classic', dir: SPRITES },
  { id: 'qingci', dir: path.join(SPRITES, 'skins', 'qingci') },
  { id: 'jinli', dir: path.join(SPRITES, 'skins', 'jinli') },
  { id: 'shanhai', dir: path.join(SPRITES, 'skins', 'shanhai') },
  { id: 'patissier', dir: path.join(SPRITES, 'skins', 'patissier') },
];

const actions = [
  ['wave_hello_single', 8],
  ['stretch_break_single', 12],
  ['sip_cocoa_single', 13],
  ['groom_ear_single', 10],
  ['waiting_perk_loop', 8],
  ['console_concern_single', 12],
];

fs.mkdirSync(ACTIONS_OUT, { recursive: true });

function extractFrame(file, frame, outFile) {
  execFileSync(DWEBS, [file, '-crop', String(frame * 360), '0', '360', '440', '-o', outFile], {
    stdio: 'ignore',
  });
}

function makeContactSheet(files, outFile, layout, width, height) {
  const args = ['-y', '-loglevel', 'error'];
  for (const file of files) args.push('-i', file);
  args.push(
    '-filter_complex',
    `${files.map((_, index) => `[${index}:v]`).join('')}xstack=inputs=${files.length}:layout=${layout}`,
    outFile
  );
  execFileSync(FFMPEG, args, { stdio: 'ignore' });
  if (!fs.existsSync(outFile)) throw new Error(`Contact sheet was not created: ${width}x${height}`);
}

const idleFiles = [];
const actionSheets = [];
for (const skin of skins) {
  const idleFile = path.join(skin.dir, 'idle_loop.webp');
  if (!fs.existsSync(idleFile)) continue;
  const idleOut = path.join(OUT, `${skin.id}_idle.png`);
  extractFrame(idleFile, 0, idleOut);
  idleFiles.push(idleOut);

  const frames = [];
  for (const [clip, frame] of actions) {
    const source = path.join(skin.dir, `${clip}.webp`);
    if (!fs.existsSync(source)) continue;
    const outFile = path.join(ACTIONS_OUT, `${skin.id}_${clip.replace(/_single|_loop/, '')}.png`);
    extractFrame(source, frame, outFile);
    frames.push(outFile);
  }
  if (frames.length === 6) {
    const sheet = path.join(OUT, `${skin.id}_six_actions.png`);
    makeContactSheet(
      frames,
      sheet,
      '0_0|360_0|720_0|0_440|360_440|720_440',
      1080,
      880
    );
    actionSheets.push(sheet);
  }
}

if (idleFiles.length === 4) {
  makeContactSheet(idleFiles, path.join(OUT, '00_四套上機預覽.png'), '0_0|360_0|0_440|360_440', 720, 880);
}

console.log(`Exported ${idleFiles.length} idle previews, ${actionSheets.length} action sheets -> ${OUT}`);
