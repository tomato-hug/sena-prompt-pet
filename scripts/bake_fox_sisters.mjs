#!/usr/bin/env node
/**
 * 烘焙「星奈的三只雪团子幼狐妹妹（Mochi Kitsune Pups · Pass 2 精修商业版）」超采样精灵图集：
 *   - 输出：`public/sprites/fox_sisters_atlas.webp`
 *     3 行（kohina 星小绯 / koyuki 星小雪 / koruri 星小璃）× 5 列帧：
 *       Col 0: normal_center（睁眼正视）
 *       Col 1: normal_left  （视线偏左伴读）
 *       Col 2: normal_right （视线偏右伴读）
 *       Col 3: happy_arc    （高频连击弯月笑眼 ^ ^）
 *       Col 4: blink_closed （乖巧闭眼眨眼）
 *   - 单帧逻辑尺寸：56 × 52 pt（@2x 物理 112 × 104 px，cg_baker 3x 超采样 = 336 × 312 px）
 *   - 墙沿对齐基准线：逻辑 Y = 46.0（精确贴合舞台 rimY，绝不向下越界遮挡输入框，且严格落于 180pt 视口安全区内）
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUT_WEBP = path.join(ROOT, 'public', 'sprites', 'fox_sisters_atlas.webp');
const PREVIEW_MODE = process.argv.includes('--preview');
const PREVIEW_OUT =
  process.argv.find((a) => a.startsWith('--preview-out='))?.slice('--preview-out='.length) ??
  '/tmp/fox_with_sena_check.png';

const CG_BAKER = '/tmp/cg_baker';
if (!fs.existsSync(CG_BAKER)) {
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
    CG_BAKER,
  ]);
}

const CWEBP_BIN = fs.existsSync('/opt/homebrew/bin/cwebp')
  ? '/opt/homebrew/bin/cwebp'
  : 'cwebp';

const CELL_W = 56;
const CELL_H = 52;
const S = 2.0;
const RIM_Y = 46.0;
const CX = 28.0;

const SHARED = {
  lineOuter: [58, 46, 68, 1],       // #3A2E44 星奈标准外轮廓深紫灰
  lineFeature: [118, 72, 80, 1],    // #764850 星奈标准五官温润玫瑰棕
  linePaw: [94, 72, 86, 1],         // #5E4856 爪部柔和描边
  creamTop: [255, 253, 249, 1],     // #FFFDF9 星奈同款暖奶白亮部
  creamMid: [255, 249, 241, 1],     // #FFF9F1 暖奶白中调
  creamBot: [244, 231, 224, 1],     // #F4E7E0 团子下颌柔暖暗部
  earPinkLight: [255, 245, 247, 1], // #FFF5F7 清透浅樱粉
  earPinkMid: [254, 174, 190, 1],   // #FEAEBE 内耳中樱粉
  earPinkDeep: [244, 114, 140, 1],  // #F4728C 内耳深樱粉
  lashDark: [42, 30, 52, 1],        // #2A1E34 星奈同款上挑睫毛色
  pupil: [24, 18, 43, 1],           // #18122B 深天鹅绒瞳仁
  noseFill: [132, 74, 86, 1],       // #844A56 幼狐温润豆豆鼻
  navyTop: [46, 56, 90, 1],         // #2E385A 星月学院藏蓝
  navyBot: [28, 35, 58, 1],         // #1C233A
  goldLight: [255, 242, 172, 1],    // #FFF2AC 星芒浅金
  goldMid: [246, 198, 88, 1],       // #F6C658 星芒主金
  goldDark: [158, 102, 32, 1],      // #9E6620
};

const SISTER_DESIGNS = [
  {
    id: 'kohina',
    nameZh: '星小绯',
    tailSide: 1,
    tailReach: 9.2,
    furTop: [255, 218, 178, 1],        // #FFDAB2 高明度蜜杏奶霜亮部
    furMid: [248, 182, 130, 1],        // #F8B682 柔和暖杏粉彩
    furBot: [236, 152, 102, 1],        // #EC9866 暖焦糖杏底调
    furMulShade: [216, 166, 176, 0.32],
    earTipGlow: [255, 244, 178, 0.90], // 暖星金耳尖光染
    innerEarDeep: [242, 106, 136, 1],  // 拉开与暖杏外耳的冷暖玫瑰粉对比
    irisTop: [40, 26, 58, 1],
    irisMid: [82, 96, 152, 1],
    irisBot: [96, 198, 242, 1],
    irisGlow: [136, 240, 255, 0.94],
    accessory: 'star_bell',
  },
  {
    id: 'koyuki',
    nameZh: '星小雪',
    tailSide: -1,
    tailReach: 8.8,
    furTop: [255, 232, 238, 1],        // #FFE8EE 奶霜樱粉亮部
    furMid: [250, 196, 212, 1],        // #FAC4D4 柔樱粉主色
    furBot: [238, 162, 186, 1],        // #EEA2BA 蜜桃粉过渡
    furMulShade: [212, 174, 198, 0.32],
    earTipGlow: [176, 245, 253, 0.90], // 星奈同款冰晶青耳尖挑染
    innerEarDeep: [238, 98, 130, 1],
    irisTop: [38, 26, 66, 1],
    irisMid: [104, 82, 164, 1],
    irisBot: [168, 142, 238, 1],
    irisGlow: [218, 200, 255, 0.94],
    accessory: 'navy_ribbon',
  },
  {
    id: 'koruri',
    nameZh: '星小璃',
    tailSide: -1,
    tailReach: 7.4,                    // 外左槽位紧凑尾弧，保证 180pt 视口内 0 裁切
    furTop: [228, 242, 255, 1],        // #E4F2FF 晨雾冰蓝亮部
    furMid: [188, 218, 252, 1],        // #BCDAFC 星雾粉蓝主色
    furBot: [152, 190, 240, 1],        // #98BEF0 晴空雾蓝过渡
    furMulShade: [172, 184, 222, 0.34],
    earTipGlow: [255, 242, 176, 0.90], // 流光暖金耳尖挑染
    innerEarDeep: [244, 114, 140, 1],
    irisTop: [26, 36, 68, 1],
    irisMid: [56, 118, 156, 1],
    irisBot: [86, 208, 212, 1],
    irisGlow: [152, 248, 240, 0.94],
    accessory: 'moon_pin',
  },
];

const FRAME_MODES = [
  { name: 'normal_center', eyeMode: 'normal', lookX: 0.0, mouth: 'omega', sparkle: false },
  { name: 'normal_left', eyeMode: 'normal', lookX: -1.05, mouth: 'omega', sparkle: false },
  { name: 'normal_right', eyeMode: 'normal', lookX: 1.05, mouth: 'omega', sparkle: false },
  { name: 'happy_arc', eyeMode: 'happy_arc', lookX: 0.0, mouth: 'smile_open', sparkle: true },
  { name: 'blink_closed', eyeMode: 'blink_closed', lookX: 0.0, mouth: 'omega', sparkle: false },
];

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
      cmd.lw = (opts.lw ?? 1.2) * S;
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
  drawSeamlessOutline(parts, strokeColor = SHARED.lineOuter, outerLw = 2.4) {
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

function drawFourStar(p, x, y, r, color) {
  p.draw(
    [
      { op: 'M', x, y: y - r * 1.9 },
      { op: 'Q', cx: x + r * 0.34, cy: y - r * 0.34, x: x + r * 1.75, y },
      { op: 'Q', cx: x + r * 0.34, cy: y + r * 0.34, x, y: y + r * 1.9 },
      { op: 'Q', cx: x - r * 0.34, cy: y + r * 0.34, x: x - r * 1.75, y },
      { op: 'Q', cx: x - r * 0.34, cy: y - r * 0.34, x, y: y - r * 1.9 },
      { op: 'Z' },
    ],
    { fill: color }
  );
}

/**
 * 绘制精修版「雪团子幼狐（Mochi Kitsune Pup · Pass 2）」
 */
