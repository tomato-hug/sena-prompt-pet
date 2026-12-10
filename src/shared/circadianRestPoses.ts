import type { PetMotionState } from './types.ts';

/** 本地热插拔特性开关存储键（支持 `'0'` / `'false'` 一键禁用回退至传统行为） */
export const CIRCADIAN_REST_STORAGE_KEY = 'sena_circadian_rest_v1';

/** 每日作息与一日三餐持久化账本键（跨页面刷新/客户端重启保持「每天一次」语义不破功） */
export const CIRCADIAN_DAILY_LEDGER_STORAGE_KEY = 'sena_circadian_daily_ledger_v1';

export type CircadianRestPoseId =
  | 'rest_morning_wake'
  | 'rest_breakfast'
  | 'rest_noon_meal'
  | 'rest_afternoon_tea'
  | 'rest_evening_dinner'
  | 'read_book'
  | 'catch_star'
  | 'rest_bedtime_sleep'
  | 'rest_bedtime_toss';

export type CircadianRestRuleId =
  | 'morning_wake'
  | 'breakfast_meal'
  | 'noon_meal'
  | 'afternoon_tea'
  | 'evening_dinner'
  | 'night_study'
  | 'night_wish_star'
  | 'bedtime_sleep';

export type CircadianRestBubbleKey =
  | 'bubbleRestMorningWake'
  | 'bubbleRestBreakfast'
  | 'bubbleRestNoonMeal'
  | 'bubbleRestAfternoonTea'
  | 'bubbleRestEveningDinner'
  | 'bubbleRestNightStudy'
  | 'bubbleRestNightWishStar'
  | 'bubbleRestBedtimeSleep';

/**
 * 三类严格贴合真实生活逻辑的作息触发模式：
 * - `daily_once`：每日一次（按本地自然日 `YYYY-MM-DD` 落盘，如早起伸懒腰、下午喝茶、晚间静读、睡前观星；播完当天绝不重复）；
 * - `daily_meal`：每日一餐（早/午/晚三餐一天各吃一顿完整正餐；若刚端起未吃满 `minCompleteMs` 被打字打断，停手后允许静默续吃完一次，吃饱后当日不再重复端碗）；
 * - `night_sustained`：跨零点夜间持续安睡（需深夜长空闲 `>= 90s` 或已入 `sleepy` 困倦态才拉被入睡，睡眠中每 65–95s 柔和翻身，跨 06:00 自动掀被衔接晨起）。
 */
export type CircadianRestMode = 'daily_once' | 'daily_meal' | 'night_sustained';

export const CIRCADIAN_REST_POSES: readonly CircadianRestPoseId[] = [
  'rest_morning_wake',
  'rest_breakfast',
  'rest_noon_meal',
  'rest_afternoon_tea',
  'rest_evening_dinner',
  'read_book',
  'catch_star',
  'rest_bedtime_sleep',
  'rest_bedtime_toss',
] as const;

const CIRCADIAN_REST_POSE_SET = new Set<string>(CIRCADIAN_REST_POSES);

/** 仅由时段调度器独占驱动的专属休息姿态（不含可由浏览/心流事件复用的 `read_book` / `catch_star`） */
const EXCLUSIVE_CIRCADIAN_POSE_SET = new Set<string>([
  'rest_morning_wake',
  'rest_breakfast',
  'rest_noon_meal',
  'rest_afternoon_tea',
  'rest_evening_dinner',
  'rest_bedtime_sleep',
  'rest_bedtime_toss',
]);

export function isCircadianRestState(
  state: PetMotionState | string
): state is CircadianRestPoseId {
  return CIRCADIAN_REST_POSE_SET.has(state);
}

export function isExclusiveCircadianRestState(
  state: PetMotionState | string
): boolean {
  return EXCLUSIVE_CIRCADIAN_POSE_SET.has(state);
}

export function isBedtimeQuiltState(state: PetMotionState | string): boolean {
  return state === 'rest_bedtime_sleep' || state === 'rest_bedtime_toss';
}

