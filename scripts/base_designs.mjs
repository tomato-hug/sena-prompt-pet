export const BASE_DESIGNS = [
  'current',
  'song_altar',
  'celadon_sumeru',
  'lacquer_lotus',
  'walnut_moon',
];

export const BASE_DESIGN_META = {
  song_altar: {
    zh: '宋式翹頭案 · 藤面月台',
    en: 'Song Scroll Altar + Rattan Dais',
    note: '翹頭小案有翹邊、束腰、牙板與四足；腳下是厚藤面木月台，最清雅。',
  },
  celadon_sumeru: {
    zh: '青瓷須彌座 · 香几',
    en: 'Celadon Sumeru + Incense Stand',
    note: '束腰須彌座、蓮瓣與黃銅線；小案為青瓷香几，最有博物館器物感。',
  },
  lacquer_lotus: {
    zh: '朱漆蓮瓣案 · 蓮葉織毯',
    en: 'Lacquer Lotus Altar + Woven Leaf',
    note: '朱漆小案帶蓮瓣牙板與彎腿；腳下是厚織蓮葉毯壓在漆座上，最暖最國潮。',
  },
  walnut_moon: {
    zh: '黑胡桃月洞案 · 八瓣石座',
    en: 'Walnut Moon Gate + Octagonal Stone',
    note: '月洞牙板、方錐腿與黃銅腳；腳下為八瓣石座，最俐落，適合山海星圖。',
  },
};

const C = {
  line: [72, 58, 72, 1],
  shadow: [28, 34, 54, 0.13],
  brass: [190, 148, 78, 1],
  brassLight: [232, 197, 126, 1],
  brassDark: [112, 82, 40, 1],
  jade: [127, 169, 155, 1],
  jadeLight: [215, 237, 229, 1],
  linen: [248, 243, 232, 1],
  linenShade: [222, 212, 196, 1],
  ink: [58, 68, 78, 1],
};

const STOOLS = {
  song_wood: {
    topHi: [235, 215, 178, 1],
    topLo: [203, 174, 132, 1],
    sideHi: [190, 157, 113, 1],
    sideLo: [151, 119, 84, 1],
    leg: [184, 151, 110, 1],
    legDark: [128, 96, 64, 1],
    line: [92, 68, 48, 1],
    rim: C.jade,
    cushion: C.linen,
    cushionShade: C.linenShade,
  },
  celadon_drum: {
    topHi: [219, 240, 231, 1],
    topLo: [127, 169, 155, 1],
    sideHi: [143, 184, 169, 1],
    sideLo: [67, 109, 101, 1],
    leg: [92, 132, 122, 1],
    legDark: [55, 86, 80, 1],
    line: [46, 77, 72, 1],
    rim: C.brass,
    cushion: null,
  },
  lotus_lacquer: {
    topHi: [148, 177, 130, 1],
    topLo: [70, 110, 85, 1],
    sideHi: [91, 129, 98, 1],
    sideLo: [48, 84, 70, 1],
    leg: [56, 88, 72, 1],
    legDark: [38, 63, 54, 1],
    line: [34, 61, 51, 1],
    rim: [214, 170, 95, 1],
    cushion: null,
  },
  walnut_minimal: {
    topHi: [139, 98, 68, 1],
    topLo: [91, 61, 44, 1],
    sideHi: [104, 70, 50, 1],
    sideLo: [58, 39, 30, 1],
    leg: [86, 57, 42, 1],
    legDark: [47, 31, 25, 1],
    line: [38, 26, 22, 1],
    rim: C.brass,
    cushion: null,
  },
};

const TRAYS = {
  song_wood: {
    topHi: [236, 216, 180, 1],
    topLo: [201, 171, 128, 1],
    side: [151, 119, 84, 1],
    inset: [230, 212, 177, 1],
    insetLine: [177, 150, 111, 1],
    pad: C.linen,
    padShade: C.linenShade,
    rim: C.jade,
    line: [100, 74, 50, 1],
    motif: C.jade,
  },
  celadon_drum: {
    topHi: [223, 242, 233, 1],
    topLo: [127, 169, 155, 1],
    side: [67, 109, 101, 1],
    inset: [215, 237, 229, 1],
    insetLine: [146, 184, 170, 1],
    pad: [247, 245, 234, 1],
    padShade: [222, 226, 213, 1],
    rim: C.brass,
    line: [46, 77, 72, 1],
    motif: C.brass,
  },
  lotus_lacquer: {
    topHi: [205, 96, 73, 1],
    topLo: [155, 56, 47, 1],
    side: [103, 34, 31, 1],
    inset: [181, 70, 54, 1],
    insetLine: [220, 127, 92, 1],
    pad: [104, 36, 31, 1],
    padShade: [78, 25, 24, 1],
    rim: [214, 170, 95, 1],
    line: [83, 27, 24, 1],
    motif: [224, 183, 105, 1],
  },
  walnut_minimal: {
    topHi: [141, 99, 69, 1],
    topLo: [88, 58, 42, 1],
    side: [55, 37, 29, 1],
    inset: [119, 82, 57, 1],
    insetLine: [92, 62, 44, 1],
    pad: [63, 49, 42, 1],
    padShade: [47, 36, 31, 1],
    rim: [196, 155, 83, 1],
    line: [38, 26, 22, 1],
    motif: [196, 155, 83, 1],
  },
};

function ellipse(cx, cy, rx, ry) {
  return [{ op: 'OVAL', cx, cy, rx, ry }];
}

function rrect(x, y, w, h, r) {
  return [{ op: 'RRECT', x, y, w, h, r }];
}

function trayTopOps(cx, yTop, wTop, wBot, h, r = 2.8) {
  const topL = cx - wTop * 0.5;
  const topR = cx + wTop * 0.5;
  const botL = cx - wBot * 0.5;
  const botR = cx + wBot * 0.5;
  const yBot = yTop + h;
  return [
    { op: 'M', x: topL + r, y: yTop },
    { op: 'L', x: topR - r, y: yTop },
    { op: 'Q', cx: topR, cy: yTop, x: topR, y: yTop + r },
    { op: 'L', x: botR, y: yBot - r },
    { op: 'Q', cx: botR, cy: yBot, x: botR - r, y: yBot },
    { op: 'L', x: botL + r, y: yBot },
    { op: 'Q', cx: botL, cy: yBot, x: botL, y: yBot - r },
    { op: 'L', x: topL, y: yTop + r },
    { op: 'Q', cx: topL, cy: yTop, x: topL + r, y: yTop },
    { op: 'Z' },
  ];
}

function leg(p, x, y, w, h, splay, fill, stroke, lw = 1.0) {
  p.draw(
    [
      { op: 'M', x: x - w * 0.5, y },
      { op: 'L', x: x + w * 0.5, y },
      { op: 'L', x: x + w * 0.5 + splay, y: y + h },
      { op: 'L', x: x - w * 0.5 + splay, y: y + h },
      { op: 'Z' },
    ],
    { fill, stroke, lw }
  );
}

function wavyLeaf(cx, cy, rx, ry, lobes = 10, amplitude = 0.035) {
  const pts = [];
  const n = lobes * 2;
  for (let i = 0; i < n; i += 1) {
    const angle = (i / n) * Math.PI * 2 - Math.PI * 0.5;
    const radius = 1 + (i % 2 === 0 ? amplitude : -amplitude);
    pts.push([
      cx + Math.cos(angle) * rx * radius,
      cy + Math.sin(angle) * ry * radius,
    ]);
  }
  const ops = [{ op: 'M', x: pts[0][0], y: pts[0][1] }];
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1];
    const cur = pts[i];
    ops.push({
      op: 'Q',
      cx: (prev[0] + cur[0]) * 0.5,
      cy: (prev[1] + cur[1]) * 0.5,
      x: cur[0],
      y: cur[1],
    });
  }
  ops.push({ op: 'Z' });
  return ops;
}

function drawShadow(p, cx, cy, rx, ry, alpha = 0.13) {
  p.draw(ellipse(cx, cy, rx, ry), { fill: [28, 34, 54, alpha] });
}

