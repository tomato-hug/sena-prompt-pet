import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CIRCADIAN_REST_POSES,
  CIRCADIAN_REST_STORAGE_KEY,
  CircadianRestScheduler,
  DEFAULT_CIRCADIAN_REST_RULES,
  isBedtimeQuiltState,
  isCircadianRestFeatureEnabled,
  isCircadianRestState,
  isMinuteInWindow,
  resolveAvailableRestClip,
  resolveRuleCycleKey,
  WAKE_FROM_QUILT_HOLD_MS,
  type CircadianRestRule,
  type CircadianStorageAdapter,
} from '../src/shared/circadianRestPoses.ts';
import {
  getMotionPriority,
  getMotionSubRank,
  MotionPriority,
  planPreemptiveTransition,
  PreemptiveMotionArbitrator,
} from '../src/shared/motionStateMachine.ts';
import {
  resolveClipHeadAnchor,
  shouldHideOverheadStar,
} from '../src/components/expertOverlay.ts';
import { I18N_DICT } from '../src/shared/i18n.ts';
import { sanitizeUserPreferences } from '../src/shared/userPreferences.ts';

function localDate(
  year: number,
  month1: number,
  day: number,
  hour: number,
  minute: number,
  second = 0
): Date {
  return new Date(year, month1 - 1, day, hour, minute, second, 0);
}