export interface CircadianRestRule {
  id: CircadianRestRuleId;
  pose: Exclude<CircadianRestPoseId, 'rest_bedtime_toss'>;
  /** 起始分钟 [0, 1439]，例如 22:30 = 1350 */
  startMinute: number;
  /** 结束分钟 [0, 1439]（左闭右开）；当 startMinute > endMinute 时自动按跨零点窗口判定 */
  endMinute: number;
  /**
   * 生物钟语义优先级（分层清晰）：
   * 100 晨起生物钟起点 > 90 深夜安睡 > 80 一日三餐正餐 > 60 午后品茶 > 58 睡前观星 > 55 晚间静读
   */
  priority: number;
  mode: CircadianRestMode;
  /** 清醒 `idle` / `fidget` 下触发所需最小桌面空闲秒数 */
  minIdleSecs: number;
  /** 底层已处于 `sleepy` 困倦态时接管入睡的最小空闲秒数（仅 `night_sustained` 使用） */
  sleepyTakeoverMinIdleSecs?: number;
  /** 单次进入完整播放驻留毫秒数 */
  holdMs: number;
  /** 判定该次动作/正餐「已有效完成」的累计最小时长（毫秒）；未满即被打断时允许同日续完 */
  minCompleteMs?: number;
  /** `daily_meal` / `daily_once` 被打断后同日最多允许补播/续餐次数（默认 1 次，防止碎片化反复端碗） */
  maxResumesPerDay?: number;
  /** 被用户打字/触碰/拖拽打断后的退避冷却毫秒数 */
  interruptCooldownMs: number;
  /** 同日因果前置规则（如 `breakfast_meal` 要求今日 `morning_wake` 已先完成） */
  prerequisiteRuleId?: CircadianRestRuleId;
  /** 前置规则完成后的最小自然缓冲间隔（毫秒，如早起伸完懒腰至少隔 45s 再吃早饭） */
  minGapAfterPrerequisiteMs?: number;
  /** 是否属于饮食/茶饮动作（完成后 20 分钟内抑制随机待机喝热可可） */
  isDiningOrBeverage?: boolean;
  /** 首次进入该日/该夜周期时展示的气泡文案字典键 */
  bubbleKey: CircadianRestBubbleKey;
  /** 睡眠态专属子动作（盖被翻身） */
  tossPose?: 'rest_bedtime_toss';
  /** 翻身触发间隔区间 [minMs, maxMs] */
  tossIntervalRangeMs?: readonly [number, number];
  /** 单次翻身动画时长（毫秒） */
  tossHoldMs?: number;
}

/** 掀被退场 (`bedtime_quilt_end` 1000ms) + 晨起伸懒腰 (`morning_wake_single` 2500ms) 无缝联播驻留时长 */
export const WAKE_FROM_QUILT_HOLD_MS = 3620;

export const DEFAULT_CIRCADIAN_REST_RULES: readonly CircadianRestRule[] = [
  {
    // 全天生活作息起点：每天严格仅触发 1 次（06:00 从被窝自然掀被醒来，或 06:00–10:00 当日首次开机空闲醒神）
    id: 'morning_wake',
    pose: 'rest_morning_wake',
    startMinute: 6 * 60, // 06:00
    endMinute: 10 * 60, // 10:00
    priority: 100,
    mode: 'daily_once',
    minIdleSecs: 8,
    holdMs: 2620,
    minCompleteMs: 1600,
    maxResumesPerDay: 1,
    interruptCooldownMs: 60_000,
    bubbleKey: 'bubbleRestMorningWake',
  },
  {
    // 深夜盖被安睡：需真正停手长空闲 >= 90s（或已入 sleepy 打盹 >= 20s）才铺被，杜绝深夜读文档停顿 20s 误钻被窝
    id: 'bedtime_sleep',
    pose: 'rest_bedtime_sleep',
    startMinute: 22 * 60 + 30, // 22:30
    endMinute: 6 * 60, // 06:00（跨零点）
    priority: 90,
    mode: 'night_sustained',
    minIdleSecs: 90,
    sleepyTakeoverMinIdleSecs: 20,
    holdMs: 45_000,
    interruptCooldownMs: 180_000,
    bubbleKey: 'bubbleRestBedtimeSleep',
    tossPose: 'rest_bedtime_toss',
    tossIntervalRangeMs: [65_000, 95_000],
    tossHoldMs: 1920,
  },
  {
    // 元气早餐：每天 1 顿，必须先完成今日早起醒神并间隔 >= 45s 后再从容用餐
    id: 'breakfast_meal',
    pose: 'rest_breakfast',
    startMinute: 7 * 60, // 07:00
    endMinute: 9 * 60 + 30, // 09:30
    priority: 80,
    mode: 'daily_meal',
    minIdleSecs: 25,
    holdMs: 24_000,
    minCompleteMs: 14_000,
    maxResumesPerDay: 1,
    interruptCooldownMs: 120_000,
    prerequisiteRuleId: 'morning_wake',
    minGapAfterPrerequisiteMs: 45_000,
    isDiningOrBeverage: true,
    bubbleKey: 'bubbleRestBreakfast',
  },
  {
    // 午间便当：每天 1 顿（11:30–13:30 停手休息 >= 25s 完整享用便当，未吃满被打断可续餐 1 次）
    id: 'noon_meal',
    pose: 'rest_noon_meal',
    startMinute: 11 * 60 + 30, // 11:30
    endMinute: 13 * 60 + 30, // 13:30
    priority: 80,
    mode: 'daily_meal',
    minIdleSecs: 25,
    holdMs: 25_000,
    minCompleteMs: 14_000,
    maxResumesPerDay: 1,
    interruptCooldownMs: 120_000,
    isDiningOrBeverage: true,
    bubbleKey: 'bubbleRestNoonMeal',
  },
  {
    // 暖心晚餐：每天 1 顿（18:00–20:00 停手休息 >= 25s 舀汤吹凉慢饮）
    id: 'evening_dinner',
    pose: 'rest_evening_dinner',
    startMinute: 18 * 60, // 18:00
    endMinute: 20 * 60, // 20:00
    priority: 80,
    mode: 'daily_meal',
    minIdleSecs: 25,
    holdMs: 26_000,
    minCompleteMs: 15_000,
    maxResumesPerDay: 1,
    interruptCooldownMs: 120_000,
    isDiningOrBeverage: true,
    bubbleKey: 'bubbleRestEveningDinner',
  },
  {
    // 午后品茗：每天 1 次（14:30–16:30 午后疲惫期空闲 >= 30s 捧茶托吹热气品茶）
    id: 'afternoon_tea',
    pose: 'rest_afternoon_tea',
    startMinute: 14 * 60 + 30, // 14:30
    endMinute: 16 * 60 + 30, // 16:30
    priority: 60,
    mode: 'daily_once',
    minIdleSecs: 30,
    holdMs: 2760,
    minCompleteMs: 1800,
    maxResumesPerDay: 1,
    interruptCooldownMs: 90_000,
    isDiningOrBeverage: true,
    bubbleKey: 'bubbleRestAfternoonTea',
  },
  {
    // 睡前观星深呼吸：每天 1 次（21:30–22:30 临睡前安静时段空闲 >= 45s 接星许愿放松）
    id: 'night_wish_star',
    pose: 'catch_star',
    startMinute: 21 * 60 + 30, // 21:30
    endMinute: 22 * 60 + 30, // 22:30
    priority: 58,
    mode: 'daily_once',
    minIdleSecs: 45,
    holdMs: 2760,
    minCompleteMs: 1850,
    maxResumesPerDay: 1,
    interruptCooldownMs: 90_000,
    bubbleKey: 'bubbleRestNightWishStar',
  },
  {
    // 晚间翻书静读：每天 1 次（20:00–21:30 晚饭后安静复盘时段空闲 >= 35s 展开腰间手账）
    id: 'night_study',
    pose: 'read_book',
    startMinute: 20 * 60, // 20:00
    endMinute: 21 * 60 + 30, // 21:30
    priority: 55,
    mode: 'daily_once',
    minIdleSecs: 35,
    holdMs: 2880,
    minCompleteMs: 1900,
    maxResumesPerDay: 1,
    interruptCooldownMs: 90_000,
    bubbleKey: 'bubbleRestNightStudy',
  },
] as const;

