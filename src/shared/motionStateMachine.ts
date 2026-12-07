import type { PetMotionState } from './types.ts';

/**
 * 四级抢占优先级（Hierarchical Motion Priority）：
 * P3 物理拖拽 > P2 显式交互与施法反馈 > P1 键盘/贴墙活跃伴随 > P0 桌面环境待机
 */
export const MotionPriority = {
  P0_AMBIENT: 0,
  P1_ACTIVE: 1,
  P2_EXPLICIT: 2,
  P3_DRAG: 3,
} as const;

export type MotionPriorityLevel = (typeof MotionPriority)[keyof typeof MotionPriority];

/** 同优先级防前两帧抽搐最小驻留窗（90ms） */
export const SAME_TIER_COMMITMENT_MS = 90;

/** 桌面待机微动作轮播序列（补全死代码 `groom_ear` 理耳毛，与伸懒腰、抿热可可交替触发） */
export const AMBIENT_IDLE_ROTATION: readonly {
  state: PetMotionState;
  holdMs: number;
}[] = [
  { state: 'groom_ear', holdMs: 1850 },
  { state: 'stretch_break', holdMs: 2250 },
  { state: 'sip_cocoa', holdMs: 2650 },
];

const STATE_PRIORITY: Record<PetMotionState, MotionPriorityLevel> = {
  lifted: MotionPriority.P3_DRAG,

  magic_cast: MotionPriority.P2_EXPLICIT,
  combo_cheer: MotionPriority.P2_EXPLICIT,
  dizzy: MotionPriority.P2_EXPLICIT,
  wake_blink: MotionPriority.P2_EXPLICIT,
  pat: MotionPriority.P2_EXPLICIT,
  poke_cheek: MotionPriority.P2_EXPLICIT,
  tail_flick: MotionPriority.P2_EXPLICIT,
  happy: MotionPriority.P2_EXPLICIT,
  thinking: MotionPriority.P2_EXPLICIT,
  console_concern: MotionPriority.P2_EXPLICIT,
  waiting_perk: MotionPriority.P2_EXPLICIT,

  peeking: MotionPriority.P1_ACTIVE,
  typing: MotionPriority.P1_ACTIVE,
  dancing: MotionPriority.P1_ACTIVE,
  browsing: MotionPriority.P1_ACTIVE,
  cooldown: MotionPriority.P1_ACTIVE,

  inspire_nod: MotionPriority.P0_AMBIENT,
  edge_peek: MotionPriority.P0_AMBIENT,
  walking: MotionPriority.P0_AMBIENT,
  wave_hello: MotionPriority.P0_AMBIENT,
  stretch_break: MotionPriority.P0_AMBIENT,
  sip_cocoa: MotionPriority.P0_AMBIENT,
  groom_ear: MotionPriority.P0_AMBIENT,
  fidget: MotionPriority.P0_AMBIENT,
  sleepy: MotionPriority.P0_AMBIENT,
  idle: MotionPriority.P0_AMBIENT,
};

/** P2 内部子秩：保证三连击欢呼 (`combo_cheer`) 与施法 (`magic_cast`) 可无视 90ms 驻留窗立即升阶抢占单次摸头 */
const P2_SUB_RANK: Partial<Record<PetMotionState, number>> = {
  magic_cast: 50,
  combo_cheer: 40,
  happy: 35,
  dizzy: 30,
  wake_blink: 25,
  thinking: 22,
  console_concern: 20,
  pat: 15,
  poke_cheek: 15,
  tail_flick: 15,
  waiting_perk: 10,
};

export interface QueuedClipStep {
  clip: string;
  speedMul: number;
}

const EXIT_CLIP_OF: Partial<Record<PetMotionState, string>> = {
  typing: 'typing_end',
  peeking: 'peeking_end',
  dancing: 'dancing_end',
  cooldown: 'cooldown_end',
  browsing: 'browsing_end',
  sleepy: 'sleepy_end',
  lifted: 'land_bounce',
  walking: 'walk_end',
  thinking: 'thinking_end',
  magic_cast: 'magic_cast_end',
  happy: 'happy_end',
};

