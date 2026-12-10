import type { PetMotionState } from './types.ts';

/**
 * 四级抢占优先级（Hierarchical Motion Priority）：
 * P3 物理拖拽 > P2 显式交互与施法反馈 > P1 键盘/贴墙活跃伴随 > P0 桌面空闲生活与微待机层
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

/**
 * 桌面清醒待机微动作基础候选序列（已移除 `catch_star`，避免大白天随机摘星违和）：
 * 实际触发时由 `selectContextualAmbientIdlePose` 结合时段与近期进餐饱腹窗做场景过滤。
 */
export const AMBIENT_IDLE_ROTATION: readonly {
  state: PetMotionState;
  holdMs: number;
}[] = [
  { state: 'groom_ear', holdMs: 1850 },
  { state: 'stretch_break', holdMs: 2250 },
  { state: 'read_book', holdMs: 2880 },
  { state: 'sip_cocoa', holdMs: 2650 },
];

/** 饱腹/刚品完茶后抑制随机喝热可可的静默间隔（20 分钟） */
export const AMBIENT_BEVERAGE_AFTER_MEAL_COOLDOWN_MS = 20 * 60 * 1000;

export interface AmbientIdleSelectionContext {
  cursor: number;
  /** 本地小时 [0, 23] */
  hourOfDay: number;
  /** 距离最近一次三餐或下午茶结束的毫秒数（从未发生传 Infinity） */
  msSinceLastDiningOrTea?: number;
  /** 当前是否处于尚未完成的用餐/品茶主窗口 */
  blockBeverageNow?: boolean;
}

/**
 * 场景感知型桌面微待机选择器：
 * - `groom_ear` / `stretch_break`：全天清醒桌面均可自然触发；
 * - `read_book`：仅在 `07:00–22:00` 清醒研读时段触发，深夜 `22:00–07:00` 困倦期绝不亢奋翻书冒灵光星；
 * - `sip_cocoa`：仅在 `09:30–22:00` 非饭点、且距上次三餐/下午茶至少满 20 分钟时触发，杜绝刚喝完牛奶/热汤转头又灌热可可；
 * - `catch_star`：严格限定于「高强度心流收尾 (`dancing -> cooldown -> idle`)」与「21:30–22:30 睡前观星」，绝不在白天随机轮播。
 */
export function selectContextualAmbientIdlePose(
  ctx: AmbientIdleSelectionContext
): {
  step: { state: PetMotionState; holdMs: number };
  nextCursor: number;
} {
  const len = AMBIENT_IDLE_ROTATION.length;
  const start = ((Math.floor(ctx.cursor) % len) + len) % len;
  const msSinceMeal = ctx.msSinceLastDiningOrTea ?? Number.POSITIVE_INFINITY;
  const hour = ((Math.floor(ctx.hourOfDay) % 24) + 24) % 24;

  for (let offset = 0; offset < len; offset++) {
    const idx = (start + offset) % len;
    const candidate = AMBIENT_IDLE_ROTATION[idx];
    if (candidate.state === 'read_book') {
      if (hour < 7 || hour >= 22) continue;
    } else if (candidate.state === 'sip_cocoa') {
      if (
        hour < 9 ||
        hour >= 22 ||
        ctx.blockBeverageNow ||
        msSinceMeal < AMBIENT_BEVERAGE_AFTER_MEAL_COOLDOWN_MS
      ) {
        continue;
      }
    }
    return {
      step: candidate,
      nextCursor: idx + 1,
    };
  }

  return {
    step: AMBIENT_IDLE_ROTATION[0],
    nextCursor: start + 1,
  };
}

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
  read_book: MotionPriority.P0_AMBIENT,
  catch_star: MotionPriority.P0_AMBIENT,
  rest_morning_wake: MotionPriority.P0_AMBIENT,
  rest_breakfast: MotionPriority.P0_AMBIENT,
  rest_noon_meal: MotionPriority.P0_AMBIENT,
  rest_afternoon_tea: MotionPriority.P0_AMBIENT,
  rest_evening_dinner: MotionPriority.P0_AMBIENT,
  rest_bedtime_sleep: MotionPriority.P0_AMBIENT,
  rest_bedtime_toss: MotionPriority.P0_AMBIENT,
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

/**
 * P0 生活与环境层四阶内部子秩（彻底消除普通 52s 微待机与一日三餐/晨起/深睡平权互抢的问题）：
 * - P0.4 (40..45) 昼夜生物钟边界：晨起醒神 (45) > 熟睡翻身 (43) > 深夜盖被熟睡 (42)
 * - P0.3 (35)     一日三餐正餐：早餐 / 午餐 / 晚餐 (35，时段严格错开)
 * - P0.2 (24..28) 情境仪式与时段雅趣：心流摘星/夜空许愿 (28) > 午后品茶 (26) > 伴读翻书 (24)
 * - P0.1 (0..18)  日常轻量微待机：挥手问好 (18) > 灵光点头/探头 (16) > 漫步 (14) > 理耳/伸展/可可 (12) > 打盹/抖耳 (5) > 基础待机 (0)
 */
