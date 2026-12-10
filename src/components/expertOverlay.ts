import rig from './senaFaceRig.json' with { type: 'json' };
import type { DormantStarModulation } from '../shared/senaDormantMode.ts';
import type { BuiltInExpertId, ExpertId } from '../shared/types.ts';

const LOGICAL_W = 180;
const LOGICAL_H = 220;
const PEEK_CLIP_Y = 177.5;

const RIG_CLIPS: Record<string, number[][]> = rig.clips;

export interface HeadAnchorPose {
  x: number;
  y: number;
  angleDeg: number;
  clipY: number;
}

function lerpScalar(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngleShortestDeg(aDeg: number, bDeg: number, t: number): number {
  const delta = ((((bDeg - aDeg) % 360) + 540) % 360) - 180;
  return aDeg + delta * t;
}

/**
 * Resolves continuous sub-frame head center & tilt angle from `senaFaceRig.json`
 * (with loop-seam wrap or one-shot clamp + shortest-arc angle interpolation) so
 * 60fps `11_ExpertProp_Overlay` headgear/glasses and `10_FoxEars_StarCursor`
 * glide smoothly without 8~20Hz integer-frame stair-stepping.
 */
export function resolveClipHeadAnchor(
  clip: string | null,
  frame: number,
  perched: boolean,
  skinId?: string,
  loop = true
): HeadAnchorPose {
  const skinRows =
    clip && skinId && skinId !== 'classic' ? RIG_CLIPS[`${clip}__${skinId}`] : undefined;
  const rows = skinRows ?? (clip ? RIG_CLIPS[clip] : undefined);
  if (rows && rows.length > 0) {
    const len = rows.length;
    const safeFrame = Number.isFinite(frame) ? Math.max(0, frame) : 0;
    const rawBase = Math.floor(safeFrame);
    const idx0 = loop ? rawBase % len : Math.min(len - 1, rawBase);
    const idx1 = loop ? (idx0 + 1) % len : Math.min(len - 1, idx0 + 1);
    const frac = loop || rawBase < len - 1 ? safeFrame - rawBase : 0;
    const row0 = rows[idx0];
    const row1 = rows[idx1] ?? row0;
    if (row0 && row0.length >= 3) {
      const defaultClipY = perched ? PEEK_CLIP_Y : LOGICAL_H;
      const clipY0 = typeof row0[3] === 'number' ? row0[3] : defaultClipY;
      const clipY1 =
        row1 && typeof row1[3] === 'number' ? row1[3] : clipY0;
      if (frac <= 1e-4 || !row1 || row1.length < 3) {
        return {
          x: row0[0],
          y: row0[1],
          angleDeg: row0[2],
          clipY: clipY0,
        };
      }
      return {
        x: lerpScalar(row0[0], row1[0], frac),
        y: lerpScalar(row0[1], row1[1], frac),
        angleDeg: lerpAngleShortestDeg(row0[2], row1[2], frac),
        clipY: lerpScalar(clipY0, clipY1, frac),
      };
    }
  }
  return {
    x: 94,
    y: perched ? 140 : 91,
    angleDeg: perched ? 0.6 : 1.6,
    clipY: perched ? PEEK_CLIP_Y : LOGICAL_H,
  };
}

export function shouldShowExpertOverlay(params: {
  expertShowcase: boolean;
  castingNow: boolean;
  activeClipName: string;
  hasCopyGlow: boolean;
}): boolean {
  if (params.expertShowcase || params.castingNow || params.hasCopyGlow) {
    return true;
  }
  const c = params.activeClipName;
  return (
    c.startsWith('thinking') ||
    c.startsWith('magic_cast') ||
    c.startsWith('happy') ||
    c === 'waiting_perk_loop' ||
    c === 'peeking_magic_loop'
  );
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 6) {
    const n = Number.parseInt(clean, 16);
    if (Number.isFinite(n)) {
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
  }
  return [56, 189, 248];
}

export function drawThemedArcaneMagicCircle(
  ctx: CanvasRenderingContext2D,
  nowMs: number,
  isPerched: boolean,
  accentHex: string,
  intensity = 1.0
): void {
  if (intensity <= 0.02) return;
  const [r, g, b] = hexToRgbTuple(accentHex);
  const cx = 94;
  const cy = isPerched ? 124 : 134;
  const rx = isPerched ? 52 : 58;
  const ry = isPerched ? 18 : 22;
  const rotA = nowMs * 0.0016;
  const rotB = -nowMs * 0.0024;
  const pulse = (0.78 + 0.22 * Math.sin(nowMs * 0.005)) * Math.min(1, intensity);

  ctx.save();
  if (isPerched) {
    ctx.beginPath();
    ctx.rect(0, 0, LOGICAL_W, PEEK_CLIP_Y);
    ctx.clip();
  }

  const aura = ctx.createRadialGradient(cx, cy - 6, 6, cx, cy - 6, 68);
  aura.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(0.25 * pulse).toFixed(3)})`);
  aura.addColorStop(0.58, `rgba(250, 204, 21, ${(0.11 * pulse).toFixed(3)})`);
  aura.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(cx, cy - 6, 68, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, ry / rx);
  ctx.rotate(rotA);
  ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(0.74 * pulse).toFixed(3)})`;
  ctx.lineWidth = 1.4;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const ox = Math.cos(a) * rx;
    const oy = Math.sin(a) * rx;
    ctx.fillStyle = i % 2 === 0 ? '#FDE047' : accentHex;
    ctx.beginPath();
    ctx.arc(ox, oy, 2.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, ry / rx);
  ctx.rotate(rotB);
  const innerR = rx * 0.74;
  ctx.strokeStyle = `rgba(250, 204, 21, ${(0.72 * pulse).toFixed(3)})`;
  ctx.lineWidth = 1.15;
  for (let tri = 0; tri < 2; tri++) {
    ctx.beginPath();
    for (let k = 0; k < 3; k++) {
      const ang = (tri * Math.PI) / 3 + (k * Math.PI * 2) / 3;
      const px = Math.cos(ang) * innerR;
      const py = Math.sin(ang) * innerR;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();

  ctx.restore();
}

function drawTinyStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  fill: string
): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.5);
  ctx.quadraticCurveTo(x + r * 0.28, y - r * 0.28, x + r * 1.5, y);
  ctx.quadraticCurveTo(x + r * 0.28, y + r * 0.28, x, y + r * 1.5);
  ctx.quadraticCurveTo(x - r * 0.28, y + r * 0.28, x - r * 1.5, y);
  ctx.quadraticCurveTo(x - r * 0.28, y - r * 0.28, x, y - r * 1.5);
  ctx.closePath();
  ctx.fill();
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  const r = Math.min(radius, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

const LINE_INK = '#3A2E44';

function drawOutlinedStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  fill: string,
  stroke = LINE_INK,
  lw = 0.85
): void {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.85);
  ctx.quadraticCurveTo(x + r * 0.32, y - r * 0.32, x + r * 1.75, y);
  ctx.quadraticCurveTo(x + r * 0.32, y + r * 0.32, x, y + r * 1.85);
  ctx.quadraticCurveTo(x - r * 0.32, y + r * 0.32, x - r * 1.75, y);
  ctx.quadraticCurveTo(x - r * 0.32, y - r * 0.32, x, y - r * 1.85);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lw;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

function withSoftCardShadow(ctx: CanvasRenderingContext2D, fn: () => void): void {
  ctx.save();
  ctx.shadowColor = 'rgba(34, 26, 52, 0.20)';
  ctx.shadowBlur = 4.5;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 1.6;
  fn();
  ctx.restore();
}

