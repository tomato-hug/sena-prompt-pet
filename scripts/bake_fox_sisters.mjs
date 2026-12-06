#!/usr/bin/env node
/**
 * 烘焙「星奈的三只雪团子幼狐妹妹（Mochi Kitsune Pups · Pass 3 三姐妹高辨识度专属人设版）」超采样精灵图集：
 *   - 输出：`public/sprites/fox_sisters_atlas.webp`
 *     3 行 × 5 列帧：
 *       Row 0: kohina 星小绯（元气馋嘴小太阳 · 暖蜜杏）—— 心形元气呆毛 + 星星小鼻贴 + 元气小虎牙 + 怀抱草莓大福 + 星铃项圈
 *       Row 1: koyuki 星小雪（知性傲娇优等生 · 樱花粉白）—— 斜分刘海 + 对称学院双蝴蝶结 + 圆框金丝眼镜 & 泪痣 + 摊开迷你伴读词典
 *       Row 2: koruri 星小璃（软糯迷糊瞌睡虫 · 晨雾冰蓝）—— 一立一垂软萌折耳 + 星星绒球小睡帽 + 半阖睡眼 & 幻彩小鼻泡（欢呼帧啪嗒破泡！）+ 趴卧小云朵抱枕
 *
 *       Col 0: normal_center（睁眼正视）
 *       Col 1: normal_left  （视线偏左伴读）
 *       Col 2: normal_right （视线偏右伴读）
 *       Col 3: happy_arc    （高频连击弯月笑眼 ^ ^ + 专属微反应）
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
    archetype: 'genki_foodie',
    tailSide: 1,
    tailReach: 9.2,
    furTop: [255, 218, 178, 1],        // #FFDAB2 高明度蜜杏奶霜亮部
    furMid: [248, 182, 130, 1],        // #F8B682 柔和暖杏粉彩
    furBot: [236, 152, 102, 1],        // #EC9866 暖焦糖杏底调
    furMulShade: [216, 166, 176, 0.32],
    earTipGlow: [255, 244, 178, 0.92], // 暖星金耳尖光染
    innerEarDeep: [242, 106, 136, 1],
    irisTop: [40, 26, 58, 1],
    irisMid: [76, 102, 164, 1],
    irisBot: [92, 206, 248, 1],
    irisGlow: [148, 244, 255, 0.96],
  },
  {
    id: 'koyuki',
    nameZh: '星小雪',
    archetype: 'scholar_tsundere',
    tailSide: -1,
    tailReach: 8.6,
    furTop: [255, 232, 238, 1],        // #FFE8EE 奶霜樱粉亮部
    furMid: [250, 196, 212, 1],        // #FAC4D4 柔樱粉主色
    furBot: [238, 162, 186, 1],        // #EEA2BA 蜜桃粉过渡
    furMulShade: [212, 174, 198, 0.32],
    earTipGlow: [176, 245, 253, 0.90], // 冰晶青耳尖挑染
    innerEarDeep: [238, 98, 130, 1],
    irisTop: [38, 26, 66, 1],
    irisMid: [104, 82, 164, 1],
    irisBot: [168, 142, 238, 1],
    irisGlow: [222, 204, 255, 0.95],
  },
  {
    id: 'koruri',
    nameZh: '星小璃',
    archetype: 'sleepy_dreamer',
    tailSide: -1,
    tailReach: 6.8,                    // 外左槽位紧凑尾弧，保证 180pt 视口内 0 裁切
    furTop: [228, 242, 255, 1],        // #E4F2FF 晨雾冰蓝亮部
    furMid: [188, 218, 252, 1],        // #BCDAFC 星雾粉蓝主色
    furBot: [152, 190, 240, 1],        // #98BEF0 晴空雾蓝过渡
    furMulShade: [172, 184, 222, 0.34],
    earTipGlow: [255, 242, 176, 0.92], // 流光暖金耳尖挑染
    innerEarDeep: [244, 114, 140, 1],
    irisTop: [26, 36, 68, 1],
    irisMid: [56, 118, 156, 1],
    irisBot: [86, 208, 212, 1],
    irisGlow: [156, 248, 242, 0.95],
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

function drawFourStar(p, x, y, r, color, stroke = null, lw = 0.5) {
  p.draw(
    [
      { op: 'M', x, y: y - r * 1.9 },
      { op: 'Q', cx: x + r * 0.34, cy: y - r * 0.34, x: x + r * 1.75, y },
      { op: 'Q', cx: x + r * 0.34, cy: y + r * 0.34, x, y: y + r * 1.9 },
      { op: 'Q', cx: x - r * 0.34, cy: y + r * 0.34, x: x - r * 1.75, y },
      { op: 'Q', cx: x - r * 0.34, cy: y - r * 0.34, x, y: y - r * 1.9 },
      { op: 'Z' },
    ],
    stroke ? { fill: color, stroke, lw } : { fill: color }
  );
}

function drawMiniRibbonBow(p, rx, ry, rotDeg, scale = 1.0) {
  p.save();
  p.translateRotate(rx, ry, rotDeg, scale, scale);
  // 垂落双燕尾飘带
  for (const sgn of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: rx + sgn * 0.3, y: ry + 0.6 },
        { op: 'Q', cx: rx + sgn * 2.2, cy: ry + 3.0, x: rx + sgn * 3.1, y: ry + 4.9 },
        { op: 'L', x: rx + sgn * 1.9, y: ry + 4.2 },
        { op: 'L', x: rx + sgn * 1.0, y: ry + 5.1 },
        { op: 'Q', cx: rx + sgn * 0.5, cy: ry + 2.8, x: rx, y: ry + 0.9 },
        { op: 'Z' },
      ],
      { fill: SHARED.navyBot, stroke: SHARED.lineOuter, lw: 0.68 }
    );
  }
  // 饱满双翼蝴蝶结
  for (const sgn of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: rx, y: ry - 0.1 },
        { op: 'C', c1x: rx + sgn * 2.6, c1y: ry - 2.9, c2x: rx + sgn * 5.0, c2y: ry - 1.6, x: rx + sgn * 4.4, y: ry + 0.5 },
        { op: 'C', c1x: rx + sgn * 3.9, c1y: ry + 2.4, c2x: rx + sgn * 1.9, c2y: ry + 2.0, x: rx, y: ry + 0.65 },
        { op: 'Z' },
      ],
      {
        grad: {
          type: 'linear',
          x1: rx,
          y1: ry - 2.4,
          x2: rx,
          y2: ry + 2.2,
          stops: [
            { p: 0.0, c: [64, 78, 122, 1] },
            { p: 1.0, c: SHARED.navyBot },
          ],
        },
        stroke: SHARED.lineOuter,
        lw: 0.76,
      }
    );
    p.draw(
      [
        { op: 'M', x: rx + sgn * 1.2, y: ry + 0.15 },
        { op: 'L', x: rx + sgn * 2.9, y: ry + 0.25 },
      ],
      { stroke: [246, 202, 98, 0.85], lw: 0.52 }
    );
  }
  p.draw([{ op: 'OVAL', cx: rx, cy: ry + 0.2, rx: 1.22, ry: 1.22 }], {
    fill: SHARED.goldMid,
    stroke: SHARED.lineOuter,
    lw: 0.65,
  });
  p.draw([{ op: 'OVAL', cx: rx - 0.3, cy: ry - 0.1, rx: 0.42, ry: 0.35 }], {
    fill: [255, 252, 224, 0.9],
  });
  p.restore();
}

function drawPawAt(p, px, py = RIM_Y - 2.2) {
  p.draw([{ op: 'OVAL', cx: px, cy: RIM_Y - 0.5, rx: 4.5, ry: 1.2 }], {
    fill: [24, 28, 46, 0.20],
  });
  const pawOps = [
    { op: 'M', x: px - 3.5, y: py - 1.05 },
    { op: 'Q', cx: px, cy: py - 2.55, x: px + 3.5, y: py - 1.05 },
    { op: 'C', c1x: px + 4.2, c1y: py + 0.2, c2x: px + 3.9, c2y: py + 1.85, x: px + 2.55, y: py + 2.05 },
    { op: 'Q', cx: px + 1.55, cy: py + 2.35, x: px + 1.08, y: py + 1.78 },
    { op: 'Q', cx: px, cy: py + 2.45, x: px - 1.08, y: py + 1.78 },
    { op: 'Q', cx: px - 1.55, cy: py + 2.35, x: px - 2.55, y: py + 2.05 },
    { op: 'C', c1x: px - 3.9, c1y: py + 1.85, c2x: px - 4.2, c2y: py + 0.2, x: px - 3.5, y: py - 1.05 },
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
    lw: 1.0,
  });
  p.draw([{ op: 'OVAL', cx: px, cy: py + 1.08, rx: 2.45, ry: 0.82 }], {
    fill: [255, 134, 154, 0.34],
  });
  p.draw(
    [
      { op: 'M', x: px - 1.12, y: py + 0.55 },
      { op: 'L', x: px - 1.18, y: py + 1.82 },
      { op: 'M', x: px + 1.12, y: py + 0.55 },
      { op: 'L', x: px + 1.18, y: py + 1.82 },
    ],
    { stroke: [158, 98, 110, 0.52], lw: 0.7 }
  );
}

/**
 * 绘制 Pass 3 三姐妹差异化「雪团子幼狐（Mochi Kitsune Pup · Distinct Sister Archetypes）」
 */
