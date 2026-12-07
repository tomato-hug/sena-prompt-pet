// Modular V3: True 2.0-Head Compact Cloak Proportions, Natural Girl S-Curve Contrapposto,
// Soft Desktop Contact Shadow (No Pedestal Disc), Per-Skin Independent Props & 4 Viral Dances

const LINE_OUTER = [58, 46, 68, 1];
const LINE_SKIN = [118, 72, 80, 1];
const LINE_CLOTH = [76, 68, 90, 0.88];
const SKIN_TOP = [255, 245, 238, 1];
const SKIN_BOT = [255, 230, 218, 1];
const SKIN_SHADE = [228, 190, 198, 0.48];
const WHITE = [255, 255, 255, 1];
const PEEK_RIM_Y = 178;

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function drawMiniStar(p, cx, cy, r, fill, stroke = null, lw = 0.55, rotDeg = 0) {
  p.save();
  if (rotDeg) p.translateRotate(cx, cy, rotDeg);
  p.draw(
    [
      { op: 'M', x: cx, y: cy - r * 2.1 },
      { op: 'Q', cx: cx + r * 0.36, cy: cy - r * 0.36, x: cx + r * 1.9, y: cy },
      { op: 'Q', cx: cx + r * 0.36, cy: cy + r * 0.36, x: cx, y: cy + r * 2.1 },
      { op: 'Q', cx: cx - r * 0.36, cy: cy + r * 0.36, x: cx - r * 1.9, y: cy },
      { op: 'Q', cx: cx - r * 0.36, cy: cy - r * 0.36, x: cx, y: cy - r * 2.1 },
      { op: 'Z' },
    ],
    stroke ? { fill, stroke, lw } : { fill }
  );
  p.restore();
}

function drawCrescent(p, cx, cy, r, fill, stroke = [112, 76, 36, 1], lw = 0.58) {
  p.draw(
    [
      { op: 'M', x: cx + r * 0.55, y: cy - r * 0.95 },
      { op: 'C', c1x: cx - r * 0.95, c1y: cy - r * 0.95, c2x: cx - r * 1.0, c2y: cy + r * 1.0, x: cx + r * 0.62, y: cy + r * 0.92 },
      { op: 'C', c1x: cx - r * 0.25, c1y: cy + r * 0.62, c2x: cx - r * 0.25, c2y: cy - r * 0.62, x: cx + r * 0.55, y: cy - r * 0.95 },
      { op: 'Z' },
    ],
    { fill, stroke, lw }
  );
}

function drawPlumBlossom(p, cx, cy, r, petalFill = [255, 253, 246, 1], stroke = [196, 152, 74, 1], centerFill = [242, 196, 92, 1]) {
  for (let i = 0; i < 5; i++) {
    const ang = (i / 5) * Math.PI * 2 - Math.PI * 0.5;
    const px = cx + Math.cos(ang) * r * 0.68;
    const py = cy + Math.sin(ang) * r * 0.68;
    p.draw([{ op: 'OVAL', cx: px, cy: py, rx: r * 0.52, ry: r * 0.52 }], {
      fill: petalFill,
      stroke,
      lw: 0.52,
    });
  }
  p.draw([{ op: 'OVAL', cx, cy, rx: r * 0.36, ry: r * 0.36 }], {
    fill: centerFill,
    stroke,
    lw: 0.42,
  });
}

function drawSilkTassel(p, x, y, len, fill, stroke, swayX = 0) {
  p.draw(
    [
      { op: 'M', x: x - 1.3, y },
      { op: 'L', x: x + 1.3, y },
      { op: 'Q', cx: x + 2.2 + swayX * 0.6, cy: y + len * 0.58, x: x + 1.8 + swayX, y: y + len },
      { op: 'L', x: x + swayX, y: y + len - 1.1 },
      { op: 'L', x: x - 1.8 + swayX, y: y + len },
      { op: 'Q', cx: x - 2.2 + swayX * 0.6, cy: y + len * 0.58, x: x - 1.3, y },
      { op: 'Z' },
    ],
    { fill, stroke, lw: 0.58 }
  );
}

function drawMiniHeart(p, cx, cy, s = 1.0, fill = [242, 74, 118, 1], stroke = LINE_OUTER, lw = 0.62, rotDeg = 0) {
  p.save();
  if (rotDeg) p.translateRotate(cx, cy, rotDeg);
  p.draw(
    [
      { op: 'M', x: cx, y: cy + 2.1 * s },
      { op: 'C', c1x: cx - 3.0 * s, c1y: cy + 0.5 * s, c2x: cx - 3.1 * s, c2y: cy - 2.2 * s, x: cx - 1.2 * s, y: cy - 2.2 * s },
      { op: 'Q', cx, cy: cy - 2.1 * s, x: cx, y: cy - 0.9 * s },
      { op: 'Q', cx, cy: cy - 2.1 * s, x: cx + 1.2 * s, y: cy - 2.2 * s },
      { op: 'C', c1x: cx + 3.1 * s, c1y: cy - 2.2 * s, c2x: cx + 3.0 * s, c2y: cy + 0.5 * s, x: cx, y: cy + 2.1 * s },
      { op: 'Z' },
    ],
    stroke ? { fill, stroke, lw } : { fill }
  );
  p.restore();
}

function drawMiniStrawberry(p, cx, cy, s = 1.0, rotDeg = 0) {
  p.save();
  if (rotDeg) p.translateRotate(cx, cy, rotDeg);
  p.draw(
    [
      { op: 'M', x: cx, y: cy - 2.1 * s },
      { op: 'C', c1x: cx + 2.5 * s, c1y: cy - 1.9 * s, c2x: cx + 2.6 * s, c2y: cy + 1.0 * s, x: cx, y: cy + 2.35 * s },
      { op: 'C', c1x: cx - 2.6 * s, c1y: cy + 1.0 * s, c2x: cx - 2.5 * s, c2y: cy - 1.9 * s, x: cx, y: cy - 2.1 * s },
      { op: 'Z' },
    ],
    {
      grad: {
        type: 'radial',
        cx: cx - 0.5 * s,
        cy: cy - 0.5 * s,
        r: 2.8 * s,
        stops: [
          { p: 0.0, c: [255, 122, 142, 1] },
          { p: 0.58, c: [236, 46, 78, 1] },
          { p: 1.0, c: [176, 22, 52, 1] },
        ],
      },
      stroke: LINE_OUTER,
      lw: 0.68,
    }
  );
  p.draw(
    [
      { op: 'M', x: cx - 2.0 * s, y: cy - 1.65 * s },
      { op: 'Q', cx: cx - 0.8 * s, cy: cy - 2.8 * s, x: cx, y: cy - 1.75 * s },
      { op: 'Q', cx: cx + 0.8 * s, cy: cy - 2.8 * s, x: cx + 2.0 * s, y: cy - 1.65 * s },
      { op: 'Q', cx, cy: cy - 0.9 * s, x: cx - 2.0 * s, y: cy - 1.65 * s },
      { op: 'Z' },
    ],
    { fill: [74, 188, 102, 1], stroke: LINE_OUTER, lw: 0.52 }
  );
  for (const [dx, dy] of [[-0.65, -0.2], [0.65, -0.2], [0, 0.72]]) {
    p.draw([{ op: 'OVAL', cx: cx + dx * s, cy: cy + dy * s, rx: 0.24 * s, ry: 0.32 * s }], {
      fill: [255, 240, 172, 0.96],
    });
  }
  p.restore();
}

/**
 * 1. 去圆盘柔和透明落地阴影（告别手办圆盘底座感，让桌宠真正轻盈站立在用户桌面上！）
 * 随跳跃高度 bodyDy 自动微缩与淡化，增强真实重力呼吸感。
 */
export function drawSleekGroundStageV2(p, _skinLook, cx, _cy, _pressY = 0, visScale = 1.0, bodyDy = 0) {
  if (visScale <= 0.04) return;
  const jumpHeight = Math.max(0, -bodyDy);
  const jumpScale = clamp(1 - jumpHeight * 0.042, 0.52, 1.06);
  const alphaMul = visScale * clamp(1 - jumpHeight * 0.035, 0.45, 1.0);
  const shadowY = 179.4;

  p.draw([{ op: 'OVAL', cx, cy: shadowY, rx: 24.5 * jumpScale, ry: 4.4 * jumpScale }], {
    fill: [38, 30, 56, 0.12 * alphaMul],
  });
  p.draw([{ op: 'OVAL', cx, cy: shadowY - 0.2, rx: 15.2 * jumpScale, ry: 2.7 * jumpScale }], {
    fill: [28, 22, 46, 0.18 * alphaMul],
  });
}

/**
 * 2. 纯正 2.0 头身软萌 Q 版下肢 + 收窄圆润郁金香斗篷裙 + 自然少女 S 型重心站姿 & 热舞步伐引擎
 * - 头部高 60px（y: 56.5..116.5），下巴至鞋底高 61.5px（y: 117..178.5）=> 严格 1:1 黄金二头身！
 * - 裙底宽收窄至 48~51px（窄于头宽 68px），圆弧内收告别宽扁三角伞裙！
 */