const ENTRY_CLIP_OF: Partial<Record<PetMotionState, string>> = {
  typing: 'typing_start',
  peeking: 'peeking_start',
  dancing: 'dancing_start',
  browsing: 'browsing_start',
  sleepy: 'sleepy_start',
  lifted: 'lifted_start',
  walking: 'walk_start',
  thinking: 'thinking_start',
  magic_cast: 'magic_cast_start',
  happy: 'happy_start',
};

export const LOOP_CLIP_OF: Record<PetMotionState, string> = {
  idle: 'idle_loop',
  typing: 'typing_loop',
  peeking: 'peeking_loop',
  dancing: 'dancing_loop',
  cooldown: 'cooldown_loop',
  browsing: 'browsing_loop',
  fidget: 'fidget_single',
  sleepy: 'sleepy_loop',
  pat: 'pat_single',
  poke_cheek: 'poke_cheek_single',
  tail_flick: 'tail_flick_single',
  dizzy: 'dizzy_single',
  lifted: 'lifted_loop',
  walking: 'walk_loop',
  edge_peek: 'edge_peek_single',
  inspire_nod: 'inspire_nod_single',
  combo_cheer: 'combo_cheer_single',
  wake_blink: 'sleepy_pop_wake_single',
  thinking: 'thinking_loop',
  magic_cast: 'magic_cast_loop',
  happy: 'happy_loop',
  wave_hello: 'wave_hello_single',
  stretch_break: 'stretch_break_single',
  sip_cocoa: 'sip_cocoa_single',
  groom_ear: 'groom_ear_single',
  waiting_perk: 'waiting_perk_loop',
  console_concern: 'console_concern_single',
};

export const ONE_SHOT_STATES = new Set<PetMotionState>([
  'fidget',
  'pat',
  'poke_cheek',
  'tail_flick',
  'dizzy',
  'edge_peek',
  'inspire_nod',
  'combo_cheer',
  'wake_blink',
  'wave_hello',
  'stretch_break',
  'sip_cocoa',
  'groom_ear',
  'console_concern',
]);

export function getMotionPriority(state: PetMotionState): MotionPriorityLevel {
  return STATE_PRIORITY[state] ?? MotionPriority.P0_AMBIENT;
}

export interface TransitionPlan {
  queue: QueuedClipStep[];
  preemptImmediate: boolean;
  impulseBounce: number;
}

/**
 * 分层抢占过渡队列规划器：
 * - 高优先级抢占低优先级（或进入显式触碰/拖拽反馈）时，0ms 跳过旧状态的 `EXIT_CLIP`（仅保留拎起松手 `lifted -> *` 的落地软弹 `land_bounce`），
 *   并在首帧注入微压缩放脉冲 `impulseBounce`，实现 <=16.7ms 首帧视觉确认；
 * - 平级或自然回落（如 `typing -> idle`、`peeking -> idle`）保留柔和收尾过渡帧，兼顾丝滑度。
 */