function drawMochiKitsunePup(p, sister, frameSpec) {
  const { tailSide, tailReach } = sister;
  const { eyeMode, lookX, mouth } = frameSpec;

  p.save();
  p.clip([{ op: 'RRECT', x: 0, y: 0, w: CELL_W, h: RIM_Y, r: 0 }]);

  // 1. 身后探出的蓬松水滴云朵小狐尾（带奶白尾尖波浪分界）
  const tx = CX + tailSide * 10.6;
  const ty = RIM_Y - 1.2;
  const tailOps = [
    { op: 'M', x: tx - tailSide * 2.4, y: ty },
    {
      op: 'C',
      c1x: tx + tailSide * (tailReach * 0.55),
      c1y: ty - 0.8,
      c2x: tx + tailSide * (tailReach * 1.18),
      c2y: ty - 7.5,
      x: tx + tailSide * tailReach,
      y: ty - 15.2,
    },
    {
      op: 'Q',
      cx: tx + tailSide * (tailReach * 0.88),
      cy: ty - 18.2,
      x: tx + tailSide * (tailReach * 0.62),
      y: ty - 17.0,
    },
    {
      op: 'C',
      c1x: tx + tailSide * 2.0,
      c1y: ty - 15.0,
      c2x: tx - tailSide * 0.8,
      c2y: ty - 8.4,
      x: tx - tailSide * 2.4,
      y: ty,
    },
    { op: 'Z' },
  ];
  p.draw(tailOps, {
    grad: {
      type: 'linear',
      x1: tx + tailSide * tailReach,
      y1: ty - 18,
      x2: tx,
      y2: ty,
      stops: [
        { p: 0.0, c: sister.furTop },
        { p: 0.55, c: sister.furMid },
        { p: 1.0, c: sister.furBot },
      ],
    },
  });
  p.save();
  p.clip(tailOps);
  p.draw(
    [
      { op: 'M', x: tx + tailSide * 1.0, y: ty - 19.5 },
      { op: 'L', x: tx + tailSide * (tailReach + 4.0), y: ty - 19.5 },
      { op: 'L', x: tx + tailSide * (tailReach + 4.0), y: ty - 10.4 },
      {
        op: 'Q',
        cx: tx + tailSide * (tailReach * 0.82),
        cy: ty - 12.6,
        x: tx + tailSide * (tailReach * 0.52),
        y: ty - 10.6,
      },
      {
        op: 'Q',
        cx: tx + tailSide * 2.8,
        cy: ty - 12.8,
        x: tx + tailSide * 1.0,
        y: ty - 11.0,
      },
      { op: 'Z' },
    ],
    { fill: SHARED.creamTop }
  );
  p.restore();
  p.draw(tailOps, { stroke: SHARED.lineOuter, lw: 1.16 });

  // 2. 圆润宽耳廓幼狐大耳 + 软糯年糕包子脸（上窄下圆，脸颊饱满）
  const buildPlushEar = (dir) => {
    const baseOutX = CX + dir * 13.0;
    const baseOutY = 29.6;
    const tipX = CX + dir * 15.2;
    const tipY = 7.6;
    const baseInX = CX + dir * 3.0;
    const baseInY = 22.6;
    return {
      dir,
      tipX,
      tipY,
      baseOutX,
      baseOutY,
      baseInX,
      baseInY,
      ops: [
        { op: 'M', x: baseOutX, y: baseOutY },
        {
          op: 'C',
          c1x: baseOutX + dir * 4.2,
          c1y: baseOutY - 7.8,
          c2x: tipX + dir * 2.9,
          c2y: tipY + 5.6,
          x: tipX + dir * 0.65,
          y: tipY + 1.2,
        },
        {
          op: 'Q',
          cx: tipX,
          cy: tipY - 1.1,
          x: tipX - dir * 1.2,
          y: tipY + 0.9,
        },
        {
          op: 'C',
          c1x: tipX - dir * 5.6,
          c1y: tipY + 4.4,
          c2x: baseInX + dir * 3.0,
          c2y: baseInY - 5.2,
          x: baseInX,
          y: baseInY,
        },
        { op: 'Z' },
      ],
    };
  };

  const earL = buildPlushEar(-1);
  const earR = buildPlushEar(1);

  const headTopY = 21.2;
  const headBotY = 44.8;
  const mochiHeadOps = [
    { op: 'M', x: CX - 2.1, y: headTopY },
    // 头顶软糯呆毛小绒峰
    { op: 'Q', cx: CX - 0.4, cy: headTopY - 2.5, x: CX + 1.5, y: headTopY - 1.5 },
    { op: 'Q', cx: CX + 0.9, cy: headTopY - 0.2, x: CX + 2.4, y: headTopY },
    {
      op: 'C',
      c1x: CX + 10.6,
      c1y: headTopY + 0.2,
      c2x: CX + 14.6,
      c2y: 27.5,
      x: CX + 14.9,
      y: 34.2,
    },
    { op: 'Q', cx: CX + 16.5, cy: 36.2, x: CX + 15.1, y: 37.9 },
    {
      op: 'C',
      c1x: CX + 15.1,
      c1y: 41.9,
      c2x: CX + 10.2,
      c2y: headBotY,
      x: CX,
      y: headBotY,
    },
    {
      op: 'C',
      c1x: CX - 10.2,
      c1y: headBotY,
      c2x: CX - 15.1,
      c2y: 41.9,
      x: CX - 15.1,
      y: 37.9,
    },
    { op: 'Q', cx: CX - 16.5, cy: 36.2, x: CX - 14.9, y: 34.2 },
    {
      op: 'C',
      c1x: CX - 14.6,
      c1y: 27.5,
      c2x: CX - 10.6,
      c2y: headTopY + 0.2,
      x: CX - 2.1,
      y: headTopY,
    },
    { op: 'Z' },
  ];

  // Pass 2 关键优化：更柔和宽阔的婴儿幼狐双色额罩弧线，留出 62%+ 高明度暖奶白糯米团子脸！
  const furMaskOps = [
    { op: 'M', x: CX - 18, y: headTopY - 5 },
    { op: 'L', x: CX + 18, y: headTopY - 5 },
    { op: 'L', x: CX + 18, y: 34.4 },
    {
      op: 'C',
      c1x: CX + 14.2,
      c1y: 33.8,
      c2x: CX + 11.8,
      c2y: 28.4,
      x: CX + 5.8,
      y: 28.8,
    },
    {
      op: 'Q',
      cx: CX + 2.0,
      cy: 29.1,
      x: CX,
      y: 31.3,
    },
    {
      op: 'Q',
      cx: CX - 2.0,
      cy: 29.1,
      x: CX - 5.8,
      y: 28.8,
    },
    {
      op: 'C',
      c1x: CX - 11.8,
      c1y: 28.4,
      c2x: CX - 14.2,
      c2y: 33.8,
      x: CX - 18,
      y: 34.4,
    },
    { op: 'Z' },
  ];

  const furGrad = {
    type: 'linear',
    x1: CX - 10,
    y1: 9,
    x2: CX + 10,
    y2: 35,
    stops: [
      { p: 0.0, c: sister.furTop },
      { p: 0.56, c: sister.furMid },
      { p: 1.0, c: sister.furBot },
    ],
  };

  p.drawSeamlessOutline(
    [
      {
        ops: earL.ops,
        grad: furGrad,
        onClip: (cp) => {
          cp.draw([{ op: 'OVAL', cx: earL.tipX + 1.0, cy: earL.tipY + 2.4, rx: 5.6, ry: 5.6 }], {
            grad: {
              type: 'radial',
              cx: earL.tipX + 0.5,
              cy: earL.tipY + 1.5,
              r: 5.8,
              stops: [
                { p: 0.0, c: sister.earTipGlow },
                { p: 1.0, c: [sister.earTipGlow[0], sister.earTipGlow[1], sister.earTipGlow[2], 0] },
              ],
            },
          });
        },
      },
      {
        ops: earR.ops,
        grad: furGrad,
        onClip: (cp) => {
          cp.draw([{ op: 'OVAL', cx: earR.tipX - 1.0, cy: earR.tipY + 2.4, rx: 5.6, ry: 5.6 }], {
            grad: {
              type: 'radial',
              cx: earR.tipX - 0.5,
              cy: earR.tipY + 1.5,
              r: 5.8,
              stops: [
                { p: 0.0, c: sister.earTipGlow },
                { p: 1.0, c: [sister.earTipGlow[0], sister.earTipGlow[1], sister.earTipGlow[2], 0] },
              ],
            },
          });
        },
      },
      {
        ops: mochiHeadOps,
        grad: {
          type: 'linear',
          x1: CX,
          y1: 27,
          x2: CX,
          y2: headBotY,
          stops: [
            { p: 0.0, c: SHARED.creamTop },
            { p: 0.74, c: SHARED.creamMid },
            { p: 1.0, c: SHARED.creamBot },
          ],
        },
        onClip: (cp) => {
          // 柔和面罩绒毛厚度底影
          cp.save();
          cp.translateRotate(CX, 29, 0, 1.0, 1.03);
          cp.draw(furMaskOps, { blend: 'multiply', fill: sister.furMulShade });
          cp.restore();

          cp.draw(furMaskOps, { grad: furGrad });

          // Pass 2 关键优化：移除生硬白色横条发带感，改用左上 35° 径向柔光 + 两枚精致水滴毛发高光点！
          cp.draw([{ op: 'OVAL', cx: CX - 3.2, cy: headTopY + 3.2, rx: 7.5, ry: 3.4 }], {
            blend: 'screen',
            grad: {
              type: 'radial',
              cx: CX - 3.2,
              cy: headTopY + 3.2,
              r: 7.5,
              stops: [
                { p: 0.0, c: [255, 250, 232, 0.48] },
                { p: 1.0, c: [255, 250, 232, 0.0] },
              ],
            },
          });
          cp.draw([{ op: 'OVAL', cx: CX - 4.8, cy: headTopY + 3.6, rx: 1.95, ry: 0.72, rot: -0.18 }], {
            fill: [255, 255, 255, 0.76],
          });
          cp.draw([{ op: 'OVAL', cx: CX - 1.9, cy: headTopY + 3.2, rx: 0.85, ry: 0.52, rot: -0.12 }], {
            fill: [255, 255, 255, 0.72],
          });

          // 下巴柔暖闭塞影
          cp.draw([{ op: 'OVAL', cx: CX, cy: headBotY + 0.5, rx: 11.2, ry: 2.4 }], {
            blend: 'multiply',
            fill: [198, 174, 192, 0.34],
          });
        },
      },
    ],
    SHARED.lineOuter,
    2.40
  );

  // 3. 星奈同款樱粉渐变内耳窝 + 从耳根自然向上轻扬的耳毛簇（对齐星奈 f1..f5 耳毛结构！）
  for (const ear of [earL, earR]) {
    const d = ear.dir;
    const inOutX = CX + d * 11.0;
    const inOutY = 27.6;
    const inTipX = CX + d * 13.4;
    const inTipY = 11.0;
    const inInX = CX + d * 5.2;
    const inInY = 23.2;
    const innerEarOps = [
      { op: 'M', x: inOutX, y: inOutY },
      {
        op: 'Q',
        cx: (inOutX + inTipX) * 0.5 + d * 1.35,
        cy: (inOutY + inTipY) * 0.5,
        x: inTipX,
        y: inTipY,
      },
      {
        op: 'Q',
        cx: (inTipX + inInX) * 0.5 - d * 1.35,
        cy: (inTipY + inInY) * 0.5,
        x: inInX,
        y: inInY,
      },
      { op: 'Z' },
    ];
    p.draw(innerEarOps, {
      grad: {
        type: 'linear',
        x1: inTipX,
        y1: inTipY,
        x2: inInX,
        y2: inOutY,
        stops: [
          { p: 0.0, c: SHARED.earPinkLight },
          { p: 0.48, c: SHARED.earPinkMid },
          { p: 1.0, c: sister.innerEarDeep },
        ],
      },
    });

    // 耳根向上轻扬的奶油白绒毛簇（只遮耳道底部 25%，完整露出粉嫩内耳窝！）
    p.draw(
      [
        { op: 'M', x: CX + d * 11.3, y: 27.9 },
        { op: 'Q', cx: CX + d * 10.6, cy: 24.4, x: CX + d * 9.3, y: 23.8 },
        { op: 'Q', cx: CX + d * 8.9, cy: 25.4, x: CX + d * 8.3, y: 25.6 },
        { op: 'Q', cx: CX + d * 7.8, cy: 23.2, x: CX + d * 6.5, y: 22.8 },
        { op: 'Q', cx: CX + d * 5.8, cy: 23.6, x: CX + d * 5.0, y: 23.5 },
        { op: 'Q', cx: CX + d * 7.8, cy: 27.6, x: CX + d * 11.3, y: 27.9 },
        { op: 'Z' },
      ],
      { fill: SHARED.creamTop }
    );
  }

  // 4. 软萌奶油圆豆眉（微八字无辜亲和感）
  for (const d of [-1, 1]) {
    p.draw([{ op: 'OVAL', cx: CX + d * 4.6, cy: 28.4, rx: 1.38, ry: 0.82, rot: d * -0.14 }], {
      fill: SHARED.creamTop,
    });
  }

  // 5. 径向柔化腮红 + 水光小白点
  for (const d of [-1, 1]) {
    const bx = CX + d * 9.8;
    const by = 38.4;
    p.draw([{ op: 'OVAL', cx: bx, cy: by, rx: 4.3, ry: 2.55 }], {
      grad: {
        type: 'radial',
        cx: bx,
        cy: by,
        r: 4.2,
        stops: [
          { p: 0.0, c: [254, 108, 134, eyeMode === 'happy_arc' ? 0.62 : 0.48] },
          { p: 0.65, c: [254, 152, 168, 0.22] },
          { p: 1.0, c: [254, 152, 168, 0.0] },
        ],
      },
    });
    p.draw([{ op: 'OVAL', cx: bx + d * 0.85, cy: by - 0.35, rx: 0.78, ry: 0.42 }], {
      blend: 'screen',
      fill: [255, 255, 255, 0.80],
    });
  }

  // 6. 放大版幼态宝石星眸（双瞳间距微聚至 CX ± 5.75，虹膜放大至 3.35x3.75）
  const ey = 34.8;
  const drawFoxJewelEye = (ex, isRight) => {
    const d = isRight ? 1 : -1;
    const scleraOps = [{ op: 'OVAL', cx: ex, cy: ey + 0.15, rx: 3.72, ry: 3.92 }];
    p.draw(scleraOps, { fill: [255, 254, 253, 1] });

    p.save();
    p.clip(scleraOps);
    p.draw([{ op: 'RRECT', x: ex - 4.4, y: ey - 4.2, w: 8.8, h: 2.7, r: 0 }], {
      blend: 'multiply',
      fill: [208, 216, 238, 0.68],
    });

    const ix = ex + lookX;
    const iy = ey + 0.25;
    const irisOps = [{ op: 'OVAL', cx: ix, cy: iy, rx: 3.32, ry: 3.72 }];
    p.draw(irisOps, {
      grad: {
        type: 'linear',
        x1: ix,
        y1: iy - 3.7,
        x2: ix,
        y2: iy + 3.7,
        stops: [
          { p: 0.0, c: sister.irisTop },
          { p: 0.46, c: sister.irisMid },
          { p: 0.84, c: sister.irisBot },
          { p: 1.0, c: sister.irisGlow },
        ],
      },
    });
    p.save();
    p.clip(irisOps);
    p.draw(
      [
        { op: 'M', x: ix - 2.75, y: iy + 1.15 },
        { op: 'Q', cx: ix, cy: iy + 4.0, x: ix + 2.75, y: iy + 1.15 },
        { op: 'Q', cx: ix, cy: iy + 2.5, x: ix - 2.75, y: iy + 1.15 },
        { op: 'Z' },
      ],
      { blend: 'plusLighter', fill: sister.irisGlow }
    );
    p.draw([{ op: 'OVAL', cx: ix, cy: iy + 0.12, rx: 1.32, ry: 1.68 }], {
      fill: SHARED.pupil,
    });
    p.restore();
    p.draw(irisOps, { stroke: [36, 26, 52, 0.85], lw: 0.58 });
    p.restore();

    // 大椭圆主高光 + 右下水滴高光
    p.draw([{ op: 'OVAL', cx: ix - 1.2, cy: iy - 1.42, rx: 1.34, ry: 1.04, rot: -0.25 }], {
      fill: [255, 255, 255, 1],
    });
    p.draw([{ op: 'OVAL', cx: ix + 1.2, cy: iy + 1.42, rx: 0.68, ry: 0.68 }], {
      fill: [255, 255, 255, 1],
    });

    p.draw(
      [
        { op: 'M', x: ex - d * 3.45, y: ey - 0.3 },
        {
          op: 'C',
          c1x: ex - d * 2.1,
          c1y: ey - 4.4,
          c2x: ex + d * 1.7,
          c2y: ey - 4.6,
          x: ex + d * 3.65,
          y: ey - 0.5,
        },
        { op: 'L', x: ex + d * 4.5, y: ey - 1.18 },
        { op: 'Q', cx: ex + d * 3.85, cy: ey + 0.22, x: ex + d * 3.25, y: ey + 0.32 },
        {
          op: 'C',
          c1x: ex + d * 1.4,
          c1y: ey - 2.95,
          c2x: ex - d * 1.9,
          c2y: ey - 2.95,
          x: ex - d * 3.45,
          y: ey - 0.3,
        },
        { op: 'Z' },
      ],
      { fill: SHARED.lashDark }
    );
  };

  for (const [ex, isRight] of [[CX - 5.75, false], [CX + 5.75, true]]) {
    if (eyeMode === 'happy_arc') {
      const d = isRight ? 1 : -1;
      p.draw(
        [
          { op: 'M', x: ex - 3.2, y: ey + 1.05 },
          {
            op: 'C',
            c1x: ex - 1.65,
            c1y: ey - 2.5,
            c2x: ex + 1.65,
            c2y: ey - 2.5,
            x: ex + 3.2,
            y: ey + 1.05,
          },
        ],
        { stroke: SHARED.lashDark, lw: 1.52 }
      );
      p.draw([{ op: 'OVAL', cx: ex + d * 2.9, cy: ey + 0.45, rx: 0.85, ry: 0.54 }], {
        fill: [178, 78, 96, 0.45],
      });
    } else if (eyeMode === 'blink_closed') {
      const d = isRight ? 1 : -1;
      p.draw(
        [
          { op: 'M', x: ex - 3.1, y: ey + 0.4 },
          { op: 'Q', cx: ex, cy: ey + 2.45, x: ex + 3.1, y: ey + 0.4 },
          { op: 'M', x: ex + d * 2.8, y: ey + 0.65 },
          { op: 'L', x: ex + d * 3.8, y: ey + 0.2 },
        ],
        { stroke: SHARED.lashDark, lw: 1.38 }
      );
    } else {
      drawFoxJewelEye(ex, isRight);
    }
  }

  // 紧凑倒三角萌系口鼻簇：玫瑰豆沙小鼻点 + 紧贴鼻下的小 ω 嘴
  const ny = 37.3;
  p.draw(
    [
      { op: 'M', x: CX - 0.9, y: ny - 0.42 },
      { op: 'Q', cx: CX, cy: ny - 0.68, x: CX + 0.9, y: ny - 0.42 },
      { op: 'Q', cx: CX + 0.8, cy: ny + 0.42, x: CX, y: ny + 0.64 },
      { op: 'Q', cx: CX - 0.8, cy: ny + 0.42, x: CX - 0.9, y: ny - 0.42 },
      { op: 'Z' },
    ],
    { fill: SHARED.noseFill }
  );
  p.draw([{ op: 'OVAL', cx: CX - 0.22, cy: ny - 0.2, rx: 0.32, ry: 0.18 }], {
    fill: [255, 226, 232, 0.80],
  });

  const my = 38.9;
  if (mouth === 'smile_open') {
    const mOps = [
      { op: 'M', x: CX - 2.0, y: my - 0.1 },
      { op: 'Q', cx: CX, cy: my - 0.38, x: CX + 2.0, y: my - 0.1 },
      { op: 'C', c1x: CX + 1.9, c1y: my + 2.5, c2x: CX - 1.9, c2y: my + 2.5, x: CX - 2.0, y: my - 0.1 },
      { op: 'Z' },
    ];
    p.draw(mOps, { fill: [212, 84, 108, 1] });
    p.save();
    p.clip(mOps);
    p.draw([{ op: 'OVAL', cx: CX, cy: my + 1.75, rx: 1.55, ry: 1.1 }], {
      fill: [254, 164, 182, 1],
    });
    p.restore();
    p.draw(mOps, { stroke: SHARED.lineFeature, lw: 0.90 });
  } else {
    p.draw(
      [
        { op: 'M', x: CX - 1.95, y: my },
        { op: 'Q', cx: CX - 0.95, cy: my + 1.35, x: CX, y: my + 0.08 },
        { op: 'Q', cx: CX + 0.95, cy: my + 1.35, x: CX + 1.95, y: my },
      ],
      { stroke: SHARED.lineFeature, lw: 0.96 }
    );
  }

  // 7. 专属「星月学院」家族微配饰
  if (sister.accessory === 'star_bell') {
    const bx = CX;
    const by = 43.6;
    p.draw(
      [
        { op: 'M', x: bx - 4.4, y: by - 0.6 },
        { op: 'Q', cx: bx, cy: by + 0.8, x: bx + 4.4, y: by - 0.6 },
        { op: 'L', x: bx + 3.6, y: by + 0.9 },
        { op: 'Q', cx: bx, cy: by + 2.0, x: bx - 3.6, y: by + 0.9 },
        { op: 'Z' },
      ],
      { fill: SHARED.navyTop, stroke: SHARED.lineOuter, lw: 0.72 }
    );
    p.draw([{ op: 'OVAL', cx: bx, cy: by + 0.9, rx: 2.05, ry: 1.95 }], {
      grad: {
        type: 'radial',
        cx: bx - 0.5,
        cy: by + 0.3,
        r: 2.3,
        stops: [
          { p: 0.0, c: SHARED.goldLight },
          { p: 0.65, c: SHARED.goldMid },
          { p: 1.0, c: SHARED.goldDark },
        ],
      },
      stroke: SHARED.lineOuter,
      lw: 0.72,
    });
    p.draw([{ op: 'OVAL', cx: bx, cy: by + 1.35, rx: 0.52, ry: 0.45 }], {
      fill: [92, 56, 22, 1],
    });
  } else if (sister.accessory === 'navy_ribbon') {
    const rx = CX - 10.6;
    const ry = 23.6;
    p.save();
    p.translateRotate(rx, ry, -18);
    for (const sgn of [-1, 1]) {
      p.draw(
        [
          { op: 'M', x: rx, y: ry },
          { op: 'C', c1x: rx + sgn * 2.8, c1y: ry - 2.8, c2x: rx + sgn * 5.0, c2y: ry - 1.6, x: rx + sgn * 4.4, y: ry + 0.5 },
          { op: 'C', c1x: rx + sgn * 4.0, c1y: ry + 2.4, c2x: rx + sgn * 2.0, c2y: ry + 2.0, x: rx, y: ry + 0.6 },
          { op: 'Z' },
        ],
        { fill: SHARED.navyTop, stroke: SHARED.lineOuter, lw: 0.78 }
      );
    }
    p.draw([{ op: 'OVAL', cx: rx, cy: ry + 0.2, rx: 1.25, ry: 1.25 }], {
      fill: SHARED.goldMid,
      stroke: SHARED.lineOuter,
      lw: 0.65,
    });
    p.restore();
  } else if (sister.accessory === 'moon_pin') {
    const mx = CX + 10.4;
    const myPin = 23.2;
    p.draw(
      [
        { op: 'M', x: mx - 1.4, y: myPin - 2.5 },
        { op: 'C', c1x: mx + 2.4, c1y: myPin - 2.4, c2x: mx + 2.6, c2y: myPin + 2.4, x: mx - 1.2, y: myPin + 2.5 },
        { op: 'C', c1x: mx + 0.6, c1y: myPin + 1.2, c2x: mx + 0.6, c2y: myPin - 1.2, x: mx - 1.4, y: myPin - 2.5 },
        { op: 'Z' },
      ],
      { fill: SHARED.goldMid, stroke: SHARED.goldDark, lw: 0.68 }
    );
    drawFourStar(p, mx - 1.8, myPin + 0.1, 0.95, [132, 238, 255, 1]);
  }

  // 8. 扒在框沿上的两只软糯「三瓣山竹小肉爪」+ 框沿接触 AO
  for (const sgn of [-1, 1]) {
    const px = CX + sgn * 8.3;
    const py = RIM_Y - 2.2;
    p.draw([{ op: 'OVAL', cx: px, cy: RIM_Y - 0.5, rx: 4.6, ry: 1.25 }], {
      fill: [24, 28, 46, 0.22],
    });
    const pawOps = [
      { op: 'M', x: px - 3.6, y: py - 1.1 },
      { op: 'Q', cx: px, cy: py - 2.6, x: px + 3.6, y: py - 1.1 },
      { op: 'C', c1x: px + 4.3, c1y: py + 0.2, c2x: px + 4.0, c2y: py + 1.9, x: px + 2.6, y: py + 2.1 },
      { op: 'Q', cx: px + 1.6, cy: py + 2.4, x: px + 1.1, y: py + 1.8 },
      { op: 'Q', cx: px, cy: py + 2.5, x: px - 1.1, y: py + 1.8 },
      { op: 'Q', cx: px - 1.6, cy: py + 2.4, x: px - 2.6, y: py + 2.1 },
      { op: 'C', c1x: px - 4.0, c1y: py + 1.9, c2x: px - 4.3, c2y: py + 0.2, x: px - 3.6, y: py - 1.1 },
      { op: 'Z' },
    ];
    p.draw(pawOps, {
      grad: {
        type: 'linear',
        x1: px,
        y1: py - 2.4,
        x2: px,
        y2: py + 2.4,
        stops: [
          { p: 0.0, c: SHARED.creamTop },
          { p: 0.68, c: SHARED.creamMid },
          { p: 1.0, c: [252, 218, 224, 1] },
        ],
      },
      stroke: SHARED.linePaw,
      lw: 1.02,
    });
    p.draw([{ op: 'OVAL', cx: px, cy: py + 1.1, rx: 2.5, ry: 0.85 }], {
      fill: [255, 134, 154, 0.34],
    });
    p.draw(
      [
        { op: 'M', x: px - 1.15, y: py + 0.55 },
        { op: 'L', x: px - 1.2, y: py + 1.85 },
        { op: 'M', x: px + 1.15, y: py + 0.55 },
        { op: 'L', x: px + 1.2, y: py + 1.85 },
      ],
      { stroke: [158, 98, 110, 0.52], lw: 0.72 }
    );
  }

  p.restore();
}

