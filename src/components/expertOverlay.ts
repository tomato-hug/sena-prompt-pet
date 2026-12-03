import rig from './senaFaceRig.json' with { type: 'json' };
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

/**
 * Layer `10_FoxEars_StarCursor` delivery completion morph (`summon_done`):
 * Transforms the overhead cursor star into a glowing emerald `✓` badge upon prompt delivery/copy.
 */
export function drawDeliveryCheckmarkBadge(
  ctx: CanvasRenderingContext2D,
  remainRatio: number,
  isPerched: boolean,
  headY?: number
): void {
  const remain = Math.max(0, Math.min(1, remainRatio));
  if (remain <= 0.02) return;

  const starCy = isPerched
    ? Math.max(46, (headY ?? 140) - 83)
    : 19;
  const cx = 94;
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
