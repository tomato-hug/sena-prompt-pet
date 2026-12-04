/**
 * 三只小狐狸彩蛋系统（星奈的三个妹妹：星小绯 Kohina、星小雪 Koyuki、星小璃 Koruri）
 *
 * 仅在键盘连续敲击场景逐只趴墙探头出现，陪伴星奈一起看向用户的输入进度；
 * 支持完整先决条件配置、微停顿容差、阶梯逆序退场、冷却与休眠/拖拽即时收起。
 */

export type FoxSisterId = 'kohina' | 'koyuki' | 'koruri';

export type FoxSisterPhase = 'hidden' | 'spawning' | 'peeking' | 'despawning';

export interface FoxSisterPalette {
  furPrimary: string;
  furLight: string;
  hairHex: string;
  eyeHex: string;
  blushRgba: string;
  ornamentKind: 'clover' | 'crescent' | 'star_bell';
  ornamentHex: string;
}

export interface FoxSisterRuleSpec {
  id: FoxSisterId;
  nameZh: string;
  nameEn: string;
  order: 1 | 2 | 3;
  /** 前置已出场妹妹 ID（保证严格按序逐只出现） */
  requiresSisterId?: FoxSisterId;
  /** 连续敲击累计有效时长阈值（毫秒） */
  minContinuousTypingMs: number;
  /** 当前连续输入会话累计敲键次数阈值 */
  minSessionKeystrokes: number;
  /** 当前瞬时/平滑打字速率门槛（KPM） */
  minKpm: number;
  /** 在 180px 桌宠舞台中的趴墙水平锚点 X（逻辑像素） */
  anchorX: number;
  /** 头部微倾角（朝向星奈与用户输入框，度） */
  leanDeg: number;
  /** 体型缩放比例（妹妹们比星奈更娇小灵巧） */
  scale: number;
  palette: FoxSisterPalette;
}

export interface FoxSistersConfig {
  enabled: boolean;
  /** 思考/选词微停顿容差（毫秒）：停手不超过该时长不打断连续计时，仅暂停累加 */
  maxPauseGraceMs: number;
  /** 停手退场判定阈值（毫秒）：超过该时长无任何按键则按 3->2->1 逆序缩回墙沿下 */
  idleRetreatGraceMs: number;
  /** 完整退场后的再次触发冷却时长（毫秒），避免偶发单键反复闪现 */
  retriggerCooldownMs: number;
  /** 相邻两只小狐狸最短出场间隔（毫秒） */
  minStaggerBetweenSpawnsMs: number;
  /** 逆序退场时每只间隔时长（毫秒） */
  retreatStaggerMs: number;
  /** 探头入场弹簧动画时长（毫秒） */
  spawnDurationMs: number;
  /** 缩回退场动画时长（毫秒） */
  despawnDurationMs: number;
  sisters: readonly FoxSisterRuleSpec[];
}

export const DEFAULT_FOX_SISTERS_CONFIG: FoxSistersConfig = {
  enabled: true,
  maxPauseGraceMs: 3500,
  idleRetreatGraceMs: 4500,
  retriggerCooldownMs: 15000,
  minStaggerBetweenSpawnsMs: 1200,
  retreatStaggerMs: 320,
  spawnDurationMs: 480,
  despawnDurationMs: 380,
  sisters: [
    {
      id: 'kohina',
      nameZh: '星小绯',
      nameEn: 'Kohina',
      order: 1,
      minContinuousTypingMs: 15_000,
      minSessionKeystrokes: 35,
      minKpm: 20,
      anchorX: 48,
      leanDeg: 5.5,
      scale: 0.92,
      palette: {
        furPrimary: '#FB923C',
        furLight: '#FFEDD5',
        hairHex: '#FDBA74',
        eyeHex: '#0EA5E9',
        blushRgba: 'rgba(251, 113, 133, 0.42)',
        ornamentKind: 'clover',
        ornamentHex: '#34D399',
      },
    },
    {
      id: 'koyuki',
      nameZh: '星小雪',
      nameEn: 'Koyuki',
      order: 2,
      requiresSisterId: 'kohina',
      minContinuousTypingMs: 30_000,
      minSessionKeystrokes: 80,
      minKpm: 28,
      anchorX: 141,
      leanDeg: -5.5,
      scale: 0.90,
      palette: {
        furPrimary: '#F472B6',
        furLight: '#FCE7F3',
        hairHex: '#FBCFE8',
        eyeHex: '#8B5CF6',
        blushRgba: 'rgba(244, 114, 182, 0.42)',
        ornamentKind: 'crescent',
        ornamentHex: '#FDE047',
      },
    },
    {
      id: 'koruri',
      nameZh: '星小璃',
      nameEn: 'Koruri',
      order: 3,
      requiresSisterId: 'koyuki',
      minContinuousTypingMs: 45_000,
      minSessionKeystrokes: 140,
      minKpm: 35,
      anchorX: 23,
      leanDeg: 8.0,
      scale: 0.84,
      palette: {
        furPrimary: '#A78BFA',
        furLight: '#EDE9FE',
        hairHex: '#C4B5FD',
        eyeHex: '#06B6D4',
        blushRgba: 'rgba(251, 113, 133, 0.38)',
        ornamentKind: 'star_bell',
        ornamentHex: '#FACC15',
      },
    },
  ],
};

