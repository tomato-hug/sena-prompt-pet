// 星奈社区皮肤包 (.sena-skin) 零代码安全解析、完整性校验与 IndexedDB 存储引擎
// 安全红线：仅解析 manifest.json 与透明 PNG 像素数据，严禁执行任何脚本，严格限制帧数、分辨率与解压体积上限

import { CLIP_MANIFEST, type ClipSpec } from '../companion/animation.ts';
import { PET_SKIN_IDS, toUgcPetSkinId, type UgcPetSkinId } from './petSkin.ts';
import type { AppLocale } from './types.ts';

export const SENA_SKIN_FORMAT_VERSION = 1;
export const SENA_SKIN_FRAME_WIDTH = 360;
export const SENA_SKIN_FRAME_HEIGHT = 440;
export const MAX_SKIN_ARCHIVE_BYTES = 120 * 1024 * 1024; // 120 MB
export const MAX_SKIN_UNCOMPRESSED_BYTES = 240 * 1024 * 1024; // 240 MB anti-zip-bomb cap
export const MAX_SKIN_ZIP_ENTRIES = 2000;
export const MAX_CLIP_FRAMES = 64;
export const MIN_CLIP_FPS = 1;
export const MAX_CLIP_FPS = 60;

const UGC_SKINS_DB_NAME = 'sena_ugc_skin_packs_v1';
const STORE_PACKS = 'skin_packs';
const STORE_CLIPS = 'skin_clips';
const UGC_INDEX_STORAGE_ID = 'sena_ugc_skins_index_v1';

const FORBIDDEN_EXECUTABLE_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.html',
  '.htm',
  '.svg',
  '.xml',
  '.wasm',
  '.sh',
  '.bash',
  '.zsh',
  '.command',
  '.bat',
  '.cmd',
  '.ps1',
  '.exe',
  '.dll',
  '.dylib',
  '.so',
  '.app',
  '.py',
  '.rb',
  '.php',
]);

export interface SenaSkinClipDeclaration {
  file?: string;
  frameFiles?: string[];
  frames: number;
  fps: number;
  loop?: boolean;
}

export interface SenaSkinManifestRaw {
  formatVersion?: number;
  id: string;
  name: string | { 'zh-CN'?: string; en?: string };
  author: string;
  version: string;
  description?: string;
  accent?: string;
  swatches?: string[];
  fps?: number;
  frameSize?: { width: number; height: number };
  clips: Record<string, SenaSkinClipDeclaration>;
}

export interface InstalledUgcSkinSummary {
  skinId: UgcPetSkinId;
  slug: string;
  nameZh: string;
  nameEn: string;
  author: string;
  version: string;
  description?: string;
  accent: string;
  swatches: string[];
  clipCount: number;
  clipSpecs: Record<string, ClipSpec>;
  installedAt: number;
}

export interface ValidatedSkinPack {
  summary: InstalledUgcSkinSummary;
  clipPngBlobs: Record<string, Uint8Array>;
}

export class SkinPackValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'SkinPackValidationError';
    this.code = code;
  }
}

function msg(locale: AppLocale, zh: string, en: string): string {
  return locale === 'en' ? en : zh;
}

// IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntryMeta {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  crc32: number;
  localHeaderOffset: number;
  externalAttributes: number;
  isDirectory: boolean;
}

function isIgnoredOsMetadataPath(entryPath: string): boolean {
  const parts = entryPath.split('/');
  return (
    entryPath.startsWith('__MACOSX/') ||
    parts.some((p) => p === '.DS_Store' || p.startsWith('._'))
  );
}

function validateSafeZipPath(rawPath: string, locale: AppLocale): string {
  if (!rawPath || rawPath.includes('\0')) {
    throw new SkinPackValidationError(
      'UNSAFE_PATH',
      msg(locale, '皮肤包包含非法空字节路径，已拒绝导入。', 'Skin pack contains null-byte path.')
    );
  }
  if (rawPath.startsWith('/') || rawPath.startsWith('\\') || /^[a-zA-Z]:/.test(rawPath)) {
    throw new SkinPackValidationError(
      'UNSAFE_PATH',
      msg(
        locale,
        `皮肤包包含绝对路径「${rawPath}」，存在越界风险，已拒绝导入。`,
        `Skin pack contains unsafe absolute path "${rawPath}".`
      )
    );
  }
  const normalized = rawPath.replace(/\\/g, '/');
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (seg === '..') {
      throw new SkinPackValidationError(
        'PATH_TRAVERSAL',
        msg(
          locale,
          `皮肤包包含路径穿越「${rawPath}」，已拦截。`,
          `Path traversal detected in skin pack: "${rawPath}".`
        )
      );
    }
  }
  return normalized.replace(/^\.\//, '');
}