export const P0_SUB_RANK: Partial<Record<PetMotionState, number>> = {
  rest_morning_wake: 45,
  rest_bedtime_toss: 43,
  rest_bedtime_sleep: 42,
  rest_breakfast: 35,
  rest_noon_meal: 35,
  rest_evening_dinner: 35,
  catch_star: 28,
  rest_afternoon_tea: 26,
  read_book: 24,
  wave_hello: 18,
  inspire_nod: 16,
  edge_peek: 16,
  walking: 14,
  groom_ear: 12,
  stretch_break: 12,
  sip_cocoa: 12,
  sleepy: 5,
  fidget: 5,
  idle: 0,
};

export function getMotionSubRank(state: PetMotionState): number {
  const prio = STATE_PRIORITY[state] ?? MotionPriority.P0_AMBIENT;
  if (prio === MotionPriority.P2_EXPLICIT) {
    return P2_SUB_RANK[state] ?? 0;
  }
  if (prio === MotionPriority.P0_AMBIENT) {
    return P0_SUB_RANK[state] ?? 0;
  }
  return 0;
}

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
  rest_breakfast: 'breakfast_meal_end',
  rest_noon_meal: 'noon_meal_end',
  rest_evening_dinner: 'evening_dinner_end',
  rest_bedtime_sleep: 'bedtime_quilt_end',
  rest_bedtime_toss: 'bedtime_quilt_end',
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
  rest_breakfast: 'breakfast_meal_start',
  rest_noon_meal: 'noon_meal_start',
  rest_evening_dinner: 'evening_dinner_start',
  rest_bedtime_sleep: 'bedtime_quilt_start',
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
  read_book: 'read_book_single',
  catch_star: 'catch_star_single',
  rest_morning_wake: 'morning_wake_single',
  rest_breakfast: 'breakfast_meal_loop',
  rest_noon_meal: 'noon_meal_loop',
  rest_afternoon_tea: 'afternoon_tea_single',
  rest_evening_dinner: 'evening_dinner_loop',
  rest_bedtime_sleep: 'bedtime_quilt_loop',
  rest_bedtime_toss: 'bedtime_toss_single',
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
  'read_book',
  'catch_star',
  'rest_morning_wake',
  'rest_afternoon_tea',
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
 * - 平级或生活态自然交接（如 `typing -> idle`、`rest_bedtime_sleep -> rest_morning_wake` 掀被晨醒）保留收尾过渡帧，零跳帧丝滑衔接。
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
  // 夜间盖被睡眠 <-> 被窝翻身无缝衔接（严禁中途掀被起身回到站姿 idle_loop）
  if (fromState === 'rest_bedtime_sleep' && toState === 'rest_bedtime_toss') {
    return {
      queue: [
        { clip: 'bedtime_toss_single', speedMul: 1.0 },
        { clip: 'bedtime_quilt_loop', speedMul: 1.0 },
      ],
      preemptImmediate: false,
      impulseBounce: 0.006,
    };
  }
  if (fromState === 'rest_bedtime_toss' && toState === 'rest_bedtime_sleep') {
    return {
      queue: [{ clip: 'bedtime_quilt_loop', speedMul: 1.0 }],
      preemptImmediate: false,
      impulseBounce: 0,
    };
  }

  const speedMul =
    toState === 'peeking' ? 1.12 : toState === 'typing' ? 1.35 : 1.0;
  const queue: QueuedClipStep[] = [];

  // 仅在非高优抢占（自然收尾/掀被晨醒）或从悬空拖拽落地 (`lifted -> *`) 时插入退场剪辑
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
 * 权威分层动作仲裁器：
 * - 独立维护底层实时状态 `baseState` 与带租约令牌的临时覆盖槽 `lease`；
 * - 在 P0 生活层严格校验 `P0_SUB_RANK`，杜绝低阶微待机（如理耳毛/剪贴板点头）打断正在进行的一日三餐、晨起或深睡；
 * - 同级高频连点在 `90ms` 承诺窗内续期租约并触发叠加层微弹，不重置序列帧第 0 帧。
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
    const targetSub = getMotionSubRank(target);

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
      // 低优先级（或 P0 层内低子秩微待机）不得打断高优先级（或 P0 高阶三餐/晨起/深睡）活跃租约
      if (
        targetPrio < this.lease.priority ||
        (targetPrio === this.lease.priority &&
          targetPrio === MotionPriority.P0_AMBIENT &&
          targetSub < this.lease.subRank)
      ) {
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
 * 异步图集首帧防吞帧门控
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

export const MICRO_CROSSFADE_DURATION_MS = 72;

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
