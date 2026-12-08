import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ExternalLink,
  KeyRound,
  Music,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import {
  detectIsMac,
  formatShortcutForDisplay,
  visibleWizardSteps,
  type CompactWizardStep,
} from '../shared/helpCatalog';
import type { UiDictionary } from '../shared/i18n';
import {
  DEFAULT_DEEPSEEK_MODEL,
  loadRelayQuotaSnapshot,
  looksReadyForAutoTest,
  type RelayExhaustionKind,
  resolveActiveEndpoint,
} from '../shared/promptService';
import {
  buildRelayExhaustionCallout,
  type ByokFallbackMode,
} from '../shared/relayExhaustionUx';
import type {
  AppLocale,
  AudioSettings,
  ConnectionTestResult,
  ModelProviderMode,
  ModelSettings,
  PerchSettingsStatus,
  RelayQuotaSnapshot,
  TypingToneMode,
} from './../shared/types';

/** full = 首登 3 步极简引导；key = 用户没密钥或免费额度耗尽时主动用了功能，直达“配置自有密钥”单步面板。 */
export type OnboardingEntry = 'full' | 'key';

export const DEEPSEEK_API_KEYS_URL = 'https://platform.deepseek.com/api_keys';

export { detectIsMac, formatShortcutForDisplay, looksReadyForAutoTest, visibleWizardSteps };

export interface OnboardingWizardProps {
  t: UiDictionary;
  locale: AppLocale;
  entry: OnboardingEntry;
  isMac: boolean;
  magicShortcut: string;
  settings: ModelSettings;
  relayQuota?: RelayQuotaSnapshot;
  exhaustionKind?: RelayExhaustionKind;
  clientId?: string;
  hasModelConfig: boolean;
  audio: AudioSettings;
  perchStatus: PerchSettingsStatus;
  isTestingConn: boolean;
  connTestResult: ConnectionTestResult | null;
  onUpdateModelSettings: (patch: Partial<ModelSettings>) => void;
  onQuickSwitchReadyByok?: (targetMode: ByokFallbackMode) => void;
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
  locale,
  entry,
  isMac,
  magicShortcut,
  settings,
  relayQuota,
  exhaustionKind = null,
  clientId,
  hasModelConfig,
  audio,
  perchStatus,
  isTestingConn,
  connTestResult,
  onUpdateModelSettings,
  onQuickSwitchReadyByok,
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
  const quotaSnap = relayQuota ?? loadRelayQuotaSnapshot();

  const exhaustionCallout = useMemo(
    () =>
      buildRelayExhaustionCallout({
        settings,
        quota: quotaSnap,
        explicitErrorOrKind: exhaustionKind,
        clientId,
        locale,
      }),
    [settings, quotaSnap, exhaustionKind, clientId, locale]
  );

  const officialRelayReady = useMemo(
    () =>
      resolveActiveEndpoint(
        {
          ...settings,
          providerMode: 'official_relay',
        },
        clientId
      ).isComplete,
    [settings, clientId]
  );

  const [step, setStep] = useState<CompactWizardStep>('welcome');
  const [showInlineByok, setShowInlineByok] = useState<boolean>(
    () => entry === 'key' || (!officialRelayReady && !hasModelConfig)
  );
  // 当因免费额度耗尽唤起单步填 Key 面板时，自动将检视标签聚焦到推荐的自有 Key 通道（如自带 DeepSeek），
  // 避免把用户停留在已耗尽的官方中转地址覆盖框上，且在用户未输入前不污染原有 providerMode。
  const [keyTabOverride, setKeyTabOverride] = useState<ModelProviderMode | null>(
    () =>
      entry === 'key' &&
      settings.providerMode === 'official_relay' &&
      exhaustionCallout
        ? exhaustionCallout.ctaTargetMode
        : null
  );
  const effectiveKeyMode: ModelProviderMode =
    keyTabOverride ?? settings.providerMode;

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
    if (keyTabOverride && keyTabOverride !== latestSettingsRef.current.providerMode) {
      onUpdateModelSettings({ providerMode: keyTabOverride });
      setKeyTabOverride(null);
    }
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