function createMemoryStorage(): CircadianStorageAdapter {
  const map = new Map<string, string>();
  return {
    getItem(key) {
      return map.get(key) ?? null;
    },
    setItem(key, value) {
      map.set(key, value);
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

test('time-window predicate and midnight-crossing cycle key anchor overnight sleep to sleep-start date', () => {
  assert.equal(isMinuteInWindow(5 * 60 + 59, 360, 600), false);
  assert.equal(isMinuteInWindow(6 * 60, 360, 600), true);
  assert.equal(isMinuteInWindow(9 * 60 + 59, 360, 600), true);
  assert.equal(isMinuteInWindow(10 * 60, 360, 600), false);

  assert.equal(isMinuteInWindow(22 * 60 + 29, 1350, 360), false);
  assert.equal(isMinuteInWindow(22 * 60 + 30, 1350, 360), true);
  assert.equal(isMinuteInWindow(0, 1350, 360), true);
  assert.equal(isMinuteInWindow(5 * 60 + 59, 1350, 360), true);
  assert.equal(isMinuteInWindow(6 * 60, 1350, 360), false);

  const bedtimeRule = DEFAULT_CIRCADIAN_REST_RULES.find(
    (r) => r.id === 'bedtime_sleep'
  )!;
  const kLateNight = resolveRuleCycleKey(
    localDate(2026, 12, 8, 23, 45),
    bedtimeRule
  );
  const kAfterMidnight = resolveRuleCycleKey(
    localDate(2026, 12, 9, 0, 15),
    bedtimeRule
  );
  const kPreDawn = resolveRuleCycleKey(
    localDate(2026, 12, 9, 5, 50),
    bedtimeRule
  );
  const kNextEvening = resolveRuleCycleKey(
    localDate(2026, 12, 9, 22, 40),
    bedtimeRule
  );

  assert.equal(kLateNight, '2026-12-08:bedtime_sleep');
  assert.equal(kAfterMidnight, kLateNight, 'crossing 00:00 must remain in same sleep night');
  assert.equal(kPreDawn, kLateNight);
  assert.equal(kNextEvening, '2026-12-09:bedtime_sleep');
});

test('morning_wake is strictly daily_once across app restarts, and breakfast_meal requires morning_wake + 45s causal gap and eats only once per day', () => {
  assert.equal(DEFAULT_CIRCADIAN_REST_RULES.length, 8);
  const storage = createMemoryStorage();
  const scheduler1 = new CircadianRestScheduler(DEFAULT_CIRCADIAN_REST_RULES, {
    rng: () => 0.5,
    storage,
  });

  const baseCtx = {
    idleSecs: 45,
    currentState: 'idle' as const,
    hasHigherPriorityLease: false,
    perched: false,
    dragging: false,
    magicActive: false,
    dormantSilent: false,
    enabled: true,
  };

  // 1) User boots Mac at 08:00 (inside BOTH morning_wake 06:00-10:00 and breakfast 07:00-09:30):
  // Sena MUST wake up and stretch FIRST (priority 100 + breakfast prerequisiteRuleId: 'morning_wake')!
  const tWake = localDate(2026, 12, 9, 8, 0, 0);
  const wake1 = scheduler1.evaluate({ ...baseCtx, now: tWake });
  assert.equal(wake1.action, 'enter_pose');
  assert.equal(wake1.pose, 'rest_morning_wake');
  assert.equal(wake1.showBubble, true);
  scheduler1.notifyLeaseCompletedNaturally(tWake.getTime() + 2620);

  // 2) 20s after morning_wake (< 45s minGapAfterPrerequisiteMs): neither morning_wake nor breakfast triggers yet!
  assert.equal(
    scheduler1.evaluate({
      ...baseCtx,
      now: new Date(tWake.getTime() + 22_000),
    }).action,
    'none'
  );

  // 3) Simulate app restart at 08:05 sharing persistent storage:
  // morning_wake MUST NOT fire a second time today, and breakfast_meal now triggers cleanly!
  const schedulerAfterRestart = new CircadianRestScheduler(
    DEFAULT_CIRCADIAN_REST_RULES,
    { rng: () => 0.5, storage }
  );
  const tBreakfast = localDate(2026, 12, 9, 8, 5, 0);
  const bf1 = schedulerAfterRestart.evaluate({ ...baseCtx, now: tBreakfast });
  assert.equal(bf1.action, 'enter_pose');
  assert.equal(bf1.pose, 'rest_breakfast');
  assert.equal(bf1.holdMs, 24_000);
  assert.equal(bf1.showBubble, true);
  schedulerAfterRestart.notifyLeaseCompletedNaturally(tBreakfast.getTime() + 24_000);

  // 4) Rest of the morning (08:30, 09:15, even after another app restart):
  // BOTH morning_wake and breakfast_meal are completed for 2026-12-09 -> strictly 'none' (no eating 30 breakfasts!)
  const schedulerRestart2 = new CircadianRestScheduler(
    DEFAULT_CIRCADIAN_REST_RULES,
    { rng: () => 0.5, storage }
  );
  assert.equal(
    schedulerRestart2.evaluate({
      ...baseCtx,
      now: localDate(2026, 12, 9, 8, 30),
    }).action,
    'none'
  );
  assert.equal(
    schedulerRestart2.evaluate({
      ...baseCtx,
      now: localDate(2026, 12, 9, 9, 15),
    }).action,
    'none'
  );

  // 5) Next calendar day (2026-12-10 07:20): morning_wake unlocks cleanly for the new day!
  const nextDayWake = schedulerRestart2.evaluate({
    ...baseCtx,
    now: localDate(2026, 12, 10, 7, 20),
  });
  assert.equal(nextDayWake.action, 'enter_pose');
  assert.equal(nextDayWake.pose, 'rest_morning_wake');
  assert.equal(nextDayWake.showBubble, true);
});

test('daily_meal allows 1 quiet resume if interrupted before minCompleteMs, then marks meal done for the day; afternoon_tea, night_study & night_wish_star each fire once per day', () => {
  const storage = createMemoryStorage();
  const scheduler = new CircadianRestScheduler(DEFAULT_CIRCADIAN_REST_RULES, {
    rng: () => 0.5,
    storage,
  });

  const baseCtx = {
    idleSecs: 50,
    currentState: 'idle' as const,
    hasHigherPriorityLease: false,
    perched: false,
    dragging: false,
    magicActive: false,
    dormantSilent: false,
    enabled: true,
  };

  // 1) 12:10 Lunch starts, but user types 4s later (< 14s minCompleteMs) -> paused, NOT lost!
  const tNoon = localDate(2026, 12, 9, 12, 10, 0);
  const lunchStart = scheduler.evaluate({ ...baseCtx, now: tNoon });
  assert.equal(lunchStart.action, 'enter_pose');
  assert.equal(lunchStart.pose, 'rest_noon_meal');
  assert.equal(lunchStart.holdMs, 25_000);
  assert.equal(lunchStart.showBubble, true);

  scheduler.notifyInterrupted(tNoon.getTime() + 4_000);

  // Inside 120s interrupt backoff -> none
  assert.equal(
    scheduler.evaluate({
      ...baseCtx,
      now: new Date(tNoon.getTime() + 60_000),
    }).action,
    'none'
  );

  // After 130s idle again -> quietly resumes remaining 21_000ms without re-popping bubble!
  const tNoonResume = new Date(tNoon.getTime() + 135_000);
  const lunchResume = scheduler.evaluate({ ...baseCtx, now: tNoonResume });
  assert.equal(lunchResume.action, 'enter_pose');
  assert.equal(lunchResume.pose, 'rest_noon_meal');
  assert.equal(lunchResume.holdMs, 21_000);
  assert.equal(lunchResume.showBubble, false);
  scheduler.notifyLeaseCompletedNaturally(tNoonResume.getTime() + 21_000);
  assert.ok(scheduler.getLastDiningOrTeaAtMs() >= tNoonResume.getTime());

  // 12:40 & 13:15 same day -> lunch is DONE for today, never pulls out a second bento!
  assert.equal(
    scheduler.evaluate({
      ...baseCtx,
      now: localDate(2026, 12, 9, 12, 40),
    }).action,
    'none'
  );
  assert.equal(
    scheduler.evaluate({
      ...baseCtx,
      now: localDate(2026, 12, 9, 13, 15),
    }).action,
    'none'
  );

  // 2) 15:10 Afternoon tea -> once per day
  const tTea = localDate(2026, 12, 9, 15, 10);
  const tea = scheduler.evaluate({ ...baseCtx, now: tTea });
  assert.equal(tea.action, 'enter_pose');
  assert.equal(tea.pose, 'rest_afternoon_tea');
  assert.equal(tea.showBubble, true);
  scheduler.notifyLeaseCompletedNaturally(tTea.getTime() + 2760);
  assert.equal(
    scheduler.evaluate({ ...baseCtx, now: localDate(2026, 12, 9, 16, 0) }).action,
    'none'
  );

  // 3) 18:30 Evening dinner -> interrupted AFTER eating 17s (>= 15s minCompleteMs) -> marked satisfied/done immediately!
  const tDinner = localDate(2026, 12, 9, 18, 30);
  const dinner = scheduler.evaluate({ ...baseCtx, now: tDinner });
  assert.equal(dinner.action, 'enter_pose');
  assert.equal(dinner.pose, 'rest_evening_dinner');
  scheduler.notifyInterrupted(tDinner.getTime() + 17_000);
  assert.equal(
    scheduler.evaluate({
      ...baseCtx,
      now: localDate(2026, 12, 9, 19, 10),
    }).action,
    'none'
  );

  // 4) 20:30 Night study (read_book) -> once per day
  const tStudy = localDate(2026, 12, 9, 20, 30);
  const study = scheduler.evaluate({ ...baseCtx, now: tStudy });
  assert.equal(study.action, 'enter_pose');
  assert.equal(study.pose, 'read_book');
  assert.equal(study.bubbleKey, 'bubbleRestNightStudy');
  scheduler.notifyLeaseCompletedNaturally(tStudy.getTime() + 2880);
  assert.equal(
    scheduler.evaluate({ ...baseCtx, now: localDate(2026, 12, 9, 21, 0) }).action,
    'none'
  );

  // 5) 21:45 Pre-bedtime wish-star (catch_star) -> once per day
  const tStar = localDate(2026, 12, 9, 21, 45);
  const star = scheduler.evaluate({ ...baseCtx, now: tStar });
  assert.equal(star.action, 'enter_pose');
  assert.equal(star.pose, 'catch_star');
  assert.equal(star.bubbleKey, 'bubbleRestNightWishStar');
  scheduler.notifyLeaseCompletedNaturally(tStar.getTime() + 2760);
  assert.equal(
    scheduler.evaluate({ ...baseCtx, now: localDate(2026, 12, 9, 22, 10) }).action,
    'none'
  );
});

test('bedtime_sleep requires 90s genuine idle (or 20s sleepy takeover), tosses calmly at 65-95s, and seamlessly wakes into morning_wake at 06:00', () => {
  const storage = createMemoryStorage();
  const scheduler = new CircadianRestScheduler(DEFAULT_CIRCADIAN_REST_RULES, {
    rng: () => 0.5, // toss delay = 80_000ms
    storage,
  });

  const nightBase = {
    currentState: 'idle' as const,
    hasHigherPriorityLease: false,
    perched: false,
    dragging: false,
    magicActive: false,
    dormantSilent: false,
    enabled: true,
  };

  // 1) User pauses 25s at 23:15 to read code -> MUST NOT pull out quilt prematurely!
  const tNight = localDate(2026, 12, 9, 23, 15);
  assert.equal(
    scheduler.evaluate({ ...nightBase, now: tNight, idleSecs: 25 }).action,
    'none'
  );

  // 2) Either 95s genuine idle OR underlying 'sleepy' state with 25s idle enters quilt sleep!
  const enterSleep = scheduler.evaluate({
    ...nightBase,
    currentState: 'sleepy',
    now: tNight,
    idleSecs: 25,
  });
  assert.equal(enterSleep.action, 'enter_pose');
  assert.equal(enterSleep.pose, 'rest_bedtime_sleep');
  assert.equal(enterSleep.showBubble, true);

  // 3) At 30s into sleep (< 65..95s toss interval): stays peacefully asleep without restless tossing
  assert.equal(
    scheduler.evaluate({
      ...nightBase,
      currentState: 'rest_bedtime_sleep',
      now: new Date(tNight.getTime() + 30_000),
      idleSecs: 55,
    }).action,
    'none'
  );

  // At 82s into sleep (>= 80s sampled toss delay): gentle sleep_toss!
  const toss = scheduler.evaluate({
    ...nightBase,
    currentState: 'rest_bedtime_sleep',
    now: new Date(tNight.getTime() + 82_000),
    idleSecs: 107,
  });
  assert.equal(toss.action, 'sleep_toss');
  assert.equal(toss.pose, 'rest_bedtime_toss');

  // 4) Crossing 06:00 morning while asleep -> emits wake_to_morning (bedtime_quilt_end -> morning_wake_single -> idle_loop)!
  const tSixAm = localDate(2026, 12, 10, 6, 1);
  const wakeFromQuilt = scheduler.evaluate({
    ...nightBase,
    currentState: 'rest_bedtime_sleep',
    now: tSixAm,
    idleSecs: 600,
  });
  assert.equal(wakeFromQuilt.action, 'wake_to_morning');
  assert.equal(wakeFromQuilt.pose, 'rest_morning_wake');
  assert.equal(wakeFromQuilt.holdMs, WAKE_FROM_QUILT_HOLD_MS);
  assert.equal(wakeFromQuilt.showBubble, true);

  // Transition queue from quilt sleep to morning wake folds quilt first, then stretches, then idles!
  assert.deepEqual(
    planPreemptiveTransition('rest_bedtime_sleep', 'rest_morning_wake').queue.map(
      (q) => q.clip
    ),
    ['bedtime_quilt_end', 'morning_wake_single', 'idle_loop']
  );

  // Once wake_to_morning finishes at 06:01:04, 2026-12-10's morning_wake is completed for the entire day!
  scheduler.notifyLeaseCompletedNaturally(tSixAm.getTime() + WAKE_FROM_QUILT_HOLD_MS);
  assert.equal(
    scheduler.evaluate({
      ...nightBase,
      now: localDate(2026, 12, 10, 7, 30),
      idleSecs: 10, // < 25s breakfast idle, checking morning_wake won't re-fire
    }).action,
    'none'
  );
});

test('P0_SUB_RANK protects active meals & sleep from micro-idles, non-scheduled daytime read_book is never killed by night window check, and 3-stage anchors match', () => {
  const arb = new PreemptiveMotionArbitrator();
  const t0 = 10_000;

  // Low-rank P0 groom_ear (subRank 12) starts, then breakfast (subRank 35) arrives -> upgrades immediately!
  assert.equal(arb.requestOverride('groom_ear', 1850, t0).accepted, true);
  const upgradeToMeal = arb.requestOverride('rest_breakfast', 24_000, t0 + 30);
  assert.equal(upgradeToMeal.accepted, true);
  assert.equal(upgradeToMeal.restartClip, true);
  assert.equal(arb.current(t0 + 30), 'rest_breakfast');

  // While eating breakfast (subRank 35), random micro-idles (groom_ear 12, inspire_nod 16) are REJECTED!
  assert.equal(arb.requestOverride('groom_ear', 1850, t0 + 500).accepted, false);
  assert.equal(arb.requestOverride('inspire_nod', 1200, t0 + 600).accepted, false);
  assert.equal(arb.current(t0 + 600), 'rest_breakfast');

  // Explicit P2 pat immediately preempts breakfast!
  assert.equal(arb.requestOverride('pat', 950, t0 + 700).accepted, true);
  assert.equal(arb.current(t0 + 700), 'pat');
  assert.ok(getMotionSubRank('rest_morning_wake') > getMotionSubRank('rest_breakfast'));
  assert.ok(getMotionSubRank('rest_breakfast') > getMotionSubRank('rest_afternoon_tea'));
  assert.ok(getMotionSubRank('rest_afternoon_tea') > getMotionSubRank('groom_ear'));

  // Daytime browsing -> idle triggers non-scheduled read_book at 11:00 (activeRuleId === null):
  // scheduler.evaluate MUST NOT emit exit_expired_window!
  const scheduler = new CircadianRestScheduler(DEFAULT_CIRCADIAN_REST_RULES);
  assert.equal(
    scheduler.evaluate({
      now: localDate(2026, 12, 9, 11, 0),
      idleSecs: 5,
      currentState: 'read_book',
      hasHigherPriorityLease: true,
      perched: false,
      dragging: false,
      magicActive: false,
      dormantSilent: false,
      enabled: true,
    }).action,
    'none'
  );

  // State machine priority & head-anchor continuity verification
  for (const pose of CIRCADIAN_REST_POSES) {
    assert.equal(isCircadianRestState(pose), true);
    assert.equal(getMotionPriority(pose), MotionPriority.P0_AMBIENT);
  }
  assert.equal(isBedtimeQuiltState('rest_bedtime_sleep'), true);
  assert.equal(isBedtimeQuiltState('rest_bedtime_toss'), true);

  const idleZero = resolveClipHeadAnchor('idle_loop', 0, false, 'classic', true);
  const quiltZero = resolveClipHeadAnchor('bedtime_quilt_loop', 0, false, 'classic', true);
  assert.deepEqual(resolveClipHeadAnchor('bedtime_quilt_start', 0, false, 'classic', false), idleZero);
  assert.deepEqual(resolveClipHeadAnchor('bedtime_quilt_start', 13, false, 'classic', false), quiltZero);
  assert.deepEqual(resolveClipHeadAnchor('bedtime_quilt_end', 0, false, 'classic', false), quiltZero);
  assert.deepEqual(resolveClipHeadAnchor('bedtime_quilt_end', 15, false, 'classic', false), idleZero);

  const breakfastZero = resolveClipHeadAnchor('breakfast_meal_loop', 0, false, 'classic', true);
  assert.deepEqual(resolveClipHeadAnchor('breakfast_meal_start', 0, false, 'classic', false), idleZero);
  assert.deepEqual(resolveClipHeadAnchor('breakfast_meal_start', 7, false, 'classic', false), breakfastZero);
  assert.deepEqual(resolveClipHeadAnchor('breakfast_meal_end', 0, false, 'classic', false), breakfastZero);
  assert.deepEqual(resolveClipHeadAnchor('breakfast_meal_end', 7, false, 'classic', false), idleZero);

  const noonZero = resolveClipHeadAnchor('noon_meal_loop', 0, false, 'classic', true);
  assert.deepEqual(resolveClipHeadAnchor('noon_meal_start', 0, false, 'classic', false), idleZero);
  assert.deepEqual(resolveClipHeadAnchor('noon_meal_start', 7, false, 'classic', false), noonZero);
  assert.deepEqual(resolveClipHeadAnchor('noon_meal_end', 0, false, 'classic', false), noonZero);
  assert.deepEqual(resolveClipHeadAnchor('noon_meal_end', 7, false, 'classic', false), idleZero);

  const dinnerZero = resolveClipHeadAnchor('evening_dinner_loop', 0, false, 'classic', true);
  assert.deepEqual(resolveClipHeadAnchor('evening_dinner_start', 0, false, 'classic', false), idleZero);
  assert.deepEqual(resolveClipHeadAnchor('evening_dinner_start', 9, false, 'classic', false), dinnerZero);
  assert.deepEqual(resolveClipHeadAnchor('evening_dinner_end', 0, false, 'classic', false), dinnerZero);
  assert.deepEqual(resolveClipHeadAnchor('evening_dinner_end', 9, false, 'classic', false), idleZero);

  assert.equal(
    shouldHideOverheadStar({
      clipName: 'bedtime_quilt_loop',
      motionState: 'rest_bedtime_sleep',
    }),
    true
  );
});

test('feature toggle, preference sanitization, i18n completeness, and 3-tier missing-clip fallback chain', () => {
  assert.equal(isCircadianRestFeatureEnabled(undefined, () => null), true);
  assert.equal(isCircadianRestFeatureEnabled(false, () => null), false);
  assert.equal(
    isCircadianRestFeatureEnabled(true, (k) =>
      k === CIRCADIAN_REST_STORAGE_KEY ? '0' : null
    ),
    false
  );
  assert.equal(
    isCircadianRestFeatureEnabled(false, (k) =>
      k === CIRCADIAN_REST_STORAGE_KEY ? '1' : null
    ),
    true
  );

  assert.equal(sanitizeUserPreferences({}).circadianRestEnabled, true);
  assert.equal(
    sanitizeUserPreferences({ circadianRestEnabled: false }).circadianRestEnabled,
    false
  );

  const legacy58Set = new Set([
    'idle_loop',
    'stretch_break_single',
    'sip_cocoa_single',
    'inspire_nod_single',
    'browsing_start',
    'browsing_loop',
    'browsing_end',
    'sleepy_start',
    'sleepy_loop',
    'sleepy_end',
    'fidget_single',
  ]);
  const bareIdleSet = new Set(['idle_loop']);

  assert.equal(
    resolveAvailableRestClip('morning_wake_single', (c) => legacy58Set.has(c)),
    'stretch_break_single'
  );
  assert.equal(
    resolveAvailableRestClip('breakfast_meal_loop', (c) => legacy58Set.has(c)),
    'sip_cocoa_single'
  );
  assert.equal(
    resolveAvailableRestClip('evening_dinner_loop', (c) => legacy58Set.has(c)),
    'sip_cocoa_single'
  );
  assert.equal(
    resolveAvailableRestClip('read_book_single', (c) => legacy58Set.has(c)),
    'inspire_nod_single'
  );
  assert.equal(
    resolveAvailableRestClip('catch_star_single', (c) => legacy58Set.has(c)),
    'stretch_break_single'
  );
  assert.equal(
    resolveAvailableRestClip('bedtime_toss_single', (c) => bareIdleSet.has(c)),
    'idle_loop'
  );

  for (const locale of ['zh-CN', 'en'] as const) {
    const dict = I18N_DICT[locale];
    assert.ok(dict.bubbleRestMorningWake.length > 4);
    assert.ok(dict.bubbleRestBreakfast.length > 4);
    assert.ok(dict.bubbleRestNoonMeal.length > 4);
    assert.ok(dict.bubbleRestAfternoonTea.length > 4);
    assert.ok(dict.bubbleRestEveningDinner.length > 4);
    assert.ok(dict.bubbleRestNightStudy.length > 4);
    assert.ok(dict.bubbleRestNightWishStar.length > 4);
    assert.ok(dict.bubbleRestBedtimeSleep.length > 4);
    assert.ok(dict.bubblePostFocusStar.length > 4);
    for (const pose of CIRCADIAN_REST_POSES) {
      assert.ok(dict.motionLabels[pose].length > 1);
    }
  }
});