function drawSongStool(p, cx, seatY, rx, ry, sideH, legH, pressY) {
  const s = STOOLS.song_wood;
  const legTop = seatY + sideH - 0.6;
  leg(p, cx - rx * 0.29, legTop - 1.5, 2.5, legH * 0.88, -1.0, s.legDark, s.line, 0.85);
  leg(p, cx + rx * 0.29, legTop - 1.5, 2.5, legH * 0.88, 1.0, s.legDark, s.line, 0.85);
  leg(p, cx - rx * 0.56, legTop, 3.4, legH, -2.0, s.leg, s.line, 0.95);
  leg(p, cx + rx * 0.56, legTop, 3.4, legH, 2.0, s.leg, s.line, 0.95);

  const sideOps = [
    { op: 'M', x: cx - rx, y: seatY },
    { op: 'Q', cx, cy: seatY + ry * 1.62, x: cx + rx, y: seatY },
    { op: 'L', x: cx + rx, y: seatY + sideH },
    { op: 'Q', cx, cy: seatY + sideH + ry * 1.62, x: cx - rx, y: seatY + sideH },
    { op: 'Z' },
  ];
  p.draw(sideOps, {
    grad: {
      type: 'linear',
      x1: cx,
      y1: seatY,
      x2: cx,
      y2: seatY + sideH,
      stops: [
        { p: 0, c: s.sideHi },
        { p: 1, c: s.sideLo },
      ],
    },
  });
  p.draw(sideOps, { stroke: s.line, lw: 1.05 });

  p.draw(ellipse(cx, seatY, rx, ry), {
    grad: {
      type: 'linear',
      x1: cx,
      y1: seatY - ry,
      x2: cx,
      y2: seatY + ry,
      stops: [
        { p: 0, c: s.topHi },
        { p: 1, c: s.topLo },
      ],
    },
    stroke: s.line,
    lw: 1.15,
  });
  p.draw(ellipse(cx, seatY + 0.8, rx - 5.2, ry - 1.8), {
    fill: s.cushionShade,
    stroke: s.line,
    lw: 0.9,
  });
  p.draw(ellipse(cx, seatY - 0.5, rx - 5.4, ry - 2.1), {
    fill: s.cushion,
    stroke: s.rim,
    lw: 1.0,
  });
  p.draw(
    [
      { op: 'M', x: cx - rx + 9, y: seatY + 1.6 },
      { op: 'Q', cx, cy: seatY + ry - 0.8 + pressY * 0.25, x: cx + rx - 9, y: seatY + 1.6 },
    ],
    { stroke: [127, 169, 155, 0.62], lw: 0.75 }
  );
  p.draw(
    [
      { op: 'M', x: cx - 13, y: seatY - 0.4 },
      { op: 'L', x: cx + 13, y: seatY - 0.4 },
    ],
    { stroke: [206, 196, 178, 0.7], lw: 0.55 }
  );
}

function drawCeladonDrum(p, cx, seatY, rx, ry, sideH, pressY) {
  const s = STOOLS.celadon_drum;
  for (const sgn of [-1, 1]) {
    p.draw(rrect(cx + sgn * rx * 0.62 - 3.1, seatY + sideH - 2.2, 6.2, 6.8, 2.0), {
      fill: s.legDark,
      stroke: s.line,
      lw: 0.85,
    });
    p.draw(rrect(cx + sgn * rx * 0.31 - 2.0, seatY + sideH - 1.2, 4.0, 3.8, 1.2), {
      fill: s.leg,
      stroke: s.line,
      lw: 0.7,
    });
  }

  const drumOps = [
    { op: 'M', x: cx - rx, y: seatY },
    { op: 'C', c1x: cx - rx - 5.0, c1y: seatY + 2.0, c2x: cx - rx - 4.0, c2y: seatY + sideH - 2.0, x: cx - rx * 0.86, y: seatY + sideH },
    { op: 'L', x: cx + rx * 0.86, y: seatY + sideH },
    { op: 'C', c1x: cx + rx + 4.0, c1y: seatY + sideH - 2.0, c2x: cx + rx + 5.0, c2y: seatY + 2.0, x: cx + rx, y: seatY },
    { op: 'Q', cx, cy: seatY + ry * 1.62, x: cx - rx, y: seatY },
    { op: 'Z' },
  ];
  p.draw(drumOps, {
    grad: {
      type: 'linear',
      x1: cx,
      y1: seatY,
      x2: cx,
      y2: seatY + sideH,
      stops: [
        { p: 0, c: s.sideHi },
        { p: 0.55, c: s.topLo },
        { p: 1, c: s.sideLo },
      ],
    },
    stroke: s.line,
    lw: 1.15,
  });
  p.save();
  p.clip(drumOps);
  for (const sgn of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: cx + sgn * 24, y: seatY + 1.2 },
        { op: 'C', c1x: cx + sgn * 18, c1y: seatY + 2.0, c2x: cx + sgn * 17, c2y: seatY + 3.4, x: cx + sgn * 22, y: seatY + 4.2 },
        { op: 'C', c1x: cx + sgn * 26, c1y: seatY + 5.0, c2x: cx + sgn * 30, c2y: seatY + 4.4, x: cx + sgn * 31, y: seatY + 3.2 },
      ],
      { stroke: [215, 237, 229, 0.62], lw: 0.85 }
    );
  }
  p.restore();

  p.draw(ellipse(cx, seatY, rx, ry), {
    grad: {
      type: 'linear',
      x1: cx,
      y1: seatY - ry,
      x2: cx,
      y2: seatY + ry,
      stops: [
        { p: 0, c: s.topHi },
        { p: 1, c: s.topLo },
      ],
    },
    stroke: s.line,
    lw: 1.15,
  });
  p.draw(ellipse(cx, seatY - 0.2, rx - 4.0, ry - 1.6), {
    stroke: s.rim,
    lw: 1.1,
  });
  p.draw(
    [
      { op: 'M', x: cx - 16, y: seatY + 1.0 },
      { op: 'Q', cx: cx - 5, cy: seatY - 4.8, x: cx + 4, y: seatY + 0.2 },
      { op: 'Q', cx: cx + 11, cy: seatY + 3.4, x: cx + 17, y: seatY + 0.6 },
    ],
    { stroke: [235, 248, 241, 0.7 + pressY * 0.05], lw: 0.9 }
  );
}

function drawLotusLeaf(p, cx, seatY, rx, ry, pressY) {
  const s = STOOLS.lotus_lacquer;
  for (let i = 0; i < 12; i += 1) {
    const angle = (i / 12) * Math.PI * 2 - Math.PI * 0.5;
    const px = cx + Math.cos(angle) * (rx + 1.6);
    const py = seatY + 1.4 + Math.sin(angle) * (ry + 1.4);
    p.draw(
      [
        {
          op: 'OVAL',
          cx: px,
          cy: py,
          rx: 7.0,
          ry: 3.4,
          rot: angle + Math.PI * 0.5,
        },
      ],
      { fill: [75, 116, 91, 1], stroke: s.line, lw: 0.8 }
    );
  }
  const leaf = wavyLeaf(cx, seatY + 1.2, rx + 4, ry + 2.2, 12, 0.09);
  p.draw(leaf, {
    grad: {
      type: 'linear',
      x1: cx,
      y1: seatY - ry,
      x2: cx,
      y2: seatY + ry + 4,
      stops: [
        { p: 0, c: s.topHi },
        { p: 0.58, c: s.topLo },
        { p: 1, c: s.sideLo },
      ],
    },
    stroke: s.line,
    lw: 1.15,
  });
  p.save();
  p.clip(leaf);
  for (let i = 0; i < 12; i += 1) {
    const angle = (i / 12) * Math.PI * 2 - Math.PI * 0.5;
    p.draw(
      [
        { op: 'M', x: cx, y: seatY + 1.4 },
        {
          op: 'L',
          x: cx + Math.cos(angle) * (rx + 2) * 0.94,
          y: seatY + 1.4 + Math.sin(angle) * (ry + 1) * 0.94,
        },
      ],
      { stroke: [216, 232, 194, 0.32], lw: 0.55 }
    );
  }
  p.draw(ellipse(cx - 24, seatY - 1.5, 5.8, 1.8), {
    fill: [226, 245, 212, 0.34],
  });
  p.draw(ellipse(cx + 22, seatY + 4.0, 3.6, 1.2), {
    fill: [226, 245, 212, 0.26],
  });
  p.restore();
  p.draw(ellipse(cx, seatY - 0.3, rx - 4, ry - 1.8), {
    stroke: s.rim,
    lw: 0.85,
  });
  p.draw(
    [
      { op: 'M', x: cx - 20, y: seatY + 1.5 },
      { op: 'Q', cx: cx - 6, cy: seatY - 3.8, x: cx + 7, y: seatY + 0.3 },
      { op: 'Q', cx: cx + 15, cy: seatY + 3.0, x: cx + 21, y: seatY + 0.8 },
    ],
    { stroke: [224, 183, 105, 0.48], lw: 0.7 }
  );
}

function drawWalnutStool(p, cx, seatY, rx, ry, sideH, legH) {
  const s = STOOLS.walnut_minimal;
  const legTop = seatY + sideH - 0.5;
  leg(p, cx - rx * 0.31, legTop - 1.4, 2.2, legH * 0.9, -0.8, s.legDark, s.line, 0.8);
  leg(p, cx + rx * 0.31, legTop - 1.4, 2.2, legH * 0.9, 0.8, s.legDark, s.line, 0.8);
  leg(p, cx - rx * 0.57, legTop, 3.0, legH, -1.4, s.leg, s.line, 0.9);
  leg(p, cx + rx * 0.57, legTop, 3.0, legH, 1.4, s.leg, s.line, 0.9);

  const sideOps = [
    { op: 'M', x: cx - rx, y: seatY },
    { op: 'Q', cx, cy: seatY + ry * 1.58, x: cx + rx, y: seatY },
    { op: 'L', x: cx + rx, y: seatY + sideH },
    { op: 'Q', cx, cy: seatY + sideH + ry * 1.58, x: cx - rx, y: seatY + sideH },
    { op: 'Z' },
  ];
  p.draw(sideOps, {
    grad: {
      type: 'linear',
      x1: cx,
      y1: seatY,
      x2: cx,
      y2: seatY + sideH,
      stops: [
        { p: 0, c: s.sideHi },
        { p: 1, c: s.sideLo },
      ],
    },
    stroke: s.line,
    lw: 1.05,
  });
  p.draw(ellipse(cx, seatY, rx, ry), {
    grad: {
      type: 'linear',
      x1: cx,
      y1: seatY - ry,
      x2: cx,
      y2: seatY + ry,
      stops: [
        { p: 0, c: s.topHi },
        { p: 1, c: s.topLo },
      ],
    },
    stroke: s.line,
    lw: 1.15,
  });
  p.draw(ellipse(cx, seatY - 0.2, rx - 3.8, ry - 1.7), {
    stroke: s.rim,
    lw: 1.05,
  });
  p.draw(
    [
      { op: 'M', x: cx - 18, y: seatY + 0.8 },
      { op: 'L', x: cx + 18, y: seatY + 0.8 },
    ],
    { stroke: [230, 190, 118, 0.55], lw: 0.6 }
  );
}

