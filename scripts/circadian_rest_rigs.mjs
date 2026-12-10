/**
 * 模块化「全天候一日三餐作息 + 待机/特定状态姿态」参数化骨骼与五皮肤主题道具渲染器（V3 完整闭环版）：
 * 1. 早起醒神 (`morning_wake_single`, 40f @ 16fps)：后袖揉眼打哈欠 -> 错拍宽 V 踮脚伸懒腰抖耳 -> 阻尼垂肩吐气回落
 * 2. 元气早餐 (`breakfast_meal_start/loop/end`, 8f@20fps + 38f@16fps + 8f@20fps)：
 *    左手端温热早安牛奶/豆乳/草莓拿铁杯，右手举脆烤黄油星芒吐司/可颂 -> 咔嚓咬出双弧缺口迸出金黄面包屑 -> 鼓腮脆嚼点脚 -> 举起左杯抿一口温牛奶 Wink 顺口！
 * 3. 午间便当 (`noon_meal_start/loop/end`, 8f@20fps + 36f@16fps + 8f@20fps)：
 *    左手稳托星月便当盒，右手弧线举起海苔饭团咬出月牙缺口（露出三文鱼/梅子内馅） -> 3 拍阻尼鼓腮幸福咀嚼 + 双脚交替点地摇尾
 * 4. 午后暖茶 (`afternoon_tea_single`, 42f @ 16fps)：
 *    左手稳托描金茶碟与星芒马卡龙（带动态杯底接触软阴影），闭目闻香 -> 嘟嘴吹烟 -> 右手单执茶盏离碟浅啜双咽 -> 落碟微弹回味
 * 5. 暖心晚餐 (`evening_dinner_start/loop/end`, 10f@20fps + 40f@16fps + 10f@20fps)：
 *    左手捧热气腾腾的皮肤主题陶瓷汤面碗（高汤/鸣门卷/溏心蛋/法式浓汤），右手执青花/白瓷散莲华汤勺 -> 入碗舀起满勺热汤 -> 停在唇下嘟嘴吹凉热气 -> 闭目吸溜喝干空勺 -> 暖胃晃肩幸福摇尾
 * 6. 翻书研读 (`read_book_single`, 44f @ 16fps，待机轮播 + 晚间 20:30–22:30 静读)：
 *    将待机夹在左腰的伴读典籍取至胸前展开双页 -> 左右扫读并抬右爪真实翻动弧形书页 -> 灵光星芒跃出书页抖耳微笑 -> 合书夹回左腰零接缝归位
 * 7. 摘星深呼吸 (`catch_star_single`, 42f @ 16fps，专注工作收尾 cooldown->idle 自动衔接 + 待机轮播)：
 *    仰首追视飘落的金色星芒 -> 微踮脚双手合拢轻捧发光许愿星于胸前 -> 闭目深吸慢呼舒缓放松 -> 展掌放飞星芒 Wink 归位
 * 8. 盖被熟睡与翻身 (`bedtime_quilt_start/loop/end` + `bedtime_toss_single`, 14f + 40f@15fps + 16f + 28f@15fps)：
 *    屈膝入褥双爪拉被至下巴 -> 钟形羽绒被 + 左侧蜷尾外露 + 15Hz 整数锁频生理呼吸 -> 抖耳拢被咕哝翻身无缝闭环
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function smoothstep01(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/**
 * C¹ 连续生理呼吸曲线（u ∈ [0, 1)）：
 * - 0.00..0.42：柔和深吸气（0 -> 1）
 * - 0.42..0.50：温暖屏息微顿（1.0 平顶，两端一阶导数严格为 0）
 * - 0.50..1.00：绵长舒缓呼气（1 -> 0，跨末帧->首帧零折角闭合）
 */
function evalPhysioBreathWave(uRaw) {
  const u = ((uRaw % 1) + 1) % 1;
  if (u < 0.42) {
    return 0.5 * (1 - Math.cos((Math.PI * u) / 0.42));
  }
  if (u < 0.5) {
    return 1.0;
  }
  return 0.5 * (1 + Math.cos((Math.PI * (u - 0.5)) / 0.5));
}

/**
 * 全角连续零翻转 Q 版手臂生成器（支持独立控制袖管与小肉爪前后层级）：
 */
