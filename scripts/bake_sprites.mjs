import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = '/Volumes/ESD-USB/提示詞優化助手';
const OUT_DIR = path.join(ROOT, 'public', 'sprites');
fs.mkdirSync(OUT_DIR, { recursive: true });

if (!fs.existsSync('/tmp/cg_baker')) {
  execFileSync('/usr/bin/clang', [
    '-O2',
    '-fobjc-arc',
    '-framework',
    'Foundation',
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
// Y <= 178 为框体上方探出的头、猫耳、水手领与摇摆狐尾；Y = 178..189 为自然搭过边框前侧的软萌肉爪与接触投影！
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
// 基础绘制组件（星月软垫、全息迷你键盘、双星应援棒、狐尾、百褶裙、水手宽袖、头部）
// ============================================================================
function drawCozyStarCushion(p, cx, cy, pressY = 0, visScale = 1.0) {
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

function drawPlushFoxTail(p, ax, ay, rootDeg = 0, midShift = 0, tipShift = 0, frontHug = false, breathe = 0) {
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
            { p: 0.45, c: C.tailGold },
            { p: 1.0, c: C.tailGoldWarm },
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
            { p: 0.0, c: [106, 226, 246, 0.88] },
            { p: 0.55, c: C.tailCyan },
            { p: 1.0, c: C.tailCyanTip },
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
          { p: 0.0, c: C.tailGoldWarm },
          { p: 0.55, c: C.tailGold },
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
          { p: 0.0, c: C.tailCyanTip },
          { p: 0.5, c: C.tailCyan },
          { p: 1.0, c: [106, 226, 246, 0.85] },
        ],
      },
    }
  );
  p.restore();
  p.draw(tailOps, { stroke: C.lineOuter, lw: 1.52 });
  p.restore();
}