interface SisterInternalSlot {
  spec: FoxSisterRuleSpec;
  phase: FoxSisterPhase;
  phaseStartMs: number;
  scheduledRetreatAtMs: number | null;
  lastEarTwitchMs: number;
}

export interface FoxSisterRenderSample {
  id: FoxSisterId;
  order: 1 | 2 | 3;
  phase: FoxSisterPhase;
  visible: boolean;
  x: number;
  /** 相对于墙沿 clipY 的垂直探出位移（0 = 完全趴稳在墙沿，正值 = 向下缩回墙后） */
  slideDownPx: number;
  scaleX: number;
  scaleY: number;
  leanDeg: number;
  alpha: number;
  /** 视线跟随输入进度的水平偏移（-2.4 .. +2.4 px） */
  lookProgressX: number;
  earTwitchAmount: number;
  blinkClosed: boolean;
  spawnSparkleProgress: number;
  palette: FoxSisterPalette;
}

export interface FoxSistersTelemetrySnapshot {
  continuousTypingMs: number;
  sessionKeystrokes: number;
  liveKpm: number;
  cooldownUntilMs: number;
  activeIds: FoxSisterId[];
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOutBack(t: number, s = 1.75): number {
  const u = clamp01(t) - 1;
  return 1 + u * u * ((s + 1) * u + s);
}

function easeInCubic(t: number): number {
  const u = clamp01(t);
  return u * u * u;
}

export class FoxSistersController {
  private config: FoxSistersConfig;
  private slots: SisterInternalSlot[];
  private continuousTypingMs = 0;
  private sessionKeystrokes = 0;
  private liveKpm = 0;
  private lastKeyAtMs: number | null = null;
  private lastStepAtMs: number | null = null;
  private lastSpawnAtMs = -1e9;
  private cooldownUntilMs = -1e9;
  private readingLinePhase = 0;
  private hadAnySpawnInSession = false;

  constructor(config: FoxSistersConfig = DEFAULT_FOX_SISTERS_CONFIG) {
    this.config = config;
    this.slots = [...config.sisters]
      .sort((a, b) => a.order - b.order)
      .map((spec) => ({
        spec,
        phase: 'hidden',
        phaseStartMs: 0,
        scheduledRetreatAtMs: null,
        lastEarTwitchMs: -1e9,
      }));
  }

  updateConfig(config: FoxSistersConfig): void {
    this.config = config;
  }

  getSnapshot(): FoxSistersTelemetrySnapshot {
    return {
      continuousTypingMs: this.continuousTypingMs,
      sessionKeystrokes: this.sessionKeystrokes,
      liveKpm: this.liveKpm,
      cooldownUntilMs: this.cooldownUntilMs,
      activeIds: this.slots
        .filter((s) => s.phase === 'spawning' || s.phase === 'peeking')
        .map((s) => s.spec.id),
    };
  }