export function drawStandingLowerBodyV2(p, cx, sy, opts = {}) {
  const {
    bodyDy = 0,
    airborne = false,
    skirtSwayX = 0,
    hipSwayX = 0,
    rightFootSwing = 0,
    leftFootSwing = null,
    skinLook,
    isWalking = false,
    stanceMode = 's_curve', // 's_curve' | 'walk' | 'dance'
    leftFootDx = 0,
    leftFootLift = 0,
    leftFootRot = 0,
    rightFootDx = 0,
    rightFootLift = 0,
    rightFootRot = 0,
    frontLeg = 0, // -1 left in front, +1 right in front
    spineDeg = 0,
  } = opts;
  const pal = skinLook.palette;
  const id = skinLook.id;

  const clampedHipSway = clamp(hipSwayX, -2.5, 2.5);
  const hipCx = cx + clampedHipSway;
  const hipTopY = sy + bodyDy; // 严格 1:1 跟随躯干 dy，确保腰带与裙头 0.00px 撕裂！
  const groundBaseY = airborne
    ? sy + bodyDy
    : bodyDy < -2.4
      ? sy + (bodyDy + 2.4) * 0.85
      : sy + clamp(bodyDy * 0.16, -0.4, 0.45);
  const mode = isWalking ? 'walk' : stanceMode;

  const legs = [-1, 1].map((sDir) => {
    if (mode === 'walk') {
      const rawSwing =
        sDir === 1
          ? rightFootSwing
          : leftFootSwing !== null
            ? leftFootSwing
            : -rightFootSwing * 0.25;
      const walkDepth = (sDir === 1 ? rightFootSwing : leftFootSwing ?? 0) / 5.0;
      const baseOffsetY = 2.0 - Math.max(0, -walkDepth) * 2.8;
      const swingY = walkDepth * 2.0;
      const swingX = rawSwing * 0.32;
      const hipX = hipCx + sDir * 6.0;
      const ankleX = lerp(cx, hipCx, 0.65) + sDir * 5.4 + swingX;
      const ankleY = groundBaseY + 12.8 + baseOffsetY + swingY;
      const kneeX = lerp(hipX, ankleX, 0.52);
      const kneeY = lerp(hipTopY, ankleY, 0.46);
      const shoeToeRot = sDir === -1 ? 0.06 : -0.06;
      return { sDir, hipX, kneeX, kneeY, ankleX, ankleY, shoeToeRot, lift: Math.max(0, -swingY), z: walkDepth };
    }

    if (mode === 'dance') {
      const fDx = clamp(sDir === -1 ? leftFootDx : rightFootDx, -4.2, 4.2);
      const fLift = clamp(sDir === -1 ? leftFootLift : rightFootLift, 0, 3.6);
      const fRotDeg = clamp(sDir === -1 ? leftFootRot : rightFootRot, -16, 16);
      const hipX = hipCx + sDir * 5.8;
      const ankleX = lerp(cx, hipCx, 0.78) + sDir * 5.5 + fDx;
      const ankleY = groundBaseY + 13.2 - fLift;
      const kneeX = lerp(hipX, ankleX, 0.54) + sDir * clamp((fLift - 0.5) * 0.45, 0, 0.7);
      const kneeY = lerp(hipTopY, ankleY, 0.46) - fLift * 0.2;
      const z = frontLeg !== 0 ? (sDir === frontLeg ? 1 : -1) : fLift * 0.1;
      return {
        sDir,
        hipX,
        kneeX,
        kneeY,
        ankleX,
        ankleY,
        shoeToeRot: (fRotDeg * Math.PI) / 180,
        lift: fLift,
        z,
      };
    }

    // 默认：双脚齐平稳稳站立 + 自然微内八可爱站姿（彻底消除崴脚点地与歪胯感！）
    const hipX = hipCx + sDir * 5.8;
    const ankleX = lerp(cx, hipCx, 0.65) + sDir * 5.2;
    const ankleY = groundBaseY + 13.2;
    const kneeX = lerp(hipX, ankleX, 0.52);
    const kneeY = lerp(hipTopY, ankleY, 0.45);
    const shoeToeRot = -sDir * 0.062;
    return { sDir, hipX, kneeX, kneeY, ankleX, ankleY, shoeToeRot, lift: 0, z: sDir * 0.05 };
  });

  legs.sort((a, b) => a.z - b.z);

  for (const leg of legs) {
    const { sDir, hipX, kneeX, kneeY, ankleX, ankleY, shoeToeRot, lift = 0 } = leg;
    const wThigh = 5.6;
    const thighOps = [
      { op: 'M', x: hipX - wThigh, y: hipTopY - 2.4 },
      { op: 'C', c1x: hipX - wThigh, c1y: hipTopY + 1.8, c2x: kneeX - 5.1, c2y: kneeY - 0.8, x: kneeX - 4.8, y: kneeY + 2.1 },
      { op: 'Q', cx: kneeX, cy: kneeY + 3.5, x: kneeX + 4.8, y: kneeY + 2.1 },
      { op: 'C', c1x: kneeX + 5.1, c1y: kneeY - 0.8, c2x: hipX + wThigh, c2y: hipTopY + 1.8, x: hipX + wThigh, y: hipTopY - 2.4 },
      { op: 'Z' },
    ];
    p.draw(thighOps, {
      grad: {
        type: 'linear',
        x1: hipX,
        y1: hipTopY - 2,
        x2: kneeX,
        y2: kneeY + 2.5,
        stops: [
          { p: 0.0, c: SKIN_BOT },
          { p: 0.6, c: SKIN_TOP },
          { p: 1.0, c: [253, 222, 212, 1] },
        ],
      },
    });
    p.save();
    p.clip(thighOps);
    p.draw([{ op: 'RRECT', x: hipX - 7, y: hipTopY - 2.7, w: 14, h: 4.8, r: 0 }], {
      blend: 'multiply',
      fill: SKIN_SHADE,
    });
    p.draw([{ op: 'OVAL', cx: kneeX, cy: kneeY + 0.3, rx: 2.9, ry: 1.4 }], {
      fill: [255, 132, 148, 0.32],
    });
    p.restore();
    p.draw(thighOps, { stroke: LINE_SKIN, lw: 1.18 });

    // 圆润 Q 弹短袜小腿
    const sockTopY = kneeY + 0.8;
    const wTop = 4.95;
    const wBot = 4.35;
    const sockOps = [
      { op: 'M', x: kneeX - wTop, y: sockTopY },
      { op: 'Q', cx: kneeX, cy: sockTopY + 1.1, x: kneeX + wTop, y: sockTopY },
      { op: 'Q', cx: (kneeX + ankleX) * 0.5 + wTop * 1.03, cy: (sockTopY + ankleY) * 0.5, x: ankleX + wBot, y: ankleY + 1.0 },
      { op: 'Q', cx: ankleX, cy: ankleY + 2.2, x: ankleX - wBot, y: ankleY + 1.0 },
      { op: 'Q', cx: (kneeX + ankleX) * 0.5 - wTop * 1.03, cy: (sockTopY + ankleY) * 0.5, x: kneeX - wTop, y: sockTopY },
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
      stroke: LINE_CLOTH,
      lw: 1.12,
    });
    p.draw(
      [
        { op: 'M', x: kneeX - wTop + 0.3, y: sockTopY + 1.4 },
        { op: 'Q', cx: kneeX, cy: sockTopY + 2.3, x: kneeX + wTop - 0.3, y: sockTopY + 1.4 },
      ],
      { stroke: id === 'patissier' ? [242, 106, 148, 0.95] : [216, 178, 96, 0.92], lw: 0.85 }
    );
    if (id === 'patissier') {
      p.draw(
        [
          { op: 'M', x: kneeX - wTop + 0.5, y: sockTopY + 3.0 },
          { op: 'Q', cx: kneeX, cy: sockTopY + 3.8, x: kneeX + wTop - 0.5, y: sockTopY + 3.0 },
        ],
        { stroke: [252, 162, 192, 0.92], lw: 0.72 }
      );
    } else if (id === 'jinli') {
      p.draw(
        [
          { op: 'M', x: kneeX - 3.5, y: sockTopY + 3.0 },
          { op: 'Q', cx: kneeX - 1.7, cy: sockTopY + 2.1, x: kneeX, y: sockTopY + 3.0 },
          { op: 'Q', cx: kneeX + 1.7, cy: sockTopY + 2.1, x: kneeX + 3.5, y: sockTopY + 3.0 },
        ],
        { stroke: [228, 174, 78, 0.88], lw: 0.68 }
      );
    }

    // 单只脚底独立接触软阴影（落地脚实、点地/抬起脚轻淡！）
    const shoeX = ankleX - sDir * 0.25;
    const shoeY = ankleY + 2.3;
    const contactScale = clamp(1 - lift * 0.08, 0.55, 1.0);
    p.draw([{ op: 'OVAL', cx: shoeX, cy: 179.1, rx: 6.4 * contactScale, ry: 1.85 * contactScale }], {
      fill: [24, 22, 44, 0.22 * contactScale],
    });

    p.save();
    p.translateRotate(shoeX, shoeY, (shoeToeRot * 180) / Math.PI);
    const shoeOps = [
      { op: 'M', x: shoeX - 4.9, y: shoeY - 2.3 },
      { op: 'Q', cx: shoeX, cy: shoeY - 3.3, x: shoeX + 4.9, y: shoeY - 2.3 },
      { op: 'C', c1x: shoeX + 6.4, c1y: shoeY - 0.1, c2x: shoeX + 6.0, c2y: shoeY + 3.8, x: shoeX + 3.2, y: shoeY + 4.5 },
      { op: 'Q', cx: shoeX, cy: shoeY + 5.1, x: shoeX - 3.2, y: shoeY + 4.5 },
      { op: 'C', c1x: shoeX - 6.0, c1y: shoeY + 3.8, c2x: shoeX - 6.4, c2y: shoeY - 0.1, x: shoeX - 4.9, y: shoeY - 2.3 },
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
          { p: 0.65, c: pal.shoeMid },
          { p: 1.0, c: pal.shoeBot },
        ],
      },
      stroke: LINE_OUTER,
      lw: 1.24,
    });
    p.draw([{ op: 'OVAL', cx: shoeX, cy: shoeY - 1.1, rx: 2.8, ry: 1.35 }], { fill: WHITE });
    p.draw(
      [
        { op: 'M', x: shoeX - 4.2, y: shoeY - 0.4 },
        { op: 'Q', cx: shoeX, cy: shoeY + 0.5, x: shoeX + 4.2, y: shoeY - 0.4 },
      ],
      { stroke: pal.shoeStrap, lw: 1.2 }
    );
    if (id === 'qingci' || id === 'shanhai') {
      drawMiniStar(p, shoeX, shoeY + 2.1, 0.98, [244, 206, 108, 1]);
    } else if (id === 'jinli') {
      p.draw([{ op: 'OVAL', cx: shoeX, cy: shoeY + 2.1, rx: 1.0, ry: 0.8 }], {
        fill: [248, 206, 112, 1],
      });
    } else if (id === 'patissier') {
      drawMiniHeart(p, shoeX, shoeY + 2.0, 0.52, [255, 112, 152, 1], null);
    } else {
      p.draw([{ op: 'OVAL', cx: shoeX + sDir * 2.5, cy: shoeY - 0.4, rx: 0.9, ry: 0.9 }], {
        fill: [252, 218, 118, 1],
      });
    }
    p.restore();
  }

  // 收窄紧凑郁金香花苞裙（裙头 topY 1:1 刚性锁合上衣 yWaist，与上衣围绕同一腰枢 (hipCx, topY + 0.2) 联动微倾，彻底杜绝上下身撕裂！）
  const topY = hipTopY - 21.8; // 139.2 + bodyDy
  const h = 21.8;
  const by = topY + h; // 161.0 + bodyDy
  const topW = 31.2;
  const botW = id === 'classic' ? 53.5 : 56.8;
  const softSkirtLag = clamp(skirtSwayX, -2.0, 2.0);
  const hemCx = hipCx + softSkirtLag;
  const hemTilt = -clampedHipSway * 0.14;
  const useSkirtSpineRot = Math.abs(spineDeg) > 0.02;
  if (useSkirtSpineRot) {
    p.save();
    p.translateRotate(hipCx, topY + 0.2, spineDeg * 0.56);
  }

  const tl = hipCx - topW * 0.5;
  const tr = hipCx + topW * 0.5;
  const bl = hemCx - botW * 0.5;
  const br = hemCx + botW * 0.5;
  const nPleats = 6;
  const topPts = [];
  const botPts = [];
  for (let i = 0; i <= nPleats; i++) {
    const u = i / nPleats;
    topPts.push({ x: tl + (tr - tl) * u, y: topY + 0.9 + Math.sin(u * Math.PI) * 0.8 });
    botPts.push({
      x: bl + (br - bl) * u,
      y: by + Math.sin(u * Math.PI) * 2.9 + (u - 0.5) * hemTilt * 2.0,
    });
  }

  const skirtOps = [{ op: 'M', x: topPts[0].x, y: topPts[0].y }];
  for (let i = 1; i <= nPleats; i++) {
    skirtOps.push({ op: 'L', x: topPts[i].x, y: topPts[i].y });
  }
  skirtOps.push({
    op: 'C',
    c1x: tr + 6.2 + softSkirtLag * 0.35,
    c1y: topY + h * 0.30,
    c2x: br + 1.8,
    c2y: topY + h * 0.78,
    x: botPts[nPleats].x,
    y: botPts[nPleats].y,
  });
  for (let i = nPleats - 1; i >= 0; i--) {
    const pR = botPts[i + 1];
    const pL = botPts[i];
    const midX = (pL.x + pR.x) * 0.5;
    const midY = (pL.y + pR.y) * 0.5 + 1.15;
    skirtOps.push({ op: 'Q', cx: midX, cy: midY, x: pL.x + (pR.x - pL.x) * 0.14, y: pL.y - 0.7 });
    skirtOps.push({ op: 'L', x: pL.x, y: pL.y });
  }
  skirtOps.push({
    op: 'C',
    c1x: bl - 1.8,
    c1y: topY + h * 0.78,
    c2x: tl - 6.2 + softSkirtLag * 0.35,
    c2y: topY + h * 0.30,
    x: topPts[0].x,
    y: topPts[0].y,
  });
  skirtOps.push({ op: 'Z' });

  const skirtGrad =
    id === 'qingci'
      ? {
          type: 'linear',
          x1: cx - 20,
          y1: topY,
          x2: cx + 22,
          y2: by + 3,
          stops: [
            { p: 0.0, c: [112, 168, 148, 1] },
            { p: 0.58, c: [148, 198, 178, 1] },
            { p: 1.0, c: [212, 236, 220, 1] },
          ],
        }
      : id === 'jinli'
        ? {
            type: 'linear',
            x1: cx - 20,
            y1: topY,
            x2: cx + 22,
            y2: by + 3,
            stops: [
              { p: 0.0, c: [182, 42, 44, 1] },
              { p: 0.62, c: [146, 28, 36, 1] },
              { p: 1.0, c: [108, 20, 28, 1] },
            ],
          }
        : id === 'shanhai'
          ? {
              type: 'linear',
              x1: cx - 20,
              y1: topY,
              x2: cx + 22,
              y2: by + 3,
              stops: [
                { p: 0.0, c: [248, 232, 186, 1] },
                { p: 0.65, c: [232, 198, 128, 1] },
                { p: 1.0, c: [204, 164, 92, 1] },
              ],
            }
          : id === 'patissier'
            ? {
                type: 'linear',
                x1: cx - 18,
                y1: topY,
                x2: cx + 18,
                y2: by + 3,
                stops: [
                  { p: 0.0, c: [255, 154, 186, 1] },
                  { p: 0.58, c: [242, 104, 148, 1] },
                  { p: 1.0, c: [206, 62, 108, 1] },
                ],
              }
            : {
                type: 'linear',
                x1: cx,
                y1: topY,
                x2: cx,
                y2: by + 3,
                stops: [
                  { p: 0.0, c: pal.skirtTop },
                  { p: 0.72, c: pal.skirtBot },
                  { p: 1.0, c: pal.skirtShade ?? pal.skirtBot },
                ],
              };

  p.draw(skirtOps, {
    grad: skirtGrad,
    glow: { c: [22, 24, 48, 0.14], r: 2.0, dx: 0, dy: 1.1 },
  });

  p.save();
  p.clip(skirtOps);
  for (let i = 1; i < nPleats; i++) {
    const tPt = topPts[i];
    const bPt = botPts[i];
    p.draw(
      [
        { op: 'M', x: tPt.x, y: tPt.y + 1.6 },
        { op: 'L', x: bPt.x, y: bPt.y - 1.2 },
      ],
      {
        stroke:
          id === 'jinli'
            ? [236, 186, 92, 0.42]
            : id === 'qingci'
              ? [72, 118, 102, 0.36]
              : id === 'patissier'
                ? [168, 42, 84, 0.36]
                : [132, 114, 96, 0.34],
        lw: 0.82,
      }
    );
  }

  const scx = lerp(hipCx, hemCx, 0.75);
  if (id === 'classic') {
    p.draw(
      [
        { op: 'M', x: bl - 4, y: by - 2.6 },
        { op: 'Q', cx: scx, cy: by + 1.1, x: br + 4, y: by - 2.6 },
      ],
      { stroke: pal.collarBot, lw: 2.0 }
    );
    p.draw(
      [
        { op: 'M', x: bl - 4, y: by - 4.8 },
        { op: 'Q', cx: scx, cy: by - 1.1, x: br + 4, y: by - 4.8 },
      ],
      { stroke: pal.collarTrim, lw: 0.85 }
    );
  } else if (id === 'qingci') {
    p.draw(
      [
        { op: 'M', x: bl - 4, y: by - 1.8 },
        { op: 'Q', cx: scx, cy: by + 2.0, x: br + 4, y: by - 1.8 },
      ],
      { stroke: [232, 194, 98, 0.95], lw: 1.25 }
    );
    for (const [ux, uy, sc] of [
      [-14, by - 4.6, 0.65],
      [2, by - 3.6, 0.72],
      [15, by - 5.0, 0.62],
    ]) {
      p.draw([{ op: 'OVAL', cx: scx + ux, cy: uy, rx: 4.8 * sc, ry: 2.4 * sc }], {
        fill: [248, 252, 246, 0.82],
        stroke: [204, 172, 92, 0.78],
        lw: 0.55,
      });
    }
    const crX = scx - 7.8;
    const crY = by - 7.8;
    p.draw(
      [
        { op: 'M', x: crX - 7.2, y: crY - 3.5 },
        { op: 'Q', cx: crX - 2.4, cy: crY - 4.8, x: crX + 1.2, y: crY - 0.4 },
        { op: 'Q', cx: crX + 5.0, cy: crY - 2.2, x: crX + 7.2, y: crY - 3.8 },
        { op: 'Q', cx: crX + 4.0, cy: crY + 1.8, x: crX - 1.0, y: crY + 2.6 },
        { op: 'Z' },
      ],
      { fill: [255, 253, 248, 0.98], stroke: [188, 148, 72, 0.88], lw: 0.58 }
    );
    p.draw([{ op: 'OVAL', cx: crX + 6.4, cy: crY - 3.6, rx: 0.85, ry: 0.7 }], {
      fill: [224, 62, 56, 1],
    });
  } else if (id === 'jinli') {
    for (let k = -2; k <= 2; k++) {
      const sx = scx + k * 8.6;
      const syWave = by - 2.0 + (1 - Math.abs(k) / 3.0) * 1.6;
      p.draw([{ op: 'OVAL', cx: sx, cy: syWave + 2.0, rx: 5.2, ry: 4.0 }], {
        fill: [198, 68, 54, 0.88],
        stroke: [246, 198, 96, 0.96],
        lw: 0.88,
      });
    }
    drawCrescent(p, scx + 1.2, by - 8.2, 1.85, [252, 214, 112, 1]);
    drawMiniStar(p, scx - 9.5, by - 8.8, 0.95, [252, 218, 122, 1]);
  } else if (id === 'shanhai') {
    for (const [wx, wy, wr] of [
      [scx - 15, by - 2.2, 6.8],
      [scx - 5, by - 1.0, 6.2],
      [scx + 12, by - 1.5, 6.4],
    ]) {
      p.draw([{ op: 'OVAL', cx: wx, cy: wy + 2.2, rx: wr, ry: 4.5 }], {
        fill: [58, 126, 138, 0.92],
        stroke: [238, 196, 102, 0.96],
        lw: 0.82,
      });
      p.draw([{ op: 'OVAL', cx: wx, cy: wy + 3.2, rx: wr * 0.58, ry: 2.6 }], {
        fill: [244, 236, 212, 0.85],
        stroke: [212, 168, 78, 0.85],
        lw: 0.5,
      });
    }
    drawMiniStar(p, scx + 2.0, by - 7.8, 1.1, [196, 152, 68, 1]);
  } else if (id === 'patissier') {
    // 浓巧甘纳许巧克力裙边 + 奶油白蕾丝滚边
    p.draw(
      [
        { op: 'M', x: bl - 4, y: by - 1.6 },
        { op: 'Q', cx: scx, cy: by + 2.2, x: br + 4, y: by - 1.6 },
      ],
      { stroke: [96, 52, 46, 0.96], lw: 2.3 }
    );
    p.draw(
      [
        { op: 'M', x: bl - 4, y: by - 3.8 },
        { op: 'Q', cx: scx, cy: by, x: br + 4, y: by - 3.8 },
      ],
      { stroke: [255, 250, 252, 0.95], lw: 0.95 }
    );
    // 法式甜点师标志性「波浪蕾丝雪白半身小围裙 + 双鲜红草莓刺绣」！
    const apTopW = 19.6;
    const apBotW = 28.4;
    const apTopY = topY + 0.6;
    const apBotY = by - 3.6;
    for (let k = -2; k <= 2; k++) {
      p.draw([{ op: 'OVAL', cx: scx + k * 5.6, cy: apBotY + 0.6, rx: 3.6, ry: 2.2 }], {
        fill: [255, 245, 250, 0.96],
        stroke: [224, 152, 178, 0.9],
        lw: 0.65,
      });
    }
    const apronOps = [
      { op: 'M', x: hipCx - apTopW * 0.5, y: apTopY },
      { op: 'L', x: hipCx + apTopW * 0.5, y: apTopY },
      { op: 'Q', cx: scx + apBotW * 0.54, cy: lerp(apTopY, apBotY, 0.6), x: scx + apBotW * 0.5, y: apBotY - 0.8 },
      { op: 'Q', cx: scx, cy: apBotY + 2.2, x: scx - apBotW * 0.5, y: apBotY - 0.8 },
      { op: 'Q', cx: scx - apBotW * 0.54, cy: lerp(apTopY, apBotY, 0.6), x: hipCx - apTopW * 0.5, y: apTopY },
      { op: 'Z' },
    ];
    p.draw(apronOps, {
      grad: {
        type: 'linear',
        x1: scx,
        y1: apTopY,
        x2: scx,
        y2: apBotY + 2,
        stops: [
          { p: 0.0, c: [255, 255, 255, 1] },
          { p: 0.75, c: [255, 246, 250, 1] },
          { p: 1.0, c: [252, 232, 240, 1] },
        ],
      },
      stroke: LINE_OUTER,
      lw: 0.92,
    });
    p.draw(
      [
        { op: 'M', x: scx - apBotW * 0.42, y: apBotY - 2.0 },
        { op: 'Q', cx: scx, cy: apBotY + 0.5, x: scx + apBotW * 0.42, y: apBotY - 2.0 },
      ],
      { stroke: [242, 132, 166, 0.82], lw: 0.65, dash: [2.0, 1.6] }
    );
    drawMiniStrawberry(p, scx - 6.8, apBotY - 5.2, 0.88, -12);
    drawMiniStrawberry(p, scx + 6.8, apBotY - 5.2, 0.88, 12);
    drawMiniHeart(p, scx, apBotY - 4.4, 0.58, [252, 138, 172, 1], null);
  }
  p.restore();
  p.draw(skirtOps, { stroke: LINE_OUTER, lw: 1.34 });
  if (useSkirtSpineRot) {
    p.restore();
  }
}

/**
 * 3. 四套皮肤紧凑斗篷式短上衣（高 20.4px，与收窄郁金香裙无缝衔接，支持 S 型微侧身与扭胯）
 */
