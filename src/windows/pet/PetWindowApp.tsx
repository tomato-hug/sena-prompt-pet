import React, { useEffect, useRef, useState } from 'react';
import { freshNativeTime } from '../../companion/nativeDelivery';
import { useCompanion } from '../../companion/useCompanion';
import { usePetSkin } from '../../companion/usePetSkin';
import type { Emotion, Gesture, GestureCue } from '../../companion/contracts';
import { SenaCharacter, SenaStagePointerEvent } from '../../components/SenaCharacter';
import { isTauriRuntime, petBridge } from '../../shared/bridge';
import { I18N_DICT, loadAppLocale } from '../../shared/i18n';
import {
  getMotionSubRank,
  MotionPriority,
  PreemptiveMotionArbitrator,
  selectContextualAmbientIdlePose,
} from '../../shared/motionStateMachine';
import {
  CircadianRestScheduler,
  DEFAULT_CIRCADIAN_REST_RULES,
  getMinuteOfDayFromDate,
  isBedtimeQuiltState,
  isCircadianRestFeatureEnabled,
  isCircadianRestState,
  isMinuteInWindow,
} from '../../shared/circadianRestPoses';
import {
  classifyPetTouchZone,
  evaluatePetClickDispatch,
  PET_DRAG_HYSTERESIS_PX,
  resolveCircadianGreetingPeriod,
  resolvePetSpatialMode,
  shouldSuppressPostDragClick,
} from '../../shared/petInteraction';
import {
  resolveDormantSafeBubbleText,
  RightClickDoubleTapDetector,
  SenaDormantPhase,
} from '../../shared/senaDormantMode';
import {
  acknowledgeWhatsNewVersion,
  evaluateWhatsNewUpgradeState,
  shouldRenderWhatsNewPetBubble,
  WHATS_NEW_PET_BUBBLE_AUTO_RETIRE_MS,
} from '../../shared/progressiveGuides';
import {
  getAppUpdateConfig,
  getBundledAppVersion,
} from '../../shared/updaterClient';
import {
  canTriggerStarPrompt,
  DEFAULT_STAR_PROMPT_STATE,
  dispatchNativeStarPromptAction,
  fetchStarPromptRuntimeStatus,
  formatAgentStatusBubble,
  loadLocalUserPrefsMirror,
  markNativeStarPromptShown,
  notifyNativeStarBubbleHeight,
  persistNativePreferences,
  sanitizeStarPromptState,
  sanitizeUserPreferences,
  shouldRenderStarPromptSurface,
  STAR_PROMPT_BUBBLE_AUTO_RETIRE_MS,
  triggerInteractionSfx,
} from '../../shared/userPreferences';
import {
  ActivitySnapshotPayload,
  AgentStatusEventPayload,
  AppLocale,
  ExpertId,
  KeyStrikePayload,
  MagicStatePayload,
  PetDragMotionPayload,
  LoadedUserPreferences,
  PetGazePayload,
  PetMotionState,
  PetParticleBurst,
  PetStrollPayload,
  PetTouchFeedbackPayload,
  PetTouchZone,
  StarPromptState,
  StoredUserPreferences,
} from '../../shared/types';