function checkExtensionAllowlist(cleanPath: string, locale: AppLocale): void {
  const lower = cleanPath.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';
  if (FORBIDDEN_EXECUTABLE_EXTENSIONS.has(ext)) {
    throw new SkinPackValidationError(
      'FORBIDDEN_FILE_TYPE',
      msg(
        locale,
        `安全拦截：皮肤包内严禁包含脚本或可执行文件（${cleanPath}）。`,
        `Security block: scripts or executable files are forbidden (${cleanPath}).`
      )
    );
  }
  const baseName = lower.split('/').pop() || '';
  const allowedDoc =
    baseName === 'manifest.json' ||
    baseName === 'readme.md' ||
    baseName === 'readme.txt' ||
    baseName === 'license' ||
    baseName === 'license.txt';
  if (!allowedDoc && ext !== '.png') {
    throw new SkinPackValidationError(
      'UNSUPPORTED_ASSET_TYPE',
      msg(
        locale,
        `皮肤包仅允许包含 manifest.json 与透明 PNG 序列帧，不支持「${cleanPath}」。`,
        `Skin pack only allows manifest.json and transparent PNG strips; "${cleanPath}" is not permitted.`
      )
    );
  }
}

async function inflateRawWithLimit(
  compressed: Uint8Array,
  expectedSize: number,
  maxAllowedBytes: number,
  locale: AppLocale
): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new SkinPackValidationError(
      'DECOMPRESSION_UNSUPPORTED',
      msg(locale, '当前运行环境不支持原生 ZIP 解压流。', 'DecompressionStream is unavailable.')
    );
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();

  const writePromise = writer
    .write(compressed as unknown as BufferSource)
    .then(() => writer.close())
    .catch(() => {});

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxAllowedBytes || total > expectedSize + 64) {
          await reader.cancel().catch(() => {});
          throw new SkinPackValidationError(
            'ZIP_BOMB_DETECTED',
            msg(
              locale,
              '皮肤包解压体积异常膨胀，已触发防滥用安全上限拦截。',
              'Decompressed size exceeded safety limit (potential zip bomb).'
            )
          );
        }
        chunks.push(value);
      }
    }
  } catch (err) {
    if (err instanceof SkinPackValidationError) throw err;
    throw new SkinPackValidationError(
      'CORRUPT_DEFLATE_STREAM',
      msg(
        locale,
        '皮肤包压缩数据流已损坏，无法解压。',
        'Corrupted deflate stream inside .sena-skin archive.'
      )
    );
  }
  await writePromise;

  const out = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    out.set(ch, offset);
    offset += ch.byteLength;
  }
  return out;
}

