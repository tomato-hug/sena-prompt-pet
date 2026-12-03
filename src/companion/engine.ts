import type {
  ActivitySample, CompanionConfig, CompanionDecision, DialogueLine, Emotion, Gesture,
  KeyboardActivityEvent, Locale, PersonaProfile, ReactionRule, Scene, Thresholds, WallSubState,
} from './contracts.ts';

const RATE_BINS = 10;
const RATE_BIN_MS = 100;
const MAX_BATCH_COUNT = 64;
const MAX_STREAK = 65_535;
const MAX_BATCH_MS = 2000;
const DELIVERY_TIMEOUT_MS = 30_000;
const MINUTE_MS = 60_000;
const MAX_LINE_HISTORY = 128;

export interface AggregatedActivity extends KeyboardActivityEvent {
  newRun: boolean;
  discontinuity: boolean;
}

function validSample(batch: ActivitySample, now: number) {
  return batch != null && Number.isFinite(now) && now >= 0 &&
    Number.isSafeInteger(batch.seq) && batch.seq >= 0 &&
    Number.isSafeInteger(batch.count) && batch.count >= 0 &&
    Number.isFinite(batch.elapsedMs) && batch.elapsedMs >= 0 &&
    Number.isFinite(batch.idleMs) && batch.idleMs >= 0 &&
    typeof batch.perched === 'boolean' && typeof batch.targetChanged === 'boolean' &&
    typeof batch.enabled === 'boolean';
}

/** Ten count-only bins cover one second. No key identity, text or stroke list enters this object. */
export class KeyboardActivityAggregator {
  private thresholds: Thresholds;
  private readonly bins = Array.from({ length: RATE_BINS }, () => ({ tick: -Infinity, count: 0 }));
  private lastSeq = -1;
  private previousAt: number | null = null;
  private previousPerch: boolean | null = null;
  private quietSince = 0;
  private lastKeyAt: number | null = null;
  private runStartedAt = 0;
  private runCount = 0;
  private sessionStartedAt: number | null = null;
  private lastDesktopActivity: number | null = null;

  constructor(thresholds: Thresholds) {
    this.thresholds = thresholds;
  }

  setThresholds(thresholds: Thresholds) {
    this.thresholds = thresholds;
  }

  private resetKeyboard(now: number) {
    for (const bin of this.bins) bin.tick = -Infinity;
    this.quietSince = now;
    this.lastKeyAt = null;
    this.runStartedAt = 0;
    this.runCount = 0;
  }

  /** Keep the sequence watermark across cancellations so delayed batches cannot reattach the pet. */
  reset() {
    this.resetKeyboard(this.previousAt ?? 0);
    this.previousPerch = null;
    this.lastDesktopActivity = null;
    this.sessionStartedAt = null;
  }

  private desktopSession(now: number, idle: number, recentInput: boolean) {
    if (idle >= this.thresholds.breakResetMs) {
      this.lastDesktopActivity = null;
      this.sessionStartedAt = null;
      return 0;
    }
    const activityAt = Math.max(0, now - idle);
    if (this.sessionStartedAt === null || this.lastDesktopActivity === null) {
      if (recentInput) this.sessionStartedAt = this.lastDesktopActivity = activityAt;
      return 0;
    }
    if (activityAt - this.lastDesktopActivity >= this.thresholds.breakResetMs) {
      this.sessionStartedAt = activityAt;
    }
    this.lastDesktopActivity = Math.max(activityAt, this.lastDesktopActivity);
    return this.lastDesktopActivity - this.sessionStartedAt;
  }

