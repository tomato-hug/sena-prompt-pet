/**
 * 星奈休眠模式（Dormant / Star-Hibernation Mode）状态机与右键双击判定器
 *
 * 状态流转：
 * - `normal` --(右键双击)--> `retracting` (640ms 四段式流体化光缩进头顶星星) --> `dormant` (休眠常驻星星态)
 * - `dormant` --(右键双击)--> `emerging` (580ms 四段式星核破茧舒展+落地微蹲缓冲) --> `normal`
 * - 若在 `retracting` / `emerging` 过渡期再次右键双击，支持按当前进度平滑反向切换。
 */

export type SenaDormantPhase = 'normal' | 'retracting' | 'dormant' | 'emerging';

export const DORMANT_RETRACT_MS = 640;
export const DORMANT_EMERGE_MS = 580;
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
  /** 星星基础额外缩放倍率（休眠驻留微放大 + 吸收脉冲 + 优化闪烁脉冲） */
  extraScale: number;
  /** 吞吐缓冲时的非等比弹性变形倍率（模拟接住/弹射光团的软弹质感） */
  squashScaleX?: number;
  squashScaleY?: number;
  /** 星星主动俯身迎接/接球微沉的垂直偏移（正值向下靠近星奈，负值向上轻盈回弹） */
  approachOffsetY?: number;
  /** 0..1 优化中或吸收瞬间闪烁强度（>0 时激活多频星芒闪烁与光晕星屑） */
  twinkleIntensity: number;
  /** 附加旋转角（度） */
  rotOffsetDeg: number;
  /** 0..1 主星环冲击波进度，-1 表示无 */
  shockwaveProgress: number;
  /** 0..1 外层第二道柔光星环涟漪进度，-1 表示无 */
  secondaryRingProgress?: number;
}

