/**
 * 三只雪团子幼狐彩蛋系统（星奈的三个妹妹：星小绯 Kohina、星小雪 Koyuki、星小璃 Koruri）
 *
 * 视觉体系严格对齐星奈 Soft-Cel Chibi 画风：
 * - 二头身雪团子幼狐（Mochi Kitsune Pup）物种形态，与人形狐娘星奈拉开清晰物种剪影层级
 * - 共用星奈 `cg_baker` 超采样管线烘焙 `@2x` 高精立绘贴图 `/sprites/fox_sisters_atlas.webp`
 * - 严格收敛于星奈「暖奶白 #FFFDF9 + 学院藏蓝 #2E385A + 鎏金 #F6C658 + 低饱和粉彩」色域
 * - 仅在键盘连续敲击场景逐只趴墙探头出现，山竹小肉爪搭沿陪伴星奈一起看向用户输入进度
 */
import type { DecodedAtlasSurface } from '../companion/animation';

export type FoxSisterId = 'kohina' | 'koyuki' | 'koruri';

export type FoxSisterPhase = 'hidden' | 'spawning' | 'peeking' | 'despawning';

export const FOX_SISTERS_ATLAS_URL = '/sprites/fox_sisters_atlas.webp';
export const FOX_ATLAS_CELL_W = 56;
export const FOX_ATLAS_CELL_H = 52;
export const FOX_ATLAS_RIM_Y = 46;
export const FOX_ATLAS_CX = 28;
export const FOX_ATLAS_SRC_W = 112;
export const FOX_ATLAS_SRC_H = 104;

