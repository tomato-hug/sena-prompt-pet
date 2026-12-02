import React, { useState } from 'react';
import {
  Activity,
  ArrowRight,
  Check,
  KeyRound,
  Music,
  ShieldCheck,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { UiDictionary } from '../shared/i18n';
import { DEFAULT_DEEPSEEK_MODEL } from '../shared/promptService';
import type {
  AppLocale,
  AudioSettings,
  ConnectionTestResult,
  ModelProviderMode,
  ModelSettings,
  PerchSettingsStatus,
  TypingToneMode,
} from '../shared/types';

export interface OnboardingWizardProps {
  t: UiDictionary;
  locale: AppLocale;
  settings: ModelSettings;
  audio: AudioSettings;
  perchStatus: PerchSettingsStatus;
  isTestingConn: boolean;
  connTestResult: ConnectionTestResult | null;
  onUpdateModelSettings: (patch: Partial<ModelSettings>) => void;
  onTestConnection: () => Promise<void>;
  onUpdateAudio: (patch: Partial<AudioSettings>) => void;
  onSelectToneMode: (mode: TypingToneMode) => void;
  onToggleAutoPerch: (enabled: boolean) => Promise<void>;
  onGrantAccessibility: () => Promise<void>;
  onSkip: () => void;
  onComplete: () => void;
}

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  t,
  settings,
  audio,
  perchStatus,
  isTestingConn,
  connTestResult,
  onUpdateModelSettings,
  onTestConnection,
  onUpdateAudio,
  onSelectToneMode,
  onToggleAutoPerch,
  onGrantAccessibility,
  onSkip,
  onComplete,
}) => {
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const currentToneMode: TypingToneMode = audio.typingToneMode ?? 'pebble';
  const masterVolumePct = Math.round(audio.interactionVolume * 100);

  return (
    <div className="sena-onboarding-shell" data-testid="onboarding-wizard">
      <div className="sena-onboarding-top">
        <div className="sena-onboarding-steps" role="tablist">
          {([0, 1, 2] as const).map((idx) => (
            <button
              key={idx}
              type="button"
              role="tab"
              aria-selected={step === idx}
              className={`sena-onboarding-dot ${
                step === idx ? 'is-active' : step > idx ? 'is-done' : ''
              }`}
              onClick={() => setStep(idx)}
            >
              <span>{idx + 1}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="sena-text-link"
          onClick={onSkip}
        >
          {t.onboardingSkipBtn}
        </button>
      </div>

      {step === 0 && (
        <section className="sena-settings-card sena-onboarding-card">
          <div className="sena-settings-card-head">
            <div className="sena-settings-card-title">
              <KeyRound size={13} color="var(--role-accent)" />
              <span>{t.onboardingStep1Title}</span>
            </div>
            <button
              type="button"
              disabled={isTestingConn}
              className="sena-text-link"
              onClick={() => void onTestConnection()}
            >
              <Activity size={11} />
              <span>{isTestingConn ? t.testingConnBtn : t.testConnBtn}</span>
            </button>
          </div>

          <p className="sena-helper-note">{t.onboardingStep1Desc}</p>

          <div className="sena-segmented-tabs">
            {(
              [
                ['deepseek', t.modeDeepseekLabel],
                ['custom', t.modeCustomLabel],
              ] as Array<[ModelProviderMode, string]>
            ).map(([modeKey, label]) => (
              <button
                key={modeKey}
                type="button"
                className={`sena-seg-tab ${
                  settings.providerMode === modeKey ? 'is-active' : ''
                }`}
                onClick={() => onUpdateModelSettings({ providerMode: modeKey })}
              >
                {label}
              </button>
            ))}
          </div>

          {settings.providerMode === 'deepseek' ? (
            <div className="sena-field-group">
              <label>API Key ({DEFAULT_DEEPSEEK_MODEL})</label>
              <input
                type="password"
                value={settings.deepseekApiKey}
                onChange={(e) =>
                  onUpdateModelSettings({ deepseekApiKey: e.target.value })
                }
                placeholder={t.apiKeyPlaceholder}
                className="sena-text-input"
              />
            </div>
          ) : (
            <>
              <div className="sena-grid-2">
                <div className="sena-field-group">
                  <label>{t.modelNameLabel}</label>
                  <input
                    type="text"
                    value={settings.customModelName}
                    onChange={(e) =>
                      onUpdateModelSettings({ customModelName: e.target.value })
                    }
                    placeholder={t.customModelPlaceholder}
                    className="sena-text-input"
                  />
                </div>
                <div className="sena-field-group">
                  <label>{t.apiBaseUrlLabel}</label>
                  <input
                    type="text"
                    value={settings.customBaseUrl}
                    onChange={(e) =>
                      onUpdateModelSettings({ customBaseUrl: e.target.value })
                    }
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
                  onChange={(e) =>
                    onUpdateModelSettings({ customApiKey: e.target.value })
                  }
                  placeholder={t.apiKeyPlaceholder}
                  className="sena-text-input"
                />
              </div>
            </>
          )}

          {connTestResult && (
            <div
              className={`sena-conn-status ${
                connTestResult.ok ? 'is-ok' : 'is-err'
              }`}
            >
              {connTestResult.message}
            </div>
          )}

          <div className="sena-onboarding-security-note">
            {t.onboardingKeychainNote}
          </div>
        </section>
      )}

      {step === 1 && (
        <section className="sena-settings-card sena-onboarding-card">
          <div className="sena-settings-card-head">
            <div className="sena-settings-card-title">
              <Music size={13} color="var(--role-accent)" />
              <span>{t.onboardingStep2Title}</span>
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

          <p className="sena-helper-note">{t.onboardingStep2Desc}</p>

          <div className="sena-switch-stack">
            <label className="sena-switch-row is-compact">
              <span className="sena-switch-title">{t.sfxMasterToggleLabel}</span>
              <input
                type="checkbox"
                className="sena-switch-input"
                checked={audio.enabled}
                onChange={(e) => onUpdateAudio({ enabled: e.target.checked })}
              />
            </label>
            {audio.enabled && (
              <label className="sena-switch-row is-compact">
                <span className="sena-switch-title">
                  {t.sfxTypingToggleLabel}
                </span>
                <input
                  type="checkbox"
                  className="sena-switch-input"
                  checked={audio.typingSoundEnabled}
                  onChange={(e) =>
                    onUpdateAudio({ typingSoundEnabled: e.target.checked })
                  }
                />
              </label>
            )}
          </div>

          {audio.enabled && audio.typingSoundEnabled && (
            <div className="sena-tone-cards-grid">
              {(
                [
                  ['pebble', '🪨', t.sfxTonePebbleShort, t.sfxTonePebbleSub],
                  ['piano', '🎹', t.sfxTonePianoShort, t.sfxTonePianoSub],
                  [
                    'music_box',
                    '🎐',
                    t.sfxToneMusicBoxShort,
                    t.sfxToneMusicBoxSub,
                  ],
                  [
                    'chord_flow',
                    '✨',
                    t.sfxToneChordFlowShort,
                    t.sfxToneChordFlowSub,
                  ],
                ] as Array<[TypingToneMode, string, string, string]>
              ).map(([modeKey, emoji, titleText, subText]) => (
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

      {step === 2 && (
        <section className="sena-settings-card sena-onboarding-card">
          <div className="sena-settings-card-head">
            <div className="sena-settings-card-title">
              <ShieldCheck size={13} color="var(--role-accent)" />
              <span>{t.onboardingStep3Title}</span>
            </div>
            {perchStatus.accessibilityTrusted ? (
              <span className="sena-ax-ok-badge">{t.perchAxGrantedBadge}</span>
            ) : null}
          </div>

          <p className="sena-helper-note">{t.onboardingStep3Desc}</p>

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

            <div className="sena-perch-row">
              <span className="sena-helper-note">{t.perchHelperHint}</span>
              {perchStatus.accessibilityTrusted ? (
                <span className="sena-ax-ok-badge">
                  <Check size={10} style={{ display: 'inline', marginRight: 2 }} />
                  {t.perchAxGrantedBadge}
                </span>
              ) : (
                <button
                  type="button"
                  className="sena-mini-btn is-primary"
                  onClick={() => void onGrantAccessibility()}
                >
                  {t.perchAxGrantBtn}
                </button>
              )}
            </div>
          </div>

          <div className="sena-onboarding-tip-box">
            <Sparkles size={12} color="var(--role-accent)" />
            <span>{t.onboardingRailTip}</span>
          </div>
        </section>
      )}

      <div className="sena-onboarding-footer">
        {step > 0 ? (
          <button
            type="button"
            className="sena-mini-btn"
            onClick={() => setStep((s) => (s === 2 ? 1 : 0))}
          >
            {t.onboardingPrevBtn}
          </button>
        ) : (
          <span />
        )}

        {step < 2 ? (
          <button
            type="button"
            className="sena-mini-btn is-primary sena-onboarding-next-btn"
            onClick={() => setStep((s) => (s === 0 ? 1 : 2))}
          >
            <span>{t.onboardingNextBtn}</span>
            <ArrowRight size={12} />
          </button>
        ) : (
          <button
            type="button"
            className="sena-mini-btn is-primary sena-onboarding-next-btn"
            onClick={onComplete}
          >
            <span>{t.onboardingFinishBtn}</span>
          </button>
        )}
      </div>
    </div>
  );
};
