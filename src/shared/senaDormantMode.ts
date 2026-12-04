/**
 * 星奈休眠模式（Dormant / Star-Hibernation Mode）状态机与右键双击判定器
 *
 * 状态流转：
 * - `normal` --(右键双击)--> `retracting` (520ms 缩进头顶星星动画) --> `dormant` (休眠常驻星星态)
 * - `dormant` --(右键双击)--> `emerging` (460ms 从星星跃出还原动画) --> `normal`
 * - 若在 `retracting` / `emerging` 过渡期再次右键双击，支持平滑反向切换。
 */

export type SenaDormantPhase = 'normal' | 'retracting' | 'dormant' | 'emerging';

export const DORMANT_RETRACT_MS = 520;
export const DORMANT_EMERGE_MS = 460;
export const DORMANT_COMPLETION_TWINKLE_MS = 2200;

export const DOUBLE_RIGHT_CLICK_MIN_MS = 45;
export const DOUBLE_RIGHT_CLICK_MAX_MS = 420;
export const DOUBLE_RIGHT_CLICK_MAX_DRIFT_PX = 24;

export interface RightClickTapSample {
  nowMs: number;
  x: number;
  y: number;
  shiftKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
}

export type RightClickTapVerdict = 'ignored' | 'single_tap' | 'double_toggle';

/**
 * 右键双击判定器（防误触增强）：
 * 1. 过滤组合修饰键（Shift/Cmd/Alt/Ctrl + 右键保留给快捷菜单等既有能力）；
 * 2. 最小间隔 `45ms` 过滤同一物理点击的重复事件抖动；
 * 3. 最大窗口 `420ms` + 空间漂移半径 `<= 24px` 精准识别连续两次右键敲击。
 */
export class RightClickDoubleTapDetector {
  private lastTap: { atMs: number; x: number; y: number } | null = null;

  reset(): void {
    this.lastTap = null;
  }

  recordTap(sample: RightClickTapSample): RightClickTapVerdict {
    if (
      sample.shiftKey ||
      sample.metaKey ||
      sample.altKey ||
      sample.ctrlKey ||
      !Number.isFinite(sample.x) ||
      !Number.isFinite(sample.y)
    ) {
      this.lastTap = null;
      return 'ignored';
    }

    if (this.lastTap) {
      const dt = sample.nowMs - this.lastTap.atMs;
      const dist = Math.hypot(sample.x - this.lastTap.x, sample.y - this.lastTap.y);
      if (dt >= 0 && dt < DOUBLE_RIGHT_CLICK_MIN_MS) {
        return 'ignored';
      }
      if (
        dt >= DOUBLE_RIGHT_CLICK_MIN_MS &&
        dt <= DOUBLE_RIGHT_CLICK_MAX_MS &&
        dist <= DOUBLE_RIGHT_CLICK_MAX_DRIFT_PX
      ) {
        this.lastTap = null;
        return 'double_toggle';
      }
    }

    this.lastTap = { atMs: sample.nowMs, x: sample.x, y: sample.y };
    return 'single_tap';
  }
}

export interface DormantStarModulation {
  /** 强制显示头顶星星（覆盖 sleepy/dizzy 隐藏逻辑） */
  forceVisible: boolean;
  /** 星星额外缩放倍率（休眠驻留微放大 + 吸收脉冲 + 优化闪烁脉冲） */
  extraScale: number;
  /** 0..1 优化中闪烁强度（>0 时激活多频星芒闪烁与光晕星屑） */
  twinkleIntensity: number;
  /** 附加旋转角（度） */
  rotOffsetDeg: number;
  /** 0..1 吸收/释放瞬间的星环冲击波进度，-1 表示无 */
  shockwaveProgress: number;
}