export interface FoxSisterPalette {
  furPrimary: string;
  furLight: string;
  hairHex: string;
  eyeHex: string;
  blushRgba: string;
  ornamentKind: 'star_bell' | 'navy_ribbon' | 'crescent' | 'clover';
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
  /** 在 180px 桌宠舞台中的趴墙水平锚点 X（逻辑像素，严格保证 0..180 视口内零裁切） */
  anchorX: number;
  /** 头部微倾角（朝向星奈与用户输入框，度） */
  leanDeg: number;
  /** 体型缩放比例（幼狐妹妹占星奈头部约 42%~48%，娇小讨喜不抢主视觉） */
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
      anchorX: 148.5,
      leanDeg: -4.5,
      scale: 0.88,
      palette: {
        furPrimary: '#F8B682',
        furLight: '#FFFDF9',
        hairHex: '#FFDAB2',
        eyeHex: '#60C6F2',
        blushRgba: 'rgba(254, 108, 134, 0.48)',
        ornamentKind: 'star_bell',
        ornamentHex: '#F6C658',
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
      anchorX: 46.5,
      leanDeg: 4.0,
      scale: 0.86,
      palette: {
        furPrimary: '#FAC4D4',
        furLight: '#FFFDF9',
        hairHex: '#FFE8EE',
        eyeHex: '#A88EEE',
        blushRgba: 'rgba(254, 108, 134, 0.48)',
        ornamentKind: 'navy_ribbon',
        ornamentHex: '#2E385A',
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
      anchorX: 21.5,
      leanDeg: 5.5,
      scale: 0.80,
      palette: {
        furPrimary: '#BCDAFC',
        furLight: '#FFFDF9',
        hairHex: '#E4F2FF',
        eyeHex: '#56D0D4',
        blushRgba: 'rgba(254, 108, 134, 0.46)',
        ornamentKind: 'crescent',
        ornamentHex: '#F6C658',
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
  /** 视线跟随输入进度的水平偏移（-2.2 .. +2.2 px） */
  lookProgressX: number;
  earTwitchAmount: number;
  blinkClosed: boolean;
  /** 高频心流打字（>= 65 KPM）或初次惊喜探头高潮帧展示星奈同款弯月笑眼 `^ ^` */
  happyCheer: boolean;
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

function easeOutBack(t: number, s = 1.72): number {
  const u = clamp01(t) - 1;
  return 1 + u * u * ((s + 1) * u + s);
}

function easeInCubic(t: number): number {
  const u = clamp01(t);
  return u * u * u;
}

/**
 * 映射 `fox_sisters_atlas.webp` 行索引（0=kohina, 1=koyuki, 2=koruri）
 */
export function resolveFoxAtlasRow(id: FoxSisterId): 0 | 1 | 2 {
  if (id === 'kohina') return 0;
  if (id === 'koyuki') return 1;
  return 2;
}

/**
 * 映射 `fox_sisters_atlas.webp` 列帧索引：
 *   0: normal_center | 1: normal_left | 2: normal_right | 3: happy_arc | 4: blink_closed
 */
export function resolveFoxAtlasFrameCol(
  sample: Pick<FoxSisterRenderSample, 'blinkClosed' | 'happyCheer' | 'lookProgressX'>
): 0 | 1 | 2 | 3 | 4 {
  if (sample.blinkClosed) return 4;
  if (sample.happyCheer) return 3;
  if (sample.lookProgressX < -0.62) return 1;
  if (sample.lookProgressX > 0.62) return 2;
  return 0;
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

    this.readingLinePhase = (this.readingLinePhase + 0.085) % 1;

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

    if (sinceKeyMs <= 650 && stepDeltaMs > 0) {
      this.continuousTypingMs += stepDeltaMs;
    }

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
    const sinceKeyMs =
      this.lastKeyAtMs !== null ? Math.max(0, nowMs - this.lastKeyAtMs) : Infinity;

    return this.slots.map((slot, idx) => {
      if (slot.phase === 'hidden') {
        return {
          id: slot.spec.id,
          order: slot.spec.order,
          phase: 'hidden',
          visible: false,
          x: slot.spec.anchorX,
          slideDownPx: 32,
          scaleX: slot.spec.scale,
          scaleY: slot.spec.scale,
          leanDeg: slot.spec.leanDeg,
          alpha: 0,
          lookProgressX: 0,
          earTwitchAmount: 0,
          blinkClosed: false,
          happyCheer: false,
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
      let happyCheer = false;

      if (slot.phase === 'spawning') {
        const u = clamp01(elapsed / this.config.spawnDurationMs);
        const pop = easeOutBack(u, 1.72);
        slideDownPx = (1 - pop) * 30;
        envScaleX = 0.90 + 0.10 * Math.min(1.1, pop);
        envScaleY = 0.84 + 0.16 * pop;
        alpha = clamp01(u * 2.5);
        spawnSparkleProgress = u;
        happyCheer = u >= 0.36 && u <= 0.86;
      } else if (slot.phase === 'despawning') {
        const u = clamp01(elapsed / this.config.despawnDurationMs);
        const k = easeInCubic(u);
        slideDownPx = k * 30;
        envScaleX = 1 - 0.10 * k;
        envScaleY = 1 - 0.14 * k;
        alpha = 1 - k;
      } else if (!reducedMotion) {
        const cadence = this.liveKpm >= 65 ? 0.0064 : 0.0032;
        slideDownPx = Math.sin(nowMs * cadence + idx * 1.35) * 0.95;
        // 高频连击心流阶段周期性绽放星奈同款弯月笑眼 ^ ^
        if (
          this.liveKpm >= 68 &&
          sinceKeyMs <= 900 &&
          (nowMs + idx * 1700) % 5200 > 3600
        ) {
          happyCheer = true;
        }
      }

      const sinceTwitch = nowMs - slot.lastEarTwitchMs;
      const earTwitchAmount =
        !reducedMotion && sinceTwitch >= 0 && sinceTwitch < 210
          ? Math.sin((sinceTwitch / 210) * Math.PI)
          : 0;

      const blinkCycle = (nowMs + idx * 1310) % 4100;
      const blinkClosed = !reducedMotion && !happyCheer && blinkCycle > 3960;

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
        happyCheer,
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
  ctx.moveTo(x, y - r * 1.55);
  ctx.quadraticCurveTo(x + r * 0.28, y - r * 0.28, x + r * 1.55, y);
  ctx.quadraticCurveTo(x + r * 0.28, y + r * 0.28, x, y + r * 1.55);
  ctx.quadraticCurveTo(x - r * 0.28, y + r * 0.28, x - r * 1.55, y);
  ctx.quadraticCurveTo(x - r * 0.28, y - r * 0.28, x, y - r * 1.55);
  ctx.closePath();
  ctx.fill();
}

/**
 * 贴图尚未完成异步解码或无头单测环境时的同画风雪团子幼狐矢量兜底绘制
 */
function drawSoftCelMochiFoxFallback(
  ctx: CanvasRenderingContext2D,
  s: FoxSisterRenderSample
): void {
  const tiltDeg =
    s.leanDeg + s.earTwitchAmount * (s.leanDeg >= 0 ? 2.8 : -2.8);
  ctx.save();
  ctx.translate(0, -2);
  ctx.rotate((tiltDeg * Math.PI) / 180);
  ctx.translate(0, 2);

  // 圆润双耳 + 糯米团子头底层外轮廓 (#3A2E44)
  ctx.strokeStyle = '#3A2E44';
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  for (const dir of [-1, 1] as const) {
    ctx.fillStyle = s.palette.furPrimary;
    ctx.beginPath();
    ctx.moveTo(dir * 12.6, -16.2);
    ctx.quadraticCurveTo(dir * 16.5, -28.0, dir * 14.8, -37.8);
    ctx.quadraticCurveTo(dir * 9.2, -33.5, dir * 3.0, -23.2);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();

    ctx.fillStyle = '#FEAEBE';
    ctx.beginPath();
    ctx.moveTo(dir * 10.6, -18.2);
    ctx.quadraticCurveTo(dir * 13.8, -27.2, dir * 13.0, -34.6);
    ctx.quadraticCurveTo(dir * 8.6, -30.5, dir * 5.2, -22.6);
    ctx.closePath();
    ctx.fill();
  }

  // 暖奶白糯米团子脸 (#FFFDF9) + 上半脸粉彩幼狐面罩
  ctx.fillStyle = '#FFFDF9';
  ctx.beginPath();
  ctx.ellipse(0, -11.5, 14.6, 11.6, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fill();

  ctx.save();
  ctx.clip();
  ctx.fillStyle = s.palette.furPrimary;
  ctx.beginPath();
  ctx.moveTo(-16, -26);
  ctx.lineTo(16, -26);
  ctx.lineTo(16, -11.6);
  ctx.quadraticCurveTo(8.5, -17.4, 0, -14.5);
  ctx.quadraticCurveTo(-8.5, -17.4, -16, -11.6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 腮红与星眸
  ctx.fillStyle = s.palette.blushRgba;
  ctx.beginPath();
  ctx.ellipse(-9.6, -7.6, 3.6, 2.0, 0, 0, Math.PI * 2);
  ctx.ellipse(9.6, -7.6, 3.6, 2.0, 0, 0, Math.PI * 2);
  ctx.fill();

  for (const ex of [-5.7, 5.7] as const) {
    if (s.blinkClosed || s.happyCheer) {
      ctx.strokeStyle = '#2A1E34';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(
        ex,
        -10.8,
        2.8,
        s.happyCheer ? 1.15 * Math.PI : 0.15 * Math.PI,
        s.happyCheer ? 1.85 * Math.PI : 0.85 * Math.PI
      );
      ctx.stroke();
    } else {
      const ix = ex + s.lookProgressX * 0.45;
      ctx.fillStyle = '#221936';
      ctx.beginPath();
      ctx.ellipse(ix, -11.0, 3.2, 3.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = s.palette.eyeHex;
      ctx.beginPath();
      ctx.ellipse(ix, -10.2, 2.4, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(ix - 1.1, -12.3, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 玫瑰豆鼻 + ω 幼狐嘴
  ctx.fillStyle = '#844A56';
  ctx.beginPath();
  ctx.ellipse(0, -8.7, 0.9, 0.62, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#764850';
  ctx.lineWidth = 0.95;
  ctx.beginPath();
  ctx.moveTo(-1.9, -7.1);
  ctx.quadraticCurveTo(-0.95, -5.8, 0, -7.0);
  ctx.quadraticCurveTo(0.95, -5.8, 1.9, -7.1);
  ctx.stroke();

  // 双山竹小肉爪
  for (const px of [-8.3, 8.3] as const) {
    ctx.fillStyle = '#FFFDF9';
    ctx.strokeStyle = '#5E4856';
    ctx.lineWidth = 1.02;
    ctx.beginPath();
    ctx.ellipse(px, -2.1, 3.8, 2.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * 在星奈两侧墙沿绘制三只超采样「雪团子幼狐妹妹」：
 * 优先使用与星奈同源 CoreGraphics 烘焙的 `/sprites/fox_sisters_atlas.webp` 高精贴图，
 * 严格裁剪在 `rimY` 之上，呈现山竹爪扒沿、宝石星眸伴读输入进度的统一视觉品质。
 */
export function drawFoxSistersLayer(
  ctx: CanvasRenderingContext2D,
  samples: readonly FoxSisterRenderSample[],
  params: {
    perched: boolean;
    rimY?: number;
    atlas?: DecodedAtlasSurface;
  }
): void {
  const visible = samples.filter((s) => s.visible);
  if (visible.length === 0) return;

  const rimY = params.rimY ?? (params.perched ? 177.5 : 187.5);
  const atlas = params.atlas;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 180, rimY);
  ctx.clip();

  // 先画外侧（order=3），再画内侧（order=2, 1），层次自然叠合
  const ordered = [...visible].sort((a, b) => b.order - a.order);

  for (const s of ordered) {
    ctx.save();
    ctx.globalAlpha *= s.alpha;
    ctx.translate(s.x, rimY + s.slideDownPx);
    ctx.scale(s.scaleX, s.scaleY);

    if (atlas) {
      const row = resolveFoxAtlasRow(s.id);
      const col = resolveFoxAtlasFrameCol(s);
      const tiltDeg =
        s.leanDeg + s.earTwitchAmount * (s.leanDeg >= 0 ? 2.6 : -2.6);

      ctx.save();
      ctx.translate(0, -2.0);
      ctx.rotate((tiltDeg * Math.PI) / 180);
      ctx.translate(0, 2.0);
      ctx.drawImage(
        atlas,
        col * FOX_ATLAS_SRC_W,
        row * FOX_ATLAS_SRC_H,
        FOX_ATLAS_SRC_W,
        FOX_ATLAS_SRC_H,
        -FOX_ATLAS_CX,
        -FOX_ATLAS_RIM_Y,
        FOX_ATLAS_CELL_W,
        FOX_ATLAS_CELL_H
      );
      ctx.restore();
    } else {
      drawSoftCelMochiFoxFallback(ctx, s);
    }

    // 初次探头冒出时的星光小礼花点缀（统一采用星芒柔金 #FFF2AC）
    if (s.spawnSparkleProgress >= 0 && s.spawnSparkleProgress < 0.92) {
      const sp = s.spawnSparkleProgress;
      const spAlpha = Math.sin(sp * Math.PI);
      ctx.save();
      ctx.globalAlpha *= spAlpha;
      drawMiniSparkle(
        ctx,
        s.leanDeg >= 0 ? -12 : 12,
        -32 - sp * 5,
        2.1 * (1 - sp * 0.35),
        '#FFF2AC'
      );
      ctx.restore();
    }

    ctx.restore();
  }

  ctx.restore();
}