export function drawUpperOutfitBodiceAndWaistV2(
  p,
  cx,
  dy,
  skinLook,
  peek = 0,
  swayX = 0,
  hipSwayX = 0,
  torsoTiltDeg = 0,
  sideTurnX = 0,
  spineDeg = 0
) {
  const id = skinLook.id;
  const pal = skinLook.palette;
  const yNeck = 118.8 + dy;
  const yShoulder = 122.4 + dy;
  const yWaist = lerp(139.4 + dy, PEEK_RIM_Y + 4, peek);
  const clampedHipSway = clamp(hipSwayX, -2.5, 2.5);
  const hipCx = cx + clampedHipSway * (1 - peek);
  const useSpinePivot = Math.abs(spineDeg) > 0.02 && peek < 0.35;
  const shoulderCx = useSpinePivot
    ? hipCx
    : cx + clamp(torsoTiltDeg * 0.22, -1.2, 1.2) * (1 - peek);
  const centerLineX = shoulderCx + sideTurnX * (1 - peek);

  p.save();
  if (useSpinePivot) {
    // 与下装郁金香裙共享完全相同的腰部旋转枢轴 (hipCx, yWaist)，腰线 0.00px 错位且带动领口/双肩自然呼吸律动！
    p.translateRotate(hipCx, yWaist, spineDeg);
  }

  // 山海星图专属：紧凑内收版墨青描金短披风燕尾分摆（紧贴收窄裙侧，绝不外炸！）
  if (id === 'shanhai' && peek < 0.42) {
    for (const sgn of [-1, 1]) {
      const flapOps = [
        { op: 'M', x: hipCx + sgn * 12.2, y: yWaist - 2.0 },
        { op: 'Q', cx: hipCx + sgn * 19.6, cy: yWaist + 2.6, x: hipCx + sgn * 22.8 + swayX * 0.35, y: yWaist + 7.8 },
        { op: 'Q', cx: hipCx + sgn * 17.8, cy: yWaist + 10.2, x: hipCx + sgn * 12.8, y: yWaist + 8.0 },
        { op: 'L', x: hipCx + sgn * 10.5, y: yWaist + 0.8 },
        { op: 'Z' },
      ];
      p.draw(flapOps, {
        grad: {
          type: 'linear',
          x1: hipCx + sgn * 12,
          y1: yWaist - 2,
          x2: hipCx + sgn * 22,
          y2: yWaist + 9,
          stops: [
            { p: 0.0, c: [52, 68, 88, 1] },
            { p: 1.0, c: [26, 38, 56, 1] },
          ],
        },
        stroke: LINE_OUTER,
        lw: 1.15,
      });
      p.draw(
        [
          { op: 'M', x: hipCx + sgn * 21.4 + swayX * 0.3, y: yWaist + 7.4 },
          { op: 'Q', cx: hipCx + sgn * 17.2, cy: yWaist + 9.0, x: hipCx + sgn * 13.4, y: yWaist + 7.2 },
        ],
        { stroke: [236, 194, 102, 0.95], lw: 0.82 }
      );
    }
  }

  // 紧凑梯形斗篷上衣体块（领窝中央微凹 2.6px 自然承托纤巧脖颈，上肩 -> 下腰连续过渡！）
  const bodyOps = [
    { op: 'M', x: shoulderCx - 6.2, y: yNeck },
    { op: 'Q', cx: centerLineX, cy: yNeck + 3.2, x: shoulderCx + 6.2, y: yNeck },
    { op: 'C', c1x: shoulderCx + 10.8, c1y: yNeck + 0.6, c2x: shoulderCx + 14.8, c2y: yShoulder - 1.2, x: shoulderCx + 16.8, y: yShoulder },
    { op: 'C', c1x: lerp(shoulderCx, hipCx, 0.45) + 16.4, c1y: yShoulder + 6.2, c2x: hipCx + 15.6, c2y: yWaist - 3.2, x: hipCx + 15.2, y: yWaist },
    { op: 'Q', cx: hipCx, cy: yWaist + 2.0, x: hipCx - 15.2, y: yWaist },
    { op: 'C', c1x: hipCx - 15.6, c1y: yWaist - 3.2, c2x: lerp(shoulderCx, hipCx, 0.45) - 16.4, c2y: yShoulder + 6.2, x: shoulderCx - 16.8, y: yShoulder },
    { op: 'C', c1x: shoulderCx - 14.8, c1y: yShoulder - 1.2, c2x: shoulderCx - 10.8, c2y: yNeck + 0.6, x: shoulderCx - 6.2, y: yNeck },
    { op: 'Z' },
  ];

  const bodiceGrad =
    id === 'qingci'
      ? {
          type: 'linear',
          x1: cx - 16,
          y1: yNeck,
          x2: cx + 16,
          y2: yWaist,
          stops: [
            { p: 0.0, c: [255, 254, 249, 1] },
            { p: 0.65, c: [244, 250, 242, 1] },
            { p: 1.0, c: [218, 236, 224, 1] },
          ],
        }
      : id === 'jinli'
        ? {
            type: 'linear',
            x1: cx - 16,
            y1: yNeck,
            x2: cx + 16,
            y2: yWaist,
            stops: [
              { p: 0.0, c: [204, 62, 54, 1] },
              { p: 0.65, c: [162, 38, 42, 1] },
              { p: 1.0, c: [118, 24, 32, 1] },
            ],
          }
        : id === 'shanhai'
          ? {
              type: 'linear',
              x1: cx - 16,
              y1: yNeck,
              x2: cx + 16,
              y2: yWaist,
              stops: [
                { p: 0.0, c: [58, 74, 98, 1] },
                { p: 0.65, c: [36, 50, 72, 1] },
                { p: 1.0, c: [22, 34, 52, 1] },
              ],
            }
          : id === 'patissier'
            ? {
                type: 'linear',
                x1: cx - 16,
                y1: yNeck,
                x2: cx + 16,
                y2: yWaist,
                stops: [
                  { p: 0.0, c: [122, 72, 62, 1] },
                  { p: 0.62, c: [94, 52, 46, 1] },
                  { p: 1.0, c: [68, 36, 32, 1] },
                ],
              }
            : {
                type: 'linear',
                x1: cx,
                y1: yNeck,
                x2: cx,
                y2: yWaist,
                stops: [
                  { p: 0.0, c: pal.capeTop },
                  { p: 0.72, c: pal.capeMid },
                  { p: 1.0, c: pal.capeShade },
                ],
              };

  p.draw(bodyOps, { grad: bodiceGrad });

  p.save();
  p.clip(bodyOps);
  if (id === 'qingci') {
    const cloudCollar = [
      { op: 'M', x: cx - 17, y: yNeck + 0.8 },
      { op: 'Q', cx: cx - 10.5, cy: yNeck + 8.8, x: centerLineX - 4.2, y: yNeck + 6.8 },
      { op: 'Q', cx: centerLineX, cy: yNeck + 10.6, x: centerLineX + 4.2, y: yNeck + 6.8 },
      { op: 'Q', cx: cx + 10.5, cy: yNeck + 8.8, x: cx + 17, y: yNeck + 0.8 },
      { op: 'L', x: cx + 17, y: yNeck - 2 },
      { op: 'L', x: cx - 17, y: yNeck - 2 },
      { op: 'Z' },
    ];
    p.draw(cloudCollar, {
      fill: [232, 246, 238, 0.96],
      stroke: [92, 142, 122, 0.92],
      lw: 0.85,
    });
    p.draw(
      [
        { op: 'M', x: centerLineX, y: yNeck + 5.2 },
        { op: 'L', x: lerp(centerLineX, hipCx, 0.7), y: yWaist },
      ],
      { stroke: [82, 132, 112, 0.9], lw: 0.92 }
    );
    for (const py of [yNeck + 12.2, yNeck + 16.4]) {
      p.draw(
        [
          { op: 'M', x: centerLineX - 3.2, y: py },
          { op: 'L', x: centerLineX + 3.2, y: py },
        ],
        { stroke: [82, 134, 112, 1], lw: 1.1 }
      );
    }
    p.draw([{ op: 'OVAL', cx: centerLineX, cy: yNeck + 8.0, rx: 2.7, ry: 2.7 }], {
      fill: [132, 194, 172, 1],
      stroke: [232, 188, 86, 1],
      lw: 0.92,
    });
    drawMiniStar(p, centerLineX, yNeck + 8.0, 0.92, [252, 224, 122, 1]);
  } else if (id === 'jinli') {
    const creamPanel = [
      { op: 'M', x: centerLineX + 1.8, y: yNeck + 2.0 },
      { op: 'L', x: cx + 16.5, y: yNeck + 3.8 },
      { op: 'L', x: hipCx + 15.8, y: yWaist + 1 },
      { op: 'L', x: hipCx - 2.6, y: yWaist + 1 },
      { op: 'Q', cx: centerLineX - 1.6, cy: yNeck + 11.2, x: centerLineX + 1.8, y: yNeck + 2.0 },
      { op: 'Z' },
    ];
    p.draw(creamPanel, {
      grad: {
        type: 'linear',
        x1: centerLineX,
        y1: yNeck + 2,
        x2: hipCx + 15,
        y2: yWaist,
        stops: [
          { p: 0.0, c: [255, 250, 236, 1] },
          { p: 1.0, c: [248, 226, 186, 1] },
        ],
      },
      stroke: [218, 162, 68, 1],
      lw: 0.95,
    });
    p.draw([{ op: 'OVAL', cx: centerLineX + 6.8, cy: yNeck + 13.4, rx: 3.1, ry: 1.75, rot: 0.48 }], {
      fill: [242, 118, 52, 1],
      stroke: [164, 58, 28, 1],
      lw: 0.55,
    });
    p.draw([{ op: 'OVAL', cx: centerLineX + 10.6, cy: yNeck + 8.6, rx: 2.3, ry: 2.0 }], {
      fill: [232, 72, 54, 1],
      stroke: [246, 198, 92, 1],
      lw: 0.58,
    });
    for (let i = 0; i < 2; i++) {
      const kx = centerLineX + 0.6 - i * 1.4;
      const ky = yNeck + 8.6 + i * 5.0;
      p.draw(
        [
          { op: 'M', x: kx - 2.6, y: ky },
          { op: 'L', x: kx + 2.6, y: ky },
        ],
        { stroke: [248, 202, 92, 1], lw: 1.15 }
      );
    }
  } else if (id === 'shanhai') {
    p.draw(
      [
        { op: 'M', x: centerLineX, y: yNeck + 3.2 },
        { op: 'L', x: lerp(centerLineX, hipCx, 0.7), y: yWaist },
      ],
      { stroke: [234, 192, 96, 0.95], lw: 1.0 }
    );
    for (const py of [yNeck + 8.2, yNeck + 13.2]) {
      p.draw(
        [
          { op: 'M', x: centerLineX - 2.8, y: py },
          { op: 'L', x: centerLineX + 2.8, y: py },
        ],
        { stroke: [244, 204, 106, 1], lw: 1.05 }
      );
    }
    p.draw([{ op: 'OVAL', cx: centerLineX + 8.6, cy: yNeck + 12.6, rx: 4.8, ry: 4.8 }], {
      fill: [24, 38, 58, 0.68],
      stroke: [232, 192, 102, 0.92],
      lw: 0.7,
    });
    drawMiniStar(p, centerLineX - 7.8, yNeck + 9.2, 0.92, [246, 208, 112, 1]);
  } else if (id === 'patissier') {
    // 草莓咖啡师：可可马甲中央的雪白奶油荷叶边前胸衬衣 + 可可小纽扣
    const bibOps = [
      { op: 'M', x: centerLineX - 6.8, y: yNeck + 0.5 },
      { op: 'L', x: centerLineX + 6.8, y: yNeck + 0.5 },
      { op: 'L', x: lerp(centerLineX, hipCx, 0.7) + 5.6, y: yWaist + 1.0 },
      { op: 'L', x: lerp(centerLineX, hipCx, 0.7) - 5.6, y: yWaist + 1.0 },
      { op: 'Z' },
    ];
    p.draw(bibOps, {
      fill: [255, 252, 253, 1],
      stroke: [242, 148, 178, 0.95],
      lw: 0.88,
    });
    for (const sgn of [-1, 1]) {
      p.draw(
        [
          { op: 'M', x: centerLineX + sgn * 6.8, y: yNeck + 2.0 },
          { op: 'Q', cx: centerLineX + sgn * 8.4, cy: yNeck + 7.2, x: centerLineX + sgn * 6.2, y: yNeck + 11.4 },
          { op: 'Q', cx: centerLineX + sgn * 8.0, cy: yNeck + 15.6, x: lerp(centerLineX, hipCx, 0.7) + sgn * 5.6, y: yWaist },
        ],
        { stroke: [255, 236, 244, 0.96], lw: 1.05 }
      );
    }
    for (const btnY of [yNeck + 11.2, yNeck + 15.8]) {
      p.draw([{ op: 'OVAL', cx: centerLineX, cy: btnY, rx: 0.95, ry: 0.95 }], {
        fill: [118, 62, 54, 1],
        stroke: [255, 214, 226, 0.9],
        lw: 0.45,
      });
    }
  }
  p.restore();
  p.draw(bodyOps, { stroke: LINE_OUTER, lw: 1.24 });

  if (id === 'patissier') {
    // 圆润雪白蕾丝彼得潘娃娃领（领心微开 V 口自然露出纤巧脖颈）+ 饱满草莓红缎面领结！
    for (const sgn of [-1, 1]) {
      p.draw(
        [
          { op: 'M', x: centerLineX + sgn * 0.4, y: yNeck + 4.2 },
          { op: 'C', c1x: centerLineX + sgn * 3.0, c1y: yNeck + 8.2, c2x: shoulderCx + sgn * 12.6, c2y: yNeck + 6.8, x: shoulderCx + sgn * 12.8, y: yNeck + 1.2 },
          { op: 'Q', cx: shoulderCx + sgn * 7.8, cy: yNeck - 0.8, x: centerLineX + sgn * 3.6, y: yNeck + 1.4 },
          { op: 'Q', cx: centerLineX + sgn * 1.6, cy: yNeck + 2.8, x: centerLineX + sgn * 0.4, y: yNeck + 4.2 },
          { op: 'Z' },
        ],
        { fill: [255, 253, 254, 1], stroke: LINE_OUTER, lw: 0.94 }
      );
    }
    const bx = centerLineX;
    const byBow = yNeck + 5.9;
    for (const sgn of [-1, 1]) {
      p.draw(
        [
          { op: 'M', x: bx, y: byBow },
          { op: 'C', c1x: bx + sgn * 3.6, c1y: byBow - 3.6, c2x: bx + sgn * 7.2, c2y: byBow - 2.2, x: bx + sgn * 6.5, y: byBow + 0.6 },
          { op: 'C', c1x: bx + sgn * 5.8, c1y: byBow + 3.1, c2x: bx + sgn * 2.8, c2y: byBow + 2.6, x: bx, y: byBow + 0.9 },
          { op: 'Z' },
        ],
        {
          fill: [236, 56, 98, 1],
          stroke: LINE_OUTER,
          lw: 0.88,
        }
      );
    }
    drawMiniHeart(p, bx, byBow + 0.4, 0.72, [255, 224, 126, 1], LINE_OUTER, 0.55);
  } else if (id !== 'classic') {
    p.draw(
      [
        { op: 'M', x: shoulderCx - 7.2, y: yNeck - 0.2 },
        { op: 'Q', cx: centerLineX, cy: yNeck + 4.8, x: shoulderCx + 7.2, y: yNeck - 0.2 },
        { op: 'L', x: shoulderCx + 6.4, y: yNeck + 2.4 },
        { op: 'Q', cx: centerLineX, cy: yNeck + 6.8, x: shoulderCx - 6.4, y: yNeck + 2.4 },
        { op: 'Z' },
      ],
      {
        fill: id === 'qingci' ? [232, 246, 238, 1] : id === 'jinli' ? [146, 30, 36, 1] : [38, 54, 76, 1],
        stroke: [234, 192, 96, 1],
        lw: 0.92,
      }
    );
  }

  // 高腰束带与立体腰饰（随扭胯 hipCx 灵动摆荡！）
  if (peek < 0.45) {
    const wy = yWaist - 0.3;
    const beltFill =
      id === 'qingci'
        ? [88, 148, 128, 1]
        : id === 'jinli'
          ? [78, 22, 32, 1]
          : id === 'shanhai'
            ? [46, 118, 126, 1]
            : id === 'patissier'
              ? [238, 86, 132, 1]
              : pal.collarTop;
    const beltOps = [
      { op: 'M', x: hipCx - 15.6, y: wy - 2.0 },
      { op: 'Q', cx: hipCx, cy: wy - 0.1, x: hipCx + 15.6, y: wy - 2.0 },
      { op: 'L', x: hipCx + 16.0, y: wy + 1.6 },
      { op: 'Q', cx: hipCx, cy: wy + 3.6, x: hipCx - 16.0, y: wy + 1.6 },
      { op: 'Z' },
    ];
    p.draw(beltOps, {
      fill: beltFill,
      stroke: LINE_OUTER,
      lw: 0.98,
    });

    const tSway = swayX + hipSwayX * 0.45;
    if (id === 'qingci') {
      const kx = hipCx + 8.8 + swayX * 0.35;
      const ky = wy + 1.5;
      for (const sgn of [-1, 1]) {
        p.draw([{ op: 'OVAL', cx: kx + sgn * 3.0, cy: ky, rx: 2.8, ry: 1.6, rot: sgn * 0.25 }], {
          fill: [86, 146, 126, 1],
          stroke: LINE_OUTER,
          lw: 0.78,
        });
      }
      drawCrescent(p, kx + 1.0 + tSway * 0.2, ky + 5.2, 2.0, [246, 198, 86, 1]);
      drawSilkTassel(p, kx + 1.2, ky + 8.6, 5.2, [224, 242, 232, 1], [86, 134, 116, 1], tSway * 0.5);
    } else if (id === 'jinli') {
      const kx = hipCx + 7.8 + swayX * 0.35;
      const ky = wy + 1.6;
      p.draw([{ op: 'OVAL', cx: kx, cy: ky + 4.2, rx: 3.1, ry: 3.1 }], {
        fill: [118, 192, 168, 1],
        stroke: LINE_OUTER,
        lw: 0.85,
      });
      p.draw([{ op: 'OVAL', cx: kx, cy: ky + 4.2, rx: 1.05, ry: 1.05 }], {
        fill: [162, 36, 40, 1],
      });
      p.draw([{ op: 'OVAL', cx: kx + tSway * 0.2, cy: ky + 8.6, rx: 2.4, ry: 1.9 }], {
        fill: [248, 202, 86, 1],
        stroke: LINE_OUTER,
        lw: 0.8,
      });
      drawSilkTassel(p, kx + tSway * 0.25, ky + 10.2, 6.2, [216, 48, 42, 1], [106, 20, 26, 1], tSway * 0.65);
    } else if (id === 'shanhai') {
      const kx = hipCx + 7.6 + swayX * 0.35;
      const ky = wy + 1.2;
      p.draw(
        [
          { op: 'M', x: kx - 1.6, y: ky + 1.2 },
          { op: 'L', x: kx - 2.6 + tSway * 0.3, y: ky + 12.6 },
          { op: 'L', x: kx + 1.0 + tSway * 0.3, y: ky + 12.2 },
          { op: 'L', x: kx + 1.4, y: ky + 1.2 },
          { op: 'Z' },
        ],
        { fill: [42, 114, 122, 1], stroke: LINE_OUTER, lw: 0.78 }
      );
      const vx = kx + 3.4 + tSway * 0.25;
      const vy = ky + 7.2;
      p.draw([{ op: 'OVAL', cx: vx, cy: vy, rx: 3.2, ry: 3.2 }], {
        grad: {
          type: 'radial',
          cx: vx - 0.8,
          cy: vy - 0.8,
          r: 3.6,
          stops: [
            { p: 0.0, c: [255, 244, 212, 1] },
            { p: 0.55, c: [168, 138, 224, 0.95] },
            { p: 1.0, c: [76, 168, 214, 0.95] },
          ],
        },
        stroke: LINE_OUTER,
        lw: 0.85,
      });
    } else if (id === 'patissier') {
      // 腰侧莓果蝴蝶结 + 银质甜点小茶匙挂坠
      const kx = hipCx + 9.4 + swayX * 0.35;
      const ky = wy + 1.0;
      for (const sgn of [-1, 1]) {
        p.draw([{ op: 'OVAL', cx: kx + sgn * 2.8, cy: ky, rx: 2.7, ry: 1.55, rot: sgn * 0.25 }], {
          fill: [246, 112, 154, 1],
          stroke: LINE_OUTER,
          lw: 0.76,
        });
      }
      const spX = kx + 0.8 + tSway * 0.25;
      p.draw(
        [
          { op: 'M', x: kx + 0.4, y: ky + 1.2 },
          { op: 'L', x: spX, y: ky + 7.2 },
        ],
        { stroke: [232, 238, 248, 1], lw: 1.15 }
      );
      p.draw([{ op: 'OVAL', cx: spX, cy: ky + 8.6, rx: 1.75, ry: 2.35 }], {
        fill: [242, 246, 255, 1],
        stroke: LINE_OUTER,
        lw: 0.72,
      });
      drawMiniHeart(p, kx - 1.8 + tSway * 0.15, ky + 4.8, 0.58, [238, 52, 88, 1], LINE_OUTER, 0.5);
    }
  }
  p.restore();
}