export interface DormantVisualEnvelope {
  phase: SenaDormantPhase;
  /** 休眠全周期（retracting | dormant | emerging）一律彻底屏蔽所有气泡对话 */
  suppressAllBubbles: boolean;
  /** 非 normal 态一律隐藏/收起小狐狸彩蛋与专家悬浮道具 */
  hideCompanionsAndProps: boolean;
  /** 角色躯干朝头顶星星中心吸附插值进度 0..1 */
  pullToStarProgress: number;
  bodyScaleX: number;
  bodyScaleY: number;
  bodyAlpha: number;
  bodySpinDeg: number;
  starModulation: DormantStarModulation | null;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeInCubic(t: number): number {
  const u = clamp01(t);
  return u * u * u;
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function easeOutBack(t: number, s = 1.65): number {
  const u = clamp01(t) - 1;
  return 1 + u * u * ((s + 1) * u + s);
}

export class SenaDormantController {
  private phase: SenaDormantPhase = 'normal';
  private phaseStartMs = 0;
  private twinkleUntilMs = -1e9;

  get currentPhase(): SenaDormantPhase {
    return this.phase;
  }

  get isDormantOrTransitioning(): boolean {
    return this.phase !== 'normal';
  }

  /**
   * 触发休眠/唤醒切换，返回切换后的目标语义态（true = 进入休眠侧，false = 回到正常态）
   */
  toggle(nowMs: number): boolean {
    if (this.phase === 'normal' || this.phase === 'emerging') {
      this.phase = 'retracting';
      this.phaseStartMs = nowMs;
      return true;
    }
    this.phase = 'emerging';
    this.phaseStartMs = nowMs;
    this.twinkleUntilMs = -1e9;
    return false;
  }

  setDormantImmediate(dormant: boolean, nowMs: number): void {
    this.phase = dormant ? 'dormant' : 'normal';
    this.phaseStartMs = nowMs;
    if (!dormant) {
      this.twinkleUntilMs = -1e9;
    }
  }

  /**
   * 优化完成瞬间触发一段余韵星芒闪烁，让休眠态优化闭环有清晰视觉回馈（零气泡文字）
   */
  triggerCompletionTwinkle(nowMs: number, durationMs = DORMANT_COMPLETION_TWINKLE_MS): void {
    if (this.phase !== 'normal') {
      this.twinkleUntilMs = Math.max(this.twinkleUntilMs, nowMs + durationMs);
    }
  }

  isAnimatingContinuously(nowMs: number, isOptimizing: boolean): boolean {
    if (this.phase === 'retracting' || this.phase === 'emerging') {
      return true;
    }
    if (this.phase === 'dormant') {
      // 休眠态下保持柔和呼吸与优化闪烁帧率
      return isOptimizing || nowMs < this.twinkleUntilMs;
    }
    return false;
  }

  step(nowMs: number, isOptimizing: boolean, reducedMotion = false): DormantVisualEnvelope {
    const elapsed = Math.max(0, nowMs - this.phaseStartMs);

    if (this.phase === 'retracting') {
      if (reducedMotion || elapsed >= DORMANT_RETRACT_MS) {
        this.phase = 'dormant';
        this.phaseStartMs = nowMs;
      } else {
        // 三段式缩进星星动画（520ms）：
        // 1) 0~130ms 微蹲蓄力（躯干微压 1.07x0.90，星星微降迎接）
        // 2) 130~420ms 化光卷入头顶星星（沿曲线吸入 star 锚点、缩至 0、微旋 20°）
        // 3) 420~520ms 星核吸收弹性绽放 + 星环波纹扩散
        let bodyScaleX = 1;
        let bodyScaleY = 1;
        let bodyAlpha = 1;
        let pull = 0;
        let spin = 0;
        let extraScale = 1.0;
        let shockwave = -1;

        if (elapsed < 130) {
          const k = easeOutCubic(elapsed / 130);
          bodyScaleX = 1 + 0.07 * k;
          bodyScaleY = 1 - 0.10 * k;
          extraScale = 1 + 0.14 * k;
        } else if (elapsed < 420) {
          const u = (elapsed - 130) / 290;
          const kIn = easeInCubic(u);
          const kPull = u * u * (3 - 2 * u);
          pull = kPull;
          bodyScaleX = 1.07 * (1 - 0.96 * kIn);
          bodyScaleY = 0.90 * (1 - 0.92 * u);
          bodyAlpha = 1 - 0.92 * kIn;
          spin = 20 * kIn;
          extraScale = 1.14 + 0.16 * u;
        } else {
          const u = (elapsed - 420) / 100;
          pull = 1;
          bodyScaleX = 0;
          bodyScaleY = 0;
          bodyAlpha = 0;
          const pop = Math.sin(u * Math.PI);
          extraScale = 1.18 + 0.28 * pop;
          shockwave = u;
        }

        const twinkleActive = isOptimizing || nowMs < this.twinkleUntilMs;
        return {
          phase: 'retracting',
          suppressAllBubbles: true,
          hideCompanionsAndProps: true,
          pullToStarProgress: pull,
          bodyScaleX,
          bodyScaleY,
          bodyAlpha,
          bodySpinDeg: spin,
          starModulation: {
            forceVisible: true,
            extraScale,
            twinkleIntensity: twinkleActive ? 0.85 : 0.25,
            rotOffsetDeg: pull * 45,
            shockwaveProgress: shockwave,
          },
        };
      }
    }

    if (this.phase === 'emerging') {
      if (reducedMotion || elapsed >= DORMANT_EMERGE_MS) {
        this.phase = 'normal';
        this.phaseStartMs = nowMs;
      } else {
        // 两段式跃出唤醒动画（460ms）：
        // 1) 0~100ms 星星闪耀蓄能（shockwave 扩散）
        // 2) 100~460ms 从星星位置弹射落回原位（easeOutBack 回弹 1.04 -> 1.0）
        let bodyScaleX = 0;
        let bodyScaleY = 0;
        let bodyAlpha = 0;
        let pull = 1;
        let spin = -16;
        let extraScale = 1.24;
        let shockwave = -1;

        if (elapsed < 100) {
          const u = elapsed / 100;
          extraScale = 1.18 + 0.26 * easeOutCubic(u);
          shockwave = u * 0.45;
        } else {
          const u = (elapsed - 100) / 360;
          const pop = easeOutBack(u, 1.55);
          const settle = easeOutCubic(u);
          pull = 1 - settle;
          bodyScaleX = Math.max(0, pop);
          bodyScaleY = Math.max(0, pop);
          bodyAlpha = clamp01(u * 1.65);
          spin = -16 * (1 - settle);
          extraScale = 1.44 - 0.44 * settle;
          shockwave = 0.45 + u * 0.55;
        }

        return {
          phase: 'emerging',
          suppressAllBubbles: true,
          hideCompanionsAndProps: true,
          pullToStarProgress: pull,
          bodyScaleX,
          bodyScaleY,
          bodyAlpha,
          bodySpinDeg: spin,
          starModulation: {
            forceVisible: true,
            extraScale,
            twinkleIntensity: 0.2,
            rotOffsetDeg: (1 - pull) * 30,
            shockwaveProgress: shockwave,
          },
        };
      }
    }

    if (this.phase === 'dormant') {
      const inCompletionAfterglow = nowMs < this.twinkleUntilMs;
      const afterglowFade = inCompletionAfterglow
        ? clamp01((this.twinkleUntilMs - nowMs) / DORMANT_COMPLETION_TWINKLE_MS)
        : 0;
      const twinkleIntensity = isOptimizing
        ? 1.0
        : inCompletionAfterglow
          ? 0.35 + 0.65 * afterglowFade
          : 0;

      // 休眠态基础星核呼吸 vs 提示词优化双谐波高频闪烁
      const calmBreath = reducedMotion ? 0 : 0.06 * Math.sin(nowMs * 0.0028);
      const optPulse =
        twinkleIntensity > 0 && !reducedMotion
          ? twinkleIntensity *
            (0.22 * Math.sin(nowMs * 0.016) + 0.12 * Math.cos(nowMs * 0.029))
          : 0;
      const optRot =
        twinkleIntensity > 0 && !reducedMotion
          ? Math.sin(nowMs * 0.009) * 18 * twinkleIntensity
          : 0;
      const periodicWave =
        isOptimizing && !reducedMotion ? ((nowMs * 0.0014) % 1) : -1;

      return {
        phase: 'dormant',
        suppressAllBubbles: true,
        hideCompanionsAndProps: true,
        pullToStarProgress: 1,
        bodyScaleX: 0,
        bodyScaleY: 0,
        bodyAlpha: 0,
        bodySpinDeg: 0,
        starModulation: {
          forceVisible: true,
          extraScale: 1.18 + calmBreath + optPulse,
          twinkleIntensity,
          rotOffsetDeg: optRot,
          shockwaveProgress: periodicWave,
        },
      };
    }

    return {
      phase: 'normal',
      suppressAllBubbles: false,
      hideCompanionsAndProps: false,
      pullToStarProgress: 0,
      bodyScaleX: 1,
      bodyScaleY: 1,
      bodyAlpha: 1,
      bodySpinDeg: 0,
      starModulation: null,
    };
  }
}

/**
 * 统一气泡屏蔽门控函数：休眠态及进出休眠过渡态一律屏蔽任何气泡文本。
 */
export function resolveDormantSafeBubbleText(
  dormantPhase: SenaDormantPhase,
  candidateBubble: string | null | undefined
): string | undefined {
  if (dormantPhase !== 'normal') {
    return undefined;
  }
  return candidateBubble ?? undefined;
}
