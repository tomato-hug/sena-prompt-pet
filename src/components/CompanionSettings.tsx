import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { ChevronDown, FolderOpen, Sparkles } from 'lucide-react';
import { defaultConfig } from '../companion/config';
import type { CompanionConfig } from '../companion/contracts';
import {
  browserCompanionEnabled,
  readCompanionPreference,
  saveCompanionPreference,
  subscribeBrowserPreference,
} from '../companion/preferences';
import { usePetSkin } from '../companion/usePetSkin';
import {
  lastValidCompanionConfig,
  watchCompanionConfig,
} from '../companion/watchConfig';
import { isTauriRuntime } from '../shared/bridge';
import type { UiDictionary } from '../shared/i18n';
import { PET_SKINS, petSkinLabel } from '../shared/petSkin';
import type { AppLocale, ExpertId } from '../shared/types';

const CompanionPreview = lazy(() => import('./CompanionPreview'));

export function CompanionSettings({
  t,
  locale,
  activeExpert,
}: {
  t: UiDictionary;
  locale: AppLocale;
  activeExpert: ExpertId;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [path, setPath] = useState('');
  const [showPath, setShowPath] = useState(false);
  const [profile, setProfile] = useState<{
    config: CompanionConfig;
    error?: 'lastValid' | 'bundled';
  } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const { skin, chooseSkin } = usePetSkin();
  const previewId = useId();
  const alive = useRef(false);

  useEffect(() => {
    let current = true;
    alive.current = true;
    void readCompanionPreference()
      .then((value) => {
        if (current) setEnabled(value);
      })
      .catch(() => {
        if (current) setError(true);
      });
    let unlistenNative: (() => void) | null = null;
    if (isTauriRuntime()) {
      void import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke<string>('companion_config_path'))
        .then((value) => {
          if (current) setPath(value);
        })
        .catch(() => {});
      void import('@tauri-apps/api/event')
        .then(({ listen }) =>
          listen<boolean>('sena://companion-enabled-changed', (ev) => {
            if (current) setEnabled(ev.payload);
          })
        )
        .then((stopFn) => {
          if (current) unlistenNative = stopFn;
          else stopFn();
        })
        .catch(() => {});
    }
    const stopPreference = isTauriRuntime()
      ? () => {}
      : subscribeBrowserPreference(() => setEnabled(browserCompanionEnabled()));
    const stop = watchCompanionConfig(
      (config) => setProfile({ config }),
      () => {
        const last = lastValidCompanionConfig();
        setProfile({
          config: last ?? defaultConfig,
          error: last && last !== defaultConfig ? 'lastValid' : 'bundled',
        });
      }
    );
    return () => {
      current = alive.current = false;
      stop();
      stopPreference();
      unlistenNative?.();
    };
  }, []);

  async function toggle(value: boolean) {
    setSaving(true);
    setError(false);
    try {
      const saved = await saveCompanionPreference(value);
      if (alive.current) setEnabled(saved);
    } catch {
      const actual = await readCompanionPreference().catch(() => null);
      if (alive.current) {
        setEnabled(actual);
        setError(true);
      }
    } finally {
      if (alive.current) setSaving(false);
    }
  }

  const loadingPreview = (
    <div role="status" className="sena-helper-note">
      {t.companionPreview.loading}
    </div>
  );

  return (
    <section className="sena-settings-card">
      <div className="sena-settings-card-head">
        <div className="sena-settings-card-title">
          <Sparkles size={13} color="var(--role-accent)" />
          <span>{t.settingsPetSectionTitle}</span>
        </div>
        {path && (
          <button
            type="button"
            className="sena-text-link"
            onClick={() => setShowPath((v) => !v)}
          >
            <FolderOpen size={11} />
            <span>{t.companionProfile}</span>
          </button>
        )}
      </div>

      <div className="sena-skin-picker">
        <div className="sena-skin-picker-head">
          <span className="sena-sub-heading">{t.petSkinTitle}</span>
          <span className="sena-helper-note">{t.petSkinHint}</span>
        </div>
        <div
          className="sena-skin-grid"
          role="radiogroup"
          aria-label={t.petSkinTitle}
        >
          {PET_SKINS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={skin === option.id}
              className={`sena-skin-card${skin === option.id ? ' is-active' : ''}`}
              onClick={() => chooseSkin(option.id)}
              style={{ '--skin-accent': option.accent } as CSSProperties}
            >
              <span className="sena-skin-swatches" aria-hidden="true">
                {option.swatches.map((color) => (
                  <span key={color} style={{ background: color }} />
                ))}
              </span>
              <span className="sena-skin-name">
                {petSkinLabel(option.id, locale)}
              </span>
            </button>
          ))}
        </div>
      </div>

      <label className="sena-switch-row">
        <div className="sena-switch-copy">
          <span className="sena-switch-title">{t.companionToggle}</span>
          <span className="sena-helper-note">
            {t.companionPrivacy} {isTauriRuntime() ? t.companionPermission : ''}
          </span>
        </div>
        <input
          type="checkbox"
          className="sena-switch-input"
          checked={enabled === true}
          disabled={enabled === null || saving}
          onChange={(e) => void toggle(e.target.checked)}
        />
      </label>

      {showPath && path && (
        <div className="sena-code-path-box">{path}</div>
      )}

      {error && (
        <div role="status" className="sena-conn-status is-err">
          {t.companionSettingError}
        </div>
      )}
      {profile?.error && (
        <div role="status" className="sena-helper-note">
          {profile.error === 'bundled'
            ? t.companionBundledFallback
            : t.companionConfigError}
        </div>
      )}

      <div className="sena-scene-preview" data-companion-preview="">
        <button
          type="button"
          className="sena-preview-disclosure"
          aria-expanded={previewOpen}
          aria-controls={previewId}
          onClick={() => setPreviewOpen((open) => !open)}
        >
          <span>{t.companionPreview.title}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        <div id={previewId} hidden={!previewOpen}>
          {previewOpen && (
            <Suspense fallback={loadingPreview}>
              {profile ? (
                <CompanionPreview
                  profile={profile.config}
                  locale={locale}
                  activeExpert={activeExpert}
                  t={t.companionPreview}
                />
              ) : (
                loadingPreview
              )}
            </Suspense>
          )}
        </div>
      </div>
    </section>
  );
}
