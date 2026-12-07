import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  BellOff,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Link2,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  BipolarSliders,
  CompanionCustomOverlay,
  PresenceTempo,
  SynthesizedCompanionBundle,
  UserCustomPreset,
} from '../companion/contracts';
import {
  BUILTIN_TEMPERAMENT_PRESETS,
  findBuiltinTemperament,
  isBuiltinTemperamentId,
} from '../companion/presets';
import {
  browserCompanionEnabled,
  readCompanionPreference,
  saveCompanionOverlay,
  saveCompanionPreference,
  subscribeBrowserPreference,
} from '../companion/preferences';
import {
  createDefaultCustomOverlay,
  isSafePlainPhrase,
  synthesizeCompanionBundle,
} from '../companion/synthesizer';
import { usePetSkin } from '../companion/usePetSkin';
import {
  fallbackCompanionBundle,
  lastValidCompanionBundle,
  watchCompanionBundle,
} from '../companion/watchConfig';
import { isTauriRuntime, petBridge } from '../shared/bridge';
import type { UiDictionary } from '../shared/i18n';
import {
  PET_SKINS,
  petSkinLabel,
  toUgcPetSkinId,
  type PetSkinId,
} from '../shared/petSkin';
import type { AppLocale, ExpertId } from '../shared/types';
import { CompanionPackManager } from './CompanionPackManager';

const CompanionPreview = lazy(() => import('./CompanionPreview'));

const GUOCHAO_SKINS = new Set<PetSkinId>(['qingci', 'jinli', 'shanhai']);

function snapToAnchor(val: number, anchor: number): number {
  return Math.abs(val - anchor) <= 0.04 ? anchor : Number(val.toFixed(2));
}

