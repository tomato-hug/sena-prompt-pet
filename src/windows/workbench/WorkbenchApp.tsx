import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, MoveHorizontal, Sparkles } from 'lucide-react';
import { PromptOptimizerPanel } from '../../components/PromptOptimizerPanel';
import { SenaCharacter } from '../../components/SenaCharacter';
import { petBridge } from '../../shared/bridge';
import { I18N_DICT, loadAppLocale } from '../../shared/i18n';
import { resolvePersona } from '../../shared/personas';
import { AppLocale, ExpertId, PetMotionState } from '../../shared/types';

const ALL_PREVIEW_STATES: PetMotionState[] = [
  'idle',
  'browsing',
  'typing',
  'copied',
  'thinking',
  'happy',
  'sleepy',
];

export const WorkbenchApp: React.FC = () => {
  const [locale, setLocale] = useState<AppLocale>(() => loadAppLocale());
  const t = I18N_DICT[locale];

  const [motionState, setMotionState] = useState<PetMotionState>('idle');
  const [activeExpert, setActiveExpert] =
    useState<ExpertId>('software_architect');
  const [bubbleText, setBubbleText] = useState<string | undefined>(undefined);
  const [panelOpen, setPanelOpen] = useState(true);
  const [pinned, setPinned] = useState(true);
  const [petAnchorSide, setPetAnchorSide] = useState<'right' | 'left'>('right');
  const [showHitbox, setShowHitbox] = useState(false);

  const lockUntilRef = useRef<number>(0);
  const stateEnteredAtRef = useRef<number>(Date.now());
  const lastActivityRef = useRef<number>(Date.now());
  const lastKeyAtRef = useRef<number>(0);
  const lastMouseAtRef = useRef<number>(0);

  const persona = useMemo(() => resolvePersona(activeExpert), [activeExpert]);

  useEffect(() => {
    return petBridge.subscribe((msg) => {
      if (msg.type === 'LOCALE_CHANGED' && msg.locale) {
        setLocale(msg.locale);
      }
    });
  }, []);

  // 浏览器预览环境下的电脑操作平滑映射（同样遵守 4.5s 最短驻留锁）
  useEffect(() => {
    const onKeyDown = () => {
      const now = Date.now();
      lastActivityRef.current = now;
      lastKeyAtRef.current = now;
    };
    const onWheelOrClick = () => {
      const now = Date.now();
      lastActivityRef.current = now;
      lastMouseAtRef.current = now;
    };
    const onCopy = () => {
      const now = Date.now();
      lastActivityRef.current = now;
      if (now >= lockUntilRef.current) {
        lockUntilRef.current = now + 3600;
        stateEnteredAtRef.current = now;
        setMotionState('copied');
        setBubbleText(I18N_DICT[locale].bubbleSystemCopied);
        window.setTimeout(() => setBubbleText(undefined), 3000);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheelOrClick, { passive: true });
    window.addEventListener('copy', onCopy);

    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now < lockUntilRef.current) return;

      const dwellMs = now - stateEnteredAtRef.current;
      const idleMs = now - lastActivityRef.current;
      const keyIdleMs = now - lastKeyAtRef.current;
      const mouseIdleMs = now - lastMouseAtRef.current;

      let next: PetMotionState = 'idle';
      if (idleMs >= 45000) {
        next = 'sleepy';
      } else if (keyIdleMs < 2500) {
        next = 'typing';
      } else if (mouseIdleMs < 2500) {
        next = 'browsing';
      }

      setMotionState((cur) => {
        if (cur === next) return cur;
        const waking = cur === 'sleepy' && idleMs < 1500;
        const leavingCopied = cur === 'copied';
        if (waking || leavingCopied || dwellMs >= 4500) {
          stateEnteredAtRef.current = now;
          return next;
        }
        return cur;
      });
    }, 800);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheelOrClick);
      window.removeEventListener('copy', onCopy);
      window.clearInterval(timer);
    };
  }, [locale]);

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
      {/* 顶部电脑操作动作预览控制栏 */}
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
          {ALL_PREVIEW_STATES.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => {
                lockUntilRef.current = Date.now() + 6500;
                stateEnteredAtRef.current = Date.now();
                setMotionState(st);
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

      {/* 中央双窗口交互画布 */}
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
              lockUntilRef.current = Date.now() + 25000;
              setMotionState('thinking');
              setBubbleText(t.bubbleThinking);
            }}
            onOptimizeDone={(expId) => {
              setActiveExpert(expId);
              lockUntilRef.current = Date.now() + 3400;
              setMotionState('happy');
              setBubbleText(t.bubbleDone);
              window.setTimeout(() => setBubbleText(undefined), 3000);
            }}
            onPromptCopied={() => {
              lockUntilRef.current = Date.now() + 3400;
              setMotionState('happy');
              setBubbleText(t.bubbleCopiedPrompt);
              window.setTimeout(() => setBubbleText(undefined), 2800);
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
            bubbleText={bubbleText}
            showHitboxGrid={showHitbox}
            onClickPet={() => setPanelOpen((o) => !o)}
            onPatHead={() => {
              lockUntilRef.current = Date.now() + 3200;
              setMotionState('happy');
              setBubbleText(t.bubblePat);
              window.setTimeout(() => setBubbleText(undefined), 2800);
            }}
          />
        </div>
      </div>

      <div style={{ height: 4 }} />
    </div>
  );
};