// ── 2026-12 底座重製：小案與地台都必須有厚度、牙板、腿足與接地陰影 ──────────

function lin(x1, y1, x2, y2, stops) {
  return { type: 'linear', x1, y1, x2, y2, stops };
}

function closed(points) {
  const ops = [{ op: 'M', x: points[0][0], y: points[0][1] }];
  for (let i = 1; i < points.length; i += 1) {
    ops.push({ op: 'L', x: points[i][0], y: points[i][1] });
  }
  ops.push({ op: 'Z' });
  return ops;
}

function tableShadow(p, cx, cy) {
  p.draw(ellipse(cx + 1.0, cy + 9.2, 29.0, 3.2), {
    fill: [24, 24, 34, 0.11],
  });
  p.draw(ellipse(cx - 1.0, cy + 8.4, 18.0, 2.0), {
    fill: [24, 24, 34, 0.08],
  });
}

function taperedLeg(p, x, y, w, h, splay, fill, stroke, lw = 0.75) {
  const bw = Math.max(1.55, w * 0.72);
  p.draw(
    [
      { op: 'M', x: x - w * 0.5, y },
      { op: 'L', x: x + w * 0.5, y },
      { op: 'L', x: x + bw * 0.5 + splay, y: y + h },
      { op: 'L', x: x - bw * 0.5 + splay, y: y + h },
      { op: 'Z' },
    ],
    { fill, stroke, lw }
  );
  p.draw(rrect(x - bw * 0.5 + splay - 0.55, y + h - 0.9, bw + 1.1, 1.7, 0.7), {
    fill: [202, 161, 78, 1],
    stroke: [105, 73, 36, 1],
    lw: 0.42,
  });
}

function cabrioleLeg(p, x, y, h, side, fill, stroke, foot = [198, 153, 72, 1]) {
  const s = side;
  const ops = [
    { op: 'M', x: x - 1.45, y: y - 0.2 },
    { op: 'C', c1x: x - 2.2, c1y: y + h * 0.28, c2x: x + s * 1.4, c2y: y + h * 0.54, x: x + s * 1.5, y: y + h * 0.72 },
    { op: 'C', c1x: x + s * 1.6, c1y: y + h * 0.87, c2x: x + s * 0.5, c2y: y + h, x: x + s * 0.5, y: y + h },
    { op: 'L', x: x - 1.6 + s * 0.4, y: y + h },
    { op: 'C', c1x: x - 1.2, c1y: y + h * 0.72, c2x: x - 0.8, c2y: y + h * 0.40, x: x - 1.45, y: y - 0.2 },
    { op: 'Z' },
  ];
  p.draw(ops, { fill, stroke, lw: 0.72 });
  p.draw(rrect(x - 1.8 + s * 0.4, y + h - 1.1, 3.7, 1.8, 0.8), {
    fill: foot,
    stroke: [99, 68, 31, 1],
    lw: 0.42,
  });
}

function drawSongAltar(p, cx, cy, pressY) {
  const topY = cy - 7.1 + pressY * 0.12;
  const w = 64.5;
  const wood = [183, 139, 94, 1];
  const woodHi = [226, 194, 147, 1];
  const woodLo = [134, 94, 59, 1];
  const woodDeep = [91, 61, 40, 1];
  const line = [82, 55, 37, 1];
  const jade = [112, 150, 130, 1];
  tableShadow(p, cx, cy);

  // 四足：前兩足外撇，後兩足只露一點，形成真正家具的站立感。
  taperedLeg(p, cx - 19.0, topY + 5.0, 2.4, 7.4, 1.0, woodDeep, line, 0.62);
  taperedLeg(p, cx + 19.0, topY + 5.0, 2.4, 7.4, -1.0, woodDeep, line, 0.62);
  taperedLeg(p, cx - 28.2, topY + 4.2, 3.0, 9.0, 1.7, woodLo, line, 0.7);
  taperedLeg(p, cx + 28.2, topY + 4.2, 3.0, 9.0, -1.7, woodLo, line, 0.7);

  // 束腰＋云纹牙板，牙板不只是一條厚邊。
  p.draw(
    [
      { op: 'M', x: cx - 27.4, y: topY + 4.1 },
      { op: 'L', x: cx + 27.4, y: topY + 4.1 },
      { op: 'L', x: cx + 25.0, y: topY + 7.1 },
      { op: 'Q', cx: cx + 15.0, cy: topY + 8.1, x: cx + 8.0, y: topY + 7.2 },
      { op: 'Q', cx: cx + 2.0, cy: topY + 10.1, x: cx - 5.5, y: topY + 7.3 },
      { op: 'Q', cx: cx - 14.5, cy: topY + 8.0, x: cx - 25.0, y: topY + 7.0 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, topY + 4, cx, topY + 9, [
        { p: 0, c: [198, 158, 112, 1] },
        { p: 1, c: [129, 88, 54, 1] },
      ]),
      stroke: line,
      lw: 0.86,
    }
  );
  p.draw(
    [
      { op: 'M', x: cx - 19.0, y: topY + 7.6 },
      { op: 'Q', cx: cx - 11.0, cy: topY + 9.1, x: cx - 4.5, y: topY + 7.7 },
      { op: 'Q', cx: cx + 2.3, cy: topY + 9.8, x: cx + 9.0, y: topY + 7.5 },
      { op: 'Q', cx: cx + 15.0, cy: topY + 8.9, x: cx + 20.4, y: topY + 7.3 },
    ],
    { stroke: [239, 214, 169, 0.66], lw: 0.55 }
  );

  // 桌面前緣；比托盤厚，有倒角與木紋。
  p.draw(rrect(cx - w * 0.5, topY + 1.6, w, 5.1, 2.0), {
    grad: lin(cx, topY + 1.6, cx, topY + 6.7, [
      { p: 0, c: [171, 125, 82, 1] },
      { p: 0.58, c: [143, 99, 62, 1] },
      { p: 1, c: [108, 70, 43, 1] },
    ]),
    stroke: line,
    lw: 0.9,
  });
  p.draw(rrect(cx - w * 0.5 + 0.9, topY, w - 1.8, 4.8, 2.0), {
    grad: lin(cx, topY, cx, topY + 4.8, [
      { p: 0, c: woodHi },
      { p: 0.64, c: wood },
      { p: 1, c: [156, 113, 73, 1] },
    ]),
    stroke: line,
    lw: 0.92,
  });
  p.save();
  p.clip(rrect(cx - w * 0.5 + 1.2, topY + 0.4, w - 2.4, 4.0, 1.8));
  for (let i = 0; i < 3; i += 1) {
    const yy = topY + 1.1 + i * 1.35;
    p.draw(
      [
        { op: 'M', x: cx - 29.0, y: yy },
        { op: 'Q', cx: cx - 13.0, cy: yy - 0.65, x: cx + 1.0, y: yy + 0.1 },
        { op: 'Q', cx: cx + 15.0, cy: yy + 0.8, x: cx + 29.0, y: yy - 0.25 },
      ],
      { stroke: [246, 218, 174, i === 1 ? 0.30 : 0.18], lw: 0.46 }
    );
  }
  p.restore();

  // 翹頭：左右各一枚向上翻起的小耳，讓它不是現代托盤。
  for (const s of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: cx + s * 31.4, y: topY + 4.7 },
        { op: 'C', c1x: cx + s * 32.1, c1y: topY + 2.6, c2x: cx + s * 32.9, c2y: topY - 0.6, x: cx + s * 35.2, y: topY - 1.1 },
        { op: 'Q', cx: cx + s * 35.9, cy: topY - 1.25, x: cx + s * 35.5, y: topY + 0.1 },
        { op: 'C', c1x: cx + s * 34.8, c1y: topY + 1.7, c2x: cx + s * 33.0, c2y: topY + 3.1, x: cx + s * 33.0, y: topY + 5.0 },
        { op: 'Z' },
      ],
      { fill: woodHi, stroke: line, lw: 0.76 }
    );
  }
  p.draw(rrect(cx - 14.5, topY + 1.2, 29.0, 2.2, 0.9), {
    fill: [244, 234, 211, 0.78],
    stroke: [180, 146, 94, 0.72],
    lw: 0.42,
  });
  p.draw(
    [
      { op: 'M', x: cx - 9.3, y: topY + 2.4 },
      { op: 'Q', cx: cx - 4.0, cy: topY + 0.7, x: cx - 0.8, y: topY + 2.3 },
      { op: 'Q', cx: cx + 3.4, cy: topY + 3.7, x: cx + 8.1, y: topY + 2.2 },
    ],
    { stroke: jade, lw: 0.58 }
  );
  p.draw(rrect(cx - w * 0.5 + 3.0, topY + 5.1, w - 6.0, 0.65, 0.28), {
    fill: [219, 178, 107, 0.84],
  });
}