function drawCozySeatedLowerBody(p, cx, sy, skirtSwayX = 0) {
  for (const sDir of [-1, 1]) {
    const sxShoe = cx + sDir * 19.5;
    const syShoe = sy + 12.8;
    p.draw(
      [
        { op: 'M', x: cx + sDir * 12.5, y: syShoe - 3.8 },
        { op: 'C', c1x: sxShoe + sDir * 6.0, c1y: syShoe - 2.8, c2x: sxShoe + sDir * 7.2, c2y: syShoe + 4.5, x: sxShoe + sDir * 1.0, y: syShoe + 5.0 },
        { op: 'L', x: cx + sDir * 11.0, y: syShoe + 4.2 },
        { op: 'Z' },
      ],
      {
        grad: {
          type: 'linear',
          x1: sxShoe,
          y1: syShoe - 3.5,
          x2: sxShoe,
          y2: syShoe + 5,
          stops: [
            { p: 0.0, c: [58, 66, 90, 1] },
            { p: 0.72, c: [34, 38, 56, 1] },
            { p: 1.0, c: [64, 42, 46, 1] },
          ],
        },
        stroke: C.lineOuter,
        lw: 1.25,
      }
    );
    p.draw([{ op: 'OVAL', cx: cx + sDir * 16.8, cy: syShoe - 0.2, rx: 2.5, ry: 1.5, rot: -sDir * 0.25 }], { fill: C.white });
    p.draw([{ op: 'OVAL', cx: cx + sDir * 18.2, cy: syShoe - 1.3, rx: 0.85, ry: 0.85 }], { fill: C.bowGoldLight });

    p.draw(
      [
        { op: 'M', x: cx + sDir * 8.5, y: sy + 8.8 },
        { op: 'Q', cx: cx + sDir * 14.2, cy: sy + 9.2, x: cx + sDir * 16.5, y: syShoe - 2.0 },
        { op: 'L', x: cx + sDir * 13.8, y: syShoe + 4.0 },
        { op: 'Q', cx: cx + sDir * 9.8, cy: sy + 17.5, x: cx + sDir * 7.0, y: sy + 16.8 },
        { op: 'Z' },
      ],
      { fill: C.white, stroke: C.lineCloth, lw: 1.08 }
    );
  }

  for (const sDir of [1, -1]) {
    const txTop = cx + sDir * 7.8;
    const txKnee = cx + sDir * 5.9;
    const kneeY = sy + 13.8;
    const w = 6.6;
    const thighOps = [
      { op: 'M', x: txTop - w, y: sy - 1 },
      { op: 'C', c1x: txTop - w * 1.04, c1y: sy + 5.2, c2x: txKnee - w * 1.05, c2y: kneeY - 2, x: txKnee - w * 0.86, y: kneeY + 2.2 },
      { op: 'C', c1x: txKnee - w * 0.4, c1y: kneeY + 5.4, c2x: txKnee + w * 0.4, c2y: kneeY + 5.4, x: txKnee + w * 0.86, y: kneeY + 2.2 },
      { op: 'C', c1x: txKnee + w * 1.05, c1y: kneeY - 2, c2x: txTop + w * 1.04, c2y: sy + 5.2, x: txTop + w, y: sy - 1 },
      { op: 'Z' },
    ];
    p.draw(thighOps, {
      grad: {
        type: 'linear',
        x1: txTop,
        y1: sy,
        x2: txKnee,
        y2: kneeY + 4,
        stops: [
          { p: 0.0, c: C.skinBot },
          { p: 0.55, c: C.skinTop },
          { p: 1.0, c: [253, 224, 214, 1] },
        ],
      },
    });
    p.save();
    p.clip(thighOps);
    p.draw([{ op: 'RRECT', x: txTop - 10, y: sy - 2, w: 20, h: 6.2, r: 0 }], { blend: 'multiply', fill: C.skinMulShade });
    p.draw([{ op: 'OVAL', cx: txKnee - sDir * 0.3, cy: kneeY + 0.9, rx: 3.6, ry: 2.2 }], { fill: [255, 128, 146, 0.36] });
    p.restore();
    p.draw(thighOps, { stroke: C.lineSkin, lw: 1.26 });
  }

  const topY = sy - 12.5;
  const h = 18.5;
  const topW = 44;
  const botW = 54;
  const tl = cx - topW * 0.5;
  const tr = cx + topW * 0.5;
  const bl = cx - botW * 0.5 + skirtSwayX;
  const br = cx + botW * 0.5 + skirtSwayX;
  const by = topY + h;
  const nPleats = 5;
  const topPts = [];
  const botPts = [];
  for (let i = 0; i <= nPleats; i++) {
    const u = i / nPleats;
    topPts.push({ x: tl + (tr - tl) * u, y: topY + 2.5 + Math.sin(u * Math.PI) * 0.8 });
    botPts.push({ x: bl + (br - bl) * u, y: by + Math.sin(u * Math.PI) * 3.2 });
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

  p.draw(skirtOps, {
    grad: {
      type: 'linear',
      x1: tl,
      y1: topY,
      x2: br,
      y2: by + 3,
      stops: [
        { p: 0.0, c: [244, 236, 218, 1] },
        { p: 0.6, c: C.skirtLight },
        { p: 1.0, c: [214, 202, 176, 1] },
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
      { blend: 'multiply', fill: [210, 196, 182, 0.58] }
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
  p.draw(stripeOps(-3.4), { stroke: [232, 190, 102, 0.85], lw: 0.78 });
  p.draw(stripeOps(-1.8), { stroke: C.skirtHem, lw: 0.9 });
  for (let i = 1; i < nPleats; i++) {
    p.draw([{ op: 'M', x: topPts[i].x, y: topPts[i].y }, { op: 'L', x: botPts[i].x, y: botPts[i].y }], {
      stroke: C.lineCloth,
      lw: 0.98,
    });
  }
  p.restore();
  p.draw(skirtOps, { stroke: C.lineOuter, lw: 1.35 });
}

function drawSailorSleeve(p, sleeveOps, cuffA, cuffB, capeGrad) {
  p.save();
  p.draw(sleeveOps, {
    grad: capeGrad,
    glow: { c: [64, 54, 88, 0.18], r: 2.2, dx: 0, dy: 1.0 },
  });
  p.clip(sleeveOps);
  const dx = cuffB.x - cuffA.x;
  const dy = cuffB.y - cuffA.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const bandW = 4.2;
  p.draw(
    [
      { op: 'M', x: cuffA.x - dx * 0.3, y: cuffA.y - dy * 0.3 },
      { op: 'L', x: cuffB.x + dx * 0.3, y: cuffB.y + dy * 0.3 },
      { op: 'L', x: cuffB.x + dx * 0.3 + nx * bandW, y: cuffB.y + dy * 0.3 + ny * bandW },
      { op: 'L', x: cuffA.x - dx * 0.3 + nx * bandW, y: cuffA.y - dy * 0.3 + ny * bandW },
      { op: 'Z' },
    ],
    { fill: C.navyTop }
  );
  p.draw(
    [
      { op: 'M', x: cuffA.x - dx * 0.25 + nx * 2.1, y: cuffA.y - dy * 0.25 + ny * 2.1 },
      { op: 'L', x: cuffB.x + dx * 0.25 + nx * 2.1, y: cuffB.y + dy * 0.25 + ny * 2.1 },
    ],
    { stroke: C.sailorStripe, lw: 0.78 }
  );
  p.restore();
  p.draw(sleeveOps, { stroke: C.lineOuter, lw: 1.32 });
}

function drawKawaiiHand(p, hx, hy, opts = {}) {
  const { pose = 'lap', side = 1, rotDeg = 0, scale = 1.0 } = opts;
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
  } else if (pose === 'wall_grip') {
    // 升级版前臂枕框 + 翻墙扒边小肉爪：带蓬松水手袖口压边、拇指肉垫、四指微扣立体阴影与拍框弹性形变！
    p.draw([{ op: 'OVAL', cx: hx, cy: hy + 3.8, rx: 8.6, ry: 3.4 }], {
      fill: [18, 24, 42, 0.24],
    });
    // 搭在框沿上的软萌水手袖口压边
    const cuffPillow = [
      { op: 'M', x: hx - 8.4, y: hy - 2.2 },
      { op: 'C', c1x: hx - 8.8, c1y: hy - 6.8, c2x: hx + 8.8, c2y: hy - 6.8, x: hx + 8.4, y: hy - 2.2 },
      { op: 'Q', cx: hx, cy: hy - 0.6, x: hx - 8.4, y: hy - 2.2 },
      { op: 'Z' },
    ];
    p.draw(cuffPillow, {
      fill: C.capeLight,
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
      { stroke: C.navyTop, lw: 2.3 }
    );
    p.draw(
      [
        { op: 'M', x: hx - 8.4, y: hy - 3.3 },
        { op: 'Q', cx: hx, cy: hy - 1.9, x: hx + 8.4, y: hy - 3.3 },
      ],
      { stroke: C.sailorStripe, lw: 0.72 }
    );
    p.restore();

    // 向前搭过边框的四指软萌小肉爪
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
  }
  p.restore();
}

function drawSailorCollarAndBow(p, cx, topY, swayX = 0) {
  p.draw(
    [
      { op: 'M', x: cx - 18.5, y: topY + 2 },
      { op: 'Q', cx, cy: topY + 20, x: cx + 18.5, y: topY + 2 },
      { op: 'Z' },
    ],
    { blend: 'multiply', fill: C.capeMulShade }
  );

  const collarOps = [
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
        { p: 0.0, c: C.navyTop },
        { p: 1.0, c: C.navyBot },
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
    { stroke: C.sailorStripe, lw: 0.9 }
  );
  p.restore();

  const bx = cx;
  const by = topY + 15.0;
  p.draw(
    [
      { op: 'M', x: bx - 1, y: by },
      { op: 'Q', cx: bx - 5 + swayX * 0.5, cy: by + 4.8, x: bx - 7.4 + swayX, y: by + 10.2 },
      { op: 'L', x: bx - 4.2 + swayX, y: by + 8.8 },
      { op: 'L', x: bx - 2.2 + swayX, y: by + 10.8 },
      { op: 'Q', cx: bx - 1, cy: by + 4.8, x: bx + 0.5, y: by + 1 },
      { op: 'Z' },
      { op: 'M', x: bx + 1, y: by },
      { op: 'Q', cx: bx + 5 + swayX * 0.5, cy: by + 4.8, x: bx + 7.4 + swayX, y: by + 10.2 },
      { op: 'L', x: bx + 4.2 + swayX, y: by + 8.8 },
      { op: 'L', x: bx + 2.2 + swayX, y: by + 10.8 },
      { op: 'Q', cx: bx + 1, cy: by + 4.8, x: bx - 0.5, y: by + 1 },
      { op: 'Z' },
    ],
    { fill: C.bowDark, stroke: C.lineOuter, lw: 1.1 }
  );

  for (const sgn of [-1, 1]) {
    const wing = [
      { op: 'M', x: bx, y: by - 0.5 },
      { op: 'C', c1x: bx + sgn * 4.8, c1y: by - 5.8, c2x: bx + sgn * 10.4, c2y: by - 4.5, x: bx + sgn * 9.8, y: by + 0.5 },
      { op: 'C', c1x: bx + sgn * 9.4, c1y: by + 4.8, c2x: bx + sgn * 4.2, c2y: by + 4.2, x: bx, y: by + 1.2 },
      { op: 'Z' },
    ];
    p.draw(wing, {
      grad: {
        type: 'linear',
        x1: bx,
        y1: by - 5,
        x2: bx,
        y2: by + 5,
        stops: [
          { p: 0.0, c: C.bowGoldLight },
          { p: 0.55, c: C.bowGold },
          { p: 1.0, c: C.bowDark },
        ],
      },
      stroke: C.lineOuter,
      lw: 1.18,
    });
  }
  p.draw([{ op: 'RRECT', x: bx - 2.3, y: by - 2.2, w: 4.6, h: 4.6, r: 1.8 }], {
    fill: C.bowGoldLight,
    stroke: C.lineOuter,
    lw: 1.15,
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
  } = opts;

  p.save();
  p.translateRotate(cx, cy, tiltDeg);

  p.draw([{ op: 'RRECT', x: cx - 5.0, y: cy + 25, w: 10.0, h: 8.5, r: 3 }], {
    fill: C.skinBot,
    stroke: C.lineSkin,
    lw: 1.15,
  });
  p.draw([{ op: 'OVAL', cx, cy: cy + 28, rx: 5.4, ry: 3.2 }], { fill: C.skinNeckShade });

  const bobGrad = {
    type: 'linear',
    x1: cx,
    y1: cy - 12,
    x2: cx,
    y2: cy + 32,
    stops: [
      { p: 0.0, c: C.hairBase },
      { p: 0.52, c: [252, 246, 232, 1] },
      { p: 0.82, c: C.hairCyanSoft },
      { p: 1.0, c: C.hairCyanBright },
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
      { fill: [96, 202, 224, 0.88], stroke: C.lineHair, lw: 1.25 }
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
      { p: 0.82, c: C.hairCyanSoft },
      { p: 1.0, c: C.hairCyanBright },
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
            fill: [158, 242, 252, 0.45],
          });
        },
      },
      {
        ops: earR.ops,
        fill: C.earOuter,
        onClip: (cp) => {
          cp.draw([{ op: 'OVAL', cx: earR.pTip.x, cy: earR.pTip.y + 3.5, rx: 10.5, ry: 10.5 }], {
            fill: [158, 242, 252, 0.45],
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

  const browY = ey - 9.0 + (eyeMode === 'happy_arc' || eyeMode === 'sparkle' ? -1.4 : 0);
  p.draw(
    [
      { op: 'M', x: lx - 3.8, y: browY + 0.4 },
      { op: 'Q', cx: lx, cy: browY - 1.5, x: lx + 3.8, y: browY + 0.2 },
      { op: 'M', x: rx - 3.8, y: browY + 0.2 },
      { op: 'Q', cx: rx, cy: browY - 1.5, x: rx + 3.8, y: browY + 0.4 },
    ],
    { stroke: [112, 84, 94, 0.58], lw: 1.08 }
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
// 参数化骨骼姿态引擎（RigPose + lerpRig）：
// 确保任意状态的 A_Start[0] === Idle[0] 且 C_End[last] === Idle[0]！
// ============================================================================
const CX = 94;
const CUSH_Y = 186;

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

function getPresetArms(preset, lDy = 0, rDy = 0) {
  if (preset === 'idle') {
    return {
      armOrder: 'before_head',
      left: makeArmSpec({
        sx: CX - 20, sy: 123,
        c1x: CX - 30, c1y: 135, c2x: CX - 26, c2y: 150,
        ax: CX - 14.5, ay: 161.2,
        bx: CX - 3.2, by: 157.5,
        ic1x: CX - 9, ic1y: 146, ic2x: CX - 11, ic2y: 134,
        isx: CX - 13, isy: 126,
        hx: CX - 5.2, hy: 164.8, hRot: -20, hScale: 0.94, hPose: 'lap', hSide: 1,
        handBeforeSleeve: true,
      }),
      right: makeArmSpec({
        sx: CX + 20, sy: 123,
        c1x: CX + 30, c1y: 135, c2x: CX + 26, c2y: 150,
        ax: CX + 14.5, ay: 161.2,
        bx: CX + 3.2, by: 157.5,
        ic1x: CX + 9, ic1y: 146, ic2x: CX + 11, ic2y: 134,
        isx: CX + 13, isy: 126,
        hx: CX + 5.2, hy: 164.8, hRot: 20, hScale: 0.94, hPose: 'lap', hSide: -1,
        handBeforeSleeve: true,
      }),
    };
  }
  if (preset === 'typing') {
    return {
      armOrder: 'before_head',
      left: makeArmSpec({
        sx: CX - 20, sy: 123.5,
        c1x: CX - 31, c1y: 136, c2x: CX - 29, c2y: 150 + lDy,
        ax: CX - 19.5, ay: 160.5 + lDy,
        bx: CX - 8.0, by: 157.5 + lDy,
        ic1x: CX - 11, ic1y: 146 + lDy * 0.6, ic2x: CX - 11.5, ic2y: 135,
        isx: CX - 13, isy: 127,
        hx: CX - 13.8, hy: 165.5 + lDy, hRot: -6, hScale: 0.96, hPose: 'paw_tap', hSide: 1,
        handBeforeSleeve: false,
      }),
      right: makeArmSpec({
        sx: CX + 20, sy: 123.5,
        c1x: CX + 31, c1y: 136, c2x: CX + 29, c2y: 150 + rDy,
        ax: CX + 19.5, ay: 160.5 + rDy,
        bx: CX + 8.0, by: 157.5 + rDy,
        ic1x: CX + 11, ic1y: 146 + rDy * 0.6, ic2x: CX + 11.5, ic2y: 135,
        isx: CX + 13, isy: 127,
        hx: CX + 13.8, hy: 165.5 + rDy, hRot: 6, hScale: 0.96, hPose: 'paw_tap', hSide: -1,
        handBeforeSleeve: false,
      }),
    };
  }
  if (preset === 'peeking') {
    // 翻墙扒边（Wall-Peeking）：衣袖置于头部后层不遮挡圆脸颊与渐变发梢，手爪在墙沿前景层搭过 Y=178 边框！
    return {
      armOrder: 'before_head',
      left: makeArmSpec({
        sx: CX - 20.5, sy: 123.5,
        c1x: CX - 32.5, c1y: 129, c2x: CX - 34, c2y: 134 + lDy * 0.5,
        ax: CX - 30.5, ay: 137.5 + lDy * 0.4,
        bx: CX - 19.5, by: 136.5 + lDy * 0.4,
        ic1x: CX - 18, ic1y: 132, ic2x: CX - 15.5, ic2y: 128,
        isx: CX - 14, isy: 125,
        hx: CX - 25.5, hy: 139.2 + lDy, hRot: -4, hScale: 1.0, hPose: 'wall_grip', hSide: 1,
        handBeforeSleeve: false,
      }),
      right: makeArmSpec({
        sx: CX + 20.5, sy: 123.5,
        c1x: CX + 32.5, c1y: 129, c2x: CX + 34, c2y: 134 + rDy * 0.5,
        ax: CX + 30.5, ay: 137.5 + rDy * 0.4,
        bx: CX + 19.5, by: 136.5 + rDy * 0.4,
        ic1x: CX + 18, ic1y: 132, ic2x: CX + 15.5, ic2y: 128,
        isx: CX + 14, isy: 125,
        hx: CX + 25.5, hy: 139.2 + rDy, hRot: 4, hScale: 1.0, hPose: 'wall_grip', hSide: -1,
        handBeforeSleeve: false,
      }),
    };
  }
  if (preset === 'dancing') {
    return {
      armOrder: 'after_head',
      left: makeArmSpec({
        sx: CX - 19.5, sy: 124,
        c1x: CX - 34, c1y: 126 + lDy, c2x: CX - 42, c2y: 112 + lDy,
        ax: CX - 38.5, ay: 99 + lDy,
        bx: CX - 27.5, by: 103 + lDy,
        ic1x: CX - 26, ic1y: 114 + lDy * 0.5, ic2x: CX - 19, ic2y: 120,
        isx: CX - 14, isy: 124,
        hx: CX - 34.5, hy: 96.5 + lDy, hRot: -24, hScale: 0.94, hPose: 'cup_star', hSide: 1,
        handBeforeSleeve: true,
      }),
      right: makeArmSpec({
        sx: CX + 19.5, sy: 124,
        c1x: CX + 34, c1y: 126 + rDy, c2x: CX + 42, c2y: 112 + rDy,
        ax: CX + 38.5, ay: 99 + rDy,
        bx: CX + 27.5, by: 103 + rDy,
        ic1x: CX + 26, ic1y: 114 + rDy * 0.5, ic2x: CX + 19, ic2y: 120,
        isx: CX + 14, isy: 124,
        hx: CX + 34.5, hy: 96.5 + rDy, hRot: 24, hScale: 0.94, hPose: 'cup_star', hSide: -1,
        handBeforeSleeve: true,
      }),
    };
  }
  if (preset === 'cooldown') {
    const idleL = getPresetArms('idle').left;
    return {
      armOrder: 'after_head',
      left: idleL,
      right: makeArmSpec({
        sx: CX + 20, sy: 123.5,
        c1x: CX + 31, c1y: 132, c2x: CX + 33, c2y: 143 + rDy,
        ax: CX + 27.5, ay: 134.5 + rDy,
        bx: CX + 18.5, by: 129.0 + rDy,
        ic1x: CX + 17.5, ic1y: 133 + rDy * 0.5, ic2x: CX + 15.5, ic2y: 129,
        isx: CX + 14, isy: 125.5,
        hx: CX + 24.5, hy: 125.5 + rDy, hRot: 12, hScale: 0.95, hPose: 'cheek', hSide: 1,
        handBeforeSleeve: true,
      }),
    };
  }
  if (preset === 'browsing') {
    const idleL = getPresetArms('idle').left;
    return {
      armOrder: 'after_head',
      left: idleL,
      right: makeArmSpec({
        sx: CX + 20, sy: 124,
        c1x: CX + 30.5, c1y: 133, c2x: CX + 30, c2y: 143,
        ax: CX + 23.2, ay: 129.5,
        bx: CX + 14.2, by: 124.2,
        ic1x: CX + 14.5, ic1y: 130, ic2x: CX + 14.5, ic2y: 128,
        isx: CX + 14.2, isy: 126,
        hx: CX + 18.5, hy: 119.2, hRot: -12, hScale: 0.96, hPose: 'cheek', hSide: 1,
        handBeforeSleeve: true,
      }),
    };
  }
  if (preset === 'cup_chest') {
    return {
      armOrder: 'before_head',
      left: makeArmSpec({
        sx: CX - 20, sy: 123.5,
        c1x: CX - 31, c1y: 135, c2x: CX - 26, c2y: 153,
        ax: CX - 9.2, ay: 151.5,
        bx: CX - 5.5, by: 141.5,
        ic1x: CX - 13, ic1y: 141, ic2x: CX - 14, ic2y: 132,
        isx: CX - 13, isy: 126,
        hx: CX - 6.2, hy: 145.5, hRot: 22, hScale: 0.94, hPose: 'cup_star', hSide: 1,
        handBeforeSleeve: false,
      }),
      right: makeArmSpec({
        sx: CX + 20, sy: 123.5,
        c1x: CX + 31, c1y: 135, c2x: CX + 26, c2y: 153,
        ax: CX + 9.2, ay: 151.5,
        bx: CX + 5.5, by: 141.5,
        ic1x: CX + 13, ic1y: 141, ic2x: CX + 14, ic2y: 132,
        isx: CX + 13, isy: 126,
        hx: CX + 6.2, hy: 145.5, hRot: -22, hScale: 0.94, hPose: 'cup_star', hSide: -1,
        handBeforeSleeve: false,
      }),
    };
  }
  if (preset === 'happy') {
    return {
      armOrder: 'after_head',
      left: makeArmSpec({
        sx: CX - 20, sy: 124,
        c1x: CX - 30.5, c1y: 133, c2x: CX - 30, c2y: 143,
        ax: CX - 23.2, ay: 129.2,
        bx: CX - 14.2, by: 124.0,
        ic1x: CX - 14.5, ic1y: 130, ic2x: CX - 14.5, ic2y: 128,
        isx: CX - 14.2, isy: 126,
        hx: CX - 18.5, hy: 118.8, hRot: 13, hScale: 0.95, hPose: 'cheek', hSide: -1,
        handBeforeSleeve: true,
      }),
      right: makeArmSpec({
        sx: CX + 20, sy: 124,
        c1x: CX + 30.5, c1y: 133, c2x: CX + 30, c2y: 143,
        ax: CX + 23.2, ay: 129.2,
        bx: CX + 14.2, by: 124.0,
        ic1x: CX + 14.5, ic1y: 130, ic2x: CX + 14.5, ic2y: 128,
        isx: CX + 14.2, isy: 126,
        hx: CX + 18.5, hy: 118.8, hRot: -13, hScale: 0.95, hPose: 'cheek', hSide: 1,
        handBeforeSleeve: true,
      }),
    };
  }
  // sleepy hug
  return {
    armOrder: 'before_head',
    left: makeArmSpec({
      sx: CX - 20, sy: 124,
      c1x: CX - 29, c1y: 135, c2x: CX - 24, c2y: 149,
      ax: CX - 12.5, ay: 149.5,
      bx: CX - 4.0, by: 143.5,
      ic1x: CX - 8, ic1y: 138, ic2x: CX - 10, ic2y: 132,
      isx: CX - 12, isy: 127,
      hx: CX - 5.2, hy: 148.5, hRot: 14, hScale: 0.92, hPose: 'paw_tap', hSide: 1,
      handBeforeSleeve: false,
    }),
    right: makeArmSpec({
      sx: CX + 20, sy: 124,
      c1x: CX + 29, c1y: 135, c2x: CX + 23, c2y: 148,
      ax: CX + 11.5, ay: 148.5,
      bx: CX + 3.0, by: 142.5,
      ic1x: CX + 8, ic1y: 138, ic2x: CX + 10, ic2y: 132,
      isx: CX + 12, isy: 127,
      hx: CX + 5.2, hy: 147.8, hRot: -14, hScale: 0.92, hPose: 'paw_tap', hSide: -1,
      handBeforeSleeve: false,
    }),
  };
}

function drawParametricSleeveOnly(p, arm, bodyDy, capeGrad) {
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
  const shoulderMidX = (arm.sx + arm.isx) * 0.5;
  const shoulderMidY = (arm.sy + arm.isy) * 0.5 + dy;
  const dx = cB.x - cA.x;
  const dyVec = cB.y - cA.y;
  const n1x = -dyVec;
  const n1y = dx;
  const dot = n1x * (shoulderMidX - midX) + n1y * (shoulderMidY - midY);
  if (dot >= 0) {
    drawSailorSleeve(p, ops, cA, cB, capeGrad);
  } else {
    drawSailorSleeve(p, ops, cB, cA, capeGrad);
  }
}

function drawParametricArm(p, arm, isLeft, bodyDy, capeGrad) {
  const dy = bodyDy;
  const drawHand = () =>
    drawKawaiiHand(p, arm.hx, arm.hy + dy, {
      pose: arm.hPose,
      side: arm.hSide,
      rotDeg: arm.hRot,
      scale: arm.hScale,
    });

  if (arm.handBeforeSleeve) drawHand();
  drawParametricSleeveOnly(p, arm, bodyDy, capeGrad);
  if (!arm.handBeforeSleeve) drawHand();
}

function makeIdleNeutralRig() {
  const arms = getPresetArms('idle');
  return {
    bodyDy: 0,
    peekBlend: 0,
    peekHitSide: 0,
    skirtSwayX: 0,
    tailRootDeg: 0,
    tailMidShift: 0,
    tailTipShift: 0,
    frontHugTail: false,
    bowSwayX: 0,
    headX: CX,
    headY: 91,
    headTiltDeg: 0,
    eyeMode: 'normal',
    mouthMode: 'cat',
    earLDeg: 0,
    earRDeg: 0,
    hairLagX: 0,
    lookX: 0,
    lookY: 0,
    extraBlush: false,
    armOrder: arms.armOrder,
    leftArm: arms.left,
    rightArm: arms.right,
    kbScale: 0,
    kbHitSide: 0,
    wandScale: 0,
    wandLDeg: -18,
    wandRDeg: 18,
    chestStarScale: 0,
    chestStarRgb: [96, 212, 255, 1],
    chestStarRot: 0,
    chestOrbit: false,
    heartAlpha: 0,
    heartProgress: 0,
    sleepBubbleProgress: -1,
    topStarScale: 0.82,
    topStarRgb: [110, 224, 252, 1],
  };
}

function lerpRig(rA, rB, t) {
  return {
    bodyDy: lerp(rA.bodyDy, rB.bodyDy, t),
    peekBlend: lerp(rA.peekBlend ?? 0, rB.peekBlend ?? 0, t),
    peekHitSide: t < 0.5 ? (rA.peekHitSide ?? 0) : (rB.peekHitSide ?? 0),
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
    leftArm: lerpArm(rA.leftArm, rB.leftArm, t),
    rightArm: lerpArm(rA.rightArm, rB.rightArm, t),
    kbScale: lerp(rA.kbScale, rB.kbScale, t),
    kbHitSide: t < 0.5 ? rA.kbHitSide : rB.kbHitSide,
    wandScale: lerp(rA.wandScale, rB.wandScale, t),
    wandLDeg: lerp(rA.wandLDeg, rB.wandLDeg, t),
    wandRDeg: lerp(rA.wandRDeg, rB.wandRDeg, t),
    chestStarScale: lerp(rA.chestStarScale, rB.chestStarScale, t),
    chestStarRgb: t < 0.5 ? rA.chestStarRgb : rB.chestStarRgb,
    chestStarRot: lerp(rA.chestStarRot, rB.chestStarRot, t),
    chestOrbit: t < 0.5 ? rA.chestOrbit : rB.chestOrbit,
    heartAlpha: lerp(rA.heartAlpha, rB.heartAlpha, t),
    heartProgress: lerp(rA.heartProgress, rB.heartProgress, t),
    sleepBubbleProgress: t < 0.5 ? rA.sleepBubbleProgress : rB.sleepBubbleProgress,
    topStarScale: lerp(rA.topStarScale, rB.topStarScale, t),
    topStarRgb: t < 0.5 ? rA.topStarRgb : rB.topStarRgb,
  };
}

function renderRigFrame(p, rig) {
  const dy = rig.bodyDy;
  const peek = rig.peekBlend ?? 0;

  // 1) 当 peekBlend -> 1 时，软垫快速收起，下半身被对话框上沿 (Y = PEEK_RIM_Y) 自然遮挡（躲在对话框后探头！）
  if (peek < 0.65) {
    drawCozyStarCushion(p, CX, CUSH_Y, Math.max(0, dy * 0.6), Math.max(0, 1 - peek * 1.55));
  }

  const wallClipBottom = lerp(220, PEEK_RIM_Y, easeOutCubic(Math.min(1, peek * 1.38)));
  const useWallPeekMode = peek > 0.02;

  if (useWallPeekMode) {
    p.save();
    p.clip([{ op: 'RRECT', x: 0, y: 0, w: 180, h: wallClipBottom, r: 0 }]);
  }

  if (!rig.frontHugTail) {
    const tailAx = lerp(71, 67, peek);
    const tailAy = lerp(173 + dy * 0.35, PEEK_RIM_Y + 2, peek);
    drawPlushFoxTail(
      p,
      tailAx,
      tailAy,
      rig.tailRootDeg,
      rig.tailMidShift,
      rig.tailTipShift,
      false,
      0
    );
  }

  if (peek < 0.52) {
    drawCozySeatedLowerBody(p, CX, 169 + dy * 0.45, rig.skirtSwayX);
  }

  const capeGrad = {
    type: 'linear',
    x1: CX - 22,
    y1: 122 + dy,
    x2: CX + 22,
    y2: 162 + dy,
    stops: [
      { p: 0.0, c: C.capeLight },
      { p: 0.72, c: C.capeMid },
      { p: 1.0, c: [238, 231, 215, 1] },
    ],
  };

  const capeBotY = lerp(158 + dy * 0.5, PEEK_RIM_Y + 6, peek);
  const capeBody = [
    { op: 'M', x: CX - 20, y: 121 + dy },
    { op: 'L', x: CX + 20, y: 121 + dy },
    { op: 'Q', cx: CX + 24.5, cy: 142 + dy, x: CX + 22.5, y: capeBotY },
    { op: 'Q', cx: CX, cy: capeBotY + 5, x: CX - 22.5, y: capeBotY },
    { op: 'Z' },
  ];

  p.draw(capeBody, { grad: capeGrad });
  p.save();
  p.clip(capeBody);
  if (peek < 0.5) {
    p.draw(
      [
        { op: 'M', x: CX - 24, y: 156.2 + dy * 0.5 },
        { op: 'Q', cx: CX, cy: 161.2 + dy * 0.5, x: CX + 24, y: 156.2 + dy * 0.5 },
      ],
      { stroke: C.navyTop, lw: 1.8 }
    );
  } else {
    // 身体贴靠在对话框上边框时的柔和环境闭塞接触阴影（Ambient Occlusion）
    p.draw([{ op: 'RRECT', x: CX - 30, y: PEEK_RIM_Y - 4.5, w: 60, h: 6, r: 0 }], {
      blend: 'multiply',
      fill: [188, 178, 206, 0.45 * peek],
    });
  }
  p.restore();
  p.draw(capeBody, { stroke: C.lineOuter, lw: 1.42 });

  drawSailorCollarAndBow(p, CX, 121.5 + dy, rig.bowSwayX);

  if (rig.frontHugTail) {
    drawPlushFoxTail(p, CX - 4, 162 + dy * 0.6, 0, 0, 0, true, dy * 0.5);
  }

  if (rig.kbScale > 0.03) {
    drawHoloMiniKeyboard(p, CX, 173.5, rig.kbScale, rig.kbHitSide);
  }

  const drawBothArmsInClip = () => {
    if (rig.wandScale > 0.04) {
      drawCheerStarWand(
        p,
        rig.leftArm.hx - 1,
        rig.leftArm.hy + dy,
        rig.wandLDeg,
        rig.wandScale,
        [250, 204, 72, 1]
      );
      drawCheerStarWand(
        p,
        rig.rightArm.hx + 1,
        rig.rightArm.hy + dy,
        rig.wandRDeg,
        rig.wandScale,
        [96, 212, 255, 1]
      );
    }
    if (peek > 0.45) {
      // 翻墙模式下：衣袖在墙沿上方裁切，小肉爪留在墙沿外侧（搭过边框前景！）绘制
      drawParametricSleeveOnly(p, rig.leftArm, dy, capeGrad);
      drawParametricSleeveOnly(p, rig.rightArm, dy, capeGrad);
    } else {
      drawParametricArm(p, rig.leftArm, true, dy, capeGrad);
      drawParametricArm(p, rig.rightArm, false, dy, capeGrad);
    }
  };

  if (rig.armOrder === 'before_head') {
    drawBothArmsInClip();
  }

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
  });

  if (rig.armOrder === 'after_head') {
    drawBothArmsInClip();
  }

  if (useWallPeekMode) {
    p.restore(); // 结束 Y <= PEEK_RIM_Y 墙后遮挡裁切！

    // 在墙沿线 Y = PEEK_RIM_Y 绘制柔和接触高光与贴边微投影，让角色与输入框边框浑然一体！
    p.draw(
      [
        { op: 'M', x: CX - 38, y: PEEK_RIM_Y },
        { op: 'L', x: CX + 38, y: PEEK_RIM_Y },
      ],
      { stroke: [58, 46, 68, 0.28 * peek], lw: 1.1 }
    );

    if (peek > 0.45) {
      // 搭在对话框边框正前方的两只软萌小肉爪（越过 Y=178 垂到 Y=186，真实翻墙感拉满！）
      drawKawaiiHand(p, rig.leftArm.hx, rig.leftArm.hy + dy, {
        pose: rig.leftArm.hPose,
        side: rig.leftArm.hSide,
        rotDeg: rig.leftArm.hRot,
        scale: rig.leftArm.hScale,
      });
      drawKawaiiHand(p, rig.rightArm.hx, rig.rightArm.hy + dy, {
        pose: rig.rightArm.hPose,
        side: rig.rightArm.hSide,
        rotDeg: rig.rightArm.hRot,
        scale: rig.rightArm.hScale,
      });

      // 扒边伴写敲击时的边框星芒波纹！
      if (rig.peekHitSide !== 0) {
        const hitX = rig.peekHitSide < 0 ? rig.leftArm.hx : rig.rightArm.hx;
        p.draw([{ op: 'OVAL', cx: hitX, cy: PEEK_RIM_Y + 0.5, rx: 10.5, ry: 3.6 }], {
          stroke: [253, 224, 71, 0.92],
          lw: 1.25,
          glow: { c: [250, 204, 21, 0.78], r: 3.8 },
        });
        drawFourStarGem(
          p,
          hitX + rig.peekHitSide * 5.5,
          PEEK_RIM_Y - 7.5,
          0.52,
          [250, 204, 21, 1],
          15
        );
      }
    }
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
    p.draw([{ op: 'OVAL', cx: CX + 34, cy: 62 - zp * 10, rx: 2.4, ry: 2.4 }], {
      fill: [226, 242, 255, 0.75 * (1 - zp)],
      stroke: [148, 196, 242, 0.8 * (1 - zp)],
      lw: 0.8,
    });
    p.draw([{ op: 'OVAL', cx: CX + 41, cy: 50 - zp * 8, rx: 3.6, ry: 3.6 }], {
      fill: [226, 242, 255, 0.65],
      stroke: [148, 196, 242, 0.75],
      lw: 0.9,
    });
  }

  if (rig.topStarScale > 0.05) {
    const starY = lerp(19 + dy * 0.6, Math.max(46, rig.headY + dy - 84), peek);
    drawFourStarGem(p, CX, starY, rig.topStarScale, rig.topStarRgb, 0);
  }
}

// ============================================================================
// 定义各核心状态的标准首帧锚点与循环帧生成器
// ============================================================================
const IDLE_ZERO = makeIdleNeutralRig();

function buildIdleLoopRig(f, total = 16) {
  const phase = (f / total) * Math.PI * 2;
  const r = makeIdleNeutralRig();
  r.bodyDy = Math.sin(phase) * -1.5;
  r.tailRootDeg = Math.sin(phase - 0.4) * 4.2;
  r.tailMidShift = Math.sin(phase - 1.1) * 1.6;
  r.tailTipShift = Math.sin(phase - 1.8) * 2.6;
  r.bowSwayX = Math.sin(phase) * 0.5;
  r.headTiltDeg = Math.sin(phase - 0.4) * 1.1;
  r.earLDeg = Math.sin(phase) * -1.5;
  r.earRDeg = Math.sin(phase) * 1.5;
  r.hairLagX = Math.sin(phase - 0.6) * 0.6;
  r.eyeMode =
    f === 12 || f === 15 ? 'blink_half' : f === 13 || f === 14 ? 'blink_closed' : 'normal';
  return r;
}

function buildTypingBaseRig(lDy = 0, rDy = 0, hitSide = 0) {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('typing', lDy, rDy);
  r.bodyDy = 1.0;
  r.headY = 92.2;
  r.lookY = 2.0;
  r.armOrder = arms.armOrder;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.kbScale = 1.0;
  r.kbHitSide = hitSide;
  return r;
}

function buildTypingLoopRig(f, total = 16) {
  const phase = (f / total) * Math.PI * 2;
  let lDy = -1.2;
  let rDy = -1.2;
  let hitSide = 0;
  let tilt = 0;
  let earL = 0;
  let earR = 0;

  if (f === 0 || f === 1) {
    lDy = f === 0 ? 4.8 : 3.2;
    rDy = -2.2;
    hitSide = f === 0 ? -1 : 0;
    tilt = -1.8;
    earL = -6.5;
  } else if (f === 2 || f === 3) {
    lDy = f === 2 ? 0.6 : -1.0;
    rDy = -1.5;
    tilt = -0.8;
    earL = -2.5;
  } else if (f === 8 || f === 9) {
    rDy = f === 8 ? 4.8 : 3.2;
    lDy = -2.2;
    hitSide = f === 8 ? 1 : 0;
    tilt = 1.8;
    earR = 6.5;
  } else if (f === 10 || f === 11) {
    rDy = f === 10 ? 0.6 : -1.0;
    lDy = -1.5;
    tilt = 0.8;
    earR = 2.5;
  } else {
    lDy = Math.sin(phase * 2) * 0.8 - 1.0;
    rDy = -Math.sin(phase * 2) * 0.8 - 1.0;
  }

  const r = buildTypingBaseRig(lDy, rDy, hitSide);
  r.bodyDy = 1.0 + Math.sin(phase * 2) * 0.7;
  r.tailRootDeg = Math.sin(phase * 2 - 0.3) * 6.5;
  r.tailMidShift = Math.sin(phase * 2 - 1.0) * 2.5;
  r.tailTipShift = Math.sin(phase * 2 - 1.6) * 4.0;
  r.headTiltDeg = tilt;
  r.earLDeg = earL;
  r.earRDeg = earR;
  r.lookX = hitSide * 1.2;
  r.eyeMode = f === 14 ? 'blink_closed' : f === 13 || f === 15 ? 'blink_half' : 'normal';
  return r;
}

// 升级版翻墙扒边伴写（Wall-Peeking V2）：
// - Start (8帧)：双手先扒住上边框 Y=178，随后猫耳与脑袋从框后灵动探出并带微弹跟随！
// - Loop (24帧)：0..4 左爪拍框 + 5..11 趴框视线扫读与三节狐尾柔波 + 12..16 右爪拍框微笑 + 17..23 抖耳眨眼呼吸！
// - End (7帧)：乖巧缩头回落框后，衔接飞回原位！
function buildPeekingBaseRig(lDy = 0, rDy = 0, hitSide = 0) {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('peeking', lDy, rDy);
  r.bodyDy = 40.2;
  r.peekBlend = 1.0;
  r.peekHitSide = hitSide;
  r.headY = 101.6;
  r.lookY = 2.55;
  r.extraBlush = true;
  r.earLDeg = -5.5;
  r.earRDeg = 5.5;
  r.armOrder = arms.armOrder;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.topStarScale = 0.86;
  r.topStarRgb = [110, 224, 252, 1];
  return r;
}

function buildPeekingClimbStartRig(f, total = 8) {
  const u = f / (total - 1);
  // 0..1: 小爪子先扒上框沿，脑袋还在框后蓄力；2..5: 探头跃出并带 2.6px 灵动超调；6..7: 软萌落定在手臂上
  const climbCurve =
    u < 0.22
      ? u / 0.22 * 0.25
      : u < 0.72
        ? 0.25 + easeOutCubic((u - 0.22) / 0.5) * 0.86
        : 1.11 - ((u - 0.72) / 0.28) * 0.11;
  const bodyOffset = lerp(68.0, 40.2, climbCurve);
  const pawSettle = u < 0.35 ? lerp(3.5, 0, easeOutCubic(u / 0.35)) : 0;
  const r = buildPeekingBaseRig(0, 0, 0);
  r.bodyDy = bodyOffset;
  r.peekBlend = 1.0;
  // 手爪始终锁死在 Y = 178 框沿上（补偿身体攀升位移），形成真正“双手撑框探出脑袋”的物理支撑感！
  const comp = 40.2 - bodyOffset + pawSettle;
  const arms = getPresetArms('peeking', comp, comp);
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.earLDeg = lerp(-15, -5.5, Math.min(1, u * 1.25));
  r.earRDeg = lerp(15, 5.5, Math.min(1, u * 1.25));
  r.headTiltDeg = Math.sin(u * Math.PI) * -2.6;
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
  // 先轻微抬头蓄力再缩回框后
  const duckT = u < 0.2 ? -0.06 * (u / 0.2) : easeInOutCubic((u - 0.2) / 0.8);
  const bodyOffset = lerp(40.2, 66.0, duckT);
  const r = buildPeekingBaseRig(0, 0, 0);
  r.bodyDy = bodyOffset;
  r.peekBlend = u > 0.82 ? 1.0 - (u - 0.82) / 0.18 : 1.0;
  const comp = 40.2 - bodyOffset;
  const arms = getPresetArms('peeking', comp, comp);
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.earLDeg = lerp(-5.5, -14, Math.max(0, duckT));
  r.earRDeg = lerp(5.5, 14, Math.max(0, duckT));
  r.eyeMode = u > 0.35 ? 'blink_half' : 'normal';
  return r;
}

function buildPeekingLoopRig(f, total = 24) {
  // 24帧高细节贴边伴写循环：
  // 0..4: 左爪蓄力轻拍框沿 + 左耳微抖；
  // 5..11: 趴在袖口上目光左右扫读输入框文字 + 三节狐尾柔波摇摆；
  // 12..16: 右爪蓄力轻拍框沿 + 开心微笑；
  // 17..23: 歪头呼吸 + 右耳灵动抖动 + 自然柔和眨眼！
  const phase = (f / total) * Math.PI * 2;
  let lDy = 0;
  let rDy = 0;
  let lScale = 1.0;
  let rScale = 1.0;
  let hitSide = 0;
  let tilt = Math.sin(phase) * 2.1;
  let headXShift = Math.sin(phase) * 1.1;
  let earL = -5.5 + Math.sin(phase * 2) * -1.4;
  let earR = 5.5 + Math.sin(phase * 2) * 1.4;
  let lookX = Math.sin(phase) * 2.2;
  let eyeMode = 'normal';
  let mouthMode = 'cat';

  if (f === 0) {
    lDy = -3.6; // 抬左爪蓄力
    tilt = -2.4;
    earL = -11.5;
    lookX = -1.8;
    eyeMode = 'sparkle';
  } else if (f === 1) {
    lDy = 1.9; // 清脆落爪拍框！
    lScale = 1.06;
    hitSide = -1;
    tilt = -2.8;
    earL = -12.5;
    lookX = -2.0;
    eyeMode = 'sparkle';
  } else if (f === 2 || f === 3 || f === 4) {
    lDy = f === 2 ? -1.5 : f === 3 ? -0.5 : 0;
    tilt = lerp(-2.2, -0.6, (f - 2) / 2);
    earL = lerp(-9.5, -5.8, (f - 2) / 2);
    lookX = -1.3;
  } else if (f >= 5 && f <= 11) {
    // 趴框专注扫读你正在输入的文字
    const readU = (f - 5) / 6;
    lookX = lerp(-1.8, 2.1, easeInOutCubic(readU));
    headXShift = lerp(-0.9, 1.2, easeInOutCubic(readU));
    tilt = lerp(-1.4, 1.9, easeInOutCubic(readU));
  } else if (f === 12) {
    rDy = -3.6; // 抬右爪蓄力
    tilt = 2.4;
    earR = 11.5;
    lookX = 1.8;
    eyeMode = 'sparkle';
  } else if (f === 13) {
    rDy = 1.9; // 右爪清脆拍框 + 开心露齿猫猫笑！
    rScale = 1.06;
    hitSide = 1;
    tilt = 2.8;
    earR = 12.5;
    lookX = 2.0;
    eyeMode = 'sparkle';
    mouthMode = 'smile_open';
  } else if (f === 14 || f === 15 || f === 16) {
    rDy = f === 14 ? -1.5 : f === 15 ? -0.5 : 0;
    tilt = lerp(2.2, 0.6, (f - 14) / 2);
    earR = lerp(9.5, 5.8, (f - 14) / 2);
    lookX = 1.2;
    if (f === 14) mouthMode = 'smile_open';
  } else {
    // 17..23: 乖巧趴框抖耳 + 眨眼休息
    const restU = (f - 17) / 6;
    lookX = lerp(1.0, -0.8, restU);
    if (f === 18 || f === 19) {
      earR = f === 18 ? 13.5 : 9.2; // 俏皮单侧抖耳细节！
    }
    if (f === 20 || f === 22) eyeMode = 'blink_half';
    if (f === 21) eyeMode = 'blink_closed';
  }

  const r = buildPeekingBaseRig(lDy, rDy, hitSide);
  const breath = Math.sin(phase * 2) * -1.05;
  r.bodyDy = 40.2 + breath;
  const compensatedArms = getPresetArms('peeking', lDy - breath, rDy - breath);
  compensatedArms.left.hScale = lScale;
  compensatedArms.right.hScale = rScale;
  r.leftArm = compensatedArms.left;
  r.rightArm = compensatedArms.right;

  r.headX = CX + headXShift;
  r.headY = 101.6 + (f >= 19 && f <= 22 ? 0.6 : 0);
  r.hairLagX = -headXShift * 0.7;
  // 三关节相位差丝滑摆尾（根部 -> 中段 -> 尾尖依次滞后，告别僵硬棍状摆动！）
  r.tailRootDeg = Math.sin(phase * 2) * 9.5 + 4.5;
  r.tailMidShift = Math.sin(phase * 2 - 0.85) * 3.8;
  r.tailTipShift = Math.sin(phase * 2 - 1.65) * 6.2;
  r.headTiltDeg = tilt;
  r.earLDeg = earL;
  r.earRDeg = earR;
  r.lookX = lookX;
  r.eyeMode = eyeMode;
  r.mouthMode = mouthMode;
  return r;
}

function buildDancingBaseRig() {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('dancing', 0, 0);
  r.bodyDy = -4.5;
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

function buildDancingLoopRig(f, total = 16) {
  const phase = (f / total) * Math.PI * 2;
  const bounce = -Math.abs(Math.sin(phase)) * 5.2 - 2.0;
  const sway = Math.sin(phase);
  const arms = getPresetArms('dancing', sway * 4.5, -sway * 4.5);

  const r = buildDancingBaseRig();
  r.bodyDy = bounce;
  r.skirtSwayX = sway * 3.6;
  r.bowSwayX = sway * 1.8;
  r.tailRootDeg = sway * 12.0;
  r.tailMidShift = Math.sin(phase - 0.8) * 4.5;
  r.tailTipShift = Math.sin(phase - 1.4) * 7.0;
  r.headX = CX + sway * 1.8;
  r.headTiltDeg = sway * 5.2;
  r.earLDeg = -8 + sway * 5.5;
  r.earRDeg = 8 + sway * 5.5;
  r.hairLagX = -sway * 1.4;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.wandLDeg = -22 + sway * 18;
  r.wandRDeg = 22 + sway * 18;
  r.eyeMode = f % 8 < 5 ? 'happy_arc' : 'sparkle';
  return r;
}

function buildCooldownBaseRig() {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('cooldown', 0, 0);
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
  r.tailRootDeg = Math.sin(phase) * 7.5;
  r.tailTipShift = Math.sin(phase - 1.0) * 4.2;
  r.headTiltDeg = 3.8 + Math.sin(phase) * 1.4;
  return r;
}

function buildBrowsingBaseRig() {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('browsing');
  r.armOrder = arms.armOrder;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.headX = CX + 1.5;
  r.headY = 91.5;
  r.headTiltDeg = 4.8;
  r.earLDeg = -3;
  r.earRDeg = 7.5;
  r.lookY = 1.2;
  return r;
}

function buildBrowsingLoopRig(f, total = 16) {
  const phase = (f / total) * Math.PI * 2;
  const r = buildBrowsingBaseRig();
  r.bodyDy = Math.sin(phase) * -1.2;
  r.tailRootDeg = Math.sin(phase - 0.5) * 3.5;
  r.tailTipShift = Math.sin(phase - 1.5) * 2.2;
  r.headTiltDeg = 4.8 + Math.sin(phase) * 0.8;
  r.earRDeg = 7.5 + Math.sin(phase * 2) * 2.2;
  r.lookX = Math.sin(phase) * 1.6;
  r.eyeMode = f === 13 ? 'blink_closed' : f === 12 || f === 14 ? 'blink_half' : 'normal';
  return r;
}

function buildSleepyBaseRig() {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('sleepy');
  r.frontHugTail = true;
  r.armOrder = arms.armOrder;
  r.leftArm = arms.left;
  r.rightArm = arms.right;
  r.headX = CX + 2;
  r.headY = 93;
  r.headTiltDeg = 6.0;
  r.eyeMode = 'sleep';
  r.mouthMode = 'sleep_dot';
  r.earLDeg = -13;
  r.earRDeg = 13;
  r.topStarScale = 0;
  r.sleepBubbleProgress = 0.2;
  return r;
}

function buildSleepyLoopRig(f, total = 16) {
  const phase = (f / total) * Math.PI * 2;
  const r = buildSleepyBaseRig();
  r.bodyDy = Math.sin(phase) * 1.2;
  r.headTiltDeg = 6.0 + Math.sin(phase) * 1.0;
  r.sleepBubbleProgress = (f / total + 0.2) % 1.0;
  return r;
}

function buildThinkingBaseRig() {
  const r = makeIdleNeutralRig();
  const arms = getPresetArms('cup_chest');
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
  r.tailRootDeg = Math.sin(phase) * 9.0;
  r.tailTipShift = Math.sin(phase - 1.0) * 5.2;
  r.headTiltDeg = Math.sin(phase) * 2.8;
  r.earLDeg = -9.5 + Math.sin(phase * 2) * 3.0;
  r.earRDeg = 9.5 - Math.sin(phase * 2) * 3.0;
  r.heartProgress = f / total;
  return r;
}

function buildFidgetSingleRig(f, total = 12) {
  const u = f / (total - 1);
  const env = Math.sin(u * Math.PI);
  const r = makeIdleNeutralRig();
  r.bodyDy = -env * 1.4;
  r.headTiltDeg = Math.sin(u * Math.PI * 2) * 3.2 * env;
  const twitch = Math.sin(u * Math.PI * 4) * 9.5 * env;
  r.earLDeg = -Math.abs(twitch) - env * 3;
  r.earRDeg = Math.abs(twitch) + env * 3;
  r.tailRootDeg = Math.sin(u * Math.PI * 2) * 6.5 * env;
  r.eyeMode = u > 0.25 && u < 0.75 ? 'sparkle' : 'normal';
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

function bakeStrip(filename, frameCount, rigBuilderFn) {
  const allCmds = [];
  for (let f = 0; f < frameCount; f++) {
    const fp = new Painter(f * 180, 0);
    renderRigFrame(fp, rigBuilderFn(f, frameCount));
    allCmds.push(...fp.cmds);
  }
  const tmpJson = `/tmp/strip_${filename}.json`;
  const outPng = path.join(OUT_DIR, filename);
  fs.writeFileSync(
    tmpJson,
    JSON.stringify({
      width: FW * frameCount,
      height: FH,
      supersample: 2,
      commands: allCmds,
    })
  );
  execFileSync('/tmp/cg_baker', [tmpJson, outPng]);
  fs.unlinkSync(tmpJson);
}

for (const oldFile of fs.readdirSync(OUT_DIR)) {
  if (oldFile.endsWith('.png')) {
    fs.unlinkSync(path.join(OUT_DIR, oldFile));
  }
}

const TYPING_ZERO = buildTypingLoopRig(4, 16);
const PEEKING_ZERO = buildPeekingLoopRig(5, 24);
const DANCING_ZERO = buildDancingLoopRig(0, 16);
const COOLDOWN_ZERO = buildCooldownLoopRig(0, 12);
const BROWSING_ZERO = buildBrowsingLoopRig(0, 16);
const SLEEPY_ZERO = buildSleepyLoopRig(0, 16);
const THINKING_ZERO = buildThinkingLoopRig(0, 16);
const HAPPY_ZERO = buildHappyLoopRig(0, 16);

// 1. 中枢待机 + 单次自闭合微动作
bakeStrip('idle_loop.png', 16, buildIdleLoopRig);
bakeStrip('fidget_single.png', 12, buildFidgetSingleRig);
bakeStrip('pat_single.png', 14, buildPatSingleRig);

// 2. Typing 三段式
bakeStrip('typing_start.png', 6, (f, n) =>
  lerpRig(IDLE_ZERO, TYPING_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('typing_loop.png', 16, buildTypingLoopRig);
bakeStrip('typing_end.png', 6, (f, n) =>
  lerpRig(TYPING_ZERO, IDLE_ZERO, easeInOutCubic(f / (n - 1)))
);

// 2B. Peeking 翻墙扒边伴写高细节三段式（8帧攀爬探头 -> 24帧扫读拍框抖耳 -> 7帧缩头归位）
bakeStrip('peeking_start.png', 8, buildPeekingClimbStartRig);
bakeStrip('typing_to_peeking.png', 6, (f, n) =>
  lerpRig(TYPING_ZERO, PEEKING_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('peeking_loop.png', 24, buildPeekingLoopRig);
bakeStrip('peeking_end.png', 7, buildPeekingDuckEndRig);

// 3. Typing -> Dancing 心流升档桥接 + Dancing 三段式
bakeStrip('typing_to_dancing.png', 6, (f, n) =>
  lerpRig(TYPING_ZERO, DANCING_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('peeking_to_dancing.png', 6, (f, n) =>
  lerpRig(PEEKING_ZERO, DANCING_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('dancing_start.png', 6, (f, n) =>
  lerpRig(IDLE_ZERO, DANCING_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('dancing_loop.png', 16, buildDancingLoopRig);
bakeStrip('dancing_end.png', 6, (f, n) =>
  lerpRig(DANCING_ZERO, IDLE_ZERO, easeInOutCubic(f / (n - 1)))
);

// 4. Cooldown Wink 缓冲三段式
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

// 5. Browsing 鼠标伴读三段式
bakeStrip('browsing_start.png', 6, (f, n) =>
  lerpRig(IDLE_ZERO, BROWSING_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('browsing_loop.png', 16, buildBrowsingLoopRig);
bakeStrip('browsing_end.png', 6, (f, n) =>
  lerpRig(BROWSING_ZERO, IDLE_ZERO, easeInOutCubic(f / (n - 1)))
);

// 6. Sleepy 久置打盹三段式
bakeStrip('sleepy_start.png', 6, (f, n) =>
  lerpRig(IDLE_ZERO, SLEEPY_ZERO, easeInOutCubic(f / (n - 1)))
);
bakeStrip('sleepy_loop.png', 16, buildSleepyLoopRig);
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
bakeStrip('happy_start.png', 6, (f, n) =>
  lerpRig(IDLE_ZERO, HAPPY_ZERO, easeOutCubic(f / (n - 1)))
);
bakeStrip('happy_loop.png', 16, buildHappyLoopRig);
bakeStrip('happy_end.png', 6, (f, n) =>
  lerpRig(HAPPY_ZERO, IDLE_ZERO, easeInOutCubic(f / (n - 1)))
);

if (process.argv.includes('--check')) {
  const previews = [
    ['climb_f1', buildPeekingClimbStartRig(1, 8), true],
    ['climb_f4_pop', buildPeekingClimbStartRig(4, 8), true],
    ['peek_read_L', buildPeekingLoopRig(6, 24), true],
    ['peek_tap_L', buildPeekingLoopRig(1, 24), true],
    ['peek_tap_R_smile', buildPeekingLoopRig(13, 24), true],
    ['peek_ear_blink', buildPeekingLoopRig(20, 24), true],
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
      // 模拟浅色 Claude / WorkBuddy 输入框上沿 (Y = 178..218)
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
      // 模拟深色 Codex / Cursor 输入框上沿 (Y = 178..218)
      fpD.draw([{ op: 'RRECT', x: 10, y: PEEK_RIM_Y, w: 160, h: 38, r: 10 }], {
        fill: [30, 41, 59, 1],
        stroke: [71, 85, 105, 0.95],
        lw: 1.4,
      });
    }
    renderRigFrame(fpD, rig);
    sheetCmds.push(...fpD.cmds);
  });
  const tmpJson = '/tmp/sena_v5_peek_check.json';
  const outPng = path.join(OUT_DIR, '_v5_peek_check.png');
  fs.writeFileSync(
    tmpJson,
    JSON.stringify({ width: FW * cols, height: FH * 2, supersample: 2, commands: sheetCmds })
  );
  execFileSync('/tmp/cg_baker', [tmpJson, outPng]);
  fs.unlinkSync(tmpJson);
}

console.log('ALL_V5_PEEKING_AND_THREE_STAGE_SPRITES_BAKED_OK');