  push(batch: ActivitySample, now: number): AggregatedActivity | null {
    if (!validSample(batch, now) || batch.seq <= this.lastSeq ||
        (this.previousAt !== null && now < this.previousAt)) return null;

    const previousAt = this.previousAt;
    const discontinuity = batch.elapsedMs > MAX_BATCH_MS ||
      (previousAt !== null && now - previousAt >= DELIVERY_TIMEOUT_MS);
    this.lastSeq = batch.seq;
    this.previousAt = now;
    if (discontinuity || !batch.enabled) this.reset();
    if (this.previousPerch !== batch.perched || batch.targetChanged) this.resetKeyboard(now);
    this.previousPerch = batch.enabled ? batch.perched : null;

    // A backlog across sleep gives no reliable evidence of a present typing burst.
    const count = batch.enabled && !discontinuity ? Math.min(batch.count, MAX_BATCH_COUNT) : 0;
    const idleMs = !batch.enabled ? 0 : count ? Math.min(batch.idleMs, batch.elapsedMs) : batch.idleMs;
    const tick = Math.floor(now / RATE_BIN_MS);
    let newRun = false;
    if (count > 0) {
      // Desktop idle also includes pointer activity. A positive batch bounds the last
      // stroke to its interval. Pointer-only batches never change this keyboard anchor.
      const keyAt = Math.max(0, previousAt ?? 0, now - idleMs);
      newRun = this.lastKeyAt === null || keyAt - this.lastKeyAt > this.thresholds.comboGapMs;
      if (newRun) {
        this.runCount = 0;
        this.runStartedAt = keyAt;
      }
      this.lastKeyAt = this.quietSince = keyAt;
      this.runCount = Math.min(MAX_STREAK, this.runCount + count);
      const keyTick = Math.floor(keyAt / RATE_BIN_MS);
      if (keyTick > tick - RATE_BINS) {
        const bin = this.bins[keyTick % RATE_BINS];
        if (bin.tick !== keyTick) {
          bin.tick = keyTick;
          bin.count = 0;
        }
        bin.count = Math.min(MAX_BATCH_COUNT, bin.count + count);
      }
    }
    const quietMs = Math.max(0, now - this.quietSince);
    const inRun = this.lastKeyAt !== null && quietMs <= this.thresholds.comboGapMs;
    const rateHz = this.bins.reduce((sum, bin) => sum + (bin.tick > tick - RATE_BINS ? bin.count : 0), 0);
    const sessionMs = batch.enabled && !discontinuity
      ? this.desktopSession(now, idleMs, count > 0 || idleMs <= batch.elapsedMs) : 0;
    return {
      ...batch, count, idleMs, rateHz, newRun, discontinuity, quietMs, sessionMs,
      streak: inRun ? this.runCount : 0,
      sustainedMs: inRun ? this.lastKeyAt! - this.runStartedAt : 0,
    };
  }
}

type TypingPhase = 'tap' | 'run' | 'burst' | 'sustain';
type WallPhase = TypingPhase | 'ready' | 'pause' | 'rest';
const typingRank: Record<TypingPhase, number> = { tap: 1, run: 2, burst: 3, sustain: 4 };
const defaultPosture: Record<WallPhase, WallSubState> = {
  ready: 'ready', tap: 'ack', run: 'rhythm', burst: 'rhythm', sustain: 'focus',
  pause: 'listening', rest: 'resting',
};

function desktopScene(scene: Scene) {
  return scene === 'idle' || scene === 'longIdle' || scene === 'break' || scene === 'night';
}

function isTyping(phase: WallPhase): phase is TypingPhase {
  return phase === 'tap' || phase === 'run' || phase === 'burst' || phase === 'sustain';
}

function wallPhase(event: KeyboardActivityEvent, previous: WallPhase, t: Thresholds): WallPhase {
  if (event.streak > 0 && (event.count > 0 || (isTyping(previous) && event.quietMs < t.listenMs))) {
    if (event.count === 0) return previous;
    if (event.streak >= t.comboCount) {
      if (event.sustainedMs >= t.sustainMs) return 'sustain';
      if (event.rateHz >= t.burstHz) return 'burst';
      return 'run';
    }
    return 'tap';
  }
  if (event.quietMs >= t.restMs) return 'rest';
  if (event.quietMs >= t.listenMs) return 'pause';
  return 'ready';
}