export const PetWindowApp: React.FC = () => {
  const [locale, setLocale] = useState<AppLocale>(() => loadAppLocale());
  const localeRef = useRef<AppLocale>(locale);
  localeRef.current = locale;

  const [motionState, setMotionState] = useState<PetMotionState>('idle');
  const [rustPerched, setRustPerched] = useState<boolean>(false);
  const [activeExpert, setActiveExpert] =
    useState<ExpertId>('general_structurer');
  const [optimizerShowcase, setOptimizerShowcase] = useState<boolean>(false);
  const [perchedCasting, setPerchedCasting] = useState<boolean>(false);
  const [keyStrike, setKeyStrike] = useState<KeyStrikePayload | null>(null);
  const [copiedPulseSeq, setCopiedPulseSeq] = useState<number>(0);
  const [impulseSeq, setImpulseSeq] = useState<number>(0);
  const [impulseStrength, setImpulseStrength] = useState<number>(0.018);
  const [reactionCue, setReactionCue] = useState<GestureCue | null>(null);
  const [bubbleText, setBubbleText] = useState<string | undefined>(undefined);
  const [magicState, setMagicState] = useState<MagicStatePayload | null>(null);
  const [facingDir, setFacingDir] = useState<1 | -1>(1);
  const [dragVx, setDragVx] = useState<number>(0);
  const [railSliding, setRailSliding] = useState<boolean>(false);
  const [landImpulseSeq, setLandImpulseSeq] = useState<number>(0);
  const [gazeOffset, setGazeOffset] = useState<{ x: number; y: number } | null>(null);
  const [particleBurst, setParticleBurst] = useState<PetParticleBurst | null>(null);
  const [touchEmotion, setTouchEmotion] = useState<Emotion | null>(null);
  const [farewell, setFarewell] = useState<boolean>(false);
  const [dormantRequested, setDormantRequested] = useState<boolean>(false);
  const [dormantPhase, setDormantPhase] = useState<SenaDormantPhase>('normal');
  const [dormantCompletionTwinkleSeq, setDormantCompletionTwinkleSeq] =
    useState<number>(0);
  const [liveTypingKpm, setLiveTypingKpm] = useState<number>(0);
  const [userPrefs, setUserPrefs] = useState<StoredUserPreferences>(() =>
    loadLocalUserPrefsMirror()
  );
  const userPrefsRef = useRef<StoredUserPreferences>(userPrefs);
  userPrefsRef.current = userPrefs;
  const [petPrefsReady, setPetPrefsReady] = useState<boolean>(
    () => !isTauriRuntime()
  );
  const [appVersion, setAppVersion] = useState<string>(() =>
    getBundledAppVersion()
  );
  const [starPrompt, setStarPrompt] = useState<StarPromptState>(
    () =>
      loadLocalUserPrefsMirror().star_prompt ?? DEFAULT_STAR_PROMPT_STATE
  );
  const [starStatusReady, setStarStatusReady] = useState<boolean>(
    () => !isTauriRuntime()
  );
  const [petBubbleAvailable, setPetBubbleAvailable] = useState<boolean>(true);
  const [starSessionActive, setStarSessionActive] = useState<boolean>(false);
  const [whatsNewSessionActive, setWhatsNewSessionActive] =
    useState<boolean>(false);
  const [starBubbleHovered, setStarBubbleHovered] = useState<boolean>(false);
  const [optimizerGenerating, setOptimizerGenerating] = useState<boolean>(false);
  const [starIdleClock, setStarIdleClock] = useState<number>(() => Date.now());
  const { skin } = usePetSkin();
  const optimizerShowcaseRef = useRef<boolean>(false);
  optimizerShowcaseRef.current = optimizerShowcase;
  const starRetireTimerRef = useRef<number | null>(null);
  const whatsNewBubbleVisibleRef = useRef<boolean>(false);
  const whatsNewRetireTimerRef = useRef<number | null>(null);

  const arbitratorRef = useRef<PreemptiveMotionArbitrator>(
    new PreemptiveMotionArbitrator()
  );
  const dormantRequestedRef = useRef<boolean>(false);
  dormantRequestedRef.current = dormantRequested;
  const dormantPhaseRef = useRef<SenaDormantPhase>('normal');
  dormantPhaseRef.current = dormantPhase;
  const rightDoubleTapRef = useRef<RightClickDoubleTapDetector>(
    new RightClickDoubleTapDetector()
  );
  const localKeySeqRef = useRef<number>(900_000);
  const leaseTimerRef = useRef<number | null>(null);
  const bubbleTimerRef = useRef<number | null>(null);
  const touchEmotionTimerRef = useRef<number | null>(null);
  const perchedCastTimerRef = useRef<number | null>(null);
  const optGenGuardTimerRef = useRef<number | null>(null);
  const reactionSerialRef = useRef<number>(0);
  const ambientRotIdxRef = useRef<number>(0);
  const latestIdleSecsRef = useRef<number>(0);
  const lastInputActivityAtRef = useRef<number>(Date.now());
  const starBubbleVisibleRef = useRef<boolean>(false);
  const starShownReportedRef = useRef<boolean>(false);
  const lastStarActionAtRef = useRef<number>(0);
  const particleSeqRef = useRef<number>(0);
  const lastTouchVisualAtRef = useRef<number>(0);
  const fallbackComboHitsRef = useRef<number[]>([]);
  const fallbackComboCooldownUntilRef = useRef<number>(0);
  const lastClipboardBubbleAtRef = useRef<number>(0);
  const greetedPeriodsRef = useRef<Set<string>>(new Set());
  const circadianSchedulerRef = useRef<CircadianRestScheduler>(
    new CircadianRestScheduler()
  );
  const suppressClickRef = useRef<boolean>(false);
  const lastAcceptedClickAtRef = useRef<number>(0);
  const dragStartedAtRef = useRef<number>(0);
  const lastDragEndedAtRef = useRef<number>(0);
  const prevRustBaseRef = useRef<PetMotionState>('idle');
  const hadFlowSessionRef = useRef<boolean>(false);
  const lastPostFocusRelaxAtRef = useRef<number>(0);
  const lastPostBrowsingReadAtRef = useRef<number>(0);
  const rustPerchedRef = useRef<boolean>(false);
  const motionStateRef = useRef<PetMotionState>('idle');
  motionStateRef.current = motionState;
  const magicActiveRef = useRef<boolean>(false);

  const dragging = useRef(false);
  const companion = useCompanion(
    locale,
    () =>
      dragging.current ||
      dormantRequestedRef.current ||
      dormantPhaseRef.current !== 'normal' ||
      magicActiveRef.current ||
      starBubbleVisibleRef.current ||
      bubbleTimerRef.current !== null ||
      arbitratorRef.current.hasActiveLease(Date.now()),
    (reason) => {
      if (reason === 'drag') {
        rustPerchedRef.current = false;
        setRustPerched(false);
        setPerchedCasting(false);
        prevRustBaseRef.current = 'idle';
        arbitratorRef.current.setBaseState('idle', Date.now());
        if (!arbitratorRef.current.hasActiveLease(Date.now())) {
          setMotionState('idle');
        }
      }
    }
  );

  const triggerImpulse = (strength = 0.018) => {
    setImpulseStrength(strength);
    setImpulseSeq((n) => n + 1);
  };

  const triggerReactionCue = (gesture: Gesture, durationMs = 760) => {
    reactionSerialRef.current += 1;
    setReactionCue({
      gesture,
      serial: reactionSerialRef.current,
      durationMs,
    });
  };

  const startPerchedSpellCast = (maxMs = 35000) => {
    if (perchedCastTimerRef.current) {
      window.clearTimeout(perchedCastTimerRef.current);
    }
    setPerchedCasting(true);
    perchedCastTimerRef.current = window.setTimeout(() => {
      setPerchedCasting(false);
      perchedCastTimerRef.current = null;
    }, maxMs);
  };

  const stopPerchedSpellCast = () => {
    if (perchedCastTimerRef.current) {
      window.clearTimeout(perchedCastTimerRef.current);
      perchedCastTimerRef.current = null;
    }
    setPerchedCasting(false);
  };

  const toggleDormantMode = () => {
    const next = !dormantRequestedRef.current;
    dormantRequestedRef.current = next;
    setDormantRequested(next);
    setDormantPhase(next ? 'retracting' : 'emerging');
    if (next) {
      if (bubbleTimerRef.current) {
        window.clearTimeout(bubbleTimerRef.current);
        bubbleTimerRef.current = null;
      }
      setBubbleText(undefined);
      companion.interrupt();
      notifyNativeStarBubbleHeight(0);
    }
    if (isTauriRuntime()) {
      void import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke('set_pet_dormant_mode', { dormant: next }))
        .catch(() => {});
    } else {
      triggerInteractionSfx(next ? 'star_shrink' : 'star_bloom');
    }
  };
  const toggleDormantModeRef = useRef(toggleDormantMode);
  toggleDormantModeRef.current = toggleDormantMode;

  const showTemporaryBubble = (text: string, durationMs = 2600) => {
    if (dormantRequestedRef.current || dormantPhaseRef.current !== 'normal') {
      return;
    }
    if (bubbleTimerRef.current) {
      window.clearTimeout(bubbleTimerRef.current);
    }
    setBubbleText(text);
    bubbleTimerRef.current = window.setTimeout(() => {
      setBubbleText(undefined);
      bubbleTimerRef.current = null;
    }, durationMs);
  };

  const requestArbitratedOverride = (
    target: PetMotionState,
    holdMs: number,
    onLeaseComplete?: () => void,
    isCircadianScheduled = false
  ) => {
    const now = Date.now();
    const outcome = arbitratorRef.current.requestOverride(target, holdMs, now);
    if (outcome.impulseBounce > 0) {
      triggerImpulse(outcome.impulseBounce);
    }
    if (!outcome.accepted) {
      return;
    }
    if (
      !isCircadianScheduled &&
      circadianSchedulerRef.current.getActiveRuleId() !== null
    ) {
      circadianSchedulerRef.current.notifyInterrupted(now);
    }
    if (!rustPerchedRef.current) {
      companion.interrupt();
    }
    if (outcome.restartClip) {
      setMotionState(outcome.effectiveState);
    }
    if (leaseTimerRef.current) {
      window.clearTimeout(leaseTimerRef.current);
    }
    const token = outcome.token;
    leaseTimerRef.current = window.setTimeout(() => {
      leaseTimerRef.current = null;
      if (onLeaseComplete) {
        onLeaseComplete();
        return;
      }
      if (
        isCircadianScheduled &&
        circadianSchedulerRef.current.getActiveRuleId() !== null
      ) {
        circadianSchedulerRef.current.notifyLeaseCompletedNaturally(Date.now());
      }
      const next = arbitratorRef.current.completeToken(token, Date.now());
      setMotionState(next);
    }, holdMs);
  };

  const cancelAmbientLeases = () => {
    const now = Date.now();
    if (circadianSchedulerRef.current.getActiveRuleId() !== null) {
      circadianSchedulerRef.current.notifyInterrupted(now);
    }
    const next = arbitratorRef.current.cancelBelowOrEqual(
      MotionPriority.P0_AMBIENT,
      now
    );
    if (!dragging.current && next !== motionStateRef.current) {
      setMotionState(next);
    }
  };

  const emitParticles = (kind: PetParticleBurst['kind']) => {
    particleSeqRef.current += 1;
    setParticleBurst({ kind, seq: particleSeqRef.current });
  };

  const flashPerchedEmotion = (emotion: Emotion, ms = 1400) => {
    if (touchEmotionTimerRef.current) {
      window.clearTimeout(touchEmotionTimerRef.current);
    }
    setTouchEmotion(emotion);
    touchEmotionTimerRef.current = window.setTimeout(() => {
      setTouchEmotion(null);
      touchEmotionTimerRef.current = null;
    }, ms);
  };

  const playTouchZoneVisualOnly = (zone: PetTouchZone, comboTriggered = false) => {
    const now = Date.now();
    if (now - lastTouchVisualAtRef.current < 55) return;
    lastTouchVisualAtRef.current = now;

    const dict = I18N_DICT[localeRef.current];
    if (comboTriggered) {
      emitParticles('confetti');
      setCopiedPulseSeq((n) => n + 1);
      if (
        rustPerchedRef.current ||
        motionStateRef.current === 'thinking' ||
        motionStateRef.current === 'magic_cast'
      ) {
        triggerImpulse(0.026);
        triggerReactionCue('spark', 960);
        flashPerchedEmotion('playful', 1900);
      } else {
        arbitratorRef.current.setBaseState('idle', now);
        requestArbitratedOverride('combo_cheer', 1450);
      }
      showTemporaryBubble(dict.bubbleComboCheer, 2800);
      return;
    }

    if (
      !rustPerchedRef.current &&
      (motionStateRef.current === 'sleepy' ||
        isBedtimeQuiltState(motionStateRef.current))
    ) {
      if (isBedtimeQuiltState(motionStateRef.current)) {
        circadianSchedulerRef.current.notifyInterrupted(now);
      }
      if (isTauriRuntime()) {
        triggerInteractionSfx('bubble_pop');
      }
      emitParticles('sleep_pop');
      arbitratorRef.current.setBaseState('idle', now);
      requestArbitratedOverride('wake_blink', 1450);
      showTemporaryBubble(dict.bubbleSleepPopWake, 2500);
      return;
    }

    const bubble =
      zone === 'cheek'
        ? dict.bubblePokeCheek
        : zone === 'tail'
          ? dict.bubbleTouchTail
          : dict.bubblePat;
    const burstKind: PetParticleBurst['kind'] =
      zone === 'cheek' ? 'blush' : zone === 'tail' ? 'tail_star' : 'heart';
    emitParticles(burstKind);

    if (
      rustPerchedRef.current ||
      motionStateRef.current === 'thinking' ||
      motionStateRef.current === 'magic_cast'
    ) {
      triggerImpulse(0.022);
      triggerReactionCue(
        zone === 'cheek' ? 'nod' : zone === 'tail' ? 'spark' : 'ear',
        760
      );
      flashPerchedEmotion(
        zone === 'cheek' ? 'curious' : zone === 'tail' ? 'playful' : 'caring',
        1600
      );
      if (zone === 'head') {
        setCopiedPulseSeq((n) => n + 1);
      }
      showTemporaryBubble(bubble, 2400);
      return;
    }
    if (zone === 'cheek') {
      requestArbitratedOverride('poke_cheek', 1150);
    } else if (zone === 'tail') {
      requestArbitratedOverride('tail_flick', 1150);
    } else {
      requestArbitratedOverride('pat', 950);
    }
    showTemporaryBubble(bubble, 2400);
  };

  const playDizzyVisualOnly = () => {
    if (dragging.current || magicActiveRef.current || motionStateRef.current === 'thinking') {
      return;
    }
    const dict = I18N_DICT[localeRef.current];
    emitParticles('dizzy_star');
    if (rustPerchedRef.current) {
      triggerImpulse(0.022);
      triggerReactionCue('ear', 900);
      flashPerchedEmotion('curious', 1700);
      showTemporaryBubble(dict.bubbleDizzy, 2600);
      return;
    }
    requestArbitratedOverride('dizzy', 1400);
    showTemporaryBubble(dict.bubbleDizzy, 2600);
  };

  const enterAmbientState = (target: PetMotionState, holdMs: number) => {
    const now = Date.now();
    if (
      rustPerchedRef.current ||
      dragging.current ||
      magicActiveRef.current ||
      arbitratorRef.current.hasActiveLease(now) ||
      !['idle', 'cooldown', 'fidget'].includes(motionStateRef.current)
    ) {
      return;
    }
    requestArbitratedOverride(target, holdMs);
  };

  useEffect(() => {
    const unsubBus = petBridge.subscribe((msg) => {
      const dict = I18N_DICT[localeRef.current];
      if (msg.type === 'LOCALE_CHANGED' && msg.locale) {
        setLocale(msg.locale);
      } else if (msg.type === 'OPTIMIZER_ROLE_CHANGED') {
        if (msg.activeExpert) {
          setActiveExpert(msg.activeExpert);
          setOptimizerShowcase(true);
          triggerImpulse(0.014);
          triggerReactionCue('ear', 580);
        }
      } else if (msg.type === 'OPTIMIZER_KEYSTROKE') {
        lastInputActivityAtRef.current = Date.now();
        latestIdleSecsRef.current = 0;
        if (!isTauriRuntime() && !dormantRequestedRef.current) {
          localKeySeqRef.current += 1;
          setKeyStrike({
            hand: localKeySeqRef.current % 2 === 0 ? 'left' : 'right',
            seq: localKeySeqRef.current,
            kpm: 42,
            state: motionStateRef.current,
          });
        }
      } else if (msg.type === 'STAR_PROMPT_UPDATED' && msg.starPrompt) {
        const nextStar = sanitizeStarPromptState(msg.starPrompt);
        setStarPrompt(nextStar);
        if (nextStar.state !== 'pending') {
          setStarSessionActive(false);
          starShownReportedRef.current = false;
          notifyNativeStarBubbleHeight(0);
        }
      } else if (
        msg.type === 'PROGRESSIVE_GUIDES_UPDATED' &&
        msg.progressiveGuides
      ) {
        const syncedGuides = msg.progressiveGuides;
        setUserPrefs((prev) => ({
          ...prev,
          clientProfile: {
            ...(prev.clientProfile ?? {}),
            progressiveGuides: syncedGuides,
          },
        }));
      } else if (msg.type === 'COMPANION_OVERLAY_UPDATED') {
        void fetchStarPromptRuntimeStatus().then((st) => {
          setPetBubbleAvailable(st.petBubbleAvailable);
        });
      } else if (msg.type === 'OPTIMIZER_CLOSED') {
        setOptimizerShowcase(false);
        setOptimizerGenerating(false);
        if (optGenGuardTimerRef.current) {
          window.clearTimeout(optGenGuardTimerRef.current);
          optGenGuardTimerRef.current = null;
        }
        stopPerchedSpellCast();
      } else if (msg.type === 'OPTIMIZER_THINKING_START') {
        lastInputActivityAtRef.current = Date.now();
        setOptimizerGenerating(true);
        if (optGenGuardTimerRef.current) {
          window.clearTimeout(optGenGuardTimerRef.current);
        }
        optGenGuardTimerRef.current = window.setTimeout(() => {
          setOptimizerGenerating(false);
          optGenGuardTimerRef.current = null;
        }, 45000);
        if (msg.activeExpert) setActiveExpert(msg.activeExpert);
        setOptimizerShowcase(true);
        if (rustPerchedRef.current) {
          startPerchedSpellCast(32000);
          flashPerchedEmotion('focused', 3000);
          triggerImpulse(0.018);
        } else {
          requestArbitratedOverride('thinking', 30000);
        }
        showTemporaryBubble(dict.bubbleThinking, 12000);
      } else if (msg.type === 'OPTIMIZER_DONE') {
        setOptimizerGenerating(false);
        if (optGenGuardTimerRef.current) {
          window.clearTimeout(optGenGuardTimerRef.current);
          optGenGuardTimerRef.current = null;
        }
        lastInputActivityAtRef.current = Date.now();
        if (msg.activeExpert) setActiveExpert(msg.activeExpert);
        stopPerchedSpellCast();
        if (dormantRequestedRef.current || dormantPhaseRef.current !== 'normal') {
          setDormantCompletionTwinkleSeq((n) => n + 1);
        } else {
          emitParticles('confetti');
          setCopiedPulseSeq((n) => n + 1);
          if (!rustPerchedRef.current) {
            requestArbitratedOverride('happy', 2400);
          } else {
            triggerImpulse(0.024);
            triggerReactionCue('spark', 920);
            flashPerchedEmotion('playful', 2200);
          }
          showTemporaryBubble(dict.bubbleDone, 2600);
        }
      } else if (msg.type === 'OPTIMIZER_COPIED') {
        setOptimizerGenerating(false);
        stopPerchedSpellCast();
        if (dormantRequestedRef.current || dormantPhaseRef.current !== 'normal') {
          setDormantCompletionTwinkleSeq((n) => n + 1);
        } else {
          emitParticles('confetti');
          setCopiedPulseSeq((n) => n + 1);
          if (!rustPerchedRef.current) {
            requestArbitratedOverride('happy', 2200);
          } else {
            triggerImpulse(0.022);
            triggerReactionCue('spark', 880);
            flashPerchedEmotion('caring', 2000);
          }
          showTemporaryBubble(dict.bubbleCopiedPrompt, 2400);
        }
      } else if (msg.type === 'COMPANION_GREET_FLASH' && msg.bubbleText) {
        emitParticles('tail_star');
        triggerImpulse(0.02);
        triggerReactionCue('spark', 840);
        if (!rustPerchedRef.current) {
          enterAmbientState('inspire_nod', 1200);
        } else {
          flashPerchedEmotion('playful', 1800);
        }
        showTemporaryBubble(msg.bubbleText, 2800);
      }
    });

    let alive = true;
    const detach: Array<() => void> = [];
    const keep = (fn: () => void) => {
      if (alive) detach.push(fn);
      else fn();
    };
    const syncNativeState = (state: PetMotionState) => {
      const now = Date.now();
      const previousBase = prevRustBaseRef.current;
      const perchedNow = state === 'peeking';
      if (!perchedNow) {
        stopPerchedSpellCast();
      }
      rustPerchedRef.current = perchedNow;
      setRustPerched(perchedNow);
      if (state === 'dancing') {
        hadFlowSessionRef.current = true;
      }
      prevRustBaseRef.current = state;
      const hadScheduledPose =
        circadianSchedulerRef.current.getActiveRuleId() !== null;
      const resolved = arbitratorRef.current.setBaseState(state, now);
      if (hadScheduledPose && !isCircadianRestState(resolved)) {
        circadianSchedulerRef.current.notifyInterrupted(now);
      }
      if (!dragging.current) {
        setMotionState(resolved);
      }
      if (
        previousBase === 'sleepy' &&
        state === 'idle' &&
        !perchedNow &&
        !dragging.current &&
        !arbitratorRef.current.hasActiveLease(now)
      ) {
        triggerInteractionSfx('bubble_pop');
        emitParticles('sleep_pop');
        window.setTimeout(() => enterAmbientState('wake_blink', 1450), 16);
      } else if (
        previousBase === 'cooldown' &&
        state === 'idle' &&
        hadFlowSessionRef.current &&
        !perchedNow &&
        !dragging.current &&
        !magicActiveRef.current &&
        !arbitratorRef.current.hasActiveLease(now) &&
        now - lastPostFocusRelaxAtRef.current >= 15 * 60_000
      ) {
        // 心流收尾专属仪式：连续高频输出结束后接住一颗愿星深呼吸平复（15 分钟节流，保持专属惊喜感）
        hadFlowSessionRef.current = false;
        lastPostFocusRelaxAtRef.current = now;
        emitParticles('tail_star');
        window.setTimeout(() => {
          enterAmbientState('catch_star', 2760);
          showTemporaryBubble(I18N_DICT[localeRef.current].bubblePostFocusStar, 3200);
        }, 24);
      } else if (
        previousBase === 'browsing' &&
        state === 'idle' &&
        !perchedNow &&
        !dragging.current &&
        !magicActiveRef.current &&
        !arbitratorRef.current.hasActiveLease(now) &&
        now - lastPostBrowsingReadAtRef.current >= 15 * 60_000
      ) {
        // 阅读/浏览场景联动：日间与晚间（08:00–22:00）用户刚看完网页或文档停手时，星奈自然解下腰间手账同步翻阅
        const hourNow = new Date(now).getHours();
        if (hourNow >= 8 && hourNow < 22) {
          lastPostBrowsingReadAtRef.current = now;
          window.setTimeout(() => {
            enterAmbientState('read_book', 2880);
          }, 24);
        }
      }
    };

    const applyMagicPayload = (p: MagicStatePayload) => {
      if (!alive) return;
      setMagicState(p);
      magicActiveRef.current = p.phase !== 'idle';
      if (p.phase !== 'idle') {
        cancelAmbientLeases();
      }
      if (p.phase === 'casting' || p.phase === 'pasting_back') {
        if (!rustPerchedRef.current && !dormantRequestedRef.current) {
          requestArbitratedOverride('magic_cast', 65000);
        }
      } else if (p.phase === 'success_undoable' || p.phase === 'clipboard_fallback') {
        if (dormantRequestedRef.current || dormantPhaseRef.current !== 'normal') {
          setDormantCompletionTwinkleSeq((n) => n + 1);
        } else {
          emitParticles('confetti');
          setCopiedPulseSeq((n) => n + 1);
          if (!rustPerchedRef.current) {
            requestArbitratedOverride('happy', 3200);
          } else {
            triggerImpulse(0.024);
            triggerReactionCue('spark', 920);
            flashPerchedEmotion('playful', 2200);
          }
        }
      } else if (p.phase === 'suggest_ready' || p.phase === 'awaiting_consent') {
        if (!rustPerchedRef.current && motionStateRef.current === 'idle') {
          requestArbitratedOverride('waiting_perk', 18000);
        } else if (rustPerchedRef.current) {
          triggerReactionCue('ear', 780);
          flashPerchedEmotion('curious', 2200);
        }
      } else if (p.phase === 'failed_recover' || p.phase === 'review_ready') {
        if (!rustPerchedRef.current) {
          requestArbitratedOverride('console_concern', 2400);
        } else {
          triggerReactionCue('nod', 760);
          flashPerchedEmotion('caring', 2000);
        }
      } else if (
        p.phase === 'idle' &&
        (motionStateRef.current === 'magic_cast' ||
          motionStateRef.current === 'waiting_perk')
      ) {
        if (leaseTimerRef.current) {
          window.clearTimeout(leaseTimerRef.current);
          leaseTimerRef.current = null;
        }
        setMotionState(arbitratorRef.current.clearAll());
      }
    };

    void fetchStarPromptRuntimeStatus()
      .then((st) => {
        if (!alive) return;
        setStarPrompt(st.starPrompt);
        setPetBubbleAvailable(st.petBubbleAvailable);
        if (st.sessionCounted && st.starPrompt.state === 'pending') {
          setStarSessionActive(true);
          starShownReportedRef.current = true;
        }
        setStarStatusReady(true);
      })
      .catch(() => {
        if (alive) setStarStatusReady(true);
      });

    if (isTauriRuntime()) {
      void Promise.all([
        getAppUpdateConfig().catch(() => null),
        import('@tauri-apps/api/core').then(({ invoke }) =>
          invoke<LoadedUserPreferences>('get_user_preferences').catch(() => null)
        ),
      ]).then(([cfg, loaded]) => {
        if (!alive) return;
        if (cfg?.currentVersion) {
          setAppVersion(cfg.currentVersion.replace(/^v/i, ''));
        }
        if (loaded?.preferences) {
          setUserPrefs(sanitizeUserPreferences(loaded.preferences));
        }
        setPetPrefsReady(true);
      });

      void import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke<MagicStatePayload>('get_magic_state'))
        .then((initial) => {
          if (initial) applyMagicPayload(initial);
        })
        .catch(() => {});

      void import('@tauri-apps/api/event')
        .then(({ listen }) =>
          Promise.all([
            listen('sena://pet-toggle-dormant', () => {
              if (alive) {
                toggleDormantModeRef.current();
              }
            }).then(keep),
            listen<StoredUserPreferences>('sena://user-preferences-updated', (ev) => {
              if (!alive || !ev.payload) return;
              setUserPrefs(sanitizeUserPreferences(ev.payload));
              const nextStar = sanitizeStarPromptState(ev.payload.star_prompt);
              setStarPrompt(nextStar);
              if (nextStar.state !== 'pending') {
                setStarSessionActive(false);
                starShownReportedRef.current = false;
                notifyNativeStarBubbleHeight(0);
              }
              void fetchStarPromptRuntimeStatus(ev.payload).then((st) => {
                if (alive) setPetBubbleAvailable(st.petBubbleAvailable);
              });
            }).then(keep),
            listen<{ x: number; y: number }>('sena://star-bubble-native-click', (ev) => {
              if (!alive) return;
              const resolveActionNearPoint = (
                rootSelector: string,
                attrName: 'data-star-action' | 'data-whats-new-action'
              ): string | undefined => {
                const direct = document
                  .elementFromPoint(ev.payload.x, ev.payload.y)
                  ?.closest?.(`[${attrName}]`) as HTMLElement | null;
                const directVal = direct?.getAttribute(attrName) ?? undefined;
                if (directVal) return directVal;
                const buttons = Array.from(
                  document.querySelectorAll<HTMLElement>(
                    `${rootSelector} [${attrName}]`
                  )
                );
                let bestDist = 7;
                let bestAct: string | undefined;
                for (const btn of buttons) {
                  const r = btn.getBoundingClientRect();
                  const dx =
                    ev.payload.x < r.left
                      ? r.left - ev.payload.x
                      : ev.payload.x > r.right
                        ? ev.payload.x - r.right
                        : 0;
                  const dy =
                    ev.payload.y < r.top
                      ? r.top - ev.payload.y
                      : ev.payload.y > r.bottom
                        ? ev.payload.y - r.bottom
                        : 0;
                  const dist = Math.hypot(dx, dy);
                  if (dist < bestDist) {
                    bestDist = dist;
                    bestAct = btn.getAttribute(attrName) ?? undefined;
                  }
                }
                return bestAct;
              };
              if (starBubbleVisibleRef.current) {
                const act = resolveActionNearPoint(
                  '[data-testid="pet-star-prompt-bubble"]',
                  'data-star-action'
                );
                if (
                  act === 'open_star' ||
                  act === 'dismiss_forever' ||
                  act === 'dismiss_later'
                ) {
                  handleStarBubbleActionRef.current(act);
                }
                return;
              }
              if (whatsNewBubbleVisibleRef.current) {
                const wnAct = resolveActionNearPoint(
                  '[data-testid="pet-whats-new-bubble"]',
                  'data-whats-new-action'
                );
                if (
                  wnAct === 'open_whats_new' ||
                  wnAct === 'dismiss_whats_new'
                ) {
                  handleWhatsNewBubbleActionRef.current(wnAct);
                }
              }
            }).then(keep),
            listen('sena://optimizer-opened', () => {
              if (!alive) return;
              setOptimizerShowcase(true);
              triggerImpulse(0.015);
              triggerReactionCue('ear', 640);
            }).then(keep),
            listen<MagicStatePayload>('sena://magic-state', (ev) => {
              applyMagicPayload(ev.payload);
            }).then(keep),
            listen<PetDragMotionPayload>('sena://pet-drag-motion', (ev) => {
              if (!alive) return;
              const nowMs = Date.now();
              const dm = ev.payload;
              const onRail = Boolean(dm.railSliding);
              if (dm.phase === 'started') {
                dragging.current = true;
                dragStartedAtRef.current = nowMs;
                lastDragEndedAtRef.current = nowMs;
                setRailSliding(onRail);
                if (onRail) {
                  rustPerchedRef.current = true;
                  setRustPerched(true);
                  setDragVx(0);
                  triggerImpulse(0.016);
                  setMotionState('peeking');
                } else {
                  stopPerchedSpellCast();
                  rustPerchedRef.current = false;
                  setRustPerched(false);
                  companion.interrupt();
                  if (circadianSchedulerRef.current.getActiveRuleId() !== null) {
                    circadianSchedulerRef.current.notifyInterrupted(nowMs);
                  }
                  if (leaseTimerRef.current) {
                    window.clearTimeout(leaseTimerRef.current);
                    leaseTimerRef.current = null;
                  }
                  arbitratorRef.current.clearAll();
                  arbitratorRef.current.setBaseState('idle', nowMs);
                  setDragVx(0);
                  triggerImpulse(0.024);
                  setMotionState('lifted');
                }
              } else if (dm.phase === 'moving') {
                dragging.current = true;
                lastDragEndedAtRef.current = nowMs;
                setRailSliding(onRail);
                setDragVx(dm.vx);
                if (onRail) {
                  rustPerchedRef.current = true;
                  setRustPerched(true);
                  if (motionStateRef.current !== 'peeking') {
                    setMotionState('peeking');
                  }
                } else {
                  stopPerchedSpellCast();
                  rustPerchedRef.current = false;
                  setRustPerched(false);
                  if (motionStateRef.current !== 'lifted') {
                    setMotionState('lifted');
                  }
                }
              } else if (dm.phase === 'landed') {
                dragging.current = false;
                setRailSliding(false);
                lastDragEndedAtRef.current = nowMs;
                setDragVx(0);
                setLandImpulseSeq((n) => n + 1);
                if (onRail) {
                  rustPerchedRef.current = true;
                  setRustPerched(true);
                  prevRustBaseRef.current = 'peeking';
                  arbitratorRef.current.setBaseState('peeking', nowMs);
                  triggerImpulse(0.018);
                  setMotionState('peeking');
                } else {
                  rustPerchedRef.current = false;
                  setRustPerched(false);
                  prevRustBaseRef.current = 'idle';
                  arbitratorRef.current.setBaseState('idle', nowMs);
                  setMotionState('idle');
                }
              }
            }).then(keep),
            listen('sena://pet-drag-ended', () => {
              if (alive) {
                const nowMs = Date.now();
                dragging.current = false;
                setRailSliding(false);
                lastDragEndedAtRef.current = nowMs;
                setDragVx(0);
                if (motionStateRef.current === 'lifted') {
                  setLandImpulseSeq((n) => n + 1);
                  arbitratorRef.current.setBaseState('idle', nowMs);
                  setMotionState('idle');
                }
              }
            }).then(keep),
            listen<PetStrollPayload>('sena://pet-stroll', (ev) => {
              if (!alive || dragging.current || magicActiveRef.current) return;
              const now = Date.now();
              const st = ev.payload;
              if (st.dir === -1 || st.dir === 1) {
                setFacingDir(st.dir);
              }
              if (st.phase === 'walking') {
                cancelAmbientLeases();
                if (!rustPerchedRef.current && !arbitratorRef.current.hasActiveLease(now)) {
                  setMotionState('walking');
                }
              } else if (st.phase === 'edge_peek') {
                if (!rustPerchedRef.current && !arbitratorRef.current.hasActiveLease(now)) {
                  requestArbitratedOverride('edge_peek', 1600);
                  showTemporaryBubble(I18N_DICT[localeRef.current].bubbleEdgePeek, 2400);
                }
              } else if (st.phase === 'stopped') {
                if (motionStateRef.current === 'walking') {
                  setMotionState(arbitratorRef.current.current(now));
                }
              }
            }).then(keep),
            listen<PetGazePayload>('sena://pet-gaze', (ev) => {
              if (alive) {
                setGazeOffset({ x: ev.payload.gx, y: ev.payload.gy });
              }
            }).then(keep),
            listen('sena://pet-dizzy', () => {
              if (alive && !dormantRequestedRef.current) {
                playDizzyVisualOnly();
              }
            }).then(keep),
            listen('sena://pet-farewell', () => {
              if (alive) {
                setFarewell(true);
              }
            }).then(keep),
            listen<PetTouchFeedbackPayload>('sena://pet-touch-feedback', (ev) => {
              if (alive && !dormantRequestedRef.current) {
                playTouchZoneVisualOnly(ev.payload.zone, ev.payload.comboTriggered);
              }
            }).then(keep),
            listen('sena://pet-pat-feedback', () => {
              if (alive && !dormantRequestedRef.current) {
                playTouchZoneVisualOnly('head');
              }
            }).then(keep),
            listen<{ bubbleText?: string }>('sena://companion-persona-switched', (ev) => {
              if (!alive) return;
              emitParticles('tail_star');
              triggerImpulse(0.02);
              triggerReactionCue('spark', 860);
              if (!rustPerchedRef.current) {
                enterAmbientState('inspire_nod', 1200);
              } else {
                flashPerchedEmotion('playful', 1800);
              }
              if (ev.payload?.bubbleText) {
                showTemporaryBubble(ev.payload.bubbleText, 2900);
              }
            }).then(keep),
            listen<KeyStrikePayload & { observedAtMs: number }>(
              'sena://key-strike',
              (ev) => {
                cancelAmbientLeases();
                latestIdleSecsRef.current = 0;
                lastInputActivityAtRef.current = Date.now();
                if (
                  !alive ||
                  dragging.current ||
                  !freshNativeTime(ev.payload.observedAtMs, Date.now())
                ) {
                  return;
                }
                setKeyStrike(ev.payload);
                syncNativeState(ev.payload.state);
              }
            ).then(keep),
            listen<ActivitySnapshotPayload & { observedAtMs: number }>(
              'sena://activity-tick',
              (ev) => {
                if (!alive || !freshNativeTime(ev.payload.observedAtMs, Date.now())) {
                  return;
                }
                const idleNow = ev.payload.idleSecs ?? 0;
                latestIdleSecsRef.current = idleNow;
                setLiveTypingKpm(ev.payload.ewmaKpm ?? 0);
                if (idleNow < 3) {
                  lastInputActivityAtRef.current = Date.now() - idleNow * 1000;
                }
                if (!['idle', 'fidget', 'cooldown'].includes(ev.payload.state)) {
                  cancelAmbientLeases();
                }
                if (ev.payload.clipboardJustCopied && !dragging.current) {
                  setCopiedPulseSeq((n) => n + 1);
                  if (ev.payload.state === 'peeking' || rustPerchedRef.current) {
                    triggerImpulse(0.018);
                    triggerReactionCue('nod', 720);
                    flashPerchedEmotion('curious', 1500);
                  } else if (
                    !magicActiveRef.current &&
                    !arbitratorRef.current.hasActiveLease(Date.now()) &&
                    (motionStateRef.current === 'idle' || motionStateRef.current === 'walking')
                  ) {
                    requestArbitratedOverride('inspire_nod', 1200);
                    const nowMs = Date.now();
                    if (nowMs - lastClipboardBubbleAtRef.current >= 25000) {
                      lastClipboardBubbleAtRef.current = nowMs;
                      showTemporaryBubble(
                        I18N_DICT[localeRef.current].bubbleClipboardInspire,
                        2500
                      );
                    }
                  }
                }
                // 自主散步期间严禁被 idle / fidget / sleepy 快照覆盖为坐姿滑行
                if (
                  motionStateRef.current === 'walking' &&
                  ['idle', 'fidget', 'sleepy'].includes(ev.payload.state)
                ) {
                  prevRustBaseRef.current = 'idle';
                  arbitratorRef.current.setBaseState('idle', Date.now());
                } else {
                  syncNativeState(ev.payload.state);
                }
              }
            ).then(keep),
            listen<AgentStatusEventPayload>('sena://agent-status', (ev) => {
              if (!alive || dragging.current || magicActiveRef.current) return;
              cancelAmbientLeases();
              const p = ev.payload;
              if (p.status === 'idle') {
                stopPerchedSpellCast();
                if (leaseTimerRef.current) {
                  window.clearTimeout(leaseTimerRef.current);
                  leaseTimerRef.current = null;
                }
                setBubbleText(undefined);
                setMotionState(arbitratorRef.current.clearAll());
                return;
              }
              const bubble = formatAgentStatusBubble(p, localeRef.current);
              if (rustPerchedRef.current) {
                if (p.status === 'thinking') {
                  startPerchedSpellCast(45000);
                  flashPerchedEmotion('focused', 4500);
                } else if (p.status === 'waiting') {
                  stopPerchedSpellCast();
                  triggerImpulse(0.018);
                  triggerReactionCue('ear', 840);
                  flashPerchedEmotion('curious', 4000);
                } else if (p.status === 'done') {
                  stopPerchedSpellCast();
                  emitParticles('confetti');
                  setCopiedPulseSeq((n) => n + 1);
                  triggerImpulse(0.024);
                  triggerReactionCue('spark', 920);
                  flashPerchedEmotion('playful', 2600);
                } else if (p.status === 'error') {
                  stopPerchedSpellCast();
                  triggerImpulse(0.018);
                  triggerReactionCue('nod', 820);
                  flashPerchedEmotion('caring', 2800);
                }
                if (bubble) showTemporaryBubble(bubble, 5500);
                return;
              }
              if (p.status === 'thinking') {
                requestArbitratedOverride('thinking', 45000);
                if (bubble) showTemporaryBubble(bubble, 9000);
              } else if (p.status === 'waiting') {
                if (
                  motionStateRef.current === 'thinking' &&
                  arbitratorRef.current.hasActiveLease(Date.now())
                ) {
                  if (bubble) showTemporaryBubble(bubble, 6500);
                  return;
                }
                requestArbitratedOverride('waiting_perk', 6000);
                if (bubble) showTemporaryBubble(bubble, 6500);
              } else if (p.status === 'done') {
                emitParticles('confetti');
                setCopiedPulseSeq((n) => n + 1);
                requestArbitratedOverride('happy', 3000);
                if (bubble) showTemporaryBubble(bubble, 4500);
              } else if (p.status === 'error') {
                requestArbitratedOverride('console_concern', 2600);
                if (bubble) showTemporaryBubble(bubble, 5500);
              }
            }).then(keep),
          ])
        )
        .catch(() => {});
    }

    const releaseStuckDrag = (ev: MouseEvent) => {
      const nowMs = Date.now();
      if (
        dragging.current &&
        ev.buttons === 0 &&
        nowMs - dragStartedAtRef.current > 180
      ) {
        dragging.current = false;
        lastDragEndedAtRef.current = nowMs;
      }
    };
    window.addEventListener('mousemove', releaseStuckDrag);

    return () => {
      alive = false;
      window.removeEventListener('mousemove', releaseStuckDrag);
      if (leaseTimerRef.current) window.clearTimeout(leaseTimerRef.current);
      if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
      if (touchEmotionTimerRef.current) window.clearTimeout(touchEmotionTimerRef.current);
      if (perchedCastTimerRef.current) window.clearTimeout(perchedCastTimerRef.current);
      if (optGenGuardTimerRef.current) window.clearTimeout(optGenGuardTimerRef.current);
      notifyNativeStarBubbleHeight(0);
      unsubBus();
      detach.forEach((stop) => stop());
    };
  }, []);

  useEffect(() => {
    const bedtimeRule = DEFAULT_CIRCADIAN_REST_RULES.find(
      (r) => r.id === 'bedtime_sleep'
    )!;

    const scheduleSustainedBedtimeSleep = (holdMs: number) => {
      requestArbitratedOverride(
        'rest_bedtime_sleep',
        holdMs,
        () => {
          const now = new Date();
          const stillEnabled = isCircadianRestFeatureEnabled(
            userPrefsRef.current.circadianRestEnabled
          );
          const stillInBedtimeWindow = isMinuteInWindow(
            getMinuteOfDayFromDate(now),
            bedtimeRule.startMinute,
            bedtimeRule.endMinute
          );
          if (
            stillEnabled &&
            stillInBedtimeWindow &&
            !rustPerchedRef.current &&
            !dragging.current &&
            !magicActiveRef.current &&
            !dormantRequestedRef.current &&
            motionStateRef.current === 'rest_bedtime_sleep'
          ) {
            // 夜间睡眠窗内无缝续租，避免每 45s 掀被起身再重新钻被窝
            scheduleSustainedBedtimeSleep(holdMs);
            return;
          }
          // 跨过 06:00 时交由下一拍 evaluateCircadianRestTick 触发 wake_to_morning 无缝掀被伸懒腰
          evaluateCircadianRestTick();
        },
        true
      );
    };

    const tryLegacyCircadianGreeting = () => {
      if (
        rustPerchedRef.current ||
        dragging.current ||
        magicActiveRef.current ||
        arbitratorRef.current.hasActiveLease(Date.now()) ||
        motionStateRef.current !== 'idle'
      ) {
        return;
      }
      const now = new Date();
      const period = resolveCircadianGreetingPeriod(now.getHours());
      if (!period) return;
      const dayKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}:${period}`;
      if (greetedPeriodsRef.current.has(dayKey)) return;
      greetedPeriodsRef.current.add(dayKey);
      const dict = I18N_DICT[localeRef.current];
      if (period === 'morning') {
        enterAmbientState('stretch_break', 2250);
        showTemporaryBubble(dict.bubbleMorning, 3400);
      } else if (period === 'afternoon') {
        enterAmbientState('sip_cocoa', 2650);
        showTemporaryBubble(dict.bubbleAfternoon, 3400);
      } else {
        enterAmbientState('console_concern', 2100);
        showTemporaryBubble(dict.bubbleLateNight, 3600);
      }
    };

    const evaluateCircadianRestTick = () => {
      const enabled = isCircadianRestFeatureEnabled(
        userPrefsRef.current.circadianRestEnabled
      );
      if (!enabled) {
        if (isCircadianRestState(motionStateRef.current)) {
          cancelAmbientLeases();
        }
        tryLegacyCircadianGreeting();
        return;
      }
      const now = new Date();
      const nowMs = now.getTime();
      const curState = motionStateRef.current;
      const idleSecs = isTauriRuntime()
        ? latestIdleSecsRef.current
        : Math.max(0, (nowMs - lastInputActivityAtRef.current) / 1000);

      // 仅当存在 P1+ 活跃租约或非调度器触发的 P0 高阶仪式租约（subRank >= 24）时阻塞；轻量理耳毛等微待机可被正餐/晨起自然接管
      const hasBlockingLease =
        arbitratorRef.current.hasActiveLease(nowMs) &&
        circadianSchedulerRef.current.getActiveRuleId() === null &&
        getMotionSubRank(curState) >= 24;

      const decision = circadianSchedulerRef.current.evaluate({
        now,
        idleSecs,
        currentState: curState,
        hasHigherPriorityLease: hasBlockingLease,
        perched: rustPerchedRef.current,
        dragging: dragging.current,
        magicActive: magicActiveRef.current,
        dormantSilent:
          dormantRequestedRef.current || dormantPhaseRef.current !== 'normal',
        enabled,
      });

      if (decision.action === 'wake_to_morning') {
        requestArbitratedOverride(
          decision.pose,
          decision.holdMs,
          undefined,
          true
        );
        if (decision.showBubble) {
          const dict = I18N_DICT[localeRef.current];
          showTemporaryBubble(dict[decision.bubbleKey], 3800);
        }
        return;
      }

      if (decision.action === 'exit_expired_window') {
        const next = arbitratorRef.current.cancelBelowOrEqual(
          MotionPriority.P0_AMBIENT,
          nowMs
        );
        if (!dragging.current && next !== motionStateRef.current) {
          setMotionState(next);
        }
        return;
      }

      if (decision.action === 'sleep_toss') {
        requestArbitratedOverride(
          decision.pose,
          decision.holdMs,
          () => {
            if (
              !rustPerchedRef.current &&
              !dragging.current &&
              !magicActiveRef.current &&
              motionStateRef.current === 'rest_bedtime_toss'
            ) {
              scheduleSustainedBedtimeSleep(decision.resumeHoldMs);
            }
          },
          true
        );
        return;
      }

      if (decision.action === 'enter_pose') {
        if (decision.pose === 'rest_bedtime_sleep') {
          scheduleSustainedBedtimeSleep(decision.holdMs);
        } else {
          requestArbitratedOverride(
            decision.pose,
            decision.holdMs,
            undefined,
            true
          );
        }
        if (decision.showBubble) {
          const dict = I18N_DICT[localeRef.current];
          showTemporaryBubble(dict[decision.bubbleKey], 3800);
        }
      }
    };

    // 启动 1450ms（待过渡剪辑预解码就绪后）完整播放挥手问好 `wave_hello_single`
    const waveTimer = window.setTimeout(() => {
      enterAmbientState('wave_hello', 1850);
    }, 1450);
    const circadianBootTimer = window.setTimeout(evaluateCircadianRestTick, 5200);
    const circadianInterval = window.setInterval(evaluateCircadianRestTick, 15 * 1000);

    // 场景感知型桌面微待机轮播：自动避开深夜翻书、饭后 20 分钟喝热可可及白天摘星等违和组合
    const ambientRotationTimer = window.setInterval(() => {
      const nowMs = Date.now();
      if (
        rustPerchedRef.current ||
        dragging.current ||
        magicActiveRef.current ||
        arbitratorRef.current.hasActiveLease(nowMs) ||
        motionStateRef.current !== 'idle'
      ) {
        return;
      }
      if (
        isTauriRuntime() &&
        (latestIdleSecsRef.current < 16 || latestIdleSecsRef.current > 84)
      ) {
        return;
      }
      const nowDate = new Date(nowMs);
      const lastDining = circadianSchedulerRef.current.getLastDiningOrTeaAtMs();
      const { step, nextCursor } = selectContextualAmbientIdlePose({
        cursor: ambientRotIdxRef.current,
        hourOfDay: nowDate.getHours(),
        msSinceLastDiningOrTea:
          lastDining > 0
            ? Math.max(0, nowMs - lastDining)
            : Number.POSITIVE_INFINITY,
      });
      ambientRotIdxRef.current = nextCursor;
      enterAmbientState(step.state, step.holdMs);
    }, 56 * 1000);

    return () => {
      window.clearTimeout(waveTimer);
      window.clearTimeout(circadianBootTimer);
      window.clearInterval(circadianInterval);
      window.clearInterval(ambientRotationTimer);
    };
  }, []);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isTauriRuntime()) return;
    suppressClickRef.current = false;
    const stageEl = e.currentTarget;
    const downAltKey = e.altKey;
    const startX = e.screenX;
    const startY = e.screenY;
    const dragThreshold = rustPerchedRef.current ? 10 : PET_DRAG_HYSTERESIS_PX;

    const onMove = (mv: MouseEvent) => {
      if (Math.hypot(mv.screenX - startX, mv.screenY - startY) > dragThreshold) {
        suppressClickRef.current = true;
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      }
    };

    const onUp = (upEv: MouseEvent) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (upEv.button === 0 && !suppressClickRef.current && !dragging.current) {
        const rect = stageEl.getBoundingClientRect();
        handleStageActivate({
          x: upEv.clientX - rect.left,
          y: upEv.clientY - rect.top,
          altKey: upEv.altKey || downAltKey,
        });
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const invokeToggleOptimizer = async () => {
    triggerImpulse(0.016);
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('toggle_optimizer_window_from_pet');
    } else {
      petBridge.emit({ type: 'OPTIMIZER_TOGGLE' });
    }
  };

  const invokeTouchZone = (zone: PetTouchZone = 'head') => {
    if (isTauriRuntime()) {
      void import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke('trigger_pet_pat_interaction', { zone }))
        .catch(() => {});
      return;
    }
    const nowMs = Date.now();
    fallbackComboHitsRef.current = fallbackComboHitsRef.current.filter(
      (t) => nowMs - t <= 4500
    );
    fallbackComboHitsRef.current.push(nowMs);
    let comboTriggered = false;
    if (
      nowMs >= fallbackComboCooldownUntilRef.current &&
      fallbackComboHitsRef.current.length >= 3
    ) {
      comboTriggered = true;
      fallbackComboHitsRef.current = [];
      fallbackComboCooldownUntilRef.current = nowMs + 8000;
    }
    triggerInteractionSfx(
      comboTriggered
        ? 'pet_combo'
        : motionStateRef.current === 'sleepy' ||
            isBedtimeQuiltState(motionStateRef.current)
          ? 'bubble_pop'
          : zone === 'cheek'
            ? 'pet_poke'
            : zone === 'tail'
              ? 'pet_tail'
              : 'pet_pat'
    );
    playTouchZoneVisualOnly(zone, comboTriggered);
  };

  const invokeMagicBubbleAction = () => {
    if (!isTauriRuntime() || !magicState) return;
    triggerImpulse(0.018);
    void import('@tauri-apps/api/core')
      .then(({ invoke }) => {
        if (magicState.phase === 'review_ready') {
          return invoke('open_magic_review');
        }
        if (magicState.canUndo) {
          return invoke('undo_last_magic_optimization');
        }
        if (magicState.canTriggerCast || magicState.canConfirmConsent) {
          return invoke('trigger_magic_optimize_now');
        }
      })
      .catch((err) => console.warn('[magic] bubble action failed:', err));
  };

  const handleStarBubbleAction = (
    action: 'open_star' | 'dismiss_forever' | 'dismiss_later'
  ) => {
    const nowMs = Date.now();
    if (nowMs - lastStarActionAtRef.current < 350) return;
    lastStarActionAtRef.current = nowMs;
    if (starRetireTimerRef.current) {
      window.clearTimeout(starRetireTimerRef.current);
      starRetireTimerRef.current = null;
    }
    setStarBubbleHovered(false);
    setStarSessionActive(false);
    starShownReportedRef.current = false;
    starBubbleVisibleRef.current = false;
    notifyNativeStarBubbleHeight(0);
    if (action === 'open_star') {
      emitParticles('confetti');
      setCopiedPulseSeq((n) => n + 1);
      triggerImpulse(0.022);
      triggerInteractionSfx('optimize_done');
    } else {
      triggerImpulse(0.012);
    }
    const curPrefs = loadLocalUserPrefsMirror();
    void dispatchNativeStarPromptAction(
      action,
      { ...curPrefs, star_prompt: starPrompt },
      true
    ).then((nextStar) => {
      setStarPrompt(nextStar);
      petBridge.emit({ type: 'STAR_PROMPT_UPDATED', starPrompt: nextStar });
    });
  };
  const handleStarBubbleActionRef = useRef(handleStarBubbleAction);
  handleStarBubbleActionRef.current = handleStarBubbleAction;

  // Tauri 原生环境以 `rustPerched` 为唯一权威贴墙源，防止离墙瞬间残留的 `companion.pose` 阻断 `peeking_end` / `peeking_to_dancing`
  const isAuthoritativelyPerched = isTauriRuntime()
    ? rustPerched
    : rustPerched || Boolean(companion.pose);

  const effectiveMotionState: PetMotionState = isAuthoritativelyPerched
    ? 'peeking'
    : motionState === 'peeking'
      ? 'idle'
      : motionState;

  const effectiveDormantPhase: SenaDormantPhase =
    dormantRequested && dormantPhase === 'normal' ? 'retracting' : dormantPhase;
  const isDormantSilent =
    dormantRequested || effectiveDormantPhase !== 'normal';

  const isMagicCastingNow =
    magicState?.phase === 'casting' ||
    magicState?.phase === 'pasting_back' ||
    (isAuthoritativelyPerched && perchedCasting);
  const isOptimizingForStar = optimizerGenerating || isMagicCastingNow;
  const isMagicBubbleInteractive =
    !isDormantSilent &&
    Boolean(
      magicState &&
        (magicState.phase === 'review_ready' ||
          magicState.canTriggerCast ||
          magicState.canConfirmConsent ||
          magicState.canUndo)
    );

  const nowSecsForStar = Math.floor(starIdleClock / 1000);
  const starEligibleForPolling =
    starStatusReady &&
    !isDormantSilent &&
    starPrompt.state === 'pending' &&
    (starSessionActive || canTriggerStarPrompt(starPrompt, nowSecsForStar));
  const whatsNewUpgradeEligible =
    petPrefsReady &&
    !isDormantSilent &&
    evaluateWhatsNewUpgradeState({ prefs: userPrefs, currentVersion: appVersion })
      .eligible;
  const idlePollingNeeded = starEligibleForPolling || whatsNewUpgradeEligible;

  useEffect(() => {
    if (!idlePollingNeeded) return;
    const timer = window.setInterval(() => {
      setStarIdleClock(Date.now());
    }, 500);
    return () => window.clearInterval(timer);
  }, [idlePollingNeeded]);

  const localIdleMs = Math.max(
    0,
    starIdleClock - lastInputActivityAtRef.current
  );
  const effectiveIdleMs = isTauriRuntime()
    ? Math.min(localIdleMs, latestIdleSecsRef.current * 1000)
    : localIdleMs;
  const isStarBusy =
    isDormantSilent ||
    optimizerGenerating ||
    (magicState !== null && magicState.phase !== 'idle') ||
    isMagicCastingNow ||
    dragging.current ||
    effectiveMotionState === 'typing' ||
    effectiveMotionState === 'thinking' ||
    effectiveMotionState === 'magic_cast';

  const starBubbleVisible =
    starStatusReady &&
    !isDormantSilent &&
    petBubbleAvailable &&
    shouldRenderStarPromptSurface({
      starPrompt,
      sessionActive: starSessionActive,
      nowSecs: nowSecsForStar,
      idleMs: effectiveIdleMs,
      isBusy: isStarBusy,
    });
  starBubbleVisibleRef.current = starBubbleVisible;

  const whatsNewBubbleVisible =
    petPrefsReady &&
    shouldRenderWhatsNewPetBubble({
      prefs: userPrefs,
      currentVersion: appVersion,
      petBubbleAvailable,
      isDormant: isDormantSilent,
      isBusy: isStarBusy,
      starBubbleVisible,
      idleMs: effectiveIdleMs,
      sessionActive: whatsNewSessionActive,
    });
  whatsNewBubbleVisibleRef.current = whatsNewBubbleVisible;

  const commitWhatsNewSeenFromPet = () => {
    const nextGuides = acknowledgeWhatsNewVersion(
      userPrefs.clientProfile?.progressiveGuides,
      appVersion
    );
    const nextPrefs: StoredUserPreferences = {
      ...userPrefs,
      clientProfile: {
        ...(userPrefs.clientProfile ?? {}),
        progressiveGuides: nextGuides,
      },
    };
    setUserPrefs(nextPrefs);
    void persistNativePreferences(nextPrefs);
    petBridge.emit({
      type: 'PROGRESSIVE_GUIDES_UPDATED',
      progressiveGuides: nextGuides,
    });
  };

  const handleWhatsNewBubbleAction = (
    action: 'open_whats_new' | 'dismiss_whats_new'
  ) => {
    if (whatsNewRetireTimerRef.current) {
      window.clearTimeout(whatsNewRetireTimerRef.current);
      whatsNewRetireTimerRef.current = null;
    }
    setStarBubbleHovered(false);
    setWhatsNewSessionActive(false);
    whatsNewBubbleVisibleRef.current = false;
    notifyNativeStarBubbleHeight(0);
    commitWhatsNewSeenFromPet();
    if (action === 'open_whats_new') {
      triggerImpulse(0.02);
      emitParticles('tail_star');
      if (!optimizerShowcaseRef.current) {
        void invokeToggleOptimizer();
      }
      window.setTimeout(() => {
        petBridge.emit({ type: 'OPEN_HELP_MANUAL', helpTab: 'whats_new' });
      }, 80);
    } else {
      triggerImpulse(0.012);
    }
  };
  const handleWhatsNewBubbleActionRef = useRef(handleWhatsNewBubbleAction);
  handleWhatsNewBubbleActionRef.current = handleWhatsNewBubbleAction;

  useEffect(() => {
    if (whatsNewBubbleVisible && !whatsNewSessionActive) {
      setWhatsNewSessionActive(true);
    }
  }, [whatsNewBubbleVisible, whatsNewSessionActive]);

  useEffect(() => {
    if (!whatsNewBubbleVisible || starBubbleHovered) {
      if (whatsNewRetireTimerRef.current) {
        window.clearTimeout(whatsNewRetireTimerRef.current);
        whatsNewRetireTimerRef.current = null;
      }
      return;
    }
    whatsNewRetireTimerRef.current = window.setTimeout(() => {
      whatsNewRetireTimerRef.current = null;
      handleWhatsNewBubbleActionRef.current('dismiss_whats_new');
    }, WHATS_NEW_PET_BUBBLE_AUTO_RETIRE_MS);
    return () => {
      if (whatsNewRetireTimerRef.current) {
        window.clearTimeout(whatsNewRetireTimerRef.current);
        whatsNewRetireTimerRef.current = null;
      }
    };
  }, [whatsNewBubbleVisible, starBubbleHovered]);

  useEffect(() => {
    if (!starBubbleVisible || starShownReportedRef.current) return;
    starShownReportedRef.current = true;
    setStarSessionActive(true);
    const curPrefs = loadLocalUserPrefsMirror();
    void markNativeStarPromptShown({
      ...curPrefs,
      star_prompt: starPrompt,
    }).then((nextStar) => {
      setStarPrompt(nextStar);
      petBridge.emit({ type: 'STAR_PROMPT_UPDATED', starPrompt: nextStar });
    });
  }, [starBubbleVisible, starPrompt]);

  // 已展示一次的加星气泡若被用户开始打字/魔法优化/休眠/拖拽打断，立即按“稍后再说”落盘 7 天冷却，绝不在同一会话内反复回弹
  useEffect(() => {
    if (!starSessionActive) return;
    if (isStarBusy || !petBubbleAvailable) {
      handleStarBubbleActionRef.current('dismiss_later');
    }
  }, [starSessionActive, isStarBusy, petBubbleAvailable]);

  // 非悬停状态下满 18 秒未点击则自动温和收起并落盘 7 天冷却；鼠标移入气泡期间暂停倒计时保障从容点击“不再提醒”
  useEffect(() => {
    if (!starBubbleVisible || starBubbleHovered) {
      if (starRetireTimerRef.current) {
        window.clearTimeout(starRetireTimerRef.current);
        starRetireTimerRef.current = null;
      }
      return;
    }
    starRetireTimerRef.current = window.setTimeout(() => {
      starRetireTimerRef.current = null;
      handleStarBubbleActionRef.current('dismiss_later');
    }, STAR_PROMPT_BUBBLE_AUTO_RETIRE_MS);
    return () => {
      if (starRetireTimerRef.current) {
        window.clearTimeout(starRetireTimerRef.current);
        starRetireTimerRef.current = null;
      }
    };
  }, [starBubbleVisible, starBubbleHovered]);

  const dictNow = I18N_DICT[locale];
  const starBubbleModel = starBubbleVisible
    ? {
        copy: dictNow.starPromptCopy(starPrompt.optimize_count),
        goLabel: dictNow.starPromptGoBtn,
        neverLabel: dictNow.starPromptNeverBtn,
        laterTip: dictNow.starPromptLaterTip,
      }
    : null;
  const whatsNewBubbleModel = whatsNewBubbleVisible
    ? {
        copy: dictNow.l3WhatsNewPetCopy(appVersion),
        openLabel: dictNow.l3WhatsNewOpenBtn,
        dismissTip: dictNow.l3WhatsNewDismissTip,
      }
    : null;

  const handleStageActivate = (point: SenaStagePointerEvent) => {
    const nowMs = Date.now();
    const postDragSuppressed = shouldSuppressPostDragClick({
      dragging: dragging.current,
      nowMs,
      lastDragEndedAtMs: lastDragEndedAtRef.current,
    });
    if (isTauriRuntime()) {
      if (postDragSuppressed) {
        return;
      }
      const spatialMode = resolvePetSpatialMode(
        effectiveMotionState,
        isAuthoritativelyPerched
      );
      const { action } = evaluatePetClickDispatch({
        x: point.x,
        y: point.y,
        spatialMode,
        altKey: point.altKey,
        dragMovedBeyondThreshold: postDragSuppressed,
        nowMs,
        lastAcceptedClickAtMs: 0,
      });
      if (action.type === 'toggle_optimizer') {
        void invokeToggleOptimizer();
      } else if (action.type === 'pat_head') {
        invokeTouchZone('head');
      } else if (action.type === 'poke_cheek') {
        invokeTouchZone('cheek');
      } else if (action.type === 'touch_tail') {
        invokeTouchZone('tail');
      }
      return;
    }

    const dragMoved = suppressClickRef.current || postDragSuppressed;
    suppressClickRef.current = false;

    if (isDormantSilent) {
      if (!dragMoved && point.x >= 56 && point.x <= 132 && point.y >= 2 && point.y <= 86) {
        void invokeToggleOptimizer();
      }
      return;
    }

    const spatialMode = resolvePetSpatialMode(
      effectiveMotionState,
      isAuthoritativelyPerched
    );
    const { action, nextAcceptedClickAtMs } = evaluatePetClickDispatch({
      x: point.x,
      y: point.y,
      spatialMode,
      altKey: point.altKey,
      dragMovedBeyondThreshold: dragMoved,
      nowMs: Date.now(),
      lastAcceptedClickAtMs: lastAcceptedClickAtRef.current,
    });
    lastAcceptedClickAtRef.current = nextAcceptedClickAtMs;

    if (action.type === 'toggle_optimizer') {
      void invokeToggleOptimizer();
    } else if (action.type === 'pat_head') {
      invokeTouchZone('head');
    } else if (action.type === 'poke_cheek') {
      invokeTouchZone('cheek');
    } else if (action.type === 'touch_tail') {
      invokeTouchZone('tail');
    }
  };

  const safeBubbleText = resolveDormantSafeBubbleText(
    isDormantSilent ? 'dormant' : 'normal',
    magicState?.bubbleText ?? bubbleText ?? companion.bubble
  );

  return (
    <div
      data-wall-state={isAuthoritativelyPerched ? 'perched' : companion.state}
      data-emotion={companion.emotion}
      data-dormant={isDormantSilent ? 'true' : 'false'}
      onMouseDown={handleMouseDown}
      onContextMenu={(e) => {
        e.preventDefault();
        if (e.shiftKey || e.metaKey) {
          if (isTauriRuntime()) {
            void import('@tauri-apps/api/core')
              .then(({ invoke }) => invoke('popup_pet_quick_menu'))
              .catch(() => {});
          } else {
            petBridge.emit({ type: 'OPEN_COMPANION_SETTINGS' });
            petBridge.emit({ type: 'OPTIMIZER_TOGGLE' });
          }
          return;
        }
        if (isTauriRuntime()) {
          // Tauri 原生环境由 8ms NativePetPointerArbiter 统一仲裁单击触摸与右键双击休眠切换
          return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        const relX = e.clientX - rect.left;
        const relY = e.clientY - rect.top;
        const verdict = rightDoubleTapRef.current.recordTap({
          nowMs: Date.now(),
          x: relX,
          y: relY,
          shiftKey: e.shiftKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          ctrlKey: e.ctrlKey,
        });
        if (verdict === 'double_toggle') {
          toggleDormantMode();
          return;
        }
        if (isDormantSilent || verdict !== 'single_tap') {
          return;
        }
        const spatialMode = resolvePetSpatialMode(
          effectiveMotionState,
          isAuthoritativelyPerched
        );
        const zone = classifyPetTouchZone(relX, relY, spatialMode);
        invokeTouchZone(zone);
      }}
      style={{
        position: 'relative',
        width: 180,
        height: 220,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <SenaCharacter
        skin={skin}
        motionState={effectiveMotionState}
        activeExpert={activeExpert}
        expertShowcase={optimizerShowcase || isMagicCastingNow}
        keyStrike={keyStrike}
        copiedPulseSeq={copiedPulseSeq}
        impulseSeq={impulseSeq}
        impulseStrength={impulseStrength}
        reactionCue={reactionCue}
        facingDir={facingDir}
        dragVx={dragVx}
        railSliding={railSliding}
        landImpulseSeq={landImpulseSeq}
        gazeOffset={gazeOffset}
        particleBurst={particleBurst}
        magicCasting={isMagicCastingNow}
        isOptimizing={isOptimizingForStar}
        dormantRequested={dormantRequested}
        dormantCompletionTwinkleSeq={dormantCompletionTwinkleSeq}
        onDormantPhaseChange={setDormantPhase}
        liveTypingKpm={liveTypingKpm}
        farewell={farewell}
        magicBubbleInteractive={isMagicBubbleInteractive}
        onMagicBubbleClick={invokeMagicBubbleAction}
        starPromptBubble={starBubbleModel}
        onStarPromptAction={handleStarBubbleAction}
        whatsNewBubble={whatsNewBubbleModel}
        onWhatsNewAction={handleWhatsNewBubbleAction}
        onStarBubbleHeightChange={notifyNativeStarBubbleHeight}
        onStarBubbleHoverChange={setStarBubbleHovered}
        cancelSerial={companion.cancelSerial}
        expression={touchEmotion ?? companion.expression}
        ambient={companion.ambient}
        wallPose={isAuthoritativelyPerched ? companion.pose : null}
        bubbleText={safeBubbleText}
        onStageActivate={handleStageActivate}
        onTouchZone={invokeTouchZone}
      />
    </div>
  );
};