async function unpackSafeZipArchive(
  archiveBytes: Uint8Array,
  locale: AppLocale
): Promise<Map<string, Uint8Array>> {
  if (archiveBytes.byteLength < 22) {
    throw new SkinPackValidationError(
      'INVALID_ZIP',
      msg(
        locale,
        '文件太小或已损坏，不是有效的 .sena-skin (ZIP) 皮肤包。',
        'File is too small or corrupted (not a valid .sena-skin ZIP archive).'
      )
    );
  }
  if (archiveBytes.byteLength > MAX_SKIN_ARCHIVE_BYTES) {
    throw new SkinPackValidationError(
      'ARCHIVE_TOO_LARGE',
      msg(
        locale,
        '皮肤包文件超过 120 MB 上限，请精简后再导入。',
        'Skin pack exceeds the 120 MB archive size limit.'
      )
    );
  }

  const view = new DataView(
    archiveBytes.buffer,
    archiveBytes.byteOffset,
    archiveBytes.byteLength
  );
  // Check PK\x03\x04 or PK\x05\x06 at start
  const firstSig = view.getUint32(0, true);
  if (firstSig !== 0x04034b50 && firstSig !== 0x06054b50) {
    throw new SkinPackValidationError(
      'INVALID_ZIP_MAGIC',
      msg(
        locale,
        '文件头不是标准 .sena-skin (ZIP) 格式，请确认未误传单张图片或 RAR/7z 压缩包。',
        'Invalid .sena-skin header (expected standard ZIP format).'
      )
    );
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50 within last 65KB
  const minEocdOffset = Math.max(0, archiveBytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let pos = archiveBytes.byteLength - 22; pos >= minEocdOffset; pos--) {
    if (view.getUint32(pos, true) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new SkinPackValidationError(
      'CORRUPT_ZIP_EOCD',
      msg(
        locale,
        '皮肤包目录索引（EOCD）缺失或损坏，请重新打包。',
        'Corrupted .sena-skin ZIP archive (missing central directory).'
      )
    );
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (totalEntries === 0) {
    throw new SkinPackValidationError(
      'EMPTY_ARCHIVE',
      msg(locale, '皮肤包为空，未包含任何文件。', 'Skin pack archive is empty.')
    );
  }
  if (totalEntries > MAX_SKIN_ZIP_ENTRIES) {
    throw new SkinPackValidationError(
      'TOO_MANY_ENTRIES',
      msg(
        locale,
        `皮肤包内文件数量（${totalEntries}）超过安全上限（${MAX_SKIN_ZIP_ENTRIES}）。`,
        `Skin pack contains too many files (${totalEntries} > ${MAX_SKIN_ZIP_ENTRIES}).`
      )
    );
  }
  if (cdOffset + cdSize > archiveBytes.byteLength) {
    throw new SkinPackValidationError(
      'CORRUPT_ZIP_CD',
      msg(
        locale,
        '皮肤包中央目录偏移越界，压缩包已截断或损坏。',
        'Corrupted .sena-skin central directory bounds.'
      )
    );
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const entries: ZipEntryMeta[] = [];
  let ptr = cdOffset;
  let declaredUncompressedSum = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > archiveBytes.byteLength || view.getUint32(ptr, true) !== 0x02014b50) {
      throw new SkinPackValidationError(
        'CORRUPT_ZIP_ENTRY',
        msg(locale, '皮肤包条目头损坏，无法解析。', 'Corrupted central directory entry.')
      );
    }
    const flags = view.getUint16(ptr + 8, true);
    if ((flags & 0x0001) !== 0) {
      throw new SkinPackValidationError(
        'ENCRYPTED_ZIP_UNSUPPORTED',
        msg(
          locale,
          '不支持加密的压缩包，请使用无密码标准 ZIP 打包 .sena-skin。',
          'Password-encrypted archives are not supported.'
        )
      );
    }
    const compressionMethod = view.getUint16(ptr + 10, true);
    const crc32 = view.getUint32(ptr + 16, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const uncompressedSize = view.getUint32(ptr + 24, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const externalAttributes = view.getUint32(ptr + 38, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);

    const nameStart = ptr + 46;
    if (nameStart + nameLen + extraLen + commentLen > archiveBytes.byteLength) {
      throw new SkinPackValidationError(
        'CORRUPT_ZIP_ENTRY',
        msg(locale, '皮肤包文件名字段越界，压缩包已损坏。', 'Truncated entry filename in archive.')
      );
    }
    const rawName = decoder.decode(archiveBytes.subarray(nameStart, nameStart + nameLen));
    ptr = nameStart + nameLen + extraLen + commentLen;

    // Reject Unix symlinks (mode S_IFLNK = 0o120000 in top 16 bits of externalAttributes)
    const unixMode = (externalAttributes >>> 16) & 0xf000;
    if (unixMode === 0xa000) {
      throw new SkinPackValidationError(
        'SYMLINK_FORBIDDEN',
        msg(
          locale,
          `安全拦截：皮肤包严禁包含符号链接（${rawName}）。`,
          `Security block: symbolic links are forbidden (${rawName}).`
        )
      );
    }

    const cleanName = validateSafeZipPath(rawName, locale);
    const isDirectory = cleanName.endsWith('/');
    if (isDirectory || !cleanName || isIgnoredOsMetadataPath(cleanName)) {
      continue;
    }

    declaredUncompressedSum += uncompressedSize;
    if (declaredUncompressedSum > MAX_SKIN_UNCOMPRESSED_BYTES) {
      throw new SkinPackValidationError(
        'UNCOMPRESSED_LIMIT_EXCEEDED',
        msg(
          locale,
          '皮肤包解压总大小超过 240 MB 安全上限，已拒绝导入。',
          'Total uncompressed skin size exceeds the 240 MB safety cap.'
        )
      );
    }

    entries.push({
      name: cleanName,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      crc32,
      localHeaderOffset,
      externalAttributes,
      isDirectory: false,
    });
  }

  // Strip optional single top-level wrapper folder (e.g. `my-skin/manifest.json` -> `manifest.json`)
  const hasRootManifest = entries.some((e) => e.name === 'manifest.json');
  let commonRootPrefix = '';
  if (!hasRootManifest) {
    const nestedManifests = entries.filter((e) => e.name.endsWith('/manifest.json'));
    if (nestedManifests.length === 1) {
      const candidatePrefix = nestedManifests[0].name.slice(
        0,
        nestedManifests[0].name.length - 'manifest.json'.length
      );
      if (
        candidatePrefix.split('/').filter(Boolean).length === 1 &&
        entries.every((e) => e.name.startsWith(candidatePrefix))
      ) {
        commonRootPrefix = candidatePrefix;
      }
    }
  }

  const files = new Map<string, Uint8Array>();
  let actualUncompressedTotal = 0;

  for (const entry of entries) {
    const relName = commonRootPrefix
      ? entry.name.slice(commonRootPrefix.length)
      : entry.name;
    if (!relName || isIgnoredOsMetadataPath(relName)) continue;

    checkExtensionAllowlist(relName, locale);

    const lh = entry.localHeaderOffset;
    if (lh + 30 > archiveBytes.byteLength || view.getUint32(lh, true) !== 0x04034b50) {
      throw new SkinPackValidationError(
        'CORRUPT_LOCAL_HEADER',
        msg(
          locale,
          `皮肤包文件头损坏（${relName}）。`,
          `Corrupted local file header for "${relName}".`
        )
      );
    }
    const localNameLen = view.getUint16(lh + 26, true);
    const localExtraLen = view.getUint16(lh + 28, true);
    const dataStart = lh + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > archiveBytes.byteLength) {
      throw new SkinPackValidationError(
        'TRUNCATED_ENTRY_DATA',
        msg(
          locale,
          `皮肤包内「${relName}」数据不完整（压缩包已被截断）。`,
          `Truncated file data for "${relName}".`
        )
      );
    }

    const rawSlice = archiveBytes.subarray(dataStart, dataEnd);
    let content: Uint8Array;
    if (entry.compressionMethod === 0) {
      content = new Uint8Array(rawSlice);
    } else if (entry.compressionMethod === 8) {
      const remainingBudget = MAX_SKIN_UNCOMPRESSED_BYTES - actualUncompressedTotal;
      content = await inflateRawWithLimit(
        rawSlice,
        entry.uncompressedSize,
        remainingBudget,
        locale
      );
    } else {
      throw new SkinPackValidationError(
        'UNSUPPORTED_COMPRESSION',
        msg(
          locale,
          `不支持的 ZIP 压缩算法（method=${entry.compressionMethod}，文件：${relName}），请使用标准 Deflate 或 Store 打包。`,
          `Unsupported ZIP compression method (${entry.compressionMethod}) on "${relName}".`
        )
      );
    }

    actualUncompressedTotal += content.byteLength;
    if (content.byteLength !== entry.uncompressedSize) {
      throw new SkinPackValidationError(
        'SIZE_MISMATCH',
        msg(
          locale,
          `皮肤包文件已损坏：「${relName}」解压字节数与目录声明不符。`,
          `Corrupted file "${relName}": uncompressed size mismatch.`
        )
      );
    }

    const actualCrc = computeCrc32(content);
    if (actualCrc !== entry.crc32) {
      throw new SkinPackValidationError(
        'CRC32_MISMATCH',
        msg(
          locale,
          `皮肤包文件已损坏：「${relName}」CRC32 完整性校验失败。`,
          `Corrupted file "${relName}": CRC32 checksum mismatch.`
        )
      );
    }

    files.set(relName, content);
  }

  return files;
}

export interface PngHeaderInfo {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  hasTransparency: boolean;
}

export function inspectPngHeader(
  bytes: Uint8Array,
  fileLabel: string,
  locale: AppLocale
): PngHeaderInfo {
  if (bytes.byteLength < 33) {
    throw new SkinPackValidationError(
      'INVALID_PNG',
      msg(
        locale,
        `「${fileLabel}」不是有效的 PNG 图片（文件过短）。`,
        `"${fileLabel}" is not a valid PNG image.`
      )
    );
  }
  const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== pngSig[i]) {
      throw new SkinPackValidationError(
        'INVALID_PNG_MAGIC',
        msg(
          locale,
          `「${fileLabel}」文件头不是标准 PNG 格式（禁止伪造后缀名）。`,
          `"${fileLabel}" does not have a valid PNG signature.`
        )
      );
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ihdrLen = view.getUint32(8, false);
  const ihdrTag = view.getUint32(12, false);
  if (ihdrLen !== 13 || ihdrTag !== 0x49484452) {
    throw new SkinPackValidationError(
      'INVALID_PNG_IHDR',
      msg(
        locale,
        `「${fileLabel}」缺少标准 PNG IHDR 尺寸头。`,
        `"${fileLabel}" is missing a valid PNG IHDR chunk.`
      )
    );
  }

  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  const bitDepth = bytes[24];
  const colorType = bytes[25];

  // ColorType 6 = RGBA, 4 = Grayscale+Alpha; ColorType 3/2/0 may carry a tRNS chunk
  let hasTransparency = colorType === 6 || colorType === 4;
  if (!hasTransparency) {
    let chunkPos = 8;
    while (chunkPos + 12 <= bytes.byteLength) {
      const cLen = view.getUint32(chunkPos, false);
      const cType = view.getUint32(chunkPos + 4, false);
      if (cType === 0x74524e53) {
        // 'tRNS'
        hasTransparency = true;
        break;
      }
      if (cType === 0x49444154 || cType === 0x49454e44) break;
      chunkPos += 12 + cLen;
    }
  }

  return { width, height, bitDepth, colorType, hasTransparency };
}

function sanitizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : fallback;
}

async function stitchFramePngsInBrowser(
  frameBlobs: Uint8Array[],
  clipName: string,
  locale: AppLocale
): Promise<Uint8Array> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new SkinPackValidationError(
      'FRAME_STITCH_REQUIRES_CANVAS',
      msg(
        locale,
        `动作「${clipName}」采用单帧目录结构，当前无头环境不支持拼合，请使用横向序列帧条带 PNG。`,
        `Clip "${clipName}" uses individual frame files which require browser Canvas to stitch.`
      )
    );
  }
  const canvas = document.createElement('canvas');
  canvas.width = SENA_SKIN_FRAME_WIDTH * frameBlobs.length;
  canvas.height = SENA_SKIN_FRAME_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new SkinPackValidationError(
      'CANVAS_UNAVAILABLE',
      msg(locale, '无法初始化画布拼合序列帧。', 'Canvas 2D context unavailable.')
    );
  }
  for (let i = 0; i < frameBlobs.length; i++) {
    const url = URL.createObjectURL(
      new Blob([frameBlobs[i] as unknown as BlobPart], { type: 'image/png' })
    );
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('decode failed'));
        el.src = url;
      });
      ctx.drawImage(img, i * SENA_SKIN_FRAME_WIDTH, 0);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) {
    throw new SkinPackValidationError(
      'STITCH_ENCODE_FAILED',
      msg(locale, `动作「${clipName}」序列帧拼合导出失败。`, `Failed to encode stitched strip for "${clipName}".`)
    );
  }
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * 校验并解析 `.sena-skin` 二进制字节流（纯内存校验，不副作用落盘，方便单元测试与导入预览复用）
 */
