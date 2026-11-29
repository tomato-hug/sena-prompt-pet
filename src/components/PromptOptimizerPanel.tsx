import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  ClipboardPaste,
  Copy,
  KeyRound,
  Pencil,
  Pin,
  Plus,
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
  DEFAULT_DEEPSEEK_MODEL,
  loadModelSettings,
  resolveActiveEndpoint,
  runRolePromptOptimization,
  saveModelSettings,
  testModelConnection,
} from '../shared/promptService';
import {
  AppLocale,
  ConnectionTestResult,
  ExpertId,
  ExpertPersona,
  ExpertSelection,
  ModelProviderMode,
  ModelSettings,
  PerchSettingsStatus,
  PointerSide,
} from '../shared/types';

export interface PromptOptimizerPanelProps {
  pointerSide?: PointerSide;
  pinned: boolean;
  focusSignal?: number;
  onHeaderDragStart?: (e: React.MouseEvent) => void;
  onResizeCornerMouseDown?: (e: React.MouseEvent) => void;
  onTogglePin: () => void;
  onClose: () => void;
  onAutoCollapseAfterCopy?: () => void;
  onThinkingStart?: (activeExpert: ExpertId) => void;
  onOptimizeDone?: (activeExpert: ExpertId) => void;
  onPromptCopied?: () => void;
}

