export const BASE_DESIGNS = [
  'auto',
  'current',
  'academy_star',
  'song_altar',
  'celadon_sumeru',
  'lacquer_lotus',
  'walnut_moon',
];

export const SKIN_DEFAULT_BASE_DESIGN = {
  classic: 'academy_star',
  qingci: 'song_altar',
  jinli: 'lacquer_lotus',
  shanhai: 'walnut_moon',
  patissier: 'academy_star',
};

export function resolveSkinBaseDesign(skinId, requestedDesign = 'auto') {
  if (requestedDesign && requestedDesign !== 'auto') {
    return requestedDesign;
  }
  return SKIN_DEFAULT_BASE_DESIGN[skinId] ?? 'academy_star';
}

export const BASE_DESIGN_META = {
  academy_star: {
    zh: '星月學院 · 星軌弧腿案與絨面星台',
    en: 'Moonlit Academy Credence + Velvet Star Dais',
    note: '暖米象牙桌面配深海藍絨墊、鎏金星軌嵌線與黃銅星芒桌腳，四足穩落於深海藍金邊絨面圓台，中央拱形留白完整露出百褶裙與瑪麗珍皮鞋。',
  },
  song_altar: {
    zh: '宋式翹頭案 · 藤編木月台',
    en: 'Song Scroll Credence + Woven Rattan Dais',
    note: '宋式飛翹案耳、冰裂青瓷席墊與微型青瓷香爐，雲紋中空拱形牙板搭配外撇四足穩落於寬幅藤編木月台。',
  },
  celadon_sumeru: {
    zh: '青瓷須彌座 · 冰裂香几',
    en: 'Celadon Sumeru Dais + Crackle Glaze Stand',
    note: '束腰蓮瓣須彌座配冰裂青瓷面與黃銅包角彎足，博物館器物感濃厚。',
  },
  lacquer_lotus: {
    zh: '朱漆蓮瓣案 · 織錦蓮葉台',
    en: 'Vermilion Lotus Credence + Brocade Leaf Dais',
    note: '朱漆描金案面、暖金錦墊與迷你金鯉鎮紙，蓮瓣拱形牙板與三彎腿直落織錦蓮葉漆座。',
  },
  walnut_moon: {
    zh: '黑胡桃月洞案 · 八瓣星圖石座',
    en: 'Walnut Moon-Arch Credence + Octagonal Star Dais',
    note: '黑胡桃木配黃銅星軌嵌線與迷你渾天星盤，月洞中空拱門牙板與方錐銅足穩落於八角星圖石座。',
  },
};

function ellipse(cx, cy, rx, ry, rot = 0) {
  return rot ? [{ op: 'OVAL', cx, cy, rx, ry, rot }] : [{ op: 'OVAL', cx, cy, rx, ry }];
}

function rrect(x, y, w, h, r) {
  return [{ op: 'RRECT', x, y, w, h, r }];
}

function lin(x1, y1, x2, y2, stops) {
  return { type: 'linear', x1, y1, x2, y2, stops };
}

function rad(cx, cy, r, stops) {
  return { type: 'radial', cx, cy, r, stops };
}

function closed(points) {
  const ops = [{ op: 'M', x: points[0][0], y: points[0][1] }];
  for (let i = 1; i < points.length; i += 1) {
    ops.push({ op: 'L', x: points[i][0], y: points[i][1] });
  }
  ops.push({ op: 'Z' });
  return ops;
}

function drawShadow(p, cx, cy, rx, ry, alpha = 0.14) {
  p.draw(ellipse(cx, cy, rx, ry), { fill: [24, 28, 46, alpha] });
}

function drawFourStarGem(p, x, y, size, color) {
  const r = Math.max(0.35, size);
  p.draw(
    [
      { op: 'M', x, y: y - r * 2.4 },
      { op: 'Q', cx: x + r * 0.42, cy: y - r * 0.42, x: x + r * 2.1, y },
      { op: 'Q', cx: x + r * 0.42, cy: y + r * 0.42, x, y: y + r * 2.4 },
      { op: 'Q', cx: x - r * 0.42, cy: y + r * 0.42, x: x - r * 2.1, y },
      { op: 'Q', cx: x - r * 0.42, cy: y - r * 0.42, x, y: y - r * 2.4 },
      { op: 'Z' },
    ],
    { fill: color }
  );
}