export function planPreemptiveTransition(
  fromState: PetMotionState,
  toState: PetMotionState
): TransitionPlan {
  if (fromState === toState) {
    return { queue: [], preemptImmediate: false, impulseBounce: 0 };
  }

  const fromPrio = getMotionPriority(fromState);
  const toPrio = getMotionPriority(toState);
  const preemptImmediate =
    toPrio > fromPrio ||
    (toPrio === MotionPriority.P2_EXPLICIT &&
      (P2_SUB_RANK[toState] ?? 0) > (P2_SUB_RANK[fromState] ?? 0));

  const impulseBounce =
    toPrio >= MotionPriority.P3_DRAG
      ? 0.024
      : toPrio === MotionPriority.P2_EXPLICIT
        ? 0.02
        : toPrio > fromPrio
          ? 0.015
          : 0.01;

  // 专属无缝桥接剪辑
  if (fromState === 'typing' && toState === 'peeking') {
    return {
      queue: [
        { clip: 'typing_to_peeking', speedMul: 1.2 },
        { clip: 'peeking_loop', speedMul: 1.0 },
      ],
      preemptImmediate: true,
      impulseBounce: 0.014,
    };
  }
  if (fromState === 'typing' && toState === 'dancing') {
    return {
      queue: [
        { clip: 'typing_to_dancing', speedMul: 1.0 },
        { clip: 'dancing_loop', speedMul: 1.0 },
      ],
      preemptImmediate: false,
      impulseBounce: 0.012,
    };
  }
  if (fromState === 'peeking' && toState === 'dancing') {
    return {
      queue: [
        { clip: 'peeking_to_dancing', speedMul: 1.0 },
        { clip: 'dancing_loop', speedMul: 1.0 },
      ],
      preemptImmediate: false,
      impulseBounce: 0.012,
    };
  }
  if (fromState === 'typing' && toState === 'cooldown') {
    return {
      queue: [
        { clip: 'typing_to_cooldown', speedMul: 1.0 },
        { clip: 'cooldown_loop', speedMul: 1.0 },
      ],
      preemptImmediate: false,
      impulseBounce: 0,
    };
  }
  if (fromState === 'dancing' && toState === 'cooldown') {
    return {
      queue: [
        { clip: 'dancing_to_cooldown', speedMul: 1.0 },
        { clip: 'cooldown_loop', speedMul: 1.0 },
      ],
      preemptImmediate: false,
      impulseBounce: 0,
    };
  }
  if (fromState === 'thinking' && toState === 'happy') {
    return {
      queue: [
        { clip: 'thinking_to_happy', speedMul: 1.0 },
        { clip: 'happy_loop', speedMul: 1.0 },
      ],
      preemptImmediate: true,
      impulseBounce: 0.018,
    };
  }
  if (fromState === 'magic_cast' && toState === 'happy') {
    return {
      queue: [
        { clip: 'magic_cast_to_happy', speedMul: 1.0 },
        { clip: 'happy_loop', speedMul: 1.0 },
      ],
      preemptImmediate: true,
      impulseBounce: 0.02,
    };
  }

  const speedMul =
    toState === 'peeking' ? 1.12 : toState === 'typing' ? 1.35 : 1.0;
  const queue: QueuedClipStep[] = [];

  // 仅在非高优抢占（自然收尾）或从悬空拖拽落地 (`lifted -> *`) 时插入退场剪辑
  const keepExitClip = !preemptImmediate || fromState === 'lifted';
  const exitClip = keepExitClip ? EXIT_CLIP_OF[fromState] : undefined;
  if (exitClip) {
    queue.push({ clip: exitClip, speedMul });
  }

  if (ONE_SHOT_STATES.has(toState)) {
    queue.push({ clip: LOOP_CLIP_OF[toState], speedMul: 1.0 });
    queue.push({ clip: 'idle_loop', speedMul: 1.0 });
    return { queue, preemptImmediate, impulseBounce };
  }

  const entryClip = ENTRY_CLIP_OF[toState];
  if (entryClip) {
    queue.push({ clip: entryClip, speedMul });
  }
  queue.push({ clip: LOOP_CLIP_OF[toState], speedMul: 1.0 });
  return { queue, preemptImmediate, impulseBounce };
}

export interface OverrideRequestOutcome {
  accepted: boolean;
  restartClip: boolean;
  effectiveState: PetMotionState;
  token: number;
  impulseBounce: number;
}

interface ActiveOverrideLease {
  state: PetMotionState;
  priority: MotionPriorityLevel;
  subRank: number;
  startedAtMs: number;
  expiresAtMs: number;
  token: number;
}