/**
 * 三级缺失资源优雅降级映射链
 */
export const REST_CLIP_FALLBACK_CHAIN: Readonly<Record<string, readonly string[]>> = {
  morning_wake_single: ['stretch_break_single', 'sleepy_pop_wake_single', 'idle_loop'],
  breakfast_meal_start: ['browsing_start', 'idle_loop'],
  breakfast_meal_loop: ['sip_cocoa_single', 'browsing_loop', 'idle_loop'],
  breakfast_meal_end: ['browsing_end', 'idle_loop'],
  noon_meal_start: ['browsing_start', 'idle_loop'],
  noon_meal_loop: ['sip_cocoa_single', 'browsing_loop', 'idle_loop'],
  noon_meal_end: ['browsing_end', 'idle_loop'],
  afternoon_tea_single: ['sip_cocoa_single', 'idle_loop'],
  evening_dinner_start: ['browsing_start', 'idle_loop'],
  evening_dinner_loop: ['sip_cocoa_single', 'browsing_loop', 'idle_loop'],
  evening_dinner_end: ['browsing_end', 'idle_loop'],
  read_book_single: ['inspire_nod_single', 'browsing_loop', 'idle_loop'],
  catch_star_single: ['stretch_break_single', 'inspire_nod_single', 'idle_loop'],
  bedtime_quilt_start: ['sleepy_start', 'idle_loop'],
  bedtime_quilt_loop: ['sleepy_loop', 'idle_loop'],
  bedtime_quilt_end: ['sleepy_end', 'idle_loop'],
  bedtime_toss_single: ['sleepy_loop', 'fidget_single', 'idle_loop'],
};

export function resolveAvailableRestClip(
  desiredClip: string,
  hasClip: (clipName: string) => boolean
): string {
  if (!desiredClip) return 'idle_loop';
  if (hasClip(desiredClip)) return desiredClip;
  const fallbacks = REST_CLIP_FALLBACK_CHAIN[desiredClip];
  if (fallbacks) {
    for (const candidate of fallbacks) {
      if (hasClip(candidate)) return candidate;
    }
  }
  return hasClip('idle_loop') ? 'idle_loop' : desiredClip;
}

