import React, { useEffect, useRef, useState } from 'react';
import { freshNativeTime } from '../../companion/nativeDelivery';
import { useCompanion } from '../../companion/useCompanion';
import { usePetSkin } from '../../companion/usePetSkin';
import type { Emotion } from '../../companion/contracts';
import { SenaCharacter, SenaStagePointerEvent } from '../../components/SenaCharacter';
import { isTauriRuntime, petBridge } from '../../shared/bridge';
import { I18N_DICT, loadAppLocale } from '../../shared/i18n';
import {
  classifyPetTouchZone,
  evaluatePetClickDispatch,
  PET_DRAG_HYSTERESIS_PX,
  resolveCircadianGreetingPeriod,
  resolvePetSpatialMode,
} from '../../shared/petInteraction';
import {
  formatAgentStatusBubble,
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
  PetGazePayload,
  PetMotionState,
  PetParticleBurst,
  PetStrollPayload,
  PetTouchFeedbackPayload,
  PetTouchZone,
} from '../../shared/types';

export const PetWindowApp: React.FC = () => {
  const [locale, setLocale] = useState<AppLocale>(() => loadAppLocale());
  const localeRef = useRef<AppLocale>(locale);
  localeRef.current = locale;

  const [motionState, setMotionState] = useState<PetMotionState>('idle');
  const [rustPerched, setRustPerched] = useState<boolean>(false);
  const [activeExpert, setActiveExpert] =
    useState<ExpertId>('software_architect');
  const [keyStrike, setKeyStrike] = useState<KeyStrikePayload | null>(null);
  const [copiedPulseSeq, setCopiedPulseSeq] = useState<number>(0);
  const [bubbleText, setBubbleText] = useState<string | undefined>(undefined);
  const [magicState, setMagicState] = useState<MagicStatePayload | null>(null);
  const [facingDir, setFacingDir] = useState<1 | -1>(1);
  const [dragVx, setDragVx] = useState<number>(0);
  const [landImpulseSeq, setLandImpulseSeq] = useState<number>(0);
  const [gazeOffset, setGazeOffset] = useState<{ x: number; y: number } | null>(null);
  const [particleBurst, setParticleBurst] = useState<PetParticleBurst | null>(null);
  const [touchEmotion, setTouchEmotion] = useState<Emotion | null>(null);
  const { skin } = usePetSkin();

  const p0OverrideUntilRef = useRef<number>(0);
  const p0TimerRef = useRef<number | null>(null);
  const bubbleTimerRef = useRef<number | null>(null);
  const touchEmotionTimerRef = useRef<number | null>(null);
  const particleSeqRef = useRef<number>(0);
  const lastTouchVisualAtRef = useRef<number>(0);
  const fallbackComboHitsRef = useRef<number[]>([]);
  const fallbackComboCooldownUntilRef = useRef<number>(0);
  const lastClipboardBubbleAtRef = useRef<number>(0);
  const greetedPeriodsRef = useRef<Set<string>>(new Set());
  const suppressClickRef = useRef<boolean>(false);
  const lastAcceptedClickAtRef = useRef<number>(0);
  const prevRustStateRef = useRef<PetMotionState>('idle');
  const rustPerchedRef = useRef<boolean>(false);
  const motionStateRef = useRef<PetMotionState>('idle');
  motionStateRef.current = motionState;
  const ambientStateRef = useRef<PetMotionState | null>(null);
  const magicActiveRef = useRef<boolean>(false);

  const dragging = useRef(false);
  const companion = useCompanion(
    locale,
    () =>
      dragging.current ||
      magicActiveRef.current ||
      bubbleTimerRef.current !== null ||
      Date.now() < p0OverrideUntilRef.current,
    (reason) => {
      if (reason === 'drag') {
        rustPerchedRef.current = false;
        setRustPerched(false);
        prevRustStateRef.current = 'idle';
        if (Date.now() >= p0OverrideUntilRef.current) setMotionState('idle');
      }
    }
  );

  const showTemporaryBubble = (text: string, durationMs = 2600) => {
    if (bubbleTimerRef.current) {
      window.clearTimeout(bubbleTimerRef.current);
    }
    setBubbleText(text);
    bubbleTimerRef.current = window.setTimeout(() => {
      setBubbleText(undefined);
      bubbleTimerRef.current = null;
    }, durationMs);
  };

  const enterP0State = (target: PetMotionState, holdMs: number) => {
    if (p0TimerRef.current) {
      window.clearTimeout(p0TimerRef.current);
      p0TimerRef.current = null;
    }
    if (!rustPerchedRef.current) {
      companion.interrupt();
    }
    p0OverrideUntilRef.current = Date.now() + holdMs;
    setMotionState(target);
    p0TimerRef.current = window.setTimeout(() => {
      p0OverrideUntilRef.current = 0;
      ambientStateRef.current = null;
      setMotionState(prevRustStateRef.current);
      p0TimerRef.current = null;
    }, holdMs);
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
    if (now - lastTouchVisualAtRef.current < 120) return;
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
        flashPerchedEmotion('playful', 1800);
      } else {
        prevRustStateRef.current = 'idle';
        enterP0State('combo_cheer', 1350);
      }
      showTemporaryBubble(dict.bubbleComboCheer, 2800);
      return;
    }

    if (!rustPerchedRef.current && motionStateRef.current === 'sleepy') {
      if (isTauriRuntime()) {
        triggerInteractionSfx('bubble_pop');
      }
      emitParticles('sleep_pop');
      prevRustStateRef.current = 'idle';
      enterP0State('wake_blink', 1250);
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
      flashPerchedEmotion(
        zone === 'cheek' ? 'curious' : zone === 'tail' ? 'playful' : 'caring',
        1500
      );
      if (zone === 'head') {
        setCopiedPulseSeq((n) => n + 1);
      }
      showTemporaryBubble(bubble, 2400);
      return;
    }
    if (zone === 'cheek') {
      enterP0State('poke_cheek', 1000);
    } else if (zone === 'tail') {
      enterP0State('tail_flick', 1050);
    } else {
      enterP0State('pat', 950);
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
      flashPerchedEmotion('curious', 1600);
      showTemporaryBubble(dict.bubbleDizzy, 2600);
      return;
    }
    enterP0State('dizzy', 1200);
    showTemporaryBubble(dict.bubbleDizzy, 2600);
  };

  const enterAmbientState = (target: PetMotionState, holdMs: number) => {
    if (
      rustPerchedRef.current ||
      dragging.current ||
      magicActiveRef.current ||
      p0OverrideUntilRef.current > Date.now() ||
      !['idle', 'cooldown', 'fidget'].includes(motionStateRef.current)
    ) {
      return;
    }
    ambientStateRef.current = target;
    enterP0State(target, holdMs);
  };

  const cancelAmbientState = () => {
    if (!ambientStateRef.current || Date.now() >= p0OverrideUntilRef.current) return;
    ambientStateRef.current = null;
    p0OverrideUntilRef.current = 0;
    if (p0TimerRef.current) {
      window.clearTimeout(p0TimerRef.current);
      p0TimerRef.current = null;
    }
    setMotionState(prevRustStateRef.current);
  };

  useEffect(() => {
    const unsubBus = petBridge.subscribe((msg) => {
      const dict = I18N_DICT[localeRef.current];
      if (msg.type === 'LOCALE_CHANGED' && msg.locale) {
        setLocale(msg.locale);
      } else if (msg.type === 'OPTIMIZER_THINKING_START') {
        if (msg.activeExpert) setActiveExpert(msg.activeExpert);
        if (!rustPerchedRef.current) {
          enterP0State('thinking', 30000);
        }
        showTemporaryBubble(dict.bubbleThinking, 12000);
      } else if (msg.type === 'OPTIMIZER_DONE') {
        if (msg.activeExpert) setActiveExpert(msg.activeExpert);
        emitParticles('confetti');
        if (!rustPerchedRef.current) {
          enterP0State('happy', 2200);
        } else {
          setCopiedPulseSeq((n) => n + 1);
        }
        showTemporaryBubble(dict.bubbleDone, 2600);
      } else if (msg.type === 'OPTIMIZER_COPIED') {
        if (!rustPerchedRef.current) {
          enterP0State('happy', 2200);
        } else {
          setCopiedPulseSeq((n) => n + 1);
        }
        showTemporaryBubble(dict.bubbleCopiedPrompt, 2400);
      }
    });

    let alive = true;
    const detach: Array<() => void> = [];
    const keep = (fn: () => void) => {
      if (alive) detach.push(fn);
      else fn();
    };
    const syncNativeState = (state: PetMotionState) => {
      const previousState = prevRustStateRef.current;
      const perchedNow = state === 'peeking';
      rustPerchedRef.current = perchedNow;
      setRustPerched(perchedNow);
      prevRustStateRef.current = state;
      if (!dragging.current && (perchedNow || Date.now() >= p0OverrideUntilRef.current)) {
        setMotionState(state);
      }
      if (
        previousState === 'sleepy' &&
        state === 'idle' &&
        !perchedNow &&
        !dragging.current &&
        Date.now() >= p0OverrideUntilRef.current
      ) {
        triggerInteractionSfx('bubble_pop');
        emitParticles('sleep_pop');
        window.setTimeout(() => enterAmbientState('wake_blink', 1200), 20);
      }
    };

    const applyMagicPayload = (p: MagicStatePayload) => {
      if (!alive) return;
      setMagicState(p);
      magicActiveRef.current = p.phase !== 'idle';
      if (p.phase !== 'idle') {
        cancelAmbientState();
      }
      if (p.phase === 'casting' || p.phase === 'pasting_back') {
        if (!rustPerchedRef.current) {
          enterP0State('magic_cast', 65000);
        }
      } else if (p.phase === 'success_undoable' || p.phase === 'clipboard_fallback') {
        emitParticles('confetti');
        setCopiedPulseSeq((n) => n + 1);
        if (!rustPerchedRef.current) {
          enterP0State('happy', 3200);
        }
      } else if (p.phase === 'suggest_ready' || p.phase === 'awaiting_consent') {
        if (!rustPerchedRef.current && motionStateRef.current === 'idle') {
          enterP0State('waiting_perk', 18000);
        }
      } else if (p.phase === 'failed_recover') {
        if (!rustPerchedRef.current) {
          enterP0State('console_concern', 2600);
        }
      } else if (
        p.phase === 'idle' &&
        (motionStateRef.current === 'magic_cast' ||
          motionStateRef.current === 'waiting_perk')
      ) {
        if (p0TimerRef.current) {
          window.clearTimeout(p0TimerRef.current);
          p0TimerRef.current = null;
        }
        p0OverrideUntilRef.current = 0;
        setMotionState(prevRustStateRef.current);
      }
    };

    if (isTauriRuntime()) {
      void import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke<MagicStatePayload>('get_magic_state'))
        .then((initial) => {
          if (initial) applyMagicPayload(initial);
        })
        .catch(() => {});

      void import('@tauri-apps/api/event')
        .then(({ listen }) =>
          Promise.all([
            listen<MagicStatePayload>('sena://magic-state', (ev) => {
              applyMagicPayload(ev.payload);
            }).then(keep),
            listen<PetDragMotionPayload>('sena://pet-drag-motion', (ev) => {
              if (!alive) return;
              const dm = ev.payload;
              if (dm.phase === 'started') {
                dragging.current = true;
                rustPerchedRef.current = false;
                setRustPerched(false);
                companion.interrupt();
                if (p0TimerRef.current) window.clearTimeout(p0TimerRef.current);
                p0OverrideUntilRef.current = 0;
                setDragVx(0);
                setMotionState('lifted');
              } else if (dm.phase === 'moving') {
                dragging.current = true;
                setDragVx(dm.vx);
                if (motionStateRef.current !== 'lifted') {
                  setMotionState('lifted');
                }
              } else if (dm.phase === 'landed') {
                dragging.current = false;
                setDragVx(0);
                setLandImpulseSeq((n) => n + 1);
                prevRustStateRef.current = 'idle';
                setMotionState('idle');
              }
            }).then(keep),
            listen('sena://pet-drag-ended', () => {
              if (alive) {
                dragging.current = false;
                setDragVx(0);
                if (motionStateRef.current === 'lifted') {
                  setLandImpulseSeq((n) => n + 1);
                  setMotionState('idle');
                }
              }
            }).then(keep),
            listen<PetStrollPayload>('sena://pet-stroll', (ev) => {
              if (!alive || dragging.current || magicActiveRef.current) return;
              const st = ev.payload;
              if (st.dir === -1 || st.dir === 1) {
                setFacingDir(st.dir);
              }
              if (st.phase === 'walking') {
                cancelAmbientState();
                if (!rustPerchedRef.current && Date.now() >= p0OverrideUntilRef.current) {
                  setMotionState('walking');
                }
              } else if (st.phase === 'edge_peek') {
                if (!rustPerchedRef.current && Date.now() >= p0OverrideUntilRef.current) {
                  enterP0State('edge_peek', 1450);
                  showTemporaryBubble(I18N_DICT[localeRef.current].bubbleEdgePeek, 2400);
                }
              } else if (st.phase === 'stopped') {
                if (motionStateRef.current === 'walking') {
                  setMotionState(prevRustStateRef.current);
                }
              }
            }).then(keep),
            listen<PetGazePayload>('sena://pet-gaze', (ev) => {
              if (alive) {
                setGazeOffset({ x: ev.payload.gx, y: ev.payload.gy });
              }
            }).then(keep),
            listen('sena://pet-dizzy', () => {
              if (alive) {
                playDizzyVisualOnly();
              }
            }).then(keep),
            listen<PetTouchFeedbackPayload>('sena://pet-touch-feedback', (ev) => {
              if (alive) {
                playTouchZoneVisualOnly(ev.payload.zone, ev.payload.comboTriggered);
              }
            }).then(keep),
            listen('sena://pet-pat-feedback', () => {
              if (alive) {
                playTouchZoneVisualOnly('head');
              }
            }).then(keep),
            listen<KeyStrikePayload & { observedAtMs: number }>(
              'sena://key-strike',
              (ev) => {
                cancelAmbientState();
                if (
                  !alive ||
                  dragging.current ||
                  !freshNativeTime(ev.payload.observedAtMs, Date.now())
                ) {
                  return;
                }
                if (
                  ev.payload.state !== 'peeking' &&
                  Date.now() < p0OverrideUntilRef.current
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
                if (!['idle', 'fidget', 'cooldown'].includes(ev.payload.state)) {
                  cancelAmbientState();
                }
                if (
                  ev.payload.clipboardJustCopied &&
                  ev.payload.state !== 'peeking' &&
                  !dragging.current
                ) {
                  setCopiedPulseSeq((n) => n + 1);
                  if (
                    !magicActiveRef.current &&
                    Date.now() >= p0OverrideUntilRef.current &&
                    (motionStateRef.current === 'idle' || motionStateRef.current === 'walking')
                  ) {
                    enterP0State('inspire_nod', 950);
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
                if (motionStateRef.current === 'walking' && ev.payload.state === 'idle') {
                  prevRustStateRef.current = 'idle';
                } else {
                  syncNativeState(ev.payload.state);
                }
              }
            ).then(keep),
            listen<AgentStatusEventPayload>('sena://agent-status', (ev) => {
              if (!alive || dragging.current || magicActiveRef.current) return;
              cancelAmbientState();
              const p = ev.payload;
              if (p.status === 'idle') {
                if (p0TimerRef.current) {
                  window.clearTimeout(p0TimerRef.current);
                  p0TimerRef.current = null;
                }
                p0OverrideUntilRef.current = 0;
                setBubbleText(undefined);
                setMotionState(prevRustStateRef.current);
                return;
              }
              const bubble = formatAgentStatusBubble(p, localeRef.current);
              if (rustPerchedRef.current) {
                if (p.status === 'done') {
                  emitParticles('confetti');
                  setCopiedPulseSeq((n) => n + 1);
                }
                if (bubble) showTemporaryBubble(bubble, 5500);
                return;
              }
              if (p.status === 'thinking') {
                enterP0State('thinking', 45000);
                if (bubble) showTemporaryBubble(bubble, 9000);
              } else if (p.status === 'waiting') {
                if (
                  motionStateRef.current === 'thinking' &&
                  Date.now() < p0OverrideUntilRef.current
                ) {
                  if (bubble) showTemporaryBubble(bubble, 6500);
                  return;
                }
                enterP0State('waiting_perk', 6000);
                if (bubble) showTemporaryBubble(bubble, 6500);
              } else if (p.status === 'done') {
                emitParticles('confetti');
                setCopiedPulseSeq((n) => n + 1);
                enterP0State('happy', 3000);
                if (bubble) showTemporaryBubble(bubble, 4500);
              } else if (p.status === 'error') {
                enterP0State('console_concern', 3000);
                if (bubble) showTemporaryBubble(bubble, 5500);
              }
            }).then(keep),
          ])
        )
        .catch(() => {});
    }

    const releaseStuckDrag = (ev: MouseEvent) => {
      if (dragging.current && ev.buttons === 0) {
        dragging.current = false;
      }
    };
    window.addEventListener('mousemove', releaseStuckDrag);
    window.addEventListener('mouseup', releaseStuckDrag);

    return () => {
      alive = false;
      window.removeEventListener('mousemove', releaseStuckDrag);
      window.removeEventListener('mouseup', releaseStuckDrag);
      if (p0TimerRef.current) window.clearTimeout(p0TimerRef.current);
      if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
      if (touchEmotionTimerRef.current) window.clearTimeout(touchEmotionTimerRef.current);
      unsubBus();
      detach.forEach((stop) => stop());
    };
  }, []);

  useEffect(() => {
    const tryCircadianGreeting = () => {
      if (
        rustPerchedRef.current ||
        dragging.current ||
        magicActiveRef.current ||
        Date.now() < p0OverrideUntilRef.current ||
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
        enterAmbientState('stretch_break', 3200);
        showTemporaryBubble(dict.bubbleMorning, 3400);
      } else if (period === 'afternoon') {
        enterAmbientState('sip_cocoa', 3000);
        showTemporaryBubble(dict.bubbleAfternoon, 3400);
      } else {
        enterAmbientState('console_concern', 3000);
        showTemporaryBubble(dict.bubbleLateNight, 3600);
      }
    };

    const waveTimer = window.setTimeout(() => {
      enterAmbientState('wave_hello', 1600);
    }, 1000);
    const circadianBootTimer = window.setTimeout(tryCircadianGreeting, 9500);
    const circadianInterval = window.setInterval(tryCircadianGreeting, 3 * 60 * 1000);
    const stretchTimer = window.setInterval(() => {
      enterAmbientState('stretch_break', 3200);
    }, 6 * 60 * 1000);
    const sipTimer = window.setInterval(() => {
      enterAmbientState('sip_cocoa', 3000);
    }, 9 * 60 * 1000);
    return () => {
      window.clearTimeout(waveTimer);
      window.clearTimeout(circadianBootTimer);
      window.clearInterval(circadianInterval);
      window.clearInterval(stretchTimer);
      window.clearInterval(sipTimer);
    };
  }, []);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !isTauriRuntime()) return;
    suppressClickRef.current = false;
    const stageEl = e.currentTarget;
    const downAltKey = e.altKey;
    const startX = e.screenX;
    const startY = e.screenY;
    const dragThreshold = rustPerchedRef.current ? 10 : PET_DRAG_HYSTERESIS_PX;

    void import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('prepare_pet_click_interaction'))
      .catch(() => {});

    const onMove = async (mv: MouseEvent) => {
      if (Math.hypot(mv.screenX - startX, mv.screenY - startY) > dragThreshold) {
        suppressClickRef.current = true;
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        dragging.current = true;
        rustPerchedRef.current = false;
        setRustPerched(false);
        companion.interrupt();
        if (p0TimerRef.current) window.clearTimeout(p0TimerRef.current);
        if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
        bubbleTimerRef.current = null;
        p0OverrideUntilRef.current = 0;
        setBubbleText(undefined);
        setMotionState('lifted');
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('begin_pet_drag');
          const { getCurrentWindow } = await import('@tauri-apps/api/window');
          await getCurrentWindow().startDragging();
        } catch {
          dragging.current = false;
          setMotionState('idle');
          void import('@tauri-apps/api/core')
            .then(({ invoke }) => invoke('notify_user_dragged_pet'))
            .catch(() => {});
        }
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
        : motionStateRef.current === 'sleepy'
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
    void import('@tauri-apps/api/core')
      .then(({ invoke }) => {
        if (magicState.canUndo) {
          return invoke('undo_last_magic_optimization');
        }
        if (magicState.canTriggerCast || magicState.canConfirmConsent) {
          return invoke('trigger_magic_optimize_now');
        }
      })
      .catch(() => {});
  };

  const effectiveMotionState: PetMotionState =
    rustPerched || Boolean(companion.pose)
      ? 'peeking'
      : motionState === 'peeking'
        ? 'idle'
        : motionState;

  const isMagicCastingNow =
    magicState?.phase === 'casting' || magicState?.phase === 'pasting_back';
  const isMagicBubbleInteractive = Boolean(
    magicState &&
      (magicState.canTriggerCast ||
        magicState.canConfirmConsent ||
        magicState.canUndo)
  );

  const handleStageActivate = (point: SenaStagePointerEvent) => {
    const dragMoved = suppressClickRef.current || dragging.current;
    suppressClickRef.current = false;

    const spatialMode = resolvePetSpatialMode(
      effectiveMotionState,
      rustPerched || Boolean(companion.pose)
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

  return (
    <div
      data-wall-state={rustPerched ? 'perched' : companion.state}
      data-emotion={companion.emotion}
      onMouseDown={handleMouseDown}
      onContextMenu={(e) => {
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        const spatialMode = resolvePetSpatialMode(
          effectiveMotionState,
          rustPerched || Boolean(companion.pose)
        );
        const zone = classifyPetTouchZone(
          e.clientX - rect.left,
          e.clientY - rect.top,
          spatialMode
        );
        invokeTouchZone(zone);
      }}
      style={{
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
        keyStrike={keyStrike}
        copiedPulseSeq={copiedPulseSeq}
        facingDir={facingDir}
        dragVx={dragVx}
        landImpulseSeq={landImpulseSeq}
        gazeOffset={gazeOffset}
        particleBurst={particleBurst}
        magicCasting={isMagicCastingNow}
        magicBubbleInteractive={isMagicBubbleInteractive}
        onMagicBubbleClick={invokeMagicBubbleAction}
        cancelSerial={companion.cancelSerial}
        expression={touchEmotion ?? companion.expression}
        ambient={companion.ambient}
        wallPose={companion.pose}
        bubbleText={magicState?.bubbleText ?? bubbleText ?? companion.bubble}
        onStageActivate={handleStageActivate}
        onTouchZone={invokeTouchZone}
      />
    </div>
  );
};
