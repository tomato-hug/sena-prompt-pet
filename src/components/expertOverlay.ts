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

/**
 * Resolves exact per-frame head center & tilt angle baked in `senaFaceRig.json`
 * so `11_ExpertProp_Overlay` headgear/glasses lock 1:1 with Sena's face & ears.
 */
export function resolveClipHeadAnchor(
  clip: string | null,
  frame: number,
  perched: boolean
): HeadAnchorPose {
  const rows = clip ? RIG_CLIPS[clip] : undefined;
  if (rows && rows.length > 0) {
    const idx = Math.max(0, Math.min(rows.length - 1, Math.floor(frame)));
    const row = rows[idx];
    if (row && row.length >= 3) {
      return {
        x: row[0],
        y: row[1],
        angleDeg: row[2],
        clipY: typeof row[3] === 'number' ? row[3] : perched ? PEEK_CLIP_Y : LOGICAL_H,
      };
    }
  }
  return {
    x: 94,
    y: perched ? 140 : 91,
    angleDeg: perched ? 0.6 : 2.6,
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

/**
 * Layer `11_ExpertProp_Overlay` per `docs/design/character-and-ui-spec.md` Section 4:
 * Renders zero-repaint headgear/glasses anchored to Sena's head plus floating side props.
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
  }
): void {
  const { expertId, accentHex, head, perched, nowMs, alpha, gazeX = 0, gazeY = 0 } = params;
  if (alpha <= 0.02) return;

  const bob = Math.sin(nowMs * 0.0034) * 2.4;
  const pulse = 0.75 + 0.25 * Math.sin(nowMs * 0.006);
  const clipLimit = Math.min(head.clipY, perched ? PEEK_CLIP_Y : LOGICAL_H);

  ctx.save();
  ctx.globalAlpha *= Math.min(1, alpha);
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
    // 左眼配戴青光全息圆框单片眼镜（附细珠垂链）
    const mx = -13.8;
    const my = 11.8;
    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 1.45;
    ctx.beginPath();
    ctx.arc(mx, my, 8.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(224, 242, 254, 0.92)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(mx, my, 6.2, -0.8, 0.55);
    ctx.stroke();

    // 细珠垂链
    ctx.fillStyle = '#BAE6FD';
    for (let i = 1; i <= 4; i++) {
      ctx.beginPath();
      ctx.arc(mx - 6.8 - i * 0.55, my + 4.8 + i * 2.5, 0.85, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (builtIn === 'official_document') {
    // 右鬓配戴朱砂描金云纹发簪与轻摆金丝流苏
    const hx = 22.8;
    const hy = -23.5;
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(-0.26);
    roundRectPath(ctx, -9.5, -2.6, 19, 5.2, 2.4);
    ctx.fillStyle = '#DC2626';
    ctx.fill();
    ctx.strokeStyle = '#FDE047';
    ctx.lineWidth = 1.05;
    ctx.stroke();

    ctx.fillStyle = '#FEF08A';
    ctx.beginPath();
    ctx.arc(0, 0, 1.9, 0, Math.PI * 2);
    ctx.fill();

    const sway = Math.sin(nowMs * 0.0042) * 1.4;
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.moveTo(7.8, 1.8);
    ctx.quadraticCurveTo(8.2 + sway * 0.5, 7.5, 7.6 + sway, 12.2);
    ctx.stroke();
    ctx.fillStyle = '#FDE047';
    ctx.beginPath();
    ctx.arc(7.6 + sway, 12.8, 1.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (builtIn === 'copywriting_strategist') {
    // 右耳根配戴双层琥珀金蝴蝶结缎带
    const rx = 22.5;
    const ry = -22.5;
    ctx.fillStyle = '#F59E0B';
    ctx.strokeStyle = '#78350F';
    ctx.lineWidth = 1.0;
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.bezierCurveTo(rx + sgn * 5.8, ry - 5.4, rx + sgn * 10.6, ry - 2.2, rx + sgn * 8.6, ry + 2.4);
      ctx.bezierCurveTo(rx + sgn * 6.8, ry + 5.6, rx + sgn * 2.8, ry + 3.8, rx, ry + 1.0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = '#FDE68A';
    ctx.beginPath();
    ctx.arc(rx, ry + 0.5, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (builtIn === 'image_generator') {
    // 左鬓配戴玫瑰粉虹彩光学取景器发夹
    const vx = -21.5;
    const vy = -23.0;
    ctx.save();
    ctx.translate(vx, vy);
    ctx.rotate(-0.22);
    roundRectPath(ctx, -8.2, -5.8, 16.4, 11.6, 3.0);
    ctx.fillStyle = '#3B1D36';
    ctx.fill();
    ctx.strokeStyle = '#F472B6';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.fillStyle = '#EC4899';
    roundRectPath(ctx, 2.4, -7.8, 4.2, 2.2, 1.0);
    ctx.fill();

    ctx.fillStyle = 'rgba(56, 189, 248, 0.42)';
    ctx.strokeStyle = '#FBCFE8';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(-0.4, 0.2, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(-1.6, -1.0, 1.1, 0, Math.PI * 2);
    ctx.fill();
    drawTinyStar(ctx, 6.2, -3.2, 1.6 * pulse, '#FDE047');
    ctx.restore();
  } else if (builtIn === 'video_generator') {
    // 额前配戴青光导演胶片取景护目发箍与呼吸闪烁 REC 指示灯
    ctx.save();
    ctx.translate(0, -29.5);
    roundRectPath(ctx, -19.5, -4.4, 39.0, 8.8, 4.2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fill();
    ctx.strokeStyle = '#06B6D4';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = 'rgba(165, 243, 252, 0.78)';
    for (const sx of [-13.5, -8.5, 8.5, 13.5]) {
      ctx.fillRect(sx - 1.1, -1.5, 2.2, 3.0);
    }

    ctx.strokeStyle = '#67E8F9';
    ctx.lineWidth = 1.0;
    roundRectPath(ctx, -4.5, -2.5, 9.0, 5.0, 1.6);
    ctx.stroke();

    ctx.fillStyle = `rgba(244, 63, 94, ${(0.55 + 0.45 * pulse).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(16.2, 0, 1.75, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (builtIn === 'research_analyst') {
    // 鼻梁配戴知性半框细边眼镜
    ctx.strokeStyle = '#047857';
    ctx.fillStyle = 'rgba(167, 243, 208, 0.14)';
    ctx.lineWidth = 1.3;
    for (const ex of [-13.8, 13.8]) {
      ctx.beginPath();
      ctx.arc(ex, 12.2, 7.6, 0.08 * Math.PI, 0.92 * Math.PI);
      ctx.stroke();
      ctx.fillStyle = 'rgba(236, 253, 245, 0.16)';
      ctx.beginPath();
      ctx.arc(ex, 12.0, 7.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(-6.2, 12.4);
    ctx.quadraticCurveTo(0, 10.8, 6.2, 12.4);
    ctx.stroke();
  } else if (builtIn === 'visual_director') {
    // 斜戴深灰绒面画家贝雷帽
    ctx.save();
    ctx.translate(7.5, -30.5);
    ctx.rotate(0.24);
    ctx.fillStyle = '#3B334A';
    ctx.strokeStyle = '#1E1B2E';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.ellipse(0, 0, 21.5, 8.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#A855F7';
    ctx.fillRect(-15.5, 4.2, 31, 2.6);
    ctx.beginPath();
    ctx.moveTo(0, -8.6);
    ctx.lineTo(1.5, -12.2);
    ctx.strokeStyle = '#1E1B2E';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    drawTinyStar(ctx, 8.5, -1.2, 2.2, '#FDE047');
    ctx.restore();
  } else if (builtIn === 'product_manager') {
    // 右耳外侧配戴发光科技感耳麦与指向麦克风杆
    ctx.strokeStyle = '#1E3A8A';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(28.8, 3.5);
    ctx.quadraticCurveTo(25.5, 19.5, 11.5, 22.8);
    ctx.stroke();

    ctx.fillStyle = '#2563EB';
    ctx.strokeStyle = '#EFF6FF';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.ellipse(29.2, 3.2, 3.8, 5.8, 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#60A5FA';
    ctx.beginPath();
    ctx.arc(10.8, 22.8, 2.1 * pulse, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // 通用逻辑编辑师 / 自定义角色：头顶展开双环交错星轨光环皇冠
    ctx.save();
    ctx.translate(0, -40.5);
    for (const [tilt, col] of [
      [-0.22, accentHex],
      [0.22, '#FDE047'],
    ] as const) {
      ctx.save();
      ctx.rotate(tilt);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.ellipse(0, 0, 19.5, 4.8, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    drawTinyStar(ctx, 0, -4.8, 2.2 * pulse, '#FEF08A');
    ctx.restore();
  }
  ctx.restore();

  // 2. Floating domain prop card beside Sena
  const basePropY = (perched ? 124 : 112) + bob;
  if (builtIn === 'software_architect') {
    // 右侧悬浮 macOS 视窗风格半透明 `{ }` 程式码卡
    const cx = 142;
    const cy = basePropY - 6;
    roundRectPath(ctx, cx, cy, 32, 24, 5);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.88)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    const dots = ['#FB7185', '#FBBF24', '#34D399'];
    dots.forEach((c, idx) => {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(cx + 5 + idx * 4.2, cy + 4.6, 1.3, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.fillStyle = '#7DD3FC';
    ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('{ }', cx + 8, cy + 17.5);
  } else if (builtIn === 'official_document') {
    // 右侧悬浮红头公文笺与朱砂方印
    const dx = 144;
    const dy = basePropY - 6;
    roundRectPath(ctx, dx, dy, 25, 29, 3.2);
    ctx.fillStyle = 'rgba(255, 253, 248, 0.96)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.78)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    drawTinyStar(ctx, dx + 12.5, dy + 4.8, 1.65, '#DC2626');
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(dx + 3.5, dy + 8.4);
    ctx.lineTo(dx + 21.5, dy + 8.4);
    ctx.stroke();

    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 0.95;
    for (let r = 0; r < 3; r++) {
      ctx.beginPath();
      ctx.moveTo(dx + 4.0, dy + 12.6 + r * 4.2);
      ctx.lineTo(dx + (r === 2 ? 13.5 : 20.5), dy + 12.6 + r * 4.2);
      ctx.stroke();
    }

    roundRectPath(ctx, dx + 15.2, dy + 18.8, 6.8, 6.8, 1.2);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.18)';
    ctx.fill();
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = '#DC2626';
    ctx.fillRect(dx + 17.4, dy + 21.0, 2.4, 2.4);
  } else if (builtIn === 'copywriting_strategist') {
    // 左侧悬浮发光黄金羽毛笔与金色书写星轨
    const qx = 26;
    const qy = basePropY + 4;
    ctx.save();
    ctx.translate(qx, qy);
    ctx.rotate(-0.48 + Math.sin(nowMs * 0.005) * 0.08);
    ctx.fillStyle = '#FDE68A';
    ctx.strokeStyle = '#B45309';
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.moveTo(0, 10);
    ctx.bezierCurveTo(-5, 2, -4, -9, 4, -14);
    ctx.bezierCurveTo(7, -7, 5, 3, 0, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, 12.5);
    ctx.lineTo(2.4, -9);
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = 'rgba(245, 158, 11, 0.78)';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([2.5, 2.5]);
    ctx.beginPath();
    ctx.moveTo(qx - 2, qy + 12);
    ctx.quadraticCurveTo(qx + 8, qy + 18, qx + 17, qy + 13);
    ctx.stroke();
    ctx.setLineDash([]);
    drawTinyStar(ctx, qx + 17, qy + 12.5, 2.0 * pulse, '#FBBF24');
  } else if (builtIn === 'image_generator') {
    // 左侧悬浮 AI 拍立得画框（含日落山峦构图与星光高光）
    const ix = 26;
    const iy = basePropY + 4;
    ctx.save();
    ctx.translate(ix, iy);
    ctx.rotate(-0.12 + Math.sin(nowMs * 0.0038) * 0.05);
    roundRectPath(ctx, -13.5, -14.5, 27.0, 29.0, 3.4);
    ctx.fillStyle = 'rgba(255, 253, 250, 0.96)';
    ctx.fill();
    ctx.strokeStyle = '#EC4899';
    ctx.lineWidth = 1.15;
    ctx.stroke();

    roundRectPath(ctx, -10.5, -11.5, 21.0, 17.5, 2.0);
    ctx.fillStyle = 'rgba(251, 207, 232, 0.72)';
    ctx.fill();

    ctx.fillStyle = '#F59E0B';
    ctx.beginPath();
    ctx.arc(4.8, -6.2, 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#BE185D';
    ctx.beginPath();
    ctx.moveTo(-10.5, 6.0);
    ctx.lineTo(-3.8, -2.5);
    ctx.lineTo(2.4, 6.0);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#9D174D';
    ctx.beginPath();
    ctx.moveTo(-1.5, 6.0);
    ctx.lineTo(4.6, -0.5);
    ctx.lineTo(10.5, 6.0);
    ctx.closePath();
    ctx.fill();

    drawTinyStar(ctx, 11.5, -12.8, 2.0 * pulse, '#FDE047');
    ctx.restore();
  } else if (builtIn === 'video_generator') {
    // 右侧悬浮动态开合导演场记板（Clapperboard）与青光播放徽标
    const vx = 143;
    const vy = basePropY + 4;
    const clapAngle = -0.14 - Math.abs(Math.sin(nowMs * 0.0042)) * 0.22;

    ctx.save();
    ctx.translate(vx, vy);
    roundRectPath(ctx, 0, -2, 29, 19, 3.2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fill();
    ctx.strokeStyle = '#06B6D4';
    ctx.lineWidth = 1.15;
    ctx.stroke();

    ctx.fillStyle = '#22D3EE';
    ctx.beginPath();
    ctx.moveTo(11.5, 3.6);
    ctx.lineTo(19.2, 7.6);
    ctx.lineTo(11.5, 11.6);
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.translate(1.2, -2.0);
    ctx.rotate(clapAngle);
    roundRectPath(ctx, -1.2, -5.4, 29.0, 5.2, 1.8);
    ctx.fillStyle = '#0F172A';
    ctx.fill();
    ctx.strokeStyle = '#67E8F9';
    ctx.lineWidth = 1.0;
    ctx.stroke();

    ctx.fillStyle = '#67E8F9';
    for (let s = 0; s < 3; s++) {
      const sx = 4.5 + s * 8.2;
      ctx.beginPath();
      ctx.moveTo(sx, -5.0);
      ctx.lineTo(sx + 3.6, -5.0);
      ctx.lineTo(sx + 1.6, -0.5);
      ctx.lineTo(sx - 2.0, -0.5);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    ctx.restore();
  } else if (builtIn === 'research_analyst') {
    // 右侧迷你夹纸纪录板 + 高光黄铜放大镜
    const bx = 144;
    const by = basePropY - 5;
    roundRectPath(ctx, bx, by, 24, 27, 3.5);
    ctx.fillStyle = 'rgba(255, 253, 246, 0.94)';
    ctx.fill();
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.fillStyle = '#059669';
    roundRectPath(ctx, bx + 6.5, by - 2, 11, 4, 1.5);
    ctx.fill();

    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.0;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(bx + 4.5, by + 8 + i * 5);
      ctx.lineTo(bx + 18.5, by + 8 + i * 5);
      ctx.stroke();
    }

    // 黄铜放大镜
    const lx = bx + 4;
    const ly = by + 20;
    ctx.fillStyle = 'rgba(167, 243, 208, 0.48)';
    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(lx, ly, 5.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(lx - 3.8, ly + 4.0);
    ctx.lineTo(lx - 8.2, ly + 8.4);
    ctx.stroke();
  } else if (builtIn === 'visual_director') {
    // 身周环绕紫、粉、琥珀三色五角/四角星尘调色盘粒子
    const orbitColors = ['#A855F7', '#F472B6', '#F59E0B'];
    for (let i = 0; i < 3; i++) {
      const ang = nowMs * 0.0022 + (i * Math.PI * 2) / 3;
      const ox = 94 + Math.cos(ang) * 58;
      const oy = (perched ? 122 : 108) + Math.sin(ang) * 18;
      drawTinyStar(ctx, ox, oy, 2.5 + 0.5 * Math.sin(nowMs * 0.007 + i), orbitColors[i]);
    }
  } else if (builtIn === 'product_manager') {
    // 右侧悬浮三列式半透明 `☑` 结构化任务勾选卡
    const cx = 143;
    const cy = basePropY - 6;
    roundRectPath(ctx, cx, cy, 30, 26, 4.5);
    ctx.fillStyle = 'rgba(239, 246, 255, 0.94)';
    ctx.fill();
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 1.15;
    ctx.stroke();

    for (let r = 0; r < 3; r++) {
      const ry = cy + 5.8 + r * 6.8;
      ctx.fillStyle = '#2563EB';
      ctx.fillRect(cx + 4.2, ry - 1.8, 3.6, 3.6);
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx + 10.5, ry);
      ctx.lineTo(cx + 25.2 - r * 2.5, ry);
      ctx.stroke();
    }
  } else {
    // 左侧悬浮等轴测 3D 半透明发光几何魔方
    const cx = 27;
    const cy = basePropY + 3;
    const s = 9.2;
    const dy = s * 0.56;
    const dx = s * 0.88;
    const [r, g, b] = hexToRgbTuple(accentHex);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.sin(nowMs * 0.0025) * 0.14);
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 1.1;

    // Top diamond
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.34)`;
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.lineTo(dx, -dy);
    ctx.lineTo(0, 0);
    ctx.lineTo(-dx, -dy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Left face
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.22)`;
    ctx.beginPath();
    ctx.moveTo(-dx, -dy);
    ctx.lineTo(0, 0);
    ctx.lineTo(0, s);
    ctx.lineTo(-dx, dy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Right face
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.46)`;
    ctx.beginPath();
    ctx.moveTo(dx, -dy);
    ctx.lineTo(dx, dy);
    ctx.lineTo(0, s);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fill();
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
  if (params.motionState === 'sleepy' || params.motionState === 'dizzy') {
    return true;
  }
  const c = params.clipName;
  return c === 'sleepy_start' || c === 'sleepy_loop' || c === 'dizzy_single';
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
    const dormantRot = dormantModulation ? dormantModulation.rotOffsetDeg : 0;
    const twinkle = dormantModulation ? dormantModulation.twinkleIntensity : 0;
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
      y: this.baseY + sceneDy + envDy,
      scaleX: sceneScaleX * envScaleX * dormantScale,
      scaleY: sceneScaleY * envScaleY * dormantScale,
      rotDeg: sceneRot + envRot + dormantRot + this.vx * 0.08,
      alpha,
      strokeHex,
      glowRgba,
      flashRingProgress,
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

  // 入场星核闪环
  if (sample.flashRingProgress >= 0 && sample.flashRingProgress <= 1) {
    const p = sample.flashRingProgress;
    const ringAlpha = Math.sin(p * Math.PI) * 0.72;
    const ringR = 3.5 + p * 12.5;
    ctx.save();
    ctx.strokeStyle = `rgba(186, 230, 253, ${ringAlpha.toFixed(3)})`;
    ctx.lineWidth = 1.25 * (1 - p * 0.55);
    ctx.beginPath();
    ctx.arc(sample.x, sample.y, ringR, 0, Math.PI * 2);
    ctx.stroke();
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