function drawCeladonSumeruTable(p, cx, cy, pressY) {
  const topY = cy - 7.4 + pressY * 0.12;
  const w = 61.5;
  const line = [44, 73, 68, 1];
  const brass = [188, 145, 70, 1];
  tableShadow(p, cx, cy);

  // 銅足外撇，前後錯位，避免像一片漂浮的碟子。
  taperedLeg(p, cx - 18.4, topY + 5.2, 2.2, 7.0, 1.0, [73, 112, 103, 1], line, 0.55);
  taperedLeg(p, cx + 18.4, topY + 5.2, 2.2, 7.0, -1.0, [73, 112, 103, 1], line, 0.55);
  cabrioleLeg(p, cx - 27.0, topY + 4.1, 9.2, -1, [81, 120, 109, 1], line, brass);
  cabrioleLeg(p, cx + 27.0, topY + 4.1, 9.2, 1, [81, 120, 109, 1], line, brass);

  // 香几束腰：上大下小再收成小足，側面有明確凹腰。
  p.draw(
    [
      { op: 'M', x: cx - 27.1, y: topY + 3.8 },
      { op: 'L', x: cx + 27.1, y: topY + 3.8 },
      { op: 'C', c1x: cx + 24.5, c1y: topY + 5.1, c2x: cx + 20.5, c2y: topY + 6.1, x: cx + 19.2, y: topY + 7.2 },
      { op: 'L', x: cx - 19.2, y: topY + 7.2 },
      { op: 'C', c1x: cx - 20.5, c1y: topY + 6.1, c2x: cx - 24.5, c2y: topY + 5.1, x: cx - 27.1, y: topY + 3.8 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, topY + 3.7, cx, topY + 7.4, [
        { p: 0, c: [158, 199, 187, 1] },
        { p: 1, c: [72, 112, 103, 1] },
      ]),
      stroke: line,
      lw: 0.82,
    }
  );
  for (const s of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: cx + s * 19.0, y: topY + 4.5 },
        { op: 'Q', cx: cx + s * 21.0, cy: topY + 5.7, x: cx + s * 24.0, y: topY + 4.1 },
      ],
      { stroke: [237, 246, 239, 0.56], lw: 0.48 }
    );
  }

  // 桌面：厚青瓷板，內圈有冰裂與銅線。
  p.draw(rrect(cx - w * 0.5, topY + 1.3, w, 5.3, 2.6), {
    grad: lin(cx, topY + 1.3, cx, topY + 6.6, [
      { p: 0, c: [127, 169, 155, 1] },
      { p: 1, c: [53, 92, 86, 1] },
    ]),
    stroke: line,
    lw: 0.88,
  });
  p.draw(rrect(cx - w * 0.5 + 0.8, topY, w - 1.6, 4.8, 2.5), {
    grad: lin(cx, topY, cx, topY + 4.8, [
      { p: 0, c: [231, 247, 239, 1] },
      { p: 0.58, c: [188, 224, 212, 1] },
      { p: 1, c: [132, 177, 163, 1] },
    ]),
    stroke: line,
    lw: 0.9,
  });
  p.save();
  p.clip(rrect(cx - w * 0.5 + 1.0, topY + 0.5, w - 2.0, 3.9, 2.0));
  p.draw(rrect(cx - 25.6, topY + 0.95, 51.2, 2.9, 1.25), {
    stroke: brass,
    lw: 0.52,
  });
  for (let i = 0; i < 7; i += 1) {
    const x = cx - 25.0 + i * 8.4;
    p.draw(
      [
        { op: 'M', x, y: topY + 0.7 },
        { op: 'L', x: x + (i % 2 ? 3.8 : -3.3), y: topY + 2.6 },
        { op: 'L', x: x + (i % 2 ? 1.6 : -1.1), y: topY + 4.1 },
      ],
      { stroke: [99, 153, 140, 0.45], lw: 0.36 }
    );
  }
  p.draw(rrect(cx - 8.0, topY + 1.5, 16.0, 1.7, 0.75), {
    fill: [222, 241, 231, 0.78],
    stroke: [137, 182, 169, 0.62],
    lw: 0.36,
  });
  p.restore();
  for (const s of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: cx + s * 29.0, y: topY + 2.3 },
        { op: 'Q', cx: cx + s * 31.8, cy: topY + 2.4, x: cx + s * 32.2, y: topY + 0.5 },
        { op: 'Q', cx: cx + s * 31.0, cy: topY - 0.5, x: cx + s * 30.2, y: topY + 1.6 },
      ],
      { stroke: brass, lw: 0.52 }
    );
  }
  p.draw(rrect(cx - w * 0.5 + 2.2, topY + 5.2, w - 4.4, 0.7, 0.3), {
    fill: [209, 163, 85, 0.86],
  });
}

function drawLacquerLotusTable(p, cx, cy, pressY) {
  const topY = cy - 7.2 + pressY * 0.12;
  const w = 63.0;
  const line = [77, 29, 25, 1];
  const gold = [214, 169, 91, 1];
  const red = [161, 57, 47, 1];
  const redHi = [211, 100, 77, 1];
  tableShadow(p, cx, cy);

  // 四條真正的彎腿，前腿在裙擺邊緣向外收，與蓮瓣牙板相接。
  taperedLeg(p, cx - 18.0, topY + 4.7, 2.2, 6.8, 0.7, [103, 34, 31, 1], line, 0.6);
  taperedLeg(p, cx + 18.0, topY + 4.7, 2.2, 6.8, -0.7, [103, 34, 31, 1], line, 0.6);
  cabrioleLeg(p, cx - 27.6, topY + 3.6, 9.8, -1, [126, 38, 34, 1], line, gold);
  cabrioleLeg(p, cx + 27.6, topY + 3.6, 9.8, 1, [126, 38, 34, 1], line, gold);

  // 蓮瓣牙板：五瓣向下，中央一瓣最長。
  const apron = [
    { op: 'M', x: cx - 28.2, y: topY + 3.8 },
    { op: 'L', x: cx + 28.2, y: topY + 3.8 },
    { op: 'Q', cx: cx + 26.0, cy: topY + 6.5, x: cx + 20.3, y: topY + 6.3 },
    { op: 'Q', cx: cx + 18.5, cy: topY + 9.4, x: cx + 12.3, y: topY + 7.1 },
    { op: 'Q', cx: cx + 6.0, cy: topY + 11.1, x: cx, y: topY + 7.6 },
    { op: 'Q', cx: cx - 6.0, cy: topY + 11.1, x: cx - 12.3, y: topY + 7.1 },
    { op: 'Q', cx: cx - 18.5, cy: topY + 9.4, x: cx - 20.3, y: topY + 6.3 },
    { op: 'Q', cx: cx - 26.0, cy: topY + 6.5, x: cx - 28.2, y: topY + 3.8 },
    { op: 'Z' },
  ];
  p.draw(apron, {
    grad: lin(cx, topY + 3.7, cx, topY + 10, [
      { p: 0, c: redHi },
      { p: 0.64, c: red },
      { p: 1, c: [101, 31, 28, 1] },
    ]),
    stroke: line,
    lw: 0.85,
  });
  for (const s of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: cx + s * 20.0, y: topY + 4.6 },
        { op: 'Q', cx: cx + s * 13.0, cy: topY + 6.1, x: cx + s * 4.9, y: topY + 6.4 },
      ],
      { stroke: [245, 198, 112, 0.68], lw: 0.5 }
    );
  }
  p.draw(
    [
      { op: 'M', x: cx - 3.9, y: topY + 7.3 },
      { op: 'Q', cx, cy: topY + 9.8, x: cx + 3.9, y: topY + 7.3 },
    ],
    { stroke: [245, 203, 119, 0.78], lw: 0.58 }
  );

  p.draw(rrect(cx - w * 0.5, topY + 1.4, w, 5.1, 2.1), {
    grad: lin(cx, topY + 1.4, cx, topY + 6.5, [
      { p: 0, c: [146, 46, 39, 1] },
      { p: 1, c: [91, 26, 26, 1] },
    ]),
    stroke: line,
    lw: 0.88,
  });
  p.draw(rrect(cx - w * 0.5 + 0.7, topY, w - 1.4, 4.7, 2.1), {
    grad: lin(cx, topY, cx, topY + 4.7, [
      { p: 0, c: [224, 118, 88, 1] },
      { p: 0.56, c: [180, 70, 54, 1] },
      { p: 1, c: [135, 42, 40, 1] },
    ]),
    stroke: line,
    lw: 0.9,
  });
  p.save();
  p.clip(rrect(cx - w * 0.5 + 1.0, topY + 0.4, w - 2.0, 4.0, 1.8));
  p.draw(rrect(cx - 27.0, topY + 0.9, 54.0, 2.8, 1.2), {
    stroke: gold,
    lw: 0.5,
  });
  p.draw(
    [
      { op: 'M', x: cx - 22.0, y: topY + 2.8 },
      { op: 'Q', cx: cx - 11.0, cy: topY + 0.8, x: cx + 0.5, y: topY + 2.8 },
      { op: 'Q', cx: cx + 11.0, cy: topY + 4.5, x: cx + 22.0, y: topY + 2.7 },
    ],
    { stroke: [247, 207, 127, 0.56], lw: 0.55 }
  );
  for (let i = 0; i < 5; i += 1) {
    const x = cx - 17.8 + i * 8.9;
    p.draw(
      [
        { op: 'M', x, y: topY + 1.9 },
        { op: 'Q', cx: x + 1.8, cy: topY + 0.8, x: x + 3.6, y: topY + 1.9 },
      ],
      { stroke: [249, 215, 143, 0.5], lw: 0.38 }
    );
  }
  p.restore();
  p.draw(rrect(cx - w * 0.5 + 2.4, topY + 5.1, w - 4.8, 0.7, 0.3), {
    fill: [235, 189, 104, 0.9],
  });
}

