import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, MoveHorizontal, Sparkles } from 'lucide-react';
import { PromptOptimizerPanel } from '../../components/PromptOptimizerPanel';
import { SenaCharacter } from '../../components/SenaCharacter';
import { petBridge } from '../../shared/bridge';
import { I18N_DICT, loadAppLocale } from '../../shared/i18n';
import { resolvePersona } from '../../shared/personas';
import {
  AppLocale,
  ExpertId,
  KeyStrikePayload,
  PetMotionState,
} from '../../shared/types';

const PREVIEW_STATES: PetMotionState[] = [
  'idle',
  'peeking',
  'typing',
  'dancing',
  'cooldown',
  'browsing',
  'fidget',
  'sleepy',
  'thinking',
  'happy',
];

export const WorkbenchApp: React.FC = () => {
  const [locale, setLocale] = useState<AppLocale>(() => loadAppLocale());
  const t = I18N_DICT[locale];

  const [motionState, setMotionState] = useState<PetMotionState>('idle');
  const [activeExpert, setActiveExpert] =
    useState<ExpertId>('software_architect');
  const [keyStrike, setKeyStrike] = useState<KeyStrikePayload | null>(null);
  const [copiedPulseSeq, setCopiedPulseSeq] = useState<number>(0);
  const [bubbleText, setBubbleText] = useState<string | undefined>(undefined);
  const [panelOpen, setPanelOpen] = useState(true);
  const [pinned, setPinned] = useState(true);
  const [petAnchorSide, setPetAnchorSide] = useState<'right' | 'left'>('right');
  const [showHitbox, setShowHitbox] = useState(false);

  const manualLockUntilRef = useRef<number>(0);
  const strikeSeqRef = useRef<number>(0);
  const nextLeftRef = useRef<boolean>(true);
  const lastKeyAtRef = useRef<number>(0);
  const typingStartAtRef = useRef<number>(0);
  const danceCooldownUntilRef = useRef<number>(0);
  const stateEnteredAtRef = useRef<number>(Date.now());
  const lastAnyAtRef = useRef<number>(Date.now());

  const persona = useMemo(() => resolvePersona(activeExpert), [activeExpert]);

  useEffect(() => {
    return petBridge.subscribe((msg) => {
      if (msg.type === 'LOCALE_CHANGED' && msg.locale) {
        setLocale(msg.locale);
      }
    });
  }, []);

  // 浏览器预览环境同样完整运行即时逐键左右落键 + 750ms 防抖 Cooldown + 18s 心流热舞状态机
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const now = Date.now();
      lastAnyAtRef.current = now;
      if (now - lastKeyAtRef.current > 2000) {
        typingStartAtRef.current = now;
      }
      lastKeyAtRef.current = now;

      strikeSeqRef.current += 1;
      const hand = nextLeftRef.current ? 'left' : 'right';
      nextLeftRef.current = !nextLeftRef.current;

      setMotionState((cur) => {
        const nextSt =
          now < manualLockUntilRef.current
            ? cur
            : cur === 'dancing'
              ? 'dancing'
              : 'typing';
        if (nextSt !== cur) stateEnteredAtRef.current = now;
        setKeyStrike({
          hand,
          seq: strikeSeqRef.current,
          kpm: 65,
          state: nextSt,
        });
        return nextSt;
      });
    };

    const onWheel = () => {
      const now = Date.now();
      lastAnyAtRef.current = now;
      if (now < manualLockUntilRef.current) return;
      if (now - lastKeyAtRef.current >= 3500) {
        setMotionState((cur) => {
          if (cur === 'idle' && now - stateEnteredAtRef.current >= 3000) {
            stateEnteredAtRef.current = now;
            return 'browsing';
          }
          return cur;
        });
      }
    };

    const onCopy = () => {
      lastAnyAtRef.current = Date.now();
      setCopiedPulseSeq((n) => n + 1);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('copy', onCopy);

    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now < manualLockUntilRef.current) return;

      const keyIdle = now - lastKeyAtRef.current;
      const anyIdle = now - lastAnyAtRef.current;
      const dwell = now - stateEnteredAtRef.current;

      setMotionState((cur) => {
        if (cur === 'typing') {
          if (
            typingStartAtRef.current > 0 &&
            now - typingStartAtRef.current >= 18000 &&
            keyIdle < 1000 &&
            now >= danceCooldownUntilRef.current
          ) {
            stateEnteredAtRef.current = now;
            return 'dancing';
          }
          if (keyIdle >= 750 && dwell >= 800) {
            stateEnteredAtRef.current = now;
            return 'cooldown';
          }
        } else if (cur === 'dancing') {
          if (keyIdle >= 1000 && dwell >= 5000) {
            danceCooldownUntilRef.current = now + 25000;
            typingStartAtRef.current = 0;
            stateEnteredAtRef.current = now;
            return 'cooldown';
          }
        } else if (cur === 'cooldown') {
          if (dwell >= 1450) {
            stateEnteredAtRef.current = now;
            return 'idle';
          }
        } else if (cur === 'browsing') {
          if (dwell >= 5000) {
            stateEnteredAtRef.current = now;
            return 'idle';
          }
        } else if (cur === 'idle') {
          if (anyIdle >= 60000 && dwell >= 3000) {
            stateEnteredAtRef.current = now;
            return 'sleepy';
          }
        } else if (cur === 'sleepy') {
          if (anyIdle < 1500) {
            stateEnteredAtRef.current = now;
            return 'idle';
          }
        }
        return cur;
      });
    }, 250);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('copy', onCopy);
      window.clearInterval(timer);
    };
  }, []);

  return (
    <div
      style={{
        minHeight: '100vh',
        background:
          'radial-gradient(circle at 75% 75%, #475569 0%, #334155 48%, #1e293b 100%)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '18px 26px',
        color: '#F8FAFC',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          background: 'rgba(15, 23, 42, 0.5)',
          backdropFilter: 'blur(14px)',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          borderRadius: 15,
          padding: '10px 15px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <Sparkles size={16} color="#FDE68A" />
          <span style={{ fontWeight: 700, fontSize: 13.5 }}>{t.wbTitle}</span>
          <span
            style={{
              fontSize: 11.5,
              padding: '2px 9px',
              borderRadius: 999,
              background: 'rgba(56, 189, 248, 0.18)',
              border: '1px solid rgba(56, 189, 248, 0.38)',
              color: '#BAE6FD',
            }}
          >
            {t.wbRatePrefix}
            {t.motionLabels[motionState]}
          </span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          {PREVIEW_STATES.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => {
                manualLockUntilRef.current =
                  Date.now() + (st === 'fidget' ? 1200 : 5000);
                stateEnteredAtRef.current = Date.now();
                setMotionState(st);
                if (st === 'fidget') {
                  window.setTimeout(() => setMotionState('idle'), 1100);
                }
              }}
              style={{
                padding: '4.5px 9px',
                borderRadius: 8,
                border:
                  motionState === st
                    ? `1.5px solid ${persona.accentHex}`
                    : '1px solid rgba(255,255,255,0.18)',
                background:
                  motionState === st
                    ? 'rgba(255,253,248,0.95)'
                    : 'rgba(255,255,255,0.08)',
                color: motionState === st ? '#1E2438' : '#E2E8F0',
                fontSize: 11.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {t.motionLabels[st]}
            </button>
          ))}

          <button
            type="button"
            onClick={() =>
              setPetAnchorSide((s) => (s === 'right' ? 'left' : 'right'))
            }
            style={{
              padding: '4.5px 9px',
              borderRadius: 8,
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(255,255,255,0.08)',
              color: '#E2E8F0',
              fontSize: 11.5,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              cursor: 'pointer',
            }}
          >
            <MoveHorizontal size={13} />
            <span>{t.wbFlipSide}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowHitbox((v) => !v)}
            style={{
              padding: '4.5px 9px',
              borderRadius: 8,
              border: '1px solid rgba(255,255,255,0.2)',
              background: showHitbox
                ? 'rgba(56,189,248,0.25)'
                : 'rgba(255,255,255,0.08)',
              color: '#E2E8F0',
              fontSize: 11.5,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              cursor: 'pointer',
            }}
          >
            <Eye size={13} />
            <span>{t.wbHitbox}</span>
          </button>
        </div>
      </div>

      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 24,
          flexDirection: petAnchorSide === 'right' ? 'row' : 'row-reverse',
          padding: '20px 0',
        }}
      >
        {panelOpen ? (
          <PromptOptimizerPanel
            pointerSide={petAnchorSide}
            pinned={pinned}
            onTogglePin={() => setPinned((p) => !p)}
            onClose={() => setPanelOpen(false)}
            onThinkingStart={(expId) => {
              setActiveExpert(expId);
              manualLockUntilRef.current = Date.now() + 25000;
              setMotionState('thinking');
              setBubbleText(t.bubbleThinking);
            }}
            onOptimizeDone={(expId) => {
              setActiveExpert(expId);
              manualLockUntilRef.current = Date.now() + 2400;
              setMotionState('happy');
              setBubbleText(t.bubbleDone);
              window.setTimeout(() => {
                setBubbleText(undefined);
                setMotionState('idle');
              }, 2200);
            }}
            onPromptCopied={() => {
              manualLockUntilRef.current = Date.now() + 2400;
              setMotionState('happy');
              setBubbleText(t.bubbleCopiedPrompt);
              window.setTimeout(() => {
                setBubbleText(undefined);
                setMotionState('idle');
              }, 2200);
            }}
          />
        ) : (
          <div
            style={{
              padding: '13px 18px',
              borderRadius: 14,
              background: 'rgba(255,255,255,0.08)',
              border: '1px dashed rgba(255,255,255,0.25)',
              fontSize: 12.5,
              color: '#CBD5E1',
            }}
          >
            {t.wbCollapsedHint}
          </div>
        )}

        <div style={{ alignSelf: 'flex-end', marginBottom: 14 }}>
          <SenaCharacter
            motionState={motionState}
            activeExpert={activeExpert}
            keyStrike={keyStrike}
            copiedPulseSeq={copiedPulseSeq}
            bubbleText={bubbleText}
            showHitboxGrid={showHitbox}
            onClickPet={() => setPanelOpen((o) => !o)}
            onPatHead={() => {
              manualLockUntilRef.current = Date.now() + 1000;
              setMotionState('pat');
              setBubbleText(t.bubblePat);
              window.setTimeout(() => {
                setBubbleText(undefined);
                setMotionState('idle');
              }, 950);
            }}
          />
        </div>
      </div>

      <div style={{ height: 4 }} />
    </div>
  );
};