function wavyLeaf(cx, cy, rx, ry, lobes = 12, amplitude = 0.055) {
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

function octagonPoints(cx, cy, rx, ry) {
  const k = 0.43;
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

function trapezoidTopOps(cx, yBack, yFront, wBack, wFront, r = 3.2) {
  const bl = cx - wBack * 0.5;
  const br = cx + wBack * 0.5;
  const fl = cx - wFront * 0.5;
  const fr = cx + wFront * 0.5;
  return [
    { op: 'M', x: bl + r, y: yBack },
    { op: 'L', x: br - r, y: yBack },
    { op: 'Q', cx: br, cy: yBack, x: br + 0.8, y: yBack + r * 0.72 },
    { op: 'L', x: fr - 0.5, y: yFront - r * 0.75 },
    { op: 'Q', cx: fr, cy: yFront, x: fr - r, y: yFront },
    { op: 'L', x: fl + r, y: yFront },
    { op: 'Q', cx: fl, cy: yFront, x: fl + 0.5, y: yFront - r * 0.75 },
    { op: 'L', x: bl - 0.8, y: yBack + r * 0.72 },
    { op: 'Q', cx: bl, cy: yBack, x: bl + r, y: yBack },
    { op: 'Z' },
  ];
}

/**
 * 接地彎足（Cabriole Grounded Leg）：從案面下沿 yTop 一路延伸至地台頂面 yFoot，
 * 底部帶黃銅包腳（Sabot）與地台接觸環境光遮蔽（Contact AO），徹底消除「半空懸浮托盤感」。
 */
function drawGroundedCabrioleLeg(p, xTop, yTop, xFoot, yFoot, side, opts) {
  const {
    wTop = 3.4,
    wFoot = 2.3,
    bow = 2.6,
    fillHi,
    fillLo,
    stroke,
    sabot = [214, 172, 92, 1],
    sabotStroke = [104, 72, 34, 1],
    aoAlpha = 0.2,
  } = opts;
  const h = Math.max(8, yFoot - yTop);
  // 1) 地台落點接觸 AO 橢圓
  p.draw(ellipse(xFoot, yFoot + 0.65, wFoot * 1.65, 1.35), {
    fill: [20, 24, 42, aoAlpha],
  });

  // 2) 三彎流線桌腿主體
  const legOps = [
    { op: 'M', x: xTop - wTop * 0.5, y: yTop },
    { op: 'L', x: xTop + wTop * 0.5, y: yTop },
    {
      op: 'C',
      c1x: xTop + wTop * 0.5 + side * bow,
      c1y: yTop + h * 0.32,
      c2x: xFoot + wFoot * 0.5 - side * (bow * 0.35),
      c2y: yTop + h * 0.72,
      x: xFoot + wFoot * 0.5,
      y: yFoot,
    },
    { op: 'L', x: xFoot - wFoot * 0.5, y: yFoot },
    {
      op: 'C',
      c1x: xFoot - wFoot * 0.5 - side * (bow * 0.35),
      c1y: yTop + h * 0.72,
      c2x: xTop - wTop * 0.5 + side * (bow * 0.72),
      c2y: yTop + h * 0.34,
      x: xTop - wTop * 0.5,
      y: yTop,
    },
    { op: 'Z' },
  ];
  p.draw(legOps, {
    grad: lin(xTop - 2, yTop, xFoot + 2, yFoot, [
      { p: 0.0, c: fillHi },
      { p: 1.0, c: fillLo },
    ]),
    stroke,
    lw: 0.88,
  });

  // 3) 黃銅包足（Sabot）
  p.draw(rrect(xFoot - wFoot * 0.58, yFoot - 2.4, wFoot * 1.16, 2.6, 0.8), {
    fill: sabot,
    stroke: sabotStroke,
    lw: 0.52,
  });
}

function drawGroundedTaperedLeg(p, xTop, yTop, xFoot, yFoot, opts) {
  const {
    wTop = 3.2,
    wFoot = 2.1,
    fillHi,
    fillLo,
    stroke,
    sabot = [208, 166, 86, 1],
    sabotStroke = [98, 68, 32, 1],
    aoAlpha = 0.18,
  } = opts;
  p.draw(ellipse(xFoot, yFoot + 0.6, wFoot * 1.6, 1.3), {
    fill: [20, 24, 42, aoAlpha],
  });
  const legOps = [
    { op: 'M', x: xTop - wTop * 0.5, y: yTop },
    { op: 'L', x: xTop + wTop * 0.5, y: yTop },
    { op: 'L', x: xFoot + wFoot * 0.5, y: yFoot },
    { op: 'L', x: xFoot - wFoot * 0.5, y: yFoot },
    { op: 'Z' },
  ];
  p.draw(legOps, {
    grad: lin(xTop, yTop, xFoot, yFoot, [
      { p: 0.0, c: fillHi },
      { p: 1.0, c: fillLo },
    ]),
    stroke,
    lw: 0.84,
  });
  p.draw(rrect(xFoot - wFoot * 0.58, yFoot - 2.3, wFoot * 1.16, 2.5, 0.72), {
    fill: sabot,
    stroke: sabotStroke,
    lw: 0.5,
  });
}

/**
 * 案下中空拱門投射在百褶裙上的柔和接觸陰影（不遮擋裙擺與小皮鞋，僅增強空間縱深）
 */
function drawUnderDeskArchAO(p, cx, archTopY) {
  p.draw(
    [
      { op: 'M', x: cx - 28.0, y: archTopY - 0.5 },
      { op: 'L', x: cx + 28.0, y: archTopY - 0.5 },
      { op: 'Q', cx, cy: archTopY + 5.8, x: cx - 28.0, y: archTopY - 0.5 },
      { op: 'Z' },
    ],
    {
      blend: 'multiply',
      fill: [58, 52, 78, 0.22],
    }
  );
}

// ============================================================================
// 一、四套皮膚專屬下層站立/坐姿地台（115pt 寬幅雙層透視基座，Y ≈ 187）
// ============================================================================

function drawAcademyStarDais(p, cx, cy, pressY) {
  const sink = pressY * 0.34;
  const ty = cy + 0.9 + sink;
  const rx = 57.5;
  const ry = 11.2;
  const line = [44, 52, 82, 1];
  const gold = [242, 198, 98, 1];
  const goldSoft = [255, 236, 172, 0.86];

  // 桌面接地雙層柔影（嚴格控制在 Y < 218 內，絕不裁切）
  drawShadow(p, cx, cy + 22.8, 64.5, 8.2, 0.16);
  drawShadow(p, cx, cy + 20.2, 46.0, 5.2, 0.10);

  // 底層星軌托腳（四枚圓潤鎏金星足）
  for (const s of [-1, 1]) {
    p.draw(rrect(cx + s * 38.5 - 3.4, ty + 14.2, 6.8, 4.4, 1.6), {
      fill: [42, 50, 82, 1],
      stroke: line,
      lw: 0.78,
    });
    p.draw(rrect(cx + s * 38.5 - 2.6, ty + 17.2, 5.2, 1.3, 0.55), {
      fill: gold,
      stroke: [128, 86, 28, 1],
      lw: 0.42,
    });
  }

  // 下層象牙暖木托座側壁
  p.draw(
    [
      { op: 'M', x: cx - rx + 2.5, y: ty + 7.8 },
      { op: 'Q', cx, cy: ty + 7.8 + ry * 1.56, x: cx + rx - 2.5, y: ty + 7.8 },
      { op: 'L', x: cx + rx - 5.2, y: ty + 14.8 },
      { op: 'Q', cx, cy: ty + 14.8 + ry * 1.46, x: cx - rx + 5.2, y: ty + 14.8 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx - 40, ty + 7.5, cx + 40, ty + 15.2, [
        { p: 0.0, c: [236, 226, 208, 1] },
        { p: 0.55, c: [204, 190, 168, 1] },
        { p: 1.0, c: [158, 142, 124, 1] },
      ]),
      stroke: line,
      lw: 0.92,
    }
  );

  // 上層深海藍天鵝絨包邊側壁 + 鎏金滾邊
  p.draw(
    [
      { op: 'M', x: cx - rx, y: ty },
      { op: 'Q', cx, cy: ty + ry * 1.62, x: cx + rx, y: ty },
      { op: 'L', x: cx + rx - 1.8, y: ty + 8.2 },
      { op: 'Q', cx, cy: ty + 8.2 + ry * 1.58, x: cx - rx + 1.8, y: ty + 8.2 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx - rx, ty, cx + rx, ty + 9.0, [
        { p: 0.0, c: [64, 78, 122, 1] },
        { p: 0.52, c: [42, 52, 86, 1] },
        { p: 1.0, c: [26, 33, 58, 1] },
      ]),
      stroke: line,
      lw: 1.02,
    }
  );
  p.draw(
    [
      { op: 'M', x: cx - rx + 2.2, y: ty + 5.6 },
      { op: 'Q', cx, cy: ty + 5.6 + ry * 1.54, x: cx + rx - 2.2, y: ty + 5.6 },
    ],
    { stroke: gold, lw: 0.82 }
  );

  // 頂面：暖象牙外圈 + 深海藍星軌絨毯內圈（35° 左上受光漸變）
  p.draw(ellipse(cx, ty, rx, ry), {
    grad: lin(cx - 36, ty - ry, cx + 36, ty + ry, [
      { p: 0.0, c: [255, 252, 244, 1] },
      { p: 0.62, c: [242, 234, 218, 1] },
      { p: 1.0, c: [216, 204, 186, 1] },
    ]),
    stroke: line,
    lw: 1.08,
  });
  p.draw(ellipse(cx, ty + 0.15, rx - 5.5, ry - 1.6), {
    grad: lin(cx - 32, ty - ry + 2, cx + 32, ty + ry - 1, [
      { p: 0.0, c: [68, 84, 132, 1] },
      { p: 0.58, c: [46, 58, 96, 1] },
      { p: 1.0, c: [32, 40, 70, 1] },
    ]),
    stroke: gold,
    lw: 0.92,
  });

  p.save();
  p.clip(ellipse(cx, ty + 0.15, rx - 6.2, ry - 1.9));
  p.draw(ellipse(cx, ty + 0.2, rx - 12.5, ry - 3.3), {
    stroke: [125, 211, 252, 0.42],
    lw: 0.55,
    dash: [3.2, 2.4],
  });
  for (const s of [-1, 1]) {
    drawFourStarGem(p, cx + s * 43.0, ty + 0.4, 0.18, goldSoft);
    drawFourStarGem(p, cx + s * 24.5, ty + 4.8, 0.13, [176, 234, 252, 0.85]);
  }
  // 角色雙足落點微壓暗影
  p.draw(ellipse(cx, ty + 1.8, 19.5, 3.8), {
    blend: 'multiply',
    fill: [22, 28, 52, 0.34],
  });
  p.restore();
}

function drawSongRattanDais(p, cx, cy, pressY) {
  const sink = pressY * 0.36;
  const ty = cy + 0.9 + sink;
  const rx = 57.5;
  const ry = 11.0;
  const line = [75, 52, 36, 1];
  drawShadow(p, cx, cy + 23.0, 64.5, 8.2, 0.17);
  drawShadow(p, cx, cy + 20.4, 45.0, 5.2, 0.10);

  for (const s of [-1, 1]) {
    drawGroundedTaperedLeg(p, cx + s * 36.5, ty + 12.0, cx + s * 37.8, ty + 17.6, {
      wTop: 4.2,
      wFoot: 2.8,
      fillHi: [142, 102, 66, 1],
      fillLo: [96, 66, 42, 1],
      stroke: line,
      aoAlpha: 0.12,
    });
    drawGroundedTaperedLeg(p, cx + s * 17.5, ty + 12.6, cx + s * 18.0, ty + 16.8, {
      wTop: 3.4,
      wFoot: 2.3,
      fillHi: [122, 86, 54, 1],
      fillLo: [84, 56, 36, 1],
      stroke: line,
      aoAlpha: 0.08,
    });
  }

  p.draw(
    [
      { op: 'M', x: cx - rx + 2.2, y: ty + 8.0 },
      { op: 'Q', cx, cy: ty + 19.0, x: cx + rx - 2.2, y: ty + 8.0 },
      { op: 'L', x: cx + rx - 3.6, y: ty + 12.2 },
      { op: 'Q', cx, cy: ty + 22.4, x: cx - rx + 3.6, y: ty + 12.2 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx - 35, ty + 8, cx + 35, ty + 13, [
        { p: 0, c: [158, 118, 78, 1] },
        { p: 1, c: [94, 63, 41, 1] },
      ]),
      stroke: line,
      lw: 0.9,
    }
  );

  p.draw(
    [
      { op: 'M', x: cx - rx, y: ty },
      { op: 'Q', cx, cy: ty + ry * 1.62, x: cx + rx, y: ty },
      { op: 'L', x: cx + rx - 1.4, y: ty + 8.4 },
      { op: 'Q', cx, cy: ty + 8.4 + ry * 1.6, x: cx - rx + 1.4, y: ty + 8.4 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx - 40, ty, cx + 40, ty + 9, [
        { p: 0, c: [196, 154, 102, 1] },
        { p: 0.55, c: [152, 110, 70, 1] },
        { p: 1, c: [104, 68, 44, 1] },
      ]),
      stroke: line,
      lw: 1.0,
    }
  );
  p.draw(
    [
      { op: 'M', x: cx - rx + 5.0, y: ty + 5.8 },
      { op: 'Q', cx, cy: ty + 5.8 + ry * 1.32, x: cx + rx - 5.0, y: ty + 5.8 },
    ],
    { stroke: [229, 191, 129, 0.72], lw: 0.64 }
  );

  p.draw(ellipse(cx, ty, rx - 0.8, ry), {
    grad: lin(cx - 35, ty - ry, cx + 35, ty + ry, [
      { p: 0, c: [244, 226, 186, 1] },
      { p: 0.58, c: [220, 192, 144, 1] },
      { p: 1, c: [182, 148, 100, 1] },
    ]),
    stroke: line,
    lw: 1.08,
  });
  p.save();
  p.clip(ellipse(cx, ty, rx - 2.2, ry - 1.1));
  for (let i = -8; i <= 8; i += 1) {
    const x = cx + i * 7.0;
    p.draw(
      [
        { op: 'M', x: x - 4.8, y: ty - 9.2 },
        { op: 'L', x: x + 5.0, y: ty + 9.4 },
      ],
      { stroke: [154, 117, 74, i % 2 ? 0.30 : 0.18], lw: 0.48 }
    );
    p.draw(
      [
        { op: 'M', x: x - 5.0, y: ty + 9.0 },
        { op: 'L', x: x + 4.6, y: ty - 9.2 },
      ],
      { stroke: [252, 239, 208, i % 2 ? 0.32 : 0.18], lw: 0.44 }
    );
  }
  p.draw(ellipse(cx, ty + 0.3, rx - 6.8, ry - 2.0), {
    stroke: [112, 151, 129, 0.86],
    lw: 0.82,
  });
  p.restore();
}

function drawCeladonSumeruDais(p, cx, cy, pressY) {
  const sink = pressY * 0.34;
  const ty = cy + 0.7 + sink;
  const rx = 57.5;
  const ry = 11.0;
  const line = [42, 72, 67, 1];
  const brass = [199, 156, 80, 1];
  drawShadow(p, cx, cy + 23.2, 64.5, 8.4, 0.18);
  drawShadow(p, cx, cy + 20.8, 46.0, 5.4, 0.10);

  for (const s of [-1, 1]) {
    p.draw(rrect(cx + s * 38.0 - 3.2, ty + 15.6, 6.4, 4.6, 1.5), {
      fill: [65, 102, 95, 1],
      stroke: line,
      lw: 0.72,
    });
    p.draw(rrect(cx + s * 38.0 - 2.4, ty + 18.6, 4.8, 1.2, 0.5), {
      fill: brass,
      stroke: [104, 73, 35, 1],
      lw: 0.38,
    });
  }

  p.draw(
    [
      { op: 'M', x: cx - 55.0, y: ty + 10.4 },
      { op: 'Q', cx, cy: ty + 10.4 + ry * 1.56, x: cx + 55.0, y: ty + 10.4 },
      { op: 'L', x: cx + 50.5, y: ty + 16.8 },
      { op: 'Q', cx, cy: ty + 16.8 + ry * 1.48, x: cx - 50.5, y: ty + 16.8 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, ty + 10.2, cx, ty + 17.6, [
        { p: 0, c: [154, 194, 182, 1] },
        { p: 0.55, c: [103, 147, 136, 1] },
        { p: 1, c: [62, 100, 93, 1] },
      ]),
      stroke: line,
      lw: 0.95,
    }
  );

  p.draw(
    [
      { op: 'M', x: cx - 48.0, y: ty + 5.2 },
      { op: 'C', c1x: cx - 43.0, c1y: ty + 7.0, c2x: cx - 41.0, c2y: ty + 8.0, x: cx - 41.0, y: ty + 10.2 },
      { op: 'L', x: cx + 41.0, y: ty + 10.2 },
      { op: 'C', c1x: cx + 41.0, c1y: ty + 8.0, c2x: cx + 43.0, c2y: ty + 7.0, x: cx + 48.0, y: ty + 5.2 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, ty + 5.0, cx, ty + 10.5, [
        { p: 0, c: [82, 126, 116, 1] },
        { p: 1, c: [48, 84, 79, 1] },
      ]),
      stroke: line,
      lw: 0.82,
    }
  );

  p.draw(
    [
      { op: 'M', x: cx - rx, y: ty },
      { op: 'Q', cx, cy: ty + ry * 1.6, x: cx + rx, y: ty },
      { op: 'L', x: cx + 48.0, y: ty + 5.2 },
      { op: 'Q', cx, cy: ty + 5.2 + ry * 1.52, x: cx - 48.0, y: ty + 5.2 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, ty, cx, ty + 5.6, [
        { p: 0, c: [196, 228, 216, 1] },
        { p: 0.58, c: [116, 163, 151, 1] },
        { p: 1, c: [69, 111, 102, 1] },
      ]),
      stroke: line,
      lw: 1.0,
    }
  );
  p.draw(ellipse(cx, ty, rx, ry), {
    grad: lin(cx - 32, ty - ry, cx + 32, ty + ry, [
      { p: 0, c: [233, 249, 240, 1] },
      { p: 0.56, c: [178, 219, 205, 1] },
      { p: 1, c: [112, 164, 150, 1] },
    ]),
    stroke: line,
    lw: 1.08,
  });
  p.draw(ellipse(cx, ty - 0.2, rx - 5.8, ry - 2.0), {
    stroke: brass,
    lw: 0.82,
  });
}

function drawLotusWovenDais(p, cx, cy, pressY) {
  const sink = pressY * 0.36;
  const ty = cy + 0.9 + sink;
  const rx = 58.0;
  const ry = 11.2;
  const line = [49, 76, 58, 1];
  const gold = [220, 174, 92, 1];
  drawShadow(p, cx, cy + 23.2, 65.0, 8.5, 0.18);
  drawShadow(p, cx, cy + 20.8, 47.0, 5.5, 0.10);

  for (const s of [-1, 1]) {
    drawGroundedTaperedLeg(p, cx + s * 37.0, ty + 14.8, cx + s * 38.0, ty + 19.6, {
      wTop: 4.2,
      wFoot: 2.8,
      fillHi: [132, 42, 38, 1],
      fillLo: [84, 26, 26, 1],
      stroke: [68, 24, 22, 1],
      aoAlpha: 0.12,
    });
  }
  p.draw(
    [
      { op: 'M', x: cx - 52.0, y: ty + 9.2 },
      { op: 'Q', cx, cy: ty + 9.2 + ry * 1.56, x: cx + 52.0, y: ty + 9.2 },
      { op: 'L', x: cx + 47.0, y: ty + 15.8 },
      { op: 'Q', cx, cy: ty + 15.8 + ry * 1.46, x: cx - 47.0, y: ty + 15.8 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx - 35, ty + 9.0, cx + 35, ty + 16.4, [
        { p: 0, c: [176, 70, 56, 1] },
        { p: 0.62, c: [126, 40, 36, 1] },
        { p: 1, c: [82, 27, 27, 1] },
      ]),
      stroke: [67, 26, 23, 1],
      lw: 0.95,
    }
  );
  p.draw(
    [
      { op: 'M', x: cx - 47.0, y: ty + 12.2 },
      { op: 'Q', cx, cy: ty + 12.2 + ry * 1.42, x: cx + 47.0, y: ty + 12.2 },
    ],
    { stroke: gold, lw: 0.72 }
  );

  const leaf = wavyLeaf(cx, ty, rx, ry, 13, 0.058);
  p.draw(
    [
      { op: 'M', x: cx - rx - 1.2, y: ty + 1.2 },
      { op: 'Q', cx, cy: ty + 1.2 + ry * 1.72, x: cx + rx + 1.2, y: ty + 1.2 },
      { op: 'L', x: cx + rx - 1.2, y: ty + 6.6 },
      { op: 'Q', cx, cy: ty + 6.6 + ry * 1.62, x: cx - rx + 1.2, y: ty + 6.6 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, ty + 1, cx, ty + 7.2, [
        { p: 0, c: [92, 138, 98, 1] },
        { p: 1, c: [51, 92, 66, 1] },
      ]),
      stroke: line,
      lw: 0.92,
    }
  );
  p.draw(leaf, {
    grad: lin(cx - 35, ty - ry - 2, cx + 35, ty + ry + 3, [
      { p: 0, c: [142, 178, 122, 1] },
      { p: 0.54, c: [82, 130, 92, 1] },
      { p: 1, c: [50, 92, 68, 1] },
    ]),
    stroke: line,
    lw: 1.08,
  });
  p.save();
  p.clip(leaf);
  for (let i = 0; i < 13; i += 1) {
    const a = (i / 13) * Math.PI * 2 - Math.PI * 0.5;
    p.draw(
      [
        { op: 'M', x: cx + Math.cos(a) * 4.5, y: ty + 1.0 + Math.sin(a) * 1.6 },
        {
          op: 'Q',
          cx: cx + Math.cos(a + 0.06) * 28.0,
          cy: ty + 1.0 + Math.sin(a + 0.06) * 7.6,
          x: cx + Math.cos(a) * (rx - 4.5),
          y: ty + 1.0 + Math.sin(a) * (ry - 1.4),
        },
      ],
      { stroke: [212, 234, 174, 0.28], lw: 0.45 }
    );
  }
  p.restore();
  p.draw(leaf, { stroke: gold, lw: 0.58 });
}

function drawWalnutOctagonDais(p, cx, cy, pressY) {
  const sink = pressY * 0.33;
  const ty = cy + 0.7 + sink;
  const rx = 57.5;
  const ry = 11.2;
  const line = [40, 31, 27, 1];
  const brass = [206, 162, 84, 1];
  const top = octagonPoints(cx, ty, rx, ry);
  const lowerTop = octagonPoints(cx, ty + 7.8, rx - 2.6, ry - 0.9);
  drawShadow(p, cx, cy + 23.4, 64.5, 8.6, 0.18);
  drawShadow(p, cx, cy + 20.8, 46.5, 5.4, 0.10);

  for (const s of [-1, 1]) {
    p.draw(rrect(cx + s * 38.5 - 3.1, ty + 16.2, 6.2, 4.2, 1.2), {
      fill: [75, 56, 47, 1],
      stroke: line,
      lw: 0.68,
    });
    p.draw(rrect(cx + s * 38.5 - 2.4, ty + 19.0, 4.8, 1.15, 0.45), {
      fill: brass,
      stroke: [100, 71, 37, 1],
      lw: 0.38,
    });
  }

  p.draw(
    [
      { op: 'M', x: lowerTop[3][0], y: lowerTop[3][1] },
      { op: 'L', x: lowerTop[4][0], y: lowerTop[4][1] },
      { op: 'L', x: lowerTop[5][0], y: lowerTop[5][1] },
      { op: 'L', x: lowerTop[6][0], y: lowerTop[6][1] },
      { op: 'L', x: lowerTop[6][0] + 2.2, y: lowerTop[6][1] + 7.2 },
      { op: 'L', x: lowerTop[5][0] + 1.2, y: lowerTop[5][1] + 7.4 },
      { op: 'L', x: lowerTop[4][0] - 1.2, y: lowerTop[4][1] + 7.4 },
      { op: 'L', x: lowerTop[3][0] - 2.2, y: lowerTop[3][1] + 7.2 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx - 35, ty + 7, cx + 35, ty + 17.5, [
        { p: 0, c: [154, 138, 122, 1] },
        { p: 0.58, c: [106, 92, 80, 1] },
        { p: 1, c: [66, 57, 51, 1] },
      ]),
      stroke: line,
      lw: 0.92,
    }
  );
  p.draw(
    [
      { op: 'M', x: top[3][0], y: top[3][1] },
      { op: 'L', x: top[4][0], y: top[4][1] },
      { op: 'L', x: top[5][0], y: top[5][1] },
      { op: 'L', x: top[6][0], y: top[6][1] },
      { op: 'L', x: lowerTop[6][0], y: lowerTop[6][1] },
      { op: 'L', x: lowerTop[5][0], y: lowerTop[5][1] },
      { op: 'L', x: lowerTop[4][0], y: lowerTop[4][1] },
      { op: 'L', x: lowerTop[3][0], y: lowerTop[3][1] },
      { op: 'Z' },
    ],
    {
      grad: lin(cx - 35, ty + 0.4, cx + 35, ty + 8.8, [
        { p: 0, c: [192, 178, 160, 1] },
        { p: 0.55, c: [145, 130, 115, 1] },
        { p: 1, c: [92, 79, 69, 1] },
      ]),
      stroke: line,
      lw: 0.95,
    }
  );
  p.draw(closed(top), {
    grad: lin(cx - 35, ty - ry, cx + 35, ty + ry, [
      { p: 0, c: [228, 214, 194, 1] },
      { p: 0.55, c: [182, 168, 150, 1] },
      { p: 1, c: [134, 120, 106, 1] },
    ]),
    stroke: line,
    lw: 1.05,
  });
  const inner = octagonPoints(cx, ty - 0.15, rx - 6.5, ry - 1.9);
  p.draw(closed(inner), { stroke: brass, lw: 0.84 });
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2 + 0.12;
    drawFourStarGem(
      p,
      cx + Math.cos(a) * (rx - 10.5),
      ty - 0.1 + Math.sin(a) * (ry - 3.0),
      0.13,
      [204, 172, 112, 0.76]
    );
  }
}

// ============================================================================
// 二、四套皮膚專屬接地拱形小案（86pt 寬幅、10.8pt 透視進深、中央 60pt 留白拱門、四足直落地台！）
// 關鍵座標：cy 約為 155.8 + dy*0.45，地台頂面 daisTopY = cy + 31.2（對應 Y ≈ 187.0）
// 外前足 X = cx ± 38.5 -> 落點 Y = daisTopY；內後足 X = cx ± 31.0 -> 落點 Y = daisTopY - 3.4
// 中央 X = cx - 28.5 .. cx + 28.5 完全鏤空，毫無遮擋地露出百褶裙、短襪與小皮鞋！
// ============================================================================

function drawMiniDeskCoaster(p, x, y, rimColor, fillColor) {
  p.draw(ellipse(x, y + 0.5, 6.2, 2.2), { fill: [24, 24, 38, 0.14] });
  p.draw(ellipse(x, y, 5.8, 2.0), {
    fill: fillColor,
    stroke: rimColor,
    lw: 0.65,
  });
  p.draw(ellipse(x, y, 3.8, 1.25), {
    stroke: rimColor,
    lw: 0.42,
  });
}

function drawAcademyStarDesk(p, cx, cy, pressY) {
  const sink = pressY * 0.16;
  const yBack = cy - 8.6 + sink;
  const yFront = cy + 2.2 + sink;
  const yLip = yFront + 2.7;
  const daisY = cy + 31.0;
  const wBack = 77.0;
  const wFront = 86.0;
  const line = [54, 44, 68, 1];
  const navy = [44, 54, 88, 1];
  const navyDark = [28, 35, 60, 1];
  const gold = [242, 198, 96, 1];

  drawUnderDeskArchAO(p, cx, yLip);

  // 1) 後排兩條內側落地彎足（位於裙擺外側 X = cx ± 31.0，完全不擋百褶裙）
  for (const s of [-1, 1]) {
    drawGroundedCabrioleLeg(p, cx + s * 30.8, yFront - 1.0, cx + s * 31.4, daisY - 3.4, s, {
      wTop: 2.8,
      wFoot: 1.95,
      bow: 1.6,
      fillHi: [198, 184, 166, 1],
      fillLo: [148, 134, 118, 1],
      stroke: line,
      sabot: gold,
      aoAlpha: 0.16,
    });
  }

  // 2) 前排兩條外側落地三彎腿（X = cx ± 38.5，穩穩落在絨面星台左右翼頂面）
  for (const s of [-1, 1]) {
    drawGroundedCabrioleLeg(p, cx + s * 38.2, yLip - 0.6, cx + s * 39.2, daisY, s, {
      wTop: 3.6,
      wFoot: 2.35,
      bow: 2.7,
      fillHi: [248, 240, 226, 1],
      fillLo: [196, 182, 162, 1],
      stroke: line,
      sabot: gold,
      aoAlpha: 0.22,
    });
  }

  // 3) 中空星軌拱形牙板（中央 X = cx - 28 .. cx + 28 抬高鏤空，兩側角花承托案腿）
  const apronOps = [
    { op: 'M', x: cx - 40.5, y: yLip - 0.6 },
    { op: 'L', x: cx + 40.5, y: yLip - 0.6 },
    { op: 'L', x: cx + 39.2, y: yLip + 5.8 },
    { op: 'Q', cx: cx + 33.5, cy: yLip + 5.6, x: cx + 29.8, y: yLip + 2.2 },
    { op: 'Q', cx, cy: yLip + 0.5, x: cx - 29.8, y: yLip + 2.2 },
    { op: 'Q', cx: cx - 33.5, cy: yLip + 5.6, x: cx - 39.2, y: yLip + 5.8 },
    { op: 'Z' },
  ];
  p.draw(apronOps, {
    grad: lin(cx - 40, yLip, cx + 40, yLip + 5.5, [
      { p: 0.0, c: navy },
      { p: 1.0, c: navyDark },
    ]),
    stroke: line,
    lw: 0.88,
  });
  p.draw(
    [
      { op: 'M', x: cx - 29.5, y: yLip + 1.8 },
      { op: 'Q', cx, cy: yLip + 0.2, x: cx + 29.5, y: yLip + 1.8 },
    ],
    { stroke: gold, lw: 0.78 }
  );

  // 4) 案面前沿厚倒角立面
  p.draw(rrect(cx - wFront * 0.5, yFront - 0.8, wFront, 3.7, 1.8), {
    grad: lin(cx - 42, yFront, cx + 42, yLip, [
      { p: 0.0, c: [232, 222, 204, 1] },
      { p: 0.65, c: [204, 190, 170, 1] },
      { p: 1.0, c: [172, 158, 140, 1] },
    ]),
    stroke: line,
    lw: 0.92,
  });
  p.draw(rrect(cx - wFront * 0.5 + 2.6, yFront + 1.4, wFront - 5.2, 0.72, 0.35), {
    fill: gold,
  });

  // 5) 12° 微俯視梯形案面（10.8pt 進深，足以穩穩承接雙肘、手帳與茶杯！）
  const topOps = trapezoidTopOps(cx, yBack, yFront, wBack, wFront, 3.0);
  p.draw(topOps, {
    grad: lin(cx - 38, yBack, cx + 38, yFront, [
      { p: 0.0, c: [255, 253, 247, 1] },
      { p: 0.62, c: [246, 239, 225, 1] },
      { p: 1.0, c: [228, 218, 200, 1] },
    ]),
    stroke: line,
    lw: 0.98,
  });

  // 6) 中央深海藍星軌桌墊 + 左角星芒羽管墨水瓶微道具 + 杯墊落點暗紋
  const padOps = trapezoidTopOps(cx, yBack + 1.5, yFront - 1.4, 52.0, 58.0, 2.0);
  p.draw(padOps, {
    grad: lin(cx - 26, yBack + 1.5, cx + 26, yFront - 1.4, [
      { p: 0.0, c: [62, 76, 120, 0.95] },
      { p: 1.0, c: [38, 48, 82, 0.96] },
    ]),
    stroke: gold,
    lw: 0.68,
  });
  drawFourStarGem(p, cx - 22.0, yFront - 3.6, 0.16, [255, 236, 168, 0.9]);
  drawFourStarGem(p, cx + 22.0, yFront - 3.6, 0.16, [176, 234, 252, 0.9]);
  drawMiniDeskCoaster(p, cx, yFront - 4.5, [242, 198, 96, 0.55], [52, 64, 104, 0.72]);

  // 左角微型星芒墨水瓶與小金星鎮紙（X = cx - 33.5，避開雙肘與手帳區）
  const ix = cx - 33.8;
  const iy = yFront - 4.2;
  p.draw(ellipse(ix, iy + 1.6, 3.1, 1.1), { fill: [28, 34, 56, 0.18] });
  p.draw(rrect(ix - 2.3, iy - 1.6, 4.6, 3.2, 1.1), {
    fill: [48, 68, 118, 1],
    stroke: line,
    lw: 0.58,
  });
  p.draw(rrect(ix - 1.5, iy - 2.6, 3.0, 1.2, 0.45), {
    fill: gold,
    stroke: [120, 82, 28, 1],
    lw: 0.42,
  });
  p.draw(
    [
      { op: 'M', x: ix + 0.4, y: iy - 2.4 },
      { op: 'Q', cx: ix - 2.2, cy: iy - 6.2, x: ix - 4.0, y: iy - 7.4 },
      { op: 'Q', cx: ix - 1.2, cy: iy - 6.8, x: ix + 1.1, y: iy - 2.4 },
      { op: 'Z' },
    ],
    { fill: [255, 252, 242, 0.96], stroke: [112, 98, 124, 0.85], lw: 0.45 }
  );
}

function drawSongAltar(p, cx, cy, pressY) {
  const sink = pressY * 0.16;
  const yBack = cy - 8.6 + sink;
  const yFront = cy + 2.2 + sink;
  const yLip = yFront + 2.8;
  const daisY = cy + 31.0;
  const wBack = 76.5;
  const wFront = 85.5;
  const wood = [188, 144, 98, 1];
  const woodHi = [232, 202, 156, 1];
  const woodLo = [138, 98, 62, 1];
  const woodDeep = [96, 65, 42, 1];
  const line = [80, 53, 35, 1];
  const jade = [118, 158, 138, 1];

  drawUnderDeskArchAO(p, cx, yLip);

  // 後排內側外撇圓材足 + 前排外側宋式夾頭榫直足（直達藤編木月台頂面！）
  for (const s of [-1, 1]) {
    drawGroundedTaperedLeg(p, cx + s * 30.8, yFront - 0.8, cx + s * 31.8, daisY - 3.4, {
      wTop: 2.7,
      wFoot: 1.9,
      fillHi: woodLo,
      fillLo: woodDeep,
      stroke: line,
      aoAlpha: 0.15,
    });
    drawGroundedTaperedLeg(p, cx + s * 38.2, yLip - 0.5, cx + s * 39.8, daisY, {
      wTop: 3.4,
      wFoot: 2.3,
      fillHi: wood,
      fillLo: woodLo,
      stroke: line,
      aoAlpha: 0.22,
    });
  }

  // 宋式雲紋中空拱形牙板與兩側牙頭
  p.draw(
    [
      { op: 'M', x: cx - 40.4, y: yLip - 0.6 },
      { op: 'L', x: cx + 40.4, y: yLip - 0.6 },
      { op: 'L', x: cx + 38.8, y: yLip + 6.2 },
      { op: 'Q', cx: cx + 33.2, cy: yLip + 6.4, x: cx + 29.5, y: yLip + 2.3 },
      { op: 'Q', cx, cy: yLip + 0.6, x: cx - 29.5, y: yLip + 2.3 },
      { op: 'Q', cx: cx - 33.2, cy: yLip + 6.4, x: cx - 38.8, y: yLip + 6.2 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, yLip - 0.5, cx, yLip + 6.2, [
        { p: 0, c: [198, 158, 112, 1] },
        { p: 1, c: [129, 88, 54, 1] },
      ]),
      stroke: line,
      lw: 0.88,
    }
  );
  p.draw(
    [
      { op: 'M', x: cx - 29.2, y: yLip + 1.9 },
      { op: 'Q', cx, cy: yLip + 0.3, x: cx + 29.2, y: yLip + 1.9 },
    ],
    { stroke: [239, 214, 169, 0.78], lw: 0.65 }
  );

  // 案面厚邊與梯形桌面
  p.draw(rrect(cx - wFront * 0.5, yFront - 0.7, wFront, 3.6, 1.7), {
    grad: lin(cx, yFront, cx, yLip, [
      { p: 0, c: [176, 130, 86, 1] },
      { p: 1, c: [112, 74, 46, 1] },
    ]),
    stroke: line,
    lw: 0.9,
  });
  const topOps = trapezoidTopOps(cx, yBack, yFront, wBack, wFront, 2.6);
  p.draw(topOps, {
    grad: lin(cx - 38, yBack, cx + 38, yFront, [
      { p: 0.0, c: woodHi },
      { p: 0.62, c: wood },
      { p: 1.0, c: [158, 115, 74, 1] },
    ]),
    stroke: line,
    lw: 0.96,
  });

  // 左右宋式飛翹案耳（翹頭）
  for (const s of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: cx + s * 41.2, y: yFront - 0.3 },
        { op: 'C', c1x: cx + s * 42.6, c1y: yFront - 2.8, c2x: cx + s * 43.8, c2y: yBack - 0.8, x: cx + s * 46.2, y: yBack - 1.6 },
        { op: 'Q', cx: cx + s * 47.0, cy: yBack - 1.7, x: cx + s * 46.5, y: yBack + 0.2 },
        { op: 'C', c1x: cx + s * 45.4, c1y: yBack + 2.4, c2x: cx + s * 43.4, c2y: yFront - 0.2, x: cx + s * 42.6, y: yFront + 1.2 },
        { op: 'Z' },
      ],
      { fill: woodHi, stroke: line, lw: 0.8 }
    );
  }

  // 青瓷織席桌墊 + 中心茶盞杯墊 + 左角微型三足青瓷香爐
  const matOps = trapezoidTopOps(cx, yBack + 1.6, yFront - 1.5, 50.0, 56.0, 1.8);
  p.draw(matOps, {
    fill: [242, 246, 236, 0.88],
    stroke: jade,
    lw: 0.68,
  });
  drawMiniDeskCoaster(p, cx, yFront - 4.5, jade, [215, 237, 229, 0.85]);

  const bx = cx - 33.5;
  const by = yFront - 4.2;
  p.draw(ellipse(bx, by + 1.7, 3.2, 1.1), { fill: [42, 34, 26, 0.18] });
  p.draw(ellipse(bx, by, 3.0, 2.1), {
    fill: [188, 222, 208, 1],
    stroke: [56, 92, 82, 1],
    lw: 0.6,
  });
  p.draw(ellipse(bx, by - 1.6, 2.2, 0.85), {
    fill: [216, 178, 98, 1],
    stroke: [98, 70, 34, 1],
    lw: 0.45,
  });
}

