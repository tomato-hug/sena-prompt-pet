import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, MoveHorizontal, Sparkles } from 'lucide-react';
import { PromptOptimizerPanel } from '../../components/PromptOptimizerPanel';
import { SenaCharacter } from '../../components/SenaCharacter';
import { petBridge } from '../../shared/bridge';
import { I18N_DICT, loadAppLocale } from '../../shared/i18n';
import { resolvePersona } from '../../shared/personas';
import { useCompanion } from '../../companion/useCompanion';
import { usePetSkin } from '../../companion/usePetSkin';
import { useWorkbenchActivity } from '../../companion/useWorkbenchActivity';
import { PERCH_HOLD_MS } from '../../shared/perchMotion';
import { PET_SKINS, petSkinLabel, toUgcPetSkinId } from '../../shared/petSkin';
import {
  isCircadianRestFeatureEnabled,
  setCircadianRestLocalSwitch,
} from '../../shared/circadianRestPoses';
import {
  resolveDormantSafeBubbleText,
  RightClickDoubleTapDetector,
  type SenaDormantPhase,
} from '../../shared/senaDormantMode';
import { triggerInteractionSfx } from '../../shared/userPreferences';
import {
  AppLocale,
  ExpertId,
  KeyStrikePayload,
  PetMotionState,
  PetParticleBurst,
  PetTouchZone,
} from '../../shared/types';

const PREVIEW_STATES: PetMotionState[] = [
  'idle',
  'peeking',
  'lifted',
  'walking',
  'edge_peek',
  'inspire_nod',
  'pat',
  'poke_cheek',
  'tail_flick',
  'dizzy',
  'combo_cheer',
  'wake_blink',
  'typing',
  'dancing',
  'cooldown',
  'browsing',
  'fidget',
  'sleepy',
  'thinking',
  'magic_cast',
  'happy',
  'wave_hello',
  'stretch_break',
  'sip_cocoa',
  'groom_ear',
  'waiting_perk',
  'console_concern',
  'read_book',
  'catch_star',
  'rest_morning_wake',
  'rest_breakfast',
  'rest_noon_meal',
  'rest_afternoon_tea',
  'rest_evening_dinner',
  'rest_bedtime_sleep',
  'rest_bedtime_toss',
];

const MANUAL_STATE_HOLD_MS: Partial<Record<PetMotionState, number>> = {
  fidget: 1350,
  pat: 950,
  poke_cheek: 1150,
  tail_flick: 1150,
  dizzy: 1400,
  combo_cheer: 1450,
  wake_blink: 1450,
  lifted: 3600,
  walking: 4200,
  edge_peek: 1600,
  inspire_nod: 1200,
  magic_cast: 5200,
  wave_hello: 1850,
  stretch_break: 2250,
  sip_cocoa: 2350,
  groom_ear: 1850,
  waiting_perk: 6000,
  console_concern: 2400,
  read_book: 2880,
  catch_star: 2760,
  rest_morning_wake: 2620,
  rest_breakfast: 8200,
  rest_noon_meal: 8000,
  rest_afternoon_tea: 2760,
  rest_evening_dinner: 8600,
  rest_bedtime_sleep: 12000,
  rest_bedtime_toss: 1950,
};

