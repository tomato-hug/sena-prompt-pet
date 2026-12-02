export type CustomArtMode = 'four_pose_sheet' | 'sprite_strip' | 'single_portrait';

export interface CustomArtPack {
  mode: CustomArtMode;
  frameCount: number;
  updatedAt: number;
  dataUrls: Record<string, string>;
}

// IndexedDB may contain an older or partially written import. Keep image
// requests within the local formats produced by the artwork importer.
export function normalizeCustomArtPack(value: unknown): CustomArtPack | null {
  if (!value || typeof value !== 'object') return null;
  const pack = value as Partial<CustomArtPack>;
  const { mode, frameCount, dataUrls } = pack;
  if (mode !== 'sprite_strip' && mode !== 'four_pose_sheet' && mode !== 'single_portrait') return null;
  if (!dataUrls || typeof dataUrls !== 'object' || Array.isArray(dataUrls)) return null;
  const safe: Record<string, string> = {};
  const keys = mode === 'sprite_strip' ? ['all'] : ['idle', 'typing', 'happy', 'thinking'];
  for (const key of keys) {
    const url = dataUrls[key];
    if (typeof url === 'string' && /^data:image\/(?:png|webp|gif|jpe?g);base64,/i.test(url)) safe[key] = url;
  }
  if (!safe[keys[0]]) return null;
  if (mode === 'sprite_strip' && (typeof frameCount !== 'number' || !Number.isSafeInteger(frameCount) || frameCount < 1 || frameCount > 64)) return null;
  return { mode, frameCount: mode === 'sprite_strip' ? frameCount! : 1, dataUrls: safe,
    updatedAt: typeof pack.updatedAt === 'number' && Number.isFinite(pack.updatedAt) ? pack.updatedAt : 0 };
}

const DB_NAME = 'sena_custom_art_db';
const STORE_NAME = 'packs';
const PACK_KEY = 'active_pack';

function openArtDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadCustomArtPack(): Promise<CustomArtPack | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openArtDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(PACK_KEY);
      req.onsuccess = () => resolve(normalizeCustomArtPack(req.result));
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveCustomArtPack(pack: CustomArtPack): Promise<void> {
  const db = await openArtDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(pack, PACK_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearCustomArtPack(): Promise<void> {
  const db = await openArtDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(PACK_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * 边界连通洪水填充智能抠图（Corner Flood-Fill Alpha Matting）
 * 仅去除与画布外缘相连的纯色背景，完整保留角色描边内部的白狐耳、奶白发丝与白短袜
 */
function removeOuterBackground(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  const corners = [
    0,
    (w - 1) * 4,
    (h - 1) * w * 4,
    ((h - 1) * w + (w - 1)) * 4,
  ];
  let transparentCorners = 0;
  let br = 0;
  let bg = 0;
  let bb = 0;
  for (const idx of corners) {
    if (d[idx + 3] < 20) transparentCorners++;
    br += d[idx];
    bg += d[idx + 1];
    bb += d[idx + 2];
  }
  if (transparentCorners >= 2) return;
  br /= 4;
  bg /= 4;
  bb /= 4;

  const tol = 46;
  const softTol = 68;
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const colorDist = (p: number) => {
    const dr = d[p] - br;
    const dg = d[p + 1] - bg;
    const db = d[p + 2] - bb;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };

  const trySeed = (x: number, y: number) => {
    const idx = y * w + x;
    if (visited[idx]) return;
    if (colorDist(idx * 4) <= tol) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    trySeed(x, 0);
    trySeed(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    trySeed(0, y);
    trySeed(w - 1, y);
  }

  while (head < tail) {
    const cur = queue[head++];
    d[cur * 4 + 3] = 0;
    const cx = cur % w;
    const cy = (cur - cx) / w;

    const neighbors = [
      cx > 0 ? cur - 1 : -1,
      cx < w - 1 ? cur + 1 : -1,
      cy > 0 ? cur - w : -1,
      cy < h - 1 ? cur + w : -1,
    ];
    for (const nb of neighbors) {
      if (nb < 0 || visited[nb]) continue;
      const dist = colorDist(nb * 4);
      if (dist <= tol) {
        visited[nb] = 1;
        queue[tail++] = nb;
      } else if (dist <= softTol) {
        const ratio = (dist - tol) / (softTol - tol);
        d[nb * 4 + 3] = Math.min(d[nb * 4 + 3], Math.round(255 * ratio));
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

function fitCropToFrame(
  src: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number
): string {
  const sctx = src.getContext('2d')!;
  const sub = sctx.getImageData(sx, sy, sw, sh);
  const d = sub.data;

  let minX = sw;
  let minY = sh;
  let maxX = 0;
  let maxY = 0;
  const scanH = Math.floor(sh * 0.93);
  for (let y = 0; y < scanH; y++) {
    for (let x = 0; x < sw; x++) {
      if (d[(y * sw + x) * 4 + 3] > 35) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX <= minX || maxY <= minY) {
    minX = 0;
    minY = 0;
    maxX = sw - 1;
    maxY = sh - 1;
  }

  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const dst = document.createElement('canvas');
  dst.width = 360;
  dst.height = 440;
  const dctx = dst.getContext('2d')!;
  const padW = 328;
  const padH = 388;
  const scale = Math.min(padW / bw, padH / bh);
  const rw = bw * scale;
  const rh = bh * scale;
  const dx = (360 - rw) * 0.5;
  const dy = 416 - rh;
  dctx.imageSmoothingEnabled = true;
  dctx.imageSmoothingQuality = 'high';
  dctx.drawImage(src, sx + minX, sy + minY, bw, bh, dx, dy, rw, rh);
  return dst.toDataURL('image/png');
}

export async function processUploadedArtwork(
  file: File,
  importKind: 'auto' | 'four_pose' | 'strip_8' | 'strip_12' | 'strip_16' | 'single' = 'auto'
): Promise<CustomArtPack> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });

    const work = document.createElement('canvas');
    work.width = img.naturalWidth;
    work.height = img.naturalHeight;
    const wctx = work.getContext('2d')!;
    wctx.drawImage(img, 0, 0);
    removeOuterBackground(wctx, work.width, work.height);

    const aspect = work.width / work.height;
    let resolved = importKind;
    if (resolved === 'auto') {
      if (aspect >= 10.5) resolved = 'strip_16';
      else if (aspect >= 6.8 && aspect < 10.5) resolved = 'strip_12';
      else if (aspect >= 5.2 && aspect < 6.8) resolved = 'strip_8';
      else if (aspect >= 1.45 && aspect < 5.2) resolved = 'four_pose';
      else resolved = 'single';
    }

    if (resolved === 'four_pose') {
      const colW = Math.floor(work.width / 4);
      return {
        mode: 'four_pose_sheet',
        frameCount: 1,
        updatedAt: Date.now(),
        dataUrls: {
          idle: fitCropToFrame(work, 0, 0, colW, work.height),
          typing: fitCropToFrame(work, colW, 0, colW, work.height),
          happy: fitCropToFrame(work, colW * 2, 0, colW, work.height),
          thinking: fitCropToFrame(work, colW * 3, 0, work.width - colW * 3, work.height),
        },
      };
    }

    if (resolved === 'strip_8' || resolved === 'strip_12' || resolved === 'strip_16') {
      const frames = resolved === 'strip_16' ? 16 : resolved === 'strip_12' ? 12 : 8;
      const dst = document.createElement('canvas');
      dst.width = 360 * frames;
      dst.height = 440;
      const dctx = dst.getContext('2d')!;
      dctx.imageSmoothingEnabled = true;
      dctx.imageSmoothingQuality = 'high';
      dctx.drawImage(work, 0, 0, dst.width, dst.height);
      return {
        mode: 'sprite_strip',
        frameCount: frames,
        updatedAt: Date.now(),
        dataUrls: { all: dst.toDataURL('image/png') },
      };
    }

    return {
      mode: 'single_portrait',
      frameCount: 1,
      updatedAt: Date.now(),
      dataUrls: {
        idle: fitCropToFrame(work, 0, 0, work.width, work.height),
      },
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