function drawWalnutMoonTable(p, cx, cy, pressY) {
  const topY = cy - 7.3 + pressY * 0.12;
  const w = 65.0;
  const line = [31, 23, 20, 1];
  const brass = [198, 153, 78, 1];
  tableShadow(p, cx, cy);

  taperedLeg(p, cx - 18.4, topY + 4.8, 2.3, 7.4, 0.8, [52, 35, 28, 1], line, 0.6);
  taperedLeg(p, cx + 18.4, topY + 4.8, 2.3, 7.4, -0.8, [52, 35, 28, 1], line, 0.6);
  taperedLeg(p, cx - 28.4, topY + 3.9, 2.9, 9.8, 1.3, [79, 52, 39, 1], line, 0.7);
  taperedLeg(p, cx + 28.4, topY + 3.9, 2.9, 9.8, -1.3, [79, 52, 39, 1], line, 0.7);

  // 月洞牙板：中央挖出拱形，邊緣以黃銅勾出，讀得出「月洞門」。
  p.draw(
    [
      { op: 'M', x: cx - 29.6, y: topY + 3.9 },
      { op: 'L', x: cx + 29.6, y: topY + 3.9 },
      { op: 'L', x: cx + 26.8, y: topY + 7.4 },
      { op: 'Q', cx: cx + 13.0, cy: topY + 7.2, x: cx + 10.8, y: topY + 7.2 },
      { op: 'Q', cx: cx + 7.0, cy: topY + 10.4, x: cx, y: topY + 10.4 },
      { op: 'Q', cx: cx - 7.0, cy: topY + 10.4, x: cx - 10.8, y: topY + 7.2 },
      { op: 'Q', cx: cx - 13.0, cy: topY + 7.2, x: cx - 26.8, y: topY + 7.4 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, topY + 3.8, cx, topY + 10.2, [
        { p: 0, c: [112, 75, 54, 1] },
        { p: 1, c: [44, 29, 23, 1] },
      ]),
      stroke: line,
      lw: 0.85,
    }
  );
  p.draw(
    [
      { op: 'M', x: cx - 9.4, y: topY + 7.25 },
      { op: 'Q', cx: cx - 6.4, cy: topY + 9.8, x: cx, y: topY + 9.8 },
      { op: 'Q', cx: cx + 6.4, cy: topY + 9.8, x: cx + 9.4, y: topY + 7.25 },
    ],
    { stroke: brass, lw: 0.72 }
  );
  p.draw(
    [
      { op: 'M', x: cx - 25.2, y: topY + 5.1 },
      { op: 'Q', cx: cx - 15.0, cy: topY + 6.2, x: cx - 11.3, y: topY + 6.4 },
    ],
    { stroke: [225, 184, 110, 0.6], lw: 0.42 }
  );

  p.draw(rrect(cx - w * 0.5, topY + 1.2, w, 5.3, 2.0), {
    grad: lin(cx, topY + 1.2, cx, topY + 6.5, [
      { p: 0, c: [91, 61, 44, 1] },
      { p: 1, c: [48, 31, 24, 1] },
    ]),
    stroke: line,
    lw: 0.9,
  });
  p.draw(rrect(cx - w * 0.5 + 0.7, topY, w - 1.4, 4.8, 1.9), {
    grad: lin(cx, topY, cx, topY + 4.8, [
      { p: 0, c: [150, 107, 74, 1] },
      { p: 0.56, c: [104, 70, 49, 1] },
      { p: 1, c: [70, 46, 34, 1] },
    ]),
    stroke: line,
    lw: 0.92,
  });
  p.save();
  p.clip(rrect(cx - w * 0.5 + 1.0, topY + 0.4, w - 2.0, 4.0, 1.8));
  for (let i = 0; i < 4; i += 1) {
    const yy = topY + 1.0 + i * 0.9;
    p.draw(
      [
        { op: 'M', x: cx - 28.0, y: yy },
        { op: 'Q', cx: cx - 9.0, cy: yy - 0.55, x: cx + 3.0, y: yy + 0.15 },
        { op: 'Q', cx: cx + 16.0, cy: yy + 0.8, x: cx + 28.0, y: yy - 0.2 },
      ],
      { stroke: [211, 169, 119, i === 1 ? 0.24 : 0.12], lw: 0.42 }
    );
  }
  p.restore();
  p.draw(rrect(cx - 12.0, topY + 1.35, 24.0, 2.0, 0.8), {
    fill: [41, 28, 22, 0.96],
    stroke: brass,
    lw: 0.48,
  });
  drawCloudMotif(
    p,
    cx,
    topY + 2.35,
    { motif: [221, 180, 106, 0.78] },
    9.5
  );
  p.draw(rrect(cx - w * 0.5 + 2.0, topY + 5.1, w - 4.0, 0.65, 0.28), {
    fill: [219, 172, 93, 0.88],
  });
}

function drawSongRattanDais(p, cx, cy, pressY) {
  const sink = pressY * 0.38;
  const ty = cy + 1.0 + sink;
  const rx = 50.5;
  const ry = 10.0;
  const line = [75, 52, 36, 1];
  drawShadow(p, cx, cy + 23.2, 60.5, 8.2, 0.17);
  drawShadow(p, cx, cy + 20.6, 42.0, 5.2, 0.10);

  for (const s of [-1, 1]) {
    taperedLeg(p, cx + s * 31.4, ty + 12.2, 4.0, 5.8, s * 1.1, [116, 79, 49, 1], line, 0.7);
    taperedLeg(p, cx + s * 15.0, ty + 12.6, 3.4, 4.6, s * 0.5, [101, 68, 42, 1], line, 0.62);
  }

  // 下層木框，讓藤面不是直接漂在地上。
  p.draw(
    [
      { op: 'M', x: cx - rx + 2.0, y: ty + 8.2 },
      { op: 'Q', cx, cy: ty + 18.4, x: cx + rx - 2.0, y: ty + 8.2 },
      { op: 'L', x: cx + rx - 2.0, y: ty + 12.1 },
      { op: 'Q', cx, cy: ty + 21.7, x: cx - rx + 2.0, y: ty + 12.1 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, ty + 8, cx, ty + 13, [
        { p: 0, c: [151, 111, 72, 1] },
        { p: 1, c: [92, 62, 41, 1] },
      ]),
      stroke: line,
      lw: 0.9,
    }
  );
  p.draw(
    [
      { op: 'M', x: cx - rx + 4.0, y: ty + 10.7 },
      { op: 'Q', cx, cy: ty + 20.0, x: cx + rx - 4.0, y: ty + 10.7 },
    ],
    { stroke: [204, 163, 98, 0.7], lw: 0.62 }
  );

  // 厚側框
  p.draw(
    [
      { op: 'M', x: cx - rx, y: ty },
      { op: 'Q', cx, cy: ty + ry * 1.62, x: cx + rx, y: ty },
      { op: 'L', x: cx + rx - 1.2, y: ty + 8.5 },
      { op: 'Q', cx, cy: ty + 8.5 + ry * 1.62, x: cx - rx + 1.2, y: ty + 8.5 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, ty, cx, ty + 9, [
        { p: 0, c: [188, 146, 96, 1] },
        { p: 0.55, c: [150, 108, 68, 1] },
        { p: 1, c: [103, 68, 44, 1] },
      ]),
      stroke: line,
      lw: 1.0,
    }
  );
  p.draw(
    [
      { op: 'M', x: cx - rx + 5.0, y: ty + 6.0 },
      { op: 'Q', cx, cy: ty + 6.0 + ry * 1.26, x: cx + rx - 5.0, y: ty + 6.0 },
    ],
    { stroke: [229, 191, 129, 0.7], lw: 0.62 }
  );

  // 藤面：真正的編織格，不是一片純色橢圓。
  p.draw(ellipse(cx, ty, rx - 1.0, ry), {
    grad: lin(cx, ty - ry, cx, ty + ry, [
      { p: 0, c: [239, 219, 176, 1] },
      { p: 0.58, c: [218, 190, 142, 1] },
      { p: 1, c: [180, 146, 99, 1] },
    ]),
    stroke: line,
    lw: 1.1,
  });
  p.save();
  p.clip(ellipse(cx, ty, rx - 2.0, ry - 1.2));
  for (let i = -7; i <= 7; i += 1) {
    const x = cx + i * 7.0;
    p.draw(
      [
        { op: 'M', x: x - 4.6, y: ty - 8.4 },
        { op: 'L', x: x + 4.8, y: ty + 8.8 },
      ],
      { stroke: [154, 117, 74, i % 2 ? 0.32 : 0.2], lw: 0.5 }
    );
    p.draw(
      [
        { op: 'M', x: x - 4.8, y: ty + 8.2 },
        { op: 'L', x: x + 4.4, y: ty - 8.5 },
      ],
      { stroke: [251, 237, 204, i % 2 ? 0.33 : 0.2], lw: 0.44 }
    );
  }
  p.draw(ellipse(cx, ty + 0.4, rx - 6.0, ry - 2.0), {
    stroke: [112, 151, 129, 0.84],
    lw: 0.78,
  });
  p.draw(ellipse(cx, ty + 0.9, rx - 10.0, ry - 3.2), {
    stroke: [245, 228, 187, 0.54],
    lw: 0.45,
  });
  p.restore();
  p.draw(ellipse(cx, ty + 0.1, rx - 1.2, ry - 0.5), {
    stroke: [232, 198, 137, 0.8],
    lw: 0.56,
  });
  for (const s of [-1, 1]) {
    p.draw(ellipse(cx + s * (rx - 1.2), ty + 3.0, 2.1, 1.8), {
      fill: [210, 169, 91, 1],
      stroke: [103, 73, 37, 1],
      lw: 0.5,
    });
  }
}