export function isCircadianRestFeatureEnabled(
  prefFlag?: boolean,
  storageGetter?: (key: string) => string | null
): boolean {
  try {
    const getter =
      storageGetter ??
      (typeof window !== 'undefined' && window.localStorage
        ? (k: string) => window.localStorage.getItem(k)
        : undefined);
    const raw = getter?.(CIRCADIAN_REST_STORAGE_KEY)?.trim().toLowerCase();
    if (raw === '0' || raw === 'false' || raw === 'off') return false;
    if (raw === '1' || raw === 'true' || raw === 'on') return true;
  } catch {
    // 忽略受限沙箱环境下的 localStorage 读取错误
  }
  return prefFlag !== false;
}

export function setCircadianRestLocalSwitch(enabled: boolean | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (enabled === null) {
      window.localStorage.removeItem(CIRCADIAN_REST_STORAGE_KEY);
    } else {
      window.localStorage.setItem(CIRCADIAN_REST_STORAGE_KEY, enabled ? '1' : '0');
    }
  } catch {
    // Ignore storage write errors
  }
}

export function normalizeMinuteOfDay(minuteOfDay: number): number {
  if (!Number.isFinite(minuteOfDay)) return 0;
  return ((Math.floor(minuteOfDay) % 1440) + 1440) % 1440;
}

export function getMinuteOfDayFromDate(date: Date): number {
  return date.getHours() * 60 + date.getMinutes();
}

export function isMinuteInWindow(
  minuteOfDay: number,
  startMinute: number,
  endMinute: number
): boolean {
  const m = normalizeMinuteOfDay(minuteOfDay);
  const start = normalizeMinuteOfDay(startMinute);
  const end = normalizeMinuteOfDay(endMinute);
  if (start === end) return true;
  if (start < end) {
    return m >= start && m < end;
  }
  return m >= start || m < end;
}

export function formatLocalDay(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 计算规则的周期/自然日锚定键：
 * - 日间规则（`startMinute < endMinute`）：严格对应本地自然日 `YYYY-MM-DD:<ruleId>`，确保早起、一日三餐、下午茶严格「每天一次」；
 * - 跨零点夜间睡眠规则（`startMinute > endMinute`，如 `22:30–06:00`）：凌晨 `00:00..05:59` 锚定至入睡前一自然日，确保整夜跨零点共享同一睡眠周期。
 */
export function resolveRuleCycleKey(
  now: Date,
  rule: Pick<CircadianRestRule, 'id' | 'startMinute' | 'endMinute'>
): string {
  const minute = getMinuteOfDayFromDate(now);
  const start = normalizeMinuteOfDay(rule.startMinute);
  const end = normalizeMinuteOfDay(rule.endMinute);
  let anchorDate = now;
  if (start > end && minute < end) {
    anchorDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 1,
      12,
      0,
      0
    );
  }
  return `${formatLocalDay(anchorDate)}:${rule.id}`;
}

export interface CircadianStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

interface PersistedCycleEntry {
  bubbleShown: boolean;
  completed: boolean;
  completedAtMs: number;
  elapsedMs: number;
  interruptCount: number;
}

interface PersistedCircadianLedger {
  version: 1;
  lastDiningOrTeaAtMs: number;
  cycles: Record<string, PersistedCycleEntry>;
}

export interface CircadianRestEvalContext {
  now: Date;
  idleSecs: number;
  currentState: PetMotionState;
  hasHigherPriorityLease: boolean;
  perched: boolean;
  dragging: boolean;
  magicActive: boolean;
  dormantSilent: boolean;
  enabled: boolean;
}

export type CircadianRestDecision =
  | { action: 'none' }
  | {
      action: 'enter_pose';
      ruleId: CircadianRestRuleId;
      pose: Exclude<CircadianRestPoseId, 'rest_bedtime_toss'>;
      holdMs: number;
      bubbleKey: CircadianRestBubbleKey;
      showBubble: boolean;
      cycleKey: string;
    }
  | {
      action: 'sleep_toss';
      ruleId: CircadianRestRuleId;
      pose: 'rest_bedtime_toss';
      holdMs: number;
      resumePose: 'rest_bedtime_sleep';
      resumeHoldMs: number;
    }
  | {
      action: 'wake_to_morning';
      expiredRuleId: CircadianRestRuleId;
      ruleId: 'morning_wake';
      pose: 'rest_morning_wake';
      holdMs: number;
      bubbleKey: 'bubbleRestMorningWake';
      showBubble: boolean;
      cycleKey: string;
    }
  | {
      action: 'exit_expired_window';
      ruleId: CircadianRestRuleId;
    };