const atlasCmds = [];
for (let row = 0; row < SISTER_DESIGNS.length; row++) {
  const sister = SISTER_DESIGNS[row];
  for (let col = 0; col < FRAME_MODES.length; col++) {
    const fp = new Painter(col * CELL_W, row * CELL_H);
    drawMochiKitsunePup(fp, sister, FRAME_MODES[col]);
    atlasCmds.push(...fp.cmds);
  }
}

const outW = Math.round(CELL_W * FRAME_MODES.length * S);
const outH = Math.round(CELL_H * SISTER_DESIGNS.length * S);
const tmpJson = '/tmp/fox_sisters_atlas.json';
const tmpPng = '/tmp/fox_sisters_atlas.png';

fs.writeFileSync(
  tmpJson,
  JSON.stringify({
    width: outW,
    height: outH,
    supersample: 3,
    commands: atlasCmds,
  })
);
execFileSync(CG_BAKER, [tmpJson, tmpPng]);
fs.unlinkSync(tmpJson);

fs.mkdirSync(path.dirname(OUT_WEBP), { recursive: true });
execFileSync(CWEBP_BIN, ['-lossless', '-z', '9', '-quiet', tmpPng, '-o', OUT_WEBP]);

console.log(`✦ Baked fox sisters atlas -> ${OUT_WEBP} (${outW}x${outH}px, ${(fs.statSync(OUT_WEBP).size / 1024).toFixed(1)} KB)`);

