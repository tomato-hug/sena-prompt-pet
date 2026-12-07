/**
 * 三只雪团子幼狐彩蛋系统（星奈的三个妹妹：星小绯 Kohina、星小雪 Koyuki、星小璃 Koruri）
 *
 * 视觉与行为体系严格对齐星奈 Soft-Cel Chibi 画风：
 * - 二头身雪团子幼狐（Mochi Kitsune Pup）物种形态，与人形狐娘星奈拉开清晰物种剪影层级
 * - 共用星奈 `cg_baker` 超采样管线烘焙 `@2x` 高精立绘贴图 `/sprites/fox_sisters_atlas.webp`
 * - 三姐妹拥有各自独立的【三段式先扒爪探头入场】、【告别小动作退场】与【专属调皮小动作】：
 *   1. 星小绯 Kohina（暖橘金铃 · 元气贪玩大妹）：蹦跳冲高入场 / 挥爪拜拜退场 / 拍桌打节拍 `paw_drum` & 扑抓浮游星点 `chase_spark`
 *   2. 星小雪 Koyuki（樱粉藏蓝结 · 傲娇好奇二妹）：斜向滑步探头入场 / 颔首行礼退场 / 歪头凑近偷瞄 `nudge_sister` & 拨弄蝴蝶结臭美 `groom_ribbon`
 *   3. 星小璃 Koruri（冰蓝新月饰 · 迷糊贪睡幺妹）：蹬两次爬沿入场 / 打哈欠挂爪退场 / 钓鱼打盹惊醒 `doze_nod_jerk` & 吹冰蓝小星泡 `blow_star_bubble`
 */
import type { DecodedAtlasSurface } from '../companion/animation.ts';

export type FoxSisterId = 'kohina' | 'koyuki' | 'koruri';

export type FoxSisterPhase = 'hidden' | 'spawning' | 'peeking' | 'despawning';

export type FoxPlayfulAnticKind =
  | 'none'
  | 'paw_drum'
  | 'chase_spark'
  | 'nudge_sister'
  | 'groom_ribbon'
  | 'doze_nod_jerk'
  | 'blow_star_bubble';

export type FoxAudioEventKind = 'fox_peek' | 'fox_retreat' | 'fox_antic';

export const FOX_SISTERS_ATLAS_URL = '/sprites/fox_sisters_atlas.webp';
export const FOX_ATLAS_CELL_W = 56;
export const FOX_ATLAS_CELL_H = 52;
export const FOX_ATLAS_RIM_Y = 46;
export const FOX_ATLAS_CX = 28;
export const FOX_ATLAS_SRC_W = 112;
export const FOX_ATLAS_SRC_H = 104;

export const SISTER_SIGNATURE_ANTICS: Record<
  FoxSisterId,
  readonly [FoxPlayfulAnticKind, FoxPlayfulAnticKind]
> = {
  kohina: ['paw_drum', 'chase_spark'],
  koyuki: ['nudge_sister', 'groom_ribbon'],
  koruri: ['doze_nod_jerk', 'blow_star_bubble'],
};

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
  /** 三段式探头入场动画时长（毫秒） */
  spawnDurationMs: number;
  /** 告别小戏份 + 缩回退场动画时长（毫秒） */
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
  spawnDurationMs: 660,
  despawnDurationMs: 560,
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

const ANTIC_DURATION_MS: Record<FoxPlayfulAnticKind, number> = {
  none: 0,
  paw_drum: 1650,
  chase_spark: 1550,
  nudge_sister: 1750,
  groom_ribbon: 1600,
  doze_nod_jerk: 2100,
  blow_star_bubble: 1850,
};

interface SisterInternalSlot {
  spec: FoxSisterRuleSpec;
  phase: FoxSisterPhase;
  phaseStartMs: number;
  scheduledRetreatAtMs: number | null;
  lastEarTwitchMs: number;
  anticKind: FoxPlayfulAnticKind;
  anticStartMs: number;
  nextAnticAtMs: number;
  anticCycleCount: number;
}