function drawCeladonSumeruTable(p, cx, cy, pressY) {
  const sink = pressY * 0.16;
  const yBack = cy - 8.6 + sink;
  const yFront = cy + 2.2 + sink;
  const yLip = yFront + 2.8;
  const daisY = cy + 31.0;
  const wBack = 76.0;
  const wFront = 85.0;
  const line = [44, 73, 68, 1];
  const brass = [196, 152, 76, 1];

  drawUnderDeskArchAO(p, cx, yLip);

  for (const s of [-1, 1]) {
    drawGroundedTaperedLeg(p, cx + s * 30.6, yFront - 0.8, cx + s * 31.4, daisY - 3.4, {
      wTop: 2.6,
      wFoot: 1.85,
      fillHi: [96, 138, 126, 1],
      fillLo: [58, 92, 85, 1],
      stroke: line,
      sabot: brass,
    });
    drawGroundedCabrioleLeg(p, cx + s * 38.0, yLip - 0.5, cx + s * 39.0, daisY, s, {
      wTop: 3.5,
      wFoot: 2.3,
      bow: 2.5,
      fillHi: [148, 192, 178, 1],
      fillLo: [76, 118, 108, 1],
      stroke: line,
      sabot: brass,
    });
  }

  p.draw(
    [
      { op: 'M', x: cx - 40.0, y: yLip - 0.6 },
      { op: 'L', x: cx + 40.0, y: yLip - 0.6 },
      { op: 'L', x: cx + 38.6, y: yLip + 5.8 },
      { op: 'Q', cx: cx + 33.0, cy: yLip + 5.8, x: cx + 29.2, y: yLip + 2.0 },
      { op: 'Q', cx, cy: yLip + 0.4, x: cx - 29.2, y: yLip + 2.0 },
      { op: 'Q', cx: cx - 33.0, cy: yLip + 5.8, x: cx - 38.6, y: yLip + 5.8 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, yLip, cx, yLip + 5.8, [
        { p: 0, c: [158, 199, 187, 1] },
        { p: 1, c: [72, 112, 103, 1] },
      ]),
      stroke: line,
      lw: 0.86,
    }
  );

  p.draw(rrect(cx - wFront * 0.5, yFront - 0.7, wFront, 3.6, 1.8), {
    grad: lin(cx, yFront, cx, yLip, [
      { p: 0, c: [127, 169, 155, 1] },
      { p: 1, c: [53, 92, 86, 1] },
    ]),
    stroke: line,
    lw: 0.9,
  });
  const topOps = trapezoidTopOps(cx, yBack, yFront, wBack, wFront, 2.8);
  p.draw(topOps, {
    grad: lin(cx - 36, yBack, cx + 36, yFront, [
      { p: 0, c: [233, 248, 240, 1] },
      { p: 0.58, c: [188, 224, 212, 1] },
      { p: 1, c: [132, 177, 163, 1] },
    ]),
    stroke: line,
    lw: 0.94,
  });
  const matOps = trapezoidTopOps(cx, yBack + 1.6, yFront - 1.5, 50.0, 56.0, 1.8);
  p.draw(matOps, { stroke: brass, lw: 0.65 });
  drawMiniDeskCoaster(p, cx, yFront - 4.5, brass, [224, 243, 234, 0.86]);
}