function isNight(hour: number, t: Thresholds) {
  if (!Number.isFinite(hour) || hour < 0 || hour >= 24) return false;
  return t.nightStart > t.nightEnd
    ? hour >= t.nightStart || hour < t.nightEnd
    : hour >= t.nightStart && hour < t.nightEnd;
}

function randomUnit(random: () => number) {
  const value = random();
  return Number.isFinite(value) ? Math.max(0, Math.min(1 - Number.EPSILON, value)) : 0;
}

function weighted<T>(items: T[], weight: (item: T) => number, random: () => number) {
  if (items.length < 2) return items[0] as T | undefined;
  const weights = items.map(weight);
  let draw = randomUnit(random) * weights.reduce((sum, w) => sum + w, 0);
  for (let i = 0; i < items.length; i++) {
    draw -= weights[i];
    if (draw < 0) return items[i];
  }
  return items[items.length - 1];
}

function ruleWeight(rule: ReactionRule, persona: PersonaProfile) {
  const t = persona.traits;
  const emotions: Record<Emotion, number> = {
    calm: t.reserve, curious: t.curiosity, playful: t.playfulness,
    focused: t.patience, caring: t.warmth, sleepy: (t.reserve + t.patience) / 2,
  };
  const gestures: Record<Gesture, number> = {
    still: t.reserve, ear: t.curiosity, nod: t.warmth, spark: t.playfulness * (1 - 0.6 * t.reserve),
  };
  return rule.weight * (0.3 + emotions[rule.emotion]) * (0.4 + gestures[rule.gesture]);
}

function pickRule(rules: ReactionRule[], persona: PersonaProfile, random: () => number, preferred?: ReactionRule) {
  if (!rules.length) return undefined;
  const highest = Math.max(...rules.map(rule => rule.priority));
  const top = rules.filter(rule => rule.priority === highest);
  if (preferred && top.includes(preferred)) return preferred;
  return weighted(top, rule => ruleWeight(rule, persona), random);
}

const emoticon = /\p{Extended_Pictographic}|[:;=][-^]?[()DP]|\^[_-]\^/u;

function lineWeight(line: DialogueLine, persona: PersonaProfile, locale: Locale) {
  const { oralRatio, catchphrase } = persona.voice;
  const { reserve, patience } = persona.traits;
  const lengths = {
    short: 0.45 + 1.5 * oralRatio + 0.35 * reserve,
    medium: 0.85 + 0.3 * (1 - reserve),
    long: 0.25 + 1.35 * (1 - oralRatio) + 0.35 * patience,
  };
  const signature = catchphrase[locale].trim().toLowerCase();
  const familiar = signature && line.text[locale].toLowerCase().includes(signature);
  return line.weight * lengths[line.length] * (familiar ? 1.25 : 1);
}

interface Cue {
  rules: ReactionRule[];
  primary: ReactionRule;
}

type Speech = NonNullable<CompanionDecision['speech']>;
type Opportunity = 'break' | 'night';

function isOpportunity(scene: Scene): scene is Opportunity {
  return scene === 'break' || scene === 'night';
}

function holdsWallExpression(scene: Scene) {
  return scene === 'sustain' || scene === 'pause' || scene === 'rest';
}

interface Performance {
  rule: ReactionRule;
  gestureUntil: number;
  speechUntil: number | null;
  posture: WallSubState | null;
}

/** Speech has its own admission clocks. Cancelling a visible bubble never refunds its budget. */
class SpeechSelector {
  private starts: number[] = [];
  private history: string[] = [];
  private ruleUntil = new Map<string, number>();
  private lineUntil = new Map<string, number>();
  private nextStart = -Infinity;