  const goNext = () => {
    const idx = steps.indexOf(step);
    if (idx >= 0 && idx + 1 < steps.length) {
      setShowGetKey(false);
      setStep(steps[idx + 1]);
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

  useEffect(() => {
    if (!connTestResult?.ok || !testRequestedHereRef.current) return;
    testRequestedHereRef.current = false;
    if (advanceTimerRef.current) window.clearTimeout(advanceTimerRef.current);
    advanceTimerRef.current = window.setTimeout(() => {
      advanceTimerRef.current = null;
      if (entry === 'key') {
        onCloseKeyOnly();
      } else if (step === 'welcome') {
        setStep('practice');
      }
    }, 650);
  }, [connTestResult, entry, onCloseKeyOnly, step]);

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
  const isLastStep = stepIndex === steps.length - 1;

  const renderKeyConfigBox = (isStandaloneKeyModal: boolean) => (
    <div className={isStandaloneKeyModal ? '' : 'sena-onboarding-byok-drawer'}>
      <div className="sena-settings-card-head">
        <div className="sena-settings-card-title">
          <KeyRound size={13} color="var(--role-accent)" />
          <span>
            {isStandaloneKeyModal ? t.onboardingKeyOnlyTitle : t.onboardingKeyTitle}
          </span>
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
            <button
              type="button"
              className="sena-mini-btn"
              onClick={() => setShowGetKey(false)}
            >
              {t.onboardingGetKeyBack}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="sena-segmented-tabs is-3col">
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
                className={`sena-seg-tab ${
                  effectiveKeyMode === modeKey ? 'is-active' : ''
                }`}
                onClick={() => {
                  setKeyTabOverride(null);
                  onUpdateModelSettings({ providerMode: modeKey });
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {effectiveKeyMode === 'official_relay' ? (
            <div className="sena-relay-ready-box">
              <div className="sena-relay-ready-head">
                <span className="sena-relay-ready-title">
                  <ShieldCheck size={13} color="var(--role-accent)" />
                  <span>{t.officialRelayCardTitle}</span>
                </span>
                <span className="sena-relay-quota-pill">
                  {t.officialRelayQuotaBadge
                    .replace('{remaining}', String(quotaSnap.monthlyRemaining))
                    .replace('{limit}', String(quotaSnap.monthlyLimit))}
                </span>
              </div>
              <div className="sena-field-group">
                <label>{t.officialRelayEndpointLabel}</label>
                <input
                  type="text"
                  value={settings.relayBaseUrl ?? ''}
                  onChange={(e) => {
                    setKeyTabOverride(null);
                    onUpdateModelSettings({
                      providerMode: 'official_relay',
                      relayBaseUrl: e.target.value,
                    });
                  }}
                  onPaste={scheduleAutoTest}
                  placeholder={t.officialRelayEndpointPlaceholder}
                  className="sena-text-input"
                />
              </div>
            </div>
          ) : effectiveKeyMode === 'deepseek' ? (
            <>
              <div className="sena-field-group">
                <label>API Key ({DEFAULT_DEEPSEEK_MODEL})</label>
                <input
                  type="password"
                  autoFocus={isStandaloneKeyModal}
                  value={settings.deepseekApiKey}
                  onChange={(e) => {
                    setKeyTabOverride(null);
                    onUpdateModelSettings({
                      providerMode: 'deepseek',
                      deepseekApiKey: e.target.value,
                    });
                  }}
                  onPaste={scheduleAutoTest}
                  placeholder={t.apiKeyPlaceholder}
                  className="sena-text-input"
                />
              </div>
              <div className="sena-perch-row">
                <span className="sena-helper-note">{t.onboardingKeyAutoTestHint}</span>
                <button
                  type="button"
                  className="sena-text-link"
                  onClick={() => setShowGetKey(true)}
                >
                  {t.onboardingNoKeyLink}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="sena-grid-2">
                <div className="sena-field-group">
                  <label>{t.modelNameLabel}</label>
                  <input
                    type="text"
                    value={settings.customModelName}
                    onChange={(e) => {
                      setKeyTabOverride(null);
                      onUpdateModelSettings({
                        providerMode: 'custom',
                        customModelName: e.target.value,
                      });
                    }}
                    placeholder={t.customModelPlaceholder}
                    className="sena-text-input"
                  />
                </div>
                <div className="sena-field-group">
                  <label>{t.apiBaseUrlLabel}</label>
                  <input
                    type="text"
                    value={settings.customBaseUrl}
                    onChange={(e) => {
                      setKeyTabOverride(null);
                      onUpdateModelSettings({
                        providerMode: 'custom',
                        customBaseUrl: e.target.value,
                      });
                    }}
                    placeholder={t.customBaseUrlPlaceholder}
                    className="sena-text-input"
                  />
                </div>
              </div>
              <div className="sena-field-group">
                <label>API Key</label>
                <input
                  type="password"
                  autoFocus={isStandaloneKeyModal}
                  value={settings.customApiKey}
                  onChange={(e) => {
                    setKeyTabOverride(null);
                    onUpdateModelSettings({
                      providerMode: 'custom',
                      customApiKey: e.target.value,
                    });
                  }}
                  onPaste={scheduleAutoTest}
                  placeholder={t.apiKeyPlaceholder}
                  className="sena-text-input"
                />
              </div>
              <p className="sena-helper-note">{t.onboardingKeyAutoTestHint}</p>
            </>
          )}

          {connTestResult && (
            <div
              className={`sena-conn-status ${
                connTestResult.ok ? 'is-ok' : 'is-err'
              }`}
            >
              {connTestResult.ok ? '✓ ' : ''}
              {connTestResult.message}
            </div>
          )}
        </>
      )}
    </div>
  );

  if (entry === 'key') {
    return (
      <div className="sena-onboarding-shell" data-testid="onboarding-wizard">
        {exhaustionCallout && (
          <div
            className="sena-exhaustion-callout"
            data-testid="onboarding-exhaustion-callout"
            role="status"
          >
            <div className="sena-exhaustion-callout-head">
              <AlertTriangle size={13} className="sena-exhaustion-callout-icon" />
              <span className="sena-exhaustion-callout-title">
                {exhaustionCallout.headline}
              </span>
            </div>
            <p className="sena-exhaustion-callout-desc">
              {exhaustionCallout.resetScheduleText}
            </p>
            {exhaustionCallout.ctaAction === 'quick_switch' &&
              onQuickSwitchReadyByok && (
                <button
                  type="button"
                  className="sena-mini-btn is-primary"
                  onClick={() =>
                    onQuickSwitchReadyByok(exhaustionCallout.ctaTargetMode)
                  }
                >
                  <KeyRound size={11} />
                  <span>{exhaustionCallout.ctaLabel}</span>
                </button>
              )}
          </div>
        )}
        <section className="sena-settings-card sena-onboarding-card">
          {renderKeyConfigBox(true)}
          <ul className="sena-onboarding-trust-list">
            <li>{t.onboardingPrivacyLocal}</li>
            <li>{t.onboardingPrivacyEndpoint}</li>
          </ul>
        </section>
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

      {/* Step 1/3: 开箱免费通道确认 + 按需折叠自有 Key 配置 */}
      {step === 'welcome' && (
        <section className="sena-settings-card sena-onboarding-card">
          <div className="sena-settings-card-title">
            <Sparkles size={13} color="var(--role-accent)" />
            <span>
              {t.onboardingWelcomeHeadline.replace('{shortcut}', shortcutLabel)}
            </span>
          </div>
          <p className="sena-helper-note">{t.onboardingWelcomeSub}</p>

          {officialRelayReady && (
            <div className="sena-relay-ready-box is-compact">
              <div className="sena-relay-ready-head">
                <span className="sena-relay-ready-title">
                  <span className="sena-health-dot is-green" aria-hidden="true" />
                  <span>{t.officialRelayCardTitle}</span>
                </span>
                <span className="sena-relay-quota-pill">
                  {t.officialRelayQuotaBadge
                    .replace('{remaining}', String(quotaSnap.monthlyRemaining))
                    .replace('{limit}', String(quotaSnap.monthlyLimit))}
                </span>
              </div>
            </div>
          )}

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
                if (!hasModelConfig && officialRelayReady) {
                  onUpdateModelSettings({ providerMode: 'official_relay' });
                }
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
              aria-expanded={showInlineByok}
              onClick={() => {
                setShowInlineByok((prev) => {
                  const nextOpen = !prev;
                  if (nextOpen && settings.providerMode === 'official_relay') {
                    onUpdateModelSettings({ providerMode: 'deepseek' });
                  }
                  return nextOpen;
                });
              }}
            >
              <KeyRound size={11} />
              <span>
                {showInlineByok
                  ? t.onboardingOwnKeyToggleClose
                  : t.onboardingOwnKeyToggleOpen}
              </span>
              <ChevronDown
                size={11}
                className={`sena-more-chevron ${showInlineByok ? 'is-open' : ''}`}
              />
            </button>
          </div>

          {showInlineByok && renderKeyConfigBox(false)}

          <div className="sena-perch-row">
            <span />
            <button
              type="button"
              className="sena-text-link"
              onClick={onOpenSettings}
            >
              {t.onboardingWelcomeSelfSetup}
            </button>
          </div>
        </section>
      )}

      {/* Step 2/3: 先试一次实感改写 */}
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
                  {practiceRunning
                    ? t.onboardingPracticeRunning
                    : t.onboardingPracticeRunBtn}
                </span>
              </button>
              {practiceOutput && (
                <div className="sena-onboarding-practice-output">
                  {practiceOutput}
                </div>
              )}
              {practiceError && (
                <div className="sena-conn-status is-err">{practiceError}</div>
              )}
              <div className="sena-onboarding-tip-box">
                <Sparkles size={12} color="var(--role-accent)" />
                <span>
                  {practiceDone
                    ? t.onboardingPracticeModeTip
                        .replace('{direct}', t.modeDirectShort)
                        .replace('{deep}', t.modeDeepShort)
                        .replace('{toggle}', modeToggleLabel)
                    : t.onboardingPracticeModeTip
                        .replace('{direct}', t.modeDirectShort)
                        .replace('{deep}', t.modeDeepShort)
                        .replace('{toggle}', modeToggleLabel)}
                </span>
              </div>
            </>
          ) : (
            <>
              <p className="sena-helper-note">{t.onboardingPracticeNeedKey}</p>
              <button
                type="button"
                className="sena-mini-btn"
                onClick={() => {
                  setShowInlineByok(true);
                  setStep('welcome');
                }}
              >
                {t.onboardingKeyTitle}
              </button>
            </>
          )}
        </section>
      )}