export const PromptOptimizerPanel: React.FC<PromptOptimizerPanelProps> = ({
  pointerSide = 'right',
  pinned,
  focusSignal = 0,
  onHeaderDragStart,
  onResizeCornerMouseDown,
  onTogglePin,
  onClose,
  onAutoCollapseAfterCopy,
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
  const [llmMatchedRole, setLlmMatchedRole] = useState<{
    id: ExpertId;
    title: string;
  } | null>(null);

  const [optimizedPrompt, setOptimizedPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [settings, setSettings] = useState<ModelSettings>(() =>
    loadModelSettings()
  );
  const [showSettings, setShowSettings] = useState(false);
  const [isTestingConn, setIsTestingConn] = useState(false);
  const [connTestResult, setConnTestResult] =
    useState<ConnectionTestResult | null>(null);

  const [shortcutInput, setShortcutInput] = useState('Alt+Space');
  const [shortcutSavedTip, setShortcutSavedTip] = useState(false);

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
  const copyCollapseTimerRef = useRef<number | null>(null);

  const allRoles = useMemo(() => getAllPersonas(customRoles), [customRoles]);

  const effectiveRole: ExpertPersona = useMemo(() => {
    if (selectedRole === 'auto') {
      if (llmMatchedRole) {
        return resolvePersona(llmMatchedRole.id, customRoles);
      }
      return detectBestExpertRole(rawInput, customRoles);
    }
    return resolvePersona(selectedRole, customRoles);
  }, [selectedRole, llmMatchedRole, rawInput, customRoles]);

  useEffect(() => {
    return () => {
      if (copyCollapseTimerRef.current) {
        window.clearTimeout(copyCollapseTimerRef.current);
      }
    };
  }, []);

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
    setConnTestResult(null);
    setErrorMsg(null);
  };

  const handleSwitchProviderMode = (mode: ModelProviderMode) => {
    updateAndPersistSettings({ providerMode: mode });
  };

  const handleTestConnection = async () => {
    const ep = resolveActiveEndpoint(settings);
    if (!ep.isComplete) {
      setConnTestResult({
        ok: false,
        latencyMs: 0,
        message:
          settings.providerMode === 'custom'
            ? t.missingCustomFieldsHint
            : t.missingDeepseekKeyHint,
      });
      return;
    }
    setIsTestingConn(true);
    setConnTestResult(null);
    try {
      const res = await testModelConnection(settings, locale);
      setConnTestResult(res);
    } catch (err) {
      setConnTestResult({
        ok: false,
        latencyMs: 0,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsTestingConn(false);
    }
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

  const handleGenerate = async () => {
    const cleanInput = rawInput.trim();
    if (!cleanInput) {
      setErrorMsg(t.emptyInputHint);
      textareaRef.current?.focus();
      return;
    }

    const ep = resolveActiveEndpoint(settings);
    if (!ep.isComplete) {
      if (settings.providerMode === 'custom') {
        setErrorMsg(t.missingCustomFieldsHint);
        setShowSettings(true);
      } else {
        setErrorMsg(t.missingDeepseekKeyHint);
        apiKeyInputRef.current?.focus();
      }
      return;
    }

    setIsGenerating(true);
    setErrorMsg(null);
    setCopied(false);
    setOptimizedPrompt('');
    if (selectedRole === 'auto') {
      setLlmMatchedRole(null);
    }

    let finalExpertId: ExpertId = effectiveRole.id;
    onThinkingStart?.(finalExpertId);

    try {
      const finalPrompt = await runRolePromptOptimization({
        rawInput: cleanInput,
        isAutoRole: selectedRole === 'auto',
        role: effectiveRole,
        allRoles,
        locale,
        settings,
        onRoleMatched: (roleId, roleTitle) => {
          const resolved = resolvePersona(roleId, customRoles);
          finalExpertId = resolved.id;
          setLlmMatchedRole({
            id: resolved.id,
            title: roleTitle || getPersonaRoleTitle(resolved, locale),
          });
          onThinkingStart?.(resolved.id);
        },
        onUpdate: (partial) => {
          setOptimizedPrompt(partial);
        },
      });
      setOptimizedPrompt(finalPrompt);
      onOptimizeDone?.(finalExpertId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCopyOptimized = async (e: React.MouseEvent) => {
    const text = optimizedPrompt.trim();
    if (!text) return;

    const keepWindowOpen = pinned || e.altKey || !isTauriRuntime();
    if (copyCollapseTimerRef.current) {
      window.clearTimeout(copyCollapseTimerRef.current);
      copyCollapseTimerRef.current = null;
    }

    try {
      if (isTauriRuntime()) {
        // 直接走 Rust 原生 NSPasteboard 原子写入 + 自复制防回环标记，彻底绕过 WKWebView 剪贴板权限拒绝
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('copy_prompt_to_clipboard', { text });
      } else {
        await navigator.clipboard.writeText(text);
      }

      setCopied(true);
      setErrorMsg(null);
      onPromptCopied?.();

      if (!keepWindowOpen && onAutoCollapseAfterCopy) {
        copyCollapseTimerRef.current = window.setTimeout(() => {
          setCopied(false);
          onAutoCollapseAfterCopy();
          copyCollapseTimerRef.current = null;
        }, 160);
      } else {
        copyCollapseTimerRef.current = window.setTimeout(() => {
          setCopied(false);
          copyCollapseTimerRef.current = null;
        }, 1800);
      }
    } catch (err) {
      setCopied(false);
      setErrorMsg(
        err instanceof Error && err.message
          ? `${t.copyFailedHint} (${err.message})`
          : t.copyFailedHint
      );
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
    setLlmMatchedRole(null);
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

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, textarea, a, label')) return;
    onHeaderDragStart?.(e);
  };

  const activeEndpoint = resolveActiveEndpoint(settings);
  const activeAccent = effectiveRole.accentHex;
  const activeBorder = effectiveRole.accentBorder;
  const activeSoftBg = effectiveRole.accentSoftBg;

  const needsInlineDeepseekKey =
    settings.providerMode === 'deepseek' &&
    !settings.deepseekApiKey.trim() &&
    !showSettings;
  const needsInlineCustomPrompt =
    settings.providerMode === 'custom' &&
    !activeEndpoint.isComplete &&
    !showSettings;

  const roleBadgeText = useMemo(() => {
    if (selectedRole === 'auto') {
      if (isGenerating && !llmMatchedRole) {
        return t.autoMatchingBadge;
      }
      if (llmMatchedRole?.title) {
        return `${t.autoMatchedPrefix}${llmMatchedRole.title}`;
      }
      return `${t.autoMatchedPrefix}${getPersonaRoleTitle(effectiveRole, locale)}`;
    }
    return getPersonaRoleTitle(effectiveRole, locale);
  }, [
    selectedRole,
    isGenerating,
    llmMatchedRole,
    effectiveRole,
    locale,
    t.autoMatchingBadge,
    t.autoMatchedPrefix,
  ]);

  const activeModelDisplay =
    settings.providerMode === 'custom'
      ? settings.customModelName.trim() || t.modeCustomLabel
      : DEFAULT_DEEPSEEK_MODEL;

  return (
    <div
      className="sena-glass-panel"
      style={{
        ['--role-accent' as string]: activeAccent,
        ['--role-border' as string]: activeBorder,
        ['--role-soft-bg' as string]: activeSoftBg,
      }}
    >
      {pointerSide !== 'none' && (
        <div
          className={`sena-panel-pointer ${
            pointerSide === 'left' ? 'is-left' : 'is-right'
          }`}
        />
      )}

      {/* 1. 极简可拖拽顶部标题栏 */}
      <header
        className={`sena-header ${onHeaderDragStart ? 'is-draggable' : ''}`}
        onMouseDown={handleHeaderMouseDown}
      >
        <div className="sena-title-row">
          <Sparkles size={14} color={activeAccent} />
          <span className="sena-title">{t.panelTitle}</span>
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

      {/* 2. 设置抽屉：仅保留「默认 DeepSeek」与「自定义」两项 + 连通测试 + 跟随外部输入框 + 快捷键 */}
      {showSettings && (
        <section className="sena-drawer-card">
          <div className="sena-drawer-header">
            <span>{t.apiSettingsTitle}</span>
            <button
              type="button"
              disabled={isTestingConn}
              className="sena-text-link"
              onClick={() => void handleTestConnection()}
            >
              <Activity size={11} />
              <span>{isTestingConn ? t.testingConnBtn : t.testConnBtn}</span>
            </button>
          </div>

          <div className="sena-segmented-tabs">
            <button
              type="button"
              className={`sena-seg-tab ${
                settings.providerMode === 'deepseek' ? 'is-active' : ''
              }`}
              onClick={() => handleSwitchProviderMode('deepseek')}
            >
              {t.modeDeepseekLabel}
            </button>
            <button
              type="button"
              className={`sena-seg-tab ${
                settings.providerMode === 'custom' ? 'is-active' : ''
              }`}
              onClick={() => handleSwitchProviderMode('custom')}
            >
              {t.modeCustomLabel}
            </button>
          </div>

          {settings.providerMode === 'deepseek' ? (
            <div className="sena-field-group">
              <label>API Key ({DEFAULT_DEEPSEEK_MODEL})</label>
              <input
                type="password"
                value={settings.deepseekApiKey}
                onChange={(e) =>
                  updateAndPersistSettings({ deepseekApiKey: e.target.value })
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
                      updateAndPersistSettings({
                        customModelName: e.target.value,
                      })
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
                      updateAndPersistSettings({
                        customBaseUrl: e.target.value,
                      })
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
                    updateAndPersistSettings({ customApiKey: e.target.value })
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

          {isTauriRuntime() && (
            <>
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

      {/* 3. 专业角色选择栏（默认「智能匹配」由本应用模型在同一次请求内完成推导与提示词生成） */}
      <section className="sena-role-section">
        <div className="sena-role-meta-row">
          <span className="sena-section-label">{t.roleBarLabel}</span>
          <span className="sena-active-role-badge">
            {roleBadgeText}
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
                onClick={() => {
                  setSelectedRole(role.id);
                  setLlmMatchedRole(null);
                }}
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

      {/* 4. 首次未填密钥时展示极简输入框 */}
      {needsInlineDeepseekKey && (
        <div className="sena-inline-key-bar">
          <div className="sena-inline-key-label">
            <KeyRound size={12} color={activeAccent} />
            <span>{t.apiKeyBannerDeepseek}</span>
          </div>
          <input
            ref={apiKeyInputRef}
            type="password"
            value={settings.deepseekApiKey}
            onChange={(e) =>
              updateAndPersistSettings({ deepseekApiKey: e.target.value })
            }
            placeholder={t.apiKeyPlaceholder}
            className="sena-text-input"
          />
        </div>
      )}

      {needsInlineCustomPrompt && (
        <div
          className="sena-inline-key-bar is-clickable"
          onClick={() => setShowSettings(true)}
        >
          <div className="sena-inline-key-label">
            <KeyRound size={12} color={activeAccent} />
            <span>{t.missingCustomFieldsHint}</span>
          </div>
        </div>
      )}

      {/* 5. 输入框区 + 生成按钮 */}
      <div
        className={`sena-input-card ${
          !optimizedPrompt && !isGenerating ? 'is-expanded' : ''
        }`}
      >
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
          rows={optimizedPrompt || isGenerating ? 3 : 5}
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
                  setLlmMatchedRole(null);
                  setErrorMsg(null);
                  textareaRef.current?.focus();
                }}
              >
                <span>{t.clearBtn}</span>
              </button>
            )}
          </div>

          <span className="sena-model-tag">{activeModelDisplay}</span>
        </div>
      </div>

      {errorMsg && (
        <div className="sena-error-bar">
          <div>{errorMsg}</div>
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

      {/* 6. 优化结果区（自适应窗口缩放高度 + 原生剪贴板复制与自动收敛） */}
      {(optimizedPrompt || isGenerating) && (
        <section className="sena-output-card">
          <div className="sena-output-header">
            <span className="sena-section-label">{t.outputLabel}</span>

            <button
              type="button"
              disabled={!optimizedPrompt || isGenerating}
              onClick={(e) => void handleCopyOptimized(e)}
              title={t.copyHoldAltTip}
              className={`sena-copy-btn ${copied ? 'is-copied' : ''}`}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? t.copiedBtn : t.copyBtn}</span>
            </button>
          </div>

          <pre className="sena-output-pre">
            {optimizedPrompt ||
              (locale === 'en' ? 'Generating…' : '正在生成…')}
          </pre>
        </section>
      )}

      {/* 右下角可视化缩放手柄 */}
      {onResizeCornerMouseDown && (
        <div
          className="sena-resize-grip"
          onMouseDown={onResizeCornerMouseDown}
          title="拖拽缩放窗口"
        />
      )}
    </div>
  );
};