  options(config: CompanionConfig, rules: ReactionRule[], event: AggregatedActivity, now: number, locale: Locale) {
    const { thresholds: t, persona } = config;
    const pools = new Map<ReactionRule, DialogueLine[]>();
    if (!t.maxSpeechPerMinute || !rules.some(rule => rule.speakChance > 0)) return { pools, waiting: false };
    this.starts = this.starts.filter(time => time > now - MINUTE_MS);
    if (now < this.nextStart || this.starts.length >= t.maxSpeechPerMinute) return { pools, waiting: true };

    let waiting = false;
    const recent = new Set(t.historySize > 0 ? this.history.slice(-t.historySize) : []);
    for (const rule of rules) {
      if (!rule.speakChance) continue;
      const quiet = desktopScene(rule.scene) || !event.perched ? event.idleMs : event.quietMs;
      const pool = config.dialogue.filter(line => {
        if (!line.scenes.includes(rule.scene) || !line.emotions.includes(rule.emotion)) return false;
        const value = line.text[locale];
        if (!value || [...value].length > persona.voice.maxChars[locale] || (!persona.voice.emoticons && emoticon.test(value))) return false;
        if (recent.has(line.id) || line.minQuietMs > quiet ||
            (this.lineUntil.get(line.id) ?? -Infinity) > now || (this.ruleUntil.get(rule.id) ?? -Infinity) > now) {
          waiting = true;
          return false;
        }
        return true;
      });
      if (pool.length) pools.set(rule, pool);
    }
    return { pools, waiting };
  }

  speak(config: CompanionConfig, selected: ReactionRule, pool: DialogueLine[], now: number,
    locale: Locale, random: () => number): Speech | null {
    const { thresholds: t, persona } = config;
    // Endpoints are author overrides. Between them, a warm, less reserved persona speaks more often.
    const chance = selected.speakChance === 1 ? 1 :
      Math.min(1, selected.speakChance * (0.8 + 0.4 * persona.traits.warmth) * (1 - 0.4 * persona.traits.reserve));
    if (chance < 1 && randomUnit(random) >= chance) return null;
    const choice = weighted(pool, line => lineWeight(line, persona, locale), random)!;
    const text = choice.text[locale];
    const durationMs = Math.min(6500, Math.max(2000, 1350 + [...text].length * (locale === 'en' ? 48 : 100)));
    this.starts.push(now);
    this.nextStart = now + Math.max(t.speechGapMs, durationMs);
    this.ruleUntil.set(selected.id, now + selected.cooldownMs);
    this.lineUntil.set(choice.id, now + choice.cooldownMs);
    this.history.push(choice.id);
    if (this.history.length > MAX_LINE_HISTORY) this.history.shift();
    return { id: choice.id, text, durationMs };
  }

  prune(now: number) {
    for (const [id, until] of this.ruleUntil) if (until <= now) this.ruleUntil.delete(id);
    for (const [id, until] of this.lineUntil) if (until <= now) this.lineUntil.delete(id);
  }
}

/** A new gesture serial starts a short movement. Each spoken line is emitted once. */
export class CompanionEngine {
  private config: CompanionConfig;
  private readonly random: () => number;
  private readonly activity: KeyboardActivityAggregator;
  private readonly voice = new SpeechSelector();
  private readonly actionUntil = new Map<string, number>();
  private active: Performance | null = null;
  private wallExpression: ReactionRule | null = null;
  private idleExpression: ReactionRule | null = null;
  private nextGesture = -Infinity;
  private serial = 0;
  private now = 0;
  private state: WallSubState = 'offWall';
  private perched = false;
  private phase: WallPhase = 'ready';
  private transition: { scene: WallPhase | 'arrive'; from: WallSubState } | null = null;
  private highestTypingRank = 0;
  private pendingRhythm: Cue | null = null;
  private idlePhase: 'idle' | 'longIdle' | null = null;
  private readonly performed = new Set<Opportunity>();
  private nightSince: number | null = null;
  private clearNext = false;

  constructor(config: CompanionConfig, random: () => number = Math.random) {
    this.config = config;
    this.random = random;
    this.activity = new KeyboardActivityAggregator(config.thresholds);
  }

  replaceConfig(config: CompanionConfig): CompanionDecision {
    this.config = config;
    this.activity.setThresholds(config.thresholds);
    this.clearNext = true;
    if (this.transition) this.applyPosture(this.transition.scene, this.transition.from, this.now);
    this.voice.prune(this.now);
    for (const [id, until] of this.actionUntil) if (until <= this.now) this.actionUntil.delete(id);
    return this.cancelPresentation();
  }

