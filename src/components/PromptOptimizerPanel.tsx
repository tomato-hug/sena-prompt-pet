import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  Copy,
  KeyRound,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { isTauriRuntime, petBridge } from '../shared/bridge';
import { I18N_DICT, loadAppLocale, saveAppLocale } from '../shared/i18n';
import {
  createCustomPersonaObject,
  CUSTOM_COLOR_SWATCHES,
  detectBestExpertRole,
  getAllPersonas,
  getPersonaLabel,
  getPersonaRoleTitle,
  loadCustomPersonas,
  resolvePersona,
  saveCustomPersonas,
} from '../shared/personas';
import {
  compileBuiltInRolePrompt,
  DEFAULT_MODEL_SETTINGS,
  isKeylessModelSettings,
  loadModelSettings,
  MODEL_PROVIDER_PRESETS,
  runRolePromptOptimization,
  saveModelSettings,
} from '../shared/promptService';
import {
  AppLocale,
  ExpertId,
  ExpertPersona,
  ExpertSelection,
  ModelSettings,
  PerchSettingsStatus,
} from '../shared/types';

export interface PromptOptimizerPanelProps {
  pointerSide?: 'right' | 'left';
  pinned: boolean;
  focusSignal?: number;
  onTogglePin: () => void;
  onClose: () => void;
  onThinkingStart?: (activeExpert: ExpertId) => void;
  onOptimizeDone?: (activeExpert: ExpertId) => void;
  onPromptCopied?: () => void;
}

const ERR_402_PREFIX = 'ERR_402_BALANCE::';

