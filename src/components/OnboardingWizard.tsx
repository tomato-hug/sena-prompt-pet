import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Check,
  ExternalLink,
  KeyRound,
  Music,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import type { UiDictionary } from '../shared/i18n';
import {
  DEFAULT_DEEPSEEK_MODEL,
  loadRelayQuotaSnapshot,
} from '../shared/promptService';
import type {
  AppLocale,
  AudioSettings,
  ConnectionTestResult,
  ModelProviderMode,
  ModelSettings,
  PerchSettingsStatus,
  TypingToneMode,
} from '../shared/types';

/** full = 首登完整引导；key = 用户没密钥却主动用了功能时，只弹“填密钥”这一步。 */
export type OnboardingEntry = 'full' | 'key';

type WizardStep = 'welcome' | 'key' | 'practice' | 'permission' | 'sound';

export const DEEPSEEK_API_KEYS_URL = 'https://platform.deepseek.com/api_keys';

export function detectIsMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent);
}

/** 把 "Alt+E" 这类存储格式转成当前系统习惯的显示方式。 */
export function formatShortcutForDisplay(raw: string, isMac: boolean): string {
  const parts = (raw || 'Alt+E').split('+').map((p) => p.trim()).filter(Boolean);
  if (!isMac) return parts.join('+');
  const map: Record<string, string> = {
    alt: '⌥',
    option: '⌥',
    cmd: '⌘',
    command: '⌘',
    super: '⌘',
    meta: '⌘',
    commandorcontrol: '⌘',
    ctrl: '⌃',
    control: '⌃',
    shift: '⇧',
  };
  return parts.map((p) => map[p.toLowerCase()] ?? p.toUpperCase()).join('');
}

/** 粘贴的内容看起来像完整配置时才自动测连接，避免半截 Key 也发请求。 */
export function looksReadyForAutoTest(settings: ModelSettings): boolean {
  if (settings.providerMode === 'official_relay') {
    return Boolean((settings.relayBaseUrl ?? '').trim());
  }
  if (settings.providerMode === 'custom') {
    return Boolean(
      settings.customBaseUrl.trim() &&
        settings.customModelName.trim() &&
        settings.customApiKey.trim()
    );
  }
  const key = settings.deepseekApiKey.trim();
  return key.startsWith('sk-') && key.length >= 20;
}

export function visibleWizardSteps(isMac: boolean): WizardStep[] {
  return isMac
    ? ['welcome', 'key', 'practice', 'permission', 'sound']
    : ['welcome', 'key', 'practice', 'sound'];
}