  /**
   * 仅由真实键盘敲击事件驱动（鼠标移动/滚轮绝不调用此方法，保证只在键盘连续敲击场景出现）
   */
  notifyKeyStrike(nowMs: number, kpm = 36, keyDelta = 1): void {
    if (!this.config.enabled) return;

    if (
      this.lastKeyAtMs !== null &&
      nowMs - this.lastKeyAtMs > this.config.idleRetreatGraceMs
    ) {
      this.continuousTypingMs = 0;
      this.sessionKeystrokes = 0;
    }

    if (this.lastKeyAtMs !== null) {
      const gap = Math.max(0, nowMs - this.lastKeyAtMs);
      if (gap > 0 && gap <= this.config.maxPauseGraceMs) {
        this.continuousTypingMs += gap;
      }
    }
    this.lastKeyAtMs = nowMs;
    this.lastStepAtMs = nowMs;
    this.sessionKeystrokes += Math.max(1, Math.floor(keyDelta));
    this.liveKpm = Math.max(kpm, this.liveKpm * 0.65 + kpm * 0.35);

    // 模拟视线跟随光标从左向右推进、满行回车的阅读进度感
    this.readingLinePhase = (this.readingLinePhase + 0.085) % 1;

    // 敲键时若妹妹在退场中途恢复打字，允许取消尚未开始的退场排程
    for (const slot of this.slots) {
      if (slot.phase === 'peeking') {
        slot.scheduledRetreatAtMs = null;
      }
    }
    const visibleSlots = this.slots.filter(
      (s) => s.phase === 'peeking' || s.phase === 'spawning'
    );
    if (visibleSlots.length > 0) {
      const idx = this.sessionKeystrokes % visibleSlots.length;
      visibleSlots[idx].lastEarTwitchMs = nowMs;
    }
  }

  /**
   * 休眠、拎起拖拽或告别时立即收起所有小狐狸并重置会话计数
   */
  forceRetreatAll(nowMs: number, applyCooldown = false): void {
    let anyActive = false;
    for (const slot of this.slots) {
      if (slot.phase === 'spawning' || slot.phase === 'peeking') {
        slot.phase = 'despawning';
        slot.phaseStartMs = nowMs;
        slot.scheduledRetreatAtMs = null;
        anyActive = true;
      }
    }
    this.continuousTypingMs = 0;
    this.sessionKeystrokes = 0;
    this.lastKeyAtMs = null;
    if (applyCooldown && (anyActive || this.hadAnySpawnInSession)) {
      this.cooldownUntilMs = Math.max(
        this.cooldownUntilMs,
        nowMs + this.config.retriggerCooldownMs
      );
    }
    this.hadAnySpawnInSession = false;
  }

  isAnimatingOrVisible(): boolean {
    return this.slots.some((s) => s.phase !== 'hidden');
  }

