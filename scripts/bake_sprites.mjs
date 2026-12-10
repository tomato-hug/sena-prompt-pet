import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveSkinId, resolveSkinLook, SKIN_IDS } from './skin_looks.mjs';
import {
  BASE_DESIGNS,
  BASE_DESIGN_META,
  drawGroundBase,
  drawTableBase,
  resolveSkinBaseDesign,
} from './base_designs.mjs';
import {
  buildCompactChibiArmSpec,
  buildViralDanceRigV3,
  drawHairAccessoryV2,
  drawSkinDancePropV2,
  drawSkinDrinkVesselV2,
  drawSkinIdleBookV2,
  drawSkinMagicStaffV2,
  drawSkinRimInstrumentV2,
  drawSkinShoulderFairySleevesV2,
  drawSleekGroundStageV2,
  drawStandingLowerBodyV2,
  drawUpperOutfitBodiceAndWaistV2,
} from './skin_props_and_outfits_v2.mjs';
import {
  createCircadianRestRigBuilders,
  drawAfternoonTeaSaucerTreat,
  drawBedtimePlushPillowAndMat,
  drawBedtimeTuckedQuilt,
  drawEveningDinnerProp,
  drawFloatingWishStarProp,
  drawMorningBreakfastProp,
  drawOpenStudyBookProp,
  drawStarLunchBentoProp,
} from './circadian_rest_rigs.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const skinArg = process.argv.find((arg) => arg.startsWith('--skin='));
const activeSkin = resolveSkinId(skinArg?.slice('--skin='.length));
const look = resolveSkinLook(activeSkin);
const baseDesignArg = process.argv.find((arg) => arg.startsWith('--base-design='));
const BASE_DESIGN = baseDesignArg?.slice('--base-design='.length) ?? 'auto';
if (!BASE_DESIGNS.includes(BASE_DESIGN)) {
  throw new Error(`Unknown base design: ${BASE_DESIGN}`);
}
const basePreviewArg = process.argv.find(
  (arg) => arg === '--base-preview' || arg.startsWith('--base-preview=')
);
const BASE_PREVIEW = basePreviewArg
  ? basePreviewArg.includes('=')
    ? basePreviewArg.split('=')[1]
    : 'all'
  : null;
const skipFaces = process.argv.includes('--faces=skip');
const facesOnly = process.argv.includes('--faces=only');
const onlyPeeking = process.argv.includes('--peeking-only');
const onlyExpressions = process.argv.includes('--expressions-only');
const outfitPreview = process.argv.includes('--outfit-preview');
const previewV2Arg = process.argv.find((arg) => arg.startsWith('--preview-v2='));
const previewV2Out = previewV2Arg ? previewV2Arg.slice('--preview-v2='.length) : null;
const clipArg = process.argv.find((arg) => arg.startsWith('--clip='));
const onlyClips = new Set(
  clipArg?.slice('--clip='.length).split(',').map((name) => name.trim()).filter(Boolean) ?? []
);
const SPRITES_ROOT = path.join(ROOT, 'public', 'sprites');
const OUT_DIR = activeSkin === 'classic'
  ? SPRITES_ROOT
  : path.join(SPRITES_ROOT, 'skins', activeSkin);
fs.mkdirSync(OUT_DIR, { recursive: true });
if (!SKIN_IDS.includes(activeSkin)) throw new Error(`Unknown skin: ${activeSkin}`);

if (!fs.existsSync('/tmp/cg_baker')) {
  execFileSync('/usr/bin/clang', [
    '-O2',
    '-fobjc-arc',
    '-framework',
    '-Foundation'.replace('-', ''),
    '-framework',
    'CoreGraphics',
    '-framework',
    'ImageIO',
    path.join(ROOT, 'scripts', 'cg_baker.m'),
    '-o',
    '/tmp/cg_baker',
  ]);
}

// @2x Retina 物理帧尺寸 360x440 (逻辑 180x220)，经 2x 超采样抗锯齿
const FW = 360;
const FH = 440;
const S = 2.0;

// 翻墙扒边（Wall-Peeking）对齐线：逻辑 Y = 178 精确对齐外部输入框/对话框上边框！
const PEEK_RIM_Y = 178;

const C = {
  lineOuter: [58, 46, 68, 1],
  lineSkin: [118, 72, 80, 1],
  lineHair: [94, 78, 88, 1],
  lineHairFine: [156, 138, 128, 0.52],
  lineCloth: [76, 68, 90, 0.88],
  lineCushion: [92, 84, 118, 0.85],

  skinTop: [255, 245, 238, 1],
  skinBot: [255, 230, 218, 1],
  skinMulShade: [228, 190, 198, 0.48],
  skinSSS: [255, 138, 122, 0.38],
  skinNeckShade: [232, 188, 180, 1],

  hairTop: [252, 244, 228, 1],
  hairBase: [255, 252, 244, 1],
  hairMulShade: [218, 204, 214, 0.44],
  hairCyanSoft: [176, 245, 253, 1],
  hairCyanBright: [102, 228, 248, 1],
  earOuter: [255, 253, 249, 1],
  earPinkDeep: [246, 112, 136, 1],
  earPinkMid: [254, 172, 186, 1],
  earPinkLight: [255, 236, 240, 1],

  sclera: [255, 254, 253, 1],
  scleraShade: [208, 216, 238, 0.68],
  irisTop: [34, 25, 54, 1],
  irisMid: [92, 76, 124, 1],
  irisBot: [124, 108, 168, 1],
  irisCyan: [126, 228, 255, 1],
  pupil: [22, 16, 38, 1],
  lashDark: [42, 30, 52, 1],

  capeLight: [255, 253, 249, 1],
  capeMid: [248, 243, 232, 1],
  capeMulShade: [214, 204, 218, 0.44],
  navyTop: [42, 50, 78, 1],
  navyBot: [26, 32, 52, 1],
  sailorStripe: [246, 242, 234, 1],
  bowGoldLight: [255, 240, 164, 1],
  bowGold: [246, 198, 88, 1],
  bowDark: [208, 118, 18, 1],
  skirtLight: [234, 224, 204, 1],
  skirtHem: [248, 244, 234, 1],

  cushionTop: [236, 232, 252, 1],
  cushionMid: [206, 198, 238, 1],
  cushionBot: [172, 164, 214, 1],
  cushionTrim: [248, 216, 142, 1],

  tailGold: [253, 226, 140, 1],
  tailGoldWarm: [248, 196, 98, 1],
  tailCyan: [106, 226, 246, 1],
  tailCyanTip: [226, 253, 255, 1],

  mouthBack: [212, 84, 108, 1],
  tongue: [254, 164, 182, 1],
  white: [255, 255, 255, 1],
};

const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeInOutCubic = (t) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

function scaleOps(ops, ox = 0, oy = 0) {
  return ops.map((o) => {
    const r = { op: o.op };
    if ('x' in o) r.x = (o.x + ox) * S;
    if ('y' in o) r.y = (o.y + oy) * S;
    if ('cx' in o) r.cx = (o.cx + ox) * S;
    if ('cy' in o) r.cy = (o.cy + oy) * S;
    if ('c1x' in o) r.c1x = (o.c1x + ox) * S;
    if ('c1y' in o) r.c1y = (o.c1y + oy) * S;
    if ('c2x' in o) r.c2x = (o.c2x + ox) * S;
    if ('c2y' in o) r.c2y = (o.c2y + oy) * S;
    if ('rx' in o) r.rx = o.rx * S;
    if ('ry' in o) r.ry = o.ry * S;
    if ('w' in o) r.w = o.w * S;
    if ('h' in o) r.h = o.h * S;
    if ('r' in o) r.r = o.r * S;
    if ('rot' in o) r.rot = o.rot;
    return r;
  });
}

class Painter {
  constructor(ox = 0, oy = 0) {
    this.ox = ox;
    this.oy = oy;
    this.cmds = [];
  }
  save() {
    this.cmds.push({ cmd: 'save' });
  }
  restore() {
    this.cmds.push({ cmd: 'restore' });
  }
  clip(ops) {
    this.cmds.push({ cmd: 'clip', path: scaleOps(ops, this.ox, this.oy) });
  }
  translateRotate(cx, cy, rotDeg = 0, sx = 1, sy = 1) {
    this.cmds.push({
      cmd: 'transform',
      tx: (cx + this.ox) * S,
      ty: (cy + this.oy) * S,
    });
    if (rotDeg) {
      this.cmds.push({ cmd: 'transform', rot: (rotDeg * Math.PI) / 180 });
    }
    if (sx !== 1 || sy !== 1) {
      this.cmds.push({ cmd: 'transform', sx, sy });
    }
    this.cmds.push({
      cmd: 'transform',
      tx: -(cx + this.ox) * S,
      ty: -(cy + this.oy) * S,
    });
  }
  draw(ops, opts = {}) {
    const cmd = { cmd: 'draw', path: scaleOps(ops, this.ox, this.oy) };
    if (opts.blend) cmd.blend = opts.blend;
    if (opts.fill) cmd.fill = opts.fill;
    if (opts.stroke) {
      cmd.stroke = opts.stroke;
      cmd.lw = (opts.lw ?? 1.5) * S;
      if (opts.dash) cmd.dash = opts.dash.map((d) => d * S);
    }
    if (opts.glow) {
      cmd.glow = {
        c: opts.glow.c,
        r: opts.glow.r * S,
        dx: opts.glow.dx ?? 0,
        dy: opts.glow.dy ?? 0,
      };
    }
    if (opts.grad) {
      const g = { ...opts.grad };
      if ('x1' in g) {
        g.x1 = (g.x1 + this.ox) * S;
        g.y1 = (g.y1 + this.oy) * S;
        g.x2 = (g.x2 + this.ox) * S;
        g.y2 = (g.y2 + this.oy) * S;
      }
      if ('cx' in g) {
        g.cx = (g.cx + this.ox) * S;
        g.cy = (g.cy + this.oy) * S;
        g.r = g.r * S;
        if ('r0' in g) g.r0 = g.r0 * S;
      }
      cmd.grad = g;
    }
    this.cmds.push(cmd);
  }
  drawSeamlessOutline(parts, strokeColor = C.lineOuter, outerLw = 2.8) {
    for (const part of parts) {
      this.draw(part.ops, { stroke: strokeColor, lw: outerLw });
    }
    for (const part of parts) {
      if (part.grad) this.draw(part.ops, { grad: part.grad });
      else if (part.fill) this.draw(part.ops, { fill: part.fill });
      if (part.onClip) {
        this.save();
        this.clip(part.ops);
        part.onClip(this);
        this.restore();
      }
    }
  }
}

// ============================================================================
// 基础绘制组件（星月软垫、全息迷你键盘、迷你星月速记本、星芒短笔、狐尾、裙装、头部）
// ============================================================================
function drawCozyStarCushion(p, cx, cy, pressY = 0, visScale = 1.0, design = BASE_DESIGN) {
  if (design !== 'current') {
    drawGroundBase(p, design, cx, cy, pressY, visScale);
    return;
  }
  if (visScale <= 0.04) return;
  p.save();
  if (visScale < 0.999) {
    p.translateRotate(cx, cy, 0, visScale, visScale);
  }

  p.draw([{ op: 'OVAL', cx, cy: cy + 13, rx: 56, ry: 10.5 }], {
    fill: [28, 34, 54, 0.13 * visScale],
  });
  p.draw([{ op: 'OVAL', cx, cy: cy + 12.5, rx: 40, ry: 6.8 }], {
    fill: [28, 34, 54, 0.14 * visScale],
  });

  const rx = 50 + pressY * 0.45;
  const ry = 14.5 - pressY * 0.25;
  const cushOps = [
    { op: 'M', x: cx - rx, y: cy },
    { op: 'C', c1x: cx - rx, c1y: cy - ry * 1.05, c2x: cx + rx, c2y: cy - ry * 1.05, x: cx + rx, y: cy },
    { op: 'C', c1x: cx + rx + 1.5, c1y: cy + ry * 1.15, c2x: cx - rx - 1.5, c2y: cy + ry * 1.15, x: cx - rx, y: cy },
    { op: 'Z' },
  ];

  p.draw(cushOps, {
    grad: {
      type: 'linear',
      x1: cx,
      y1: cy - ry,
      x2: cx,
      y2: cy + ry,
      stops: [
        { p: 0.0, c: C.cushionTop },
        { p: 0.58, c: C.cushionMid },
        { p: 1.0, c: C.cushionBot },
      ],
    },
  });

  p.save();
  p.clip(cushOps);
  p.draw([{ op: 'OVAL', cx, cy: cy - 2 + pressY * 0.4, rx: 32, ry: 7.5 }], {
    blend: 'multiply',
    fill: [168, 156, 204, 0.52],
  });
  p.draw(
    [
      { op: 'M', x: cx - rx + 2, y: cy + 2.2 },
      { op: 'Q', cx, cy: cy + ry - 1.2, x: cx + rx - 2, y: cy + 2.2 },
    ],
    { stroke: C.cushionTrim, lw: 1.25 }
  );
  p.restore();
  p.draw(cushOps, { stroke: C.lineCushion, lw: 1.4 });

  for (const sgn of [-1, 1]) {
    p.draw([{ op: 'OVAL', cx: cx + sgn * (rx - 1.5), cy: cy + 2.5, rx: 3.1, ry: 2.6 }], {
      fill: C.bowGoldLight,
      stroke: C.bowDark,
      lw: 0.95,
    });
  }
  p.restore();
}

function drawHoloMiniKeyboard(p, cx, cy, scaleOpen = 1.0, hitSide = 0) {
  if (scaleOpen <= 0.03) return;
  p.save();
  p.translateRotate(cx, cy, 0, scaleOpen, scaleOpen);

  const topW = 54;
  const botW = 68;
  const h = 15.5;
  const ty = cy - h * 0.5;
  const by = cy + h * 0.5;

  const kbOps = [
    { op: 'M', x: cx - topW * 0.5, y: ty },
    { op: 'L', x: cx + topW * 0.5, y: ty },
    { op: 'Q', cx: cx + botW * 0.52, cy: cy, x: cx + botW * 0.5, y: by },
    { op: 'L', x: cx - botW * 0.5, y: by },
    { op: 'Q', cx: cx - botW * 0.52, cy: cy, x: cx - topW * 0.5, y: ty },
    { op: 'Z' },
  ];

  p.draw(kbOps, {
    grad: {
      type: 'linear',
      x1: cx,
      y1: ty,
      x2: cx,
      y2: by,
      stops: [
        { p: 0.0, c: [228, 250, 255, 0.92] },
        { p: 1.0, c: [176, 234, 252, 0.88] },
      ],
    },
    stroke: [56, 189, 248, 0.92],
    lw: 1.35,
    glow: { c: [56, 189, 248, 0.48], r: 5.5 },
  });

  for (let row = 0; row < 2; row++) {
    const ry = ty + 3.2 + row * 4.8;
    const rw = lerp(topW - 8, botW - 10, (row + 0.4) / 2);
    const cols = 6;
    const cellW = rw / cols;
    for (let col = 0; col < cols; col++) {
      const kx = cx - rw * 0.5 + col * cellW + 1.0;
      const isLeftKey = col < 3;
      const isLit = (hitSide < 0 && isLeftKey && col >= 1) || (hitSide > 0 && !isLeftKey && col <= 4);
      p.draw([{ op: 'RRECT', x: kx, y: ry, w: cellW - 2.0, h: 3.3, r: 1.0 }], {
        fill: isLit ? [254, 240, 138, 0.98] : [255, 255, 255, 0.84],
        stroke: isLit ? [245, 158, 11, 0.9] : [125, 211, 252, 0.72],
        lw: 0.65,
      });
    }
  }

  if (hitSide !== 0) {
    const rxHit = cx + hitSide * 13.5;
    const ryHit = cy - 1.5;
    p.draw([{ op: 'OVAL', cx: rxHit, cy: ryHit, rx: 11.5, ry: 5.0 }], {
      stroke: [253, 224, 71, 0.95],
      lw: 1.3,
      glow: { c: [250, 204, 21, 0.8], r: 4 },
    });
    drawFourStarGem(p, rxHit + hitSide * 4, ryHit - 8.5, 0.58, [250, 204, 21, 1], 15);
  }

  p.restore();
}

/**
 * 方案 B 专属道具：摊开在窗沿 (Y = 178) 上的「迷你星月速记本」
 * 位于 y = 172.3..182.8，既不遮挡圆脸与嘴巴 (y <= 171.5)，又不会随上身点头手势 (y < 170) 晃动！
 */
function drawMiniStarNotebook(p, cx, cy, openScale = 1.0, noteProgress = 0.5, sparkAlpha = 0) {
  if (openScale <= 0.04) return;
  p.save();
  p.translateRotate(cx, cy, -1.8, openScale, openScale);

  // 1) 窗沿接触软阴影
  p.draw([{ op: 'OVAL', cx, cy: cy + 4.8, rx: 19.2, ry: 3.3 }], {
    fill: [18, 24, 42, 0.24],
  });

  // 2) 星月深蓝硬壳封底与鎏金护角
  const topW = 30.5;
  const botW = 35.8;
  const ty = cy - 4.4;
  const by = cy + 4.6;
  const coverOps = [
    { op: 'M', x: cx - topW * 0.5, y: ty },
    { op: 'L', x: cx + topW * 0.5, y: ty },
    { op: 'Q', cx: cx + botW * 0.52, cy, x: cx + botW * 0.5, y: by },
    { op: 'Q', cx, cy: by + 1.0, x: cx - botW * 0.5, y: by },
    { op: 'Q', cx: cx - botW * 0.52, cy, x: cx - topW * 0.5, y: ty },
    { op: 'Z' },
  ];
  p.draw(coverOps, {
    grad: {
      type: 'linear',
      x1: cx,
      y1: ty,
      x2: cx,
      y2: by + 1,
      stops: [
        { p: 0.0, c: [52, 66, 108, 1] },
        { p: 1.0, c: [28, 36, 64, 1] },
      ],
    },
    stroke: C.lineOuter,
    lw: 1.24,
  });

  // 左右底角鎏金书角装饰
  for (const sgn of [-1, 1]) {
    const gx = cx + sgn * (botW * 0.5 - 0.6);
    p.draw(
      [
        { op: 'M', x: gx, y: by - 2.3 },
        { op: 'L', x: gx - sgn * 3.2, y: by + 0.1 },
        { op: 'L', x: gx, y: by + 0.1 },
        { op: 'Z' },
      ],
      { fill: C.bowGoldLight }
    );
  }

  // 3) 垂过边框前侧的小巧鎏金星芒书签带
  p.draw(
    [
      { op: 'M', x: cx - 1.5, y: by - 0.8 },
      { op: 'L', x: cx + 1.4, y: by - 0.8 },
      { op: 'L', x: cx + 2.1, y: by + 4.4 },
      { op: 'L', x: cx + 0.2, y: by + 3.1 },
      { op: 'L', x: cx - 1.8, y: by + 4.4 },
      { op: 'Z' },
    ],
    {
      fill: C.bowGold,
      stroke: C.lineOuter,
      lw: 0.9,
    }
  );

  // 4) 翻开的双页暖米白纸张与书口页厚
  const pTopW = 27.6;
  const pBotW = 32.4;
  const pty = cy - 4.9;
  const pby = cy + 3.2;

  // 纸页厚度白边
  p.draw(
    [
      { op: 'M', x: cx - pBotW * 0.5, y: pby },
      { op: 'Q', cx, cy: pby + 1.2, x: cx + pBotW * 0.5, y: pby },
      { op: 'L', x: cx + pBotW * 0.5, y: pby + 1.3 },
      { op: 'Q', cx, cy: pby + 2.3, x: cx - pBotW * 0.5, y: pby + 1.3 },
      { op: 'Z' },
    ],
    { fill: [226, 218, 204, 1], stroke: [138, 126, 146, 0.72], lw: 0.7 }
  );

  const pagesOps = [
    { op: 'M', x: cx - pTopW * 0.5, y: pty + 0.4 },
    { op: 'Q', cx: cx - pTopW * 0.25, cy: pty - 1.0, x: cx, y: pty + 0.5 },
    { op: 'Q', cx: cx + pTopW * 0.25, cy: pty - 1.0, x: cx + pTopW * 0.5, y: pty + 0.4 },
    { op: 'L', x: cx + pBotW * 0.5, y: pby },
    { op: 'Q', cx: cx + pBotW * 0.25, cy: pby - 0.8, x: cx, y: pby + 0.4 },
    { op: 'Q', cx: cx - pBotW * 0.25, cy: pby - 0.8, x: cx - pBotW * 0.5, y: pby },
    { op: 'Z' },
  ];
  p.draw(pagesOps, {
    grad: {
      type: 'linear',
      x1: cx - 15,
      y1: pty,
      x2: cx + 15,
      y2: pby,
      stops: [
        { p: 0.0, c: [255, 253, 247, 1] },
        { p: 0.5, c: [246, 240, 228, 1] },
        { p: 1.0, c: [255, 252, 245, 1] },
      ],
    },
    stroke: [122, 108, 132, 0.88],
    lw: 0.95,
  });

  // 中缝折痕阴影
  p.draw(
    [
      { op: 'M', x: cx, y: pty + 0.5 },
      { op: 'L', x: cx, y: pby + 0.3 },
    ],
    { stroke: [168, 156, 178, 0.75], lw: 0.9 }
  );

  // 5) 左页小星徽与整洁笔记横线 + 右页随沙沙速记动态延伸的墨迹线条！
  p.draw([{ op: 'OVAL', cx: cx - 10.6, cy: pty + 2.3, rx: 1.25, ry: 1.1 }], {
    fill: [246, 198, 88, 0.95],
  });
  p.draw(
    [
      { op: 'M', x: cx - 8.2, y: pty + 2.3 },
      { op: 'L', x: cx - 2.4, y: pty + 2.3 },
      { op: 'M', x: cx - 12.2, y: pty + 4.4 },
      { op: 'L', x: cx - 2.6, y: pty + 4.4 },
      { op: 'M', x: cx - 12.6, y: pty + 6.4 },
      { op: 'L', x: cx - 4.8, y: pty + 6.4 },
    ],
    { stroke: [112, 132, 178, 0.68], lw: 0.78 }
  );

  // 右页动态手写速记线（3 行波浪速记，随 noteProgress 推进）
  const line1End = cx + 2.2 + 9.2 * Math.min(1, noteProgress * 1.45);
  const line2Len = Math.max(0, Math.min(1, (noteProgress - 0.22) * 1.45));
  const line3Len = Math.max(0, Math.min(1, (noteProgress - 0.52) * 1.7));
  const noteOps = [
    { op: 'M', x: cx + 2.2, y: pty + 2.3 },
    { op: 'Q', cx: (cx + 2.2 + line1End) * 0.5, cy: pty + 1.85, x: line1End, y: pty + 2.35 },
  ];
  if (line2Len > 0.05) {
    const l2End = cx + 2.2 + 9.6 * line2Len;
    noteOps.push(
      { op: 'M', x: cx + 2.2, y: pty + 4.4 },
      { op: 'Q', cx: (cx + 2.2 + l2End) * 0.5, cy: pty + 4.85, x: l2End, y: pty + 4.35 }
    );
  }
  if (line3Len > 0.05) {
    const l3End = cx + 2.2 + 7.4 * line3Len;
    noteOps.push(
      { op: 'M', x: cx + 2.2, y: pty + 6.4 },
      { op: 'L', x: l3End, y: pty + 6.4 }
    );
  }
  p.draw(noteOps, { stroke: [78, 108, 168, 0.82], lw: 0.85 });

  if (sparkAlpha > 0.05) {
    drawFourStarGem(
      p,
      cx + 9.5,
      pty + 0.2,
      0.36 * sparkAlpha,
      [250, 204, 72, 1],
      18
    );
  }

  p.restore();
}

function drawCheerStarWand(p, hx, hy, tiltDeg, scale = 1.0, rgb = [250, 204, 72, 1]) {
  if (scale <= 0.04) return;
  p.save();
  p.translateRotate(hx, hy, tiltDeg, scale, scale);
  p.draw([{ op: 'RRECT', x: hx - 2.0, y: hy - 18, w: 4.0, h: 20, r: 1.8 }], {
    fill: C.white,
    stroke: C.lineOuter,
    lw: 1.1,
  });
  p.draw([{ op: 'RRECT', x: hx - 2.4, y: hy - 6, w: 4.8, h: 3.2, r: 1.2 }], {
    fill: C.navyTop,
  });
  drawFourStarGem(p, hx, hy - 21, 0.92, rgb, 0);
  p.restore();
}

function drawArcaneMagicWand(p, hx, hy, tiltDeg = 18, scale = 1.0, pulse = 0.5) {
  if (scale <= 0.04) return;
  p.save();
  p.translateRotate(hx, hy, tiltDeg, scale, scale);
  p.draw([{ op: 'RRECT', x: hx - 1.75, y: hy - 20.5, w: 3.5, h: 25.0, r: 1.6 }], {
    grad: {
      type: 'linear',
      x1: hx - 2,
      y1: hy - 20,
      x2: hx + 2,
      y2: hy + 4.5,
      stops: [
        { p: 0.0, c: [255, 248, 220, 1] },
        { p: 0.55, c: [246, 204, 112, 1] },
        { p: 1.0, c: [188, 128, 56, 1] },
      ],
    },
    stroke: C.lineOuter,
    lw: 1.05,
  });
  for (const sgn of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: hx, y: hy - 11.5 },
        { op: 'C', c1x: hx + sgn * 5.2, c1y: hy - 15.0, c2x: hx + sgn * 6.8, c2y: hy - 8.6, x: hx, y: hy - 9.8 },
        { op: 'Z' },
      ],
      { fill: [252, 138, 172, 0.96], stroke: C.lineOuter, lw: 0.82 }
    );
  }
  p.draw(
    [
      { op: 'M', x: hx - 5.8, y: hy - 19.5 },
      { op: 'C', c1x: hx - 6.8, c1y: hy - 27.2, c2x: hx + 6.8, c2y: hy - 27.2, x: hx + 5.8, y: hy - 19.5 },
      { op: 'C', c1x: hx + 3.6, c1y: hy - 23.6, c2x: hx - 3.6, c2y: hy - 23.6, x: hx - 5.8, y: hy - 19.5 },
      { op: 'Z' },
    ],
    { fill: C.bowGoldLight, stroke: C.bowDark, lw: 0.85 }
  );
  const starScale = 0.86 + pulse * 0.22;
  drawFourStarGem(p, hx, hy - 23.2, starScale, [112, 232, 255, 1], pulse * 36);
  drawFourStarGem(p, hx + 7.2, hy - 26.8, 0.28 + pulse * 0.12, [253, 224, 98, 1], -18);
  drawFourStarGem(p, hx - 6.8, hy - 17.8, 0.22 + (1 - pulse) * 0.12, [252, 165, 212, 1], 22);
  p.restore();
}

function drawPlushFoxTail(p, ax, ay, rootDeg = 0, midShift = 0, tipShift = 0, frontHug = false, breathe = 0, skinLook = look) {
  const pal = skinLook?.palette ?? {};
  const tailGold = pal.tailMidLight ?? C.tailGold;
  const tailGoldWarm = pal.tailMidWarm ?? C.tailGoldWarm;
  const tailTipMain = pal.tailTipMain ?? C.tailCyan;
  const tailTipLight = pal.tailTipLight ?? C.tailCyanTip;
  if (frontHug) {
    const txTip = ax + 34;
    const tyTip = ay - 26 + breathe;
    const hugOps = [
      { op: 'M', x: ax - 24, y: ay - 2 },
      { op: 'C', c1x: ax - 36, c1y: ay + 6, c2x: ax - 18, c2y: ay + 14 + breathe, x: ax + 2, y: ay + 10 + breathe },
      { op: 'Q', cx: ax + 15, cy: ay + 8 + breathe, x: ax + 20, y: ay + 2 + breathe },
      { op: 'L', x: ax + 17, y: ay + 4.5 + breathe },
      { op: 'C', c1x: ax + 27, c1y: ay - 2 + breathe, c2x: ax + 33, c2y: ay - 14 + breathe, x: txTip, y: tyTip },
      { op: 'C', c1x: ax + 25, c1y: ay - 25 + breathe, c2x: ax + 14, c2y: ay - 21 + breathe, x: ax + 4, y: ay - 17 + breathe },
      { op: 'L', x: ax + 6.5, y: ay - 20 + breathe },
      { op: 'C', c1x: ax - 8, c1y: ay - 18 + breathe, c2x: ax - 22, c2y: ay - 13, x: ax - 24, y: ay - 2 },
      { op: 'Z' },
    ];
    p.draw(hugOps, {
      grad: {
        type: 'linear',
        x1: ax - 26,
        y1: ay + 2,
        x2: txTip,
        y2: tyTip,
        stops: [
          { p: 0.0, c: [246, 238, 224, 1] },
          { p: 0.45, c: C.hairBase },
          { p: 1.0, c: C.earOuter },
        ],
      },
    });
    p.save();
    p.clip(hugOps);
    p.draw(
      [
        { op: 'M', x: ax - 2, y: ay - 30 },
        { op: 'Q', cx: ax - 6, cy: ay - 10, x: ax + 2, y: ay - 4 },
        { op: 'Q', cx: ax - 5, cy: ay + 3, x: ax + 4, y: ay + 16 },
        { op: 'L', x: txTip + 8, y: ay + 16 },
        { op: 'L', x: txTip + 8, y: ay - 34 },
        { op: 'Z' },
      ],
      {
        grad: {
          type: 'linear',
          x1: ax - 2,
          y1: ay,
          x2: txTip,
          y2: tyTip,
          stops: [
            { p: 0.0, c: [255, 248, 224, 0.92] },
            { p: 0.45, c: tailGold },
            { p: 1.0, c: tailGoldWarm },
          ],
        },
      }
    );
    p.draw(
      [
        { op: 'M', x: ax + 14, y: ay - 32 },
        { op: 'Q', cx: ax + 11, cy: ay - 14, x: ax + 18, y: ay - 9 },
        { op: 'Q', cx: ax + 13, cy: ay - 2, x: ax + 20, y: ay + 12 },
        { op: 'L', x: txTip + 10, y: ay + 12 },
        { op: 'L', x: txTip + 10, y: ay - 36 },
        { op: 'Z' },
      ],
      {
        grad: {
          type: 'linear',
          x1: ax + 14,
          y1: ay - 4,
          x2: txTip,
          y2: tyTip,
          stops: [
            { p: 0.0, c: [tailTipMain[0], tailTipMain[1], tailTipMain[2], 0.88] },
            { p: 0.55, c: tailTipMain },
            { p: 1.0, c: tailTipLight },
          ],
        },
      }
    );
    p.restore();
    p.draw(hugOps, { stroke: C.lineOuter, lw: 1.48 });
    return;
  }

  p.save();
  p.translateRotate(ax, ay, rootDeg);
  const tailOps = [
    { op: 'M', x: ax + 4, y: ay - 2 },
    { op: 'C', c1x: ax - 22, c1y: ay + 8, c2x: ax - 54 + midShift, c2y: ay - 10, x: ax - 47 + midShift, y: ay - 46 },
    { op: 'C', c1x: ax - 44 + tipShift, c1y: ay - 64, c2x: ax - 35 + tipShift, c2y: ay - 75, x: ax - 29 + tipShift, y: ay - 80 },
    { op: 'C', c1x: ax - 21 + tipShift * 0.7, c1y: ay - 72, c2x: ax - 18 + midShift * 0.5, c2y: ay - 58, x: ax - 19 + midShift * 0.4, y: ay - 49 },
    { op: 'C', c1x: ax - 13, c1y: ay - 36, c2x: ax - 6, c2y: ay - 14, x: ax + 4, y: ay - 4 },
    { op: 'Z' },
  ];
  p.draw(tailOps, {
    grad: {
      type: 'linear',
      x1: ax - 34,
      y1: ay - 74,
      x2: ax - 6,
      y2: ay,
      stops: [
        { p: 0.0, c: C.earOuter },
        { p: 0.75, c: C.hairBase },
        { p: 1.0, c: [242, 234, 218, 1] },
      ],
    },
  });
  p.save();
  p.clip(tailOps);
  p.draw(
    [
      { op: 'M', x: ax - 62, y: ay - 90 },
      { op: 'L', x: ax - 2, y: ay - 90 },
      { op: 'L', x: ax - 8, y: ay - 32 },
      { op: 'Q', cx: ax - 18 + midShift * 0.3, cy: ay - 42, x: ax - 25 + midShift * 0.4, y: ay - 30 },
      { op: 'Q', cx: ax - 33 + midShift * 0.5, cy: ay - 42, x: ax - 41 + midShift * 0.7, y: ay - 31 },
      { op: 'Q', cx: ax - 48 + midShift * 0.8, cy: ay - 42, x: ax - 58 + midShift, y: ay - 32 },
      { op: 'Z' },
    ],
    {
      grad: {
        type: 'linear',
        x1: ax - 32,
        y1: ay - 66,
        x2: ax - 22,
        y2: ay - 28,
        stops: [
          { p: 0.0, c: tailGoldWarm },
          { p: 0.55, c: tailGold },
          { p: 1.0, c: [255, 248, 224, 0.9] },
        ],
      },
    }
  );
  p.draw(
    [
      { op: 'M', x: ax - 62, y: ay - 92 },
      { op: 'L', x: ax - 6, y: ay - 92 },
      { op: 'L', x: ax - 14 + midShift * 0.4, y: ay - 50 },
      { op: 'Q', cx: ax - 23 + midShift * 0.5, cy: ay - 60, x: ax - 30 + midShift * 0.6, y: ay - 49 },
      { op: 'Q', cx: ax - 38 + midShift * 0.7, cy: ay - 60, x: ax - 58 + midShift, y: ay - 50 },
      { op: 'Z' },
    ],
    {
      grad: {
        type: 'linear',
        x1: ax - 29 + tipShift,
        y1: ay - 80,
        x2: ax - 28,
        y2: ay - 46,
        stops: [
          { p: 0.0, c: tailTipLight },
          { p: 0.5, c: tailTipMain },
          { p: 1.0, c: [tailTipMain[0], tailTipMain[1], tailTipMain[2], 0.85] },
        ],
      },
    }
  );
  p.restore();
  p.draw(tailOps, { stroke: C.lineOuter, lw: 1.52 });
  p.restore();
}

function drawStarChairBackrest(p, cx, cy, scale = 1.0) {
  if (scale <= 0.04) return;
  p.save();
  if (scale < 0.999) p.translateRotate(cx, cy, 0, scale, scale);

  const w = 26.5;
  const topY = cy - 15.5;
  const botY = cy + 16.0;
  const backOps = [
    { op: 'M', x: cx - w, y: botY },
    { op: 'C', c1x: cx - w - 3.2, c1y: cy + 2, c2x: cx - w - 1.8, c2y: topY + 2, x: cx - w + 5.5, y: topY },
    { op: 'Q', cx, cy: topY - 4.2, x: cx + w - 5.5, y: topY },
    { op: 'C', c1x: cx + w + 1.8, c1y: topY + 2, c2x: cx + w + 3.2, c2y: cy + 2, x: cx + w, y: botY },
    { op: 'Z' },
  ];
  p.draw(backOps, {
    grad: {
      type: 'linear',
      x1: cx,
      y1: topY - 3,
      x2: cx,
      y2: botY,
      stops: [
        { p: 0.0, c: [58, 72, 114, 1] },
        { p: 0.65, c: [38, 48, 82, 1] },
        { p: 1.0, c: [26, 33, 58, 1] },
      ],
    },
    stroke: C.lineOuter,
    lw: 1.35,
  });
  p.save();
  p.clip(backOps);
  p.draw(
    [
      { op: 'M', x: cx - w + 3.5, y: topY + 3.4 },
      { op: 'Q', cx, cy: topY - 0.6, x: cx + w - 3.5, y: topY + 3.4 },
    ],
    { stroke: C.bowGoldLight, lw: 1.1 }
  );
  p.restore();
  for (const sgn of [-1, 1]) {
    p.draw([{ op: 'OVAL', cx: cx + sgn * (w - 3.2), cy: topY + 3.5, rx: 2.1, ry: 2.1 }], {
      fill: C.bowGoldLight,
      stroke: C.bowDark,
      lw: 0.8,
    });
  }
  p.restore();
}

/**
 * 方案 B 自然椅坐下半身（彻底告别双脚外撇跪姿！）：
 * 双膝自然朝前并拢，小腿穿白色短袜向前下方垂落，深海蓝玛丽珍圆头小皮鞋轻搭星芒脚踏杠，右脚随呼吸轻微悠闲晃动。
 */
function drawSkirtEmbroidery(p, kind, cx, topY, by, pal) {
  if (kind === 'none') return;
  if (kind === 'crane_cloud') {
    drawGuochaoCrane(p, cx - 14.2, by - 8.7, 0.94, 1);
    drawCloudScroll(p, cx + 14.5, topY + 9.3, 0.92, [239, 248, 233, 0.9]);
    drawCloudScroll(p, cx + 20.0, by - 7.0, 0.74, [239, 248, 233, 0.82]);
    drawCloudScroll(p, cx - 21.5, by - 7.4, 0.58, [222, 239, 222, 0.78]);
    p.draw(
      [
        { op: 'M', x: cx - 24.5, y: by - 4.9 },
        { op: 'Q', cx, cy: by - 2.8, x: cx + 24.5, y: by - 4.9 },
      ],
      { stroke: [222, 174, 85, 0.98], lw: 1.15 }
    );
    p.draw(
      [
        { op: 'M', x: cx - 24.0, y: by - 2.1 },
        { op: 'Q', cx, cy: by - 0.4, x: cx + 24.0, y: by - 2.1 },
      ],
      { stroke: [248, 229, 177, 0.74], lw: 0.56 }
    );
    return;
  }
  if (kind === 'koi_scale') {
    drawGoldWaveBand(p, cx - 24.5, cx + 24.5, by - 6.2, 1.55, [234, 186, 91, 0.78], 5.0, 0.78);
    drawGoldWaveBand(p, cx - 23.5, cx + 23.5, by - 3.8, 1.25, [245, 209, 132, 0.56], 5.0, 0.64);
    drawCrescentCharm(p, cx - 14.6, topY + 7.2, 0.68, [238, 192, 99, 1], [117, 79, 36, 1]);
    for (const [x, y, s] of [
      [cx + 7.2, topY + 9.8, 0.15],
      [cx + 20.0, by - 7.6, 0.13],
      [cx - 2.0, by - 5.3, 0.10],
      [cx - 22.0, topY + 7.8, 0.10],
    ]) {
      drawFourStarGem(p, x, y, s, [242, 200, 108, 1], 0);
    }
    p.draw(
      [
        { op: 'M', x: cx - 24.8, y: by - 1.8 },
        { op: 'Q', cx, cy: by + 0.3, x: cx + 24.8, y: by - 1.8 },
      ],
      { stroke: [240, 193, 100, 0.96], lw: 1.2 }
    );
    return;
  }
  if (kind === 'shanhai_wave') {
    drawGoldWaveBand(p, cx - 24.8, cx + 24.8, by - 7.5, 1.65, [73, 137, 151, 0.85], 5.4, 0.9);
    drawGoldWaveBand(p, cx - 24.0, cx + 24.0, by - 5.1, 1.2, [67, 128, 143, 0.72], 5.2, 0.72);
    drawGoldWaveBand(p, cx - 24.5, cx + 24.5, by - 2.1, 0.75, [239, 192, 94, 0.95], 5.8, 0.72);
    for (const [x, y, s] of [
      [cx - 14.0, topY + 6.2, 0.16],
      [cx + 8.0, topY + 9.0, 0.12],
      [cx + 20.0, by - 9.0, 0.12],
      [cx - 7.0, by - 8.0, 0.09],
    ]) {
      drawFourStarGem(p, x, y, s, [238, 199, 111, 1], 0);
    }
    p.draw(
      [
        { op: 'M', x: cx - 24.8, y: by - 1.8 },
        { op: 'Q', cx, cy: by + 0.2, x: cx + 24.8, y: by - 1.8 },
      ],
      { stroke: [193, 145, 72, 0.82], lw: 0.9 }
    );
  }
}

function drawChairSeatedLowerBody(p, cx, sy, skirtSwayX = 0, rightFootSwing = 0, skinLook = look, leftFootSwing = null) {
  const pal = skinLook.palette;
  // 方案二：移除悬浮办公椅脚踏横杠，保留软垫上自然垂落的百褶裙、白短袜与玛丽珍圆头小皮鞋
  for (const sDir of [-1, 1]) {
    const legSwing = sDir === 1 ? rightFootSwing : (leftFootSwing !== null ? leftFootSwing : -rightFootSwing * 0.26);
    const swingY = legSwing * 0.95;
    const swingX = sDir === 1 ? rightFootSwing * 0.42 : (leftFootSwing !== null ? -leftFootSwing * 0.42 : 0);
    const hipX = cx + sDir * 7.2;
    const kneeX = cx + sDir * 6.9 + swingX * 0.35;
    const kneeY = sy + 9.2 + swingY * 0.35;
    const ankleX = cx + sDir * 7.3 + swingX;
    const ankleY = sy + 18.6 + swingY;

    // 大腿与朝前膝盖
    const wThigh = 5.8;
    const thighOps = [
      { op: 'M', x: hipX - wThigh, y: sy - 0.5 },
      { op: 'C', c1x: hipX - wThigh * 1.02, c1y: sy + 4.2, c2x: kneeX - wThigh * 0.96, c2y: kneeY - 1.5, x: kneeX - wThigh * 0.84, y: kneeY + 3.2 },
      { op: 'Q', cx: kneeX, cy: kneeY + 5.2, x: kneeX + wThigh * 0.84, y: kneeY + 3.2 },
      { op: 'C', c1x: kneeX + wThigh * 0.96, c1y: kneeY - 1.5, c2x: hipX + wThigh * 1.02, c2y: sy + 4.2, x: hipX + wThigh, y: sy - 0.5 },
      { op: 'Z' },
    ];
    p.draw(thighOps, {
      grad: {
        type: 'linear',
        x1: hipX,
        y1: sy,
        x2: kneeX,
        y2: kneeY + 4,
        stops: [
          { p: 0.0, c: C.skinBot },
          { p: 0.58, c: C.skinTop },
          { p: 1.0, c: [253, 222, 212, 1] },
        ],
      },
    });
    p.save();
    p.clip(thighOps);
    p.draw([{ op: 'RRECT', x: hipX - 8, y: sy - 1.5, w: 16, h: 5.2, r: 0 }], {
      blend: 'multiply',
      fill: C.skinMulShade,
    });
    p.draw([{ op: 'OVAL', cx: kneeX, cy: kneeY + 0.8, rx: 3.1, ry: 1.8 }], {
      fill: [255, 128, 146, 0.34],
    });
    p.restore();
    p.draw(thighOps, { stroke: C.lineSkin, lw: 1.18 });

    // 向下自然垂落的白色学院短袜小腿
    const wSockTop = 4.5;
    const wSockBot = 3.8;
    const sockTopY = kneeY + 2.2;
    const sockOps = [
      { op: 'M', x: kneeX - wSockTop, y: sockTopY },
      { op: 'Q', cx: kneeX, cy: sockTopY + 1.1, x: kneeX + wSockTop, y: sockTopY },
      { op: 'L', x: ankleX + wSockBot, y: ankleY + 1.2 },
      { op: 'Q', cx: ankleX, cy: ankleY + 2.4, x: ankleX - wSockBot, y: ankleY + 1.2 },
      { op: 'Z' },
    ];
    p.draw(sockOps, {
      grad: {
        type: 'linear',
        x1: kneeX - 4,
        y1: sockTopY,
        x2: ankleX + 4,
        y2: ankleY,
        stops: [
          { p: 0.0, c: pal.sockTop },
          { p: 1.0, c: pal.sockBot },
        ],
      },
      stroke: C.lineCloth,
      lw: 1.08,
    });
    p.draw(
      [
        { op: 'M', x: kneeX - wSockTop + 0.4, y: sockTopY + 1.5 },
        { op: 'Q', cx: kneeX, cy: sockTopY + 2.4, x: kneeX + wSockTop - 0.4, y: sockTopY + 1.5 },
      ],
      { stroke: [212, 184, 112, 0.82], lw: 0.78 }
    );
    if (skinLook.id !== 'classic') {
      p.draw(
        [
          { op: 'M', x: kneeX - wSockTop + 0.7, y: sockTopY + 3.0 },
          { op: 'Q', cx: kneeX, cy: sockTopY + 3.7, x: kneeX + wSockTop - 0.7, y: sockTopY + 3.0 },
        ],
        { stroke: [203, 158, 77, 0.66], lw: 0.54 }
      );
      if (skinLook.id === 'qingci') {
        drawCloudScroll(p, kneeX, sockTopY + 5.1, 0.42, [202, 164, 82, 0.68]);
      } else if (skinLook.id === 'jinli') {
        drawGoldWaveBand(p, kneeX - 3.4, kneeX + 3.4, sockTopY + 5.4, 0.55, [209, 160, 73, 0.72], 2.2, 0.48);
      } else {
        drawFourStarGem(p, kneeX, sockTopY + 5.2, 0.065, [220, 181, 96, 0.82], 0);
      }
    }

    // 朝前圆头玛丽珍小皮鞋（绝不外撇！）
    const shoeX = ankleX + sDir * 0.4;
    const shoeY = ankleY + 2.8;
    p.draw([{ op: 'OVAL', cx: shoeX, cy: shoeY + 3.4, rx: 5.8, ry: 2.1 }], {
      fill: [20, 26, 46, 0.22],
    });
    const shoeOps = [
      { op: 'M', x: shoeX - 4.5, y: shoeY - 2.4 },
      { op: 'Q', cx: shoeX, cy: shoeY - 3.4, x: shoeX + 4.5, y: shoeY - 2.4 },
      { op: 'C', c1x: shoeX + 5.9, c1y: shoeY - 0.2, c2x: shoeX + 5.6, c2y: shoeY + 3.8, x: shoeX + 2.8, y: shoeY + 4.5 },
      { op: 'Q', cx: shoeX, cy: shoeY + 5.1, x: shoeX - 2.8, y: shoeY + 4.5 },
      { op: 'C', c1x: shoeX - 5.6, c1y: shoeY + 3.8, c2x: shoeX - 5.9, c2y: shoeY - 0.2, x: shoeX - 4.5, y: shoeY - 2.4 },
      { op: 'Z' },
    ];
    p.draw(shoeOps, {
      grad: {
        type: 'linear',
        x1: shoeX,
        y1: shoeY - 3,
        x2: shoeX,
        y2: shoeY + 5,
        stops: [
          { p: 0.0, c: pal.shoeTop },
          { p: 0.68, c: pal.shoeMid },
          { p: 1.0, c: pal.shoeBot },
        ],
      },
      stroke: C.lineOuter,
      lw: 1.22,
    });
    // 玛丽珍鞋面浅口露出的一点白袜与鞋带金扣
    p.draw([{ op: 'OVAL', cx: shoeX, cy: shoeY - 1.2, rx: 2.7, ry: 1.35 }], { fill: C.white });
    p.draw(
      [
        { op: 'M', x: shoeX - 4.1, y: shoeY - 0.6 },
        { op: 'Q', cx: shoeX, cy: shoeY + 0.5, x: shoeX + 4.1, y: shoeY - 0.6 },
      ],
      { stroke: pal.shoeStrap, lw: 1.25 }
    );
    p.draw([{ op: 'OVAL', cx: shoeX + sDir * 2.7, cy: shoeY - 0.5, rx: 0.9, ry: 0.9 }], {
      fill: C.bowGoldLight,
    });
    if (skinLook.id === 'jinli') {
      drawCrescentCharm(p, shoeX, shoeY + 2.35, 0.48, [232, 186, 98, 1], [112, 74, 34, 1]);
    } else if (skinLook.id === 'qingci' || skinLook.id === 'shanhai') {
      drawFourStarGem(p, shoeX, shoeY + 2.35, 0.13, [234, 195, 111, 1], 0);
    }
    p.draw([{ op: 'OVAL', cx: shoeX - 1.4, cy: shoeY + 1.9, rx: 1.6, ry: 0.75, rot: -0.2 }], {
      fill: [255, 255, 255, 0.42],
    });
  }

  // 3) 覆盖在大腿上方的五褶水手百褶裙
  const isGuochao = skinLook.id !== 'classic';
  const topY = sy - 12.5;
  const h = 17.5;
  const topW = 44;
  const botW = isGuochao ? 56.5 : 52;
  const tl = cx - topW * 0.5;
  const tr = cx + topW * 0.5;
  const bl = cx - botW * 0.5 + skirtSwayX;
  const br = cx + botW * 0.5 + skirtSwayX;
  const by = topY + h;
  const nPleats = isGuochao ? 6 : 5;
  const topPts = [];
  const botPts = [];
  for (let i = 0; i <= nPleats; i++) {
    const u = i / nPleats;
    topPts.push({ x: tl + (tr - tl) * u, y: topY + 2.5 + Math.sin(u * Math.PI) * 0.8 });
    botPts.push({ x: bl + (br - bl) * u, y: by + Math.sin(u * Math.PI) * 2.8 });
  }
  const skirtOps = [{ op: 'M', x: topPts[0].x, y: topPts[0].y }];
  for (let i = 1; i <= nPleats; i++) skirtOps.push({ op: 'L', x: topPts[i].x, y: topPts[i].y });
  skirtOps.push({ op: 'Q', cx: (tr + br) * 0.5 + 1.2, cy: topY + h * 0.55, x: botPts[nPleats].x, y: botPts[nPleats].y });
  for (let i = nPleats - 1; i >= 0; i--) {
    const pR = botPts[i + 1];
    const pL = botPts[i];
    skirtOps.push({ op: 'L', x: pL.x + (pR.x - pL.x) * 0.18, y: pL.y - 1.15 });
    skirtOps.push({ op: 'L', x: pL.x, y: pL.y });
  }
  skirtOps.push({ op: 'Q', cx: (tl + bl) * 0.5 - 1.2, cy: topY + h * 0.55, x: topPts[0].x, y: topPts[0].y });
  skirtOps.push({ op: 'Z' });

  const thighShadowOps = [{ op: 'M', x: botPts[0].x + 2.4, y: botPts[0].y + 0.2 }];
  for (let i = 1; i <= nPleats; i++) {
    thighShadowOps.push({ op: 'L', x: botPts[i].x - (i === nPleats ? 2.4 : 0), y: botPts[i].y + 0.2 });
  }
  for (let i = nPleats; i >= 0; i--) {
    thighShadowOps.push({
      op: 'L',
      x: botPts[i].x + (i === 0 ? 3.2 : i === nPleats ? -3.2 : 0),
      y: botPts[i].y + 2.8,
    });
  }
  thighShadowOps.push({ op: 'Z' });
  p.draw(thighShadowOps, {
    blend: 'multiply',
    fill: isGuochao ? [72, 58, 76, 0.22] : [68, 56, 92, 0.24],
  });

  p.draw(skirtOps, {
    grad: {
      type: 'linear',
      x1: tl,
      y1: topY,
      x2: br,
      y2: by + 3,
      stops: [
        { p: 0.0, c: pal.skirtTop },
        { p: 0.6, c: pal.skirtMid },
        { p: 1.0, c: pal.skirtBot },
      ],
    },
  });
  p.save();
  p.clip(skirtOps);
  for (let i = 0; i < nPleats; i++) {
    p.draw(
      [
        { op: 'M', x: topPts[i].x + (topPts[i + 1].x - topPts[i].x) * 0.62, y: topY },
        { op: 'L', x: topPts[i + 1].x, y: topY },
        { op: 'L', x: botPts[i + 1].x, y: by + 5 },
        { op: 'L', x: botPts[i].x + (botPts[i + 1].x - botPts[i].x) * 0.58, y: by + 5 },
        { op: 'Z' },
      ],
      {
        blend: 'multiply',
        fill: isGuochao ? [214, 202, 184, 0.24] : [210, 196, 182, 0.58],
      }
    );
  }
  const stripeOps = (dy) => {
    const ops = [{ op: 'M', x: botPts[nPleats].x + 1, y: botPts[nPleats].y + dy }];
    for (let i = nPleats - 1; i >= 0; i--) {
      const pR = botPts[i + 1];
      const pL = botPts[i];
      ops.push({ op: 'L', x: pL.x + (pR.x - pL.x) * 0.18, y: pL.y - 1.15 + dy });
      ops.push({ op: 'L', x: pL.x - (i === 0 ? 1 : 0), y: pL.y + dy });
    }
    return ops;
  };
  p.draw(stripeOps(-3.4), { stroke: pal.skirtDetail, lw: 0.78 });
  p.draw(stripeOps(-1.8), { stroke: pal.skirtHem, lw: 0.9 });
  for (let i = 1; i < nPleats; i++) {
    p.draw([{ op: 'M', x: topPts[i].x, y: topPts[i].y }, { op: 'L', x: botPts[i].x, y: botPts[i].y }], {
      stroke: isGuochao
        ? skinLook.id === 'qingci'
          ? [99, 132, 110, 0.38]
          : skinLook.id === 'jinli'
            ? [83, 43, 40, 0.34]
            : [101, 87, 55, 0.34]
        : C.lineCloth,
      lw: isGuochao ? 0.55 : 0.98,
    });
  }
  drawSkirtEmbroidery(p, skinLook.pattern, cx, topY, by, pal);
  p.restore();
  p.draw(skirtOps, { stroke: C.lineOuter, lw: 1.35 });
}

function drawStarlightCloudBolster(p, cx, cy, scale = 1.0, pressY = 0, design = BASE_DESIGN, deskGlow = 0) {
  if (design !== 'current') {
    drawTableBase(p, design, cx, cy, scale, pressY, deskGlow);
    return;
  }
  if (scale <= 0.04) return;
  p.save();
  if (scale < 0.999) p.translateRotate(cx, cy, 0, scale, scale);

  const rx = 30.8 + pressY * 0.45;
  const ry = 8.8 - pressY * 0.22;

  p.draw([{ op: 'OVAL', cx, cy: cy + ry + 1.2, rx: rx * 0.92, ry: 3.6 }], {
    fill: [38, 42, 68, 0.19 * scale],
  });

  const cloudOps = [
    { op: 'M', x: cx - rx, y: cy + 0.8 },
    { op: 'C', c1x: cx - rx - 1.4, c1y: cy - ry * 0.94, c2x: cx - rx * 0.46, c2y: cy - ry * 1.2, x: cx - rx * 0.16, y: cy - ry * 0.92 + pressY * 0.3 },
    { op: 'Q', cx, cy: cy - ry * 1.14 + pressY * 0.35, x: cx + rx * 0.18, y: cy - ry * 0.92 + pressY * 0.35 },
    { op: 'C', c1x: cx + rx * 0.48, c1y: cy - ry * 1.2, c2x: cx + rx + 1.4, c2y: cy - ry * 0.94, x: cx + rx, y: cy + 0.8 },
    { op: 'C', c1x: cx + rx * 0.98, c1y: cy + ry * 1.08, c2x: cx - rx * 0.98, c2y: cy + ry * 1.08, x: cx - rx, y: cy + 0.8 },
    { op: 'Z' },
  ];

  p.draw(cloudOps, {
    grad: {
      type: 'linear',
      x1: cx,
      y1: cy - ry,
      x2: cx,
      y2: cy + ry,
      stops: [
        { p: 0.0, c: [255, 253, 248, 1] },
        { p: 0.56, c: [244, 238, 252, 1] },
        { p: 1.0, c: [220, 212, 242, 1] },
      ],
    },
  });

  p.save();
  p.clip(cloudOps);
  p.draw([{ op: 'OVAL', cx: cx - 18.0, cy: cy - 4.4 + pressY * 0.3, rx: 10.2, ry: 2.9 }], {
    blend: 'multiply',
    fill: [190, 178, 222, 0.5],
  });
  p.draw([{ op: 'OVAL', cx: cx + 21.0, cy: cy - 4.6 + pressY * 0.35, rx: 9.6, ry: 2.9 }], {
    blend: 'multiply',
    fill: [190, 178, 222, 0.56],
  });
  p.draw(
    [
      { op: 'M', x: cx - rx + 3.0, y: cy + 2.4 },
      { op: 'Q', cx, cy: cy + ry - 1.1, x: cx + rx - 3.0, y: cy + 2.4 },
    ],
    { stroke: C.cushionTrim, lw: 1.05, dash: [3.2, 2.2] }
  );
  p.restore();

  p.draw(cloudOps, { stroke: C.lineCushion, lw: 1.32 });

  drawFourStarGem(p, cx - 13.5, cy + 1.0, 0.34, [246, 198, 88, 1], 12);
  for (const sgn of [-1, 1]) {
    p.draw([{ op: 'OVAL', cx: cx + sgn * (rx - 0.6), cy: cy + 1.8, rx: 2.3, ry: 2.0 }], {
      fill: C.bowGoldLight,
      stroke: C.bowDark,
      lw: 0.85,
    });
  }
  p.restore();
}

function splitCubicAt(p0, p1, p2, p3, t) {
  const m01 = { x: lerp(p0.x, p1.x, t), y: lerp(p0.y, p1.y, t) };
  const m12 = { x: lerp(p1.x, p2.x, t), y: lerp(p1.y, p2.y, t) };
  const m23 = { x: lerp(p2.x, p3.x, t), y: lerp(p2.y, p3.y, t) };
  const m012 = { x: lerp(m01.x, m12.x, t), y: lerp(m01.y, m12.y, t) };
  const m123 = { x: lerp(m12.x, m23.x, t), y: lerp(m12.y, m23.y, t) };
  const mid = { x: lerp(m012.x, m123.x, t), y: lerp(m012.y, m123.y, t) };
  return {
    first: [m01, m012, mid],
    second: [mid, m123, m23, p3],
  };
}

function buildOpenShoulderContourOps(closedOps, innerStopT = 0.76) {
  if (!Array.isArray(closedOps) || closedOps.length < 4) return closedOps;
  const lastCurveIdx = closedOps.length - 2;
  const prevOp = closedOps[lastCurveIdx - 1];
  const innerOp = closedOps[lastCurveIdx];
  if (!prevOp || !innerOp || innerOp.op !== 'C') {
    return closedOps.filter((cmd) => cmd.op !== 'Z');
  }
  const p0 = { x: prevOp.x, y: prevOp.y };
  const p1 = { x: innerOp.c1x, y: innerOp.c1y };
  const p2 = { x: innerOp.c2x, y: innerOp.c2y };
  const p3 = { x: innerOp.x, y: innerOp.y };
  const [q1, q2, qEnd] = splitCubicAt(p0, p1, p2, p3, innerStopT).first;
  return [
    ...closedOps.slice(0, lastCurveIdx),
    { op: 'C', c1x: q1.x, c1y: q1.y, c2x: q2.x, c2y: q2.y, x: qEnd.x, y: qEnd.y },
  ];
}

function drawWarmStarCocoaMug(p, cx, cy, scale = 1.0, steamPhase = 0.0, tiltDeg = 0, opts = {}) {
  if (scale <= 0.04) return;
  const { blowStrength = 0, liquidLevel = 1.0 } = opts;
  p.save();
  p.translateRotate(cx, cy, tiltDeg, scale, scale);

  p.draw([{ op: 'OVAL', cx, cy: cy - 1.5, rx: 15.2, ry: 12.6 }], {
    grad: {
      type: 'radial',
      cx,
      cy: cy - 2,
      r: 15.2,
      stops: [
        { p: 0.0, c: [255, 198, 138, 0.36 * scale] },
        { p: 1.0, c: [255, 198, 138, 0.0] },
      ],
    },
  });
  p.draw([{ op: 'OVAL', cx, cy: cy + 8.1, rx: 8.8, ry: 2.4 }], {
    fill: [38, 30, 52, 0.22 * scale],
  });

  p.draw(
    [
      { op: 'M', x: cx + 7.2, y: cy - 4.0 },
      { op: 'C', c1x: cx + 12.6, c1y: cy - 4.6, c2x: cx + 12.6, c2y: cy + 4.4, x: cx + 7.0, y: cy + 4.2 },
    ],
    { stroke: C.lineOuter, lw: 3.3 }
  );
  p.draw(
    [
      { op: 'M', x: cx + 7.2, y: cy - 4.0 },
      { op: 'C', c1x: cx + 12.2, c1y: cy - 4.4, c2x: cx + 12.2, c2y: cy + 4.2, x: cx + 7.0, y: cy + 4.2 },
    ],
    { stroke: [252, 242, 228, 1], lw: 1.65 }
  );

  const topW = 16.4;
  const botW = 14.2;
  const ty = cy - 7.4;
  const by = cy + 7.4;
  const mugOps = [
    { op: 'M', x: cx - topW * 0.5, y: ty },
    { op: 'L', x: cx + topW * 0.5, y: ty },
    { op: 'C', c1x: cx + topW * 0.52, c1y: cy + 1.5, c2x: cx + botW * 0.56, c2y: by - 0.5, x: cx + botW * 0.46, y: by },
    { op: 'Q', cx, cy: by + 1.8, x: cx - botW * 0.46, y: by },
    { op: 'C', c1x: cx - botW * 0.56, c1y: by - 0.5, c2x: cx - topW * 0.52, c2y: cy + 1.5, x: cx - topW * 0.5, y: ty },
    { op: 'Z' },
  ];
  p.draw(mugOps, {
    grad: {
      type: 'linear',
      x1: cx - 8,
      y1: ty,
      x2: cx + 8,
      y2: by,
      stops: [
        { p: 0.0, c: [255, 252, 246, 1] },
        { p: 0.58, c: [248, 236, 220, 1] },
        { p: 1.0, c: [226, 204, 184, 1] },
      ],
    },
  });
  p.save();
  p.clip(mugOps);
  p.draw([{ op: 'RRECT', x: cx - 10, y: cy + 1.8, w: 20, h: 7.5, r: 0 }], {
    fill: [252, 198, 192, 0.42],
  });
  p.draw([{ op: 'RRECT', x: cx - 6.2, y: ty + 1.5, w: 2.1, h: 11.5, r: 1.0 }], {
    fill: [255, 255, 255, 0.68],
  });
  p.restore();
  p.draw(mugOps, { stroke: C.lineOuter, lw: 1.28 });

  p.draw([{ op: 'OVAL', cx, cy: ty, rx: topW * 0.5, ry: 2.75 }], {
    fill: [242, 228, 214, 1],
    stroke: C.lineOuter,
    lw: 1.15,
  });

  // 重力水平茶汤面：随杯身倾斜反向补偿旋转，吹气时浮现细腻涟漪
  p.save();
  p.clip([{ op: 'OVAL', cx, cy: ty + 0.1, rx: topW * 0.46, ry: 2.35 }]);
  p.translateRotate(cx, ty + 0.45, -tiltDeg * 0.78);
  const liqShiftX = -tiltDeg * 0.08;
  const liqShiftY = (1 - liquidLevel) * 0.65;
  p.draw([{ op: 'OVAL', cx: cx + liqShiftX, cy: ty + 0.42 + liqShiftY, rx: topW * 0.46, ry: 2.15 }], {
    grad: {
      type: 'radial',
      cx: cx - 1.2,
      cy: ty + 0.1,
      r: 7.2,
      stops: [
        { p: 0.0, c: [176, 108, 68, 1] },
        { p: 0.72, c: [138, 78, 52, 1] },
        { p: 1.0, c: [106, 56, 38, 1] },
      ],
    },
  });
  const rippleShift = blowStrength * 1.1;
  p.draw(
    [
      { op: 'M', x: cx - 3.8 + rippleShift * 0.3, y: ty + 0.32 + liqShiftY },
      { op: 'Q', cx: cx + rippleShift * 0.5, cy: ty + 1.32 - blowStrength * 0.45 + liqShiftY, x: cx + 3.8 + rippleShift * 0.6, y: ty + 0.22 + liqShiftY },
    ],
    { stroke: [255, 244, 228, 0.86], lw: 0.82 }
  );
  if (blowStrength > 0.08) {
    p.draw([{ op: 'OVAL', cx: cx + 0.8 + blowStrength * 1.4, cy: ty + 0.48, rx: 2.2 + blowStrength * 1.6, ry: 0.72 }], {
      stroke: [255, 248, 236, 0.62 * blowStrength],
      lw: 0.58,
    });
  }
  p.restore();

  p.draw(
    [
      { op: 'M', x: cx + 1.2, y: cy - 2.3 },
      { op: 'C', c1x: cx - 2.4, c1y: cy - 2.4, c2x: cx - 2.6, c2y: cy + 2.8, x: cx + 1.3, y: cy + 2.5 },
      { op: 'C', c1x: cx - 0.8, c1y: cy + 1.8, c2x: cx - 0.8, c2y: cy - 1.4, x: cx + 1.2, y: cy - 2.3 },
      { op: 'Z' },
    ],
    { fill: C.bowGold, stroke: C.bowDark, lw: 0.65 }
  );
  p.draw([{ op: 'OVAL', cx: cx + 2.0, cy: cy - 0.2, rx: 0.85, ry: 0.85 }], {
    fill: C.bowGoldLight,
  });
  p.restore();

  // 独立世界竖直热气粒子（3 缕错相 S 形袅袅茶烟，支持吹气偏折散雾与顶部膨胀消散）
  p.save();
  if (scale < 0.999) {
    p.translateRotate(cx, cy, 0, scale, scale);
  }
  const rad = (tiltDeg * Math.PI) / 180;
  const rimWorldX = cx + Math.sin(rad) * 7.4;
  const rimWorldY = cy - Math.cos(rad) * 7.4;
  const wispAnchors = [-3.4, 0.0, 3.2];
  for (let w = 0; w < 3; w++) {
    const u = (steamPhase + w / 3) % 1.0;
    const fadeIn = Math.min(1, u / 0.22);
    const fadeOut = Math.pow(Math.max(0, 1 - u), 1.25);
    const alpha = fadeIn * fadeOut * (0.86 - blowStrength * 0.16);
    if (alpha <= 0.04) continue;
    const baseX = rimWorldX + wispAnchors[w] + blowStrength * (1.2 + w * 0.45);
    const rise = 7.8 + u * 8.4;
    const startY = rimWorldY - 1.5 - u * 4.8;
    const endY = startY - rise * (1 - blowStrength * 0.18);
    const sway = Math.sin((u + w * 0.37) * Math.PI * 2) * (1.8 + u * 1.4);
    const blowShear = blowStrength * (4.6 + u * 3.8);
    const wispOps = [
      { op: 'M', x: baseX, y: startY },
      {
        op: 'C',
        c1x: baseX - 1.9 + sway * 0.45 + blowShear * 0.35,
        c1y: startY - rise * 0.34,
        c2x: baseX + 2.1 + sway + blowShear * 0.78,
        c2y: startY - rise * 0.68,
        x: baseX + sway * 0.7 + blowShear,
        y: endY,
      },
    ];
    const plumeLw = 1.15 + u * 1.05 + blowStrength * 0.45;
    p.draw(wispOps, {
      stroke: [204, 146, 108, alpha * 0.38],
      lw: plumeLw + 1.05,
    });
    p.draw(wispOps, {
      stroke: [255, 252, 246, alpha * 0.92],
      lw: plumeLw,
      glow: { c: [255, 212, 168, alpha * 0.62], r: 2.5 },
    });
  }
  p.restore();
}

function drawGuochaoSleeveFlare(p, arm, bodyDy, capeGrad, skinLook, cuffOuter, cuffInner) {
  const dy = bodyDy;
  const sign = cuffOuter.x >= CX ? 1 : -1;
  const cuffY = Math.max(cuffOuter.y, cuffInner.y);
  const ops = [
    { op: 'M', x: arm.sx, y: arm.sy + dy },
    { op: 'C', c1x: arm.c1x, c1y: arm.c1y + dy, c2x: arm.c2x, c2y: arm.c2y + dy, x: cuffOuter.x, y: cuffOuter.y },
    {
      op: 'C',
      c1x: cuffOuter.x + sign * 2.0,
      c1y: cuffY + 0.8,
      c2x: cuffOuter.x + sign * 4.8,
      c2y: cuffY + 4.9,
      x: cuffOuter.x + sign * 3.7,
      y: cuffY + 7.1,
    },
    {
      op: 'Q',
      cx: cuffOuter.x - sign * 1.2,
      cy: cuffY + 9.1,
      x: cuffInner.x - sign * 0.7,
      y: cuffInner.y + 5.1,
    },
    { op: 'L', x: cuffInner.x, y: cuffInner.y },
    {
      op: 'C',
      c1x: arm.ic1x,
      c1y: arm.ic1y + dy,
      c2x: arm.ic2x,
      c2y: arm.ic2y + dy,
      x: arm.isx,
      y: arm.isy + dy,
    },
    { op: 'Z' },
  ];
  const fill = skinLook.id === 'qingci'
    ? {
        type: 'linear',
        x1: arm.sx,
        y1: arm.sy + dy,
        x2: cuffOuter.x,
        y2: cuffY + 8,
        stops: [
          { p: 0.0, c: [255, 254, 249, 0.96] },
          { p: 0.55, c: [231, 244, 231, 0.88] },
          { p: 1.0, c: [173, 211, 190, 0.62] },
        ],
      }
    : capeGrad;
  p.draw(ops, {
    grad: fill,
    glow: skinLook.id === 'qingci'
      ? { c: [209, 237, 220, 0.32], r: 2.1 }
      : undefined,
  });
  p.save();
  p.clip(ops);
  if (skinLook.id === 'qingci') {
    drawGoldWaveBand(
      p,
      Math.min(cuffOuter.x, cuffInner.x) - 1.5,
      Math.max(cuffOuter.x, cuffInner.x) + 1.5,
      cuffY + 4.5,
      0.85,
      [204, 166, 85, 0.78],
      3.8,
      0.56
    );
    for (const u of [0.24, 0.55, 0.83]) {
      const sx = lerp(cuffOuter.x, cuffInner.x, u) - sign * 1.2;
      const sy = lerp(cuffOuter.y, cuffInner.y, u) + 2.5;
      drawFourStarGem(p, sx, sy, 0.055, [219, 184, 102, 0.72], 0);
    }
  } else if (skinLook.id === 'jinli') {
    drawGoldWaveBand(
      p,
      Math.min(cuffOuter.x, cuffInner.x) - 1.0,
      Math.max(cuffOuter.x, cuffInner.x) + 1.0,
      cuffY + 3.9,
      0.85,
      [235, 190, 102, 0.8],
      3.6,
      0.58
    );
  } else {
    const mx = (cuffOuter.x + cuffInner.x) * 0.5;
    const my = Math.max(cuffOuter.y, cuffInner.y) + 3.6;
    drawCloudScroll(p, mx, my, 0.42, [230, 197, 128, 0.74]);
    drawFourStarGem(p, mx + sign * 2.0, my - 0.2, 0.06, [228, 197, 130, 0.76], 0);
  }
  p.restore();
  const openFlareOps = buildOpenShoulderContourOps(ops, 0.76);
  p.draw(openFlareOps, {
    stroke: skinLook.id === 'qingci' ? [112, 139, 124, 0.9] : C.lineOuter,
    lw: 1.04,
  });
  p.draw(openFlareOps, {
    stroke: skinLook.id === 'qingci' ? [194, 161, 89, 0.56] : [221, 177, 91, 0.62],
    lw: 0.58,
  });
  if (skinLook.id === 'qingci') {
    drawJadeFlower(p, arm.sx + sign * 1.4, arm.sy + dy + 2.5, 0.44);
  }
}

function drawGuochaoSleeveDrape(p, skinLook, cuffOuter, cuffInner) {
  const sign = cuffOuter.x >= CX ? 1 : -1;
  const lowerY = Math.max(cuffOuter.y, cuffInner.y);
  const outerTip = { x: cuffOuter.x + sign * 4.1, y: lowerY + 8.8 };
  const innerTip = { x: cuffInner.x - sign * 0.8, y: Math.min(cuffInner.y + 7.0, outerTip.y - 1.0) };
  const ops = [
    { op: 'M', x: cuffOuter.x, y: cuffOuter.y },
    {
      op: 'C',
      c1x: cuffOuter.x + sign * 2.0,
      c1y: cuffOuter.y + 1.6,
      c2x: outerTip.x + sign * 0.7,
      c2y: outerTip.y - 2.8,
      x: outerTip.x,
      y: outerTip.y,
    },
    {
      op: 'Q',
      cx: (outerTip.x + innerTip.x) * 0.5 - sign * 1.2,
      cy: outerTip.y + 1.6,
      x: innerTip.x,
      y: innerTip.y,
    },
    { op: 'L', x: cuffInner.x, y: cuffInner.y },
    { op: 'Z' },
  ];
  const fill = skinLook.id === 'qingci'
    ? {
        type: 'linear',
        x1: cuffOuter.x,
        y1: cuffOuter.y,
        x2: outerTip.x,
        y2: outerTip.y,
        stops: [
          { p: 0.0, c: [255, 254, 249, 0.88] },
          { p: 0.54, c: [225, 241, 226, 0.62] },
          { p: 1.0, c: [162, 205, 184, 0.30] },
        ],
      }
    : skinLook.id === 'jinli'
      ? {
          type: 'linear',
          x1: cuffOuter.x,
          y1: cuffOuter.y,
          x2: outerTip.x,
          y2: outerTip.y,
          stops: [
            { p: 0.0, c: [183, 51, 48, 1] },
            { p: 0.68, c: [146, 34, 40, 1] },
            { p: 1.0, c: [102, 22, 30, 1] },
          ],
        }
      : {
          type: 'linear',
          x1: cuffOuter.x,
          y1: cuffOuter.y,
          x2: outerTip.x,
          y2: outerTip.y,
          stops: [
            { p: 0.0, c: [58, 84, 94, 1] },
            { p: 0.68, c: [31, 59, 70, 1] },
            { p: 1.0, c: [17, 40, 51, 1] },
          ],
        };
  p.draw(ops, {
    grad: fill,
    stroke: skinLook.id === 'qingci' ? [111, 145, 124, 0.72] : C.lineOuter,
    lw: skinLook.id === 'qingci' ? 0.72 : 1.02,
  });
  p.save();
  p.clip(ops);
  if (skinLook.id === 'qingci') {
    drawGoldWaveBand(
      p,
      Math.min(cuffOuter.x, outerTip.x),
      Math.max(cuffOuter.x, outerTip.x) + sign * 1.2,
      outerTip.y - 1.7,
      0.85,
      [213, 174, 91, 0.74],
      3.5,
      0.54
    );
    drawFourStarGem(p, outerTip.x - sign * 1.1, outerTip.y - 4.5, 0.065, [223, 188, 104, 0.68], 0);
    drawCloudScroll(p, (cuffOuter.x + outerTip.x) * 0.5, outerTip.y - 3.4, 0.5, [240, 248, 236, 0.72]);
  } else if (skinLook.id === 'jinli') {
    p.draw(
      [
        { op: 'M', x: cuffOuter.x - sign * 0.6, y: lowerY + 1.6 },
        { op: 'L', x: innerTip.x, y: innerTip.y - 2.0 },
        { op: 'L', x: innerTip.x, y: innerTip.y + 0.2 },
        { op: 'L', x: cuffOuter.x - sign * 0.6, y: lowerY + 4.1 },
        { op: 'Z' },
      ],
      { fill: [255, 244, 223, 0.92], stroke: [158, 100, 35, 0.82], lw: 0.55 }
    );
    drawGoldWaveBand(p, Math.min(cuffOuter.x, outerTip.x), Math.max(cuffOuter.x, outerTip.x), outerTip.y - 1.8, 1.1, [243, 201, 116, 0.76], 3.4, 0.58);
  } else {
    p.draw(
      [
        { op: 'M', x: cuffOuter.x - sign * 0.7, y: lowerY + 1.2 },
        { op: 'L', x: innerTip.x, y: innerTip.y - 1.7 },
        { op: 'L', x: innerTip.x, y: innerTip.y + 0.4 },
        { op: 'L', x: cuffOuter.x - sign * 0.7, y: lowerY + 4.1 },
        { op: 'Z' },
      ],
      { fill: [236, 222, 186, 0.9], stroke: [157, 112, 48, 0.88], lw: 0.55 }
    );
    drawFourStarGem(p, (cuffOuter.x + outerTip.x) * 0.5, outerTip.y - 2.8, 0.075, [232, 196, 113, 0.82], 0);
    drawCloudScroll(p, (cuffOuter.x + outerTip.x) * 0.5 - sign * 1.2, outerTip.y - 1.6, 0.4, [226, 188, 107, 0.72]);
  }
  p.restore();
  p.draw(ops, {
    stroke: skinLook.id === 'qingci' ? [202, 168, 96, 0.56] : [225, 181, 94, 0.72],
    lw: 0.62,
  });
}

function drawSailorSleeve(p, sleeveOps, cuffA, cuffB, capeGrad, skinLook = look) {
  const pal = skinLook.palette;
  p.save();
  p.draw(sleeveOps, {
    grad: capeGrad,
    glow: { c: [64, 54, 88, 0.15], r: 2.0, dx: 0, dy: 0.9 },
  });
  p.clip(sleeveOps);
  const shoulderPt = sleeveOps[0];
  const isLeftSleeve = shoulderPt.x < CX;
  p.draw(
    [
      { op: 'M', x: shoulderPt.x, y: shoulderPt.y },
      { op: 'L', x: cuffA.x, y: cuffA.y },
      { op: 'L', x: (cuffA.x + cuffB.x) * 0.5, y: (cuffA.y + cuffB.y) * 0.5 },
      { op: 'Z' },
    ],
    {
      blend: isLeftSleeve ? 'screen' : 'multiply',
      fill: isLeftSleeve ? [255, 255, 255, 0.16] : [86, 74, 110, 0.12],
    }
  );
  const dx = cuffB.x - cuffA.x;
  const dy = cuffB.y - cuffA.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const isGuochao =
    skinLook.id === 'qingci' || skinLook.id === 'jinli' || skinLook.id === 'shanhai';
  const bandW = isGuochao ? 5.7 : 4.2;
  const cuffFill = skinLook.id === 'qingci'
    ? [235, 246, 234, 0.94]
    : skinLook.id === 'patissier'
      ? [255, 250, 252, 0.98]
      : isGuochao
        ? [255, 244, 224, 1]
        : pal.collarTop;
  p.draw(
    [
      { op: 'M', x: cuffA.x - dx * 0.3, y: cuffA.y - dy * 0.3 },
      { op: 'L', x: cuffB.x + dx * 0.3, y: cuffB.y + dy * 0.3 },
      { op: 'L', x: cuffB.x + dx * 0.3 + nx * bandW, y: cuffB.y + dy * 0.3 + ny * bandW },
      { op: 'L', x: cuffA.x - dx * 0.3 + nx * bandW, y: cuffA.y - dy * 0.3 + ny * bandW },
      { op: 'Z' },
    ],
    {
      fill: cuffFill,
      stroke: isGuochao
        ? [167, 126, 62, 0.9]
        : skinLook.id === 'patissier'
          ? [238, 128, 166, 0.92]
          : null,
      lw: 0.55,
    }
  );
  p.draw(
    [
      { op: 'M', x: cuffA.x - dx * 0.25 + nx * 2.1, y: cuffA.y - dy * 0.25 + ny * 2.1 },
      { op: 'L', x: cuffB.x + dx * 0.25 + nx * 2.1, y: cuffB.y + dy * 0.25 + ny * 2.1 },
    ],
    { stroke: skinLook.id === 'patissier' ? [238, 92, 138, 0.88] : pal.collarTrim, lw: 0.78 }
  );
  if (isGuochao) {
    const midX = (cuffA.x + cuffB.x) * 0.5;
    const midY = (cuffA.y + cuffB.y) * 0.5;
    if (skinLook.id === 'qingci') {
      drawCloudScroll(p, midX, midY + 1.2, 0.56, [67, 112, 95, 0.72]);
      drawFourStarGem(p, midX + nx * 2.2, midY + ny * 2.2, 0.055, [226, 186, 96, 0.7], 0);
    } else if (skinLook.id === 'jinli') {
      const half = Math.max(3.0, Math.abs(dx) * 0.45);
      drawGoldWaveBand(p, midX - half, midX + half, midY + ny * 2.2, 0.8, [220, 155, 55, 0.95], 3.2, 0.6);
      p.draw(
        [
          { op: 'M', x: midX - half + nx * 1.2, y: midY + ny * 2.8 },
          { op: 'L', x: midX + half + nx * 1.2, y: midY + ny * 2.8 },
        ],
        { stroke: [245, 210, 133, 0.8], lw: 0.55 }
      );
    } else {
      drawFourStarGem(p, midX, midY + ny * 1.4, 0.085, [228, 191, 105, 0.9], 0);
      drawCloudScroll(p, midX - 2.8, midY + ny * 2.5, 0.4, [231, 196, 122, 0.8]);
    }
  } else if (skinLook.pattern !== 'none') {
    const midX = (cuffA.x + cuffB.x) * 0.5;
    const midY = (cuffA.y + cuffB.y) * 0.5;
    if (skinLook.pattern === 'crane_cloud') {
      p.draw(
        [
          { op: 'M', x: midX - 4.2, y: midY + 1.2 },
          { op: 'Q', cx: midX, cy: midY - 1.6, x: midX + 4.2, y: midY + 1.2 },
        ],
        { stroke: [pal.collarTrim[0], pal.collarTrim[1], pal.collarTrim[2], 0.58], lw: 0.7 }
      );
    } else if (skinLook.pattern === 'koi_scale') {
      for (let i = -1; i <= 1; i++) {
        p.draw(
          [
            { op: 'M', x: midX + i * 2.5 - 1.3, y: midY + 1.4 },
            { op: 'Q', cx: midX + i * 2.5, cy: midY - 0.5, x: midX + i * 2.5 + 1.3, y: midY + 1.4 },
          ],
          { stroke: [pal.collarTrim[0], pal.collarTrim[1], pal.collarTrim[2], 0.55], lw: 0.62 }
        );
      }
    } else if (skinLook.pattern === 'shanhai_wave') {
      p.draw(
        [
          { op: 'M', x: midX - 4.5, y: midY + 1.3 },
          { op: 'Q', cx: midX - 1.5, cy: midY - 1.2, x: midX + 1.0, y: midY + 1.3 },
          { op: 'Q', cx: midX + 2.8, cy: midY - 1.2, x: midX + 4.5, y: midY + 1.3 },
        ],
        { stroke: pal.collarTrim, lw: 0.58 }
      );
    }
  }
  p.restore();
  const openSleeveOps = buildOpenShoulderContourOps(sleeveOps, 0.76);
  p.draw(openSleeveOps, {
    stroke: skinLook.id === 'qingci'
      ? [111, 139, 124, 0.88]
      : isGuochao
        ? [48, 38, 45, 0.9]
        : C.lineOuter,
    lw: isGuochao ? 0.92 : 1.24,
  });
  const pitEnd = openSleeveOps[openSleeveOps.length - 1];
  if (pitEnd) {
    const sgn = shoulderPt.x < CX ? -1 : 1;
    p.draw(
      [
        { op: 'M', x: pitEnd.x - sgn * 0.6, y: pitEnd.y + 1.1 },
        { op: 'Q', cx: pitEnd.x + sgn * 1.4, cy: pitEnd.y - 1.2, x: pitEnd.x + sgn * 0.4, y: pitEnd.y - 3.1 },
      ],
      { stroke: [76, 68, 92, 0.36], lw: 0.68 }
    );
  }
}

function drawKawaiiHand(p, hx, hy, opts = {}) {
  const { pose = 'lap', side = 1, rotDeg = 0, scale = 1.0, penTiltDeg = 32, skinLook = look } = opts;
  const pal = skinLook.palette;

  if (pose === 'pen_hold') {
    p.save();
    p.translateRotate(hx, hy, rotDeg, scale, scale);

    if (hy > 168) {
      const cxCuff = CX + 25.1;
      const cyCuff = Math.max(PEEK_RIM_Y, hy + 1.4);
      p.draw([{ op: 'OVAL', cx: cxCuff - 1.5, cy: cyCuff + 3.2, rx: 8.8, ry: 3.1 }], {
        fill: [18, 24, 42, 0.22],
      });
      const cuffPillow = [
        { op: 'M', x: cxCuff - 7.8, y: cyCuff - 1.8 },
        { op: 'C', c1x: cxCuff - 8.2, c1y: cyCuff - 6.2, c2x: cxCuff + 8.2, c2y: cyCuff - 6.2, x: cxCuff + 7.8, y: cyCuff - 1.8 },
        { op: 'Q', cx: cxCuff, cy: cyCuff - 0.2, x: cxCuff - 7.8, y: cyCuff - 1.8 },
        { op: 'Z' },
      ];
      p.draw(cuffPillow, { fill: pal.capeTop, stroke: C.lineOuter, lw: 1.15 });
      p.save();
      p.clip(cuffPillow);
      p.draw(
        [{ op: 'M', x: cxCuff - 8.2, y: cyCuff - 2.9 }, { op: 'Q', cx: cxCuff, cy: cyCuff - 1.5, x: cxCuff + 8.2, y: cyCuff - 2.9 }],
        { stroke: pal.collarTop, lw: 2.2 }
      );
      p.draw(
        [{ op: 'M', x: cxCuff - 7.8, y: cyCuff - 2.9 }, { op: 'Q', cx: cxCuff, cy: cyCuff - 1.5, x: cxCuff + 7.8, y: cyCuff - 2.9 }],
        { stroke: pal.collarTrim, lw: 0.7 }
      );
      p.restore();
    }

    // 2) 星芒速记短笔（笔尖朝左下落在小本子右页，笔尾朝右上顶着小金星！）
    p.save();
    p.translateRotate(hx - 1.2, hy - 0.4, penTiltDeg);
    const px = hx - 1.2;
    const py = hy - 0.4;
    // 笔尖锥体（朝左下 -9.2pt）
    p.draw(
      [
        { op: 'M', x: px - 3.6, y: py - 1.55 },
        { op: 'L', x: px - 9.0, y: py + 0.1 },
        { op: 'L', x: px - 3.6, y: py + 1.65 },
        { op: 'Z' },
      ],
      { fill: [255, 242, 214, 1], stroke: C.lineOuter, lw: 0.95 }
    );
    p.draw(
      [
        { op: 'M', x: px - 7.0, y: py - 0.5 },
        { op: 'L', x: px - 9.2, y: py + 0.1 },
        { op: 'L', x: px - 7.0, y: py + 0.65 },
        { op: 'Z' },
      ],
      { fill: pal.collarBot }
    );
    // 星空蓝渐变笔杆（朝右上 +13.2pt）
    p.draw([{ op: 'RRECT', x: px - 4.0, y: py - 1.75, w: 16.8, h: 3.5, r: 1.5 }], {
      grad: {
        type: 'linear',
        x1: px - 4,
        y1: py - 1.75,
        x2: px + 13,
        y2: py + 1.75,
        stops: [
          { p: 0.0, c: [46, 62, 106, 1] },
          { p: 0.6, c: [72, 126, 196, 1] },
          { p: 1.0, c: [112, 206, 242, 1] },
        ],
      },
      stroke: C.lineOuter,
      lw: 1.05,
    });
    // 鎏金笔箍
    p.draw([{ op: 'RRECT', x: px - 4.1, y: py - 1.8, w: 2.2, h: 3.6, r: 0.6 }], {
      fill: C.bowGoldLight,
      stroke: C.bowDark,
      lw: 0.65,
    });
    // 笔尾灵动闪烁的四芒星挂饰
    drawFourStarGem(p, px + 14.2, py, 0.45, [253, 224, 98, 1], 12);
    p.restore();

    // 3) 握住笔杆的圆润小肉爪（包裹在笔杆中段上方）
    const pawOps = [
      { op: 'M', x: hx - 3.8, y: hy - 2.6 },
      { op: 'C', c1x: hx - 5.4, c1y: hy - 0.6, c2x: hx - 5.0, c2y: hy + 2.8, x: hx - 2.6, y: hy + 3.8 },
      { op: 'Q', cx: hx - 0.6, cy: hy + 4.8, x: hx + 1.6, y: hy + 3.8 },
      { op: 'Q', cx: hx + 4.2, cy: hy + 4.2, x: hx + 5.2, y: hy + 2.0 },
      { op: 'C', c1x: hx + 6.0, c1y: hy - 0.6, c2x: hx + 4.4, c2y: hy - 3.4, x: hx + 1.4, y: hy - 3.5 },
      { op: 'Q', cx: hx - 1.4, cy: hy - 3.8, x: hx - 3.8, y: hy - 2.6 },
      { op: 'Z' },
    ];
    p.draw(pawOps, {
      grad: {
        type: 'linear',
        x1: hx,
        y1: hy - 3.6,
        x2: hx,
        y2: hy + 4.4,
        stops: [
          { p: 0.0, c: C.skinTop },
          { p: 1.0, c: [248, 212, 204, 1] },
        ],
      },
      stroke: C.lineSkin,
      lw: 1.18,
    });
    p.draw([{ op: 'OVAL', cx: hx - 0.4, cy: hy + 1.6, rx: 3.1, ry: 1.35 }], {
      fill: [255, 124, 144, 0.42],
    });
    p.draw(
      [
        { op: 'M', x: hx - 1.8, y: hy + 0.8 },
        { op: 'Q', cx: hx - 0.5, cy: hy + 2.6, x: hx + 1.2, y: hy + 2.2 },
      ],
      { stroke: [164, 96, 106, 0.55], lw: 0.82 }
    );

    p.restore();
    return;
  }

  p.save();
  p.translateRotate(hx, hy, rotDeg, scale * side, scale);

  if (pose === 'lap') {
    const ops = [
      { op: 'M', x: hx - 2.2, y: hy - 7.5 },
      { op: 'C', c1x: hx - 2.8, c1y: hy - 3.2, c2x: hx - 4.3, c2y: hy - 0.6, x: hx - 4.0, y: hy + 2.0 },
      { op: 'Q', cx: hx - 3.3, cy: hy + 3.6, x: hx - 2.0, y: hy + 3.1 },
      { op: 'Q', cx: hx - 1.4, cy: hy + 5.2, x: hx - 0.1, y: hy + 5.0 },
      { op: 'Q', cx: hx + 1.1, cy: hy + 5.6, x: hx + 2.2, y: hy + 4.5 },
      { op: 'Q', cx: hx + 3.5, cy: hy + 4.4, x: hx + 3.9, y: hy + 2.6 },
      { op: 'C', c1x: hx + 4.3, c1y: hy + 0.2, c2x: hx + 2.8, c2y: hy - 3.0, x: hx + 2.2, y: hy - 7.5 },
      { op: 'Z' },
    ];
    p.draw(ops, { fill: C.skinTop, stroke: C.lineSkin, lw: 1.18 });
    p.draw([{ op: 'OVAL', cx: hx + 0.4, cy: hy + 3.5, rx: 2.6, ry: 1.4 }], { fill: [255, 128, 146, 0.38] });
  } else if (pose === 'cheek') {
    const ops = [
      { op: 'M', x: hx - 2.3, y: hy + 5.5 },
      { op: 'C', c1x: hx - 4.2, c1y: hy + 2.8, c2x: hx - 4.5, c2y: hy - 2.2, x: hx - 2.6, y: hy - 4.6 },
      { op: 'Q', cx: hx - 1.6, cy: hy - 5.8, x: hx - 0.5, y: hy - 4.6 },
      { op: 'Q', cx: hx + 0.6, cy: hy - 5.9, x: hx + 1.6, y: hy - 4.4 },
      { op: 'Q', cx: hx + 2.8, cy: hy - 5.2, x: hx + 3.4, y: hy - 3.4 },
      { op: 'C', c1x: hx + 4.4, c1y: hy - 0.8, c2x: hx + 3.8, c2y: hy + 3.2, x: hx + 2.2, y: hy + 5.5 },
      { op: 'Z' },
    ];
    p.draw(ops, { fill: C.skinTop, stroke: C.lineSkin, lw: 1.18 });
    p.draw([{ op: 'OVAL', cx: hx + 0.3, cy: hy - 2.8, rx: 2.6, ry: 1.4 }], { fill: [255, 128, 146, 0.38] });
  } else if (pose === 'paw_tap') {
    const ops = [
      { op: 'M', x: hx - 3.6, y: hy - 5.0 },
      { op: 'C', c1x: hx - 4.8, c1y: hy - 1.5, c2x: hx - 5.2, c2y: hy + 1.8, x: hx - 3.8, y: hy + 3.4 },
      { op: 'Q', cx: hx - 2.2, cy: hy + 4.8, x: hx - 0.8, y: hy + 3.8 },
      { op: 'Q', cx: hx + 0.6, cy: hy + 5.0, x: hx + 2.0, y: hy + 3.8 },
      { op: 'Q', cx: hx + 3.8, cy: hy + 4.5, x: hx + 4.4, y: hy + 2.8 },
      { op: 'C', c1x: hx + 5.0, c1y: hy + 0.4, c2x: hx + 4.0, c2y: hy - 2.2, x: hx + 3.2, y: hy - 5.0 },
      { op: 'Z' },
    ];
    p.draw(ops, { fill: C.skinTop, stroke: C.lineSkin, lw: 1.18 });
    p.draw([{ op: 'OVAL', cx: hx + 0.4, cy: hy + 2.6, rx: 3.0, ry: 1.4 }], { fill: [255, 128, 146, 0.4] });
  } else if (pose === 'open_paw') {
    const ops = [
      { op: 'M', x: hx - 4.8, y: hy - 4.1 },
      { op: 'Q', cx: hx - 5.6, cy: hy - 7.2, x: hx - 2.5, y: hy - 6.2 },
      { op: 'Q', cx: hx - 1.4, cy: hy - 9.3, x: hx + 0.2, y: hy - 7.0 },
      { op: 'Q', cx: hx + 2.4, cy: hy - 9.0, x: hx + 3.0, y: hy - 5.9 },
      { op: 'Q', cx: hx + 6.8, cy: hy - 6.5, x: hx + 5.6, y: hy - 2.9 },
      { op: 'C', c1x: hx + 7.4, c1y: hy + 1.0, c2x: hx + 5.4, c2y: hy + 5.0, x: hx + 2.2, y: hy + 6.0 },
      { op: 'Q', cx: hx - 0.2, cy: hy + 7.2, x: hx - 2.8, y: hy + 5.7 },
      { op: 'C', c1x: hx - 5.8, c1y: hy + 4.2, c2x: hx - 6.5, c2y: hy + 0.5, x: hx - 4.8, y: hy - 4.1 },
      { op: 'Z' },
    ];
    p.draw(ops, {
      grad: {
        type: 'linear',
        x1: hx,
        y1: hy - 7,
        x2: hx,
        y2: hy + 6.5,
        stops: [
          { p: 0.0, c: C.skinTop },
          { p: 1.0, c: [250, 214, 205, 1] },
        ],
      },
      stroke: C.lineSkin,
      lw: 1.18,
    });
    for (const [tx, ty, rx, ry] of [
      [hx - 2.5, hy - 5.0, 1.25, 1.55],
      [hx + 0.2, hy - 6.4, 1.25, 1.6],
      [hx + 2.9, hy - 4.8, 1.2, 1.5],
    ]) {
      p.draw([{ op: 'OVAL', cx: tx, cy: ty, rx, ry }], { fill: [255, 244, 238, 1] });
    }
    p.draw([{ op: 'OVAL', cx: hx + 0.4, cy: hy + 2.1, rx: 3.4, ry: 2.3 }], {
      fill: [255, 126, 146, 0.40],
    });
    p.draw([{ op: 'OVAL', cx: hx + 0.2, cy: hy + 1.9, rx: 1.25, ry: 0.9 }], {
      fill: [255, 176, 184, 0.5],
    });
  } else if (pose === 'wall_grip') {
    p.draw([{ op: 'OVAL', cx: hx, cy: hy + 3.8, rx: 8.6, ry: 3.4 }], {
      fill: [18, 24, 42, 0.24],
    });
    const cuffPillow = [
      { op: 'M', x: hx - 8.4, y: hy - 2.2 },
      { op: 'C', c1x: hx - 8.8, c1y: hy - 6.8, c2x: hx + 8.8, c2y: hy - 6.8, x: hx + 8.4, y: hy - 2.2 },
      { op: 'Q', cx: hx, cy: hy - 0.6, x: hx - 8.4, y: hy - 2.2 },
      { op: 'Z' },
    ];
    p.draw(cuffPillow, {
      fill: pal.capeTop,
      stroke: C.lineOuter,
      lw: 1.18,
    });
    p.save();
    p.clip(cuffPillow);
    p.draw(
      [
        { op: 'M', x: hx - 8.8, y: hy - 3.3 },
        { op: 'Q', cx: hx, cy: hy - 1.9, x: hx + 8.8, y: hy - 3.3 },
      ],
      { stroke: pal.collarTop, lw: 2.3 }
    );
    p.draw(
      [
        { op: 'M', x: hx - 8.4, y: hy - 3.3 },
        { op: 'Q', cx: hx, cy: hy - 1.9, x: hx + 8.4, y: hy - 3.3 },
      ],
      { stroke: pal.collarTrim, lw: 0.72 }
    );
    p.restore();

    const gripOps = [
      { op: 'M', x: hx - 6.6, y: hy - 2.2 },
      { op: 'Q', cx: hx, cy: hy - 4.8, x: hx + 6.6, y: hy - 2.2 },
      { op: 'C', c1x: hx + 7.8, c1y: hy + 0.2, c2x: hx + 7.4, c2y: hy + 3.9, x: hx + 5.4, y: hy + 5.5 },
      { op: 'Q', cx: hx + 4.0, cy: hy + 6.8, x: hx + 2.6, y: hy + 5.3 },
      { op: 'Q', cx: hx + 1.3, cy: hy + 7.2, x: hx, y: hy + 5.5 },
      { op: 'Q', cx: hx - 1.3, cy: hy + 7.2, x: hx - 2.6, y: hy + 5.3 },
      { op: 'Q', cx: hx - 4.0, cy: hy + 6.8, x: hx - 5.4, y: hy + 5.5 },
      { op: 'C', c1x: hx - 7.4, c1y: hy + 3.9, c2x: hx - 7.8, c2y: hy + 0.2, x: hx - 6.6, y: hy - 2.2 },
      { op: 'Z' },
    ];
    p.draw(gripOps, {
      grad: {
        type: 'linear',
        x1: hx,
        y1: hy - 4.5,
        x2: hx,
        y2: hy + 6.8,
        stops: [
          { p: 0.0, c: C.skinTop },
          { p: 0.68, c: [255, 234, 224, 1] },
          { p: 1.0, c: [244, 198, 192, 1] },
        ],
      },
      stroke: C.lineSkin,
      lw: 1.22,
    });
    p.draw([{ op: 'OVAL', cx: hx, cy: hy + 2.9, rx: 4.9, ry: 1.85 }], {
      fill: [255, 124, 144, 0.42],
    });
    p.draw([{ op: 'OVAL', cx: hx - 1.8, cy: hy + 0.2, rx: 2.2, ry: 0.9 }], {
      fill: [255, 255, 255, 0.55],
    });
    p.draw(
      [
        { op: 'M', x: hx - 2.5, y: hy + 2.1 },
        { op: 'L', x: hx - 2.6, y: hy + 5.1 },
        { op: 'M', x: hx, y: hy + 2.3 },
        { op: 'L', x: hx, y: hy + 5.4 },
        { op: 'M', x: hx + 2.5, y: hy + 2.1 },
        { op: 'L', x: hx + 2.6, y: hy + 5.1 },
      ],
      { stroke: [164, 96, 106, 0.55], lw: 0.85 }
    );
  } else if (pose === 'cup_star') {
    const ops = [
      { op: 'M', x: hx - 2.2, y: hy + 5.5 },
      { op: 'C', c1x: hx - 4.4, c1y: hy + 3.0, c2x: hx - 5.2, c2y: hy - 0.8, x: hx - 3.0, y: hy - 3.2 },
      { op: 'Q', cx: hx - 1.2, cy: hy - 4.5, x: hx + 0.8, y: hy - 3.0 },
      { op: 'Q', cx: hx + 3.2, cy: hy - 3.8, x: hx + 4.0, y: hy - 1.8 },
      { op: 'C', c1x: hx + 4.6, c1y: hy + 0.6, c2x: hx + 3.2, c2y: hy + 3.5, x: hx + 1.8, y: hy + 5.5 },
      { op: 'Z' },
    ];
    p.draw(ops, { fill: C.skinTop, stroke: C.lineSkin, lw: 1.18 });
    p.draw([{ op: 'OVAL', cx: hx + 0.4, cy: hy - 1.8, rx: 2.4, ry: 1.3 }], { fill: [255, 128, 146, 0.36] });
  } else if (pose === 'mug_hug') {
    const ops = [
      { op: 'M', x: hx - 3.4, y: hy - 3.8 },
      { op: 'C', c1x: hx - 4.6, c1y: hy - 1.2, c2x: hx - 4.5, c2y: hy + 2.6, x: hx - 2.8, y: hy + 4.4 },
      { op: 'Q', cx: hx + 0.4, cy: hy + 5.2, x: hx + 3.2, y: hy + 3.6 },
      { op: 'Q', cx: hx + 4.8, cy: hy + 2.2, x: hx + 3.8, y: hy + 0.4 },
      { op: 'Q', cx: hx + 4.9, cy: hy - 1.2, x: hx + 3.4, y: hy - 2.6 },
      { op: 'Q', cx: hx + 1.2, cy: hy - 4.4, x: hx - 3.4, y: hy - 3.8 },
      { op: 'Z' },
    ];
    p.draw(ops, {
      grad: {
        type: 'linear',
        x1: hx - 3,
        y1: hy - 4,
        x2: hx + 4,
        y2: hy + 4.5,
        stops: [
          { p: 0.0, c: C.skinTop },
          { p: 1.0, c: [252, 218, 208, 1] },
        ],
      },
      stroke: C.lineSkin,
      lw: 1.18,
    });
    p.draw([{ op: 'OVAL', cx: hx + 0.8, cy: hy + 0.6, rx: 2.4, ry: 1.4 }], {
      fill: [255, 128, 146, 0.42],
    });
  }
  p.restore();
}

function drawFrogClosure(p, x, y, color, center = C.bowGoldLight) {
  p.draw(
    [
      { op: 'M', x: x - 3.4, y },
      { op: 'Q', cx: x - 2.5, cy: y - 1.5, x: x - 1.2, y: y - 0.3 },
      { op: 'Q', cx: x, cy: y - 1.8, x: x + 1.2, y: y - 0.3 },
      { op: 'Q', cx: x + 2.5, cy: y - 1.5, x: x + 3.4, y },
    ],
    { stroke: color, lw: 1.0 }
  );
  for (const sgn of [-1, 1]) {
    p.draw([{ op: 'OVAL', cx: x + sgn * 2.1, cy: y - 0.25, rx: 0.9, ry: 0.75 }], {
      fill: color,
      stroke: C.lineOuter,
      lw: 0.35,
    });
  }
  p.draw([{ op: 'OVAL', cx: x, cy: y + 0.1, rx: 0.82, ry: 0.72 }], {
    fill: center,
    stroke: color,
    lw: 0.4,
  });
}

function drawJadeDisc(p, x, y, r, pal) {
  p.draw([{ op: 'OVAL', cx: x, cy: y, rx: r, ry: r }], {
    fill: [127, 169, 155, 1],
    stroke: pal.bowLight,
    lw: 0.9,
  });
  p.draw([{ op: 'OVAL', cx: x, cy: y, rx: r * 0.42, ry: r * 0.42 }], {
    stroke: [226, 246, 235, 0.82],
    lw: 0.55,
  });
}

function drawCrescentCharm(p, x, y, scale, gold = [224, 176, 90, 1], dark = [116, 76, 36, 1]) {
  p.draw(
    [
      { op: 'M', x: x + 1.8 * scale, y: y - 3.8 * scale },
      { op: 'C', c1x: x - 2.8 * scale, c1y: y - 3.4 * scale, c2x: x - 2.8 * scale, c2y: y + 3.4 * scale, x: x + 1.8 * scale, y: y + 3.8 * scale },
      { op: 'C', c1x: x - 0.4 * scale, c1y: y + 1.7 * scale, c2x: x - 0.4 * scale, c2y: y - 1.7 * scale, x: x + 1.8 * scale, y: y - 3.8 * scale },
      { op: 'Z' },
    ],
    { fill: gold, stroke: dark, lw: 0.55 }
  );
}

function drawTassel(p, x, y, length, color, dark) {
  p.draw([{ op: 'OVAL', cx: x, cy: y + 0.5, rx: 1.0, ry: 0.9 }], {
    fill: color,
    stroke: dark,
    lw: 0.4,
  });
  for (const offset of [-1.1, 0, 1.1]) {
    p.draw(
      [
        { op: 'M', x: x + offset * 0.65, y: y + 1.2 },
        { op: 'Q', cx: x + offset * 1.25, cy: y + length * 0.55, x: x + offset * 1.55, y: y + length },
      ],
      { stroke: color, lw: 0.75 }
    );
  }
}

function drawGoldBell(p, x, y, scale = 1) {
  const gold = [228, 176, 82, 1];
  const dark = [112, 74, 34, 1];
  p.draw(
    [
      { op: 'M', x: x - 2.4 * scale, y: y - 1.4 * scale },
      { op: 'Q', cx: x, cy: y - 3.2 * scale, x: x + 2.4 * scale, y: y - 1.4 * scale },
      { op: 'Q', cx: x + 2.7 * scale, cy: y + 1.2 * scale, x: x + 2.0 * scale, y: y + 2.1 * scale },
      { op: 'Q', cx: x, cy: y + 2.8 * scale, x: x - 2.0 * scale, y: y + 2.1 * scale },
      { op: 'Q', cx: x - 2.7 * scale, cy: y + 1.2 * scale, x: x - 2.4 * scale, y: y - 1.4 * scale },
      { op: 'Z' },
    ],
    { fill: gold, stroke: dark, lw: 0.6 }
  );
  p.draw([{ op: 'OVAL', cx: x, cy: y + 2.6 * scale, rx: 0.75 * scale, ry: 0.75 * scale }], {
    fill: dark,
  });
}

function drawLanternCharm(p, x, y, scale = 1) {
  const red = [190, 48, 42, 1];
  const gold = [240, 188, 92, 1];
  p.draw([{ op: 'RRECT', x: x - 2.2 * scale, y: y - 2.2 * scale, w: 4.4 * scale, h: 5.1 * scale, r: 1.5 * scale }], {
    fill: red,
    stroke: gold,
    lw: 0.55,
  });
  p.draw(
    [
      { op: 'M', x: x - 1.9 * scale, y: y - 2.8 * scale },
      { op: 'L', x: x + 1.9 * scale, y: y - 2.8 * scale },
      { op: 'M', x: x - 1.4 * scale, y: y + 3.1 * scale },
      { op: 'L', x: x + 1.4 * scale, y: y + 3.1 * scale },
    ],
    { stroke: gold, lw: 0.55 }
  );
  p.draw(
    [
      { op: 'M', x, y: y + 3.4 * scale },
      { op: 'L', x, y: y + 6.0 * scale },
    ],
    { stroke: gold, lw: 0.55 }
  );
  p.draw(
    [
      { op: 'M', x: x - 1.1 * scale, y: y + 5.4 * scale },
      { op: 'L', x, y: y + 7.0 * scale },
      { op: 'L', x: x + 1.1 * scale, y: y + 5.4 * scale },
    ],
    { stroke: red, lw: 0.55 }
  );
}

function drawKoiMotif(p, x, y, scale = 1) {
  const orange = [232, 126, 56, 1];
  const gold = [248, 198, 108, 1];
  p.draw(
    [
      { op: 'M', x: x - 4.4 * scale, y },
      { op: 'C', c1x: x - 2.0 * scale, c1y: y - 3.2 * scale, c2x: x + 2.2 * scale, c2y: y - 2.7 * scale, x: x + 3.8 * scale, y: y - 0.2 * scale },
      { op: 'C', c1x: x + 2.3 * scale, c1y: y + 2.5 * scale, c2x: x - 2.0 * scale, c2y: y + 3.0 * scale, x: x - 4.4 * scale, y },
      { op: 'Z' },
    ],
    { fill: orange, stroke: [142, 61, 28, 1], lw: 0.55 }
  );
  p.draw(
    [
      { op: 'M', x: x - 4.2 * scale, y },
      { op: 'L', x: x - 6.6 * scale, y: y - 2.0 * scale },
      { op: 'L', x: x - 6.1 * scale, y },
      { op: 'L', x: x - 6.6 * scale, y: y + 2.0 * scale },
      { op: 'Z' },
    ],
    { fill: gold, stroke: [142, 61, 28, 1], lw: 0.45 }
  );
  p.draw([{ op: 'OVAL', cx: x + 1.8 * scale, cy: y - 0.8 * scale, rx: 0.55 * scale, ry: 0.55 * scale }], {
    fill: [54, 36, 28, 1],
  });
  for (const [sx, sy] of [[-1.4, -0.7], [0.4, -1.2], [1.0, 0.2]]) {
    p.draw(
      [
        { op: 'M', x: x + sx * scale, y: y + sy * scale },
        { op: 'Q', cx: x + (sx + 1.1) * scale, cy: y + (sy - 0.9) * scale, x: x + (sx + 2.2) * scale, y: y + sy * scale },
      ],
      { stroke: [255, 213, 132, 0.82], lw: 0.38 }
    );
  }
  p.draw(
    [
      { op: 'M', x: x + 2.8 * scale, y: y + 0.2 * scale },
      { op: 'Q', cx: x + 4.2 * scale, cy: y - 1.5 * scale, x: x + 5.0 * scale, y: y - 0.4 * scale },
      { op: 'Q', cx: x + 4.1 * scale, cy: y + 1.5 * scale, x: x + 2.4 * scale, y: y + 0.8 * scale },
    ],
    { stroke: [255, 226, 155, 0.72], lw: 0.4 }
  );
}

function drawConstellationPatch(p, x, y, r, gold = [222, 176, 96, 1]) {
  p.draw([{ op: 'OVAL', cx: x, cy: y, rx: r, ry: r }], {
    fill: [20, 36, 49, 0.62],
    stroke: gold,
    lw: 0.7,
  });
  const pts = [
    [-0.45, -0.22],
    [-0.08, -0.58],
    [0.34, -0.12],
    [0.18, 0.42],
    [-0.32, 0.34],
  ];
  p.draw(
    pts.map(([dx, dy], index) => ({
      op: index === 0 ? 'M' : 'L',
      x: x + dx * r,
      y: y + dy * r,
    })),
    { stroke: [232, 196, 122, 0.62], lw: 0.45 }
  );
  p.draw([{ op: 'L', x: x + pts[0][0] * r, y: y + pts[0][1] * r }], {
    stroke: [232, 196, 122, 0.62],
    lw: 0.45,
  });
  for (const [dx, dy] of pts) {
    drawFourStarGem(p, x + dx * r, y + dy * r, 0.08, [245, 215, 145, 1], 0);
  }
}

function drawCloudScroll(p, x, y, scale = 1, color = [248, 240, 213, 0.7]) {
  p.draw(
    [
      { op: 'M', x: x - 5.8 * scale, y },
      { op: 'C', c1x: x - 5.8 * scale, c1y: y - 2.6 * scale, c2x: x - 2.4 * scale, c2y: y - 2.8 * scale, x: x - 1.4 * scale, y: y - 0.7 * scale },
      { op: 'C', c1x: x - 0.4 * scale, c1y: y - 3.0 * scale, c2x: x + 3.8 * scale, c2y: y - 2.8 * scale, x: x + 5.8 * scale, y },
    ],
    { stroke: color, lw: 0.65 }
  );
  p.draw(
    [
      { op: 'M', x: x - 4.4 * scale, y: y + 2.0 * scale },
      { op: 'Q', cx: x - 1.0 * scale, cy: y + 0.4 * scale, x: x + 3.6 * scale, y: y + 1.8 * scale },
    ],
    { stroke: color, lw: 0.5 }
  );
}

function drawGoldWaveBand(p, x0, x1, y, amplitude, color, step = 5.2, lw = 0.72) {
  if (Math.abs(x1 - x0) < 0.5) return;
  const dir = x1 >= x0 ? 1 : -1;
  const span = Math.abs(x1 - x0);
  const count = Math.max(1, Math.round(span / step));
  const dx = (x1 - x0) / count;
  const ops = [{ op: 'M', x: x0, y }];
  for (let i = 0; i < count; i++) {
    const sx = x0 + dx * i;
    ops.push({
      op: 'Q',
      cx: sx + dx * 0.5,
      cy: y - (i % 2 === 0 ? amplitude : amplitude * 0.25),
      x: sx + dx,
      y,
    });
  }
  p.draw(ops, { stroke: color, lw });
  return dir;
}

function drawJadeFlower(p, x, y, scale = 1, petal = [215, 237, 229, 0.98], rim = [112, 82, 40, 1]) {
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 - Math.PI * 0.5;
    p.draw(
      [
        {
          op: 'OVAL',
          cx: x + Math.cos(a) * 2.6 * scale,
          cy: y + Math.sin(a) * 2.2 * scale,
          rx: 1.75 * scale,
          ry: 2.25 * scale,
          rot: a,
        },
      ],
      { fill: petal, stroke: rim, lw: 0.5 }
    );
  }
  p.draw([{ op: 'OVAL', cx: x, cy: y, rx: 1.25 * scale, ry: 1.25 * scale }], {
    fill: [246, 205, 107, 1],
    stroke: rim,
    lw: 0.48,
  });
}

function drawJadePendant(p, x, y, r) {
  const gold = [225, 178, 89, 1];
  const goldDark = [112, 76, 36, 1];
  p.draw([{ op: 'OVAL', cx: x, cy: y, rx: r + 0.9, ry: r + 0.9 }], {
    fill: gold,
    stroke: goldDark,
    lw: 0.68,
  });
  p.draw([{ op: 'OVAL', cx: x, cy: y, rx: r * 0.8, ry: r * 0.8 }], {
    fill: [154, 202, 176, 1],
    stroke: [238, 250, 231, 0.92],
    lw: 0.48,
  });
  drawFourStarGem(p, x, y - 0.1, Math.max(0.08, r * 0.055), [67, 118, 96, 1], 0);
}

function drawGuochaoCrane(p, x, y, scale = 1, facing = 1) {
  const cream = [252, 250, 239, 1];
  const ink = [105, 93, 78, 0.82];
  const gold = [207, 165, 82, 1];
  const red = [190, 60, 50, 1];
  p.save();
  p.translateRotate(x, y, 0, scale * facing, scale);
  p.draw(
    [
      { op: 'M', x: -1.2, y: 0.0 },
      { op: 'C', c1x: -6.2, c1y: -2.4, c2x: -10.8, c2y: -0.9, x: -12.6, y: -0.2 },
      { op: 'C', c1x: -9.0, c1y: 2.1, c2x: -4.3, c2y: 3.0, x: -1.0, y: 1.5 },
      { op: 'C', c1x: -2.8, c1y: 4.1, c2x: -6.4, c2y: 4.8, x: -8.2, y: 4.4 },
      { op: 'C', c1x: -5.1, c1y: 5.8, c2x: -1.7, c2y: 4.4, x: 0.9, y: 2.0 },
      { op: 'Z' },
    ],
    { fill: cream, stroke: ink, lw: 0.52 }
  );
  p.draw([{ op: 'OVAL', cx: 0.7, cy: 0.8, rx: 4.7, ry: 2.4, rot: (-10 * Math.PI) / 180 }], {
    fill: cream,
    stroke: ink,
    lw: 0.55,
  });
  p.draw(
    [
      { op: 'M', x: 3.2, y: -0.5 },
      { op: 'Q', cx: 7.0, cy: -4.1, x: 7.6, y: -8.4 },
      { op: 'L', x: 9.0, y: -8.5 },
      { op: 'Q', cx: 8.1, cy: -3.4, x: 4.4, y: 1.5 },
      { op: 'Z' },
    ],
    { fill: cream, stroke: ink, lw: 0.50 }
  );
  p.draw([{ op: 'OVAL', cx: 8.5, cy: -8.5, rx: 1.8, ry: 1.35, rot: (-12 * Math.PI) / 180 }], {
    fill: cream,
    stroke: ink,
    lw: 0.5,
  });
  p.draw([{ op: 'OVAL', cx: 8.1, cy: -9.5, rx: 0.65, ry: 0.48 }], { fill: red });
  p.draw(
    [
      { op: 'M', x: 10.1, y: -8.6 },
      { op: 'L', x: 12.5, y: -7.7 },
      { op: 'L', x: 10.0, y: -7.6 },
      { op: 'Z' },
    ],
    { fill: gold, stroke: [136, 91, 36, 1], lw: 0.38 }
  );
  p.draw([{ op: 'OVAL', cx: 9.0, cy: -9.1, rx: 0.38, ry: 0.38 }], { fill: [36, 34, 30, 1] });
  p.draw(
    [
      { op: 'M', x: -0.8, y: 2.7 },
      { op: 'L', x: -2.5, y: 7.2 },
      { op: 'M', x: 1.8, y: 2.5 },
      { op: 'L', x: 1.1, y: 7.1 },
    ],
    { stroke: [178, 139, 72, 0.9], lw: 0.52 }
  );
  p.restore();
}

function drawGuochaoUpperRobe(p, cx, dy, skinLook) {
  const pal = skinLook.palette;
  const yNeck = 119.2 + dy;
  const yShoulder = 124.0 + dy;
  const y0 = 122.2 + dy;
  const yWaist = 143.2 + dy;
  const y1 = 155.6 + dy;
  // 19° 自然溜肩贝塞尔 + 17.4pt A 字收腰剪裁
  const bodyOps = [
    { op: 'M', x: cx - 6.4, y: yNeck },
    { op: 'Q', cx, cy: yNeck - 0.6, x: cx + 6.4, y: yNeck },
    { op: 'C', c1x: cx + 12.2, c1y: yNeck + 0.8, c2x: cx + 17.2, c2y: yShoulder - 2.1, x: cx + 19.8, y: yShoulder },
    { op: 'C', c1x: cx + 18.8, c1y: y0 + 11.4, c2x: cx + 17.4, c2y: yWaist - 3.6, x: cx + 17.4, y: yWaist },
    { op: 'Q', cx: cx + 18.4, cy: yWaist + 6.8, x: cx + 20.6, y: y1 },
    { op: 'Q', cx, cy: y1 + 2.8, x: cx - 20.6, y: y1 },
    { op: 'Q', cx: cx - 18.4, cy: yWaist + 6.8, x: cx - 17.4, y: yWaist },
    { op: 'C', c1x: cx - 17.4, c1y: yWaist - 3.6, c2x: cx - 18.8, c2y: y0 + 11.4, x: cx - 19.8, y: yShoulder },
    { op: 'C', c1x: cx - 17.2, c1y: yShoulder - 2.1, c2x: cx - 12.2, c2y: yNeck + 0.8, x: cx - 6.4, y: yNeck },
    { op: 'Z' },
  ];

  const robeGrad = skinLook.id === 'qingci'
    ? {
        type: 'linear',
        x1: cx - 21,
        y1: y0,
        x2: cx + 19,
        y2: y1,
        stops: [
          { p: 0.0, c: [255, 254, 249, 1] },
          { p: 0.56, c: [245, 250, 240, 1] },
          { p: 1.0, c: [214, 234, 219, 1] },
        ],
      }
    : skinLook.id === 'jinli'
      ? {
          type: 'linear',
          x1: cx - 22,
          y1: y0,
          x2: cx + 20,
          y2: y1,
          stops: [
            { p: 0.0, c: [198, 62, 56, 1] },
            { p: 0.6, c: [152, 38, 43, 1] },
            { p: 1.0, c: [102, 21, 31, 1] },
          ],
        }
      : {
          type: 'linear',
          x1: cx - 22,
          y1: y0,
          x2: cx + 20,
          y2: y1,
          stops: [
            { p: 0.0, c: [60, 84, 95, 1] },
            { p: 0.6, c: [32, 56, 68, 1] },
            { p: 1.0, c: [17, 36, 47, 1] },
          ],
        };

  p.draw(bodyOps, { grad: robeGrad });
  p.save();
  p.clip(bodyOps);
  // 左上 35° 丝绸柔光高光带 + 右下体块背光阴影
  p.draw(
    [
      { op: 'M', x: cx - 19.8, y: yShoulder - 1 },
      { op: 'Q', cx: cx - 7.5, cy: y0 + 5, x: cx - 2.0, y: y0 + 14 },
      { op: 'Q', cx: cx - 10.5, cy: yWaist + 2, x: cx - 17.8, y: yWaist + 4 },
      { op: 'Z' },
    ],
    { blend: 'screen', fill: [255, 255, 255, skinLook.id === 'qingci' ? 0.28 : 0.16] }
  );
  p.draw(
    [
      { op: 'M', x: cx + 19.8, y: yShoulder + 4 },
      { op: 'C', c1x: cx + 14.2, c1y: y0 + 15, c2x: cx + 13.8, c2y: y1 - 6, x: cx + 15.8, y: y1 },
      { op: 'L', x: cx + 22, y: y1 },
      { op: 'Z' },
    ],
    { blend: 'multiply', fill: [64, 52, 74, 0.16] }
  );
  p.draw(
    [
      { op: 'M', x: cx - 19.4, y: y1 - 1.45 },
      { op: 'Q', cx, cy: y1 + 1.1, x: cx + 19.4, y: y1 - 1.45 },
    ],
    { stroke: [230, 187, 100, 0.92], lw: 1.05 }
  );

  if (skinLook.id === 'qingci') {
    drawCloudScroll(p, cx - 13.5, y0 + 14.2, 0.78, [196, 219, 198, 0.82]);
    drawCloudScroll(p, cx + 14.5, y0 + 18.6, 0.65, [196, 219, 198, 0.72]);
    // 概念稿是白色交領，不是中央綠色直條；只保留極細的門襟與橫向盤扣。
    p.draw(
      [
        { op: 'M', x: cx - 8.6, y: y0 + 2.0 },
        { op: 'Q', cx: cx - 3.2, cy: y0 + 7.2, x: cx + 0.6, y: y0 + 13.7 },
        { op: 'Q', cx: cx + 3.2, cy: y0 + 19.3, x: cx + 1.9, y: y1 - 1.7 },
      ],
      { stroke: [74, 116, 99, 0.92], lw: 0.82 }
    );
    p.draw(
      [
        { op: 'M', x: cx + 8.7, y: y0 + 2.2 },
        { op: 'Q', cx: cx + 3.4, cy: y0 + 8.4, x: cx + 4.2, y: y1 - 1.8 },
      ],
      { stroke: [190, 207, 184, 0.92], lw: 0.58 }
    );
    p.draw(
      [
        { op: 'M', x: cx + 1.0, y: y0 + 8.4 },
        { op: 'Q', cx: cx + 2.0, cy: y0 + 17.0, x: cx + 2.2, y: y1 - 2.0 },
      ],
      { stroke: [216, 234, 215, 0.58], lw: 0.48 }
    );
    for (const y of [y0 + 13.3, y0 + 19.1, y0 + 24.9]) {
      drawFrogClosure(p, cx + 1.2, y, [64, 112, 94, 1], [221, 244, 224, 1]);
    }
    p.draw(
      [
        { op: 'M', x: cx + 0.8, y: y0 + 2.1 },
        { op: 'L', x: cx + 1.0, y: y0 + 3.8 },
      ],
      { stroke: [194, 151, 72, 0.92], lw: 0.55 }
    );
    drawJadePendant(p, cx + 0.9, y0 + 6.0, 2.65);
    p.draw(
      [
        { op: 'M', x: cx - 5.6, y: y0 + 22.2 },
        { op: 'Q', cx: cx - 8.9, cy: y0 + 19.8, x: cx - 9.9, y: y0 + 16.0 },
      ],
      { stroke: [207, 170, 89, 0.76], lw: 0.58 }
    );
    drawFourStarGem(p, cx - 10.1, y0 + 15.1, 0.10, [225, 188, 102, 0.82], 0);
    drawGoldWaveBand(p, cx - 17.8, cx + 17.8, y1 - 2.7, 0.8, [217, 170, 83, 0.88], 5.8, 0.6);
  } else if (skinLook.id === 'jinli') {
    const panelOps = [
      { op: 'M', x: cx + 2.2, y: y0 + 2.0 },
      { op: 'L', x: cx + 16.0, y: y0 + 4.5 },
      { op: 'Q', cx: cx + 19.0, cy: y0 + 10.8, x: cx + 17.8, y: y1 - 1.4 },
      { op: 'Q', cx: cx + 8.8, cy: y1 + 0.6, x: cx - 2.0, y: y1 - 1.0 },
      { op: 'Z' },
    ];
    p.draw(panelOps, {
      grad: {
        type: 'linear',
        x1: cx,
        y1: y0,
        x2: cx + 17,
        y2: y1,
        stops: [
          { p: 0.0, c: [255, 248, 230, 1] },
          { p: 0.58, c: [250, 228, 190, 1] },
          { p: 1.0, c: [239, 205, 151, 1] },
        ],
      },
      stroke: [159, 103, 36, 1],
      lw: 0.92,
    });
    p.save();
    p.clip(panelOps);
    drawGoldWaveBand(p, cx + 1.6, cx + 17.4, y1 - 4.2, 1.35, [205, 145, 58, 0.82], 4.4, 0.72);
    drawGoldWaveBand(p, cx + 1.6, cx + 17.4, y1 - 2.4, 1.1, [223, 170, 76, 0.55], 4.6, 0.55);
    p.draw([{ op: 'OVAL', cx: cx + 9.9, cy: y0 + 16.8, rx: 5.5, ry: 5.2 }], {
      fill: [255, 237, 202, 0.34],
      stroke: [211, 154, 65, 0.48],
      lw: 0.48,
    });
    drawKoiMotif(p, cx + 11.2, y0 + 18.7, 1.14);
    drawLanternCharm(p, cx + 6.6, y0 + 10.2, 0.92);
    p.restore();
    // 深紅大襟斜壓米色胸片；三顆金盤扣沿斜襟排列，而非垂直一排。
    p.draw(
      [
        { op: 'M', x: cx + 2.4, y: y0 + 1.8 },
        { op: 'L', x: cx + 6.0, y: y0 + 2.4 },
        { op: 'L', x: cx + 0.2, y: y1 - 1.2 },
        { op: 'L', x: cx - 2.8, y: y1 - 2.1 },
        { op: 'Z' },
      ],
      {
        grad: {
          type: 'linear',
          x1: cx + 4,
          y1: y0,
          x2: cx - 1,
          y2: y1,
          stops: [
            { p: 0, c: [177, 48, 45, 1] },
            { p: 1, c: [113, 25, 32, 1] },
          ],
        },
        stroke: [88, 22, 27, 0.95],
        lw: 0.72,
      }
    );
    p.draw(
      [
        { op: 'M', x: cx + 5.4, y: y0 + 2.4 },
        { op: 'L', x: cx - 0.4, y: y1 - 1.4 },
      ],
      { stroke: [249, 205, 119, 0.92], lw: 0.82 }
    );
    for (let i = 0; i < 3; i += 1) {
      drawFrogClosure(
        p,
        cx + 3.2 - i * 1.9,
        y0 + 11.7 + i * 5.7,
        [238, 184, 78, 1],
        [255, 231, 151, 1]
      );
    }
    p.draw(
      [
        { op: 'M', x: cx - 19, y: y0 + 15.0 },
        { op: 'Q', cx: cx - 14, cy: y0 + 10.5, x: cx - 8.4, y: y0 + 12.0 },
        { op: 'M', x: cx - 18.5, y: y0 + 19.5 },
        { op: 'Q', cx: cx - 13.0, cy: y0 + 15.0, x: cx - 7.3, y: y0 + 16.6 },
      ],
      { stroke: [238, 185, 91, 0.76], lw: 0.76 }
    );
    p.draw(
      [
        { op: 'M', x: cx - 2.1, y: y1 - 2.2 },
        { op: 'Q', cx: cx + 8.0, cy: y1 + 0.5, x: cx + 17.6, y: y1 - 2.2 },
      ],
      { stroke: [48, 30, 38, 0.92], lw: 2.2 }
    );
    p.draw(
      [
        { op: 'M', x: cx - 1.8, y: y1 - 2.2 },
        { op: 'Q', cx: cx + 8.0, cy: y1 + 0.4, x: cx + 17.2, y: y1 - 2.2 },
      ],
      { stroke: [238, 190, 96, 0.88], lw: 0.72 }
    );
    drawGoldWaveBand(p, cx - 18.2, cx - 5.5, y1 - 4.0, 1.1, [228, 173, 73, 0.7], 4.6, 0.62);
    p.draw(
      [
        { op: 'M', x: cx + 0.7, y: y0 + 2.4 },
        { op: 'C', c1x: cx + 7, c1y: y0 + 1.0, c2x: cx + 12, c2y: y0 + 2.0, x: cx + 16.2, y: y0 + 4.7 },
      ],
      { stroke: [247, 205, 121, 1], lw: 1.05 }
    );
  } else {
    drawCloudScroll(p, cx - 14.3, y0 + 16.0, 0.72, [215, 178, 99, 0.6]);
    p.draw(
      [
        { op: 'M', x: cx - 1.8, y: y0 + 3.0 },
        { op: 'C', c1x: cx - 0.6, c1y: y0 + 9.5, c2x: cx + 0.6, c2y: y0 + 20.0, x: cx - 0.2, y: y1 - 1.2 },
      ],
      { stroke: [226, 181, 92, 0.96], lw: 0.92 }
    );
    for (const y of [y0 + 12.6, y0 + 18.0, y0 + 23.2]) {
      drawFrogClosure(p, cx - 1.8, y, [231, 181, 84, 1], [255, 226, 143, 1]);
    }
    drawConstellationPatch(p, cx + 11.1, y0 + 16.4, 6.0, [232, 189, 103, 1]);
    for (const [sx, sy, ss] of [
      [cx + 3.4, y0 + 8.2, 0.14],
      [cx + 17.0, y0 + 9.4, 0.10],
      [cx - 13.2, y0 + 13.0, 0.12],
      [cx + 15.3, y0 + 24.2, 0.11],
    ]) {
      drawFourStarGem(p, sx, sy, ss, [238, 199, 116, 1], 0);
    }
    drawGoldWaveBand(p, cx - 18.4, cx + 18.2, y1 - 2.5, 0.9, [230, 181, 89, 0.76], 5.6, 0.62);
  }
  p.restore();
}

function drawGuochaoCollar(p, cx, topY, swayX, skinLook) {
  const pal = skinLook.palette;
  if (skinLook.id === 'qingci') {
    const underCollar = [
      { op: 'M', x: cx - 26.0, y: topY + 1.1 },
      { op: 'C', c1x: cx - 26.8, c1y: topY + 7.2, c2x: cx - 23.2, c2y: topY + 11.8, x: cx - 18.0, y: topY + 12.0 },
      { op: 'Q', cx: cx - 15.0, cy: topY + 14.2, x: cx - 11.0, y: topY + 10.4 },
      { op: 'Q', cx: cx - 7.0, cy: topY + 14.8, x: cx - 3.0, y: topY + 11.0 },
      { op: 'Q', cx: cx + 1.0, cy: topY + 16.9, x: cx + 5.0, y: topY + 11.0 },
      { op: 'Q', cx: cx + 9.0, cy: topY + 14.7, x: cx + 13.0, y: topY + 10.4 },
      { op: 'Q', cx: cx + 17.0, cy: topY + 14.0, x: cx + 19.0, y: topY + 11.8 },
      { op: 'C', c1x: cx + 23.8, c1y: topY + 11.4, c2x: cx + 27.0, c2y: topY + 6.7, x: cx + 26.0, y: topY + 1.1 },
      { op: 'Q', cx, cy: topY - 7.0, x: cx - 26.0, y: topY + 1.1 },
      { op: 'Z' },
    ];
    p.draw(underCollar, {
      grad: {
        type: 'linear',
        x1: cx,
        y1: topY - 2,
        x2: cx,
        y2: topY + 18,
        stops: [
          { p: 0.0, c: [236, 246, 234, 0.98] },
          { p: 0.58, c: [191, 219, 198, 0.96] },
          { p: 1.0, c: [142, 184, 160, 0.9] },
        ],
      },
      stroke: [86, 128, 107, 0.95],
      lw: 1.0,
    });
    p.draw(underCollar, {
      stroke: [215, 174, 92, 0.82],
      lw: 0.5,
    });
    const cloudCollar = [
      { op: 'M', x: cx - 24.5, y: topY + 1.2 },
      { op: 'C', c1x: cx - 25.5, c1y: topY + 7.2, c2x: cx - 20.5, c2y: topY + 12.4, x: cx - 13.8, y: topY + 13.1 },
      { op: 'Q', cx: cx - 8.4, cy: topY + 16.2, x: cx - 2.8, y: topY + 13.3 },
      { op: 'Q', cx, cy: topY + 18.8, x: cx + 3.0, y: topY + 13.2 },
      { op: 'Q', cx: cx + 8.8, cy: topY + 16.1, x: cx + 14.2, y: topY + 12.9 },
      { op: 'C', c1x: cx + 20.8, c1y: topY + 11.6, c2x: cx + 25.5, c2y: topY + 6.8, x: cx + 24.5, y: topY + 1.2 },
      { op: 'Q', cx, cy: topY - 5.8, x: cx - 24.5, y: topY + 1.2 },
      { op: 'Z' },
    ];
    p.draw(cloudCollar, {
      grad: {
        type: 'linear',
        x1: cx,
        y1: topY - 2,
        x2: cx,
        y2: topY + 16,
        stops: [
          { p: 0.0, c: [255, 254, 249, 0.98] },
          { p: 0.6, c: [242, 249, 239, 0.94] },
          { p: 1.0, c: [205, 228, 211, 0.86] },
        ],
      },
      stroke: C.lineOuter,
      lw: 1.12,
    });
    p.save();
    p.clip(cloudCollar);
    for (const sgn of [-1, 1]) {
      drawCloudScroll(p, cx + sgn * 15.5, topY + 9.4, 0.82, [177, 207, 184, 0.72]);
      drawCloudScroll(p, cx + sgn * 20.2, topY + 5.9, 0.56, [220, 238, 220, 0.88]);
    }
    p.restore();
    p.draw(cloudCollar, { stroke: C.lineOuter, lw: 1.12 });
    p.draw(
      [
        { op: 'M', x: cx - 8.0, y: topY + 2.8 },
        { op: 'Q', cx, cy: topY + 10.2, x: cx + 8.0, y: topY + 2.8 },
      ],
      { stroke: [70, 117, 99, 1], lw: 1.15 }
    );
    drawJadeFlower(p, cx - 22.4, topY + 7.8, 0.82);
    drawJadeFlower(p, cx + 22.4, topY + 7.8, 0.82);
    p.draw(
      [
        { op: 'M', x: cx - 8.2, y: topY + 4.2 },
        { op: 'Q', cx, cy: topY + 11.8, x: cx + 8.2, y: topY + 4.2 },
      ],
      { stroke: [239, 247, 232, 0.92], lw: 0.62 }
    );
  } else if (skinLook.id === 'jinli') {
    const standGrad = {
      type: 'linear',
      x1: cx,
      y1: topY - 1,
      x2: cx,
      y2: topY + 11,
      stops: [
        { p: 0.0, c: [181, 51, 47, 1] },
        { p: 1.0, c: [105, 22, 30, 1] },
      ],
    };
    for (const sgn of [-1, 1]) {
      p.draw(
        [
          { op: 'M', x: cx + sgn * 8.1, y: topY - 1.2 },
          { op: 'Q', cx: cx + sgn * 8.7, cy: topY + 5.2, x: cx + sgn * 3.7, y: topY + 8.3 },
          { op: 'L', x: cx, y: topY + 9.5 },
          { op: 'L', x: cx, y: topY + 5.5 },
          { op: 'Q', cx: cx + sgn * 4.2, cy: topY + 2.4, x: cx + sgn * 3.8, y: topY - 1.2 },
          { op: 'Z' },
        ],
        { grad: standGrad, stroke: C.lineOuter, lw: 0.98 }
      );
      p.draw(
        [
          { op: 'M', x: cx + sgn * 7.0, y: topY + 0.2 },
          { op: 'Q', cx: cx + sgn * 7.2, cy: topY + 4.4, x: cx + sgn * 3.3, y: topY + 6.9 },
        ],
        { stroke: [244, 198, 99, 1], lw: 0.72 }
      );
    }
    p.draw(
      [
        { op: 'M', x: cx, y: topY + 6.0 },
        { op: 'C', c1x: cx + 6.5, c1y: topY + 6.4, c2x: cx + 11.3, c2y: topY + 4.1, x: cx + 15.4, y: topY + 2.3 },
      ],
      { stroke: [247, 206, 120, 1], lw: 1.15 }
    );
    p.draw(
      [
        { op: 'M', x: cx + 0.2, y: topY + 9.2 },
        { op: 'L', x: cx + 15.6, y: topY + 4.0 },
        { op: 'L', x: cx + 17.2, y: topY + 5.6 },
        { op: 'L', x: cx + 0.8, y: topY + 11.0 },
        { op: 'Z' },
      ],
      { fill: [249, 224, 181, 0.98], stroke: [148, 91, 30, 1], lw: 0.64 }
    );
    p.draw([{ op: 'OVAL', cx: cx + 2.6, cy: topY + 10.2, rx: 1.25, ry: 1.25 }], {
      fill: [231, 178, 76, 1],
      stroke: [112, 74, 34, 1],
      lw: 0.45,
    });
    drawLanternCharm(p, cx + 18.4, topY + 8.4, 0.42);
  } else {
    const bandGrad = {
      type: 'linear',
      x1: cx,
      y1: topY - 1,
      x2: cx,
      y2: topY + 12,
      stops: [
        { p: 0.0, c: [56, 82, 94, 1] },
        { p: 1.0, c: [17, 38, 49, 1] },
      ],
    };
    // 奶油金內襯先露出，外層墨青交領右衽壓住左襟。
    p.draw(
      [
        { op: 'M', x: cx - 13.8, y: topY + 1.0 },
        { op: 'Q', cx: cx - 6.0, cy: topY + 8.4, x: cx - 1.2, y: topY + 12.8 },
        { op: 'L', x: cx + 1.4, y: topY + 15.1 },
        { op: 'Q', cx: cx + 8.7, cy: topY + 7.6, x: cx + 14.4, y: topY + 1.2 },
        { op: 'L', x: cx + 10.0, y: topY - 1.0 },
        { op: 'Q', cx: cx + 5.0, cy: topY + 4.5, x: cx + 0.4, y: topY + 8.7 },
        { op: 'Q', cx: cx - 5.0, cy: topY + 4.7, x: cx - 10.3, y: topY - 0.9 },
        { op: 'Z' },
      ],
      {
        grad: {
          type: 'linear',
          x1: cx,
          y1: topY,
          x2: cx,
          y2: topY + 13,
          stops: [
            { p: 0, c: [249, 236, 207, 1] },
            { p: 1, c: [214, 181, 114, 1] },
          ],
        },
        stroke: [101, 78, 47, 0.9],
        lw: 0.72,
      }
    );
    for (const [sgn, meetX, layer] of [[-1, cx + 2.0, 0], [1, cx - 2.4, 1]]) {
      p.draw(
        [
          { op: 'M', x: cx + sgn * 18.0, y: topY + 1.6 },
          { op: 'Q', cx: cx + sgn * 9.0, cy: topY + 4.0, x: meetX, y: topY + 13.3 + layer * 0.5 },
          { op: 'L', x: meetX + sgn * 2.8, y: topY + 15.4 + layer * 0.5 },
          { op: 'Q', cx: cx + sgn * 10.4, cy: topY + 7.2, x: cx + sgn * 18.8, y: topY + 2.4 },
          { op: 'Z' },
        ],
        { grad: bandGrad, stroke: C.lineOuter, lw: 1.02 }
      );
      p.draw(
        [
          { op: 'M', x: cx + sgn * 16.2, y: topY + 3.2 },
          { op: 'Q', cx: cx + sgn * 8.2, cy: topY + 5.3, x: meetX - sgn * 1.0, y: topY + 11.6 + layer * 0.5 },
        ],
        { stroke: [234, 193, 109, 0.94], lw: 0.86 }
      );
      p.draw(
        [
          { op: 'M', x: cx + sgn * 15.1, y: topY + 4.1 },
          { op: 'Q', cx: cx + sgn * 7.8, cy: topY + 6.0, x: meetX - sgn * 0.2, y: topY + 10.8 + layer * 0.5 },
        ],
        { stroke: [250, 232, 192, 0.82], lw: 0.55 }
      );
    }
    p.draw(
      [
        { op: 'M', x: cx - 8.6, y: topY + 0.9 },
        { op: 'Q', cx, cy: topY + 8.2, x: cx + 8.6, y: topY + 0.9 },
      ],
      { stroke: [58, 96, 108, 0.9], lw: 0.66 }
    );
  }
}

function drawGuochaoWaistOrnament(p, cx, dy, skinLook, swayX = 0, tableVisible = false) {
  const baseY = (tableVisible ? 161.7 : 154.2) + dy;
  const sash = skinLook.palette.bow;
  const sashDark = skinLook.palette.bowDark;
  const gold = [227, 180, 90, 1];
  const goldDark = [112, 76, 36, 1];

  if (!tableVisible) {
    const beltTop = skinLook.id === 'qingci'
      ? [92, 142, 122, 1]
      : skinLook.id === 'jinli'
        ? [136, 36, 44, 1]
        : [48, 118, 124, 1];
    const beltBot = skinLook.id === 'qingci'
      ? [56, 98, 82, 1]
      : skinLook.id === 'jinli'
        ? [88, 18, 26, 1]
        : [26, 78, 86, 1];
    const sashOps = [
      { op: 'M', x: cx - 17.6, y: baseY - 3.8 },
      { op: 'Q', cx, cy: baseY - 1.2, x: cx + 17.6, y: baseY - 3.8 },
      { op: 'L', x: cx + 18.2, y: baseY + 0.8 },
      { op: 'Q', cx, cy: baseY + 3.5, x: cx - 18.2, y: baseY + 0.8 },
      { op: 'Z' },
    ];
    p.draw(
      [
        { op: 'M', x: cx - 17.8, y: baseY + 0.9 },
        { op: 'Q', cx, cy: baseY + 4.3, x: cx + 17.8, y: baseY + 0.9 },
      ],
      { stroke: [52, 42, 66, 0.22], lw: 1.5 }
    );
    p.draw(sashOps, {
      grad: {
        type: 'linear',
        x1: cx - 16,
        y1: baseY - 3.8,
        x2: cx + 16,
        y2: baseY + 2.6,
        stops: [
          { p: 0.0, c: beltTop },
          { p: 1.0, c: beltBot },
        ],
      },
      stroke: goldDark,
      lw: 0.82,
    });
    p.draw(
      [
        { op: 'M', x: cx - 16.6, y: baseY - 2.8 },
        { op: 'Q', cx, cy: baseY - 0.3, x: cx + 16.6, y: baseY - 2.8 },
      ],
      { stroke: skinLook.id === 'qingci' ? [198, 228, 204, 0.72] : [242, 204, 114, 0.78], lw: 0.82 }
    );
  }

  if (skinLook.id === 'qingci') {
    const bx = cx + 15.4 + swayX * 0.45;
    const by = baseY + 2.8;
    p.draw(
      [
        { op: 'M', x: bx - 1.0, y: by - 0.4 },
        { op: 'C', c1x: bx - 8.4, c1y: by - 6.0, c2x: bx - 9.8, c2y: by + 2.8, x: bx - 1.4, y: by + 2.4 },
        { op: 'M', x: bx + 0.8, y: by - 0.4 },
        { op: 'C', c1x: bx + 7.8, c1y: by - 5.2, c2x: bx + 8.4, c2y: by + 2.9, x: bx + 1.5, y: by + 2.4 },
      ],
      { fill: [99, 148, 124, 0.94], stroke: goldDark, lw: 0.72 }
    );
    p.draw([{ op: 'OVAL', cx: bx, cy: by + 0.5, rx: 2.6, ry: 2.35 }], {
      fill: [177, 215, 186, 1],
      stroke: goldDark,
      lw: 0.52,
    });
    p.draw(
      [
        { op: 'M', x: bx - 1.0, y: by + 2.0 },
        { op: 'Q', cx: bx - 3.3, cy: by + 9.5, x: bx - 4.8, y: by + 17.1 },
        { op: 'L', x: bx - 2.8, y: by + 16.1 },
        { op: 'M', x: bx + 1.0, y: by + 2.1 },
        { op: 'Q', cx: bx + 3.2, cy: by + 9.2, x: bx + 4.5, y: by + 16.6 },
        { op: 'L', x: bx + 2.8, y: by + 15.7 },
      ],
      { fill: [177, 215, 186, 0.72], stroke: [83, 128, 111, 0.9], lw: 0.62 }
    );
    p.draw(
      [
        { op: 'M', x: bx + 2.0, y: by + 2.3 },
        { op: 'L', x: bx + 2.6, y: by + 6.1 },
      ],
      { stroke: [212, 166, 78, 0.92], lw: 0.62 }
    );
    drawCrescentCharm(p, bx + 2.8, by + 9.3, 0.72, gold, goldDark);
    drawFourStarGem(p, bx + 2.6, by + 15.0, 0.18, [238, 199, 112, 1], 0);
    drawTassel(p, bx + 3.1, by + 16.5, 4.6, [182, 214, 190, 0.82], [82, 122, 106, 0.92]);
  } else if (skinLook.id === 'jinli') {
    const bx = cx + 9.6 + swayX * 0.35;
    const by = baseY + 1.6;
    drawFrogClosure(p, bx, by, [237, 187, 88, 1], [255, 229, 145, 1]);
    p.draw(
      [
        { op: 'M', x: bx - 3.6, y: by + 0.8 },
        { op: 'C', c1x: bx - 6.2, c1y: by + 2.8, c2x: bx - 4.1, c2y: by + 6.1, x: bx - 0.8, y: by + 3.0 },
        { op: 'M', x: bx + 3.6, y: by + 0.8 },
        { op: 'C', c1x: bx + 6.2, c1y: by + 2.8, c2x: bx + 4.1, c2y: by + 6.1, x: bx + 0.8, y: by + 3.0 },
      ],
      { fill: [228, 173, 73, 1], stroke: goldDark, lw: 0.58 }
    );
    drawJadeDisc(p, bx, by + 6.8, 3.55, skinLook.palette);
    p.draw(
      [
        { op: 'M', x: bx, y: by + 10.2 },
        { op: 'L', x: bx, y: by + 11.4 },
      ],
      { stroke: gold, lw: 0.62 }
    );
    drawGoldBell(p, bx, by + 13.8, 0.92);
    drawTassel(p, bx, by + 16.1, 8.6, [192, 47, 43, 1], [105, 24, 29, 1]);
  } else {
    const bx = cx + 9.2 + swayX * 0.35;
    const by = baseY + 1.3;
    drawFrogClosure(p, bx, by, [237, 187, 88, 1], [255, 229, 145, 1]);
    p.draw(
      [
        { op: 'M', x: bx - 1.3, y: by + 1.6 },
        { op: 'Q', cx: bx - 3.0, cy: by + 10.4, x: bx - 2.7, y: by + 18.4 },
        { op: 'L', x: bx, y: by + 17.3 },
        { op: 'L', x: bx + 2.7, y: by + 18.0 },
        { op: 'Q', cx: bx + 2.6, cy: by + 9.8, x: bx + 1.2, y: by + 1.6 },
        { op: 'Z' },
      ],
      { fill: [42, 111, 112, 1], stroke: [16, 61, 68, 0.95], lw: 0.68 }
    );
    p.draw(
      [
        { op: 'M', x: bx + 1.2, y: by + 1.8 },
        { op: 'L', x: bx + 6.4, y: by + 5.2 },
        { op: 'M', x: bx + 1.8, y: by + 3.2 },
        { op: 'L', x: bx + 7.1, y: by + 7.0 },
      ],
      { stroke: gold, lw: 0.62 }
    );
    const vx = bx + 8.1;
    const vy = by + 9.2;
    p.draw(
      [
        { op: 'M', x: vx - 1.7, y: vy - 2.8 },
        { op: 'L', x: vx + 1.7, y: vy - 2.8 },
        { op: 'L', x: vx + 2.0, y: vy - 1.7 },
        { op: 'C', c1x: vx + 2.9, c1y: vy + 1.8, c2x: vx + 1.2, c2y: vy + 6.2, x: vx, y: vy + 6.7 },
        { op: 'C', c1x: vx - 1.2, c1y: vy + 6.2, c2x: vx - 2.9, c2y: vy + 1.8, x: vx - 2.0, y: vy - 1.7 },
        { op: 'Z' },
      ],
      {
        fill: [147, 205, 220, 0.76],
        stroke: [212, 170, 86, 1],
        lw: 0.72,
      }
    );
    p.draw(
      [
        { op: 'M', x: vx - 1.2, y: vy + 0.1 },
        { op: 'Q', cx: vx - 0.2, cy: vy + 2.8, x: vx + 0.8, y: vy + 4.7 },
      ],
      { stroke: [245, 250, 246, 0.8], lw: 0.52 }
    );
    drawFourStarGem(p, vx, vy + 1.8, 0.13, [238, 199, 112, 1], 0);
    p.draw([{ op: 'RRECT', x: vx - 1.7, y: vy - 4.1, w: 3.4, h: 1.7, r: 0.7 }], {
      fill: [225, 180, 89, 1],
      stroke: goldDark,
      lw: 0.45,
    });
  }
}

function drawSailorCollarAndBow(p, cx, topY, swayX = 0, skinLook = look) {
  const pal = skinLook.palette;
  if (skinLook.id !== 'classic') {
    drawGuochaoCollar(p, cx, topY, swayX, skinLook);
    return;
  }
  p.draw(
    [
      { op: 'M', x: cx - 18.5, y: topY + 2 },
      { op: 'Q', cx, cy: topY + 20, x: cx + 18.5, y: topY + 2 },
      { op: 'Z' },
    ],
    { blend: 'multiply', fill: C.capeMulShade }
  );

  // 水手领 V 字前襟内的自然暖肤颈窝（位于领片之下、上衣之上，避免颈块压盖领结！）
  p.draw(
    [
      { op: 'M', x: cx - 11.8, y: topY - 1.2 },
      { op: 'L', x: cx + 11.8, y: topY - 1.2 },
      { op: 'Q', cx: cx + 5.8, cy: topY + 5.8, x: cx, y: topY + 10.2 },
      { op: 'Q', cx: cx - 5.8, cy: topY + 5.8, x: cx - 11.8, y: topY - 1.2 },
      { op: 'Z' },
    ],
    {
      grad: {
        type: 'linear',
        x1: cx,
        y1: topY - 1.5,
        x2: cx,
        y2: topY + 10.2,
        stops: [
          { p: 0.0, c: C.skinNeckShade },
          { p: 0.55, c: C.skinBot },
          { p: 1.0, c: C.skinTop },
        ],
      },
    }
  );

  const collarOps = skinLook.collar === 'mandarin'
    ? [
        { op: 'M', x: cx - 12.8, y: topY - 2.0 },
        { op: 'Q', cx: cx - 13.6, cy: topY + 8.0, x: cx - 3.4, y: topY + 11.2 },
        { op: 'Q', cx: cx, cy: topY + 12.0, x: cx + 3.4, y: topY + 11.2 },
        { op: 'Q', cx: cx + 13.6, cy: topY + 8.0, x: cx + 12.8, y: topY - 2.0 },
        { op: 'Q', cx: cx, cy: topY + 2.2, x: cx - 12.8, y: topY - 2.0 },
        { op: 'Z' },
      ]
    : skinLook.collar === 'crossed'
      ? [
          { op: 'M', x: cx - 18.5, y: topY + 1.0 },
          { op: 'Q', cx: cx - 9.2, cy: topY + 9.0, x: cx + 1.5, y: topY + 12.0 },
          { op: 'Q', cx: cx + 10.2, cy: topY + 8.0, x: cx + 18.5, y: topY + 1.0 },
          { op: 'L', x: cx + 12.0, y: topY - 1.4 },
          { op: 'L', x: cx + 1.2, y: topY + 7.2 },
          { op: 'L', x: cx - 12.2, y: topY - 1.4 },
          { op: 'Z' },
        ]
      : [
          { op: 'M', x: cx - 19, y: topY + 0.5 },
          { op: 'Q', cx: cx - 10.5, cy: topY + 9.5, x: cx, y: topY + 15.8 },
          { op: 'Q', cx: cx + 10.5, cy: topY + 9.5, x: cx + 19, y: topY + 0.5 },
          { op: 'L', x: cx + 13, y: topY - 1.4 },
          { op: 'Q', cx: cx + 6.2, cy: topY + 6.2, x: cx, y: topY + 10.0 },
          { op: 'Q', cx: cx - 6.2, cy: topY + 6.2, x: cx - 13, y: topY - 1.4 },
          { op: 'Z' },
        ];
  p.draw(collarOps, {
    grad: {
      type: 'linear',
      x1: cx,
      y1: topY - 1,
      x2: cx,
      y2: topY + 16,
      stops: [
        { p: 0.0, c: pal.collarTop },
        { p: 1.0, c: pal.collarBot },
      ],
    },
    stroke: C.lineOuter,
    lw: 1.38,
  });
  p.save();
  p.clip(collarOps);
  p.draw(
    [
      { op: 'M', x: cx - 16.8, y: topY + 0.5 },
      { op: 'Q', cx: cx - 9.2, cy: topY + 8.4, x: cx, y: topY + 13.6 },
      { op: 'Q', cx: cx + 9.2, cy: topY + 8.4, x: cx + 16.8, y: topY + 0.5 },
    ],
    { stroke: pal.collarTrim, lw: 0.9 }
  );
  p.restore();

  if (skinLook.collar === 'cloud') {
    for (const sgn of [-1, 1]) {
      const cloudOps = [
        { op: 'M', x: cx + sgn * 7.5, y: topY + 6.5 },
        { op: 'C', c1x: cx + sgn * 15.0, c1y: topY + 8.0, c2x: cx + sgn * 24.0, c2y: topY + 4.0, x: cx + sgn * 23.0, y: topY + 10.5 },
        { op: 'Q', cx: cx + sgn * 17.0, cy: topY + 14.0, x: cx + sgn * 9.0, y: topY + 11.0 },
        { op: 'Z' },
      ];
      p.draw(cloudOps, {
        fill: [pal.capeTop[0], pal.capeTop[1], pal.capeTop[2], 0.94],
        stroke: C.lineOuter,
        lw: 1.0,
      });
      p.draw(
        [
          { op: 'M', x: cx + sgn * 11.0, y: topY + 10.0 },
          { op: 'Q', cx: cx + sgn * 15.0, cy: topY + 7.6, x: cx + sgn * 20.5, y: topY + 10.2 },
        ],
        { stroke: pal.collarTrim, lw: 0.7 }
      );
    }
  } else if (skinLook.collar === 'mandarin') {
    p.draw(
      [
        { op: 'M', x: cx - 9.8, y: topY + 1.2 },
        { op: 'Q', cx, cy: topY + 9.3, x: cx + 9.8, y: topY + 1.2 },
      ],
      { stroke: pal.collarTrim, lw: 1.25 }
    );
    p.draw(
      [
        { op: 'M', x: cx, y: topY + 8.3 },
        { op: 'L', x: cx, y: topY + 11.8 },
      ],
      { stroke: pal.collarTrim, lw: 1.0 }
    );
  } else if (skinLook.collar === 'crossed') {
    p.draw(
      [
        { op: 'M', x: cx - 13.5, y: topY + 4.4 },
        { op: 'L', x: cx + 4.0, y: topY + 11.0 },
        { op: 'M', x: cx + 13.5, y: topY + 4.4 },
        { op: 'L', x: cx - 4.0, y: topY + 11.0 },
      ],
      { stroke: pal.collarTrim, lw: 1.0 }
    );
  }

  const bx = cx;
  const by = topY + 11.6;
  p.draw(
    [
      { op: 'M', x: bx - 0.9, y: by },
      { op: 'Q', cx: bx - 4.2 + swayX * 0.5, cy: by + 3.8, x: bx - 6.2 + swayX, y: by + 8.0 },
      { op: 'L', x: bx - 3.5 + swayX, y: by + 6.9 },
      { op: 'L', x: bx - 1.8 + swayX, y: by + 8.5 },
      { op: 'Q', cx: bx - 0.8, cy: by + 3.8, x: bx + 0.4, y: by + 0.8 },
      { op: 'Z' },
      { op: 'M', x: bx + 0.9, y: by },
      { op: 'Q', cx: bx + 4.2 + swayX * 0.5, cy: by + 3.8, x: bx + 6.2 + swayX, y: by + 8.0 },
      { op: 'L', x: bx + 3.5 + swayX, y: by + 6.9 },
      { op: 'L', x: bx + 1.8 + swayX, y: by + 8.5 },
      { op: 'Q', cx: bx + 0.8, cy: by + 3.8, x: bx - 0.4, y: by + 0.8 },
      { op: 'Z' },
    ],
    { fill: pal.bowDark, stroke: C.lineOuter, lw: 1.05 }
  );

  for (const sgn of [-1, 1]) {
    const wing = [
      { op: 'M', x: bx, y: by - 0.4 },
      { op: 'C', c1x: bx + sgn * 4.1, c1y: by - 4.8, c2x: bx + sgn * 8.8, c2y: by - 3.8, x: bx + sgn * 8.4, y: by + 0.4 },
      { op: 'C', c1x: bx + sgn * 8.0, c1y: by + 4.0, c2x: bx + sgn * 3.6, c2y: by + 3.5, x: bx, y: by + 1.0 },
      { op: 'Z' },
    ];
    p.draw(wing, {
      grad: {
        type: 'linear',
        x1: bx,
        y1: by - 4.2,
        x2: bx,
        y2: by + 4.2,
        stops: [
          { p: 0.0, c: pal.bowLight },
          { p: 0.55, c: pal.bow },
          { p: 1.0, c: pal.bowDark },
        ],
      },
      stroke: C.lineOuter,
      lw: 1.12,
    });
  }
  p.draw([{ op: 'RRECT', x: bx - 2.0, y: by - 1.9, w: 4.0, h: 4.0, r: 1.6 }], {
    fill: pal.bowLight,
    stroke: C.lineOuter,
    lw: 1.1,
  });
}

function drawKawaiiSenaHead(p, cx, cy, opts = {}) {
  const {
    tiltDeg = 0,
    eyeMode = 'normal',
    mouthMode = 'cat',
    earLDeg = 0,
    earRDeg = 0,
    hairLagX = 0,
    lookX = 0,
    lookY = 0,
    extraBlush = false,
    warmCheekGlow = 0,
    expression,
    skinLook = look,
  } = opts;
  const hPal = skinLook?.palette ?? {};
  const hairTipSoft = hPal.hairTipSoft ?? C.hairCyanSoft;
  const hairTipBright = hPal.hairTipBright ?? C.hairCyanBright;
  const hairUnderShade = hPal.hairUnderShade ?? [96, 202, 224, 0.88];
  const earTipTint = hPal.earTipTint ?? [158, 242, 252, 0.45];

  p.save();
  p.translateRotate(cx, cy, tiltDeg);

  // 注：颈部已上移至 renderRigFrame 的领口底层 drawSenaNeckUnderCollar 绘制，
  // 彻底根除裸露肉色颈块压在衣领/蝴蝶结之上导致的“头身分离贴纸感”！

  const bobGrad = {
    type: 'linear',
    x1: cx,
    y1: cy - 12,
    x2: cx,
    y2: cy + 32,
    stops: [
      { p: 0.0, c: C.hairBase },
      { p: 0.52, c: [252, 246, 232, 1] },
      { p: 0.82, c: hairTipSoft },
      { p: 1.0, c: hairTipBright },
    ],
  };

  for (const sgn of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: cx + sgn * 31, y: cy + 4 },
        { op: 'Q', cx: cx + sgn * 39 + hairLagX, cy: cy + 21, x: cx + sgn * 29 + hairLagX, y: cy + 32 },
        { op: 'L', x: cx + sgn * 19, y: cy + 26 },
        { op: 'Z' },
      ],
      { fill: hairUnderShade, stroke: C.lineHair, lw: 1.25 }
    );

    const outerBob = [
      { op: 'M', x: cx + sgn * 29, y: cy - 18 },
      { op: 'C', c1x: cx + sgn * 41, c1y: cy - 5, c2x: cx + sgn * 46 + hairLagX, c2y: cy + 8, x: cx + sgn * 43.5 + hairLagX, y: cy + 18 },
      { op: 'Q', cx: cx + sgn * 41 + hairLagX, cy: cy + 16.5, x: cx + sgn * 39.8 + hairLagX, y: cy + 14.5 },
      { op: 'C', c1x: cx + sgn * 42.5 + hairLagX, c1y: cy + 22, c2x: cx + sgn * 37.5 + hairLagX, c2y: cy + 30, x: cx + sgn * 28.5 + hairLagX, y: cy + 31 },
      { op: 'Q', cx: cx + sgn * 23, cy: cy + 29, x: cx + sgn * 20, y: cy + 24 },
      { op: 'L', x: cx + sgn * 23, y: cy - 10 },
      { op: 'Z' },
    ];
    p.draw(outerBob, { grad: bobGrad, stroke: C.lineHair, lw: 1.38 });
  }

  const faceOps = [
    { op: 'M', x: cx, y: cy - 23 },
    { op: 'C', c1x: cx + 22, c1y: cy - 23, c2x: cx + 31.2, c2y: cy - 8, x: cx + 30.8, y: cy + 5 },
    { op: 'C', c1x: cx + 33.2, c1y: cy + 15.8, c2x: cx + 27.8, c2y: cy + 26.2, x: cx + 12.5, y: cy + 29.2 },
    { op: 'Q', cx, cy: cy + 31.0, x: cx - 12.5, y: cy + 29.2 },
    { op: 'C', c1x: cx - 27.8, c1y: cy + 26.2, c2x: cx - 33.2, c2y: cy + 15.8, x: cx - 30.8, y: cy + 5 },
    { op: 'C', c1x: cx - 31.2, c1y: cy - 8, c2x: cx - 22, c2y: cy - 23, x: cx, y: cy - 23 },
    { op: 'Z' },
  ];
  p.draw(faceOps, {
    grad: {
      type: 'linear',
      x1: cx,
      y1: cy - 18,
      x2: cx,
      y2: cy + 30,
      stops: [
        { p: 0.0, c: C.skinTop },
        { p: 0.72, c: [255, 238, 226, 1] },
        { p: 1.0, c: C.skinBot },
      ],
    },
  });

  p.save();
  p.clip(faceOps);
  p.draw(
    [
      { op: 'M', x: cx - 34, y: cy - 24 },
      { op: 'L', x: cx + 34, y: cy - 24 },
      { op: 'L', x: cx + 34, y: cy + 6.2 },
      { op: 'Q', cx: cx + 16, cy: cy + 5.2, x: cx + 6.5, y: cy + 4.2 },
      { op: 'Q', cx, cy: cy + 9.6, x: cx - 6.5, y: cy + 4.2 },
      { op: 'Q', cx: cx - 16, cy: cy + 5.2, x: cx - 34, y: cy + 6.2 },
      { op: 'Z' },
    ],
    { blend: 'multiply', fill: C.skinMulShade }
  );
  const blushPeak = extraBlush ? 0.68 : 0.48;
  for (const sgn of [-1, 1]) {
    const bx = cx + sgn * 19.8;
    const by = cy + 18.0;
    p.draw([{ op: 'OVAL', cx: bx, cy: by, rx: 8.6, ry: 5.2 }], {
      grad: {
        type: 'radial',
        cx: bx,
        cy: by,
        r: 8.4,
        stops: [
          { p: 0.0, c: [254, 108, 134, blushPeak] },
          { p: 0.65, c: [254, 152, 168, blushPeak * 0.45] },
          { p: 1.0, c: [254, 152, 168, 0.0] },
        ],
      },
    });
    p.draw([{ op: 'OVAL', cx: bx + sgn * 1.5, cy: by - 0.8, rx: 1.45, ry: 0.75 }], {
      blend: 'screen',
      fill: [255, 255, 255, 0.78],
    });
  }
  if (warmCheekGlow > 0.04) {
    p.draw([{ op: 'OVAL', cx, cy: cy + 26.8, rx: 22.0, ry: 8.6 }], {
      blend: 'screen',
      grad: {
        type: 'radial',
        cx,
        cy: cy + 27.6,
        r: 22.0,
        stops: [
          { p: 0.0, c: [255, 196, 122, 0.36 * warmCheekGlow] },
          { p: 0.65, c: [255, 174, 104, 0.16 * warmCheekGlow] },
          { p: 1.0, c: [255, 174, 104, 0.0] },
        ],
      },
    });
  }
  p.restore();
  p.draw(faceOps, { stroke: C.lineSkin, lw: 1.32 });

  const drawBigJewelEye = (ex, ey, isRightSide, withStarSparkle = false) => {
    const dir = isRightSide ? 1 : -1;
    const scleraOps = [{ op: 'OVAL', cx: ex, cy: ey + 0.3, rx: 6.9, ry: 7.5 }];
    p.draw(scleraOps, { fill: C.sclera });
    p.save();
    p.clip(scleraOps);
    p.draw([{ op: 'RRECT', x: ex - 8, y: ey - 8, w: 16, h: 5.2, r: 0 }], { blend: 'multiply', fill: C.scleraShade });

    const ix = ex + lookX;
    const iy = ey + 0.4 + lookY;
    const irisOps = [{ op: 'OVAL', cx: ix, cy: iy, rx: 6.1, ry: 7.0 }];
    p.draw(irisOps, {
      grad: {
        type: 'linear',
        x1: ix,
        y1: iy - 7.0,
        x2: ix,
        y2: iy + 7.0,
        stops: [
          { p: 0.0, c: C.irisTop },
          { p: 0.46, c: C.irisMid },
          { p: 0.78, c: C.irisBot },
          { p: 1.0, c: C.irisCyan },
        ],
      },
    });
    p.save();
    p.clip(irisOps);
    p.draw(
      [
        { op: 'M', x: ix - 5.0, y: iy + 2.4 },
        { op: 'Q', cx: ix, cy: iy + 7.4, x: ix + 5.0, y: iy + 2.4 },
        { op: 'Q', cx: ix, cy: iy + 4.8, x: ix - 5.0, y: iy + 2.4 },
        { op: 'Z' },
      ],
      { blend: 'plusLighter', fill: [116, 234, 255, 0.86] }
    );
    p.draw([{ op: 'OVAL', cx: ix, cy: iy + 0.2, rx: 2.35, ry: 3.05 }], { fill: C.pupil });
    p.restore();
    p.draw(irisOps, { stroke: [36, 26, 52, 0.86], lw: 0.9 });
    p.restore();

    p.draw([{ op: 'OVAL', cx: ix - 2.2, cy: iy - 2.6, rx: 2.35, ry: 1.85, rot: -0.25 }], { fill: C.white });
    p.draw([{ op: 'OVAL', cx: ix + 2.3, cy: iy + 2.7, rx: 1.2, ry: 1.2 }], { fill: C.white });

    if (withStarSparkle) {
      const sx = ix + 1.2;
      const syStar = iy - 0.8;
      p.draw(
        [
          { op: 'M', x: sx, y: syStar - 3.2 },
          { op: 'Q', cx: sx + 0.4, cy: syStar - 0.4, x: sx + 3.2, y: syStar },
          { op: 'Q', cx: sx + 0.4, cy: syStar + 0.4, x: sx, y: syStar + 3.2 },
          { op: 'Q', cx: sx - 0.4, cy: syStar + 0.4, x: sx - 3.2, y: syStar },
          { op: 'Q', cx: sx - 0.4, cy: syStar - 0.4, x: sx, y: syStar - 3.2 },
          { op: 'Z' },
        ],
        { fill: C.bowGoldLight }
      );
    }

    p.draw(
      [
        { op: 'M', x: ex - dir * 6.3, y: ey - 0.7 },
        { op: 'C', c1x: ex - dir * 3.8, c1y: ey - 8.0, c2x: ex + dir * 3.0, c2y: ey - 8.4, x: ex + dir * 6.7, y: ey - 1.0 },
        { op: 'L', x: ex + dir * 8.1, y: ey - 2.2 },
        { op: 'Q', cx: ex + dir * 7.0, cy: ey + 0.3, x: ex + dir * 6.0, y: ey + 0.5 },
        { op: 'C', c1x: ex + dir * 2.6, c1y: ey - 5.5, c2x: ex - dir * 3.5, c2y: ey - 5.5, x: ex - dir * 6.3, y: ey - 0.7 },
        { op: 'Z' },
      ],
      { fill: C.lashDark }
    );
  };

  const drawHappyArcEye = (ex, ey, dir) => {
    p.draw(
      [
        { op: 'M', x: ex - 6.0, y: ey + 2.0 },
        { op: 'C', c1x: ex - 3.2, c1y: ey - 4.5, c2x: ex + 3.2, c2y: ey - 4.5, x: ex + 6.0, y: ey + 2.0 },
      ],
      { stroke: C.lashDark, lw: 2.2 }
    );
    p.draw([{ op: 'OVAL', cx: ex + dir * 5.2, cy: ey + 0.8, rx: 1.5, ry: 0.95 }], { fill: [178, 78, 96, 0.45] });
  };

  const lx = cx - 13.8;
  const rx = cx + 13.8;
  const ey = cy + 12.0;

  if (eyeMode === 'happy_arc') {
    drawHappyArcEye(lx, ey, -1);
    drawHappyArcEye(rx, ey, 1);
  } else if (eyeMode === 'wink_right') {
    drawBigJewelEye(lx, ey, false, true);
    drawHappyArcEye(rx, ey, 1);
  } else if (eyeMode === 'sleep' || eyeMode === 'blink_closed') {
    for (const [ex, dir] of [[lx, -1], [rx, 1]]) {
      p.draw(
        [
          { op: 'M', x: ex - 5.8, y: ey + 1.0 },
          { op: 'Q', cx: ex, cy: ey + 4.8, x: ex + 5.8, y: ey + 1.0 },
          { op: 'M', x: ex + dir * 5.2, y: ey + 1.4 },
          { op: 'L', x: ex + dir * 7.0, y: ey + 0.6 },
        ],
        { stroke: C.lashDark, lw: 1.95 }
      );
    }
  } else if (eyeMode === 'focused') {
    for (const [ex, dir] of [[lx, -1], [rx, 1]]) {
      const lid = [
        { op: 'M', x: ex - dir * 7.4, y: ey + 0.4 },
        { op: 'Q', cx: ex, cy: ey - 1.8, x: ex + dir * 7.4, y: ey - 3.7 },
      ];
      p.save();
      p.clip([...lid, { op: 'L', x: ex + dir * 9, y: ey + 9 }, { op: 'L', x: ex - dir * 9, y: ey + 9 }, { op: 'Z' }]);
      drawBigJewelEye(ex, ey, dir === 1);
      p.restore();
      p.draw(lid, { stroke: C.lashDark, lw: 2.0 });
    }
  } else if (eyeMode === 'relaxed' || eyeMode === 'wide') {
    for (const [ex, isRight] of [[lx, false], [rx, true]]) {
      p.save();
      const wide = eyeMode === 'wide';
      p.translateRotate(ex, ey, 0, wide ? 1.10 : 1, wide ? 1.15 : 0.74);
      drawBigJewelEye(ex, ey, isRight, wide);
      p.restore();
    }
  } else if (eyeMode === 'blink_half') {
    for (const [ex, isR] of [[lx, false], [rx, true]]) {
      p.save();
      p.clip([{ op: 'RRECT', x: ex - 8.5, y: ey - 0.5, w: 17, h: 9.5, r: 0 }]);
      drawBigJewelEye(ex, ey, isR, false);
      p.restore();
      p.draw([{ op: 'M', x: ex - 6.6, y: ey - 0.2 }, { op: 'Q', cx: ex, cy: ey + 0.8, x: ex + 6.6, y: ey - 0.2 }], {
        stroke: C.lashDark,
        lw: 2.1,
      });
    }
  } else if (eyeMode === 'dizzy_swirl') {
    const swirlRot = lookX * 1.6;
    for (const [ex, dir] of [[lx, -1], [rx, 1]]) {
      p.draw([{ op: 'OVAL', cx: ex, cy: ey + 0.4, rx: 6.4, ry: 6.0 }], {
        fill: [255, 252, 248, 0.92],
        stroke: [198, 172, 188, 0.55],
        lw: 0.9,
      });
      const spiralOps = [];
      const steps = 26;
      for (let s = 0; s <= steps; s++) {
        const u = s / steps;
        const ang = swirlRot * dir + u * Math.PI * 4.4 * dir;
        const rad = 0.55 + u * 5.1;
        const sx = ex + Math.cos(ang) * rad;
        const sy = ey + 0.4 + Math.sin(ang) * rad * 0.92;
        spiralOps.push(s === 0 ? { op: 'M', x: sx, y: sy } : { op: 'L', x: sx, y: sy });
      }
      p.draw(spiralOps, { stroke: C.lashDark, lw: 1.55 });
    }
  } else {
    const spk = eyeMode === 'sparkle';
    drawBigJewelEye(lx, ey, false, spk);
    drawBigJewelEye(rx, ey, true, spk);
  }

  p.draw([{ op: 'OVAL', cx: cx - 0.2, cy: cy + 16.0, rx: 0.68, ry: 0.52 }], { fill: C.lineSkin });

  if (mouthMode === 'smile_open') {
    const mw = 4.3;
    const mh = 5.0;
    const my = cy + 19.2;
    const mOps = [
      { op: 'M', x: cx - mw, y: my },
      { op: 'Q', cx, cy: my - 0.6, x: cx + mw, y: my },
      { op: 'C', c1x: cx + mw * 0.92, c1y: my + mh, c2x: cx - mw * 0.92, c2y: my + mh, x: cx - mw, y: my },
      { op: 'Z' },
    ];
    p.draw(mOps, { fill: C.mouthBack });
    p.save();
    p.clip(mOps);
    p.draw([{ op: 'OVAL', cx, cy: my + mh * 0.72, rx: mw * 0.78, ry: mh * 0.48 }], { fill: C.tongue });
    p.restore();
    p.draw(mOps, { stroke: C.lineSkin, lw: 1.25 });
  } else if (mouthMode === 'small_o') {
    p.draw([{ op: 'OVAL', cx, cy: cy + 21.0, rx: 2.0, ry: 2.4 }], { fill: C.tongue, stroke: C.lineSkin, lw: 1.22 });
  } else if (mouthMode === 'sleep_dot') {
    p.draw([{ op: 'OVAL', cx, cy: cy + 21.0, rx: 1.5, ry: 1.1 }], { fill: C.tongue, stroke: C.lineSkin, lw: 1.1 });
  } else if (mouthMode === 'pout') {
    p.draw([
      { op: 'M', x: cx - 3.6, y: cy + 21.3 },
      { op: 'Q', cx: cx - 0.4, cy: cy + 18.8, x: cx + 3.2, y: cy + 21.1 },
    ], { stroke: C.lineSkin, lw: 1.48 });
    p.draw([
      { op: 'M', x: cx + 5.8, y: cy + 18.6 },
      { op: 'Q', cx: cx + 8.2, cy: cy + 20.4, x: cx + 5.8, y: cy + 22.3 },
    ], { stroke: [232, 138, 152, 0.78], lw: 1.15 });
  } else if (mouthMode === 'wavy_pout') {
    p.draw([
      { op: 'M', x: cx - 4.6, y: cy + 20.9 },
      { op: 'Q', cx: cx - 2.3, cy: cy + 19.0, x: cx, y: cy + 20.9 },
      { op: 'Q', cx: cx + 2.3, cy: cy + 22.8, x: cx + 4.6, y: cy + 20.7 },
    ], { stroke: C.lineSkin, lw: 1.42 });
  } else if (mouthMode === 'soft_smile' || mouthMode === 'pressed') {
    const soft = mouthMode === 'soft_smile';
    p.draw([
      { op: 'M', x: cx - (soft ? 4.8 : 3.0), y: cy + 20.1 },
      { op: 'Q', cx, cy: cy + (soft ? 24.6 : 20.7), x: cx + (soft ? 4.8 : 3.0), y: cy + 20.1 },
    ], { stroke: C.lineSkin, lw: 1.55 });
  } else {
    p.draw(
      [
        { op: 'M', x: cx - 4.1, y: cy + 19.8 },
        { op: 'Q', cx: cx - 2.0, cy: cy + 22.3, x: cx, y: cy + 20.0 },
        { op: 'Q', cx: cx + 2.0, cy: cy + 22.3, x: cx + 4.1, y: cy + 19.8 },
      ],
      { stroke: C.lineSkin, lw: 1.38 }
    );
  }

  const sideLockGrad = {
    type: 'linear',
    x1: cx,
    y1: cy - 8,
    x2: cx,
    y2: cy + 30,
    stops: [
      { p: 0.0, c: C.hairBase },
      { p: 0.52, c: [252, 246, 232, 1] },
      { p: 0.82, c: hairTipSoft },
      { p: 1.0, c: hairTipBright },
    ],
  };
  for (const sgn of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: cx + sgn * 32, y: cy - 12 },
        { op: 'C', c1x: cx + sgn * 37.2, c1y: cy + 2, c2x: cx + sgn * 35.5 + hairLagX * 0.5, c2y: cy + 20, x: cx + sgn * 24.5 + hairLagX * 0.6, y: cy + 30.5 },
        { op: 'C', c1x: cx + sgn * 28, c1y: cy + 20, c2x: cx + sgn * 28, c2y: cy + 6, x: cx + sgn * 23.8, y: cy - 5 },
        { op: 'Z' },
      ],
      { grad: sideLockGrad, stroke: C.lineHair, lw: 1.3 }
    );
  }

  const crownBangs = [
    { op: 'M', x: cx - 1.5, y: cy - 34.5 },
    { op: 'C', c1x: cx + 17, c1y: cy - 36.5, c2x: cx + 35, c2y: cy - 25, x: cx + 33.8, y: cy - 1.5 },
    { op: 'C', c1x: cx + 31, c1y: cy + 2.8, c2x: cx + 27.5, c2y: cy + 4.8, x: cx + 24, y: cy + 5.0 },
    { op: 'Q', cx: cx + 22.2, cy: cy + 1.0, x: cx + 21.2, y: cy - 1.8 },
    { op: 'C', c1x: cx + 19, c1y: cy + 2.4, c2x: cx + 12.8, c2y: cy + 3.8, x: cx + 8.0, y: cy + 3.0 },
    { op: 'Q', cx: cx + 6.5, cy: cy - 0.5, x: cx + 5.4, y: cy - 2.8 },
    { op: 'C', c1x: cx + 4.2, c1y: cy + 2.6, c2x: cx + 2.0, c2y: cy + 6.8, x: cx + 0.2, y: cy + 7.8 },
    { op: 'C', c1x: cx - 1.6, c1y: cy + 6.4, c2x: cx - 3.6, c2y: cy + 2.2, x: cx - 5.0, y: cy - 2.8 },
    { op: 'C', c1x: cx - 7.8, c1y: cy + 3.0, c2x: cx - 15.5, c2y: cy + 3.8, x: cx - 20.5, y: cy + 2.6 },
    { op: 'Q', cx: cx - 21.5, cy: cy - 0.2, x: cx - 22.2, y: cy - 1.8 },
    { op: 'C', c1x: cx - 24, c1y: cy + 2.6, c2x: cx - 28, c2y: cy + 4.8, x: cx - 33.8, y: cy - 1.5 },
    { op: 'C', c1x: cx - 35, c1y: cy - 25, c2x: cx - 18, c2y: cy - 36.5, x: cx - 1.5, y: cy - 34.5 },
    { op: 'Z' },
  ];

  const rotPt = (px, py, ox, oy, deg) => {
    const rad = (deg * Math.PI) / 180;
    const dx = px - ox;
    const dy = py - oy;
    return {
      x: ox + dx * Math.cos(rad) - dy * Math.sin(rad),
      y: oy + dx * Math.sin(rad) + dy * Math.cos(rad),
    };
  };

  const buildEarOps = (dir, deg) => {
    const piv = { x: cx + dir * 20.5, y: cy - 24.5 };
    const pOut = rotPt(cx + dir * 33.2, cy - 14.5, piv.x, piv.y, deg);
    const pTip = rotPt(cx + dir * 31.8, cy - 62.5, piv.x, piv.y, deg);
    const pIn = rotPt(cx + dir * 5.2, cy - 31.5, piv.x, piv.y, deg);
    return {
      piv,
      pTip,
      ops: [
        { op: 'M', x: pOut.x, y: pOut.y },
        { op: 'C', c1x: pOut.x + dir * 5, c1y: pOut.y - 17, c2x: pTip.x + dir * 4.5, c2y: pTip.y + 11, x: pTip.x, y: pTip.y },
        { op: 'C', c1x: pTip.x - dir * 9, c1y: pTip.y + 7.5, c2x: pIn.x + dir * 4.5, c2y: pIn.y - 12, x: pIn.x, y: pIn.y },
        { op: 'Z' },
      ],
    };
  };

  const earL = buildEarOps(-1, earLDeg);
  const earR = buildEarOps(1, earRDeg);

  p.drawSeamlessOutline(
    [
      {
        ops: earL.ops,
        fill: C.earOuter,
        onClip: (cp) => {
          cp.draw([{ op: 'OVAL', cx: earL.pTip.x, cy: earL.pTip.y + 3.5, rx: 10.5, ry: 10.5 }], {
            fill: earTipTint,
          });
        },
      },
      {
        ops: earR.ops,
        fill: C.earOuter,
        onClip: (cp) => {
          cp.draw([{ op: 'OVAL', cx: earR.pTip.x, cy: earR.pTip.y + 3.5, rx: 10.5, ry: 10.5 }], {
            fill: earTipTint,
          });
        },
      },
      {
        ops: crownBangs,
        grad: {
          type: 'linear',
          x1: cx,
          y1: cy - 36,
          x2: cx,
          y2: cy + 8,
          stops: [
            { p: 0.0, c: C.hairTop },
            { p: 0.32, c: C.hairBase },
            { p: 0.88, c: C.hairBase },
            { p: 1.0, c: [236, 248, 252, 1] },
          ],
        },
        onClip: (cp) => {
          cp.draw(
            [
              { op: 'M', x: cx - 36, y: cy - 37 },
              { op: 'L', x: cx + 36, y: cy - 37 },
              { op: 'L', x: cx + 31, y: cy - 19 },
              { op: 'Q', cx, cy: cy - 27, x: cx - 31, y: cy - 19 },
              { op: 'Z' },
            ],
            { blend: 'multiply', fill: C.hairMulShade }
          );
          cp.draw([{ op: 'M', x: cx - 26, y: cy - 12.8 }, { op: 'Q', cx, cy: cy - 19.0, x: cx + 26, y: cy - 12.8 }], {
            blend: 'screen',
            stroke: [255, 240, 198, 0.62],
            lw: 4.8,
          });
          cp.draw(
            [
              { op: 'M', x: cx - 23, y: cy - 13.2 },
              { op: 'Q', cx: cx - 13, cy: cy - 16.8, x: cx - 5, y: cy - 16.0 },
              { op: 'M', x: cx + 2, y: cy - 16.0 },
              { op: 'Q', cx: cx + 13, cy: cy - 16.8, x: cx + 22, y: cy - 13.2 },
            ],
            { stroke: [255, 255, 255, 0.94], lw: 1.9 }
          );
        },
      },
    ],
    C.lineHair,
    2.8
  );

  for (const [earObj, deg, dir] of [[earL, earLDeg, -1], [earR, earRDeg, 1]]) {
    const piv = earObj.piv;
    const pBaseOut = rotPt(cx + dir * 28.0, cy - 17.5, piv.x, piv.y, deg);
    const pTip = rotPt(cx + dir * 28.2, cy - 52.5, piv.x, piv.y, deg);
    const pBaseIn = rotPt(cx + dir * 10.5, cy - 28.0, piv.x, piv.y, deg);
    p.draw(
      [
        { op: 'M', x: pBaseOut.x, y: pBaseOut.y },
        { op: 'Q', cx: (pBaseOut.x + pTip.x) * 0.5 + dir * 1.6, cy: (pBaseOut.y + pTip.y) * 0.5, x: pTip.x, y: pTip.y },
        { op: 'Q', cx: (pTip.x + pBaseIn.x) * 0.5 - dir * 1.6, cy: (pTip.y + pBaseIn.y) * 0.5, x: pBaseIn.x, y: pBaseIn.y },
        { op: 'Z' },
      ],
      {
        grad: {
          type: 'linear',
          x1: pTip.x,
          y1: pTip.y,
          x2: pBaseIn.x,
          y2: pBaseOut.y,
          stops: [
            { p: 0.0, c: C.earPinkLight },
            { p: 0.52, c: C.earPinkMid },
            { p: 1.0, c: C.earPinkDeep },
          ],
        },
      }
    );
    const f1 = rotPt(cx + dir * 28.8, cy - 16.5, piv.x, piv.y, deg);
    const f2 = rotPt(cx + dir * 24.5, cy - 25.5, piv.x, piv.y, deg);
    const f3 = rotPt(cx + dir * 21.2, cy - 20.5, piv.x, piv.y, deg);
    const f4 = rotPt(cx + dir * 18.0, cy - 27.5, piv.x, piv.y, deg);
    const f5 = rotPt(cx + dir * 10.5, cy - 28.0, piv.x, piv.y, deg);
    p.draw(
      [
        { op: 'M', x: f1.x, y: f1.y },
        { op: 'L', x: f2.x, y: f2.y },
        { op: 'L', x: f3.x, y: f3.y },
        { op: 'L', x: f4.x, y: f4.y },
        { op: 'L', x: f5.x, y: f5.y },
        { op: 'L', x: rotPt(cx + dir * 19, cy - 15, piv.x, piv.y, deg).x, y: rotPt(cx + dir * 19, cy - 15, piv.x, piv.y, deg).y },
        { op: 'Z' },
      ],
      { fill: C.hairBase }
    );
  }

  if (expression === 'caring') {
    for (const side of [-1, 1]) {
      for (const d of [0, 3]) {
        const x = cx + side * (17.2 + d);
        p.draw([{ op: 'M', x, y: cy + 17.5 }, { op: 'L', x: x - 1.5, y: cy + 20 }], {
          stroke: [209, 112, 127, 0.85], lw: 1.0,
        });
      }
    }
  }
  const browY = ey - 9.0 + (eyeMode === 'happy_arc' || eyeMode === 'sparkle' ? -1.4 : 0);
  const liftLeft = expression === 'curious' ? -3.5 : 0;
  const innerBrow = expression === 'focused' ? 2.1 : expression === 'caring' ? -1.6 : 0;
  p.draw(
    [
      { op: 'M', x: lx - 3.8, y: browY + 0.4 + liftLeft },
      { op: 'Q', cx: lx, cy: browY - 1.5 + liftLeft, x: lx + 3.8, y: browY + 0.2 + liftLeft + innerBrow },
      { op: 'M', x: rx - 3.8, y: browY + 0.2 + innerBrow },
      { op: 'Q', cx: rx, cy: browY - 1.5, x: rx + 3.8, y: browY + 0.4 },
    ],
    { stroke: [112, 84, 94, expression === 'focused' || expression === 'curious' ? 0.86 : 0.58], lw: 1.08 }
  );

  p.restore();
}

function drawFourStarGem(p, cx, cy, scale = 1.0, rgb = [253, 224, 132, 1], rotDeg = 0) {
  if (scale <= 0.04) return;
  p.save();
  p.translateRotate(cx, cy, rotDeg);
  const rOut = 8.2 * scale;
  const rIn = 2.3 * scale;
  p.draw([{ op: 'OVAL', cx, cy, rx: rOut * 1.7, ry: rOut * 1.7 }], {
    grad: {
      type: 'radial',
      cx,
      cy,
      r: rOut * 1.8,
      stops: [
        { p: 0.0, c: [rgb[0], rgb[1], rgb[2], 0.5] },
        { p: 0.6, c: [rgb[0], rgb[1], rgb[2], 0.14] },
        { p: 1.0, c: [rgb[0], rgb[1], rgb[2], 0.0] },
      ],
    },
  });
  p.draw(
    [
      { op: 'M', x: cx, y: cy - rOut },
      { op: 'Q', cx: cx + rIn * 0.35, cy: cy - rIn * 0.35, x: cx + rIn, y: cy - rIn },
      { op: 'Q', cx: cx + rIn * 0.35, cy: cy - rIn * 0.35, x: cx + rOut, y: cy },
      { op: 'Q', cx: cx + rIn * 0.35, cy: cy + rIn * 0.35, x: cx + rIn, y: cy + rIn },
      { op: 'Q', cx: cx + rIn * 0.35, cy: cy + rIn * 0.35, x: cx, y: cy + rOut },
      { op: 'Q', cx: cx - rIn * 0.35, cy: cy + rIn * 0.35, x: cx - rIn, y: cy + rIn },
      { op: 'Q', cx: cx - rIn * 0.35, cy: cy + rIn * 0.35, x: cx - rOut, y: cy },
      { op: 'Q', cx: cx - rIn * 0.35, cy: cy - rIn * 0.35, x: cx - rIn, y: cy - rIn },
      { op: 'Z' },
    ],
    {
      fill: [255, 254, 242, 1],
      stroke: rgb,
      lw: 1.15,
      glow: { c: [rgb[0], rgb[1], rgb[2], 0.72], r: 5 },
    }
  );
  p.restore();
}

// ============================================================================
// 参数化骨骼姿态引擎（RigPose + lerpRig）
// ============================================================================
const CX = 94;
const CUSH_Y = 186;
const NOTEBOOK_X = 91.5;
const NOTEBOOK_Y = 177.2;

function makeArmSpec(pts) {
  return pts;
}

function lerpArm(a, b, t) {
  const res = {};
  for (const k of Object.keys(a)) {
    if (typeof a[k] === 'number' && typeof b[k] === 'number') {
      res[k] = lerp(a[k], b[k], t);
    } else {
      res[k] = t < 0.5 ? a[k] : b[k];
    }
  }
  return res;
}

function getPresetArms(preset, lDy = 0, rDy = 0, rDx = 0, lDx = 0) {
  if (preset === 'idle') {
    // 自然微张垂于裙侧的舒展 A 字双袖（左手轻挽小书于左腰外侧，右手自然顺袖朝下轻垂微摆，绝不捂腮帮子！）
    return {
      armOrder: 'before_head',
      left: buildCompactChibiArmSpec(-1, CX - 15.6, 121.2, CX - 20.6 + lDx, 138.2 + lDy, {
        elbowOut: 2.4,
        cuffWidth: 8.4,
        pose: 'lap',
        handRot: 18,
        handScale: 0.90,
      }),
      right: buildCompactChibiArmSpec(1, CX + 15.6, 121.2, CX + 22.4 + rDx, 138.2 + rDy, {
        elbowOut: 2.4,
        cuffWidth: 8.4,
        pose: 'lap',
        handRot: -18,
        handScale: 0.90,
        handSide: -1,
        handBeforeSleeve: false,
      }),
    };
  }
  if (preset === 'walk_swing') {
    // 漫步时双臂在裙侧顺袖朝下自然交替轻摆！
    return {
      armOrder: 'before_head',
      left: buildCompactChibiArmSpec(-1, CX - 15.6, 121.2, CX - 22.4 + lDx, 137.8 + lDy, {
        elbowOut: 2.4,
        cuffWidth: 8.4,
        pose: 'lap',
        handRot: 18,
        handScale: 0.90,
      }),
      right: buildCompactChibiArmSpec(1, CX + 15.6, 121.2, CX + 22.4 + rDx, 137.8 + rDy, {
        elbowOut: 2.4,
        cuffWidth: 8.4,
        pose: 'lap',
        handRot: -18,
        handScale: 0.90,
        handSide: -1,
      }),
    };
  }
  if (preset === 'typing') {
    return {
      armOrder: 'before_head',
      left: buildCompactChibiArmSpec(-1, CX - 15.8, 121.4, CX - 12.6 + lDx, 139.2 + lDy, {
        elbowOut: 3.2,
        pose: 'paw_tap',
        handRot: -8,
      }),
      right: buildCompactChibiArmSpec(1, CX + 15.8, 121.4, CX + 10.6 + rDx, 138.0 + rDy, {
        elbowOut: 3.2,
        pose: 'pen_hold',
        handRot: 0,
        handSide: 1,
      }),
    };
  }
  if (preset === 'peeking_grip') {
    return {
      armOrder: 'before_head',
      left: makeArmSpec({
        sx: CX - 20.5, sy: 123.5,
        c1x: CX - 32.0, c1y: 128.5, c2x: CX - 33.0, c2y: 132.5 + lDy * 0.45,
        ax: CX - 29.5, ay: 135.0 + lDy * 0.35,
        bx: CX - 19.0, by: 134.2 + lDy * 0.35,
        ic1x: CX - 17.8, ic1y: 130.8, ic2x: CX - 15.4, ic2y: 127.5,
        isx: CX - 14.0, isy: 125.0,
        hx: CX - 24.0, hy: 132.4 + lDy, hRot: -4, hScale: 0.96, hPose: 'wall_grip', hSide: 1,
        handBeforeSleeve: false,
      }),
      right: makeArmSpec({
        sx: CX + 20.5, sy: 123.5,
        c1x: CX + 32.0, c1y: 128.5, c2x: CX + 33.0, c2y: 132.5 + rDy * 0.45,
        ax: CX + 29.5, ay: 135.0 + rDy * 0.35,
        bx: CX + 19.0, by: 134.2 + rDy * 0.35,
        ic1x: CX + 17.8, ic1y: 130.8, ic2x: CX + 15.4, ic2y: 127.5,
        isx: CX + 14.0, isy: 125.0,
        hx: CX + 24.0, hy: 132.4 + rDy, hRot: 4, hScale: 0.96, hPose: 'wall_grip', hSide: -1,
        handBeforeSleeve: false,
      }),
    };
  }
  if (preset === 'peeking_coding') {
    // 趴墙看电脑双手敲键盘：双袖自然前伸搭在矮轴机械键盘后沿，左右小肉爪悬停/交替敲击键帽（严格位于 Y <= 178 上方）
    return {
      armOrder: 'before_head',
      left: makeArmSpec({
        sx: CX - 20.2, sy: 123.4,
        c1x: CX - 30.8, c1y: 128.0, c2x: CX - 29.2 + lDx * 0.35, c2y: 132.2 + lDy * 0.45,
        ax: CX - 22.8 + lDx * 0.45, ay: 134.4 + lDy * 0.42,
        bx: CX - 12.2 + lDx * 0.45, by: 132.8 + lDy * 0.42,
        ic1x: CX - 14.6, ic1y: 129.8, ic2x: CX - 14.0, ic2y: 127.0,
        isx: CX - 13.6, isy: 124.8,
        hx: CX - 14.4 + lDx, hy: 130.6 + lDy, hRot: -9, hScale: 0.96, hPose: 'paw_tap', hSide: 1,
        handBeforeSleeve: false,
      }),
      right: makeArmSpec({
        sx: CX + 20.2, sy: 123.4,
        c1x: CX + 30.8, c1y: 128.0, c2x: CX + 29.2 + rDx * 0.35, c2y: 132.2 + rDy * 0.45,
        ax: CX + 22.8 + rDx * 0.45, ay: 134.4 + rDy * 0.42,
        bx: CX + 12.2 + rDx * 0.45, by: 132.8 + rDy * 0.42,
        ic1x: CX + 14.6, ic1y: 129.8, ic2x: CX + 14.0, ic2y: 127.0,
        isx: CX + 13.6, isy: 124.8,
        hx: CX + 14.4 + rDx, hy: 130.6 + rDy, hRot: 9, hScale: 0.96, hPose: 'paw_tap', hSide: -1,
        handBeforeSleeve: false,
      }),
    };
  }
  if (preset === 'dancing') {
    return {
      armOrder: 'after_head',
      left: buildCompactChibiArmSpec(-1, CX - 15.6, 121.2, CX - 26.5 + lDx, 106.5 + lDy, {
        elbowOut: 3.2,
        pose: 'open_paw',
        handRot: -18,
        handBeforeSleeve: true,
      }),
      right: buildCompactChibiArmSpec(1, CX + 15.6, 121.2, CX + 26.5 + rDx, 106.5 + rDy, {
        elbowOut: 3.2,
        pose: 'open_paw',
        handRot: 18,
        handBeforeSleeve: true,
      }),
    };
  }
  if (preset === 'cooldown') {
    const idleL = getPresetArms('idle').left;
    return {
      armOrder: 'after_head',
      left: idleL,
      right: buildCompactChibiArmSpec(1, CX + 15.6, 121.4, CX + 19.2 + rDx, 121.8 + rDy, {
        elbowOut: 3.0,
        pose: 'cheek',
        handRot: 12,
        handSide: 1,
        handBeforeSleeve: true,
      }),
    };
  }
  if (preset === 'browsing') {
    return {
      armOrder: 'after_head',
      left: buildCompactChibiArmSpec(-1, CX - 15.6, 121.4, CX - 15.5, 119.0, {
        elbowOut: 3.0,
        pose: 'cheek',
        handRot: 12,
        handSide: -1,
        handBeforeSleeve: true,
      }),
      right: buildCompactChibiArmSpec(1, CX + 15.6, 121.4, CX + 15.5, 119.0, {
        elbowOut: 3.0,
        pose: 'cheek',
        handRot: -12,
        handSide: 1,
        handBeforeSleeve: true,
      }),
    };
  }
  if (preset === 'cup_chest') {
    return {
      armOrder: 'before_head',
      left: buildCompactChibiArmSpec(-1, CX - 15.8, 121.4, CX - 6.0, 136.5, {
        elbowOut: 3.4,
        pose: 'cup_star',
        handRot: 20,
      }),
      right: buildCompactChibiArmSpec(1, CX + 15.8, 121.4, CX + 6.0, 136.5, {
        elbowOut: 3.4,
        pose: 'cup_star',
        handRot: -20,
      }),
    };
  }
  if (preset === 'happy') {
    return {
      armOrder: 'after_head',
      left: buildCompactChibiArmSpec(-1, CX - 15.6, 121.4, CX - 16.0, 118.5, {
        elbowOut: 3.0,
        pose: 'cheek',
        handRot: 13,
        handSide: -1,
        handBeforeSleeve: true,
      }),
      right: buildCompactChibiArmSpec(1, CX + 15.6, 121.4, CX + 16.0, 118.5, {
        elbowOut: 3.0,
        pose: 'cheek',
        handRot: -13,
        handSide: 1,
        handBeforeSleeve: true,
      }),
    };
  }
  if (preset === 'wave_hello') {
    return {
      armOrder: 'after_head',
      left: buildCompactChibiArmSpec(-1, CX - 15.6, 121.4, CX - 20.5 + lDx, 136.5 + lDy, {
        elbowOut: 2.8,
        pose: 'paw_tap',
        handRot: -10,
      }),
      right: buildCompactChibiArmSpec(1, CX + 15.8, 121.2, CX + 27.5 + rDx, 104.5 + rDy, {
        elbowOut: 3.2,
        pose: 'open_paw',
        handRot: 16,
        handBeforeSleeve: true,
      }),
    };
  }
  if (preset === 'stretch_break') {
    return {
      armOrder: 'after_head',
      left: buildCompactChibiArmSpec(-1, CX - 15.6, 121.0, CX - 25.5 - lDx, 94.0 + lDy, {
        elbowOut: 3.0,
        pose: 'open_paw',
        handRot: -18,
        handBeforeSleeve: true,
      }),
      right: buildCompactChibiArmSpec(1, CX + 15.6, 121.0, CX + 25.5 + rDx, 94.0 + rDy, {
        elbowOut: 3.0,
        pose: 'open_paw',
        handRot: 18,
        handBeforeSleeve: true,
      }),
    };
  }
  if (preset === 'sip_cocoa') {
    return {
      armOrder: 'after_head',
      left: buildCompactChibiArmSpec(-1, CX - 15.6, 121.4, CX - 6.6, 127.5 + lDy, {
        elbowOut: 3.2,
        pose: 'mug_hug',
        handRot: 18,
        handSide: 1,
      }),
      right: buildCompactChibiArmSpec(1, CX + 15.6, 121.4, CX + 6.6, 127.5 + rDy, {
        elbowOut: 3.2,
        pose: 'mug_hug',
        handRot: -18,
        handSide: -1,
      }),
    };
  }
  if (preset === 'groom_ear') {
    const idle = getPresetArms('idle');
    return {
      armOrder: 'after_head',
      left: idle.left,
      right: buildCompactChibiArmSpec(1, CX + 15.6, 121.2, CX + 23.5 + rDx, 103.5 + rDy, {
        elbowOut: 3.2,
        pose: 'paw_tap',
        handRot: -10,
        handSide: 1,
        handBeforeSleeve: true,
      }),
    };
  }
  if (preset === 'waiting_perk') {
    const idle = getPresetArms('idle');
    return {
      armOrder: 'after_head',
      left: idle.left,
      right: buildCompactChibiArmSpec(1, CX + 15.6, 121.4, CX + 18.8 + rDx, 129.5 + rDy, {
        elbowOut: 3.0,
        pose: 'open_paw',
        handRot: -18,
        handBeforeSleeve: true,
      }),
    };
  }
  if (preset === 'magic_cast') {
    return {
      armOrder: 'after_head',
      left: buildCompactChibiArmSpec(-1, CX - 15.6, 121.4, CX - 10.5 + lDx, 132.5 + lDy, {
        elbowOut: 3.2,
        pose: 'open_paw',
        handRot: 18,
      }),
      right: buildCompactChibiArmSpec(1, CX + 15.8, 121.2, CX + 26.8 + rDx, 105.5 + rDy, {
        elbowOut: 3.4,
        pose: 'paw_tap',
        handRot: 14,
      }),
    };
  }
  if (preset === 'peeking_magic') {
    return {
      armOrder: 'before_head',
      left: makeArmSpec({
        sx: CX - 20.2, sy: 123.4,
        c1x: CX - 30.8, c1y: 128.0, c2x: CX - 29.2 + lDx * 0.35, c2y: 132.0 + lDy * 0.45,
        ax: CX - 22.4 + lDx * 0.45, ay: 133.8 + lDy * 0.42,
        bx: CX - 12.0 + lDx * 0.45, by: 132.2 + lDy * 0.42,
        ic1x: CX - 14.6, ic1y: 129.6, ic2x: CX - 14.0, ic2y: 126.8,
        isx: CX - 13.6, isy: 124.8,
        hx: CX - 15.2 + lDx, hy: 129.6 + lDy, hRot: -8, hScale: 0.96, hPose: 'paw_tap', hSide: 1,
        handBeforeSleeve: false,
      }),
      right: makeArmSpec({
        sx: CX + 20.2, sy: 123.4,
        c1x: CX + 31.5, c1y: 125.5, c2x: CX + 35.6 + rDx * 0.5, c2y: 121.0 + rDy * 0.55,
        ax: CX + 31.2 + rDx * 0.65, ay: 119.2 + rDy * 0.6,
        bx: CX + 21.8 + rDx * 0.65, by: 122.4 + rDy * 0.6,
        ic1x: CX + 18.8, ic1y: 124.6, ic2x: CX + 15.6, ic2y: 124.8,
        isx: CX + 13.8, isy: 124.8,
        hx: CX + 27.6 + rDx, hy: 117.4 + rDy, hRot: 12, hScale: 0.96, hPose: 'paw_tap', hSide: -1,
        handBeforeSleeve: false,
      }),
    };
  }
  if (preset === 'lifted') {
    return {
      armOrder: 'after_head',
      left: makeArmSpec({
        sx: CX - 20, sy: 123.0,
        c1x: CX - 34.5, c1y: 124.5, c2x: CX - 38.0 + lDx * 0.5, c2y: 118.5 + lDy * 0.6,
        ax: CX - 32.0 + lDx * 0.7, ay: 116.8 + lDy * 0.75,
        bx: CX - 23.0 + lDx * 0.7, by: 121.0 + lDy * 0.75,
        ic1x: CX - 19.5, ic1y: 124.5, ic2x: CX - 16.0, ic2y: 125.5,
        isx: CX - 13.5, isy: 126.2,
        hx: CX - 29.2 + lDx, hy: 115.6 + lDy, hRot: -22, hScale: 0.96, hPose: 'paw_tap', hSide: 1,
        handBeforeSleeve: false,
      }),
      right: makeArmSpec({
        sx: CX + 20, sy: 123.0,
        c1x: CX + 34.5, c1y: 124.5, c2x: CX + 38.0 + rDx * 0.5, c2y: 118.5 + rDy * 0.6,
        ax: CX + 32.0 + rDx * 0.7, ay: 116.8 + rDy * 0.75,
        bx: CX + 23.0 + rDx * 0.7, by: 121.0 + rDy * 0.75,
        ic1x: CX + 19.5, ic1y: 124.5, ic2x: CX + 16.0, ic2y: 125.5,
        isx: CX + 13.5, isy: 126.2,
        hx: CX + 29.2 + rDx, hy: 115.6 + rDy, hRot: 22, hScale: 0.96, hPose: 'paw_tap', hSide: -1,
        handBeforeSleeve: false,
      }),
    };
  }
  if (preset === 'tail_hug') {
    return {
      armOrder: 'after_head',
      left: makeArmSpec({
        sx: CX - 20, sy: 124.0,
        c1x: CX - 31.5, c1y: 134.0, c2x: CX - 26.8 + lDx * 0.4, c2y: 147.8 + lDy * 0.6,
        ax: CX - 14.2 + lDx * 0.6, ay: 149.2 + lDy,
        bx: CX - 9.8 + lDx * 0.6, by: 140.6 + lDy,
        ic1x: CX - 14.2, ic1y: 138.2, ic2x: CX - 13.8, ic2y: 131.5,
        isx: CX - 13.0, isy: 126.8,
        hx: CX - 11.4 + lDx, hy: 145.6 + lDy, hRot: 14, hScale: 0.95, hPose: 'mug_hug', hSide: 1,
        handBeforeSleeve: false,
      }),
      right: makeArmSpec({
        sx: CX + 20, sy: 124.0,
        c1x: CX + 31.0, c1y: 134.0, c2x: CX + 25.8 + rDx * 0.4, c2y: 148.2 + rDy * 0.6,
        ax: CX + 12.6 + rDx * 0.6, ay: 149.6 + rDy,
        bx: CX + 8.4 + rDx * 0.6, by: 141.0 + rDy,
        ic1x: CX + 13.8, ic1y: 138.4, ic2x: CX + 13.6, ic2y: 131.5,
        isx: CX + 13.0, isy: 126.8,
        hx: CX + 9.8 + rDx, hy: 146.2 + rDy, hRot: -14, hScale: 0.95, hPose: 'mug_hug', hSide: -1,
        handBeforeSleeve: false,
      }),
    };
  }
  return {
    armOrder: 'before_head',
    left: makeArmSpec({
      sx: CX - 20, sy: 124.0,
      c1x: CX - 30.8, c1y: 135.5, c2x: CX - 25.5, c2y: 152.2 + lDy * 0.6,
      ax: CX - 10.6, ay: 153.2 + lDy,
      bx: CX - 7.8, by: 143.8 + lDy,
      ic1x: CX - 13.5, ic1y: 141.0 + lDy * 0.4, ic2x: CX - 13.6, ic2y: 132.5,
      isx: CX - 13.0, isy: 126.8,
      hx: CX - 7.6, hy: 149.2 + lDy, hRot: 8, hScale: 0.95, hPose: 'mug_hug', hSide: 1,
      handBeforeSleeve: false,
    }),
    right: makeArmSpec({
      sx: CX + 20, sy: 124.0,
      c1x: CX + 30.8, c1y: 135.5, c2x: CX + 25.5, c2y: 152.2 + rDy * 0.6,
      ax: CX + 10.6, ay: 153.2 + rDy,
      bx: CX + 7.8, by: 143.8 + rDy,
      ic1x: CX + 13.5, ic1y: 141.0 + rDy * 0.4, ic2x: CX + 13.6, ic2y: 132.5,
      isx: CX + 13.0, isy: 126.8,
      hx: CX + 7.6, hy: 149.2 + rDy, hRot: -8, hScale: 0.95, hPose: 'mug_hug', hSide: -1,
      handBeforeSleeve: false,
    }),
  };
}

function drawParametricSleeveOnly(p, arm, bodyDy, capeGrad, skinLook = look) {
  const dy = bodyDy;
  const cA = { x: arm.ax, y: arm.ay + dy };
  const cB = { x: arm.bx, y: arm.by + dy };
  const ops = [
    { op: 'M', x: arm.sx, y: arm.sy + dy },
    { op: 'C', c1x: arm.c1x, c1y: arm.c1y + dy, c2x: arm.c2x, c2y: arm.c2y + dy, x: cA.x, y: cA.y },
    { op: 'L', x: cB.x, y: cB.y },
    { op: 'C', c1x: arm.ic1x, c1y: arm.ic1y + dy, c2x: arm.ic2x, c2y: arm.ic2y + dy, x: arm.isx, y: arm.isy + dy },
    { op: 'Z' },
  ];

  const midX = (cA.x + cB.x) * 0.5;
  const midY = (cA.y + cB.y) * 0.5;
  const forearmInX = (arm.c2x + arm.ic1x) * 0.5;
  const forearmInY = (arm.c2y + arm.ic1y) * 0.5 + dy;
  const dx = cB.x - cA.x;
  const dyVec = cB.y - cA.y;
  const n1x = -dyVec;
  const n1y = dx;
  const dot = n1x * (forearmInX - midX) + n1y * (forearmInY - midY);
  const cuffAOuter = Math.abs(cA.x - CX) >= Math.abs(cB.x - CX);
  const cuffOuter = cuffAOuter ? cA : cB;
  const cuffInner = cuffAOuter ? cB : cA;
  const isGuochaoSleeve =
    skinLook.id === 'qingci' || skinLook.id === 'jinli' || skinLook.id === 'shanhai';
  if (isGuochaoSleeve && Math.max(cuffOuter.y, cuffInner.y) > 130) {
    drawGuochaoSleeveFlare(
      p,
      arm,
      bodyDy,
      capeGrad,
      skinLook,
      cuffOuter,
      cuffInner
    );
  }
  if (dot >= 0) {
    drawSailorSleeve(p, ops, cA, cB, capeGrad, skinLook);
  } else {
    drawSailorSleeve(p, ops, cB, cA, capeGrad, skinLook);
  }
  if (isGuochaoSleeve && Math.max(cuffOuter.y, cuffInner.y) > 136) {
    drawGuochaoSleeveDrape(p, skinLook, cuffOuter, cuffInner);
  }
  if (skinLook.id !== 'classic' && Math.max(cuffOuter.y, cuffInner.y) > 122) {
    drawSkinShoulderFairySleevesV2(p, arm, bodyDy, skinLook, ops);
  }
}

function drawParametricArm(p, arm, isLeft, bodyDy, capeGrad, penTiltDeg = 32, skinLook = look) {
  const dy = bodyDy;
  const drawHand = () =>
    drawKawaiiHand(p, arm.hx, arm.hy + dy, {
      pose: arm.hPose,
      side: arm.hSide,
      rotDeg: arm.hRot,
      scale: arm.hScale,
      penTiltDeg,
      skinLook,
    });

  if (arm.handBeforeSleeve) drawHand();
  drawParametricSleeveOnly(p, arm, bodyDy, capeGrad, skinLook);
  if (!arm.handBeforeSleeve) drawHand();
}

function makeIdleNeutralRig() {
  const arms = getPresetArms('idle');
  return {
    bodyX: 0,
    bodyDy: 0,
    hipSwayX: 0,
    torsoTiltDeg: 0,
    spineDeg: 0,
    sideTurnX: 0,
    stanceMode: 'natural_stand',
    leftFootDx: 0,
    leftFootLift: 0,
    leftFootRot: 0,
    rightFootDx: 0,
    rightFootLift: 0,
    rightFootRot: 0,
    frontLeg: 0,
    peekBlend: 0,
    chairScale: 0.0,
    deskScale: 0.0,
    holoScreenScale: 0.0,
    holoScrollPhase: 0.25,
    cushScale: 1.0,
    cushPress: 0.0,
    bolsterScale: 0.0,
    bolsterPress: 0.0,
    holdIdleBook: true,
    idleBookScale: 1.0,
    isWalking: false,
    lapNbScale: 0.0,
    mugScale: 0.0,
    mugLift: 0.0,
    mugSteamPhase: 0.0,
    mugTiltDeg: 0.0,
    rightFootSwing: 0,
    leftFootSwing: null,
    dizzyHaloPhase: -1,
    nbScale: 0,
    nbProgress: 0.45,
    nbSpark: 0,
    penTiltDeg: -26,
    skirtSwayX: 0,
    tailRootDeg: 0,
    tailMidShift: 0,
    tailTipShift: 0,
    frontHugTail: false,
    bowSwayX: 0,
    headX: CX,
    headY: 91,
    headTiltDeg: 1.6,
    eyeMode: 'normal',
    mouthMode: 'soft_smile',
    earLDeg: -2.4,
    earRDeg: 3.0,
    hairLagX: 0,
    lookX: 0.0,
    lookY: 0.35,
    extraBlush: false,
    armOrder: arms.armOrder,
    leftArmAfterHead: null,
    rightArmAfterHead: null,
    leftArm: arms.left,
    rightArm: arms.right,
    kbScale: 0,
    kbHitSide: 0,
    wandScale: 0,
    wandLDeg: -18,
    wandRDeg: 18,
    magicWandScale: 0,
    magicWandDeg: 18,
    magicWandPulse: 0.5,
    chestStarScale: 0,
    chestStarRgb: [96, 212, 255, 1],
    chestStarRot: 0,
    chestOrbit: false,
    heartAlpha: 0,
    heartProgress: 0,
    sleepBubbleProgress: -1,
    topStarScale: 0.82,
    topStarRgb: [110, 224, 252, 1],
    mugCx: null,
    mugCy: null,
    mugBlowStrength: 0,
    mugWarmGlow: 0,
    deskGlow: 0,
    breakfastScale: 0,
    breakfastBiteLift: 0,
    breakfastBiteTaken: 0,
    breakfastCrumbPhase: 0,
    breakfastMilkLift: 0,
    breakfastMilkTiltDeg: 0,
    breakfastSteamPhase: 0,
    bentoScale: 0,
    bentoBiteLift: 0,
    bentoBiteTaken: 0,
    bentoTiltDeg: 0,
    bentoSteamPhase: 0,
    teaSaucerScale: 0,
    teaSaucerCx: null,
    teaSaucerCy: null,
    cupLiftFromSaucer: 0,
    dinnerScale: 0,
    dinnerBowlTiltDeg: 0,
    dinnerSpoonFull: 0,
    dinnerSpoonTiltDeg: 0,
    dinnerBlowStrength: 0,
    dinnerSteamPhase: 0,
    openBookScale: 0,
    openBookSpread: 0,
    openBookPageFlip: -1,
    openBookSpark: 0,
    wishStarScale: 0,
    wishStarX: null,
    wishStarY: null,
    wishStarOrbitPhase: 0,
    beddingPresence: 0,
    quiltPullProgress: 0,
    quiltSnuggleDy: 0,
    quiltScale: 0,
    quiltBreath: 0,
    quiltRollX: 0,
  };
}

function lerpRig(rA, rB, t) {
  const bookScaleA = rA.idleBookScale ?? (rA.holdIdleBook ? 1.0 : 0.0);
  const bookScaleB = rB.idleBookScale ?? (rB.holdIdleBook ? 1.0 : 0.0);
  const idleBookScale = lerp(bookScaleA, bookScaleB, t);
  return {
    bodyX: lerp(rA.bodyX ?? 0, rB.bodyX ?? 0, t),
    bodyDy: lerp(rA.bodyDy, rB.bodyDy, t),
    hipSwayX: lerp(rA.hipSwayX ?? 0, rB.hipSwayX ?? 0, t),
    torsoTiltDeg: lerp(rA.torsoTiltDeg ?? 0, rB.torsoTiltDeg ?? 0, t),
    spineDeg: lerp(rA.spineDeg ?? 0, rB.spineDeg ?? 0, t),
    sideTurnX: lerp(rA.sideTurnX ?? 0, rB.sideTurnX ?? 0, t),
    stanceMode: t < 0.5 ? (rA.stanceMode ?? 's_curve') : (rB.stanceMode ?? 's_curve'),
    leftFootDx: lerp(rA.leftFootDx ?? 0, rB.leftFootDx ?? 0, t),
    leftFootLift: lerp(rA.leftFootLift ?? 0, rB.leftFootLift ?? 0, t),
    leftFootRot: lerp(rA.leftFootRot ?? 0, rB.leftFootRot ?? 0, t),
    rightFootDx: lerp(rA.rightFootDx ?? 0, rB.rightFootDx ?? 0, t),
    rightFootLift: lerp(rA.rightFootLift ?? 0, rB.rightFootLift ?? 0, t),
    rightFootRot: lerp(rA.rightFootRot ?? 0, rB.rightFootRot ?? 0, t),
    frontLeg: t < 0.5 ? (rA.frontLeg ?? 0) : (rB.frontLeg ?? 0),
    peekBlend: lerp(rA.peekBlend ?? 0, rB.peekBlend ?? 0, t),
    chairScale: lerp(rA.chairScale ?? 0, rB.chairScale ?? 0, t),
    deskScale: 0,
    holoScreenScale: 0,
    holoScrollPhase: lerp(rA.holoScrollPhase ?? 0.25, rB.holoScrollPhase ?? 0.25, t),
    cushScale: lerp(rA.cushScale ?? 1, rB.cushScale ?? 1, t),
    cushPress: lerp(rA.cushPress ?? 0, rB.cushPress ?? 0, t),
    bolsterScale: lerp(rA.bolsterScale ?? 0, rB.bolsterScale ?? 0, t),
    bolsterPress: lerp(rA.bolsterPress ?? 0, rB.bolsterPress ?? 0, t),
    holdIdleBook: idleBookScale > 0.04,
    idleBookScale,
    isWalking: t < 0.5 ? Boolean(rA.isWalking) : Boolean(rB.isWalking),
    lapNbScale: lerp(rA.lapNbScale ?? 0, rB.lapNbScale ?? 0, t),
    mugScale: lerp(rA.mugScale ?? 0, rB.mugScale ?? 0, t),
    mugLift: lerp(rA.mugLift ?? 0, rB.mugLift ?? 0, t),
    mugSteamPhase: lerp(rA.mugSteamPhase ?? 0, rB.mugSteamPhase ?? 0, t),
    mugTiltDeg: lerp(rA.mugTiltDeg ?? 0, rB.mugTiltDeg ?? 0, t),
    rightFootSwing: lerp(rA.rightFootSwing ?? 0, rB.rightFootSwing ?? 0, t),
    leftFootSwing: (rA.leftFootSwing !== null && rA.leftFootSwing !== undefined) || (rB.leftFootSwing !== null && rB.leftFootSwing !== undefined)
      ? lerp(rA.leftFootSwing ?? 0, rB.leftFootSwing ?? 0, t)
      : null,
    dizzyHaloPhase: t < 0.5 ? (rA.dizzyHaloPhase ?? -1) : (rB.dizzyHaloPhase ?? -1),
    nbScale: lerp(rA.nbScale ?? 0, rB.nbScale ?? 0, t),
    nbProgress: lerp(rA.nbProgress ?? 0.45, rB.nbProgress ?? 0.45, t),
    nbSpark: lerp(rA.nbSpark ?? 0, rB.nbSpark ?? 0, t),
    penTiltDeg: lerp(rA.penTiltDeg ?? -26, rB.penTiltDeg ?? -26, t),
    skirtSwayX: lerp(rA.skirtSwayX, rB.skirtSwayX, t),
    tailRootDeg: lerp(rA.tailRootDeg, rB.tailRootDeg, t),
    tailMidShift: lerp(rA.tailMidShift, rB.tailMidShift, t),
    tailTipShift: lerp(rA.tailTipShift, rB.tailTipShift, t),
    frontHugTail: t < 0.5 ? rA.frontHugTail : rB.frontHugTail,
    bowSwayX: lerp(rA.bowSwayX, rB.bowSwayX, t),
    headX: lerp(rA.headX, rB.headX, t),
    headY: lerp(rA.headY, rB.headY, t),
    headTiltDeg: lerp(rA.headTiltDeg, rB.headTiltDeg, t),
    eyeMode: t < 0.55 ? rA.eyeMode : rB.eyeMode,
    mouthMode: t < 0.55 ? rA.mouthMode : rB.mouthMode,
    earLDeg: lerp(rA.earLDeg, rB.earLDeg, t),
    earRDeg: lerp(rA.earRDeg, rB.earRDeg, t),
    hairLagX: lerp(rA.hairLagX, rB.hairLagX, t),
    lookX: lerp(rA.lookX, rB.lookX, t),
    lookY: lerp(rA.lookY, rB.lookY, t),
    extraBlush: t < 0.5 ? rA.extraBlush : rB.extraBlush,
    armOrder: t < 0.5 ? rA.armOrder : rB.armOrder,
    leftArmAfterHead:
      t < 0.5 ? (rA.leftArmAfterHead ?? null) : (rB.leftArmAfterHead ?? null),
    rightArmAfterHead:
      t < 0.5 ? (rA.rightArmAfterHead ?? null) : (rB.rightArmAfterHead ?? null),
    leftArm: lerpArm(rA.leftArm, rB.leftArm, t),
    rightArm: lerpArm(rA.rightArm, rB.rightArm, t),
    kbScale: lerp(rA.kbScale ?? 0, rB.kbScale ?? 0, t),
    kbHitSide: t < 0.5 ? (rA.kbHitSide ?? 0) : (rB.kbHitSide ?? 0),
    wandScale: lerp(rA.wandScale, rB.wandScale, t),
    wandLDeg: lerp(rA.wandLDeg, rB.wandLDeg, t),
    wandRDeg: lerp(rA.wandRDeg, rB.wandRDeg, t),
    magicWandScale: lerp(rA.magicWandScale ?? 0, rB.magicWandScale ?? 0, t),
    magicWandDeg: lerp(rA.magicWandDeg ?? 18, rB.magicWandDeg ?? 18, t),
    magicWandPulse: lerp(rA.magicWandPulse ?? 0.5, rB.magicWandPulse ?? 0.5, t),
    chestStarScale: lerp(rA.chestStarScale, rB.chestStarScale, t),
    chestStarRgb: t < 0.5 ? rA.chestStarRgb : rB.chestStarRgb,
    chestStarRot: lerp(rA.chestStarRot, rB.chestStarRot, t),
    chestOrbit: t < 0.5 ? rA.chestOrbit : rB.chestOrbit,
    heartAlpha: lerp(rA.heartAlpha, rB.heartAlpha, t),
    heartProgress: lerp(rA.heartProgress, rB.heartProgress, t),
    sleepBubbleProgress: t < 0.5 ? rA.sleepBubbleProgress : rB.sleepBubbleProgress,
    topStarScale: lerp(rA.topStarScale, rB.topStarScale, t),
    topStarRgb: t < 0.5 ? rA.topStarRgb : rB.topStarRgb,
    mugCx:
      rA.mugCx !== null && rA.mugCx !== undefined && rB.mugCx !== null && rB.mugCx !== undefined
        ? lerp(rA.mugCx, rB.mugCx, t)
        : t < 0.5
          ? (rA.mugCx ?? null)
          : (rB.mugCx ?? null),
    mugCy:
      rA.mugCy !== null && rA.mugCy !== undefined && rB.mugCy !== null && rB.mugCy !== undefined
        ? lerp(rA.mugCy, rB.mugCy, t)
        : t < 0.5
          ? (rA.mugCy ?? null)
          : (rB.mugCy ?? null),
    mugBlowStrength: lerp(rA.mugBlowStrength ?? 0, rB.mugBlowStrength ?? 0, t),
    mugWarmGlow: lerp(rA.mugWarmGlow ?? 0, rB.mugWarmGlow ?? 0, t),
    deskGlow: lerp(rA.deskGlow ?? 0, rB.deskGlow ?? 0, t),
    breakfastScale: lerp(rA.breakfastScale ?? 0, rB.breakfastScale ?? 0, t),
    breakfastBiteLift: lerp(rA.breakfastBiteLift ?? 0, rB.breakfastBiteLift ?? 0, t),
    breakfastBiteTaken: t < 0.5 ? (rA.breakfastBiteTaken ?? 0) : (rB.breakfastBiteTaken ?? 0),
    breakfastCrumbPhase: lerp(rA.breakfastCrumbPhase ?? 0, rB.breakfastCrumbPhase ?? 0, t),
    breakfastMilkLift: lerp(rA.breakfastMilkLift ?? 0, rB.breakfastMilkLift ?? 0, t),
    breakfastMilkTiltDeg: lerp(rA.breakfastMilkTiltDeg ?? 0, rB.breakfastMilkTiltDeg ?? 0, t),
    breakfastSteamPhase: lerp(rA.breakfastSteamPhase ?? 0, rB.breakfastSteamPhase ?? 0, t),
    bentoScale: lerp(rA.bentoScale ?? 0, rB.bentoScale ?? 0, t),
    bentoBiteLift: lerp(rA.bentoBiteLift ?? 0, rB.bentoBiteLift ?? 0, t),
    bentoBiteTaken: t < 0.5 ? (rA.bentoBiteTaken ?? 0) : (rB.bentoBiteTaken ?? 0),
    bentoTiltDeg: lerp(rA.bentoTiltDeg ?? 0, rB.bentoTiltDeg ?? 0, t),
    bentoSteamPhase: lerp(rA.bentoSteamPhase ?? 0, rB.bentoSteamPhase ?? 0, t),
    teaSaucerScale: lerp(rA.teaSaucerScale ?? 0, rB.teaSaucerScale ?? 0, t),
    teaSaucerCx:
      rA.teaSaucerCx !== null && rA.teaSaucerCx !== undefined && rB.teaSaucerCx !== null && rB.teaSaucerCx !== undefined
        ? lerp(rA.teaSaucerCx, rB.teaSaucerCx, t)
        : t < 0.5
          ? (rA.teaSaucerCx ?? null)
          : (rB.teaSaucerCx ?? null),
    teaSaucerCy:
      rA.teaSaucerCy !== null && rA.teaSaucerCy !== undefined && rB.teaSaucerCy !== null && rB.teaSaucerCy !== undefined
        ? lerp(rA.teaSaucerCy, rB.teaSaucerCy, t)
        : t < 0.5
          ? (rA.teaSaucerCy ?? null)
          : (rB.teaSaucerCy ?? null),
    cupLiftFromSaucer: lerp(rA.cupLiftFromSaucer ?? 0, rB.cupLiftFromSaucer ?? 0, t),
    dinnerScale: lerp(rA.dinnerScale ?? 0, rB.dinnerScale ?? 0, t),
    dinnerBowlTiltDeg: lerp(rA.dinnerBowlTiltDeg ?? 0, rB.dinnerBowlTiltDeg ?? 0, t),
    dinnerSpoonFull: t < 0.5 ? (rA.dinnerSpoonFull ?? 0) : (rB.dinnerSpoonFull ?? 0),
    dinnerSpoonTiltDeg: lerp(rA.dinnerSpoonTiltDeg ?? 0, rB.dinnerSpoonTiltDeg ?? 0, t),
    dinnerBlowStrength: lerp(rA.dinnerBlowStrength ?? 0, rB.dinnerBlowStrength ?? 0, t),
    dinnerSteamPhase: lerp(rA.dinnerSteamPhase ?? 0, rB.dinnerSteamPhase ?? 0, t),
    openBookScale: lerp(rA.openBookScale ?? 0, rB.openBookScale ?? 0, t),
    openBookSpread: lerp(rA.openBookSpread ?? 0, rB.openBookSpread ?? 0, t),
    openBookPageFlip: t < 0.5 ? (rA.openBookPageFlip ?? -1) : (rB.openBookPageFlip ?? -1),
    openBookSpark: lerp(rA.openBookSpark ?? 0, rB.openBookSpark ?? 0, t),
    wishStarScale: lerp(rA.wishStarScale ?? 0, rB.wishStarScale ?? 0, t),
    wishStarX:
      rA.wishStarX !== null && rA.wishStarX !== undefined && rB.wishStarX !== null && rB.wishStarX !== undefined
        ? lerp(rA.wishStarX, rB.wishStarX, t)
        : t < 0.5
          ? (rA.wishStarX ?? null)
          : (rB.wishStarX ?? null),
    wishStarY:
      rA.wishStarY !== null && rA.wishStarY !== undefined && rB.wishStarY !== null && rB.wishStarY !== undefined
        ? lerp(rA.wishStarY, rB.wishStarY, t)
        : t < 0.5
          ? (rA.wishStarY ?? null)
          : (rB.wishStarY ?? null),
    wishStarOrbitPhase: lerp(rA.wishStarOrbitPhase ?? 0, rB.wishStarOrbitPhase ?? 0, t),
    beddingPresence: lerp(rA.beddingPresence ?? 0, rB.beddingPresence ?? 0, t),
    quiltPullProgress: lerp(rA.quiltPullProgress ?? 0, rB.quiltPullProgress ?? 0, t),
    quiltSnuggleDy: lerp(rA.quiltSnuggleDy ?? 0, rB.quiltSnuggleDy ?? 0, t),
    quiltScale: lerp(rA.quiltScale ?? 0, rB.quiltScale ?? 0, t),
    quiltBreath: lerp(rA.quiltBreath ?? 0, rB.quiltBreath ?? 0, t),
    quiltRollX: lerp(rA.quiltRollX ?? 0, rB.quiltRollX ?? 0, t),
  };
}

function rigCapeGradient(dy, skinLook = look) {
  const pal = skinLook.palette;
  return {
    type: 'linear',
    x1: CX - 22,
    y1: 122 + dy,
    x2: CX + 22,
    y2: 162 + dy,
    stops: [
      { p: 0.0, c: pal.capeTop },
      { p: 0.72, c: pal.capeMid },
      { p: 1.0, c: pal.capeShade },
    ],
  };
}

function isRigArmSleeveAfterHead(rig, arm, isLeft) {
  if (arm && arm.sleeveAfterHead !== undefined && arm.sleeveAfterHead !== null) {
    return Boolean(arm.sleeveAfterHead);
  }
  const override = isLeft ? rig.leftArmAfterHead : rig.rightArmAfterHead;
  if (override !== null && override !== undefined) return Boolean(override);
  return rig.armOrder === 'after_head';
}

function isRigArmHandAfterHead(rig, arm, isLeft) {
  if (arm && arm.handAfterHead !== undefined && arm.handAfterHead !== null) {
    return Boolean(arm.handAfterHead);
  }
  return isRigArmSleeveAfterHead(rig, arm, isLeft);
}

function drawRigArms(p, rig, capeGrad, skinLook = look, layerPass = 'all') {
  const dy = rig.bodyDy;
  const peek = rig.peekBlend ?? 0;
  const mugScale = rig.mugScale ?? 0;
  const mugLift = rig.mugLift ?? 0;
  const lSleeve =
    layerPass === 'all' ||
    (layerPass === 'after_head'
      ? isRigArmSleeveAfterHead(rig, rig.leftArm, true)
      : !isRigArmSleeveAfterHead(rig, rig.leftArm, true));
  const rSleeve =
    layerPass === 'all' ||
    (layerPass === 'after_head'
      ? isRigArmSleeveAfterHead(rig, rig.rightArm, false)
      : !isRigArmSleeveAfterHead(rig, rig.rightArm, false));
  const lHand =
    layerPass === 'all' ||
    (layerPass === 'after_head'
      ? isRigArmHandAfterHead(rig, rig.leftArm, true)
      : !isRigArmHandAfterHead(rig, rig.leftArm, true));
  const rHand =
    layerPass === 'all' ||
    (layerPass === 'after_head'
      ? isRigArmHandAfterHead(rig, rig.rightArm, false)
      : !isRigArmHandAfterHead(rig, rig.rightArm, false));
  if (!lSleeve && !rSleeve && !lHand && !rHand) return;

  if (rig.wandScale > 0.04) {
    if (lHand) {
      drawSkinDancePropV2(
        p,
        rig.leftArm.hx - 1,
        rig.leftArm.hy + dy,
        rig.wandLDeg,
        rig.wandScale,
        false,
        skinLook
      );
    }
    if (rHand) {
      drawSkinDancePropV2(
        p,
        rig.rightArm.hx + 1,
        rig.rightArm.hy + dy,
        rig.wandRDeg,
        rig.wandScale,
        true,
        skinLook
      );
    }
  }
  if (rHand && peek <= 0.45 && (rig.magicWandScale ?? 0) > 0.04) {
    drawSkinMagicStaffV2(
      p,
      rig.rightArm.hx + 1.2,
      rig.rightArm.hy + dy,
      rig.magicWandDeg ?? 18,
      rig.magicWandScale,
      rig.magicWandPulse ?? 0.5,
      skinLook
    );
  }
  if (peek > 0.45) {
    if (lSleeve) drawParametricSleeveOnly(p, rig.leftArm, dy, capeGrad, skinLook);
    if (rSleeve) drawParametricSleeveOnly(p, rig.rightArm, dy, capeGrad, skinLook);
  } else if (mugScale > 0.04) {
    if (lSleeve) drawParametricSleeveOnly(p, rig.leftArm, dy, capeGrad, skinLook);
    if (rSleeve) drawParametricSleeveOnly(p, rig.rightArm, dy, capeGrad, skinLook);
    if (lHand || rHand) {
      drawSkinDrinkVesselV2(
        p,
        rig.mugCx ?? CX,
        rig.mugCy ?? (148.0 + dy * 0.65 - mugLift * 26.2),
        mugScale,
        rig.mugSteamPhase ?? 0,
        rig.mugTiltDeg ?? 0,
        skinLook,
        { blowStrength: rig.mugBlowStrength ?? 0 }
      );
    }
    if (lHand) {
      drawKawaiiHand(p, rig.leftArm.hx, rig.leftArm.hy + dy, {
        pose: rig.leftArm.hPose,
        side: rig.leftArm.hSide,
        rotDeg: rig.leftArm.hRot,
        scale: rig.leftArm.hScale,
        skinLook,
      });
    }
    if (rHand) {
      drawKawaiiHand(p, rig.rightArm.hx, rig.rightArm.hy + dy, {
        pose: rig.rightArm.hPose,
        side: rig.rightArm.hSide,
        rotDeg: rig.rightArm.hRot,
        scale: rig.rightArm.hScale,
        skinLook,
      });
    }
  } else {
    const paintOneSide = (arm, isLeft, doSleeve, doHand) => {
      if (!doSleeve && !doHand) return;
      const bookScale = rig.idleBookScale ?? (rig.holdIdleBook ? 1.0 : 0.0);
      if (isLeft && bookScale > 0.04 && peek < 0.35) {
        if (doSleeve) drawParametricSleeveOnly(p, arm, dy, capeGrad, skinLook);
        if (doHand) {
          if (bookScale < 0.92) {
            drawKawaiiHand(p, arm.hx, arm.hy + dy, {
              pose: arm.hPose,
              side: arm.hSide,
              rotDeg: arm.hRot,
              scale: arm.hScale,
              penTiltDeg: rig.penTiltDeg,
              skinLook,
            });
          }
          drawSkinIdleBookV2(p, arm.hx, arm.hy + dy, skinLook, bookScale);
        }
        return;
      }
      if (doSleeve && doHand) {
        drawParametricArm(p, arm, isLeft, dy, capeGrad, rig.penTiltDeg, skinLook);
      } else if (doSleeve) {
        drawParametricSleeveOnly(p, arm, dy, capeGrad, skinLook);
      } else if (doHand) {
        drawKawaiiHand(p, arm.hx, arm.hy + dy, {
          pose: arm.hPose,
          side: arm.hSide,
          rotDeg: arm.hRot,
          scale: arm.hScale,
          penTiltDeg: rig.penTiltDeg,
          skinLook,
        });
      }
    };
    paintOneSide(rig.leftArm, true, lSleeve, lHand);
    paintOneSide(rig.rightArm, false, rSleeve, rHand);
  }
}

/**
 * 窗沿超薄矮轴星芒机械键盘（Y = 167.4..177.5，底边严格齐平于 PEEK_RIM_Y = 178 之上，绝不向下越界遮挡输入框）
 * hitSide: -1 左手敲击发光 | 1 右手敲击发光 | 2 双手和弦齐按发光 | 0 待命微光
 */
function drawRimCodingKeyboard(p, cx, rimY = PEEK_RIM_Y, scaleOpen = 1.0, hitSide = 0) {
  if (scaleOpen <= 0.04) return;
  const cy = rimY - 5.2;
  p.save();
  if (scaleOpen < 0.999) {
    p.translateRotate(cx, rimY - 0.8, 0, scaleOpen, scaleOpen);
  }

  const topW = 52.0;
  const botW = 61.6;
  const ty = rimY - 10.4;
  const by = rimY - 0.55;

  const caseOps = [
    { op: 'M', x: cx - topW * 0.5, y: ty },
    { op: 'L', x: cx + topW * 0.5, y: ty },
    { op: 'Q', cx: cx + botW * 0.51, cy, x: cx + botW * 0.5, y: by },
    { op: 'L', x: cx - botW * 0.5, y: by },
    { op: 'Q', cx: cx - botW * 0.51, cy, x: cx - topW * 0.5, y: ty },
    { op: 'Z' },
  ];
  p.draw(caseOps, {
    grad: {
      type: 'linear',
      x1: cx,
      y1: ty,
      x2: cx,
      y2: by,
      stops: [
        { p: 0.0, c: [54, 68, 108, 1] },
        { p: 0.65, c: [36, 46, 78, 1] },
        { p: 1.0, c: [24, 31, 54, 1] },
      ],
    },
    stroke: C.lineOuter,
    lw: 1.18,
  });

  const ledActive = hitSide !== 0;
  p.draw(
    [
      { op: 'M', x: cx - botW * 0.44, y: by - 0.95 },
      { op: 'L', x: cx + botW * 0.44, y: by - 0.95 },
    ],
    {
      stroke: ledActive ? [125, 228, 255, 0.95] : [246, 198, 88, 0.72],
      lw: 0.85,
    }
  );

  const hitLeft = hitSide === -1 || hitSide === 2;
  const hitRight = hitSide === 1 || hitSide === 2;
  for (let row = 0; row < 3; row++) {
    const uRow = (row + 0.35) / 3;
    const ry = ty + 1.15 + row * 2.65;
    const rw = lerp(topW - 5.4, botW - 6.8, uRow);
    if (row === 2) {
      const segs = [
        [-0.5, -0.24, 'left', true],
        [-0.22, 0.22, 'space', false],
        [0.24, 0.5, 'right', true],
      ];
      for (const [u0, u1, zone, accent] of segs) {
        const kx = cx + rw * u0;
        const kw = rw * (u1 - u0) - 0.8;
        const lit =
          (zone === 'left' && hitLeft) ||
          (zone === 'right' && hitRight) ||
          (zone === 'space' && hitSide === 2);
        const pressDy = lit ? 0.48 : 0;
        p.draw([{ op: 'RRECT', x: kx + 0.4, y: ry + pressDy, w: kw, h: 2.05 - pressDy * 0.35, r: 0.65 }], {
          fill: lit
            ? [254, 240, 138, 1]
            : accent
              ? [176, 234, 252, 0.96]
              : [255, 252, 246, 0.98],
          stroke: lit ? [217, 119, 6, 0.92] : [76, 92, 134, 0.78],
          lw: 0.55,
        });
      }
      continue;
    }
    const cols = 7;
    const cellW = rw / cols;
    for (let col = 0; col < cols; col++) {
      const kx = cx - rw * 0.5 + col * cellW + 0.45;
      const isLeftCluster = col <= 2;
      const isRightCluster = col >= 4;
      const lit =
        (hitLeft && isLeftCluster && col >= 1) ||
        (hitRight && isRightCluster && col <= 5);
      const pressDy = lit ? 0.52 : 0;
      const isAccentKey = col === 0 || col === cols - 1;
      p.draw([{ op: 'RRECT', x: kx, y: ry + pressDy, w: cellW - 0.9, h: 2.05 - pressDy * 0.35, r: 0.62 }], {
        fill: lit
          ? [254, 240, 138, 1]
          : isAccentKey
            ? [186, 238, 253, 0.95]
            : [255, 252, 246, 0.98],
        stroke: lit ? [217, 119, 6, 0.92] : [76, 92, 134, 0.78],
        lw: 0.55,
      });
    }
  }

  if (hitLeft) {
    drawFourStarGem(p, cx - 15.5, ty - 1.6, 0.34, [250, 204, 21, 1], 14);
  }
  if (hitRight) {
    drawFourStarGem(p, cx + 15.5, ty - 1.6, 0.34, [110, 224, 252, 1], -14);
  }

  p.restore();
}

/**
 * 墙沿前景层绘制：先绘制齐平框沿上方的「矮轴星芒机械键盘」，再绘制左右小肉爪敲击动画！
 */
function drawRimHands(p, rig, skinLook = look) {
  const dy = rig.bodyDy;
  if ((rig.kbScale ?? 0) > 0.04) {
    drawSkinRimInstrumentV2(p, CX, PEEK_RIM_Y, rig.kbScale, rig.kbHitSide ?? 0, skinLook);
  }
  drawKawaiiHand(p, rig.leftArm.hx, rig.leftArm.hy + dy, {
    pose: rig.leftArm.hPose,
    side: rig.leftArm.hSide,
    rotDeg: rig.leftArm.hRot,
    scale: rig.leftArm.hScale,
    penTiltDeg: rig.penTiltDeg ?? -26,
    skinLook,
  });
  if ((rig.magicWandScale ?? 0) > 0.04) {
    drawSkinMagicStaffV2(
      p,
      rig.rightArm.hx + 1.0,
      rig.rightArm.hy + dy,
      rig.magicWandDeg ?? 20,
      rig.magicWandScale,
      rig.magicWandPulse ?? 0.5,
      skinLook
    );
  }
  drawKawaiiHand(p, rig.rightArm.hx, rig.rightArm.hy + dy, {
    pose: rig.rightArm.hPose,
    side: rig.rightArm.hSide,
    rotDeg: rig.rightArm.hRot,
    scale: rig.rightArm.hScale,
    penTiltDeg: rig.penTiltDeg ?? -26,
    skinLook,
  });
}

function drawOutfitBodice(p, CX_, dy, skinLook, peek = 0) {
  const pal = skinLook.palette;
  if (skinLook.id !== 'classic') {
    drawGuochaoUpperRobe(p, CX_, dy, skinLook);
    return;
  }
  if (peek < 0.45 && skinLook.waist === 'none') {
    const sashY = 152.4 + dy;
    const sashOps = [
      { op: 'M', x: CX_ - 18.2, y: sashY - 2.1 },
      { op: 'Q', cx: CX_, cy: sashY + 0.5, x: CX_ + 18.2, y: sashY - 2.1 },
      { op: 'L', x: CX_ + 19.0, y: sashY + 1.6 },
      { op: 'Q', cx: CX_, cy: sashY + 4.3, x: CX_ - 19.0, y: sashY + 1.6 },
      { op: 'Z' },
    ];
    p.draw(
      [
        { op: 'M', x: CX_ - 18.4, y: sashY + 1.8 },
        { op: 'Q', cx: CX_, cy: sashY + 4.9, x: CX_ + 18.4, y: sashY + 1.8 },
      ],
      { stroke: [52, 44, 78, 0.2], lw: 1.4 }
    );
    p.draw(sashOps, {
      grad: {
        type: 'linear',
        x1: CX_ - 18,
        y1: sashY - 2.1,
        x2: CX_ + 18,
        y2: sashY + 3.8,
        stops: [
          { p: 0.0, c: pal.collarTop },
          { p: 1.0, c: pal.collarBot },
        ],
      },
      stroke: C.lineOuter,
      lw: 0.88,
    });
    p.draw(
      [
        { op: 'M', x: CX_ - 17.2, y: sashY - 1.1 },
        { op: 'Q', cx: CX_, cy: sashY + 1.4, x: CX_ + 17.2, y: sashY - 1.1 },
      ],
      { stroke: pal.collarTrim, lw: 0.72 }
    );
    drawFourStarGem(p, CX_, sashY + 1.1, 0.14, C.bowGold, 0);
  }
  if (skinLook.waist === 'none' && skinLook.pattern === 'none') return;

  if (skinLook.pattern === 'crane_cloud') {
    p.draw(
      [
        { op: 'M', x: CX_ - 11, y: 138.0 + dy },
        { op: 'C', c1x: CX_ - 7, c1y: 134.0 + dy, c2x: CX_ + 5, c2y: 134.2 + dy, x: CX_ + 9.0, y: 138.0 + dy },
        { op: 'Q', cx: CX_ + 2.0, cy: 140.1 + dy, x: CX_ - 11, y: 138.0 + dy },
      ],
      { stroke: [pal.accentSoft[0], pal.accentSoft[1], pal.accentSoft[2], 0.8], lw: 0.82 }
    );
    p.draw(
      [
        { op: 'M', x: CX_ + 4.0, y: 138.1 + dy },
        { op: 'L', x: CX_ + 8.0, y: 141.0 + dy },
        { op: 'M', x: CX_ + 1.5, y: 138.3 + dy },
        { op: 'L', x: CX_ - 2.2, y: 141.5 + dy },
      ],
      { stroke: [pal.accentSoft[0], pal.accentSoft[1], pal.accentSoft[2], 0.68], lw: 0.72 }
    );
  } else if (skinLook.pattern === 'koi_scale') {
    p.draw([{ op: 'OVAL', cx: CX_, cy: 138.6 + dy, rx: 7.2, ry: 6.2 }], {
      fill: [pal.capeTop[0], pal.capeTop[1], pal.capeTop[2], 0.26],
      stroke: pal.bow,
      lw: 0.9,
    });
    p.draw(
      [
        { op: 'M', x: CX_ - 3.2, y: 138.2 + dy },
        { op: 'Q', cx: CX_, cy: 135.3 + dy, x: CX_ + 3.7, y: 138.2 + dy },
        { op: 'L', x: CX_ + 2.0, y: 141.8 + dy },
        { op: 'L', x: CX_ - 2.4, y: 141.4 + dy },
        { op: 'Z' },
      ],
      { stroke: pal.bowLight, lw: 0.8 }
    );
  } else if (skinLook.pattern === 'shanhai_wave') {
    for (let i = 0; i < 2; i++) {
      p.draw(
        [
          { op: 'M', x: CX_ - 12 + i * 2, y: 139.5 + dy + i * 2 },
          { op: 'Q', cx: CX_ - 4, cy: 136.5 + dy, x: CX_ + 2, y: 139.5 + dy },
          { op: 'Q', cx: CX_ + 7, cy: 136.5 + dy, x: CX_ + 12 - i * 2, y: 139.5 + dy },
        ],
        { stroke: [pal.accentSoft[0], pal.accentSoft[1], pal.accentSoft[2], i ? 0.48 : 0.72], lw: 0.7 }
      );
    }
    drawFourStarGem(p, CX_ + 1.0, 136.4 + dy, 0.18, [238, 207, 143, 1], 0);
  }

  if (skinLook.waist !== 'none') {
    const wy = 151.6 + dy;
    const waistOps = [
      { op: 'M', x: CX_ - 17.2, y: wy - 2.3 },
      { op: 'Q', cx: CX_, cy: wy + 0.3, x: CX_ + 17.2, y: wy - 2.3 },
      { op: 'L', x: CX_ + 17.8, y: wy + 2.0 },
      { op: 'Q', cx: CX_, cy: wy + 4.6, x: CX_ - 17.8, y: wy + 2.0 },
      { op: 'Z' },
    ];
    p.draw(waistOps, {
      fill: pal.bow,
      stroke: C.lineOuter,
      lw: 0.9,
    });
    p.draw(
      [
        { op: 'M', x: CX_ - 16.2, y: wy - 1.3 },
        { op: 'Q', cx: CX_, cy: wy + 1.2, x: CX_ + 16.2, y: wy - 1.3 },
      ],
      { stroke: pal.bowLight, lw: 0.88 }
    );
    p.draw([{ op: 'RRECT', x: CX_ - 2.8, y: wy - 1.6, w: 5.6, h: 6.0, r: 2.0 }], {
      fill: pal.bowLight,
      stroke: pal.bowDark,
      lw: 0.8,
    });
  }

  if (skinLook.waist === 'jade') {
    p.draw(
      [
        { op: 'M', x: CX_ + 12.0, y: 153.4 + dy },
        { op: 'Q', cx: CX_ + 13.8, cy: 159.4 + dy, x: CX_ + 10.4, y: 163.8 + dy },
        { op: 'Q', cx: CX_ + 7.8, cy: 160.2 + dy, x: CX_ + 8.6, y: 154.0 + dy },
        { op: 'Z' },
      ],
      { fill: [pal.accentSoft[0], pal.accentSoft[1], pal.accentSoft[2], 0.92], stroke: pal.bowDark, lw: 0.72 }
    );
    p.draw([{ op: 'OVAL', cx: CX_ + 11.1, cy: 158.0 + dy, rx: 1.1, ry: 1.5 }], {
      fill: [250, 253, 246, 0.85],
    });
  } else if (skinLook.waist === 'bell_tassel') {
    for (const sgn of [-1, 1]) {
      const x = CX_ + sgn * 13.4;
      p.draw(
        [
          { op: 'M', x, y: 151.8 + dy },
          { op: 'L', x: x + sgn * 0.8, y: 158.7 + dy },
          { op: 'M', x: x - 1.6, y: 158.9 + dy },
          { op: 'L', x: x + 1.6, y: 158.9 + dy },
          { op: 'L', x: x + 0.9, y: 168.8 + dy },
          { op: 'L', x, y: 166.6 + dy },
          { op: 'L', x: x - 0.9, y: 168.8 + dy },
          { op: 'Z' },
        ],
        { fill: pal.bowLight, stroke: pal.bowDark, lw: 0.72 }
      );
      p.draw([{ op: 'OVAL', cx: x, cy: 158.3 + dy, rx: 1.8, ry: 1.7 }], {
        fill: pal.bow,
        stroke: C.lineOuter,
        lw: 0.62,
      });
    }
  } else if (skinLook.waist === 'star_vial') {
    p.draw(
      [
        { op: 'M', x: CX_ - 11.0, y: 153.5 + dy },
        { op: 'L', x: CX_ - 9.8, y: 155.5 + dy },
        { op: 'Q', cx: CX_ - 10.4, cy: 161.2 + dy, x: CX_ - 12.8, y: 163.2 + dy },
        { op: 'Q', cx: CX_ - 15.2, cy: 161.2 + dy, x: CX_ - 15.0, y: 155.5 + dy },
        { op: 'L', x: CX_ - 13.8, y: 153.5 + dy },
        { op: 'Z' },
      ],
      { fill: [56, 105, 116, 0.92], stroke: pal.bowDark, lw: 0.78 }
    );
    p.draw([{ op: 'RRECT', x: CX_ - 13.8, y: 151.8 + dy, w: 3.4, h: 2.6, r: 1.0 }], {
      fill: pal.bowLight,
      stroke: pal.bowDark,
      lw: 0.58,
    });
    drawFourStarGem(p, CX_ - 12.0, 158.7 + dy, 0.16, [189, 231, 238, 1], 0);
  }
}

function drawHairAccessory(p, rig, skinLook) {
  if (skinLook.hairAccessory === 'none') return;
  const pal = skinLook.palette;
  const dy = rig.bodyDy;
  const headX = rig.headX;
  const headY = rig.headY + dy;
  p.save();
  p.translateRotate(headX, headY, rig.headTiltDeg);
  if (skinLook.hairAccessory === 'jade_flower') {
    const ax = headX + 29.2;
    const ay = headY - 12.0;
    p.draw(
      [
        { op: 'M', x: ax + 1.2, y: ay + 1.4 },
        { op: 'C', c1x: ax + 10.4, c1y: ay - 3.8, c2x: ax + 15.2, c2y: ay + 5.2, x: ax + 6.5, y: ay + 6.2 },
        { op: 'C', c1x: ax + 11.8, c1y: ay + 9.3, c2x: ax + 4.7, c2y: ay + 11.2, x: ax + 1.2, y: ay + 5.1 },
        { op: 'Z' },
      ],
      { fill: [127, 177, 147, 0.80], stroke: [59, 103, 84, 0.9], lw: 0.68 }
    );
    p.draw(
      [
        { op: 'M', x: ax - 0.8, y: ay + 1.4 },
        { op: 'C', c1x: ax - 9.8, c1y: ay - 2.0, c2x: ax - 13.2, c2y: ay + 6.1, x: ax - 5.2, y: ay + 6.9 },
        { op: 'Q', cx: ax - 1.0, cy: ay + 5.3, x: ax - 0.8, y: ay + 1.4 },
        { op: 'Z' },
      ],
      { fill: [182, 216, 189, 0.68], stroke: [86, 132, 113, 0.80], lw: 0.56 }
    );
    drawJadeFlower(p, ax, ay, 1.48, [239, 247, 231, 0.98], [204, 160, 80, 1]);
    p.draw([{ op: 'OVAL', cx: ax, cy: ay, rx: 1.35, ry: 1.35 }], {
      fill: [72, 118, 95, 1],
      stroke: [249, 232, 179, 0.9],
      lw: 0.35,
    });
    p.draw(
      [
        { op: 'M', x: ax + 0.6, y: ay + 3.6 },
        { op: 'L', x: ax + 1.4, y: ay + 7.2 },
        { op: 'L', x: ax + 2.2, y: ay + 10.7 },
      ],
      { stroke: [208, 166, 80, 0.95], lw: 0.55 }
    );
    p.draw([{ op: 'OVAL', cx: ax + 2.2, cy: ay + 10.5, rx: 0.75, ry: 0.75 }], {
      fill: [225, 183, 96, 1],
      stroke: [112, 76, 36, 1],
      lw: 0.32,
    });
    drawCrescentCharm(p, ax + 2.7, ay + 14.5, 0.68, [228, 185, 95, 1], [112, 76, 36, 1]);
    p.draw(
      [
        { op: 'M', x: ax + 3.0, y: ay + 17.8 },
        { op: 'Q', cx: ax + 5.3, cy: ay + 23.0, x: ax + 4.5, y: ay + 27.6 },
        { op: 'Q', cx: ax + 3.0, cy: ay + 30.3, x: ax + 1.6, y: ay + 27.5 },
        { op: 'Q', cx: ax + 0.9, cy: ay + 22.8, x: ax + 3.0, y: ay + 17.8 },
        { op: 'Z' },
      ],
      { fill: [138, 193, 153, 0.92], stroke: [64, 112, 92, 0.9], lw: 0.52 }
    );
    drawFourStarGem(p, ax + 4.2, ay + 20.8, 0.068, [231, 240, 219, 0.82], 0);
  } else if (skinLook.hairAccessory === 'lantern_flower') {
    const ax = headX + 27.5;
    const ay = headY - 14.0;
    drawJadeFlower(p, ax - 0.4, ay - 4.0, 0.56, [248, 206, 120, 0.92], [122, 72, 31, 1]);
    p.draw([{ op: 'RRECT', x: ax - 3.0, y: ay - 3.0, w: 6.0, h: 6.0, r: 1.6 }], {
      fill: [194, 60, 48, 1],
      stroke: pal.bowLight,
      lw: 0.72,
    });
    p.draw(
      [
        { op: 'M', x: ax - 3.2, y: ay },
        { op: 'Q', cx: ax, cy: ay - 1.0, x: ax + 3.2, y: ay },
        { op: 'M', x: ax, y: ay - 3.4 },
        { op: 'L', x: ax, y: ay + 3.4 },
      ],
      { stroke: pal.bowLight, lw: 0.62 }
    );
    p.draw(
      [
        { op: 'M', x: ax - 1.8, y: ay + 3.3 },
        { op: 'L', x: ax - 2.2, y: ay + 10.8 },
        { op: 'M', x: ax, y: ay + 3.3 },
        { op: 'L', x: ax, y: ay + 12.3 },
        { op: 'M', x: ax + 1.8, y: ay + 3.3 },
        { op: 'L', x: ax + 2.2, y: ay + 10.8 },
      ],
      { stroke: pal.bow, lw: 0.72 }
    );
    p.draw([{ op: 'RRECT', x: ax - 2.5, y: ay - 4.0, w: 5.0, h: 1.1, r: 0.45 }], {
      fill: [237, 188, 87, 1],
      stroke: [117, 73, 27, 1],
      lw: 0.35,
    });
    p.draw([{ op: 'RRECT', x: ax - 2.5, y: ay + 2.8, w: 5.0, h: 1.1, r: 0.45 }], {
      fill: [237, 188, 87, 1],
      stroke: [117, 73, 27, 1],
      lw: 0.35,
    });
    drawTassel(p, ax + 0.2, ay + 13.0, 6.2, [171, 39, 38, 1], [92, 21, 27, 1]);
  } else if (skinLook.hairAccessory === 'star_pin') {
    const ax = headX - 34.0;
    const ay = headY - 14.5;
    p.draw([{ op: 'RRECT', x: ax, y: ay, w: 21.5, h: 1.5, r: 0.75, rot: (-22 * Math.PI) / 180 }], {
      fill: pal.bowLight,
      stroke: pal.bowDark,
      lw: 0.52,
    });
    drawCrescentCharm(p, headX - 33.2, headY - 8.2, 0.92, [236, 190, 98, 1], [110, 75, 34, 1]);
    drawFourStarGem(p, headX - 24.4, headY - 15.2, 0.34, [173, 222, 226, 1], 18);
    drawFourStarGem(p, headX - 18.2, headY - 10.2, 0.12, [235, 197, 111, 1], 0);
    p.draw(
      [
        { op: 'M', x: headX - 31.0, y: headY - 7.4 },
        { op: 'L', x: headX - 33.2, y: headY + 1.6 },
        { op: 'M', x: headX - 32.0, y: headY - 0.4 },
        { op: 'L', x: headX - 30.2, y: headY + 3.4 },
      ],
      { stroke: [210, 168, 81, 0.94], lw: 0.55 }
    );
    drawFourStarGem(p, headX - 32.8, headY + 5.1, 0.28, [236, 194, 105, 1], 0);
    drawFourStarGem(p, headX - 32.2, headY + 9.6, 0.16, [198, 231, 235, 1], 0);
  }
  p.restore();
}

/**
 * 领口底层自然连接颈柱（严格绘制在衣领与领结之下、后发之上）：
 * 连接旋转后的下巴内根与上衣领窝中心，使衣领自然包裹住脖颈根部，消除头身断裂感！
 */
function drawSenaNeckUnderCollar(p, rig) {
  const peek = rig.peekBlend ?? 0;
  if (peek > 0.46) return;
  const dy = rig.bodyDy;
  const bodyX = (rig.bodyX ?? 0) * (1 - peek);
  const hipSwayX = Math.max(-2.5, Math.min(2.5, (rig.hipSwayX ?? 0) * (1 - peek)));
  const spineDeg = (rig.spineDeg ?? 0) * (1 - peek);
  const headX = rig.headX;
  const headY = rig.headY + dy;
  const hRad = ((rig.headTiltDeg ?? 0) * Math.PI) / 180;
  const sRad = (spineDeg * Math.PI) / 180;

  // 头底端颈上口（距 headCenter 下方 25.0px）
  const topCx = headX - 25.0 * Math.sin(hRad);
  const topCy = headY + 25.0 * Math.cos(hRad);

  // 衣领内窝颈下根（绕腰枢 (hipCx, 139.4+dy) 旋转 spineDeg 后深入领口 2.8px）
  const waistX = CX + bodyX + hipSwayX;
  const waistY = 139.4 + dy;
  const botCx = waistX - (-17.4) * Math.sin(sRad);
  const botCy = waistY + (-17.4) * Math.cos(sRad);

  const neckOps = [
    { op: 'M', x: topCx - 4.3, y: topCy },
    { op: 'L', x: topCx + 4.3, y: topCy },
    { op: 'Q', cx: lerp(topCx, botCx, 0.55) + 4.8, cy: lerp(topCy, botCy, 0.55), x: botCx + 5.8, y: botCy },
    { op: 'Q', cx: botCx, cy: botCy + 1.4, x: botCx - 5.8, y: botCy },
    { op: 'Q', cx: lerp(topCx, botCx, 0.55) - 4.8, cy: lerp(topCy, botCy, 0.55), x: topCx - 4.3, y: topCy },
    { op: 'Z' },
  ];
  p.draw(neckOps, {
    grad: {
      type: 'linear',
      x1: topCx,
      y1: topCy,
      x2: botCx,
      y2: botCy + 1.2,
      stops: [
        { p: 0.0, c: C.skinNeckShade },
        { p: 0.58, c: C.skinBot },
        { p: 1.0, c: [255, 234, 222, 1] },
      ],
    },
  });
  p.draw(
    [
      { op: 'M', x: topCx - 4.2, y: topCy + 0.5 },
      { op: 'Q', cx: lerp(topCx, botCx, 0.55) - 4.6, cy: lerp(topCy, botCy, 0.55), x: botCx - 5.4, y: botCy - 0.3 },
      { op: 'M', x: topCx + 4.2, y: topCy + 0.5 },
      { op: 'Q', cx: lerp(topCx, botCx, 0.55) + 4.6, cy: lerp(topCy, botCy, 0.55), x: botCx + 5.4, y: botCy - 0.3 },
    ],
    { stroke: C.lineSkin, lw: 1.02 }
  );
}

function renderRigFrame(p, rig, skinLook = look, opts = {}) {
  const pal = skinLook.palette;
  const dy = rig.bodyDy;
  const peek = rig.peekBlend ?? 0;
  const nonPeekVis = Math.max(0, 1 - peek * 1.55);
  const bodyX = (rig.bodyX ?? 0) * (1 - peek);
  const hipSwayX = (rig.hipSwayX ?? 0) * (1 - peek);
  const torsoTiltDeg = (rig.torsoTiltDeg ?? 0) * (1 - peek);
  const spineDeg = (rig.spineDeg ?? 0) * (1 - peek);
  const sideTurnX = (rig.sideTurnX ?? 0) * (1 - peek);

  const restDrawDeps = { CX, C, lerp, drawFourStarGem, drawKawaiiHand };
  // 柔和透明落地投影（去掉手办圆盘底座！）
  if (peek < 0.65 && (rig.cushScale ?? 1.0) > 0.04) {
    drawSleekGroundStageV2(
      p,
      skinLook,
      CX + bodyX + hipSwayX * 0.4,
      CUSH_Y,
      Math.max(0, dy * 0.6) + (rig.cushPress ?? 0),
      nonPeekVis * (rig.cushScale ?? 1.0),
      dy
    );
  }
  const beddingVis = rig.beddingPresence ?? rig.quiltScale ?? 0;
  if (beddingVis > 0.04) {
    drawBedtimePlushPillowAndMat(p, rig, skinLook, restDrawDeps);
  }

  const wallClipBottom = lerp(220, PEEK_RIM_Y, easeOutCubic(Math.min(1, peek * 1.38)));
  const useWallPeekMode = peek > 0.02;

  if (useWallPeekMode) {
    p.save();
    p.clip([{ op: 'RRECT', x: 0, y: 0, w: 180, h: wallClipBottom, r: 0 }]);
  }

  if (!rig.frontHugTail) {
    const tailAx = lerp(74 + bodyX + hipSwayX * 0.65, 67, peek);
    const tailAy = lerp(158 + dy * 0.45, PEEK_RIM_Y + 2, peek);
    drawPlushFoxTail(
      p,
      tailAx,
      tailAy,
      rig.tailRootDeg,
      rig.tailMidShift,
      rig.tailTipShift,
      false,
      0,
      skinLook
    );
  }

  const quiltCover = rig.quiltPullProgress ?? rig.quiltScale ?? 0;
  if (peek < 0.52 && quiltCover < 0.62) {
    drawStandingLowerBodyV2(p, CX + bodyX, 161.0, {
      bodyDy: dy,
      airborne: (rig.cushScale ?? 1.0) < 0.25 && beddingVis < 0.05,
      skirtSwayX: rig.skirtSwayX,
      hipSwayX,
      rightFootSwing: rig.rightFootSwing ?? 0,
      leftFootSwing: rig.leftFootSwing ?? null,
      skinLook,
      isWalking: Boolean(rig.isWalking),
      stanceMode: rig.stanceMode ?? 's_curve',
      leftFootDx: rig.leftFootDx ?? 0,
      leftFootLift: rig.leftFootLift ?? 0,
      leftFootRot: rig.leftFootRot ?? 0,
      rightFootDx: rig.rightFootDx ?? 0,
      rightFootLift: rig.rightFootLift ?? 0,
      rightFootRot: rig.rightFootRot ?? 0,
      frontLeg: rig.frontLeg ?? 0,
      spineDeg,
    });
  }

  drawSenaNeckUnderCollar(p, rig);

  const capeGrad = rigCapeGradient(dy, skinLook);
  drawUpperOutfitBodiceAndWaistV2(
    p,
    CX + bodyX,
    dy,
    skinLook,
    peek,
    rig.bowSwayX,
    hipSwayX,
    torsoTiltDeg,
    sideTurnX,
    spineDeg
  );
  if (skinLook.id === 'classic') {
    const useSpinePivot = Math.abs(spineDeg) > 0.02 && peek < 0.35;
    if (useSpinePivot) {
      const clampedHip = Math.max(-2.5, Math.min(2.5, hipSwayX));
      const hipCx = CX + bodyX + clampedHip;
      p.save();
      p.translateRotate(hipCx, 139.4 + dy, spineDeg);
      drawSailorCollarAndBow(
        p,
        hipCx + sideTurnX * 0.6,
        119.6 + dy,
        rig.bowSwayX,
        skinLook
      );
      p.restore();
    } else {
      const collarShoulderShift = Math.max(-1.2, Math.min(1.2, torsoTiltDeg * 0.22)) * (1 - peek);
      drawSailorCollarAndBow(
        p,
        CX + bodyX + collarShoulderShift + sideTurnX * 0.6,
        119.6 + dy,
        rig.bowSwayX,
        skinLook
      );
    }
  }

  if (rig.frontHugTail) {
    drawPlushFoxTail(p, CX + bodyX - 4, 156 + dy * 0.6, 0, 0, 0, true, dy * 0.5, skinLook);
  }

  const effBolsterScale = 0; // 全局禁用挡腰木桌，保持清爽桌宠站姿！
  if (effBolsterScale > 0.04) {
    drawStarlightCloudBolster(
      p,
      CX,
      155.8 + dy * 0.45,
      effBolsterScale,
      rig.bolsterPress ?? 0,
      effectiveBaseDesign,
      rig.deskGlow ?? 0
    );
  }

  const effLapNbScale = (rig.lapNbScale ?? 0) * nonPeekVis;
  if (effLapNbScale > 0.04) {
    drawMiniStarNotebook(
      p,
      CX - 1.5,
      151.4 + dy * 0.45,
      effLapNbScale,
      rig.nbProgress ?? 0.5,
      rig.nbSpark ?? 0
    );
  }

  drawRigArms(p, rig, capeGrad, skinLook, 'before_head');

  if (rig.chestStarScale > 0.04) {
    drawFourStarGem(
      p,
      CX,
      138.8 + dy,
      rig.chestStarScale,
      rig.chestStarRgb,
      rig.chestStarRot
    );
    if (rig.chestOrbit) {
      p.draw([{ op: 'OVAL', cx: CX, cy: 138.8 + dy, rx: 13.8, ry: 4.3, rot: -0.18 }], {
        stroke: [125, 228, 255, 0.78],
        lw: 1.05,
        dash: [4, 3],
      });
    }
  }

  if (beddingVis > 0.04) {
    drawBedtimeTuckedQuilt(p, rig, skinLook, restDrawDeps);
  }

  // 下颌与衣领交接处的细腻接触软阴影（跟随下巴旋转切线，不脏污浅色娃娃领/蝴蝶结）
  const hRadAo = ((rig.headTiltDeg ?? 0) * Math.PI) / 180;
  const aoCx = rig.headX - 30.4 * Math.sin(hRadAo);
  const aoCy = rig.headY + dy + 30.4 * Math.cos(hRadAo) + 0.5;
  p.draw([{ op: 'OVAL', cx: aoCx, cy: aoCy, rx: 9.2, ry: 2.5, rot: hRadAo }], {
    blend: 'multiply',
    fill: [82, 64, 96, 0.15],
  });

  drawKawaiiSenaHead(p, rig.headX, rig.headY + dy, {
    tiltDeg: rig.headTiltDeg,
    eyeMode: rig.eyeMode,
    mouthMode: rig.mouthMode,
    earLDeg: rig.earLDeg,
    earRDeg: rig.earRDeg,
    hairLagX: rig.hairLagX,
    lookX: rig.lookX,
    lookY: rig.lookY,
    extraBlush: rig.extraBlush,
    warmCheekGlow: rig.mugWarmGlow ?? 0,
    skinLook,
  });
  drawHairAccessoryV2(p, rig, skinLook);

  if ((rig.teaSaucerScale ?? 0) > 0.04) {
    drawAfternoonTeaSaucerTreat(p, rig, skinLook, restDrawDeps);
  }
  if ((rig.breakfastScale ?? 0) > 0.04) {
    drawMorningBreakfastProp(p, rig, skinLook, restDrawDeps);
  }
  if ((rig.bentoScale ?? 0) > 0.04) {
    drawStarLunchBentoProp(p, rig, skinLook, restDrawDeps);
  }
  if ((rig.dinnerScale ?? 0) > 0.04) {
    drawEveningDinnerProp(p, rig, skinLook, restDrawDeps);
  }
  if ((rig.openBookScale ?? 0) > 0.04) {
    drawOpenStudyBookProp(p, rig, skinLook, restDrawDeps);
  }
  if ((rig.wishStarScale ?? 0) > 0.04) {
    drawFloatingWishStarProp(p, rig, skinLook, restDrawDeps);
  }
  drawRigArms(p, rig, capeGrad, skinLook, 'after_head');

  if (useWallPeekMode) {
    if (peek > 0.45) {
      drawRimHands(p, rig, skinLook);
    }

    p.draw(
      [
        { op: 'M', x: CX - 38, y: PEEK_RIM_Y - 0.55 },
        { op: 'L', x: CX + 38, y: PEEK_RIM_Y - 0.55 },
      ],
      { stroke: [58, 46, 68, 0.28 * peek], lw: 1.0 }
    );

    p.restore();
  }

  if (rig.heartAlpha > 0.05) {
    const hp = rig.heartProgress;
    const hx = CX + 38 + Math.sin(hp * Math.PI * 2) * 2.2;
    const hy = 56 + dy * 0.7 - hp * 11;
    const hs = 0.95 * rig.heartAlpha;
    p.draw(
      [
        { op: 'M', x: hx, y: hy + 2 * hs },
        { op: 'C', c1x: hx, c1y: hy - 2 * hs, c2x: hx - 5 * hs, c2y: hy - 2 * hs, x: hx - 5 * hs, y: hy + 1.5 * hs },
        { op: 'C', c1x: hx - 5 * hs, c1y: hy + 5 * hs, c2x: hx, c2y: hy + 7.5 * hs, x: hx, y: hy + 9 * hs },
        { op: 'C', c1x: hx, c1y: hy + 7.5 * hs, c2x: hx + 5 * hs, c2y: hy + 5 * hs, x: hx + 5 * hs, y: hy + 1.5 * hs },
        { op: 'C', c1x: hx + 5 * hs, c1y: hy - 2 * hs, c2x: hx, c2y: hy - 2 * hs, x: hx, y: hy + 2 * hs },
        { op: 'Z' },
      ],
      { fill: [252, 118, 144, 0.88 * rig.heartAlpha], stroke: C.white, lw: 0.7 }
    );
  }

  if (rig.sleepBubbleProgress >= 0) {
    const zp = rig.sleepBubbleProgress;
    if (zp <= 1.0) {
      const bcx = rig.headX + 12.2 + zp * 3.8;
      const bcy = rig.headY + dy + 17.6 - zp * 4.8;
      const brx = 3.2 + zp * 6.4;
      const bry = 3.0 + zp * 5.9;
      p.draw([{ op: 'OVAL', cx: bcx, cy: bcy, rx: brx, ry: bry }], {
        grad: {
          type: 'radial',
          cx: bcx - brx * 0.28,
          cy: bcy - bry * 0.3,
          r: brx * 1.15,
          stops: [
            { p: 0.0, c: [255, 255, 255, 0.56] },
            { p: 0.62, c: [214, 240, 255, 0.42] },
            { p: 1.0, c: [196, 181, 253, 0.52] },
          ],
        },
        stroke: [125, 211, 252, 0.82],
        lw: 0.95,
      });
      p.draw([{ op: 'OVAL', cx: bcx - brx * 0.34, cy: bcy - bry * 0.34, rx: brx * 0.26, ry: bry * 0.17, rot: -0.42 }], {
        fill: [255, 255, 255, 0.86],
      });
      p.draw([{ op: 'OVAL', cx: CX + 34, cy: 64 - zp * 8, rx: 2.1, ry: 2.1 }], {
        fill: [226, 242, 255, 0.62 * (0.45 + zp * 0.55)],
        stroke: [148, 196, 242, 0.72],
        lw: 0.75,
      });
      p.draw([{ op: 'OVAL', cx: CX + 41.5, cy: 52 - zp * 6.5, rx: 3.1, ry: 3.1 }], {
        fill: [226, 242, 255, 0.54 * (0.45 + zp * 0.55)],
        stroke: [148, 196, 242, 0.68],
        lw: 0.82,
      });
    } else {
      const popU = Math.min(1, zp - 1.0);
      const alpha = Math.max(0, 1 - popU);
      const pcx = rig.headX + 16.0;
      const pcy = rig.headY + dy + 12.8;
      const ringR = 9.5 + popU * 9.5;
      p.draw([{ op: 'OVAL', cx: pcx, cy: pcy, rx: ringR, ry: ringR * 0.94 }], {
        stroke: [125, 211, 252, 0.75 * alpha],
        lw: 0.95,
        dash: [2.8, 3.2],
      });
      for (let k = 0; k < 6; k++) {
        const ang = (k / 6) * Math.PI * 2 + 0.35;
        const dist = 7.0 + popU * 12.5;
        const dx = pcx + Math.cos(ang) * dist;
        const dyDrop = pcy + Math.sin(ang) * dist * 0.88;
        p.draw([{ op: 'OVAL', cx: dx, cy: dyDrop, rx: 1.5 * alpha + 0.3, ry: 1.5 * alpha + 0.3 }], {
          fill: k % 2 === 0 ? [125, 211, 252, 0.88 * alpha] : [244, 182, 255, 0.86 * alpha],
        });
      }
    }
  }

  if ((rig.dizzyHaloPhase ?? -1) >= 0) {
    const dp = rig.dizzyHaloPhase;
    const env = Math.sin(dp * Math.PI);
    const hcx = rig.headX;
    const hcy = rig.headY + dy - 58;
    p.draw([{ op: 'OVAL', cx: hcx, cy: hcy, rx: 22.5, ry: 5.6, rot: -0.08 }], {
      stroke: [250, 204, 88, 0.72 * env],
      lw: 1.05,
      dash: [4, 3],
    });
    for (let k = 0; k < 3; k++) {
      const ang = dp * Math.PI * 4 + (k * Math.PI * 2) / 3;
      const sx = hcx + Math.cos(ang) * 22.5;
      const sy = hcy + Math.sin(ang) * 5.6;
      const col = k === 1 ? [125, 224, 252, 0.95 * env] : [253, 214, 92, 0.95 * env];
      drawFourStarGem(p, sx, sy, (0.48 + 0.14 * Math.sin(ang)) * env, col, (dp * 180 + k * 30) % 360);
    }
  }

  // 生产精灵带彻底解耦顶星（交由前端 60fps StarCursorController 独立驱动入出场与八大场景响应）；仅静态比对图按需开启并精确跟随头顶轴线！
  if (opts.includeStaticTopStar && rig.topStarScale > 0.05) {
    const hRadStar = ((rig.headTiltDeg ?? 0) * Math.PI) / 180;
    const starX = lerp(rig.headX + Math.sin(hRadStar) * 68, CX, peek);
    const starY = lerp(rig.headY + dy - Math.cos(hRadStar) * 72, Math.max(46, rig.headY + dy - 84), peek);
    drawFourStarGem(p, starX, starY, rig.topStarScale, rig.topStarRgb, rig.headTiltDeg * 0.65);
  }
}

// ============================================================================
// 定义各核心状态的标准首帧锚点与循环帧生成器
// ============================================================================
const IDLE_ZERO = makeIdleNeutralRig();
const IDLE_LOOP_FRAMES = 24;
const SLEEPY_LOOP_FRAMES = 24;

function buildIdleLoopRig(f, total = IDLE_LOOP_FRAMES) {
  const r = makeIdleNeutralRig();
  r.holdIdleBook = true;
  if (f === 0) return r;

  const phase = (f / total) * Math.PI * 2;
  // 严格满足 f=0 精确归零且全周期 C∞ 平滑的五级错相呼吸算子
  const lagWave = (lag) => (Math.cos(lag) - Math.cos(phase - lag)) * 0.5;
  const breathChest = lagWave(0);
  const breathRibbon = lagWave(0.42);
  const breathSleeve = lagWave(0.68);
  const breathSkirt = lagWave(0.95);
  const breathTail = lagWave(1.24);
  const scan = Math.sin(phase);
  const cozyLean = f >= 6 && f <= 14 ? Math.pow(Math.sin(((f - 6) / 8) * Math.PI), 2) : 0;

  r.bodyDy = -breathChest * 1.32 + cozyLean * 0.52;
  r.bolsterPress = breathChest * 0.42 + cozyLean * 0.62;

  const arms = getPresetArms(
    'idle',
    breathSleeve * 0.65,
    breathSleeve * 0.72,
    scan * 0.85 + breathSleeve * 0.55,
    -scan * 0.45 - breathSleeve * 0.35
  );
  r.leftArm = arms.left;
  r.rightArm = arms.right;

  r.headX = CX + scan * 0.42;
  r.headY = 91 - breathRibbon * 0.25;
  r.headTiltDeg = 1.6 + scan * 0.95 + cozyLean * 0.85;
  r.lookX = scan * 0.95;
  r.lookY = 0.25 + breathChest * 0.22;
  r.earLDeg = -2.4 + scan * -1.4 - breathRibbon * 0.4;
  r.earRDeg = 3.0 + scan * 1.4 + cozyLean * 3.5 + breathRibbon * 0.4;
  r.hairLagX = -scan * 0.48;
  r.bowSwayX = scan * 0.42 + breathRibbon * 0.32;
  r.skirtSwayX = scan * 0.45 + breathSkirt * 0.38;

  // 双脚自然微内八稳稳站定，不乱抬单脚！
  r.rightFootSwing = 0;
  r.tailRootDeg = scan * 4.6 - breathTail * 1.15;
  r.tailMidShift = scan * 1.75 - breathTail * 0.92;
  r.tailTipShift = scan * 2.9 - breathTail * 1.55;

  if (f === 19 || f === 21) r.eyeMode = 'blink_half';
  else if (f === 20) r.eyeMode = 'blink_closed';
  r.mouthMode = f >= 7 && f <= 13 ? 'cat' : 'soft_smile';
  return r;
}

function buildTypingBaseRig(lDy = 0, rDy = 0, rDx = 0) {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('typing', lDy, rDy, rDx);
  r.holdIdleBook = false;
  r.idleBookScale = 0;
  r.bodyDy = 0.8;
  r.bolsterScale = 1.0;
  r.bolsterPress = 0.4;
  r.lapNbScale = 0.96;
  r.nbProgress = 0.5;
  r.penTiltDeg = -25.0;
  r.headY = 92.0;
  r.headTiltDeg = -1.2;
  r.lookX = 0.2;
  r.lookY = 1.9;
  r.mouthMode = 'cat';
  r.armOrder = arms.armOrder;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  return r;
}

function buildTypingLoopRig(f, total = 16) {
  // C∞ continuous phase across 3->4, 7->(8->12), 11->12, and 15->(16->4) hover/strike bridges
  const waveAng =
    f < 8
      ? ((f - 4) / 8) * Math.PI * 2
      : ((f - 8) / 8) * Math.PI * 2;
  let lDy = -0.6;
  let rDy = -0.6;
  let rDx = 0;
  let hitSide = 0;
  let tilt = -1.2;
  let earL = -2.0;
  let earR = 2.0;
  let penTilt = -25.0;

  if (f === 0 || f === 1) {
    lDy = f === 0 ? 2.6 : 1.5;
    rDy = -1.2;
    hitSide = f === 0 ? -1 : 0;
    tilt = -2.2;
    earL = -6.5;
  } else if (f === 2 || f === 3) {
    lDy = f === 2 ? 0.3 : -0.6;
    rDy = -0.9;
    tilt = -1.4;
    earL = -3.0;
  } else if (f === 8 || f === 9) {
    rDy = f === 8 ? 2.4 : 1.4;
    rDx = f === 8 ? 2.2 : 1.0;
    lDy = -0.8;
    hitSide = f === 8 ? 1 : 0;
    penTilt = -31.0;
    tilt = 1.4;
    earR = 6.5;
  } else if (f === 10 || f === 11) {
    rDy = f === 10 ? 0.4 : -0.6;
    rDx = f === 10 ? -1.4 : -0.4;
    lDy = -0.7;
    penTilt = -22.0;
    tilt = 0.2;
    earR = 3.0;
  } else {
    lDy = Math.sin(waveAng) * 0.5 - 0.5;
    rDy = -Math.sin(waveAng) * 0.5 - 0.5;
  }

  const r = buildTypingBaseRig(lDy, rDy, rDx);
  r.bodyDy = 0.8 + Math.sin(waveAng) * 0.55;
  r.nbProgress = 0.58 + 0.28 * (0.5 - 0.5 * Math.cos(waveAng));
  r.nbSpark = hitSide !== 0 ? 0.92 : 0;
  r.deskGlow = hitSide !== 0 ? 0.96 : 0.28;
  r.penTiltDeg = penTilt;
  r.tailRootDeg = Math.sin(waveAng - 0.3) * 5.8;
  r.tailMidShift = Math.sin(waveAng - 1.0) * 2.2;
  r.tailTipShift = Math.sin(waveAng - 1.6) * 3.6;
  r.headTiltDeg = tilt;
  r.earLDeg = earL;
  r.earRDeg = earR;
  r.lookX = hitSide * 0.9;
  r.eyeMode = f === 14 ? 'blink_closed' : f === 13 || f === 15 ? 'blink_half' : 'normal';
  return r;
}

// ============================================================================
// 趴墙看电脑双手敲代码 (`peeking_loop`) · 停手看屏伴读 (`peeking_listen_loop`) · 乖巧小憩 (`peeking_rest_loop`)
// 严格齐平 PEEK_RIM_Y = 178（绝不越界遮挡外部输入框内容），支持 0 前摇左爪/右爪/双爪和弦切片！
// ============================================================================
function buildPeekingBaseRig() {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('peeking_coding', 0, 0, 0, 0);
  r.holdIdleBook = false;
  r.idleBookScale = 0;
  r.bodyDy = 40.2;
  r.peekBlend = 1.0;
  r.chairScale = 0;
  r.bolsterScale = 0;
  r.lapNbScale = 0;
  r.mugScale = 0;
  r.nbScale = 0;
  r.kbScale = 1.0;
  r.kbHitSide = 0;
  r.headX = CX;
  r.headY = 99.6;
  r.headTiltDeg = 0.6;
  r.mouthMode = 'cat';
  r.lookX = 0.0;
  r.lookY = -0.35; // 抬眸注视前方电脑屏幕代码与输入区，不再低头埋脸
  r.extraBlush = true;
  r.earLDeg = -5.2;
  r.earRDeg = 5.2;
  r.armOrder = arms.armOrder;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.topStarScale = 0.86;
  r.topStarRgb = [110, 224, 252, 1];
  return r;
}

function buildPeekingClimbStartRig(f, total = 8) {
  const u = f / (total - 1);
  // 0..2: 双爪扒住框沿探出脑袋；3..7: 展开超薄星芒矮轴键盘并抬起双爪进入看屏敲代码就绪态！
  const climbCurve =
    u < 0.22
      ? (u / 0.22) * 0.25
      : u < 0.72
        ? 0.25 + easeOutCubic((u - 0.22) / 0.5) * 0.86
        : 1.11 - ((u - 0.72) / 0.28) * 0.11;
  const bodyOffset = lerp(68.0, 40.2, climbCurve);
  const pawSettle = u < 0.35 ? lerp(2.2, 0, easeOutCubic(u / 0.35)) : 0;
  const r = buildPeekingBaseRig();
  r.bodyDy = bodyOffset;
  r.peekBlend = 1.0;

  const comp = 40.2 - bodyOffset + pawSettle;
  const propT = u < 0.3 ? 0 : easeOutCubic(Math.min(1, (u - 0.3) / 0.7));
  r.kbScale = propT > 0 ? lerp(0.0, 1.0, propT) : 0;

  if (u < 0.36) {
    const gripArms = getPresetArms('peeking_grip', comp, comp);
    r.leftArm = gripArms.left;
    r.rightArm = gripArms.right;
  } else {
    const gripArms = getPresetArms('peeking_grip', comp, comp);
    const codeArms = getPresetArms('peeking_coding', comp, comp, 0, 0);
    const blendArm = easeOutCubic((u - 0.36) / 0.64);
    r.leftArm = lerpArm(gripArms.left, codeArms.left, blendArm);
    r.rightArm = lerpArm(gripArms.right, codeArms.right, blendArm);
  }

  r.earLDeg = lerp(-14.5, -5.2, Math.min(1, u * 1.25));
  r.earRDeg = lerp(14.5, 5.2, Math.min(1, u * 1.25));
  r.headTiltDeg = lerp(-1.8, 0.6, easeOutCubic(u));
  r.tailRootDeg = lerp(-14, 4, easeOutCubic(u));
  r.eyeMode = u > 0.45 && u < 0.82 ? 'sparkle' : 'normal';
  r.mouthMode = u > 0.5 && u < 0.85 ? 'smile_open' : 'cat';
  return r;
}

function buildPeekingDuckEndRig(f, total = 7) {
  const u = f / (total - 1);
  if (f === total - 1) {
    return makeIdleNeutralRig();
  }
  const duckT = u < 0.2 ? -0.05 * (u / 0.2) : easeInOutCubic((u - 0.2) / 0.8);
  const bodyOffset = lerp(40.2, 66.0, duckT);
  const r = buildPeekingBaseRig();
  r.bodyDy = bodyOffset;
  r.peekBlend = u > 0.82 ? 1.0 - (u - 0.82) / 0.18 : 1.0;
  r.idleBookScale = u > 0.72 ? (u - 0.72) / 0.28 : 0;
  r.holdIdleBook = r.idleBookScale > 0.04;
  r.kbScale = Math.max(0, 1.0 - easeInOutCubic(Math.min(1, u / 0.55)));

  const comp = 40.2 - bodyOffset;
  const gripArms = getPresetArms('peeking_grip', comp, comp);
  const codeArms = getPresetArms('peeking_coding', comp, comp, 0, 0);
  const toGrip = easeInOutCubic(Math.min(1, u / 0.5));
  r.leftArm = lerpArm(codeArms.left, gripArms.left, toGrip);
  r.rightArm = lerpArm(codeArms.right, gripArms.right, toGrip);

  r.earLDeg = lerp(-5.2, -14, Math.max(0, duckT));
  r.earRDeg = lerp(5.2, 14, Math.max(0, duckT));
  r.eyeMode = u > 0.35 ? 'blink_half' : 'normal';
  return r;
}

const PEEK_LOOP_FRAMES = 32;

/**
 * `peeking_loop` (32 帧)：看电脑屏幕 + 左右手交替 / 双爪和弦 0 前摇敲击矮轴机械键盘！
 * - Frame 0: PEEKING_ZERO 共享悬腕待命锚点（切换零跳帧）
 * - Frames 1..7: 左爪敲击切片（Frame 1 为 0 前摇触底帧 kbHitSide = -1，随后弹性回弹至悬停）
 * - Frame 8: 中性过渡帧
 * - Frames 9..15: 右爪敲击切片（Frame 9 为 0 前摇触底帧 kbHitSide = +1，随后弹性回弹至悬停）
 * - Frame 16: 中性过渡帧
 * - Frames 17..22: 双爪和弦齐按切片（Frame 17 为双爪触底帧 kbHitSide = 2，星眸微亮回弹）
 * - Frames 23..31: 悬腕看屏幕就绪子循环（900ms 连击间歇内平滑微呼吸扫视屏幕）
 */
function buildPeekingLoopRig(f, total = PEEK_LOOP_FRAMES) {
  const r = buildPeekingBaseRig();
  if (f === 0) return r;

  const phase = (2 * Math.PI * f) / total;
  const breath = (1 - Math.cos(phase)) * 0.34;
  r.bodyDy += breath;

  let lDy = -breath;
  let rDy = -breath;
  let lDx = 0;
  let rDx = 0;
  let hitSide = 0;
  let headNod = 0;
  let headShiftX = 0;
  let tiltDelta = 0;
  let lookShiftX = 0;
  let earLBoost = 0;
  let earRBoost = 0;

  if (f >= 1 && f <= 7) {
    const k = [1.0, 0.72, 0.32, 0.04, -0.14, -0.08, 0.0][f - 1];
    lDy += k * 2.85;
    lDx = -k * 1.15;
    rDy += -0.65 * Math.max(0, k);
    hitSide = f <= 2 ? -1 : 0;
    headNod = k * 0.75;
    headShiftX = -k * 0.55;
    tiltDelta = -k * 1.65;
    lookShiftX = -0.65 * Math.max(0, k);
    earLBoost = -k * 3.8;
  } else if (f >= 9 && f <= 15) {
    const k = [1.0, 0.72, 0.32, 0.04, -0.14, -0.08, 0.0][f - 9];
    rDy += k * 2.85;
    rDx = k * 1.15;
    lDy += -0.65 * Math.max(0, k);
    hitSide = f <= 10 ? 1 : 0;
    headNod = k * 0.75;
    headShiftX = k * 0.55;
    tiltDelta = k * 1.65;
    lookShiftX = 0.65 * Math.max(0, k);
    earRBoost = k * 3.8;
  } else if (f >= 17 && f <= 22) {
    const k = [1.0, 0.68, 0.25, -0.12, -0.06, 0.0][f - 17];
    lDy += k * 2.65;
    rDy += k * 2.65;
    lDx = -k * 0.75;
    rDx = k * 0.75;
    hitSide = f <= 18 ? 2 : 0;
    headNod = k * 1.05;
    earLBoost = -k * 4.2;
    earRBoost = k * 4.2;
    if (f === 17 || f === 18) {
      r.eyeMode = 'sparkle';
      r.mouthMode = 'smile_open';
    }
  } else if (f >= 23) {
    const subPhase = ((f - 23) / 9) * Math.PI * 2;
    const scan = Math.sin(subPhase);
    lDy += Math.sin(subPhase) * 0.28 - 0.25;
    rDy += -Math.sin(subPhase) * 0.28 - 0.25;
    headShiftX = scan * 0.45;
    tiltDelta = scan * 0.85;
    lookShiftX = scan * 1.35;
    if (f === 27 || f === 29) r.eyeMode = 'blink_half';
    else if (f === 28) r.eyeMode = 'blink_closed';
  }

  const arms = getPresetArms('peeking_coding', lDy, rDy, rDx, lDx);
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.kbHitSide = hitSide;

  r.headX = CX + headShiftX;
  r.headY = 99.6 + headNod;
  r.headTiltDeg = 0.6 + tiltDelta;
  r.lookX = lookShiftX;
  r.lookY = -0.35 + (hitSide !== 0 ? 0.22 : 0);
  r.hairLagX = -headShiftX * 0.45;
  r.earLDeg = -5.2 + earLBoost;
  r.earRDeg = 5.2 + earRBoost;

  r.tailRootDeg = 4 + Math.sin(phase * 2) * 5.0;
  r.tailMidShift = Math.sin(phase * 2 - 0.45) * 2.1;
  r.tailTipShift = Math.sin(phase * 2 - 0.9) * 3.4;
  return r;
}

/**
 * `peeking_listen_loop` (32 帧)：停手时双爪轻悬在矮轴键盘上方，抬眸认真看电脑屏幕伴读！
 */
function buildPeekingListenRig(f, total = PEEK_LOOP_FRAMES) {
  const r = buildPeekingBaseRig();
  if (f === 0) return r;

  const phase = (2 * Math.PI * f) / total;
  const holdEnv =
    easeInOutCubic(Math.min(1, f / 5)) *
    (1 - easeInOutCubic(Math.max(0, (f - 26) / (total - 26))));

  const breath = (1 - Math.cos(phase)) * 0.38;
  r.bodyDy += breath;

  const scan = Math.sin(phase);
  r.headY = 99.6 - 1.35 * holdEnv;
  r.headX = CX + (0.6 + scan * 1.05) * holdEnv;
  r.headTiltDeg = 0.6 + (2.4 + scan * 1.35) * holdEnv;
  r.lookX = scan * 2.35 * holdEnv;
  r.lookY = -0.35 - 0.45 * holdEnv;
  r.hairLagX = -scan * 0.6 * holdEnv;
  r.mouthMode = holdEnv > 0.4 ? 'soft_smile' : 'cat';

  const arms = getPresetArms(
    'peeking_coding',
    -breath - 0.85 * holdEnv,
    -breath - 0.85 * holdEnv,
    -0.8 * holdEnv,
    0.8 * holdEnv
  );
  r.leftArm = arms.left;
  r.rightArm = arms.right;

  if (f >= 9 && f <= 13) {
    r.earRDeg -= [3, 9.0, 10.5, 5.0, 1.5][f - 9] * holdEnv;
  }
  r.earLDeg -= 1.5 * holdEnv;
  r.tailRootDeg = 4 + Math.sin(phase) * 3.4;
  r.tailMidShift = Math.sin(phase - 0.4) * 1.5;
  r.tailTipShift = Math.sin(phase - 0.8) * 2.5;

  if (f === 23 || f === 25) r.eyeMode = 'blink_half';
  else if (f === 24) r.eyeMode = 'blink_closed';
  return r;
}

/**
 * `peeking_rest_loop` (32 帧)：久置停手时双爪轻搭键盘后沿乖巧微憩
 */
function buildPeekingRestRig(f, total = PEEK_LOOP_FRAMES) {
  const r = buildPeekingBaseRig();
  if (f === 0) return r;

  const phase = (2 * Math.PI * f) / total;
  const settle =
    easeInOutCubic(Math.min(1, f / 7)) *
    (1 - easeInOutCubic(Math.max(0, (f - 24) / (total - 24))));

  const breath = (1 - Math.cos(phase * 2)) * 0.42 * settle;
  r.headY = 99.6 + 5.2 * settle + breath;
  r.headX = CX - 2.2 * settle;
  r.headTiltDeg = 0.6 - 4.6 * settle;
  r.earLDeg = -5.2 - 3.2 * settle;
  r.earRDeg = 5.2 + 4.0 * settle;

  const arms = getPresetArms('peeking_coding', 0.45 * settle, 0.45 * settle, -1.2 * settle, 1.2 * settle);
  r.leftArm = arms.left;
  r.rightArm = arms.right;

  r.tailRootDeg = 4 + 1.6 * Math.sin(phase);
  r.tailTipShift = 1.8 * Math.sin(phase);
  r.eyeMode = settle > 0.7 ? 'sleep' : settle > 0.18 ? 'blink_half' : 'normal';
  r.mouthMode = settle > 0.5 ? 'sleep_dot' : 'soft_smile';
  return r;
}

/**
 * `peeking_magic_loop` (32 帧)：趴在输入框顶边上施展星光魔法优化提示词（全帧严格 Y <= 178，Frame 0 对齐 PEEKING_ZERO）
 */
function buildPeekingMagicRig(f, total = PEEK_LOOP_FRAMES) {
  const r = buildPeekingBaseRig();
  if (f === 0) return r;

  const phase = (2 * Math.PI * f) / total;
  const castEnv =
    easeOutCubic(Math.min(1, f / 4)) *
    (1 - easeInOutCubic(Math.max(0, (f - 27) / (total - 27))));
  const fig8X = Math.sin(phase * 2);
  const fig8Y = Math.cos(phase * 2);
  const pulse = 0.5 + 0.5 * Math.sin(phase * 3);

  r.bodyDy = 40.2 - 1.45 * castEnv + Math.sin(phase * 2) * 0.45 * castEnv;
  const codeArms = getPresetArms('peeking_coding', 0, 0, 0, 0);
  const magicArms = getPresetArms(
    'peeking_magic',
    -0.35 * castEnv,
    fig8Y * 2.4 * castEnv,
    fig8X * 3.8 * castEnv,
    0.4 * castEnv
  );
  r.leftArm = lerpArm(codeArms.left, magicArms.left, castEnv);
  r.rightArm = lerpArm(codeArms.right, magicArms.right, castEnv);
  r.kbHitSide = castEnv > 0.65 && f % 8 < 3 ? 2 : 0;
  r.magicWandScale = castEnv * 0.94;
  r.magicWandDeg = 22 + fig8X * 16 * castEnv;
  r.magicWandPulse = pulse;

  r.headX = CX + fig8X * 1.15 * castEnv;
  r.headY = 99.6 - 1.35 * castEnv;
  r.headTiltDeg = 0.6 + (2.2 + fig8X * 2.4) * castEnv;
  r.lookX = fig8X * 1.2 * castEnv;
  r.lookY = -0.55 * castEnv;
  r.earLDeg = -5.2 - (4.2 + pulse * 2.8) * castEnv;
  r.earRDeg = 5.2 + (4.8 + pulse * 3.2) * castEnv;
  r.eyeMode = castEnv > 0.35 ? (f >= 14 && f <= 17 ? 'wink_right' : 'sparkle') : 'normal';
  r.mouthMode = castEnv > 0.3 ? 'smile_open' : 'cat';
  r.extraBlush = true;
  r.chestStarScale = 0.72 * castEnv;
  r.chestStarRgb = [125, 228, 255, 1];
  r.chestStarRot = (f / total) * 360;
  r.topStarScale = 0.86 + 0.22 * castEnv * pulse;
  r.topStarRgb = [253, 224, 98, 1];
  r.tailRootDeg = 4 + Math.sin(phase * 2) * 8.5 * castEnv;
  r.tailMidShift = Math.sin(phase * 2 - 0.5) * 3.2 * castEnv;
  r.tailTipShift = Math.sin(phase * 2 - 1.0) * 5.2 * castEnv;
  return r;
}

function buildMagicCastBaseRig() {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('magic_cast', 0, 0, 0, 0);
  r.holdIdleBook = false;
  r.idleBookScale = 0;
  r.bodyDy = -2.4;
  r.bolsterScale = 0;
  r.armOrder = arms.armOrder;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.magicWandScale = 1.0;
  r.magicWandDeg = 18;
  r.magicWandPulse = 0.6;
  r.headY = 89.8;
  r.headTiltDeg = 2.2;
  r.eyeMode = 'sparkle';
  r.mouthMode = 'smile_open';
  r.extraBlush = true;
  r.earLDeg = -9.5;
  r.earRDeg = 10.5;
  r.chestStarScale = 0.96;
  r.chestStarRgb = [112, 232, 255, 1];
  r.chestOrbit = true;
  r.topStarScale = 1.04;
  r.topStarRgb = [253, 224, 98, 1];
  return r;
}

function buildMagicCastLoopRig(f, total = 20) {
  const phase = (f / total) * Math.PI * 2;
  const arcX = Math.sin(phase);
  const arcY = Math.cos(phase * 2);
  const pulse = 0.5 + 0.5 * Math.sin(phase * 2);
  const r = buildMagicCastBaseRig();
  const arms = getPresetArms(
    'magic_cast',
    -pulse * 1.6,
    arcY * 3.4 - 1.2,
    arcX * 5.2,
    -arcX * 1.4
  );
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.bodyDy = -2.4 - Math.sin(phase) * 2.1;
  r.skirtSwayX = arcX * 2.8;
  r.rightFootSwing = Math.sin(phase * 2) * 2.4;
  r.bowSwayX = arcX * 1.5;
  r.magicWandDeg = 18 + arcX * 22;
  r.magicWandPulse = pulse;
  r.headX = CX + arcX * 1.5;
  r.headY = 89.8 - Math.sin(phase) * 1.1;
  r.headTiltDeg = 1.8 + arcX * 3.8;
  r.lookX = arcX * 1.2;
  r.lookY = -0.45;
  r.earLDeg = -9.5 + arcX * 4.2;
  r.earRDeg = 10.5 + arcX * 4.2;
  r.hairLagX = -arcX * 1.2;
  r.tailRootDeg = arcX * 10.5;
  r.tailMidShift = Math.sin(phase - 0.7) * 4.0;
  r.tailTipShift = Math.sin(phase - 1.3) * 6.5;
  r.chestStarScale = 0.92 + pulse * 0.16;
  r.chestStarRot = (f / total) * 360;
  r.eyeMode = f >= 9 && f <= 12 ? 'wink_right' : 'sparkle';
  r.topStarScale = 0.96 + pulse * 0.18;
  return r;
}

function buildDancingBaseRig() {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('dancing', 0, 0);
  r.holdIdleBook = false;
  r.idleBookScale = 0;
  r.bodyDy = -4.5;
  r.bolsterScale = 0;
  r.lookX = 0;
  r.lookY = 0;
  r.headTiltDeg = 0;
  r.armOrder = arms.armOrder;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.wandScale = 1.0;
  r.eyeMode = 'happy_arc';
  r.mouthMode = 'smile_open';
  r.extraBlush = true;
  r.topStarScale = 0.98;
  r.topStarRgb = [250, 204, 72, 1];
  return r;
}

function buildDancingLoopRig(f, total = 32, skinLookOverride = look) {
  return buildViralDanceRigV3(buildDancingBaseRig(), skinLookOverride, f, total);
}

function buildCooldownBaseRig() {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('cooldown', 0, 0);
  r.bolsterScale = 1.0;
  r.lookX = 0;
  r.lookY = 0;
  r.armOrder = arms.armOrder;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.headTiltDeg = 3.8;
  r.eyeMode = 'wink_right';
  r.mouthMode = 'smile_open';
  r.extraBlush = true;
  r.earLDeg = -4;
  r.earRDeg = 7;
  r.topStarScale = 0.92;
  r.topStarRgb = [250, 204, 72, 1];
  return r;
}

function buildCooldownLoopRig(f, total = 12) {
  const phase = (f / total) * Math.PI * 2;
  const wave = Math.sin(phase) * 2.2;
  const arms = getPresetArms('cooldown', 0, wave);
  const r = buildCooldownBaseRig();
  r.bodyDy = Math.sin(phase) * -1.4;
  r.rightArm = arms.right;
  r.rightFootSwing = Math.sin(phase) * 1.6;
  r.tailRootDeg = Math.sin(phase) * 7.5;
  r.tailTipShift = Math.sin(phase - 1.0) * 4.2;
  r.headTiltDeg = 3.8 + Math.sin(phase) * 1.4;
  return r;
}

function buildBrowsingBaseRig() {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('browsing');
  r.holdIdleBook = false;
  r.idleBookScale = 0;
  r.bolsterScale = 1.0;
  r.bolsterPress = 0.65;
  r.armOrder = arms.armOrder;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.headX = CX;
  r.headY = 91.6;
  r.headTiltDeg = 1.6;
  r.earLDeg = -5.5;
  r.earRDeg = 6.5;
  r.lookX = -1.2;
  r.lookY = 0.5;
  r.mouthMode = 'cat';
  return r;
}

function buildBrowsingLoopRig(f, total = 16) {
  const phase = (f / total) * Math.PI * 2;
  const r = buildBrowsingBaseRig();
  r.bodyDy = Math.sin(phase) * -1.1;
  r.bolsterPress = 0.65 + (1 - Math.cos(phase)) * 0.25;
  r.rightFootSwing = Math.sin(phase - 0.5) * 1.4;
  r.tailRootDeg = Math.sin(phase - 0.5) * 4.2;
  r.tailTipShift = Math.sin(phase - 1.5) * 2.6;
  r.headTiltDeg = 1.6 + Math.sin(phase) * 1.6;
  r.earLDeg = -5.5 - Math.sin(phase * 2) * 1.8;
  r.earRDeg = 6.5 + Math.sin(phase * 2) * 2.2;
  r.lookX = Math.sin(phase) * 1.85;
  r.lookY = 0.5 + Math.cos(phase) * 0.35;
  r.eyeMode = f === 13 ? 'blink_closed' : f === 12 || f === 14 ? 'blink_half' : 'normal';
  return r;
}

function buildSleepyBaseRig() {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('sleepy');
  r.holdIdleBook = false;
  r.idleBookScale = 0;
  r.bolsterScale = 1.0;
  r.bolsterPress = 0.38;
  r.mugScale = 0.92;
  r.mugCx = CX + 22.8;
  r.mugCy = 147.8;
  r.mugSteamPhase = 0.0;
  r.mugTiltDeg = -1.2;
  r.lookX = 0;
  r.lookY = 0;
  r.frontHugTail = false;
  r.tailRootDeg = 6.5;
  r.armOrder = arms.armOrder;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.headX = CX + 1.6;
  r.headY = 92.6;
  r.headTiltDeg = 4.8;
  r.eyeMode = 'sleep';
  r.mouthMode = 'soft_smile';
  r.extraBlush = true;
  r.earLDeg = -11.5;
  r.earRDeg = 11.5;
  r.topStarScale = 0.48;
  r.topStarRgb = [253, 224, 132, 1];
  r.sleepBubbleProgress = -1;
  return r;
}

function buildSleepyLoopRig(f, total = SLEEPY_LOOP_FRAMES) {
  const phase = (f / total) * Math.PI * 2;
  const breathWave = Math.sin(phase);
  const inhale = (1 - Math.cos(phase)) * 0.5;
  const r = buildSleepyBaseRig();
  const arms = getPresetArms('sleepy', -inhale * 0.65, -inhale * 0.65);
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.bodyDy = breathWave * 1.2;
  r.bolsterPress = 0.38 + inhale * 0.26;
  r.mugCy = 147.8 + r.bodyDy * 0.45;
  r.tailRootDeg = 6.5 + breathWave * 2.8;
  r.tailMidShift = breathWave * 1.1;
  r.tailTipShift = breathWave * 1.9;
  r.headY = 92.6 + breathWave * 0.55;
  r.headTiltDeg = 4.8 + Math.sin(phase - 0.35) * 1.25;
  r.earLDeg = -11.5 - inhale * 1.8;
  r.earRDeg = 11.5 + inhale * 1.8;
  r.mugSteamPhase = (f / total) % 1.0;
  r.mugTiltDeg = -1.2 + breathWave * 0.35;
  r.mouthMode = f >= 9 && f <= 16 ? 'sleep_dot' : 'soft_smile';
  r.sleepBubbleProgress = f === 0 ? -1 : 0.08 + inhale * 0.86;
  r.topStarScale = 0.44 + inhale * 0.12;
  return r;
}

function buildThinkingBaseRig() {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('cup_chest');
  r.holdIdleBook = false;
  r.idleBookScale = 0;
  r.bolsterScale = 0;
  r.lookX = 0;
  r.lookY = 0;
  r.headTiltDeg = 0;
  r.armOrder = arms.armOrder;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.headY = 90.5;
  r.eyeMode = 'sleep';
  r.mouthMode = 'cat';
  r.chestStarScale = 0.94;
  r.chestStarRgb = [96, 212, 255, 1];
  r.chestOrbit = true;
  return r;
}

function buildThinkingLoopRig(f, total = 16) {
  const phase = (f / total) * Math.PI * 2;
  const r = buildThinkingBaseRig();
  r.bodyDy = Math.sin(phase) * -1.4;
  r.rightFootSwing = Math.sin(phase) * 1.1;
  r.tailRootDeg = Math.sin(phase) * 4.5;
  r.headTiltDeg = Math.sin(phase) * 1.8;
  r.earLDeg = Math.sin(phase) * -2.8;
  r.earRDeg = Math.sin(phase) * 2.8;
  r.chestStarScale = 0.94 + Math.sin(phase * 2) * 0.08;
  r.chestStarRot = (f / total) * 180;
  return r;
}

function buildHappyBaseRig() {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('happy');
  r.holdIdleBook = false;
  r.idleBookScale = 0;
  r.bolsterScale = 0;
  r.lookX = 0;
  r.lookY = 0;
  r.headTiltDeg = 0;
  r.armOrder = arms.armOrder;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.headY = 90.5;
  r.eyeMode = 'happy_arc';
  r.mouthMode = 'smile_open';
  r.extraBlush = true;
  r.earLDeg = -9.5;
  r.earRDeg = 9.5;
  r.heartAlpha = 1.0;
  r.topStarScale = 0.96;
  r.topStarRgb = [250, 204, 72, 1];
  return r;
}

function buildHappyLoopRig(f, total = 16) {
  const phase = (f / total) * Math.PI * 2;
  const r = buildHappyBaseRig();
  r.bodyDy = Math.sin(phase) * -2.0;
  r.rightFootSwing = Math.sin(phase * 2) * 2.2;
  r.tailRootDeg = Math.sin(phase) * 9.0;
  r.tailTipShift = Math.sin(phase - 1.0) * 5.2;
  r.headTiltDeg = Math.sin(phase) * 2.8;
  r.earLDeg = -9.5 + Math.sin(phase * 2) * 3.0;
  r.earRDeg = 9.5 - Math.sin(phase * 2) * 3.0;
  r.heartProgress = f / total;
  return r;
}

function buildFidgetSingleRig(f, total = 16) {
  const u = f / (total - 1);
  const env = Math.sin(u * Math.PI);
  const r = makeIdleNeutralRig();
  r.bodyDy = -env * 1.6;
  r.bolsterPress = (1 - env) * 0.3;
  const arms = getPresetArms('idle', -r.bodyDy * 0.5, -env * 1.2, env * 0.8);
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.lookX = Math.sin(u * Math.PI * 2) * 0.65 * env;
  r.lookY = lerp(0.35, -0.45, env);
  r.headTiltDeg = 1.6 + Math.sin(u * Math.PI * 2) * 2.8 * env;
  const twitch = Math.sin(u * Math.PI * 4) * 8.5 * env;
  r.earLDeg = -2.4 - Math.abs(twitch) - env * 3.2;
  r.earRDeg = 3.0 + Math.abs(twitch) + env * 3.2;
  r.rightFootSwing = Math.sin(u * Math.PI * 2) * 2.2 * env;
  r.tailRootDeg = Math.sin(u * Math.PI * 2) * 6.8 * env;
  r.eyeMode = u > 0.22 && u < 0.78 ? 'sparkle' : 'normal';
  r.mouthMode = u > 0.24 && u < 0.76 ? 'smile_open' : 'soft_smile';
  return r;
}

function buildPatSingleRig(f, total = 14) {
  const u = f / (total - 1);
  const env = Math.sin(u * Math.PI);
  const target = buildHappyBaseRig();
  target.earLDeg = -14;
  target.earRDeg = 14;
  target.headY = 92.8;
  target.heartProgress = u;
  return lerpRig(IDLE_ZERO, target, easeInOutCubic(env));
}

function buildPokeCheekSingleRig(f, total = 16) {
  const u = f / (total - 1);
  const recoil = u < 0.22
    ? easeOutCubic(u / 0.22)
    : u > 0.76
      ? 1 - easeInOutCubic((u - 0.76) / 0.24)
      : 1 - 0.12 * Math.sin(((u - 0.22) / 0.54) * Math.PI * 2);
  const r = makeIdleNeutralRig();
  r.bodyDy = recoil * 0.85;
  r.bolsterPress = recoil * 0.55;
  const arms = getPresetArms('wave_hello', -recoil * 1.4, -recoil * 2.2, -recoil * 3.8);
  r.leftArm = IDLE_ZERO.leftArm;
  r.rightArm = lerpArm(IDLE_ZERO.rightArm, arms.right, recoil);
  r.armOrder = recoil > 0.18 ? 'after_head' : 'before_head';
  r.headX = CX - recoil * 3.8;
  r.headY = 91 + recoil * 1.1;
  r.headTiltDeg = 1.6 - recoil * 6.4;
  r.lookX = recoil * 1.8;
  r.lookY = lerp(0.35, -0.5, recoil);
  r.earLDeg = -2.4 - recoil * 9.2;
  r.earRDeg = 3.0 + recoil * 6.5;
  r.hairLagX = recoil * 1.2;
  r.tailRootDeg = Math.sin(u * Math.PI * 3) * 7.5 * recoil;
  r.tailTipShift = Math.sin(u * Math.PI * 3) * 3.6 * recoil;
  r.rightFootSwing = recoil * 1.8;
  r.eyeMode = recoil > 0.42 ? 'wink_right' : recoil > 0.18 ? 'wide' : 'normal';
  r.mouthMode = recoil > 0.22 ? 'pout' : 'soft_smile';
  r.extraBlush = recoil > 0.2;
  r.topStarScale = 0.82 + recoil * 0.18;
  r.topStarRgb = [252, 165, 185, 1];
  return r;
}

function buildTailFlickSingleRig(f, total = 16) {
  const u = f / (total - 1);
  const env = Math.sin(u * Math.PI);
  const hugBlend = u < 0.26
    ? easeInOutCubic(u / 0.26)
    : u > 0.74
      ? 1 - easeInOutCubic((u - 0.74) / 0.26)
      : 1;
  const r = makeIdleNeutralRig();
  r.bodyDy = -env * 1.2;
  r.bolsterScale = lerp(1.0, 0.15, hugBlend);
  r.bolsterPress = env * 0.4;
  r.idleBookScale = Math.max(0, 1 - hugBlend * 1.25);
  r.holdIdleBook = r.idleBookScale > 0.04;
  r.frontHugTail = hugBlend > 0.45;
  const idleArms = getPresetArms('idle', -env * 1.0, -env * 1.0);
  const hugArms = getPresetArms('tail_hug', -Math.sin(u * Math.PI * 4) * 0.8, Math.sin(u * Math.PI * 4) * 0.8);
  r.leftArm = lerpArm(idleArms.left, hugArms.left, hugBlend);
  r.rightArm = lerpArm(idleArms.right, hugArms.right, hugBlend);
  r.armOrder = hugBlend > 0.35 ? 'after_head' : 'before_head';
  r.headX = CX + env * 1.8;
  r.headY = 91 + env * 0.9;
  r.headTiltDeg = 1.6 + env * 5.2;
  r.lookX = -env * 1.9;
  r.lookY = lerp(0.35, 0.8, env);
  r.earLDeg = -2.4 - env * 10.6;
  r.earRDeg = 3.0 + env * 8.8;
  r.tailRootDeg = Math.sin(u * Math.PI * 4) * 13.5 * env;
  r.tailMidShift = Math.sin(u * Math.PI * 4) * 4.2 * env;
  r.tailTipShift = Math.sin(u * Math.PI * 4) * 6.5 * env;
  r.eyeMode = u > 0.12 && u < 0.36 ? 'wide' : hugBlend > 0.45 ? 'happy_arc' : 'normal';
  r.mouthMode = hugBlend > 0.45 ? 'cat' : 'soft_smile';
  r.extraBlush = env > 0.25;
  r.topStarScale = 0.82 + env * 0.22;
  r.topStarRgb = [253, 214, 112, 1];
  return r;
}

function buildDizzySingleRig(f, total = 18) {
  const u = f / (total - 1);
  const env = u < 0.14
    ? easeOutCubic(u / 0.14)
    : u > 0.80
      ? 1 - easeInOutCubic((u - 0.80) / 0.20)
      : 1;
  const spin = u * Math.PI * 4;
  const r = makeIdleNeutralRig();
  r.idleBookScale = Math.max(0, 1 - env * 1.3);
  r.holdIdleBook = r.idleBookScale > 0.04;
  r.bodyDy = Math.sin(spin) * 1.1 * env;
  r.bolsterPress = 0.25 + 0.25 * Math.cos(spin) * env;
  const arms = getPresetArms('lifted', Math.sin(spin) * 2.2 * env, -Math.sin(spin) * 2.2 * env, Math.cos(spin) * 1.8 * env, -Math.cos(spin) * 1.8 * env);
  r.leftArm = lerpArm(IDLE_ZERO.leftArm, arms.left, env * 0.65);
  r.rightArm = lerpArm(IDLE_ZERO.rightArm, arms.right, env * 0.65);
  r.armOrder = env > 0.3 ? 'after_head' : 'before_head';
  r.headX = CX + Math.sin(spin) * 3.4 * env;
  r.headY = 91 + (1 - Math.cos(spin)) * 1.35 * env;
  r.headTiltDeg = 1.6 + Math.sin(spin) * 8.2 * env;
  r.lookX = u * 3.2 * env;
  r.lookY = lerp(0.35, Math.cos(spin) * 0.8, env);
  r.earLDeg = -2.4 - 8.2 * env + Math.sin(spin) * 5.0 * env;
  r.earRDeg = 3.0 + 8.8 * env + Math.sin(spin) * 5.0 * env;
  r.hairLagX = -Math.sin(spin) * 1.4 * env;
  r.tailRootDeg = -Math.sin(spin) * 6.5 * env;
  r.eyeMode = env > 0.18 ? 'dizzy_swirl' : env > 0.08 ? 'blink_half' : 'normal';
  r.mouthMode = env > 0.18 ? 'wavy_pout' : 'soft_smile';
  r.extraBlush = env > 0.22;
  r.dizzyHaloPhase = env > 0.08 ? u : -1;
  r.topStarScale = 0.82 * (1 - env);
  return r;
}

function buildComboCheerSingleRig(f, total = 20) {
  if (f === 0 || f === total - 1) return makeIdleNeutralRig();
  const u = f / (total - 1);
  const env = u < 0.15
    ? easeOutCubic(u / 0.15)
    : u > 0.78
      ? 1 - easeInOutCubic((u - 0.78) / 0.22)
      : 1;
  const hop = Math.sin(u * Math.PI * 2);
  const lift = Math.max(0, Math.sin(((u - 0.08) / 0.76) * Math.PI)) * env;
  const wave = Math.sin(u * Math.PI * 4);
  const r = makeIdleNeutralRig();
  r.idleBookScale = Math.max(0, 1 - env * 1.25);
  r.holdIdleBook = r.idleBookScale > 0.04;
  r.bolsterScale = Math.max(0, 1 - env * 1.15);
  r.cushPress = u < 0.14 ? 1.6 * Math.sin((u / 0.14) * Math.PI) : 0;
  r.bodyDy = -lift * 6.4 + (u < 0.12 ? 1.4 : 0);
  const danceArms = getPresetArms('dancing', -wave * 3.8 * env - lift * 2.2, wave * 3.8 * env - lift * 2.2);
  r.leftArm = lerpArm(IDLE_ZERO.leftArm, danceArms.left, env);
  r.rightArm = lerpArm(IDLE_ZERO.rightArm, danceArms.right, env);
  r.armOrder = env > 0.2 ? 'after_head' : 'before_head';
  r.wandScale = 0;
  r.skirtSwayX = wave * 1.4 * env;
  r.bowSwayX = wave * 1.6 * env;
  r.rightFootSwing = lift * 3.6 + wave * 1.8 * env;
  r.leftFootSwing = lift * 2.8 - wave * 1.8 * env;
  r.headX = CX + wave * 1.6 * env;
  r.headY = 91 - lift * 1.8;
  r.headTiltDeg = 1.6 * (1 - env) + wave * 4.8 * env;
  r.lookX = wave * 0.9 * env;
  r.lookY = lerp(0.35, -0.5, env);
  r.earLDeg = -2.4 - env * 9.2 + wave * 4.5 * env;
  r.earRDeg = 3.0 + env * 9.8 + wave * 4.5 * env;
  r.hairLagX = -wave * 1.2 * env;
  r.tailRootDeg = wave * 13.5 * env;
  r.tailMidShift = Math.sin(u * Math.PI * 4 - 0.7) * 4.6 * env;
  r.tailTipShift = Math.sin(u * Math.PI * 4 - 1.3) * 7.2 * env;
  r.eyeMode = u > 0.32 && u < 0.68 ? 'happy_arc' : env > 0.2 ? 'sparkle' : 'normal';
  r.mouthMode = env > 0.22 ? 'smile_open' : 'soft_smile';
  r.extraBlush = env > 0.18;
  r.chestStarScale = env * 0.85;
  r.chestStarRgb = [250, 204, 72, 1];
  r.chestStarRot = u * 240;
  r.heartAlpha = env;
  r.heartProgress = u;
  r.topStarScale = 0.82 + env * 0.36 + Math.max(0, hop) * 0.1;
  r.topStarRgb = [250, 204, 72, 1];
  return r;
}

function buildSleepyPopWakeSingleRig(f, total = 18) {
  if (f === total - 1) return makeIdleNeutralRig();
  const u = f / (total - 1);
  if (f <= 2) {
    const r = buildSleepyBaseRig();
    r.sleepBubbleProgress = 0.72 + (f / 2) * 0.26;
    r.bodyDy = 0.8;
    return r;
  }
  if (f <= 6) {
    const popT = (f - 3) / 3;
    const sleepy = buildSleepyBaseRig();
    const startled = makeIdleNeutralRig();
    startled.holdIdleBook = false;
    startled.idleBookScale = 0;
    startled.bolsterScale = 0.25;
    startled.mugScale = 0.75 * (1 - popT * 0.5);
    startled.frontHugTail = popT < 0.55;
    startled.bodyDy = -1.6 * Math.sin(popT * Math.PI);
    startled.headX = CX - 1.2;
    startled.headY = 90.4;
    startled.headTiltDeg = -1.8;
    startled.earLDeg = -12.5;
    startled.earRDeg = 13.0;
    startled.eyeMode = 'wide';
    startled.mouthMode = 'small_o';
    startled.extraBlush = true;
    const r = lerpRig(sleepy, startled, easeOutCubic(Math.min(1, (f - 2) / 3)));
    r.sleepBubbleProgress = 1.08 + popT * 0.86;
    r.eyeMode = f === 3 ? 'blink_half' : 'wide';
    r.mouthMode = 'small_o';
    return r;
  }
  const wakeT = (f - 7) / (total - 2 - 7);
  const rubEnv = Math.sin(Math.min(1, wakeT) * Math.PI);
  const r = makeIdleNeutralRig();
  r.idleBookScale = easeInOutCubic(Math.max(0, (wakeT - 0.32) / 0.68));
  r.holdIdleBook = r.idleBookScale > 0.04;
  r.bolsterScale = easeInOutCubic(Math.min(1, wakeT * 1.15));
  r.mugScale = Math.max(0, (1 - wakeT * 1.6) * 0.35);
  r.bodyDy = -rubEnv * 0.6;
  const rubArms = getPresetArms('groom_ear', 0, 5.2, -5.8);
  r.leftArm = IDLE_ZERO.leftArm;
  r.rightArm = lerpArm(IDLE_ZERO.rightArm, rubArms.right, rubEnv);
  r.armOrder = rubEnv > 0.18 ? 'after_head' : 'before_head';
  r.headX = CX + rubEnv * 1.5;
  r.headY = 91 + rubEnv * 1.1;
  r.headTiltDeg = 1.6 + rubEnv * 3.8;
  r.lookX = rubEnv * 0.6;
  r.lookY = lerp(0.35, 0.45, rubEnv);
  r.earLDeg = -2.4 - rubEnv * 4.5;
  r.earRDeg = 3.0 + rubEnv * 5.2;
  r.tailRootDeg = Math.sin(u * Math.PI * 2) * 4.5 * (1 - wakeT * 0.5);
  r.eyeMode = wakeT < 0.45 ? 'blink_closed' : wakeT < 0.78 ? 'relaxed' : 'normal';
  r.mouthMode = wakeT < 0.5 ? 'cat' : 'soft_smile';
  r.extraBlush = rubEnv > 0.25;
  r.sleepBubbleProgress = -1;
  return r;
}

function buildLiftedLoopRig(f, total = 16) {
  const phase = (f / total) * Math.PI * 2;
  const kick = Math.sin(phase);
  const sway = Math.cos(phase);
  const r = makeIdleNeutralRig();
  r.holdIdleBook = false;
  r.idleBookScale = 0;
  r.cushScale = 0.0;
  r.bolsterScale = 0.0;
  r.bodyDy = -6.0 + Math.sin(phase * 2) * 0.9;
  const arms = getPresetArms('lifted', kick * 2.1, -kick * 2.1, sway * 1.5, -sway * 1.5);
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.armOrder = arms.armOrder;
  r.rightFootSwing = kick * 4.5 + 1.2;
  r.leftFootSwing = -kick * 4.5 + 1.2;
  r.skirtSwayX = sway * 1.6;
  r.bowSwayX = sway * 1.1;
  r.headX = CX + sway * 0.9;
  r.headY = 90.2;
  r.headTiltDeg = sway * 2.8;
  r.lookX = sway * 0.8;
  r.lookY = 0.9;
  r.earLDeg = -8.5 + kick * 3.8;
  r.earRDeg = 8.5 + kick * 3.8;
  r.hairLagX = -sway * 0.9;
  r.tailRootDeg = -kick * 9.5;
  r.tailMidShift = -kick * 3.2;
  r.tailTipShift = -kick * 5.4;
  r.eyeMode = f === 7 || f === 9 ? 'blink_half' : f === 8 ? 'blink_closed' : 'wide';
  r.mouthMode = f >= 4 && f <= 11 ? 'small_o' : 'cat';
  r.extraBlush = true;
  r.topStarScale = 0.92 + 0.12 * Math.sin(phase * 2);
  r.topStarRgb = [253, 224, 132, 1];
  return r;
}

function buildLandBounceRig(f, total = 8) {
  const u = f / (total - 1);
  if (f === 0) {
    const r0 = buildLiftedLoopRig(0, 16);
    r0.cushScale = 0.65;
    r0.bodyDy = -2.8;
    return r0;
  }
  if (f <= 3) {
    const impact = f === 2 ? 1.0 : 0.72;
    const r = makeIdleNeutralRig();
    r.idleBookScale = f === 1 ? 0.0 : f === 2 ? 0.25 : 0.55;
    r.holdIdleBook = r.idleBookScale > 0.04;
    r.cushScale = 1.0;
    r.cushPress = 3.8 * impact;
    r.bolsterScale = 0.92;
    r.bolsterPress = 1.8 * impact;
    r.bodyDy = 3.2 * impact;
    const arms = getPresetArms('idle', 1.8 * impact, 1.8 * impact);
    r.leftArm = arms.left;
    r.rightArm = arms.right;
    r.rightFootSwing = -1.6 * impact;
    r.leftFootSwing = -1.6 * impact;
    r.headY = 91 + 2.2 * impact;
    r.headTiltDeg = 1.6 + 1.5 * impact;
    r.earLDeg = -13.5 * impact;
    r.earRDeg = 14.5 * impact;
    r.tailRootDeg = -6.5 * impact;
    r.eyeMode = f === 2 ? 'blink_closed' : 'blink_half';
    r.mouthMode = 'cat';
    r.extraBlush = true;
    return r;
  }
  const settleT = (f - 3) / (total - 1 - 3);
  const rebound = Math.sin(settleT * Math.PI) * (1 - settleT * 0.5);
  const r = makeIdleNeutralRig();
  r.idleBookScale = lerp(0.75, 1.0, settleT);
  r.holdIdleBook = true;
  r.bodyDy = -1.5 * rebound;
  r.cushPress = -0.5 * rebound;
  r.bolsterPress = 0.2 * rebound;
  r.earLDeg = -2.4 + 3.5 * rebound;
  r.earRDeg = 3.0 - 3.5 * rebound;
  r.eyeMode = rebound > 0.25 ? 'sparkle' : 'normal';
  r.mouthMode = 'soft_smile';
  return lerpRig(r, IDLE_ZERO, easeInOutCubic(u > 0.85 ? 1 : settleT * 0.65));
}

function buildWalkLoopRig(f, total = 16) {
  const phase = (f / total) * Math.PI * 2;
  const stride = Math.sin(phase);
  const bounce = Math.abs(Math.sin(phase));
  const r = makeIdleNeutralRig();
  r.holdIdleBook = false;
  r.idleBookScale = 0;
  r.cushScale = 1.0;
  r.bolsterScale = 0.0;
  r.isWalking = true;
  r.bodyDy = 0.5 - bounce * 2.1;
  const arms = getPresetArms('walk_swing', -stride * 2.6, stride * 2.6, -stride * 1.8, stride * 1.8);
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.armOrder = 'before_head';
  r.rightFootSwing = stride * 4.8;
  r.leftFootSwing = -stride * 4.8;
  r.skirtSwayX = stride * 1.4;
  r.bowSwayX = -stride * 0.85;
  r.headX = CX + 1.8 + Math.sin(phase) * 0.55;
  r.headY = 90.4 - bounce * 0.75;
  r.headTiltDeg = 3.8 + Math.sin(phase) * 1.6;
  r.lookX = 1.65;
  r.lookY = 0.2;
  r.earLDeg = -4.5 - bounce * 3.2;
  r.earRDeg = 5.5 + bounce * 3.2;
  r.hairLagX = -1.1 - stride * 0.6;
  r.tailRootDeg = -4.0 + Math.cos(phase) * 7.5;
  r.tailMidShift = Math.cos(phase) * 2.6;
  r.tailTipShift = Math.cos(phase) * 4.4;
  r.eyeMode = f === 11 ? 'blink_closed' : f === 10 || f === 12 ? 'blink_half' : 'sparkle';
  r.mouthMode = bounce > 0.6 ? 'smile_open' : 'soft_smile';
  r.extraBlush = true;
  r.topStarScale = 0.86 + bounce * 0.12;
  r.topStarRgb = [125, 224, 252, 1];
  return r;
}

function buildEdgePeekSingleRig(f, total = 20) {
  const u = f / (total - 1);
  const lean = u < 0.22
    ? easeOutCubic(u / 0.22)
    : u > 0.76
      ? 1 - easeInOutCubic((u - 0.76) / 0.24)
      : 1;
  const scan = Math.sin(((u - 0.22) / 0.54) * Math.PI * 2) * lean;
  const r = makeIdleNeutralRig();
  r.bodyDy = -lean * 1.4;
  r.bolsterScale = 1 - lean * 0.45;
  r.bolsterPress = lean * 0.35;
  const arms = getPresetArms('wave_hello', lean * 0.8, -lean * 3.8, 1.8 * scan);
  r.leftArm = IDLE_ZERO.leftArm;
  r.rightArm = lerpArm(IDLE_ZERO.rightArm, arms.right, lean);
  r.armOrder = lean > 0.18 ? 'after_head' : 'before_head';
  r.headX = CX + lean * 4.2;
  r.headY = 91 - lean * 1.2 + Math.abs(scan) * 0.6;
  r.headTiltDeg = 1.6 + lean * 5.8;
  r.lookX = lean * 2.2;
  r.lookY = lerp(0.35, -0.35 + scan * 0.45, lean);
  r.earLDeg = -2.4 + lean * 4.5;
  r.earRDeg = 3.0 + lean * 8.2;
  r.hairLagX = -lean * 1.5;
  r.tailRootDeg = Math.sin(u * Math.PI * 3) * 8.2 * lean;
  r.tailTipShift = Math.sin(u * Math.PI * 3) * 4.2 * lean;
  r.rightFootSwing = lean * 2.1;
  r.eyeMode = lean > 0.28 ? 'wide' : 'normal';
  r.mouthMode = lean > 0.52 ? 'smile_open' : lean > 0.20 ? 'small_o' : 'soft_smile';
  r.extraBlush = lean > 0.35;
  r.topStarScale = 0.82 + lean * 0.24;
  r.topStarRgb = [253, 224, 132, 1];
  return r;
}

function buildInspireNodSingleRig(f, total = 16) {
  const u = f / (total - 1);
  const env = Math.sin(u * Math.PI);
  const nod = Math.sin(u * Math.PI * 3) * env;
  const r = makeIdleNeutralRig();
  r.idleBookScale = Math.max(0, 1 - env * 1.25);
  r.holdIdleBook = r.idleBookScale > 0.04;
  r.bodyDy = -Math.abs(nod) * 1.65;
  r.bolsterPress = 0.25 + Math.max(0, nod) * 0.5;
  const arms = getPresetArms('tail_hug', -env * 2.8, -env * 2.8, -env * 1.2, env * 1.2);
  r.leftArm = lerpArm(IDLE_ZERO.leftArm, arms.left, env * 0.85);
  r.rightArm = lerpArm(IDLE_ZERO.rightArm, arms.right, env * 0.85);
  r.armOrder = env > 0.28 ? 'after_head' : 'before_head';
  r.headX = CX;
  r.headY = 91 + nod * 2.2;
  r.headTiltDeg = 1.6 - env * 1.4 + nod * 2.4;
  r.lookX = 0;
  r.lookY = lerp(0.35, -0.5, env) + nod * 0.6;
  r.earLDeg = -2.4 - env * 9.5;
  r.earRDeg = 3.0 + env * 9.5;
  r.tailRootDeg = Math.sin(u * Math.PI * 4) * 9.0 * env;
  r.tailTipShift = Math.sin(u * Math.PI * 4) * 4.8 * env;
  r.eyeMode = u > 0.45 && u < 0.82 ? 'happy_arc' : env > 0.18 ? 'sparkle' : 'normal';
  r.mouthMode = env > 0.22 ? 'smile_open' : 'soft_smile';
  r.extraBlush = env > 0.25;
  r.chestStarScale = env * 0.42;
  r.chestStarRgb = [253, 214, 92, 1];
  r.chestStarRot = u * 90;
  r.topStarScale = 0.82 + env * 0.46;
  r.topStarRgb = [253, 214, 92, 1];
  return r;
}

function buildWaveHelloSingleRig(f, total = 24) {
  const u = f / (total - 1);
  const lift = u < 0.18
    ? easeOutCubic(u / 0.18)
    : u > 0.78
      ? 1 - easeInOutCubic((u - 0.78) / 0.22)
      : 1;
  const waveWave = Math.sin(((u - 0.18) / 0.60) * Math.PI * 4);
  const armLift = lift * (1.4 + waveWave * 0.55);
  const arms = getPresetArms('wave_hello', 0, -armLift * 1.8, waveWave * 3.2 * lift);
  const r = makeIdleNeutralRig();
  r.leftArm = IDLE_ZERO.leftArm;
  r.rightArm = lerpArm(IDLE_ZERO.rightArm, arms.right, lift);
  r.armOrder = lift > 0.18 ? 'after_head' : 'before_head';
  r.bodyDy = -lift * 0.55;
  r.bolsterPress = 0.2 + lift * 0.28;
  r.headX = CX + lift * 1.8;
  r.headY = 91 - lift * 0.8;
  r.headTiltDeg = 1.6 - lift * 3.2;
  r.lookX = lift * 1.9;
  r.lookY = lerp(0.35, 0.1, lift);
  r.earLDeg = -2.4 - lift * 3.5;
  r.earRDeg = 3.0 + lift * 4.0;
  r.hairLagX = -lift * 0.8;
  r.tailRootDeg = waveWave * 4.2 * lift + lift * 2.5;
  r.tailMidShift = waveWave * 1.8 * lift;
  r.tailTipShift = waveWave * 3.2 * lift;
  r.rightFootSwing = waveWave * 0.8 * lift;
  r.eyeMode = lift > 0.22 ? 'sparkle' : 'normal';
  r.mouthMode = lift > 0.16 && lift < 0.88 ? 'smile_open' : 'soft_smile';
  r.extraBlush = lift > 0.3;
  r.topStarScale = 0.82 + lift * 0.16;
  r.topStarRgb = [125, 211, 252, 1];
  return r;
}

function buildStretchBreakSingleRig(f, total = 28) {
  const u = f / (total - 1);
  const rise = u < 0.3
    ? easeOutCubic(u / 0.3)
    : u > 0.68
      ? 1 - easeInOutCubic((u - 0.68) / 0.32)
      : 1;
  // F19..F24 舒缓吐气沉肩回落（Exhale Drop）
  const exhaleDrop = f >= 19 && f <= 25 ? Math.sin(((f - 19) / 6) * Math.PI) : 0;
  const tremor = Math.sin(u * Math.PI * 10) * 0.55 * rise * (1 - exhaleDrop * 0.8);
  const arms = getPresetArms('stretch_break', -tremor, tremor, rise * 0.8, rise * 0.8);
  const idleArms = getPresetArms('idle', exhaleDrop * 1.1, exhaleDrop * 1.1);
  const r = makeIdleNeutralRig();
  r.idleBookScale = Math.max(0, 1 - rise * 1.35);
  r.holdIdleBook = r.idleBookScale > 0.04;
  const stretchedL = lerpArm(IDLE_ZERO.leftArm, arms.left, rise);
  const stretchedR = lerpArm(IDLE_ZERO.rightArm, arms.right, rise);
  r.leftArm = exhaleDrop > 0.05 ? lerpArm(stretchedL, idleArms.left, exhaleDrop * 0.45) : stretchedL;
  r.rightArm = exhaleDrop > 0.05 ? lerpArm(stretchedR, idleArms.right, exhaleDrop * 0.45) : stretchedR;
  r.armOrder = rise > 0.18 ? arms.armOrder : idleArms.armOrder;
  r.bodyDy = -rise * 2.2 + exhaleDrop * 0.95 + tremor * 0.25;
  r.bolsterPress = 0.15 + rise * 0.42 + exhaleDrop * 0.38;
  r.headX = CX + Math.sin(u * Math.PI * 2) * 0.9 * rise;
  r.headY = 91 - rise * 4.2 + exhaleDrop * 1.15;
  r.headTiltDeg = 1.6 + Math.sin(u * Math.PI * 2) * 2.2 * rise;
  r.lookX = 0;
  r.lookY = lerp(0.35, -2.1, rise) + exhaleDrop * 0.8;
  r.earLDeg = -2.4 - rise * 13.6 + exhaleDrop * 3.5;
  r.earRDeg = 3.0 + rise * 14.2 - exhaleDrop * 3.5;
  r.hairLagX = -Math.sin(u * Math.PI * 2) * 0.9 * rise;
  r.tailRootDeg = 3.8 * rise + Math.sin(u * Math.PI * 2) * 2.2 * rise;
  r.tailMidShift = 1.5 * rise;
  r.tailTipShift = 4.6 * rise;
  r.rightFootSwing = Math.sin(u * Math.PI * 2) * 1.2 * rise;
  r.eyeMode = exhaleDrop > 0.35 ? 'happy_arc' : rise > 0.45 ? 'blink_closed' : rise > 0.20 ? 'blink_half' : 'normal';
  r.mouthMode = exhaleDrop > 0.35 ? 'cat' : rise > 0.25 ? 'small_o' : 'soft_smile';
  r.extraBlush = rise > 0.35 || exhaleDrop > 0.3;
  r.topStarScale = 0.82 + rise * 0.14;
  r.topStarRgb = [173, 222, 226, 1];
  return r;
}

function makeCoParentedMugArms(mugCx, mugCy, mugTiltDeg, bodyDy, gripBlend = 1.0) {
  const idleArms = getPresetArms('idle');
  if (gripBlend <= 0.001) return idleArms;
  const tiltRad = (mugTiltDeg * 0.46 * Math.PI) / 180;
  const cosT = Math.cos(tiltRad);
  const sinT = Math.sin(tiltRad);
  const rotLocal = (lx, ly) => ({
    x: mugCx + lx * cosT - ly * sinT,
    y: mugCy + lx * sinT + ly * cosT - bodyDy,
  });
  const lHand = rotLocal(-6.8, 0.9);
  const rHand = rotLocal(6.9, 0.8);
  const cradleArms = {
    armOrder: 'after_head',
    left: buildCompactChibiArmSpec(-1, CX - 15.6, 121.2, lHand.x, lHand.y, {
      elbowOut: 3.0,
      pose: 'mug_hug',
      handRot: 18 + mugTiltDeg * 0.45,
      handSide: 1,
    }),
    right: buildCompactChibiArmSpec(1, CX + 15.6, 121.2, rHand.x, rHand.y, {
      elbowOut: 3.0,
      pose: 'mug_hug',
      handRot: -18 + mugTiltDeg * 0.45,
      handSide: -1,
    }),
  };
  if (gripBlend >= 0.999) return cradleArms;
  return {
    armOrder: gripBlend > 0.25 ? 'after_head' : idleArms.armOrder,
    left: lerpArm(idleArms.left, cradleArms.left, gripBlend),
    right: lerpArm(idleArms.right, cradleArms.right, gripBlend),
  };
}

function buildSipCocoaSingleRig(f, total = 36) {
  // 36 帧 @ 14fps = 2571ms 五阶段零滑移品茗叙事：
  // F0..5 探手拢杯 -> F6..13 零滑移举杯 + F9..12 吹气散雾 -> F14..23 杯沿锚定倾杯双咽 -> F24..29 眯眼回味 -> F30..35 落垫松手归零
  const r = makeIdleNeutralRig();
  if (f === 0 || f === total - 1) return r;

  const deskMugX = CX;
  const deskMugY = 147.8;
  let mugScale = 1.0;
  let gripBlend = 1.0;
  let lift = 0.0;
  let sipTilt = 0.0;
  let blowStrength = 0.0;
  let savor = 0.0;

  if (f <= 5) {
    const t = f / 5;
    mugScale = Math.min(1, easeOutCubic(f / 3));
    gripBlend = easeInOutCubic(t);
  } else if (f <= 13) {
    const t = (f - 5) / 8;
    lift = easeInOutCubic(t);
    if (f >= 9 && f <= 12) {
      blowStrength = Math.sin(((f - 8.5) / 4.0) * Math.PI);
    }
  } else if (f <= 23) {
    lift = 1.0;
    const uSip = (f - 13) / 10;
    sipTilt = uSip < 0.28
      ? easeOutCubic(uSip / 0.28)
      : uSip > 0.78
        ? 1 - easeInOutCubic((uSip - 0.78) / 0.22)
        : 1.0;
  } else if (f <= 29) {
    const uSavor = (f - 23) / 6;
    savor = Math.sin(uSavor * Math.PI);
    lift = lerp(1.0, 0.74, easeInOutCubic(uSavor));
  } else {
    const uDown = (f - 29) / (total - 1 - 29);
    if (uDown <= 0.65) {
      lift = lerp(0.74, 0.0, easeInOutCubic(uDown / 0.65));
      gripBlend = 1.0;
    } else {
      lift = 0.0;
      const uRelease = (uDown - 0.65) / 0.35;
      gripBlend = 1 - easeInOutCubic(uRelease);
      mugScale = 1 - easeInOutCubic(uRelease);
    }
  }

  const swallow =
    Math.exp(-Math.pow((f - 16) / 1.25, 2)) +
    0.85 * Math.exp(-Math.pow((f - 20) / 1.25, 2));

  const mugTiltDeg = -1.6 + lift * 0.8 + sipTilt * 15.3;
  // 啜饮阶段绕唇部接触点锁死旋转中心，彻底消除倾杯穿模或脱手滑移
  const baseLiftX = lerp(deskMugX, CX + 0.3, lift);
  const baseLiftY = lerp(deskMugY, 121.8, lift);
  const tiltRad = ((mugTiltDeg + 0.8) * Math.PI) / 180;
  const rimPivotX = baseLiftX;
  const rimPivotY = baseLiftY - 7.4;
  const mugCx = sipTilt > 0.01 ? rimPivotX - Math.sin(tiltRad) * 7.4 : baseLiftX;
  const mugCy = sipTilt > 0.01 ? rimPivotY + Math.cos(tiltRad) * 7.4 : baseLiftY;

  const coasterSettle =
    (f === 5 ? 0.35 : 0) + (f === 32 || f === 33 ? 0.38 : 0);
  r.idleBookScale = Math.max(0, 1 - gripBlend * 1.25);
  r.holdIdleBook = r.idleBookScale > 0.04;
  r.bodyDy = -lift * 0.52 + sipTilt * 0.32 - savor * 0.28;
  r.bolsterPress = 0.34 + coasterSettle + (1 - lift) * 0.16;
  r.mugScale = mugScale;
  r.mugLift = lift;
  r.mugCx = mugCx;
  r.mugCy = mugCy + r.bodyDy * 0.35;
  r.mugTiltDeg = mugTiltDeg;
  r.mugBlowStrength = blowStrength;
  r.mugWarmGlow = lift * (0.45 + sipTilt * 0.42 + swallow * 0.18 + savor * 0.25);
  r.mugSteamPhase = ((f * 1.35) / total) % 1.0;

  const coArms = makeCoParentedMugArms(r.mugCx, r.mugCy, mugTiltDeg, r.bodyDy, gripBlend);
  r.armOrder = coArms.armOrder;
  r.leftArm = coArms.left;
  r.rightArm = coArms.right;

  r.headX = CX + lift * 0.35;
  r.headY = 91 + lift * 1.45 + sipTilt * 1.05 + swallow * 0.62 - savor * 0.45;
  r.headTiltDeg = 1.6 + lift * 1.6 + sipTilt * 2.1 + savor * 1.4;
  r.lookX = 0;
  r.lookY = lerp(0.35, 0.55, gripBlend) + lift * 0.55 + sipTilt * 0.65;
  r.earLDeg = -2.4 - lift * 3.0 - swallow * 2.2 - savor * 3.8;
  r.earRDeg = 3.0 + lift * 3.5 + swallow * 2.2 + savor * 4.2;
  r.tailRootDeg = 1.8 * gripBlend + lift * 2.8 + Math.sin((f / total) * Math.PI * 3) * (1.2 + savor * 2.4);
  r.tailMidShift = lift * 1.3 + savor * 1.1;
  r.tailTipShift = lift * 2.6 + savor * 1.8;
  r.rightFootSwing = Math.sin((f / total) * Math.PI * 2) * (0.85 * lift + 0.65 * savor);

  if (sipTilt > 0.22) {
    r.eyeMode = 'sleep';
    r.mouthMode = 'sleep_dot';
  } else if (blowStrength > 0.18) {
    r.eyeMode = 'relaxed';
    r.mouthMode = 'small_o';
  } else if (savor > 0.2) {
    r.eyeMode = 'happy_arc';
    r.mouthMode = 'cat';
  } else if (lift > 0.25) {
    r.eyeMode = 'relaxed';
    r.mouthMode = 'soft_smile';
  } else {
    r.eyeMode = 'normal';
    r.mouthMode = 'soft_smile';
  }
  r.extraBlush = lift > 0.22 || savor > 0.15;
  r.topStarScale = lerp(0.82, 0.64, gripBlend) + savor * 0.18;
  r.topStarRgb = [255, 226, 154, 1];
  return r;
}

function buildGroomEarSingleRig(f, total = 22) {
  const u = f / (total - 1);
  const lift = u < 0.22
    ? easeOutCubic(u / 0.22)
    : u > 0.78
      ? 1 - easeInOutCubic((u - 0.78) / 0.22)
      : 1;
  const brushPhase = Math.max(0, Math.min(1, (u - 0.22) / 0.56));
  const brush = Math.sin(brushPhase * Math.PI * 3);
  const pressDown = Math.max(0, brush) * lift;
  const elasticRebound = u > 0.74 && u < 0.94 ? -Math.sin(((u - 0.74) / 0.2) * Math.PI) * 4.5 : 0;
  const arms = getPresetArms('groom_ear', 0, -lift * 1.5 + pressDown * 1.1, brush * 1.25 * lift);
  const r = makeIdleNeutralRig();
  r.leftArm = IDLE_ZERO.leftArm;
  r.rightArm = lerpArm(IDLE_ZERO.rightArm, arms.right, lift);
  r.armOrder = lift > 0.18 ? 'after_head' : 'before_head';
  r.bodyDy = -lift * 0.4;
  r.bolsterPress = 0.2 + lift * 0.25;
  r.headX = CX + lift * 1.4;
  r.headY = 91 - lift * 0.6 + pressDown * 0.45;
  r.headTiltDeg = 1.6 + lift * 4.8 + pressDown * 1.4;
  r.lookX = lift * 0.8;
  r.lookY = lerp(0.35, 0.5, lift);
  r.earLDeg = -2.4 - lift * 2.0;
  r.earRDeg = 3.0 + lift * 3.2 + pressDown * 11.0 + Math.min(0, brush) * 3.5 * lift + elasticRebound;
  r.hairLagX = -lift * 0.7;
  r.tailRootDeg = (2.5 + lift * 2.2) * lift;
  r.tailTipShift = lift * 2.0 + brush * 1.4;
  r.rightFootSwing = brush * 0.65 * lift;
  r.eyeMode = pressDown > 0.45 ? 'happy_arc' : lift > 0.45 ? 'relaxed' : 'normal';
  r.mouthMode = lift > 0.35 ? 'cat' : 'soft_smile';
  r.extraBlush = lift > 0.35;
  r.topStarScale = lerp(0.82, 0.64, lift);
  r.topStarRgb = [167, 199, 177, 1];
  return r;
}

function buildWaitingPerkLoopRig(f, total = 24) {
  const phase = (f / total) * Math.PI * 2;
  const sway = Math.sin(phase);
  const tap = Math.sin(phase * 2);
  const arms = getPresetArms('waiting_perk', 0, tap * 0.7, sway * 1.0);
  const r = makeIdleNeutralRig();
  r.holdIdleBook = true;
  r.idleBookScale = 1.0;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.armOrder = arms.armOrder;
  r.bodyDy = 1.7 + Math.sin(phase) * 0.35;
  r.bolsterPress = 0.5;
  r.headX = CX + sway * 0.7;
  r.headY = 90.2;
  r.headTiltDeg = 1.0 + sway * 1.4;
  r.lookX = 0.6 + sway * 0.45;
  r.lookY = -0.6;
  r.earLDeg = -11.5 + sway * 1.8;
  r.earRDeg = 12.5 - sway * 1.8;
  r.hairLagX = -sway * 0.45;
  r.tailRootDeg = 3.5 + sway * 3.2;
  r.tailMidShift = tap * 0.8;
  r.tailTipShift = tap * 2.8;
  r.rightFootSwing = tap * 0.8;
  r.eyeMode = 'wide';
  r.mouthMode = 'small_o';
  r.extraBlush = true;
  r.topStarScale = 0.84;
  r.topStarRgb = [226, 163, 70, 1];
  return r;
}

function buildConsoleConcernSingleRig(f, total = 24) {
  const u = f / (total - 1);
  const env = Math.sin(u * Math.PI);
  const target = makeIdleNeutralRig();
  target.holdIdleBook = false;
  target.idleBookScale = 0;
  const arms = getPresetArms('cup_chest');
  target.leftArm = arms.left;
  target.rightArm = arms.right;
  target.armOrder = arms.armOrder;
  target.bodyDy = 2.2;
  target.bolsterPress = 0.75;
  target.headX = CX - 1.0;
  target.headY = 93.0;
  target.headTiltDeg = 0.4;
  target.lookX = -0.3;
  target.lookY = 0.9;
  target.earLDeg = -18.0;
  target.earRDeg = 21.5;
  target.hairLagX = 0.5;
  target.tailRootDeg = -7.0;
  target.tailMidShift = -1.8;
  target.tailTipShift = -3.2;
  target.eyeMode = 'blink_half';
  target.mouthMode = 'pressed';
  target.extraBlush = false;
  target.topStarScale = 0.42;
  target.topStarRgb = [126, 156, 176, 1];
  const r = lerpRig(IDLE_ZERO, target, easeInOutCubic(env));
  r.chestStarScale = Math.sin(u * Math.PI) * 0.28;
  r.chestStarRgb = [126, 156, 176, 1];
  r.chestStarRot = u * 120;
  return r;
}

const CWEBP_BIN = fs.existsSync('/opt/homebrew/bin/cwebp')
  ? '/opt/homebrew/bin/cwebp'
  : 'cwebp';

function encodeWebpFromPng(pngPath, exactLossless = false, destWebpPath = null) {
  const finalWebpPath = destWebpPath ?? pngPath.replace(/\.png$/i, '.webp');
  const tmpWebpPath = `/tmp/enc_${process.pid}_${path.basename(finalWebpPath)}`;
  const args = exactLossless
    ? ['-mt', '-lossless', '-z', '3', '-quiet', pngPath, '-o', tmpWebpPath]
    : [
        '-mt',
        '-q',
        '94',
        '-alpha_q',
        '100',
        '-alpha_method',
        '1',
        '-sharp_yuv',
        '-m',
        '4',
        '-quiet',
        pngPath,
        '-o',
        tmpWebpPath,
      ];
  try {
    execFileSync(CWEBP_BIN, args);
    fs.copyFileSync(tmpWebpPath, finalWebpPath);
  } finally {
    fs.rmSync(pngPath, { force: true });
    fs.rmSync(tmpWebpPath, { force: true });
  }
}

const faceRigs = new Map();
const needAllFaceRigs = !skipFaces || process.argv.includes('--check');
function bakeStrip(filename, frameCount, rigBuilderFn) {
  const stem = path.basename(filename, path.extname(filename));
  if (!needAllFaceRigs && (onlyExpressions || (onlyClips.size > 0 && !onlyClips.has(stem)) || (onlyPeeking && !stem.includes('peeking')))) return;
  const rigs = Array.from({ length: frameCount }, (_, f) => rigBuilderFn(f, frameCount));
  faceRigs.set(stem, rigs);
  if (onlyExpressions || (onlyClips.size > 0 && !onlyClips.has(stem)) || (onlyPeeking && !stem.includes('peeking'))) return;
  const allCmds = [];
  for (let f = 0; f < frameCount; f++) {
    const fp = new Painter(f * 180, 0);
    renderRigFrame(fp, rigs[f]);
    allCmds.push(...fp.cmds);
  }
  const tmpJson = `/tmp/strip_${activeSkin}_${process.pid}_${stem}.json`;
  const tmpPng = `/tmp/strip_${activeSkin}_${process.pid}_${stem}.png`;
  const finalWebp = path.join(OUT_DIR, `${stem}.webp`);
  fs.writeFileSync(
    tmpJson,
    JSON.stringify({
      width: FW * frameCount,
      height: FH,
      supersample: 2,
      commands: allCmds,
    })
  );
  execFileSync('/tmp/cg_baker', [tmpJson, tmpPng]);
  fs.unlinkSync(tmpJson);
  encodeWebpFromPng(tmpPng, false, finalWebp);
}

if (previewV2Out) {
  fs.mkdirSync(previewV2Out, { recursive: true });
  const danceDir = path.join(previewV2Out, 'dance_frames');
  fs.mkdirSync(danceDir, { recursive: true });
  const skinsOrder = ['classic', 'qingci', 'jinli', 'shanhai', 'patissier'];
  for (const sId of skinsOrder) {
    const sLook = resolveSkinLook(sId);
    const poses = [
      ['idle', () => buildIdleLoopRig(6, IDLE_LOOP_FRAMES)],
      ['walk', () => buildWalkLoopRig(4, 16)],
      ['dance', () => buildDancingLoopRig(10, 32, sLook)],
      ['cocoa', () => buildSipCocoaSingleRig(18, 36)],
      ['magic', () => buildMagicCastLoopRig(8, 20)],
      ['peek', () => buildPeekingLoopRig(4, PEEK_LOOP_FRAMES)],
    ];
    const cmds = [];
    poses.forEach(([_, builder], idx) => {
      const fp = new Painter(idx * 180, 0);
      renderRigFrame(fp, builder(), sLook, { includeStaticTopStar: true });
      cmds.push(...fp.cmds);
    });
    const tmpJson = `/tmp/v2_row_${sId}.json`;
    const outPng = path.join(previewV2Out, `v2_row_${sId}.png`);
    fs.writeFileSync(
      tmpJson,
      JSON.stringify({
        width: FW * poses.length,
        height: FH,
        supersample: 2,
        commands: cmds,
      })
    );
    execFileSync('/tmp/cg_baker', [tmpJson, outPng]);
    fs.unlinkSync(tmpJson);

    // 渲染完整 24 帧自然呼吸待机序列条（合成实机待机呼吸 GIF 供检视！）
    const idleCmds = [];
    for (let inf = 0; inf < IDLE_LOOP_FRAMES; inf++) {
      const ip = new Painter(inf * 180, 0);
      renderRigFrame(ip, buildIdleLoopRig(inf, IDLE_LOOP_FRAMES), sLook, { includeStaticTopStar: true });
      idleCmds.push(...ip.cmds);
    }
    const tmpIdleJson = `/tmp/v4_idle_${sId}.json`;
    const outIdlePng = path.join(danceDir, `idle_strip_${sId}.png`);
    fs.writeFileSync(
      tmpIdleJson,
      JSON.stringify({
        width: FW * IDLE_LOOP_FRAMES,
        height: FH,
        supersample: 2,
        commands: idleCmds,
      })
    );
    execFileSync('/tmp/cg_baker', [tmpIdleJson, outIdlePng]);
    fs.unlinkSync(tmpIdleJson);

    // 渲染完整 32 帧爆款热门舞蹈序列条（用于合成实机 20fps 动态 GIF 与 8 拍分镜板！）
    const danceCmds = [];
    for (let df = 0; df < 32; df++) {
      const dp = new Painter(df * 180, 0);
      renderRigFrame(dp, buildDancingLoopRig(df, 32, sLook), sLook, { includeStaticTopStar: true });
      danceCmds.push(...dp.cmds);
    }
    const tmpDanceJson = `/tmp/v3_dance_${sId}.json`;
    const outDancePng = path.join(danceDir, `dance_strip_${sId}.png`);
    fs.writeFileSync(
      tmpDanceJson,
      JSON.stringify({
        width: FW * 32,
        height: FH,
        supersample: 2,
        commands: danceCmds,
      })
    );
    execFileSync('/tmp/cg_baker', [tmpDanceJson, outDancePng]);
    fs.unlinkSync(tmpDanceJson);
  }
  console.log(`Rendered V3 preview rows & 32-frame dance strips -> ${previewV2Out}`);
  process.exit(0);
}

if (outfitPreview) {
  const previewDir = path.join(ROOT, 'guochao_skins_v1', 'outfit_previews');
  fs.mkdirSync(previewDir, { recursive: true });
  const previewSkins = ['qingci', 'jinli', 'shanhai', 'classic'];
  const conceptFiles = {
    qingci: 'A_青瓷雲鶴.png',
    jinli: 'B_錦鯉燈會.png',
    shanhai: 'C_山海星圖.png',
  };

  for (const skinId of previewSkins) {
    for (const withTable of [false, true]) {
      const rig = buildIdleLoopRig(6, IDLE_LOOP_FRAMES);
      rig.bolsterScale = withTable ? 1 : 0;
      const painter = new Painter(0, 0);
      renderRigFrame(painter, rig, resolveSkinLook(skinId), { includeStaticTopStar: true });
      if (process.env.DUMP_SPRITE_COMMANDS) {
        fs.writeFileSync(
          `/tmp/outfit_preview_${skinId}${withTable ? '_table' : ''}_commands.json`,
          JSON.stringify(painter.cmds, null, 2)
        );
      }
      const outPng = path.join(previewDir, `${skinId}_idle${withTable ? '_table' : ''}.png`);
      const tmpJson = `/tmp/outfit_preview_${skinId}${withTable ? '_table' : ''}.json`;
      fs.writeFileSync(
        tmpJson,
        JSON.stringify({
          width: FW,
          height: FH,
          supersample: 2,
          commands: painter.cmds,
        })
      );
      execFileSync('/tmp/cg_baker', [tmpJson, outPng]);
      fs.unlinkSync(tmpJson);
    }
  }

  const cards = previewSkins
    .map((skinId) => {
      const meta = resolveSkinLook(skinId);
      const concept = conceptFiles[skinId];
      return `
        <article class="card${concept ? '' : ' is-classic'}">
          <header>
            <div>
              <div class="eyebrow">${concept ? '概念稿 → 遊戲內' : '基準造型'}</div>
              <h2>${meta.id === 'qingci' ? 'A · 青瓷雲鶴' : meta.id === 'jinli' ? 'B · 錦鯉燈會' : meta.id === 'shanhai' ? 'C · 山海星圖' : '星月學院'}</h2>
            </div>
            <code>${skinId}</code>
          </header>
          <div class="pair${concept ? ' three' : ' single'}">
            ${concept ? `<figure><img src="../${concept}" alt="${skinId} 概念稿"><figcaption>方案原稿</figcaption></figure>` : ''}
            <figure class="render"><img src="${skinId}_idle.png" alt="${skinId} 無桌待機"><figcaption>服裝全貌 · 無腰間小桌</figcaption></figure>
            <figure class="render"><img src="${skinId}_idle_table.png" alt="${skinId} 遊戲內待機"><figcaption>目前遊戲內 · 有腰間小桌</figcaption></figure>
          </div>
        </article>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>星奈 · 國潮服裝還原比對</title>
<style>
  :root { color-scheme: light; --ink:#273043; --muted:#707887; --paper:#f5f1e8; }
  * { box-sizing: border-box; }
  body { margin:0; color:var(--ink); background:
    radial-gradient(circle at 12% 0%, rgba(127,169,155,.18), transparent 34%),
    radial-gradient(circle at 90% 10%, rgba(226,163,70,.14), transparent 30%),
    linear-gradient(155deg,#faf7ef,#edf3f0 55%,#f5eee4);
    font-family:"PingFang SC","Hiragino Sans GB","Noto Sans CJK SC",system-ui,sans-serif; }
  header.page { padding:34px 28px 16px; max-width:1320px; margin:0 auto; }
  h1 { margin:0 0 6px; font-size:26px; letter-spacing:.04em; }
  .sub { color:var(--muted); font-size:12px; line-height:1.7; }
  main { max-width:1320px; margin:0 auto; padding:12px 28px 64px; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:18px; }
  .card { border:1px solid rgba(91,94,101,.14); border-radius:20px; background:linear-gradient(180deg,#fffdfa,#faf5eb); box-shadow:0 12px 30px rgba(71,63,50,.07); padding:16px; }
  .card.is-classic { grid-column:1/-1; max-width:760px; justify-self:center; opacity:.82; }
  .card header { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; }
  .eyebrow { color:#9b7a4d; font-size:9px; letter-spacing:.18em; text-transform:uppercase; }
  h2 { margin:4px 0 1px; font-size:17px; }
  code { font-size:9px; color:#8b7a68; background:#f4ede0; border-radius:999px; padding:3px 7px; }
  .pair { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:12px; align-items:end; }
  .pair.three { grid-template-columns:1fr 1fr 1fr; }
  .pair.single { grid-template-columns:1fr; max-width:360px; margin-inline:auto; }
  figure { margin:0; border-radius:14px; overflow:hidden; background:
    linear-gradient(45deg,rgba(127,169,155,.08) 25%,transparent 25%,transparent 75%,rgba(127,169,155,.08) 75%),
    linear-gradient(45deg,rgba(127,169,155,.08) 25%,#fff 25%,#fff 75%,rgba(127,169,155,.08) 75%);
    background-size:16px 16px; background-position:0 0,8px 8px; }
  figure img { width:100%; height:auto; display:block; }
  figure.render { background:#f7f4ee; }
  figcaption { padding:6px 7px 8px; color:var(--muted); font-size:9px; text-align:center; background:rgba(255,253,248,.9); }
  @media (max-width:1060px) { main { grid-template-columns:1fr 1fr; } }
  @media (max-width:720px) { main { grid-template-columns:1fr; padding:8px 14px 40px; } header.page { padding:24px 14px 10px; } }
</style>
</head>
<body>
<header class="page">
  <h1>星奈 · 國潮服裝還原比對</h1>
  <div class="sub">左為方案原稿，右為目前遊戲內待機幀。預覽已暫時隱藏腰間小桌，方便逐項核對服裝結構。</div>
</header>
<main>${cards}
</main>
</body>
</html>`;
  fs.writeFileSync(path.join(previewDir, '00_服裝還原比對.html'), html);
  console.log(`Rendered ${previewSkins.length} outfit previews -> ${previewDir}`);
  process.exit(0);
}

if (BASE_PREVIEW) {
  const previewDir = path.join(ROOT, 'guochao_skins_v1', 'base_designs');
  fs.mkdirSync(previewDir, { recursive: true });
  const variants =
    BASE_PREVIEW === 'all'
      ? BASE_DESIGNS
      : BASE_DESIGNS.filter((design) => design === BASE_PREVIEW);
  if (variants.length === 0) {
    throw new Error(`Unknown base preview: ${BASE_PREVIEW}`);
  }

  const previewSkins = ['qingci', 'jinli', 'shanhai', 'classic'];
  for (const variant of variants) {
    for (const skinId of previewSkins) {
      const rig = buildIdleLoopRig(6, IDLE_LOOP_FRAMES);
      rig.baseDesign = variant;
      const painter = new Painter(0, 0);
      renderRigFrame(painter, rig, resolveSkinLook(skinId), { includeStaticTopStar: true });
      const outPng = path.join(previewDir, `${variant}_${skinId}.png`);
      const tmpJson = `/tmp/base_preview_${variant}_${skinId}.json`;
      fs.writeFileSync(
        tmpJson,
        JSON.stringify({
          width: FW,
          height: FH,
          supersample: 2,
          commands: painter.cmds,
        })
      );
      execFileSync('/tmp/cg_baker', [tmpJson, outPng]);
      fs.unlinkSync(tmpJson);
    }
  }

  const currentMeta = {
    zh: '目前版本',
    en: 'Current',
    note: '原本的薰衣草色圓墊、金色圓釘與腰間托盤。',
  };
  const cards = variants
    .map((variant) => {
      const meta = variant === 'current' ? currentMeta : BASE_DESIGN_META[variant];
      return `
        <article class="card${variant === 'current' ? ' is-current' : ''}">
          <header>
            <div>
              <div class="eyebrow">${variant === 'current' ? '現況對照' : '方案 ' + String(variants.indexOf(variant)).padStart(2, '0')}</div>
              <h2>${meta.zh}</h2>
              <div class="en">${meta.en}</div>
            </div>
            <code>${variant}</code>
          </header>
          <div class="pair">
            ${previewSkins
              .map((skinId) => {
                const label =
                  skinId === 'qingci'
                    ? '青瓷雲鶴'
                    : skinId === 'jinli'
                      ? '錦鯉燈會'
                      : skinId === 'shanhai'
                        ? '山海星圖'
                        : '星月學院';
                return `<figure><img src="${variant}_${skinId}.png" alt="${meta.zh} · ${label}"><figcaption>${label}</figcaption></figure>`;
              })
              .join('')}
          </div>
          <p>${meta.note}</p>
        </article>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>星奈 · 底座方案預覽</title>
<style>
  :root { color-scheme: light; --ink:#273043; --muted:#707887; --paper:#f5f1e8; --card:#fffdf8; }
  * { box-sizing: border-box; }
  body { margin:0; color:var(--ink); background:
    radial-gradient(circle at 12% 0%, rgba(127,169,155,.18), transparent 34%),
    radial-gradient(circle at 90% 10%, rgba(226,163,70,.14), transparent 30%),
    linear-gradient(155deg,#faf7ef,#edf3f0 55%,#f5eee4);
    font-family:"PingFang SC","Hiragino Sans GB","Noto Sans CJK SC",system-ui,sans-serif; }
  header.page { padding:34px 28px 18px; max-width:1320px; margin:0 auto; }
  h1 { margin:0 0 6px; font-size:26px; letter-spacing:.04em; }
  .sub { color:var(--muted); font-size:12px; line-height:1.7; }
  .note { margin:14px 0 0; padding:10px 13px; border:1px solid rgba(127,169,155,.28); border-radius:12px; background:rgba(255,253,248,.72); color:#52635c; font-size:11px; }
  main { max-width:1320px; margin:0 auto; padding:12px 28px 64px; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:18px; }
  .card { border:1px solid rgba(91,94,101,.14); border-radius:20px; background:linear-gradient(180deg,#fffdfa,#faf5eb); box-shadow:0 12px 30px rgba(71,63,50,.07); padding:16px; }
  .card.is-current { opacity:.7; }
  .card header { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; }
  .eyebrow { color:#9b7a4d; font-size:9px; letter-spacing:.18em; text-transform:uppercase; }
  h2 { margin:4px 0 1px; font-size:17px; }
  .en { color:var(--muted); font-size:10px; }
  code { font-size:9px; color:#8b7a68; background:#f4ede0; border-radius:999px; padding:3px 7px; }
  .pair { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:7px; margin-top:12px; }
  figure { margin:0; border-radius:14px; overflow:hidden; background:
    linear-gradient(45deg,rgba(127,169,155,.08) 25%,transparent 25%,transparent 75%,rgba(127,169,155,.08) 75%),
    linear-gradient(45deg,rgba(127,169,155,.08) 25%,#fff 25%,#fff 75%,rgba(127,169,155,.08) 75%);
    background-size:16px 16px; background-position:0 0,8px 8px; }
  figure img { width:100%; height:auto; display:block; }
  figcaption { padding:5px 7px 7px; color:var(--muted); font-size:9px; text-align:center; background:rgba(255,253,248,.86); }
  .card p { margin:10px 2px 0; color:#5c6572; font-size:11px; line-height:1.65; }
  @media (max-width:1080px) { .pair { grid-template-columns:repeat(2,minmax(0,1fr)); } }
  @media (max-width:760px) { main { grid-template-columns:1fr; padding:8px 14px 40px; } header.page { padding:24px 14px 10px; } }
</style>
</head>
<body>
<header class="page">
  <h1>星奈 · 底座方案預覽</h1>
  <div class="sub">四套 Skin 共用的「腰間小桌」與「腳下地台」重新設計。依序為青瓷雲鶴、錦鯉燈會、山海星圖與星月學院。</div>
  <div class="note">目前是待機第 7 幀的獨立預覽，尚未覆蓋正式動作條。選定方案後，才會重新烘焙四套 Skin 的 40 組動作。</div>
</header>
<main>${cards}
</main>
</body>
</html>`;
  fs.writeFileSync(path.join(previewDir, '00_底座方案預覽.html'), html);
  console.log(`Rendered ${variants.length} base designs x ${previewSkins.length} skins -> ${previewDir}`);
  process.exit(0);
}

if (!onlyPeeking && !onlyExpressions && onlyClips.size === 0) {
  for (const oldFile of fs.readdirSync(OUT_DIR)) {
    if ((oldFile.endsWith('.png') || oldFile.endsWith('.webp')) && !oldFile.startsWith('fox_')) {
      fs.unlinkSync(path.join(OUT_DIR, oldFile));
    }
  }
}

const TYPING_ZERO = buildTypingLoopRig(4, 16);
const PEEKING_ZERO = buildPeekingLoopRig(0);
const DANCING_ZERO = buildDancingLoopRig(0, 32);
const COOLDOWN_ZERO = buildCooldownLoopRig(0, 12);
const BROWSING_ZERO = buildBrowsingLoopRig(0, 16);
const SLEEPY_ZERO = buildSleepyLoopRig(0, SLEEPY_LOOP_FRAMES);
const THINKING_ZERO = buildThinkingLoopRig(0, 16);
const MAGIC_CAST_ZERO = buildMagicCastLoopRig(0, 20);
const HAPPY_ZERO = buildHappyLoopRig(0, 16);
const LIFTED_ZERO = buildLiftedLoopRig(0, 16);
const WALK_ZERO = buildWalkLoopRig(0, 16);

bakeStrip('idle_loop.png', IDLE_LOOP_FRAMES, buildIdleLoopRig);
bakeStrip('fidget_single.png', 16, buildFidgetSingleRig);
bakeStrip('pat_single.png', 14, buildPatSingleRig);
bakeStrip('poke_cheek_single.png', 16, buildPokeCheekSingleRig);
bakeStrip('tail_flick_single.png', 16, buildTailFlickSingleRig);
bakeStrip('dizzy_single.png', 18, buildDizzySingleRig);
bakeStrip('lifted_start.png', 4, (f, n) =>
  lerpRig(IDLE_ZERO, LIFTED_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('lifted_loop.png', 16, buildLiftedLoopRig);
bakeStrip('land_bounce.png', 8, buildLandBounceRig);
bakeStrip('walk_start.png', 4, (f, n) =>
  lerpRig(IDLE_ZERO, WALK_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('walk_loop.png', 16, buildWalkLoopRig);
bakeStrip('walk_end.png', 5, (f, n) =>
  lerpRig(WALK_ZERO, IDLE_ZERO, easeInOutCubic(f / (n - 1)))
);
bakeStrip('edge_peek_single.png', 20, buildEdgePeekSingleRig);
bakeStrip('inspire_nod_single.png', 16, buildInspireNodSingleRig);
bakeStrip('combo_cheer_single.png', 20, buildComboCheerSingleRig);
bakeStrip('sleepy_pop_wake_single.png', 18, buildSleepyPopWakeSingleRig);
bakeStrip('wave_hello_single.png', 24, buildWaveHelloSingleRig);
bakeStrip('stretch_break_single.png', 28, buildStretchBreakSingleRig);
bakeStrip('sip_cocoa_single.png', 36, buildSipCocoaSingleRig);
bakeStrip('groom_ear_single.png', 22, buildGroomEarSingleRig);
bakeStrip('waiting_perk_loop.png', 24, buildWaitingPerkLoopRig);
bakeStrip('console_concern_single.png', 24, buildConsoleConcernSingleRig);

bakeStrip('typing_start.png', 6, (f, n) =>
  lerpRig(IDLE_ZERO, TYPING_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('typing_loop.png', 16, buildTypingLoopRig);
bakeStrip('typing_end.png', 6, (f, n) =>
  lerpRig(TYPING_ZERO, IDLE_ZERO, easeInOutCubic(f / (n - 1)))
);

bakeStrip('peeking_start.png', 8, buildPeekingClimbStartRig);
bakeStrip('typing_to_peeking.png', 6, (f, n) =>
  lerpRig(TYPING_ZERO, PEEKING_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('peeking_loop.png', PEEK_LOOP_FRAMES, buildPeekingLoopRig);
bakeStrip('peeking_listen_loop.png', PEEK_LOOP_FRAMES, buildPeekingListenRig);
bakeStrip('peeking_rest_loop.png', PEEK_LOOP_FRAMES, buildPeekingRestRig);
bakeStrip('peeking_magic_loop.png', PEEK_LOOP_FRAMES, buildPeekingMagicRig);
bakeStrip('peeking_end.png', 7, buildPeekingDuckEndRig);

bakeStrip('typing_to_dancing.png', 6, (f, n) =>
  lerpRig(TYPING_ZERO, DANCING_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('peeking_to_dancing.png', 6, (f, n) =>
  lerpRig(PEEKING_ZERO, DANCING_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('dancing_start.png', 6, (f, n) =>
  lerpRig(IDLE_ZERO, DANCING_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('dancing_loop.png', 32, buildDancingLoopRig);
bakeStrip('dancing_end.png', 6, (f, n) =>
  lerpRig(DANCING_ZERO, IDLE_ZERO, easeInOutCubic(f / (n - 1)))
);

bakeStrip('typing_to_cooldown.png', 5, (f, n) =>
  lerpRig(TYPING_ZERO, COOLDOWN_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('dancing_to_cooldown.png', 6, (f, n) =>
  lerpRig(DANCING_ZERO, COOLDOWN_ZERO, easeInOutCubic(f / (n - 1)))
);
bakeStrip('cooldown_loop.png', 12, buildCooldownLoopRig);
bakeStrip('cooldown_end.png', 5, (f, n) =>
  lerpRig(COOLDOWN_ZERO, IDLE_ZERO, easeInOutCubic(f / (n - 1)))
);

bakeStrip('browsing_start.png', 6, (f, n) =>
  lerpRig(IDLE_ZERO, BROWSING_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('browsing_loop.png', 16, buildBrowsingLoopRig);
bakeStrip('browsing_end.png', 6, (f, n) =>
  lerpRig(BROWSING_ZERO, IDLE_ZERO, easeInOutCubic(f / (n - 1)))
);

bakeStrip('sleepy_start.png', 6, (f, n) =>
  lerpRig(IDLE_ZERO, SLEEPY_ZERO, easeInOutCubic(f / (n - 1)))
);
bakeStrip('sleepy_loop.png', SLEEPY_LOOP_FRAMES, buildSleepyLoopRig);
bakeStrip('sleepy_end.png', 6, (f, n) =>
  lerpRig(SLEEPY_ZERO, IDLE_ZERO, easeOutCubic(f / (n - 1)))
);

// 7. Thinking & Happy AI 提示词重构三段式
bakeStrip('thinking_start.png', 6, (f, n) =>
  lerpRig(IDLE_ZERO, THINKING_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('thinking_loop.png', 16, buildThinkingLoopRig);
bakeStrip('thinking_end.png', 6, (f, n) =>
  lerpRig(THINKING_ZERO, IDLE_ZERO, easeInOutCubic(f / (n - 1)))
);

bakeStrip('thinking_to_happy.png', 5, (f, n) =>
  lerpRig(THINKING_ZERO, HAPPY_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('magic_cast_start.png', 6, (f, n) =>
  lerpRig(IDLE_ZERO, MAGIC_CAST_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('magic_cast_loop.png', 20, buildMagicCastLoopRig);
bakeStrip('magic_cast_end.png', 6, (f, n) =>
  lerpRig(MAGIC_CAST_ZERO, IDLE_ZERO, easeInOutCubic(f / (n - 1)))
);
bakeStrip('magic_cast_to_happy.png', 5, (f, n) =>
  lerpRig(MAGIC_CAST_ZERO, HAPPY_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('happy_start.png', 6, (f, n) =>
  lerpRig(IDLE_ZERO, HAPPY_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('happy_loop.png', 16, buildHappyLoopRig);
bakeStrip('happy_end.png', 6, (f, n) =>
  lerpRig(HAPPY_ZERO, IDLE_ZERO, easeInOutCubic(f / (n - 1)))
);

// 8. 时段休息姿态模块（早起 / 中午吃饭 / 下午喝茶 / 盖铺盖睡觉与被窝翻身）
const circadianRigs = createCircadianRestRigBuilders({
  CX,
  lerp,
  easeOutCubic,
  easeInOutCubic,
  makeIdleNeutralRig,
  getPresetArms,
  lerpArm,
  lerpRig,
  makeCoParentedMugArms,
  buildCompactChibiArmSpec,
});
bakeStrip('morning_wake_single.png', 40, circadianRigs.buildMorningWakeSingleRig);
bakeStrip('breakfast_meal_start.png', 8, circadianRigs.buildBreakfastMealStartRig);
bakeStrip('breakfast_meal_loop.png', 38, circadianRigs.buildBreakfastMealLoopRig);
bakeStrip('breakfast_meal_end.png', 8, circadianRigs.buildBreakfastMealEndRig);
bakeStrip('noon_meal_start.png', 8, circadianRigs.buildNoonMealStartRig);
bakeStrip('noon_meal_loop.png', 36, circadianRigs.buildNoonMealLoopRig);
bakeStrip('noon_meal_end.png', 8, circadianRigs.buildNoonMealEndRig);
bakeStrip('afternoon_tea_single.png', 42, circadianRigs.buildAfternoonTeaSingleRig);
bakeStrip('evening_dinner_start.png', 10, circadianRigs.buildEveningDinnerStartRig);
bakeStrip('evening_dinner_loop.png', 40, circadianRigs.buildEveningDinnerLoopRig);
bakeStrip('evening_dinner_end.png', 10, circadianRigs.buildEveningDinnerEndRig);
bakeStrip('read_book_single.png', 44, circadianRigs.buildReadBookSingleRig);
bakeStrip('catch_star_single.png', 42, circadianRigs.buildCatchStarSingleRig);
bakeStrip('bedtime_quilt_start.png', 14, circadianRigs.buildBedtimeQuiltStartRig);
bakeStrip('bedtime_quilt_loop.png', 40, circadianRigs.buildBedtimeQuiltLoopRig);
bakeStrip('bedtime_quilt_end.png', 16, circadianRigs.buildBedtimeQuiltEndRig);
bakeStrip('bedtime_toss_single.png', 28, circadianRigs.buildBedtimeTossSingleRig);

const FACE = { w: 52, h: 31, cx: 26, cy: 4 };
const expressionPaints = {
  calm: { eyeMode: 'relaxed', mouthMode: 'soft_smile' },
  curious: { eyeMode: 'wide', mouthMode: 'small_o', lookX: 1.5, lookY: -0.6 },
  playful: { eyeMode: 'wink_right', mouthMode: 'smile_open', extraBlush: true },
  focused: { eyeMode: 'focused', mouthMode: 'pressed', lookY: 1.2 },
  caring: { eyeMode: 'happy_arc', mouthMode: 'soft_smile', extraBlush: true },
  sleepy: { eyeMode: 'sleep', mouthMode: 'sleep_dot' },
};

function faceOcclusionBox(rig) {
  const hx = rig.headX, hy = rig.headY + rig.bodyDy;
  const rad = rig.headTiltDeg * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const face = [-FACE.cx, -FACE.cy, FACE.w - FACE.cx, FACE.h - FACE.cy];
  let bounds;
  function include(left, top, right, bottom) {
    const corners = [[left, top], [left, bottom], [right, top], [right, bottom]];
    const xs = corners.map(([x, y]) => (x - hx) * cos + (y - hy) * sin);
    const ys = corners.map(([x, y]) => -(x - hx) * sin + (y - hy) * cos);
    const b = [Math.max(face[0], Math.floor(Math.min(...xs))), Math.max(face[1], Math.floor(Math.min(...ys))),
      Math.min(face[2], Math.ceil(Math.max(...xs))), Math.min(face[3], Math.ceil(Math.max(...ys)))];
    if (b[0] >= b[2] || b[1] >= b[3]) return;
    bounds = bounds ? [Math.min(bounds[0], b[0]), Math.min(bounds[1], b[1]),
      Math.max(bounds[2], b[2]), Math.max(bounds[3], b[3])] : b;
  }
  const rim = rig.peekBlend > 0.45;
  if (rim && (rig.kbScale ?? 0) > 0.04) {
    include(CX - 34, PEEK_RIM_Y - 11.5, CX + 34, PEEK_RIM_Y);
  }
  for (const [a, isLeft] of [
    [rig.leftArm, true],
    [rig.rightArm, false],
  ]) {
    const frontSleeve = isRigArmSleeveAfterHead(rig, a, isLeft);
    const frontHand = isRigArmHandAfterHead(rig, a, isLeft);
    const y = a.hy + rig.bodyDy;
    if (a.hPose === 'pen_hold' && rim) {
      include(a.hx - 14, y - 20, a.hx + 22, y + 10);
    } else if (frontHand || rim) {
      include(a.hx - 11, y - 8, a.hx + 11, y + 9);
    }
    if (frontSleeve) {
      const xs = [a.sx, a.c1x, a.c2x, a.ax, a.bx, a.ic1x, a.ic2x, a.isx];
      const ys = [a.sy, a.c1y, a.c2y, a.ay, a.by, a.ic1y, a.ic2y, a.isy];
      include(Math.min(...xs) - 3, rig.bodyDy + Math.min(...ys) - 3,
        Math.max(...xs) + 3, rig.bodyDy + Math.max(...ys) + 3);
    }
    if (frontHand && rig.wandScale > 0.04) {
      include(a.hx - 33 * rig.wandScale, y - 45 * rig.wandScale,
        a.hx + 33 * rig.wandScale, y + 5 * rig.wandScale);
    }
  }
  if ((rig.magicWandScale ?? 0) > 0.04) {
    const ry = rig.rightArm.hy + rig.bodyDy;
    const ms = rig.magicWandScale;
    include(rig.rightArm.hx - 28 * ms, ry - 38 * ms, rig.rightArm.hx + 28 * ms, ry + 8 * ms);
  }
  if ((rig.bentoScale ?? 0) > 0.04) {
    const ry = rig.rightArm.hy + rig.bodyDy;
    include(rig.rightArm.hx - 10, ry - 11, rig.rightArm.hx + 8, ry + 6);
  }
  if ((rig.breakfastScale ?? 0) > 0.04) {
    const ly = rig.leftArm.hy + rig.bodyDy;
    const ry = rig.rightArm.hy + rig.bodyDy;
    include(rig.leftArm.hx - 4, ly - 10, rig.leftArm.hx + 14, ly + 6);
    include(rig.rightArm.hx - 11, ry - 11, rig.rightArm.hx + 8, ry + 6);
  }
  if ((rig.dinnerScale ?? 0) > 0.04) {
    const ry = rig.rightArm.hy + rig.bodyDy;
    include(rig.rightArm.hx - 13, ry - 8, rig.rightArm.hx + 6, ry + 5);
  }
  if ((rig.wishStarScale ?? 0) > 0.04 && rig.wishStarX !== null && rig.wishStarY !== null) {
    const wy = rig.wishStarY + rig.bodyDy * 0.35;
    include(rig.wishStarX - 11, wy - 11, rig.wishStarX + 11, wy + 11);
  }
  if ((rig.mugScale ?? 0) > 0.04 && rig.mugCx !== null && rig.mugCy !== null) {
    include(rig.mugCx - 11, rig.mugCy - 10, rig.mugCx + 11, rig.mugCy + 9);
  }
  return bounds;
}

function bakeExpressions() {
  const moods = Object.keys(expressionPaints);
  const sheetWidth = FACE.w * moods.length;
  const commands = [];
  for (const [i, expression] of moods.entries()) {
    const p = new Painter(i * FACE.w, 0);
    const { cx, cy } = FACE;
    p.save();
    p.clip([
      { op: 'RRECT', x: cx - 24, y: cy - 3.5, w: 20.6, h: 25.8, r: 3 },
      { op: 'RRECT', x: cx + 3.4, y: cy - 3.5, w: 20.6, h: 25.8, r: 3 },
      { op: 'RRECT', x: cx - 6.8, y: cy + 17.5, w: 13.6, h: 8.3, r: 3 },
    ]);
    drawKawaiiSenaHead(p, cx, cy, { ...expressionPaints[expression], expression });
    p.restore();
    commands.push(...p.cmds);
  }

  const clips = {};
  const masks = [];
  let x = 0, y = FACE.h + 1, rowHeight = 0;
  const round = n => Math.round(n * 100) / 100;
  for (const [name, rigs] of faceRigs) {
    clips[name] = rigs.map(rig => {
      const headY = rig.headY + rig.bodyDy;
      const row = [round(rig.headX), round(headY), round(rig.headTiltDeg)];
      const box = faceOcclusionBox(rig);
      const peek = rig.peekBlend ?? 0;
      if (peek > 0.02 || box) {
        row.push(peek > 0.02 ? round(lerp(220, PEEK_RIM_Y, easeOutCubic(Math.min(1, peek * 1.38)))) : 220);
      }
      if (box) {
        const [left, top, right, bottom] = box;
        const w = right - left, h = bottom - top;
        const maskScale = 1 / S;
        if (x + w * maskScale > sheetWidth) { x = 0; y += rowHeight + 1; rowHeight = 0; }
        const p = new Painter(x - left * maskScale - rig.headX, y - top * maskScale - headY);
        p.save();
        p.clip([{ op: 'RRECT', x: rig.headX + left * maskScale, y: headY + top * maskScale, w: w * maskScale, h: h * maskScale, r: 0 }]);
        p.translateRotate(rig.headX, headY, -rig.headTiltDeg, maskScale, maskScale);
        drawRigArms(p, rig, rigCapeGradient(rig.bodyDy, look), look, 'after_head');
        if ((rig.bentoScale ?? 0) > 0.04) {
          drawStarLunchBentoProp(p, rig, look, { CX, C, lerp, drawFourStarGem, drawKawaiiHand });
        }
        if (peek > 0.45) drawRimHands(p, rig, look);
        p.restore();
        for (const cmd of p.cmds) {
          const ink = c => [0, 0, 0, c[3] ?? 1];
          if (cmd.fill) cmd.fill = ink(cmd.fill);
          if (cmd.stroke) cmd.stroke = ink(cmd.stroke);
          if (cmd.glow) cmd.glow.c = ink(cmd.glow.c);
          if (cmd.grad) for (const stop of cmd.grad.stops) stop.c = ink(stop.c);
        }
        commands.push(...p.cmds);
        row.push(masks.length);
        masks.push([x, y, left, top, w, h]);
        x += w * maskScale + 1;
        rowHeight = Math.max(rowHeight, h * maskScale);
      }
      return row;
    });
  }
  // 为五套皮肤各自独立的爆款热门舞蹈及出入场过渡记录精确逐帧头顶星芒/专家头饰/微表情跟随锚点
  for (const extraSkinId of ['qingci', 'jinli', 'shanhai', 'patissier']) {
    const extraLook = resolveSkinLook(extraSkinId);
    const extraZero = buildDancingLoopRig(0, 32, extraLook);
    const toRow = (dr) => [round(dr.headX), round(dr.headY + dr.bodyDy), round(dr.headTiltDeg), 220];
    const extraDanceRows = [];
    for (let df = 0; df < 32; df++) {
      extraDanceRows.push(toRow(buildDancingLoopRig(df, 32, extraLook)));
    }
    clips[`dancing_loop__${extraSkinId}`] = extraDanceRows;
    clips[`dancing_start__${extraSkinId}`] = Array.from({ length: 6 }, (_, f) =>
      toRow(lerpRig(IDLE_ZERO, extraZero, easeOutCubic(f / 5)))
    );
    clips[`dancing_end__${extraSkinId}`] = Array.from({ length: 6 }, (_, f) =>
      toRow(lerpRig(extraZero, IDLE_ZERO, easeInOutCubic(f / 5)))
    );
    clips[`typing_to_dancing__${extraSkinId}`] = Array.from({ length: 6 }, (_, f) =>
      toRow(lerpRig(TYPING_ZERO, extraZero, easeOutCubic(f / 5)))
    );
    clips[`peeking_to_dancing__${extraSkinId}`] = Array.from({ length: 6 }, (_, f) =>
      toRow(lerpRig(PEEKING_ZERO, extraZero, easeOutCubic(f / 5)))
    );
    clips[`dancing_to_cooldown__${extraSkinId}`] = Array.from({ length: 6 }, (_, f) =>
      toRow(lerpRig(extraZero, COOLDOWN_ZERO, easeInOutCubic(f / 5)))
    );
  }
  const tmp = `/tmp/face_atlas_${process.pid}.json`;
  const tmpFacePng = `/tmp/companion_faces_${process.pid}.png`;
  const finalFaceWebp = path.join(OUT_DIR, 'companion_faces.webp');
  try {
    fs.writeFileSync(tmp, JSON.stringify({ width: sheetWidth * S, height: (y + rowHeight) * S, supersample: 2, commands }));
    execFileSync('/tmp/cg_baker', [tmp, tmpFacePng]);
    encodeWebpFromPng(tmpFacePng, true, finalFaceWebp);
  } finally { fs.rmSync(tmp, { force: true }); }
  const entries = Object.entries(clips).map(([name, rows]) => '    ' + JSON.stringify(name) + ': ' + JSON.stringify(rows));
  const layout = '{\n  "tile": ' + JSON.stringify(FACE) + ',\n  "moods": ' + JSON.stringify(moods) +
    ',\n  "masks": ' + JSON.stringify(masks) + ',\n  "clips": {\n' + entries.join(',\n') + '\n  }\n}\n';
  fs.writeFileSync(path.join(ROOT, 'src/components/senaFaceRig.json'), layout);
}

if (!skipFaces) bakeExpressions();

if (process.argv.includes('--check')) {
  for (const pose of [buildPeekingLoopRig, buildPeekingListenRig, buildPeekingRestRig, buildPeekingMagicRig]) {
    const zero = pose(0);
    if (
      Math.abs(zero.leftArm.hy - PEEKING_ZERO.leftArm.hy) > 0.01 ||
      Math.abs(zero.rightArm.hy - PEEKING_ZERO.rightArm.hy) > 0.01
    ) {
      throw new Error(`${pose.name} frame 0 drifted from PEEKING_ZERO anchor`);
    }
    for (let f = 0; f < PEEK_LOOP_FRAMES; f++) {
      const rig = pose(f);
      const lBottom = rig.leftArm.hy + rig.bodyDy + 4.4;
      const rBottom = rig.rightArm.hy + rig.bodyDy + 4.4;
      if (lBottom > PEEK_RIM_Y + 0.05 || rBottom > PEEK_RIM_Y + 0.05) {
        throw new Error(`${pose.name} frame ${f}: paw crossed below PEEK_RIM_Y (${lBottom.toFixed(2)}, ${rBottom.toFixed(2)})`);
      }
    }
  }
  if (buildPeekingLoopRig(1).kbHitSide !== -1 || buildPeekingLoopRig(9).kbHitSide !== 1 || buildPeekingLoopRig(17).kbHitSide !== 2) {
    throw new Error('peeking_loop left/right/both key-strike slices misaligned');
  }
  const idleZeroCheck = buildIdleLoopRig(0, IDLE_LOOP_FRAMES);
  if (idleZeroCheck.headX !== CX || idleZeroCheck.headY !== 91 || idleZeroCheck.bodyDy !== 0) {
    throw new Error('IDLE_ZERO head anchor drifted from [94, 91]');
  }
  const previews = [
    ['perch_left_1', buildPeekingLoopRig(1), true],
    ['perch_right_9', buildPeekingLoopRig(9), true],
    ['perch_both_17', buildPeekingLoopRig(17), true],
    ['idle_chin_0', buildIdleLoopRig(0, IDLE_LOOP_FRAMES), false],
    ['mug_nap_5', buildSleepyLoopRig(5, SLEEPY_LOOP_FRAMES), false],
    ['sip_blow_10', buildSipCocoaSingleRig(10, 36), false],
    ['sip_cocoa_18', buildSipCocoaSingleRig(18, 36), false],
  ];
  const cols = previews.length;
  const sheetCmds = [
    {
      cmd: 'draw',
      path: [{ op: 'RRECT', x: 0, y: 0, w: FW * cols, h: FH, r: 0 }],
      fill: [241, 245, 249, 1],
    },
    {
      cmd: 'draw',
      path: [{ op: 'RRECT', x: 0, y: FH, w: FW * cols, h: FH, r: 0 }],
      fill: [17, 24, 39, 1],
    },
  ];
  previews.forEach(([, rig, drawMockDialog], idx) => {
    const fpL = new Painter(idx * 180, 0);
    if (drawMockDialog) {
      fpL.draw([{ op: 'RRECT', x: 10, y: PEEK_RIM_Y, w: 160, h: 38, r: 10 }], {
        fill: [255, 255, 255, 1],
        stroke: [148, 163, 184, 0.85],
        lw: 1.4,
      });
    }
    renderRigFrame(fpL, rig);
    sheetCmds.push(...fpL.cmds);

    const fpD = new Painter(idx * 180, 220);
    if (drawMockDialog) {
      fpD.draw([{ op: 'RRECT', x: 10, y: PEEK_RIM_Y, w: 160, h: 38, r: 10 }], {
        fill: [30, 41, 59, 1],
        stroke: [71, 85, 105, 0.95],
        lw: 1.4,
      });
    }
    renderRigFrame(fpD, rig);
    sheetCmds.push(...fpD.cmds);
  });
  const tmpJson = '/tmp/sena_v6_idle_desk_check.json';
  const outPng = '/tmp/sena_v6_idle_desk_check.png';
  fs.writeFileSync(
    tmpJson,
    JSON.stringify({ width: FW * cols, height: FH * 2, supersample: 2, commands: sheetCmds })
  );
  execFileSync('/tmp/cg_baker', [tmpJson, outPng]);
  fs.unlinkSync(tmpJson);
}

console.log(onlyExpressions ? 'Companion faces baked.' : onlyPeeking ? 'Peeking sprites baked.' : 'All sprites baked.');
