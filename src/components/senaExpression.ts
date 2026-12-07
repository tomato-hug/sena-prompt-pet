import type { DecodedAtlasSurface } from '../companion/animation';
import type { Emotion, Gesture } from '../companion/contracts';
import rig from './senaFaceRig.json';

const W = 180;
const H = 220;
const S = 2;
const clips: Record<string, number[][]> = rig.clips;
const tile = rig.tile;
const moods = new Map(rig.moods.map((name, i) => [name, i]));

// A custom portrait has no known eyes, nose or head pivot. Keep its pixels
// intact and place a small illustrated reaction just outside the portrait.
const marks: Record<Emotion, { ink: string; path: string; fill?: string }> = {
  calm: { ink: '#30736B', path: 'M-5 3C-6 -2 -1 -6 6 -5C4 2 1 6 -5 3ZM-4 3L2 -2', fill: '#B5E8D7' },
  curious: { ink: '#84501F', path: 'M-4 -3C-4 -8 5 -8 5 -3C5 0 0 0 0 3M0 6L0 6.4' },
  playful: { ink: '#99621E', path: 'M0 -7Q1 -2 6 -1Q2 1 1 6Q-1 2 -6 1Q-1 -1 0 -7Z', fill: '#FFDE7E' },
  focused: { ink: '#29677D', path: 'M-6 -2V-5H-2M2 -5H6V-2M6 2V5H2M-2 5H-6V2M-1 0H1' },
  caring: { ink: '#9E4A65', path: 'M0 6C-12 -1 -4 -10 0 -4C5 -10 12 -1 0 6Z', fill: '#FFB2C3' },
  sleepy: { ink: '#655588', path: 'M3 -6C-5 -7 -8 3 -1 6Q4 8 7 3C1 4 -1 -2 3 -6Z', fill: '#D6CCFF' },
};