export interface FoxSisterRenderSample {
  id: FoxSisterId;
  order: 1 | 2 | 3;
  phase: FoxSisterPhase;
  visible: boolean;
  /** 最终渲染水平坐标（anchorX + 性格入场/调皮偏移，严格裁剪在安全视口内） */
  x: number;
  /** 相对于墙沿 clipY 的垂直探出位移（0 = 完全趴稳在墙沿，正值 = 向下缩回墙后，负值 = 蹦跳高出墙沿） */
  slideDownPx: number;
  scaleX: number;
  scaleY: number;
  leanDeg: number;
  alpha: number;
  /** 视线跟随输入进度的水平偏移（-2.2 .. +2.2 px） */
  lookProgressX: number;
  earTwitchAmount: number;
  blinkClosed: boolean;
  /** 高频心流打字（>= 65 KPM）、初次惊喜探头或调皮得逞时展示弯月笑眼 `^ ^` */
  happyCheer: boolean;
  spawnSparkleProgress: number;
  /** 0..1 先扒爪入场 / 最后松爪退场时搭在墙沿上的山竹小肉爪可见度 */
  rimPawGripAlpha: number;
  /** 左/右小肉爪相对墙沿的抬起拍打高度（px，用于拍桌打节拍、扑星点、揉蝴蝶结） */
  pawLeftLiftPx: number;
  pawRightLiftPx: number;
  /** 挥爪拜拜摆角（度，用于小绯退场挥爪等） */
  pawWaveDeg: number;
  /** 身后蓬松雪团小狐尾摇摆角度（度） */
  tailWagDeg: number;
  /** 当前正在表演的专属调皮动作 */
  anticKind: FoxPlayfulAnticKind;
  /** 0..1 专属调皮动作归一化进度 */
  anticProgress: number;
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

function clampViewportX(x: number, scale: number): number {
  const halfSpan = (FOX_ATLAS_CELL_W * 0.5 - 7) * scale;
  return Math.max(2 + halfSpan, Math.min(178 - halfSpan, x));
}

function easeOutBack(t: number, s = 1.72): number {
  const u = clamp01(t) - 1;
  return 1 + u * u * ((s + 1) * u + s);
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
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
  private pendingAudioEvents: FoxAudioEventKind[] = [];
  private lastAnticAudioAtMs = -1e9;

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
        anticKind: 'none',
        anticStartMs: 0,
        nextAnticAtMs: 0,
        anticCycleCount: 0,
      }));
  }

  updateConfig(config: FoxSistersConfig): void {
    this.config = config;
  }

  /**
   * 取出本帧新触发的幼狐轻音效事件（探头星铃 / 退场轻响 / 调皮微铃），消费后即清空防重放
   */
  consumeAudioEvents(): FoxAudioEventKind[] {
    if (this.pendingAudioEvents.length === 0) return [];
    const copy = [...this.pendingAudioEvents];
    this.pendingAudioEvents.length = 0;
    return copy;
  }

  /**
   * 供测试或交互手动触发指定妹妹的一项专属调皮动作
   */
  triggerPlayfulAntic(
    sisterId: FoxSisterId,
    nowMs: number,
    preferredKind?: FoxPlayfulAnticKind
  ): boolean {
    const slot = this.slots.find((s) => s.spec.id === sisterId);
    if (!slot || slot.phase !== 'peeking') return false;
    const pool = SISTER_SIGNATURE_ANTICS[sisterId];
    const chosen =
      preferredKind && preferredKind !== 'none'
        ? preferredKind
        : pool[slot.anticCycleCount % pool.length];
    slot.anticKind = chosen;
    slot.anticStartMs = nowMs;
    slot.anticCycleCount += 1;
    slot.nextAnticAtMs = nowMs + ANTIC_DURATION_MS[chosen] + 3800 + slot.spec.order * 1100;
    if (nowMs - this.lastAnticAudioAtMs >= 2400) {
      this.pendingAudioEvents.push('fox_antic');
      this.lastAnticAudioAtMs = nowMs;
    }
    return true;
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
        // 若小璃正在钓鱼打盹，新按键敲响时立刻激灵惊醒！
        if (slot.spec.id === 'koruri' && slot.anticKind === 'doze_nod_jerk') {
          const dur = ANTIC_DURATION_MS.doze_nod_jerk;
          const elapsed = nowMs - slot.anticStartMs;
          if (elapsed < dur * 0.72) {
            slot.anticStartMs = nowMs - dur * 0.74;
            slot.lastEarTwitchMs = nowMs;
          }
        }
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
        slot.anticKind = 'none';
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
        let scheduledAnyNew = false;
        activeReversed.forEach((slot, revIdx) => {
          if (slot.scheduledRetreatAtMs === null) {
            slot.scheduledRetreatAtMs =
              nowMs + revIdx * this.config.retreatStaggerMs;
            scheduledAnyNew = true;
          }
        });
        if (scheduledAnyNew) {
          this.pendingAudioEvents.push('fox_retreat');
        }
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
        slot.anticKind = 'none';
      }

      const phaseElapsed = Math.max(0, nowMs - slot.phaseStartMs);
      if (
        slot.phase === 'spawning' &&
        phaseElapsed >= this.config.spawnDurationMs
      ) {
        slot.phase = 'peeking';
        slot.phaseStartMs = nowMs;
        slot.nextAnticAtMs = nowMs + 2200 + slot.spec.order * 950;
      } else if (
        slot.phase === 'despawning' &&
        phaseElapsed >= this.config.despawnDurationMs
      ) {
        slot.phase = 'hidden';
        slot.phaseStartMs = nowMs;
        slot.anticKind = 'none';
      }

      // 推进或调度每只妹妹各自的调皮行为
      if (slot.phase === 'peeking' && !reducedMotion) {
        if (slot.anticKind !== 'none') {
          const anticDur = ANTIC_DURATION_MS[slot.anticKind];
          if (nowMs - slot.anticStartMs >= anticDur) {
            slot.anticKind = 'none';
            slot.nextAnticAtMs =
              nowMs + 4200 + ((slot.anticCycleCount * 1370 + slot.spec.order * 910) % 2800);
          }
        } else if (slot.scheduledRetreatAtMs === null && nowMs >= slot.nextAnticAtMs) {
          const chosen = this.pickOrganicAntic(slot.spec.id, sinceKeyMs, slot.anticCycleCount);
          this.triggerPlayfulAntic(slot.spec.id, nowMs, chosen);
        }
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
          slot.anticKind = 'none';
          slot.nextAnticAtMs = nowMs + this.config.spawnDurationMs + 2200 + slot.spec.order * 850;
          this.lastSpawnAtMs = nowMs;
          this.hadAnySpawnInSession = true;
          this.pendingAudioEvents.push('fox_peek');
        }
        break;
      }
    }

    return this.buildSamples(nowMs, reducedMotion);
  }

  private pickOrganicAntic(
    id: FoxSisterId,
    sinceKeyMs: number,
    cycleCount: number
  ): FoxPlayfulAnticKind {
    if (id === 'kohina') {
      // 高频敲击时偏爱跟着拍沿打节拍，微停顿或交替轮换时扑抓浮游星点
      if (this.liveKpm >= 52 && sinceKeyMs <= 800 && cycleCount % 2 === 0) {
        return 'paw_drum';
      }
      return cycleCount % 2 === 0 ? 'chase_spark' : 'paw_drum';
    }
    if (id === 'koyuki') {
      // 交替歪头凑近偷瞄姐姐 vs 抬爪拨弄藏蓝蝴蝶结
      return cycleCount % 2 === 0 ? 'nudge_sister' : 'groom_ribbon';
    }
    // koruri：停手思考空隙偏爱钓鱼打盹惊醒，连续打字时吹小星泡自娱自乐
    if (sinceKeyMs >= 900) {
      return 'doze_nod_jerk';
    }
    return cycleCount % 2 === 0 ? 'blow_star_bubble' : 'doze_nod_jerk';
  }

  private buildSamples(
    nowMs: number,
    reducedMotion: boolean
  ): FoxSisterRenderSample[] {
    const baseLookX = reducedMotion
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
          slideDownPx: 34,
          scaleX: slot.spec.scale,
          scaleY: slot.spec.scale,
          leanDeg: slot.spec.leanDeg,
          alpha: 0,
          lookProgressX: 0,
          earTwitchAmount: 0,
          blinkClosed: false,
          happyCheer: false,
          spawnSparkleProgress: -1,
          rimPawGripAlpha: 0,
          pawLeftLiftPx: 0,
          pawRightLiftPx: 0,
          pawWaveDeg: 0,
          tailWagDeg: 0,
          anticKind: 'none',
          anticProgress: 0,
          palette: slot.spec.palette,
        };
      }

      const elapsed = Math.max(0, nowMs - slot.phaseStartMs);
      const id = slot.spec.id;
      let offsetX = 0;
      let slideDownPx = 0;
      let envScaleX = 1;
      let envScaleY = 1;
      let leanOffsetDeg = 0;
      let alpha = 1;
      let lookX = baseLookX;
      let spawnSparkleProgress = -1;
      let happyCheer = false;
      let forceBlink = false;
      let rimPawGripAlpha = 0;
      let pawLeftLiftPx = 0;
      let pawRightLiftPx = 0;
      let pawWaveDeg = 0;
      let tailWagDeg = reducedMotion ? 0 : Math.sin(nowMs * 0.0052 + idx * 1.9) * 11;
      let anticKind: FoxPlayfulAnticKind = 'none';
      let anticProgress = 0;

      if (slot.phase === 'spawning') {
        const u = clamp01(elapsed / this.config.spawnDurationMs);
        spawnSparkleProgress = u;
        // 第一幕（0..0.28）：山竹小肉爪先一左一右扒上墙沿试探！
        rimPawGripAlpha = u < 0.14 ? clamp01(u / 0.14) : u > 0.75 ? 1 - (u - 0.75) / 0.25 : 1;
        if (u < 0.24) {
          const p = u / 0.24;
          slideDownPx = 28 - 5 * easeOutCubic(p);
          alpha = clamp01(p * 1.8);
          pawLeftLiftPx = Math.sin(p * Math.PI) * 2.6;
          pawRightLiftPx = p > 0.35 ? Math.sin(((p - 0.35) / 0.65) * Math.PI) * 2.6 : 0;
        } else {
          const v = (u - 0.24) / 0.76;
          alpha = 1;
          if (id === 'kohina') {
            // 星小绯：元气蹦跳冲高探头（窜高 -4.6px + 欢快摇尾 + 弯月笑眼）
            const hop = easeOutBack(v, 2.15);
            slideDownPx = (1 - hop) * 23;
            envScaleX = 0.90 + 0.10 * Math.min(1.14, hop);
            envScaleY = 0.84 + 0.16 * hop;
            leanOffsetDeg = Math.sin(v * Math.PI * 2) * 5.2 * (1 - v);
            tailWagDeg = Math.sin(v * Math.PI * 5) * 22;
            happyCheer = v >= 0.22 && v <= 0.86;
          } else if (id === 'koyuki') {
            // 星小雪：从外侧斜向滑步悄悄探半张脸，再优雅挪正扶好蝴蝶结
            const pop = easeOutBack(v, 1.55);
            slideDownPx = (1 - pop) * 22;
            offsetX = -6.2 * (1 - easeOutCubic(v));
            leanOffsetDeg = -7.5 * (1 - easeOutCubic(v));
            lookX = v < 0.65 ? 1.8 : baseLookX;
            pawRightLiftPx = v > 0.55 ? Math.sin(((v - 0.55) / 0.45) * Math.PI) * 3.4 : 0;
            tailWagDeg = Math.sin(v * Math.PI * 3.5) * 15;
          } else {
            // 星小璃：迷糊蹬两次才爬上墙沿（先爬一半微滑落闭眼使劲，再“嘿咻”爬稳）
            if (v < 0.46) {
              const c1 = v / 0.46;
              slideDownPx = 23 - 13 * Math.sin(c1 * Math.PI * 0.82);
              forceBlink = c1 > 0.52;
              leanOffsetDeg = Math.sin(c1 * Math.PI * 3) * 4.5;
              pawLeftLiftPx = 2.0 * Math.sin(c1 * Math.PI * 2);
            } else {
              const c2 = (v - 0.46) / 0.54;
              const climb = easeOutBack(c2, 1.48);
              slideDownPx = (1 - climb) * 13;
              happyCheer = c2 > 0.55 && c2 < 0.92;
              tailWagDeg = Math.sin(c2 * Math.PI * 4) * 16;
            }
          }
        }
      } else if (slot.phase === 'despawning') {
        const u = clamp01(elapsed / this.config.despawnDurationMs);
        // 退场第一幕（0..0.44）各自表演告别动作，第二幕（0.44..1.0）先缩头、小爪子最后松开
        if (id === 'kohina') {
          // 星小绯：抬起右爪挥挥手拜拜 ^ ^ 再轻快缩回
          if (u < 0.46) {
            const w = u / 0.46;
            happyCheer = true;
            pawRightLiftPx = 6.2 * Math.sin(Math.min(1, w * 1.4) * Math.PI * 0.5);
            pawWaveDeg = Math.sin(w * Math.PI * 3.2) * 24;
            leanOffsetDeg = Math.sin(w * Math.PI * 2) * 4.2;
            slideDownPx = 2.0 * w;
          } else {
            const d = (u - 0.46) / 0.54;
            const k = easeInCubic(d);
            slideDownPx = 2.0 + k * 30;
            rimPawGripAlpha = 1 - Math.pow(d, 1.8);
            alpha = 1 - k;
          }
        } else if (id === 'koyuki') {
          // 星小雪：端庄低头颔首行礼，再向侧边优雅滑落
          if (u < 0.40) {
            const b = u / 0.40;
            const bow = Math.sin(b * Math.PI);
            forceBlink = true;
            slideDownPx = 3.2 * bow;
            envScaleY = 1 - 0.06 * bow;
            leanOffsetDeg = 4.8 * bow;
          } else {
            const d = (u - 0.40) / 0.60;
            const k = easeInCubic(d);
            slideDownPx = k * 31;
            offsetX = -3.8 * d;
            rimPawGripAlpha = 1 - Math.pow(d, 1.7);
            alpha = 1 - k;
          }
        } else {
          // 星小璃：困困打哈欠耷拉脑袋慢滑下去，小肉爪最后还挂在墙沿一下才松开
          if (u < 0.48) {
            const yw = u / 0.48;
            forceBlink = true;
            leanOffsetDeg = 6.5 * easeOutCubic(yw);
            slideDownPx = 7.5 * easeInCubic(yw);
            rimPawGripAlpha = 1;
          } else {
            const d = (u - 0.48) / 0.52;
            const k = easeInCubic(d);
            forceBlink = true;
            slideDownPx = 7.5 + k * 25.5;
            // 小肉爪比脑袋晚松开半拍
            rimPawGripAlpha = d < 0.62 ? 1 : 1 - (d - 0.62) / 0.38;
            alpha = d < 0.72 ? 1 - 0.35 * d : (1 - d) / 0.28 * 0.75;
          }
        }
      } else if (!reducedMotion) {
        const cadence = this.liveKpm >= 65 ? 0.0064 : 0.0032;
        slideDownPx = Math.sin(nowMs * cadence + idx * 1.35) * 0.95;

        if (
          this.liveKpm >= 68 &&
          sinceKeyMs <= 900 &&
          (nowMs + idx * 1700) % 5200 > 3600
        ) {
          happyCheer = true;
        }

        // 叠加三姐妹各自专属的调皮行为动画
        if (slot.anticKind !== 'none') {
          const dur = ANTIC_DURATION_MS[slot.anticKind];
          const p = clamp01((nowMs - slot.anticStartMs) / Math.max(1, dur));
          anticKind = slot.anticKind;
          anticProgress = p;

          switch (slot.anticKind) {
            case 'paw_drum': {
              // 星小绯：左右小肉爪交替拍沿打拍子 + 脑袋随节拍摇摆 + 音符飘起
              const beat = p * Math.PI * 8;
              const env = Math.sin(p * Math.PI);
              pawLeftLiftPx = Math.max(0, Math.sin(beat)) * 4.4 * env;
              pawRightLiftPx = Math.max(0, -Math.sin(beat)) * 4.4 * env;
              leanOffsetDeg = Math.sin(beat * 0.5) * 5.2 * env;
              slideDownPx -= Math.abs(Math.sin(beat)) * 1.6 * env;
              tailWagDeg = Math.sin(beat) * 20 * env;
              happyCheer = p > 0.18 && p < 0.85;
              break;
            }
            case 'chase_spark': {
              // 星小绯：盯住上方浮游星点 -> 蹿高伸爪扑抓 -> 抓到眯眼傻笑
              if (p < 0.38) {
                const aim = p / 0.38;
                lookX = Math.sin(aim * Math.PI * 1.5) * 1.8;
                slideDownPx += 1.8 * aim; // 微蹲蓄力
                leanOffsetDeg = -5.5 * aim;
              } else if (p < 0.74) {
                const jump = (p - 0.38) / 0.36;
                const arc = Math.sin(jump * Math.PI);
                slideDownPx -= 4.2 * arc;
                pawLeftLiftPx = 6.5 * arc;
                leanOffsetDeg = -5.5 + 11 * jump;
                tailWagDeg = Math.sin(jump * Math.PI * 4) * 24;
              } else {
                const land = (p - 0.74) / 0.26;
                happyCheer = true;
                slideDownPx += Math.sin(land * Math.PI) * 1.2;
              }
              break;
            }
            case 'nudge_sister': {
              // 星小雪：悄悄往星奈方向横移凑近偷瞄 -> 眨眨眼 -> 若无其事挪回
              const scoot = Math.sin(p * Math.PI);
              offsetX = 4.8 * scoot;
              leanOffsetDeg = 6.8 * scoot;
              lookX = 2.0 * scoot + baseLookX * (1 - scoot);
              if (p > 0.48 && p < 0.64) {
                forceBlink = true;
              } else if (p >= 0.64 && p < 0.88) {
                happyCheer = true;
              }
              tailWagDeg = Math.sin(p * Math.PI * 5) * 16;
              break;
            }
            case 'groom_ribbon': {
              // 星小雪：抬起小爪揉揉粉鼻头与耳边蝴蝶结，尾巴得意翘起飘出小心心
              const rub = Math.sin(p * Math.PI);
              pawRightLiftPx = 5.6 * rub;
              pawWaveDeg = Math.sin(p * Math.PI * 6) * 14 * rub;
              leanOffsetDeg = -4.2 * rub;
              happyCheer = p > 0.25 && p < 0.85;
              tailWagDeg = Math.sin(p * Math.PI * 6) * 19;
              break;
            }
            case 'doze_nod_jerk': {
              // 星小璃：眼皮耷拉一点一点钓鱼打盹 + 冒鼻涕泡 -> 猛地激灵惊醒四处张望
              if (p < 0.72) {
                const doze = p / 0.72;
                forceBlink = true;
                // 两次小钓鱼点头慢慢下沉
                const nod = Math.pow(doze, 1.3) * 4.4 + Math.sin(doze * Math.PI * 3) * 0.9;
                slideDownPx += nod;
                leanOffsetDeg = 5.8 * doze;
                tailWagDeg *= 0.2;
              } else {
                const wake = (p - 0.72) / 0.28;
                const jolt = Math.sin(Math.min(1, wake * 1.8) * Math.PI);
                slideDownPx -= 2.6 * jolt;
                envScaleY = 1 + 0.07 * jolt;
                leanOffsetDeg = Math.sin(wake * Math.PI * 3) * 4.5 * (1 - wake);
                lookX = wake < 0.5 ? -1.9 : 1.9;
              }
              break;
            }
            case 'blow_star_bubble': {
              // 星小璃：鼓腮吹出一颗飘浮的冰蓝小星泡，仰头追视泡泡破成小星芒
              const env = Math.sin(p * Math.PI);
              envScaleX = 1 + 0.045 * Math.sin(Math.min(1, p * 2.5) * Math.PI);
              leanOffsetDeg = -4.0 * env;
              lookX = Math.sin(p * Math.PI * 2) * 1.2;
              happyCheer = p > 0.66;
              tailWagDeg = Math.sin(p * Math.PI * 4) * 15;
              break;
            }
          }
        }
      }

      const sinceTwitch = nowMs - slot.lastEarTwitchMs;
      const earTwitchAmount =
        !reducedMotion && sinceTwitch >= 0 && sinceTwitch < 210
          ? Math.sin((sinceTwitch / 210) * Math.PI)
          : 0;

      const blinkCycle = (nowMs + idx * 1310) % 4100;
      const blinkClosed =
        !reducedMotion &&
        (forceBlink || (!happyCheer && blinkCycle > 3960));

      const finalScaleX = slot.spec.scale * envScaleX;
      const finalScaleY = slot.spec.scale * envScaleY;
      const clampedX = clampViewportX(slot.spec.anchorX + offsetX, slot.spec.scale);

      return {
        id: slot.spec.id,
        order: slot.spec.order,
        phase: slot.phase,
        visible: alpha > 0.02 || rimPawGripAlpha > 0.05,
        x: clampedX,
        slideDownPx,
        scaleX: finalScaleX,
        scaleY: finalScaleY,
        leanDeg: slot.spec.leanDeg + leanOffsetDeg,
        alpha,
        lookProgressX: lookX,
        earTwitchAmount,
        blinkClosed,
        happyCheer: !forceBlink && happyCheer,
        spawnSparkleProgress,
        rimPawGripAlpha,
        pawLeftLiftPx,
        pawRightLiftPx,
        pawWaveDeg,
        tailWagDeg,
        anticKind,
        anticProgress,
        palette: slot.spec.palette,
      };
    });
  }
}

