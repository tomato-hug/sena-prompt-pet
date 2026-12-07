#!/usr/bin/env node
/**
 * 将内置高清序列帧打包为标准 `.sena-skin` (Deflate ZIP) 社区皮肤包示例，
 * 同时导出纯内存 `buildZipArchive` 供自动化验收测试构造正例与异常皮肤包。
 */
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const FRAME_W = 360;
const FRAME_H = 440;

const CLIP_DEFAULTS = {
  idle_loop: { fps: 10, loop: true },
  fidget_single: { fps: 14, loop: false },
  pat_single: { fps: 22, loop: false },
  poke_cheek_single: { fps: 18, loop: false },
  tail_flick_single: { fps: 18, loop: false },
  dizzy_single: { fps: 16, loop: false },
  lifted_start: { fps: 24, loop: false },
  lifted_loop: { fps: 18, loop: true },
  land_bounce: { fps: 24, loop: false },
  walk_start: { fps: 24, loop: false },
  walk_loop: { fps: 18, loop: true },
  walk_end: { fps: 24, loop: false },
  edge_peek_single: { fps: 15, loop: false },
  inspire_nod_single: { fps: 18, loop: false },
  combo_cheer_single: { fps: 18, loop: false },
  sleepy_pop_wake_single: { fps: 16, loop: false },
  wave_hello_single: { fps: 16, loop: false },
  stretch_break_single: { fps: 14, loop: false },
  sip_cocoa_single: { fps: 14, loop: false },
  groom_ear_single: { fps: 14, loop: false },
  waiting_perk_loop: { fps: 10, loop: true },
  console_concern_single: { fps: 14, loop: false },
  typing_start: { fps: 28, loop: false },
  typing_loop: { fps: 22, loop: true },
  typing_end: { fps: 26, loop: false },
  peeking_start: { fps: 24, loop: false },
  typing_to_peeking: { fps: 26, loop: false },
  peeking_loop: { fps: 8, loop: true },
  peeking_listen_loop: { fps: 8, loop: true },
  peeking_rest_loop: { fps: 8, loop: true },
  peeking_magic_loop: { fps: 18, loop: true },
  peeking_end: { fps: 24, loop: false },
  peeking_to_dancing: { fps: 24, loop: false },
  typing_to_dancing: { fps: 24, loop: false },
  dancing_start: { fps: 24, loop: false },
  dancing_loop: { fps: 18, loop: true },
  dancing_end: { fps: 24, loop: false },
  typing_to_cooldown: { fps: 24, loop: false },
  dancing_to_cooldown: { fps: 24, loop: false },
  cooldown_loop: { fps: 18, loop: true },
  cooldown_end: { fps: 24, loop: false },
  browsing_start: { fps: 24, loop: false },
  browsing_loop: { fps: 14, loop: true },
  browsing_end: { fps: 28, loop: false },
  sleepy_start: { fps: 20, loop: false },
  sleepy_loop: { fps: 8, loop: true },
  sleepy_end: { fps: 26, loop: false },
  thinking_start: { fps: 24, loop: false },
  thinking_loop: { fps: 20, loop: true },
  thinking_end: { fps: 24, loop: false },
  magic_cast_start: { fps: 24, loop: false },
  magic_cast_loop: { fps: 20, loop: true },
  magic_cast_end: { fps: 24, loop: false },
  magic_cast_to_happy: { fps: 24, loop: false },
  thinking_to_happy: { fps: 24, loop: false },
  happy_start: { fps: 24, loop: false },
  happy_loop: { fps: 20, loop: true },
  happy_end: { fps: 24, loop: false },
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32Buffer(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * 构建标准 ZIP 二进制归档
 * @param {Array<{ name: string, data: Buffer | Uint8Array, method?: 0 | 8, externalAttributes?: number, overrideCrc?: number }>} entries
 * @returns {Buffer}
 */
export function buildZipArchive(entries) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  for (const item of entries) {
    const nameBuf = Buffer.from(item.name, 'utf8');
    const rawBuf = Buffer.isBuffer(item.data) ? item.data : Buffer.from(item.data);
    const method = item.method === 0 ? 0 : 8;
    const compBuf = method === 8 ? zlib.deflateRawSync(rawBuf, { level: 6 }) : rawBuf;
    const crc = item.overrideCrc !== undefined ? item.overrideCrc >>> 0 : crc32Buffer(rawBuf);

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 bit
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    localParts.push(localHeader, compBuf);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x0314, 4); // Unix + v2.0
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(
      item.externalAttributes !== undefined ? item.externalAttributes >>> 0 : (0o100644 << 16) >>> 0,
      38
    );
    centralHeader.writeUInt32LE(localOffset, 42);
    nameBuf.copy(centralHeader, 46);

    centralParts.push(centralHeader);
    localOffset += localHeader.length + compBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(localOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function resolveDwebpBinary() {
  const candidates = [
    '/opt/homebrew/bin/dwebp',
    '/usr/local/bin/dwebp',
    'dwebp',
  ];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['-version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // try next
    }
  }
  throw new Error('dwebp binary not found; install webp tools to convert sprite strips.');
}

function readPngDimensions(buf) {
  if (buf.length < 33 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
    throw new Error('Invalid PNG header produced during conversion');
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const colorType = buf[25];
  return { width, height, colorType };
}

export async function packOfficialSampleSkin({
  sourceSkinDir = path.join(REPO_ROOT, 'public/sprites/skins/qingci'),
  outputSkinFile = path.join(REPO_ROOT, 'examples/skins/celadon-cranes.sena-skin'),
} = {}) {
  const dwebp = resolveDwebpBinary();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sena-skin-pack-'));

  try {
    const webpFiles = fs
      .readdirSync(sourceSkinDir)
      .filter(
        (f) =>
          !f.startsWith('.') &&
          f.endsWith('.webp') &&
          Object.prototype.hasOwnProperty.call(
            CLIP_DEFAULTS,
            f.replace(/\.webp$/, '')
          )
      )
      .sort();

    if (webpFiles.length === 0) {
      throw new Error(`No .webp sprite strips found in ${sourceSkinDir}`);
    }

    const manifestClips = {};
    const results = new Array(webpFiles.length);
    let cursor = 0;
    const concurrency = Math.min(10, webpFiles.length);

    const worker = async () => {
      while (cursor < webpFiles.length) {
        const idx = cursor;
        cursor += 1;
        const file = webpFiles[idx];
        const clipName = file.replace(/\.webp$/, '');
        const srcPath = path.join(sourceSkinDir, file);
        const outPngPath = path.join(tmpDir, `${clipName}.png`);
        await execFileAsync(dwebp, [srcPath, '-o', outPngPath]);
        const pngBuf = fs.readFileSync(outPngPath);
        const { width, height, colorType } = readPngDimensions(pngBuf);
        if (height !== FRAME_H || width % FRAME_W !== 0) {
          throw new Error(`Unexpected dimensions ${width}x${height} for ${clipName}`);
        }
        if (colorType !== 6 && colorType !== 4) {
          throw new Error(`Expected RGBA PNG for ${clipName}, got colorType=${colorType}`);
        }
        const frames = width / FRAME_W;
        const defaults = CLIP_DEFAULTS[clipName] ?? { fps: 10, loop: false };
        const entryPath = `clips/${clipName}.png`;
        results[idx] = {
          clipName,
          meta: {
            frames,
            fps: defaults.fps,
            loop: defaults.loop,
            file: entryPath,
          },
          entry: {
            name: entryPath,
            data: pngBuf,
            method: 0,
          },
        };
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    const zipEntries = results.map((item) => {
      manifestClips[item.clipName] = item.meta;
      return item.entry;
    });

    const manifest = {
      schemaVersion: 1,
      id: 'celadon-cranes',
      name: '天青云鹤 · 示例包',
      nameEn: 'Celadon Cranes (Sample)',
      author: 'Sena Studio',
      version: '1.0.0',
      description:
        '星奈官方发布的社区 .sena-skin 示例皮肤包（源自宋韵汝窑天青釉系列，包含完整 58 组 Retina 透明 PNG 动作序列帧）。',
      license: 'CC-BY-4.0',
      accent: '#5A9AA8',
      swatches: ['#88B9C3', '#F4EFE4', '#C89B54'],
      fps: 10,
      frameWidth: FRAME_W,
      frameHeight: FRAME_H,
      clips: manifestClips,
    };

    const readmeText = [
      '# 天青云鹤 · 示例皮肤包 (celadon-cranes.sena-skin)',
      '',
      '本文件是星奈 (SenaPromptPet) 官方提供的 `.sena-skin` 标准示例皮肤包。',
      '导入路径：星奈面板 -> 设置 -> 桌宠外观 -> 「导入皮肤包 (.sena-skin)」。',
      '格式规范详见仓库 `docs/sena-skin-spec.md`。',
      '',
    ].join('\n');

    const orderedEntries = [
      {
        name: 'manifest.json',
        data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
        method: 8,
      },
      {
        name: 'README.md',
        data: Buffer.from(readmeText, 'utf8'),
        method: 8,
      },
      ...zipEntries,
    ];

    fs.mkdirSync(path.dirname(outputSkinFile), { recursive: true });
    const archiveBuf = buildZipArchive(orderedEntries);
    fs.writeFileSync(outputSkinFile, archiveBuf);

    return {
      outputSkinFile,
      clipCount: Object.keys(manifestClips).length,
      byteSize: archiveBuf.length,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const result = await packOfficialSampleSkin();
  console.log(
    `✦ Packed ${result.clipCount} clips -> ${result.outputSkinFile} (${(
      result.byteSize /
      (1024 * 1024)
    ).toFixed(2)} MB)`
  );
}