function paintCustomMark(ctx: CanvasRenderingContext2D, emotion: Emotion, x: number, y: number) {
  const mark = marks[emotion];
  ctx.save();
  ctx.translate(x, y);
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = mark.ink;
  ctx.fillStyle = '#FFFDF6';
  ctx.beginPath();
  ctx.arc(0, 0, 10.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  const path = new Path2D(mark.path);
  ctx.lineWidth = 1.8;
  ctx.lineCap = ctx.lineJoin = 'round';
  if (mark.fill) { ctx.fillStyle = mark.fill; ctx.fill(path); }
  ctx.stroke(path);
  ctx.restore();
}

function paintSpark(ctx: CanvasRenderingContext2D, x: number, y: number, amount: number) {
  ctx.save();
  ctx.translate(x, y - amount * 2);
  ctx.globalAlpha *= Math.min(1, amount * 1.5);
  ctx.scale(0.76 + 0.24 * amount, 0.76 + 0.24 * amount);
  ctx.strokeStyle = '#845A3C';
  ctx.fillStyle = '#FFE18B';
  ctx.lineWidth = 1.1;
  const path = new Path2D('M0 -7Q1 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -1 0 -7ZM8 -8L9 -5L12 -4L9 -3L8 0L7 -3L4 -4L7 -5Z');
  ctx.fill(path);
  ctx.stroke(path);
  ctx.restore();
}

function paintGestureLines(ctx: CanvasRenderingContext2D, x: number, y: number, gesture: 'ear' | 'nod', amount: number) {
  const path = new Path2D(gesture === 'ear'
    ? 'M0 1Q3 -2 3 -5M4 3Q8 0 8 -4'
    : 'M0 -4Q0 0 -2 2M4 -2Q4 2 1 5');
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha *= Math.min(1, amount * 1.4);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#FFFCF4';
  ctx.lineWidth = 3.2;
  ctx.stroke(path);
  ctx.strokeStyle = '#688193';
  ctx.lineWidth = 1.4;
  ctx.stroke(path);
  ctx.restore();
}

export interface CharacterFrame {
  sheet: DecodedAtlasSurface;
  frame: number;
  frameFloat?: number;
  loop?: boolean;
  // A null clip denotes an imported portrait, pose or strip.
  clip: string | null;
  perched: boolean;
  expression: Emotion | null;
  faces?: DecodedAtlasSurface;
  gesture?: Gesture;
  amount: number;
  steady?: boolean;
  gazeX?: number;
  gazeY?: number;
  skinId?: string;
}

function interpolateFacePose(
  rows: number[][] | undefined,
  frame: number,
  frameFloat: number | undefined,
  loop: boolean
): number[] | undefined {
  if (!rows || rows.length === 0) return undefined;
  const len = rows.length;
  const baseIdx = Math.max(0, Math.min(len - 1, frame));
  const row0 = rows[baseIdx];
  if (!row0 || row0.length < 3) return row0;
  if (frameFloat === undefined || !Number.isFinite(frameFloat)) return row0;

  const safeFloat = Math.max(0, frameFloat);
  const rawFloor = Math.floor(safeFloat);
  const i0 = loop ? rawFloor % len : Math.min(len - 1, rawFloor);
  const i1 = loop ? (i0 + 1) % len : Math.min(len - 1, i0 + 1);
  const frac = loop || rawFloor < len - 1 ? safeFloat - rawFloor : 0;
  const a = rows[i0] ?? row0;
  const b = rows[i1] ?? a;
  if (frac <= 1e-4 || !b || b.length < 3) return a;

  const angleDelta = ((((b[2] - a[2]) % 360) + 540) % 360) - 180;
  const clipA = typeof a[3] === 'number' ? a[3] : H;
  const clipB = typeof b[3] === 'number' ? b[3] : clipA;
  // Occlusion mask aligns to the discrete drawn sprite frame (`baseIdx`) so arm cutouts never drift from raster pixels
  const activeMask = row0.length >= 5 ? row0[4] : undefined;
  const out = [
    a[0] + (b[0] - a[0]) * frac,
    a[1] + (b[1] - a[1]) * frac,
    a[2] + angleDelta * frac,
    clipA + (clipB - clipA) * frac,
  ];
  if (activeMask !== undefined) out.push(activeMask);
  return out;
}

export function createCharacterPainter() {
  let maskCtx: CanvasRenderingContext2D | null = null;
  let lastMask = -1, lastMood = -1;
  let lastFaces: DecodedAtlasSurface | undefined;

  function paintFace(
    ctx: CanvasRenderingContext2D,
    pose: number[],
    faces: DecodedAtlasSurface,
    mood: number,
    gazeX = 0,
    gazeY = 0
  ) {
    const [x, y, angle, clipY = H, mask] = pose;
    const w = tile.w * S, h = tile.h * S;
    const shiftX = Math.max(-2.2, Math.min(2.2, gazeX * 1.85));
    const shiftY = Math.max(-1.4, Math.min(1.4, gazeY * 1.15));
    ctx.save();
    if (clipY < H) {
      ctx.beginPath();
      ctx.rect(0, 0, W, clipY);
      ctx.clip();
    }
    ctx.translate(x + shiftX, y + shiftY);
    ctx.rotate(((angle + gazeX * 1.1) * Math.PI) / 180);
    if (mask === undefined) {
      ctx.drawImage(faces, mood * w, 0, w, h, -tile.cx, -tile.cy, tile.w, tile.h);
    } else {
      if (!maskCtx) {
        const scratch = document.createElement('canvas');
        scratch.width = w;
        scratch.height = h;
        maskCtx = scratch.getContext('2d');
      }
      if (maskCtx && (mask !== lastMask || mood !== lastMood || faces !== lastFaces)) {
        const [sx, sy, left, top, mw, mh] = rig.masks[mask];
        maskCtx.clearRect(0, 0, w, h);
        maskCtx.drawImage(faces, mood * w, 0, w, h, 0, 0, w, h);
        maskCtx.globalCompositeOperation = 'destination-out';
        maskCtx.drawImage(faces, sx * S, sy * S, mw, mh, (left + tile.cx) * S, (top + tile.cy) * S, mw * S, mh * S);
        maskCtx.globalCompositeOperation = 'source-over';
        lastMask = mask;
        lastMood = mood;
        lastFaces = faces;
      }
      if (maskCtx) ctx.drawImage(maskCtx.canvas, -tile.cx, -tile.cy, tile.w, tile.h);
    }
    ctx.restore();
  }

  return (ctx: CanvasRenderingContext2D, state: CharacterFrame) => {
    const {
      sheet,
      frame,
      frameFloat,
      loop = true,
      clip,
      perched,
      expression,
      faces,
      gesture,
      amount,
      steady,
      gazeX = 0,
      gazeY = 0,
      skinId,
    } = state;
    const skinClip = clip && skinId && skinId !== 'classic' ? clips[`${clip}__${skinId}`] : undefined;
    const rows = skinClip ?? (clip ? clips[clip] : undefined);
    const pose = steady
      ? rows?.[frame]
      : interpolateFacePose(rows, frame, frameFloat, loop);
    const [x, y, , clipY = H] = pose ?? [94, perched ? 142 : 91];
    const mood = expression ? moods.get(expression) : undefined;

    const paint = () => {
      ctx.drawImage(sheet, frame * W * S, 0, W * S, H * S, 0, 0, W, H);
      if (pose && faces && mood !== undefined) paintFace(ctx, pose, faces, mood, gazeX, gazeY);
    };

    if (pose && !steady && amount > 0 && (gesture === 'nod' || gesture === 'ear')) {
      const ear = gesture === 'ear';
      const pivot = ear ? y - 35 : Math.min(y + 37, clipY - 8);
      const left = ear ? x + 8 : 0, top = ear ? Math.max(0, y - 76) : 0;
      const moving = new Path2D();
      moving.rect(left, top, W - left, pivot - top);
      const fixed = new Path2D(moving);
      fixed.rect(0, 0, W, H);
      ctx.save();
      ctx.clip(fixed, 'evenodd');
      paint();
      ctx.restore();
      ctx.save();
      ctx.clip(moving);
      ctx.translate(0, pivot);
      if (ear) ctx.transform(1, 0, 0.24 * amount, 1, 0, 0);
      else ctx.scale(1, 1 - 0.095 * amount);
      ctx.translate(0, -pivot);
      paint();
      ctx.restore();
    } else paint();

    const markX = 154, markY = perched ? 115 : 76;
    const external = !pose || !faces || mood === undefined;
    if (external && expression) {
      ctx.save();
      ctx.translate(markX, markY);
      if (!steady && gesture === 'nod') ctx.translate(0, 4.5 * amount);
      if (!steady && gesture === 'ear') ctx.rotate(-0.32 * amount);
      paintCustomMark(ctx, expression, 0, 0);
      ctx.restore();
    }
    if ((steady || external) && amount > 0 && (gesture === 'nod' || gesture === 'ear')) {
      paintGestureLines(ctx, external ? markX + 9 : x + 43,
        external ? markY - 10 : y - (gesture === 'ear' ? 54 : 13), gesture, amount);
    }
    if (gesture === 'spark' && amount > 0) paintSpark(ctx, x + (pose ? 46 : 30), y - 36, amount);
  };
}