export const PromptOptimizerPanel: React.FC<PromptOptimizerPanelProps> = ({
  pointerSide = 'right',
  pinned,
  focusSignal = 0,
  onTogglePin,
  onClose,
  onThinkingStart,
  onOptimizeDone,
  onPromptCopied,
}) => {
  const [locale, setLocale] = useState<AppLocale>(() => loadAppLocale());
  const t = I18N_DICT[locale];

  const [rawInput, setRawInput] = useState('');
  const [selectedRole, setSelectedRole] = useState<ExpertSelection>('auto');
  const [customRoles, setCustomRoles] = useState<ExpertPersona[]>(() =>
    loadCustomPersonas()
  );

  const [optimizedPrompt, setOptimizedPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [settings, setSettings] = useState<ModelSettings>(() =>
    loadModelSettings()
  );
  const [showSettings, setShowSettings] = useState(false);

  const [shortcutInput, setShortcutInput] = useState('Alt+Space');
  const [shortcutSavedTip, setShortcutSavedTip] = useState(false);

  // 翻墙扒边伴写与辅助功能精准坐标状态
  const [perchStatus, setPerchStatus] = useState<PerchSettingsStatus>({
    autoPerchEnabled: true,
    accessibilityTrusted: false,
    currentlyPerched: false,
  });

  const [showRoleEditor, setShowRoleEditor] = useState(false);
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [roleNameDraft, setRoleNameDraft] = useState('');
  const [roleSpecDraft, setRoleSpecDraft] = useState('');
  const [roleKeywordsDraft, setRoleKeywordsDraft] = useState('');
  const [roleColorDraft, setRoleColorDraft] = useState(CUSTOM_COLOR_SWATCHES[0]);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const apiKeyInputRef = useRef<HTMLInputElement | null>(null);

  const allRoles = useMemo(() => getAllPersonas(customRoles), [customRoles]);

  const effectiveRole: ExpertPersona = useMemo(() => {
    if (selectedRole === 'auto') {
      return detectBestExpertRole(rawInput, customRoles);
    }
    return resolvePersona(selectedRole, customRoles);
  }, [selectedRole, rawInput, customRoles]);

  useEffect(() => {
    return petBridge.subscribe((msg) => {
      if (msg.type === 'LOCALE_CHANGED' && msg.locale) {
        setLocale(msg.locale);
      } else if (msg.type === 'PERSONAS_UPDATED') {
        setCustomRoles(loadCustomPersonas());
      }
    });
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    import('@tauri-apps/api/core')
      .then(async ({ invoke }) => {
        await invoke('set_app_locale', { locale }).catch(() => {});
        const res = await invoke<{ shortcut: string }>(
          'get_global_shortcut_status'
        );
        if (res?.shortcut) setShortcutInput(res.shortcut);
        const perch = await invoke<PerchSettingsStatus>('get_perch_settings');
        if (perch) setPerchStatus(perch);
      })
      .catch(() => {});
  }, [locale, showSettings]);

  useEffect(() => {
    if (focusSignal > 0 && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [focusSignal]);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !pinned && !showRoleEditor && !showSettings) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, pinned, showRoleEditor, showSettings]);

  const handleToggleLocale = () => {
    const next: AppLocale = locale === 'zh-CN' ? 'en' : 'zh-CN';
    setLocale(next);
    saveAppLocale(next);
    petBridge.emit({ type: 'LOCALE_CHANGED', locale: next });
  };

  const updateAndPersistSettings = (patch: Partial<ModelSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveModelSettings(next);
      return next;
    });
    setErrorMsg(null);
  };

  const handleToggleAutoPerch = async (enabled: boolean) => {
    setPerchStatus((prev) => ({ ...prev, autoPerchEnabled: enabled }));
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      const res = await invoke<PerchSettingsStatus>('set_auto_perch_enabled', {
        enabled,
      }).catch(() => null);
      if (res) setPerchStatus(res);
    }
  };

  const handleGrantAccessibility = async () => {
    if (!isTauriRuntime()) return;
    const { invoke } = await import('@tauri-apps/api/core');
    const res = await invoke<PerchSettingsStatus>(
      'request_accessibility_permission'
    ).catch(() => null);
    if (res) setPerchStatus(res);
  };

  const handlePasteFromClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        setRawInput(clip);
        setErrorMsg(null);
        textareaRef.current?.focus();
      }
    } catch {
      textareaRef.current?.focus();
    }
  };

  const handleInstantLocalGenerate = () => {
    const cleanInput = rawInput.trim();
    if (!cleanInput) {
      setErrorMsg(t.emptyInputHint);
      textareaRef.current?.focus();
      return;
    }
    const built = compileBuiltInRolePrompt({
      rawInput: cleanInput,
      role: effectiveRole,
      locale,
    });
    setOptimizedPrompt(built);
    setErrorMsg(null);
    setCopied(false);
    onOptimizeDone?.(effectiveRole.id);
  };

  const handleGenerate = async () => {
    const cleanInput = rawInput.trim();
    if (!cleanInput) {
      setErrorMsg(t.emptyInputHint);
      textareaRef.current?.focus();
      return;
    }

    const keyless = isKeylessModelSettings(settings);
    if (!keyless && !settings.apiKey.trim()) {
      setErrorMsg(t.missingApiKeyHint);
      apiKeyInputRef.current?.focus();
      return;
    }

    setIsGenerating(true);
    setErrorMsg(null);
    setCopied(false);
    setOptimizedPrompt('');
    onThinkingStart?.(effectiveRole.id);

    try {
      const finalPrompt = await runRolePromptOptimization({
        rawInput: cleanInput,
        role: effectiveRole,
        locale,
        settings,
        onUpdate: (partial) => {
          setOptimizedPrompt(partial);
        },
      });
      setOptimizedPrompt(finalPrompt);
      onOptimizeDone?.(effectiveRole.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCopyOptimized = async () => {
    if (!optimizedPrompt.trim()) return;
    try {
      if (isTauriRuntime()) {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('mark_self_clipboard_copy').catch(() => {});
      }
      await navigator.clipboard.writeText(optimizedPrompt);
      setCopied(true);
      onPromptCopied?.();
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // ignore clipboard error
    }
  };

  const openNewCustomRoleModal = () => {
    setEditingRoleId(null);
    setRoleNameDraft('');
    setRoleSpecDraft('');
    setRoleKeywordsDraft('');
    setRoleColorDraft(CUSTOM_COLOR_SWATCHES[0]);
    setShowRoleEditor(true);
  };

  const openEditCustomRoleModal = (role: ExpertPersona) => {
    setEditingRoleId(role.id);
    setRoleNameDraft(role.roleTitleZh);
    setRoleSpecDraft(role.customRules || role.roleSystemSpecZh);
    setRoleKeywordsDraft(role.keywords.join(', '));
    setRoleColorDraft(role.accentHex);
    setShowRoleEditor(true);
  };

  const handleSaveCustomRole = () => {
    if (!roleNameDraft.trim()) return;
    const built = createCustomPersonaObject({
      id: editingRoleId || undefined,
      name: roleNameDraft,
      accentHex: roleColorDraft,
      customRules: roleSpecDraft,
      keywordsRaw: roleKeywordsDraft,
    });
    const nextList = editingRoleId
      ? customRoles.map((r) => (r.id === editingRoleId ? built : r))
      : [...customRoles, built];
    setCustomRoles(nextList);
    saveCustomPersonas(nextList);
    setSelectedRole(built.id);
    setShowRoleEditor(false);
    petBridge.emit({ type: 'PERSONAS_UPDATED' });
  };

  const handleDeleteCustomRole = () => {
    if (!editingRoleId) return;
    const nextList = customRoles.filter((r) => r.id !== editingRoleId);
    setCustomRoles(nextList);
    saveCustomPersonas(nextList);
    if (selectedRole === editingRoleId) {
      setSelectedRole('auto');
    }
    setShowRoleEditor(false);
    petBridge.emit({ type: 'PERSONAS_UPDATED' });
  };

  const handleApplyShortcut = async () => {
    if (!isTauriRuntime() || !shortcutInput.trim()) return;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('update_global_shortcut', {
        shortcut: shortcutInput.trim(),
      });
      setShortcutSavedTip(true);
      window.setTimeout(() => setShortcutSavedTip(false), 1800);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const activeAccent = effectiveRole.accentHex;
  const activeBorder = effectiveRole.accentBorder;
  const activeSoftBg = effectiveRole.accentSoftBg;
  const isKeyless = isKeylessModelSettings(settings);
  const needsApiKeyInline = !isKeyless && !settings.apiKey.trim();
  const is402Error = Boolean(errorMsg && errorMsg.startsWith(ERR_402_PREFIX));
  const displayErrorText = is402Error
    ? errorMsg!.slice(ERR_402_PREFIX.length)
    : errorMsg;

  return (
    <div
      className="sena-glass-panel"
      style={{
        ['--role-accent' as string]: activeAccent,
        ['--role-border' as string]: activeBorder,
        ['--role-soft-bg' as string]: activeSoftBg,
      }}
    >
      <div
        className={`sena-panel-pointer ${
          pointerSide === 'left' ? 'is-left' : 'is-right'
        }`}
      />

      {/* 1. 极简顶部标题栏 */}
      <header className="sena-header">
        <div className="sena-title-wrap">
          <div className="sena-title-row">
            <Sparkles size={14} color={activeAccent} />
            <span className="sena-title">{t.panelTitle}</span>
          </div>
          <span className="sena-subtitle">{t.panelSubtitle}</span>
        </div>

        <div className="sena-header-actions">
          <button
            type="button"
            className="sena-lang-btn"
            onClick={handleToggleLocale}
            title="切换语言 / Switch Language"
          >
            {t.langToggleLabel}
          </button>
          <button
            type="button"
            className={`sena-icon-btn ${showSettings ? 'is-active' : ''}`}
            onClick={() => setShowSettings((s) => !s)}
            title={t.settingsTip}
          >
            <Settings size={14} />
          </button>
          <button
            type="button"
            className={`sena-icon-btn ${pinned ? 'is-active' : ''}`}
            onClick={onTogglePin}
            title={pinned ? t.unpinTip : t.pinTip}
          >
            <Pin size={14} />
          </button>
          <button
            type="button"
            className="sena-icon-btn"
            onClick={onClose}
            title={t.closeTip}
          >
            <X size={15} />
          </button>
        </div>
      </header>

      {/* 2. 可折叠设置抽屉：模型预设切换 + 输入框翻墙伴写设置 + 快捷键 */}
      {showSettings && (
        <section className="sena-drawer-card">
          <div className="sena-drawer-header">
            <span>{t.apiSettingsTitle}</span>
            <button
              type="button"
              className="sena-text-link"
              onClick={() =>
                updateAndPersistSettings({
                  apiBaseUrl: DEFAULT_MODEL_SETTINGS.apiBaseUrl,
                  modelName: DEFAULT_MODEL_SETTINGS.modelName,
                })
              }
            >
              <RotateCcw size={11} />
              <span>{t.resetDefaultModelBtn}</span>
            </button>
          </div>

          {/* 一键模型预设胶囊：DeepSeek / 智谱免费 GLM-4-Flash / 内置免 Key 专家引擎 */}
          <div className="sena-field-group">
            <label>{t.providerPresetLabel}</label>
            <div className="sena-preset-pills">
              {MODEL_PROVIDER_PRESETS.map((preset) => {
                const active =
                  settings.modelName === preset.modelName &&
                  settings.apiBaseUrl === preset.apiBaseUrl;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`sena-preset-pill ${active ? 'is-selected' : ''}`}
                    onClick={() =>
                      updateAndPersistSettings({
                        apiBaseUrl: preset.apiBaseUrl,
                        modelName: preset.modelName,
                      })
                    }
                    title={locale === 'en' ? preset.hintEn : preset.hintZh}
                  >
                    {locale === 'en' ? preset.labelEn : preset.labelZh}
                  </button>
                );
              })}
            </div>
          </div>

          {!isKeyless && (
            <div className="sena-field-group">
              <label>API Key</label>
              <input
                type="password"
                value={settings.apiKey}
                onChange={(e) =>
                  updateAndPersistSettings({ apiKey: e.target.value })
                }
                placeholder={t.apiKeyPlaceholder}
                className="sena-text-input"
              />
            </div>
          )}

          <div className="sena-grid-2">
            <div className="sena-field-group">
              <label>{t.modelNameLabel}</label>
              <input
                type="text"
                value={settings.modelName}
                onChange={(e) =>
                  updateAndPersistSettings({ modelName: e.target.value })
                }
                placeholder={t.modelNamePlaceholder}
                className="sena-text-input"
              />
            </div>
            <div className="sena-field-group">
              <label>{t.apiBaseUrlLabel}</label>
              <input
                type="text"
                value={settings.apiBaseUrl}
                onChange={(e) =>
                  updateAndPersistSettings({ apiBaseUrl: e.target.value })
                }
                placeholder={t.apiBaseUrlPlaceholder}
                className="sena-text-input"
              />
            </div>
          </div>

          <p className="sena-helper-note">{t.customModelHint}</p>

          {isTauriRuntime() && (
            <>
              {/* 输入框翻墙扒边伴写开关与辅助功能精准识别授权 */}
              <div className="sena-perch-box">
                <div className="sena-perch-row">
                  <label className="sena-checkbox-label">
                    <input
                      type="checkbox"
                      checked={perchStatus.autoPerchEnabled}
                      onChange={(e) =>
                        void handleToggleAutoPerch(e.target.checked)
                      }
                    />
                    <span>{t.perchToggleLabel}</span>
                  </label>

                  {perchStatus.accessibilityTrusted ? (
                    <span className="sena-ax-ok-badge">
                      {t.perchAxGrantedBadge}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="sena-mini-btn"
                      onClick={() => void handleGrantAccessibility()}
                    >
                      {t.perchAxGrantBtn}
                    </button>
                  )}
                </div>
                <p className="sena-helper-note">{t.perchHelperHint}</p>
              </div>

              <div className="sena-shortcut-row">
                <label>{t.shortcutLabel}</label>
                <div className="sena-shortcut-controls">
                  <input
                    type="text"
                    value={shortcutInput}
                    onChange={(e) => setShortcutInput(e.target.value)}
                    className="sena-text-input"
                  />
                  <button
                    type="button"
                    className="sena-mini-btn"
                    onClick={() => void handleApplyShortcut()}
                  >
                    {shortcutSavedTip ? t.shortcutApplied : t.shortcutApplyBtn}
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* 3. 核心：专业角色设定选择栏 */}
      <section className="sena-role-section">
        <div className="sena-role-meta-row">
          <span className="sena-section-label">{t.roleBarLabel}</span>
          <span className="sena-active-role-badge">
            {selectedRole === 'auto' ? t.autoMatchedPrefix : ''}
            {getPersonaRoleTitle(effectiveRole, locale)}
            {effectiveRole.isCustom && selectedRole === effectiveRole.id && (
              <button
                type="button"
                className="sena-inline-edit-btn"
                onClick={() => openEditCustomRoleModal(effectiveRole)}
                title={t.customRoleModalTitleEdit}
              >
                <Pencil size={10} />
              </button>
            )}
          </span>
        </div>

        <div className="sena-role-pills">
          <button
            type="button"
            className={`sena-role-pill ${
              selectedRole === 'auto' ? 'is-selected' : ''
            }`}
            onClick={() => setSelectedRole('auto')}
          >
            {t.autoRoleLabel}
          </button>

          {allRoles.map((role) => {
            const isSel = selectedRole === role.id;
            return (
              <button
                key={role.id}
                type="button"
                className={`sena-role-pill ${isSel ? 'is-selected' : ''}`}
                onClick={() => setSelectedRole(role.id)}
              >
                <span
                  className="sena-role-dot"
                  style={{ background: role.accentHex }}
                />
                <span>{getPersonaLabel(role, locale)}</span>
              </button>
            );
          })}

          <button
            type="button"
            className="sena-role-pill is-add"
            onClick={openNewCustomRoleModal}
          >
            <Plus size={11} />
            <span>{t.addCustomRoleBtn.replace(/^\+\s*/, '')}</span>
          </button>
        </div>
      </section>

      {showRoleEditor && (
        <section className="sena-drawer-card">
          <div className="sena-drawer-header">
            <span>
              {editingRoleId
                ? t.customRoleModalTitleEdit
                : t.customRoleModalTitleNew}
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              {editingRoleId && (
                <button
                  type="button"
                  className="sena-text-link is-danger"
                  onClick={handleDeleteCustomRole}
                >
                  <Trash2 size={11} />
                  <span>{t.deleteRoleBtn}</span>
                </button>
              )}
              <button
                type="button"
                className="sena-text-link"
                onClick={() => setShowRoleEditor(false)}
              >
                {t.cancelBtn}
              </button>
            </div>
          </div>

          <div className="sena-field-group">
            <label>{t.customRoleNameLabel}</label>
            <input
              type="text"
              value={roleNameDraft}
              onChange={(e) => setRoleNameDraft(e.target.value)}
              placeholder={t.customRoleNamePlaceholder}
              className="sena-text-input"
            />
          </div>

          <div className="sena-field-group">
            <label>{t.customRoleSpecLabel}</label>
            <textarea
              rows={2}
              value={roleSpecDraft}
              onChange={(e) => setRoleSpecDraft(e.target.value)}
              placeholder={t.customRoleSpecPlaceholder}
              className="sena-text-input sena-mini-textarea"
            />
          </div>

          <div className="sena-grid-2" style={{ alignItems: 'end' }}>
            <div className="sena-field-group">
              <label>{t.customRoleKeywordsLabel}</label>
              <input
                type="text"
                value={roleKeywordsDraft}
                onChange={(e) => setRoleKeywordsDraft(e.target.value)}
                placeholder={t.customRoleKeywordsPlaceholder}
                className="sena-text-input"
              />
            </div>

            <div className="sena-color-row">
              {CUSTOM_COLOR_SWATCHES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setRoleColorDraft(hex)}
                  className={`sena-swatch ${
                    roleColorDraft === hex ? 'is-picked' : ''
                  }`}
                  style={{ background: hex }}
                />
              ))}
              <button
                type="button"
                className="sena-mini-btn is-primary"
                onClick={handleSaveCustomRole}
              >
                {t.saveRoleBtn}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* 4. 首次未填密钥时展示快捷粘贴条 */}
      {needsApiKeyInline && !showSettings && (
        <div className="sena-inline-key-bar">
          <div className="sena-inline-key-label">
            <KeyRound size={12} color={activeAccent} />
            <span>{t.apiKeyBannerTitle}</span>
          </div>
          <input
            ref={apiKeyInputRef}
            type="password"
            value={settings.apiKey}
            onChange={(e) =>
              updateAndPersistSettings({ apiKey: e.target.value })
            }
            placeholder={t.apiKeyPlaceholder}
            className="sena-text-input"
          />
        </div>
      )}

      {/* 5. 极简输入区 + 一键生成 */}
      <div className="sena-input-card">
        <textarea
          ref={textareaRef}
          value={rawInput}
          onChange={(e) => {
            setRawInput(e.target.value);
            if (errorMsg) setErrorMsg(null);
          }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleGenerate();
            }
          }}
          placeholder={t.inputPlaceholder}
          rows={optimizedPrompt ? 3 : 4}
          className="sena-main-textarea"
        />

        <div className="sena-input-toolbar">
          <div className="sena-input-quick-btns">
            <button
              type="button"
              className="sena-ghost-btn"
              onClick={() => void handlePasteFromClipboard()}
            >
              <ClipboardPaste size={12} />
              <span>{t.pasteBtn}</span>
            </button>
            {rawInput && (
              <button
                type="button"
                className="sena-ghost-btn"
                onClick={() => {
                  setRawInput('');
                  setOptimizedPrompt('');
                  setErrorMsg(null);
                  textareaRef.current?.focus();
                }}
              >
                <span>{t.clearBtn}</span>
              </button>
            )}
          </div>

          <span className="sena-model-tag">
            {settings.modelName || 'deepseek-flash'}
          </span>
        </div>
      </div>

      {/* 错误提示（针对 402 余额不足提供一键本地专家生成与免费接口切换快捷救援按钮！） */}
      {displayErrorText && (
        <div className={`sena-error-bar ${is402Error ? 'is-402-guide' : ''}`}>
          <div>{displayErrorText}</div>
          {is402Error && (
            <div className="sena-error-actions">
              <button
                type="button"
                className="sena-rescue-btn is-primary"
                onClick={handleInstantLocalGenerate}
              >
                {t.balance402UseLocalBtn}
              </button>
              <button
                type="button"
                className="sena-rescue-btn"
                onClick={() => setShowSettings(true)}
              >
                {t.balance402SwitchApiBtn}
              </button>
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        disabled={isGenerating}
        onClick={() => void handleGenerate()}
        className="sena-generate-btn"
      >
        {isGenerating ? t.generatingBtn : t.generateBtn}
      </button>

      {/* 6. 优化结果区 + 一键复制发送给 AI */}
      {(optimizedPrompt || isGenerating) && (
        <section className="sena-output-card">
          <div className="sena-output-header">
            <div className="sena-output-title-group">
              <span className="sena-section-label">{t.outputLabel}</span>
              <span className="sena-ai-ready-pill">{t.outputTargetBadge}</span>
            </div>

            <button
              type="button"
              disabled={!optimizedPrompt || isGenerating}
              onClick={() => void handleCopyOptimized()}
              className={`sena-copy-btn ${copied ? 'is-copied' : ''}`}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? t.copiedBtn : t.copyBtn}</span>
            </button>
          </div>

          <pre className="sena-output-pre">
            {optimizedPrompt || (locale === 'en' ? 'Generating…' : '正在生成…')}
          </pre>
        </section>
      )}
    </div>
  );
};