export interface DormantVisualEnvelope {
  phase: SenaDormantPhase;
  /** 休眠全周期（retracting | dormant | emerging）一律彻底屏蔽所有气泡对话 */
  suppressAllBubbles: boolean;
  /** 非 normal 态一律隐藏/收起小狐狸彩蛋与专家悬浮道具 */
  hideCompanionsAndProps: boolean;
  /** 角色躯干朝头顶星星中心吸附插值进度 0..1 */
  pullToStarProgress: number;
  /** 化光升腾/破茧下落时的 S 型螺旋弧线横向偏移（px），消除生硬直线感 */
  pullArcOffsetX: number;
  /** 起跳微蹲蓄力 / 唤醒触地微蹲缓冲的垂直重心下沉量（px） */
  landingOffsetY: number;
  /** 0..1 躯干化作暖金+冰蓝星光束的柔光晕染强度 */
  starlightGlowAlpha: number;
  /** 0..1 螺旋星尘粒子喷发强度 */
  stardustTrailIntensity: number;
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

function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * clamp01(t)) - 1) / 2;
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
   * 若在过渡动画中途反向双击，按已完成比例平滑折算起始时刻，杜绝瞬移跳帧。
   */
  toggle(nowMs: number): boolean {
    if (this.phase === 'normal') {
      this.phase = 'retracting';
      this.phaseStartMs = nowMs;
      return true;
    }
    if (this.phase === 'emerging') {
      const doneFrac = clamp01((nowMs - this.phaseStartMs) / DORMANT_EMERGE_MS);
      this.phase = 'retracting';
      this.phaseStartMs = nowMs - (1 - doneFrac) * DORMANT_RETRACT_MS * 0.72;
      return true;
    }
    if (this.phase === 'retracting') {
      const doneFrac = clamp01((nowMs - this.phaseStartMs) / DORMANT_RETRACT_MS);
      this.phase = 'emerging';
      this.phaseStartMs = nowMs - (1 - doneFrac) * DORMANT_EMERGE_MS * 0.72;
      this.twinkleUntilMs = -1e9;
      return false;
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
        // 四段式流体化星动画（640ms）：
        // 1) 0~135ms   微蹲蓄力 & 头顶星星主动俯身下探 11.2px 迎接
        // 2) 135~465ms 化光拉丝升腾（横向快速收窄为光束、纵向先拉伸至 1.15 再汇入星核，走 S 型螺旋弧线）
        // 3) 465~640ms 星核吞吐接球微沉缓冲 + 欠阻尼回弹摆动 + 双层同心星环涟漪
        let bodyScaleX = 1;
        let bodyScaleY = 1;
        let bodyAlpha = 1;
        let pull = 0;
        let pullArcOffsetX = 0;
        let landingOffsetY = 0;
        let spin = 0;
        let extraScale = 1.0;
        let squashX = 1.0;
        let squashY = 1.0;
        let approachOffsetY = 0;
        let rotOffsetDeg = 0;
        let shockwave = -1;
        let secondaryRing = -1;
        let starlightGlowAlpha = 0;
        let stardustTrailIntensity = 0;

        if (elapsed < 135) {
          const u = elapsed / 135;
          const k = easeOutCubic(u);
          bodyScaleX = 1 + 0.085 * k;
          bodyScaleY = 1 - 0.115 * k;
          landingOffsetY = 2.8 * k;
          extraScale = 1 + 0.12 * k;
          squashX = 1 + 0.08 * k;
          squashY = 1 - 0.06 * k;
          approachOffsetY = 11.2 * easeInOutSine(u);
          rotOffsetDeg = -10 * k;
          starlightGlowAlpha = 0.28 * k;
          stardustTrailIntensity = 0.25 * u;
        } else if (elapsed < 465) {
          const u = (elapsed - 135) / 330;
          const kPull = u * u * (3 - 2 * u); // smoothstep
          pull = kPull;
          // S 型螺旋升腾弧线：先向右微旋逸出，再向星核中心收束
          pullArcOffsetX = Math.sin(u * Math.PI) * 5.8 * (1 - 0.35 * u);
          landingOffsetY = 2.8 * (1 - easeOutCubic(Math.min(1, u * 2.2)));

          // 流体拉丝核心：横向快速收束成修长星光束，纵向在初段舒展拉伸至 1.15 再优雅收拢
          const widthTaper = Math.pow(1 - u, 1.92);
          bodyScaleX = Math.max(0.02, 1.085 * widthTaper);
          const stretchBell = Math.sin(Math.min(1, u * 1.35) * Math.PI);
          const lengthTaper = 1 - Math.pow(u, 2.35);
          bodyScaleY = Math.max(0.03, (0.885 + 0.28 * stretchBell) * lengthTaper);

          bodyAlpha = clamp01(1 - Math.pow(u, 2.15) * 0.96);
          spin = 16 * easeInCubic(u);

          // 星星随光束汇入边上升边蓄能微涨
          approachOffsetY = 11.2 * (1 - 0.72 * kPull);
          extraScale = 1.12 + 0.16 * u;
          squashX = 1.08 - 0.12 * u;
          squashY = 0.94 + 0.10 * u;
          rotOffsetDeg = -10 + 48 * kPull;
          starlightGlowAlpha = Math.sin(u * Math.PI * 0.85) * 0.92;
          stardustTrailIntensity = 0.35 + 0.65 * Math.sin(u * Math.PI);
        } else {
          const u = (elapsed - 465) / 175;
          pull = 1;
          bodyScaleX = 0;
          bodyScaleY = 0;
          bodyAlpha = 0;

          // 星核接住光团的吞吐微沉缓冲 + 二阶阻尼弹性归位
          const catchDip = Math.sin(Math.min(1, u * 1.6) * Math.PI);
          const damp = Math.exp(-3.4 * u) * Math.cos(u * Math.PI * 2.4);
          approachOffsetY = 3.1 * (1 - easeOutCubic(u)) + 2.4 * catchDip * (1 - u);
          extraScale = 1.18 + 0.24 * Math.sin(u * Math.PI);
          squashX = 1 + 0.19 * damp;
          squashY = 1 - 0.15 * damp;
          rotOffsetDeg = 38 * (1 - easeOutCubic(u)) + 12 * damp;
          shockwave = u;
          secondaryRing = u > 0.18 ? (u - 0.18) / 0.82 : -1;
          stardustTrailIntensity = 0.28 * (1 - u);
        }

        const twinkleActive = isOptimizing || nowMs < this.twinkleUntilMs;
        return {
          phase: 'retracting',
          suppressAllBubbles: true,
          hideCompanionsAndProps: true,
          pullToStarProgress: pull,
          pullArcOffsetX,
          landingOffsetY,
          starlightGlowAlpha,
          stardustTrailIntensity,
          bodyScaleX,
          bodyScaleY,
          bodyAlpha,
          bodySpinDeg: spin,
          starModulation: {
            forceVisible: true,
            extraScale,
            squashScaleX: squashX,
            squashScaleY: squashY,
            approachOffsetY,
            twinkleIntensity: twinkleActive ? 0.9 : 0.38,
            rotOffsetDeg,
            shockwaveProgress: shockwave,
            secondaryRingProgress: secondaryRing,
          },
        };
      }
    }

    if (this.phase === 'emerging') {
      if (reducedMotion || elapsed >= DORMANT_EMERGE_MS) {
        this.phase = 'normal';
        this.phaseStartMs = nowMs;
      } else {
        // 四段式破茧跃出与落地微蹲缓冲动画（580ms）：
        // 1) 0~95ms    星核聚光蓄能下送（星星膨胀 + 俯身下送 4.8px + 星环迸发）
        // 2) 95~380ms  流光破茧空中舒展（由修长星光束沿弧线跃出展开为完整身姿，星星轻快向上反冲）
        // 3) 380~495ms 双足触地微蹲缓冲（scaleX 1.065 x scaleY 0.932，重心微沉 +3.1px 吸收重力）
        // 4) 495~580ms 弹性柔顺归位（1.0 x 1.0）
        let bodyScaleX = 0;
        let bodyScaleY = 0;
        let bodyAlpha = 0;
        let pull = 1;
        let pullArcOffsetX = 0;
        let landingOffsetY = 0;
        let spin = -14;
        let extraScale = 1.22;
        let squashX = 1.0;
        let squashY = 1.0;
        let approachOffsetY = 0;
        let rotOffsetDeg = 0;
        let shockwave = -1;
        let secondaryRing = -1;
        let starlightGlowAlpha = 0;
        let stardustTrailIntensity = 0;

        if (elapsed < 95) {
          const u = elapsed / 95;
          const k = easeOutCubic(u);
          extraScale = 1.18 + 0.28 * k;
          squashX = 1 - 0.10 * k;
          squashY = 1 + 0.12 * k;
          approachOffsetY = 4.8 * k;
          rotOffsetDeg = -22 * k;
          shockwave = u * 0.38;
          stardustTrailIntensity = 0.45 * k;
        } else if (elapsed < 380) {
          const u = (elapsed - 95) / 285;
          const settle = easeOutCubic(u);
          pull = 1 - settle;
          pullArcOffsetX = -Math.sin(u * Math.PI) * 4.6;

          // 空中由修长光束自然展开：纵向先舒展（1.08），横向随后饱满充盈
          bodyScaleX = 0.24 + 0.76 * easeOutCubic(u);
          bodyScaleY = 0.56 + 0.52 * Math.sin(u * Math.PI * 0.68) + 0.02 * u;
          if (u > 0.72) {
            const blend = (u - 0.72) / 0.28;
            bodyScaleY = bodyScaleY * (1 - blend) + 1.03 * blend;
          }
          bodyAlpha = clamp01(u * 1.85);
          spin = -14 * (1 - settle);

          // 发射后头顶星星带着轻巧反冲力向上微弹归位
          approachOffsetY = 4.8 * (1 - settle) - 3.4 * Math.sin(u * Math.PI);
          extraScale = 1.46 - 0.46 * settle;
          squashX = 0.90 + 0.10 * settle;
          squashY = 1.12 - 0.12 * settle;
          rotOffsetDeg = -22 + 36 * settle;
          shockwave = 0.38 + u * 0.62;
          secondaryRing = u * 0.85;
          starlightGlowAlpha = (1 - settle) * 0.75;
          stardustTrailIntensity = (1 - u * 0.65) * 0.85;
        } else if (elapsed < 495) {
          const u = (elapsed - 380) / 115;
          const cushion = Math.sin(u * Math.PI);
          pull = 0;
          bodyAlpha = 1;
          spin = 0;
          bodyScaleX = 1 + 0.065 * cushion;
          bodyScaleY = 1 - 0.068 * cushion;
          landingOffsetY = 3.1 * cushion;
          extraScale = 1.0;
          approachOffsetY = 1.8 * cushion;
          rotOffsetDeg = 14 * (1 - easeOutCubic(u));
          secondaryRing = 0.85 + u * 0.15;
          stardustTrailIntensity = 0.22 * (1 - u);
        } else {
          const u = (elapsed - 495) / 85;
          const rebound = Math.sin(u * Math.PI) * (1 - u);
          pull = 0;
          bodyAlpha = 1;
          spin = 0;
          bodyScaleX = 1 - 0.018 * rebound;
          bodyScaleY = 1 + 0.020 * rebound;
          landingOffsetY = -0.8 * rebound;
          extraScale = 1.0;
        }

        return {
          phase: 'emerging',
          suppressAllBubbles: true,
          hideCompanionsAndProps: true,
          pullToStarProgress: pull,
          pullArcOffsetX,
          landingOffsetY,
          starlightGlowAlpha,
          stardustTrailIntensity,
          bodyScaleX,
          bodyScaleY,
          bodyAlpha,
          bodySpinDeg: spin,
          starModulation: {
            forceVisible: true,
            extraScale,
            squashScaleX: squashX,
            squashScaleY: squashY,
            approachOffsetY,
            twinkleIntensity: 0.26 * pull,
            rotOffsetDeg,
            shockwaveProgress: shockwave,
            secondaryRingProgress: secondaryRing,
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

      // 休眠态基础星核悬浮呼吸 + 微倾摇篮感 vs 提示词优化双谐波高频闪烁
      const calmBreath = reducedMotion ? 0 : 0.065 * Math.sin(nowMs * 0.0028);
      const calmFloatY = reducedMotion ? 0 : 1.35 * Math.sin(nowMs * 0.0021 + 0.6);
      const calmSwayDeg = reducedMotion ? 0 : 3.2 * Math.sin(nowMs * 0.0017);
      const optPulse =
        twinkleIntensity > 0 && !reducedMotion
          ? twinkleIntensity *
            (0.22 * Math.sin(nowMs * 0.016) + 0.12 * Math.cos(nowMs * 0.029))
          : 0;
      const optRot =
        twinkleIntensity > 0 && !reducedMotion
          ? Math.sin(nowMs * 0.009) * 18 * twinkleIntensity
          : calmSwayDeg;
      const periodicWave =
        isOptimizing && !reducedMotion ? ((nowMs * 0.0014) % 1) : -1;

      return {
        phase: 'dormant',
        suppressAllBubbles: true,
        hideCompanionsAndProps: true,
        pullToStarProgress: 1,
        pullArcOffsetX: 0,
        landingOffsetY: 0,
        starlightGlowAlpha: 0,
        stardustTrailIntensity: 0,
        bodyScaleX: 0,
        bodyScaleY: 0,
        bodyAlpha: 0,
        bodySpinDeg: 0,
        starModulation: {
          forceVisible: true,
          extraScale: 1.18 + calmBreath + optPulse,
          squashScaleX: 1,
          squashScaleY: 1,
          approachOffsetY: calmFloatY,
          twinkleIntensity,
          rotOffsetDeg: optRot,
          shockwaveProgress: periodicWave,
          secondaryRingProgress: -1,
        },
      };
    }

    return {
      phase: 'normal',
      suppressAllBubbles: false,
      hideCompanionsAndProps: false,
      pullToStarProgress: 0,
      pullArcOffsetX: 0,
      landingOffsetY: 0,
      starlightGlowAlpha: 0,
      stardustTrailIntensity: 0,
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