  private displayedState(now: number) {
    return (this.active && now < this.active.gestureUntil && this.active.posture) || this.state;
  }

  private expire(now: number) {
    const active = this.active;
    if (!active) return false;
    const clearSpeech = active.speechUntil !== null && now >= active.speechUntil;
    if (clearSpeech) active.speechUntil = null;
    if (now >= active.gestureUntil && active.speechUntil === null) this.active = null;
    return clearSpeech;
  }

  private decision(speech: Speech | null = null, clearSpeech = false): CompanionDecision {
    const active = this.active;
    const rule = active && this.now < active.gestureUntil ? active.rule : null;
    const steady = this.idleExpression && this.idleExpression.priority > (this.wallExpression?.priority ?? -Infinity)
      ? this.idleExpression : this.wallExpression;
    const expression = active?.rule.emotion ?? steady?.emotion ?? null;
    const state = this.displayedState(this.now);
    const gesture = { gesture: rule?.gesture ?? 'still', serial: this.serial, durationMs: rule?.durationMs ?? 0 };
    let nextChangeAtMs = active?.speechUntil ?? null;
    if (rule && active) nextChangeAtMs = Math.min(active.gestureUntil, nextChangeAtMs ?? Infinity);
    return {
      state, emotion: expression ?? this.config.persona.baseline, expression, speech, clearSpeech, nextChangeAtMs,
      pose: this.perched ? { ...this.config.states[state], ...gesture } : null,
      ambient: !this.perched && gesture.gesture !== 'still' ? gesture : null,
    };
  }

  /** Advance only the display clock when a timer fires between activity batches. */
  viewAt(nowMs: number): CompanionDecision {
    if (Number.isFinite(nowMs)) this.now = Math.max(this.now, nowMs);
    return this.decision(null, this.expire(this.now));
  }

  /** Drop the current presentation without changing physical posture, input phase or budgets. */
  cancelPresentation(): CompanionDecision {
    this.clearPerformance();
    return this.decision(null, true);
  }

  private clearPerformance() {
    this.active = null;
    this.wallExpression = null;
    this.idleExpression = null;
    this.pendingRhythm = null;
  }

  private clearWall() {
    this.clearPerformance();
    this.perched = false;
    this.state = 'offWall';
    this.phase = 'ready';
    this.transition = null;
    this.highestTypingRank = 0;
  }

  interrupt(): CompanionDecision {
    this.activity.reset();
    this.clearWall();
    this.performed.delete('break');
    this.clearNext = false;
    return this.decision(null, true);
  }

  private cue(scene: Scene, from: WallSubState, cues: Cue[] | undefined, now: number) {
    const rules = this.config.rules.filter(rule => rule.scene === scene && rule.from.includes(from));
    if (!rules.length) return undefined;
    const available = rules.filter(rule => (this.actionUntil.get(rule.id) ?? -Infinity) <= now);
    const primary = pickRule(available.length ? available : rules, this.config.persona, this.random);
    if (primary && cues) {
      if (scene === 'run' || scene === 'burst') this.pendingRhythm = { rules, primary };
      if (available.length) cues.push({ rules: available, primary });
    }
    return primary;
  }

  private setPosture(scene: WallPhase | 'arrive', from: WallSubState, rule?: ReactionRule) {
    const fallback = scene === 'arrive' ? 'ready' : defaultPosture[scene];
    if (rule?.to === 'keep') this.state = from === 'offWall' ? fallback : from;
    else this.state = rule && rule.to !== 'offWall' ? rule.to : fallback;
  }

  private applyPosture(scene: WallPhase | 'arrive', from: WallSubState, now: number, cues?: Cue[]) {
    this.transition = { scene, from };
    const rule = scene === 'ready' ? undefined : this.cue(scene, from, cues, now);
    this.setPosture(scene, from, rule);
    // The continuing posture owns its face even while a higher cue is reading.
    // Its one-shot gesture and speech are still subject to ordinary admission.
    if (cues && rule && holdsWallExpression(rule.scene)) this.wallExpression = rule;
  }