  step(params: {
    nowMs: number;
    dt?: number;
    blocked: boolean;
    liveKpm?: number;
    reducedMotion?: boolean;
  }): FoxSisterRenderSample[] {
    const { nowMs, blocked, liveKpm, reducedMotion = false } = params;

    if (!this.config.enabled || blocked) {
      if (this.isAnimatingOrVisible() || this.sessionKeystrokes > 0) {
        this.forceRetreatAll(nowMs, false);
      }
      return this.buildSamples(nowMs, reducedMotion);
    }

    if (typeof liveKpm === 'number' && Number.isFinite(liveKpm) && liveKpm > 0) {
      this.liveKpm = liveKpm;
    }

    const stepDeltaMs =
      this.lastStepAtMs !== null ? Math.max(0, Math.min(500, nowMs - this.lastStepAtMs)) : 0;
    this.lastStepAtMs = nowMs;

    const sinceKeyMs =
      this.lastKeyAtMs !== null ? Math.max(0, nowMs - this.lastKeyAtMs) : Infinity;

    // 1. 活跃敲击窗口内（<= 650ms）平滑推进连续时长；微停顿（650ms ~ 3500ms）冻结保持不归零
    if (sinceKeyMs <= 650 && stepDeltaMs > 0) {
      this.continuousTypingMs += stepDeltaMs;
    }

    // 2. 超过停手退场阈值（> 4500ms）：安排按 3 -> 2 -> 1 逆序阶梯缩回墙后，并启动重触发冷却
    if (sinceKeyMs > this.config.idleRetreatGraceMs) {
      const activeReversed = [...this.slots]
        .reverse()
        .filter((s) => s.phase === 'spawning' || s.phase === 'peeking');
      if (activeReversed.length > 0) {
        activeReversed.forEach((slot, revIdx) => {
          if (slot.scheduledRetreatAtMs === null) {
            slot.scheduledRetreatAtMs =
              nowMs + revIdx * this.config.retreatStaggerMs;
          }
        });
        if (this.hadAnySpawnInSession) {
          this.cooldownUntilMs = Math.max(
            this.cooldownUntilMs,
            nowMs + this.config.retriggerCooldownMs
          );
          this.hadAnySpawnInSession = false;
        }
      }
      this.continuousTypingMs = 0;
      this.sessionKeystrokes = 0;
      this.liveKpm = 0;
      this.lastKeyAtMs = null;
    }

    // 3. 推进各槽位阶段转换（spawning -> peeking，scheduledRetreat -> despawning -> hidden）
    for (const slot of this.slots) {
      if (
        slot.scheduledRetreatAtMs !== null &&
        nowMs >= slot.scheduledRetreatAtMs &&
        (slot.phase === 'peeking' || slot.phase === 'spawning')
      ) {
        slot.phase = reducedMotion ? 'hidden' : 'despawning';
        slot.phaseStartMs = nowMs;
        slot.scheduledRetreatAtMs = null;
      }

      const phaseElapsed = Math.max(0, nowMs - slot.phaseStartMs);
      if (
        slot.phase === 'spawning' &&
        phaseElapsed >= this.config.spawnDurationMs
      ) {
        slot.phase = 'peeking';
        slot.phaseStartMs = nowMs;
      } else if (
        slot.phase === 'despawning' &&
        phaseElapsed >= this.config.despawnDurationMs
      ) {
        slot.phase = 'hidden';
        slot.phaseStartMs = nowMs;
      }
    }

    // 4. 在活跃连续敲击期内（sinceKeyMs <= maxPauseGraceMs 且已过冷却），按 1 -> 2 -> 3 逐只判定出场
    const inActiveTypingFlow = sinceKeyMs <= this.config.maxPauseGraceMs;
    const offCooldown = nowMs >= this.cooldownUntilMs;
    const staggerReady =
      nowMs - this.lastSpawnAtMs >= this.config.minStaggerBetweenSpawnsMs;

    if (inActiveTypingFlow && offCooldown && staggerReady) {
      for (const slot of this.slots) {
        if (slot.phase !== 'hidden') continue;

        if (slot.spec.requiresSisterId) {
          const prereq = this.slots.find(
            (s) => s.spec.id === slot.spec.requiresSisterId
          );
          const prereqPresent =
            prereq && (prereq.phase === 'peeking' || prereq.phase === 'spawning');
          if (!prereqPresent) {
            break;
          }
        }

        const meetsDuration =
          this.continuousTypingMs >= slot.spec.minContinuousTypingMs;
        const meetsKeys =
          this.sessionKeystrokes >= slot.spec.minSessionKeystrokes;
        const meetsKpm = this.liveKpm >= slot.spec.minKpm;

        if (meetsDuration && meetsKeys && meetsKpm) {
          slot.phase = reducedMotion ? 'peeking' : 'spawning';
          slot.phaseStartMs = nowMs;
          slot.scheduledRetreatAtMs = null;
          this.lastSpawnAtMs = nowMs;
          this.hadAnySpawnInSession = true;
        }
        // 严格顺序解锁：当前顺位未满足或刚解锁一只后，本帧不再跳级检查下一只
        break;
      }
    }

    return this.buildSamples(nowMs, reducedMotion);
  }