/**
 * 4. 四套皮肤全覆盖高辨识度发饰（含扒边态 100% 区分）
 */
export function drawHairAccessoryV2(p, rig, skinLook) {
  const kind = skinLook.hairAccessory;
  if (!kind || kind === 'none') return;
  const dy = rig.bodyDy;
  const headX = rig.headX;
  const headY = rig.headY + dy;

  p.save();
  p.translateRotate(headX, headY, rig.headTiltDeg);

  if (kind === 'academy_star_clip') {
    const ax = headX + 20.5;
    const ay = headY - 12.8;
    p.draw([{ op: 'RRECT', x: ax - 6.2, y: ay - 1.5, w: 10.5, h: 3.0, r: 1.4, rot: 0.14 }], {
      fill: [42, 54, 92, 1],
      stroke: [246, 202, 98, 1],
      lw: 0.78,
    });
    drawMiniStar(p, ax + 3.8, ay + 0.4, 1.55, [252, 214, 102, 1], LINE_OUTER, 0.55, 12);
    p.draw([{ op: 'OVAL', cx: ax - 2.6, cy: ay - 0.1, rx: 1.0, ry: 1.0 }], {
      fill: [125, 224, 255, 1],
    });
  } else if (kind === 'jade_flower') {
    const ax = headX + 25.8;
    const ay = headY - 12.8;
    p.draw(
      [
        { op: 'M', x: ax + 1.5, y: ay + 1.0 },
        { op: 'Q', cx: ax + 9.2, cy: ay + 3.2, x: ax + 11.4, y: ay + 8.8 },
        { op: 'Q', cx: ax + 7.2, cy: ay + 10.2, x: ax + 1.0, y: ay + 3.8 },
        { op: 'Z' },
      ],
      { fill: [132, 186, 162, 0.92], stroke: LINE_OUTER, lw: 0.8 }
    );
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2 - Math.PI * 0.5;
      p.draw(
        [
          {
            op: 'OVAL',
            cx: ax + Math.cos(ang) * 3.8,
            cy: ay + Math.sin(ang) * 3.4,
            rx: 2.8,
            ry: 2.4,
            rot: ang,
          },
        ],
        { fill: [122, 178, 154, 1], stroke: [236, 196, 98, 1], lw: 0.72 }
      );
    }
    drawPlumBlossom(p, ax, ay, 3.2, [255, 254, 246, 1], [212, 168, 78, 1], [246, 204, 88, 1]);
    drawCrescent(p, ax + 1.0, ay + 9.8, 2.3, [248, 204, 92, 1]);
    p.draw([{ op: 'OVAL', cx: ax + 1.2, cy: ay + 14.2, rx: 1.5, ry: 2.4 }], {
      fill: [164, 218, 194, 1],
      stroke: LINE_OUTER,
      lw: 0.65,
    });
  } else if (kind === 'lantern_flower') {
    const ax = headX + 26.5;
    const ay = headY - 13.2;
    for (const sgn of [-1, 1]) {
      p.draw([{ op: 'OVAL', cx: ax + sgn * 4.6, cy: ay - 0.8, rx: 4.5, ry: 2.3, rot: sgn * 0.28 }], {
        fill: [212, 54, 48, 1],
        stroke: LINE_OUTER,
        lw: 0.85,
      });
    }
    drawPlumBlossom(p, ax, ay - 1.0, 2.9, [255, 238, 176, 1], [148, 72, 24, 1], [228, 68, 52, 1]);
    const lx = ax + 1.0;
    const ly = ay + 6.4;
    p.draw([{ op: 'OVAL', cx: lx, cy: ly, rx: 4.0, ry: 3.4 }], {
      grad: {
        type: 'radial',
        cx: lx - 0.8,
        cy: ly - 0.6,
        r: 4.2,
        stops: [
          { p: 0.0, c: [255, 232, 148, 1] },
          { p: 0.55, c: [238, 82, 58, 1] },
          { p: 1.0, c: [176, 36, 38, 1] },
        ],
      },
      stroke: LINE_OUTER,
      lw: 0.85,
    });
    p.draw([{ op: 'RRECT', x: lx - 2.2, y: ly - 4.1, w: 4.4, h: 1.2, r: 0.5 }], {
      fill: [246, 198, 86, 1],
      stroke: LINE_OUTER,
      lw: 0.5,
    });
    drawSilkTassel(p, lx, ly + 3.8, 5.2, [218, 52, 46, 1], [108, 22, 28, 1]);
  } else if (kind === 'star_pin') {
    const ax = headX - 31.2;
    const ay = headY - 13.8;
    p.draw([{ op: 'RRECT', x: ax, y: ay, w: 20.0, h: 1.75, r: 0.85, rot: (-18 * Math.PI) / 180 }], {
      fill: [244, 204, 108, 1],
      stroke: LINE_OUTER,
      lw: 0.72,
    });
    drawCrescent(p, ax + 1.8, ay + 5.6, 2.7, [246, 198, 88, 1]);
    drawMiniStar(p, ax + 9.0, ay - 1.2, 1.5, [156, 228, 238, 1], LINE_OUTER, 0.55, 16);
    p.draw(
      [
        { op: 'M', x: ax + 2.2, y: ay + 8.2 },
        { op: 'L', x: ax + 1.6, y: ay + 14.8 },
      ],
      { stroke: [232, 188, 92, 0.96], lw: 0.72 }
    );
    drawMiniStar(p, ax + 1.6, ay + 16.0, 1.15, [252, 216, 108, 1]);
  } else if (kind === 'strawberry_beret') {
    // 草莓甜心专属：斜戴在右耳前上方的「法式马卡龙粉甜点师迷你贝雷帽 + 鲜红草莓奶油花发夹」！
    const bx = headX + 18.2;
    const by = headY - 22.8;
    p.save();
    p.translateRotate(bx, by, 17);
    p.draw([{ op: 'RRECT', x: bx - 9.2, y: by + 1.8, w: 18.4, h: 2.6, r: 1.1 }], {
      fill: [98, 54, 48, 1],
      stroke: LINE_OUTER,
      lw: 0.82,
    });
    const beretOps = [
      { op: 'M', x: bx - 10.6, y: by + 2.2 },
      { op: 'C', c1x: bx - 12.8, c1y: by - 4.2, c2x: bx - 4.6, c2y: by - 6.8, x: bx + 0.8, y: by - 6.4 },
      { op: 'C', c1x: bx + 6.8, c1y: by - 6.0, c2x: bx + 12.8, c2y: by - 2.6, x: bx + 10.4, y: by + 2.4 },
      { op: 'Q', cx: bx, cy: by + 3.4, x: bx - 10.6, y: by + 2.2 },
      { op: 'Z' },
    ];
    p.draw(beretOps, {
      grad: {
        type: 'linear',
        x1: bx - 8,
        y1: by - 6.5,
        x2: bx + 8,
        y2: by + 3,
        stops: [
          { p: 0.0, c: [255, 198, 216, 1] },
          { p: 0.55, c: [248, 122, 162, 1] },
          { p: 1.0, c: [218, 74, 122, 1] },
        ],
      },
      stroke: LINE_OUTER,
      lw: 1.05,
    });
    p.draw(
      [
        { op: 'M', x: bx + 0.4, y: by - 6.2 },
        { op: 'Q', cx: bx + 1.2, cy: by - 8.6, x: bx + 2.2, y: by - 7.8 },
      ],
      { stroke: LINE_OUTER, lw: 1.15 }
    );
    p.draw([{ op: 'OVAL', cx: bx - 3.6, cy: by - 2.6, rx: 3.4, ry: 1.2, rot: -0.18 }], {
      fill: [255, 255, 255, 0.55],
    });
    p.draw([{ op: 'OVAL', cx: bx - 5.8, cy: by + 2.2, rx: 2.0, ry: 1.15, rot: -0.2 }], {
      fill: [255, 252, 250, 1],
      stroke: LINE_OUTER,
      lw: 0.62,
    });
    p.draw([{ op: 'OVAL', cx: bx - 2.6, cy: by + 2.4, rx: 2.0, ry: 1.15, rot: 0.2 }], {
      fill: [255, 252, 250, 1],
      stroke: LINE_OUTER,
      lw: 0.62,
    });
    p.restore();

    const cxClip = headX + 23.2;
    const cyClip = headY - 11.4;
    drawPlumBlossom(p, cxClip - 3.4, cyClip - 0.8, 2.5, [255, 254, 250, 1], LINE_OUTER, [252, 212, 92, 1]);
    drawMiniStrawberry(p, cxClip + 1.4, cyClip + 0.8, 1.08, 16);
  }
  p.restore();
}

/**
 * 5A. 自然轻挽于左裙外侧的袖珍伴读典籍（随自然下垂左袖轻搭腰侧，绝不横挡正面裙面刺绣！）
 */
export function drawSkinIdleBookV2(p, hx, hy, skinLook, bookScale = 1.0) {
  if (bookScale <= 0.04) return;
  const s = 0.9 * bookScale;
  const id = skinLook.id;
  const bx = hx + 2.2;
  const by = hy + 0.8;
  p.save();
  if (id === 'qingci') {
    p.translateRotate(bx, by, 10, s, s);
    p.draw([{ op: 'RRECT', x: bx - 10.2, y: by - 4.8, w: 20.4, h: 11.0, r: 2.3 }], {
      grad: {
        type: 'linear',
        x1: bx - 10,
        y1: by - 5,
        x2: bx + 10,
        y2: by + 6,
        stops: [
          { p: 0.0, c: [252, 250, 255, 1] },
          { p: 1.0, c: [232, 224, 248, 1] },
        ],
      },
      stroke: [122, 102, 166, 1],
      lw: 1.15,
    });
    p.draw([{ op: 'RRECT', x: bx - 8.5, y: by - 3.3, w: 17.0, h: 8.0, r: 1.4 }], {
      stroke: [238, 194, 84, 0.96],
      lw: 0.8,
    });
    drawMiniStar(p, bx + 1.0, by + 0.8, 1.55, [248, 202, 76, 1], [168, 122, 42, 0.85], 0.45);
    p.draw([{ op: 'OVAL', cx: bx - 10.4, cy: by + 4.0, rx: 2.2, ry: 2.2 }], {
      fill: [246, 198, 78, 1],
      stroke: LINE_OUTER,
      lw: 0.82,
    });
    p.draw([{ op: 'OVAL', cx: bx - 1.5, cy: by - 4.0, rx: 4.0, ry: 3.0 }], {
      fill: SKIN_TOP,
      stroke: LINE_SKIN,
      lw: 1.12,
    });
    p.draw([{ op: 'OVAL', cx: bx - 1.5, cy: by - 3.5, rx: 2.1, ry: 1.05 }], {
      fill: [255, 132, 148, 0.42],
    });
  } else {
    p.translateRotate(bx, by, -14, s, s);
    const coverFill =
      id === 'jinli'
        ? [54, 58, 106, 1]
        : id === 'shanhai'
          ? [52, 40, 56, 1]
          : id === 'patissier'
            ? [236, 92, 138, 1]
            : [42, 56, 98, 1];
    p.draw([{ op: 'RRECT', x: bx - 6.4, y: by - 6.2, w: 14.4, h: 15.6, r: 1.9 }], {
      fill: [252, 244, 224, 1],
      stroke: LINE_OUTER,
      lw: 1.06,
    });
    p.draw([{ op: 'RRECT', x: bx - 7.4, y: by - 7.4, w: 14.0, h: 15.2, r: 1.9 }], {
      fill: coverFill,
      stroke: LINE_OUTER,
      lw: 1.16,
    });
    p.draw([{ op: 'RRECT', x: bx - 5.8, y: by - 5.8, w: 10.8, h: 12.0, r: 1.1 }], {
      stroke: id === 'patissier' ? [255, 246, 250, 0.96] : [246, 200, 88, 0.96],
      lw: 0.78,
    });
    if (id === 'patissier') {
      drawMiniStrawberry(p, bx - 0.4, by + 0.3, 1.05, 8);
      p.draw([{ op: 'OVAL', cx: bx + 6.4, cy: by + 0.2, rx: 1.35, ry: 1.35 }], {
        fill: [255, 224, 126, 1],
        stroke: LINE_OUTER,
        lw: 0.6,
      });
    } else if (id === 'jinli' || id === 'shanhai') {
      drawCrescent(p, bx - 0.4, by + 0.2, 2.5, [252, 208, 92, 1]);
      drawMiniStar(p, bx + 2.0, by - 1.4, 0.85, [255, 236, 144, 1]);
    } else {
      drawMiniStar(p, bx - 0.3, by + 0.2, 1.7, [252, 214, 102, 1]);
      drawMiniStar(p, bx + 2.1, by - 2.2, 0.8, [156, 232, 255, 1]);
    }
    p.draw([{ op: 'OVAL', cx: bx - 5.8, cy: by + 2.4, rx: 3.8, ry: 3.1, rot: 0.22 }], {
      fill: SKIN_TOP,
      stroke: LINE_SKIN,
      lw: 1.12,
    });
    p.draw([{ op: 'OVAL', cx: bx - 5.4, cy: by + 2.9, rx: 2.0, ry: 1.05 }], {
      fill: [255, 132, 148, 0.42],
    });
  }
  p.restore();
}