function drawCeladonSumeruDais(p, cx, cy, pressY) {
  const sink = pressY * 0.34;
  const ty = cy + 0.7 + sink;
  const rx = 52.0;
  const ry = 10.4;
  const line = [42, 72, 67, 1];
  const brass = [199, 156, 80, 1];
  drawShadow(p, cx, cy + 23.5, 62.0, 8.4, 0.18);
  drawShadow(p, cx, cy + 21.0, 44.0, 5.4, 0.10);

  // 底層小足，須彌座不是實心一坨。
  for (const s of [-1, 1]) {
    p.draw(rrect(cx + s * 34.0 - 3.1, ty + 16.3, 6.2, 4.8, 1.5), {
      fill: [65, 102, 95, 1],
      stroke: line,
      lw: 0.72,
    });
    p.draw(rrect(cx + s * 34.0 - 2.4, ty + 19.3, 4.8, 1.2, 0.5), {
      fill: brass,
      stroke: [104, 73, 35, 1],
      lw: 0.38,
    });
  }

  // 下梟：寬厚的反疊線腳。
  p.draw(
    [
      { op: 'M', x: cx - 51.0, y: ty + 10.9 },
      { op: 'Q', cx, cy: ty + 11.0 + ry * 1.58, x: cx + 51.0, y: ty + 10.9 },
      { op: 'L', x: cx + 47.0, y: ty + 17.4 },
      { op: 'Q', cx, cy: ty + 17.4 + ry * 1.5, x: cx - 47.0, y: ty + 17.4 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, ty + 10.5, cx, ty + 18.2, [
        { p: 0, c: [154, 194, 182, 1] },
        { p: 0.55, c: [103, 147, 136, 1] },
        { p: 1, c: [62, 100, 93, 1] },
      ]),
      stroke: line,
      lw: 0.95,
    }
  );

  // 束腰：明顯內收，帶蓮瓣。
  p.draw(
    [
      { op: 'M', x: cx - 44.0, y: ty + 5.4 },
      { op: 'C', c1x: cx - 40.0, c1y: ty + 7.2, c2x: cx - 38.0, c2y: ty + 8.2, x: cx - 38.0, y: ty + 10.5 },
      { op: 'L', x: cx + 38.0, y: ty + 10.5 },
      { op: 'C', c1x: cx + 38.0, c1y: ty + 8.2, c2x: cx + 40.0, c2y: ty + 7.2, x: cx + 44.0, y: ty + 5.4 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, ty + 5.2, cx, ty + 10.8, [
        { p: 0, c: [82, 126, 116, 1] },
        { p: 1, c: [48, 84, 79, 1] },
      ]),
      stroke: line,
      lw: 0.82,
    }
  );
  for (let i = 0; i < 7; i += 1) {
    const x = cx - 31.5 + i * 10.5;
    p.draw(
      [
        { op: 'M', x: x - 4.0, y: ty + 10.1 },
        { op: 'Q', cx: x, cy: ty + 6.1, x: x + 4.0, y: ty + 10.1 },
        { op: 'Q', cx: x, cy: ty + 8.7, x: x - 4.0, y: ty + 10.1 },
      ],
      { fill: [155, 200, 186, 0.82], stroke: [58, 99, 91, 0.86], lw: 0.42 }
    );
    p.draw(ellipse(x, ty + 6.7, 1.1, 0.62), {
      fill: [227, 241, 226, 0.78],
    });
  }
  p.draw(
    [
      { op: 'M', x: cx - 44.5, y: ty + 5.7 },
      { op: 'Q', cx, cy: ty + 6.8 + ry * 0.95, x: cx + 44.5, y: ty + 5.7 },
    ],
    { stroke: brass, lw: 0.72 }
  );

  // 上枋與頂面
  p.draw(
    [
      { op: 'M', x: cx - rx, y: ty },
      { op: 'Q', cx, cy: ty + ry * 1.62, x: cx + rx, y: ty },
      { op: 'L', x: cx + 44.0, y: ty + 5.4 },
      { op: 'Q', cx, cy: ty + 5.4 + ry * 1.54, x: cx - 44.0, y: ty + 5.4 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, ty, cx, ty + 5.8, [
        { p: 0, c: [196, 228, 216, 1] },
        { p: 0.58, c: [116, 163, 151, 1] },
        { p: 1, c: [69, 111, 102, 1] },
      ]),
      stroke: line,
      lw: 1.0,
    }
  );
  p.draw(ellipse(cx, ty, rx, ry), {
    grad: lin(cx, ty - ry, cx, ty + ry, [
      { p: 0, c: [231, 248, 238, 1] },
      { p: 0.56, c: [178, 219, 205, 1] },
      { p: 1, c: [112, 164, 150, 1] },
    ]),
    stroke: line,
    lw: 1.1,
  });
  p.save();
  p.clip(ellipse(cx, ty, rx - 1.4, ry - 0.8));
  p.draw(ellipse(cx, ty - 0.4, rx - 5.3, ry - 2.2), {
    stroke: brass,
    lw: 0.8,
  });
  p.draw(ellipse(cx, ty - 0.1, rx - 10.5, ry - 3.8), {
    stroke: [92, 148, 136, 0.52],
    lw: 0.55,
  });
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2 + 0.2;
    const x = cx + Math.cos(a) * (rx - 10);
    const y = ty + Math.sin(a) * (ry - 3);
    p.draw(
      [
        { op: 'M', x, y },
        { op: 'L', x: x + (i % 2 ? 4.2 : -3.4), y: y + (i % 3 ? 1.7 : -1.5) },
        { op: 'L', x: x + (i % 2 ? 1.6 : 2.5), y: y + (i % 3 ? 3.4 : 1.9) },
      ],
      { stroke: [91, 147, 133, 0.48], lw: 0.42 }
    );
  }
  p.restore();
  p.draw(
    [
      { op: 'M', x: cx - 28.0, y: ty + 4.4 },
      { op: 'Q', cx: cx - 10.0, cy: ty + 9.2, x: cx + 2.0, y: ty + 4.0 },
      { op: 'Q', cx: cx + 15.0, cy: ty + 0.4, x: cx + 28.0, y: ty + 3.8 },
    ],
    { stroke: [238, 250, 241, 0.54], lw: 0.7 }
  );
}