function buildSmoothRestArmSpec(side, sx, sy, wx, wy, opts = {}) {
  const {
    cuffWidth = 8.4,
    maxLen = 28.5,
    pose = 'open_paw',
    handRot = 0,
    handScale = 0.94,
    handSide = side === -1 ? 1 : -1,
    handBeforeSleeve = false,
    sleeveAfterHead = false,
    handAfterHead = true,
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

  const drapeBlend = smoothstep01((10.2 - rawDist) / 6.0);
  const safeLen = Math.max(rawDist, 5.5);
  const ux = (dx + side * 1.4 * drapeBlend) / safeLen;
  const uy = (dy + 1.2 * drapeBlend) / safeLen;
  const normU = Math.hypot(ux, uy) || 1;
  const uxN = ux / normU;
  const uyN = uy / normU;

  const nx = uyN * side;
  const ny = -uxN * side;

  const raiseAmt = clamp((-uyN - 0.05) / 0.75, 0, 1);
  const tubeSx = sx + (side * 0.8 * (1 - raiseAmt) - side * 4.0 * raiseAmt);
  const tubeSy = sy - 0.4 - 1.0 * raiseAmt;
  const tubeIsx = sx + (-side * 4.2 * (1 - raiseAmt) + side * 1.5 * raiseAmt);
  const tubeIsy = sy + 4.3 - 0.5 * raiseAmt;

  const cuffCx = ex - uxN * 2.1;
  const cuffCy = ey - uyN * 2.1;
  const halfCuff = cuffWidth * 0.5;
  const tubeAx = cuffCx + nx * halfCuff;
  const tubeAy = cuffCy + ny * halfCuff;
  const tubeBx = cuffCx - nx * halfCuff;
  const tubeBy = cuffCy - ny * halfCuff;

  const outBowA = 0.9;
  const outBowB = 1.25;
  const bowAy = Math.max(-0.35 * (1 - raiseAmt), ny * outBowA);
  const tubeC1x = tubeSx + (tubeAx - tubeSx) * 0.38 + nx * outBowA;
  const tubeC1y = tubeSy + (tubeAy - tubeSy) * 0.38 + bowAy + 0.45 * (1 - raiseAmt);
  const tubeC2x = tubeSx + (tubeAx - tubeSx) * 0.75 + nx * (outBowA * 0.65);
  const tubeC2y = tubeSy + (tubeAy - tubeSy) * 0.75 + bowAy * 0.65;
  const tubeIc1x = tubeBx + (tubeIsx - tubeBx) * 0.38 - nx * outBowB;
  const tubeIc1y = tubeBy + (tubeIsy - tubeBy) * 0.38 - ny * outBowB + 1.1;
  const tubeIc2x = tubeBx + (tubeIsx - tubeBx) * 0.74 - nx * (outBowB * 0.55);
  const tubeIc2y = tubeBy + (tubeIsy - tubeBy) * 0.74 - ny * (outBowB * 0.55) + 0.55;

  const drAx = ex + side * 5.4;
  const drAy = ey + 6.4;
  const drBx = ex - side * 2.2;
  const drBy = ey + 4.0;
  const drSx = sx + side * 0.8;
  const drSy = sy + 0.2;
  const drIsx = sx - side * 3.6;
  const drIsy = sy + 3.6;

  const mix = (a, b) => a + (b - a) * drapeBlend;

  return {
    sx: mix(tubeSx, drSx),
    sy: mix(tubeSy, drSy),
    c1x: mix(tubeC1x, drSx + side * 5.0),
    c1y: mix(tubeC1y, drSy + 4.4),
    c2x: mix(tubeC2x, drAx + side * 1.0),
    c2y: mix(tubeC2y, drAy - 1.8),
    ax: mix(tubeAx, drAx),
    ay: mix(tubeAy, drAy),
    bx: mix(tubeBx, drBx),
    by: mix(tubeBy, drBy),
    ic1x: mix(tubeIc1x, drBx + (drIsx - drBx) * 0.45),
    ic1y: mix(tubeIc1y, drBy + (drIsy - drBy) * 0.45 + 1.8),
    ic2x: mix(tubeIc2x, drBx + (drIsx - drBx) * 0.78),
    ic2y: mix(tubeIc2y, drBy + (drIsy - drBy) * 0.78 + 0.9),
    isx: mix(tubeIsx, drIsx),
    isy: mix(tubeIsy, drIsy),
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

function resolveRestThemeColors(skinLook, C) {
  const id = skinLook?.id ?? 'classic';
  if (id === 'qingci') {
    return {
      quiltTop: [215, 238, 226, 1],
      quiltMid: [164, 206, 188, 1],
      quiltBot: [116, 162, 146, 1],
      quiltFold: [248, 253, 246, 1],
      quiltTrim: [214, 174, 92, 1],
      pillowTop: [244, 251, 244, 1],
      pillowBot: [198, 224, 208, 1],
      boxOuter: [106, 152, 134, 1],
      boxInner: [236, 246, 238, 1],
      foodMain: [248, 252, 244, 1],
      foodAccent: [118, 168, 136, 1],
      foodFilling: [238, 116, 108, 1],
      saucerTop: [236, 248, 240, 1],
      saucerRim: [134, 178, 158, 1],
      macaronTop: [168, 218, 194, 1],
      macaronCream: [255, 252, 242, 1],
      milkCupTop: [228, 246, 236, 1],
      milkCupBot: [152, 198, 178, 1],
      milkLiquid: [252, 251, 242, 1],
      toastCrust: [212, 152, 76, 1],
      toastCrumb: [255, 248, 224, 1],
      toastTopping: [246, 202, 88, 1],
      bowlOuterTop: [186, 222, 204, 1],
      bowlOuterBot: [112, 162, 142, 1],
      brothColor: [244, 208, 126, 1],
      bookCover: [104, 154, 136, 1],
    };
  }
  if (id === 'jinli') {
    return {
      quiltTop: [218, 76, 68, 1],
      quiltMid: [176, 46, 48, 1],
      quiltBot: [124, 28, 34, 1],
      quiltFold: [255, 246, 228, 1],
      quiltTrim: [246, 198, 96, 1],
      pillowTop: [255, 244, 224, 1],
      pillowBot: [238, 202, 162, 1],
      boxOuter: [158, 36, 38, 1],
      boxInner: [255, 242, 218, 1],
      foodMain: [255, 248, 236, 1],
      foodAccent: [234, 128, 56, 1],
      foodFilling: [236, 86, 68, 1],
      saucerTop: [255, 244, 226, 1],
      saucerRim: [218, 158, 68, 1],
      macaronTop: [246, 178, 86, 1],
      macaronCream: [255, 248, 232, 1],
      milkCupTop: [224, 72, 62, 1],
      milkCupBot: [156, 34, 38, 1],
      milkLiquid: [255, 248, 234, 1],
      toastCrust: [218, 136, 54, 1],
      toastCrumb: [255, 244, 214, 1],
      toastTopping: [252, 196, 74, 1],
      bowlOuterTop: [216, 58, 52, 1],
      bowlOuterBot: [138, 26, 32, 1],
      brothColor: [242, 174, 78, 1],
      bookCover: [164, 38, 42, 1],
    };
  }
  if (id === 'shanhai') {
    return {
      quiltTop: [68, 102, 118, 1],
      quiltMid: [40, 68, 84, 1],
      quiltBot: [22, 42, 56, 1],
      quiltFold: [246, 238, 214, 1],
      quiltTrim: [236, 194, 104, 1],
      pillowTop: [238, 244, 248, 1],
      pillowBot: [178, 202, 214, 1],
      boxOuter: [34, 58, 72, 1],
      boxInner: [242, 234, 212, 1],
      foodMain: [252, 248, 238, 1],
      foodAccent: [92, 168, 186, 1],
      foodFilling: [236, 184, 92, 1],
      saucerTop: [232, 242, 246, 1],
      saucerRim: [198, 158, 82, 1],
      macaronTop: [118, 192, 212, 1],
      macaronCream: [252, 244, 218, 1],
      milkCupTop: [72, 106, 122, 1],
      milkCupBot: [36, 58, 74, 1],
      milkLiquid: [248, 250, 244, 1],
      toastCrust: [204, 144, 68, 1],
      toastCrumb: [252, 244, 220, 1],
      toastTopping: [246, 206, 98, 1],
      bowlOuterTop: [58, 88, 104, 1],
      bowlOuterBot: [26, 44, 58, 1],
      brothColor: [236, 194, 104, 1],
      bookCover: [42, 66, 82, 1],
    };
  }
  if (id === 'patissier') {
    return {
      quiltTop: [255, 214, 228, 1],
      quiltMid: [246, 172, 198, 1],
      quiltBot: [218, 128, 162, 1],
      quiltFold: [255, 252, 246, 1],
      quiltTrim: [244, 192, 108, 1],
      pillowTop: [255, 248, 250, 1],
      pillowBot: [248, 216, 228, 1],
      boxOuter: [226, 118, 154, 1],
      boxInner: [255, 248, 242, 1],
      foodMain: [255, 236, 212, 1],
      foodAccent: [236, 88, 124, 1],
      foodFilling: [242, 62, 98, 1],
      saucerTop: [255, 246, 250, 1],
      saucerRim: [236, 146, 176, 1],
      macaronTop: [252, 142, 176, 1],
      macaronCream: [255, 252, 250, 1],
      milkCupTop: [255, 224, 234, 1],
      milkCupBot: [242, 156, 184, 1],
      milkLiquid: [255, 236, 242, 1],
      toastCrust: [222, 148, 72, 1],
      toastCrumb: [255, 246, 224, 1],
      toastTopping: [242, 74, 116, 1],
      bowlOuterTop: [252, 176, 202, 1],
      bowlOuterBot: [218, 104, 144, 1],
      brothColor: [255, 226, 232, 1],
      bookCover: [236, 92, 138, 1],
    };
  }
  return {
    quiltTop: [96, 116, 178, 1],
    quiltMid: [64, 82, 142, 1],
    quiltBot: [42, 54, 102, 1],
    quiltFold: [255, 252, 244, 1],
    quiltTrim: C.bowGoldLight,
    pillowTop: [246, 244, 255, 1],
    pillowBot: [208, 202, 242, 1],
    boxOuter: [52, 66, 112, 1],
    boxInner: [255, 248, 234, 1],
    foodMain: [255, 253, 248, 1],
    foodAccent: [54, 78, 68, 1],
    foodFilling: [244, 106, 104, 1],
    saucerTop: [252, 248, 255, 1],
    saucerRim: [186, 176, 222, 1],
    macaronTop: [248, 202, 122, 1],
    macaronCream: [255, 250, 240, 1],
    milkCupTop: [248, 246, 255, 1],
    milkCupBot: [198, 206, 238, 1],
    milkLiquid: [255, 253, 246, 1],
    toastCrust: [214, 146, 68, 1],
    toastCrumb: [255, 246, 218, 1],
    toastTopping: [252, 208, 84, 1],
    bowlOuterTop: [74, 92, 148, 1],
    bowlOuterBot: [42, 54, 96, 1],
    brothColor: [244, 196, 98, 1],
    bookCover: [46, 62, 108, 1],
  };
}

export function drawBedtimePlushPillowAndMat(p, rig, skinLook, deps) {
  const { CX, C, lerp, drawFourStarGem } = deps;
  const presence = rig.beddingPresence ?? rig.quiltScale ?? 0;
  if (presence <= 0.04) return;
  const theme = resolveRestThemeColors(skinLook, C);
  const dy = rig.bodyDy ?? 0;
  const rollX = (rig.quiltRollX ?? 0) * 0.42;

  const wScale = lerp(0.93, 1.0, presence);
  const vScale = lerp(0.72, 1.0, presence);
  const slideDy = (1 - presence) * 5.0;

  p.save();
  const matCy = 181.5 + slideDy * 0.55;
  p.translateRotate(CX, matCy, 0, wScale, vScale);

  p.draw([{ op: 'OVAL', cx: CX, cy: matCy + 5.2, rx: 56.5, ry: 11.4 }], {
    fill: [24, 30, 52, 0.21 * presence],
  });
  p.draw([{ op: 'OVAL', cx: CX, cy: matCy + 1.4, rx: 52.0, ry: 11.2 }], {
    grad: {
      type: 'linear',
      x1: CX,
      y1: matCy - 9,
      x2: CX,
      y2: matCy + 12,
      stops: [
        { p: 0.0, c: theme.pillowTop },
        { p: 1.0, c: theme.pillowBot },
      ],
    },
    stroke: C.lineCushion,
    lw: 1.25,
  });
  p.draw([{ op: 'OVAL', cx: CX, cy: matCy + 1.1, rx: 46.2, ry: 8.8 }], {
    stroke: theme.quiltTrim,
    lw: 0.65,
    dash: [3.2, 2.4],
  });
  p.restore();

  const pillowVis = clamp((presence - 0.15) / 0.85, 0, 1);
  if (pillowVis > 0.03) {
    p.save();
    const px = CX + rollX;
    const py = 99.6 + dy * 0.88 + (1 - pillowVis) * 6.5;
    const pw = 42.8 * lerp(0.9, 1.0, pillowVis);
    const ph = 18.6 * lerp(0.82, 1.0, pillowVis);
    const pillowOps = [
      { op: 'M', x: px - pw, y: py },
      { op: 'C', c1x: px - pw - 2.5, c1y: py - ph, c2x: px - 12, c2y: py - ph * 1.08, x: px, y: py - ph * 0.92 },
      { op: 'C', c1x: px + 12, c1y: py - ph * 1.08, c2x: px + pw + 2.5, c2y: py - ph, x: px + pw, y: py },
      { op: 'C', c1x: px + pw + 2.0, c1y: py + ph * 0.95, c2x: px + 14, c2y: py + ph * 1.05, x: px, y: py + ph * 0.92 },
      { op: 'C', c1x: px - 14, c1y: py + ph * 1.05, c2x: px - pw - 2.0, c2y: py + ph * 0.95, x: px - pw, y: py },
      { op: 'Z' },
    ];
    p.draw(pillowOps, {
      grad: {
        type: 'linear',
        x1: px,
        y1: py - ph,
        x2: px,
        y2: py + ph,
        stops: [
          { p: 0.0, c: theme.pillowTop },
          { p: 1.0, c: theme.pillowBot },
        ],
      },
      stroke: C.lineCushion,
      lw: 1.35,
    });
    p.draw([{ op: 'OVAL', cx: px + rollX * 0.35, cy: py + 1.6, rx: 27.5, ry: 9.4 }], {
      blend: 'multiply',
      fill: [168, 158, 198, 0.34 * pillowVis],
    });
    for (const sgn of [-1, 1]) {
      p.draw([{ op: 'OVAL', cx: px + sgn * (pw + 1.4), cy: py - ph * 0.55, rx: 3.0, ry: 2.6 }], {
        fill: theme.quiltTrim,
        stroke: C.lineOuter,
        lw: 0.9,
      });
    }
    drawFourStarGem(p, px - pw + 8.5, py - 5.5, 0.24 * pillowVis, theme.quiltTrim, -15);
    p.restore();
  }
}

export function drawBedtimeTuckedQuilt(p, rig, skinLook, deps) {
  const { CX, C, lerp, drawFourStarGem, drawKawaiiHand } = deps;
  const presence = rig.beddingPresence ?? rig.quiltScale ?? 0;
  if (presence <= 0.04) return;
  const pull = clamp(rig.quiltPullProgress ?? rig.quiltScale ?? 0, 0, 1);
  const snuggleDy = rig.quiltSnuggleDy ?? 0;
  const theme = resolveRestThemeColors(skinLook, C);
  const dy = rig.bodyDy ?? 0;
  const breath = rig.quiltBreath ?? 0;
  const rollX = rig.quiltRollX ?? 0;

  p.save();
  const baseBotY = 186.5;
  const lapFoldTopY = lerp(177.5, 167.2, presence);
  const chinTuckedTopY = 123.2 + dy + snuggleDy - breath * 1.75;
  const topY = lerp(lapFoldTopY, chinTuckedTopY, pull);
  const halfTopW = lerp(42.2, 38.6, pull) * lerp(0.92, 1.0, presence) + breath * 0.65;
  const halfBotW = (49.2 + breath * 0.85) * lerp(0.92, 1.0, presence);
  const cx = CX + rollX * 0.48;
  const shoulderMound = (2.6 + breath * 0.7) * pull;

  const quiltOps = [
    { op: 'M', x: cx - halfTopW, y: topY + 5.2 },
    {
      op: 'C',
      c1x: cx - halfTopW * 0.72,
      c1y: topY - 2.4 - shoulderMound,
      c2x: cx - halfTopW * 0.24,
      c2y: topY - 1.8 - breath * 0.9,
      x: cx + rollX * 0.22,
      y: topY - 1.2 - breath * 0.95,
    },
    {
      op: 'C',
      c1x: cx + halfTopW * 0.24,
      c1y: topY - 1.8 - breath * 0.9,
      c2x: cx + halfTopW * 0.72,
      c2y: topY - 2.4 - shoulderMound,
      x: cx + halfTopW,
      y: topY + 5.2,
    },
    {
      op: 'C',
      c1x: cx + halfBotW + 5.2,
      c1y: lerp(topY, baseBotY, 0.42),
      c2x: cx + halfBotW + 3.4,
      c2y: baseBotY - 2.8,
      x: cx + halfBotW - 3.2,
      y: baseBotY,
    },
    {
      op: 'Q',
      cx,
      cy: baseBotY + 5.8,
      x: cx - halfBotW + 3.2,
      y: baseBotY,
    },
    {
      op: 'C',
      c1x: cx - halfBotW - 3.4,
      c1y: baseBotY - 2.8,
      c2x: cx - halfBotW - 5.2,
      c2y: lerp(topY, baseBotY, 0.42),
      x: cx - halfTopW,
      y: topY + 5.2,
    },
    { op: 'Z' },
  ];

  p.draw(quiltOps, {
    grad: {
      type: 'linear',
      x1: cx - 18,
      y1: topY,
      x2: cx + 18,
      y2: baseBotY + 4,
      stops: [
        { p: 0.0, c: theme.quiltTop },
        { p: 0.56, c: theme.quiltMid },
        { p: 1.0, c: theme.quiltBot },
      ],
    },
  });

  p.save();
  p.clip(quiltOps);
  p.draw(
    [
      { op: 'M', x: cx - halfBotW, y: topY + 6 },
      { op: 'Q', cx: cx - 11, cy: lerp(topY, baseBotY, 0.48), x: cx - halfBotW + 14, y: baseBotY },
      { op: 'L', x: cx - halfBotW - 6, y: baseBotY },
      { op: 'Z' },
    ],
    { blend: 'screen', fill: [255, 255, 255, 0.17] }
  );
  for (const sgn of [-1, 1]) {
    p.draw(
      [
        { op: 'M', x: cx + sgn * 24.5 + rollX * 0.4, y: topY + 12.0 },
        {
          op: 'Q',
          cx: cx + sgn * 31.5 + rollX * 0.55,
          cy: lerp(topY + 12, baseBotY, 0.5),
          x: cx + sgn * 36.0 + rollX * 0.2,
          y: baseBotY - 4.0,
        },
      ],
      { stroke: [26, 30, 56, 0.16], lw: 1.15 }
    );
  }
  for (const qx of [-14.8, 14.8]) {
    p.draw(
      [
        { op: 'M', x: cx + qx + rollX * 0.4, y: topY + 11.2 },
        {
          op: 'Q',
          cx: cx + qx * 1.16 + rollX * 0.72,
          cy: lerp(topY + 10, baseBotY, 0.52),
          x: cx + qx * 1.06 + rollX * 0.25,
          y: baseBotY - 2.8,
        },
      ],
      { stroke: [255, 255, 255, 0.25], lw: 1.0, dash: [3.2, 2.4] }
    );
  }
  if (pull > 0.38) {
    const motifAlpha = clamp((pull - 0.38) / 0.45, 0, 1);
    const motifY = lerp(topY + 6.0, baseBotY - 4.0, 0.52);
    const mx = cx - 4.5 + rollX * 0.55;
    p.draw(
      [
        { op: 'M', x: mx + 3.2, y: motifY - 6.2 },
        { op: 'C', c1x: mx - 4.8, c1y: motifY - 5.6, c2x: mx - 4.8, c2y: motifY + 5.6, x: mx + 3.2, y: motifY + 6.2 },
        { op: 'C', c1x: mx - 0.8, c1y: motifY + 3.0, c2x: mx - 0.8, c2y: motifY - 3.0, x: mx + 3.2, y: motifY - 6.2 },
        { op: 'Z' },
      ],
      {
        fill: [theme.quiltTrim[0], theme.quiltTrim[1], theme.quiltTrim[2], motifAlpha],
        stroke: [112, 76, 36, 0.45 * motifAlpha],
        lw: 0.55,
      }
    );
    drawFourStarGem(p, cx + 10.8 + rollX * 0.5, motifY - 4.5, 0.32 * motifAlpha, theme.quiltTrim, 14);
    drawFourStarGem(p, cx - 17.8 + rollX * 0.42, motifY + 5.0, 0.22 * motifAlpha, theme.quiltTrim, -12);
    p.draw(
      [
        { op: 'M', x: cx - halfBotW + 5, y: baseBotY - 4.2 },
        { op: 'Q', cx, cy: baseBotY + 1.2, x: cx + halfBotW - 5, y: baseBotY - 4.2 },
      ],
      { stroke: theme.quiltTrim, lw: 0.95 }
    );
  }
  p.restore();
  p.draw(quiltOps, { stroke: C.lineOuter, lw: 1.38 });

  const foldH = lerp(6.8, 9.4, pull) * lerp(0.85, 1.0, presence);
  const foldOps = [
    { op: 'M', x: cx - halfTopW - 0.9, y: topY + 5.2 },
    {
      op: 'C',
      c1x: cx - halfTopW * 0.68,
      c1y: topY - 2.6 - shoulderMound,
      c2x: cx + halfTopW * 0.68,
      c2y: topY - 2.6 - shoulderMound,
      x: cx + halfTopW + 0.9,
      y: topY + 5.2,
    },
    {
      op: 'C',
      c1x: cx + halfTopW * 0.82,
      c1y: topY + 5.2 + foldH,
      c2x: cx - halfTopW * 0.82,
      c2y: topY + 5.2 + foldH,
      x: cx - halfTopW - 0.9,
      y: topY + 5.2,
    },
    { op: 'Z' },
  ];
  p.draw(foldOps, {
    fill: theme.quiltFold,
    stroke: C.lineOuter,
    lw: 1.22,
  });
  p.draw(
    [
      { op: 'M', x: cx - halfTopW * 0.78, y: topY + 3.4 + foldH * 0.52 },
      { op: 'Q', cx, cy: topY + 5.6 + foldH * 0.65, x: cx + halfTopW * 0.78, y: topY + 3.4 + foldH * 0.52 },
    ],
    { stroke: theme.quiltTrim, lw: 0.85, dash: [2.8, 2.0] }
  );

  if (presence > 0.36) {
    const pawVis = clamp((presence - 0.36) / 0.35, 0, 1);
    const pawScale = 0.94 * pawVis;
    const pawSpread = lerp(16.8, 14.4, pull);
    const leftPawX = cx - pawSpread + rollX * 0.78;
    const rightPawX = cx + pawSpread + rollX * 0.78;
    const pawY = topY + 4.5 + snuggleDy * 0.25;

    for (const pxGrip of [leftPawX, rightPawX]) {
      p.draw(
        [
          { op: 'M', x: pxGrip - 3.2, y: pawY + 3.4 },
          { op: 'Q', cx: pxGrip, cy: pawY + 5.4, x: pxGrip + 3.2, y: pawY + 3.4 },
        ],
        { stroke: [164, 152, 186, 0.45 * pawVis], lw: 0.85 }
      );
    }

    drawKawaiiHand(p, leftPawX, pawY, {
      pose: 'paw_tap',
      side: 1,
      rotDeg: 11 + rollX * 1.5,
      scale: pawScale,
      skinLook,
    });
    drawKawaiiHand(p, rightPawX, pawY, {
      pose: 'paw_tap',
      side: -1,
      rotDeg: -11 + rollX * 1.5,
      scale: pawScale,
      skinLook,
    });
  }
  p.restore();
}

export function drawStarLunchBentoProp(p, rig, skinLook, deps) {
  const { C, lerp, drawFourStarGem } = deps;
  const bScale = rig.bentoScale ?? 0;
  if (bScale <= 0.04) return;
  const theme = resolveRestThemeColors(skinLook, C);
  const dy = rig.bodyDy ?? 0;

  const bx = (rig.leftArm?.hx ?? 80.5) + 7.6;
  const by = (rig.leftArm?.hy ?? 139.0) + dy - 1.2;
  const boxTilt = rig.bentoTiltDeg ?? 0;

  p.save();
  p.translateRotate(bx, by, boxTilt, bScale, bScale);

  p.draw([{ op: 'OVAL', cx: bx, cy: by + 6.8, rx: 14.6, ry: 3.4 }], {
    fill: [26, 32, 54, 0.22],
  });
  p.draw([{ op: 'RRECT', x: bx - 13.8, y: by - 5.6, w: 27.6, h: 11.4, r: 3.6 }], {
    fill: theme.boxOuter,
    stroke: C.lineOuter,
    lw: 1.25,
  });
  p.draw([{ op: 'RRECT', x: bx - 11.6, y: by - 4.2, w: 23.2, h: 7.4, r: 2.2 }], {
    fill: theme.boxInner,
    stroke: theme.quiltTrim,
    lw: 0.75,
  });
  p.draw([{ op: 'OVAL', cx: bx - 6.2, cy: by - 0.8, rx: 3.8, ry: 2.3 }], {
    fill: [134, 212, 138, 1],
  });
  p.draw([{ op: 'RRECT', x: bx - 2.6, y: by - 2.7, w: 6.6, h: 4.0, r: 1.3 }], {
    fill: [252, 212, 92, 1],
    stroke: [196, 138, 38, 0.85],
    lw: 0.65,
  });
  p.draw([{ op: 'OVAL', cx: bx + 7.2, cy: by - 0.8, rx: 2.6, ry: 2.3 }], {
    fill: [244, 88, 92, 1],
  });
  p.draw([{ op: 'OVAL', cx: bx + 6.6, cy: by - 1.4, rx: 0.85, ry: 0.55 }], {
    fill: [255, 255, 255, 0.82],
  });
  drawFourStarGem(p, bx, by + 2.8, 0.18, theme.quiltTrim, 0);

  const steamPhase = rig.bentoSteamPhase ?? 0;
  for (let w = 0; w < 2; w++) {
    const u = (steamPhase + w * 0.5) % 1.0;
    const alpha = Math.sin(u * Math.PI) * 0.74;
    if (alpha > 0.05) {
      const sx = bx - 3.6 + w * 7.2;
      const sy0 = by - 5.8 - u * 3.2;
      const sy1 = sy0 - 7.6;
      const sway = Math.sin((u + w * 0.4) * Math.PI * 2) * 1.8;
      p.draw(
        [
          { op: 'M', x: sx, y: sy0 },
          { op: 'Q', cx: sx + sway, cy: (sy0 + sy1) * 0.5, x: sx - sway * 0.5, y: sy1 },
        ],
        { stroke: [255, 252, 246, alpha], lw: 1.15 }
      );
    }
  }
  p.restore();

  const biteLift = rig.bentoBiteLift ?? 0;
  const biteTaken = (rig.bentoBiteTaken ?? 0) > 0.35;
  const rx = (rig.rightArm?.hx ?? 103.0) - 2.0;
  const ry = (rig.rightArm?.hy ?? 136.0) + dy - 2.8;

  p.save();
  p.translateRotate(rx, ry, lerp(-10, 14, biteLift), bScale, bScale);
  if (!biteTaken) {
    const onigiriOps = [
      { op: 'M', x: rx, y: ry - 5.4 },
      { op: 'Q', cx: rx + 5.8, cy: ry - 1.2, x: rx + 4.9, y: ry + 3.5 },
      { op: 'Q', cx: rx, cy: ry + 4.7, x: rx - 4.9, y: ry + 3.5 },
      { op: 'Q', cx: rx - 5.8, cy: ry - 1.2, x: rx, y: ry - 5.4 },
      { op: 'Z' },
    ];
    p.draw(onigiriOps, {
      fill: theme.foodMain,
      stroke: C.lineOuter,
      lw: 1.14,
    });
  } else {
    const bittenOps = [
      { op: 'M', x: rx + 0.9, y: ry - 4.7 },
      { op: 'Q', cx: rx + 5.8, cy: ry - 1.0, x: rx + 4.9, y: ry + 3.5 },
      { op: 'Q', cx: rx, cy: ry + 4.7, x: rx - 4.9, y: ry + 3.5 },
      { op: 'Q', cx: rx - 5.6, cy: ry + 0.8, x: rx - 4.1, y: ry - 1.5 },
      { op: 'Q', cx: rx - 2.1, cy: ry - 0.9, x: rx - 1.7, y: ry - 2.7 },
      { op: 'Q', cx: rx - 0.3, cy: ry - 2.4, x: rx + 0.9, y: ry - 4.7 },
      { op: 'Z' },
    ];
    p.draw(bittenOps, {
      fill: theme.foodMain,
      stroke: C.lineOuter,
      lw: 1.14,
    });
    p.draw([{ op: 'OVAL', cx: rx - 1.3, cy: ry - 1.5, rx: 1.45, ry: 1.05, rot: -0.35 }], {
      fill: theme.foodFilling,
    });
  }
  p.draw([{ op: 'RRECT', x: rx - 2.35, y: ry + 0.45, w: 4.7, h: 3.65, r: 0.8 }], {
    fill: theme.foodAccent,
  });
  p.draw([{ op: 'OVAL', cx: rx + 1.8, cy: ry - 1.2, rx: 0.38, ry: 0.28 }], {
    fill: [212, 168, 92, 0.85],
  });
  p.restore();
}

export function drawAfternoonTeaSaucerTreat(p, rig, skinLook, deps) {
  const { C, lerp, drawFourStarGem } = deps;
  const sScale = rig.teaSaucerScale ?? 0;
  if (sScale <= 0.04) return;
  const theme = resolveRestThemeColors(skinLook, C);
  const dy = rig.bodyDy ?? 0;
  const sx = rig.teaSaucerCx ?? (rig.mugCx ?? 94) + 1.5;
  const sy = rig.teaSaucerCy ?? (rig.mugCy ?? 138) + dy * 0.35 + 6.2;
  const cupLift = clamp(rig.cupLiftFromSaucer ?? 0, 0, 1);

  p.save();
  if (sScale < 0.999) {
    p.translateRotate(sx, sy, 0, sScale, sScale);
  }
  p.draw([{ op: 'OVAL', cx: sx, cy: sy + 2.4, rx: 14.0, ry: 3.2 }], {
    fill: [28, 32, 56, 0.18],
  });
  p.draw([{ op: 'OVAL', cx: sx, cy: sy + 1.0, rx: 14.6, ry: 3.6 }], {
    fill: theme.saucerTop,
    stroke: theme.saucerRim,
    lw: 1.16,
  });
  p.draw([{ op: 'OVAL', cx: sx - 1.2, cy: sy + 0.8, rx: 8.8, ry: 1.9 }], {
    stroke: theme.quiltTrim,
    lw: 0.72,
  });
  const shadowScale = lerp(1.0, 0.52, cupLift);
  const shadowAlpha = lerp(0.26, 0.06, cupLift);
  p.draw(
    [
      {
        op: 'OVAL',
        cx: sx - 1.6,
        cy: sy + 0.8,
        rx: 5.8 * shadowScale,
        ry: 1.45 * shadowScale,
      },
    ],
    { fill: [42, 36, 66, shadowAlpha] }
  );

  const mx = sx + 8.6;
  const my = sy - 0.5;
  p.draw([{ op: 'OVAL', cx: mx, cy: my + 0.9, rx: 3.5, ry: 1.5 }], {
    fill: theme.macaronTop,
    stroke: C.lineOuter,
    lw: 0.78,
  });
  p.draw([{ op: 'OVAL', cx: mx, cy: my + 0.25, rx: 3.6, ry: 1.1 }], {
    fill: theme.macaronCream,
  });
  p.draw([{ op: 'OVAL', cx: mx, cy: my - 0.55, rx: 3.5, ry: 1.55 }], {
    fill: theme.macaronTop,
    stroke: C.lineOuter,
    lw: 0.82,
  });
  drawFourStarGem(p, mx, my - 1.0, 0.14, [255, 246, 196, 1], 12);
  p.restore();
}

/**
 * 新增道具 1：元气早餐（左手温热早安牛奶/豆乳/拿铁杯 + 右手脆烤黄油星芒吐司/草莓可颂 + 咔嚓咬痕与飞溅面包屑）
 */
export function drawMorningBreakfastProp(p, rig, skinLook, deps) {
  const { C, lerp, drawFourStarGem } = deps;
  const bScale = rig.breakfastScale ?? 0;
  if (bScale <= 0.04) return;
  const theme = resolveRestThemeColors(skinLook, C);
  const id = skinLook?.id ?? 'classic';
  const dy = rig.bodyDy ?? 0;

  // 1) 左手温热早安牛奶/豆乳杯
  const mCx = (rig.leftArm?.hx ?? 81.0) + 5.2;
  const mCy = (rig.leftArm?.hy ?? 138.5) + dy - 1.5;
  const milkTilt = rig.breakfastMilkTiltDeg ?? 0;

  p.save();
  p.translateRotate(mCx, mCy, milkTilt, bScale, bScale);
  // 左侧迷你把手
  p.draw(
    [
      { op: 'M', x: mCx - 5.2, y: mCy - 2.6 },
      { op: 'C', c1x: mCx - 8.8, c1y: mCy - 3.0, c2x: mCx - 8.8, c2y: mCy + 3.2, x: mCx - 5.0, y: mCy + 2.8 },
    ],
    { stroke: theme.quiltTrim, lw: 1.65 }
  );
  const cupOps = [
    { op: 'M', x: mCx - 5.6, y: mCy - 4.8 },
    { op: 'L', x: mCx + 5.6, y: mCy - 4.8 },
    { op: 'C', c1x: mCx + 5.8, c1y: mCy + 1.2, c2x: mCx + 4.6, c2y: mCy + 4.8, x: mCx + 3.6, y: mCy + 5.0 },
    { op: 'Q', cx: mCx, cy: mCy + 6.0, x: mCx - 3.6, y: mCy + 5.0 },
    { op: 'C', c1x: mCx - 4.6, c1y: mCy + 4.8, c2x: mCx - 5.8, c2y: mCy + 1.2, x: mCx - 5.6, y: mCy - 4.8 },
    { op: 'Z' },
  ];
  p.draw(cupOps, {
    grad: {
      type: 'linear',
      x1: mCx - 5,
      y1: mCy - 5,
      x2: mCx + 5,
      y2: mCy + 5,
      stops: [
        { p: 0.0, c: theme.milkCupTop },
        { p: 1.0, c: theme.milkCupBot },
      ],
    },
    stroke: C.lineOuter,
    lw: 1.14,
  });
  p.draw([{ op: 'OVAL', cx: mCx, cy: mCy - 4.8, rx: 5.5, ry: 1.85 }], {
    fill: [255, 253, 248, 1],
    stroke: C.lineOuter,
    lw: 0.95,
  });
  p.draw([{ op: 'OVAL', cx: mCx, cy: mCy - 4.6, rx: 4.6, ry: 1.35 }], {
    fill: theme.milkLiquid,
  });
  drawFourStarGem(p, mCx + 0.4, mCy + 0.6, 0.16, theme.quiltTrim, 0);

  // 早安牛奶柔和热气
  const uSteam = (rig.breakfastSteamPhase ?? 0) % 1.0;
  const sAlpha = Math.sin(uSteam * Math.PI) * 0.68;
  if (sAlpha > 0.05) {
    const sy0 = mCy - 6.8 - uSteam * 2.8;
    p.draw(
      [
        { op: 'M', x: mCx, y: sy0 },
        { op: 'Q', cx: mCx + 1.6, cy: sy0 - 3.2, x: mCx - 0.8, y: sy0 - 6.4 },
      ],
      { stroke: [255, 252, 246, sAlpha], lw: 1.05 }
    );
  }
  p.restore();

  // 2) 右手脆烤黄油星芒吐司 / 法式草莓可颂
  const biteLift = rig.breakfastBiteLift ?? 0;
  const biteTaken = (rig.breakfastBiteTaken ?? 0) > 0.35;
  const tx = (rig.rightArm?.hx ?? 103.0) - 2.2;
  const ty = (rig.rightArm?.hy ?? 136.0) + dy - 2.6;

  p.save();
  p.translateRotate(tx, ty, lerp(-12, 11, biteLift), bScale, bScale);

  if (id === 'patissier') {
    // 草莓甜心专属：酥脆金黄法式牛角可颂 + 草莓糖霜淋面
    const croissantOps = !biteTaken
      ? [
          { op: 'M', x: tx - 6.2, y: ty + 1.8 },
          { op: 'C', c1x: tx - 6.8, c1y: ty - 3.8, c2x: tx - 2.2, c2y: ty - 6.2, x: tx + 1.2, y: ty - 4.8 },
          { op: 'C', c1x: tx + 5.2, c1y: ty - 3.2, c2x: tx + 6.8, c2y: ty + 1.2, x: tx + 4.8, y: ty + 3.8 },
          { op: 'Q', cx: tx + 1.2, cy: ty + 1.6, x: tx - 2.6, y: ty + 3.6 },
          { op: 'Q', cx: tx - 5.2, cy: ty + 4.2, x: tx - 6.2, y: ty + 1.8 },
          { op: 'Z' },
        ]
      : [
          { op: 'M', x: tx - 2.4, y: ty - 1.2 },
          { op: 'Q', cx: tx - 1.2, cy: ty - 2.8, x: tx + 0.6, y: ty - 4.6 },
          { op: 'C', c1x: tx + 4.8, c1y: ty - 3.2, c2x: tx + 6.8, c2y: ty + 1.2, x: tx + 4.8, y: ty + 3.8 },
          { op: 'Q', cx: tx + 1.2, cy: ty + 1.6, x: tx - 2.4, y: ty + 3.2 },
          { op: 'Q', cx: tx - 3.8, cy: ty + 1.0, x: tx - 2.4, y: ty - 1.2 },
          { op: 'Z' },
        ];
    p.draw(croissantOps, {
      fill: theme.toastCrust,
      stroke: C.lineOuter,
      lw: 1.14,
    });
    if (biteTaken) {
      p.draw([{ op: 'OVAL', cx: tx - 1.6, cy: ty - 1.2, rx: 1.4, ry: 2.0, rot: 0.3 }], {
        fill: theme.toastCrumb,
      });
    }
    p.draw(
      [
        { op: 'M', x: tx - 0.8, y: ty - 3.6 },
        { op: 'Q', cx: tx + 1.6, cy: ty - 0.6, x: tx + 3.6, y: ty - 1.8 },
      ],
      { stroke: theme.toastTopping, lw: 1.15 }
    );
  } else {
    // 经典金黄厚切脆烤吐司 + 融化星芒黄油块
    if (!biteTaken) {
      const crustOps = [
        { op: 'M', x: tx - 4.6, y: ty - 1.8 },
        { op: 'C', c1x: tx - 6.2, c1y: ty - 5.4, c2x: tx - 0.8, c2y: ty - 6.2, x: tx, y: ty - 4.6 },
        { op: 'C', c1x: tx + 0.8, c1y: ty - 6.2, c2x: tx + 6.2, c2y: ty - 5.4, x: tx + 4.6, y: ty - 1.8 },
        { op: 'L', x: tx + 4.4, y: ty + 4.2 },
        { op: 'Q', cx: tx, cy: ty + 4.8, x: tx - 4.4, y: ty + 4.2 },
        { op: 'Z' },
      ];
      p.draw(crustOps, {
        fill: theme.toastCrust,
        stroke: C.lineOuter,
        lw: 1.16,
      });
      p.draw([{ op: 'RRECT', x: tx - 3.3, y: ty - 3.4, w: 6.6, h: 6.4, r: 1.3 }], {
        fill: theme.toastCrumb,
      });
    } else {
      // 左上角被咬出酥脆双波浪缺口的吐司
      const bittenCrust = [
        { op: 'M', x: tx + 0.4, y: ty - 4.6 },
        { op: 'C', c1x: tx + 1.4, c1y: ty - 6.0, c2x: tx + 6.2, c2y: ty - 5.4, x: tx + 4.6, y: ty - 1.8 },
        { op: 'L', x: tx + 4.4, y: ty + 4.2 },
        { op: 'Q', cx: tx, cy: ty + 4.8, x: tx - 4.4, y: ty + 4.2 },
        { op: 'L', x: tx - 4.4, y: ty - 0.2 },
        { op: 'Q', cx: tx - 2.3, cy: ty + 0.2, x: tx - 1.9, y: ty - 1.8 },
        { op: 'Q', cx: tx - 0.4, cy: ty - 1.6, x: tx + 0.4, y: ty - 4.6 },
        { op: 'Z' },
      ];
      p.draw(bittenCrust, {
        fill: theme.toastCrust,
        stroke: C.lineOuter,
        lw: 1.16,
      });
      const bittenInner = [
        { op: 'M', x: tx + 0.3, y: ty - 3.4 },
        { op: 'L', x: tx + 3.2, y: ty - 3.2 },
        { op: 'L', x: tx + 3.2, y: ty + 3.0 },
        { op: 'L', x: tx - 3.2, y: ty + 3.0 },
        { op: 'L', x: tx - 3.2, y: ty - 0.1 },
        { op: 'Q', cx: tx - 1.7, cy: ty - 0.1, x: tx - 1.4, y: ty - 1.6 },
        { op: 'Q', cx: tx - 0.2, cy: ty - 1.6, x: tx + 0.3, y: ty - 3.4 },
        { op: 'Z' },
      ];
      p.draw(bittenInner, { fill: theme.toastCrumb });
    }
    // 吐司中央融化金黄黄油小方块与高光
    p.draw([{ op: 'RRECT', x: tx - 1.2, y: ty - 1.1, w: 3.2, h: 2.8, r: 0.6, rot: 0.18 }], {
      fill: theme.toastTopping,
      stroke: [198, 138, 36, 0.75],
      lw: 0.55,
    });
  }
  p.restore();

  // 3) 咬下瞬间迸出的 3 颗金黄酥脆面包屑粒子
  const crumbP = rig.breakfastCrumbPhase ?? 0;
  if (crumbP > 0.02 && crumbP < 0.98) {
    const cAlpha = (1 - crumbP) * 0.92;
    for (const [vx, vy, r] of [
      [-6.5, -5.5, 0.85],
      [-3.8, -8.2, 0.68],
      [4.6, -6.4, 0.72],
    ]) {
      const cxCrumb = tx + vx * crumbP;
      const cyCrumb = ty - 3.5 + vy * crumbP + 7.5 * crumbP * crumbP;
      p.draw([{ op: 'OVAL', cx: cxCrumb, cy: cyCrumb, rx: r, ry: r * 0.8 }], {
        fill: [theme.toastCrust[0], theme.toastCrust[1], theme.toastCrust[2], cAlpha],
      });
    }
  }
}

/**
 * 新增道具 2：暖心热汤晚餐（左手捧热气陶瓷汤面碗 + 右手执白瓷散莲华汤勺舀汤吹凉浅尝）
 */
export function drawEveningDinnerProp(p, rig, skinLook, deps) {
  const { C, drawFourStarGem } = deps;
  const dScale = rig.dinnerScale ?? 0;
  if (dScale <= 0.04) return;
  const theme = resolveRestThemeColors(skinLook, C);
  const id = skinLook?.id ?? 'classic';
  const dy = rig.bodyDy ?? 0;
  const blow = rig.dinnerBlowStrength ?? 0;

  // 1) 左手稳捧深口陶瓷热汤面碗
  const bx = (rig.leftArm?.hx ?? 80.5) + 8.6;
  const by = (rig.leftArm?.hy ?? 139.0) + dy - 1.2;
  const bowlTilt = rig.dinnerBowlTiltDeg ?? 0;

  p.save();
  p.translateRotate(bx, by, bowlTilt, dScale, dScale);
  p.draw([{ op: 'OVAL', cx: bx, cy: by + 7.2, rx: 12.8, ry: 2.8 }], {
    fill: [24, 30, 52, 0.22],
  });
  // 碗足圈足
  p.draw([{ op: 'RRECT', x: bx - 5.4, y: by + 4.4, w: 10.8, h: 2.3, r: 0.9 }], {
    fill: theme.quiltTrim,
    stroke: C.lineOuter,
    lw: 0.85,
  });
  // 饱满圆弧深汤碗体
  const bowlOps = [
    { op: 'M', x: bx - 13.8, y: by - 3.6 },
    { op: 'L', x: bx + 13.8, y: by - 3.6 },
    { op: 'C', c1x: bx + 13.6, c1y: by + 2.8, c2x: bx + 8.6, c2y: by + 5.4, x: bx + 5.0, y: by + 5.4 },
    { op: 'L', x: bx - 5.0, y: by + 5.4 },
    { op: 'C', c1x: bx - 8.6, c1y: by + 5.4, c2x: bx - 13.6, c2y: by + 2.8, x: bx - 13.8, y: by - 3.6 },
    { op: 'Z' },
  ];
  p.draw(bowlOps, {
    grad: {
      type: 'linear',
      x1: bx - 12,
      y1: by - 4,
      x2: bx + 12,
      y2: by + 6,
      stops: [
        { p: 0.0, c: theme.bowlOuterTop },
        { p: 1.0, c: theme.bowlOuterBot },
      ],
    },
    stroke: C.lineOuter,
    lw: 1.22,
  });
  // 碗腹描金纹饰
  p.draw(
    [
      { op: 'M', x: bx - 11.2, y: by + 0.6 },
      { op: 'Q', cx: bx, cy: by + 2.4, x: bx + 11.2, y: by + 0.6 },
    ],
    { stroke: theme.quiltTrim, lw: 0.85 }
  );
  drawFourStarGem(p, bx, by + 1.4, 0.16, theme.quiltTrim, 0);

  // 碗口内壁与浓郁热汤面配料
  p.draw([{ op: 'OVAL', cx: bx, cy: by - 3.6, rx: 13.6, ry: 3.5 }], {
    fill: [255, 250, 240, 1],
    stroke: C.lineOuter,
    lw: 1.06,
  });
  p.draw([{ op: 'OVAL', cx: bx, cy: by - 3.3, rx: 12.2, ry: 2.8 }], {
    fill: theme.brothColor,
  });
  if (id === 'patissier') {
    // 法式莓果奶油浓汤拉花与金黄吐司丁
    p.draw([{ op: 'OVAL', cx: bx - 3.2, cy: by - 3.4, rx: 3.4, ry: 1.1 }], {
      stroke: [242, 84, 126, 0.9],
      lw: 0.85,
    });
    p.draw([{ op: 'RRECT', x: bx + 2.4, y: by - 4.3, w: 2.6, h: 1.9, r: 0.4 }], {
      fill: [228, 162, 76, 1],
    });
  } else {
    // 溏心半蛋、粉白漩涡鸣门卷与翠绿葱花
    p.draw([{ op: 'OVAL', cx: bx - 4.8, cy: by - 3.5, rx: 3.2, ry: 1.45 }], {
      fill: [255, 253, 248, 1],
    });
    p.draw([{ op: 'OVAL', cx: bx - 4.6, cy: by - 3.5, rx: 1.6, ry: 0.8 }], {
      fill: [248, 152, 46, 1],
    });
    p.draw([{ op: 'OVAL', cx: bx + 3.8, cy: by - 3.4, rx: 2.8, ry: 1.3 }], {
      fill: [255, 250, 252, 1],
      stroke: [244, 126, 158, 0.9],
      lw: 0.65,
    });
    for (const gx of [-0.5, 1.4, 7.6]) {
      p.draw([{ op: 'OVAL', cx: bx + gx, cy: by - 3.1, rx: 0.85, ry: 0.5 }], {
        fill: [88, 194, 108, 1],
      });
    }
  }

  // 汤碗热气丝
  const steamP = rig.dinnerSteamPhase ?? 0;
  for (let w = 0; w < 2; w++) {
    const u = (steamP + w * 0.5) % 1.0;
    const alpha = Math.sin(u * Math.PI) * 0.72;
    if (alpha > 0.05) {
      const sx = bx - 4.5 + w * 9.0;
      const sy0 = by - 7.0 - u * 3.2;
      p.draw(
        [
          { op: 'M', x: sx, y: sy0 },
          { op: 'Q', cx: sx + (w === 0 ? -1.8 : 1.8), cy: sy0 - 3.8, x: sx - blow * 2.2, y: sy0 - 7.6 },
        ],
        { stroke: [255, 252, 246, alpha], lw: 1.12 }
      );
    }
  }
  p.restore();

  // 2) 右手执白瓷散莲华汤勺（勺柄朝右握于右爪中，勺肚朝左探出盛满金黄热汤！）
  const hx = rig.rightArm?.hx ?? 102.0;
  const hy = (rig.rightArm?.hy ?? 132.0) + dy;
  const spoonTilt = rig.dinnerSpoonTiltDeg ?? 0;
  const spoonFull = (rig.dinnerSpoonFull ?? 0) > 0.35;

  p.save();
  p.translateRotate(hx, hy, spoonTilt, dScale, dScale);
  // 散莲华微弯瓷勺柄 + 圆润勺肚
  const sxBowl = hx - 6.8;
  const syBowl = hy - 0.8;
  p.draw(
    [
      { op: 'M', x: hx + 1.8, y: hy - 2.2 },
      { op: 'Q', cx: hx - 2.2, cy: hy - 1.6, x: sxBowl + 2.2, y: syBowl - 0.8 },
      { op: 'L', x: sxBowl + 2.4, y: syBowl + 1.2 },
      { op: 'Q', cx: hx - 1.8, cy: hy + 0.4, x: hx + 2.2, y: hy - 0.6 },
      { op: 'Z' },
    ],
    {
      fill: [252, 250, 255, 1],
      stroke: C.lineOuter,
      lw: 0.95,
    }
  );
  p.draw([{ op: 'OVAL', cx: sxBowl, cy: syBowl + 0.4, rx: 4.4, ry: 2.3 }], {
    fill: [252, 250, 255, 1],
    stroke: C.lineOuter,
    lw: 1.05,
  });
  if (spoonFull) {
    p.draw([{ op: 'OVAL', cx: sxBowl, cy: syBowl + 0.3, rx: 3.5, ry: 1.55 }], {
      fill: theme.brothColor,
    });
    p.draw([{ op: 'OVAL', cx: sxBowl - 0.4, cy: syBowl + 0.1, rx: 1.3, ry: 0.65 }], {
      fill: id === 'patissier' ? [242, 84, 126, 1] : [252, 238, 192, 1],
    });
  }
  p.restore();

  // 勺上热气（在吹凉阶段 F8..16 受 dinnerBlowStrength 明显向左外侧斜飘！）
  if (spoonFull) {
    const uSp = ((rig.dinnerSteamPhase ?? 0) * 1.4 + 0.25) % 1.0;
    const spAlpha = Math.sin(uSp * Math.PI) * (0.68 + blow * 0.24);
    if (spAlpha > 0.05) {
      const stX = hx - 6.8;
      const stY = hy - 3.6 - uSp * 2.4;
      const shearX = -blow * 5.8;
      p.draw(
        [
          { op: 'M', x: stX, y: stY },
          { op: 'Q', cx: stX - 1.2 + shearX * 0.45, cy: stY - 3.0, x: stX + shearX, y: stY - 6.2 + blow * 1.4 },
        ],
        { stroke: [255, 252, 246, spAlpha], lw: 1.08 }
      );
    }
  }
}

/**
 * 新增道具 3：展开双页精装伴读典籍 + 3D 弧形动态翻页 + 灵光一闪星芒（read_book_single）
 */
export function drawOpenStudyBookProp(p, rig, skinLook, deps) {
  const { CX, C, lerp, drawFourStarGem } = deps;
  const bScale = rig.openBookScale ?? 0;
  if (bScale <= 0.04) return;
  const theme = resolveRestThemeColors(skinLook, C);
  const dy = rig.bodyDy ?? 0;
  const spread = clamp(rig.openBookSpread ?? 1, 0.15, 1);
  const flip = rig.openBookPageFlip ?? -1;
  const spark = rig.openBookSpark ?? 0;

  const bx = CX;
  const by = 136.6 + dy * 0.48;
  const halfW = lerp(4.2, 14.8, spread);
  const halfH = 7.4;

  p.save();
  if (bScale < 0.999) {
    p.translateRotate(bx, by, 0, bScale, bScale);
  }

  // 书脊垂落的鎏金丝带书签
  const ribSway = (rig.skirtSwayX ?? 0) * 0.6;
  p.draw(
    [
      { op: 'M', x: bx - 0.9, y: by + halfH - 1.0 },
      { op: 'Q', cx: bx + ribSway, cy: by + halfH + 3.2, x: bx + 0.6 + ribSway, y: by + halfH + 5.8 },
      { op: 'L', x: bx - 1.2 + ribSway, y: by + halfH + 5.2 },
      { op: 'Z' },
    ],
    { fill: theme.quiltTrim, stroke: C.lineOuter, lw: 0.65 }
  );

  // 1) 皮肤主题精装外封皮底座
  p.draw(
    [
      {
        op: 'RRECT',
        x: bx - halfW - 1.6,
        y: by - halfH + 0.6,
        w: (halfW + 1.6) * 2,
        h: halfH * 2,
        r: 2.2,
      },
    ],
    {
      fill: theme.bookCover,
      stroke: C.lineOuter,
      lw: 1.22,
    }
  );

  // 2) 左右微拱象牙白内页
  for (const sgn of [-1, 1]) {
    const pageOps = [
      { op: 'M', x: bx, y: by - halfH + 1.4 },
      {
        op: 'Q',
        cx: bx + sgn * halfW * 0.52,
        cy: by - halfH - 0.8 * spread,
        x: bx + sgn * halfW,
        y: by - halfH + 0.8,
      },
      { op: 'L', x: bx + sgn * halfW, y: by + halfH - 1.2 },
      {
        op: 'Q',
        cx: bx + sgn * halfW * 0.52,
        cy: by + halfH - 2.6 * spread,
        x: bx,
        y: by + halfH - 0.6,
      },
      { op: 'Z' },
    ];
    p.draw(pageOps, {
      fill: [255, 251, 240, 1],
      stroke: [168, 148, 126, 0.88],
      lw: 0.88,
    });

    if (spread > 0.55) {
      for (let ln = 0; ln < 3; ln++) {
        const ly = by - 3.2 + ln * 2.8;
        p.draw(
          [
            { op: 'M', x: bx + sgn * 2.4, y: ly },
            { op: 'L', x: bx + sgn * (halfW - 2.4), y: ly - 0.3 },
          ],
          { stroke: [148, 134, 122, 0.55], lw: 0.72 }
        );
      }
    }
  }
  // 中央装订书脊暗线
  p.draw(
    [
      { op: 'M', x: bx, y: by - halfH + 1.4 },
      { op: 'L', x: bx, y: by + halfH - 0.6 },
    ],
    { stroke: [122, 102, 88, 0.85], lw: 0.95 }
  );

  // 3) 动态 3D 透视弧形翻页（flip: 0 -> 1 从右页划过书脊翻至左页！）
  if (flip >= 0 && flip <= 1 && spread > 0.6) {
    const tipX = bx + Math.cos(flip * Math.PI) * (halfW - 0.8);
    const liftArc = Math.sin(flip * Math.PI) * 4.2;
    const flipOps = [
      { op: 'M', x: bx, y: by - halfH + 1.3 },
      {
        op: 'Q',
        cx: (bx + tipX) * 0.5,
        cy: by - halfH - liftArc,
        x: tipX,
        y: by - halfH + 0.6 - liftArc * 0.35,
      },
      { op: 'L', x: tipX, y: by + halfH - 1.4 - liftArc * 0.35 },
      {
        op: 'Q',
        cx: (bx + tipX) * 0.5,
        cy: by + halfH - 1.2 - liftArc * 0.6,
        x: bx,
        y: by + halfH - 0.6,
      },
      { op: 'Z' },
    ];
    p.draw(flipOps, {
      fill: [255, 254, 248, 1],
      stroke: [142, 122, 104, 0.92],
      lw: 0.85,
    });
  }

  // 4) 读到妙处跃出书页的金色灵光星芒与光环
  if (spark > 0.04) {
    const syStar = by - 9.5 - spark * 4.8;
    p.draw([{ op: 'OVAL', cx: bx, cy: by - 4.2, rx: 10.5 * spark, ry: 3.2 * spark }], {
      blend: 'screen',
      fill: [255, 232, 132, 0.36 * spark],
    });
    drawFourStarGem(p, bx, syStar, 0.34 * Math.sin(spark * Math.PI), [253, 224, 98, 1], spark * 45);
  }
  p.restore();
}

/**
 * 新增道具 4：飘落掌心的许愿流光星核与环绕星屑（catch_star_single）
 */
export function drawFloatingWishStarProp(p, rig, _skinLook, deps) {
  const { CX, drawFourStarGem } = deps;
  const wScale = rig.wishStarScale ?? 0;
  if (wScale <= 0.04) return;
  const dy = rig.bodyDy ?? 0;
  const sx = rig.wishStarX ?? CX;
  const sy = (rig.wishStarY ?? 122.0) + dy * 0.35;
  const orbit = (rig.wishStarOrbitPhase ?? 0) * Math.PI * 2;

  p.save();
  // 柔和双层暖金-星青呼吸光晕
  p.draw([{ op: 'OVAL', cx: sx, cy: sy, rx: 12.5 * wScale, ry: 12.5 * wScale }], {
    grad: {
      type: 'radial',
      cx: sx,
      cy: sy,
      r: 12.5 * wScale,
      stops: [
        { p: 0.0, c: [255, 246, 176, 0.68 * wScale] },
        { p: 0.55, c: [125, 224, 252, 0.26 * wScale] },
        { p: 1.0, c: [125, 224, 252, 0.0] },
      ],
    },
  });
  drawFourStarGem(p, sx, sy, 0.46 * wScale, [254, 232, 112, 1], (rig.wishStarOrbitPhase ?? 0) * 120);

  // 3 颗环绕掌心星核轻旋的细小星尘
  for (let i = 0; i < 3; i++) {
    const ang = orbit + (i * Math.PI * 2) / 3;
    const ox = sx + Math.cos(ang) * 8.4 * wScale;
    const oy = sy + Math.sin(ang) * 3.6 * wScale;
    p.draw([{ op: 'OVAL', cx: ox, cy: oy, rx: 1.15 * wScale, ry: 1.15 * wScale }], {
      fill: i % 2 === 0 ? [255, 244, 164, 0.9] : [148, 236, 255, 0.9],
    });
  }
  p.restore();
}

export function createCircadianRestRigBuilders(deps) {
  const {
    CX,
    lerp,
    easeOutCubic,
    easeInOutCubic,
    makeIdleNeutralRig,
    getPresetArms,
    lerpArm,
  } = deps;

  const IDLE_ZERO = makeIdleNeutralRig();

  /**
   * 1. 早起 (`morning_wake_single`, 40 帧 @ 16fps, 2500ms)
   */
  function buildMorningWakeSingleRig(f, total = 40) {
    const r = makeIdleNeutralRig();
    if (f === 0 || f === total - 1) return r;

    const u = f / (total - 1);

    if (f <= 3) {
      r.idleBookScale = 1 - easeInOutCubic(f / 3);
    } else if (f >= 34) {
      r.idleBookScale = easeInOutCubic((f - 34) / (total - 1 - 34));
    } else {
      r.idleBookScale = 0;
    }
    r.holdIdleBook = r.idleBookScale > 0.04;

    const rubEnv =
      f <= 12
        ? f <= 3
          ? easeOutCubic(f / 3)
          : f >= 9
            ? 1 - easeInOutCubic((f - 9) / 3)
            : 1.0
        : 0;

    const evalStretchCurve = (framePos) => {
      if (framePos <= 10 || framePos >= 27.5) return 0;
      if (framePos <= 16.5) return easeOutCubic((framePos - 10) / 6.5);
      if (framePos >= 22.5) return 1 - easeInOutCubic((framePos - 22.5) / 5.0);
      return 1.0;
    };
    const stretchR = evalStretchCurve(f);
    const stretchL = evalStretchCurve(f - 1.5);
    const stretchBody = 0.5 * (stretchR + stretchL);

    let exhaleBounceDy = 0;
    let settleGlow = 0;
    if (f >= 24 && f <= 36) {
      const s = (f - 24) / 12;
      exhaleBounceDy = Math.sin(s * Math.PI * 1.65) * Math.exp(-s * 2.1) * 1.65;
      settleGlow = Math.sin(s * Math.PI);
    }

    const idleArms = getPresetArms('idle');
    const rubAngle = f * 1.35;
    const rubTargetRight = buildSmoothRestArmSpec(
      1,
      CX + 15.6,
      121.2,
      CX + 18.2 + Math.cos(rubAngle) * 1.5,
      105.6 + Math.sin(rubAngle) * 1.3,
      {
        pose: 'paw_tap',
        handRot: -14 + Math.sin(rubAngle) * 8,
        handSide: 1,
        sleeveAfterHead: false,
        handAfterHead: true,
      }
    );

    const strainTremor = stretchBody > 0.72 ? Math.sin(f * 1.9) * 0.55 * stretchBody : 0;
    const wideStretchLeft = buildSmoothRestArmSpec(
      -1,
      CX - 15.6,
      120.8,
      CX - 35.6 - strainTremor * 0.4,
      91.2 + strainTremor,
      {
        maxLen: 33.2,
        cuffWidth: 8.6,
        pose: 'open_paw',
        handRot: -22 - stretchL * 4,
        sleeveAfterHead: stretchL > 0.48,
        handAfterHead: true,
      }
    );
    const wideStretchRight = buildSmoothRestArmSpec(
      1,
      CX + 15.6,
      120.8,
      CX + 35.6 + strainTremor * 0.4,
      90.8 - strainTremor,
      {
        maxLen: 33.2,
        cuffWidth: 8.6,
        pose: 'open_paw',
        handRot: 22 + stretchR * 4,
        sleeveAfterHead: stretchR > 0.48,
        handAfterHead: true,
      }
    );

    r.leftArm = lerpArm(idleArms.left, wideStretchLeft, stretchL);
    r.leftArm.sleeveAfterHead = stretchL > 0.48;
    r.leftArm.handAfterHead = stretchL > 0.15;

    const baseRight = lerpArm(idleArms.right, rubTargetRight, rubEnv);
    r.rightArm = lerpArm(baseRight, wideStretchRight, stretchR);
    r.rightArm.sleeveAfterHead = stretchR > 0.48;
    r.rightArm.handAfterHead = rubEnv > 0.12 || stretchR > 0.15;

    const tiptoeLift = Math.pow(stretchBody, 1.15) * 1.95;
    r.stanceMode = 'dance';
    r.leftFootDx = 0.3;
    r.rightFootDx = -0.3;
    r.leftFootLift = tiptoeLift;
    r.rightFootLift = tiptoeLift;
    r.leftFootRot = 3.55 + stretchBody * 3.6;
    r.rightFootRot = -3.55 - stretchBody * 3.6;

    const lagStretch = 0.5 * (evalStretchCurve(f - 1.8) + evalStretchCurve(f - 3.0));
    r.bodyDy = rubEnv * 1.05 - stretchBody * 3.25 + exhaleBounceDy;
    r.spineDeg = rubEnv * 1.1 - (stretchR - stretchL) * 1.6;
    r.torsoTiltDeg = r.spineDeg * 0.5;
    r.headX = CX + rubEnv * 1.6 - (stretchR - stretchL) * 0.9;
    r.headY = 91.0 + rubEnv * 1.5 - stretchBody * 4.2 + exhaleBounceDy * 0.85;
    r.headTiltDeg = 1.6 + rubEnv * 4.4 - stretchBody * 2.2 + settleGlow * 1.5;
    r.lookX = rubEnv * 0.45;
    r.lookY = lerp(0.35, -1.85, stretchBody);

    const earFlutter =
      f >= 16 && f <= 23 ? Math.sin((f - 16) * 1.85) * 3.8 * stretchBody : 0;
    r.earLDeg = -2.4 - rubEnv * 6.2 - lagStretch * 13.5 + earFlutter + settleGlow * 3.2;
    r.earRDeg = 3.0 + rubEnv * 6.8 + lagStretch * 14.0 - earFlutter - settleGlow * 3.2;

    r.hairLagX = -r.spineDeg * 0.28 + Math.sin(u * Math.PI * 2) * 0.45 * lagStretch;
    r.bowSwayX = -r.spineDeg * 0.32;
    r.skirtSwayX = Math.sin((u - 0.05) * Math.PI * 2) * 0.65 * lagStretch;
    r.tailRootDeg =
      Math.sin((u - 0.04) * Math.PI * 3) * (3.2 * rubEnv + 8.5 * lagStretch + 5.8 * settleGlow);
    r.tailMidShift = 2.4 * lagStretch + 1.6 * settleGlow;
    r.tailTipShift = 5.4 * lagStretch + 3.0 * settleGlow;

    if (f >= 2 && f <= 10) {
      r.eyeMode = f >= 4 && f <= 8 ? 'sleep' : 'blink_half';
      r.mouthMode = f >= 5 && f <= 8 ? 'smile_open' : 'small_o';
    } else if (stretchBody > 0.58) {
      r.eyeMode = 'blink_closed';
      r.mouthMode = f >= 17 && f <= 21 ? 'smile_open' : 'small_o';
    } else if (f >= 25 && f <= 33) {
      r.eyeMode = f <= 30 ? 'happy_arc' : 'sparkle';
      r.mouthMode = 'cat';
    } else if (f === 35 || f === 36) {
      r.eyeMode = 'blink_half';
      r.mouthMode = 'soft_smile';
    } else {
      r.eyeMode = 'relaxed';
      r.mouthMode = 'soft_smile';
    }

    r.extraBlush = rubEnv > 0.28 || stretchBody > 0.32 || settleGlow > 0.2;
    r.chestStarScale = settleGlow * 0.44;
    r.chestStarRgb = [253, 224, 98, 1];
    r.chestStarRot = u * 200;
    r.topStarScale = 0.82 + stretchBody * 0.22 + settleGlow * 0.16;
    r.topStarRgb = [253, 224, 112, 1];
    return r;
  }

  /**
   * 2. 元气早餐 (`breakfast_meal_start` 8f@20fps + `breakfast_meal_loop` 38f@16fps + `breakfast_meal_end` 8f@20fps)：
   * - F0..3 晨光轻晃看早餐 -> F4..10 右手举起脆烤吐司/可颂提前张嘴 -> F11 咔嚓咬出双波浪缺口并迸出金黄面包屑！
   * - F12..22 鼓腮脆嚼 + 双脚轻快点地 -> F23..32 左手举起早安温牛奶抿一口顺口 -> F33..37 Wink 落杯无缝闭环
   */
  function buildBreakfastMealLoopRig(f, total = 38) {
    const u = f / total;
    const phase = u * Math.PI * 2;
    const sway = Math.sin(phase);
    const r = makeIdleNeutralRig();
    r.holdIdleBook = false;
    r.idleBookScale = 0;
    r.breakfastScale = 1.0;
    r.breakfastSteamPhase = u % 1.0;

    // 右手吐司举升曲线 (F3..11 咬一口 -> F12..22 半落咀嚼 -> F33..37 归位)
    let biteLift = 0;
    if (f >= 3 && f <= 11) {
      biteLift = f <= 8 ? easeOutCubic((f - 3) / 5) : 1.0;
    } else if (f > 11 && f <= 15) {
      biteLift = lerp(1.0, 0.32, easeInOutCubic((f - 11) / 4));
    } else if (f > 15 && f <= 32) {
      biteLift = 0.32;
    } else if (f > 32) {
      biteLift = lerp(0.32, 0.0, easeInOutCubic((f - 32) / (total - 32)));
    }

    const biteTaken = f >= 10 && f <= 34 ? 1 : 0;
    const crumbPhase = f >= 10 && f <= 16 ? (f - 9.6) / 6.8 : 0;

    // 脆嚼律动 (F11..22)
    let chewEnv = 0;
    let chewOsc = 0;
    if (f >= 11 && f <= 22) {
      const cu = (f - 11) / 11;
      chewEnv = Math.sin(cu * Math.PI);
      chewOsc = Math.sin(cu * Math.PI * 5);
    }

    // 第二幕：左手举起温牛奶顺口小啜 (F23..33)
    let milkSip = 0;
    if (f >= 23 && f <= 33) {
      const mu = (f - 23) / 10;
      milkSip =
        mu < 0.32
          ? easeOutCubic(mu / 0.32)
          : mu > 0.72
            ? 1 - easeInOutCubic((mu - 0.72) / 0.28)
            : 1.0;
    }

    r.breakfastBiteLift = biteLift;
    r.breakfastBiteTaken = biteTaken;
    r.breakfastCrumbPhase = crumbPhase;
    r.breakfastMilkLift = milkSip;
    r.breakfastMilkTiltDeg = -1.5 - milkSip * 14.5;

    r.bodyDy = Math.sin(phase * 2) * -0.7 - chewEnv * Math.max(0, chewOsc) * 0.8 - milkSip * 0.45;
    r.spineDeg = sway * 1.15 - milkSip * 1.2;
    r.torsoTiltDeg = r.spineDeg * 0.5;
    r.hipSwayX = -sway * 0.5;

    r.stanceMode = 'dance';
    r.leftFootDx = 0.3;
    r.rightFootDx = -0.3;
    const tapAmp = 0.5 + chewEnv * 0.9;
    r.leftFootLift = Math.max(0, Math.sin(phase * 2)) * tapAmp;
    r.rightFootLift = Math.max(0, -Math.sin(phase * 2)) * tapAmp;
    r.leftFootRot = 3.55 + r.leftFootLift * 2.3;
    r.rightFootRot = -3.55 - r.rightFootLift * 2.3;

    const leftHandX = lerp(CX - 14.2, CX - 7.8, milkSip);
    const leftHandY = lerp(138.8, 121.2, milkSip) + r.bodyDy * 0.25;
    const leftArm = buildSmoothRestArmSpec(
      -1,
      CX - 15.6,
      121.4,
      leftHandX,
      leftHandY,
      {
        pose: 'mug_hug',
        handRot: lerp(18, 6, milkSip),
        handSide: 1,
        sleeveAfterHead: false,
        handAfterHead: true,
      }
    );

    const arcOutX = Math.sin(clamp(biteLift, 0, 1) * Math.PI) * 3.0;
    const rightHandX = lerp(CX + 10.6, CX + 3.8, biteLift) + arcOutX + milkSip * 2.2;
    const rightHandY = lerp(137.8, 115.6, biteLift) + chewEnv * chewOsc * 0.6;
    const rightArm = buildSmoothRestArmSpec(
      1,
      CX + 15.6,
      121.4,
      rightHandX,
      rightHandY,
      {
        pose: 'mug_hug',
        handRot: lerp(-16, 13, biteLift),
        handSide: -1,
        sleeveAfterHead: false,
        handAfterHead: true,
      }
    );
    r.armOrder = 'before_head';
    r.leftArm = leftArm;
    r.rightArm = rightArm;

    const biteLean = f >= 6 && f <= 11 ? Math.sin(((f - 6) / 5) * Math.PI) : 0;
    r.headX = CX + sway * 0.8 - milkSip * 1.1 + chewEnv * chewOsc * 0.4;
    r.headY = 91.1 + biteLean * 1.5 + milkSip * 1.15 - chewEnv * Math.abs(chewOsc) * 0.65;
    r.headTiltDeg = 1.6 + sway * 1.8 + biteLean * 1.4 - milkSip * 2.4;
    r.lookX = milkSip > 0.2 ? -0.45 : lerp(0.25, 0.0, biteLift);
    r.lookY = lerp(0.85, 0.45, Math.max(biteLift, milkSip));
    r.earLDeg = -4.2 - chewEnv * 4.0 - milkSip * 2.8 + sway * 1.6;
    r.earRDeg = 4.8 + chewEnv * 4.2 + milkSip * 3.0 - sway * 1.6;
    r.hairLagX = -r.spineDeg * 0.25;
    r.bowSwayX = -r.spineDeg * 0.28;
    r.skirtSwayX = sway * 0.78;
    r.tailRootDeg = sway * 8.4;
    r.tailMidShift = Math.sin(phase - 0.65) * 3.2;
    r.tailTipShift = Math.sin(phase - 1.25) * 5.2;

    if (f === 7 || f === 8 || f === 9) {
      r.eyeMode = 'sparkle';
      r.mouthMode = f === 7 ? 'small_o' : 'smile_open';
    } else if (f === 10 || f === 11) {
      r.eyeMode = 'happy_arc';
      r.mouthMode = 'cat';
    } else if (chewEnv > 0.14) {
      r.eyeMode = 'happy_arc';
      r.mouthMode = chewOsc >= 0 ? 'cat' : 'soft_smile';
    } else if (milkSip > 0.35) {
      r.eyeMode = 'sleep';
      r.mouthMode = 'small_o';
    } else if (f === 33 || f === 34) {
      r.eyeMode = 'wink_right';
      r.mouthMode = 'cat';
    } else {
      r.eyeMode = 'relaxed';
      r.mouthMode = 'soft_smile';
    }

    r.extraBlush = true;
    r.mugWarmGlow = 0.34 + chewEnv * 0.38 + milkSip * 0.35;
    r.heartAlpha = f >= 31 && f <= 36 ? Math.sin(((f - 31) / 5) * Math.PI) * 0.85 : chewEnv * 0.72;
    r.heartProgress = f >= 31 ? clamp((f - 31) / 6, 0, 0.95) : clamp((f - 11) / 12, 0, 0.95);
    r.topStarScale = 0.85 + chewEnv * 0.14;
    r.topStarRgb = [253, 214, 92, 1];
    return r;
  }

  const BREAKFAST_MEAL_ZERO = buildBreakfastMealLoopRig(0, 38);

  function buildBreakfastMealStartRig(f, total = 8) {
    if (f === 0) return makeIdleNeutralRig();
    if (f === total - 1) return buildBreakfastMealLoopRig(0, 38);
    const u = f / (total - 1);
    const t = easeOutCubic(u);
    const r = deps.lerpRig(IDLE_ZERO, BREAKFAST_MEAL_ZERO, t);
    r.stanceMode = 'dance';
    r.leftFootDx = 0.3;
    r.rightFootDx = -0.3;
    r.leftFootRot = 3.55;
    r.rightFootRot = -3.55;
    r.idleBookScale = clamp(1 - u * 2.2, 0, 1);
    r.holdIdleBook = r.idleBookScale > 0.04;
    r.breakfastScale = clamp((u - 0.18) / 0.82, 0, 1);
    r.leftArm.sleeveAfterHead = false;
    r.leftArm.handAfterHead = u > 0.2;
    r.rightArm.sleeveAfterHead = false;
    r.rightArm.handAfterHead = u > 0.2;
    r.eyeMode = u < 0.35 ? 'normal' : u < 0.75 ? 'sparkle' : 'relaxed';
    r.mouthMode = u < 0.45 ? 'soft_smile' : 'cat';
    return r;
  }

  function buildBreakfastMealEndRig(f, total = 8) {
    if (f === 0) return buildBreakfastMealLoopRig(0, 38);
    if (f === total - 1) return makeIdleNeutralRig();
    const u = f / (total - 1);
    const t = easeInOutCubic(u);
    const r = deps.lerpRig(BREAKFAST_MEAL_ZERO, IDLE_ZERO, t);
    r.stanceMode = 'dance';
    r.leftFootDx = 0.3;
    r.rightFootDx = -0.3;
    r.leftFootRot = 3.55;
    r.rightFootRot = -3.55;
    r.breakfastScale = clamp(1 - u * 1.55, 0, 1);
    r.idleBookScale = clamp((u - 0.45) / 0.55, 0, 1);
    r.holdIdleBook = r.idleBookScale > 0.04;
    r.leftArm.sleeveAfterHead = false;
    r.leftArm.handAfterHead = u < 0.78;
    r.rightArm.sleeveAfterHead = false;
    r.rightArm.handAfterHead = u < 0.78;
    r.eyeMode = u < 0.45 ? 'happy_arc' : u < 0.75 ? 'blink_half' : 'normal';
    r.mouthMode = u < 0.5 ? 'cat' : 'soft_smile';
    return r;
  }

  /**
   * 3. 午间便当 (`noon_meal_start` 8f@20fps + `noon_meal_loop` 36f@16fps + `noon_meal_end` 8f@20fps)
   */
  function buildNoonMealLoopRig(f, total = 36) {
    const u = f / total;
    const phase = u * Math.PI * 2;
    const sway = Math.sin(phase);
    const r = makeIdleNeutralRig();
    r.holdIdleBook = false;
    r.idleBookScale = 0;
    r.bentoScale = 1.0;
    r.bentoSteamPhase = u % 1.0;

    let biteLift = 0;
    if (f >= 3 && f <= 11) {
      biteLift = f <= 8 ? easeOutCubic((f - 3) / 5) : 1.0;
    } else if (f > 11 && f <= 16) {
      biteLift = lerp(1.0, 0.38, easeInOutCubic((f - 11) / 5));
    } else if (f > 16 && f <= 29) {
      biteLift = 0.38 + Math.sin(((f - 16) / 13) * Math.PI * 3) * 0.05;
    } else if (f > 29) {
      biteLift = lerp(0.38, 0.0, easeInOutCubic((f - 29) / (total - 29)));
    }

    const biteTaken = f >= 11 && f <= 30 ? 1 : 0;

    let chewingEnv = 0;
    let chewOsc = 0;
    if (f >= 12 && f <= 29) {
      const cu = (f - 12) / 17;
      chewingEnv = Math.sin(cu * Math.PI);
      chewOsc = Math.sin(cu * Math.PI * 6) * (1 - cu * 0.28);
    }

    r.bentoBiteLift = biteLift;
    r.bentoBiteTaken = biteTaken;
    r.bentoTiltDeg = -2.0 + sway * 1.6;
    r.bodyDy = Math.sin(phase * 2) * -0.75 - chewingEnv * Math.max(0, chewOsc) * 0.85;
    r.spineDeg = sway * 1.25;
    r.torsoTiltDeg = r.spineDeg * 0.5;
    r.hipSwayX = -sway * 0.55;

    r.stanceMode = 'dance';
    r.leftFootDx = 0.3;
    r.rightFootDx = -0.3;
    const tapAmp = 0.55 + chewingEnv * 0.95;
    r.leftFootLift = Math.max(0, Math.sin(phase * 2)) * tapAmp;
    r.rightFootLift = Math.max(0, -Math.sin(phase * 2)) * tapAmp;
    r.leftFootRot = 3.55 + r.leftFootLift * 2.4;
    r.rightFootRot = -3.55 - r.rightFootLift * 2.4;

    const leftArm = buildSmoothRestArmSpec(
      -1,
      CX - 15.6,
      121.4,
      CX - 14.0 + sway * 0.45,
      140.2 + r.bodyDy * 0.25,
      {
        pose: 'mug_hug',
        handRot: 20 + sway * 1.5,
        handSide: 1,
        sleeveAfterHead: false,
        handAfterHead: true,
      }
    );

    const arcOutX = Math.sin(clamp(biteLift, 0, 1) * Math.PI) * 3.2;
    const rightHandX = lerp(CX + 7.6, CX + 3.4, biteLift) + arcOutX;
    const rightHandY = lerp(137.4, 115.4, biteLift) + chewingEnv * chewOsc * 0.65;
    const rightArm = buildSmoothRestArmSpec(
      1,
      CX + 15.6,
      121.4,
      rightHandX,
      rightHandY,
      {
        pose: 'mug_hug',
        handRot: lerp(-16, 14, biteLift),
        handSide: -1,
        sleeveAfterHead: false,
        handAfterHead: true,
      }
    );
    r.armOrder = 'before_head';
    r.leftArm = leftArm;
    r.rightArm = rightArm;

    const leanIn = f >= 6 && f <= 12 ? Math.sin(((f - 6) / 6) * Math.PI) : 0;
    r.headX = CX + sway * 0.95 + chewingEnv * chewOsc * 0.45;
    r.headY = 91.2 + leanIn * 1.65 - chewingEnv * Math.abs(chewOsc) * 0.7;
    r.headTiltDeg = 1.8 + sway * 2.0 + leanIn * 1.5 + chewingEnv * chewOsc * 0.85;
    r.lookX = lerp(0.15, 0.0, biteLift);
    r.lookY = lerp(1.05, 0.5, biteLift);
    r.earLDeg = -4.6 - chewingEnv * (3.8 + chewOsc * 1.6) + sway * 1.8;
    r.earRDeg = 5.2 + chewingEnv * (4.0 + chewOsc * 1.6) - sway * 1.8;
    r.hairLagX = -r.spineDeg * 0.25 - sway * 0.35;
    r.bowSwayX = -r.spineDeg * 0.28;
    r.skirtSwayX = sway * 0.82;
    r.tailRootDeg = sway * 8.6;
    r.tailMidShift = Math.sin(phase - 0.65) * 3.4;
    r.tailTipShift = Math.sin(phase - 1.25) * 5.4;

    if (f === 7 || f === 8) {
      r.eyeMode = 'sparkle';
      r.mouthMode = f === 7 ? 'small_o' : 'smile_open';
    } else if (f >= 9 && f <= 11) {
      r.eyeMode = f === 10 ? 'happy_arc' : 'sparkle';
      r.mouthMode = f === 11 ? 'cat' : 'smile_open';
    } else if (chewingEnv > 0.14) {
      r.eyeMode = 'happy_arc';
      r.mouthMode = chewOsc >= 0 ? 'cat' : 'soft_smile';
    } else {
      r.eyeMode = f === 33 || f === 34 ? 'blink_half' : 'relaxed';
      r.mouthMode = 'cat';
    }

    r.extraBlush = true;
    r.mugWarmGlow = 0.36 + chewingEnv * 0.48;
    r.heartAlpha = chewingEnv * 0.9;
    r.heartProgress = chewingEnv > 0 ? clamp((f - 12) / 17, 0, 0.98) : 0;
    r.topStarScale = 0.85 + chewingEnv * 0.15;
    r.topStarRgb = [250, 204, 72, 1];
    return r;
  }

  const NOON_MEAL_ZERO = buildNoonMealLoopRig(0, 36);

  function buildNoonMealStartRig(f, total = 8) {
    if (f === 0) return makeIdleNeutralRig();
    if (f === total - 1) return buildNoonMealLoopRig(0, 36);
    const u = f / (total - 1);
    const t = easeOutCubic(u);
    const r = deps.lerpRig(IDLE_ZERO, NOON_MEAL_ZERO, t);
    r.stanceMode = 'dance';
    r.leftFootDx = 0.3;
    r.rightFootDx = -0.3;
    r.leftFootRot = 3.55;
    r.rightFootRot = -3.55;
    r.idleBookScale = clamp(1 - u * 2.2, 0, 1);
    r.holdIdleBook = r.idleBookScale > 0.04;
    r.bentoScale = clamp((u - 0.18) / 0.82, 0, 1);
    r.leftArm.sleeveAfterHead = false;
    r.leftArm.handAfterHead = u > 0.2;
    r.rightArm.sleeveAfterHead = false;
    r.rightArm.handAfterHead = u > 0.2;
    r.eyeMode = u < 0.35 ? 'normal' : u < 0.75 ? 'sparkle' : 'relaxed';
    r.mouthMode = u < 0.4 ? 'soft_smile' : 'cat';
    return r;
  }

  function buildNoonMealEndRig(f, total = 8) {
    if (f === 0) return buildNoonMealLoopRig(0, 36);
    if (f === total - 1) return makeIdleNeutralRig();
    const u = f / (total - 1);
    const t = easeInOutCubic(u);
    const r = deps.lerpRig(NOON_MEAL_ZERO, IDLE_ZERO, t);
    r.stanceMode = 'dance';
    r.leftFootDx = 0.3;
    r.rightFootDx = -0.3;
    r.leftFootRot = 3.55;
    r.rightFootRot = -3.55;
    r.bentoScale = clamp(1 - u * 1.55, 0, 1);
    r.idleBookScale = clamp((u - 0.45) / 0.55, 0, 1);
    r.holdIdleBook = r.idleBookScale > 0.04;
    r.leftArm.sleeveAfterHead = false;
    r.leftArm.handAfterHead = u < 0.78;
    r.rightArm.sleeveAfterHead = false;
    r.rightArm.handAfterHead = u < 0.78;
    r.eyeMode = u < 0.45 ? 'happy_arc' : u < 0.75 ? 'blink_half' : 'normal';
    r.mouthMode = u < 0.5 ? 'cat' : 'soft_smile';
    return r;
  }

  /**
   * 4. 下午喝茶 (`afternoon_tea_single`, 42 帧 @ 16fps, 2625ms)
   */
  function buildAfternoonTeaSingleRig(f, total = 42) {
    const r = makeIdleNeutralRig();
    if (f === 0 || f === total - 1) return r;

    let propScale = 1.0;
    let gripBlend = 1.0;
    let presentLift = 1.0;
    let aromaEnv = 0.0;
    let blowStrength = 0.0;
    let cupLift = 0.0;
    let sipTilt = 0.0;
    let swallowPulse = 0.0;
    let landBounceDy = 0.0;
    let savor = 0.0;

    if (f <= 5) {
      const t = f / 5;
      propScale = easeOutCubic(Math.min(1, f / 3.2));
      gripBlend = easeInOutCubic(t);
      presentLift = easeOutCubic(t);
    } else if (f <= 12) {
      aromaEnv = Math.sin(((f - 5) / 7) * Math.PI);
    } else if (f <= 17) {
      blowStrength = Math.sin(((f - 12) / 5) * Math.PI);
    } else if (f <= 30) {
      const uSip = (f - 17) / 13;
      cupLift =
        uSip < 0.28
          ? easeOutCubic(uSip / 0.28)
          : uSip > 0.74
            ? 1 - easeInOutCubic((uSip - 0.74) / 0.26)
            : 1.0;
      sipTilt =
        uSip < 0.22
          ? 0
          : uSip < 0.42
            ? easeOutCubic((uSip - 0.22) / 0.2)
            : uSip > 0.72
              ? clamp(1 - easeInOutCubic((uSip - 0.72) / 0.24), 0, 1)
              : 1.0;
      if (f >= 22 && f <= 26) {
        swallowPulse = Math.sin(((f - 22) / 4) * Math.PI * 2) * 0.45;
      }
    } else if (f <= 36) {
      const uSav = (f - 30) / 6;
      savor = Math.sin(uSav * Math.PI);
      landBounceDy = Math.sin(Math.min(1, uSav * 2.4) * Math.PI) * 0.55 * (1 - uSav);
    } else {
      const uOut = (f - 36) / (total - 1 - 36);
      presentLift = 1 - easeInOutCubic(uOut);
      gripBlend = 1 - easeInOutCubic(uOut);
      propScale = clamp(1 - easeInOutCubic(Math.max(0, (uOut - 0.18) / 0.82)), 0, 1);
    }

    if (f <= 3) {
      r.idleBookScale = 1 - easeInOutCubic(f / 3);
    } else if (f >= 38) {
      r.idleBookScale = easeInOutCubic((f - 38) / (total - 1 - 38));
    } else {
      r.idleBookScale = 0;
    }
    r.holdIdleBook = r.idleBookScale > 0.04;

    r.bodyDy = -presentLift * 0.45 - aromaEnv * 0.75 - savor * 0.35;
    r.spineDeg = -aromaEnv * 1.1 + savor * 1.2;
    r.torsoTiltDeg = r.spineDeg * 0.5;

    const saucerCx = lerp(CX - 9.5, CX - 6.6, presentLift) - aromaEnv * 0.4;
    const saucerCy = lerp(143.5, 136.4, presentLift) + r.bodyDy * 0.4 + cupLift * 0.65 + landBounceDy;

    const cupOnSaucerX = saucerCx - 1.6;
    const cupOnSaucerY = saucerCy - 5.2 + landBounceDy * 0.6;
    const sipTargetX = CX + 1.2;
    const sipTargetY = 120.8;
    const rawCupX = lerp(cupOnSaucerX, sipTargetX, cupLift);
    const rawCupY = lerp(cupOnSaucerY, sipTargetY, cupLift);

    const mugTiltDeg = -1.0 + cupLift * 1.2 + sipTilt * 14.5;
    const tiltRad = ((mugTiltDeg + 0.8) * Math.PI) / 180;
    const mugCx = sipTilt > 0.01 ? rawCupX - Math.sin(tiltRad) * 6.8 : rawCupX;
    const mugCy = sipTilt > 0.01 ? rawCupY - 6.8 + Math.cos(tiltRad) * 6.8 : rawCupY;

    r.teaSaucerScale = propScale;
    r.teaSaucerCx = saucerCx;
    r.teaSaucerCy = saucerCy;
    r.cupLiftFromSaucer = cupLift;

    r.mugScale = propScale;
    r.mugLift = cupLift;
    r.mugCx = mugCx;
    r.mugCy = mugCy;
    r.mugTiltDeg = mugTiltDeg;
    r.mugBlowStrength = blowStrength;
    r.mugWarmGlow = presentLift * (0.35 + aromaEnv * 0.25 + sipTilt * 0.42 + savor * 0.38);
    r.mugSteamPhase = ((f * 1.35) / total) % 1.0;

    const idleArms = getPresetArms('idle');
    const saucerLeftArm = buildSmoothRestArmSpec(
      -1,
      CX - 15.6,
      121.2,
      saucerCx - 5.8,
      saucerCy - r.bodyDy + 1.1,
      {
        pose: 'mug_hug',
        handRot: 22,
        handSide: 1,
        sleeveAfterHead: false,
        handAfterHead: true,
      }
    );
    const cupRightArm = buildSmoothRestArmSpec(
      1,
      CX + 15.6,
      121.2,
      mugCx + 6.8,
      mugCy - r.bodyDy + 0.8,
      {
        pose: 'mug_hug',
        handRot: -18 + mugTiltDeg * 0.42,
        handSide: -1,
        sleeveAfterHead: false,
        handAfterHead: true,
      }
    );
    r.armOrder = 'before_head';
    r.leftArm = lerpArm(idleArms.left, saucerLeftArm, gripBlend);
    r.rightArm = lerpArm(idleArms.right, cupRightArm, gripBlend);
    r.leftArm.sleeveAfterHead = false;
    r.rightArm.sleeveAfterHead = false;
    r.leftArm.handAfterHead = gripBlend > 0.18;
    r.rightArm.handAfterHead = gripBlend > 0.18;

    r.headX = CX - aromaEnv * 1.4 + savor * 1.2;
    r.headY =
      91.0 -
      aromaEnv * 0.9 +
      blowStrength * 0.65 +
      cupLift * 1.15 +
      sipTilt * 0.95 +
      swallowPulse -
      savor * 0.55;
    r.headTiltDeg = 1.6 - aromaEnv * 2.8 + sipTilt * 2.2 + savor * 3.0;
    r.lookX = savor * 0.45;
    r.lookY = lerp(0.35, 0.72, gripBlend) - cupLift * 0.25 + blowStrength * 0.35;
    r.earLDeg = -2.4 - aromaEnv * 2.6 - cupLift * 3.0 - savor * 4.8 + swallowPulse * 1.8;
    r.earRDeg = 3.0 + aromaEnv * 2.8 + cupLift * 3.2 + savor * 5.2 - swallowPulse * 1.8;
    r.hairLagX = -r.spineDeg * 0.26;
    r.bowSwayX = -r.spineDeg * 0.28;
    r.tailRootDeg = Math.sin((f / total) * Math.PI * 4) * (2.0 + aromaEnv * 2.0 + savor * 5.0);
    r.tailMidShift = presentLift * 1.4 + savor * 1.8;
    r.tailTipShift = presentLift * 2.6 + savor * 3.2;

    if (sipTilt > 0.18) {
      r.eyeMode = 'sleep';
      r.mouthMode = 'sleep_dot';
    } else if (aromaEnv > 0.32) {
      r.eyeMode = 'blink_closed';
      r.mouthMode = 'soft_smile';
    } else if (blowStrength > 0.16) {
      r.eyeMode = 'relaxed';
      r.mouthMode = 'small_o';
    } else if (savor > 0.2) {
      r.eyeMode = f >= 32 && f <= 34 ? 'wink_right' : 'happy_arc';
      r.mouthMode = 'cat';
    } else {
      r.eyeMode = presentLift > 0.25 ? 'relaxed' : 'normal';
      r.mouthMode = 'soft_smile';
    }

    r.extraBlush = presentLift > 0.22 || savor > 0.15;
    r.heartAlpha = savor * 0.82;
    r.heartProgress = savor > 0 ? clamp((f - 30) / 7, 0, 0.96) : 0;
    r.topStarScale = 0.82 + savor * 0.18;
    r.topStarRgb = [255, 224, 146, 1];
    return r;
  }

  /**
   * 5. 暖心热汤晚餐 (`evening_dinner_start` 10f@20fps + `evening_dinner_loop` 40f@16fps + `evening_dinner_end` 10f@20fps)：
   * - F0..7 右手散莲华汤勺入碗舀起满勺金黄热汤 -> F8..16 悬停唇下嘟嘴吹两口凉气 (`dinnerBlowStrength` 吹斜勺上热气)
   * - F17..24 闭目浅啜喝光热汤（F22 勺肚变空）+ 双咽点头 -> F25..35 暖胃幸福晃肩摇尾飘心 -> F36..39 回碗无缝循环
   */
  function buildEveningDinnerLoopRig(f, total = 40) {
    const u = f / total;
    const phase = u * Math.PI * 2;
    const sway = Math.sin(phase);
    const r = makeIdleNeutralRig();
    r.holdIdleBook = false;
    r.idleBookScale = 0;
    r.dinnerScale = 1.0;
    r.dinnerSteamPhase = u % 1.0;

    // 汤勺四阶段轨迹：0(碗口待舀) -> 0.72(唇下吹凉) -> 1.0(送入口中喝汤) -> 0.42(暖胃回味) -> 0
    let spoonLift = 0;
    let scoopDip = 0;
    let blowEnv = 0;
    let sipEnv = 0;
    let warmShimmy = 0;

    if (f <= 7) {
      if (f <= 3) {
        scoopDip = Math.sin((f / 3) * Math.PI) * 2.4;
      } else {
        spoonLift = easeOutCubic((f - 3) / 4) * 0.74;
      }
    } else if (f <= 16) {
      spoonLift = 0.74 + Math.sin(((f - 7) / 9) * Math.PI) * 0.04;
      // 两下轻柔吹气脉冲
      const bu = (f - 8) / 8;
      blowEnv = f >= 8 ? Math.sin(bu * Math.PI) * (0.65 + 0.35 * Math.sin(bu * Math.PI * 3)) : 0;
    } else if (f <= 24) {
      const su = (f - 16) / 8;
      sipEnv = Math.sin(su * Math.PI);
      spoonLift =
        su < 0.35
          ? lerp(0.74, 1.0, easeOutCubic(su / 0.35))
          : su > 0.75
            ? lerp(1.0, 0.45, easeInOutCubic((su - 0.75) / 0.25))
            : 1.0;
    } else if (f <= 35) {
      const wu = (f - 24) / 11;
      warmShimmy = Math.sin(wu * Math.PI);
      spoonLift = 0.45 - wu * 0.12;
    } else {
      spoonLift = lerp(0.33, 0.0, easeInOutCubic((f - 35) / (total - 35)));
    }

    const spoonFull = f >= 3 && f <= 21 ? 1 : 0;
    const shimmyWave = warmShimmy * Math.sin(((f - 24) / 11) * Math.PI * 4);

    r.dinnerSpoonFull = spoonFull;
    r.dinnerBlowStrength = clamp(blowEnv, 0, 1);
    r.dinnerBowlTiltDeg = -1.5 + sway * 1.2 + shimmyWave * 1.2;
    r.dinnerSpoonTiltDeg = lerp(-8, 11, spoonLift) + (scoopDip > 0 ? -10 : 0);

    r.bodyDy = Math.sin(phase * 2) * -0.65 - warmShimmy * 0.75;
    r.spineDeg = sway * 1.0 + shimmyWave * 2.1;
    r.torsoTiltDeg = r.spineDeg * 0.5;
    r.hipSwayX = -r.spineDeg * 0.42;

    r.stanceMode = 'dance';
    r.leftFootDx = 0.3;
    r.rightFootDx = -0.3;
    r.leftFootLift = Math.max(0, shimmyWave) * 1.35;
    r.rightFootLift = Math.max(0, -shimmyWave) * 1.35;
    r.leftFootRot = 3.55 + r.leftFootLift * 2.2;
    r.rightFootRot = -3.55 - r.rightFootLift * 2.2;

    const leftArm = buildSmoothRestArmSpec(
      -1,
      CX - 15.6,
      121.4,
      CX - 13.8 + sway * 0.35,
      139.8 + r.bodyDy * 0.25,
      {
        pose: 'mug_hug',
        handRot: 21,
        handSide: 1,
        sleeveAfterHead: false,
        handAfterHead: true,
      }
    );

    const rightHandX = lerp(CX + 5.8, CX + 7.4, spoonLift) + Math.sin(spoonLift * Math.PI) * 2.2;
    const rightHandY = lerp(134.8, 118.4, spoonLift) + scoopDip;
    const rightArm = buildSmoothRestArmSpec(
      1,
      CX + 15.6,
      121.4,
      rightHandX,
      rightHandY,
      {
        pose: 'mug_hug',
        handRot: lerp(-14, 10, spoonLift),
        handSide: -1,
        sleeveAfterHead: false,
        handAfterHead: true,
      }
    );
    r.armOrder = 'before_head';
    r.leftArm = leftArm;
    r.rightArm = rightArm;

    const swallowNod = f >= 20 && f <= 23 ? Math.sin(((f - 20) / 3) * Math.PI * 2) * 0.45 : 0;
    r.headX = CX + sway * 0.75 + shimmyWave * 1.15;
    r.headY = 91.2 + (blowEnv > 0.1 ? 0.95 : 0) + sipEnv * 1.25 + swallowNod - warmShimmy * 0.55;
    r.headTiltDeg = 1.8 + sway * 1.5 + sipEnv * 1.6 + shimmyWave * 2.4;
    r.lookX = shimmyWave * 0.4;
    r.lookY = lerp(1.1, 0.55, spoonLift);
    r.earLDeg = -4.2 - warmShimmy * 4.6 + shimmyWave * 2.2;
    r.earRDeg = 4.8 + warmShimmy * 4.8 + shimmyWave * 2.2;
    r.hairLagX = -r.spineDeg * 0.26;
    r.bowSwayX = -r.spineDeg * 0.28;
    r.skirtSwayX = r.hipSwayX * -0.65;
    r.tailRootDeg = sway * 6.8 + shimmyWave * 6.5;
    r.tailMidShift = Math.sin(phase - 0.65) * 3.0;
    r.tailTipShift = Math.sin(phase - 1.25) * 4.8;

    if (blowEnv > 0.14) {
      r.eyeMode = 'relaxed';
      r.mouthMode = 'small_o';
    } else if (f >= 18 && f <= 23) {
      r.eyeMode = 'sleep';
      r.mouthMode = f <= 21 ? 'small_o' : 'soft_smile';
    } else if (warmShimmy > 0.15) {
      r.eyeMode = f === 30 || f === 31 ? 'wink_right' : 'happy_arc';
      r.mouthMode = 'cat';
    } else {
      r.eyeMode = f <= 4 ? 'sparkle' : 'relaxed';
      r.mouthMode = 'soft_smile';
    }

    r.extraBlush = true;
    r.mugWarmGlow = 0.42 + sipEnv * 0.32 + warmShimmy * 0.42;
    r.heartAlpha = warmShimmy * 0.9;
    r.heartProgress = warmShimmy > 0 ? clamp((f - 24) / 12, 0, 0.96) : 0;
    r.topStarScale = 0.84 + warmShimmy * 0.16;
    r.topStarRgb = [252, 212, 108, 1];
    return r;
  }

  const EVENING_DINNER_ZERO = buildEveningDinnerLoopRig(0, 40);

  function buildEveningDinnerStartRig(f, total = 10) {
    if (f === 0) return makeIdleNeutralRig();
    if (f === total - 1) return buildEveningDinnerLoopRig(0, 40);
    const u = f / (total - 1);
    const t = easeOutCubic(u);
    const r = deps.lerpRig(IDLE_ZERO, EVENING_DINNER_ZERO, t);
    r.stanceMode = 'dance';
    r.leftFootDx = 0.3;
    r.rightFootDx = -0.3;
    r.leftFootRot = 3.55;
    r.rightFootRot = -3.55;
    r.idleBookScale = clamp(1 - u * 2.4, 0, 1);
    r.holdIdleBook = r.idleBookScale > 0.04;
    r.dinnerScale = clamp((u - 0.16) / 0.84, 0, 1);
    r.leftArm.sleeveAfterHead = false;
    r.leftArm.handAfterHead = u > 0.18;
    r.rightArm.sleeveAfterHead = false;
    r.rightArm.handAfterHead = u > 0.18;
    r.eyeMode = u < 0.3 ? 'normal' : u < 0.78 ? 'sparkle' : 'relaxed';
    r.mouthMode = u < 0.45 ? 'soft_smile' : 'cat';
    return r;
  }

  function buildEveningDinnerEndRig(f, total = 10) {
    if (f === 0) return buildEveningDinnerLoopRig(0, 40);
    if (f === total - 1) return makeIdleNeutralRig();
    const u = f / (total - 1);
    const t = easeInOutCubic(u);
    const r = deps.lerpRig(EVENING_DINNER_ZERO, IDLE_ZERO, t);
    r.stanceMode = 'dance';
    r.leftFootDx = 0.3;
    r.rightFootDx = -0.3;
    r.leftFootRot = 3.55;
    r.rightFootRot = -3.55;
    r.dinnerScale = clamp(1 - u * 1.5, 0, 1);
    r.idleBookScale = clamp((u - 0.48) / 0.52, 0, 1);
    r.holdIdleBook = r.idleBookScale > 0.04;
    r.leftArm.sleeveAfterHead = false;
    r.leftArm.handAfterHead = u < 0.8;
    r.rightArm.sleeveAfterHead = false;
    r.rightArm.handAfterHead = u < 0.8;
    r.eyeMode = u < 0.45 ? 'happy_arc' : u < 0.76 ? 'blink_half' : 'normal';
    r.mouthMode = u < 0.5 ? 'cat' : 'soft_smile';
    return r;
  }

  /**
   * 6. 翻书研读·灵光一闪 (`read_book_single`, 44 帧 @ 16fps, 2750ms)：
   * F0 == F43 == IDLE_ZERO
   * - F1..7 从左腰取下伴读典籍于胸前展开双页 -> F8..23 视线左右扫读 + 右爪在 F16..22 真实翻过一页
   * - F24..35 读到妙处双眼发光 (`wide -> sparkle -> happy_arc`)，书页跃出金色星芒并元气抖耳点头 -> F36..43 合书夹回左腰
   */
  function buildReadBookSingleRig(f, total = 44) {
    const r = makeIdleNeutralRig();
    if (f === 0 || f === total - 1) return r;

    if (f <= 4) {
      r.idleBookScale = 1 - easeInOutCubic(f / 4);
    } else if (f >= 39) {
      r.idleBookScale = easeInOutCubic((f - 39) / (total - 1 - 39));
    } else {
      r.idleBookScale = 0;
    }
    r.holdIdleBook = r.idleBookScale > 0.04;

    let holdBlend = 1.0;
    let spread = 1.0;
    if (f <= 7) {
      holdBlend = easeInOutCubic(f / 7);
      spread = easeOutCubic(clamp((f - 2) / 5, 0, 1));
    } else if (f >= 36) {
      const uClose = (f - 36) / (total - 1 - 36);
      spread = 1 - easeInOutCubic(clamp(uClose / 0.65, 0, 1));
      holdBlend = 1 - easeInOutCubic(uClose);
    }

    const pageFlip = f >= 16 && f <= 22 ? easeInOutCubic((f - 16) / 6) : -1;
    const eurekaEnv = f >= 24 && f <= 35 ? Math.sin(((f - 24) / 11) * Math.PI) : 0;
    const scanPhase = f >= 8 && f <= 24 ? Math.sin(((f - 8) / 16) * Math.PI * 2 - Math.PI * 0.5) : 0;

    r.openBookScale = clamp(holdBlend * 1.15, 0, 1);
    r.openBookSpread = spread;
    r.openBookPageFlip = pageFlip;
    r.openBookSpark = eurekaEnv;

    r.bodyDy = -holdBlend * 0.45 - eurekaEnv * 1.45;
    r.spineDeg = scanPhase * 0.85 + eurekaEnv * 1.2;
    r.torsoTiltDeg = r.spineDeg * 0.5;

    const idleArms = getPresetArms('idle');
    const bookLeftArm = buildSmoothRestArmSpec(
      -1,
      CX - 15.6,
      121.2,
      CX - 11.4,
      138.2,
      {
        pose: 'mug_hug',
        handRot: 18,
        handSide: 1,
        sleeveAfterHead: false,
        handAfterHead: true,
      }
    );
    const flipSweepX = pageFlip >= 0 ? -Math.sin(pageFlip * Math.PI) * 5.6 : 0;
    const flipSweepY = pageFlip >= 0 ? -Math.sin(pageFlip * Math.PI) * 3.2 : 0;
    const bookRightArm = buildSmoothRestArmSpec(
      1,
      CX + 15.6,
      121.2,
      CX + 11.4 + flipSweepX,
      138.2 + flipSweepY - eurekaEnv * 1.8,
      {
        pose: pageFlip >= 0 ? 'paw_tap' : 'mug_hug',
        handRot: -18 - flipSweepX * 1.8,
        handSide: -1,
        sleeveAfterHead: false,
        handAfterHead: true,
      }
    );
    r.armOrder = 'before_head';
    r.leftArm = lerpArm(idleArms.left, bookLeftArm, holdBlend);
    r.rightArm = lerpArm(idleArms.right, bookRightArm, holdBlend);
    r.leftArm.sleeveAfterHead = false;
    r.rightArm.sleeveAfterHead = false;
    r.leftArm.handAfterHead = holdBlend > 0.2;
    r.rightArm.handAfterHead = holdBlend > 0.2;

    r.headX = CX + scanPhase * 0.95;
    r.headY = 91.0 + holdBlend * 1.45 - eurekaEnv * 1.9;
    r.headTiltDeg = 1.6 + scanPhase * 1.8 - eurekaEnv * 2.0;
    r.lookX = scanPhase * 1.15;
    r.lookY = lerp(0.35, 1.15, holdBlend) - eurekaEnv * 0.85;

    const earPerk = eurekaEnv > 0.1 ? Math.sin(((f - 24) / 11) * Math.PI * 2) * 3.8 : 0;
    r.earLDeg = -2.4 - holdBlend * 2.2 - eurekaEnv * 6.5 + earPerk;
    r.earRDeg = 3.0 + holdBlend * 2.4 + eurekaEnv * 6.8 - earPerk;
    r.hairLagX = -r.spineDeg * 0.26;
    r.bowSwayX = -r.spineDeg * 0.28;
    r.tailRootDeg = scanPhase * 3.5 + Math.sin((f / total) * Math.PI * 6) * eurekaEnv * 7.5;
    r.tailMidShift = eurekaEnv * 2.8;
    r.tailTipShift = eurekaEnv * 5.0;

    if (f === 24 || f === 25) {
      r.eyeMode = 'wide';
      r.mouthMode = 'small_o';
    } else if (f >= 26 && f <= 34) {
      r.eyeMode = f <= 29 ? 'sparkle' : 'happy_arc';
      r.mouthMode = 'cat';
    } else if (holdBlend > 0.45) {
      r.eyeMode = f === 15 ? 'blink_half' : 'focused';
      r.mouthMode = 'soft_smile';
    } else {
      r.eyeMode = 'normal';
      r.mouthMode = 'soft_smile';
    }

    r.extraBlush = eurekaEnv > 0.22;
    r.mugWarmGlow = eurekaEnv * 0.48;
    r.topStarScale = 0.82 + eurekaEnv * 0.24;
    r.topStarRgb = [253, 224, 98, 1];
    return r;
  }

  /**
   * 7. 摘星许愿·工作收尾深呼吸 (`catch_star_single`, 42 帧 @ 16fps, 2625ms)：
   * F0 == F41 == IDLE_ZERO
   * - F1..9 收起小书仰望右上飘落的金色星核 -> F10..18 微踮脚伸出双爪温柔合捧星核于胸前
   * - F19..30 闭目做一次深沉宁静的胸腔深呼吸，脸颊映出暖金星辉 -> F31..37 展掌放飞星芒 Wink 微笑 -> F38..41 拾书归位
   */
  function buildCatchStarSingleRig(f, total = 42) {
    const r = makeIdleNeutralRig();
    if (f === 0 || f === total - 1) return r;

    if (f <= 3) {
      r.idleBookScale = 1 - easeInOutCubic(f / 3);
    } else if (f >= 38) {
      r.idleBookScale = easeInOutCubic((f - 38) / (total - 1 - 38));
    } else {
      r.idleBookScale = 0;
    }
    r.holdIdleBook = r.idleBookScale > 0.04;

    // 星核轨迹：右上飘落 (F1..14) -> 掌心轻捧呼吸 (F15..30) -> 展掌升空归顶 (F31..38)
    let starVis = 0;
    let starX = CX;
    let starY = 122.0;
    let cupBlend = 0;
    let breathEnv = 0;
    let releaseOpen = 0;

    if (f <= 14) {
      const t = f / 14;
      starVis = easeOutCubic(Math.min(1, f / 5));
      starX = lerp(CX + 23.0, CX, easeInOutCubic(t)) + Math.sin(t * Math.PI * 2) * 2.4;
      starY = lerp(64.0, 122.2, easeInOutCubic(t));
      cupBlend = f >= 6 ? easeInOutCubic((f - 6) / 8) : 0;
    } else if (f <= 30) {
      starVis = 1.0;
      cupBlend = 1.0;
      const bu = (f - 14) / 16;
      breathEnv = Math.sin(bu * Math.PI);
      starX = CX;
      starY = 122.2 - breathEnv * 2.2;
    } else if (f <= 38) {
      const ru = (f - 30) / 8;
      releaseOpen = Math.sin(ru * Math.PI);
      cupBlend = 1 - easeInOutCubic(ru);
      starVis = 1 - easeInOutCubic(clamp((ru - 0.15) / 0.85, 0, 1));
      starX = CX + Math.sin(ru * Math.PI) * 3.5;
      starY = lerp(121.5, 52.0, easeInOutCubic(ru));
    }

    r.wishStarScale = starVis;
    r.wishStarX = starX;
    r.wishStarY = starY;
    r.wishStarOrbitPhase = (f / total) * 2.0;

    const tiptoe = (f >= 10 && f <= 20 ? Math.sin(((f - 10) / 10) * Math.PI) * 0.9 : 0) + breathEnv * 1.15;
    r.stanceMode = 'dance';
    r.leftFootDx = 0.3;
    r.rightFootDx = -0.3;
    r.leftFootLift = tiptoe;
    r.rightFootLift = tiptoe;
    r.leftFootRot = 3.55 + tiptoe * 2.2;
    r.rightFootRot = -3.55 - tiptoe * 2.2;

    r.bodyDy = -cupBlend * 0.7 - breathEnv * 1.65;
    r.spineDeg = f <= 12 ? -Math.sin((f / 12) * Math.PI) * 1.4 : Math.sin(((f - 12) / 28) * Math.PI) * 0.9;
    r.torsoTiltDeg = r.spineDeg * 0.5;

    const idleArms = getPresetArms('idle');
    const handSpread = 5.8 + releaseOpen * 6.5;
    const handY = 124.2 - breathEnv * 1.8 - releaseOpen * 4.2;
    const wishLeftArm = buildSmoothRestArmSpec(
      -1,
      CX - 15.6,
      121.2,
      CX - handSpread,
      handY,
      {
        pose: releaseOpen > 0.3 ? 'open_paw' : 'cup_star',
        handRot: lerp(20, -14, releaseOpen),
        handSide: 1,
        sleeveAfterHead: false,
        handAfterHead: true,
      }
    );
    const wishRightArm = buildSmoothRestArmSpec(
      1,
      CX + 15.6,
      121.2,
      CX + handSpread,
      handY,
      {
        pose: releaseOpen > 0.3 ? 'open_paw' : 'cup_star',
        handRot: lerp(-20, 14, releaseOpen),
        handSide: -1,
        sleeveAfterHead: false,
        handAfterHead: true,
      }
    );
    r.armOrder = 'before_head';
    r.leftArm = lerpArm(idleArms.left, wishLeftArm, cupBlend);
    r.rightArm = lerpArm(idleArms.right, wishRightArm, cupBlend);
    r.leftArm.sleeveAfterHead = false;
    r.rightArm.sleeveAfterHead = false;
    r.leftArm.handAfterHead = cupBlend > 0.16;
    r.rightArm.handAfterHead = cupBlend > 0.16;

    const trackGaze = f <= 13 ? Math.sin((f / 13) * Math.PI) : 0;
    const sendOffGaze = f >= 31 && f <= 37 ? Math.sin(((f - 31) / 6) * Math.PI) : 0;
    r.headX = CX + trackGaze * 1.4;
    r.headY = 91.0 - trackGaze * 1.2 + cupBlend * 0.9 - breathEnv * 1.35 - sendOffGaze * 1.2;
    r.headTiltDeg = 1.6 - trackGaze * 3.4 + breathEnv * 1.8 + sendOffGaze * 2.2;
    r.lookX = trackGaze * 1.15;
    r.lookY = trackGaze > 0.1 ? -1.35 * trackGaze : sendOffGaze > 0.1 ? -1.2 * sendOffGaze : lerp(0.35, 0.78, cupBlend);

    r.earLDeg = -2.4 - breathEnv * 4.5 - trackGaze * 3.2;
    r.earRDeg = 3.0 + breathEnv * 4.8 + trackGaze * 3.6;
    r.hairLagX = -r.spineDeg * 0.25;
    r.bowSwayX = -r.spineDeg * 0.28;
    r.tailRootDeg = Math.sin((f / total) * Math.PI * 2) * (4.2 + breathEnv * 4.5);
    r.tailMidShift = Math.sin((f / total) * Math.PI * 2 - 0.6) * 2.8;
    r.tailTipShift = Math.sin((f / total) * Math.PI * 2 - 1.2) * 4.8;

    if (f >= 3 && f <= 12) {
      r.eyeMode = f <= 6 ? 'wide' : 'sparkle';
      r.mouthMode = f <= 7 ? 'small_o' : 'soft_smile';
    } else if (f >= 18 && f <= 27) {
      r.eyeMode = 'blink_closed';
      r.mouthMode = 'soft_smile';
    } else if (f >= 28 && f <= 36) {
      r.eyeMode = f >= 32 && f <= 34 ? 'wink_right' : 'happy_arc';
      r.mouthMode = 'cat';
    } else {
      r.eyeMode = 'relaxed';
      r.mouthMode = 'soft_smile';
    }

    r.extraBlush = cupBlend > 0.3 || sendOffGaze > 0.2;
    r.mugWarmGlow = cupBlend * (0.45 + breathEnv * 0.35);
    r.topStarScale = 0.82 + sendOffGaze * 0.26;
    r.topStarRgb = [254, 232, 118, 1];
    return r;
  }

  /**
   * 8. 盖铺盖睡觉与翻身 (`bedtime_quilt_start/loop/end` + `bedtime_toss_single`)
   */
  function buildBedtimeQuiltBaseRig() {
    const r = makeIdleNeutralRig();
    const arms = getPresetArms('sleepy');
    r.holdIdleBook = false;
    r.idleBookScale = 0;
    r.cushScale = 0.22;
    r.bodyDy = 14.5;
    r.beddingPresence = 1.0;
    r.quiltPullProgress = 1.0;
    r.quiltSnuggleDy = 0;
    r.quiltScale = 1.0;
    r.quiltBreath = 0;
    r.quiltRollX = 0;
    r.armOrder = 'before_head';
    r.leftArm = arms.left;
    r.rightArm = arms.right;
    r.headX = CX + 1.8;
    r.headY = 92.4;
    r.headTiltDeg = 6.2;
    r.eyeMode = 'sleep';
    r.mouthMode = 'soft_smile';
    r.extraBlush = true;
    r.earLDeg = -13.5;
    r.earRDeg = 13.5;
    r.tailRootDeg = -16.5;
    r.tailMidShift = -2.4;
    r.tailTipShift = -4.2;
    r.topStarScale = 0.0;
    r.sleepBubbleProgress = -1;
    return r;
  }

  function buildBedtimeQuiltLoopRig(f, total = 40) {
    const r = buildBedtimeQuiltBaseRig();
    if (f === 0) return r;

    const u = f / total;
    const breathChest = evalPhysioBreathWave(u);
    const breathBody = evalPhysioBreathWave(u - 0.045);
    const breathHead = evalPhysioBreathWave(u - 0.09);
    const breathTail = evalPhysioBreathWave(u - 0.14);

    r.quiltBreath = breathChest;
    r.bodyDy = 14.5 - breathBody * 1.12;
    r.headY = 92.4 - breathHead * 0.58;
    r.headTiltDeg = 6.2 - breathHead * 1.25;
    r.earLDeg = -13.5 - breathTail * 2.2;
    r.earRDeg = 13.5 + breathTail * 2.2;
    r.tailRootDeg = -16.5 - breathTail * 2.8;
    r.tailTipShift = -4.2 - breathTail * 1.5;
    r.mouthMode = u >= 0.46 && u <= 0.88 ? 'sleep_dot' : 'soft_smile';
    r.sleepBubbleProgress = 0.12 + breathTail * 0.82;
    return r;
  }

  const BEDTIME_QUILT_ZERO = buildBedtimeQuiltLoopRig(0, 40);

  function buildBedtimeQuiltStartRig(f, total = 14) {
    if (f === 0) return makeIdleNeutralRig();
    if (f === total - 1) return buildBedtimeQuiltBaseRig();

    const u = f / (total - 1);
    const crouchT = easeInOutCubic(clamp(u / 0.52, 0, 1));
    const presence = easeOutCubic(clamp((u - 0.04) / 0.36, 0, 1));
    const pull = easeInOutCubic(clamp((u - 0.28) / 0.58, 0, 1));
    const snugglePhase = clamp((u - 0.76) / 0.24, 0, 1);
    const snuggleDy = snugglePhase > 0 ? -Math.sin(snugglePhase * Math.PI) * 1.85 : 0;

    const r = deps.lerpRig(IDLE_ZERO, BEDTIME_QUILT_ZERO, crouchT);
    r.idleBookScale = clamp(1 - u * 3.2, 0, 1);
    r.holdIdleBook = r.idleBookScale > 0.04;
    r.beddingPresence = presence;
    r.quiltPullProgress = pull;
    r.quiltSnuggleDy = snuggleDy;
    r.quiltScale = presence;
    r.headY = lerp(91.0, 92.4, easeInOutCubic(u)) + snuggleDy * 0.35;
    r.headTiltDeg = lerp(1.6, 6.2, easeInOutCubic(clamp((u - 0.15) / 0.85, 0, 1)));
    r.eyeMode = u < 0.24 ? 'normal' : u < 0.56 ? 'blink_half' : 'sleep';
    r.mouthMode = u >= 0.14 && u <= 0.46 ? 'small_o' : 'soft_smile';
    r.topStarScale = lerp(0.82, 0.0, easeOutCubic(clamp(u / 0.7, 0, 1)));
    r.sleepBubbleProgress = -1;
    return r;
  }

  function buildBedtimeQuiltEndRig(f, total = 16) {
    if (f === 0) return buildBedtimeQuiltBaseRig();
    if (f === total - 1) return makeIdleNeutralRig();

    const u = f / (total - 1);
    const pull = 1 - easeInOutCubic(clamp((u - 0.06) / 0.52, 0, 1));
    const riseT = easeInOutCubic(clamp((u - 0.38) / 0.62, 0, 1));
    const presence = 1 - easeInOutCubic(clamp((u - 0.52) / 0.44, 0, 1));
    const earPerk = u > 0.55 && u < 0.92 ? Math.sin(((u - 0.55) / 0.37) * Math.PI * 2) * 3.2 : 0;

    const r = deps.lerpRig(BEDTIME_QUILT_ZERO, IDLE_ZERO, riseT);
    r.beddingPresence = presence;
    r.quiltPullProgress = pull;
    r.quiltSnuggleDy = 0;
    r.quiltScale = presence;
    r.idleBookScale = clamp((u - 0.72) / 0.28, 0, 1);
    r.holdIdleBook = r.idleBookScale > 0.04;
    r.earLDeg += earPerk;
    r.earRDeg -= earPerk;
    r.eyeMode = u < 0.26 ? 'sleep' : u < 0.68 ? 'blink_half' : 'normal';
    r.mouthMode = u >= 0.18 && u <= 0.52 ? 'small_o' : 'soft_smile';
    r.topStarScale = lerp(0.0, 0.82, easeInOutCubic(clamp((u - 0.45) / 0.55, 0, 1)));
    r.sleepBubbleProgress = -1;
    return r;
  }

  function buildBedtimeTossSingleRig(f, total = 28) {
    const r = buildBedtimeQuiltBaseRig();
    if (f === 0 || f === total - 1) return r;

    const u = f / (total - 1);
    const earTwitch =
      f >= 2 && f <= 7 ? Math.sin(((f - 2) / 5) * Math.PI * 2.5) * 4.8 : 0;
    const snuggleTug =
      u < 0.32
        ? Math.sin((u / 0.32) * Math.PI) * -2.4
        : u < 0.85
          ? -1.6 * Math.sin(((u - 0.2) / 0.65) * Math.PI)
          : 0;

    const evalTurnLeft = (uPos) => {
      const x = clamp((uPos - 0.14) / 0.72, 0, 1);
      return Math.pow(Math.sin(x * Math.PI), 1.35);
    };
    const turnLeft = evalTurnLeft(u);
    const turnLeftPrev = evalTurnLeft(u - 1 / (total - 1));
    const turnVel = (turnLeft - turnLeftPrev) * (total - 1);
    const nuzzleWave = Math.sin(u * Math.PI * 2);

    r.quiltSnuggleDy = snuggleTug;
    r.quiltRollX = -turnLeft * 4.2 + nuzzleWave * 0.85;
    r.quiltBreath = Math.sin(u * Math.PI) * 0.88;
    r.bodyDy = 14.5 - Math.abs(nuzzleWave) * 0.85 - turnLeft * 0.35;
    r.headX = CX + 1.8 - turnLeft * 4.7;
    r.headY = 92.4 - Math.sin(u * Math.PI * 2) * 0.6 + snuggleTug * 0.18;
    r.headTiltDeg = lerp(6.2, -5.8, turnLeft);
    r.earLDeg = -13.5 + turnLeft * 5.8 - turnVel * 0.45;
    r.earRDeg = 13.5 - turnLeft * 5.0 + earTwitch + turnVel * 0.45;
    r.hairLagX = clamp(turnVel * 0.42, -1.6, 1.6);
    r.tailRootDeg = -16.5 + turnLeft * 7.5 - turnVel * 0.8;
    r.tailTipShift = -4.2 + turnLeft * 3.6;

    r.eyeMode = 'sleep';
    if (f >= 9 && f <= 11) {
      r.mouthMode = 'small_o';
    } else if (f >= 12 && f <= 18) {
      r.mouthMode = 'cat';
    } else if (f >= 6 && f <= 21) {
      r.mouthMode = 'sleep_dot';
    } else {
      r.mouthMode = 'soft_smile';
    }
    r.sleepBubbleProgress = -1;
    return r;
  }

  return {
    BREAKFAST_MEAL_ZERO,
    NOON_MEAL_ZERO,
    EVENING_DINNER_ZERO,
    BEDTIME_QUILT_ZERO,
    buildMorningWakeSingleRig,
    buildBreakfastMealStartRig,
    buildBreakfastMealLoopRig,
    buildBreakfastMealEndRig,
    buildNoonMealStartRig,
    buildNoonMealLoopRig,
    buildNoonMealEndRig,
    buildAfternoonTeaSingleRig,
    buildEveningDinnerStartRig,
    buildEveningDinnerLoopRig,
    buildEveningDinnerEndRig,
    buildReadBookSingleRig,
    buildCatchStarSingleRig,
    buildBedtimeQuiltStartRig,
    buildBedtimeQuiltLoopRig,
    buildBedtimeQuiltEndRig,
    buildBedtimeTossSingleRig,
  };
}