/**
 * 权威分层动作仲裁器（根除 `prevRustStateRef` + `setTimeout` 竞态回闪旧状态问题）：
 * - 独立维护底层实时状态 `baseState` 与带租约令牌的临时覆盖槽 `lease`；
 * - 租约到期或被取消时始终回落至最新实时 `baseState`，绝不回闪几秒前的过期快照；
 * - 同级高频连点在 `90ms` 承诺窗内续期租约并触发叠加层微弹，不重置序列帧第 0 帧（防前两帧抽搐）。
 */
export class PreemptiveMotionArbitrator {
  private baseState: PetMotionState = 'idle';
  private lease: ActiveOverrideLease | null = null;
  private nextToken = 1;

  setBaseState(nextBase: PetMotionState, nowMs: number): PetMotionState {
    this.expireIfNeeded(nowMs);
    this.baseState = nextBase;
    if (this.lease) {
      const basePrio = getMotionPriority(nextBase);
      // 贴墙扒边态或更高优先级底层状态直接接管空间姿态
      if (nextBase === 'peeking' || basePrio > this.lease.priority) {
        this.lease = null;
      }
    }
    return this.current(nowMs);
  }

  requestOverride(
    target: PetMotionState,
    holdMs: number,
    nowMs: number
  ): OverrideRequestOutcome {
    this.expireIfNeeded(nowMs);
    const targetPrio = getMotionPriority(target);
    const targetSub = P2_SUB_RANK[target] ?? 0;

    // 贴墙态下不覆盖为桌面全身动作（由贴墙施法/表情/手势/粒子叠加层承载反馈）
    if (this.baseState === 'peeking' && target !== 'lifted' && target !== 'peeking') {
      return {
        accepted: false,
        restartClip: false,
        effectiveState: 'peeking',
        token: this.lease?.token ?? 0,
        impulseBounce: 0.018,
      };
    }

    if (this.lease) {
      // 低优先级不得打断高优先级活跃租约
      if (targetPrio < this.lease.priority) {
        return {
          accepted: false,
          restartClip: false,
          effectiveState: this.lease.state,
          token: this.lease.token,
          impulseBounce: 0,
        };
      }
      // 同优先级且子秩未升阶：在 90ms 最小驻留窗内仅续期并叠加弹性脉冲，不重置第 0 帧
      const elapsed = nowMs - this.lease.startedAtMs;
      if (
        targetPrio === this.lease.priority &&
        targetSub <= this.lease.subRank &&
        elapsed < SAME_TIER_COMMITMENT_MS
      ) {
        const token = ++this.nextToken;
        this.lease.expiresAtMs = Math.max(this.lease.expiresAtMs, nowMs + holdMs);
        this.lease.token = token;
        return {
          accepted: true,
          restartClip: false,
          effectiveState: this.lease.state,
          token,
          impulseBounce: 0.018,
        };
      }
    }

    const token = ++this.nextToken;
    this.lease = {
      state: target,
      priority: targetPrio,
      subRank: targetSub,
      startedAtMs: nowMs,
      expiresAtMs: nowMs + Math.max(16, holdMs),
      token,
    };
    return {
      accepted: true,
      restartClip: true,
      effectiveState: target,
      token,
      impulseBounce: targetPrio >= MotionPriority.P2_EXPLICIT ? 0.02 : 0.014,
    };
  }

  completeToken(token: number, nowMs: number): PetMotionState {
    if (this.lease && this.lease.token === token) {
      this.lease = null;
    }
    this.expireIfNeeded(nowMs);
    return this.current(nowMs);
  }

  cancelBelowOrEqual(maxPriority: MotionPriorityLevel, nowMs: number): PetMotionState {
    this.expireIfNeeded(nowMs);
    if (this.lease && this.lease.priority <= maxPriority) {
      this.lease = null;
    }
    return this.current(nowMs);
  }

  clearAll(): PetMotionState {
    this.lease = null;
    return this.baseState;
  }