function drawMochiKitsunePup(p, sister, frameSpec) {
  const { id, tailSide, tailReach } = sister;
  const { eyeMode, lookX, mouth } = frameSpec;

  p.save();
  p.clip([{ op: 'RRECT', x: 0, y: 0, w: CELL_W, h: RIM_Y, r: 0 }]);

  // 1. 身后探出的蓬松水滴云朵小狐尾（带奶白尾尖波浪分界）
  const tx = CX + tailSide * (id === 'koruri' ? 9.8 : 10.6);
  const ty = RIM_Y - 1.2;
  const tailHeight = id === 'kohina' ? 16.2 : id === 'koruri' ? 13.8 : 15.2;
  const tailOps = [
    { op: 'M', x: tx - tailSide * 2.4, y: ty },
    {
      op: 'C',
      c1x: tx + tailSide * (tailReach * 0.55),
      c1y: ty - 0.8,
      c2x: tx + tailSide * (tailReach * 1.18),
      c2y: ty - 7.5,
      x: tx + tailSide * tailReach,
      y: ty - tailHeight,
    },
    {
      op: 'Q',
      cx: tx + tailSide * (tailReach * 0.88),
      cy: ty - (tailHeight + 3.0),
      x: tx + tailSide * (tailReach * 0.62),
      y: ty - (tailHeight + 1.8),
    },
    {
      op: 'C',
      c1x: tx + tailSide * 2.0,
      c1y: ty - (tailHeight - 0.4),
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
      { op: 'M', x: tx + tailSide * 1.0, y: ty - 20.5 },
      { op: 'L', x: tx + tailSide * (tailReach + 4.0), y: ty - 20.5 },
      { op: 'L', x: tx + tailSide * (tailReach + 4.0), y: ty - (tailHeight - 4.8) },
      {
        op: 'Q',
        cx: tx + tailSide * (tailReach * 0.82),
        cy: ty - (tailHeight - 2.6),
        x: tx + tailSide * (tailReach * 0.52),
        y: ty - (tailHeight - 4.6),
      },
      {
        op: 'Q',
        cx: tx + tailSide * 2.8,
        cy: ty - (tailHeight - 2.4),
        x: tx + tailSide * 1.0,
        y: ty - (tailHeight - 4.2),
      },
      { op: 'Z' },
    ],
    { fill: SHARED.creamTop }
  );
  p.restore();
  p.draw(tailOps, { stroke: SHARED.lineOuter, lw: 1.16 });

  // 2. 差异化耳廓剪影（大妹精神竖耳 / 二妹优雅标准耳 / 三妹一立一垂软萌折耳！）
  const buildUprightEar = (dir, opts = {}) => {
    const baseOutX = CX + dir * (opts.baseOutSpan ?? 13.0);
    const baseOutY = opts.baseOutY ?? 29.6;
    const tipX = CX + dir * (opts.tipSpan ?? 15.0);
    const tipY = opts.tipY ?? 7.6;
    const baseInX = CX + dir * (opts.baseInSpan ?? 3.0);
    const baseInY = opts.baseInY ?? 22.6;
    return {
      dir,
      isLop: false,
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
          c1x: baseOutX + dir * 4.1,
          c1y: baseOutY - 7.8,
          c2x: tipX + dir * 2.8,
          c2y: tipY + 5.4,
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
          c1x: tipX - dir * 5.5,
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

  // 三妹星小璃专属右侧软萌垂耳（先立起半截耳根，再向前外侧软糯折垂！）
  const buildKoruriLopEarRight = () => {
    const baseOps = [
      { op: 'M', x: CX + 4.2, y: 22.8 },
      { op: 'C', c1x: CX + 6.4, c1y: 16.8, c2x: CX + 11.4, c2y: 15.6, x: CX + 14.2, y: 18.2 },
      { op: 'C', c1x: CX + 16.0, c1y: 21.6, c2x: CX + 15.2, c2y: 26.8, x: CX + 12.8, y: 29.8 },
      { op: 'Z' },
    ];
    const flapOps = [
      { op: 'M', x: CX + 7.2, y: 18.4 },
      { op: 'C', c1x: CX + 11.2, c1y: 14.8, c2x: CX + 17.6, c2y: 16.2, x: CX + 20.4, y: 21.6 },
      { op: 'Q', cx: CX + 22.0, cy: 25.0, x: CX + 19.2, y: 26.8 },
      { op: 'C', c1x: CX + 16.2, c1y: 28.4, c2x: CX + 12.4, c2y: 25.2, x: CX + 9.6, y: 21.4 },
      { op: 'Z' },
    ];
    return {
      dir: 1,
      isLop: true,
      baseOps,
      flapOps,
      flapTipX: CX + 19.8,
      flapTipY: 24.8,
    };
  };

  const earL =
    id === 'kohina'
      ? buildUprightEar(-1, { tipSpan: 14.2, tipY: 6.8 })
      : id === 'koruri'
        ? buildUprightEar(-1, { tipSpan: 13.4, tipY: 9.2, baseOutSpan: 12.5 })
        : buildUprightEar(-1, { tipSpan: 15.2, tipY: 7.6 });

  const earR =
    id === 'kohina'
      ? buildUprightEar(1, { tipSpan: 14.2, tipY: 6.8 })
      : id === 'koruri'
        ? buildKoruriLopEarRight()
        : buildUprightEar(1, { tipSpan: 15.2, tipY: 7.6 });

  const headTopY = 21.2;
  const headBotY = 44.8;
  const mochiHeadOps = [
    { op: 'M', x: CX - 2.4, y: headTopY },
    { op: 'Q', cx: CX, cy: headTopY - 0.8, x: CX + 2.4, y: headTopY },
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
      x: CX - 2.4,
      y: headTopY,
    },
    { op: 'Z' },
  ];

  // 三姐妹差异化额罩刘海纹理：
  // - kohina: 元气双峰小太阳刘海
  // - koyuki: 知性优雅斜分刘海（右侧轻垂一缕学霸微卷刘海）
  // - koruri: 软糯圆弧齐眉奶绒罩
  const furMaskOps =
    id === 'koyuki'
      ? [
          { op: 'M', x: CX - 18, y: headTopY - 5 },
          { op: 'L', x: CX + 18, y: headTopY - 5 },
          { op: 'L', x: CX + 18, y: 34.4 },
          { op: 'C', c1x: CX + 14.4, c1y: 33.8, c2x: CX + 11.8, c2y: 28.6, x: CX + 6.4, y: 29.0 },
          // 斜分优等生刘海主束（从左额柔和斜掠至右眉内侧）
          { op: 'Q', cx: CX + 4.4, cy: 31.2, x: CX + 2.2, y: 31.6 },
          { op: 'Q', cx: CX + 2.4, cy: 29.8, x: CX + 0.6, y: 29.6 },
          { op: 'C', c1x: CX - 2.2, c1y: 31.0, c2x: CX - 5.4, c2y: 28.0, x: CX - 7.2, y: 28.2 },
          { op: 'C', c1x: CX - 12.0, c1y: 28.2, c2x: CX - 14.2, c2y: 33.8, x: CX - 18, y: 34.4 },
          { op: 'Z' },
        ]
      : id === 'kohina'
        ? [
            { op: 'M', x: CX - 18, y: headTopY - 5 },
            { op: 'L', x: CX + 18, y: headTopY - 5 },
            { op: 'L', x: CX + 18, y: 34.4 },
            { op: 'C', c1x: CX + 14.2, c1y: 33.8, c2x: CX + 11.6, c2y: 28.2, x: CX + 5.8, y: 28.6 },
            { op: 'Q', cx: CX + 3.4, cy: 30.8, x: CX + 1.5, y: 29.3 },
            { op: 'Q', cx: CX, cy: 31.8, x: CX - 1.5, y: 29.3 },
            { op: 'Q', cx: CX - 3.4, cy: 30.8, x: CX - 5.8, y: 28.6 },
            { op: 'C', c1x: CX - 11.6, c1y: 28.2, c2x: CX - 14.2, c2y: 33.8, x: CX - 18, y: 34.4 },
            { op: 'Z' },
          ]
        : [
            { op: 'M', x: CX - 18, y: headTopY - 5 },
            { op: 'L', x: CX + 18, y: headTopY - 5 },
            { op: 'L', x: CX + 18, y: 34.6 },
            { op: 'C', c1x: CX + 14.2, c1y: 34.0, c2x: CX + 11.4, c2y: 29.0, x: CX + 5.2, y: 29.4 },
            { op: 'Q', cx: CX, cy: 30.8, x: CX - 5.2, y: 29.4 },
            { op: 'C', c1x: CX - 11.4, c1y: 29.0, c2x: CX - 14.2, c2y: 34.0, x: CX - 18, y: 34.6 },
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

  const outlineParts = [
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
  ];

  if (!earR.isLop) {
    outlineParts.push({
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
    });
  } else {
    outlineParts.push({
      ops: earR.baseOps,
      grad: furGrad,
    });
  }

  // 大妹星小绯专属：头顶 Q 弹镂空爱心呆毛（由左右两绺心形弧发合围成真实透明心窗 ♡！）
  if (id === 'kohina') {
    const heartLeftCurl = [
      { op: 'M', x: CX - 0.3, y: headTopY + 0.6 },
      { op: 'C', c1x: CX - 5.8, c1y: headTopY - 2.0, c2x: CX - 6.4, c2y: headTopY - 9.2, x: CX - 2.0, y: headTopY - 9.2 },
      { op: 'Q', cx: CX - 0.2, cy: headTopY - 9.1, x: CX + 0.2, y: headTopY - 7.1 },
      { op: 'Q', cx: CX - 0.9, cy: headTopY - 7.3, x: CX - 1.9, y: headTopY - 7.2 },
      { op: 'C', c1x: CX - 4.1, c1y: headTopY - 7.0, c2x: CX - 3.6, c2y: headTopY - 2.6, x: CX + 0.4, y: headTopY + 0.4 },
      { op: 'Z' },
    ];
    const heartRightCurl = [
      { op: 'M', x: CX - 0.2, y: headTopY + 0.4 },
      { op: 'C', c1x: CX + 3.8, c1y: headTopY - 2.6, c2x: CX + 4.4, c2y: headTopY - 7.2, x: CX + 2.1, y: headTopY - 7.3 },
      { op: 'Q', cx: CX + 1.0, cy: headTopY - 7.4, x: CX + 0.1, y: headTopY - 7.1 },
      { op: 'Q', cx: CX + 0.6, cy: headTopY - 9.2, x: CX + 2.4, y: headTopY - 9.3 },
      { op: 'C', c1x: CX + 6.8, c1y: headTopY - 9.3, c2x: CX + 6.2, c2y: headTopY - 2.0, x: CX + 0.6, y: headTopY + 0.6 },
      { op: 'Z' },
    ];
    const ahogeGrad = {
      type: 'linear',
      x1: CX,
      y1: headTopY - 9.5,
      x2: CX,
      y2: headTopY + 1,
      stops: [
        { p: 0.0, c: [255, 240, 172, 1] },
        { p: 0.55, c: sister.furTop },
        { p: 1.0, c: sister.furMid },
      ],
    };
    outlineParts.push({ ops: heartLeftCurl, grad: ahogeGrad });
    outlineParts.push({ ops: heartRightCurl, grad: ahogeGrad });
  }

  outlineParts.push({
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
      cp.save();
      cp.translateRotate(CX, 29, 0, 1.0, 1.03);
      cp.draw(furMaskOps, { blend: 'multiply', fill: sister.furMulShade });
      cp.restore();

      cp.draw(furMaskOps, { grad: furGrad });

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

      cp.draw([{ op: 'OVAL', cx: CX, cy: headBotY + 0.5, rx: 11.2, ry: 2.4 }], {
        blend: 'multiply',
        fill: [198, 174, 192, 0.34],
      });
    },
  });

  p.drawSeamlessOutline(outlineParts, SHARED.lineOuter, 2.40);

  // 3. 樱粉渐变内耳窝 + 耳毛簇（含三妹右侧折耳的前垂软耳瓣！）
  for (const ear of [earL, earR]) {
    if (ear.isLop) {
      // 先画折耳下方露出的一小弯樱粉内耳窝与奶油耳毛
      p.draw(
        [
          { op: 'M', x: CX + 7.2, y: 21.8 },
          { op: 'Q', cx: CX + 11.8, cy: 19.8, x: CX + 12.6, y: 27.6 },
          { op: 'Q', cx: CX + 9.2, cy: 26.8, x: CX + 7.2, y: 21.8 },
          { op: 'Z' },
        ],
        {
          grad: {
            type: 'linear',
            x1: CX + 11,
            y1: 20,
            x2: CX + 9,
            y2: 28,
            stops: [
              { p: 0.0, c: SHARED.earPinkMid },
              { p: 1.0, c: sister.innerEarDeep },
            ],
          },
        }
      );
      p.draw(
        [
          { op: 'M', x: CX + 12.2, y: 27.8 },
          { op: 'Q', cx: CX + 10.6, cy: 24.4, x: CX + 8.8, y: 24.2 },
          { op: 'Q', cx: CX + 8.0, cy: 25.8, x: CX + 6.8, y: 24.0 },
          { op: 'Q', cx: CX + 8.6, cy: 27.8, x: CX + 12.2, y: 27.8 },
          { op: 'Z' },
        ],
        { fill: SHARED.creamTop }
      );
      // 再叠画向前下方软萌垂落的折耳外瓣（立体折痕阴影 + 流光暖金耳尖！）
      p.draw(
        [
          { op: 'M', x: CX + 8.0, y: 20.6 },
          { op: 'C', c1x: CX + 12.2, c1y: 25.4, c2x: CX + 16.4, c2y: 28.2, x: CX + 19.0, y: 27.2 },
        ],
        { stroke: [92, 108, 156, 0.34], lw: 1.6 }
      );
      p.draw(ear.flapOps, {
        grad: {
          type: 'linear',
          x1: CX + 9,
          y1: 16,
          x2: CX + 20,
          y2: 27,
          stops: [
            { p: 0.0, c: sister.furTop },
            { p: 0.58, c: sister.furMid },
            { p: 1.0, c: sister.furBot },
          ],
        },
        stroke: SHARED.lineOuter,
        lw: 1.24,
      });
      p.save();
      p.clip(ear.flapOps);
      p.draw([{ op: 'OVAL', cx: ear.flapTipX - 1.2, cy: ear.flapTipY - 0.6, rx: 4.8, ry: 4.2 }], {
        grad: {
          type: 'radial',
          cx: ear.flapTipX - 0.6,
          cy: ear.flapTipY - 0.4,
          r: 4.8,
          stops: [
            { p: 0.0, c: sister.earTipGlow },
            { p: 1.0, c: [sister.earTipGlow[0], sister.earTipGlow[1], sister.earTipGlow[2], 0] },
          ],
        },
      });
      p.restore();
      continue;
    }

    const d = ear.dir;
    const inOutX = CX + d * 10.9;
    const inOutY = 27.6;
    const inTipX = ear.tipX - d * 1.6;
    const inTipY = ear.tipY + 3.4;
    const inInX = CX + d * 5.2;
    const inInY = 23.2;
    const innerEarOps = [
      { op: 'M', x: inOutX, y: inOutY },
      {
        op: 'Q',
        cx: (inOutX + inTipX) * 0.5 + d * 1.3,
        cy: (inOutY + inTipY) * 0.5,
        x: inTipX,
        y: inTipY,
      },
      {
        op: 'Q',
        cx: (inTipX + inInX) * 0.5 - d * 1.3,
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

    p.draw(
      [
        { op: 'M', x: CX + d * 11.2, y: 27.9 },
        { op: 'Q', cx: CX + d * 10.5, cy: 24.4, x: CX + d * 9.2, y: 23.8 },
        { op: 'Q', cx: CX + d * 8.8, cy: 25.4, x: CX + d * 8.2, y: 25.6 },
        { op: 'Q', cx: CX + d * 7.7, cy: 23.2, x: CX + d * 6.4, y: 22.8 },
        { op: 'Q', cx: CX + d * 5.7, cy: 23.6, x: CX + d * 5.0, y: 23.5 },
        { op: 'Q', cx: CX + d * 7.8, cy: 27.6, x: CX + d * 11.2, y: 27.9 },
        { op: 'Z' },
      ],
      { fill: SHARED.creamTop }
    );
  }

  // 3B. 头顶与耳畔高辨识度专属配饰（二妹双蝴蝶结 / 三妹星星绒球小睡帽）
  if (id === 'koyuki') {
    drawMiniRibbonBow(p, CX - 11.2, 23.4, -18, 0.96);
    drawMiniRibbonBow(p, CX + 11.2, 23.4, 18, 0.96);
  } else if (id === 'koruri') {
    // 三妹星小璃专属：斜戴在头顶与折耳上方的「星月学院绒球小睡帽」
    const capConeOps = [
      { op: 'M', x: CX - 6.6, y: 21.4 },
      { op: 'C', c1x: CX - 5.2, c1y: 12.4, c2x: CX + 4.4, c2y: 10.6, x: CX + 13.8, y: 16.4 },
      { op: 'Q', cx: CX + 14.6, cy: 17.8, x: CX + 12.8, y: 18.6 },
      { op: 'C', c1x: CX + 9.4, c1y: 17.2, c2x: CX + 6.8, c2y: 19.6, x: CX + 6.6, y: 21.8 },
      { op: 'Z' },
    ];
    p.draw(capConeOps, {
      grad: {
        type: 'linear',
        x1: CX - 5,
        y1: 12,
        x2: CX + 12,
        y2: 22,
        stops: [
          { p: 0.0, c: [64, 78, 126, 1] },
          { p: 0.65, c: SHARED.navyTop },
          { p: 1.0, c: SHARED.navyBot },
        ],
      },
      stroke: SHARED.lineOuter,
      lw: 1.02,
    });
    // 睡帽上的弯月与小星点缀
    drawFourStar(p, CX + 0.6, 16.2, 0.95, SHARED.goldLight);
    p.draw([{ op: 'OVAL', cx: CX + 4.4, cy: 15.2, rx: 0.55, ry: 0.55 }], {
      fill: [152, 238, 255, 0.95],
    });
    // 软绵绵云朵绒边帽檐
    const brimOps = [
      { op: 'M', x: CX - 7.4, y: 21.6 },
      { op: 'Q', cx: CX - 5.2, cy: 19.2, x: CX - 2.6, y: 20.1 },
      { op: 'Q', cx: CX + 0.2, cy: 18.7, x: CX + 3.0, y: 19.9 },
      { op: 'Q', cx: CX + 5.8, cy: 19.0, x: CX + 7.6, y: 21.2 },
      { op: 'Q', cx: CX + 6.8, cy: 23.2, x: CX + 3.6, y: 22.7 },
      { op: 'Q', cx: CX, cy: 23.4, x: CX - 3.6, y: 22.8 },
      { op: 'Q', cx: CX - 6.8, cy: 23.2, x: CX - 7.4, y: 21.6 },
      { op: 'Z' },
    ];
    p.draw(brimOps, {
      fill: SHARED.creamTop,
      stroke: SHARED.lineOuter,
      lw: 0.88,
    });
    // 帽尖垂落的雪白毛绒小球
    const pomX = CX + 14.3;
    const pomY = 17.8;
    p.draw([{ op: 'OVAL', cx: pomX, cy: pomY, rx: 2.55, ry: 2.45 }], {
      grad: {
        type: 'radial',
        cx: pomX - 0.6,
        cy: pomY - 0.6,
        r: 2.8,
        stops: [
          { p: 0.0, c: [255, 255, 255, 1] },
          { p: 0.72, c: SHARED.creamMid },
          { p: 1.0, c: [224, 232, 248, 1] },
        ],
      },
      stroke: SHARED.lineOuter,
      lw: 0.86,
    });
  }

  // 4. 三姐妹专属神态圆豆眉（大妹元气微扬 / 二妹傲娇端庄 / 三妹无辜八字困困眉）
  for (const d of [-1, 1]) {
    const browRot =
      id === 'kohina' ? d * 0.16 : id === 'koyuki' ? d * 0.08 : d * -0.24;
    const browY = id === 'koruri' ? 28.6 : 28.2;
    p.draw([{ op: 'OVAL', cx: CX + d * 4.7, cy: browY, rx: 1.38, ry: 0.80, rot: browRot }], {
      fill: SHARED.creamTop,
    });
  }

  // 5. 径向柔化腮红 + 水光小白点（二妹左眼下方点缀知性小泪痣！）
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
  if (id === 'koyuki') {
    p.draw([{ op: 'OVAL', cx: CX - 8.4, cy: 38.9, rx: 0.42, ry: 0.42 }], {
      fill: [88, 54, 68, 0.92],
    });
  }

  // 6. 幼态宝石星眸（大妹星芒亮瞳 / 二妹紫晶学霸眸 / 三妹半阖困困睡眼！）
  const ey = 34.8;
  const drawFoxJewelEye = (ex, isRight) => {
    const d = isRight ? 1 : -1;
    const scleraOps = [{ op: 'OVAL', cx: ex, cy: ey + 0.15, rx: 3.68, ry: 3.88 }];
    p.draw(scleraOps, { fill: [255, 254, 253, 1] });

    p.save();
    p.clip(scleraOps);
    p.draw([{ op: 'RRECT', x: ex - 4.4, y: ey - 4.2, w: 8.8, h: 2.7, r: 0 }], {
      blend: 'multiply',
      fill: [208, 216, 238, 0.68],
    });

    const ix = ex + lookX;
    const iy = ey + (id === 'koruri' ? 0.52 : 0.25);
    const irisOps = [{ op: 'OVAL', cx: ix, cy: iy, rx: 3.28, ry: 3.68 }];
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
    p.draw([{ op: 'OVAL', cx: ix, cy: iy + 0.12, rx: 1.30, ry: 1.65 }], {
      fill: SHARED.pupil,
    });
    p.restore();
    p.draw(irisOps, { stroke: [36, 26, 52, 0.85], lw: 0.58 });

    // 三妹星小璃专属：软萌半阖困困上眼睑（遮住虹膜上 28%，迷糊睡意拉满！）
    if (id === 'koruri') {
      p.draw(
        [
          { op: 'M', x: ex - 4.2, y: ey - 4.4 },
          { op: 'L', x: ex + 4.2, y: ey - 4.4 },
          { op: 'L', x: ex + 4.2, y: ey - 0.65 },
          { op: 'Q', cx: ex, cy: ey - 1.35, x: ex - 4.2, y: ey - 0.95 },
          { op: 'Z' },
        ],
        { fill: SHARED.creamTop }
      );
    }
    p.restore();

    // 大椭圆主高光 + 右下水滴高光（大妹额外带元气小星芒！）
    const hiY = id === 'koruri' ? iy - 0.72 : iy - 1.42;
    p.draw([{ op: 'OVAL', cx: ix - 1.18, cy: hiY, rx: 1.30, ry: 0.98, rot: -0.25 }], {
      fill: [255, 255, 255, 1],
    });
    p.draw([{ op: 'OVAL', cx: ix + 1.18, cy: iy + 1.42, rx: 0.66, ry: 0.66 }], {
      fill: [255, 255, 255, 1],
    });
    if (id === 'kohina') {
      drawFourStar(p, ix + 1.25, iy - 0.95, 0.58, [255, 250, 196, 0.98]);
    }

    if (id === 'koruri') {
      // 下垂困困睫毛弧线
      p.draw(
        [
          { op: 'M', x: ex - d * 3.55, y: ey - 1.15 },
          { op: 'Q', cx: ex, cy: ey - 1.65, x: ex + d * 3.75, y: ey - 0.45 },
          { op: 'L', x: ex + d * 4.45, y: ey - 0.65 },
        ],
        { stroke: SHARED.lashDark, lw: 1.36 }
      );
    } else {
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
    }
  };

  for (const [ex, isRight] of [[CX - 5.85, false], [CX + 5.85, true]]) {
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

  // 二妹星小雪专属：精致学院派圆框金丝眼镜（清透反光镜片绝不遮挡宝石星眸！）
  if (id === 'koyuki') {
    const gy = ey + 0.22;
    const grx = 4.45;
    const gry = 4.22;
    for (const sgn of [-1, 1]) {
      const gx = CX + sgn * 5.85;
      p.draw([{ op: 'OVAL', cx: gx, cy: gy, rx: grx, ry: gry }], {
        fill: [255, 255, 255, 0.08],
      });
      // 镜片左上清透斜向流光
      p.draw(
        [
          { op: 'M', x: gx - 2.5, y: gy - 1.9 },
          { op: 'L', x: gx - 0.9, y: gy - 3.1 },
          { op: 'M', x: gx - 1.7, y: gy - 1.2 },
          { op: 'L', x: gx - 0.6, y: gy - 2.0 },
        ],
        { stroke: [255, 255, 255, 0.78], lw: 0.68 }
      );
      // 双层精工金丝镜框（暖棕金底衬 + 亮香槟金丝）
      p.draw([{ op: 'OVAL', cx: gx, cy: gy, rx: grx, ry: gry }], {
        stroke: [128, 84, 30, 0.92],
        lw: 1.12,
      });
      p.draw([{ op: 'OVAL', cx: gx, cy: gy, rx: grx, ry: gry }], {
        stroke: [252, 214, 108, 1],
        lw: 0.62,
      });
      // 两侧微探镜腿
      p.draw(
        [
          { op: 'M', x: gx + sgn * grx, y: gy - 0.5 },
          { op: 'L', x: gx + sgn * (grx + 1.5), y: gy - 1.1 },
        ],
        { stroke: [168, 118, 42, 0.95], lw: 0.85 }
      );
    }
    // 中央微拱金丝鼻梁架
    p.draw(
      [
        { op: 'M', x: CX - 1.4, y: gy - 0.45 },
        { op: 'Q', cx: CX, cy: gy - 1.35, x: CX + 1.4, y: gy - 0.45 },
      ],
      { stroke: [168, 118, 42, 0.96], lw: 0.92 }
    );
    p.draw(
      [
        { op: 'M', x: CX - 1.3, y: gy - 0.48 },
        { op: 'Q', cx: CX, cy: gy - 1.32, x: CX + 1.3, y: gy - 0.48 },
      ],
      { stroke: [255, 226, 132, 1], lw: 0.48 }
    );
  }

  // 大妹星小绯专属：横贴鼻梁的暖黄星星小鼻贴（严格落于双瞳内侧净空区 x=CX±1.85, y=35.0..36.4！）
  if (id === 'kohina') {
    p.save();
    p.translateRotate(CX, 35.65, -5);
    p.draw([{ op: 'RRECT', x: CX - 1.85, y: 34.95, w: 3.7, h: 1.42, r: 0.68 }], {
      fill: [255, 243, 178, 0.96],
      stroke: [198, 126, 78, 0.88],
      lw: 0.52,
    });
    p.draw([{ op: 'OVAL', cx: CX, cy: 35.66, rx: 0.45, ry: 0.42 }], {
      fill: [248, 114, 126, 0.92],
    });
    p.restore();
    if (eyeMode === 'happy_arc') {
      drawFourStar(p, CX - 11.4, 30.8, 1.05, SHARED.goldLight, SHARED.goldDark, 0.42);
    }
  }

  // 紧凑倒三角萌系口鼻簇
  const ny = 37.4;
  p.draw(
    [
      { op: 'M', x: CX - 0.88, y: ny - 0.4 },
      { op: 'Q', cx: CX, cy: ny - 0.66, x: CX + 0.88, y: ny - 0.4 },
      { op: 'Q', cx: CX + 0.78, cy: ny + 0.4, x: CX, y: ny + 0.62 },
      { op: 'Q', cx: CX - 0.78, cy: ny + 0.4, x: CX - 0.88, y: ny - 0.4 },
      { op: 'Z' },
    ],
    { fill: SHARED.noseFill }
  );
  p.draw([{ op: 'OVAL', cx: CX - 0.22, cy: ny - 0.18, rx: 0.30, ry: 0.17 }], {
    fill: [255, 226, 232, 0.80],
  });

  const my = 38.85;
  if (mouth === 'smile_open') {
    const mOps = [
      { op: 'M', x: CX - 1.95, y: my - 0.1 },
      { op: 'Q', cx: CX, cy: my - 0.36, x: CX + 1.95, y: my - 0.1 },
      { op: 'C', c1x: CX + 1.85, c1y: my + 2.35, c2x: CX - 1.85, c2y: my + 2.35, x: CX - 1.95, y: my - 0.1 },
      { op: 'Z' },
    ];
    p.draw(mOps, { fill: [212, 84, 108, 1] });
    p.save();
    p.clip(mOps);
    p.draw([{ op: 'OVAL', cx: CX, cy: my + 1.65, rx: 1.5, ry: 1.05 }], {
      fill: [254, 164, 182, 1],
    });
    p.restore();
    p.draw(mOps, { stroke: SHARED.lineFeature, lw: 0.88 });
  } else if (id === 'koruri' && eyeMode === 'blink_closed') {
    // 三妹闭眼打盹时的小圆呼噜嘴 'o'
    p.draw([{ op: 'OVAL', cx: CX, cy: my + 0.45, rx: 0.85, ry: 0.95 }], {
      fill: [224, 106, 128, 0.92],
      stroke: SHARED.lineFeature,
      lw: 0.82,
    });
  } else {
    p.draw(
      [
        { op: 'M', x: CX - 1.92, y: my },
        { op: 'Q', cx: CX - 0.95, cy: my + 1.32, x: CX, y: my + 0.08 },
        { op: 'Q', cx: CX + 0.95, cy: my + 1.32, x: CX + 1.92, y: my },
      ],
      { stroke: SHARED.lineFeature, lw: 0.95 }
    );
  }

  // 大妹星小绯专属：右侧嘴角俏皮探出的雪白小虎牙！
  if (id === 'kohina') {
    const fangTopY = mouth === 'smile_open' ? my - 0.05 : my + 0.35;
    p.draw(
      [
        { op: 'M', x: CX + 0.65, y: fangTopY },
        { op: 'L', x: CX + 1.28, y: fangTopY + 1.38 },
        { op: 'L', x: CX + 1.78, y: fangTopY - 0.05 },
        { op: 'Z' },
      ],
      { fill: [255, 255, 255, 1], stroke: SHARED.lineFeature, lw: 0.56 }
    );
  }

  // 三妹星小璃专属：从鼻尖轻盈鼓起的「幻彩瞌睡小鼻泡」（零遮挡右眼，欢呼帧 Col 3 啪嗒破泡化作小星芒！）
  if (id === 'koruri') {
    if (eyeMode === 'happy_arc') {
      const px = CX + 4.2;
      const py = 39.2;
      p.draw([{ op: 'OVAL', cx: px, cy: py, rx: 2.5, ry: 2.3 }], {
        stroke: [112, 218, 248, 0.86],
        lw: 0.68,
        dash: [1.2, 1.3],
      });
      for (const [dx, dy, c] of [
        [-2.4, -1.9, [126, 228, 255, 0.94]],
        [2.6, -1.5, [248, 192, 255, 0.94]],
        [2.1, 2.0, [126, 228, 255, 0.90]],
      ]) {
        p.draw([{ op: 'OVAL', cx: px + dx, cy: py + dy, rx: 0.58, ry: 0.58 }], { fill: c });
      }
      drawFourStar(p, px + 0.3, py - 0.2, 0.82, SHARED.goldLight);
    } else {
      const br = eyeMode === 'blink_closed' ? 2.45 : 2.08;
      const bx = CX + 3.45 + (eyeMode === 'blink_closed' ? 0.35 : 0);
      const by = 39.45;
      // 鼻尖连接小水滴颈，明确表达「瞌睡鼻泡」而非眼泪
      p.draw(
        [
          { op: 'M', x: CX + 0.85, y: ny + 0.25 },
          { op: 'Q', cx: CX + 2.0, cy: ny + 0.45, x: bx - br * 0.55, y: by - br * 0.55 },
          { op: 'Q', cx: CX + 1.65, cy: ny + 1.25, x: CX + 0.85, y: ny + 0.25 },
          { op: 'Z' },
        ],
        { fill: [214, 242, 255, 0.72], stroke: [112, 198, 244, 0.85], lw: 0.55 }
      );
      p.draw([{ op: 'OVAL', cx: bx, cy: by, rx: br, ry: br * 0.92 }], {
        grad: {
          type: 'radial',
          cx: bx - br * 0.3,
          cy: by - br * 0.3,
          r: br * 1.2,
          stops: [
            { p: 0.0, c: [255, 255, 255, 0.78] },
            { p: 0.58, c: [198, 238, 255, 0.56] },
            { p: 1.0, c: [212, 188, 255, 0.72] },
          ],
        },
        stroke: [112, 198, 244, 0.92],
        lw: 0.72,
      });
      p.draw([{ op: 'OVAL', cx: bx - br * 0.34, cy: by - br * 0.34, rx: br * 0.28, ry: br * 0.18, rot: -0.4 }], {
        fill: [255, 255, 255, 0.94],
      });
    }
  }

  // 7 & 8. 三姐妹各自独立的「框沿专属随身小物 + 三瓣山竹小肉爪」
  if (id === 'kohina') {
    // 颈间藏蓝领结衬底
    p.draw(
      [
        { op: 'M', x: CX - 5.4, y: 42.4 },
        { op: 'Q', cx: CX, cy: 43.5, x: CX + 5.4, y: 42.4 },
        { op: 'L', x: CX + 4.6, y: 43.8 },
        { op: 'Q', cx: CX, cy: 44.7, x: CX - 4.6, y: 43.8 },
        { op: 'Z' },
      ],
      { fill: SHARED.navyTop, stroke: SHARED.lineOuter, lw: 0.68 }
    );

    // 大妹框沿小物：两爪之间软糯粉白的「草莓糯米大福」🍓（与嘴部留出清晰下巴净空，绝不与舌头混淆！）
    const dy = RIM_Y - 0.25;
    p.draw([{ op: 'OVAL', cx: CX, cy: RIM_Y - 0.3, rx: 5.5, ry: 1.05 }], {
      fill: [24, 28, 46, 0.22],
    });
    const mochiOps = [
      { op: 'M', x: CX - 4.8, y: dy - 0.15 },
      { op: 'C', c1x: CX - 5.2, c1y: dy - 3.3, c2x: CX - 2.7, c2y: dy - 4.05, x: CX, y: dy - 3.95 },
      { op: 'C', c1x: CX + 2.7, c1y: dy - 4.05, c2x: CX + 5.2, c2y: dy - 3.3, x: CX + 4.8, y: dy - 0.15 },
      { op: 'Q', cx: CX, cy: dy + 0.25, x: CX - 4.8, y: dy - 0.15 },
      { op: 'Z' },
    ];
    p.draw(mochiOps, {
      grad: {
        type: 'linear',
        x1: CX,
        y1: dy - 4.0,
        x2: CX,
        y2: dy,
        stops: [
          { p: 0.0, c: [255, 254, 253, 1] },
          { p: 0.65, c: [255, 234, 240, 1] },
          { p: 1.0, c: [246, 198, 212, 1] },
        ],
      },
      stroke: SHARED.lineOuter,
      lw: 0.88,
    });
    // 大福中央微斜嵌着的鲜红小草莓 + 翠绿三叶蒂头（清晰分隔白糯米皮与下巴！）
    const bxBerry = CX - 0.35;
    const syBerry = dy - 2.35;
    p.save();
    p.translateRotate(bxBerry, syBerry, -10);
    p.draw(
      [
        { op: 'M', x: bxBerry, y: syBerry - 1.55 },
        { op: 'C', c1x: bxBerry + 2.05, c1y: syBerry - 1.4, c2x: bxBerry + 2.15, c2y: syBerry + 0.85, x: bxBerry, y: syBerry + 1.55 },
        { op: 'C', c1x: bxBerry - 2.15, c1y: syBerry + 0.85, c2x: bxBerry - 2.05, c2y: syBerry - 1.4, x: bxBerry, y: syBerry - 1.55 },
        { op: 'Z' },
      ],
      {
        grad: {
          type: 'radial',
          cx: bxBerry - 0.4,
          cy: syBerry - 0.4,
          r: 2.3,
          stops: [
            { p: 0.0, c: [255, 112, 128, 1] },
            { p: 0.6, c: [236, 42, 68, 1] },
            { p: 1.0, c: [178, 22, 46, 1] },
          ],
        },
        stroke: SHARED.lineOuter,
        lw: 0.68,
      }
    );
    // 鲜明翠绿草莓叶冠
    p.draw(
      [
        { op: 'M', x: bxBerry - 1.85, y: syBerry - 1.3 },
        { op: 'Q', cx: bxBerry - 0.8, cy: syBerry - 2.25, x: bxBerry, y: syBerry - 1.35 },
        { op: 'Q', cx: bxBerry + 0.8, cy: syBerry - 2.25, x: bxBerry + 1.85, y: syBerry - 1.3 },
        { op: 'Q', cx: bxBerry, cy: syBerry - 0.65, x: bxBerry - 1.85, y: syBerry - 1.3 },
        { op: 'Z' },
      ],
      { fill: [68, 188, 96, 1], stroke: SHARED.lineOuter, lw: 0.52 }
    );
    for (const [sx, syDot] of [[-0.55, -0.15], [0.55, -0.15], [0, 0.55]]) {
      p.draw([{ op: 'OVAL', cx: bxBerry + sx, cy: syBerry + syDot, rx: 0.22, ry: 0.28 }], {
        fill: [255, 240, 168, 0.95],
      });
    }
    p.restore();

    drawPawAt(p, CX - 8.6);
    drawPawAt(p, CX + 8.6);
  } else if (id === 'koyuki') {
    // 二妹框沿小物：摊开在框沿上的「樱金精装迷你伴读词典」📖
    const bookBot = RIM_Y - 0.25;
    p.draw([{ op: 'OVAL', cx: CX, cy: RIM_Y - 0.3, rx: 7.5, ry: 1.1 }], {
      fill: [24, 28, 46, 0.22],
    });
    // 深樱紫金边硬壳封面底座
    p.draw(
      [
        { op: 'M', x: CX - 7.0, y: bookBot - 1.3 },
        { op: 'L', x: CX + 7.0, y: bookBot - 1.3 },
        { op: 'L', x: CX + 7.4, y: bookBot },
        { op: 'L', x: CX - 7.4, y: bookBot },
        { op: 'Z' },
      ],
      { fill: [128, 52, 82, 1], stroke: SHARED.lineOuter, lw: 0.78 }
    );
    // 左右微拱翻开的象牙书页
    for (const sgn of [-1, 1]) {
      p.draw(
        [
          { op: 'M', x: CX, y: bookBot - 3.2 },
          { op: 'Q', cx: CX + sgn * 3.4, cy: bookBot - 4.7, x: CX + sgn * 6.5, y: bookBot - 3.4 },
          { op: 'L', x: CX + sgn * 6.8, y: bookBot - 0.95 },
          { op: 'Q', cx: CX + sgn * 3.4, cy: bookBot - 2.1, x: CX, y: bookBot - 0.8 },
          { op: 'Z' },
        ],
        {
          fill: [255, 252, 244, 1],
          stroke: SHARED.lineOuter,
          lw: 0.76,
        }
      );
      // 书页上的精致墨迹排线
      for (const rowDy of [-3.0, -2.15]) {
        p.draw(
          [
            { op: 'M', x: CX + sgn * 1.4, y: bookBot + rowDy },
            { op: 'L', x: CX + sgn * 5.1, y: bookBot + rowDy - 0.2 },
          ],
          { stroke: [136, 110, 134, 0.78], lw: 0.5 }
        );
      }
    }
    // 中缝鎏金书签丝带
    p.draw(
      [
        { op: 'M', x: CX, y: bookBot - 3.2 },
        { op: 'L', x: CX + 0.9, y: bookBot - 0.15 },
      ],
      { stroke: [242, 190, 76, 1], lw: 0.9 }
    );

    drawPawAt(p, CX - 8.9);
    drawPawAt(p, CX + 8.9);
  } else {
    // 三妹框沿小物：垫在下巴与双爪下的软绵绵「星月小云朵抱枕」☁️
    const pyCloud = RIM_Y - 0.25;
    p.draw([{ op: 'OVAL', cx: CX, cy: RIM_Y - 0.3, rx: 10.2, ry: 1.2 }], {
      fill: [24, 28, 46, 0.20],
    });
    const cloudOps = [
      { op: 'M', x: CX - 9.6, y: pyCloud },
      { op: 'C', c1x: CX - 10.6, c1y: pyCloud - 2.8, c2x: CX - 7.8, c2y: pyCloud - 4.4, x: CX - 5.4, y: pyCloud - 3.6 },
      { op: 'C', c1x: CX - 4.0, c1y: pyCloud - 5.5, c2x: CX - 1.2, c2y: pyCloud - 5.8, x: CX, y: pyCloud - 4.6 },
      { op: 'C', c1x: CX + 1.2, c1y: pyCloud - 5.8, c2x: CX + 4.0, c2y: pyCloud - 5.5, x: CX + 5.4, y: pyCloud - 3.6 },
      { op: 'C', c1x: CX + 7.8, c1y: pyCloud - 4.4, c2x: CX + 10.6, c2y: pyCloud - 2.8, x: CX + 9.6, y: pyCloud },
      { op: 'Z' },
    ];
    p.draw(cloudOps, {
      grad: {
        type: 'linear',
        x1: CX,
        y1: pyCloud - 5.5,
        x2: CX,
        y2: pyCloud,
        stops: [
          { p: 0.0, c: [255, 255, 255, 1] },
          { p: 0.65, c: [238, 246, 255, 1] },
          { p: 1.0, c: [206, 224, 248, 1] },
        ],
      },
      stroke: SHARED.lineOuter,
      lw: 0.88,
    });
    // 云朵抱枕中央的小金星刺绣
    drawFourStar(p, CX, pyCloud - 2.1, 0.82, SHARED.goldMid, SHARED.goldDark, 0.36);

    drawPawAt(p, CX - 8.2, RIM_Y - 2.05);
    drawPawAt(p, CX + 8.2, RIM_Y - 2.05);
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

console.log(`✦ Baked Pass 3 distinct fox sisters atlas -> ${OUT_WEBP} (${outW}x${outH}px, ${(fs.statSync(OUT_WEBP).size / 1024).toFixed(1)} KB)`);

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
#import <CoreText/CoreText.h>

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

static void drawLabel(CGContextRef ctx, NSString *text, CGFloat x, CGFloat y, CGFloat size, BOOL bold, CGFloat r, CGFloat g, CGFloat b) {
    NSString *fontName = bold ? @"PingFangSC-Semibold" : @"PingFangSC-Regular";
    CTFontRef font = CTFontCreateWithName((__bridge CFStringRef)fontName, size, NULL);
    CGColorRef color = CGColorCreateGenericRGB(r, g, b, 1.0);
    NSDictionary *attrs = @{
        (__bridge id)kCTFontAttributeName: (__bridge id)font,
        (__bridge id)kCTForegroundColorAttributeName: (__bridge id)color,
    };
    NSAttributedString *astr = [[NSAttributedString alloc] initWithString:text attributes:attrs];
    CTLineRef line = CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)astr);
    CGContextSaveGState(ctx);
    CGContextSetTextPosition(ctx, x, y);
    CTLineDraw(line, ctx);
    CGContextRestoreGState(ctx);
    CFRelease(line);
    CGColorRelease(color);
    CFRelease(font);
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        CGImageRef foxAtlas = loadPNG(argv[1]);
        CGImageRef senaStrip = loadPNG(argv[2]);
        int W = 1720, H = 1120;
        CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
        CGContextRef ctx = CGBitmapContextCreate(NULL, W, H, 8, W * 4, cs, (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
        CGContextSetInterpolationQuality(ctx, kCGInterpolationHigh);

        // 上半区：完整 3x5 三姐妹超清放大检视矩阵（暖米白卡片底）
        CGContextSetRGBFillColor(ctx, 0.969, 0.961, 0.945, 1.0);
        CGContextFillRect(ctx, CGRectMake(0, 520, W, H - 520));

        drawLabel(ctx, @"三只雪团子幼狐妹妹 · Pass 3 差异化人设 3×5 全帧图集", 42, H - 46, 21, YES, 0.16, 0.14, 0.24);

        NSArray *rowTitles1 = @[
            @"大妹 · 星小绯 Kohina（元气馋嘴小太阳 · 暖蜜杏）",
            @"二妹 · 星小雪 Koyuki（知性傲娇优等生 · 樱花粉白）",
            @"三妹 · 星小璃 Koruri（软糯迷糊瞌睡虫 · 晨雾冰蓝）"
        ];
        NSArray *rowTitles2 = @[
            @"心形镂空呆毛 + 星星小鼻贴 + 元气小虎牙 + 怀抱草莓糯米大福",
            @"知性斜分刘海 + 对称学院双蝴蝶结 + 圆框金丝眼镜 & 泪痣 + 摊开伴读小词典",
            @"一立一垂软萌折耳 + 星星绒球小睡帽 + 半阖睡眼 & 瞌睡鼻泡（欢呼破泡）+ 小云朵枕"
        ];
        NSArray *colNames = @[@"Col 0 正视", @"Col 1 左伴读", @"Col 2 右伴读", @"Col 3 连击欢呼", @"Col 4 乖巧眨眼"];

        for (int c = 0; c < 5; c++) {
            drawLabel(ctx, colNames[c], 676 + c * 204, H - 46, 14, YES, 0.36, 0.34, 0.44);
        }

        for (int r = 0; r < 3; r++) {
            CGFloat rowY = H - 206 - r * 172;
            CGRect card = CGRectMake(36, rowY - 10, W - 72, 156);
            CGPathRef cp = CGPathCreateWithRoundedRect(card, 16, 16, NULL);
            CGContextSetRGBFillColor(ctx, 1.0, 0.996, 0.988, 1.0);
            CGContextSetRGBStrokeColor(ctx, 0.86, 0.83, 0.80, 1.0);
            CGContextSetLineWidth(ctx, 1.2);
            CGContextAddPath(ctx, cp);
            CGContextDrawPath(ctx, kCGPathFillStroke);
            CGPathRelease(cp);

            drawLabel(ctx, rowTitles1[r], 56, rowY + 80, 16, YES, 0.16, 0.14, 0.24);
            drawLabel(ctx, rowTitles2[r], 56, rowY + 50, 13, NO, 0.40, 0.36, 0.46);

            for (int c = 0; c < 5; c++) {
                CGFloat cellX = 656 + c * 204;
                CGContextSetRGBStrokeColor(ctx, 0.82, 0.72, 0.78, 0.65);
                CGContextSetLineWidth(ctx, 1.2);
                CGContextMoveToPoint(ctx, cellX - 6, rowY + 16);
                CGContextAddLineToPoint(ctx, cellX + 162, rowY + 16);
                CGContextStrokePath(ctx);

                CGRect src = CGRectMake(c * 112, r * 104, 112, 104);
                drawSubImage(ctx, foxAtlas, src, CGRectMake(cellX, rowY, 156, 145), 0);
            }
        }

        // 下半区：浅色/深色双主题 180x220 实机舞台同框实测（与星奈扒边伴写同框！）
        CGContextSetRGBFillColor(ctx, 0.945, 0.957, 0.976, 1.0);
        CGContextFillRect(ctx, CGRectMake(0, 0, W / 2, 520));
        CGContextSetRGBFillColor(ctx, 0.075, 0.090, 0.133, 1.0);
        CGContextFillRect(ctx, CGRectMake(W / 2, 0, W / 2, 520));

        for (int pane = 0; pane < 2; pane++) {
            CGFloat ox = pane * (W / 2);
            drawLabel(ctx, pane == 0 ? @"浅色桌面 · 180×220 实机伴写态同框（0 像素越界裁切）" : @"深色桌面 · 高频连击欢呼态（Col 3）同框实测",
                ox + 42, 482, 15, YES, pane == 0 ? 0.20 : 0.88, pane == 0 ? 0.22 : 0.90, pane == 0 ? 0.30 : 0.96);

            CGFloat stageX = ox + 250;
            CGFloat stageBottomY = 24;
            CGFloat rimCGY = stageBottomY + 76;

            if (pane == 0) {
                CGContextSetRGBFillColor(ctx, 1.0, 1.0, 1.0, 1.0);
                CGContextSetRGBStrokeColor(ctx, 0.78, 0.82, 0.88, 1.0);
            } else {
                CGContextSetRGBFillColor(ctx, 0.12, 0.15, 0.22, 1.0);
                CGContextSetRGBStrokeColor(ctx, 0.26, 0.32, 0.44, 1.0);
            }
            CGRect boxRect = CGRectMake(stageX - 24, stageBottomY, 408, 76);
            CGPathRef rpath = CGPathCreateWithRoundedRect(boxRect, 16, 16, NULL);
            CGContextAddPath(ctx, rpath);
            CGContextDrawPath(ctx, kCGPathFillStroke);
            CGPathRelease(rpath);

            CGContextSaveGState(ctx);
            CGFloat dash[2] = {6, 5};
            CGContextSetLineDash(ctx, 0, dash, 2);
            CGContextSetRGBStrokeColor(ctx, 0.35, 0.72, 0.96, 0.45);
            CGContextStrokeRect(ctx, CGRectMake(stageX, rimCGY - 84, 360, 440));
            CGContextRestoreGState(ctx);

            CGImageRef senaF0 = CGImageCreateWithImageInRect(senaStrip, CGRectMake(0, 0, 360, 440));
            CGContextDrawImage(ctx, CGRectMake(stageX, rimCGY - 84, 360, 440), senaF0);
            CGImageRelease(senaF0);

            int colLeft = pane == 0 ? 2 : 3;
            int colRight = pane == 0 ? 1 : 3;
            CGFloat s3 = 0.80;
            drawSubImage(ctx, foxAtlas, CGRectMake(colLeft * 112, 2 * 104, 112, 104),
                CGRectMake(stageX + 21.5 * 2 - 56 * s3, rimCGY - 12 * s3, 112 * s3, 104 * s3), 5.5);
            CGFloat s2 = 0.86;
            drawSubImage(ctx, foxAtlas, CGRectMake(colLeft * 112, 1 * 104, 112, 104),
                CGRectMake(stageX + 46.5 * 2 - 56 * s2, rimCGY - 12 * s2, 112 * s2, 104 * s2), 4.0);
            CGFloat s1 = 0.88;
            drawSubImage(ctx, foxAtlas, CGRectMake(colRight * 112, 0 * 104, 112, 104),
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
    '-framework',
    'CoreText',
    compObjc,
    '-o',
    compBin,
  ]);
  execFileSync(compBin, [tmpPng, senaPeekPng, PREVIEW_OUT]);
  fs.rmSync(senaPeekPng, { force: true });
  fs.rmSync(compObjc, { force: true });
  fs.rmSync(compBin, { force: true });
  console.log(`✦ Rendered Pass 3 inspection sheet -> ${PREVIEW_OUT}`);
}

fs.rmSync(tmpPng, { force: true });