/**
 * 5A-2. 紧凑贴身国风仙袖垂带与纹绣（顺着斗篷斜线自然垂落，绝不外撑显胖！）
 */
export function drawSkinShoulderFairySleevesV2(p, arm, bodyDy, skinLook, sleeveOps = null) {
  const id = skinLook.id;
  if (id === 'classic') return;
  const sign = arm.sx < 94 ? -1 : 1;
  const sx = arm.sx + sign * 0.4;
  const sy = arm.sy + bodyDy + 1.4;

  if (id === 'qingci') {
    // 顺应斗篷轮廓柔顺垂落的青瓷纱带（横向仅微扩 9.5px，纵向轻垂 20px）
    const outerTipX = sx + sign * 9.8;
    const outerTipY = sy + 16.2;
    const lowerTipX = sx + sign * 7.2;
    const lowerTipY = sy + 21.8;

    const upperRibbon = [
      { op: 'M', x: sx, y: sy + 0.8 },
      { op: 'C', c1x: sx + sign * 5.6, c1y: sy + 3.2, c2x: sx + sign * 11.2, c2y: sy + 9.5, x: outerTipX, y: outerTipY },
      { op: 'Q', cx: sx + sign * 6.4, cy: sy + 17.5, x: sx + sign * 2.6, y: sy + 11.8 },
      { op: 'Z' },
    ];
    const lowerRibbon = [
      { op: 'M', x: sx + sign * 0.8, y: sy + 2.8 },
      { op: 'C', c1x: sx + sign * 6.2, c1y: sy + 9.8, c2x: sx + sign * 10.0, c2y: sy + 16.5, x: lowerTipX, y: lowerTipY },
      { op: 'Q', cx: sx + sign * 4.2, cy: sy + 20.2, x: sx + sign * 1.8, y: sy + 12.8 },
      { op: 'Z' },
    ];

    for (const [ribOps, alphaTop] of [
      [lowerRibbon, 0.68],
      [upperRibbon, 0.84],
    ]) {
      p.draw(ribOps, {
        grad: {
          type: 'linear',
          x1: sx,
          y1: sy,
          x2: outerTipX,
          y2: lowerTipY,
          stops: [
            { p: 0.0, c: [250, 254, 248, alphaTop] },
            { p: 0.55, c: [196, 228, 212, alphaTop * 0.92] },
            { p: 1.0, c: [142, 192, 172, alphaTop * 0.82] },
          ],
        },
        stroke: [92, 134, 114, 0.86],
        lw: 0.85,
      });
    }
    drawPlumBlossom(p, sx + sign * 0.6, sy + 1.0, 2.9, [255, 253, 246, 1], [156, 114, 42, 1], [244, 202, 88, 1]);
  } else if (id === 'jinli') {
    p.save();
    if (sleeveOps) p.clip(sleeveOps);
    const mx = (arm.sx + arm.c1x + arm.ic1x) / 3 + sign * 1.2;
    const my = (arm.sy + arm.c1y) * 0.5 + bodyDy + 3.0;
    for (let r = 0; r < 2; r++) {
      for (let k = -1; k <= 1; k++) {
        p.draw(
          [
            { op: 'M', x: mx + k * 2.5 - 1.4, y: my + r * 2.5 },
            { op: 'Q', cx: mx + k * 2.5, cy: my + r * 2.5 - 1.9, x: mx + k * 2.5 + 1.4, y: my + r * 2.5 },
          ],
          { stroke: [248, 204, 102, 0.9], lw: 0.72 }
        );
      }
    }
    p.restore();
  } else if (id === 'shanhai') {
    p.save();
    if (sleeveOps) p.clip(sleeveOps);
    const mx = (arm.sx + arm.c1x + arm.ic1x) / 3 + sign * 0.8;
    const my = (arm.sy + arm.c1y) * 0.5 + bodyDy + 3.2;
    drawMiniStar(p, mx, my, 0.95, [246, 206, 108, 0.95]);
    p.restore();
  } else if (id === 'patissier') {
    const bx = sx + sign * 2.2;
    const by = sy + 2.2;
    for (const sgn of [-1, 1]) {
      p.draw([{ op: 'OVAL', cx: bx + sgn * 1.9, cy: by, rx: 1.8, ry: 1.05, rot: sgn * 0.25 }], {
        fill: [238, 68, 108, 0.96],
        stroke: LINE_OUTER,
        lw: 0.62,
      });
    }
    p.draw([{ op: 'OVAL', cx: bx, cy: by, rx: 0.85, ry: 0.85 }], {
      fill: [255, 248, 250, 1],
      stroke: LINE_OUTER,
      lw: 0.5,
    });
  }
}

/**
 * 5B. 品饮器物（sip_cocoa_single）四套皮肤独立定制茶盏/甜盅
 */
export function drawSkinDrinkVesselV2(p, cx, cy, scale = 1.0, steamPhase = 0.0, tiltDeg = 0, skinLook, opts = {}) {
  if (scale <= 0.04) return;
  const id = skinLook.id;
  const { blowStrength = 0 } = opts;

  if (id === 'patissier') {
    // 草莓甜心专属品饮器物：高脚玻璃「鲜莓雪顶奶油芭菲杯 + 焦糖威化卷棒」🍨🍓
    p.save();
    p.translateRotate(cx, cy, tiltDeg, scale, scale);
    const ty = cy - 4.8;
    const by = cy + 5.6;
    p.draw([{ op: 'OVAL', cx, cy: by + 2.2, rx: 4.8, ry: 1.25 }], {
      fill: [244, 248, 255, 0.92],
      stroke: LINE_OUTER,
      lw: 0.85,
    });
    p.draw([{ op: 'RRECT', x: cx - 1.3, y: by - 0.5, w: 2.6, h: 2.8, r: 0.8 }], {
      fill: [242, 246, 255, 0.95],
      stroke: LINE_OUTER,
      lw: 0.8,
    });
    const glassOps = [
      { op: 'M', x: cx - 8.2, y: ty },
      { op: 'L', x: cx + 8.2, y: ty },
      { op: 'C', c1x: cx + 7.8, c1y: cy + 2.2, c2x: cx + 4.4, c2y: by, x: cx + 2.2, y: by },
      { op: 'L', x: cx - 2.2, y: by },
      { op: 'C', c1x: cx - 4.4, c1y: by, c2x: cx - 7.8, c2y: cy + 2.2, x: cx - 8.2, y: ty },
      { op: 'Z' },
    ];
    p.draw(glassOps, {
      grad: {
        type: 'linear',
        x1: cx,
        y1: ty,
        x2: cx,
        y2: by,
        stops: [
          { p: 0.0, c: [255, 244, 248, 1] },
          { p: 0.48, c: [252, 142, 176, 1] },
          { p: 1.0, c: [224, 58, 102, 1] },
        ],
      },
      stroke: LINE_OUTER,
      lw: 1.12,
    });
    p.save();
    p.translateRotate(cx + 4.8, ty - 3.6, 26);
    p.draw([{ op: 'RRECT', x: cx + 3.6, y: ty - 8.2, w: 2.4, h: 8.4, r: 0.9 }], {
      fill: [218, 152, 86, 1],
      stroke: LINE_OUTER,
      lw: 0.72,
    });
    p.restore();
    for (const [ox, oy, rx, ry] of [
      [-3.4, ty - 0.6, 4.2, 2.5],
      [3.4, ty - 0.6, 4.2, 2.5],
      [0, ty - 1.4, 5.2, 3.1],
      [0, ty - 3.6, 3.6, 2.4],
    ]) {
      p.draw([{ op: 'OVAL', cx: cx + ox, cy: oy, rx, ry }], {
        fill: [255, 253, 250, 1],
        stroke: LINE_OUTER,
        lw: 0.78,
      });
    }
    drawMiniStrawberry(p, cx - 0.8, ty - 5.4, 0.95, -12);
    p.restore();
    return;
  }

  const vesselTheme =
    id === 'qingci'
      ? {
          bodyTop: [226, 244, 234, 1],
          bodyMid: [176, 214, 196, 1],
          bodyBot: [128, 174, 154, 1],
          rim: [238, 248, 240, 1],
          liquid: [146, 196, 142, 1],
          gold: [224, 184, 92, 1],
          hasHandle: false,
        }
      : id === 'jinli'
        ? {
            bodyTop: [224, 68, 58, 1],
            bodyMid: [182, 42, 44, 1],
            bodyBot: [128, 24, 32, 1],
            rim: [255, 238, 198, 1],
            liquid: [236, 168, 72, 1],
            gold: [248, 204, 98, 1],
            hasHandle: false,
          }
        : id === 'shanhai'
          ? {
              bodyTop: [58, 82, 98, 1],
              bodyMid: [34, 52, 68, 1],
              bodyBot: [18, 28, 42, 1],
              rim: [236, 198, 112, 1],
              liquid: [98, 206, 224, 1],
              gold: [238, 196, 98, 1],
              hasHandle: false,
            }
          : {
              bodyTop: [62, 78, 124, 1],
              bodyMid: [42, 54, 92, 1],
              bodyBot: [28, 36, 64, 1],
              rim: [252, 246, 232, 1],
              liquid: [158, 96, 62, 1],
              gold: [248, 204, 96, 1],
              hasHandle: true,
            };

  p.save();
  p.translateRotate(cx, cy, tiltDeg, scale, scale);
  if (vesselTheme.hasHandle) {
    p.draw(
      [
        { op: 'M', x: cx + 6.8, y: cy - 3.4 },
        { op: 'C', c1x: cx + 11.4, c1y: cy - 3.8, c2x: cx + 11.4, c2y: cy + 3.8, x: cx + 6.6, y: cy + 3.4 },
      ],
      { stroke: vesselTheme.gold, lw: 2.0 }
    );
  }
  const topW = vesselTheme.hasHandle ? 15.0 : 16.2;
  const botW = vesselTheme.hasHandle ? 12.6 : 9.8;
  const ty = cy - 6.0;
  const by = cy + 6.0;
  const cupOps = [
    { op: 'M', x: cx - topW * 0.5, y: ty },
    { op: 'L', x: cx + topW * 0.5, y: ty },
    { op: 'C', c1x: cx + topW * 0.54, c1y: cy + 1.5, c2x: cx + botW * 0.62, c2y: by - 0.4, x: cx + botW * 0.48, y: by },
    { op: 'Q', cx, cy: by + 1.8, x: cx - botW * 0.48, y: by },
    { op: 'C', c1x: cx - botW * 0.62, c1y: by - 0.4, c2x: cx - topW * 0.54, c2y: cy + 1.5, x: cx - topW * 0.5, y: ty },
    { op: 'Z' },
  ];
  p.draw(cupOps, {
    grad: {
      type: 'linear',
      x1: cx - 7,
      y1: ty,
      x2: cx + 7,
      y2: by,
      stops: [
        { p: 0.0, c: vesselTheme.bodyTop },
        { p: 0.58, c: vesselTheme.bodyMid },
        { p: 1.0, c: vesselTheme.bodyBot },
      ],
    },
    stroke: LINE_OUTER,
    lw: 1.2,
  });
  if (!vesselTheme.hasHandle) {
    p.draw([{ op: 'RRECT', x: cx - 3.8, y: by + 0.3, w: 7.6, h: 1.6, r: 0.6 }], {
      fill: vesselTheme.gold,
      stroke: LINE_OUTER,
      lw: 0.72,
    });
  }
  if (id === 'qingci') {
    p.draw(
      [
        { op: 'M', x: cx - 4.8, y: by - 1.0 },
        { op: 'Q', cx, cy: cy - 1.0, x: cx + 4.8, y: by - 1.0 },
      ],
      { stroke: [248, 252, 246, 0.78], lw: 0.8 }
    );
  } else {
    drawMiniStar(p, cx, cy + 0.5, 1.2, vesselTheme.gold);
  }
  p.draw([{ op: 'OVAL', cx, cy: ty, rx: topW * 0.5, ry: 2.3 }], {
    fill: vesselTheme.rim,
    stroke: LINE_OUTER,
    lw: 1.05,
  });
  p.draw([{ op: 'OVAL', cx, cy: ty + 0.3, rx: topW * 0.43, ry: 1.75 }], {
    fill: vesselTheme.liquid,
  });
  p.restore();

  for (let w = 0; w < 2; w++) {
    const u = (steamPhase + w * 0.5) % 1.0;
    const alpha = Math.sin(u * Math.PI) * 0.78;
    if (alpha <= 0.05) continue;
    const sx = cx + (w === 0 ? -2.2 : 2.2) + blowStrength * 3.0;
    const sy0 = cy - 8.2 - u * 4.2;
    p.draw(
      [
        { op: 'M', x: sx, y: sy0 },
        { op: 'Q', cx: sx + (w === 0 ? -2.0 : 2.0), cy: sy0 - 3.8, x: sx + blowStrength * 2.2, y: sy0 - 7.8 },
      ],
      { stroke: [255, 252, 246, alpha], lw: 1.2 }
    );
  }
}

/**
 * 5C. 惊鸿扇舞单手折扇/团扇（仅在青瓷极乐净土蝴蝶步执扇时优雅绘制，告别全员死板举荧光棒！）
 */
export function drawSkinDancePropV2(p, hx, hy, tiltDeg, scale = 1.0, isRight = true, skinLook) {
  if (scale <= 0.04) return;
  if (skinLook.id !== 'qingci' || !isRight) return;
  p.save();
  p.translateRotate(hx, hy, tiltDeg, scale, scale);
  // 宋韵青玉折扇/团扇（展开优雅扇弧 + 飞鹤红梅扇面 + 垂坠翠玉流苏）
  const fanOps = [
    { op: 'M', x: hx, y: hy + 1.0 },
    { op: 'L', x: hx - 12.2, y: hy - 12.8 },
    { op: 'C', c1x: hx - 6.8, c1y: hy - 20.8, c2x: hx + 6.8, c2y: hy - 20.8, x: hx + 12.2, y: hy - 12.8 },
    { op: 'Z' },
  ];
  p.draw(fanOps, {
    grad: {
      type: 'radial',
      cx: hx,
      cy: hy,
      r: 19,
      stops: [
        { p: 0.0, c: [232, 194, 96, 1] },
        { p: 0.28, c: [248, 252, 246, 0.98] },
        { p: 0.75, c: [174, 218, 198, 0.96] },
        { p: 1.0, c: [112, 168, 144, 0.98] },
      ],
    },
    stroke: [68, 112, 92, 1],
    lw: 1.15,
  });
  for (const ang of [-0.45, -0.15, 0.15, 0.45]) {
    p.draw(
      [
        { op: 'M', x: hx, y: hy + 0.5 },
        { op: 'L', x: hx + Math.sin(ang) * 14.5, y: hy - Math.cos(ang) * 15.2 },
      ],
      { stroke: [216, 178, 86, 0.65], lw: 0.55 }
    );
  }
  p.draw([{ op: 'OVAL', cx: hx + 2.8, cy: hy - 12.2, rx: 1.1, ry: 1.1 }], {
    fill: [224, 68, 62, 0.92],
  });
  drawSilkTassel(p, hx, hy + 1.5, 5.6, [122, 182, 156, 1], [62, 102, 84, 1]);
  p.restore();
}

/**
 * 5D. 星光施法灵杖（magic_cast_loop / peeking_magic_loop）四套皮肤独立定制
 */