/**
 * 场景匹配型全天候作息与三餐调度器：
 * 1) 严格区分 `daily_once`（每天一次）、`daily_meal`（每天一顿完整正餐，早中断可静默续完一次）与 `night_sustained`（深夜长空闲持续安睡）；
 * 2) 本地自然日账本持久化（`localStorage`），即使重启应用或刷新窗口也绝不在同一天重复“第二次早起”或“吃第二顿午饭”；
 * 3) 支持因果前置链（早上必先 `morning_wake` 醒神，间隔 >= 45s 后再触发 `breakfast_meal`）与 `06:00` 掀被直接晨醒联动（`wake_to_morning`）。
 */
export class CircadianRestScheduler {
  private readonly rules: readonly CircadianRestRule[];
  private readonly rng: () => number;
  private readonly storage: CircadianStorageAdapter | undefined;
  private readonly cycleLedger = new Map<string, PersistedCycleEntry>();
  private readonly lastTriggeredAt = new Map<CircadianRestRuleId, number>();
  private readonly interruptBackoffUntil = new Map<CircadianRestRuleId, number>();
  private lastDiningOrTeaAtMs = 0;
  private activeRuleId: CircadianRestRuleId | null = null;
  private activeCycleKey: string | null = null;
  private activeEnteredAtMs = 0;
  private nextTossAtMs = 0;
  private tossEndAtMs = 0;

  constructor(
    rules: readonly CircadianRestRule[] = DEFAULT_CIRCADIAN_REST_RULES,
    options?: {
      rng?: () => number;
      storage?: CircadianStorageAdapter | null;
    }
  ) {
    this.rules = [...rules];
    this.rng = options?.rng ?? Math.random;
    this.storage =
      options && 'storage' in options
        ? (options.storage ?? undefined)
        : typeof window !== 'undefined' && window.localStorage
          ? window.localStorage
          : undefined;
    this.loadLedgerFromStorage();
  }

  getActiveRuleId(): CircadianRestRuleId | null {
    return this.activeRuleId;
  }

  getLastDiningOrTeaAtMs(): number {
    return this.lastDiningOrTeaAtMs;
  }

  hasVisitedCycle(cycleKey: string): boolean {
    return Boolean(this.cycleLedger.get(cycleKey)?.bubbleShown);
  }

  isCycleCompleted(cycleKey: string): boolean {
    return Boolean(this.cycleLedger.get(cycleKey)?.completed);
  }