export function CompanionSettings({
  t,
  locale,
  activeExpert,
}: {
  t: UiDictionary;
  locale: AppLocale;
  activeExpert: ExpertId;
}) {
  const isEn = locale === 'en';
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [path, setPath] = useState('');
  const [showPath, setShowPath] = useState(false);
  const [bundleState, setBundleState] = useState<{
    bundle: SynthesizedCompanionBundle;
    error?: 'lastValid' | 'bundled';
  }>(() => ({
    bundle: synthesizeCompanionBundle({ activeSkin: 'classic' }),
  }));
  const [previewOpen, setPreviewOpen] = useState(false);
  const [tuneOpen, setTuneOpen] = useState(false);
  const [packSubviewOpen, setPackSubviewOpen] = useState(false);
  const [auditionIdx, setAuditionIdx] = useState(0);
  const [skinSuggestion, setSkinSuggestion] = useState<PetSkinId | null>(null);
  const [catchphraseErr, setCatchphraseErr] = useState<string | null>(null);
  const [customPresetName, setCustomPresetName] = useState('');
  const [skinImporting, setSkinImporting] = useState(false);
  const [skinPackFeedback, setSkinPackFeedback] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);

  const { skin, ugcSkins, chooseSkin, importSkinPack, removeSkinPack } =
    usePetSkin();
  const previewId = useId();
  const alive = useRef(false);
  const skinToastTimerRef = useRef<number | null>(null);
  const skinFileInputRef = useRef<HTMLInputElement | null>(null);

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
    const stop = watchCompanionBundle(
      (bundle) => {
        if (current) setBundleState({ bundle });
      },
      () => {
        if (!current) return;
        const prev = lastValidCompanionBundle();
        setBundleState({
          bundle: prev ?? fallbackCompanionBundle(),
          error: prev ? 'lastValid' : 'bundled',
        });
      }
    );
    return () => {
      current = alive.current = false;
      if (skinToastTimerRef.current) window.clearTimeout(skinToastTimerRef.current);
      stop();
      stopPreference();
      unlistenNative?.();
    };
  }, []);

  async function toggleCompanion(value: boolean) {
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

  const { bundle } = bundleState;
  const { overlay, config } = bundle;

  const activeCustomPreset = useMemo(
    () => overlay.customPresets.find((c) => c.id === overlay.activePresetId) ?? null,
    [overlay.customPresets, overlay.activePresetId]
  );

  const basePreset = useMemo(
    () =>
      activeCustomPreset
        ? findBuiltinTemperament(activeCustomPreset.basePresetId)
        : findBuiltinTemperament(overlay.activePresetId),
    [activeCustomPreset, overlay.activePresetId]
  );

  const effectiveSliders: BipolarSliders =
    overlay.overrides?.sliders ??
    activeCustomPreset?.sliders ??
    basePreset.defaultSliders;

  const muted1hActive =
    typeof overlay.muteUntilMs === 'number' &&
    Number.isFinite(overlay.muteUntilMs) &&
    overlay.muteUntilMs > Date.now();

  const auditionLine = useMemo(() => {
    const pool = config.dialogue;
    if (!pool.length) return '';
    return pool[auditionIdx % pool.length].text[locale];
  }, [config.dialogue, auditionIdx, locale]);

  const persistOverlay = async (next: CompanionCustomOverlay, flashBubble?: string) => {
    await saveCompanionOverlay(next);
    if (flashBubble) {
      petBridge.emit({
        type: 'COMPANION_GREET_FLASH',
        bubbleText: `✦ ${flashBubble}`,
      });
    }
  };

  const handleSelectSkinWithHint = (nextSkin: PetSkinId) => {
    chooseSkin(nextSkin);
    if (
      (GUOCHAO_SKINS.has(nextSkin) || nextSkin === 'patissier') &&
      overlay.activePresetId === 'fox_gentle'
    ) {
      setSkinSuggestion(nextSkin);
      if (skinToastTimerRef.current) window.clearTimeout(skinToastTimerRef.current);
      skinToastTimerRef.current = window.setTimeout(() => {
        setSkinSuggestion(null);
      }, 5000);
    } else {
      setSkinSuggestion(null);
    }
  };

  const handleSkinFileSelected = async (
    ev: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setSkinImporting(true);
    setSkinPackFeedback(null);
    try {
      const summary = await importSkinPack(file, locale);
      const displayName =
        locale === 'en' && summary.nameEn ? summary.nameEn : summary.nameZh;
      setSkinPackFeedback({
        kind: 'ok',
        text: isEn
          ? `Imported and applied "${displayName}" (${summary.clipCount} clips verified).`
          : `已成功导入并启用皮肤「${displayName}」（${summary.clipCount} 组动作校验通过）。`,
      });
      petBridge.emit({
        type: 'COMPANION_GREET_FLASH',
        bubbleText: isEn
          ? `✦ New outfit unlocked: ${displayName}!`
          : `✦ 换上新衣服「${displayName}」啦！`,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : isEn
            ? 'Failed to import skin pack.'
            : '皮肤包导入失败，请检查文件是否完整。';
      setSkinPackFeedback({ kind: 'err', text: message });
    } finally {
      setSkinImporting(false);
    }
  };

  const handleRemoveUgcSkin = async (
    slug: string,
    displayName: string,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    setSkinPackFeedback(null);
    try {
      await removeSkinPack(slug);
      setSkinPackFeedback({
        kind: 'ok',
        text: isEn
          ? `Removed skin pack "${displayName}".`
          : `已移除皮肤包「${displayName}」。`,
      });
    } catch (err) {
      setSkinPackFeedback({
        kind: 'err',
        text:
          err instanceof Error
            ? err.message
            : isEn
              ? 'Failed to remove skin pack.'
              : '删除皮肤包失败。',
      });
    }
  };

  const handleAcceptGuochaoPairing = () => {
    const targetPresetId =
      skinSuggestion === 'patissier' ? 'energetic_junior' : 'guochao_keeper';
    const pairedPreset = findBuiltinTemperament(targetPresetId);
    setSkinSuggestion(null);
    void persistOverlay(
      {
        ...overlay,
        activePresetId: targetPresetId,
        skinToneLinkEnabled: true,
        overrides: undefined,
      },
      pairedPreset.persona.voice.catchphrase[locale]
    );
  };

  const handleSelectPreset = (presetId: string, catchphrase: string) => {
    setCatchphraseErr(null);
    setAuditionIdx(0);
    void persistOverlay(
      {
        ...overlay,
        activePresetId: presetId,
        overrides: undefined,
      },
      catchphrase
    );
  };

  const handleSelectTempo = (tempoMode: PresenceTempo) => {
    void persistOverlay({
      ...overlay,
      tempoMode,
      muteUntilMs: null,
    });
  };

  const handleToggleMute1h = () => {
    const nextMute = muted1hActive ? null : Date.now() + 3_600_000;
    void persistOverlay({
      ...overlay,
      muteUntilMs: nextMute,
    });
  };

  const handleToggleSkinToneLink = () => {
    void persistOverlay({
      ...overlay,
      skinToneLinkEnabled: !overlay.skinToneLinkEnabled,
    });
  };

  const handleUpdateSlider = (key: keyof BipolarSliders, rawVal: number) => {
    const snapped = snapToAnchor(rawVal, basePreset.defaultSliders[key]);
    const nextSliders: BipolarSliders = {
      ...effectiveSliders,
      [key]: snapped,
    };
    void persistOverlay({
      ...overlay,
      overrides: {
        ...overlay.overrides,
        sliders: nextSliders,
      },
    });
  };

  const handleUpdateCatchphrase = (val: string) => {
    const maxLen = isEn ? 96 : 38;
    const trimmed = val.trim();
    if (!trimmed) {
      const nextOverrides = { ...overlay.overrides };
      delete nextOverrides.catchphrase;
      setCatchphraseErr(null);
      void persistOverlay({ ...overlay, overrides: nextOverrides });
      return;
    }
    if (!isSafePlainPhrase(trimmed, maxLen)) {
      setCatchphraseErr(
        isEn
          ? `Up to ${maxLen} plain characters without URLs or HTML.`
          : `最多 ${maxLen} 个字，不支持链接或代码标签`
      );
      return;
    }
    setCatchphraseErr(null);
    void persistOverlay({
      ...overlay,
      overrides: {
        ...overlay.overrides,
        catchphrase: {
          ...config.persona.voice.catchphrase,
          [locale]: trimmed,
        },
      },
    });
  };

  const handleToggleEmoticons = (checked: boolean) => {
    void persistOverlay({
      ...overlay,
      overrides: {
        ...overlay.overrides,
        emoticons: checked,
      },
    });
  };

  const handleResetTuning = () => {
    setCatchphraseErr(null);
    void persistOverlay({
      ...overlay,
      overrides: undefined,
    });
  };

  const handleSaveAsCustomPreset = () => {
    const cleanTitle =
      customPresetName.trim() ||
      (isEn
        ? `My ${basePreset.title.en}`
        : `自定 · ${basePreset.title['zh-CN']}`);
    if (!isSafePlainPhrase(cleanTitle, 24)) return;
    const newId = `custom.p_${Date.now().toString(36)}`;
    const entry: UserCustomPreset = {
      id: newId,
      basePresetId: isBuiltinTemperamentId(overlay.activePresetId)
        ? overlay.activePresetId
        : activeCustomPreset?.basePresetId ?? 'fox_gentle',
      name: { 'zh-CN': cleanTitle, en: cleanTitle },
      catchphrase: structuredClone(config.persona.voice.catchphrase),
      emoticons: config.persona.voice.emoticons,
      sliders: { ...effectiveSliders },
    };
    setCustomPresetName('');
    void persistOverlay(
      {
        ...overlay,
        activePresetId: newId,
        overrides: undefined,
        customPresets: [...overlay.customPresets, entry],
      },
      entry.catchphrase[locale]
    );
  };

  const handleDeleteCustomPreset = (id: string) => {
    const remaining = overlay.customPresets.filter((c) => c.id !== id);
    void persistOverlay({
      ...overlay,
      activePresetId:
        overlay.activePresetId === id ? 'fox_gentle' : overlay.activePresetId,
      overrides: undefined,
      customPresets: remaining,
    });
  };

  if (packSubviewOpen) {
    return (
      <CompanionPackManager
        bundle={bundle}
        locale={locale}
        t={t}
        onBack={() => setPackSubviewOpen(false)}
      />
    );
  }

  const loadingPreview = (
    <div role="status" className="sena-helper-note">
      {t.companionPreview.loading}
    </div>
  );

  const activePackCount =
    overlay.activePackIds.length +
    (overlay.skinToneLinkEnabled && GUOCHAO_SKINS.has(skin) ? 1 : 0);

  return (
    <section className="sena-settings-card">
      <div className="sena-settings-card-head">
        <div className="sena-settings-card-title">
          <Sparkles size={13} color="var(--role-accent)" />
          <span>{t.settingsPetSectionTitle}</span>
        </div>
        <div className="sena-inline-btn-group">
          {path && (
            <button
              type="button"
              className="sena-text-link"
              onClick={() => setShowPath((v) => !v)}
              title={t.companionProfile}
            >
              <FolderOpen size={11} />
              <span>{isEn ? 'Path' : '配置目录'}</span>
            </button>
          )}
          <input
            type="checkbox"
            aria-label={t.companionToggle}
            title={t.companionToggle}
            className="sena-switch-input"
            checked={enabled === true}
            disabled={enabled === null || saving}
            onChange={(e) => void toggleCompanion(e.target.checked)}
          />
        </div>
      </div>

      {showPath && path && <div className="sena-code-path-box">{path}</div>}

      {bundle.legacyRawOverride && (
        <div className="sena-fidelity-bar" role="status">
          <span className="sena-fidelity-copy">
            {isEn
              ? 'Using custom v1 companion.json override.'
              : '当前正使用手动编辑的旧版 companion.json'}
          </span>
          <button
            type="button"
            className="sena-fidelity-append-btn"
            onClick={() => void persistOverlay(createDefaultCustomOverlay())}
          >
            {isEn ? 'Switch to v2 Presets' : '启用可视化预设'}
          </button>
        </div>
      )}

      <div className="sena-skin-picker">
        <div className="sena-skin-picker-head">
          <span className="sena-sub-heading">{t.petSkinTitle}</span>
          <div className="sena-skin-head-actions">
            <input
              ref={skinFileInputRef}
              type="file"
              accept=".sena-skin,.zip,application/zip"
              style={{ display: 'none' }}
              onChange={handleSkinFileSelected}
            />
            <button
              type="button"
              className="sena-mini-pill-btn"
              disabled={skinImporting}
              onClick={() => skinFileInputRef.current?.click()}
              title={t.skinPackHint}
            >
              <FolderOpen size={10} />
              <span>
                {skinImporting ? t.skinPackImportingBtn : t.skinPackImportBtn}
              </span>
            </button>
            <button
              type="button"
              aria-pressed={overlay.skinToneLinkEnabled}
              className={`sena-mini-pill-btn${
                overlay.skinToneLinkEnabled ? ' is-active' : ''
              }`}
              onClick={handleToggleSkinToneLink}
              title={
                isEn
                  ? 'Auto-mount classical lines when using Guochao skins'
                  : '换上国风皮肤时自动挂载配套雅言微包'
              }
            >
              <Link2 size={10} />
              <span>{isEn ? 'Link Tone' : '随皮肤换语调'}</span>
            </button>
          </div>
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
              onClick={() => handleSelectSkinWithHint(option.id)}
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
          {ugcSkins.map((ugc) => {
            const ugcId = toUgcPetSkinId(ugc.slug);
            const displayName =
              locale === 'en' && ugc.nameEn ? ugc.nameEn : ugc.nameZh;
            return (
              <div
                key={ugcId}
                role="radio"
                tabIndex={0}
                aria-checked={skin === ugcId}
                className={`sena-skin-card sena-skin-card-ugc${
                  skin === ugcId ? ' is-active' : ''
                }`}
                onClick={() => handleSelectSkinWithHint(ugcId)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleSelectSkinWithHint(ugcId);
                  }
                }}
                style={{ '--skin-accent': ugc.accent } as CSSProperties}
              >
                <div className="sena-skin-card-top">
                  <span className="sena-skin-swatches" aria-hidden="true">
                    {ugc.swatches.map((color, idx) => (
                      <span key={`${ugc.slug}-${idx}`} style={{ background: color }} />
                    ))}
                  </span>
                  <button
                    type="button"
                    className="sena-skin-delete-btn"
                    title={t.skinPackDeleteBtn}
                    aria-label={`${t.skinPackDeleteBtn}: ${displayName}`}
                    onClick={(e) => void handleRemoveUgcSkin(ugc.slug, displayName, e)}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
                <span className="sena-skin-name">{displayName}</span>
                <span className="sena-skin-meta">
                  @{ugc.author} · v{ugc.version}
                </span>
              </div>
            );
          })}
        </div>
        {skinPackFeedback && (
          <div
            className={`sena-skin-pack-feedback is-${skinPackFeedback.kind}`}
            role={skinPackFeedback.kind === 'err' ? 'alert' : 'status'}
          >
            {skinPackFeedback.text}
          </div>
        )}

        {skinSuggestion && (
          <div className="sena-skin-pair-toast" role="status">
            <span>
              {skinSuggestion === 'patissier'
                ? isEn
                  ? `Switched to ${petSkinLabel(skinSuggestion, 'en')} — pair with Energetic Junior persona?`
                  : `已换上「${petSkinLabel(skinSuggestion, 'zh-CN')}」，要同步切换『元气学妹』甜系性格吗？`
                : isEn
                  ? `Switched to ${petSkinLabel(skinSuggestion, 'en')} — pair with Scroll Keeper persona?`
                  : `已换上「${petSkinLabel(skinSuggestion, 'zh-CN')}」，要同步切换『古风司辰』性格吗？`}
            </span>
            <button
              type="button"
              className="sena-mini-pill-btn is-active"
              onClick={handleAcceptGuochaoPairing}
            >
              {isEn ? 'Pair Now' : '一键同步'}
            </button>
          </div>
        )}
      </div>

      <div className="sena-persona-picker">
        <div className="sena-skin-picker-head">
          <span className="sena-sub-heading">
            {isEn ? 'Companion Persona' : '陪伴性格底色'}
          </span>
          <button
            type="button"
            className="sena-text-link"
            aria-expanded={tuneOpen}
            onClick={() => setTuneOpen((v) => !v)}
          >
            <Sliders size={11} />
            <span>
              {tuneOpen
                ? isEn
                  ? 'Hide Tuning'
                  : '收起微调'
                : isEn
                  ? 'Fine-Tune'
                  : '性格微调'}
            </span>
          </button>
        </div>

        <div
          className="sena-persona-grid"
          role="radiogroup"
          aria-label={isEn ? 'Companion Persona' : '陪伴性格底色'}
        >
          {BUILTIN_TEMPERAMENT_PRESETS.map((preset) => {
            const isActive = overlay.activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={isActive}
                className={`sena-persona-card${isActive ? ' is-active' : ''}`}
                style={{ '--persona-accent': preset.accentHex } as CSSProperties}
                onClick={() =>
                  handleSelectPreset(
                    preset.id,
                    preset.persona.voice.catchphrase[locale]
                  )
                }
              >
                <div className="sena-persona-card-top">
                  <span className="sena-persona-emoji" aria-hidden="true">
                    {preset.badgeEmoji}
                  </span>
                  <span className="sena-persona-title">
                    {preset.title[locale]}
                  </span>
                </div>
                <span className="sena-persona-sub">
                  {preset.subtitle[locale]}
                </span>
              </button>
            );
          })}

          {overlay.customPresets.map((cp) => {
            const isActive = overlay.activePresetId === cp.id;
            return (
              <div
                key={cp.id}
                className={`sena-persona-card is-custom${
                  isActive ? ' is-active' : ''
                }`}
                style={{ '--persona-accent': '#EC4899' } as CSSProperties}
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  className="sena-persona-custom-hit"
                  onClick={() =>
                    handleSelectPreset(cp.id, cp.catchphrase[locale])
                  }
                >
                  <div className="sena-persona-card-top">
                    <span className="sena-persona-emoji" aria-hidden="true">
                      ✦
                    </span>
                    <span className="sena-persona-title">
                      {cp.name[locale]}
                    </span>
                  </div>
                  <span className="sena-persona-sub">
                    {cp.catchphrase[locale]}
                  </span>
                </button>
                <button
                  type="button"
                  className="sena-persona-del-btn"
                  title={t.deleteRoleBtn}
                  onClick={() => handleDeleteCustomPreset(cp.id)}
                >
                  <Trash2 size={10} />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="sena-tempo-row">
        <div
          className="sena-segmented-tabs is-3col sena-tempo-tabs"
          role="radiogroup"
          aria-label={isEn ? 'Presence Tempo' : '陪伴打扰度'}
        >
          {(
            [
              ['silent', isEn ? 'Silent' : '静默伴读'],
              ['balanced', isEn ? 'Balanced' : '适度回应'],
              ['lively', isEn ? 'Lively' : '热闹捧场'],
            ] as Array<[PresenceTempo, string]>
          ).map(([tmKey, tmLabel]) => (
            <button
              key={tmKey}
              type="button"
              role="radio"
              aria-checked={overlay.tempoMode === tmKey && !muted1hActive}
              className={`sena-seg-tab${
                overlay.tempoMode === tmKey && !muted1hActive ? ' is-active' : ''
              }`}
              onClick={() => handleSelectTempo(tmKey)}
            >
              {tmLabel}
            </button>
          ))}
        </div>

        <button
          type="button"
          aria-pressed={muted1hActive}
          className={`sena-mini-pill-btn${muted1hActive ? ' is-active' : ''}`}
          onClick={handleToggleMute1h}
          title={
            isEn
              ? 'Mute speech bubbles for 1 hour'
              : '暂停气泡说话 1 小时（保留动作陪伴）'
          }
        >
          <BellOff size={10} />
          <span>{muted1hActive ? (isEn ? 'Muted' : '静音中') : '1h'}</span>
        </button>
      </div>

      <div className="sena-live-audition-strip">
        <div className="sena-live-audition-copy">
          <span className="sena-live-speaker-tag">
            {config.persona.name[locale]}
          </span>
          <span className="sena-live-audition-text">{auditionLine}</span>
        </div>
        <button
          type="button"
          className="sena-mini-pill-btn"
          onClick={() => setAuditionIdx((n) => n + 1)}
          title={isEn ? 'Sample another line' : '换一句台词试听'}
        >
          <RefreshCw size={10} />
          <span>{isEn ? 'Sample' : '换一句'}</span>
        </button>
      </div>

      {tuneOpen && (
        <div className="sena-tune-drawer">
          <div className="sena-field-group">
            <div className="sena-skin-picker-head">
              <label>
                {isEn ? 'Signature Catchphrase' : '专属口头禅（1.25x 偏爱加成）'}
              </label>
              <label className="sena-emo-inline-toggle">
                <input
                  type="checkbox"
                  checked={config.persona.voice.emoticons}
                  onChange={(e) => handleToggleEmoticons(e.target.checked)}
                />
                <span>{isEn ? 'Kaomoji' : '颜文字'}</span>
              </label>
            </div>
            <input
              type="text"
              defaultValue={config.persona.voice.catchphrase[locale]}
              key={`${overlay.activePresetId}_${locale}`}
              onBlur={(e) => handleUpdateCatchphrase(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleUpdateCatchphrase(e.currentTarget.value);
                }
              }}
              className="sena-text-input"
            />
            {catchphraseErr && (
              <span className="sena-inline-field-err">{catchphraseErr}</span>
            )}
          </div>

          <div className="sena-bipolar-list">
            {(
              [
                [
                  'sharpness',
                  isEn ? 'Gentle' : '温柔治愈',
                  isEn ? 'Sharp' : '犀利毒舌',
                ],
                [
                  'liveliness',
                  isEn ? 'Reserved' : '安静克制',
                  isEn ? 'Playful' : '活泼捧场',
                ],
                [
                  'verbosity',
                  isEn ? 'Concise' : '极简短句',
                  isEn ? 'Expressive' : '温润长句',
                ],
              ] as Array<[keyof BipolarSliders, string, string]>
            ).map(([sKey, leftLabel, rightLabel]) => {
              const anchorPct =
                ((basePreset.defaultSliders[sKey] + 1) / 2) * 100;
              return (
                <div key={sKey} className="sena-bipolar-row">
                  <span className="sena-bipolar-pole">{leftLabel}</span>
                  <div className="sena-bipolar-track-wrap">
                    <span
                      className="sena-bipolar-anchor-dot"
                      style={{ left: `${anchorPct}%` }}
                      title={isEn ? 'Preset baseline' : '当前性格推荐基准点'}
                    />
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={effectiveSliders[sKey]}
                      onChange={(e) =>
                        handleUpdateSlider(sKey, Number(e.target.value))
                      }
                      className="sena-volume-slider sena-bipolar-slider"
                    />
                  </div>
                  <span className="sena-bipolar-pole is-right">
                    {rightLabel}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="sena-tune-save-row">
            <button
              type="button"
              className="sena-mini-btn"
              onClick={handleResetTuning}
            >
              <RotateCcw size={10} />
              <span>{isEn ? 'Reset' : '重置微调'}</span>
            </button>
            <div className="sena-tune-preset-box">
              <input
                type="text"
                value={customPresetName}
                onChange={(e) => setCustomPresetName(e.target.value)}
                placeholder={isEn ? 'Preset name…' : '新预设名…'}
                className="sena-text-input"
              />
              <button
                type="button"
                className="sena-mini-btn is-primary"
                onClick={handleSaveAsCustomPreset}
              >
                {isEn ? 'Save Card' : '另存预设'}
              </button>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        className="sena-pack-entry-bar"
        onClick={() => setPackSubviewOpen(true)}
      >
        <div className="sena-pack-entry-copy">
          <span className="sena-pack-entry-title">
            {isEn ? 'Tone Packs & Custom Lines' : '词包挂载与我的专属金句'}
          </span>
          <span className="sena-helper-note">
            {isEn
              ? `${activePackCount} pack(s) active · ${overlay.pinnedLines.length} custom line(s)`
              : `已启用 ${activePackCount} 套词包 · 自建 ${overlay.pinnedLines.length} 句金句`}
          </span>
        </div>
        <ChevronRight size={14} color="#64748b" />
      </button>

      {error && (
        <div role="status" className="sena-conn-status is-err">
          {t.companionSettingError}
        </div>
      )}
      {bundleState.error && (
        <div role="status" className="sena-helper-note">
          {bundleState.error === 'bundled'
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
              <CompanionPreview
                profile={config}
                locale={locale}
                activeExpert={activeExpert}
                t={t.companionPreview}
              />
            </Suspense>
          )}
        </div>
      </div>
    </section>
  );
}