export function drawSkinMagicStaffV2(p, hx, hy, tiltDeg = 18, scale = 1.0, pulse = 0.5, skinLook) {
  if (scale <= 0.04) return;
  const id = skinLook.id;
  p.save();
  p.translateRotate(hx + 1.5, hy, tiltDeg + 7, scale * 1.08, scale * 1.08);

  const shaftFill =
    id === 'qingci'
      ? [152, 204, 182, 1]
      : id === 'jinli'
        ? [198, 46, 44, 1]
        : id === 'shanhai'
          ? [38, 60, 78, 1]
          : id === 'patissier'
            ? [244, 118, 158, 1]
            : [48, 62, 106, 1];
  p.draw([{ op: 'RRECT', x: hx - 1.7, y: hy - 22.0, w: 3.4, h: 26.0, r: 1.5 }], {
    fill: shaftFill,
    stroke: id === 'patissier' ? [255, 236, 244, 1] : [238, 196, 96, 1],
    lw: 1.0,
  });

  if (id === 'patissier') {
    // 草莓甜心专属施法灵杖：天使奶油羽翼 × 玫瑰金爱心打蛋器魔法棒！
    for (const sgn of [-1, 1]) {
      p.draw(
        [
          { op: 'M', x: hx, y: hy - 18.8 },
          { op: 'C', c1x: hx + sgn * 8.4, c1y: hy - 23.6, c2x: hx + sgn * 9.8, c2y: hy - 15.2, x: hx, y: hy - 15.8 },
          { op: 'Z' },
        ],
        { fill: [255, 252, 253, 1], stroke: LINE_OUTER, lw: 0.88 }
      );
    }
    const wyTop = hy - 31.6;
    const wyBot = hy - 19.6;
    for (const span of [7.2, 3.6]) {
      p.draw(
        [
          { op: 'M', x: hx, y: wyBot },
          { op: 'C', c1x: hx - span, c1y: wyBot - 2.4, c2x: hx - span, c2y: wyTop, x: hx, y: wyTop + 2.2 },
          { op: 'C', c1x: hx + span, c1y: wyTop, c2x: hx + span, c2y: wyBot - 2.4, x: hx, y: wyBot },
        ],
        { stroke: [248, 192, 132, 1], lw: span > 5 ? 1.35 : 0.95 }
      );
    }
    drawMiniHeart(p, hx, hy - 25.4, 1.35 + pulse * 0.18, [252, 74, 122, 1], [255, 250, 252, 1], 0.72);
    drawMiniStar(p, hx, hy - 33.2, 1.25 + pulse * 0.35, [255, 232, 132, 1]);
  } else if (id === 'qingci') {
    drawCrescent(p, hx, hy - 24.2, 5.6, [236, 248, 240, 1], [76, 126, 106, 1], 1.05);
    drawPlumBlossom(p, hx, hy - 24.6, 3.1, [255, 253, 246, 1], [198, 156, 68, 1], [116, 188, 164, 1]);
    drawMiniStar(p, hx, hy - 30.8, 1.45 + pulse * 0.4, [246, 206, 88, 1], [148, 108, 36, 0.8], 0.45);
  } else if (id === 'jinli') {
    p.draw([{ op: 'OVAL', cx: hx, cy: hy - 24.6, rx: 6.8, ry: 5.6 }], {
      fill: [240, 76, 54, 1],
      stroke: [252, 212, 102, 1],
      lw: 1.2,
      glow: { c: [255, 192, 78, 0.62], r: 4.5 },
    });
    drawMiniStar(p, hx, hy - 24.6, 1.85 + pulse * 0.35, [255, 242, 152, 1]);
    drawSilkTassel(p, hx + 5.4, hy - 21.8, 6.8, [218, 52, 46, 1], [108, 22, 28, 1]);
  } else if (id === 'shanhai') {
    p.draw([{ op: 'OVAL', cx: hx, cy: hy - 25.0, rx: 7.4, ry: 7.4 }], {
      fill: [24, 38, 66, 0.86],
      stroke: [242, 198, 98, 1],
      lw: 1.4,
    });
    p.draw([{ op: 'OVAL', cx: hx, cy: hy - 25.0, rx: 7.1, ry: 2.8, rot: 0.42 }], {
      stroke: [118, 228, 246, 0.98],
      lw: 1.1,
    });
    drawMiniStar(p, hx, hy - 25.0, 2.0 + pulse * 0.4, [255, 234, 136, 1], null, 0, pulse * 36);
  } else {
    for (const sgn of [-1, 1]) {
      p.draw(
        [
          { op: 'M', x: hx, y: hy - 19.6 },
          { op: 'C', c1x: hx + sgn * 7.8, c1y: hy - 24.2, c2x: hx + sgn * 9.0, c2y: hy - 16.0, x: hx, y: hy - 16.6 },
          { op: 'Z' },
        ],
        { fill: [255, 248, 232, 1], stroke: LINE_OUTER, lw: 0.9 }
      );
    }
    drawCrescent(p, hx, hy - 24.8, 5.2, [252, 214, 98, 1]);
    drawMiniStar(p, hx + 0.8, hy - 25.0, 1.85 + pulse * 0.35, [122, 228, 255, 1], LINE_OUTER, 0.55);
  }
  p.restore();
}

/**
 * 5E. 窗沿扒边伴写器物（peeking_loop）四套皮肤独立定制
 */
export function drawSkinRimInstrumentV2(p, cx, rimY = 178, scaleOpen = 1.0, hitSide = 0, skinLook) {
  if (scaleOpen <= 0.04) return;
  const id = skinLook.id;
  const cy = rimY - 5.2;
  const topW = 53.0;
  const botW = 62.4;
  const ty = rimY - 10.2;
  const by = rimY - 0.55;
  const hitLeft = hitSide === -1 || hitSide === 2;
  const hitRight = hitSide === 1 || hitSide === 2;

  p.save();
  if (scaleOpen < 0.999) {
    p.translateRotate(cx, rimY - 0.8, 0, scaleOpen, scaleOpen);
  }

  const caseOps = [
    { op: 'M', x: cx - topW * 0.5, y: ty },
    { op: 'L', x: cx + topW * 0.5, y: ty },
    { op: 'Q', cx: cx + botW * 0.52, cy, x: cx + botW * 0.5, y: by },
    { op: 'L', x: cx - botW * 0.5, y: by },
    { op: 'Q', cx: cx - botW * 0.52, cy, x: cx - topW * 0.5, y: ty },
    { op: 'Z' },
  ];

  if (id === 'qingci') {
    p.draw(caseOps, {
      grad: {
        type: 'linear',
        x1: cx - 28,
        y1: ty,
        x2: cx + 28,
        y2: by,
        stops: [
          { p: 0.0, c: [198, 228, 212, 1] },
          { p: 0.6, c: [142, 186, 166, 1] },
          { p: 1.0, c: [86, 128, 110, 1] },
        ],
      },
      stroke: [224, 184, 92, 1],
      lw: 1.15,
    });
    for (let s = 0; s < 4; s++) {
      const syStr = ty + 2.1 + s * 1.95;
      const lit = (s <= 1 && hitLeft) || (s >= 2 && hitRight);
      p.draw(
        [
          { op: 'M', x: cx - 23.5, y: syStr },
          { op: 'L', x: cx + 23.5, y: syStr },
        ],
        {
          stroke: lit ? [255, 238, 132, 1] : [248, 246, 236, 0.88],
          lw: lit ? 0.95 : 0.62,
        }
      );
    }
    for (let h = -2; h <= 2; h++) {
      p.draw([{ op: 'OVAL', cx: cx + h * 7.5, cy: ty + 1.2, rx: 0.75, ry: 0.55 }], {
        fill: [248, 216, 122, 1],
      });
    }
  } else if (id === 'jinli') {
    p.draw(caseOps, {
      grad: {
        type: 'linear',
        x1: cx,
        y1: ty,
        x2: cx,
        y2: by,
        stops: [
          { p: 0.0, c: [198, 52, 46, 1] },
          { p: 1.0, c: [118, 22, 28, 1] },
        ],
      },
      stroke: [248, 202, 92, 1],
      lw: 1.18,
    });
    for (let k = 0; k < 6; k++) {
      const kx = cx - 22.8 + k * 7.8;
      const lit = (k <= 2 && hitLeft) || (k >= 3 && hitRight);
      p.draw([{ op: 'RRECT', x: kx, y: ty + 2.0, w: 6.4, h: 5.4, r: 1.2 }], {
        fill: lit ? [255, 236, 132, 1] : [255, 244, 222, 0.96],
        stroke: [186, 98, 32, 0.9],
        lw: 0.62,
      });
    }
  } else if (id === 'shanhai') {
    p.draw(caseOps, {
      grad: {
        type: 'linear',
        x1: cx,
        y1: ty,
        x2: cx,
        y2: by,
        stops: [
          { p: 0.0, c: [48, 68, 86, 1] },
          { p: 1.0, c: [22, 34, 48, 1] },
        ],
      },
      stroke: [236, 194, 98, 1],
      lw: 1.18,
    });
    p.draw([{ op: 'OVAL', cx, cy: cy + 0.4, rx: 14.5, ry: 3.4 }], {
      stroke: hitLeft || hitRight ? [136, 236, 252, 0.98] : [236, 194, 98, 0.85],
      lw: 0.95,
    });
    drawMiniStar(p, cx, cy + 0.4, 1.35, [252, 224, 122, 1]);
    for (const sgn of [-1, 1]) {
      const lit = sgn < 0 ? hitLeft : hitRight;
      p.draw([{ op: 'OVAL', cx: cx + sgn * 20.0, cy: cy + 0.4, rx: 4.2, ry: 2.2 }], {
        fill: lit ? [132, 234, 252, 0.95] : [64, 98, 116, 0.9],
        stroke: [236, 194, 98, 0.9],
        lw: 0.65,
      });
    }
  } else if (id === 'patissier') {
    // 草莓甜心专属扒边器物：焦糖烤华夫饼底壳 × 浓巧/鲜奶/草莓三色方糖键帽矮轴键盘！🧇🍓
    p.draw(caseOps, {
      grad: {
        type: 'linear',
        x1: cx,
        y1: ty,
        x2: cx,
        y2: by,
        stops: [
          { p: 0.0, c: [236, 178, 108, 1] },
          { p: 0.6, c: [204, 134, 68, 1] },
          { p: 1.0, c: [158, 92, 42, 1] },
        ],
      },
      stroke: [98, 52, 44, 1],
      lw: 1.18,
    });
    p.draw(
      [
        { op: 'M', x: cx - topW * 0.48, y: ty + 1.0 },
        { op: 'Q', cx: cx - 12, cy: ty + 2.4, x: cx, y: ty + 1.1 },
        { op: 'Q', cx: cx + 12, cy: ty + 2.4, x: cx + topW * 0.48, y: ty + 1.0 },
      ],
      { stroke: [96, 48, 42, 0.92], lw: 1.35 }
    );
    const keyColors = [
      [104, 56, 48, 1],
      [255, 252, 248, 1],
      [252, 148, 182, 1],
    ];
    for (let row = 0; row < 2; row++) {
      const ry = ty + 2.0 + row * 3.25;
      for (let col = 0; col < 7; col++) {
        const kx = cx - 23.8 + col * 6.8;
        const lit = (col <= 2 && hitLeft) || (col >= 4 && hitRight);
        const baseColor = keyColors[(row * 3 + col) % 3];
        p.draw([{ op: 'RRECT', x: kx, y: ry + (lit ? 0.35 : 0), w: 5.8, h: 2.25, r: 0.72 }], {
          fill: lit ? [255, 224, 132, 1] : baseColor,
          stroke: [96, 52, 46, 0.85],
          lw: 0.55,
        });
      }
    }
  } else {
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
      stroke: LINE_OUTER,
      lw: 1.18,
    });
    for (let row = 0; row < 2; row++) {
      const ry = ty + 1.8 + row * 3.2;
      for (let col = 0; col < 7; col++) {
        const kx = cx - 23.8 + col * 6.8;
        const lit = (col <= 2 && hitLeft) || (col >= 4 && hitRight);
        p.draw([{ op: 'RRECT', x: kx, y: ry, w: 5.8, h: 2.2, r: 0.6 }], {
          fill: lit ? [254, 240, 138, 1] : [255, 252, 246, 0.98],
          stroke: [76, 92, 134, 0.78],
          lw: 0.52,
        });
      }
    }
  }
  p.restore();
}

/**
 * 6. 紧凑不弯管的二头身 Q 版斗篷短袖生成器（消除“外撇橡胶面条管”，任意手势皆紧凑顺滑！）
 * side: -1 画面左臂, +1 画面右臂
 */
export function buildCompactChibiArmSpec(side, sx, sy, wx, wy, opts = {}) {
  const {
    elbowOut = 3.2,
    cuffWidth = 8.2,
    maxLen = 27.5,
    cloakDrape = false, // 为轻抚脸颊等近身手势保留自然垂落的斗篷外袖廓形，防止右肩缩成空瘪短桩！
    pose = 'open_paw',
    handRot = 0,
    handScale = 0.94,
    handSide = side === -1 ? 1 : -1,
    handBeforeSleeve = false,
  } = opts;

  if (cloakDrape) {
    // 顺滑凸包斗篷右袖（零折角切线毛刺！外缘圆润包络至脸颊小肉爪下方）
    const ax = wx + side * 6.2;
    const ay = wy + 6.8;
    const bx = wx - side * 2.6;
    const by = wy + 4.2;
    const isx = sx - side * 3.8;
    const isy = sy + 2.6;
    return {
      sx,
      sy,
      c1x: sx + side * 6.2,
      c1y: sy + 4.2,
      c2x: ax + side * 1.4,
      c2y: ay - 2.2,
      ax,
      ay,
      bx,
      by,
      ic1x: lerp(bx, isx, 0.45),
      ic1y: lerp(by, isy, 0.45) + 2.2,
      ic2x: lerp(bx, isx, 0.78),
      ic2y: lerp(by, isy, 0.78) + 1.0,
      isx,
      isy,
      hx: wx,
      hy: wy,
      hRot: handRot,
      hScale: handScale,
      hPose: pose,
      hSide: handSide,
      handBeforeSleeve,
    };
  }

  let dx = wx - sx;
  let dy = wy - sy;
  const dist = Math.hypot(dx, dy) || 1;
  if (dist > maxLen) {
    dx = (dx / dist) * maxLen;
    dy = (dy / dist) * maxLen;
  }
  const ex = sx + dx;
  const ey = sy + dy;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  // 外法向（左臂朝左外，右臂朝右外）
  let nx = -uy * side;
  let ny = ux * side;
  if (nx * side < 0) {
    nx = -nx;
    ny = -ny;
  }

  const isx = sx - side * 4.6;
  const isy = sy + 2.6;

  // 袖口端点（略收于手腕前 2.2px，让圆润小肉爪干净探出）
  const cuffCx = ex - ux * 2.2;
  const cuffCy = ey - uy * 2.2;
  const halfCuff = cuffWidth * 0.5;
  const ax = cuffCx + nx * halfCuff;
  const ay = cuffCy + ny * halfCuff;
  const bx = cuffCx - nx * halfCuff;
  const by = cuffCy - ny * halfCuff;

  const c1x = lerp(sx, ax, 0.38) + nx * elbowOut;
  const c1y = lerp(sy, ay, 0.38) + ny * elbowOut + 1.2;
  const c2x = lerp(sx, ax, 0.76) + nx * (elbowOut * 0.65);
  const c2y = lerp(sy, ay, 0.76) + ny * (elbowOut * 0.65);

  const ic1x = lerp(bx, isx, 0.38) - nx * 0.8;
  const ic1y = lerp(by, isy, 0.38) + 1.2;
  const ic2x = lerp(bx, isx, 0.74);
  const ic2y = lerp(by, isy, 0.74);

  return {
    sx,
    sy,
    c1x,
    c1y,
    c2x,
    c2y,
    ax,
    ay,
    bx,
    by,
    ic1x,
    ic1y,
    ic2x,
    ic2y,
    isx,
    isy,
    hx: ex,
    hy: ey,
    hRot: handRot,
    hScale: handScale,
    hPose: pose,
    hSide: handSide,
    handBeforeSleeve,
  };
}

function rotAroundPivot(px, py, dx, dy, deg) {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: px + dx * c - dy * s,
    y: py + dx * s + dy * c,
  };
}

/**
 * 6B. 全角连续零翻转舞蹈袖管生成器（彻底根除水平过零 180° 法向翻转耸肩遮脸与 cloakDrape 阶跃跳变！）
 * - 袖窿根部圆润内收于上衣肩缝内侧 (shJoint)，顶缘严格低于下颌线，绝不耸肩吞没侧发/脸颊；
 * - 袖口法向 (nx, ny) = (uy * side, -ux * side) 在 -90°..+135° 全域 C∞ 连续无翻转；
 * - 近脸捧颊手势通过连续 smoothstep drapeBlend 平滑过渡，零单帧跳帧！
 */