  private observeWall(event: AggregatedActivity, cues: Cue[], now: number) {
    const previous = this.displayedState(now);
    const firstEnter = !this.perched && event.perched;
    const switchingTarget = this.perched && event.perched && event.targetChanged;
    const leaving = this.perched && !event.perched;
    if (firstEnter || leaving) this.clearWall();
    else if (switchingTarget) {
      this.clearPerformance();
      if (this.state === 'offWall') this.state = 'ready';
      this.phase = 'ready';
      this.transition = null;
      this.highestTypingRank = 0;
    }
    this.perched = event.perched;
    if (!this.perched) {
      if (leaving && event.targetChanged) this.cue('leave', previous, cues, now);
      return firstEnter || leaving || event.targetChanged;
    }
    if (firstEnter) this.applyPosture('arrive', 'offWall', now, cues);
    const phase = wallPhase(event, this.phase, this.config.thresholds);
    if (event.newRun) this.highestTypingRank = 0;
    if (event.newRun || phase !== this.phase) this.pendingRhythm = null;
    const typing = isTyping(phase);
    const newCue = typing ? event.count > 0 && typingRank[phase] > this.highestTypingRank : phase !== this.phase;
    if (newCue && typing) this.highestTypingRank = typingRank[phase];
    if (phase !== this.phase || newCue || (switchingTarget && this.state !== defaultPosture[phase])) {
      const from = firstEnter ? this.state : previous;
      this.applyPosture(phase, from, now, newCue ? cues : undefined);
    } else if (event.count > 0 && this.pendingRhythm && now >= this.nextGesture) {
      // A fresh positive batch confirms the same live rhythm. The initial tap
      // often owns the gesture gap while a writer is already accelerating.
      const { rules, primary: preferred } = this.pendingRhythm;
      const available = rules.filter(rule => (this.actionUntil.get(rule.id) ?? -Infinity) <= now &&
        rule.priority > (this.active?.rule.priority ?? -Infinity));
      const primary = pickRule(available, this.config.persona, this.random, preferred);
      if (primary) cues.push({ rules: available, primary });
    }
    this.phase = phase;
    return firstEnter || event.targetChanged;
  }

  private offer(scene: Opportunity, cues: Cue[], now: number) {
    if (!this.performed.has(scene)) this.cue(scene, this.state, cues, now);
  }

  private observeDesktop(event: AggregatedActivity, hour: number, cues: Cue[], now: number) {
    const t = this.config.thresholds;
    const idle = event.idleMs >= t.longIdleMs ? 'longIdle' : event.idleMs >= t.idleMs ? 'idle' : null;
    if (idle !== this.idlePhase && idle && (this.idlePhase !== 'longIdle' || idle !== 'idle')) {
      const rule = this.cue(idle, this.state, cues, now);
      if (idle === 'longIdle') this.idleExpression = rule ?? null;
    }
    this.idlePhase = idle;
    if (idle !== 'longIdle') this.idleExpression = null;
    if (this.wallExpression?.scene !== this.phase) this.wallExpression = null;
    const quietBeat = event.count === 0 && event.idleMs >= t.listenMs && idle !== 'longIdle';
    const present = (scene: Scene) => {
      switch (scene) {
        case 'break': return quietBeat && event.sessionMs >= t.breakMs;
        case 'night': return quietBeat && isNight(hour, t);
        case 'idle': case 'longIdle': return idle === scene;
        case 'sustain': case 'pause': case 'rest': return this.perched && this.phase === scene;
        case 'tap': case 'run': case 'burst': return this.perched && event.quietMs < t.listenMs;
        default: return true;
      }
    };
    let clearSpeech = false;
    if (this.active && !present(this.active.rule.scene)) {
      clearSpeech = this.active.speechUntil !== null;
      this.active = null;
    }
    if (event.sessionMs < t.breakMs) this.performed.delete('break');
    else if (quietBeat) this.offer('break', cues, now);
    if (Number.isFinite(hour) && hour >= 0 && hour < 24) {
      if (!isNight(hour, t)) this.nightSince = null;
      else {
        if (this.nightSince === null || now - this.nightSince >= 24 * 60 * MINUTE_MS) {
          this.performed.delete('night');
          this.nightSince = now;
        }
        if (quietBeat) this.offer('night', cues, now);
      }
    }
    return clearSpeech;
  }

