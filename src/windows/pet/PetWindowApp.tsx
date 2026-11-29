import React, { useEffect, useRef, useState } from 'react';
import { SenaCharacter } from '../../components/SenaCharacter';
import { isTauriRuntime, petBridge } from '../../shared/bridge';
import { I18N_DICT, loadAppLocale } from '../../shared/i18n';
import {
  ActivitySnapshotPayload,
  AppLocale,
  ExpertId,
  PetMotionState,
} from '../../shared/types';

export const PetWindowApp: React.FC = () => {
  const [locale, setLocale] = useState<AppLocale>(() => loadAppLocale());
  const localeRef = useRef<AppLocale>(locale);
  localeRef.current = locale;

  const [motionState, setMotionState] = useState<PetMotionState>('idle');
  const [activeExpert, setActiveExpert] =
    useState<ExpertId>('software_architect');
  const [bubbleText, setBubbleText] = useState<string | undefined>(undefined);

  const overrideUntilRef = useRef<number>(0);
  const bubbleTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef<boolean>(false);

  const showTemporaryBubble = (text: string, durationMs = 2800) => {
    if (bubbleTimerRef.current) {
      window.clearTimeout(bubbleTimerRef.current);
    }
    setBubbleText(text);
    bubbleTimerRef.current = window.setTimeout(() => {
      setBubbleText(undefined);
      bubbleTimerRef.current = null;
    }, durationMs);
  };

  useEffect(() => {
    const unsubBus = petBridge.subscribe((msg) => {
      const dict = I18N_DICT[localeRef.current];
      if (msg.type === 'LOCALE_CHANGED' && msg.locale) {
        setLocale(msg.locale);
      } else if (msg.type === 'OPTIMIZER_THINKING_START') {
        if (msg.activeExpert) setActiveExpert(msg.activeExpert);
        overrideUntilRef.current = Date.now() + 30000;
        setMotionState('thinking');
        showTemporaryBubble(dict.bubbleThinking, 12000);
      } else if (msg.type === 'OPTIMIZER_DONE') {
        if (msg.activeExpert) setActiveExpert(msg.activeExpert);
        overrideUntilRef.current = Date.now() + 3200;
        setMotionState('happy');
        showTemporaryBubble(dict.bubbleDone, 3000);
      } else if (msg.type === 'OPTIMIZER_COPIED') {
        overrideUntilRef.current = Date.now() + 3200;
        setMotionState('happy');
        showTemporaryBubble(dict.bubbleCopiedPrompt, 2800);
      }
    });

    let unlistenRust: (() => void) | null = null;
    if (isTauriRuntime()) {
      import('@tauri-apps/api/event')
        .then(({ listen }) =>
          listen<ActivitySnapshotPayload>('sena://activity-tick', (ev) => {
            const snap = ev.payload;
            if (snap.clipboardJustCopied && Date.now() >= overrideUntilRef.current) {
              showTemporaryBubble(
                I18N_DICT[localeRef.current].bubbleSystemCopied,
                3200
              );
            }
            if (Date.now() >= overrideUntilRef.current) {
              setMotionState(snap.state);
            }
          })
        )
        .then((fn) => {
          unlistenRust = fn;
        })
        .catch(() => {});
    }

    return () => {
      if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
      unsubBus();
      if (unlistenRust) unlistenRust();
    };
  }, []);

  // 左键单击唤出提示词面板，左键按住拖拽 (>5px) 自由移动桌面上的星奈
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
        await getCurrentWindow().startDragging();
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
    overrideUntilRef.current = Date.now() + 3200;
    setMotionState('happy');
    showTemporaryBubble(I18N_DICT[localeRef.current].bubblePat, 2800);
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
        bubbleText={bubbleText}
        onClickPet={() => void handleClickPet()}
        onPatHead={handlePatHead}
      />
    </div>
  );
};
