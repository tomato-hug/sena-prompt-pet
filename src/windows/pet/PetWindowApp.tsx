import React, { useEffect, useRef, useState } from 'react';
import { SenaCharacter } from '../../components/SenaCharacter';
import { isTauriRuntime, petBridge } from '../../shared/bridge';
import { I18N_DICT, loadAppLocale } from '../../shared/i18n';
import {
  ActivitySnapshotPayload,
  AppLocale,
  ExpertId,
  KeyStrikePayload,
  PerchGreetPayload,
  PetMotionState,
} from '../../shared/types';

export const PetWindowApp: React.FC = () => {
  const [locale, setLocale] = useState<AppLocale>(() => loadAppLocale());
  const localeRef = useRef<AppLocale>(locale);
  localeRef.current = locale;

  const [motionState, setMotionState] = useState<PetMotionState>('idle');
  const [activeExpert, setActiveExpert] =
    useState<ExpertId>('software_architect');
  const [keyStrike, setKeyStrike] = useState<KeyStrikePayload | null>(null);
  const [copiedPulseSeq, setCopiedPulseSeq] = useState<number>(0);
  const [bubbleText, setBubbleText] = useState<string | undefined>(undefined);

  const p0OverrideUntilRef = useRef<number>(0);
  const p0TimerRef = useRef<number | null>(null);
  const bubbleTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef<boolean>(false);
  const prevRustStateRef = useRef<PetMotionState>('idle');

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
    p0OverrideUntilRef.current = Date.now() + holdMs;
    setMotionState(target);
    if (target !== 'thinking') {
      p0TimerRef.current = window.setTimeout(() => {
        p0OverrideUntilRef.current = 0;
        setMotionState(prevRustStateRef.current === 'peeking' ? 'peeking' : 'idle');
        p0TimerRef.current = null;
      }, holdMs);
    }
  };

  useEffect(() => {
    const unsubBus = petBridge.subscribe((msg) => {
      const dict = I18N_DICT[localeRef.current];
      if (msg.type === 'LOCALE_CHANGED' && msg.locale) {
        setLocale(msg.locale);
      } else if (msg.type === 'OPTIMIZER_THINKING_START') {
        if (msg.activeExpert) setActiveExpert(msg.activeExpert);
        enterP0State('thinking', 30000);
        showTemporaryBubble(dict.bubbleThinking, 12000);
      } else if (msg.type === 'OPTIMIZER_DONE') {
        if (msg.activeExpert) setActiveExpert(msg.activeExpert);
        enterP0State('happy', 2200);
        showTemporaryBubble(dict.bubbleDone, 2600);
      } else if (msg.type === 'OPTIMIZER_COPIED') {
        enterP0State('happy', 2200);
        showTemporaryBubble(dict.bubbleCopiedPrompt, 2400);
      }
    });

    let unlistenStrike: (() => void) | null = null;
    let unlistenGreet: (() => void) | null = null;
    let unlistenTick: (() => void) | null = null;

    if (isTauriRuntime()) {
      import('@tauri-apps/api/event')
        .then(async ({ listen }) => {
          unlistenStrike = await listen<KeyStrikePayload>(
            'sena://key-strike',
            (ev) => {
              setKeyStrike(ev.payload);
              prevRustStateRef.current = ev.payload.state;
              if (Date.now() >= p0OverrideUntilRef.current) {
                setMotionState(ev.payload.state);
              }
            }
          );

          unlistenGreet = await listen<PerchGreetPayload>(
            'sena://perch-greet',
            (ev) => {
              if (Date.now() >= p0OverrideUntilRef.current) {
                const dict = I18N_DICT[localeRef.current];
                showTemporaryBubble(
                  `${dict.bubblePeekPrefix}${ev.payload.appName}${dict.bubblePeekSuffix}`,
                  2800
                );
              }
            }
          );

          unlistenTick = await listen<ActivitySnapshotPayload>(
            'sena://activity-tick',
            (ev) => {
              const snap = ev.payload;
              if (snap.clipboardJustCopied) {
                setCopiedPulseSeq((n) => n + 1);
                if (Date.now() >= p0OverrideUntilRef.current) {
                  showTemporaryBubble(
                    I18N_DICT[localeRef.current].bubbleSystemCopied,
                    2600
                  );
                }
              }

              if (
                snap.state === 'dancing' &&
                prevRustStateRef.current !== 'dancing' &&
                Date.now() >= p0OverrideUntilRef.current
              ) {
                showTemporaryBubble(
                  I18N_DICT[localeRef.current].bubbleDanceCheer,
                  2800
                );
              }
              prevRustStateRef.current = snap.state;

              if (Date.now() >= p0OverrideUntilRef.current) {
                setMotionState(snap.state);
              }
            }
          );
        })
        .catch(() => {});
    }

    return () => {
      if (p0TimerRef.current) window.clearTimeout(p0TimerRef.current);
      if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
      unsubBus();
      if (unlistenStrike) unlistenStrike();
      if (unlistenGreet) unlistenGreet();
      if (unlistenTick) unlistenTick();
    };
  }, []);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || !isTauriRuntime()) return;
    suppressClickRef.current = false;
    const startX = e.screenX;
    const startY = e.screenY;

    const onMove = async (mv: MouseEvent) => {
      if (Math.hypot(mv.screenX - startX, mv.screenY - startY) > 5) {
        suppressClickRef.current = true;
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const { invoke } = await import('@tauri-apps/api/core');
        await getCurrentWindow().startDragging();
        // 拖拽结束后记录用户自定义新位置，并礼貌暂停自动飞跃 15 秒
        window.setTimeout(() => {
          void invoke('notify_user_dragged_pet').catch(() => {});
        }, 120);
      }
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleClickPet = async () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('toggle_optimizer_window', { forceOpen: null });
    } else {
      petBridge.emit({ type: 'OPTIMIZER_TOGGLE' });
    }
  };

  const handlePatHead = () => {
    if (motionState === 'thinking') return;
    enterP0State('pat', 950);
    showTemporaryBubble(I18N_DICT[localeRef.current].bubblePat, 2400);
  };

  return (
    <div
      onMouseDown={handleMouseDown}
      style={{
        width: 180,
        height: 220,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <SenaCharacter
        motionState={motionState}
        activeExpert={activeExpert}
        keyStrike={keyStrike}
        copiedPulseSeq={copiedPulseSeq}
        bubbleText={bubbleText}
        onClickPet={() => void handleClickPet()}
        onPatHead={handlePatHead}
      />
    </div>
  );
};