  private perform(cues: Cue[], event: AggregatedActivity, now: number, locale: Locale) {
    if (!cues.length || now < this.nextGesture) return null;
    const activePriority = this.active?.rule.priority ?? -Infinity;
    const ready = cues.flatMap(({ primary, rules }) => {
      if (primary.priority <= activePriority) return [];
      const eligible = rules.filter(rule => rule.priority > activePriority);
      const { pools, waiting } = this.voice.options(this.config, eligible, event, now, locale);
      // Wait for a real quiet opportunity. A muted profile can still perform it silently.
      if (isOpportunity(primary.scene) && !pools.size && waiting) return [];
      return [{ primary, pools }];
    });
    const primary = pickRule(ready.map(cue => cue.primary), this.config.persona, this.random);
    if (!primary) return null;
    const { pools } = ready.find(cue => cue.primary === primary)!;
    // A speakable variation can own this scene only if it also wins the physical
    // priority contest. A declined voice draw leaves the authored primary intact.
    const otherPriority = Math.max(-Infinity, ...ready.filter(cue => cue.primary !== primary).map(cue => cue.primary.priority));
    const speaker = pickRule([...pools.keys()].filter(rule => rule.priority >= otherPriority), this.config.persona, this.random, primary);
    const speech = speaker ? this.voice.speak(this.config, speaker, pools.get(speaker)!, now, locale, this.random) : null;
    const rule = speech && speaker ? speaker : primary;
    if (this.pendingRhythm?.primary.scene === rule.scene) this.pendingRhythm = null;
    if (this.transition?.scene === rule.scene) {
      this.setPosture(this.transition.scene, this.transition.from, rule);
    }
    const posture = this.perched && desktopScene(rule.scene) && rule.to !== 'keep' && rule.to !== 'offWall' ? rule.to : null;
    const clearSpeech = this.active?.speechUntil != null;
    this.active = { rule, posture, gestureUntil: now + rule.durationMs, speechUntil: speech ? now + speech.durationMs : null };
    if (holdsWallExpression(rule.scene)) this.wallExpression = rule;
    if (rule.scene === 'longIdle') this.idleExpression = rule;
    if (isOpportunity(rule.scene)) this.performed.add(rule.scene);
    this.nextGesture = now + this.config.thresholds.gestureGapMs;
    this.actionUntil.set(rule.id, now + rule.cooldownMs);
    this.serial++;
    return { speech, clearSpeech };
  }

  step(sample: ActivitySample, nowMs: number, localHour: number, locale: Locale): CompanionDecision {
    const event = this.activity.push(sample, nowMs);
    let clear = this.clearNext;
    this.clearNext = false;
    if (!event) return this.decision(null, clear);
    this.now = Math.max(this.now, nowMs);
    if (this.expire(this.now)) clear = true;
    if (!event.enabled) return this.interrupt();
    const cues: Cue[] = [];
    if (event.discontinuity) {
      this.clearWall();
      this.performed.delete('break');
      clear = true;
    }
    const silentReturn = this.perched && !event.perched && !event.targetChanged;
    const boundary = this.observeWall(event, cues, nowMs);
    if (this.observeDesktop(event, localHour, cues, nowMs) || boundary) clear = true;
    if (event.discontinuity || silentReturn) {
      this.clearPerformance();
      return this.decision(null, clear);
    }
    const presentation = this.perform(cues, event, nowMs, locale);
    if (this.expire(this.now) || presentation?.clearSpeech) clear = true;
    return this.decision(presentation?.speech, clear);
  }
}