/**
 * 兼容精简 Mock Canvas 的四段二次贝塞尔椭圆填充器（无需依赖 ctx.ellipse / ctx.arc 即可在单测与生产画布通用）
 */
function traceQuadOval(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number
): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.quadraticCurveTo(cx + rx, cy - ry, cx + rx, cy);
  ctx.quadraticCurveTo(cx + rx, cy + ry, cx, cy + ry);
  ctx.quadraticCurveTo(cx - rx, cy + ry, cx - rx, cy);
  ctx.quadraticCurveTo(cx - rx, cy - ry, cx, cy - ry);
  ctx.closePath();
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

function drawTinyHeartQuad(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string
): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y + r * 1.15);
  ctx.quadraticCurveTo(x - r * 1.45, y + r * 0.2, x - r * 0.95, y - r * 0.65);
  ctx.quadraticCurveTo(x - r * 0.35, y - r * 1.15, x, y - r * 0.35);
  ctx.quadraticCurveTo(x + r * 0.35, y - r * 1.15, x + r * 0.95, y - r * 0.65);
  ctx.quadraticCurveTo(x + r * 1.45, y + r * 0.2, x, y + r * 1.15);
  ctx.closePath();
  ctx.fill();
}

function drawTinyEighthNote(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string
): void {
  ctx.fillStyle = color;
  traceQuadOval(ctx, x - 1.2, y + 2.2, 2.1, 1.5);
  ctx.fill();
  // 符干与符尾（纯闭合多边形，无需依赖 stroke）
  ctx.beginPath();
  ctx.moveTo(x + 0.3, y + 2.0);
  ctx.quadraticCurveTo(x + 0.4, y - 1.5, x + 0.5, y - 4.4);
  ctx.quadraticCurveTo(x + 3.2, y - 3.6, x + 3.8, y - 1.5);
  ctx.quadraticCurveTo(x + 2.4, y - 2.5, x + 1.4, y - 2.6);
  ctx.quadraticCurveTo(x + 1.3, y - 0.2, x + 1.3, y + 2.0);
  ctx.closePath();
  ctx.fill();
}