export interface OnboardingWizardProps {
  t: UiDictionary;
  locale: AppLocale;
  entry: OnboardingEntry;
  isMac: boolean;
  magicShortcut: string;
  settings: ModelSettings;
  hasModelConfig: boolean;
  audio: AudioSettings;
  perchStatus: PerchSettingsStatus;
  isTestingConn: boolean;
  connTestResult: ConnectionTestResult | null;
  onUpdateModelSettings: (patch: Partial<ModelSettings>) => void;
  onTestConnection: () => Promise<void>;
  onRunPractice: (text: string, onUpdate: (partial: string) => void) => Promise<string>;
  onUpdateAudio: (patch: Partial<AudioSettings>) => void;
  onSelectToneMode: (mode: TypingToneMode) => void;
  onToggleAutoPerch: (enabled: boolean) => Promise<void>;
  onGrantAccessibility: () => Promise<void>;
  onOpenExternal: (url: string) => void;
  onOpenSettings: () => void;
  onSkip: () => void;
  onComplete: () => void;
  onCloseKeyOnly: () => void;
}

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  t,
  entry,
  isMac,
  magicShortcut,
  settings,
  hasModelConfig,
  audio,
  perchStatus,
  isTestingConn,
  connTestResult,
  onUpdateModelSettings,
  onTestConnection,
  onRunPractice,
  onUpdateAudio,
  onSelectToneMode,
  onToggleAutoPerch,
  onGrantAccessibility,
  onOpenExternal,
  onOpenSettings,
  onSkip,
  onComplete,
  onCloseKeyOnly,
}) => {
  const steps = useMemo(() => visibleWizardSteps(isMac), [isMac]);
  const [step, setStep] = useState<WizardStep>(entry === 'key' ? 'key' : 'welcome');
  const [showGetKey, setShowGetKey] = useState(false);
  const [practiceInput, setPracticeInput] = useState(t.onboardingPracticeSample);
  const [practiceOutput, setPracticeOutput] = useState('');
  const [practiceError, setPracticeError] = useState<string | null>(null);
  const [practiceRunning, setPracticeRunning] = useState(false);
  const [practiceDone, setPracticeDone] = useState(false);

  const shortcutLabel = formatShortcutForDisplay(magicShortcut, isMac);
  const modeToggleLabel = isMac ? '⌘ + D' : 'Ctrl + D';
  const currentToneMode: TypingToneMode = audio.typingToneMode ?? 'pebble';
  const masterVolumePct = Math.round(audio.interactionVolume * 100);

  // 自动测连接：测试函数每次渲染都是新闭包（带最新 settings），定时器触发时取最新的那个。
  const latestTestRef = useRef(onTestConnection);
  latestTestRef.current = onTestConnection;
  const latestSettingsRef = useRef(settings);
  latestSettingsRef.current = settings;
  const autoTestTimerRef = useRef<number | null>(null);
  const testRequestedHereRef = useRef(false);
  const advanceTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (autoTestTimerRef.current) window.clearTimeout(autoTestTimerRef.current);
      if (advanceTimerRef.current) window.clearTimeout(advanceTimerRef.current);
    },
    []
  );

  const runTest = () => {
    testRequestedHereRef.current = true;
    void latestTestRef.current();
  };

  const scheduleAutoTest = () => {
    if (autoTestTimerRef.current) window.clearTimeout(autoTestTimerRef.current);
    autoTestTimerRef.current = window.setTimeout(() => {
      autoTestTimerRef.current = null;
      if (looksReadyForAutoTest(latestSettingsRef.current)) runTest();
    }, 700);
  };

  const nextStepAfter = (current: WizardStep): WizardStep | null => {
    let idx = steps.indexOf(current) + 1;
    while (idx < steps.length) {
      const candidate = steps[idx];
      // 没有可用模型时练习做不了；已授权时授权步骤没有必要。
      const skip =
        (candidate === 'practice' && !hasModelConfig) ||
        (candidate === 'permission' && perchStatus.accessibilityTrusted);
      if (!skip) return candidate;
      idx += 1;
    }
    return null;
  };

  const goNext = () => {
    const next = nextStepAfter(step);
    if (next) {
      setShowGetKey(false);
      setStep(next);
    } else {
      onComplete();
    }
  };

  const goBack = () => {
    const idx = steps.indexOf(step);
    if (idx > 0) {
      setShowGetKey(false);
      setStep(steps[idx - 1]);
    }
  };

  // 本步骤里发起的测试通过后，稍等片刻自动前进（单步模式下直接关闭）。
  useEffect(() => {
    if (!connTestResult?.ok || !testRequestedHereRef.current || step !== 'key') return;
    testRequestedHereRef.current = false;
    if (advanceTimerRef.current) window.clearTimeout(advanceTimerRef.current);
    advanceTimerRef.current = window.setTimeout(() => {
      advanceTimerRef.current = null;
      if (entry === 'key') {
        onCloseKeyOnly();
      } else {
        goNext();
      }
    }, 800);
    // goNext 依赖的 hasModelConfig 此时已为 true；只在结果变化时触发。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connTestResult]);

  const handleRunPractice = async () => {
    const text = practiceInput.trim();
    if (!text || practiceRunning) return;
    setPracticeRunning(true);
    setPracticeError(null);
    setPracticeOutput('');
    try {
      const finalText = await onRunPractice(text, (partial) => setPracticeOutput(partial));
      setPracticeOutput(finalText);
      setPracticeDone(true);
    } catch (err) {
      setPracticeError(err instanceof Error ? err.message : String(err));
    } finally {
      setPracticeRunning(false);
    }
  };

  const stepIndex = steps.indexOf(step);
  const isLastStep = nextStepAfter(step) === null;

  const keyCard = (
    <section className="sena-settings-card sena-onboarding-card">
      <div className="sena-settings-card-head">
        <div className="sena-settings-card-title">
          <KeyRound size={13} color="var(--role-accent)" />
          <span>{entry === 'key' ? t.onboardingKeyOnlyTitle : t.onboardingKeyTitle}</span>
        </div>
        <button
          type="button"
          disabled={isTestingConn}
          className="sena-text-link"
          onClick={runTest}
        >
          <Activity size={11} />
          <span>{isTestingConn ? t.testingConnBtn : t.testConnBtn}</span>
        </button>
      </div>

      <ul className="sena-onboarding-trust-list">
        <li>{t.onboardingPrivacyLocal}</li>
        <li>{t.onboardingPrivacyEndpoint}</li>
      </ul>

      {showGetKey ? (
        <div className="sena-onboarding-getkey">
          <div className="sena-switch-title">{t.onboardingGetKeyTitle}</div>
          <ol className="sena-onboarding-ol">
            <li>{t.onboardingGetKeyStep1}</li>
            <li>{t.onboardingGetKeyStep2}</li>
            <li>{t.onboardingGetKeyStep3}</li>
          </ol>
          <div className="sena-onboarding-inline-actions">
            <button
              type="button"
              className="sena-mini-btn is-primary"
              onClick={() => onOpenExternal(DEEPSEEK_API_KEYS_URL)}
            >
              <ExternalLink size={11} />
              <span>{t.onboardingGetKeyOpenBtn}</span>
            </button>
            <button type="button" className="sena-mini-btn" onClick={() => setShowGetKey(false)}>
              {t.onboardingGetKeyBack}
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="sena-helper-note">{t.onboardingKeyDesc}</p>
          <div className="sena-segmented-tabs">
            {(
              [
                ['official_relay', t.modeOfficialRelayLabel],
                ['deepseek', t.modeDeepseekLabel],
                ['custom', t.modeCustomLabel],
              ] as Array<[ModelProviderMode, string]>
            ).map(([modeKey, label]) => (
              <button
                key={modeKey}
                type="button"
                className={`sena-seg-tab ${settings.providerMode === modeKey ? 'is-active' : ''}`}
                onClick={() => onUpdateModelSettings({ providerMode: modeKey })}
              >
                {label}
              </button>
            ))}
          </div>

          {settings.providerMode === 'official_relay' ? (
            <div className="sena-relay-ready-box">
              <div className="sena-relay-ready-head">
                <span className="sena-relay-ready-title">
                  <ShieldCheck size={13} color="var(--role-accent)" />
                  <span>{t.officialRelayCardTitle}</span>
                </span>
                <span className="sena-relay-quota-pill">
                  {(() => {
                    const q = loadRelayQuotaSnapshot();
                    return t.officialRelayQuotaBadge
                      .replace('{remaining}', String(q.monthlyRemaining))
                      .replace('{limit}', String(q.monthlyLimit));
                  })()}
                </span>
              </div>
              <p className="sena-helper-note">{t.officialRelayCardSub}</p>
              <div className="sena-field-group">
                <label>{t.officialRelayEndpointLabel}</label>
                <input
                  type="text"
                  value={settings.relayBaseUrl ?? ''}
                  onChange={(e) =>
                    onUpdateModelSettings({ relayBaseUrl: e.target.value })
                  }
                  placeholder={t.officialRelayEndpointPlaceholder}
                  className="sena-text-input"
                />
              </div>
              <p className="sena-privacy-highlight">
                🛡️ {t.officialRelayPrivacyStatement}
              </p>
            </div>
          ) : settings.providerMode === 'deepseek' ? (
            <>
              <div className="sena-field-group">
                <label>API Key ({DEFAULT_DEEPSEEK_MODEL})</label>
                <input
                  type="password"
                  autoFocus
                  value={settings.deepseekApiKey}
                  onChange={(e) => onUpdateModelSettings({ deepseekApiKey: e.target.value })}
                  onPaste={scheduleAutoTest}
                  placeholder={t.apiKeyPlaceholder}
                  className="sena-text-input"
                />
              </div>
              <p className="sena-helper-note">{t.onboardingKeyAutoTestHint}</p>
            </>
          ) : (
            <>
              <div className="sena-grid-2">
                <div className="sena-field-group">
                  <label>{t.modelNameLabel}</label>
                  <input
                    type="text"
                    value={settings.customModelName}
                    onChange={(e) => onUpdateModelSettings({ customModelName: e.target.value })}
                    placeholder={t.customModelPlaceholder}
                    className="sena-text-input"
                  />
                </div>
                <div className="sena-field-group">
                  <label>{t.apiBaseUrlLabel}</label>
                  <input
                    type="text"
                    value={settings.customBaseUrl}
                    onChange={(e) => onUpdateModelSettings({ customBaseUrl: e.target.value })}
                    placeholder={t.customBaseUrlPlaceholder}
                    className="sena-text-input"
                  />
                </div>
              </div>
              <div className="sena-field-group">
                <label>API Key</label>
                <input
                  type="password"
                  value={settings.customApiKey}
                  onChange={(e) => onUpdateModelSettings({ customApiKey: e.target.value })}
                  onPaste={scheduleAutoTest}
                  placeholder={t.apiKeyPlaceholder}
                  className="sena-text-input"
                />
              </div>
              <p className="sena-helper-note">{t.onboardingKeyAutoTestHint}</p>
            </>
          )}

          {connTestResult && (
            <div className={`sena-conn-status ${connTestResult.ok ? 'is-ok' : 'is-err'}`}>
              {connTestResult.ok ? '✓ ' : ''}
              {connTestResult.message}
            </div>
          )}

          {settings.providerMode === 'deepseek' && (
            <button type="button" className="sena-text-link" onClick={() => setShowGetKey(true)}>
              {t.onboardingNoKeyLink}
            </button>
          )}
        </>
      )}
    </section>
  );

  if (entry === 'key') {
    return (
      <div className="sena-onboarding-shell" data-testid="onboarding-wizard">
        {keyCard}
        <div className="sena-onboarding-footer">
          <span />
          <button type="button" className="sena-mini-btn" onClick={onCloseKeyOnly}>
            {t.onboardingCloseBtn}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="sena-onboarding-shell" data-testid="onboarding-wizard">
      <div className="sena-onboarding-top">
        <div className="sena-onboarding-steps" role="tablist">
          {steps.map((s, idx) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={step === s}
              className={`sena-onboarding-dot ${
                step === s ? 'is-active' : stepIndex > idx ? 'is-done' : ''
              }`}
              onClick={() => {
                setShowGetKey(false);
                setStep(s);
              }}
            >
              <span>{idx + 1}</span>
            </button>
          ))}
        </div>
        <button type="button" className="sena-text-link" onClick={onSkip}>
          {t.onboardingSkipBtn}
        </button>
      </div>

      {step === 'welcome' && (
        <section className="sena-settings-card sena-onboarding-card">
          <div className="sena-settings-card-title">
            <Sparkles size={13} color="var(--role-accent)" />
            <span>{t.onboardingWelcomeHeadline.replace('{shortcut}', shortcutLabel)}</span>
          </div>
          <p className="sena-helper-note">{t.onboardingWelcomeSub}</p>
          <ul className="sena-onboarding-trust-list">
            <li>{t.onboardingPrivacyLocal}</li>
            <li>{t.onboardingPrivacyEndpoint}</li>
            <li>{t.onboardingPrivacyNoTracking}</li>
          </ul>
          <div className="sena-onboarding-choice-stack">
            <button
              type="button"
              className="sena-mini-btn is-primary sena-onboarding-next-btn"
              onClick={() => {
                onUpdateModelSettings({ providerMode: 'official_relay' });
                setShowGetKey(false);
                setStep('practice');
              }}
            >
              <span>{t.onboardingWelcomeFreeStart}</span>
              <ArrowRight size={12} />
            </button>
            <button
              type="button"
              className="sena-mini-btn"
              onClick={() => {
                onUpdateModelSettings({ providerMode: 'deepseek' });
                setShowGetKey(false);
                setStep('key');
              }}
            >
              <span>{t.onboardingWelcomeHaveKey}</span>
            </button>
            <button
              type="button"
              className="sena-mini-btn"
              onClick={() => {
                onUpdateModelSettings({ providerMode: 'deepseek' });
                setShowGetKey(true);
                setStep('key');
              }}
            >
              {t.onboardingWelcomeNoKey}
            </button>
            <button type="button" className="sena-text-link" onClick={onOpenSettings}>
              {t.onboardingWelcomeSelfSetup}
            </button>
          </div>
        </section>
      )}

      {step === 'key' && keyCard}

      {step === 'practice' && (
        <section className="sena-settings-card sena-onboarding-card">
          <div className="sena-settings-card-title">
            <Wand2 size={13} color="var(--role-accent)" />
            <span>{t.onboardingPracticeTitle}</span>
          </div>
          {hasModelConfig ? (
            <>
              <p className="sena-helper-note">{t.onboardingPracticeDesc}</p>
              <textarea
                className="sena-text-input sena-onboarding-practice-input"
                value={practiceInput}
                onChange={(e) => setPracticeInput(e.target.value)}
                rows={3}
              />
              <button
                type="button"
                className="sena-mini-btn is-primary"
                disabled={practiceRunning || !practiceInput.trim()}
                onClick={() => void handleRunPractice()}
              >
                <Wand2 size={11} />
                <span>
                  {practiceRunning ? t.onboardingPracticeRunning : t.onboardingPracticeRunBtn}
                </span>
              </button>
              {practiceOutput && (
                <div className="sena-onboarding-practice-output">{practiceOutput}</div>
              )}
              {practiceError && <div className="sena-conn-status is-err">{practiceError}</div>}
              {practiceDone && (
                <div className="sena-onboarding-tip-box">
                  <Sparkles size={12} color="var(--role-accent)" />
                  <span>
                    {t.onboardingPracticeModeTip
                      .replace('{direct}', t.modeDirectShort)
                      .replace('{deep}', t.modeDeepShort)
                      .replace('{toggle}', modeToggleLabel)}
                  </span>
                </div>
              )}
            </>
          ) : (
            <>
              <p className="sena-helper-note">{t.onboardingPracticeNeedKey}</p>
              <button type="button" className="sena-mini-btn" onClick={() => setStep('key')}>
                {t.onboardingKeyTitle}
              </button>
            </>
          )}
        </section>
      )}

      {step === 'permission' && (
        <section className="sena-settings-card sena-onboarding-card">
          <div className="sena-settings-card-head">
            <div className="sena-settings-card-title">
              <ShieldCheck size={13} color="var(--role-accent)" />
              <span>{t.onboardingPermissionTitle.replace('{shortcut}', shortcutLabel)}</span>
            </div>
            {perchStatus.accessibilityTrusted ? (
              <span className="sena-ax-ok-badge">
                <Check size={10} style={{ display: 'inline', marginRight: 2 }} />
                {t.perchAxGrantedBadge}
              </span>
            ) : null}
          </div>
          <p className="sena-helper-note">
            {t.onboardingPermissionDesc.replace('{shortcut}', shortcutLabel)}
          </p>
          {perchStatus.accessibilityTrusted ? (
            <div className="sena-onboarding-tip-box">
              <Sparkles size={12} color="var(--role-accent)" />
              <span>{t.onboardingPermissionTryHint.replace('{shortcut}', shortcutLabel)}</span>
            </div>
          ) : (
            <button
              type="button"
              className="sena-mini-btn is-primary"
              onClick={() => void onGrantAccessibility()}
            >
              {t.perchAxGrantBtn}
            </button>
          )}
          <div className="sena-switch-stack">
            <label className="sena-switch-row is-compact">
              <span className="sena-switch-title">{t.perchToggleLabel}</span>
              <input
                type="checkbox"
                className="sena-switch-input"
                checked={perchStatus.autoPerchEnabled}
                onChange={(e) => void onToggleAutoPerch(e.target.checked)}
              />
            </label>
            <span className="sena-helper-note">{t.perchHelperHint}</span>
          </div>
        </section>
      )}

      {step === 'sound' && (
        <section className="sena-settings-card sena-onboarding-card">
          <div className="sena-settings-card-head">
            <div className="sena-settings-card-title">
              <Music size={13} color="var(--role-accent)" />
              <span>{t.onboardingSoundTitle}</span>
            </div>
            {audio.enabled && (
              <div className="sena-header-volume">
                <Volume2 size={12} color="#64748b" />
                <input
                  type="range"
                  min={5}
                  max={100}
                  step={5}
                  aria-label={t.sfxVolumeLabel}
                  value={masterVolumePct}
                  onChange={(e) => {
                    const v = Number(e.target.value) / 100;
                    onUpdateAudio({
                      interactionVolume: v,
                      typingVolume: Math.round(v * 72) / 100,
                    });
                  }}
                  className="sena-volume-slider"
                />
                <span className="sena-volume-pct">{masterVolumePct}%</span>
              </div>
            )}
          </div>

          <p className="sena-helper-note">{t.onboardingSoundDesc}</p>
          <div className="sena-onboarding-security-note">{t.onboardingSoundPrivacy}</div>

          <button
            type="button"
            className={`sena-mini-btn ${audio.enabled ? '' : 'is-primary'}`}
            onClick={() => onUpdateAudio({ enabled: !audio.enabled })}
          >
            {audio.enabled ? <VolumeX size={11} /> : <Volume2 size={11} />}
            <span>{audio.enabled ? t.onboardingMuteBtn : t.onboardingUnmuteBtn}</span>
          </button>

          {audio.enabled && (
            <label className="sena-switch-row is-compact">
              <span className="sena-switch-title">{t.sfxTypingToggleLabel}</span>
              <input
                type="checkbox"
                className="sena-switch-input"
                checked={audio.typingSoundEnabled}
                onChange={(e) => onUpdateAudio({ typingSoundEnabled: e.target.checked })}
              />
            </label>
          )}

          {audio.enabled && audio.typingSoundEnabled && (
            <div className="sena-tone-cards-grid">
              {(
                [
                  ['pebble', '🪨', t.sfxTonePebbleShort, t.sfxTonePebbleSub],
                  ['piano', '🎹', t.sfxTonePianoShort, t.sfxTonePianoSub],
                  ['music_box', '🎐', t.sfxToneMusicBoxShort, t.sfxToneMusicBoxSub],
                  ['chord_flow', '✨', t.sfxToneChordFlowShort, t.sfxToneChordFlowSub],
                ] as Array<[TypingToneMode, string, string, string]>
              ).map(([modeKey, emoji, titleText, subText]) => (
                <button
                  key={modeKey}
                  type="button"
                  className={`sena-tone-card ${currentToneMode === modeKey ? 'is-active' : ''}`}
                  onClick={() => onSelectToneMode(modeKey)}
                >
                  <span className="sena-tone-emoji" aria-hidden="true">
                    {emoji}
                  </span>
                  <span className="sena-tone-card-body">
                    <span className="sena-tone-card-title">{titleText}</span>
                    <span className="sena-tone-card-sub">{subText}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {step !== 'welcome' && (
        <div className="sena-onboarding-footer">
          <button type="button" className="sena-mini-btn" onClick={goBack}>
            {t.onboardingPrevBtn}
          </button>
          <button
            type="button"
            className="sena-mini-btn is-primary sena-onboarding-next-btn"
            onClick={goNext}
          >
            <span>
              {isLastStep
                ? t.onboardingFinishBtn
                : step === 'key' && !hasModelConfig
                  ? t.onboardingLaterBtn
                  : t.onboardingNextBtn}
            </span>
            {!isLastStep && <ArrowRight size={12} />}
          </button>
        </div>
      )}
    </div>
  );
};