function drawLotusWovenDais(p, cx, cy, pressY) {
  const sink = pressY * 0.36;
  const ty = cy + 1.0 + sink;
  const rx = 53.0;
  const ry = 10.6;
  const line = [49, 76, 58, 1];
  const gold = [216, 169, 87, 1];
  drawShadow(p, cx, cy + 23.5, 62.5, 8.5, 0.18);
  drawShadow(p, cx, cy + 21.1, 46.0, 5.5, 0.10);

  // 朱漆底座與黃銅小足
  for (const s of [-1, 1]) {
    taperedLeg(p, cx + s * 33.0, ty + 16.2, 4.2, 5.0, s * 0.9, [108, 32, 29, 1], [72, 25, 23, 1], 0.65);
  }
  p.draw(
    [
      { op: 'M', x: cx - 47.5, y: ty + 9.8 },
      { op: 'Q', cx, cy: ty + 9.8 + ry * 1.58, x: cx + 47.5, y: ty + 9.8 },
      { op: 'L', x: cx + 43.0, y: ty + 16.7 },
      { op: 'Q', cx, cy: ty + 16.7 + ry * 1.48, x: cx - 43.0, y: ty + 16.7 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, ty + 9.5, cx, ty + 17.2, [
        { p: 0, c: [169, 67, 53, 1] },
        { p: 0.62, c: [124, 39, 35, 1] },
        { p: 1, c: [82, 27, 27, 1] },
      ]),
      stroke: [67, 26, 23, 1],
      lw: 0.95,
    }
  );
  p.draw(
    [
      { op: 'M', x: cx - 43.0, y: ty + 12.8 },
      { op: 'Q', cx, cy: ty + 12.8 + ry * 1.42, x: cx + 43.0, y: ty + 12.8 },
    ],
    { stroke: gold, lw: 0.72 }
  );

  // 厚織蓮葉：外圈是厚氈邊，不是一片薄葉。
  const leaf = wavyLeaf(cx, ty, rx, ry, 13, 0.065);
  p.draw(leaf, {
    grad: lin(cx, ty - ry - 2, cx, ty + ry + 4, [
      { p: 0, c: [134, 170, 115, 1] },
      { p: 0.54, c: [78, 126, 89, 1] },
      { p: 1, c: [48, 90, 66, 1] },
    ]),
    stroke: line,
    lw: 1.12,
  });
  // 氈邊側面
  p.draw(
    [
      { op: 'M', x: cx - rx - 2.0, y: ty + 1.3 },
      { op: 'Q', cx, cy: ty + 1.3 + ry * 1.78, x: cx + rx + 2.0, y: ty + 1.3 },
      { op: 'L', x: cx + rx - 1.0, y: ty + 7.0 },
      { op: 'Q', cx, cy: ty + 7.0 + ry * 1.66, x: cx - rx + 1.0, y: ty + 7.0 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, ty + 1, cx, ty + 7.6, [
        { p: 0, c: [88, 134, 94, 1] },
        { p: 1, c: [51, 92, 66, 1] },
      ]),
      stroke: line,
      lw: 0.92,
    }
  );
  for (let i = 0; i < 11; i += 1) {
    const x = cx - 44.0 + i * 8.8;
    p.draw(
      [
        { op: 'M', x: x - 2.0, y: ty + 2.3 },
        { op: 'L', x: x + 2.4, y: ty + 6.1 },
      ],
      { stroke: [171, 197, 142, i % 2 ? 0.42 : 0.27], lw: 0.44 }
    );
  }
  p.draw(
    [
      { op: 'M', x: cx - rx + 1.0, y: ty + 2.4 },
      { op: 'Q', cx, cy: ty + 2.4 + ry * 1.66, x: cx + rx - 1.0, y: ty + 2.4 },
    ],
    { stroke: gold, lw: 0.8 }
  );
  p.save();
  p.clip(leaf);
  // 葉脈：中央葉柄向十二瓣放射，保留織物感。
  for (let i = 0; i < 13; i += 1) {
    const a = (i / 13) * Math.PI * 2 - Math.PI * 0.5;
    p.draw(
      [
        { op: 'M', x: cx + Math.cos(a) * 4.0, y: ty + 1.2 + Math.sin(a) * 1.6 },
        { op: 'Q', cx: cx + Math.cos(a + 0.06) * 26.0, cy: ty + 1.2 + Math.sin(a + 0.06) * 7.3, x: cx + Math.cos(a) * (rx - 4.0), y: ty + 1.2 + Math.sin(a) * (ry - 1.4) },
      ],
      { stroke: [207, 229, 168, 0.28], lw: 0.45 }
    );
  }
  p.draw(ellipse(cx, ty + 0.7, 8.0, 3.0), {
    fill: [55, 100, 67, 0.78],
    stroke: [33, 73, 51, 0.86],
    lw: 0.54,
  });
  p.draw(ellipse(cx - 2.0, ty - 0.5, 3.2, 1.1), {
    fill: [168, 199, 137, 0.36],
  });
  p.restore();
  p.draw(leaf, { stroke: gold, lw: 0.56 });
  for (const s of [-1, 1]) {
    drawJadeLotusPetal(p, cx + s * 37.0, ty + 3.0, s);
  }
}

function drawJadeLotusPetal(p, x, y, side) {
  p.draw(
    [
      { op: 'M', x, y: y - 2.7 },
      { op: 'Q', cx: x + side * 5.1, cy: y - 2.4, x: x + side * 4.2, y: y + 1.4 },
      { op: 'Q', cx: x + side * 2.0, cy: y + 3.8, x, y: y + 2.1 },
      { op: 'Q', cx: x - side * 1.7, cy: y + 2.0, x, y: y - 2.7 },
      { op: 'Z' },
    ],
    { fill: [185, 210, 157, 0.9], stroke: [74, 106, 66, 0.9], lw: 0.48 }
  );
  p.draw(ellipse(x + side * 1.6, y + 0.1, 1.1, 0.55, 0), {
    fill: [229, 239, 192, 0.55],
  });
}

function octagonPoints(cx, cy, rx, ry) {
  const k = 0.42;
  return [
    [cx - rx * k, cy - ry],
    [cx + rx * k, cy - ry],
    [cx + rx, cy - ry * k],
    [cx + rx, cy + ry * k],
    [cx + rx * k, cy + ry],
    [cx - rx * k, cy + ry],
    [cx - rx, cy + ry * k],
    [cx - rx, cy - ry * k],
  ];
}

function drawWalnutOctagonDais(p, cx, cy, pressY) {
  const sink = pressY * 0.33;
  const ty = cy + 0.7 + sink;
  const rx = 52.0;
  const ry = 10.8;
  const line = [40, 31, 27, 1];
  const brass = [204, 159, 82, 1];
  const top = octagonPoints(cx, ty, rx, ry);
  const lowerTop = octagonPoints(cx, ty + 8.0, rx - 2.5, ry - 0.9);
  drawShadow(p, cx, cy + 23.8, 61.5, 8.6, 0.18);
  drawShadow(p, cx, cy + 21.0, 45.0, 5.4, 0.10);

  for (const s of [-1, 1]) {
    p.draw(rrect(cx + s * 35.2 - 3.0, ty + 17.0, 6.0, 4.4, 1.2), {
      fill: [75, 56, 47, 1],
      stroke: line,
      lw: 0.66,
    });
    p.draw(rrect(cx + s * 35.2 - 2.3, ty + 19.8, 4.6, 1.15, 0.45), {
      fill: brass,
      stroke: [100, 71, 37, 1],
      lw: 0.38,
    });
  }

  // 下層八角石座
  p.draw(
    [
      { op: 'M', x: lowerTop[0][0], y: lowerTop[0][1] },
      ...lowerTop.slice(1).map(([x, y]) => ({ op: 'L', x, y })),
      { op: 'L', x: lowerTop[5][0], y: lowerTop[5][1] + 8.0 },
      { op: 'L', x: lowerTop[4][0], y: lowerTop[4][1] + 8.0 },
      { op: 'L', x: lowerTop[3][0], y: lowerTop[3][1] + 8.0 },
      { op: 'L', x: lowerTop[2][0], y: lowerTop[2][1] + 8.0 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, ty + 7, cx, ty + 18, [
        { p: 0, c: [151, 135, 120, 1] },
        { p: 0.58, c: [104, 90, 78, 1] },
        { p: 1, c: [66, 57, 51, 1] },
      ]),
      stroke: line,
      lw: 0.92,
    }
  );
  p.draw(
    [
      { op: 'M', x: cx - 44.5, y: ty + 12.7 },
      { op: 'L', x: cx - 23.0, y: ty + 17.0 },
      { op: 'L', x: cx + 23.0, y: ty + 17.0 },
      { op: 'L', x: cx + 44.5, y: ty + 12.7 },
    ],
    { stroke: brass, lw: 0.7 }
  );

  // 主體：上八角 → 束腰 → 下八角，八個面都能讀到。
  p.draw(
    [
      { op: 'M', x: top[0][0], y: top[0][1] },
      ...top.slice(1).map(([x, y]) => ({ op: 'L', x, y })),
      { op: 'L', x: lowerTop[6][0], y: lowerTop[6][1] },
      { op: 'L', x: lowerTop[5][0], y: lowerTop[5][1] },
      { op: 'L', x: lowerTop[4][0], y: lowerTop[4][1] },
      { op: 'L', x: lowerTop[3][0], y: lowerTop[3][1] },
      { op: 'L', x: lowerTop[2][0], y: lowerTop[2][1] },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, ty + 0.4, cx, ty + 9.0, [
        { p: 0, c: [189, 174, 156, 1] },
        { p: 0.55, c: [143, 128, 113, 1] },
        { p: 1, c: [92, 79, 69, 1] },
      ]),
      stroke: line,
      lw: 0.95,
    }
  );
  for (const s of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: cx + s * 31.0, y: ty + 4.4 },
        { op: 'L', x: cx + s * 29.0, y: ty + 9.8 },
      ],
      { stroke: [221, 206, 183, 0.42], lw: 0.5 }
    );
  }
  p.draw(
    [
      { op: 'M', x: cx - 39.0, y: ty + 4.0 },
      { op: 'L', x: cx - 13.0, y: ty + 9.6 },
      { op: 'L', x: cx + 4.0, y: ty + 9.4 },
      { op: 'L', x: cx + 28.0, y: ty + 5.0 },
    ],
    { stroke: [208, 193, 171, 0.36], lw: 0.48 }
  );
  p.draw(
    [
      { op: 'M', x: cx - 47.0, y: ty + 1.2 },
      { op: 'L', x: cx - 21.0, y: ty + 4.5 },
      { op: 'L', x: cx + 14.0, y: ty + 4.0 },
      { op: 'L', x: cx + 47.0, y: ty + 0.8 },
    ],
    { stroke: [237, 224, 201, 0.34], lw: 0.48 }
  );
  p.draw(closed(top), {
    grad: lin(cx, ty - ry, cx, ty + ry, [
      { p: 0, c: [224, 210, 190, 1] },
      { p: 0.55, c: [180, 166, 149, 1] },
      { p: 1, c: [132, 118, 105, 1] },
    ]),
    stroke: line,
    lw: 1.05,
  });
  const inner = octagonPoints(cx, ty - 0.2, rx - 6.0, ry - 1.9);
  p.draw(closed(inner), {
    stroke: brass,
    lw: 0.82,
  });
  const inner2 = octagonPoints(cx, ty - 0.2, rx - 12.0, ry - 3.6);
  p.draw(closed(inner2), {
    stroke: [120, 107, 95, 0.62],
    lw: 0.5,
  });
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2 + 0.12;
    const x = cx + Math.cos(a) * (rx - 9);
    const y = ty - 0.2 + Math.sin(a) * (ry - 2.8);
    drawFourStarGem(p, x, y, 0.12, [198, 169, 116, 0.7], 0);
  }
}