export const WorkbenchApp: React.FC = () => {
  const [locale, setLocale] = useState<AppLocale>(() => loadAppLocale());
  const t = I18N_DICT[locale];

  const [motionState, setMotionState] = useState<PetMotionState>('idle');
  const [activeExpert, setActiveExpert] =
    useState<ExpertId>('software_architect');
  const [keyStrike, setKeyStrike] = useState<KeyStrikePayload | null>(null);
  const [copiedPulseSeq, setCopiedPulseSeq] = useState<number>(0);
  const [particleBurst, setParticleBurst] = useState<PetParticleBurst | null>(null);
  const [bubbleText, setBubbleText] = useState<string | undefined>(undefined);
  const [panelOpen, setPanelOpen] = useState(true);
  const [pinned, setPinned] = useState(true);
  const [petAnchorSide, setPetAnchorSide] = useState<'right' | 'left'>('right');
  const [showHitbox, setShowHitbox] = useState(false);
  const [circadianRestOn, setCircadianRestOn] = useState<boolean>(() =>
    isCircadianRestFeatureEnabled(true)
  );
  const [dormantRequested, setDormantRequested] = useState(false);
  const [dormantPhase, setDormantPhase] = useState<SenaDormantPhase>('normal');
  const rightDoubleTapRef = useRef(new RightClickDoubleTapDetector());
  const { skin, ugcSkins, chooseSkin } = usePetSkin();

  const manualLockUntilRef = useRef<number>(0);
  const strikeSeqRef = useRef<number>(0);
  const burstSeqRef = useRef<number>(0);
  const nextLeftRef = useRef<boolean>(true);
  const lastKeyAtRef = useRef<number>(0);
  const typingStartAtRef = useRef<number>(0);
  const danceCooldownUntilRef = useRef<number>(0);
  const stateEnteredAtRef = useRef<number>(Date.now());
  const timer = useRef<number>();
  const companion = useCompanion(locale, () => Date.now() < manualLockUntilRef.current && motionState !== 'peeking');

  const emitBurst = (kind: PetParticleBurst['kind']) => {
    burstSeqRef.current += 1;
    setParticleBurst({ kind, seq: burstSeqRef.current });
  };

  const takeControl = (state: PetMotionState, ms: number, bubble?: string) => {
    window.clearTimeout(timer.current);
    companion.interrupt();
    const now = Date.now();
    manualLockUntilRef.current = now + ms;
    stateEnteredAtRef.current = now;
    setMotionState(state);
    setBubbleText(bubble);
    if (state === 'pat') emitBurst('heart');
    else if (state === 'poke_cheek') emitBurst('blush');
    else if (state === 'tail_flick') emitBurst('tail_star');
    else if (state === 'dizzy') emitBurst('dizzy_star');
    else if (state === 'combo_cheer' || state === 'happy') {
      emitBurst('confetti');
      setCopiedPulseSeq((n) => n + 1);
    } else if (state === 'wake_blink') emitBurst('sleep_pop');

    if (state !== 'peeking') timer.current = window.setTimeout(() => {
      manualLockUntilRef.current = 0;
      stateEnteredAtRef.current = Date.now();
      setBubbleText(undefined);
      setMotionState('idle');
    }, ms);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const persona = useMemo(() => resolvePersona(activeExpert), [activeExpert]);

  useEffect(() => {
    return petBridge.subscribe((msg) => {
      if (msg.type === 'LOCALE_CHANGED' && msg.locale) {
        setLocale(msg.locale);
      } else if (msg.type === 'OPTIMIZER_ROLE_CHANGED' && msg.activeExpert) {
        setActiveExpert(msg.activeExpert);
      }
    });
  }, []);

  useWorkbenchActivity(() => motionState === 'peeking', (batch, scrolled) => {
    const now = Date.now();
    let next = motionState;
    const previousKeyIdle = now - lastKeyAtRef.current;
    if (batch.count) {
      if (previousKeyIdle > 2500) typingStartAtRef.current = now;
      lastKeyAtRef.current = now;
    }
    if (motionState === 'peeking') {
      if (now - lastKeyAtRef.current >= PERCH_HOLD_MS) next = 'idle';
      if (batch.count) {
        setKeyStrike({
          hand: nextLeftRef.current ? 'left' : 'right',
          seq: ++strikeSeqRef.current,
          kpm: Math.round((batch.count * 60000) / batch.elapsedMs),
          state: 'peeking',
        });
        nextLeftRef.current = !nextLeftRef.current;
      }
    } else if (now >= manualLockUntilRef.current) {
      const dwell = now - stateEnteredAtRef.current;
      if (batch.count) {
        if (motionState === 'dancing' || (now - typingStartAtRef.current >= 12000 && now >= danceCooldownUntilRef.current)) {
          next = 'dancing';
        } else {
          next = 'typing';
          setKeyStrike({ hand: nextLeftRef.current ? 'left' : 'right', seq: ++strikeSeqRef.current,
            kpm: Math.round(batch.count * 60000 / batch.elapsedMs), state: next });
          nextLeftRef.current = !nextLeftRef.current;
        }
      } else if (motionState === 'typing' && previousKeyIdle >= 750 && dwell >= 800) next = 'cooldown';
      else if (motionState === 'dancing' && previousKeyIdle >= 1000 && dwell >= 5000) {
        next = 'cooldown';
        danceCooldownUntilRef.current = now + 25000;
      } else if (motionState === 'cooldown' && dwell >= 1450) next = 'idle';
      else if (motionState === 'browsing' && dwell >= 5000) next = 'idle';
      else if (motionState === 'idle' && scrolled && previousKeyIdle >= 2200 && dwell >= 1500) next = 'browsing';
      else if (motionState === 'idle' && batch.idleMs >= 90000) next = 'sleepy';
      else if (motionState === 'sleepy' && batch.idleMs < 1500) next = 'idle';
    }
    if (next !== motionState) {
      stateEnteredAtRef.current = now;
      setMotionState(next);
    }
    companion.sample({ ...batch, perched: next === 'peeking' });
  }, () => {
    companion.interrupt();
    lastKeyAtRef.current = typingStartAtRef.current = 0;
    if (Date.now() >= manualLockUntilRef.current || motionState === 'peeking') setMotionState('idle');
  }, () => { if (motionState !== 'peeking') setCopiedPulseSeq(n => n + 1); });

  const handleTouchZone = (zone: PetTouchZone) => {
    if (zone === 'cheek') takeControl('poke_cheek', 1150, t.bubblePokeCheek);
    else if (zone === 'tail') takeControl('tail_flick', 1150, t.bubbleTouchTail);
    else takeControl('pat', 950, t.bubblePat);
  };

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
                if (st === 'peeking') lastKeyAtRef.current = Date.now();
                takeControl(st, MANUAL_STATE_HOLD_MS[st] ?? 5000);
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

          <button
            type="button"
            aria-pressed={circadianRestOn}
            onClick={() => {
              const next = !circadianRestOn;
              setCircadianRestLocalSwitch(next);
              setCircadianRestOn(next);
            }}
            style={{
              padding: '4.5px 9px',
              borderRadius: 8,
              border: circadianRestOn
                ? '1px solid rgba(250, 204, 21, 0.55)'
                : '1px solid rgba(255,255,255,0.2)',
              background: circadianRestOn
                ? 'rgba(250, 204, 21, 0.2)'
                : 'rgba(255,255,255,0.08)',
              color: circadianRestOn ? '#FEF08A' : '#CBD5E1',
              fontSize: 11.5,
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              cursor: 'pointer',
            }}
          >
            <span>{circadianRestOn ? t.wbCircadianRestOn : t.wbCircadianRestOff}</span>
          </button>
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 7,
          flexWrap: 'wrap',
          marginTop: 8,
          padding: '7px 12px',
          borderRadius: 12,
          background: 'rgba(15, 23, 42, 0.35)',
          border: '1px solid rgba(255,255,255,0.10)',
        }}
      >
        <span style={{ fontSize: 11.5, color: '#CBD5E1', fontWeight: 600 }}>
          {t.petSkinTitle}
        </span>
        {PET_SKINS.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={skin === option.id}
            onClick={() => chooseSkin(option.id)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 8px',
              borderRadius: 999,
              border: skin === option.id
                ? `1.5px solid ${option.accent}`
                : '1px solid rgba(255,255,255,0.16)',
              background: skin === option.id
                ? 'rgba(255,253,248,0.94)'
                : 'rgba(255,255,255,0.07)',
              color: skin === option.id ? '#1E2438' : '#E2E8F0',
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <span style={{ display: 'inline-flex' }}>
              {option.swatches.map((color) => (
                <span
                  key={color}
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: color,
                    marginLeft: -1,
                    boxShadow: '0 0 0 1px rgba(15,23,42,0.12)',
                  }}
                />
              ))}
            </span>
            {petSkinLabel(option.id, locale)}
          </button>
        ))}
        {ugcSkins.map((ugc) => {
          const ugcId = toUgcPetSkinId(ugc.slug);
          const label = locale === 'en' && ugc.nameEn ? ugc.nameEn : ugc.nameZh;
          return (
            <button
              key={ugcId}
              type="button"
              aria-pressed={skin === ugcId}
              onClick={() => chooseSkin(ugcId)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 8px',
                borderRadius: 999,
                border:
                  skin === ugcId
                    ? `1.5px solid ${ugc.accent}`
                    : '1px solid rgba(255,255,255,0.16)',
                background:
                  skin === ugcId
                    ? 'rgba(255,253,248,0.94)'
                    : 'rgba(255,255,255,0.07)',
                color: skin === ugcId ? '#1E2438' : '#E2E8F0',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <span style={{ display: 'inline-flex' }}>
                {ugc.swatches.map((color, idx) => (
                  <span
                    key={`${ugc.slug}-${idx}`}
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: color,
                      marginLeft: -1,
                      boxShadow: '0 0 0 1px rgba(15,23,42,0.12)',
                    }}
                  />
                ))}
              </span>
              {label}
            </button>
          );
        })}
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
              takeControl('thinking', 25000, t.bubbleThinking);
            }}
            onOptimizeDone={(expId) => {
              setActiveExpert(expId);
              takeControl('happy', 2400, t.bubbleDone);
            }}
            onPromptCopied={() => takeControl('happy', 2200, t.bubbleCopiedPrompt)}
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

        <div
          data-wall-state={companion.state}
          data-emotion={companion.emotion}
          data-gesture={companion.pose?.gesture}
          style={{ alignSelf: 'flex-end', marginBottom: 14 }}
          onContextMenu={(e) => {
            e.preventDefault();
            const rect = e.currentTarget.getBoundingClientRect();
            const verdict = rightDoubleTapRef.current.recordTap({
              nowMs: Date.now(),
              x: e.clientX - rect.left,
              y: e.clientY - rect.top,
              shiftKey: e.shiftKey,
              metaKey: e.metaKey,
              altKey: e.altKey,
              ctrlKey: e.ctrlKey,
            });
            if (verdict === 'double_toggle') {
              setDormantRequested((prev) => {
                const next = !prev;
                setDormantPhase(next ? 'retracting' : 'emerging');
                triggerInteractionSfx(next ? 'star_shrink' : 'star_bloom');
                return next;
              });
            }
          }}
        >
          <SenaCharacter
            skin={skin}
            motionState={motionState}
            activeExpert={activeExpert}
            expertShowcase={panelOpen}
            keyStrike={keyStrike}
            copiedPulseSeq={copiedPulseSeq}
            particleBurst={particleBurst}
            dormantRequested={dormantRequested}
            onDormantPhaseChange={setDormantPhase}
            cancelSerial={companion.cancelSerial}
            expression={companion.expression}
            ambient={companion.ambient}
            wallPose={motionState === 'peeking' ? companion.pose : null}
            bubbleText={resolveDormantSafeBubbleText(
              dormantPhase,
              bubbleText ?? companion.bubble
            )}
            showHitboxGrid={showHitbox}
            onClickPet={() => {
              if (dormantRequested || dormantPhase !== 'normal') return;
              setPanelOpen((o) => !o);
            }}
            onPatHead={() => takeControl('pat', 950, t.bubblePat)}
            onTouchZone={handleTouchZone}
          />
        </div>
      </div>

      <div style={{ height: 4 }} />
    </div>
  );
};