function buildSmoothDanceArmSpec(side, sx, sy, wx, wy, opts = {}) {
  const {
    cuffWidth = 8.8,
    maxLen = 27.5,
    pose = 'open_paw',
    handRot = 0,
    handScale = 0.94,
    handSide = side === -1 ? 1 : -1,
    handBeforeSleeve = false,
  } = opts;

  let dx = wx - sx;
  let dy = wy - sy;
  const rawDist = Math.hypot(dx, dy) || 0.001;
  if (rawDist > maxLen) {
    dx = (dx / rawDist) * maxLen;
    dy = (dy / rawDist) * maxLen;
  }
  const ex = sx + dx;
  const ey = sy + dy;

  // 当小肉爪靠近脸颊/下巴（dist < 10.5px）时平滑过渡至圆润捧脸垂袖，杜绝布尔阶跃！
  const tDrapeRaw = clamp((10.5 - rawDist) / 6.2, 0, 1);
  const drapeBlend = tDrapeRaw * tDrapeRaw * (3 - 2 * tDrapeRaw);

  const safeLen = Math.max(rawDist, 5.5);
  const ux = (dx + side * 1.4 * drapeBlend) / safeLen;
  const uy = (dy + 1.2 * drapeBlend) / safeLen;
  const normU = Math.hypot(ux, uy) || 1;
  const uxN = ux / normU;
  const uyN = uy / normU;

  // 全域连续无翻转法向量：垂臂朝外(+side, 0)、平举朝上(0, -1)、上举朝内上(-side, 0)
  const nx = uyN * side;
  const ny = -uxN * side;

  // 上举融合因子（当手臂高举时，内缘自然衔接领侧肩线、外缘完整包覆上衣外肩角与腋下，消除细管掐腰与外肩残角！）
  const raiseAmt = clamp((-uyN - 0.05) / 0.75, 0, 1);
  const tubeSx = lerp(sx + side * 0.8, sx - side * 4.2, raiseAmt);
  const tubeSy = lerp(sy - 0.4, sy - 1.4, raiseAmt);
  const tubeIsx = lerp(sx - side * 4.2, sx + side * 1.6, raiseAmt);
  const tubeIsy = lerp(sy + 4.4, sy + 3.8, raiseAmt);

  const cuffCx = ex - uxN * 2.1;
  const cuffCy = ey - uyN * 2.1;
  const halfCuff = cuffWidth * 0.5;
  const tubeAx = cuffCx + nx * halfCuff;
  const tubeAy = cuffCy + ny * halfCuff;
  const tubeBx = cuffCx - nx * halfCuff;
  const tubeBy = cuffCy - ny * halfCuff;

  // 饱满 Q 版微喇短袖外廓（严禁向袖管内侧反向挤压造成细吸管缩腰，同时限制水平臂向上耸肩！）
  const outBowA = 0.85;
  const outBowB = 1.25;
  const bowAy = Math.max(-0.35 * (1 - raiseAmt), ny * outBowA);
  const tubeC1x = lerp(tubeSx, tubeAx, 0.38) + nx * outBowA;
  const tubeC1y = lerp(tubeSy, tubeAy, 0.38) + bowAy + 0.45 * (1 - raiseAmt);
  const tubeC2x = lerp(tubeSx, tubeAx, 0.75) + nx * (outBowA * 0.65);
  const tubeC2y = lerp(tubeSy, tubeAy, 0.75) + bowAy * 0.65;
  const tubeIc1x = lerp(tubeBx, tubeIsx, 0.38) - nx * outBowB;
  const tubeIc1y = lerp(tubeBy, tubeIsy, 0.38) - ny * outBowB + 1.1;
  const tubeIc2x = lerp(tubeBx, tubeIsx, 0.74) - nx * (outBowB * 0.55);
  const tubeIc2y = lerp(tubeBy, tubeIsy, 0.74) - ny * (outBowB * 0.55) + 0.55;

  // 捧脸近身态目标垂袖
  const drAx = ex + side * 5.4;
  const drAy = ey + 6.4;
  const drBx = ex - side * 2.2;
  const drBy = ey + 4.0;
  const drSx = sx + side * 0.8;
  const drSy = sy + 0.2;
  const drIsx = sx - side * 3.6;
  const drIsy = sy + 3.6;

  // 低垂/平摆/捧脸态袖管统一置于侧发（outerBob）之后，仅小肉爪置于脸颊之前；唯高举过耳（wy < 114.5）时整袖前置！
  const sleeveAfterHead = ey < 114.5;
  const handAfterHead = true;

  return {
    sx: lerp(tubeSx, drSx, drapeBlend),
    sy: lerp(tubeSy, drSy, drapeBlend),
    c1x: lerp(tubeC1x, drSx + side * 5.0, drapeBlend),
    c1y: lerp(tubeC1y, drSy + 4.4, drapeBlend),
    c2x: lerp(tubeC2x, drAx + side * 1.0, drapeBlend),
    c2y: lerp(tubeC2y, drAy - 1.8, drapeBlend),
    ax: lerp(tubeAx, drAx, drapeBlend),
    ay: lerp(tubeAy, drAy, drapeBlend),
    bx: lerp(tubeBx, drBx, drapeBlend),
    by: lerp(tubeBy, drBy, drapeBlend),
    ic1x: lerp(tubeIc1x, lerp(drBx, drIsx, 0.45), drapeBlend),
    ic1y: lerp(tubeIc1y, lerp(drBy, drIsy, 0.45) + 1.8, drapeBlend),
    ic2x: lerp(tubeIc2x, lerp(drBx, drIsx, 0.78), drapeBlend),
    ic2y: lerp(tubeIc2y, lerp(drBy, drIsy, 0.78) + 0.9, drapeBlend),
    isx: lerp(tubeIsx, drIsx, drapeBlend),
    isy: lerp(tubeIsy, drIsy, drapeBlend),
    hx: ex,
    hy: ey,
    hRot: handRot,
    hScale: handScale,
    hPose: pose,
    hSide: handSide,
    handBeforeSleeve,
    sleeveAfterHead,
    handAfterHead,
  };
}

/**
 * V6 头-颈-肩-腰-裙一体前向动力学解算器（Connected Spine FK）：
 * - 以腰部中心 W = (hipCx, 139.4) 为上下半身唯一共享枢轴，上衣与裙摆同枢联动旋转，腰线 0.00px 撕裂；
 * - 左右肩峰与颈根基点 P_neck 由绕 W 旋转 spineDeg 精确解算，呈现自然高低肩呼吸律动；
 * - 头部严格绕颈根 P_neck 旋转 headTiltDeg = spineDeg + headExtraDeg，下颌/颈根与领口 0.00px 横滑分离！
 */
function applyConnectedSpineFK(
  r,
  { CX = 94, bodyX = 0, hipSwayX = 0, skirtSwayX = 0, bodyDy = 0, spineDeg = 0, headExtraDeg = 0, headBobY = 0 }
) {
  const clampedHip = clamp(hipSwayX, -2.2, 2.2);
  const waistX = CX + bodyX + clampedHip;
  const waistY = 139.4;

  const shL = rotAroundPivot(waistX, waistY, -15.4, -16.8, spineDeg);
  const shR = rotAroundPivot(waistX, waistY, 15.4, -16.8, spineDeg);
  const neckBase = rotAroundPivot(waistX, waistY, 0, -20.2, spineDeg);

  // 颈根至头心距离设为 29.5px（使下巴底缘自然停在 y≈120.7，在微凹领窝内露出约 1.6px 纤巧少女脖颈，消除“无脖头球搁衣领”！）
  const headTiltDeg = spineDeg + headExtraDeg;
  const headCenter = rotAroundPivot(neckBase.x, neckBase.y + headBobY, 0, -29.5, headTiltDeg);

  r.bodyX = bodyX;
  r.hipSwayX = clampedHip;
  r.skirtSwayX = skirtSwayX;
  r.spineDeg = spineDeg;
  r.torsoTiltDeg = spineDeg * 0.5;
  r.bodyDy = bodyDy;
  r.headX = headCenter.x;
  r.headY = headCenter.y;
  r.headTiltDeg = headTiltDeg;

  const torsoPt = (dx, dy) => rotAroundPivot(waistX, waistY, dx, dy, spineDeg);
  const headPt = (dx, dy) => rotAroundPivot(headCenter.x, headCenter.y, dx, dy, headTiltDeg);

  return { waistX, waistY, shL, shR, neckBase, headCenter, headTiltDeg, torsoPt, headPt };
}

/**
 * 7. 五套皮肤各自独立的热门爆款舞蹈编舞引擎（V6 头颈肩腰裙一体 FK 版 · 32帧 C¹ 平滑零跳帧！）
 * - classic:   《叮叮当当舞 See Tình》（交叉点肩 -> 双手俏皮开合踩点 -> 单手撩耳律动 -> 捧脸比心 Wink）
 * - qingci:    《极乐净土 · 惊鸿蝴蝶步》（蝴蝶步半掩青扇 -> 惊鸿展扇回眸 -> 云手拂袖 -> 敛扇浅笑）
 * - jinli:     《科目三 · 喜庆丝滑摇花手》（左滑步低位花手 -> 右滑步高位花手 -> 连环律动双花手 -> 喜庆抱拳礼）
 * - shanhai:   《星轨幻昼手势舞 + Caramelldansen 拢耳跳》（观星取景 -> 双手拢狐耳同频轻跳 -> 引星划弧 -> 指尖点星）
 * - patissier: 《可爱抱歉舞 Kawaikute Gomen》（双手合十抱歉歪头 -> 单手点脸飞吻 ♡ -> 元气踏步摆手 -> 双手捧脸甜笑）
 */