  private buildSamples(
    nowMs: number,
    reducedMotion: boolean
  ): FoxSisterRenderSample[] {
    const lookX = reducedMotion
      ? 0
      : -2.2 + this.readingLinePhase * 4.4;

    return this.slots.map((slot, idx) => {
      if (slot.phase === 'hidden') {
        return {
          id: slot.spec.id,
          order: slot.spec.order,
          phase: 'hidden',
          visible: false,
          x: slot.spec.anchorX,
          slideDownPx: 30,
          scaleX: slot.spec.scale,
          scaleY: slot.spec.scale,
          leanDeg: slot.spec.leanDeg,
          alpha: 0,
          lookProgressX: 0,
          earTwitchAmount: 0,
          blinkClosed: false,
          spawnSparkleProgress: -1,
          palette: slot.spec.palette,
        };
      }

      const elapsed = Math.max(0, nowMs - slot.phaseStartMs);
      let slideDownPx = 0;
      let envScaleX = 1;
      let envScaleY = 1;
      let alpha = 1;
      let spawnSparkleProgress = -1;

      if (slot.phase === 'spawning') {
        const u = clamp01(elapsed / this.config.spawnDurationMs);
        const pop = easeOutBack(u, 1.8);
        slideDownPx = (1 - pop) * 28;
        envScaleX = 0.88 + 0.12 * Math.min(1.12, pop);
        envScaleY = 0.82 + 0.18 * pop;
        alpha = clamp01(u * 2.4);
        spawnSparkleProgress = u;
      } else if (slot.phase === 'despawning') {
        const u = clamp01(elapsed / this.config.despawnDurationMs);
        const k = easeInCubic(u);
        slideDownPx = k * 28;
        envScaleX = 1 - 0.12 * k;
        envScaleY = 1 - 0.16 * k;
        alpha = 1 - k;
      } else if (!reducedMotion) {
        // 趴墙呼吸与高频打字轻快微点头
        const cadence = this.liveKpm >= 60 ? 0.0068 : 0.0034;
        slideDownPx = Math.sin(nowMs * cadence + idx * 1.35) * 1.15;
      }

      const sinceTwitch = nowMs - slot.lastEarTwitchMs;
      const earTwitchAmount =
        !reducedMotion && sinceTwitch >= 0 && sinceTwitch < 220
          ? Math.sin((sinceTwitch / 220) * Math.PI)
          : 0;

      // 错峰自然眨眼（每 ~3.9s 眨眼 130ms）
      const blinkCycle = (nowMs + idx * 1270) % 3900;
      const blinkClosed = !reducedMotion && blinkCycle > 3760;

      return {
        id: slot.spec.id,
        order: slot.spec.order,
        phase: slot.phase,
        visible: alpha > 0.02,
        x: slot.spec.anchorX,
        slideDownPx,
        scaleX: slot.spec.scale * envScaleX,
        scaleY: slot.spec.scale * envScaleY,
        leanDeg: slot.spec.leanDeg,
        alpha,
        lookProgressX: lookX,
        earTwitchAmount,
        blinkClosed,
        spawnSparkleProgress,
        palette: slot.spec.palette,
      };
    });
  }
}

function drawMiniSparkle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string
): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.5);
  ctx.quadraticCurveTo(x + r * 0.28, y - r * 0.28, x + r * 1.5, y);
  ctx.quadraticCurveTo(x + r * 0.28, y + r * 0.28, x, y + r * 1.5);
  ctx.quadraticCurveTo(x - r * 0.28, y + r * 0.28, x - r * 1.5, y);
  ctx.quadraticCurveTo(x - r * 0.28, y - r * 0.28, x, y - r * 1.5);
  ctx.closePath();
  ctx.fill();
}

/**
 * 在星奈两侧墙沿绘制三只二次元 Q 版小狐狸妹妹：
 * 严格裁剪在 `rimY` 之上，呈现从输入框/桌面边缘趴墙冒出、小爪扒沿、眼睛同步看向输入进度的灵动效果。
 */