      {/* Step 3/3: 跨应用贴框施法就绪 + 一键静音与双击右键化星休眠定心丸 */}
      {step === 'ready' && (
        <section className="sena-settings-card sena-onboarding-card">
          <div className="sena-settings-card-head">
            <div className="sena-settings-card-title">
              <ShieldCheck size={13} color="var(--role-accent)" />
              <span>{t.onboardingReadyStepTitle}</span>
            </div>
            {isMac ? (
              perchStatus.accessibilityTrusted ? (
                <span className="sena-ax-ok-badge">
                  <Check size={10} style={{ display: 'inline', marginRight: 2 }} />
                  {t.perchAxGrantedBadge}
                </span>
              ) : null
            ) : (
              <span className="sena-ax-ok-badge">
                <Check size={10} style={{ display: 'inline', marginRight: 2 }} />
                {t.onboardingReadyWinBadge}
              </span>
            )}
          </div>

          {isMac ? (
            <>
              <p className="sena-helper-note">
                {t.onboardingPermissionDesc.replace('{shortcut}', shortcutLabel)}
              </p>
              {perchStatus.accessibilityTrusted ? (
                <div className="sena-onboarding-tip-box">
                  <Sparkles size={12} color="var(--role-accent)" />
                  <span>
                    {t.onboardingPermissionTryHint.replace(
                      '{shortcut}',
                      shortcutLabel
                    )}
                  </span>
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
            </>
          ) : (
            <p className="sena-helper-note">
              {t.onboardingReadyWinDesc.replace('{shortcut}', shortcutLabel)}
            </p>
          )}

          <label className="sena-switch-row is-compact">
            <span className="sena-switch-title">{t.perchToggleLabel}</span>
            <input
              type="checkbox"
              className="sena-switch-input"
              checked={perchStatus.autoPerchEnabled}
              onChange={(e) => void onToggleAutoPerch(e.target.checked)}
            />
          </label>

          <div className="sena-integration-block">
            <div className="sena-perch-row">
              <div className="sena-settings-card-title">
                <Music size={12} color="var(--role-accent)" />
                <span>
                  {t.onboardingSoundTitle}
                  {audio.enabled ? ` (${masterVolumePct}%)` : ''}
                </span>
              </div>
              <button
                type="button"
                className="sena-mini-pill-btn"
                onClick={() => onUpdateAudio({ enabled: !audio.enabled })}
              >
                {audio.enabled ? <VolumeX size={10} /> : <Volume2 size={10} />}
                <span>
                  {audio.enabled ? t.onboardingMuteBtn : t.onboardingUnmuteBtn}
                </span>
              </button>
            </div>

            {audio.enabled && audio.typingSoundEnabled && (
              <div className="sena-tone-cards-grid">
                {(
                  [
                    ['pebble', '🪨', t.sfxTonePebbleShort],
                    ['piano', '🎹', t.sfxTonePianoShort],
                    ['music_box', '🎐', t.sfxToneMusicBoxShort],
                    ['chord_flow', '✨', t.sfxToneChordFlowShort],
                  ] as Array<[TypingToneMode, string, string]>
                ).map(([modeKey, emoji, titleText]) => (
                  <button
                    key={modeKey}
                    type="button"
                    className={`sena-tone-card ${
                      currentToneMode === modeKey ? 'is-active' : ''
                    }`}
                    onClick={() => onSelectToneMode(modeKey)}
                  >
                    <span className="sena-tone-emoji" aria-hidden="true">
                      {emoji}
                    </span>
                    <span className="sena-tone-card-title">{titleText}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="sena-onboarding-security-note">
            {t.onboardingDormantStarTip}
          </div>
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
              {isLastStep ? t.onboardingFinishBtn : t.onboardingNextBtn}
            </span>
            {!isLastStep && <ArrowRight size={12} />}
          </button>
        </div>
      )}
    </div>
  );
};