export function buildViralDanceRigV3(baseRig, skinLook, f, total = 32) {
  const id = skinLook.id;
  const CX = 94;
  const u = (f % total) / total; // 0..1
  const tau = Math.PI * 2;
  const beat4 = Math.sin(u * tau * 4); // 每8帧一拍（共4拍）

  // 精确单位分解余弦窗（widthU = 0.25 严格满足 w0+w1+w2+w3 === 1 且首尾 C¹ 连续零折角！）
  const segWeight = (centerU, widthU = 0.25) => {
    let d = Math.abs(u - centerU);
    if (d > 0.5) d = 1 - d;
    if (d >= widthU) return 0;
    return 0.5 * (1 + Math.cos((d / widthU) * Math.PI));
  };
  const b0 = segWeight(0.125, 0.25);
  const b1 = segWeight(0.375, 0.25);
  const b2 = segWeight(0.625, 0.25);
  const b3 = segWeight(0.875, 0.25);

  const r = { ...baseRig };
  r.stanceMode = 'dance';
  r.holdIdleBook = false;
  r.idleBookScale = 0;
  r.bolsterScale = 0;
  r.wandScale = 0;

  // 柔和正弦膝盖弹性律动（用平滑 (1 - cos(8πu))*0.5 替代尖角 |sin|，脚步落点更Q弹顺滑！）
  const softPulse4 = 0.5 * (1 - Math.cos(u * tau * 4)); // 0..1, C∞ smooth!
  const kneeBounce = -softPulse4 * 1.45 + 0.38;

  if (id === 'classic') {
    // ========= 星月学院：《叮叮当当舞 See Tình》一体连贯踩点比心舞（重心平衡零甩头！） =========
    const groove2 = Math.sin(u * tau * 2);
    const bodyX = b0 * -1.1 + b1 * 1.3 + b2 * (groove2 * 1.4) + b3 * 0.3;
    // 骨盆轻摆与上身柔倾形成自然重心平衡，杜绝 12px 倒摆锤大甩头
    const hipSwayX = b0 * 0.85 + b1 * -0.95 + b2 * (-groove2 * 1.1) + b3 * (-0.65 * groove2);
    const spineDeg = b0 * -1.9 + b1 * 2.1 + b2 * (groove2 * 2.2) + b3 * 2.0;
    const headExtraDeg =
      b0 * -0.85 + b1 * 0.95 + b2 * (Math.sin(u * tau * 2 - 0.22) * 0.95) + b3 * 1.15;

    const fk = applyConnectedSpineFK(r, {
      CX,
      bodyX,
      hipSwayX,
      skirtSwayX: hipSwayX * 0.55 + bodyX * 0.22,
      bodyDy: kneeBounce,
      spineDeg,
      headExtraDeg,
      headBobY: softPulse4 * 0.24,
    });

    r.leftFootDx = b0 * -1.4 + b2 * (groove2 * 1.3);
    r.leftFootLift = b0 * Math.max(0, beat4) * 2.2 + b3 * Math.max(0, -beat4) * 1.5;
    r.leftFootRot = r.leftFootLift * 3.0;
    r.rightFootDx = b1 * 2.1 + b2 * (groove2 * 1.3) + b3 * 1.4;
    r.rightFootLift = b1 * Math.max(0, -beat4) * 2.3 + b3 * 1.6;
    r.rightFootRot = -r.rightFootLift * 3.2 - b3 * 6.2;
    r.frontLeg = b1 > 0.45 ? 1 : 0;

    const pL0 = fk.torsoPt(3.2, -11.5 + beat4 * 0.9);
    const pL1 = fk.torsoPt(-23.8 - softPulse4 * 1.3, -13.2);
    const pL2 = fk.torsoPt(-18.2, -5.2);
    const pL3 = fk.headPt(-17.6, 26.8);
    const wxL = b0 * pL0.x + b1 * pL1.x + b2 * pL2.x + b3 * pL3.x;
    const wyL = b0 * pL0.y + b1 * pL1.y + b2 * pL2.y + b3 * pL3.y;

    const pR0 = fk.torsoPt(-3.2, -11.5 - beat4 * 0.9);
    const pR1 = fk.torsoPt(23.8 + softPulse4 * 1.3, -13.2);
    const pR2 = fk.headPt(26.2, 11.8 + groove2 * 1.4);
    const pR3 = fk.headPt(17.6, 26.8);
    const wxR = b0 * pR0.x + b1 * pR1.x + b2 * pR2.x + b3 * pR3.x;
    const wyR = b0 * pR0.y + b1 * pR1.y + b2 * pR2.y + b3 * pR3.y;

    r.armOrder = 'after_head';
    r.leftArmAfterHead = true;
    r.rightArmAfterHead = true;
    r.leftArm = buildSmoothDanceArmSpec(-1, fk.shL.x, fk.shL.y, wxL, wyL, {
      pose: b3 > 0.45 ? 'cheek' : 'open_paw',
      handRot: b0 * 10 + b1 * (-12 + groove2 * 6) + b2 * -10 + b3 * 14,
      handBeforeSleeve: b3 > 0.48,
    });
    r.rightArm = buildSmoothDanceArmSpec(1, fk.shR.x, fk.shR.y, wxR, wyR, {
      pose: b3 > 0.45 ? 'cheek' : 'open_paw',
      handRot: b0 * -10 + b1 * (12 - groove2 * 6) + b2 * 14 + b3 * -14,
      handBeforeSleeve: b3 > 0.48 || b2 > 0.48,
    });

    r.earLDeg = -5 + spineDeg * 0.9;
    r.earRDeg = 5 + spineDeg * 0.9;
    r.hairLagX = -spineDeg * 0.24;
    r.bowSwayX = -spineDeg * 0.28;
    r.tailRootDeg = hipSwayX * 4.4 + spineDeg * 1.1;
    r.tailMidShift = Math.sin(u * tau * 2 - 0.7) * 4.0;
    r.tailTipShift = Math.sin(u * tau * 2 - 1.3) * 6.4;
    r.eyeMode = b3 > 0.44 ? 'wink_right' : b0 > 0.42 ? 'sparkle' : 'happy_arc';
    r.mouthMode = b2 > 0.45 ? 'cat' : 'smile_open';
    r.heartAlpha = b3 > 0.42 ? (b3 - 0.42) * 1.7 : 0;
    r.heartProgress = clamp((u - 0.74) * 3.5, 0, 0.95);
    return r;
  }

  if (id === 'qingci') {
    // ========= 青瓷云鹤：《极乐净土 · 惊鸿扇舞》一体流云折扇蝴蝶步 =========
    const glide = Math.sin(u * tau);
    const bodyX = b0 * -1.3 + b1 * 1.6 + b2 * -1.2 + b3 * 0.8;
    const hipSwayX = b0 * 0.75 + b1 * -0.9 + b2 * 0.8 + b3 * (-0.75 * Math.cos(u * tau * 2));
    const spineDeg = b0 * -2.0 + b1 * 2.3 + b2 * -2.1 + b3 * 1.8;
    const headExtraDeg = b0 * -0.85 + b1 * 1.0 + b2 * -0.9 + b3 * 0.85;

    const fk = applyConnectedSpineFK(r, {
      CX,
      bodyX,
      hipSwayX,
      skirtSwayX: hipSwayX * 0.5 - glide * 0.7,
      bodyDy: kneeBounce * 0.82,
      spineDeg,
      headExtraDeg,
      headBobY: softPulse4 * 0.2,
    });

    r.rightFootDx = b0 * -2.3 + b1 * 1.9 + b2 * -1.2 + b3 * 1.4;
    r.rightFootLift = b0 * 1.8 + b1 * Math.max(0, beat4) * 1.8 + b3 * 1.2;
    r.rightFootRot = b0 * 8.0 - b3 * 7.0;
    r.leftFootDx = b0 * 1.1 + b1 * -1.3 + b2 * 2.3 + b3 * -0.9;
    r.leftFootLift = b2 * 1.8 + b1 * Math.max(0, -beat4) * 1.4;
    r.leftFootRot = b2 * -8.0 + 2.5;
    r.frontLeg = b2 > 0.42 ? -1 : 1;

    const pL0 = fk.torsoPt(-24.2, -8.0);
    const pL1 = fk.torsoPt(-16.5, -10.5);
    const pL2 = fk.headPt(-26.2, 13.8 + beat4 * 1.4);
    const pL3 = fk.torsoPt(-18.5, -6.5);
    const wxL = b0 * pL0.x + b1 * pL1.x + b2 * pL2.x + b3 * pL3.x;
    const wyL = b0 * pL0.y + b1 * pL1.y + b2 * pL2.y + b3 * pL3.y;

    const pR0 = fk.torsoPt(19.0, -13.2);
    const pR1 = fk.headPt(28.2, 9.8);
    const pR2 = fk.torsoPt(23.2, -9.0);
    const pR3 = fk.torsoPt(19.6, -14.5);
    const wxR = b0 * pR0.x + b1 * pR1.x + b2 * pR2.x + b3 * pR3.x;
    const wyR = b0 * pR0.y + b1 * pR1.y + b2 * pR2.y + b3 * pR3.y;

    r.armOrder = 'after_head';
    r.leftArmAfterHead = true;
    r.rightArmAfterHead = true;
    r.leftArm = buildSmoothDanceArmSpec(-1, fk.shL.x, fk.shL.y, wxL, wyL, {
      pose: 'open_paw',
      handRot: -15 + glide * 10,
    });
    r.rightArm = buildSmoothDanceArmSpec(1, fk.shR.x, fk.shR.y, wxR, wyR, {
      pose: 'cup_star',
      handRot: 14 + spineDeg * 1.2,
    });

    r.wandScale = 0.94;
    r.wandRDeg = b0 * 24 + b1 * 34 + b2 * 50 + b3 * 22 + beat4 * 4.2 + spineDeg * 0.8;
    r.wandLDeg = 0;

    r.earLDeg = -4.5 + spineDeg * 0.85;
    r.earRDeg = 5.5 + spineDeg * 0.85;
    r.hairLagX = -spineDeg * 0.24 - glide * 0.55;
    r.bowSwayX = -spineDeg * 0.28;
    r.tailRootDeg = hipSwayX * 4.0 + spineDeg * 1.0;
    r.tailMidShift = Math.sin(u * tau * 2 - 0.8) * 4.0;
    r.tailTipShift = Math.sin(u * tau * 2 - 1.5) * 6.2;
    r.eyeMode = b1 > 0.44 ? 'wink_right' : b3 > 0.44 ? 'sparkle' : 'happy_arc';
    r.mouthMode = b0 > 0.42 ? 'soft_smile' : 'smile_open';
    return r;
  }

  if (id === 'jinli') {
    // ========= 锦鲤灯会：《科目三 · 喜庆丝滑摇花手》一体滑步连贯版 =========
    const flowerSpin = u * tau * 4;
    const fx = Math.cos(flowerSpin) * 3.3;
    const fy = Math.sin(flowerSpin) * 2.4;
    const groove2 = Math.sin(u * tau * 2);

    const bodyX = b0 * -1.8 + b1 * 1.8 + b2 * (groove2 * 1.4) + b3 * 0.2;
    const hipSwayX = b0 * 0.9 + b1 * -0.9 + b2 * (-1.1 * groove2) + b3 * (-0.7 * groove2);
    const spineDeg = b0 * -2.2 + b1 * 2.2 + b2 * (groove2 * 2.2) + b3 * 1.9;
    const headExtraDeg =
      b0 * -0.85 + b1 * 0.95 + b2 * (Math.sin(u * tau * 2 - 0.24) * 0.95) + b3 * 1.05;
    const jinliBounce = (1 - b3) * kneeBounce + b3 * (-softPulse4 * 1.6 + 0.35);

    const fk = applyConnectedSpineFK(r, {
      CX,
      bodyX,
      hipSwayX,
      skirtSwayX: hipSwayX * 0.52 + bodyX * 0.25,
      bodyDy: jinliBounce,
      spineDeg,
      headExtraDeg,
      headBobY: softPulse4 * 0.24,
    });

    r.leftFootDx = b0 * -1.3 + b1 * -2.5 + b2 * -1.4;
    r.leftFootLift = b1 * 2.0 + b3 * Math.max(0, beat4) * 1.7;
    r.leftFootRot = b1 * 11.0 + 2.5;
    r.rightFootDx = b0 * 2.5 + b1 * 1.3 + b2 * 1.4 + b3 * 1.3;
    r.rightFootLift = b0 * 2.0 + b3 * Math.max(0, -beat4) * 1.7;
    r.rightFootRot = b0 * -11.0 - 3.2;
    r.frontLeg = b0 > 0.42 ? -1 : b1 > 0.42 ? 1 : 0;

    const pL0 = fk.torsoPt(-23.2 + fx, -9.5 + fy);
    const pL1 = fk.torsoPt(-12.5 + fx * 0.55, -11.0 + fy * 0.55);
    const pL2 = fk.torsoPt(-22.2 + fx * 0.75, -12.2 + fy * 0.75);
    const pL3 = fk.torsoPt(-3.8, -11.2);
    const wxL = b0 * pL0.x + b1 * pL1.x + b2 * pL2.x + b3 * pL3.x;
    const wyL = b0 * pL0.y + b1 * pL1.y + b2 * pL2.y + b3 * pL3.y;

    const pR0 = fk.torsoPt(-8.2 - fx * 0.6, -7.0 - fy * 0.6);
    const pR1 = fk.headPt(27.2 - fx * 0.82, 10.8 - fy * 0.82);
    const pR2 = fk.torsoPt(22.2 - fx * 0.75, -12.2 - fy * 0.75);
    const pR3 = fk.torsoPt(3.8, -11.2);
    const wxR = b0 * pR0.x + b1 * pR1.x + b2 * pR2.x + b3 * pR3.x;
    const wyR = b0 * pR0.y + b1 * pR1.y + b2 * pR2.y + b3 * pR3.y;

    r.armOrder = 'after_head';
    r.leftArmAfterHead = true;
    r.rightArmAfterHead = true;
    r.leftArm = buildSmoothDanceArmSpec(-1, fk.shL.x, fk.shL.y, wxL, wyL, {
      pose: b3 > 0.45 ? 'mug_hug' : 'open_paw',
      handRot: (1 - b3) * (Math.sin(flowerSpin) * 22) + b3 * 12,
    });
    r.rightArm = buildSmoothDanceArmSpec(1, fk.shR.x, fk.shR.y, wxR, wyR, {
      pose: b3 > 0.45 ? 'mug_hug' : 'open_paw',
      handRot: (1 - b3) * (-Math.cos(flowerSpin) * 22) + b3 * -12,
      handBeforeSleeve: b1 > 0.45,
    });

    r.earLDeg = -6 + beat4 * 3.4 + spineDeg * 0.6;
    r.earRDeg = 6 - beat4 * 3.4 + spineDeg * 0.6;
    r.hairLagX = -spineDeg * 0.24;
    r.bowSwayX = -spineDeg * 0.28;
    r.tailRootDeg = hipSwayX * 4.4 + spineDeg * 1.1;
    r.tailMidShift = Math.sin(u * tau * 2 - 0.6) * 4.4;
    r.tailTipShift = Math.sin(u * tau * 2 - 1.2) * 6.8;
    r.eyeMode = b1 > 0.44 ? 'wink_right' : b3 > 0.44 ? 'sparkle' : 'happy_arc';
    r.mouthMode = b0 > 0.4 ? 'cat' : 'smile_open';
    return r;
  }

  if (id === 'patissier') {
    // ========= 草莓甜心：《可爱抱歉舞 Kawaikute Gomen》甜系一体偶像踏步舞（零阶跃跳帧！） =========
    const sway2 = Math.sin(u * tau * 2);
    const bodyX = b0 * -1.1 + b1 * 1.3 + b2 * (sway2 * 1.5) + b3 * 0.4;
    const hipSwayX = b0 * 0.8 + b1 * -0.9 + b2 * (-sway2 * 1.05) + b3 * (-0.65 * sway2);
    const spineDeg = b0 * -2.1 + b1 * 2.2 + b2 * (sway2 * 2.3) + b3 * 1.9;
    const headExtraDeg =
      b0 * -0.95 + b1 * 1.0 + b2 * (Math.sin(u * tau * 2 - 0.22) * 0.95) + b3 * 1.05;

    const fk = applyConnectedSpineFK(r, {
      CX,
      bodyX,
      hipSwayX,
      skirtSwayX: hipSwayX * 0.54 + bodyX * 0.22,
      bodyDy: kneeBounce,
      spineDeg,
      headExtraDeg,
      headBobY: softPulse4 * 0.24,
    });

    r.leftFootDx = b0 * -1.3 + b1 * -1.4 + b2 * (sway2 * 1.5);
    r.leftFootLift = b0 * Math.max(0, beat4) * 2.1 + b2 * Math.max(0, -sway2) * 2.1;
    r.leftFootRot = r.leftFootLift * 2.9 + 1.6;
    r.rightFootDx = b0 * 1.5 + b1 * 2.0 + b2 * (sway2 * 1.5) + b3 * 1.5;
    r.rightFootLift = b1 * 2.1 + b2 * Math.max(0, sway2) * 2.1 + b3 * 1.7;
    r.rightFootRot = -r.rightFootLift * 3.0 - b3 * 6.8;
    r.frontLeg = b1 > 0.45 ? 1 : 0;

    const pL0 = fk.torsoPt(1.8, -9.8 + beat4 * 0.6);
    const pL1 = fk.torsoPt(-18.0, -6.2);
    const pL2 = fk.torsoPt(-23.4 - softPulse4 * 1.2, -12.8);
    const pL3 = fk.headPt(-17.6, 26.8);
    const wxL = b0 * pL0.x + b1 * pL1.x + b2 * pL2.x + b3 * pL3.x;
    const wyL = b0 * pL0.y + b1 * pL1.y + b2 * pL2.y + b3 * pL3.y;

    const pR0 = fk.torsoPt(6.8, -10.2 - beat4 * 0.6);
    const pR1 = fk.headPt(24.0, 19.8 - Math.max(0, -beat4) * 1.4);
    const pR2 = fk.torsoPt(23.4 + softPulse4 * 1.2, -12.8);
    const pR3 = fk.headPt(17.6, 26.8);
    const wxR = b0 * pR0.x + b1 * pR1.x + b2 * pR2.x + b3 * pR3.x;
    const wyR = b0 * pR0.y + b1 * pR1.y + b2 * pR2.y + b3 * pR3.y;

    r.armOrder = 'after_head';
    r.leftArmAfterHead = true;
    r.rightArmAfterHead = true;
    r.leftArm = buildSmoothDanceArmSpec(-1, fk.shL.x, fk.shL.y, wxL, wyL, {
      pose: b0 > 0.44 ? 'mug_hug' : b3 > 0.45 ? 'cheek' : 'open_paw',
      handRot: b0 * 15 + b1 * -10 + b2 * (-13 + sway2 * 8) + b3 * 14,
      handBeforeSleeve: b3 > 0.48,
    });
    r.rightArm = buildSmoothDanceArmSpec(1, fk.shR.x, fk.shR.y, wxR, wyR, {
      pose: b0 > 0.44 ? 'mug_hug' : b3 > 0.45 ? 'cheek' : 'open_paw',
      handRot: b0 * -15 + b1 * 16 + b2 * (13 - sway2 * 8) + b3 * -14,
      handBeforeSleeve: b1 > 0.44 || b3 > 0.48,
    });

    r.earLDeg = -5 + spineDeg * 0.85;
    r.earRDeg = 5 + spineDeg * 0.85;
    r.hairLagX = -spineDeg * 0.24;
    r.bowSwayX = -spineDeg * 0.28;
    r.tailRootDeg = hipSwayX * 4.4 + spineDeg * 1.1;
    r.tailMidShift = Math.sin(u * tau * 2 - 0.65) * 4.4;
    r.tailTipShift = Math.sin(u * tau * 2 - 1.25) * 6.8;
    r.eyeMode = b0 > 0.42 ? 'wink_right' : b2 > 0.44 ? 'sparkle' : 'happy_arc';
    r.mouthMode = b0 > 0.42 || b1 > 0.44 ? 'cat' : 'smile_open';
    r.extraBlush = true;
    r.heartAlpha =
      b1 > 0.36 ? (b1 - 0.36) * 1.65 : b3 > 0.46 ? (b3 - 0.46) * 1.6 : 0;
    r.heartProgress =
      b1 > 0.36 ? clamp((u - 0.24) * 3.6, 0, 0.95) : clamp((u - 0.76) * 3.6, 0, 0.95);
    return r;
  }

  // ========= 山海星图：《星轨幻昼手势舞 + Caramelldansen 拢耳轻跳》一体连贯版 =========
  const swing2 = Math.sin(u * tau * 2);
  const rabbitHop = (1 - b1) * kneeBounce + b1 * (-softPulse4 * 1.65 + 0.36);
  const bodyX = b0 * -1.1 + b1 * (swing2 * 1.45) + b2 * 1.4 + b3 * -0.7;
  const hipSwayX = b0 * 0.75 + b1 * (-swing2 * 1.15) + b2 * -0.9 + b3 * (0.65 * swing2);
  const spineDeg = b0 * -1.9 + b1 * (swing2 * 2.3) + b2 * 2.1 + b3 * -1.3;
  const headExtraDeg =
    b0 * -0.8 + b1 * (Math.sin(u * tau * 2 - 0.2) * 0.95) + b2 * 0.9 + b3 * -0.65;

  const fk = applyConnectedSpineFK(r, {
    CX,
    bodyX,
    hipSwayX,
    skirtSwayX: hipSwayX * 0.52 + bodyX * 0.22,
    bodyDy: rabbitHop,
    spineDeg,
    headExtraDeg,
    headBobY: softPulse4 * 0.22,
  });

  r.leftFootDx = b1 * (hipSwayX * 0.5) + b2 * -1.6;
  r.leftFootLift = b1 * Math.max(0, swing2) * 2.1 + b0 * 1.3;
  r.leftFootRot = r.leftFootLift * 2.8;
  r.rightFootDx = b1 * (hipSwayX * 0.5) + b2 * 2.1 + b3 * 1.6;
  r.rightFootLift = b1 * Math.max(0, -swing2) * 2.1 + b3 * 1.6;
  r.rightFootRot = -r.rightFootLift * 3.0 - b3 * 6.8;

  const pL0 = fk.torsoPt(-14.5, -12.0);
  const pL1 = fk.headPt(-27.8, 6.2 + softPulse4 * 1.4);
  const pL2 = fk.torsoPt(-22.0, -8.5);
  const pL3 = fk.torsoPt(-17.6, -6.2);
  const wxL = b0 * pL0.x + b1 * pL1.x + b2 * pL2.x + b3 * pL3.x;
  const wyL = b0 * pL0.y + b1 * pL1.y + b2 * pL2.y + b3 * pL3.y;

  const pR0 = fk.headPt(25.0, 19.5);
  const pR1 = fk.headPt(27.8, 6.2 + softPulse4 * 1.4);
  const pR2 = fk.torsoPt(25.4, -24.2 - beat4 * 3.2);
  const pR3 = fk.headPt(27.0, 10.5);
  const wxR = b0 * pR0.x + b1 * pR1.x + b2 * pR2.x + b3 * pR3.x;
  const wyR = b0 * pR0.y + b1 * pR1.y + b2 * pR2.y + b3 * pR3.y;

  r.armOrder = 'after_head';
  r.leftArmAfterHead = true;
  r.rightArmAfterHead = true;
  r.leftArm = buildSmoothDanceArmSpec(-1, fk.shL.x, fk.shL.y, wxL, wyL, {
    maxLen: 30.5,
    pose: 'open_paw',
    handRot: b0 * 8 + b1 * -19 + b2 * 10 + b3 * 9,
    handBeforeSleeve: b1 > 0.44,
  });
  r.rightArm = buildSmoothDanceArmSpec(1, fk.shR.x, fk.shR.y, wxR, wyR, {
    maxLen: 30.5,
    pose: 'open_paw',
    handRot: b0 * -11 + b1 * 19 + b2 * -12 + b3 * -12,
    handBeforeSleeve: b1 > 0.44 || b3 > 0.44,
  });

  r.chestStarScale = b2 > 0.35 || b3 > 0.35 ? 0.72 + Math.abs(beat4) * 0.22 : 0;
  r.chestStarRgb = [248, 212, 112, 1];
  r.chestStarRot = u * 360;
  r.chestOrbit = b2 > 0.4;

  r.earLDeg = -6 + spineDeg * 0.9;
  r.earRDeg = 6 + spineDeg * 0.9;
  r.hairLagX = -spineDeg * 0.24;
  r.bowSwayX = -spineDeg * 0.28;
  r.tailRootDeg = hipSwayX * 4.4 + spineDeg * 1.0;
  r.tailMidShift = Math.sin(u * tau * 2 - 0.7) * 4.2;
  r.tailTipShift = Math.sin(u * tau * 2 - 1.4) * 6.5;
  r.eyeMode = b3 > 0.44 ? 'wink_right' : b0 > 0.42 ? 'sparkle' : 'happy_arc';
  r.mouthMode = 'smile_open';
  return r;
}
