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

// @2x Retina 物理帧尺寸 360x440 (逻辑 180x220)，经 2x 超采样 (720x880) 烘焙抗锯齿
const FW = 360;
const FH = 440;
const S = 2.0;
const FRAMES = 16;

// 治愈系日系软萌色票（色トレス温润色线 + 奶油白 + 星夜蓝 + 蜜桃腮红）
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
  capeShade: [224, 214, 226, 0.55],
  capeMulShade: [214, 204, 218, 0.44],
  navyTop: [42, 50, 78, 1],
  navyBot: [26, 32, 52, 1],
  sailorStripe: [246, 242, 234, 1],
  bowGoldLight: [255, 240, 164, 1],
  bowGold: [246, 198, 88, 1],
  bowDark: [208, 118, 18, 1],
  skirtLight: [234, 224, 204, 1],
  skirtHem: [248, 244, 234, 1],

  // 星月软垫与云朵手枕配色
  cushionTop: [236, 232, 252, 1],
  cushionMid: [206, 198, 238, 1],
  cushionBot: [172, 164, 214, 1],
  cushionTrim: [248, 216, 142, 1],
  cloudPillowTop: [255, 254, 252, 1],
  cloudPillowBot: [234, 240, 252, 1],

  tailGold: [253, 226, 140, 1],
  tailGoldWarm: [248, 196, 98, 1],
  tailCyan: [106, 226, 246, 1],
  tailCyanTip: [226, 253, 255, 1],

  mouthBack: [212, 84, 108, 1],
  tongue: [254, 164, 182, 1],
  white: [255, 255, 255, 1],
};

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
// 1. 治愈系「星月绒毛坐垫」：统一全姿态视觉重心，彻底告别突兀浮空与生硬瞬切
// ============================================================================
function drawCozyStarCushion(p, cx, cy, pressY = 0) {
  p.draw([{ op: 'OVAL', cx, cy: cy + 13, rx: 56, ry: 10.5 }], {
    fill: [28, 34, 54, 0.13],
  });
  p.draw([{ op: 'OVAL', cx, cy: cy + 12.5, rx: 40, ry: 6.8 }], {
    fill: [28, 34, 54, 0.14],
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
  p.draw(
    [
      { op: 'M', x: cx - 32, y: cy - 1 },
      { op: 'Q', cx: cx - 26, cy: cy + 2, x: cx - 21, y: cy + 0.5 },
      { op: 'M', x: cx + 32, y: cy - 1 },
      { op: 'Q', cx: cx + 26, cy: cy + 2, x: cx + 21, y: cy + 0.5 },
    ],
    { stroke: [148, 138, 190, 0.55], lw: 0.9 }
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
}

// 1b. 打字伴写专用「蓬松云朵软手枕」
function drawCloudWristPillow(p, cx, cy, leftTap = false, rightTap = false) {
  const cloudOps = [
    { op: 'M', x: cx - 30, y: cy + 3 },
    { op: 'C', c1x: cx - 34, c1y: cy - 5, c2x: cx - 22, c2y: cy - 9.5, x: cx - 14, y: cy - 6.5 },
    { op: 'C', c1x: cx - 8, c1y: cy - 11.5, c2x: cx + 8, c2y: cy - 11.5, x: cx + 14, y: cy - 6.5 },
    { op: 'C', c1x: cx + 22, c1y: cy - 9.5, c2x: cx + 34, c2y: cy - 5, x: cx + 30, y: cy + 3 },
    { op: 'C', c1x: cx + 26, c1y: cy + 9.5, c2x: cx - 26, c2y: cy + 9.5, x: cx - 30, y: cy + 3 },
    { op: 'Z' },
  ];
  p.draw(cloudOps, {
    grad: {
      type: 'linear',
      x1: cx,
      y1: cy - 10,
      x2: cx,
      y2: cy + 9,
      stops: [
        { p: 0.0, c: C.cloudPillowTop },
        { p: 1.0, c: C.cloudPillowBot },
      ],
    },
    stroke: C.lineCushion,
    lw: 1.32,
  });

  if (leftTap) {
    p.draw([{ op: 'OVAL', cx: cx - 11, cy: cy - 1.2, rx: 6.5, ry: 2.4 }], {
      fill: [186, 214, 246, 0.55],
    });
  }
  if (rightTap) {
    p.draw([{ op: 'OVAL', cx: cx + 11, cy: cy - 1.2, rx: 6.5, ry: 2.4 }], {
      fill: [186, 214, 246, 0.55],
    });
  }
  p.draw([{ op: 'OVAL', cx: cx - 21, cy: cy + 2, rx: 2.6, ry: 1.3 }], {
    fill: [255, 168, 184, 0.42],
  });
  p.draw([{ op: 'OVAL', cx: cx + 21, cy: cy + 2, rx: 2.6, ry: 1.3 }], {
    fill: [255, 168, 184, 0.42],
  });
}

// ============================================================================
// 2. 蓬松毛笔晕染大狐尾（支持身侧慢摆 & 打盹环抱毛绒尖尾两种形态！）
// ============================================================================
function drawPlushFoxTail(p, ax, ay, phase, ampDeg = 4.5, frontHug = false) {
  if (frontHug) {
    // 打盹抱尾模式：从左侧身旁温柔弯向胸前右侧，带蓬松毛簇分叉与尖尖冰蓝尾尖！
    const breathe = Math.sin(phase) * 0.9;
    const txTip = ax + 34;
    const tyTip = ay - 26 + breathe;
    const hugOps = [
      { op: 'M', x: ax - 24, y: ay - 2 },
      // 外侧下弧（蓬松大肚弧线 + 两处绒毛微簇）
      { op: 'C', c1x: ax - 36, c1y: ay + 6, c2x: ax - 18, c2y: ay + 14 + breathe, x: ax + 2, y: ay + 10 + breathe },
      { op: 'Q', cx: ax + 15, cy: ay + 8 + breathe, x: ax + 20, y: ay + 2 + breathe },
      { op: 'L', x: ax + 17, y: ay + 4.5 + breathe },
      { op: 'C', c1x: ax + 27, c1y: ay - 2 + breathe, c2x: ax + 33, c2y: ay - 14 + breathe, x: txTip, y: tyTip },
      // 上侧毛尖回折弧线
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
    // 暖金中段毛笔波浪晕染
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

    // 冰蓝毛尖波浪晕染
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

    // 底部柔和体积阴影
    p.draw(
      [
        { op: 'M', x: ax - 28, y: ay + 1 },
        { op: 'C', c1x: ax - 14, c1y: ay + 14 + breathe, c2x: ax + 16, c2y: ay + 10 + breathe, x: txTip, y: tyTip + 2 },
        { op: 'L', x: txTip, y: ay + 18 },
        { op: 'L', x: ax - 28, y: ay + 18 },
        { op: 'Z' },
      ],
      { blend: 'multiply', fill: [202, 188, 210, 0.46] }
    );
    p.restore();

    p.draw(hugOps, { stroke: C.lineOuter, lw: 1.48 });
    return;
  }

  const rootDeg = Math.sin(phase - 0.4) * ampDeg;
  const midShift = Math.sin(phase - 1.2) * (ampDeg * 0.38);
  const tipShift = Math.sin(phase - 1.9) * (ampDeg * 0.62);

  p.save();
  p.translateRotate(ax, ay, rootDeg);

  const tailOps = [
    { op: 'M', x: ax + 4, y: ay - 2 },
    {
      op: 'C',
      c1x: ax - 22,
      c1y: ay + 8,
      c2x: ax - 54 + midShift,
      c2y: ay - 10,
      x: ax - 47 + midShift,
      y: ay - 46,
    },
    {
      op: 'C',
      c1x: ax - 44 + tipShift,
      c1y: ay - 64,
      c2x: ax - 35 + tipShift,
      c2y: ay - 75,
      x: ax - 29 + tipShift,
      y: ay - 80,
    },
    {
      op: 'C',
      c1x: ax - 21 + tipShift * 0.7,
      c1y: ay - 72,
      c2x: ax - 18 + midShift * 0.5,
      c2y: ay - 58,
      x: ax - 19 + midShift * 0.4,
      y: ay - 49,
    },
    {
      op: 'C',
      c1x: ax - 13,
      c1y: ay - 36,
      c2x: ax - 6,
      c2y: ay - 14,
      x: ax + 4,
      y: ay - 4,
    },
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
  const goldWave = [
    { op: 'M', x: ax - 62, y: ay - 90 },
    { op: 'L', x: ax - 2, y: ay - 90 },
    { op: 'L', x: ax - 8, y: ay - 32 },
    { op: 'Q', cx: ax - 18 + midShift * 0.3, cy: ay - 42, x: ax - 25 + midShift * 0.4, y: ay - 30 },
    { op: 'Q', cx: ax - 33 + midShift * 0.5, cy: ay - 42, x: ax - 41 + midShift * 0.7, y: ay - 31 },
    { op: 'Q', cx: ax - 48 + midShift * 0.8, cy: ay - 42, x: ax - 58 + midShift, y: ay - 32 },
    { op: 'Z' },
  ];
  p.draw(goldWave, {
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
  });

  const cyanWave = [
    { op: 'M', x: ax - 62, y: ay - 92 },
    { op: 'L', x: ax - 6, y: ay - 92 },
    { op: 'L', x: ax - 14 + midShift * 0.4, y: ay - 50 },
    { op: 'Q', cx: ax - 23 + midShift * 0.5, cy: ay - 60, x: ax - 30 + midShift * 0.6, y: ay - 49 },
    { op: 'Q', cx: ax - 38 + midShift * 0.7, cy: ay - 60, x: ax - 58 + midShift, y: ay - 50 },
    { op: 'Z' },
  ];
  p.draw(cyanWave, {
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
  });

  p.draw(
    [
      { op: 'M', x: ax + 4, y: ay - 1 },
      { op: 'C', c1x: ax - 22, c1y: ay + 9, c2x: ax - 50 + midShift, c2y: ay - 8, x: ax - 46 + midShift, y: ay - 40 },
      { op: 'C', c1x: ax - 35 + midShift * 0.6, c1y: ay - 14, c2x: ax - 16, c2y: ay - 3, x: ax + 4, y: ay - 5 },
      { op: 'Z' },
    ],
    { blend: 'multiply', fill: [200, 186, 206, 0.48] }
  );
  p.restore();

  p.draw(tailOps, { stroke: C.lineOuter, lw: 1.52 });
  p.restore();
}

// ============================================================================
// 3. 2.0 头身软萌坐垫下半身（百褶裙 + 粉润内股双膝 + 两侧微露白袜与玛丽珍小皮鞋）
// ============================================================================
function drawCozySeatedLowerBody(p, cx, sy) {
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
    p.draw([{ op: 'OVAL', cx: cx + sDir * 16.8, cy: syShoe - 0.2, rx: 2.5, ry: 1.5, rot: -sDir * 0.25 }], {
      fill: C.white,
    });
    p.draw([{ op: 'OVAL', cx: cx + sDir * 18.2, cy: syShoe - 1.3, rx: 0.85, ry: 0.85 }], {
      fill: C.bowGoldLight,
    });
    p.draw([{ op: 'OVAL', cx: sxShoe + sDir * 2.5, cy: syShoe + 1.8, rx: 1.35, ry: 0.65, rot: sDir * 0.25 }], {
      fill: [255, 255, 255, 0.82],
    });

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
    p.draw([{ op: 'RRECT', x: txTop - 10, y: sy - 2, w: 20, h: 6.2, r: 0 }], {
      blend: 'multiply',
      fill: C.skinMulShade,
    });
    p.draw([{ op: 'OVAL', cx: txKnee - sDir * 0.3, cy: kneeY + 0.9, rx: 3.6, ry: 2.2 }], {
      fill: [255, 128, 146, 0.36],
    });
    p.draw([{ op: 'OVAL', cx: txKnee - 1.3, cy: kneeY + 0.2, rx: 1.2, ry: 0.75 }], {
      blend: 'screen',
      fill: [255, 255, 255, 0.72],
    });
    p.restore();
    p.draw(thighOps, { stroke: C.lineSkin, lw: 1.26 });
  }

  const topY = sy - 12.5;
  const h = 18.5;
  const topW = 44;
  const botW = 54;
  const tl = cx - topW * 0.5;
  const tr = cx + topW * 0.5;
  const bl = cx - botW * 0.5;
  const br = cx + botW * 0.5;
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
    p.draw(
      [
        { op: 'M', x: topPts[i].x, y: topPts[i].y },
        { op: 'L', x: botPts[i].x, y: botPts[i].y },
      ],
      { stroke: C.lineCloth, lw: 0.98 }
    );
  }
  p.restore();
  p.draw(skirtOps, { stroke: C.lineOuter, lw: 1.35 });
}

// ============================================================================
// 4. 独立分层学院水手宽袖绘制器（带平行贴合袖口的深海蓝滚边+白嵌线，手臂轮廓一目了然！）
// ============================================================================
function drawSailorSleeve(p, sleeveOps, cuffA, cuffB, capeGrad) {
  // 袖底柔和投影，把手臂从白色衣身清晰剥离出来！
  p.save();
  p.draw(sleeveOps, {
    grad: capeGrad,
    glow: { c: [64, 54, 88, 0.18], r: 2.2, dx: 0, dy: 1.0 },
  });
  p.clip(sleeveOps);
  // 顺着袖口方向绘制平行水手深蓝宽边与奶油白细条纹
  const dx = cuffB.x - cuffA.x;
  const dy = cuffB.y - cuffA.y;
  const len = Math.hypot(dx, dy) || 1;
  // 取指向袖子内部的单位法向量（测试中点偏移，这里统一由调用方按右手法则传参：cuffA -> cuffB 左手侧为袖内）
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

// ============================================================================
// 5. 软萌少女小手系统（搭膝、托腮/捧脸、轻拍云朵枕、双手捧星）
// ============================================================================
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
    p.draw([{ op: 'OVAL', cx: hx + 0.4, cy: hy + 3.5, rx: 2.6, ry: 1.4 }], {
      fill: [255, 128, 146, 0.38],
    });
    p.draw(
      [
        { op: 'M', x: hx - 0.1, y: hy + 2.4 },
        { op: 'L', x: hx - 0.1, y: hy + 4.8 },
        { op: 'M', x: hx + 1.9, y: hy + 2.2 },
        { op: 'L', x: hx + 2.1, y: hy + 4.3 },
      ],
      { stroke: [164, 96, 108, 0.58], lw: 0.6 }
    );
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
    p.draw([{ op: 'OVAL', cx: hx + 0.3, cy: hy - 2.8, rx: 2.6, ry: 1.4 }], {
      fill: [255, 128, 146, 0.38],
    });
    p.draw(
      [
        { op: 'M', x: hx - 0.5, y: hy - 4.4 },
        { op: 'L', x: hx - 0.5, y: hy - 2.2 },
        { op: 'M', x: hx + 1.5, y: hy - 4.2 },
        { op: 'L', x: hx + 1.4, y: hy - 2.1 },
      ],
      { stroke: [164, 96, 108, 0.55], lw: 0.58 }
    );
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
    p.draw([{ op: 'OVAL', cx: hx + 0.4, cy: hy + 2.6, rx: 3.0, ry: 1.4 }], {
      fill: [255, 128, 146, 0.4],
    });
    p.draw(
      [
        { op: 'M', x: hx - 0.8, y: hy + 1.8 },
        { op: 'L', x: hx - 0.8, y: hy + 3.7 },
        { op: 'M', x: hx + 1.9, y: hy + 1.8 },
        { op: 'L', x: hx + 2.0, y: hy + 3.6 },
      ],
      { stroke: [164, 96, 108, 0.58], lw: 0.6 }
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
    p.draw([{ op: 'OVAL', cx: hx + 0.4, cy: hy - 1.8, rx: 2.4, ry: 1.3 }], {
      fill: [255, 128, 146, 0.36],
    });
  }
  p.restore();
}

// ============================================================================
// 6. 水手领与双层琥珀金蝴蝶结
// ============================================================================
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

// ============================================================================
// 7. 黄金 2.0 头身超软萌白狐少女头部
// ============================================================================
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
  p.draw([{ op: 'OVAL', cx, cy: cy + 28, rx: 5.4, ry: 3.2 }], {
    fill: C.skinNeckShade,
  });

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
  p.draw(
    [
      { op: 'M', x: cx - 30, y: cy + 5.8 },
      { op: 'Q', cx: cx - 16, cy: cy + 5.2, x: cx - 6.5, y: cy + 4.4 },
      { op: 'Q', cx, cy: cy + 9.6, x: cx + 6.5, y: cy + 4.4 },
      { op: 'Q', cx: cx + 16, cy: cy + 5.2, x: cx + 30, y: cy + 5.8 },
    ],
    { stroke: C.skinSSS, lw: 1.3 }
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
    p.draw([{ op: 'RRECT', x: ex - 8, y: ey - 8, w: 16, h: 5.2, r: 0 }], {
      blend: 'multiply',
      fill: C.scleraShade,
    });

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
        { op: 'M', x: ix - 7.5, y: iy - 7.5 },
        { op: 'L', x: ix + 7.5, y: iy - 7.5 },
        { op: 'L', x: ix + 7.5, y: iy - 0.5 },
        { op: 'Q', cx: ix, cy: iy + 1.4, x: ix - 7.5, y: iy - 0.5 },
        { op: 'Z' },
      ],
      { blend: 'multiply', fill: [42, 32, 68, 0.7] }
    );
    p.draw(
      [
        { op: 'M', x: ix - 5.0, y: iy + 2.4 },
        { op: 'Q', cx: ix, cy: iy + 7.4, x: ix + 5.0, y: iy + 2.4 },
        { op: 'Q', cx: ix, cy: iy + 4.8, x: ix - 5.0, y: iy + 2.4 },
        { op: 'Z' },
      ],
      { blend: 'plusLighter', fill: [116, 234, 255, 0.86] }
    );
    p.draw([{ op: 'OVAL', cx: ix, cy: iy + 0.2, rx: 2.35, ry: 3.05 }], {
      fill: C.pupil,
    });
    p.draw([{ op: 'OVAL', cx: ix, cy: iy + 0.9, rx: 1.2, ry: 1.25 }], {
      blend: 'screen',
      fill: [208, 114, 188, 0.42],
    });
    p.restore();
    p.draw(irisOps, { stroke: [36, 26, 52, 0.86], lw: 0.9 });
    p.restore();

    p.draw([{ op: 'OVAL', cx: ix - 2.2, cy: iy - 2.6, rx: 2.35, ry: 1.85, rot: -0.25 }], {
      fill: C.white,
    });
    p.draw([{ op: 'OVAL', cx: ix + 2.3, cy: iy + 2.7, rx: 1.2, ry: 1.2 }], {
      fill: C.white,
    });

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

    const lashOps = [
      { op: 'M', x: ex - dir * 6.3, y: ey - 0.7 },
      { op: 'C', c1x: ex - dir * 3.8, c1y: ey - 8.0, c2x: ex + dir * 3.0, c2y: ey - 8.4, x: ex + dir * 6.7, y: ey - 1.0 },
      { op: 'L', x: ex + dir * 8.1, y: ey - 2.2 },
      { op: 'Q', cx: ex + dir * 7.0, cy: ey + 0.3, x: ex + dir * 6.0, y: ey + 0.5 },
      { op: 'C', c1x: ex + dir * 2.6, c1y: ey - 5.5, c2x: ex - dir * 3.5, c2y: ey - 5.5, x: ex - dir * 6.3, y: ey - 0.7 },
      { op: 'Z' },
    ];
    p.draw(lashOps, { fill: C.lashDark });
    p.draw([{ op: 'OVAL', cx: ex + dir * 6.0, cy: ey - 1.3, rx: 1.8, ry: 1.1 }], {
      fill: [168, 74, 92, 0.52],
    });
  };

  const lx = cx - 13.8;
  const rx = cx + 13.8;
  const ey = cy + 12.0;

  if (eyeMode === 'happy_arc') {
    for (const [ex, dir] of [
      [lx, -1],
      [rx, 1],
    ]) {
      p.draw(
        [
          { op: 'M', x: ex - 6.0, y: ey + 2.0 },
          { op: 'C', c1x: ex - 3.2, c1y: ey - 4.5, c2x: ex + 3.2, c2y: ey - 4.5, x: ex + 6.0, y: ey + 2.0 },
        ],
        { stroke: C.lashDark, lw: 2.2 }
      );
      p.draw([{ op: 'OVAL', cx: ex + dir * 5.2, cy: ey + 0.8, rx: 1.5, ry: 0.95 }], {
        fill: [178, 78, 96, 0.45],
      });
    }
  } else if (eyeMode === 'sleep' || eyeMode === 'blink_closed') {
    for (const [ex, dir] of [
      [lx, -1],
      [rx, 1],
    ]) {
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
    for (const [ex, isR] of [
      [lx, false],
      [rx, true],
    ]) {
      p.save();
      p.clip([{ op: 'RRECT', x: ex - 8.5, y: ey - 0.5, w: 17, h: 9.5, r: 0 }]);
      drawBigJewelEye(ex, ey, isR, false);
      p.restore();
      p.draw(
        [
          { op: 'M', x: ex - 6.6, y: ey - 0.2 },
          { op: 'Q', cx: ex, cy: ey + 0.8, x: ex + 6.6, y: ey - 0.2 },
        ],
        { stroke: C.lashDark, lw: 2.1 }
      );
    }
  } else {
    const spk = eyeMode === 'sparkle';
    drawBigJewelEye(lx, ey, false, spk);
    drawBigJewelEye(rx, ey, true, spk);
  }

  p.draw([{ op: 'OVAL', cx: cx - 0.2, cy: cy + 16.0, rx: 0.68, ry: 0.52 }], {
    fill: C.lineSkin,
  });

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
    p.draw([{ op: 'OVAL', cx, cy: my + mh * 0.72, rx: mw * 0.78, ry: mh * 0.48 }], {
      fill: C.tongue,
    });
    p.restore();
    p.draw(mOps, { stroke: C.lineSkin, lw: 1.25 });
  } else if (mouthMode === 'small_o') {
    p.draw([{ op: 'OVAL', cx, cy: cy + 21.0, rx: 2.0, ry: 2.4 }], {
      fill: C.tongue,
      stroke: C.lineSkin,
      lw: 1.22,
    });
  } else if (mouthMode === 'sleep_dot') {
    p.draw([{ op: 'OVAL', cx, cy: cy + 21.0, rx: 1.5, ry: 1.1 }], {
      fill: C.tongue,
      stroke: C.lineSkin,
      lw: 1.1,
    });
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
          cp.draw(
            [
              { op: 'M', x: cx - 26, y: cy - 12.8 },
              { op: 'Q', cx, cy: cy - 19.0, x: cx + 26, y: cy - 12.8 },
            ],
            { blend: 'screen', stroke: [255, 240, 198, 0.62], lw: 4.8 }
          );
          cp.draw(
            [
              { op: 'M', x: cx - 23, y: cy - 13.2 },
              { op: 'Q', cx: cx - 13, cy: cy - 16.8, x: cx - 5, y: cy - 16.0 },
              { op: 'M', x: cx + 2, y: cy - 16.0 },
              { op: 'Q', cx: cx + 13, cy: cy - 16.8, x: cx + 22, y: cy - 13.2 },
            ],
            { stroke: [255, 255, 255, 0.94], lw: 1.9 }
          );
          cp.draw(
            [
              { op: 'M', x: cx - 1.5, y: cy - 32 },
              { op: 'Q', cx: cx - 9.5, cy: cy - 19, x: cx - 12, y: cy - 2 },
              { op: 'M', x: cx - 1.5, y: cy - 32 },
              { op: 'Q', cx: cx + 10, cy: cy - 19, x: cx + 12.5, y: cy - 2 },
            ],
            { stroke: C.lineHairFine, lw: 0.75 }
          );
        },
      },
    ],
    C.lineHair,
    2.8
  );

  for (const [earObj, deg, dir] of [
    [earL, earLDeg, -1],
    [earR, earRDeg, 1],
  ]) {
    const piv = earObj.piv;
    const pBaseOut = rotPt(cx + dir * 28.0, cy - 17.5, piv.x, piv.y, deg);
    const pTip = rotPt(cx + dir * 28.2, cy - 52.5, piv.x, piv.y, deg);
    const pBaseIn = rotPt(cx + dir * 10.5, cy - 28.0, piv.x, piv.y, deg);
    const inOps = [
      { op: 'M', x: pBaseOut.x, y: pBaseOut.y },
      { op: 'Q', cx: (pBaseOut.x + pTip.x) * 0.5 + dir * 1.6, cy: (pBaseOut.y + pTip.y) * 0.5, x: pTip.x, y: pTip.y },
      { op: 'Q', cx: (pTip.x + pBaseIn.x) * 0.5 - dir * 1.6, cy: (pTip.y + pBaseIn.y) * 0.5, x: pBaseIn.x, y: pBaseIn.y },
      { op: 'Z' },
    ];
    p.draw(inOps, {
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
    });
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
// 8. 统一同重心 7 态伴读动画绘制器（全部锚定在 cx=94, cushionY=186 的星月软垫上）
// ============================================================================
function paintUnifiedCompanionPose(p, f, mode = 'idle') {
  const phase = (f / FRAMES) * Math.PI * 2;
  const cx = 94;
  const cushY = 186;

  const breatheY =
    mode === 'happy'
      ? Math.sin(phase) * -2.0
      : mode === 'sleepy'
        ? Math.sin(phase) * 1.2
        : Math.sin(phase) * -1.25;

  drawCozyStarCushion(p, cx, cushY, Math.max(0, breatheY * 0.6));

  if (mode !== 'sleepy') {
    const tailAmp =
      mode === 'happy' ? 8.0 : mode === 'copied' ? 6.2 : mode === 'typing' ? 4.8 : 3.6;
    drawPlushFoxTail(p, 71, 173 + breatheY * 0.35, phase, tailAmp, false);
  }

  drawCozySeatedLowerBody(p, cx, 169 + breatheY * 0.35);

  const capeGrad = {
    type: 'linear',
    x1: cx - 22,
    y1: 122 + breatheY,
    x2: cx + 22,
    y2: 162 + breatheY,
    stops: [
      { p: 0.0, c: C.capeLight },
      { p: 0.72, c: C.capeMid },
      { p: 1.0, c: [238, 231, 215, 1] },
    ],
  };

  const capeBody = [
    { op: 'M', x: cx - 20, y: 121 + breatheY },
    { op: 'L', x: cx + 20, y: 121 + breatheY },
    { op: 'Q', cx: cx + 24.5, cy: 142 + breatheY, x: cx + 22.5, y: 158 + breatheY * 0.5 },
    { op: 'Q', cx, cy: 163 + breatheY * 0.5, x: cx - 22.5, y: 158 + breatheY * 0.5 },
    { op: 'Z' },
  ];

  // 先画水手服小披肩底衣与下摆深蓝滚边
  const drawCapeTorso = () => {
    p.draw(capeBody, { grad: capeGrad });
    p.save();
    p.clip(capeBody);
    p.draw(
      [
        { op: 'M', x: cx - 24, y: 156.2 + breatheY * 0.5 },
        { op: 'Q', cx, cy: 161.2 + breatheY * 0.5, x: cx + 24, y: 156.2 + breatheY * 0.5 },
      ],
      { stroke: C.navyTop, lw: 1.8 }
    );
    p.restore();
    p.draw(capeBody, { stroke: C.lineOuter, lw: 1.42 });
  };

  if (mode === 'idle') {
    // 1. 平静陪伴：水手宽袖自然向内拢在膝前，露出粉嫩搭膝双手
    drawCapeTorso();
    drawSailorCollarAndBow(p, cx, 121.5 + breatheY, Math.sin(phase) * 0.5);

    drawKawaiiHand(p, cx - 5.2, 164.8 + breatheY * 0.5, { pose: 'lap', side: 1, rotDeg: -20, scale: 0.94 });
    drawKawaiiHand(p, cx + 5.2, 164.8 + breatheY * 0.5, { pose: 'lap', side: -1, rotDeg: 20, scale: 0.94 });

    const cLA = { x: cx - 14.5, y: 161.2 + breatheY * 0.5 };
    const cLB = { x: cx - 3.2, y: 157.5 + breatheY * 0.5 };
    drawSailorSleeve(
      p,
      [
        { op: 'M', x: cx - 20, y: 123 + breatheY },
        { op: 'C', c1x: cx - 30, c1y: 135 + breatheY, c2x: cx - 26, c2y: 150 + breatheY, x: cLA.x, y: cLA.y },
        { op: 'L', x: cLB.x, y: cLB.y },
        { op: 'C', c1x: cx - 9, c1y: 146 + breatheY, c2x: cx - 11, c2y: 134 + breatheY, x: cx - 13, y: 126 + breatheY },
        { op: 'Z' },
      ],
      cLB,
      cLA,
      capeGrad
    );

    const cRA = { x: cx + 14.5, y: 161.2 + breatheY * 0.5 };
    const cRB = { x: cx + 3.2, y: 157.5 + breatheY * 0.5 };
    drawSailorSleeve(
      p,
      [
        { op: 'M', x: cx + 20, y: 123 + breatheY },
        { op: 'C', c1x: cx + 30, c1y: 135 + breatheY, c2x: cx + 26, c2y: 150 + breatheY, x: cRA.x, y: cRA.y },
        { op: 'L', x: cRB.x, y: cRB.y },
        { op: 'C', c1x: cx + 9, c1y: 146 + breatheY, c2x: cx + 11, c2y: 134 + breatheY, x: cx + 13, y: 126 + breatheY },
        { op: 'Z' },
      ],
      cRA,
      cRB,
      capeGrad
    );

    const eyeMode =
      f === 12 || f === 15 ? 'blink_half' : f === 13 || f === 14 ? 'blink_closed' : 'normal';
    drawKawaiiSenaHead(p, cx, 91 + breatheY, {
      tiltDeg: Math.sin(phase - 0.4) * 1.1,
      eyeMode,
      mouthMode: 'cat',
      earLDeg: f === 6 || f === 7 ? -4.2 : Math.sin(phase) * -1.4,
      earRDeg: Math.sin(phase) * 1.4,
      hairLagX: Math.sin(phase - 0.7) * 0.65,
    });
  } else if (mode === 'browsing') {
    // 2. 鼠标阅读浏览：左手搭膝，右手屈肘抬起托住软糯脸颊，歪头陪看屏幕！
    drawCapeTorso();
    drawSailorCollarAndBow(p, cx, 121.5 + breatheY, -0.8);

    drawKawaiiHand(p, cx - 5.5, 164.8 + breatheY * 0.5, { pose: 'lap', side: 1, rotDeg: -18, scale: 0.94 });
    const cLA = { x: cx - 14.5, y: 161.2 + breatheY * 0.5 };
    const cLB = { x: cx - 3.2, y: 157.5 + breatheY * 0.5 };
    drawSailorSleeve(
      p,
      [
        { op: 'M', x: cx - 20, y: 123 + breatheY },
        { op: 'C', c1x: cx - 30, c1y: 135 + breatheY, c2x: cx - 26, c2y: 150 + breatheY, x: cLA.x, y: cLA.y },
        { op: 'L', x: cLB.x, y: cLB.y },
        { op: 'C', c1x: cx - 9, c1y: 146 + breatheY, c2x: cx - 11, c2y: 134 + breatheY, x: cx - 13, y: 126 + breatheY },
        { op: 'Z' },
      ],
      cLB,
      cLA,
      capeGrad
    );

    const eyeScanX = Math.sin(phase) * 1.5;
    const eyeMode = f === 13 ? 'blink_closed' : f === 12 || f === 14 ? 'blink_half' : 'normal';
    drawKawaiiSenaHead(p, cx + 1.5, 91.5 + breatheY, {
      tiltDeg: 4.8 + Math.sin(phase) * 0.8,
      eyeMode,
      mouthMode: 'cat',
      earLDeg: -3,
      earRDeg: 7.5 + Math.sin(phase * 2) * 2.2,
      lookX: eyeScanX,
      lookY: 1.2,
    });

    // 先画托在右腮下的小手，再画衔接手腕的屈肘水手袖（肩膀 -> 肘部微曲 -> 脸颊下方袖口！）
    drawKawaiiHand(p, cx + 17.5, 118.2 + breatheY, {
      pose: 'cheek',
      side: 1,
      rotDeg: -12,
      scale: 0.96,
    });
    const cChinA = { x: cx + 12.2, y: 122.8 + breatheY };
    const cChinB = { x: cx + 23.0, y: 124.2 + breatheY };
    drawSailorSleeve(
      p,
      [
        { op: 'M', x: cx + 19.5, y: 125 + breatheY },
        { op: 'C', c1x: cx + 31, c1y: 134 + breatheY, c2x: cx + 31.5, c2y: 148 + breatheY, x: cx + 21.5, y: 148.5 + breatheY },
        { op: 'C', c1x: cx + 14.5, c1y: 148.5 + breatheY, c2x: cx + 11.8, c2y: 136 + breatheY, x: cChinA.x, y: cChinA.y },
        { op: 'L', x: cChinB.x, y: cChinB.y },
        { op: 'Z' },
      ],
      cChinB,
      cChinA,
      capeGrad
    );
  } else if (mode === 'typing') {
    // 3. 键盘输入伴写：前方放置软糯云朵手枕，水手宽袖与粉嫩小手温柔交替轻拍
    drawCapeTorso();
    const leftTap = f < 8;
    const rightTap = !leftTap;
    const smoothTap = Math.sin(phase);
    const lDy = smoothTap * 1.8;
    const rDy = -smoothTap * 1.8;

    drawSailorCollarAndBow(p, cx, 122.0 + breatheY, smoothTap * -0.6);

    const cLA = { x: cx - 16.5, y: 162.5 + lDy };
    const cLB = { x: cx - 5.2, y: 159.5 + lDy };
    drawSailorSleeve(
      p,
      [
        { op: 'M', x: cx - 20, y: 123.5 + breatheY },
        { op: 'C', c1x: cx - 30, c1y: 136 + breatheY, c2x: cx - 27, c2y: 151 + lDy, x: cLA.x, y: cLA.y },
        { op: 'L', x: cLB.x, y: cLB.y },
        { op: 'C', c1x: cx - 9.5, c1y: 147 + lDy, c2x: cx - 11, c2y: 135 + breatheY, x: cx - 13, y: 127 + breatheY },
        { op: 'Z' },
      ],
      cLB,
      cLA,
      capeGrad
    );

    const cRA = { x: cx + 16.5, y: 162.5 + rDy };
    const cRB = { x: cx + 5.2, y: 159.5 + rDy };
    drawSailorSleeve(
      p,
      [
        { op: 'M', x: cx + 20, y: 123.5 + breatheY },
        { op: 'C', c1x: cx + 30, c1y: 136 + breatheY, c2x: cx + 27, c2y: 151 + rDy, x: cRA.x, y: cRA.y },
        { op: 'L', x: cRB.x, y: cRB.y },
        { op: 'C', c1x: cx + 9.5, c1y: 147 + rDy, c2x: cx + 11, c2y: 135 + breatheY, x: cx + 13, y: 127 + breatheY },
        { op: 'Z' },
      ],
      cRA,
      cRB,
      capeGrad
    );

    drawCloudWristPillow(p, cx, 174.5, leftTap, rightTap);
    drawKawaiiHand(p, cx - 10.5, 167.5 + lDy, { pose: 'paw_tap', side: 1, rotDeg: -8, scale: 0.96 });
    drawKawaiiHand(p, cx + 10.5, 167.5 + rDy, { pose: 'paw_tap', side: -1, rotDeg: 8, scale: 0.96 });

    const eyeMode = f === 14 ? 'blink_closed' : f === 13 || f === 15 ? 'blink_half' : 'normal';
    drawKawaiiSenaHead(p, cx, 92.0 + breatheY * 0.8, {
      tiltDeg: smoothTap * -1.3,
      eyeMode,
      mouthMode: 'cat',
      earLDeg: smoothTap * -2.8,
      earRDeg: smoothTap * -2.8,
      lookY: 1.8,
    });
  } else if (mode === 'copied' || mode === 'thinking') {
    // 4 & 5. 复制捕获灵感 (copied) / AI 思考优化中 (thinking)：双袖清晰屈肘向胸前合拢，温柔捧住发光灵感星！
    const isThink = mode === 'thinking';
    drawCapeTorso();
    drawSailorCollarAndBow(p, cx, 121.5 + breatheY, 0);

    const cCupLA = { x: cx - 9.2, y: 151.5 + breatheY };
    const cCupLB = { x: cx - 5.5, y: 141.5 + breatheY };
    drawSailorSleeve(
      p,
      [
        { op: 'M', x: cx - 20, y: 123.5 + breatheY },
        { op: 'C', c1x: cx - 31, c1y: 135 + breatheY, c2x: cx - 26, c2y: 153 + breatheY, x: cCupLA.x, y: cCupLA.y },
        { op: 'L', x: cCupLB.x, y: cCupLB.y },
        { op: 'C', c1x: cx - 13, c1y: 141 + breatheY, c2x: cx - 14, c2y: 132 + breatheY, x: cx - 13, y: 126 + breatheY },
        { op: 'Z' },
      ],
      cCupLB,
      cCupLA,
      capeGrad
    );

    const cCupRA = { x: cx + 9.2, y: 151.5 + breatheY };
    const cCupRB = { x: cx + 5.5, y: 141.5 + breatheY };
    drawSailorSleeve(
      p,
      [
        { op: 'M', x: cx + 20, y: 123.5 + breatheY },
        { op: 'C', c1x: cx + 31, c1y: 135 + breatheY, c2x: cx + 26, c2y: 153 + breatheY, x: cCupRA.x, y: cCupRA.y },
        { op: 'L', x: cCupRB.x, y: cCupRB.y },
        { op: 'C', c1x: cx + 13, c1y: 141 + breatheY, c2x: cx + 14, c2y: 132 + breatheY, x: cx + 13, y: 126 + breatheY },
        { op: 'Z' },
      ],
      cCupRA,
      cCupRB,
      capeGrad
    );

    drawKawaiiHand(p, cx - 6.2, 145.5 + breatheY, { pose: 'cup_star', side: 1, rotDeg: 22, scale: 0.94 });
    drawKawaiiHand(p, cx + 6.2, 145.5 + breatheY, { pose: 'cup_star', side: -1, rotDeg: -22, scale: 0.94 });

    const starRgb = isThink ? [96, 212, 255, 1] : [250, 204, 72, 1];
    drawFourStarGem(
      p,
      cx,
      138.8 + breatheY + Math.sin(phase * 2) * -1.4,
      isThink ? 0.94 + Math.sin(phase * 2) * 0.08 : 0.92,
      starRgb,
      isThink ? (f / FRAMES) * 180 : Math.sin(phase) * 10
    );

    if (isThink) {
      p.draw([{ op: 'OVAL', cx, cy: 138.8 + breatheY, rx: 13.8, ry: 4.3, rot: -0.18 }], {
        stroke: [125, 228, 255, 0.78],
        lw: 1.05,
        dash: [4, 3],
      });
    }

    drawKawaiiSenaHead(p, cx, 90.5 + breatheY, {
      tiltDeg: isThink ? Math.sin(phase) * 1.8 : -2.0,
      eyeMode: isThink ? 'sleep' : 'sparkle',
      mouthMode: isThink ? 'cat' : 'small_o',
      earLDeg: isThink ? Math.sin(phase) * -2.8 : -8 + Math.sin(phase * 2) * 2,
      earRDeg: isThink ? Math.sin(phase) * 2.8 : 8 - Math.sin(phase * 2) * 2,
      extraBlush: !isThink,
    });
  } else if (mode === 'happy') {
    // 6. 喜悦完成 / 摸头互动：双臂屈肘抬起，两只小手软萌捧住红扑扑脸颊，月牙笑眼弯弯！
    drawCapeTorso();
    drawSailorCollarAndBow(p, cx, 121.5 + breatheY, Math.sin(phase) * 0.9);

    const happyTilt = Math.sin(phase) * 2.8;
    drawKawaiiSenaHead(p, cx, 90.5 + breatheY, {
      tiltDeg: happyTilt,
      eyeMode: 'happy_arc',
      mouthMode: 'smile_open',
      earLDeg: -9.5 + Math.sin(phase * 2) * 3.0,
      earRDeg: 9.5 - Math.sin(phase * 2) * 3.0,
      extraBlush: true,
    });

    // 捧在双颊下方的小手 + 清晰衔接双肘的水手宽袖！
    drawKawaiiHand(p, cx - 17.5, 117.8 + breatheY, { pose: 'cheek', side: -1, rotDeg: 13, scale: 0.95 });
    drawKawaiiHand(p, cx + 17.5, 117.8 + breatheY, { pose: 'cheek', side: 1, rotDeg: -13, scale: 0.95 });

    const cHLA = { x: cx - 12.2, y: 122.6 + breatheY };
    const cHLB = { x: cx - 23.0, y: 124.0 + breatheY };
    drawSailorSleeve(
      p,
      [
        { op: 'M', x: cx - 19.5, y: 125 + breatheY },
        { op: 'C', c1x: cx - 31.5, c1y: 133.5 + breatheY, c2x: cx - 31.5, c2y: 147.5 + breatheY, x: cx - 21.2, y: 148 + breatheY },
        { op: 'C', c1x: cx - 14.5, c1y: 148 + breatheY, c2x: cx - 11.8, c2y: 136 + breatheY, x: cHLA.x, y: cHLA.y },
        { op: 'L', x: cHLB.x, y: cHLB.y },
        { op: 'Z' },
      ],
      cHLA,
      cHLB,
      capeGrad
    );

    const cHRA = { x: cx + 12.2, y: 122.6 + breatheY };
    const cHRB = { x: cx + 23.0, y: 124.0 + breatheY };
    drawSailorSleeve(
      p,
      [
        { op: 'M', x: cx + 19.5, y: 125 + breatheY },
        { op: 'C', c1x: cx + 31.5, c1y: 133.5 + breatheY, c2x: cx + 31.5, c2y: 147.5 + breatheY, x: cx + 21.2, y: 148 + breatheY },
        { op: 'C', c1x: cx + 14.5, c1y: 148 + breatheY, c2x: cx + 11.8, c2y: 136 + breatheY, x: cHRA.x, y: cHRA.y },
        { op: 'L', x: cHRB.x, y: cHRB.y },
        { op: 'Z' },
      ],
      cHRB,
      cHRA,
      capeGrad
    );

    // 右上方温柔飘起的小爱心
    const hp = (f % 16) / 16;
    const hx = cx + 38 + Math.sin(hp * Math.PI * 2) * 2.2;
    const hy = 56 - hp * 11;
    const hs = 0.95 * (1 - Math.abs(hp - 0.5) * 0.35);
    p.draw(
      [
        { op: 'M', x: hx, y: hy + 2 * hs },
        { op: 'C', c1x: hx, c1y: hy - 2 * hs, c2x: hx - 5 * hs, c2y: hy - 2 * hs, x: hx - 5 * hs, y: hy + 1.5 * hs },
        { op: 'C', c1x: hx - 5 * hs, c1y: hy + 5 * hs, c2x: hx, c2y: hy + 7.5 * hs, x: hx, y: hy + 9 * hs },
        { op: 'C', c1x: hx, c1y: hy + 7.5 * hs, c2x: hx + 5 * hs, c2y: hy + 5 * hs, x: hx + 5 * hs, y: hy + 1.5 * hs },
        { op: 'C', c1x: hx + 5 * hs, c1y: hy - 2 * hs, c2x: hx, c2y: hy - 2 * hs, x: hx, y: hy + 2 * hs },
        { op: 'Z' },
      ],
      { fill: [252, 118, 144, 0.88], stroke: C.white, lw: 0.7 }
    );
  } else if (mode === 'sleepy') {
    // 7. 久置打盹：毛茸茸尖尾环抱在怀里，两只水手袖温柔搭在狐尾上方熟睡！
    drawCapeTorso();
    drawSailorCollarAndBow(p, cx, 122 + breatheY, 0);

    // 蓬松弯曲尖尾抱在怀前
    drawPlushFoxTail(p, cx - 4, 162 + breatheY * 0.6, phase, 0, true);

    // 温柔环抱在大尾巴上方的双袖与小手
    const cSLA = { x: cx - 12.5, y: 149.5 + breatheY * 0.6 };
    const cSLB = { x: cx - 4.0, y: 143.5 + breatheY * 0.6 };
    drawSailorSleeve(
      p,
      [
        { op: 'M', x: cx - 20, y: 124 + breatheY },
        { op: 'C', c1x: cx - 29, c1y: 135 + breatheY, c2x: cx - 24, c2y: 149 + breatheY, x: cSLA.x, y: cSLA.y },
        { op: 'L', x: cSLB.x, y: cSLB.y },
        { op: 'L', x: cx - 12, y: 127 + breatheY },
        { op: 'Z' },
      ],
      cSLB,
      cSLA,
      capeGrad
    );

    const cSRA = { x: cx + 11.5, y: 148.5 + breatheY * 0.6 };
    const cSRB = { x: cx + 3.0, y: 142.5 + breatheY * 0.6 };
    drawSailorSleeve(
      p,
      [
        { op: 'M', x: cx + 20, y: 124 + breatheY },
        { op: 'C', c1x: cx + 29, c1y: 135 + breatheY, c2x: cx + 23, c2y: 148 + breatheY, x: cSRA.x, y: cSRA.y },
        { op: 'L', x: cSRB.x, y: cSRB.y },
        { op: 'L', x: cx + 12, y: 127 + breatheY },
        { op: 'Z' },
      ],
      cSRA,
      cSRB,
      capeGrad
    );

    drawKawaiiHand(p, cx - 5.2, 148.5 + breatheY * 0.6, { pose: 'paw_tap', side: 1, rotDeg: 14, scale: 0.92 });
    drawKawaiiHand(p, cx + 5.2, 147.8 + breatheY * 0.6, { pose: 'paw_tap', side: -1, rotDeg: -14, scale: 0.92 });

    drawKawaiiSenaHead(p, cx + 2, 93 + breatheY, {
      tiltDeg: 6.0 + Math.sin(phase) * 1.0,
      eyeMode: 'sleep',
      mouthMode: 'sleep_dot',
      earLDeg: -13,
      earRDeg: 13,
    });

    const zp = (f / FRAMES + 0.2) % 1.0;
    p.draw([{ op: 'OVAL', cx: cx + 34, cy: 62 - zp * 10, rx: 2.4, ry: 2.4 }], {
      fill: [226, 242, 255, 0.75 * (1 - zp)],
      stroke: [148, 196, 242, 0.8 * (1 - zp)],
      lw: 0.8,
    });
    p.draw([{ op: 'OVAL', cx: cx + 41, cy: 50 - zp * 8, rx: 3.6, ry: 3.6 }], {
      fill: [226, 242, 255, 0.65],
      stroke: [148, 196, 242, 0.75],
      lw: 0.9,
    });
  }

  if (mode !== 'sleepy') {
    drawFourStarGem(
      p,
      cx,
      19 + breatheY * 0.6,
      mode === 'happy' || mode === 'copied' ? 0.95 : 0.82,
      mode === 'copied' || mode === 'happy' ? [250, 204, 72, 1] : [110, 224, 252, 1]
    );
  }
}

function bakeStrip(filename, frameCount, paintFn) {
  const allCmds = [];
  for (let f = 0; f < frameCount; f++) {
    const fp = new Painter(f * 180, 0);
    paintFn(fp, f);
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

const STATES = ['idle', 'browsing', 'typing', 'copied', 'thinking', 'happy', 'sleepy'];
for (const st of STATES) {
  bakeStrip(`${st}.png`, FRAMES, (p, f) => paintUnifiedCompanionPose(p, f, st));
}

if (process.argv.includes('--check')) {
  const cols = STATES.length;
  const rows = 2;
  const sheetCmds = [
    {
      cmd: 'draw',
      path: [{ op: 'RRECT', x: 0, y: 0, w: FW * cols, h: FH, r: 0 }],
      fill: [245, 246, 250, 1],
    },
    {
      cmd: 'draw',
      path: [{ op: 'RRECT', x: 0, y: FH, w: FW * cols, h: FH, r: 0 }],
      fill: [24, 28, 42, 1],
    },
  ];

  STATES.forEach((st, idx) => {
    const fpLight = new Painter(idx * 180, 0);
    paintUnifiedCompanionPose(fpLight, 3, st);
    sheetCmds.push(...fpLight.cmds);

    const fpDark = new Painter(idx * 180, 220);
    paintUnifiedCompanionPose(fpDark, 3, st);
    sheetCmds.push(...fpDark.cmds);
  });

  const tmpJson = '/tmp/sena_v3_check.json';
  const outPng = path.join(OUT_DIR, '_v3_check.png');
  fs.writeFileSync(
    tmpJson,
    JSON.stringify({
      width: FW * cols,
      height: FH * rows,
      supersample: 2,
      commands: sheetCmds,
    })
  );
  execFileSync('/tmp/cg_baker', [tmpJson, outPng]);
  fs.unlinkSync(tmpJson);
}

console.log('ALL_7_COZY_COMPANION_SPRITES_BAKED_OK');