  reset(): void {
    this.cycleLedger.clear();
    this.lastTriggeredAt.clear();
    this.interruptBackoffUntil.clear();
    this.lastDiningOrTeaAtMs = 0;
    this.activeRuleId = null;
    this.activeCycleKey = null;
    this.activeEnteredAtMs = 0;
    this.nextTossAtMs = 0;
    this.tossEndAtMs = 0;
    try {
      this.storage?.removeItem?.(CIRCADIAN_DAILY_LEDGER_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }

  private loadLedgerFromStorage(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(CIRCADIAN_DAILY_LEDGER_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedCircadianLedger>;
      if (parsed.version !== 1 || !parsed.cycles || typeof parsed.cycles !== 'object') {
        return;
      }
      if (
        typeof parsed.lastDiningOrTeaAtMs === 'number' &&
        Number.isFinite(parsed.lastDiningOrTeaAtMs)
      ) {
        this.lastDiningOrTeaAtMs = parsed.lastDiningOrTeaAtMs;
      }
      for (const [k, v] of Object.entries(parsed.cycles)) {
        if (!v || typeof v !== 'object') continue;
        this.cycleLedger.set(k, {
          bubbleShown: Boolean(v.bubbleShown),
          completed: Boolean(v.completed),
          completedAtMs: Number.isFinite(v.completedAtMs) ? v.completedAtMs : 0,
          elapsedMs: Number.isFinite(v.elapsedMs) ? v.elapsedMs : 0,
          interruptCount: Number.isFinite(v.interruptCount) ? v.interruptCount : 0,
        });
      }
    } catch {
      // ignore malformed storage data
    }
  }

  private saveLedgerToStorage(anchorNowMs?: number): void {
    if (!this.storage) return;
    try {
      // 自动修剪超过 4 天的旧自然日记录，保持 localStorage 极度精简
      let keepDates: Set<string> | null = null;
      if (anchorNowMs && Number.isFinite(anchorNowMs)) {
        keepDates = new Set<string>();
        for (let d = -3; d <= 1; d++) {
          keepDates.add(formatLocalDay(new Date(anchorNowMs + d * 86_400_000)));
        }
      }
      const cyclesObj: Record<string, PersistedCycleEntry> = {};
      for (const [k, v] of this.cycleLedger.entries()) {
        const dayPrefix = k.slice(0, 10);
        if (keepDates && /^\d{4}-\d{2}-\d{2}$/.test(dayPrefix) && !keepDates.has(dayPrefix)) {
          this.cycleLedger.delete(k);
          continue;
        }
        cyclesObj[k] = v;
      }
      const payload: PersistedCircadianLedger = {
        version: 1,
        lastDiningOrTeaAtMs: this.lastDiningOrTeaAtMs,
        cycles: cyclesObj,
      };
      this.storage.setItem(
        CIRCADIAN_DAILY_LEDGER_STORAGE_KEY,
        JSON.stringify(payload)
      );
    } catch {
      // ignore storage quota errors
    }
  }

  private getOrCreateCycleEntry(cycleKey: string): PersistedCycleEntry {
    let entry = this.cycleLedger.get(cycleKey);
    if (!entry) {
      entry = {
        bubbleShown: false,
        completed: false,
        completedAtMs: 0,
        elapsedMs: 0,
        interruptCount: 0,
      };
      this.cycleLedger.set(cycleKey, entry);
    }
    return entry;
  }

  private resolveMinCompleteMs(rule: CircadianRestRule): number {
    if (typeof rule.minCompleteMs === 'number' && rule.minCompleteMs > 0) {
      return rule.minCompleteMs;
    }
    return Math.round(rule.holdMs * 0.65);
  }

  /**
   * 当休息或进餐姿态被用户打字、触碰、拖拽或面板施法抢占打断时调用：
   * - 写入退避冷却窗；
   * - 若已累计播满 `minCompleteMs`（或已用尽同日补播/续餐次数），直接标记今日完成，不再反复碎触发；
   * - 若刚端起饭碗/刚伸懒腰即被打断，保留剩余时长供下次停手静默补完一次。
   */
  notifyInterrupted(nowMs: number, ruleId?: CircadianRestRuleId | null): void {
    const targetId = ruleId ?? this.activeRuleId;
    if (!targetId) return;
    const rule = this.rules.find((r) => r.id === targetId);
    if (rule && rule.interruptCooldownMs > 0) {
      this.interruptBackoffUntil.set(targetId, nowMs + rule.interruptCooldownMs);
    }

    if (
      rule &&
      this.activeRuleId === targetId &&
      this.activeCycleKey &&
      (rule.mode === 'daily_once' || rule.mode === 'daily_meal')
    ) {
      const entry = this.getOrCreateCycleEntry(this.activeCycleKey);
      const deltaMs =
        this.activeEnteredAtMs > 0 ? Math.max(0, nowMs - this.activeEnteredAtMs) : 0;
      entry.elapsedMs += deltaMs;
      entry.interruptCount += 1;
      const maxResumes = rule.maxResumesPerDay ?? 1;
      if (
        entry.elapsedMs >= this.resolveMinCompleteMs(rule) ||
        entry.interruptCount > maxResumes
      ) {
        entry.completed = true;
        entry.completedAtMs = nowMs;
        if (rule.isDiningOrBeverage) {
          this.lastDiningOrTeaAtMs = nowMs;
        }
      }
      this.saveLedgerToStorage(nowMs);
    }

    if (this.activeRuleId === targetId) {
      this.activeRuleId = null;
      this.activeCycleKey = null;
      this.activeEnteredAtMs = 0;
      this.nextTossAtMs = 0;
      this.tossEndAtMs = 0;
    }
  }

  /**
   * 当姿态租约自然播完到期时调用：对 `daily_once` 与 `daily_meal` 立即持久化标记该自然日已完成。
   */
  notifyLeaseCompletedNaturally(
    nowMs: number,
    ruleId?: CircadianRestRuleId | null
  ): void {
    const targetId = ruleId ?? this.activeRuleId;
    if (!targetId) return;
    const rule = this.rules.find((r) => r.id === targetId);
    if (rule) {
      const cycleKey =
        this.activeRuleId === targetId && this.activeCycleKey
          ? this.activeCycleKey
          : resolveRuleCycleKey(new Date(nowMs), rule);
      if (rule.mode === 'daily_once' || rule.mode === 'daily_meal') {
        const entry = this.getOrCreateCycleEntry(cycleKey);
        entry.bubbleShown = true;
        entry.completed = true;
        entry.completedAtMs = nowMs;
        entry.elapsedMs = Math.max(entry.elapsedMs, rule.holdMs);
      }
      if (rule.isDiningOrBeverage) {
        this.lastDiningOrTeaAtMs = nowMs;
      }
      this.saveLedgerToStorage(nowMs);
    }
    if (this.activeRuleId === targetId) {
      this.activeRuleId = null;
      this.activeCycleKey = null;
      this.activeEnteredAtMs = 0;
      this.nextTossAtMs = 0;
      this.tossEndAtMs = 0;
    }
  }

  private sampleTossDelayMs(rule: CircadianRestRule): number {
    const range = rule.tossIntervalRangeMs ?? [65_000, 95_000];
    const lo = Math.min(range[0], range[1]);
    const hi = Math.max(range[0], range[1]);
    const u = Math.max(0, Math.min(1, this.rng()));
    return Math.round(lo + (hi - lo) * u);
  }

  evaluate(ctx: CircadianRestEvalContext): CircadianRestDecision {
    const nowMs = ctx.now.getTime();
    if (!ctx.enabled) {
      if (this.activeRuleId && isCircadianRestState(ctx.currentState)) {
        const prevRule = this.activeRuleId;
        this.activeRuleId = null;
        this.activeCycleKey = null;
        this.activeEnteredAtMs = 0;
        this.nextTossAtMs = 0;
        this.tossEndAtMs = 0;
        return { action: 'exit_expired_window', ruleId: prevRule };
      }
      return { action: 'none' };
    }

    if (
      ctx.perched ||
      ctx.dragging ||
      ctx.magicActive ||
      ctx.dormantSilent
    ) {
      return { action: 'none' };
    }

    const minute = getMinuteOfDayFromDate(ctx.now);

    // 1) 若当前正处于由本调度器驱动的时段姿态中（或独占 `rest_*` 状态）：检查跨点结束、清晨掀被醒神联动或睡眠翻身
    const hasScheduledPoseActive =
      this.activeRuleId !== null
        ? isCircadianRestState(ctx.currentState)
        : isExclusiveCircadianRestState(ctx.currentState);

    if (hasScheduledPoseActive) {
      const currentRule =
        (this.activeRuleId
          ? this.rules.find((r) => r.id === this.activeRuleId)
          : undefined) ??
        this.rules.find(
          (r) => r.pose === ctx.currentState || r.tossPose === ctx.currentState
        );

      if (currentRule) {
        if (!isMinuteInWindow(minute, currentRule.startMinute, currentRule.endMinute)) {
          const expiredId = currentRule.id;

          // 清晨 06:00 睡眠窗口自然结束时：若当日早起规则处于窗口内且尚未完成，直接从被窝掀被无缝衔接晨起伸懒腰！
          if (currentRule.id === 'bedtime_sleep') {
            const morningRule = this.rules.find((r) => r.id === 'morning_wake');
            if (
              morningRule &&
              isMinuteInWindow(minute, morningRule.startMinute, morningRule.endMinute)
            ) {
              const morningKey = resolveRuleCycleKey(ctx.now, morningRule);
              const morningEntry = this.getOrCreateCycleEntry(morningKey);
              if (!morningEntry.completed) {
                const showBubble = !morningEntry.bubbleShown;
                morningEntry.bubbleShown = true;
                this.lastTriggeredAt.set(morningRule.id, nowMs);
                this.activeRuleId = morningRule.id;
                this.activeCycleKey = morningKey;
                this.activeEnteredAtMs = nowMs;
                this.nextTossAtMs = 0;
                this.tossEndAtMs = 0;
                this.saveLedgerToStorage(nowMs);
                return {
                  action: 'wake_to_morning',
                  expiredRuleId: expiredId,
                  ruleId: 'morning_wake',
                  pose: 'rest_morning_wake',
                  holdMs: WAKE_FROM_QUILT_HOLD_MS,
                  bubbleKey: 'bubbleRestMorningWake',
                  showBubble,
                  cycleKey: morningKey,
                };
              }
            }
          }

          this.activeRuleId = null;
          this.activeCycleKey = null;
          this.activeEnteredAtMs = 0;
          this.nextTossAtMs = 0;
          this.tossEndAtMs = 0;
          return { action: 'exit_expired_window', ruleId: expiredId };
        }

        if (
          ctx.currentState === 'rest_bedtime_sleep' &&
          currentRule.tossPose &&
          nowMs >= this.tossEndAtMs
        ) {
          if (this.nextTossAtMs <= 0) {
            this.nextTossAtMs = nowMs + this.sampleTossDelayMs(currentRule);
          } else if (nowMs >= this.nextTossAtMs) {
            const tossHoldMs = currentRule.tossHoldMs ?? 1920;
            this.tossEndAtMs = nowMs + tossHoldMs;
            this.nextTossAtMs = this.tossEndAtMs + this.sampleTossDelayMs(currentRule);
            return {
              action: 'sleep_toss',
              ruleId: currentRule.id,
              pose: currentRule.tossPose,
              holdMs: tossHoldMs,
              resumePose: 'rest_bedtime_sleep',
              resumeHoldMs: currentRule.holdMs,
            };
          }
        }
      }
      return { action: 'none' };
    }

    // 2) 非休息态下：仅允许在低优桌面空闲态（idle / sleepy / fidget）且无更高优先级活跃租约时触发
    if (
      ctx.hasHigherPriorityLease ||
      (ctx.currentState !== 'idle' &&
        ctx.currentState !== 'sleepy' &&
        ctx.currentState !== 'fidget')
    ) {
      return { action: 'none' };
    }

    // 3) 筛选满足时间窗、场景空闲阈值、每日一次完成度、因果前置规则与退避冷却的候选规则
    const candidates: Array<{
      rule: CircadianRestRule;
      cycleKey: string;
      entry: PersistedCycleEntry;
      effectiveHoldMs: number;
      lastTrig: number;
      orderIdx: number;
    }> = [];

    for (let i = 0; i < this.rules.length; i++) {
      const rule = this.rules[i];
      if (!isMinuteInWindow(minute, rule.startMinute, rule.endMinute)) continue;

      // 夜间深睡场景双门控：清醒态需长空闲 >= minIdleSecs (90s)，若已入 sleepy 困倦态仅需 sleepyTakeoverMinIdleSecs (20s)
      const requiredIdleSecs =
        rule.mode === 'night_sustained' &&
        ctx.currentState === 'sleepy' &&
        typeof rule.sleepyTakeoverMinIdleSecs === 'number'
          ? rule.sleepyTakeoverMinIdleSecs
          : rule.minIdleSecs;
      if (ctx.idleSecs < requiredIdleSecs) continue;

      // 日间非睡眠动作仅从清醒 idle/fidget 切入，不强行把正在打盹 (sleepy) 的角色拽起来看书/喝茶
      if (ctx.currentState === 'sleepy' && rule.mode !== 'night_sustained') {
        continue;
      }

      const backoffUntil = this.interruptBackoffUntil.get(rule.id) ?? 0;
      if (nowMs < backoffUntil) continue;

      const cycleKey = resolveRuleCycleKey(ctx.now, rule);
      const entry = this.getOrCreateCycleEntry(cycleKey);

      // 每日一次 / 每日一餐：当日一旦完成，全天绝不再触发第二次
      if (
        (rule.mode === 'daily_once' || rule.mode === 'daily_meal') &&
        entry.completed
      ) {
        continue;
      }

      // 同日因果前置检查（例如吃早饭前，今日必须先完成早起伸懒腰并经过自然缓冲间隔）
      if (rule.prerequisiteRuleId) {
        const prereqRule = this.rules.find((r) => r.id === rule.prerequisiteRuleId);
        if (prereqRule) {
          const prereqKey = resolveRuleCycleKey(ctx.now, prereqRule);
          const prereqEntry = this.cycleLedger.get(prereqKey);
          if (!prereqEntry?.completed) {
            continue;
          }
          const minGap = rule.minGapAfterPrerequisiteMs ?? 0;
          if (
            minGap > 0 &&
            prereqEntry.completedAtMs > 0 &&
            nowMs - prereqEntry.completedAtMs < minGap
          ) {
            continue;
          }
        }
      }

      // 若是每日一餐中途被打断后的续餐，按剩余未吃时长计算 holdMs（最短不少于 8s 以保证起止动作舒展）
      const effectiveHoldMs =
        rule.mode === 'daily_meal' && entry.elapsedMs > 0
          ? Math.max(8_000, rule.holdMs - entry.elapsedMs)
          : rule.holdMs;

      candidates.push({
        rule,
        cycleKey,
        entry,
        effectiveHoldMs,
        lastTrig: this.lastTriggeredAt.get(rule.id) ?? 0,
        orderIdx: i,
      });
    }

    if (candidates.length === 0) {
      return { action: 'none' };
    }

    // 4) 确定性优先级仲裁：priority 降序 -> 本周期尚未触发过优先 -> 距上次触发最久优先 -> 声明顺序
    candidates.sort((a, b) => {
      if (b.rule.priority !== a.rule.priority) {
        return b.rule.priority - a.rule.priority;
      }
      if (a.entry.bubbleShown !== b.entry.bubbleShown) {
        return a.entry.bubbleShown ? 1 : -1;
      }
      if (a.lastTrig !== b.lastTrig) {
        return a.lastTrig - b.lastTrig;
      }
      return a.orderIdx - b.orderIdx;
    });

    const winner = candidates[0];
    const showBubble = !winner.entry.bubbleShown;
    winner.entry.bubbleShown = true;
    this.lastTriggeredAt.set(winner.rule.id, nowMs);
    this.activeRuleId = winner.rule.id;
    this.activeCycleKey = winner.cycleKey;
    this.activeEnteredAtMs = nowMs;
    if (winner.rule.tossPose) {
      this.tossEndAtMs = 0;
      this.nextTossAtMs = nowMs + this.sampleTossDelayMs(winner.rule);
    } else {
      this.nextTossAtMs = 0;
      this.tossEndAtMs = 0;
    }
    this.saveLedgerToStorage(nowMs);

    return {
      action: 'enter_pose',
      ruleId: winner.rule.id,
      pose: winner.rule.pose,
      holdMs: winner.effectiveHoldMs,
      bubbleKey: winner.rule.bubbleKey,
      showBubble,
      cycleKey: winner.cycleKey,
    };
  }
}