export function drawFoxSistersLayer(
  ctx: CanvasRenderingContext2D,
  samples: readonly FoxSisterRenderSample[],
  params: {
    perched: boolean;
    rimY?: number;
  }
): void {
  const visible = samples.filter((s) => s.visible);
  if (visible.length === 0) return;

  const rimY = params.rimY ?? (params.perched ? 177.5 : 187.5);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 180, rimY);
  ctx.clip();

  // 先画外侧（order=3），再画内侧（order=1, 2），层次自然叠合
  const ordered = [...visible].sort((a, b) => b.order - a.order);

  for (const s of ordered) {
    ctx.save();
    ctx.globalAlpha *= s.alpha;
    ctx.translate(s.x, rimY + s.slideDownPx);
    ctx.scale(s.scaleX, s.scaleY);

    // 1. 头部与狐耳整体（绕墙沿支点微倾）
    ctx.save();
    ctx.translate(0, -11.5);
    ctx.rotate((s.leanDeg * Math.PI) / 180);

    const earTwitchDeg = s.earTwitchAmount * 9;
    // 左右蓬松双色大狐耳
    for (const side of [-1, 1] as const) {
      ctx.save();
      ctx.translate(side * 8.2, -9.2);
      ctx.rotate(
        ((side * 18 + (side === 1 ? earTwitchDeg : -earTwitchDeg * 0.5)) *
          Math.PI) /
          180
      );
      ctx.fillStyle = s.palette.furPrimary;
      ctx.strokeStyle = '#2B1E28';
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(-4.8, 2.2);
      ctx.quadraticCurveTo(-3.2, -9.2, 0, -12.6);
      ctx.quadraticCurveTo(3.2, -9.2, 4.8, 2.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 耳廓暖白绒毛
      ctx.fillStyle = s.palette.furLight;
      ctx.beginPath();
      ctx.moveTo(-2.6, 1.5);
      ctx.quadraticCurveTo(-1.5, -6.2, 0, -8.8);
      ctx.quadraticCurveTo(1.5, -6.2, 2.6, 1.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 圆润二次元包子脸底
    ctx.fillStyle = '#FFF7ED';
    ctx.strokeStyle = '#2B1E28';
    ctx.lineWidth = 1.18;
    ctx.beginPath();
    ctx.ellipse(0, 0, 12.2, 10.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 侧鬓绒毛与刘海弧线
    ctx.fillStyle = s.palette.hairHex;
    ctx.beginPath();
    ctx.moveTo(-12.0, -1.5);
    ctx.quadraticCurveTo(-11.5, -10.8, 0, -11.2);
    ctx.quadraticCurveTo(11.5, -10.8, 12.0, -1.5);
    ctx.quadraticCurveTo(7.5, -5.8, 3.6, -2.6);
    ctx.quadraticCurveTo(0, -6.4, -3.6, -2.6);
    ctx.quadraticCurveTo(-7.5, -5.8, -12.0, -1.5);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#2B1E28';
    ctx.lineWidth = 1.0;
    ctx.stroke();

    // 专属发饰（四叶草 / 弯月缎带 / 星铃）
    ctx.save();
    ctx.translate(7.8, -8.4);
    if (s.palette.ornamentKind === 'clover') {
      ctx.fillStyle = s.palette.ornamentHex;
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2 + 0.4;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * 1.6, Math.sin(a) * 1.6, 1.45, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (s.palette.ornamentKind === 'crescent') {
      ctx.fillStyle = s.palette.ornamentHex;
      ctx.beginPath();
      ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = s.palette.hairHex;
      ctx.beginPath();
      ctx.arc(1.0, -0.6, 2.0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      drawMiniSparkle(ctx, 0, 0, 2.1, s.palette.ornamentHex);
    }
    ctx.restore();

    // 脸颊粉嫩腮红
    ctx.fillStyle = s.palette.blushRgba;
    ctx.beginPath();
    ctx.ellipse(-6.8, 3.4, 2.6, 1.35, 0, 0, Math.PI * 2);
    ctx.ellipse(6.8, 3.4, 2.6, 1.35, 0, 0, Math.PI * 2);
    ctx.fill();

    // 双高光宝石眼（视线随用户输入进度微移）
    for (const ex of [-4.6, 4.6] as const) {
      if (s.blinkClosed) {
        ctx.strokeStyle = '#2B1E28';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(ex, 1.2, 2.2, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
      } else {
        const px = ex + s.lookProgressX * 0.48;
        ctx.fillStyle = '#1E1B2E';
        ctx.beginPath();
        ctx.ellipse(px, 1.1, 2.05, 2.45, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = s.palette.eyeHex;
        ctx.beginPath();
        ctx.ellipse(px, 1.55, 1.45, 1.55, 0, 0, Math.PI * 2);
        ctx.fill();

        // 动漫大高光点 + 副高光点
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(px - 0.65, 0.25, 0.78, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px + 0.65, 2.15, 0.42, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 小巧 ω 狐狸嘴角（看向下方输入区）
    ctx.strokeStyle = '#7C2D12';
    ctx.lineWidth = 0.95;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-1.8, 4.8);
    ctx.quadraticCurveTo(-0.9, 5.9, 0, 4.9);
    ctx.quadraticCurveTo(0.9, 5.9, 1.8, 4.8);
    ctx.stroke();

    ctx.restore();

    // 2. 扒在输入框/墙沿上的两只雪白小狐爪（锚定在 rimY 边缘）
    for (const px of [-6.4, 6.4] as const) {
      ctx.fillStyle = '#FFFDF9';
      ctx.strokeStyle = '#2B1E28';
      ctx.lineWidth = 1.08;
      ctx.beginPath();
      ctx.ellipse(px, -2.0, 3.6, 2.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // 爪趾浅粉肉垫分隔线
      ctx.strokeStyle = 'rgba(244, 114, 182, 0.65)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(px - 1.1, -2.6);
      ctx.lineTo(px - 1.1, -0.9);
      ctx.moveTo(px + 1.1, -2.6);
      ctx.lineTo(px + 1.1, -0.9);
      ctx.stroke();
    }

    // 3. 初次探头冒出时的星光小礼花点缀
    if (s.spawnSparkleProgress >= 0 && s.spawnSparkleProgress < 0.92) {
      const sp = s.spawnSparkleProgress;
      const spAlpha = Math.sin(sp * Math.PI);
      ctx.save();
      ctx.globalAlpha *= spAlpha;
      drawMiniSparkle(
        ctx,
        s.leanDeg >= 0 ? -11 : 11,
        -22 - sp * 5,
        2.2 * (1 - sp * 0.35),
        s.palette.ornamentHex
      );
      ctx.restore();
    }

    ctx.restore();
  }

  ctx.restore();
}