function drawLacquerLotusTable(p, cx, cy, pressY) {
  const sink = pressY * 0.16;
  const yBack = cy - 8.6 + sink;
  const yFront = cy + 2.2 + sink;
  const yLip = yFront + 2.8;
  const daisY = cy + 31.0;
  const wBack = 77.0;
  const wFront = 86.0;
  const line = [77, 29, 25, 1];
  const gold = [226, 178, 94, 1];
  const red = [168, 56, 46, 1];
  const redHi = [218, 102, 78, 1];

  drawUnderDeskArchAO(p, cx, yLip);

  for (const s of [-1, 1]) {
    drawGroundedTaperedLeg(p, cx + s * 30.8, yFront - 0.8, cx + s * 31.4, daisY - 3.4, {
      wTop: 2.7,
      wFoot: 1.9,
      fillHi: [132, 42, 38, 1],
      fillLo: [88, 26, 26, 1],
      stroke: line,
      sabot: gold,
      aoAlpha: 0.16,
    });
    drawGroundedCabrioleLeg(p, cx + s * 38.2, yLip - 0.6, cx + s * 39.2, daisY, s, {
      wTop: 3.6,
      wFoot: 2.35,
      bow: 2.8,
      fillHi: redHi,
      fillLo: [112, 32, 30, 1],
      stroke: line,
      sabot: gold,
      aoAlpha: 0.22,
    });
  }

  // 蓮瓣描金中空拱形牙板
  p.draw(
    [
      { op: 'M', x: cx - 40.4, y: yLip - 0.6 },
      { op: 'L', x: cx + 40.4, y: yLip - 0.6 },
      { op: 'L', x: cx + 39.0, y: yLip + 6.2 },
      { op: 'Q', cx: cx + 33.4, cy: yLip + 6.5, x: cx + 29.4, y: yLip + 2.4 },
      { op: 'Q', cx: cx + 14.0, cy: yLip + 1.2, x: cx, y: yLip + 2.4 },
      { op: 'Q', cx: cx - 14.0, cy: yLip + 1.2, x: cx - 29.4, y: yLip + 2.4 },
      { op: 'Q', cx: cx - 33.4, cy: yLip + 6.5, x: cx - 39.0, y: yLip + 6.2 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, yLip - 0.5, cx, yLip + 6.2, [
        { p: 0, c: redHi },
        { p: 0.64, c: red },
        { p: 1, c: [101, 31, 28, 1] },
      ]),
      stroke: line,
      lw: 0.88,
    }
  );
  p.draw(
    [
      { op: 'M', x: cx - 29.2, y: yLip + 1.9 },
      { op: 'Q', cx: cx - 14.0, cy: yLip + 0.7, x: cx, y: yLip + 1.9 },
      { op: 'Q', cx: cx + 14.0, cy: yLip + 0.7, x: cx + 29.2, y: yLip + 1.9 },
    ],
    { stroke: gold, lw: 0.76 }
  );

  p.draw(rrect(cx - wFront * 0.5, yFront - 0.7, wFront, 3.6, 1.8), {
    grad: lin(cx, yFront, cx, yLip, [
      { p: 0, c: [152, 48, 40, 1] },
      { p: 1, c: [92, 26, 26, 1] },
    ]),
    stroke: line,
    lw: 0.9,
  });
  p.draw(rrect(cx - wFront * 0.5 + 2.6, yFront + 1.4, wFront - 5.2, 0.72, 0.35), {
    fill: gold,
  });

  const topOps = trapezoidTopOps(cx, yBack, yFront, wBack, wFront, 2.8);
  p.draw(topOps, {
    grad: lin(cx - 38, yBack, cx + 38, yFront, [
      { p: 0, c: [226, 118, 88, 1] },
      { p: 0.56, c: [182, 70, 54, 1] },
      { p: 1, c: [136, 42, 40, 1] },
    ]),
    stroke: line,
    lw: 0.96,
  });

  // 暖米描金織錦案墊 + 杯墊 + 左角微型宮燈鎮紙
  const matOps = trapezoidTopOps(cx, yBack + 1.6, yFront - 1.5, 50.5, 56.5, 1.8);
  p.draw(matOps, {
    fill: [255, 244, 224, 0.92],
    stroke: gold,
    lw: 0.72,
  });
  drawMiniDeskCoaster(p, cx, yFront - 4.5, [196, 138, 56, 0.85], [248, 228, 192, 0.9]);

  const lx = cx - 33.8;
  const ly = yFront - 4.4;
  p.draw(ellipse(lx, ly + 1.9, 3.0, 1.05), { fill: [48, 20, 18, 0.22] });
  p.draw(rrect(lx - 2.2, ly - 1.8, 4.4, 3.6, 1.4), {
    fill: [204, 58, 48, 1],
    stroke: gold,
    lw: 0.62,
  });
  p.draw(ellipse(lx, ly - 2.0, 1.5, 0.6), { fill: gold });
}