/**
 * 绘制雪团子幼狐身后的蓬松白尖小尾巴（随开心程度与调皮动作自然摇摆）
 */
function drawFluffyFoxTailBehind(
  ctx: CanvasRenderingContext2D,
  s: FoxSisterRenderSample
): void {
  const side = s.order === 1 ? 1 : -1;
  ctx.save();
  ctx.translate(side * 11.5, -4.5);
  ctx.rotate(((side * 24 + s.tailWagDeg) * Math.PI) / 180);

  // 主毛色尾根
  ctx.fillStyle = s.palette.furPrimary;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(side * 8.5, -4.5, side * 9.5, -13.5);
  ctx.quadraticCurveTo(side * 3.0, -14.8, -side * 1.2, -5.2);
  ctx.closePath();
  ctx.fill();
  if (typeof ctx.stroke === 'function') {
    ctx.strokeStyle = '#3A2E44';
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }

  // 暖奶白雪团尾尖
  ctx.fillStyle = s.palette.furLight;
  ctx.beginPath();
  ctx.moveTo(side * 3.2, -9.8);
  ctx.quadraticCurveTo(side * 9.2, -10.8, side * 9.5, -15.2);
  ctx.quadraticCurveTo(side * 4.2, -16.0, side * 1.8, -11.4);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

/**
 * 绘制搭在墙沿或抬起拍打/挥手的粉垫山竹小肉爪
 */
function drawAnimatedMangosteenPaws(
  ctx: CanvasRenderingContext2D,
  x: number,
  rimY: number,
  s: FoxSisterRenderSample
): void {
  const showGrip = s.rimPawGripAlpha > 0.04;
  const showLifted = s.pawLeftLiftPx > 0.25 || s.pawRightLiftPx > 0.25 || Math.abs(s.pawWaveDeg) > 0.5;
  if (!showGrip && !showLifted) return;

  const drawSinglePaw = (
    px: number,
    py: number,
    rotDeg: number,
    alpha: number
  ) => {
    if (alpha <= 0.02) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(px, py);
    ctx.scale(s.scaleX, s.scaleY);
    if (Math.abs(rotDeg) > 0.2) {
      ctx.rotate((rotDeg * Math.PI) / 180);
    }
    ctx.fillStyle = '#FFFDF9';
    traceQuadOval(ctx, 0, 0, 4.1, 2.5);
    ctx.fill();
    if (typeof ctx.stroke === 'function') {
      ctx.strokeStyle = '#5E4856';
      ctx.lineWidth = 1.05;
      ctx.stroke();
    }
    // 粉色小肉垫
    ctx.fillStyle = 'rgba(254, 138, 162, 0.65)';
    traceQuadOval(ctx, 0, 0.35, 1.7, 0.95);
    ctx.fill();
    ctx.restore();
  };

  const pawSpread = 8.4 * s.scaleX;
  if (showGrip && !showLifted) {
    drawSinglePaw(x - pawSpread, rimY - 1.8, -6, s.rimPawGripAlpha);
    drawSinglePaw(x + pawSpread, rimY - 1.8, 6, s.rimPawGripAlpha);
    return;
  }

  if (s.pawLeftLiftPx > 0.25) {
    drawSinglePaw(
      x - pawSpread,
      rimY - 2.0 - s.pawLeftLiftPx,
      -10 - s.pawLeftLiftPx * 1.5,
      s.alpha
    );
  }
  if (s.pawRightLiftPx > 0.25 || Math.abs(s.pawWaveDeg) > 0.5) {
    drawSinglePaw(
      x + pawSpread + (Math.abs(s.pawWaveDeg) > 0.5 ? 1.8 : 0),
      rimY - 2.0 - Math.max(2.2, s.pawRightLiftPx),
      s.pawWaveDeg,
      s.alpha
    );
  }
}

/**
 * 绘制三姐妹专属调皮行为的微缩气泡/音符/星点特效（轻量克制，严格限制在各自头顶 14px 邻域）
 */
function drawPlayfulAnticVfx(
  ctx: CanvasRenderingContext2D,
  s: FoxSisterRenderSample,
  headTopY: number
): void {
  if (s.anticKind === 'none' || s.anticProgress <= 0 || s.anticProgress >= 1) {
    return;
  }
  const p = s.anticProgress;

  switch (s.anticKind) {
    case 'paw_drum': {
      // 飘起两颗交替律动的暖金小音符 ♪
      const n1Alpha = Math.sin(p * Math.PI);
      ctx.save();
      ctx.globalAlpha *= n1Alpha * 0.92;
      drawTinyEighthNote(
        ctx,
        s.x - 10 + Math.sin(p * Math.PI * 4) * 2.2,
        headTopY - 2 - p * 8,
        '#F59E0B'
      );
      if (p > 0.25) {
        const p2 = (p - 0.25) / 0.75;
        ctx.globalAlpha = Math.sin(p2 * Math.PI) * 0.85 * s.alpha;
        drawMiniSparkle(ctx, s.x + 11, headTopY - 1 - p2 * 7, 1.8, '#F6C658');
      }
      ctx.restore();
      break;
    }
    case 'chase_spark': {
      // 头顶偏前上方一颗游弋的金青双色小星灵，在 0.72 扑中瞬间绽放为三颗小星屑
      ctx.save();
      const targetX = s.x - 6 + Math.sin(p * Math.PI * 3) * 5.5;
      const targetY = headTopY - 6 + Math.cos(p * Math.PI * 2) * 2.5;
      if (p < 0.72) {
        ctx.globalAlpha *= 0.95;
        drawMiniSparkle(ctx, targetX, targetY, 2.5, '#FDE047');
        drawMiniSparkle(ctx, targetX + 3.2, targetY - 1.8, 1.3, '#7DD3FC');
      } else {
        const burst = (p - 0.72) / 0.28;
        ctx.globalAlpha *= 1 - burst;
        drawMiniSparkle(ctx, targetX - burst * 5, targetY - burst * 3, 1.7, '#FDE047');
        drawMiniSparkle(ctx, targetX + burst * 5, targetY - burst * 2, 1.6, '#7DD3FC');
      }
      ctx.restore();
      break;
    }
    case 'nudge_sister': {
      // 歪头偷瞄时冒出一颗俏皮双星闪烁
      const glint = Math.sin(p * Math.PI);
      if (glint > 0.15) {
        ctx.save();
        ctx.globalAlpha *= glint * 0.88;
        drawMiniSparkle(ctx, s.x + 12, headTopY + 2 - glint * 3, 1.9, '#F472B6');
        ctx.restore();
      }
      break;
    }
    case 'groom_ribbon': {
      // 拨弄蝴蝶结后飘出一颗柔和樱粉小心心
      if (p > 0.2) {
        const hp = (p - 0.2) / 0.8;
        ctx.save();
        ctx.globalAlpha *= Math.sin(hp * Math.PI) * 0.9;
        drawTinyHeartQuad(
          ctx,
          s.x + 9 + Math.sin(hp * Math.PI * 2) * 1.8,
          headTopY + 1 - hp * 8.5,
          2.6,
          '#FB7185'
        );
        ctx.restore();
      }
      break;
    }
    case 'doze_nod_jerk': {
      // 0..0.72 鼻尖旁慢慢鼓起晶莹小睡泡，0.72 惊醒瞬间“啪”地破成小水星
      ctx.save();
      const bx = s.x + 8.5;
      const by = headTopY + 13;
      if (p < 0.72) {
        const grow = p / 0.72;
        const r = 1.4 + 2.6 * Math.sin(grow * Math.PI * 0.85);
        ctx.globalAlpha *= 0.72;
        ctx.fillStyle = 'rgba(186, 230, 253, 0.58)';
        traceQuadOval(ctx, bx, by - grow * 2, r, r * 0.92);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        traceQuadOval(ctx, bx - r * 0.32, by - grow * 2 - r * 0.32, r * 0.28, r * 0.22);
        ctx.fill();
      } else {
        const pop = (p - 0.72) / 0.28;
        ctx.globalAlpha *= 1 - pop;
        drawMiniSparkle(ctx, bx - pop * 4, by - 2 - pop * 3, 1.5, '#7DD3FC');
        drawMiniSparkle(ctx, bx + pop * 4, by - 3 - pop * 2, 1.4, '#BAE6FD');
      }
      ctx.restore();
      break;
    }
    case 'blow_star_bubble': {
      // 吹出一颗冰蓝半透明星泡冉冉上升，末端化作四芒星屑
      ctx.save();
      const bx = s.x + 7 + Math.sin(p * Math.PI * 2.5) * 2.4;
      const by = headTopY + 11 - p * 15;
      if (p < 0.78) {
        const r = 1.6 + Math.min(1, p * 2.4) * 2.2;
        ctx.globalAlpha *= 0.82;
        ctx.fillStyle = 'rgba(125, 211, 252, 0.45)';
        traceQuadOval(ctx, bx, by, r, r);
        ctx.fill();
        drawMiniSparkle(ctx, bx, by, r * 0.48, '#FFFDF9');
      } else {
        const pop = (p - 0.78) / 0.22;
        ctx.globalAlpha *= 1 - pop;
        drawMiniSparkle(ctx, bx, by, 2.6 * (1 - pop * 0.4), '#56D0D4');
      }
      ctx.restore();
      break;
    }
  }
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
    if (typeof ctx.stroke === 'function') ctx.stroke();
    ctx.fill();

    ctx.fillStyle = '#FEAEBE';
    ctx.beginPath();
    ctx.moveTo(dir * 10.6, -18.2);
    ctx.quadraticCurveTo(dir * 13.8, -27.2, dir * 13.0, -34.6);
    ctx.quadraticCurveTo(dir * 8.6, -30.5, dir * 5.2, -22.6);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = '#FFFDF9';
  traceQuadOval(ctx, 0, -11.5, 14.6, 11.6);
  if (typeof ctx.stroke === 'function') ctx.stroke();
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

  ctx.fillStyle = s.palette.blushRgba;
  traceQuadOval(ctx, -9.6, -7.6, 3.6, 2.0);
  ctx.fill();
  traceQuadOval(ctx, 9.6, -7.6, 3.6, 2.0);
  ctx.fill();

  for (const ex of [-5.7, 5.7] as const) {
    if (s.blinkClosed || s.happyCheer) {
      if (typeof ctx.stroke === 'function') {
        ctx.strokeStyle = '#2A1E34';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(ex - 2.4, -10.6);
        ctx.quadraticCurveTo(ex, s.happyCheer ? -13.0 : -8.8, ex + 2.4, -10.6);
        ctx.stroke();
      }
    } else {
      const ix = ex + s.lookProgressX * 0.45;
      ctx.fillStyle = '#221936';
      traceQuadOval(ctx, ix, -11.0, 3.2, 3.6);
      ctx.fill();
      ctx.fillStyle = s.palette.eyeHex;
      traceQuadOval(ctx, ix, -10.2, 2.4, 2.2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      traceQuadOval(ctx, ix - 1.1, -12.3, 1.1, 1.1);
      ctx.fill();
    }
  }

  ctx.fillStyle = '#844A56';
  traceQuadOval(ctx, 0, -8.7, 0.9, 0.62);
  ctx.fill();

  for (const px of [-8.3, 8.3] as const) {
    ctx.fillStyle = '#FFFDF9';
    traceQuadOval(ctx, px, -2.1, 3.8, 2.2);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * 在星奈两侧墙沿绘制三只超采样「雪团子幼狐妹妹」：
 * 包含身后摇摆小狐尾、先扒爪/挥爪山竹小肉爪、高精立绘贴图及各自专属调皮微特效。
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
    if (s.alpha > 0.02) {
      ctx.save();
      ctx.globalAlpha *= s.alpha;
      ctx.translate(s.x, rimY + s.slideDownPx);
      ctx.scale(s.scaleX, s.scaleY);

      // 1) 身后蓬松雪团小狐尾
      drawFluffyFoxTailBehind(ctx, s);

      // 2) 幼狐主体贴图（或矢量兜底）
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

      ctx.restore();
    }

    // 3) 墙沿先扒爪 / 拍桌打拍子 / 挥手拜拜的动态山竹小肉爪
    drawAnimatedMangosteenPaws(ctx, s.x, rimY, s);

    // 4) 入场惊喜星屑
    if (s.spawnSparkleProgress >= 0.18 && s.spawnSparkleProgress <= 0.95) {
      const sp = (s.spawnSparkleProgress - 0.18) / 0.77;
      const spAlpha = Math.sin(sp * Math.PI) * 0.9;
      if (spAlpha > 0.04) {
        ctx.save();
        ctx.globalAlpha *= spAlpha;
        const topY = rimY - 34 * s.scaleY + s.slideDownPx * 0.35;
        drawMiniSparkle(
          ctx,
          s.x - 12 - sp * 3.5,
          topY + 2 - sp * 4,
          2.0 * (1 - sp * 0.35),
          s.palette.ornamentHex
        );
        drawMiniSparkle(
          ctx,
          s.x + 12 + sp * 3.5,
          topY - 1 - sp * 5,
          1.6 * (1 - sp * 0.35),
          '#FDE047'
        );
        ctx.restore();
      }
    }

    // 5) 三姐妹各自专属调皮行为的音符 / 星点 / 小心心 / 睡泡特效
    const headTopY = rimY - 35 * s.scaleY + s.slideDownPx;
    drawPlayfulAnticVfx(ctx, s, headTopY);
  }

  ctx.restore();
}