  current(nowMs: number): PetMotionState {
    this.expireIfNeeded(nowMs);
    return this.lease ? this.lease.state : this.baseState;
  }

  hasActiveLease(nowMs: number): boolean {
    this.expireIfNeeded(nowMs);
    return this.lease !== null;
  }

  private expireIfNeeded(nowMs: number): void {
    if (this.lease && nowMs >= this.lease.expiresAtMs) {
      this.lease = null;
    }
  }
}

/**
 * 异步图集首帧防吞帧门控：
 * 当切入尚未完成 `ImageBitmap` 异步解码的短过渡或单次剪辑时，
 * 在 `maxHoldMs`（默认 420ms）宽限期内冻结 `frameFloat` 在第 0 帧并保持上一有效画面，
 * 根除 200~360ms 短剪辑（如 `land_bounce`、`thinking_to_happy`、`*_start`）在解码期间被空白跑完的问题。
 */
export const MAX_ASYNC_CLIP_DECODE_HOLD_MS = 420;

export function shouldHoldClipFrameWhileLoading(params: {
  sheetReady: boolean;
  clipWaitMs: number;
  maxHoldMs?: number;
}): boolean {
  if (params.sheetReady) return false;
  const limit = params.maxHoldMs ?? MAX_ASYNC_CLIP_DECODE_HOLD_MS;
  return params.clipWaitMs >= 0 && params.clipWaitMs < limit;
}

/**
 * 动态渲染帧率升档门控：
 * - `reducedMotion`: 8fps (125ms)
 * - 活跃动画、状态过渡或连续几何物理变换激活期：统一对齐 60fps VSync (16.67ms)，
 *   彻底根除 30Hz 门控采样 16/18/20/22/24/28fps 动画造成的长短帧 Pulldown 顿挫；
 *   配合 `SenaCharacter` 的 `lastPaintedSig` 签名短路，未换帧时零 Canvas 重绘开销
 * - 静态低频循环（`idle_loop` / `sleepy_loop` 无物理与粒子）：回落至 15fps (66.67ms) 保持极低功耗
 */
export function selectTargetFrameStepMs(params: {
  reducedMotion: boolean;
  continuousTransformActive: boolean;
  quietLowFpsLoop: boolean;
}): number {
  if (params.reducedMotion) return 125;
  if (params.continuousTransformActive) return 1000 / 60;
  if (params.quietLowFpsLoop) return 1000 / 15;
  return 1000 / 60;
}

/** 抢占式剪辑切换与非相邻帧跳转的不透明核微叠化时长（毫秒） */
export const MICRO_CROSSFADE_DURATION_MS = 72;

/**
 * 计算双姿态微叠化（Opaque-Core Micro-Crossfade）的不透明度权重：
 * 传统线性叠化 (`1 - t` 与 `t`) 在 `t = 0.5` 时合成不透明度会跌至 `1 - 0.5 * 0.5 = 0.75`，导致角色躯干短暂半透明漏出桌面壁纸。
 * 本算法采用分段包络：前半程保持旧姿态满不透明垫底、新姿态快速浮现，后半程新姿态锁死满不透明、旧姿态残影平滑收拢，
 * 确保任意时刻重叠核心区合成不透明度恒高于 `97.3%`，同时丝滑消除四肢/狐耳抢占切帧硬跳！
 */
export function computeOpaqueCrossfadeWeights(progress01: number): {
  outgoingAlpha: number;
  incomingAlpha: number;
} {
  if (!Number.isFinite(progress01) || progress01 <= 0) {
    return { outgoingAlpha: 1, incomingAlpha: 0 };
  }
  if (progress01 >= 1) {
    return { outgoingAlpha: 0, incomingAlpha: 1 };
  }
  const outgoingAlpha =
    progress01 <= 0.45 ? 1 : Math.max(0, (1 - progress01) / 0.55);
  const incomingAlpha = Math.min(1, progress01 / 0.65);
  return { outgoingAlpha, incomingAlpha };
}