function drawWalnutMoonTable(p, cx, cy, pressY) {
  const sink = pressY * 0.16;
  const yBack = cy - 8.6 + sink;
  const yFront = cy + 2.2 + sink;
  const yLip = yFront + 2.8;
  const daisY = cy + 31.0;
  const wBack = 77.0;
  const wFront = 86.0;
  const line = [32, 24, 20, 1];
  const brass = [206, 162, 84, 1];

  drawUnderDeskArchAO(p, cx, yLip);

  for (const s of [-1, 1]) {
    drawGroundedTaperedLeg(p, cx + s * 30.8, yFront - 0.8, cx + s * 31.4, daisY - 3.4, {
      wTop: 2.7,
      wFoot: 1.9,
      fillHi: [74, 50, 38, 1],
      fillLo: [44, 30, 24, 1],
      stroke: line,
      sabot: brass,
      aoAlpha: 0.16,
    });
    drawGroundedTaperedLeg(p, cx + s * 38.2, yLip - 0.5, cx + s * 39.4, daisY, {
      wTop: 3.5,
      wFoot: 2.3,
      fillHi: [112, 76, 54, 1],
      fillLo: [62, 42, 32, 1],
      stroke: line,
      sabot: brass,
      aoAlpha: 0.22,
    });
  }

  // 月洞中空拱門牙板（黃銅勾邊）
  p.draw(
    [
      { op: 'M', x: cx - 40.5, y: yLip - 0.6 },
      { op: 'L', x: cx + 40.5, y: yLip - 0.6 },
      { op: 'L', x: cx + 39.0, y: yLip + 6.2 },
      { op: 'Q', cx: cx + 33.0, cy: yLip + 6.2, x: cx + 29.2, y: yLip + 2.1 },
      { op: 'Q', cx, cy: yLip + 0.3, x: cx - 29.2, y: yLip + 2.1 },
      { op: 'Q', cx: cx - 33.0, cy: yLip + 6.2, x: cx - 39.0, y: yLip + 6.2 },
      { op: 'Z' },
    ],
    {
      grad: lin(cx, yLip - 0.5, cx, yLip + 6.2, [
        { p: 0, c: [112, 75, 54, 1] },
        { p: 1, c: [44, 29, 23, 1] },
      ]),
      stroke: line,
      lw: 0.88,
    }
  );
  p.draw(
    [
      { op: 'M', x: cx - 29.0, y: yLip + 1.8 },
      { op: 'Q', cx, cy: yLip + 0.1, x: cx + 29.0, y: yLip + 1.8 },
    ],
    { stroke: brass, lw: 0.78 }
  );

  p.draw(rrect(cx - wFront * 0.5, yFront - 0.7, wFront, 3.6, 1.7), {
    grad: lin(cx, yFront, cx, yLip, [
      { p: 0, c: [92, 62, 45, 1] },
      { p: 1, c: [48, 31, 24, 1] },
    ]),
    stroke: line,
    lw: 0.9,
  });
  p.draw(rrect(cx - wFront * 0.5 + 2.4, yFront + 1.4, wFront - 4.8, 0.7, 0.32), {
    fill: brass,
  });

  const topOps = trapezoidTopOps(cx, yBack, yFront, wBack, wFront, 2.6);
  p.draw(topOps, {
    grad: lin(cx - 38, yBack, cx + 38, yFront, [
      { p: 0, c: [152, 108, 76, 1] },
      { p: 0.56, c: [106, 72, 50, 1] },
      { p: 1, c: [70, 46, 34, 1] },
    ]),
    stroke: line,
    lw: 0.96,
  });

  // 墨青星圖桌墊 + 黃銅杯墊 + 左角微型黃銅星盤
  const matOps = trapezoidTopOps(cx, yBack + 1.6, yFront - 1.5, 50.5, 56.5, 1.8);
  p.draw(matOps, {
    fill: [32, 56, 66, 0.94],
    stroke: brass,
    lw: 0.68,
  });
  drawMiniDeskCoaster(p, cx, yFront - 4.5, brass, [42, 72, 84, 0.86]);
  drawFourStarGem(p, cx - 21.0, yFront - 3.8, 0.15, [238, 202, 118, 0.88]);
  drawFourStarGem(p, cx + 21.0, yFront - 3.8, 0.15, [173, 222, 226, 0.88]);

  const ax = cx - 33.8;
  const ay = yFront - 4.2;
  p.draw(ellipse(ax, ay + 1.6, 3.2, 1.1), { fill: [20, 16, 14, 0.24] });
  p.draw(ellipse(ax, ay - 0.8, 2.7, 2.4), {
    stroke: brass,
    lw: 0.68,
  });
  p.draw(ellipse(ax, ay - 0.8, 2.6, 1.0, -0.35), {
    stroke: [238, 204, 124, 0.9],
    lw: 0.52,
  });
  drawFourStarGem(p, ax, ay - 0.8, 0.12, [173, 222, 226, 1]);
}