if (PREVIEW_MODE) {
  const dwebpBin = fs.existsSync('/opt/homebrew/bin/dwebp') ? '/opt/homebrew/bin/dwebp' : 'dwebp';
  const senaPeekWebp = path.join(ROOT, 'public', 'sprites', 'peeking_loop.webp');
  const senaPeekPng = '/tmp/sena_peek_strip_check.png';
  execFileSync(dwebpBin, [senaPeekWebp, '-quiet', '-o', senaPeekPng]);

  const compObjc = '/tmp/fox_preview_comp.m';
  const compBin = '/tmp/fox_preview_comp';
  fs.writeFileSync(
    compObjc,
    `#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>

static CGImageRef loadPNG(const char *path) {
    NSURL *u = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]];
    CGImageSourceRef src = CGImageSourceCreateWithURL((__bridge CFURLRef)u, NULL);
    if (!src) return NULL;
    CGImageRef img = CGImageSourceCreateImageAtIndex(src, 0, NULL);
    CFRelease(src);
    return img;
}

static void drawSubImage(CGContextRef ctx, CGImageRef sheet, CGRect srcPx, CGRect dst, CGFloat rotDeg) {
    CGImageRef sub = CGImageCreateWithImageInRect(sheet, srcPx);
    if (!sub) return;
    CGContextSaveGState(ctx);
    CGFloat cx = CGRectGetMidX(dst);
    CGFloat cy = CGRectGetMinY(dst);
    CGContextTranslateCTM(ctx, cx, cy);
    CGContextRotateCTM(ctx, -rotDeg * M_PI / 180.0);
    CGContextDrawImage(ctx, CGRectMake(-dst.size.width * 0.5, 0, dst.size.width, dst.size.height), sub);
    CGContextRestoreGState(ctx);
    CGImageRelease(sub);
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        CGImageRef foxAtlas = loadPNG(argv[1]);
        CGImageRef senaStrip = loadPNG(argv[2]);
        int W = 1560, H = 760;
        CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
        CGContextRef ctx = CGBitmapContextCreate(NULL, W, H, 8, W * 4, cs, (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
        CGContextSetInterpolationQuality(ctx, kCGInterpolationHigh);

        CGContextSetRGBFillColor(ctx, 0.957, 0.965, 0.980, 1.0);
        CGContextFillRect(ctx, CGRectMake(0, 0, W / 2, H));
        CGContextSetRGBFillColor(ctx, 0.075, 0.090, 0.133, 1.0);
        CGContextFillRect(ctx, CGRectMake(W / 2, 0, W / 2, H));

        for (int pane = 0; pane < 2; pane++) {
            CGFloat ox = pane * (W / 2);
            for (int r = 0; r < 3; r++) {
                CGRect src0 = CGRectMake(0 * 112, r * 104, 112, 104);
                CGRect src3 = CGRectMake(3 * 112, r * 104, 112, 104);
                drawSubImage(ctx, foxAtlas, src0, CGRectMake(ox + 48 + r * 244, 470, 146, 136), 0);
                drawSubImage(ctx, foxAtlas, src3, CGRectMake(ox + 154 + r * 244, 470, 118, 110), 0);
            }

            CGFloat stageX = ox + 210;
            CGFloat stageBottomY = 60;
            CGFloat rimCGY = stageBottomY + 88;

            if (pane == 0) {
                CGContextSetRGBFillColor(ctx, 1.0, 1.0, 1.0, 1.0);
                CGContextSetRGBStrokeColor(ctx, 0.78, 0.82, 0.88, 1.0);
            } else {
                CGContextSetRGBFillColor(ctx, 0.12, 0.15, 0.22, 1.0);
                CGContextSetRGBStrokeColor(ctx, 0.26, 0.32, 0.44, 1.0);
            }
            CGRect boxRect = CGRectMake(stageX - 20, stageBottomY, 400, 88);
            CGPathRef rpath = CGPathCreateWithRoundedRect(boxRect, 18, 18, NULL);
            CGContextAddPath(ctx, rpath);
            CGContextDrawPath(ctx, kCGPathFillStroke);
            CGPathRelease(rpath);

            // 绘制 180x220 (@2x = 360x440) 真实桌宠窗口参考安全边界虚线框，确保小狐狸 0 像素越界裁切
            CGContextSaveGState(ctx);
            CGFloat dash[2] = {6, 5};
            CGContextSetLineDash(ctx, 0, dash, 2);
            CGContextSetRGBStrokeColor(ctx, 0.35, 0.72, 0.96, 0.42);
            CGContextStrokeRect(ctx, CGRectMake(stageX, rimCGY - 84, 360, 440));
            CGContextRestoreGState(ctx);

            CGImageRef senaF0 = CGImageCreateWithImageInRect(senaStrip, CGRectMake(0, 0, 360, 440));
            CGContextDrawImage(ctx, CGRectMake(stageX, rimCGY - 84, 360, 440), senaF0);
            CGImageRelease(senaF0);

            // 严格对应前端 anchorX 与 scale：
            // 3 妹 Koruri: anchorX = 21.5, scale = 0.80, lean = +5.5°
            CGFloat s3 = 0.80;
            drawSubImage(ctx, foxAtlas, CGRectMake(2 * 112, 2 * 104, 112, 104),
                CGRectMake(stageX + 21.5 * 2 - 56 * s3, rimCGY - 12 * s3, 112 * s3, 104 * s3), 5.5);
            // 2 妹 Koyuki: anchorX = 46.5, scale = 0.86, lean = +4.0°
            CGFloat s2 = 0.86;
            drawSubImage(ctx, foxAtlas, CGRectMake(2 * 112, 1 * 104, 112, 104),
                CGRectMake(stageX + 46.5 * 2 - 56 * s2, rimCGY - 12 * s2, 112 * s2, 104 * s2), 4.0);
            // 1 妹 Kohina: anchorX = 148.5, scale = 0.88, lean = -4.5°
            CGFloat s1 = 0.88;
            drawSubImage(ctx, foxAtlas, CGRectMake(1 * 112, 0 * 104, 112, 104),
                CGRectMake(stageX + 148.5 * 2 - 56 * s1, rimCGY - 12 * s1, 112 * s1, 104 * s1), -4.5);
        }

        CGImageRef outImg = CGBitmapContextCreateImage(ctx);
        NSURL *outURL = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[3]]];
        CGImageDestinationRef dest = CGImageDestinationCreateWithURL((__bridge CFURLRef)outURL, CFSTR("public.png"), 1, NULL);
        CGImageDestinationAddImage(dest, outImg, NULL);
        CGImageDestinationFinalize(dest);
        CFRelease(dest);
        CGImageRelease(outImg);
        CGContextRelease(ctx);
        CGColorSpaceRelease(cs);
        CGImageRelease(foxAtlas);
        CGImageRelease(senaStrip);
    }
    return 0;
}
`
  );
  execFileSync('/usr/bin/clang', [
    '-O2',
    '-fobjc-arc',
    '-framework',
    'Foundation',
    '-framework',
    'CoreGraphics',
    '-framework',
    'ImageIO',
    compObjc,
    '-o',
    compBin,
  ]);
  execFileSync(compBin, [tmpPng, senaPeekPng, PREVIEW_OUT]);
  fs.rmSync(senaPeekPng, { force: true });
  fs.rmSync(compObjc, { force: true });
  fs.rmSync(compBin, { force: true });
  console.log(`✦ Rendered Pass 2 side-by-side inspection sheet -> ${PREVIEW_OUT}`);
}

fs.rmSync(tmpPng, { force: true });