export async function validateAndParseSenaSkinArchive(
  archiveBytes: Uint8Array | ArrayBuffer,
  locale: AppLocale = 'zh-CN'
): Promise<ValidatedSkinPack> {
  const normalizedBytes =
    archiveBytes instanceof Uint8Array
      ? archiveBytes
      : new Uint8Array(archiveBytes);
  const files = await unpackSafeZipArchive(normalizedBytes, locale);

  const manifestBytes = files.get('manifest.json');
  if (!manifestBytes) {
    throw new SkinPackValidationError(
      'MISSING_MANIFEST',
      msg(
        locale,
        '皮肤包缺少根目录 manifest.json 清单文件，请参照《.sena-skin 格式规范》补充。',
        'Skin pack is missing manifest.json at the archive root.'
      )
    );
  }

  let rawManifest: SenaSkinManifestRaw;
  try {
    rawManifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
  } catch {
    throw new SkinPackValidationError(
      'INVALID_MANIFEST_JSON',
      msg(
        locale,
        'manifest.json 不是合法的 UTF-8 JSON 格式，请检查语法括号与逗号。',
        'manifest.json is not valid UTF-8 JSON.'
      )
    );
  }

  if (!rawManifest || typeof rawManifest !== 'object' || Array.isArray(rawManifest)) {
    throw new SkinPackValidationError(
      'INVALID_MANIFEST_ROOT',
      msg(locale, 'manifest.json 根节点必须为 JSON 对象。', 'manifest.json root must be an object.')
    );
  }

  if (
    rawManifest.formatVersion !== undefined &&
    rawManifest.formatVersion !== SENA_SKIN_FORMAT_VERSION
  ) {
    throw new SkinPackValidationError(
      'UNSUPPORTED_FORMAT_VERSION',
      msg(
        locale,
        `不支持的皮肤包规范版本（formatVersion=${String(rawManifest.formatVersion)}），请升级星奈客户端。`,
        `Unsupported formatVersion (${String(rawManifest.formatVersion)}).`
      )
    );
  }

  const rawSlug = typeof rawManifest.id === 'string' ? rawManifest.id.trim().toLowerCase() : '';
  if (!/^[a-z0-9][a-z0-9_-]{1,47}$/.test(rawSlug)) {
    throw new SkinPackValidationError(
      'INVALID_SKIN_ID',
      msg(
        locale,
        'manifest.json 的 id 字段不合法（需为 2～48 位小写字母、数字、连字符或下划线）。',
        'manifest.json "id" must be 2–48 chars of lowercase letters, digits, hyphens, or underscores.'
      )
    );
  }

  if ((PET_SKIN_IDS as readonly string[]).includes(rawSlug)) {
    throw new SkinPackValidationError(
      'RESERVED_BUILTIN_ID',
      msg(
        locale,
        `皮肤 id「${rawSlug}」与官方内置皮肤重名，请在 manifest.json 中改为社区独立 id（如 ${rawSlug}-custom）。`,
        `Skin id "${rawSlug}" is reserved by a built-in skin; please choose a unique id.`
      )
    );
  }

  let nameZh = '';
  let nameEn = '';
  if (typeof rawManifest.name === 'string') {
    nameZh = rawManifest.name.trim();
    nameEn = nameZh;
  } else if (rawManifest.name && typeof rawManifest.name === 'object') {
    nameZh = String(rawManifest.name['zh-CN'] ?? rawManifest.name.en ?? '').trim();
    nameEn = String(rawManifest.name.en ?? nameZh).trim();
  }
  if (!nameZh || nameZh.length > 36 || nameEn.length > 48) {
    throw new SkinPackValidationError(
      'INVALID_SKIN_NAME',
      msg(
        locale,
        'manifest.json 缺少有效的皮肤名称（name），或名称超过 36 字上限。',
        'manifest.json is missing a valid "name" (max 36 chars).'
      )
    );
  }

  const author = typeof rawManifest.author === 'string' ? rawManifest.author.trim() : '';
  if (!author || author.length > 48) {
    throw new SkinPackValidationError(
      'INVALID_AUTHOR',
      msg(
        locale,
        'manifest.json 缺少作者信息（author，1～48 字符）。',
        'manifest.json is missing a valid "author" field (1–48 chars).'
      )
    );
  }

  const version = typeof rawManifest.version === 'string' ? rawManifest.version.trim() : '';
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new SkinPackValidationError(
      'INVALID_VERSION',
      msg(
        locale,
        'manifest.json 的 version 需符合语义化版本号（如 1.0.0）。',
        'manifest.json "version" must be a valid semver string (e.g. 1.0.0).'
      )
    );
  }

  if (rawManifest.frameSize) {
    if (
      rawManifest.frameSize.width !== SENA_SKIN_FRAME_WIDTH ||
      rawManifest.frameSize.height !== SENA_SKIN_FRAME_HEIGHT
    ) {
      throw new SkinPackValidationError(
        'INVALID_FRAME_SIZE',
        msg(
          locale,
          `单帧规格必须严格为 ${SENA_SKIN_FRAME_WIDTH}×${SENA_SKIN_FRAME_HEIGHT} (@2x Retina)，当前声明为 ${String(rawManifest.frameSize.width)}×${String(rawManifest.frameSize.height)}。`,
          `Frame dimensions must be ${SENA_SKIN_FRAME_WIDTH}×${SENA_SKIN_FRAME_HEIGHT} (@2x Retina).`
        )
      );
    }
  }

  const clipsObj = rawManifest.clips;
  if (!clipsObj || typeof clipsObj !== 'object' || Array.isArray(clipsObj)) {
    throw new SkinPackValidationError(
      'MISSING_CLIPS_MAP',
      msg(
        locale,
        'manifest.json 缺少动作清单（clips 字段）。',
        'manifest.json is missing the "clips" action map.'
      )
    );
  }

  if (!clipsObj.idle_loop) {
    throw new SkinPackValidationError(
      'MISSING_IDLE_CLIP',
      msg(
        locale,
        '皮肤包动作清单必须至少包含核心待机动作「idle_loop」。',
        'Skin pack must include at least the core "idle_loop" action.'
      )
    );
  }

  const defaultGlobalFps =
    typeof rawManifest.fps === 'number' && Number.isFinite(rawManifest.fps)
      ? Math.round(rawManifest.fps)
      : null;

  const clipSpecs: Record<string, ClipSpec> = {};
  const clipPngBlobs: Record<string, Uint8Array> = {};

  for (const [clipName, decl] of Object.entries(clipsObj)) {
    const builtinSpec = CLIP_MANIFEST[clipName];
    if (!builtinSpec) {
      throw new SkinPackValidationError(
        'UNKNOWN_CLIP_NAME',
        msg(
          locale,
          `动作清单包含未知的动作名称「${clipName}」，请核对 58 项标准动作表。`,
          `Unknown clip name "${clipName}" in manifest.json.`
        )
      );
    }
    if (!decl || typeof decl !== 'object') {
      throw new SkinPackValidationError(
        'INVALID_CLIP_ENTRY',
        msg(locale, `动作「${clipName}」配置格式无效。`, `Invalid clip config for "${clipName}".`)
      );
    }

    const frames = Number(decl.frames);
    if (!Number.isSafeInteger(frames) || frames < 1 || frames > MAX_CLIP_FRAMES) {
      throw new SkinPackValidationError(
        'INVALID_FRAME_COUNT',
        msg(
          locale,
          `动作「${clipName}」帧数（${String(decl.frames)}）超出允许范围（1～${MAX_CLIP_FRAMES} 帧）。`,
          `Clip "${clipName}" frame count (${String(decl.frames)}) must be an integer in 1..${MAX_CLIP_FRAMES}.`
        )
      );
    }

    const fps = Number(decl.fps ?? defaultGlobalFps ?? builtinSpec.fps);
    if (!Number.isFinite(fps) || fps < MIN_CLIP_FPS || fps > MAX_CLIP_FPS) {
      throw new SkinPackValidationError(
        'INVALID_CLIP_FPS',
        msg(
          locale,
          `动作「${clipName}」帧率（${String(decl.fps)}）需在 ${MIN_CLIP_FPS}～${MAX_CLIP_FPS} fps 之间。`,
          `Clip "${clipName}" fps must be between ${MIN_CLIP_FPS} and ${MAX_CLIP_FPS}.`
        )
      );
    }

    const loop = typeof decl.loop === 'boolean' ? decl.loop : builtinSpec.loop;

    if (Array.isArray(decl.frameFiles) && decl.frameFiles.length > 0) {
      if (decl.frameFiles.length !== frames) {
        throw new SkinPackValidationError(
          'FRAME_FILES_COUNT_MISMATCH',
          msg(
            locale,
            `动作「${clipName}」声明了 ${frames} 帧，但 frameFiles 提供了 ${decl.frameFiles.length} 张图片。`,
            `Clip "${clipName}" declared ${frames} frames but listed ${decl.frameFiles.length} frameFiles.`
          )
        );
      }
      const frameSlices: Uint8Array[] = [];
      for (const rawFramePath of decl.frameFiles) {
        const cleanFramePath = validateSafeZipPath(String(rawFramePath || ''), locale);
        const fBytes = files.get(cleanFramePath);
        if (!fBytes) {
          throw new SkinPackValidationError(
            'MISSING_FRAME_PNG',
            msg(
              locale,
              `动作「${clipName}」缺失序列帧图片「${cleanFramePath}」。`,
              `Missing PNG frame "${cleanFramePath}" for clip "${clipName}".`
            )
          );
        }
        const info = inspectPngHeader(fBytes, cleanFramePath, locale);
        if (info.width !== SENA_SKIN_FRAME_WIDTH || info.height !== SENA_SKIN_FRAME_HEIGHT) {
          throw new SkinPackValidationError(
            'FRAME_DIMENSION_MISMATCH',
            msg(
              locale,
              `序列帧「${cleanFramePath}」尺寸为 ${info.width}×${info.height}，不符合单帧 ${SENA_SKIN_FRAME_WIDTH}×${SENA_SKIN_FRAME_HEIGHT} 规格。`,
              `Frame "${cleanFramePath}" is ${info.width}×${info.height}; expected ${SENA_SKIN_FRAME_WIDTH}×${SENA_SKIN_FRAME_HEIGHT}.`
            )
          );
        }
        if (!info.hasTransparency) {
          throw new SkinPackValidationError(
            'NON_TRANSPARENT_PNG',
            msg(
              locale,
              `序列帧「${cleanFramePath}」缺少 Alpha 透明通道，请导出为 32-bit 透明 PNG。`,
              `Frame "${cleanFramePath}" has no alpha channel; transparent PNG is required.`
            )
          );
        }
        frameSlices.push(fBytes);
      }
      clipPngBlobs[clipName] = await stitchFramePngsInBrowser(frameSlices, clipName, locale);
    } else {
      const relFile = validateSafeZipPath(
        typeof decl.file === 'string' && decl.file.trim()
          ? decl.file.trim()
          : `clips/${clipName}.png`,
        locale
      );
      const stripBytes = files.get(relFile);
      if (!stripBytes) {
        throw new SkinPackValidationError(
          'MISSING_CLIP_PNG',
          msg(
            locale,
            `动作「${clipName}」缺失对应的 PNG 序列帧文件「${relFile}」。`,
            `Missing PNG strip "${relFile}" for clip "${clipName}".`
          )
        );
      }
      const info = inspectPngHeader(stripBytes, relFile, locale);
      const expectedW = SENA_SKIN_FRAME_WIDTH * frames;
      if (info.width !== expectedW || info.height !== SENA_SKIN_FRAME_HEIGHT) {
        throw new SkinPackValidationError(
          'STRIP_DIMENSION_MISMATCH',
          msg(
            locale,
            `动作「${clipName}」（${relFile}）实际尺寸为 ${info.width}×${info.height}，与声明的 ${frames} 帧（应为 ${expectedW}×${SENA_SKIN_FRAME_HEIGHT}）不匹配。`,
            `Strip "${relFile}" is ${info.width}×${info.height}, expected ${expectedW}×${SENA_SKIN_FRAME_HEIGHT} for ${frames} frames.`
          )
        );
      }
      if (!info.hasTransparency) {
        throw new SkinPackValidationError(
          'NON_TRANSPARENT_PNG',
          msg(
            locale,
            `动作「${clipName}」（${relFile}）缺少透明通道，请导出为透明背景 RGBA PNG。`,
            `Strip "${relFile}" lacks an alpha channel; transparent RGBA PNG is required.`
          )
        );
      }
      clipPngBlobs[clipName] = stripBytes;
    }

    clipSpecs[clipName] = {
      frames,
      fps: Math.round(fps),
      loop,
    };
  }

  const accent = sanitizeHexColor(rawManifest.accent, '#7DD3FC');
  const rawSwatches = Array.isArray(rawManifest.swatches) ? rawManifest.swatches : [];
  const swatches = rawSwatches
    .map((s) => sanitizeHexColor(s, ''))
    .filter(Boolean)
    .slice(0, 3);
  while (swatches.length < 3) {
    swatches.push(swatches.length === 0 ? accent : swatches.length === 1 ? '#F8FAFC' : '#FACC15');
  }

  const summary: InstalledUgcSkinSummary = {
    skinId: toUgcPetSkinId(rawSlug),
    slug: rawSlug,
    nameZh,
    nameEn,
    author,
    version,
    description:
      typeof rawManifest.description === 'string'
        ? rawManifest.description.trim().slice(0, 140)
        : undefined,
    accent,
    swatches,
    clipCount: Object.keys(clipSpecs).length,
    clipSpecs,
    installedAt: Date.now(),
  };

  return { summary, clipPngBlobs };
}

function openUgcSkinDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(UGC_SKINS_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PACKS)) {
        db.createObjectStore(STORE_PACKS, { keyPath: 'slug' });
      }
      if (!db.objectStoreNames.contains(STORE_CLIPS)) {
        db.createObjectStore(STORE_CLIPS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function loadInstalledUgcSkinsSync(): InstalledUgcSkinSummary[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(UGC_INDEX_STORAGE_ID);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter(
      (item): item is InstalledUgcSkinSummary =>
        Boolean(item && typeof item.slug === 'string' && typeof item.skinId === 'string')
    );
  } catch {
    return [];
  }
}

function saveInstalledUgcSkinsSync(list: InstalledUgcSkinSummary[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(UGC_INDEX_STORAGE_ID, JSON.stringify(list));
  } catch {
    // ignore quota error
  }
}

export async function listInstalledUgcSkins(): Promise<InstalledUgcSkinSummary[]> {
  if (typeof indexedDB === 'undefined') return loadInstalledUgcSkinsSync();
  try {
    const db = await openUgcSkinDb();
    const list = await new Promise<InstalledUgcSkinSummary[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PACKS, 'readonly');
      const req = tx.objectStore(STORE_PACKS).getAll();
      req.onsuccess = () => resolve((req.result as InstalledUgcSkinSummary[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    list.sort((a, b) => a.installedAt - b.installedAt);
    saveInstalledUgcSkinsSync(list);
    return list;
  } catch {
    return loadInstalledUgcSkinsSync();
  }
}

export async function importSenaSkinFile(
  file: File | Blob | Uint8Array,
  locale: AppLocale = 'zh-CN'
): Promise<InstalledUgcSkinSummary> {
  if (typeof File !== 'undefined' && file instanceof File) {
    const lowerName = file.name.trim().toLowerCase();
    if (!lowerName.endsWith('.sena-skin') && !lowerName.endsWith('.zip')) {
      throw new SkinPackValidationError(
        'INVALID_EXTENSION',
        msg(
          locale,
          '请选择后缀为 .sena-skin 的星奈皮肤包文件。',
          'Please select a .sena-skin package file.'
        )
      );
    }
  }
  const bytes =
    file instanceof Uint8Array
      ? file
      : new Uint8Array(await (file as Blob).arrayBuffer());

  const parsed = await validateAndParseSenaSkinArchive(bytes, locale);

  if (typeof indexedDB !== 'undefined') {
    const db = await openUgcSkinDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_PACKS, STORE_CLIPS], 'readwrite');
      const packsStore = tx.objectStore(STORE_PACKS);
      const clipsStore = tx.objectStore(STORE_CLIPS);
      packsStore.put(parsed.summary);
      for (const [clipName, pngBytes] of Object.entries(parsed.clipPngBlobs)) {
        clipsStore.put(pngBytes, `${parsed.summary.slug}:${clipName}`);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  const existing = loadInstalledUgcSkinsSync().filter(
    (item) => item.slug !== parsed.summary.slug
  );
  existing.push(parsed.summary);
  saveInstalledUgcSkinsSync(existing);
  return parsed.summary;
}

export async function deleteInstalledUgcSkin(slug: string): Promise<void> {
  const cleanSlug = slug.trim().toLowerCase();
  if (typeof indexedDB !== 'undefined') {
    const db = await openUgcSkinDb();
    const existingSummary = await new Promise<InstalledUgcSkinSummary | undefined>(
      (resolve) => {
        const tx = db.transaction(STORE_PACKS, 'readonly');
        const req = tx.objectStore(STORE_PACKS).get(cleanSlug);
        req.onsuccess = () => resolve(req.result as InstalledUgcSkinSummary | undefined);
        req.onerror = () => resolve(undefined);
      }
    );
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_PACKS, STORE_CLIPS], 'readwrite');
      tx.objectStore(STORE_PACKS).delete(cleanSlug);
      const clipsStore = tx.objectStore(STORE_CLIPS);
      const clipKeys = Object.keys(existingSummary?.clipSpecs ?? CLIP_MANIFEST);
      for (const clipName of clipKeys) {
        clipsStore.delete(`${cleanSlug}:${clipName}`);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  const remaining = loadInstalledUgcSkinsSync().filter((item) => item.slug !== cleanSlug);
  saveInstalledUgcSkinsSync(remaining);
}

export interface LoadedUgcSkinRuntime {
  summary: InstalledUgcSkinSummary;
  blobUrls: Record<string, string>;
  dispose: () => void;
}

/**
 * 为当前选中的社区皮肤创建零拷贝 Blob URL 映射，供 SenaCharacter 双层图集缓存高速解码
 */
export async function loadUgcSkinRuntimeAssets(
  slug: string
): Promise<LoadedUgcSkinRuntime | null> {
  if (typeof indexedDB === 'undefined') return null;
  const cleanSlug = slug.trim().toLowerCase();
  try {
    const db = await openUgcSkinDb();
    const summary = await new Promise<InstalledUgcSkinSummary | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_PACKS, 'readonly');
        const req = tx.objectStore(STORE_PACKS).get(cleanSlug);
        req.onsuccess = () => resolve(req.result as InstalledUgcSkinSummary | undefined);
        req.onerror = () => reject(req.error);
      }
    );
    if (!summary) return null;

    const blobUrls: Record<string, string> = {};
    const clipNames = Object.keys(summary.clipSpecs);
    await Promise.all(
      clipNames.map(
        (clipName) =>
          new Promise<void>((resolve) => {
            const tx = db.transaction(STORE_CLIPS, 'readonly');
            const req = tx.objectStore(STORE_CLIPS).get(`${cleanSlug}:${clipName}`);
            req.onsuccess = () => {
              const raw = req.result as Uint8Array | Blob | undefined;
              if (raw) {
                const blob =
                  raw instanceof Blob
                    ? raw
                    : new Blob([raw as unknown as BlobPart], { type: 'image/png' });
                blobUrls[clipName] = URL.createObjectURL(blob);
              }
              resolve();
            };
            req.onerror = () => resolve();
          })
      )
    );

    if (!blobUrls.idle_loop) {
      for (const u of Object.values(blobUrls)) URL.revokeObjectURL(u);
      return null;
    }

    return {
      summary,
      blobUrls,
      dispose() {
        for (const u of Object.values(blobUrls)) {
          URL.revokeObjectURL(u);
        }
      },
    };
  } catch {
    return null;
  }
}