export function drawGroundBase(p, design, cx, cy, pressY = 0, scale = 1) {
  if (scale <= 0.04) return;
  p.save();
  if (scale < 0.999) p.translateRotate(cx, cy, 0, scale, scale);
  if (design === 'academy_star') {
    drawAcademyStarDais(p, cx, cy, pressY);
  } else if (design === 'song_altar') {
    drawSongRattanDais(p, cx, cy, pressY);
  } else if (design === 'celadon_sumeru') {
    drawCeladonSumeruDais(p, cx, cy, pressY);
  } else if (design === 'lacquer_lotus') {
    drawLotusWovenDais(p, cx, cy, pressY);
  } else if (design === 'walnut_moon') {
    drawWalnutOctagonDais(p, cx, cy, pressY);
  } else {
    drawAcademyStarDais(p, cx, cy, pressY);
  }
  p.restore();
}

export function drawTableBase(p, design, cx, cy, scale = 1, pressY = 0, deskGlow = 0) {
  if (scale <= 0.04) return;
  p.save();
  if (scale < 0.999) p.translateRotate(cx, cy, 0, scale, scale);
  if (design === 'academy_star') {
    drawAcademyStarDesk(p, cx, cy, pressY);
  } else if (design === 'song_altar') {
    drawSongAltar(p, cx, cy, pressY);
  } else if (design === 'celadon_sumeru') {
    drawCeladonSumeruTable(p, cx, cy, pressY);
  } else if (design === 'lacquer_lotus') {
    drawLacquerLotusTable(p, cx, cy, pressY);
  } else if (design === 'walnut_moon') {
    drawWalnutMoonTable(p, cx, cy, pressY);
  } else {
    drawAcademyStarDesk(p, cx, cy, pressY);
  }

  // 伴寫 / 品茗期間案面柔和環境反光（Desk Bounce Glow）
  if (deskGlow > 0.02) {
    p.draw(ellipse(cx, cy - 2.6, 26.0, 4.4), {
      grad: rad(cx, cy - 2.6, 26.0, [
        { p: 0.0, c: [148, 228, 255, 0.32 * deskGlow] },
        { p: 1.0, c: [148, 228, 255, 0.0] },
      ]),
    });
  }
  p.restore();
}