function drawFourStarGem(p, x, y, size, color, rot = 0) {
  const r = Math.max(0.4, size);
  p.draw(
    [
      { op: 'M', x, y: y - r * 2.4 },
      { op: 'Q', cx: x + r * 0.45, cy: y - r * 0.45, x: x + r * 2.1, y },
      { op: 'Q', cx: x + r * 0.45, cy: y + r * 0.45, x, y: y + r * 2.4 },
      { op: 'Q', cx: x - r * 0.45, cy: y + r * 0.45, x: x - r * 2.1, y },
      { op: 'Q', cx: x - r * 0.45, cy: y - r * 0.45, x, y: y - r * 2.4 },
      { op: 'Z' },
    ],
    { fill: color }
  );
}

export function drawGroundBase(p, design, cx, cy, pressY = 0, scale = 1) {
  if (scale <= 0.04) return;
  p.save();
  if (scale < 0.999) p.translateRotate(cx, cy, 0, scale, scale);
  if (design === 'song_altar') {
    drawSongRattanDais(p, cx, cy, pressY);
    p.restore();
    return;
  }
  if (design === 'celadon_sumeru') {
    drawCeladonSumeruDais(p, cx, cy, pressY);
    p.restore();
    return;
  }
  if (design === 'lacquer_lotus') {
    drawLotusWovenDais(p, cx, cy, pressY);
    p.restore();
    return;
  }
  if (design === 'walnut_moon') {
    drawWalnutOctagonDais(p, cx, cy, pressY);
    p.restore();
    return;
  }

  const style = STOOLS[design];
  if (!style) {
    p.restore();
    return;
  }

  const seatY = cy + 2 + pressY * 0.45;
  const rx = 49 + pressY * 0.35;
  const ry = 9.6 - pressY * 0.18;
  drawShadow(p, cx, cy + 18.5, 56, 7.6, 0.13 * scale);
  drawShadow(p, cx, cy + 17.0, 38, 4.8, 0.08 * scale);

  if (design === 'song_wood') {
    drawSongStool(p, cx, seatY, rx, ry, 4.8, 11.5, pressY);
  } else if (design === 'celadon_drum') {
    drawCeladonDrum(p, cx, seatY, rx, ry, 7.8, pressY);
  } else if (design === 'lotus_lacquer') {
    drawLotusLeaf(p, cx, seatY, rx, ry, pressY);
  } else if (design === 'walnut_minimal') {
    drawWalnutStool(p, cx, seatY, rx, ry, 4.4, 12.0);
  }
  p.restore();
}

function drawCloudMotif(p, cx, cy, style, width = 16) {
  p.draw(
    [
      { op: 'M', x: cx - width, y: cy + 0.6 },
      { op: 'Q', cx: cx - width * 0.55, cy: cy - 2.2, x: cx - width * 0.2, y: cy + 0.2 },
      { op: 'Q', cx: cx + width * 0.08, cy: cy - 1.5, x: cx + width * 0.3, y: cy + 0.4 },
      { op: 'Q', cx: cx + width * 0.58, cy: cy + 1.8, x: cx + width, y: cy + 0.5 },
    ],
    { stroke: style.motif, lw: 0.72 }
  );
}

export function drawTableBase(p, design, cx, cy, scale = 1, pressY = 0) {
  if (scale <= 0.04) return;
  p.save();
  if (scale < 0.999) p.translateRotate(cx, cy, 0, scale, scale);
  if (design === 'song_altar') {
    drawSongAltar(p, cx, cy, pressY);
    p.restore();
    return;
  }
  if (design === 'celadon_sumeru') {
    drawCeladonSumeruTable(p, cx, cy, pressY);
    p.restore();
    return;
  }
  if (design === 'lacquer_lotus') {
    drawLacquerLotusTable(p, cx, cy, pressY);
    p.restore();
    return;
  }
  if (design === 'walnut_moon') {
    drawWalnutMoonTable(p, cx, cy, pressY);
    p.restore();
    return;
  }

  const style = TRAYS[design];
  if (!style) {
    p.restore();
    return;
  }

  const w = 64;
  const topY = cy - 7.0;
  const sideH = 9.4;
  const radius = 5.2;
  drawShadow(p, cx, cy + 6.8, 30, 3.3, 0.12 * scale);

  p.draw(rrect(cx - w * 0.5 - 1.0, cy + 1.0 + pressY * 0.2, w + 2.0, 6.0, 4.0), {
    fill: style.pad,
    stroke: style.line,
    lw: 0.9,
  });
  p.draw(
    [
      { op: 'M', x: cx - w * 0.5 + 2.0, y: cy + 5.4 + pressY * 0.2 },
      { op: 'Q', cx, cy: cy + 7.0 + pressY * 0.2, x: cx + w * 0.5 - 2.0, y: cy + 5.4 + pressY * 0.2 },
    ],
    { stroke: style.padShade, lw: 0.62 }
  );

  p.draw(rrect(cx - w * 0.5, topY + 2.0, w, sideH, radius), {
    fill: style.side,
    stroke: style.line,
    lw: 1.0,
  });
  p.draw(rrect(cx - w * 0.5, topY, w, 8.2, radius), {
    grad: {
      type: 'linear',
      x1: cx,
      y1: topY,
      x2: cx,
      y2: topY + 8.2,
      stops: [
        { p: 0, c: style.topHi },
        { p: 1, c: style.topLo },
      ],
    },
    stroke: style.line,
    lw: 1.1,
  });
  p.draw(rrect(cx - w * 0.5 + 3.2, topY + 2.0, w - 6.4, 3.6, 2.6), {
    fill: style.inset,
    stroke: style.insetLine,
    lw: 0.62,
  });
  p.draw(rrect(cx - w * 0.5 + 3.2, topY + 2.0, w - 6.4, 3.6, 2.6), {
    stroke: style.rim,
    lw: 0.72,
  });

  if (design === 'song_wood') {
    p.draw(rrect(cx - 18, topY + 1.4, 36, 4.6, 1.6), {
      fill: [246, 241, 229, 0.82],
      stroke: [201, 184, 153, 0.8],
      lw: 0.5,
    });
    drawCloudMotif(p, cx, topY + 3.9, style, 14);
  } else if (design === 'celadon_drum') {
    drawCloudMotif(p, cx, topY + 3.8, style, 15);
    p.draw(rrect(cx - 9, topY + 2.7, 18, 2.4, 1.2), {
      fill: [235, 248, 241, 0.45],
    });
  } else if (design === 'lotus_lacquer') {
    drawCloudMotif(p, cx, topY + 3.8, style, 16);
    p.draw(
      [
        { op: 'M', x: cx - 23, y: topY + 4.9 },
        { op: 'Q', cx: cx - 10, cy: topY + 2.9, x: cx + 1, y: topY + 4.4 },
        { op: 'Q', cx: cx + 11, cy: topY + 5.7, x: cx + 23, y: topY + 4.6 },
      ],
      { stroke: [224, 183, 105, 0.48], lw: 0.58 }
    );
  } else if (design === 'walnut_minimal') {
    p.draw(
      [
        { op: 'M', x: cx - 24, y: topY + 4.0 },
        { op: 'L', x: cx + 24, y: topY + 4.0 },
      ],
      { stroke: [214, 176, 104, 0.75], lw: 0.55 }
    );
    p.draw(rrect(cx - 4, topY + 3.2, 8, 1.5, 0.7), {
      fill: [214, 176, 104, 0.45],
    });
  }

  for (const sgn of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: cx + sgn * (w * 0.5 - 1.5), y: topY + 3.4 },
        { op: 'Q', cx: cx + sgn * (w * 0.5 + 2.6), cy: topY + 4.2, x: cx + sgn * (w * 0.5 - 1.5), y: topY + 5.2 },
      ],
      { stroke: style.rim, lw: 0.85 }
    );
  }
  p.restore();
}