function makeLinearGrad(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  stops: ReadonlyArray< readonly [number, string] >
): CanvasGradient | string {
  const g =
    typeof ctx.createLinearGradient === 'function'
      ? ctx.createLinearGradient(x0, y0, x1, y1)
      : undefined;
  if (!g || typeof g.addColorStop !== 'function') {
    return stops[0]?.[1] ?? '#FFFFFF';
  }
  for (const [offset, color] of stops) {
    g.addColorStop(offset, color);
  }
  return g;
}

/**
 * Layer `11_ExpertProp_Overlay` per `docs/design/character-and-ui-spec.md` Section 4:
 * Upgraded V2 with `#3A2E44` soft purple-ink outlines, multi-stop gradients, specular highlights,
 * Kitsune fox-ear anatomy alignment, and automatic per-skin hairpin anti-collision (`openSide`).
 */
export function drawExpertPropOverlay(
  ctx: CanvasRenderingContext2D,
  params: {
    expertId: ExpertId;
    accentHex: string;
    head: HeadAnchorPose;
    perched: boolean;
    nowMs: number;
    alpha: number;
    gazeX?: number;
    gazeY?: number;
    skinId?: string;
  }
): void {
  const {
    expertId,
    accentHex,
    head,
    perched,
    nowMs,
    alpha,
    gazeX = 0,
    gazeY = 0,
    skinId = 'classic',
  } = params;
  if (alpha <= 0.02) return;

  const bob = Math.sin(nowMs * 0.0034) * 2.4;
  const pulse = 0.75 + 0.25 * Math.sin(nowMs * 0.006);
  const clipLimit = Math.min(head.clipY, perched ? PEEK_CLIP_Y : LOGICAL_H);
  // classic / qingci / jinli 右鬓自带发饰 -> 专家发饰自动挂于净空左鬓(-1)；shanhai 左鬓横簪 -> 自动挂于净空右鬓(+1)！
  const openSide = skinId === 'shanhai' ? 1 : -1;

  ctx.save();
  ctx.globalAlpha *= Math.min(1, alpha);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (clipLimit < LOGICAL_H) {
    ctx.beginPath();
    ctx.rect(0, 0, LOGICAL_W, clipLimit);
    ctx.clip();
  }

  // 1. Head-locked accessory (follows head X/Y, tilt, and subtle gaze shift)
  ctx.save();
  ctx.translate(head.x + gazeX * 1.2, head.y + gazeY * 0.8);
  ctx.rotate(((head.angleDeg + gazeX * 1.1) * Math.PI) / 180);

  const builtIn = expertId as BuiltInExpertId;
  if (builtIn === 'software_architect') {
    // 星轨鎏金全息圆框单片镜 + 珍珠金垂链（带高光玻璃反光与微刻度）
    const mx = -13.6;
    const my = 11.8;
    const lensGrad = ctx.createRadialGradient(mx - 2.2, my - 2.4, 1.2, mx, my, 8.6);
    lensGrad.addColorStop(0, 'rgba(224, 248, 255, 0.42)');
    lensGrad.addColorStop(0.65, 'rgba(56, 189, 248, 0.20)');
    lensGrad.addColorStop(1, 'rgba(14, 116, 144, 0.30)');
    ctx.fillStyle = lensGrad;
    ctx.beginPath();
    ctx.arc(mx, my, 8.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(mx, my, 8.2, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#7DD3FC';
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.arc(mx, my, 8.2, 0, Math.PI * 2);
    ctx.stroke();

    // 镜片高光月牙与黄铜挂环
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.arc(mx, my, 6.0, -2.35, -1.15);
    ctx.stroke();

    ctx.fillStyle = '#FCD34D';
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.arc(mx - 7.8, my + 2.8, 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const chainSway = Math.sin(nowMs * 0.004) * 0.8;
    for (let i = 1; i <= 4; i++) {
      const bx = mx - 7.8 - i * 0.45 + chainSway * (i * 0.22);
      const by = my + 3.2 + i * 2.55;
      ctx.fillStyle = i % 2 === 0 ? '#FEF08A' : '#BAE6FD';
      ctx.strokeStyle = LINE_INK;
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      ctx.arc(bx, by, 1.05, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else if (builtIn === 'official_document') {
    // 智能避让侧鬓：朱砂鎏金祥云步摇簪 + 珍珠金穗（绝不撞皮肤自带发饰！）
    const hx = openSide * 22.8;
    const hy = -19.5;
    ctx.save();
    ctx.translate(hx, hy);
    ctx.scale(openSide, 1);
    ctx.rotate(-0.22);

    const pinGrad = makeLinearGrad(ctx, -9, -3, 9, 3, [
      [0, '#FCA5A5'],
      [0.35, '#DC2626'],
      [1, '#991B1B'],
    ]);
    roundRectPath(ctx, -9.8, -2.8, 19.6, 5.6, 2.8);
    ctx.fillStyle = pinGrad;
    ctx.fill();
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    roundRectPath(ctx, -8.2, -1.6, 16.4, 3.2, 1.5);
    ctx.strokeStyle = '#FDE047';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    ctx.fillStyle = '#FFFBEB';
    ctx.strokeStyle = '#B45309';
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.arc(0, 0, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const sway = Math.sin(nowMs * 0.0042) * 1.5 * openSide;
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(7.6, 2.2);
    ctx.quadraticCurveTo(8.2 + sway * 0.5, 7.6, 7.6 + sway, 12.6);
    ctx.stroke();
    ctx.strokeStyle = '#FBBF24';
    ctx.lineWidth = 0.95;
    ctx.stroke();

    drawOutlinedStar(ctx, 7.6 + sway, 13.8, 1.45, '#FDE047');
    ctx.restore();
  } else if (builtIn === 'copywriting_strategist') {
    // 智能避让侧耳根：琥珀金丝双层缎带蝴蝶结 + 黄水晶芯
    const rx = openSide * 22.2;
    const ry = -21.2;
    ctx.save();
    ctx.translate(rx, ry);
    ctx.rotate(openSide * 0.16);

    // 飘垂下缎带尾
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(sgn * 1.2, 1.5);
      ctx.quadraticCurveTo(sgn * 4.6, 6.2, sgn * 5.8, 10.2);
      ctx.lineTo(sgn * 2.8, 9.2);
      ctx.closePath();
      ctx.fillStyle = '#D97706';
      ctx.fill();
      ctx.strokeStyle = LINE_INK;
      ctx.lineWidth = 1.05;
      ctx.stroke();
    }

    const bowGrad = makeLinearGrad(ctx, 0, -5, 0, 5, [
      [0, '#FEF08A'],
      [0.55, '#F59E0B'],
      [1, '#B45309'],
    ]);
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(sgn * 5.8, -5.8, sgn * 11.2, -2.6, sgn * 9.2, 2.4);
      ctx.bezierCurveTo(sgn * 7.2, 5.8, sgn * 3.0, 4.0, 0, 1.2);
      ctx.closePath();
      ctx.fillStyle = bowGrad;
      ctx.fill();
      ctx.strokeStyle = LINE_INK;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.fillStyle = '#FFFBEB';
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.arc(0, 0.5, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  } else if (builtIn === 'image_generator') {
    // 智能避让侧鬓：玫瑰金虹彩光学相机取景发夹
    const vx = openSide * 21.6;
    const vy = -20.8;
    ctx.save();
    ctx.translate(vx, vy);
    ctx.rotate(openSide * 0.2);

    ctx.fillStyle = '#F472B6';
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.0;
    roundRectPath(ctx, 2.2, -7.8, 4.6, 2.6, 1.0);
    ctx.fill();
    ctx.stroke();

    const bodyGrad = makeLinearGrad(ctx, -8, -6, 8, 6, [
      [0, '#701A75'],
      [1, '#3B1D36'],
    ]);
    roundRectPath(ctx, -8.5, -5.8, 17.0, 11.6, 3.2);
    ctx.fillStyle = bodyGrad;
    ctx.fill();
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    roundRectPath(ctx, -7.2, -4.5, 14.4, 9.0, 2.2);
    ctx.strokeStyle = '#F9A8D4';
    ctx.lineWidth = 0.75;
    ctx.stroke();

    const lensG = ctx.createRadialGradient(-1.2, -1.0, 0.5, 0, 0.2, 4.2);
    lensG.addColorStop(0, '#E0F2FE');
    lensG.addColorStop(0.55, '#38BDF8');
    lensG.addColorStop(1, '#BE185D');
    ctx.fillStyle = lensG;
    ctx.strokeStyle = '#FFF1F2';
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.arc(-0.3, 0.2, 3.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(-1.6, -1.1, 1.15, 0, Math.PI * 2);
    ctx.fill();
    drawOutlinedStar(ctx, 6.2, -3.2, 1.35 * pulse, '#FDE047');
    ctx.restore();
  } else if (builtIn === 'video_generator') {
    // 额前导演双镜胶片护目发箍 + 呼吸闪烁红宝石 REC 灯
    ctx.save();
    ctx.translate(0, -28.2);
    const bandG = makeLinearGrad(ctx, 0, -5, 0, 5, [
      [0, '#334155'],
      [1, '#0F172A'],
    ]);
    roundRectPath(ctx, -20.2, -4.8, 40.4, 9.6, 4.6);
    ctx.fillStyle = bandG;
    ctx.fill();
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // 左右双青光护目镜片
    for (const gx of [-8.8, 6.2]) {
      const gg = makeLinearGrad(ctx, gx - 5, -3, gx + 5, 3, [
        [0, 'rgba(207, 250, 254, 0.92)'],
        [1, 'rgba(6, 182, 212, 0.78)'],
      ]);
      roundRectPath(ctx, gx - 5.4, -3.1, 10.8, 6.2, 2.4);
      ctx.fillStyle = gg;
      ctx.fill();
      ctx.strokeStyle = '#CFFAFE';
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }

    ctx.fillStyle = `rgba(251, 113, 133, ${(0.65 + 0.35 * pulse).toFixed(3)})`;
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.arc(16.2, 0, 1.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  } else if (builtIn === 'research_analyst') {
    // 鼻梁金丝翡翠知性下缘半框细边眼镜（配温润镜片反光斜纹）
    for (const ex of [-13.6, 13.6]) {
      ctx.fillStyle = 'rgba(209, 250, 229, 0.22)';
      ctx.beginPath();
      ctx.arc(ex, 11.8, 7.3, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(ex - 3.6, 8.8);
      ctx.lineTo(ex - 1.2, 6.8);
      ctx.stroke();

      ctx.strokeStyle = LINE_INK;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(ex, 12.0, 7.6, 0.08 * Math.PI, 0.92 * Math.PI);
      ctx.stroke();

      ctx.strokeStyle = '#10B981';
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.arc(ex, 12.0, 7.6, 0.08 * Math.PI, 0.92 * Math.PI);
      ctx.stroke();
    }
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(-6.0, 12.2);
    ctx.quadraticCurveTo(0, 10.4, 6.0, 12.2);
    ctx.stroke();
    ctx.strokeStyle = '#FCD34D';
    ctx.lineWidth = 0.95;
    ctx.stroke();
  } else if (builtIn === 'visual_director') {
    // 智能避让净空侧斜戴丝绒画家贝雷帽（紫金饰带 + 鎏金星章）
    ctx.save();
    ctx.translate(openSide * 8.5, -30.8);
    ctx.rotate(openSide * 0.24);
    const beretG = ctx.createRadialGradient(-4, -3, 2, 0, 0, 22);
    beretG.addColorStop(0, '#6D5B87');
    beretG.addColorStop(0.65, '#44385A');
    beretG.addColorStop(1, '#2B233B');
    ctx.fillStyle = beretG;
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.ellipse(0, 0, 21.2, 8.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    roundRectPath(ctx, -15.2, 4.0, 30.4, 2.8, 1.2);
    ctx.fillStyle = '#A855F7';
    ctx.fill();
    ctx.strokeStyle = '#FDE047';
    ctx.lineWidth = 0.75;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, -8.5);
    ctx.lineTo(openSide * 1.8, -12.0);
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    drawOutlinedStar(ctx, openSide * 8.2, -1.0, 1.75, '#FDE047');
    ctx.restore();
  } else if (builtIn === 'product_manager') {
    // 契合兽耳娘解剖结构：狐耳外廓流光耳夹 + 珍珠银弧形星讯麦克风！（告别悬空在脸侧头发上的人耳耳罩）
    const sgn = openSide;
    const earClipX = sgn * 25.2;
    const earClipY = -24.2;

    // 狐耳外廓蓝宝石金属耳夹
    ctx.save();
    ctx.translate(earClipX, earClipY);
    ctx.rotate(sgn * 0.32);
    const clipG = makeLinearGrad(ctx, -4, -4, 4, 4, [
      [0, '#93C5FD'],
      [1, '#1D4ED8'],
    ]);
    roundRectPath(ctx, -4.4, -3.2, 8.8, 6.4, 2.6);
    ctx.fillStyle = clipG;
    ctx.fill();
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#EFF6FF';
    ctx.beginPath();
    ctx.arc(0, 0, 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 顺着鬓角外缘优雅垂向嘴角的流线珍珠银麦杆
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(earClipX + sgn * 2.2, earClipY + 2.5);
    ctx.bezierCurveTo(sgn * 36.5, -6.0, sgn * 31.5, 16.5, sgn * 12.8, 21.8);
    ctx.stroke();

    ctx.strokeStyle = '#DBEAFE';
    ctx.lineWidth = 1.15;
    ctx.stroke();

    // 嘴角旁呼吸闪烁蓝宝石星芒麦头
    ctx.fillStyle = '#3B82F6';
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.arc(sgn * 12.2, 21.8, 2.5 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(sgn * 11.6, 21.1, 0.85, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // 通用逻辑专家 / 自定义角色：头顶双环交错鎏金星冕（加粗紫灰描边确保浅色背景也清晰耀眼）
    ctx.save();
    ctx.translate(0, -40.8);
    for (const [tilt, col] of [
      [-0.22, accentHex],
      [0.22, '#FBBF24'],
    ] as const) {
      ctx.save();
      ctx.rotate(tilt);
      ctx.strokeStyle = LINE_INK;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(0, 0, 19.5, 4.8, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = col;
      ctx.lineWidth = 1.15;
      ctx.stroke();
      ctx.restore();
    }
    drawOutlinedStar(ctx, 0, -5.0, 2.0 * pulse, '#FEF08A');
    ctx.restore();
  }
  ctx.restore();

  // 2. Floating domain prop card beside Sena (with soft shadow, gradients & #3A2E44 ink line art)
  const basePropY = (perched ? 124 : 112) + bob;
  if (builtIn === 'software_architect') {
    const cx = 141;
    const cy = basePropY - 6;
    withSoftCardShadow(ctx, () => {
      const g = makeLinearGrad(ctx, cx, cy, cx, cy + 25, [
        [0, 'rgba(30, 41, 59, 0.95)'],
        [1, 'rgba(15, 23, 42, 0.96)'],
      ]);
      roundRectPath(ctx, cx, cy, 33, 25, 5.2);
      ctx.fillStyle = g;
      ctx.fill();
    });
    roundRectPath(ctx, cx, cy, 33, 25, 5.2);
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.35;
    ctx.stroke();
    roundRectPath(ctx, cx + 1.1, cy + 1.1, 30.8, 22.8, 4.2);
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
    ctx.lineWidth = 0.75;
    ctx.stroke();

    const dots = ['#FB7185', '#FBBF24', '#34D399'];
    dots.forEach((c, idx) => {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(cx + 5.4 + idx * 4.3, cy + 5.0, 1.35, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.fillStyle = '#7DD3FC';
    ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('{ }', cx + 8.5, cy + 18.2);
  } else if (builtIn === 'official_document') {
    // 暖宣纸金轴红头公文卷笺 + 朱砂官印
    const dx = 143;
    const dy = basePropY - 6;
    withSoftCardShadow(ctx, () => {
      const g = makeLinearGrad(ctx, dx, dy, dx, dy + 29, [
        [0, '#FFFDF9'],
        [1, '#F5EFE2'],
      ]);
      roundRectPath(ctx, dx, dy, 26, 29, 3.4);
      ctx.fillStyle = g;
      ctx.fill();
    });
    roundRectPath(ctx, dx, dy, 26, 29, 3.4);
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // 顶部鎏金卷轴杆
    roundRectPath(ctx, dx - 1.6, dy - 1.5, 29.2, 3.2, 1.5);
    ctx.fillStyle = '#FBBF24';
    ctx.fill();
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.0;
    ctx.stroke();

    drawOutlinedStar(ctx, dx + 13.0, dy + 5.6, 1.4, '#DC2626', '#991B1B', 0.6);
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(dx + 3.8, dy + 9.2);
    ctx.lineTo(dx + 22.2, dy + 9.2);
    ctx.stroke();

    ctx.strokeStyle = '#78716C';
    ctx.lineWidth = 0.95;
    for (let r = 0; r < 3; r++) {
      ctx.beginPath();
      ctx.moveTo(dx + 4.2, dy + 13.4 + r * 4.1);
      ctx.lineTo(dx + (r === 2 ? 13.8 : 21.2), dy + 13.4 + r * 4.1);
      ctx.stroke();
    }

    roundRectPath(ctx, dx + 15.6, dy + 19.2, 7.0, 7.0, 1.3);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.22)';
    ctx.fill();
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.05;
    ctx.stroke();
    ctx.fillStyle = '#DC2626';
    ctx.fillRect(dx + 17.8, dy + 21.4, 2.6, 2.6);
  } else if (builtIn === 'copywriting_strategist') {
    // 鎏金凤凰羽笔 + 星尘书写轨迹（外移至狐尾外侧净空区）
    const qx = 17;
    const qy = basePropY - 12;
    ctx.save();
    ctx.translate(qx, qy);
    ctx.rotate(-0.46 + Math.sin(nowMs * 0.005) * 0.08);
    const fg = makeLinearGrad(ctx, -4, -14, 5, 10, [
      [0, '#FEF9C3'],
      [0.55, '#FBBF24'],
      [1, '#D97706'],
    ]);
    ctx.beginPath();
    ctx.moveTo(0, 10.5);
    ctx.bezierCurveTo(-5.6, 2.2, -4.5, -9.5, 4.4, -14.8);
    ctx.bezierCurveTo(7.8, -7.2, 5.5, 3.2, 0, 10.5);
    ctx.closePath();
    ctx.fillStyle = fg;
    ctx.fill();
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.strokeStyle = '#FFFBEB';
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    ctx.moveTo(0, 12.8);
    ctx.lineTo(2.6, -9.5);
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = 'rgba(217, 119, 6, 0.85)';
    ctx.lineWidth = 1.15;
    ctx.setLineDash([2.5, 2.5]);
    ctx.beginPath();
    ctx.moveTo(qx - 2, qy + 12.5);
    ctx.quadraticCurveTo(qx + 8, qy + 18.5, qx + 17.5, qy + 13);
    ctx.stroke();
    ctx.setLineDash([]);
    drawOutlinedStar(ctx, qx + 18, qy + 12.5, 1.7 * pulse, '#FDE047');
  } else if (builtIn === 'image_generator') {
    const ix = 19;
    const iy = basePropY - 12;
    ctx.save();
    ctx.translate(ix, iy);
    ctx.rotate(-0.12 + Math.sin(nowMs * 0.0038) * 0.05);
    withSoftCardShadow(ctx, () => {
      roundRectPath(ctx, -13.8, -14.8, 27.6, 29.6, 3.6);
      ctx.fillStyle = '#FFFDF9';
      ctx.fill();
    });
    roundRectPath(ctx, -13.8, -14.8, 27.6, 29.6, 3.6);
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.28;
    ctx.stroke();

    const skyG = makeLinearGrad(ctx, 0, -11.5, 0, 6.0, [
      [0, '#FBCFE8'],
      [1, '#FDE68A'],
    ]);
    roundRectPath(ctx, -10.6, -11.6, 21.2, 17.8, 2.0);
    ctx.fillStyle = skyG;
    ctx.fill();
    ctx.strokeStyle = 'rgba(236, 72, 153, 0.45)';
    ctx.lineWidth = 0.75;
    ctx.stroke();

    ctx.fillStyle = '#F59E0B';
    ctx.beginPath();
    ctx.arc(4.8, -6.2, 2.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#BE185D';
    ctx.beginPath();
    ctx.moveTo(-10.5, 6.1);
    ctx.lineTo(-3.8, -2.5);
    ctx.lineTo(2.4, 6.1);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#831843';
    ctx.beginPath();
    ctx.moveTo(-1.5, 6.1);
    ctx.lineTo(4.6, -0.5);
    ctx.lineTo(10.5, 6.1);
    ctx.closePath();
    ctx.fill();

    drawOutlinedStar(ctx, 11.8, -13.0, 1.65 * pulse, '#FDE047');
    ctx.restore();
  } else if (builtIn === 'video_generator') {
    const vx = 142;
    const vy = basePropY + 4;
    const clapAngle = -0.14 - Math.abs(Math.sin(nowMs * 0.0042)) * 0.22;

    ctx.save();
    ctx.translate(vx, vy);
    withSoftCardShadow(ctx, () => {
      roundRectPath(ctx, 0, -2, 30, 19.5, 3.4);
      ctx.fillStyle = '#1E293B';
      ctx.fill();
    });
    roundRectPath(ctx, 0, -2, 30, 19.5, 3.4);
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.3;
    ctx.stroke();
    roundRectPath(ctx, 1.0, -1.0, 28, 17.5, 2.6);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.65)';
    ctx.lineWidth = 0.75;
    ctx.stroke();

    ctx.fillStyle = '#67E8F9';
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(11.8, 3.6);
    ctx.lineTo(19.8, 7.8);
    ctx.lineTo(11.8, 12.0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.save();
    ctx.translate(1.2, -2.0);
    ctx.rotate(clapAngle);
    roundRectPath(ctx, -1.2, -5.6, 30.0, 5.4, 1.8);
    ctx.fillStyle = '#0F172A';
    ctx.fill();
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.fillStyle = '#67E8F9';
    for (let s = 0; s < 3; s++) {
      const sx = 4.5 + s * 8.4;
      ctx.beginPath();
      ctx.moveTo(sx, -5.1);
      ctx.lineTo(sx + 3.6, -5.1);
      ctx.lineTo(sx + 1.6, -0.6);
      ctx.lineTo(sx - 2.0, -0.6);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    ctx.restore();
  } else if (builtIn === 'research_analyst') {
    const bx = 143;
    const by = basePropY - 5;
    withSoftCardShadow(ctx, () => {
      roundRectPath(ctx, bx, by, 25, 28, 3.6);
      ctx.fillStyle = '#FFFDF8';
      ctx.fill();
    });
    roundRectPath(ctx, bx, by, 25, 28, 3.6);
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.fillStyle = '#10B981';
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 0.95;
    roundRectPath(ctx, bx + 6.5, by - 2.2, 12, 4.4, 1.6);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 1.05;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(bx + 4.8, by + 8.2 + i * 4.8);
      ctx.lineTo(bx + 19.5 - i * 2, by + 8.2 + i * 4.8);
      ctx.stroke();
    }

    const lx = bx + 4.2;
    const ly = by + 20.5;
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(lx - 3.8, ly + 4.0);
    ctx.lineTo(lx - 8.4, ly + 8.6);
    ctx.stroke();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.35;
    ctx.stroke();

    ctx.fillStyle = 'rgba(167, 243, 208, 0.58)';
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(lx, ly, 5.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#FBBF24';
    ctx.lineWidth = 1.05;
    ctx.stroke();
  } else if (builtIn === 'visual_director') {
    // 左侧迷你暖白瓷调色盘 + 身周环绕三色描边星尘宝石
    const px = 18;
    const py = basePropY - 10;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-0.18 + Math.sin(nowMs * 0.0035) * 0.06);
    withSoftCardShadow(ctx, () => {
      ctx.beginPath();
      ctx.ellipse(0, 0, 12.2, 9.6, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFBEB';
      ctx.fill();
    });
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    const dots: Array<[number, number, string]> = [
      [-5.2, -3.2, '#A855F7'],
      [0.8, -4.6, '#EC4899'],
      [5.8, -1.2, '#F59E0B'],
      [2.6, 4.2, '#38BDF8'],
    ];
    for (const [dx, dy, c] of dots) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(dx, dy, 2.0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    const orbitColors = ['#C084FC', '#F472B6', '#FDE047'];
    for (let i = 0; i < 3; i++) {
      const ang = nowMs * 0.0022 + (i * Math.PI * 2) / 3;
      const ox = 94 + Math.cos(ang) * 56;
      const oy = (perched ? 122 : 108) + Math.sin(ang) * 16;
      drawOutlinedStar(ctx, ox, oy, 2.0 + 0.35 * Math.sin(nowMs * 0.007 + i), orbitColors[i]);
    }
  } else if (builtIn === 'product_manager') {
    const cx = 142;
    const cy = basePropY - 6;
    withSoftCardShadow(ctx, () => {
      roundRectPath(ctx, cx, cy, 31, 27, 4.6);
      ctx.fillStyle = '#F8FAFC';
      ctx.fill();
    });
    roundRectPath(ctx, cx, cy, 31, 27, 4.6);
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    for (let r = 0; r < 3; r++) {
      const ry = cy + 6.2 + r * 6.8;
      roundRectPath(ctx, cx + 4.2, ry - 2.1, 4.2, 4.2, 1.0);
      ctx.fillStyle = r < 2 ? '#3B82F6' : '#93C5FD';
      ctx.fill();
      ctx.strokeStyle = LINE_INK;
      ctx.lineWidth = 0.7;
      ctx.stroke();

      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(cx + 11.0, ry);
      ctx.lineTo(cx + 26.0 - r * 2.6, ry);
      ctx.stroke();
    }
  } else {
    const cx = 18;
    const cy = basePropY - 12;
    const s = 9.5;
    const dy = s * 0.56;
    const dx = s * 0.88;
    const [r, g, b] = hexToRgbTuple(accentHex);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.sin(nowMs * 0.0025) * 0.14);

    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.42)`;
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.lineTo(dx, -dy);
    ctx.lineTo(0, 0);
    ctx.lineTo(-dx, -dy);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.26)`;
    ctx.beginPath();
    ctx.moveTo(-dx, -dy);
    ctx.lineTo(0, 0);
    ctx.lineTo(0, s);
    ctx.lineTo(-dx, dy);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.58)`;
    ctx.beginPath();
    ctx.moveTo(dx, -dy);
    ctx.lineTo(dx, dy);
    ctx.lineTo(0, s);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fill();

    // 统一外轮廓紫灰墨线 + 内棱高光白线
    ctx.strokeStyle = LINE_INK;
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.lineTo(dx, -dy);
    ctx.lineTo(dx, dy);
    ctx.lineTo(0, s);
    ctx.lineTo(-dx, dy);
    ctx.lineTo(-dx, -dy);
    ctx.closePath();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-dx, -dy);
    ctx.lineTo(0, 0);
    ctx.lineTo(dx, -dy);
    ctx.moveTo(0, 0);
    ctx.lineTo(0, s);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

export type StarCursorPhase =
  | 'boot_wait'
  | 'spawning'
  | 'visible'
  | 'despawning'
  | 'hidden';

export interface StarCursorSample {
  phase: StarCursorPhase;
  visible: boolean;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotDeg: number;
  alpha: number;
  strokeHex: string;
  glowRgba: string;
  flashRingProgress: number;
  secondaryRingProgress?: number;
  emberProgress: number;
  twinkleIntensity?: number;
}

export const STAR_SPAWN_MS = 460;
export const STAR_DESPAWN_MS = 320;
export const STAR_BOOT_DELAY_MS = 120;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOutCubicLocal(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function easeInCubicLocal(t: number): number {
  const u = clamp01(t);
  return u * u * u;
}

function easeOutBackLocal(t: number, s = 1.70158): number {
  const u = clamp01(t) - 1;
  return 1 + u * u * ((s + 1) * u + s);
}

export function shouldHideOverheadStar(params: {
  clipName: string;
  motionState: string;
  farewell?: boolean;
}): boolean {
  if (params.farewell) return true;
  if (
    params.motionState === 'sleepy' ||
    params.motionState === 'dizzy' ||
    params.motionState === 'rest_bedtime_sleep' ||
    params.motionState === 'rest_bedtime_toss'
  ) {
    return true;
  }
  const c = params.clipName;
  return (
    c === 'sleepy_start' ||
    c === 'sleepy_loop' ||
    c === 'dizzy_single' ||
    c === 'bedtime_quilt_start' ||
    c === 'bedtime_quilt_loop' ||
    c === 'bedtime_toss_single'
  );
}

/**
 * Layer `10_FoxEars_StarCursor` 独立 60fps 生命态星芒控制器：
 * - 入场 460ms 三段式（0~110ms 星核闪点 -> 110~280ms easeOutBack 弹开 -> 280~460ms ζ=0.76, ω=24 阻尼落位）
 * - 出场 320ms 三段式（0~90ms 内聚蓄光 -> 90~220ms 上浮 -11.5pt 坍缩 -> 220~320ms 双星屑消散）
 * - 水平 90ms 二阶弹簧惯性跟随 + 八大场景状态机同步响应
 */
export class StarCursorController {
  private phase: StarCursorPhase;
  private bootAtMs: number;
  private phaseStartMs: number;
  private x = 94;
  private vx = 0;
  private baseY = 19;
  private initializedAnchor = false;
  private spinAngleDeg = 0;
  private lastKeyStrikeMs = -1e9;
  private lastPatMs = -1e9;
  private lastComboMs = -1e9;

  constructor(opts?: { immediate?: boolean; bootNowMs?: number }) {
    const now = opts?.bootNowMs ?? 0;
    this.bootAtMs = now;
    this.phaseStartMs = now;
    this.phase = opts?.immediate ? 'visible' : 'boot_wait';
  }

  get currentPhase(): StarCursorPhase {
    return this.phase;
  }

  notifyKeyStrike(nowMs: number): void {
    this.lastKeyStrikeMs = nowMs;
  }

  notifyPat(nowMs: number): void {
    this.lastPatMs = nowMs;
  }

  notifyCombo(nowMs: number): void {
    this.lastComboMs = nowMs;
  }

  isAnimatingContinuously(params: {
    nowMs: number;
    clipName: string;
    motionState: string;
    castingOrThinking: boolean;
    farewell?: boolean;
  }): boolean {
    const wantHide = shouldHideOverheadStar({
      clipName: params.clipName,
      motionState: params.motionState,
      farewell: params.farewell,
    });
    if (wantHide && (this.phase === 'visible' || this.phase === 'spawning')) {
      return true;
    }
    if (!wantHide && this.phase === 'hidden') {
      return true;
    }
    if (
      this.phase === 'boot_wait' ||
      this.phase === 'spawning' ||
      this.phase === 'despawning'
    ) {
      return true;
    }
    if (this.phase === 'hidden') {
      return false;
    }
    if (
      params.castingOrThinking ||
      params.clipName.startsWith('dancing') ||
      params.clipName === 'pat_single' ||
      params.clipName === 'combo_cheer_single' ||
      params.nowMs - this.lastKeyStrikeMs < 180 ||
      params.nowMs - this.lastPatMs < 430 ||
      params.nowMs - this.lastComboMs < 560 ||
      Math.abs(this.vx) > 0.35
    ) {
      return true;
    }
    return false;
  }

  step(params: {
    nowMs: number;
    dt: number;
    head: HeadAnchorPose;
    perched: boolean;
    mirrorWalk?: boolean;
    clipName: string;
    motionState: string;
    castingOrThinking: boolean;
    accentHex: string;
    farewell?: boolean;
    reducedMotion?: boolean;
    dormantModulation?: DormantStarModulation | null;
  }): StarCursorSample {
    const {
      nowMs,
      dt,
      head,
      perched,
      mirrorWalk = false,
      clipName,
      motionState,
      castingOrThinking,
      accentHex,
      farewell = false,
      reducedMotion = false,
      dormantModulation = null,
    } = params;

    const forceDormantStar = Boolean(dormantModulation?.forceVisible && !farewell);
    const rawHeadX = forceDormantStar
      ? 94
      : mirrorWalk
        ? LOGICAL_W - head.x
        : head.x;
    const targetX = Math.max(34, Math.min(146, rawHeadX));
    const targetBaseY = forceDormantStar
      ? perched
        ? 56
        : 21
      : perched
        ? Math.max(44, head.y - 83)
        : Math.max(15, head.y - 72);

    if (!this.initializedAnchor || reducedMotion) {
      this.x = targetX;
      this.vx = 0;
      this.baseY = targetBaseY;
      this.initializedAnchor = true;
    } else {
      // 二阶欠阻尼/近临界阻尼弹簧（ω=22, ζ=0.88，约 90ms 惯性跟随滞后）
      const omega = 22;
      const zeta = 0.88;
      const safeDt = Math.min(0.05, Math.max(0.001, dt));
      const ax = (targetX - this.x) * (omega * omega) - 2 * zeta * omega * this.vx;
      this.vx += ax * safeDt;
      this.x += this.vx * safeDt;
      if (Math.abs(targetX - this.x) < 0.04 && Math.abs(this.vx) < 0.12) {
        this.x = targetX;
        this.vx = 0;
      }
      const yAlpha = 1 - Math.exp(-safeDt * 18);
      this.baseY += (targetBaseY - this.baseY) * yAlpha;
    }

    const wantHide =
      !forceDormantStar && shouldHideOverheadStar({ clipName, motionState, farewell });
    if (forceDormantStar) {
      this.phase = 'visible';
      this.phaseStartMs = nowMs;
    } else if (wantHide) {
      if (this.phase === 'boot_wait') {
        this.phase = 'hidden';
        this.phaseStartMs = nowMs;
      } else if (this.phase === 'visible' || this.phase === 'spawning') {
        this.phase = reducedMotion ? 'hidden' : 'despawning';
        this.phaseStartMs = nowMs;
      }
    } else {
      if (this.phase === 'boot_wait') {
        if (reducedMotion) {
          this.phase = 'visible';
          this.phaseStartMs = nowMs;
        } else if (nowMs - this.bootAtMs >= STAR_BOOT_DELAY_MS) {
          this.phase = 'spawning';
          this.phaseStartMs = nowMs;
        }
      } else if (this.phase === 'hidden' || this.phase === 'despawning') {
        this.phase = reducedMotion ? 'visible' : 'spawning';
        this.phaseStartMs = nowMs;
      }
    }

    // 推进阶段计时器
    const phaseElapsed = Math.max(0, nowMs - this.phaseStartMs);
    if (this.phase === 'spawning' && phaseElapsed >= STAR_SPAWN_MS) {
      this.phase = 'visible';
      this.phaseStartMs = nowMs;
    } else if (this.phase === 'despawning' && phaseElapsed >= STAR_DESPAWN_MS) {
      this.phase = 'hidden';
      this.phaseStartMs = nowMs;
    }

    if (this.phase === 'boot_wait' || this.phase === 'hidden') {
      return {
        phase: this.phase,
        visible: false,
        x: this.x,
        y: this.baseY,
        scaleX: 0,
        scaleY: 0,
        rotDeg: 0,
        alpha: 0,
        strokeHex: '#6EE0FC',
        glowRgba: 'rgba(110, 224, 252, 0.55)',
        flashRingProgress: -1,
        emberProgress: -1,
      };
    }

    // 场景基础姿态（呼吸、打字脉冲、跳舞摆动、摸头礼让、三连击旋转、施法公转）
    let sceneScaleX = 0.84;
    let sceneScaleY = 0.84;
    let sceneDy = 0;
    let sceneRot = 0;
    let strokeHex = '#6EE0FC';
    let glowRgba = 'rgba(110, 224, 252, 0.56)';

    if (!reducedMotion) {
      // 0.42 Hz 柔和悬浮呼吸 (±1.8pt)
      const breathPhase = nowMs * 0.00264;
      sceneDy += Math.sin(breathPhase) * 1.8;
      const shimmer = 1 + 0.045 * Math.cos(breathPhase);
      sceneScaleX *= shimmer;
      sceneScaleY *= shimmer;

      if (castingOrThinking) {
        this.spinAngleDeg = (this.spinAngleDeg + dt * 90) % 360;
        sceneRot += this.spinAngleDeg;
        sceneScaleX *= 1.12;
        sceneScaleY *= 1.12;
        strokeHex = accentHex;
        const [r, g, b] = hexToRgbTuple(accentHex);
        glowRgba = `rgba(${r}, ${g}, ${b}, 0.64)`;
      } else {
        // 非施法时平滑归零自转角
        this.spinAngleDeg *= Math.pow(0.02, Math.min(0.05, dt));
        if (Math.abs(this.spinAngleDeg) < 0.2) this.spinAngleDeg = 0;
        sceneRot += this.spinAngleDeg;
      }

      if (clipName.startsWith('dancing')) {
        const beat = nowMs * 0.0086;
        sceneRot += Math.sin(beat) * 14;
        sceneDy -= Math.abs(Math.cos(beat)) * 2.4;
        strokeHex = '#FACC15';
        glowRgba = 'rgba(250, 204, 21, 0.58)';
      }

      const sinceStrike = nowMs - this.lastKeyStrikeMs;
      if (sinceStrike >= 0 && sinceStrike < 165) {
        const kEnv = Math.sin((sinceStrike / 165) * Math.PI);
        sceneScaleX *= 1 + 0.16 * kEnv;
        sceneScaleY *= 1 + 0.16 * kEnv;
        sceneRot += 8.5 * kEnv;
        sceneDy -= 1.1 * kEnv;
      }

      const patWindow =
        clipName === 'pat_single'
          ? 1.0
          : nowMs - this.lastPatMs >= 0 && nowMs - this.lastPatMs < 420
            ? Math.sin(((nowMs - this.lastPatMs) / 420) * Math.PI)
            : 0;
      if (patWindow > 0.01) {
        // 摸头温顺礼让下蹲 (+5pt Y) 与微扁弹性
        sceneDy += 5.0 * patWindow;
        sceneScaleX *= 1 + 0.12 * patWindow;
        sceneScaleY *= 1 - 0.16 * patWindow;
        strokeHex = '#FDA4AF';
        glowRgba = 'rgba(251, 113, 133, 0.54)';
      }

      const sinceCombo = nowMs - this.lastComboMs;
      if (clipName === 'combo_cheer_single' || (sinceCombo >= 0 && sinceCombo < 540)) {
        const cProgress =
          sinceCombo >= 0 && sinceCombo < 540
            ? easeOutCubicLocal(sinceCombo / 540)
            : (nowMs * 0.002) % 1;
        sceneRot += cProgress * 360;
        sceneScaleX *= 1.18;
        sceneScaleY *= 1.18;
        strokeHex = '#FACC15';
        glowRgba = 'rgba(250, 204, 21, 0.65)';
      }

      if (clipName === 'sip_cocoa_single') {
        strokeHex = '#FCD34D';
        glowRgba = 'rgba(251, 191, 36, 0.52)';
      }
    }

    // 叠加三段式入场 / 出场包络
    let envScaleX = 1;
    let envScaleY = 1;
    let envDy = 0;
    let envRot = 0;
    let alpha = 1;
    let flashRingProgress = -1;
    let emberProgress = -1;

    if (this.phase === 'spawning') {
      const e = clamp01(phaseElapsed / STAR_SPAWN_MS) * STAR_SPAWN_MS;
      if (e < 110) {
        const u = e / 110;
        const k = easeOutCubicLocal(u);
        alpha = 0.36 + 0.64 * k;
        envScaleX = 0.22 + 0.52 * k;
        envScaleY = 0.22 + 0.70 * k;
        envDy = 5.4 * (1 - k) + 1.2 * k;
        envRot = -18 * (1 - k) - 4 * k;
        flashRingProgress = 0.04 + u * 0.41;
      } else if (e < 280) {
        const u = (e - 110) / 170;
        const pop = easeOutBackLocal(u, 1.85);
        alpha = 1;
        envScaleX = 0.74 + (1.22 - 0.74) * pop;
        envScaleY = u < 0.45
          ? 0.92 + (0.86 - 0.92) * (u / 0.45)
          : 0.86 + (1.18 - 0.86) * easeOutCubicLocal((u - 0.45) / 0.55);
        envDy = 1.2 - 3.4 * easeOutCubicLocal(u);
        envRot = -4 + 10 * easeOutCubicLocal(u);
        flashRingProgress = 0.45 + u * 0.55;
      } else {
        const tSec = (e - 280) / 1000;
        const zeta = 0.76;
        const omega = 24;
        const wd = omega * Math.sqrt(1 - zeta * zeta);
        const osc = Math.exp(-zeta * omega * tSec) * Math.cos(wd * tSec);
        alpha = 1;
        envScaleX = 1 + 0.22 * osc;
        envScaleY = 1 + 0.18 * osc;
        envDy = -2.2 * osc;
        envRot = 6 * osc;
      }
    } else if (this.phase === 'despawning') {
      const e = clamp01(phaseElapsed / STAR_DESPAWN_MS) * STAR_DESPAWN_MS;
      if (e < 90) {
        const u = e / 90;
        const k = easeOutCubicLocal(u);
        alpha = 1;
        envScaleX = 1 + 0.14 * k;
        envScaleY = 1 + 0.14 * k;
        envDy = -1.4 * k;
        envRot = -12 * k;
      } else if (e < 220) {
        const u = (e - 90) / 130;
        const k = easeInCubicLocal(u);
        alpha = 1 - 0.68 * k;
        envScaleX = 1.14 * (1 - 0.92 * k);
        envScaleY = 1.14 * (1 - 0.88 * u);
        envDy = -1.4 - 10.1 * easeOutCubicLocal(u);
        envRot = -12 + 44 * k;
        emberProgress = u * 0.25;
      } else {
        const u = (e - 220) / 100;
        alpha = 0.32 * (1 - u);
        envScaleX = 0;
        envScaleY = 0;
        envDy = -11.5 - 4.5 * u;
        emberProgress = 0.25 + u * 0.75;
      }
    }

    const dormantScale = dormantModulation ? dormantModulation.extraScale : 1;
    const dormantSquashX = dormantModulation?.squashScaleX ?? 1;
    const dormantSquashY = dormantModulation?.squashScaleY ?? 1;
    const dormantApproachY = dormantModulation?.approachOffsetY ?? 0;
    const dormantRot = dormantModulation ? dormantModulation.rotOffsetDeg : 0;
    const twinkle = dormantModulation ? dormantModulation.twinkleIntensity : 0;
    const secondaryRingProgress = dormantModulation?.secondaryRingProgress ?? -1;
    if (dormantModulation && dormantModulation.shockwaveProgress >= 0) {
      flashRingProgress = dormantModulation.shockwaveProgress;
    }
    if (twinkle > 0.05) {
      const goldBeat = Math.sin(nowMs * 0.022) > 0;
      strokeHex = goldBeat ? '#FDE047' : accentHex;
      const [ar, ag, ab] = hexToRgbTuple(accentHex);
      glowRgba = goldBeat
        ? 'rgba(250, 204, 21, 0.84)'
        : `rgba(${ar}, ${ag}, ${ab}, 0.80)`;
    }

    return {
      phase: this.phase,
      visible: alpha > 0.01 && (envScaleX * dormantScale > 0.02 || emberProgress >= 0),
      x: this.x,
      y: this.baseY + sceneDy + envDy + dormantApproachY,
      scaleX: sceneScaleX * envScaleX * dormantScale * dormantSquashX,
      scaleY: sceneScaleY * envScaleY * dormantScale * dormantSquashY,
      rotDeg: sceneRot + envRot + dormantRot + this.vx * 0.08,
      alpha,
      strokeHex,
      glowRgba,
      flashRingProgress,
      secondaryRingProgress,
      emberProgress,
      twinkleIntensity: twinkle,
    };
  }
}

export function drawStarCursorLayer(
  ctx: CanvasRenderingContext2D,
  sample: StarCursorSample,
  perched: boolean
): void {
  if (!sample.visible) return;

  ctx.save();
  if (perched) {
    ctx.beginPath();
    ctx.rect(0, 0, LOGICAL_W, PEEK_CLIP_Y);
    ctx.clip();
  }

  // 入场 / 缩星吞吐双层同心星环涟漪
  if (sample.flashRingProgress >= 0 && sample.flashRingProgress <= 1) {
    const p = sample.flashRingProgress;
    const ringAlpha = Math.sin(p * Math.PI) * 0.76;
    const ringR = 3.8 + p * 15.2;
    ctx.save();
    ctx.strokeStyle = `rgba(186, 230, 253, ${ringAlpha.toFixed(3)})`;
    ctx.lineWidth = 1.35 * (1 - p * 0.52);
    ctx.beginPath();
    ctx.arc(sample.x, sample.y, ringR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  if (
    sample.secondaryRingProgress !== undefined &&
    sample.secondaryRingProgress >= 0 &&
    sample.secondaryRingProgress <= 1
  ) {
    const sp = sample.secondaryRingProgress;
    const warmAlpha = Math.sin(sp * Math.PI) * 0.64;
    const warmR = 5.0 + sp * 20.5;
    ctx.save();
    ctx.strokeStyle = `rgba(253, 224, 71, ${warmAlpha.toFixed(3)})`;
    ctx.lineWidth = 1.15 * (1 - sp * 0.6);
    ctx.beginPath();
    ctx.arc(sample.x, sample.y, warmR, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 4; i++) {
      const ang = sp * Math.PI * 0.9 + (i * Math.PI) / 2;
      const sx = sample.x + Math.cos(ang) * (warmR * 0.92);
      const sy = sample.y + Math.sin(ang) * (warmR * 0.92);
      ctx.globalAlpha = warmAlpha * 0.9;
      drawTinyStar(ctx, sx, sy, 1.45 * (1 - sp * 0.45), i % 2 === 0 ? '#FDE047' : '#7DD3FC');
    }
    ctx.restore();
  }

  // 出场双星屑消散微粒
  if (sample.emberProgress >= 0 && sample.emberProgress <= 1) {
    const ep = sample.emberProgress;
    const eAlpha = (1 - ep) * 0.88;
    if (eAlpha > 0.03) {
      ctx.save();
      ctx.globalAlpha *= eAlpha;
      const spreadX = 2.0 + ep * 6.8;
      const liftY = ep * 3.8;
      drawTinyStar(ctx, sample.x - spreadX, sample.y - liftY, 1.9 * (1 - ep * 0.5), '#FDE047');
      drawTinyStar(ctx, sample.x + spreadX, sample.y - liftY - 1.2, 1.7 * (1 - ep * 0.5), '#7DD3FC');
      ctx.restore();
    }
  }

  if (sample.scaleX <= 0.02 || sample.scaleY <= 0.02 || sample.alpha <= 0.02) {
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.globalAlpha *= sample.alpha;
  ctx.translate(sample.x, sample.y);
  ctx.rotate((sample.rotDeg * Math.PI) / 180);
  ctx.scale(sample.scaleX, sample.scaleY);

  // 柔和星辉径向光晕
  const glow = ctx.createRadialGradient(0, 0, 1.2, 0, 0, 14.8);
  glow.addColorStop(0, sample.glowRgba);
  glow.addColorStop(0.58, 'rgba(186, 230, 253, 0.16)');
  glow.addColorStop(1, 'rgba(186, 230, 253, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, 14.8, 0, Math.PI * 2);
  ctx.fill();

  // 四芒星宝石本体（与烘焙器 drawFourStarGem 比例严格一致）
  const r = 8.2;
  const k = 0.195;
  ctx.fillStyle = '#FFFEF2';
  ctx.strokeStyle = sample.strokeHex;
  ctx.lineWidth = 1.38;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(r * k, -r * k, r, 0);
  ctx.quadraticCurveTo(r * k, r * k, 0, r);
  ctx.quadraticCurveTo(-r * k, r * k, -r, 0);
  ctx.quadraticCurveTo(-r * k, -r * k, 0, -r);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 星核暖金微光点
  ctx.fillStyle = '#FEF08A';
  ctx.beginPath();
  ctx.arc(0, 0, 1.35, 0, Math.PI * 2);
  ctx.fill();

  // 休眠模式下提示词优化触发的十字星芒闪耀与环绕星屑
  const twinkle = sample.twinkleIntensity ?? 0;
  if (twinkle > 0.06) {
    const flareLen = 11.5 + twinkle * 5.5;
    ctx.save();
    ctx.globalAlpha *= Math.min(1, twinkle * 0.92);
    ctx.strokeStyle = '#FEF08A';
    ctx.lineWidth = 1.15;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-flareLen, 0);
    ctx.lineTo(flareLen, 0);
    ctx.moveTo(0, -flareLen);
    ctx.lineTo(0, flareLen);
    ctx.stroke();

    drawTinyStar(ctx, -9.5, -7.5, 1.8 * twinkle, '#FDE047');
    drawTinyStar(ctx, 10.2, -6.2, 1.5 * twinkle, '#7DD3FC');
    drawTinyStar(ctx, 6.8, 8.8, 1.6 * twinkle, '#FDE047');
    ctx.restore();
  }

  ctx.restore();
  ctx.restore();
}

/**
 * Layer `10_FoxEars_StarCursor` delivery completion morph (`summon_done`):
 * Transforms the overhead cursor star into a glowing emerald `✓` badge upon prompt delivery/copy.
 */
export function drawDeliveryCheckmarkBadge(
  ctx: CanvasRenderingContext2D,
  remainRatio: number,
  isPerched: boolean,
  headY?: number,
  starX?: number,
  overrideStarY?: number
): void {
  const remain = Math.max(0, Math.min(1, remainRatio));
  if (remain <= 0.02) return;

  const starCy =
    overrideStarY ??
    (isPerched ? Math.max(46, (headY ?? 140) - 83) : 19);
  const cx = starX ?? 94;
  const pop = remain > 0.86 ? 0.72 + ((1 - remain) / 0.14) * 0.36 : 1.0;
  const fade = Math.min(1, remain * 2.2);
  const pulseR = 10 + (1 - remain) * 15;

  ctx.save();
  ctx.globalAlpha *= fade;

  // Expanding emerald + gold halo wave
  ctx.strokeStyle = `rgba(16, 185, 129, ${(remain * 0.78).toFixed(3)})`;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(cx, starCy, pulseR, 0, Math.PI * 2);
  ctx.stroke();

  // Emerald glowing circular badge over the cursor star
  ctx.translate(cx, starCy);
  ctx.scale(pop, pop);

  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 13);
  glow.addColorStop(0, 'rgba(52, 211, 153, 0.55)');
  glow.addColorStop(1, 'rgba(16, 185, 129, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, 13, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#10B981';
  ctx.strokeStyle = '#ECFDF5';
  ctx.lineWidth = 1.35;
  ctx.beginPath();
  ctx.arc(0, 0, 7.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Crisp white checkmark `✓`
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2.0;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-3.3, 0.2);
  ctx.lineTo(-0.8, 2.7);
  ctx.lineTo(3.6, -2.4);
  ctx.stroke();

  ctx.restore();
}
