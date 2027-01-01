import { CollapsibleHintBody, CollapsibleHintTrigger } from './CollapsibleHint';
import { CompanionSettings } from './CompanionSettings';
import { HelpCheatSheetDrawer } from './HelpCheatSheetDrawer';
import { OnboardingWizard, detectIsMac, formatShortcutForDisplay } from './OnboardingWizard';
import type { OnboardingEntry } from './OnboardingWizard';
import { UpdateBanner } from './UpdateBanner';
import { PromptReviewDialog, type PromptReview } from './PromptReviewDialog';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ClipboardPaste,
  Copy,
  Cpu,
  HelpCircle,
  KeyRound,
  Music,
  Pencil,
  Pin,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Shuffle,
  Sliders,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { isTauriRuntime, petBridge } from '../shared/bridge';
import {
  resolveOnboardingExitStatus,
  type HelpManualTabId,
} from '../shared/helpCatalog';
import { I18N_DICT, loadAppLocale, saveAppLocale } from '../shared/i18n';
import {
  acknowledgeLowRelayQuotaNudge,
  acknowledgeWhatsNewVersion,
  DEEP_MODE_TIP_AUTO_DISMISS_MS,
  evaluateLowRelayQuotaNudge,
  evaluateWhatsNewUpgradeState,
  PROGRESSIVE_BUBBLE_MIN_IDLE_MS,
  resolveActivePanelContextualGuide,
  resolveFirstDeepSwitchTrigger,
  sanitizeProgressiveGuidesState,
} from '../shared/progressiveGuides';
import {
  applyDraftToChannelSettings,
  attemptQuickSwitchChannel,
  createModelDraftFromSettings,
  deriveModelChannelViewState,
  INITIAL_INSPECTING_CHANNEL_MODE,
  inspectChannelCard,
  isRelayQuotaExhausted,
  resolveVerifyAndCommitChannel,
  revertChannelDraft,
  toggleInspectChannelCard,
  updateModelDraftFields,
  type ModelDraftFields,
} from '../shared/modelChannelState';
import {
  BUILTIN_EXPERT_PERSONAS,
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
import { appendMissingHardConstraints, auditConstraintChanges, detectExemptionReason } from '../shared/promptPreprocess';
import { isGenerativeMediaRole } from '../shared/thinkingDepth';
import {
  computeSessionFrozenSlotIds,
  loadRoleShelfState,
  recordExplicitRoleUsage,
  resetRoleShelfToDefaults,
  resolveVisibleRoleRow,
  sanitizeRoleShelfState,
  saveRoleShelfState,
  toggleRolePin,
  type RoleShelfState,
} from '../shared/roleShelf';
import {
  applyRelayExhaustionToQuotaSnapshot,
  classifyRelayExhaustionError,
  DEFAULT_DEEPSEEK_MODEL,
  formatGentleRelayNudgeBubble,
  loadModelSettings,
  loadRelayQuotaSnapshot,
  loadThinkingDepthMap,
  recordLocalRelaySuccessQuota,
  type RelayExhaustionKind,
  resolveActiveEndpoint,
  resolveThinkingDepthMode,
  runRolePromptOptimization,
  saveModelSettings,
  saveRelayQuotaSnapshot,
  saveThinkingDepthMap,
  testModelConnection,
  thinkingBucketKeyForRole,
} from '../shared/promptService';
import {
  generateIdempotencyKey,
  syncClockFromNativeAnchorStatus,
} from '../shared/relayClockAndIdempotency';
import {
  buildOfficialRelayGovernanceDisclosure,
  buildRelayExhaustionCallout,
  type ByokFallbackMode,
  resolvePreferredByokTarget,
  resolveRelayExhaustionKind,
} from '../shared/relayExhaustionUx';
import {
  filterRepertoirePieces,
  findRepertoirePiece,
  formatActivePieceLabel,
  REPERTOIRE_PIECES,
} from '../shared/repertoireCatalog';
import {
  AppLocale,
  AppUpdateCheckResult,
  AppUpdateInfo,
  AppUpdateInstallResult,
  AppUpdateProgressPayload,
  AudioSettings,
  ConnectionTestResult,
  DeviceAnchorStatus,
  ExpertId,
  ExpertPersona,
  ExpertSelection,
  LoadedUserPreferences,
  MagicOptimizeSettings,
  OnboardingMilestone,
  MagicThinkingSetting,
  ModelProviderMode,
  ModelSettings,
  PerchSelfCheckReport,
  PerchSettingsStatus,
  PianoPieceId,
  PointerSide,
  ProgressiveGuidesState,
  RelayQuotaSnapshot,
  ReleaseChannel,
  RepertoireCategory,
  StarPromptAction,
  StoredUserPreferences,
  ThinkingDepthMode,
  TriageMode,
  TriageResolutionMeta,
  TypingToneMode,
} from '../shared/types';
import {
  checkAppUpdate,
  dismissOptionalUpdateVersion,
  downloadAndInstallAppUpdate,
  getAppUpdateConfig,
  getBundledAppVersion,
  isOptionalUpdateDismissed,
  openUpdateFallbackUrl,
  setAppReleaseChannel,
} from '../shared/updaterClient';
import { webStreamAudio } from '../shared/streamAudio';
import {
  buildAgentHookSnippet,
  buildOnboardingChecklist,
  canTriggerStarPrompt,
  computeOpenSessionReset,
  DEFAULT_STAR_PROMPT_STATE,
  dispatchNativeStarPromptAction,
  fetchStarPromptRuntimeStatus,
  hasReadyModelChannel,
  hydrateOrMigrateNativePreferences,
  loadLocalUserPrefsMirror,
  markNativeOnboardingMilestone,
  markNativeStarPromptShown,
  persistNativePreferences,
  recordNativeStarOptimizeSuccess,
  sanitizeOnboardingState,
  sanitizeStarPromptState,
  shouldAutoOpenOnboarding,
  shouldRenderStarPromptSurface,
  triggerInteractionSfx,
  triggerTypingModePreview,
  updateNativeOnboardingStatus,
} from '../shared/userPreferences';

type SettingsTabId = 'all' | 'sound' | 'model' | 'pet' | 'system';

export interface PromptOptimizerPanelProps {
  panelRef?: React.Ref<HTMLDivElement>;
  pointerSide?: PointerSide;
  pinned: boolean;
  focusSignal?: number;
  onHeaderDragStart?: (e: React.MouseEvent) => void;
  onResizeCornerPointerDown?: (e: React.PointerEvent<HTMLElement>) => void;
  onTogglePin: () => void;
  onClose: () => void;
  onAutoCollapseAfterCopy?: () => void;
  onThinkingStart?: (activeExpert: ExpertId) => void;
  onOptimizeDone?: (activeExpert: ExpertId) => void;
  onPromptCopied?: () => void;
}

export const PromptOptimizerPanel: React.FC<PromptOptimizerPanelProps> = ({
  panelRef,
  pointerSide = 'right',
  pinned,
  focusSignal = 0,
  onHeaderDragStart,
  onResizeCornerPointerDown,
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
  const [roleShelf, setRoleShelf] = useState<RoleShelfState>(() =>
    loadRoleShelfState()
  );
  const [showRoleMorePopover, setShowRoleMorePopover] = useState(false);
  const [panelWidthPx, setPanelWidthPx] = useState<number>(396);
  const roleSectionRef = useRef<HTMLElement | null>(null);
  const [llmMatchedRole, setLlmMatchedRole] = useState<{
    id: ExpertId;
    title: string;
  } | null>(null);

  const [thinkingMap, setThinkingMap] = useState<
    Record<string, ThinkingDepthMode>
  >(() => loadThinkingDepthMap());
  const [manualThinkingOverride, setManualThinkingOverride] =
    useState<ThinkingDepthMode | null>(null);

  const [userPrefs, setUserPrefs] = useState<StoredUserPreferences>(() =>
    loadLocalUserPrefsMirror()
  );
  const [restorableDraft, setRestorableDraft] = useState<string | null>(null);

  const [optimizedPrompt, setOptimizedPrompt] = useState('');
  const [triageMeta, setTriageMeta] = useState<TriageResolutionMeta | null>(
    null
  );
  const [missingHardTokens, setMissingHardTokens] = useState<string[]>([]);
  const [flagged, setFlagged] = useState<{ original: string; changes: string[] } | null>(null);
  const [review, setReview] = useState<PromptReview | null>(null);
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    const listening = import('@tauri-apps/api/webviewWindow').then(({ getCurrentWebviewWindow }) =>
      getCurrentWebviewWindow().listen<PromptReview>('sena://prompt-review', ({ payload }) => {
        if (active) setReview(payload);
      })
    );
    return () => {
      active = false;
      void listening.then(unlisten => unlisten());
    };
  }, []);
  const [isGenerating, setIsGenerating] = useState(false);
  // ⌘/Ctrl+Enter 不受按钮 disabled 约束；流式结果走全局事件且不带请求编号，
  // 并发两次会把两路输出交错拼进同一结果，因此用 ref 同步拦截重入。
  const generatingRef = useRef(false);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [settings, setSettings] = useState<ModelSettings>(() =>
    loadModelSettings()
  );
  const [modelDraft, setModelDraft] = useState<ModelDraftFields>(() =>
    createModelDraftFromSettings(loadModelSettings())
  );
  const [inspectingProviderMode, setInspectingProviderMode] =
    useState<ModelProviderMode | null>(INITIAL_INSPECTING_CHANNEL_MODE);
  const [openHints, setOpenHints] = useState<Record<string, boolean>>({});
  const toggleHint = useCallback((hintId: string) => {
    setOpenHints((prev) => ({ ...prev, [hintId]: !prev[hintId] }));
  }, []);
  const [isCheckingPerch, setIsCheckingPerch] = useState(false);
  const [perchDiagReport, setPerchDiagReport] =
    useState<PerchSelfCheckReport | null>(null);
  const [verifyingProviderMode, setVerifyingProviderMode] =
    useState<ModelProviderMode | null>(null);
  const [cardTestResultByMode, setCardTestResultByMode] = useState<
    Partial<Record<ModelProviderMode, ConnectionTestResult | null>>
  >({});
  const [cardRollbackLockByMode, setCardRollbackLockByMode] = useState<
    Partial<Record<ModelProviderMode, boolean>>
  >({});
  const [lastErrorByMode, setLastErrorByMode] = useState<
    Partial<Record<ModelProviderMode, string | null>>
  >({});
  const [showModelQuickPopover, setShowModelQuickPopover] = useState(false);
  const modelQuickTriggerRef = useRef<HTMLButtonElement | null>(null);
  const modelQuickPopoverRef = useRef<HTMLDivElement | null>(null);
  const [modelSwitchToast, setModelSwitchToast] = useState<string | null>(null);
  const modelSwitchToastTimerRef = useRef<number | null>(null);

  const [relayQuota, setRelayQuota] = useState<RelayQuotaSnapshot>(() =>
    loadRelayQuotaSnapshot()
  );
  const [showSettings, setShowSettings] = useState(false);
  const [showHelpManual, setShowHelpManual] = useState(false);
  const [helpManualInitialTab, setHelpManualInitialTab] =
    useState<HelpManualTabId>('core');
  const [progressiveGuides, setProgressiveGuides] =
    useState<ProgressiveGuidesState>(() =>
      sanitizeProgressiveGuidesState(
        loadLocalUserPrefsMirror().clientProfile?.progressiveGuides
      )
    );
  const [prefsHydrated, setPrefsHydrated] = useState(false);
  const [showDeepModeFirstTip, setShowDeepModeFirstTip] = useState(false);
  const deepModeTipTimerRef = useRef<number | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [onboardingEntry, setOnboardingEntry] = useState<OnboardingEntry>('full');
  const [onboardingExhaustionKind, setOnboardingExhaustionKind] =
    useState<RelayExhaustionKind>(null);
  const [deviceAnchorStatus, setDeviceAnchorStatus] =
    useState<DeviceAnchorStatus | null>(null);
  const isMac = useMemo(() => detectIsMac(), []);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('all');
  const [appVersion, setAppVersion] = useState<string>(() =>
    getBundledAppVersion()
  );
  const [pendingUpdate, setPendingUpdate] = useState<AppUpdateInfo | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateStatusTip, setUpdateStatusTip] = useState<string | null>(null);
  const [mirrorInput, setMirrorInput] = useState(() => loadLocalUserPrefsMirror().customUpdateEndpoint ?? '');
  const [mirrorSavedTip, setMirrorSavedTip] = useState(false);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] =
    useState<AppUpdateProgressPayload | null>(null);
  const [updateInstallResult, setUpdateInstallResult] =
    useState<AppUpdateInstallResult | null>(null);
  const [songQuery, setSongQuery] = useState('');
  const [songCategory, setSongCategory] = useState<RepertoireCategory>('all');
  const [lastManualPiece, setLastManualPiece] =
    useState<Exclude<PianoPieceId, 'auto_cycle'>>('fur_elise');

  const [isTestingConn, setIsTestingConn] = useState(false);
  const [connTestResult, setConnTestResult] =
    useState<ConnectionTestResult | null>(null);

  const [shortcutInput, setShortcutInput] = useState('Alt+Space');
  const [shortcutSavedTip, setShortcutSavedTip] = useState(false);
  const [magicShortcutInput, setMagicShortcutInput] = useState('Alt+E');
  const [magicShortcutSavedTip, setMagicShortcutSavedTip] = useState(false);
  const [hookCopiedTip, setHookCopiedTip] = useState(false);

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
  const deepseekCardInputRef = useRef<HTMLInputElement | null>(null);
  const customCardInputRef = useRef<HTMLInputElement | null>(null);
  const songSearchInputRef = useRef<HTMLInputElement | null>(null);
  const copyCollapseTimerRef = useRef<number | null>(null);
  const isComposingRef = useRef<boolean>(false);
  const sessionStateRef = useRef({
    autoClearOnOpen: userPrefs.autoClearOnOpen,
    isGenerating: false,
    rawInput: '',
    copied: false,
  });
  sessionStateRef.current = {
    autoClearOnOpen: userPrefs.autoClearOnOpen,
    isGenerating,
    rawInput,
    copied,
  };

  const latestMirrorRef = useRef({
    locale,
    settings,
    customRoles,
    thinkingMap,
    roleShelf,
    progressiveGuides,
    appVersion,
    userPrefs,
  });
  latestMirrorRef.current = {
    locale,
    settings,
    customRoles,
    thinkingMap,
    roleShelf,
    progressiveGuides,
    appVersion,
    userPrefs,
  };

  const flashModelSwitchToast = useCallback((message: string) => {
    if (modelSwitchToastTimerRef.current) {
      window.clearTimeout(modelSwitchToastTimerRef.current);
    }
    setModelSwitchToast(message);
    modelSwitchToastTimerRef.current = window.setTimeout(() => {
      setModelSwitchToast(null);
      modelSwitchToastTimerRef.current = null;
    }, 1800);
  }, []);

  // 引导里程碑只写本机偏好文件；失败时留日志，不影响当前操作。
  const recordOnboardingMilestone = useCallback((milestone: OnboardingMilestone) => {
    void markNativeOnboardingMilestone(milestone, latestMirrorRef.current.userPrefs)
      .then((next) => {
        setUserPrefs((prev) => ({ ...prev, onboarding: next }));
      })
      .catch((err) => {
        console.warn('[onboarding] failed to save milestone:', milestone, err);
      });
  }, []);

  const [petBubbleAvailable, setPetBubbleAvailable] = useState<boolean>(() =>
    isTauriRuntime()
  );
  const [starSessionActive, setStarSessionActive] = useState<boolean>(false);
  const [starIdleClock, setStarIdleClock] = useState<number>(() => Date.now());
  const lastLocalInputAtRef = useRef<number>(Date.now());
  const starBannerShownReportedRef = useRef<boolean>(false);

  const syncAllToDisk = useCallback(
    (overrides?: {
      locale?: AppLocale;
      settings?: ModelSettings;
      customRoles?: ExpertPersona[];
      thinkingMap?: Record<string, ThinkingDepthMode>;
      roleShelf?: RoleShelfState;
      progressiveGuides?: ProgressiveGuidesState;
      autoClearOnOpen?: boolean;
      agentBridgeEnabled?: boolean;
      audio?: AudioSettings;
      magicOptimize?: MagicOptimizeSettings;
      customUpdateEndpoint?: string;
    }) => {
      const cur = latestMirrorRef.current;
      const resolvedMagic =
        overrides?.magicOptimize ?? cur.userPrefs.magicOptimize;
      const nextPrefs: StoredUserPreferences = {
        schemaVersion: cur.userPrefs.schemaVersion ?? 2,
        autoClearOnOpen:
          overrides?.autoClearOnOpen ?? cur.userPrefs.autoClearOnOpen,
        agentBridgeEnabled:
          overrides?.agentBridgeEnabled ?? cur.userPrefs.agentBridgeEnabled,
        autoPerchEnabled: cur.userPrefs.autoPerchEnabled ?? true,
        audio: overrides?.audio ?? cur.userPrefs.audio,
        magicOptimize: resolvedMagic,
        onboarding: cur.userPrefs.onboarding,
        star_prompt: cur.userPrefs.star_prompt,
        releaseChannel: cur.userPrefs.releaseChannel ?? 'stable',
        customUpdateEndpoint:
          overrides?.customUpdateEndpoint ?? cur.userPrefs.customUpdateEndpoint ?? '',
        installClientId: cur.userPrefs.installClientId,
        preferredRimRatios: cur.userPrefs.preferredRimRatios,
        clientProfile: {
          locale: overrides?.locale ?? cur.locale,
          modelSettings: overrides?.settings ?? cur.settings,
          customPersonas: overrides?.customRoles ?? cur.customRoles,
          thinkingDepthMap: overrides?.thinkingMap ?? cur.thinkingMap,
          triageMode: resolvedMagic.triageMode ?? 'auto',
          roleShelf: overrides?.roleShelf ?? cur.roleShelf,
          progressiveGuides:
            overrides?.progressiveGuides ?? cur.progressiveGuides,
        },
      };
      setUserPrefs(nextPrefs);
      void persistNativePreferences(nextPrefs);
    },
    []
  );

  // Hydrate or migrate core user settings onto app_config_dir/user_preferences.json
  useEffect(() => {
    let alive = true;
    void hydrateOrMigrateNativePreferences({
      locale: latestMirrorRef.current.locale,
      modelSettings: latestMirrorRef.current.settings,
      customPersonas: latestMirrorRef.current.customRoles,
      thinkingDepthMap: latestMirrorRef.current.thinkingMap,
      triageMode:
        latestMirrorRef.current.userPrefs.magicOptimize.triageMode ?? 'auto',
      roleShelf: latestMirrorRef.current.roleShelf,
      progressiveGuides: latestMirrorRef.current.progressiveGuides,
    })
      .then(({ existsOnDisk, preferences }) => {
        if (!alive) return;
        setUserPrefs(preferences);
        setMirrorInput(preferences.customUpdateEndpoint ?? '');
        const hasModelConfig =
          hasReadyModelChannel(preferences.clientProfile) ||
          resolveActiveEndpoint(
            latestMirrorRef.current.settings,
            preferences.installClientId
          ).isComplete;
        if (shouldAutoOpenOnboarding(preferences, { hasModelConfig })) {
          setOnboardingEntry('full');
          setShowOnboarding(true);
          if (preferences.onboarding?.status === 'skipped') {
            void markNativeOnboardingMilestone('reminder_shown', preferences)
              .then((next) => {
                if (alive) setUserPrefs((prev) => ({ ...prev, onboarding: next }));
              })
              .catch((err) => {
                console.warn('[onboarding] failed to save reminder time:', err);
              });
          }
        }
        if (preferences.magicOptimize?.shortcut) {
          setMagicShortcutInput(preferences.magicOptimize.shortcut);
        }
        if (
          preferences.audio.pianoPiece &&
          preferences.audio.pianoPiece !== 'auto_cycle'
        ) {
          setLastManualPiece(preferences.audio.pianoPiece);
        }
        const cp = preferences.clientProfile;
        if (existsOnDisk && cp) {
          if (cp.locale === 'en' || cp.locale === 'zh-CN') {
            setLocale(cp.locale);
            saveAppLocale(cp.locale);
          }
          if (cp.modelSettings) {
            setSettings(cp.modelSettings);
            saveModelSettings(cp.modelSettings);
            setModelDraft(createModelDraftFromSettings(cp.modelSettings));
          }
          if (Array.isArray(cp.customPersonas)) {
            setCustomRoles(cp.customPersonas);
            saveCustomPersonas(cp.customPersonas);
          }
          if (cp.thinkingDepthMap && typeof cp.thinkingDepthMap === 'object') {
            setThinkingMap(cp.thinkingDepthMap);
            saveThinkingDepthMap(cp.thinkingDepthMap);
          }
          if (cp.roleShelf && typeof cp.roleShelf === 'object') {
            const cleanShelf = sanitizeRoleShelfState(cp.roleShelf);
            setRoleShelf(cleanShelf);
            saveRoleShelfState(cleanShelf);
          }
          if (
            cp.progressiveGuides &&
            typeof cp.progressiveGuides === 'object'
          ) {
            setProgressiveGuides(
              sanitizeProgressiveGuidesState(cp.progressiveGuides)
            );
          }
        }
        setPrefsHydrated(true);
      })
      .catch(() => {
        if (alive) setPrefsHydrated(true);
      });

    let unlistenOnboarding: (() => void) | undefined;
    let unlistenUpdateAvail: (() => void) | undefined;
    let unlistenUpdateProg: (() => void) | undefined;
    let unlistenCompanionSettings: (() => void) | undefined;
    let unlistenRelayQuota: (() => void) | undefined;
    let unlistenRelayDecrement: (() => void) | undefined;
    if (isTauriRuntime()) {
      void getAppUpdateConfig().then((cfg) => {
        if (alive && cfg?.currentVersion) {
          setAppVersion(cfg.currentVersion.replace(/^v/i, ''));
        }
      });
      void import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke<DeviceAnchorStatus>('get_device_anchor_status'))
        .then((anchorStatus) => {
          if (!alive || !anchorStatus) return;
          setDeviceAnchorStatus(anchorStatus);
          syncClockFromNativeAnchorStatus(anchorStatus);
          if (anchorStatus.anchorId) {
            setUserPrefs((prev) =>
              prev.installClientId === anchorStatus.anchorId
                ? prev
                : { ...prev, installClientId: anchorStatus.anchorId }
            );
          }
        })
        .catch(() => {});
      void import('@tauri-apps/api/event')
        .then(async ({ listen }) => {
          const u1 = await listen<{
            step?: string;
            exhaustion?: Exclude<RelayExhaustionKind, null>;
          } | null>(
            'sena://open-onboarding',
            (ev) => {
              if (alive) {
                if (ev.payload?.exhaustion) {
                  const syncedQ = applyRelayExhaustionToQuotaSnapshot(
                    ev.payload.exhaustion
                  );
                  setRelayQuota(syncedQ);
                  petBridge.emit({ type: 'RELAY_QUOTA_UPDATED', relayQuota: syncedQ });
                }
                setOnboardingExhaustionKind(ev.payload?.exhaustion ?? null);
                setOnboardingEntry(ev.payload?.step === 'key' ? 'key' : 'full');
                setShowHelpManual(false);
                setShowSettings(false);
                setShowOnboarding(true);
              }
            }
          );
          const u2 = await listen<AppUpdateCheckResult>(
            'sena://update-available',
            (ev) => {
              if (!alive) return;
              const info = ev.payload?.update;
              if (info && !isOptionalUpdateDismissed(info.version, info.mandatory)) {
                setPendingUpdate(info);
              }
            }
          );
          const u3 = await listen<AppUpdateProgressPayload>(
            'sena://update-progress',
            (ev) => {
              if (alive) setUpdateProgress(ev.payload);
            }
          );
          const u4 = await listen('sena://open-companion-settings', () => {
            if (alive) {
              setShowHelpManual(false);
              setShowOnboarding(false);
              setSettingsTab('pet');
              setShowSettings(true);
            }
          });
          const u5 = await listen<RelayQuotaSnapshot>(
            'sena://relay-quota-updated',
            (ev) => {
              if (alive && ev.payload) {
                const cleanQ = saveRelayQuotaSnapshot(ev.payload);
                setRelayQuota(cleanQ);
                petBridge.emit({ type: 'RELAY_QUOTA_UPDATED', relayQuota: cleanQ });
              }
            }
          );
          const u6 = await listen('sena://relay-local-decrement', () => {
            if (alive) {
              const nextQ = recordLocalRelaySuccessQuota();
              setRelayQuota(nextQ);
              petBridge.emit({ type: 'RELAY_QUOTA_UPDATED', relayQuota: nextQ });
            }
          });
          unlistenOnboarding = u1;
          unlistenUpdateAvail = u2;
          unlistenUpdateProg = u3;
          unlistenCompanionSettings = u4;
          unlistenRelayQuota = u5;
          unlistenRelayDecrement = u6;
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
      unlistenOnboarding?.();
      unlistenUpdateAvail?.();
      unlistenUpdateProg?.();
      unlistenCompanionSettings?.();
      unlistenRelayQuota?.();
      unlistenRelayDecrement?.();
    };
  }, []);

  const allRoles = useMemo(() => getAllPersonas(customRoles), [customRoles]);

  // 默认 412px 窗口下外露 2 个常用槽位；手动拉宽 >= 468px（面板内宽 >= 452px）响应式释放第 3 槽
  const roleSlotCount = panelWidthPx >= 452 ? 3 : 2;

  const [frozenSlotIds, setFrozenSlotIds] = useState<string[]>(() =>
    computeSessionFrozenSlotIds({
      allRoles: getAllPersonas(loadCustomPersonas()),
      shelf: loadRoleShelfState(),
      slotCount: 2,
    })
  );

  useEffect(() => {
    const sec = roleSectionRef.current;
    const el = sec?.closest('.sena-glass-panel') ?? sec;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setPanelWidthPx(Math.round(w));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [showSettings, showHelpManual]);

  // 每次新打开面板会话（focusSignal 递增）、槽位数变化或自定义角色增删时刷新冻结席位，会话内点选绝不跳位
  useEffect(() => {
    setShowRoleMorePopover(false);
    setShowModelQuickPopover(false);
    setFrozenSlotIds((prev) =>
      computeSessionFrozenSlotIds({
        allRoles,
        shelf: latestMirrorRef.current.roleShelf,
        slotCount: roleSlotCount,
        previousSlotIds: prev,
      })
    );
  }, [focusSignal, roleSlotCount, allRoles]);

  useEffect(() => {
    if (!showRoleMorePopover) return;
    const onOutsideDown = (ev: PointerEvent) => {
      const container = roleSectionRef.current;
      if (container && ev.target instanceof Node && !container.contains(ev.target)) {
        setShowRoleMorePopover(false);
      }
    };
    window.addEventListener('pointerdown', onOutsideDown, true);
    return () => window.removeEventListener('pointerdown', onOutsideDown, true);
  }, [showRoleMorePopover]);

  useEffect(() => {
    if (!showModelQuickPopover) return;
    const onOutsideDown = (ev: PointerEvent) => {
      const target = ev.target;
      if (!(target instanceof Node)) return;
      if (modelQuickTriggerRef.current?.contains(target)) return;
      if (modelQuickPopoverRef.current?.contains(target)) return;
      setShowModelQuickPopover(false);
    };
    window.addEventListener('pointerdown', onOutsideDown, true);
    return () => window.removeEventListener('pointerdown', onOutsideDown, true);
  }, [showModelQuickPopover]);

  const resolvedRoleShelf = useMemo(
    () =>
      resolveVisibleRoleRow({
        allRoles,
        frozenSlotIds,
        selectedRole,
        slotCount: roleSlotCount,
      }),
    [allRoles, frozenSlotIds, selectedRole, roleSlotCount]
  );

  const handleToggleRolePin = useCallback(
    (roleId: string, ev: React.MouseEvent) => {
      ev.stopPropagation();
      setRoleShelf((prev) => {
        const next = toggleRolePin(prev, roleId);
        saveRoleShelfState(next);
        syncAllToDisk({ roleShelf: next });
        setFrozenSlotIds((oldSlots) =>
          computeSessionFrozenSlotIds({
            allRoles,
            shelf: next,
            slotCount: roleSlotCount,
            previousSlotIds: oldSlots,
          })
        );
        return next;
      });
    },
    [allRoles, roleSlotCount, syncAllToDisk]
  );

  const handleResetRoleShelfOrder = useCallback(() => {
    const next = resetRoleShelfToDefaults();
    setRoleShelf(next);
    saveRoleShelfState(next);
    syncAllToDisk({ roleShelf: next });
    setFrozenSlotIds(
      computeSessionFrozenSlotIds({
        allRoles,
        shelf: next,
        slotCount: roleSlotCount,
      })
    );
  }, [allRoles, roleSlotCount, syncAllToDisk]);

  const effectiveRole: ExpertPersona = useMemo(() => {
    if (selectedRole === 'auto') {
      if (llmMatchedRole) {
        return resolvePersona(llmMatchedRole.id, customRoles);
      }
      return detectBestExpertRole(rawInput, customRoles);
    }
    return resolvePersona(selectedRole, customRoles);
  }, [selectedRole, llmMatchedRole, rawInput, customRoles]);

  const didMountRoleSyncRef = useRef(false);
  useEffect(() => {
    if (!didMountRoleSyncRef.current) {
      didMountRoleSyncRef.current = true;
      return;
    }
    petBridge.emit({
      type: 'OPTIMIZER_ROLE_CHANGED',
      activeExpert: effectiveRole.id,
    });
  }, [effectiveRole.id]);

  const activeThinkingMode: ThinkingDepthMode = useMemo(
    () =>
      resolveThinkingDepthMode(
        effectiveRole.id,
        thinkingMap,
        manualThinkingOverride
      ),
    [effectiveRole.id, thinkingMap, manualThinkingOverride]
  );

  const activeTriageMode: TriageMode =
    userPrefs.magicOptimize.triageMode ?? 'auto';

  const commitProgressiveGuides = useCallback(
    (nextGuides: ProgressiveGuidesState) => {
      setProgressiveGuides(nextGuides);
      syncAllToDisk({ progressiveGuides: nextGuides });
      petBridge.emit({
        type: 'PROGRESSIVE_GUIDES_UPDATED',
        progressiveGuides: nextGuides,
      });
    },
    [syncAllToDisk]
  );

  // 首次安装或同版本完成向导用户静默种下当前版本基线，老用户升级保留 eligible 状态等待单条 What's New 触达
  useEffect(() => {
    if (!prefsHydrated || !appVersion) return;
    const decision = evaluateWhatsNewUpgradeState({
      prefs: {
        ...userPrefs,
        clientProfile: {
          ...(userPrefs.clientProfile ?? {}),
          progressiveGuides,
        },
      },
      currentVersion: appVersion,
    });
    if (
      decision.kind === 'seed_baseline_silently' &&
      decision.nextGuides.whatsNewSeenVersion !==
        progressiveGuides.whatsNewSeenVersion
    ) {
      commitProgressiveGuides(decision.nextGuides);
    }
  }, [prefsHydrated, appVersion, userPrefs, progressiveGuides, commitProgressiveGuides]);

  const dismissDeepModeFirstTip = useCallback(() => {
    if (deepModeTipTimerRef.current) {
      window.clearTimeout(deepModeTipTimerRef.current);
      deepModeTipTimerRef.current = null;
    }
    setShowDeepModeFirstTip(false);
  }, []);

  const handleSelectThinkingMode = useCallback(
    (mode: ThinkingDepthMode) => {
      const prevMode = activeThinkingMode;
      setManualThinkingOverride(mode);
      const bucket = thinkingBucketKeyForRole(effectiveRole.id);
      const nextMap = {
        ...latestMirrorRef.current.thinkingMap,
        [bucket]: mode,
      };
      setThinkingMap(nextMap);
      saveThinkingDepthMap(nextMap);

      const deepTrigger = resolveFirstDeepSwitchTrigger({
        prevMode,
        nextMode: mode,
        roleId: effectiveRole.id,
        guides: latestMirrorRef.current.progressiveGuides,
      });
      if (deepTrigger.shouldTrigger) {
        setProgressiveGuides(deepTrigger.nextGuides);
        syncAllToDisk({
          thinkingMap: nextMap,
          progressiveGuides: deepTrigger.nextGuides,
        });
        petBridge.emit({
          type: 'PROGRESSIVE_GUIDES_UPDATED',
          progressiveGuides: deepTrigger.nextGuides,
        });
        if (deepModeTipTimerRef.current) {
          window.clearTimeout(deepModeTipTimerRef.current);
        }
        setShowDeepModeFirstTip(true);
        deepModeTipTimerRef.current = window.setTimeout(() => {
          setShowDeepModeFirstTip(false);
          deepModeTipTimerRef.current = null;
        }, DEEP_MODE_TIP_AUTO_DISMISS_MS);
      } else {
        if (mode === 'direct') {
          dismissDeepModeFirstTip();
        }
        syncAllToDisk({ thinkingMap: nextMap });
      }
    },
    [activeThinkingMode, effectiveRole.id, syncAllToDisk, dismissDeepModeFirstTip]
  );

  useEffect(() => {
    return () => {
      if (copyCollapseTimerRef.current) {
        window.clearTimeout(copyCollapseTimerRef.current);
      }
      if (modelSwitchToastTimerRef.current) {
        window.clearTimeout(modelSwitchToastTimerRef.current);
      }
      if (deepModeTipTimerRef.current) {
        window.clearTimeout(deepModeTipTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    return petBridge.subscribe((msg) => {
      if (msg.type === 'LOCALE_CHANGED' && msg.locale) {
        setLocale(msg.locale);
      } else if (msg.type === 'PERSONAS_UPDATED') {
        setCustomRoles(loadCustomPersonas());
      } else if (msg.type === 'RELAY_QUOTA_UPDATED' && msg.relayQuota) {
        setRelayQuota(msg.relayQuota);
      } else if (
        msg.type === 'PROGRESSIVE_GUIDES_UPDATED' &&
        msg.progressiveGuides
      ) {
        setProgressiveGuides(
          sanitizeProgressiveGuidesState(msg.progressiveGuides)
        );
      } else if (msg.type === 'OPEN_HELP_MANUAL') {
        setShowModelQuickPopover(false);
        setShowRoleMorePopover(false);
        setShowOnboarding(false);
        setShowSettings(false);
        setHelpManualInitialTab(msg.helpTab ?? 'whats_new');
        setShowHelpManual(true);
      } else if (msg.type === 'OPEN_COMPANION_SETTINGS') {
        setShowHelpManual(false);
        setShowOnboarding(false);
        setSettingsTab('pet');
        setShowSettings(true);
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
        ).catch(() => null);
        if (res?.shortcut) setShortcutInput(res.shortcut);
        const magicRes = await invoke<{ shortcut: string }>(
          'get_magic_shortcut_status'
        ).catch(() => null);
        if (magicRes?.shortcut) setMagicShortcutInput(magicRes.shortcut);
      })
      .catch(() => {});
  }, [locale]);

  const handleFinishOnboarding = useCallback(
    (requested: 'completed' | 'skipped') => {
      setShowOnboarding(false);
      const cur = latestMirrorRef.current;
      const hasReadyChannel =
        resolveActiveEndpoint(cur.settings, cur.userPrefs.installClientId)
          .isComplete || hasReadyModelChannel(cur.userPrefs.clientProfile);
      const status = resolveOnboardingExitStatus({
        requested,
        hasReadyChannel,
      });
      const seededGuides = acknowledgeWhatsNewVersion(
        cur.progressiveGuides,
        cur.appVersion
      );
      setProgressiveGuides(seededGuides);
      syncAllToDisk({ progressiveGuides: seededGuides });
      petBridge.emit({
        type: 'PROGRESSIVE_GUIDES_UPDATED',
        progressiveGuides: seededGuides,
      });
      void updateNativeOnboardingStatus(status, {
        ...cur.userPrefs,
        clientProfile: {
          ...(cur.userPrefs.clientProfile ?? {}),
          progressiveGuides: seededGuides,
        },
      }).then((nextOnb) => {
        setUserPrefs((prev) => ({ ...prev, onboarding: nextOnb }));
      });
    },
    [syncAllToDisk]
  );

  const handleManualCheckUpdate = useCallback(async () => {
    setIsCheckingUpdate(true);
    setUpdateStatusTip(null);
    try {
      const res = await checkAppUpdate(false);
      if (res?.available && res.update) {
        setPendingUpdate(res.update);
        setUpdateInstallResult(null);
      } else if (res?.errorMessage) {
        setUpdateStatusTip(res.errorMessage);
      } else {
        setUpdateStatusTip(t.updaterUpToDateText);
      }
    } finally {
      setIsCheckingUpdate(false);
    }
  }, [t.updaterUpToDateText]);

  const handleSwitchReleaseChannel = useCallback((ch: ReleaseChannel) => {
    setUserPrefs((prev) => ({ ...prev, releaseChannel: ch }));
    void setAppReleaseChannel(ch);
  }, []);

  const handleInstallPendingUpdate = useCallback(async () => {
    if (!pendingUpdate) return;
    setIsInstallingUpdate(true);
    setUpdateInstallResult(null);
    try {
      const res = await downloadAndInstallAppUpdate(pendingUpdate);
      setUpdateInstallResult(res);
    } finally {
      setIsInstallingUpdate(false);
    }
  }, [pendingUpdate]);

  useEffect(() => {
    let alive = true;
    let unlistenNativePrefs: (() => void) | null = null;
    void fetchStarPromptRuntimeStatus().then((st) => {
      if (!alive) return;
      setPetBubbleAvailable(st.petBubbleAvailable);
      setUserPrefs((prev) => ({ ...prev, star_prompt: st.starPrompt }));
      if (st.sessionCounted && st.starPrompt.state === 'pending') {
        setStarSessionActive(true);
        starBannerShownReportedRef.current = true;
      }
    });
    const unsubBus = petBridge.subscribe((msg) => {
      if (msg.type === 'STAR_PROMPT_UPDATED' && msg.starPrompt) {
        const nextStar = sanitizeStarPromptState(msg.starPrompt);
        setUserPrefs((prev) => ({ ...prev, star_prompt: nextStar }));
        if (nextStar.state !== 'pending') {
          setStarSessionActive(false);
          starBannerShownReportedRef.current = false;
        }
      } else if (msg.type === 'COMPANION_OVERLAY_UPDATED') {
        void fetchStarPromptRuntimeStatus().then((st) => {
          if (alive) setPetBubbleAvailable(st.petBubbleAvailable);
        });
      }
    });
    if (isTauriRuntime()) {
      void import('@tauri-apps/api/event')
        .then(({ listen }) =>
          listen<StoredUserPreferences>('sena://user-preferences-updated', (ev) => {
            if (!alive || !ev.payload) return;
            const nextStar = sanitizeStarPromptState(ev.payload.star_prompt);
            setUserPrefs((prev) => ({
              ...prev,
              magicOptimize: ev.payload.magicOptimize ?? prev.magicOptimize,
              star_prompt: nextStar,
            }));
            if (nextStar.state !== 'pending') {
              setStarSessionActive(false);
              starBannerShownReportedRef.current = false;
            }
            void fetchStarPromptRuntimeStatus(ev.payload).then((st) => {
              if (alive) setPetBubbleAvailable(st.petBubbleAvailable);
            });
          })
        )
        .then((fn) => {
          if (alive) unlistenNativePrefs = fn;
          else fn();
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
      unsubBus();
      unlistenNativePrefs?.();
    };
  }, []);

  const activeStarPrompt = useMemo(
    () =>
      sanitizeStarPromptState(
        userPrefs.star_prompt ?? DEFAULT_STAR_PROMPT_STATE
      ),
    [userPrefs.star_prompt]
  );
  const nowSecsForStarBanner = Math.floor(starIdleClock / 1000);
  const starBannerEligible =
    showSettings &&
    !petBubbleAvailable &&
    activeStarPrompt.state === 'pending' &&
    (starSessionActive ||
      canTriggerStarPrompt(activeStarPrompt, nowSecsForStarBanner));

  useEffect(() => {
    if (!starBannerEligible) return;
    const timer = window.setInterval(() => {
      setStarIdleClock(Date.now());
    }, 500);
    return () => window.clearInterval(timer);
  }, [starBannerEligible]);

  const showStarSettingsBanner =
    showSettings &&
    !petBubbleAvailable &&
    shouldRenderStarPromptSurface({
      starPrompt: activeStarPrompt,
      sessionActive: starSessionActive,
      nowSecs: nowSecsForStarBanner,
      idleMs: Math.max(0, starIdleClock - lastLocalInputAtRef.current),
      isBusy: isGenerating,
    });

  useEffect(() => {
    if (!showStarSettingsBanner || starBannerShownReportedRef.current) return;
    starBannerShownReportedRef.current = true;
    setStarSessionActive(true);
    void markNativeStarPromptShown(latestMirrorRef.current.userPrefs).then(
      (nextStar) => {
        setUserPrefs((prev) => ({ ...prev, star_prompt: nextStar }));
        petBridge.emit({ type: 'STAR_PROMPT_UPDATED', starPrompt: nextStar });
      }
    );
  }, [showStarSettingsBanner]);

  const handleStarPromptUiAction = useCallback((action: StarPromptAction) => {
    if (action !== 'support_about') {
      setStarSessionActive(false);
      starBannerShownReportedRef.current = false;
    }
    void dispatchNativeStarPromptAction(
      action,
      latestMirrorRef.current.userPrefs,
      action !== 'support_about'
    ).then((nextStar) => {
      setUserPrefs((prev) => ({ ...prev, star_prompt: nextStar }));
      setStarSessionActive(false);
      starBannerShownReportedRef.current = false;
      petBridge.emit({ type: 'STAR_PROMPT_UPDATED', starPrompt: nextStar });
    });
  }, []);

  useEffect(() => {
    if ((!showSettings && !showOnboarding) || !isTauriRuntime()) return;
    let open = true;
    const refresh = async () => {
      if (document.hidden) return;
      const { invoke } = await import('@tauri-apps/api/core');
      const [status, diskPrefs, starRuntime] = await Promise.all([
        invoke<PerchSettingsStatus>('get_perch_settings').catch(() => null),
        invoke<LoadedUserPreferences>('get_user_preferences').catch(() => null),
        fetchStarPromptRuntimeStatus().catch(() => null),
      ]);
      if (open && status) setPerchStatus(status);
      if (open && starRuntime) {
        setPetBubbleAvailable(starRuntime.petBubbleAvailable);
      }
      if (open && diskPrefs?.preferences?.magicOptimize) {
        setUserPrefs((prev) => ({
          ...prev,
          magicOptimize: diskPrefs.preferences.magicOptimize,
          onboarding: diskPrefs.preferences.onboarding
            ? sanitizeOnboardingState(diskPrefs.preferences.onboarding)
            : prev.onboarding,
          star_prompt: diskPrefs.preferences.star_prompt
            ? sanitizeStarPromptState(diskPrefs.preferences.star_prompt)
            : prev.star_prompt,
        }));
        if (diskPrefs.preferences.magicOptimize.shortcut) {
          setMagicShortcutInput(diskPrefs.preferences.magicOptimize.shortcut);
        }
      }
    };
    void refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = perchStatus.accessibilityTrusted
      ? undefined
      : window.setInterval(refresh, 1500);
    return () => {
      open = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [showSettings, showOnboarding, focusSignal, perchStatus.accessibilityTrusted]);

  useEffect(() => {
    if (focusSignal <= 0) return;

    const snap = sessionStateRef.current;
    const decision = computeOpenSessionReset({
      focusSignal,
      autoClearOnOpen: snap.autoClearOnOpen,
      isGenerating: snap.isGenerating,
      rawInput: snap.rawInput,
      copied: snap.copied,
    });

    if (decision.shouldClear) {
      isComposingRef.current = false;
      setRestorableDraft(decision.savedDraft);
      setFlagged(null);
      setRawInput('');
      setOptimizedPrompt('');
      setTriageMeta(null);
      setMissingHardTokens([]);
      setLlmMatchedRole(null);
      setManualThinkingOverride(null);
      setErrorMsg(null);
      setCopied(false);
    }

    if (!showSettings && !showHelpManual) {
      const rafId = window.requestAnimationFrame(() => {
        if (!isComposingRef.current) {
          textareaRef.current?.focus();
        }
      });
      return () => window.cancelAnimationFrame(rafId);
    }
  }, [focusSignal, showSettings, showHelpManual]);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'd') {
        ev.preventDefault();
        handleSelectThinkingMode(
          activeThinkingMode === 'deep' ? 'direct' : 'deep'
        );
        return;
      }
      if (ev.key === 'Escape') {
        if (showModelQuickPopover) {
          ev.preventDefault();
          setShowModelQuickPopover(false);
          return;
        }
        if (showHelpManual) {
          ev.preventDefault();
          setShowHelpManual(false);
          return;
        }
        if (showOnboarding && !showSettings) {
          ev.preventDefault();
          if (onboardingEntry === 'key') {
            setShowOnboarding(false);
          } else {
            handleFinishOnboarding('skipped');
          }
          return;
        }
        if (showSettings) {
          ev.preventDefault();
          setShowSettings(false);
          return;
        }
        if (showRoleMorePopover) {
          ev.preventDefault();
          setShowRoleMorePopover(false);
          return;
        }
        if (showRoleEditor) {
          ev.preventDefault();
          setShowRoleEditor(false);
          return;
        }
        if (!pinned) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    onClose,
    pinned,
    showModelQuickPopover,
    showHelpManual,
    showRoleMorePopover,
    showRoleEditor,
    showSettings,
    showOnboarding,
    onboardingEntry,
    handleFinishOnboarding,
    activeThinkingMode,
    handleSelectThinkingMode,
  ]);

  const handleToggleLocale = () => {
    const next: AppLocale = locale === 'zh-CN' ? 'en' : 'zh-CN';
    setLocale(next);
    saveAppLocale(next);
    syncAllToDisk({ locale: next });
    petBridge.emit({ type: 'LOCALE_CHANGED', locale: next });
  };

  const updateAndPersistSettings = (patch: Partial<ModelSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveModelSettings(next);
      syncAllToDisk({ settings: next });
      return next;
    });
    setModelDraft((prev) =>
      updateModelDraftFields(prev, {
        ...(patch.relayBaseUrl !== undefined
          ? { relayBaseUrl: patch.relayBaseUrl.trim() }
          : {}),
        ...(patch.deepseekApiKey !== undefined
          ? { deepseekApiKey: patch.deepseekApiKey }
          : {}),
        ...(patch.customBaseUrl !== undefined
          ? { customBaseUrl: patch.customBaseUrl }
          : {}),
        ...(patch.customModelName !== undefined
          ? { customModelName: patch.customModelName }
          : {}),
        ...(patch.customApiKey !== undefined
          ? { customApiKey: patch.customApiKey }
          : {}),
      })
    );
    setConnTestResult(null);
    setErrorMsg(null);
  };

  const magicShortcutDisplay = useMemo(
    () =>
      formatShortcutForDisplay(
        userPrefs.magicOptimize.shortcut || magicShortcutInput,
        isMac
      ),
    [userPrefs.magicOptimize.shortcut, magicShortcutInput, isMac]
  );

  const channelView = useMemo(
    () =>
      deriveModelChannelViewState({
        committedSettings: settings,
        draft: modelDraft,
        inspectingMode: inspectingProviderMode,
        relayQuota,
        clientId: userPrefs.installClientId,
        verifyingMode: verifyingProviderMode,
        lastErrorByMode,
        locale,
      }),
    [
      settings,
      modelDraft,
      inspectingProviderMode,
      relayQuota,
      userPrefs.installClientId,
      verifyingProviderMode,
      lastErrorByMode,
      locale,
    ]
  );

  // 打开模型接口设置：targetMode=null 时保持三张通道卡默认全部收起；传入具体通道时精准展开目标卡片
  const openModelSettingsCard = useCallback(
    (targetMode: ModelProviderMode | null = null) => {
      setShowModelQuickPopover(false);
      setShowHelpManual(false);
      setShowOnboarding(false);
      setInspectingProviderMode((cur) => inspectChannelCard(cur, targetMode));
      setSettingsTab('model');
      setShowSettings(true);
    },
    []
  );

  const handlePatchModelDraft = useCallback(
    (mode: ModelProviderMode, patch: Partial<ModelDraftFields>) => {
      setModelDraft((prev) => updateModelDraftFields(prev, patch));
      setCardTestResultByMode((prev) => ({ ...prev, [mode]: null }));
      setCardRollbackLockByMode((prev) => ({ ...prev, [mode]: false }));
      setLastErrorByMode((prev) => ({ ...prev, [mode]: null }));
    },
    []
  );

  const handleRevertCardDraft = useCallback(
    (mode: ModelProviderMode) => {
      setModelDraft((prev) => revertChannelDraft(prev, settings, mode));
      setCardTestResultByMode((prev) => ({ ...prev, [mode]: null }));
      setCardRollbackLockByMode((prev) => ({ ...prev, [mode]: false }));
      setLastErrorByMode((prev) => ({ ...prev, [mode]: null }));
    },
    [settings]
  );

  const handleQuickSwitchFromPopover = useCallback(
    (targetMode: ModelProviderMode) => {
      const decision = attemptQuickSwitchChannel({
        targetMode,
        committedSettings: settings,
        relayQuota,
        clientId: userPrefs.installClientId,
        isGenerating: isGenerating || generatingRef.current,
        locale,
        magicShortcutLabel: magicShortcutDisplay,
      });
      if (decision.kind === 'blocked_generating') {
        setShowModelQuickPopover(false);
        flashModelSwitchToast(decision.message);
        return;
      }
      if (decision.kind === 'noop_already_active') {
        setShowModelQuickPopover(false);
        return;
      }
      if (decision.kind === 'redirect_to_settings') {
        openModelSettingsCard(decision.inspectMode);
        return;
      }
      setSettings(decision.committedSettings);
      saveModelSettings(decision.committedSettings);
      syncAllToDisk({ settings: decision.committedSettings });
      setErrorMsg(null);
      setShowModelQuickPopover(false);
      flashModelSwitchToast(decision.toastMessage);
    },
    [
      settings,
      relayQuota,
      userPrefs.installClientId,
      isGenerating,
      locale,
      magicShortcutDisplay,
      flashModelSwitchToast,
      openModelSettingsCard,
      syncAllToDisk,
    ]
  );

  const handleTriggerByokFallback = useCallback(
    (preferredMode?: ByokFallbackMode) => {
      const resolved = resolvePreferredByokTarget(
        settings,
        locale,
        userPrefs.installClientId
      );
      const targetMode = preferredMode ?? resolved.targetMode;
      const targetReady = preferredMode
        ? resolveActiveEndpoint(
            { ...settings, providerMode: preferredMode },
            userPrefs.installClientId
          ).isComplete
        : resolved.action === 'quick_switch';

      setErrorMsg(null);
      setOnboardingExhaustionKind(null);
      setShowOnboarding(false);
      setShowModelQuickPopover(false);

      if (targetReady) {
        handleQuickSwitchFromPopover(targetMode);
        return;
      }

      openModelSettingsCard(targetMode);
      window.requestAnimationFrame(() => {
        const inputEl =
          targetMode === 'custom'
            ? customCardInputRef.current
            : deepseekCardInputRef.current;
        inputEl?.focus();
      });
    },
    [
      settings,
      locale,
      userPrefs.installClientId,
      handleQuickSwitchFromPopover,
      openModelSettingsCard,
    ]
  );

  const handleActivateCommittedCard = useCallback(
    (targetMode: ModelProviderMode) => {
      const decision = attemptQuickSwitchChannel({
        targetMode,
        committedSettings: settings,
        relayQuota,
        clientId: userPrefs.installClientId,
        isGenerating: isGenerating || generatingRef.current,
        locale,
        magicShortcutLabel: magicShortcutDisplay,
      });
      if (decision.kind === 'blocked_generating') {
        flashModelSwitchToast(decision.message);
        return;
      }
      if (decision.kind === 'switched') {
        setSettings(decision.committedSettings);
        saveModelSettings(decision.committedSettings);
        syncAllToDisk({ settings: decision.committedSettings });
        setErrorMsg(null);
        flashModelSwitchToast(decision.toastMessage);
      }
    },
    [
      settings,
      relayQuota,
      userPrefs.installClientId,
      isGenerating,
      locale,
      magicShortcutDisplay,
      flashModelSwitchToast,
      syncAllToDisk,
    ]
  );

  const handleTestDraftOnly = useCallback(
    async (targetMode: ModelProviderMode) => {
      const candidate = applyDraftToChannelSettings(
        settings,
        modelDraft,
        targetMode
      );
      const ep = resolveActiveEndpoint(candidate, userPrefs.installClientId);
      if (!ep.isComplete) {
        const msg =
          targetMode === 'official_relay'
            ? locale === 'en'
              ? 'Enter a valid https:// relay gateway URL, or leave empty to use the built-in free relay.'
              : '请填写以 https:// 开头的中转网关地址，或留空使用默认官方免费通道。'
            : targetMode === 'custom'
              ? t.missingCustomFieldsHint
              : t.missingDeepseekKeyHint;
        setCardTestResultByMode((prev) => ({
          ...prev,
          [targetMode]: { ok: false, latencyMs: 0, message: msg },
        }));
        return;
      }

      setVerifyingProviderMode(targetMode);
      setCardTestResultByMode((prev) => ({ ...prev, [targetMode]: null }));
      try {
        const res = await testModelConnection(
          candidate,
          locale,
          userPrefs.installClientId
        );
        if (res.relayQuota) {
          setRelayQuota(res.relayQuota);
          petBridge.emit({
            type: 'RELAY_QUOTA_UPDATED',
            relayQuota: res.relayQuota,
          });
        }
        setCardTestResultByMode((prev) => ({ ...prev, [targetMode]: res }));
        setLastErrorByMode((prev) => ({
          ...prev,
          [targetMode]: res.ok ? null : res.message,
        }));
        if (
          res.ok &&
          !latestMirrorRef.current.userPrefs.onboarding?.keyVerifiedAtMs
        ) {
          recordOnboardingMilestone('key_verified');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setCardTestResultByMode((prev) => ({
          ...prev,
          [targetMode]: { ok: false, latencyMs: 0, message: msg },
        }));
        setLastErrorByMode((prev) => ({ ...prev, [targetMode]: msg }));
      } finally {
        setVerifyingProviderMode(null);
      }
    },
    [
      settings,
      modelDraft,
      userPrefs.installClientId,
      locale,
      t.missingCustomFieldsHint,
      t.missingDeepseekKeyHint,
      recordOnboardingMilestone,
    ]
  );

  const handleVerifyAndActivateCard = useCallback(
    async (targetMode: ModelProviderMode) => {
      if (isGenerating || generatingRef.current) {
        const blocked = resolveVerifyAndCommitChannel({
          targetMode,
          committedSettings: settings,
          draft: modelDraft,
          testResult: null,
          clientId: userPrefs.installClientId,
          isGenerating: true,
          locale,
          magicShortcutLabel: magicShortcutDisplay,
        });
        if (!blocked.committed) {
          flashModelSwitchToast(blocked.message);
        }
        return;
      }

      const candidate = applyDraftToChannelSettings(
        settings,
        modelDraft,
        targetMode
      );
      const ep = resolveActiveEndpoint(candidate, userPrefs.installClientId);
      if (!ep.isComplete) {
        const incomplete = resolveVerifyAndCommitChannel({
          targetMode,
          committedSettings: settings,
          draft: modelDraft,
          testResult: null,
          clientId: userPrefs.installClientId,
          isGenerating: false,
          locale,
          magicShortcutLabel: magicShortcutDisplay,
        });
        if (!incomplete.committed) {
          setCardTestResultByMode((prev) => ({
            ...prev,
            [targetMode]: {
              ok: false,
              latencyMs: 0,
              message: incomplete.message,
            },
          }));
        }
        return;
      }

      setVerifyingProviderMode(targetMode);
      setCardTestResultByMode((prev) => ({ ...prev, [targetMode]: null }));
      setCardRollbackLockByMode((prev) => ({ ...prev, [targetMode]: false }));

      let testRes: ConnectionTestResult;
      try {
        testRes = await testModelConnection(
          candidate,
          locale,
          userPrefs.installClientId
        );
        if (testRes.relayQuota) {
          setRelayQuota(testRes.relayQuota);
          petBridge.emit({
            type: 'RELAY_QUOTA_UPDATED',
            relayQuota: testRes.relayQuota,
          });
        }
      } catch (err) {
        testRes = {
          ok: false,
          latencyMs: 0,
          message: err instanceof Error ? err.message : String(err),
        };
      } finally {
        setVerifyingProviderMode(null);
      }

      const outcome = resolveVerifyAndCommitChannel({
        targetMode,
        committedSettings: settings,
        draft: modelDraft,
        testResult: testRes,
        forceSkipVerify: false,
        clientId: userPrefs.installClientId,
        isGenerating: generatingRef.current,
        locale,
        magicShortcutLabel: magicShortcutDisplay,
      });

      if (outcome.committed) {
        setSettings(outcome.nextCommittedSettings);
        saveModelSettings(outcome.nextCommittedSettings);
        syncAllToDisk({ settings: outcome.nextCommittedSettings });
        setModelDraft(
          createModelDraftFromSettings(outcome.nextCommittedSettings)
        );
        setInspectingProviderMode(targetMode);
        setCardTestResultByMode((prev) => ({
          ...prev,
          [targetMode]: testRes,
        }));
        setLastErrorByMode((prev) => ({ ...prev, [targetMode]: null }));
        setCardRollbackLockByMode((prev) => ({
          ...prev,
          [targetMode]: false,
        }));
        setErrorMsg(null);
        if (!latestMirrorRef.current.userPrefs.onboarding?.keyVerifiedAtMs) {
          recordOnboardingMilestone('key_verified');
        }
        flashModelSwitchToast(outcome.toastMessage);
      } else {
        setCardTestResultByMode((prev) => ({
          ...prev,
          [targetMode]: {
            ok: false,
            latencyMs: testRes.latencyMs,
            message: outcome.message,
          },
        }));
        setLastErrorByMode((prev) => ({
          ...prev,
          [targetMode]: testRes.message || outcome.message,
        }));
        if (outcome.reason === 'verify_failed_rollback') {
          setInspectingProviderMode(targetMode);
          setCardRollbackLockByMode((prev) => ({
            ...prev,
            [targetMode]: true,
          }));
        }
      }
    },
    [
      isGenerating,
      settings,
      modelDraft,
      userPrefs.installClientId,
      locale,
      magicShortcutDisplay,
      flashModelSwitchToast,
      syncAllToDisk,
      recordOnboardingMilestone,
    ]
  );

  const handleForceActivateCard = useCallback(
    (targetMode: ModelProviderMode) => {
      const outcome = resolveVerifyAndCommitChannel({
        targetMode,
        committedSettings: settings,
        draft: modelDraft,
        testResult: null,
        forceSkipVerify: true,
        clientId: userPrefs.installClientId,
        isGenerating: isGenerating || generatingRef.current,
        locale,
        magicShortcutLabel: magicShortcutDisplay,
      });
      if (outcome.committed) {
        setSettings(outcome.nextCommittedSettings);
        saveModelSettings(outcome.nextCommittedSettings);
        syncAllToDisk({ settings: outcome.nextCommittedSettings });
        setModelDraft(
          createModelDraftFromSettings(outcome.nextCommittedSettings)
        );
        setInspectingProviderMode(targetMode);
        setCardRollbackLockByMode((prev) => ({
          ...prev,
          [targetMode]: false,
        }));
        setCardTestResultByMode((prev) => ({ ...prev, [targetMode]: null }));
        setLastErrorByMode((prev) => ({ ...prev, [targetMode]: null }));
        setErrorMsg(null);
        flashModelSwitchToast(outcome.toastMessage);
      } else {
        flashModelSwitchToast(outcome.message);
      }
    },
    [
      settings,
      modelDraft,
      userPrefs.installClientId,
      isGenerating,
      locale,
      magicShortcutDisplay,
      syncAllToDisk,
      flashModelSwitchToast,
    ]
  );

  const handleToggleAutoClear = (checked: boolean) => {
    syncAllToDisk({ autoClearOnOpen: checked });
  };

  const handleToggleAgentBridge = (checked: boolean) => {
    syncAllToDisk({ agentBridgeEnabled: checked });
  };

  const handleCopyAgentHook = async () => {
    const snippet = buildAgentHookSnippet(locale);
    try {
      if (isTauriRuntime()) {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('copy_prompt_to_clipboard', { text: snippet });
      } else {
        await navigator.clipboard.writeText(snippet);
      }
      setHookCopiedTip(true);
      window.setTimeout(() => setHookCopiedTip(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleTestAgentNotification = async () => {
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('trigger_agent_status_demo', {
        status: 'done',
        agent: 'Claude Code',
      }).catch(() => {});
    } else {
      onOptimizeDone?.(effectiveRole.id);
    }
  };

  const handleUpdateAudio = (patch: Partial<AudioSettings>) => {
    const nextAudio: AudioSettings = {
      ...userPrefs.audio,
      ...patch,
    };
    syncAllToDisk({ audio: nextAudio });
  };

  const handleSelectTypingToneMode = (mode: TypingToneMode) => {
    const activePiece = userPrefs.audio.pianoPiece ?? 'fur_elise';
    handleUpdateAudio({ typingToneMode: mode });
    triggerTypingModePreview(mode, activePiece);
    void webStreamAudio.previewToneMode(
      mode,
      userPrefs.audio.interactionVolume,
      activePiece
    );
  };

  const handleSelectRepertoirePiece = (piece: PianoPieceId) => {
    const curMode = userPrefs.audio.typingToneMode ?? 'pebble';
    const targetMode: TypingToneMode =
      curMode === 'music_box' ? 'music_box' : 'piano';
    if (piece !== 'auto_cycle') {
      setLastManualPiece(piece);
    }
    handleUpdateAudio({ typingToneMode: targetMode, pianoPiece: piece });
    triggerTypingModePreview(targetMode, piece);
    void webStreamAudio.previewToneMode(
      targetMode,
      userPrefs.audio.interactionVolume,
      piece
    );
  };

  const handleAuditionCurrent = () => {
    const curMode = userPrefs.audio.typingToneMode ?? 'pebble';
    const piece = userPrefs.audio.pianoPiece ?? 'fur_elise';
    triggerTypingModePreview(curMode, piece);
    void webStreamAudio.previewToneMode(
      curMode,
      userPrefs.audio.interactionVolume,
      piece
    );
  };

  const openSoundRepertoireQuickPicker = () => {
    setShowModelQuickPopover(false);
    setShowHelpManual(false);
    setSettingsTab('sound');
    setShowSettings(true);
    window.requestAnimationFrame(() => {
      songSearchInputRef.current?.focus();
    });
  };

  const handleTestConnection = async () => {
    const ep = resolveActiveEndpoint(settings, userPrefs.installClientId);
    if (!ep.isComplete) {
      setConnTestResult({
        ok: false,
        latencyMs: 0,
        message:
          settings.providerMode === 'official_relay'
            ? locale === 'en'
              ? 'Set the relay gateway URL or select your own model in Settings.'
              : '请在设置中填写中转网关地址或选择自带 Key。'
            : settings.providerMode === 'custom'
              ? t.missingCustomFieldsHint
              : t.missingDeepseekKeyHint,
      });
      return;
    }
    if (ep.apiBaseUrl === 'builtin://official-relay') {
      const q = loadRelayQuotaSnapshot();
      setRelayQuota(q);
      setConnTestResult({
        ok: q.monthlyRemaining > 0 && !q.circuitOpen,
        latencyMs: 12,
        message:
          locale === 'en'
            ? `Official Free Relay ready (${q.monthlyRemaining}/${q.monthlyLimit} left this month)`
            : `官方免费通道已就绪（本月剩余 ${q.monthlyRemaining}/${q.monthlyLimit} 次）`,
      });
      return;
    }
    setIsTestingConn(true);
    setConnTestResult(null);
    try {
      const res = await testModelConnection(
        settings,
        locale,
        userPrefs.installClientId
      );
      if (res.relayQuota) {
        setRelayQuota(res.relayQuota);
        petBridge.emit({ type: 'RELAY_QUOTA_UPDATED', relayQuota: res.relayQuota });
      }
      setConnTestResult(res);
      if (res.ok && !latestMirrorRef.current.userPrefs.onboarding?.keyVerifiedAtMs) {
        recordOnboardingMilestone('key_verified');
      }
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

  const handleRunPerchSelfCheck = async () => {
    if (isCheckingPerch) return;
    setIsCheckingPerch(true);
    try {
      if (isTauriRuntime()) {
        const { invoke } = await import('@tauri-apps/api/core');
        const report = await invoke<PerchSelfCheckReport>(
          'diagnose_and_heal_perch',
          { autoEnableIfPaused: true }
        );
        setPerchDiagReport(report);
        const refreshed = await invoke<PerchSettingsStatus>(
          'get_perch_settings'
        ).catch(() => null);
        if (refreshed) setPerchStatus(refreshed);
      } else {
        setPerchDiagReport({
          trigger: 'manual_ui',
          anomalyCode: 'healthy_perched',
          outcome: 'already_healthy',
          perchedAfter: true,
          targetApp: 'BrowserPreview',
          targetPid: null,
          targetSource: 'preview_stub',
          actionsTaken: ['browser_preview_noop'],
          userHintZh: '当前为网页预览模式；桌面原生运行时将自动检测并修复外部输入框伴读状态。',
          userHintEn:
            'Browser preview mode; native desktop runtime will diagnose and heal external input-box perching.',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPerchDiagReport({
        trigger: 'manual_ui',
        anomalyCode: 'no_external_window',
        outcome: 'blocked_by_environment',
        perchedAfter: false,
        targetApp: null,
        targetPid: null,
        targetSource: null,
        actionsTaken: [],
        userHintZh: `自检执行异常：${msg}`,
        userHintEn: `Self-check failed: ${msg}`,
      });
    } finally {
      setIsCheckingPerch(false);
    }
  };

  const handlePasteFromClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        setRawInput(clip);
        setRestorableDraft(null);
        setErrorMsg(null);
        textareaRef.current?.focus();
      }
    } catch {
      textareaRef.current?.focus();
    }
  };

  const handleRestoreDraft = () => {
    if (!restorableDraft) return;
    setRawInput(restorableDraft);
    setRestorableDraft(null);
    setErrorMsg(null);
    textareaRef.current?.focus();
  };

  const handleUpdateMagicOptimize = (
    patch: Partial<MagicOptimizeSettings>
  ) => {
    const nextMagic: MagicOptimizeSettings = {
      ...userPrefs.magicOptimize,
      ...patch,
    };
    syncAllToDisk({ magicOptimize: nextMagic });
  };

  const handleCycleTriageMode = () => {
    const next: TriageMode =
      activeTriageMode === 'auto'
        ? 'on'
        : activeTriageMode === 'on'
          ? 'off'
          : 'auto';
    handleUpdateMagicOptimize({ triageMode: next });
  };

  const handleAppendMissingConstraints = () => {
    if (flagged || !missingHardTokens.length || !optimizedPrompt.trim()) return;
    const patched = appendMissingHardConstraints(
      optimizedPrompt,
      missingHardTokens,
      locale === 'en'
    );
    setOptimizedPrompt(patched);
    setMissingHardTokens([]);
    setCopied(false);
  };

  const handleGenerate = async () => {
    if (generatingRef.current) return;
    const cleanInput = rawInput.trim();
    if (!cleanInput) {
      setErrorMsg(t.emptyInputHint);
      textareaRef.current?.focus();
      return;
    }

    const ep = resolveActiveEndpoint(settings, userPrefs.installClientId);
    if (!ep.isComplete) {
      // 用户正要用功能：只弹“填密钥”这一步，填好测通后回到原输入。
      setErrorMsg(null);
      setConnTestResult(null);
      setOnboardingEntry('key');
      setShowHelpManual(false);
      setShowSettings(false);
      setShowOnboarding(true);
      return;
    }

    generatingRef.current = true;
    setIsGenerating(true);
    setShowModelQuickPopover(false);
    setRestorableDraft(null);
    setFlagged(null);
    setErrorMsg(null);
    setCopied(false);
    setOptimizedPrompt('');
    setTriageMeta(null);
    setMissingHardTokens([]);
    if (selectedRole === 'auto') {
      setLlmMatchedRole(null);
    } else {
      // 仅在显式非 auto 选择下记入 14 天衰减 Frecency，当前会话内不重排按钮防抖
      const nextShelf = recordExplicitRoleUsage(
        latestMirrorRef.current.roleShelf,
        selectedRole
      );
      setRoleShelf(nextShelf);
      saveRoleShelfState(nextShelf);
      syncAllToDisk({ roleShelf: nextShelf });
    }

    let finalExpertId: ExpertId = effectiveRole.id;
    onThinkingStart?.(finalExpertId);

    try {
      const finalPrompt = await runRolePromptOptimization({
        rawInput: cleanInput,
        isAutoRole: selectedRole === 'auto',
        thinkingMode: activeThinkingMode,
        triageMode: activeTriageMode,
        role: effectiveRole,
        allRoles,
        locale,
        settings,
        clientId: userPrefs.installClientId,
        idempotencyKey: generateIdempotencyKey(),
        scene: 'panel_optimize',
        onRelayQuotaUpdated: (q) => {
          setRelayQuota(q);
          petBridge.emit({ type: 'RELAY_QUOTA_UPDATED', relayQuota: q });
        },
        onRoleMatched: (roleId, roleTitle) => {
          const resolved = resolvePersona(roleId, customRoles);
          finalExpertId = resolved.id;
          setLlmMatchedRole({
            id: resolved.id,
            title: roleTitle || getPersonaRoleTitle(resolved, locale),
          });
          onThinkingStart?.(resolved.id);
        },
        onTriageResolved: (meta) => {
          setTriageMeta(meta);
        },
        onFidelityAudit: (missing) => {
          setMissingHardTokens(missing);
        },
        onUpdate: (partial) => {
          setOptimizedPrompt(partial);
        },
      });
      setOptimizedPrompt(finalPrompt);
      const exemption = detectExemptionReason(cleanInput);
      if (!isGenerativeMediaRole(finalExpertId) && (!exemption || exemption === 'short_clear')) {
        const changes = auditConstraintChanges(cleanInput, finalPrompt);
        if (changes.length) setFlagged({ original: cleanInput, changes });
      }
      triggerInteractionSfx('optimize_done');
      onOptimizeDone?.(finalExpertId);
      lastLocalInputAtRef.current = Date.now();
      void recordNativeStarOptimizeSuccess(latestMirrorRef.current.userPrefs)
        .then((nextStar) => {
          setUserPrefs((prev) => ({ ...prev, star_prompt: nextStar }));
          petBridge.emit({ type: 'STAR_PROMPT_UPDATED', starPrompt: nextStar });
        })
        .catch((err) => {
          console.warn('[star] failed to record optimize count:', err);
        });
      if (!latestMirrorRef.current.userPrefs.onboarding?.firstOptimizeAtMs) {
        recordOnboardingMilestone('first_optimize');
      }
    } catch (err) {
      const rawErr = err instanceof Error ? err.message : String(err);
      const exhaustion = classifyRelayExhaustionError(rawErr);
      if (exhaustion) {
        const gentle = formatGentleRelayNudgeBubble(exhaustion, locale);
        setErrorMsg(gentle);
        const refreshed = loadRelayQuotaSnapshot();
        setRelayQuota(refreshed);
        petBridge.emit({
          type: 'COMPANION_GREET_FLASH',
          bubbleText: gentle,
        });
      } else {
        setErrorMsg(rawErr);
      }
    } finally {
      generatingRef.current = false;
      setIsGenerating(false);
    }
  };

  // 引导里的“先试一次”：固定用通用角色 + 直出、关闭梳理，只在这一次生效，不改用户偏好。
  const handleRunOnboardingPractice = async (
    text: string,
    onUpdate: (partial: string) => void
  ): Promise<string> => {
    if (generatingRef.current) {
      throw new Error(t.onboardingPracticeBusy);
    }
    generatingRef.current = true;
    try {
      const result = await runRolePromptOptimization({
        rawInput: text,
        isAutoRole: false,
        thinkingMode: 'direct',
        triageMode: 'off',
        role: BUILTIN_EXPERT_PERSONAS.general_structurer,
        allRoles,
        locale,
        settings,
        clientId: userPrefs.installClientId,
        idempotencyKey: generateIdempotencyKey(),
        scene: 'onboarding_practice',
        onRelayQuotaUpdated: (q) => {
          setRelayQuota(q);
          petBridge.emit({ type: 'RELAY_QUOTA_UPDATED', relayQuota: q });
        },
        onUpdate,
      });
      triggerInteractionSfx('optimize_done');
      if (!latestMirrorRef.current.userPrefs.onboarding?.firstOptimizeAtMs) {
        recordOnboardingMilestone('first_optimize');
      }
      return result;
    } finally {
      generatingRef.current = false;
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
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('copy_prompt_to_clipboard', { text });
      } else {
        await navigator.clipboard.writeText(text);
      }

      setCopied(true);
      setRestorableDraft(null);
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
    setShowRoleMorePopover(false);
    setEditingRoleId(null);
    setRoleNameDraft('');
    setRoleSpecDraft('');
    setRoleKeywordsDraft('');
    setRoleColorDraft(CUSTOM_COLOR_SWATCHES[0]);
    setShowRoleEditor(true);
  };

  const openEditCustomRoleModal = (role: ExpertPersona) => {
    setShowRoleMorePopover(false);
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
    syncAllToDisk({ customRoles: nextList });
    setSelectedRole(built.id);
    setManualThinkingOverride(null);
    setLlmMatchedRole(null);
    setShowRoleEditor(false);
    petBridge.emit({ type: 'PERSONAS_UPDATED' });
  };

  const handleDeleteCustomRole = () => {
    if (!editingRoleId) return;
    const nextList = customRoles.filter((r) => r.id !== editingRoleId);
    setCustomRoles(nextList);
    saveCustomPersonas(nextList);
    syncAllToDisk({ customRoles: nextList });
    if (selectedRole === editingRoleId) {
      setSelectedRole('auto');
      setManualThinkingOverride(null);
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

  const handleApplyMagicShortcut = async () => {
    const trimmed = magicShortcutInput.trim();
    if (!trimmed) return;
    if (!isTauriRuntime()) {
      handleUpdateMagicOptimize({ shortcut: trimmed });
      setMagicShortcutSavedTip(true);
      window.setTimeout(() => setMagicShortcutSavedTip(false), 1800);
      return;
    }
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const res = await invoke<{ shortcut: string }>('update_magic_shortcut', {
        shortcut: trimmed,
      });
      const canonical = res?.shortcut || trimmed;
      setMagicShortcutInput(canonical);
      handleUpdateMagicOptimize({ shortcut: canonical });
      setMagicShortcutSavedTip(true);
      window.setTimeout(() => setMagicShortcutSavedTip(false), 1800);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, textarea, a, label')) return;
    onHeaderDragStart?.(e);
  };

  const activeEndpoint = resolveActiveEndpoint(settings, userPrefs.installClientId);
  const activeAccent = effectiveRole.accentHex;
  const activeBorder = effectiveRole.accentBorder;
  const activeSoftBg = effectiveRole.accentSoftBg;

  const needsInlineDeepseekKey =
    settings.providerMode === 'deepseek' &&
    !settings.deepseekApiKey.trim() &&
    !showSettings &&
    !showHelpManual;
  const needsInlineCustomPrompt =
    settings.providerMode === 'custom' &&
    !activeEndpoint.isComplete &&
    !showSettings &&
    !showHelpManual;

  const roleBadgeTooltip = useMemo(() => {
    if (selectedRole === 'auto') {
      if (isGenerating && !llmMatchedRole) {
        return t.autoMatchingBadge;
      }
      const fullTitle =
        llmMatchedRole?.title || getPersonaRoleTitle(effectiveRole, locale);
      return `${t.autoMatchedPrefix}${fullTitle}`;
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

  const roleBadgeText = useMemo(() => {
    if (selectedRole === 'auto') {
      if (isGenerating && !llmMatchedRole) {
        return t.autoMatchingBadge;
      }
      return `✦ ${getPersonaLabel(effectiveRole, locale)}`;
    }
    return getPersonaLabel(effectiveRole, locale);
  }, [
    selectedRole,
    isGenerating,
    llmMatchedRole,
    effectiveRole,
    locale,
    t.autoMatchingBadge,
  ]);

  const masterVolumePct = Math.round(userPrefs.audio.interactionVolume * 100);
  const currentToneMode: TypingToneMode =
    userPrefs.audio.typingToneMode ?? 'pebble';
  const currentPieceId: PianoPieceId =
    userPrefs.audio.pianoPiece ?? 'fur_elise';
  const isMelodicMode =
    currentToneMode === 'piano' || currentToneMode === 'music_box';
  const activePieceMeta = findRepertoirePiece(currentPieceId);

  const filteredPieces = useMemo(
    () => filterRepertoirePieces(songQuery, songCategory),
    [songQuery, songCategory]
  );

  const quickToolbarToneText = useMemo(() => {
    if (!userPrefs.audio.enabled || !userPrefs.audio.typingSoundEnabled) {
      return locale === 'en' ? 'Muted' : '静音';
    }
    if (isMelodicMode) {
      return formatActivePieceLabel(currentPieceId, locale);
    }
    if (currentToneMode === 'chord_flow') {
      return locale === 'en' ? 'Chord' : '和弦琴';
    }
    return locale === 'en' ? 'Pebble' : '石子音';
  }, [
    userPrefs.audio.enabled,
    userPrefs.audio.typingSoundEnabled,
    isMelodicMode,
    currentPieceId,
    currentToneMode,
    locale,
  ]);

  const triageChipLabel =
    activeTriageMode === 'on'
      ? t.triageChipOn
      : activeTriageMode === 'off'
        ? t.triageChipOff
        : t.triageChipAuto;

  const showSection = (id: Exclude<SettingsTabId, 'all'>) =>
    settingsTab === 'all' || settingsTab === id;

  const relayExhaustedNow = isRelayQuotaExhausted(relayQuota);

  const errorExhaustionKind = useMemo(
    () =>
      settings.providerMode === 'official_relay' && errorMsg
        ? resolveRelayExhaustionKind(null, errorMsg)
        : null,
    [settings.providerMode, errorMsg]
  );

  const activePanelExhaustionCallout = useMemo(() => {
    if (settings.providerMode !== 'official_relay') return null;
    if (!resolveActiveEndpoint(settings, userPrefs.installClientId).isComplete) {
      return null;
    }
    return buildRelayExhaustionCallout({
      settings,
      quota: relayQuota,
      explicitErrorOrKind: errorMsg,
      clientId: userPrefs.installClientId,
      locale,
    });
  }, [settings, relayQuota, errorMsg, userPrefs.installClientId, locale]);

  const officialRelayCardExhaustion = useMemo(
    () =>
      buildRelayExhaustionCallout({
        settings,
        quota: relayQuota,
        clientId: userPrefs.installClientId,
        locale,
      }),
    [settings, relayQuota, userPrefs.installClientId, locale]
  );

  const relayGovernanceDisclosure = useMemo(
    () =>
      buildOfficialRelayGovernanceDisclosure({
        quota: relayQuota,
        anchorStatus: deviceAnchorStatus,
        fallbackClientId: userPrefs.installClientId,
        locale,
      }),
    [relayQuota, deviceAnchorStatus, userPrefs.installClientId, locale]
  );

  const lowQuotaNudgeEval = useMemo(
    () =>
      evaluateLowRelayQuotaNudge({
        settings,
        relayQuota,
        clientId: userPrefs.installClientId,
        guides: progressiveGuides,
        isGenerating,
      }),
    [settings, relayQuota, userPrefs.installClientId, progressiveGuides, isGenerating]
  );

  const whatsNewUpgradeDecision = useMemo(
    () =>
      prefsHydrated
        ? evaluateWhatsNewUpgradeState({
            prefs: {
              ...userPrefs,
              clientProfile: {
                ...(userPrefs.clientProfile ?? {}),
                progressiveGuides,
              },
            },
            currentVersion: appVersion,
          })
        : { kind: 'already_seen' as const, eligible: false, nextGuides: progressiveGuides },
    [prefsHydrated, userPrefs, progressiveGuides, appVersion]
  );

  const whatsNewPanelIdleReady =
    rawInput.trim().length === 0 ||
    Date.now() - lastLocalInputAtRef.current >= PROGRESSIVE_BUBBLE_MIN_IDLE_MS;

  const activeContextualGuide = resolveActivePanelContextualGuide({
    showSettings,
    showHelpManual,
    showOnboarding,
    isGenerating,
    deepTipActive: showDeepModeFirstTip,
    lowQuotaShouldShow: lowQuotaNudgeEval.shouldShow,
    whatsNewEligible: whatsNewUpgradeDecision.eligible,
    whatsNewIdleReady: whatsNewPanelIdleReady,
  });

  const depthShortcutDisplay = isMac ? '⌘D' : 'Ctrl+D';

  return (
    <div
      ref={panelRef}
      className={`sena-glass-panel ${
        showSettings || showHelpManual ? 'is-settings-mode' : ''
      }`}
      style={{
        ['--role-accent' as string]: activeAccent,
        ['--role-border' as string]: activeBorder,
        ['--role-soft-bg' as string]: activeSoftBg,
      }}
    >
      {review && <PromptReviewDialog review={review} locale={locale} onDismiss={() => setReview(null)} />}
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
          {showHelpManual ? (
            <>
              <button
                type="button"
                className="sena-back-pill"
                onClick={() => setShowHelpManual(false)}
              >
                <ArrowLeft size={12} />
                <span>{t.settingsBackBtn}</span>
              </button>
              <span className="sena-title">{t.helpManualTitle}</span>
            </>
          ) : showSettings ? (
            <>
              <button
                type="button"
                className="sena-back-pill"
                onClick={() => setShowSettings(false)}
              >
                <ArrowLeft size={12} />
                <span>{t.settingsBackBtn}</span>
              </button>
              <span className="sena-title">{t.settingsHubTitle}</span>
              <span className="sena-version-pill">v{appVersion}</span>
            </>
          ) : showOnboarding ? (
            <>
              <Sparkles size={14} color={activeAccent} />
              <span className="sena-title">
                {onboardingEntry === 'key' ? t.panelTitle : t.onboardingTitle}
              </span>
            </>
          ) : (
            <>
              <Sparkles size={14} color={activeAccent} />
              <span className="sena-title">{t.panelTitle}</span>
            </>
          )}
        </div>

        <div className="sena-header-actions">
          <button
            type="button"
            className={`sena-icon-btn ${showHelpManual ? 'is-active' : ''}`}
            data-testid="topbar-help-manual-btn"
            onClick={() => {
              setShowModelQuickPopover(false);
              setShowRoleMorePopover(false);
              setHelpManualInitialTab('core');
              setShowHelpManual((open) => {
                const next = !open;
                if (next) {
                  setShowSettings(false);
                }
                return next;
              });
            }}
            title={t.helpManualTip}
            aria-label={t.helpManualTip}
            aria-pressed={showHelpManual}
          >
            <HelpCircle size={14} />
          </button>
          <button
            type="button"
            className="sena-lang-btn"
            onClick={handleToggleLocale}
            title="切换语言 / Switch Language"
            aria-label="切换语言 / Switch Language"
          >
            {t.langToggleLabel}
          </button>
          <button
            type="button"
            className={`sena-icon-btn ${showSettings ? 'is-active' : ''}`}
            onClick={() => {
              setShowModelQuickPopover(false);
              setShowHelpManual(false);
              if (!showSettings) {
                setInspectingProviderMode(INITIAL_INSPECTING_CHANNEL_MODE);
                setSettingsTab('all');
              }
              setShowSettings((s) => !s);
            }}
            title={t.settingsTip}
            aria-label={t.settingsTip}
            aria-pressed={showSettings}
          >
            <Settings size={14} />
          </button>
          <button
            type="button"
            className={`sena-icon-btn ${pinned ? 'is-active' : ''}`}
            onClick={onTogglePin}
            title={pinned ? t.unpinTip : t.pinTip}
            aria-label={pinned ? t.unpinTip : t.pinTip}
            aria-pressed={pinned}
          >
            <Pin size={14} />
          </button>
          <button
            type="button"
            className="sena-icon-btn"
            onClick={onClose}
            title={t.closeTip}
            aria-label={t.closeTip}
          >
            <X size={15} />
          </button>
        </div>
      </header>

      {/* 2. 浅层帮助手册 / 三步极简首启引导 / 偏好设置中心 */}
      {showHelpManual ? (
        <HelpCheatSheetDrawer
          t={t}
          locale={locale}
          isMac={isMac}
          panelShortcut={shortcutInput}
          magicShortcut={userPrefs.magicOptimize.shortcut || magicShortcutInput}
          appVersion={appVersion}
          initialTab={helpManualInitialTab}
          onTabViewed={(tabId) => {
            if (
              tabId === 'whats_new' &&
              whatsNewUpgradeDecision.eligible
            ) {
              commitProgressiveGuides(
                acknowledgeWhatsNewVersion(progressiveGuides, appVersion)
              );
            }
          }}
          onReplayOnboarding={() => {
            setShowHelpManual(false);
            setShowSettings(false);
            setOnboardingExhaustionKind(null);
            setOnboardingEntry('full');
            setShowOnboarding(true);
          }}
        />
      ) : showOnboarding && !showSettings ? (
        <OnboardingWizard
          key={`${onboardingEntry}:${onboardingExhaustionKind ?? 'none'}`}
          t={t}
          locale={locale}
          entry={onboardingEntry}
          isMac={isMac}
          magicShortcut={userPrefs.magicOptimize.shortcut || magicShortcutInput}
          settings={settings}
          relayQuota={relayQuota}
          exhaustionKind={onboardingExhaustionKind}
          clientId={userPrefs.installClientId}
          hasModelConfig={
            resolveActiveEndpoint(settings, userPrefs.installClientId).isComplete
          }
          audio={userPrefs.audio}
          perchStatus={perchStatus}
          isTestingConn={isTestingConn}
          connTestResult={connTestResult}
          onUpdateModelSettings={updateAndPersistSettings}
          onTestConnection={handleTestConnection}
          onRunPractice={handleRunOnboardingPractice}
          onUpdateAudio={handleUpdateAudio}
          onSelectToneMode={handleSelectTypingToneMode}
          onToggleAutoPerch={handleToggleAutoPerch}
          onGrantAccessibility={handleGrantAccessibility}
          onOpenExternal={(url) => void openUpdateFallbackUrl(url)}
          onQuickSwitchReadyByok={(mode) => {
            setOnboardingExhaustionKind(null);
            setShowOnboarding(false);
            handleQuickSwitchFromPopover(mode);
          }}
          onOpenSettings={() => {
            const target = resolvePreferredByokTarget(
              settings,
              locale,
              userPrefs.installClientId
            );
            setOnboardingExhaustionKind(null);
            handleFinishOnboarding('skipped');
            openModelSettingsCard(target.targetMode);
          }}
          onSkip={() => {
            setOnboardingExhaustionKind(null);
            handleFinishOnboarding('skipped');
          }}
          onComplete={() => {
            setOnboardingExhaustionKind(null);
            handleFinishOnboarding('completed');
          }}
          onCloseKeyOnly={() => {
            setOnboardingExhaustionKind(null);
            setShowOnboarding(false);
          }}
        />
      ) : showSettings ? (
        <div className="sena-settings-hub">
          {/* 顶部吸顶 5 分栏导航 */}
          <nav
            className="sena-settings-nav"
            aria-label={t.settingsHubTitle}
          >
            {(
              [
                ['all', t.settingsTabAll],
                ['sound', t.settingsTabSound],
                ['model', t.settingsTabModel],
                ['pet', t.settingsTabPet],
                ['system', t.settingsTabSystem],
              ] as Array<[SettingsTabId, string]>
            ).map(([tabKey, tabLabel]) => (
              <button
                key={tabKey}
                type="button"
                className={`sena-settings-nav-pill ${
                  settingsTab === tabKey ? 'is-active' : ''
                }`}
                onClick={() => setSettingsTab(tabKey)}
              >
                {tabLabel}
              </button>
            ))}
          </nav>

          <div className="sena-settings-scroll">
            {showStarSettingsBanner && (
              <div
                className="sena-star-settings-banner"
                role="region"
                data-testid="settings-star-prompt-banner"
              >
                <div className="sena-star-settings-banner-row">
                  <div className="sena-star-settings-banner-text">
                    {t.starPromptCopy(activeStarPrompt.optimize_count)}
                  </div>
                  <button
                    type="button"
                    className="sena-star-bubble-close"
                    style={{ position: 'static', flexShrink: 0 }}
                    aria-label={t.starPromptLaterTip}
                    title={t.starPromptLaterTip}
                    onClick={() => handleStarPromptUiAction('dismiss_later')}
                  >
                    ×
                  </button>
                </div>
                <div className="sena-star-settings-banner-actions">
                  <button
                    type="button"
                    className="sena-star-btn-secondary"
                    onClick={() => handleStarPromptUiAction('dismiss_forever')}
                  >
                    {t.starPromptNeverBtn}
                  </button>
                  <button
                    type="button"
                    className="sena-star-btn-primary"
                    style={{ flex: '0 0 auto', padding: '4px 10px' }}
                    onClick={() => handleStarPromptUiAction('open_star')}
                  >
                    {t.starPromptGoBtn}
                  </button>
                </div>
              </div>
            )}
            {pendingUpdate && (
              <UpdateBanner
                t={t}
                locale={locale}
                update={pendingUpdate}
                isInstalling={isInstallingUpdate}
                progress={updateProgress}
                installResult={updateInstallResult}
                onInstall={() => void handleInstallPendingUpdate()}
                onDismissOptional={() => {
                  dismissOptionalUpdateVersion(pendingUpdate.version);
                  setPendingUpdate(null);
                  setUpdateInstallResult(null);
                }}
                onOpenManualDownload={(url) => void openUpdateFallbackUrl(url)}
              />
            )}

            {/* 分区 A：🎵 敲击音效与 17 首世界名曲曲库 */}
            {showSection('sound') && (
              <section className="sena-settings-card">
                <div className="sena-settings-card-head">
                  <div className="sena-settings-card-title">
                    <Music size={13} color={activeAccent} />
                    <span>{t.settingsSoundSectionTitle}</span>
                  </div>
                  {userPrefs.audio.enabled && (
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
                          handleUpdateAudio({
                            interactionVolume: v,
                            typingVolume: Math.round(v * 72) / 100,
                          });
                        }}
                        className="sena-volume-slider"
                      />
                      <span className="sena-volume-pct">
                        {masterVolumePct}%
                      </span>
                    </div>
                  )}
                </div>

                <div className="sena-switch-stack">
                  <label className="sena-switch-row is-compact">
                    <span className="sena-switch-title">
                      {t.sfxMasterToggleLabel}
                    </span>
                    <input
                      type="checkbox"
                      className="sena-switch-input"
                      checked={userPrefs.audio.enabled}
                      onChange={(e) =>
                        handleUpdateAudio({ enabled: e.target.checked })
                      }
                    />
                  </label>

                  {userPrefs.audio.enabled && (
                    <label className="sena-switch-row is-compact">
                      <span className="sena-switch-title">
                        {t.sfxTypingToggleLabel}
                      </span>
                      <input
                        type="checkbox"
                        className="sena-switch-input"
                        checked={userPrefs.audio.typingSoundEnabled}
                        onChange={(e) =>
                          handleUpdateAudio({
                            typingSoundEnabled: e.target.checked,
                          })
                        }
                      />
                    </label>
                  )}
                </div>

                {userPrefs.audio.enabled &&
                  userPrefs.audio.typingSoundEnabled && (
                    <div className="sena-tone-explorer">
                      <div
                        className="sena-tone-cards-grid"
                        role="group"
                        aria-label={t.sfxToneModeLabel}
                      >
                        {(
                          [
                            [
                              'pebble',
                              '🪨',
                              t.sfxTonePebbleShort,
                              t.sfxTonePebbleSub,
                            ],
                            [
                              'piano',
                              '🎹',
                              t.sfxTonePianoShort,
                              t.sfxTonePianoSub,
                            ],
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
                        ).map(([modeKey, emoji, titleText, subText]) => {
                          const isCurrent = currentToneMode === modeKey;
                          return (
                            <button
                              key={modeKey}
                              type="button"
                              className={`sena-tone-card ${
                                isCurrent ? 'is-active' : ''
                              }`}
                              onClick={() => handleSelectTypingToneMode(modeKey)}
                            >
                              <span className="sena-tone-emoji" aria-hidden="true">
                                {emoji}
                              </span>
                              <span className="sena-tone-card-body">
                                <span className="sena-tone-card-title">
                                  {titleText}
                                </span>
                                <span className="sena-tone-card-sub">
                                  {subText}
                                </span>
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <div>
                        <CollapsibleHintTrigger
                          hintId="sfx-tone-hint"
                          open={Boolean(openHints['sfx-tone-hint'])}
                          onToggle={() => toggleHint('sfx-tone-hint')}
                          label={t.hintToneDetail}
                          ariaLabel={
                            openHints['sfx-tone-hint']
                              ? t.hintCollapseInfo
                              : `${t.hintMoreInfo}: ${t.hintToneDetail}`
                          }
                        />
                        <CollapsibleHintBody
                          hintId="sfx-tone-hint"
                          open={Boolean(openHints['sfx-tone-hint'])}
                        >
                          <p className="sena-sfx-mode-hint">
                            {currentToneMode === 'piano'
                              ? t.sfxTonePianoHint
                              : currentToneMode === 'music_box'
                                ? t.sfxToneMusicBoxHint
                                : currentToneMode === 'chord_flow'
                                  ? t.sfxToneChordFlowHint
                                  : t.sfxTonePebbleHint}
                          </p>
                        </CollapsibleHintBody>
                      </div>

                      {isMelodicMode && (
                        <div className="sena-repertoire-panel">
                          <div className="sena-now-playing-bar">
                            <div className="sena-now-playing-info">
                              <span className="sena-now-playing-dot" />
                              <span className="sena-now-playing-text">
                                {currentPieceId === 'auto_cycle'
                                  ? t.sfxAutoCycleActiveDesc
                                  : activePieceMeta
                                    ? `${
                                        locale === 'en'
                                          ? activePieceMeta.titleEn
                                          : activePieceMeta.titleZh
                                      } · ${
                                        locale === 'en'
                                          ? activePieceMeta.composerEn
                                          : activePieceMeta.composerZh
                                      }`
                                    : formatActivePieceLabel(
                                        currentPieceId,
                                        locale
                                      )}
                              </span>
                            </div>
                            <div className="sena-now-playing-actions">
                              <button
                                type="button"
                                className="sena-mini-pill-btn"
                                onClick={handleAuditionCurrent}
                              >
                                <Play size={10} />
                                <span>{t.sfxAuditionBtn}</span>
                              </button>
                              <button
                                type="button"
                                className={`sena-mini-pill-btn ${
                                  currentPieceId === 'auto_cycle'
                                    ? 'is-active'
                                    : ''
                                }`}
                                onClick={() =>
                                  handleSelectRepertoirePiece(
                                    currentPieceId === 'auto_cycle'
                                      ? lastManualPiece
                                      : 'auto_cycle'
                                  )
                                }
                              >
                                <Shuffle size={10} />
                                <span>{t.sfxAutoCycleShort}</span>
                              </button>
                            </div>
                          </div>

                          <div className="sena-song-search-box">
                            <Search size={12} className="sena-song-search-icon" />
                            <input
                              ref={songSearchInputRef}
                              type="text"
                              value={songQuery}
                              onChange={(e) => setSongQuery(e.target.value)}
                              onKeyDown={(e) => {
                                if (
                                  e.key === 'Enter' &&
                                  filteredPieces.length > 0
                                ) {
                                  e.preventDefault();
                                  handleSelectRepertoirePiece(
                                    filteredPieces[0].id
                                  );
                                }
                              }}
                              placeholder={t.sfxSearchPlaceholder}
                              className="sena-song-search-input"
                            />
                            {songQuery ? (
                              <button
                                type="button"
                                className="sena-song-search-clear"
                                onClick={() => {
                                  setSongQuery('');
                                  songSearchInputRef.current?.focus();
                                }}
                                aria-label={t.clearBtn}
                              >
                                <X size={11} />
                              </button>
                            ) : (
                              <span className="sena-song-count-badge">
                                {filteredPieces.length}/{REPERTOIRE_PIECES.length}
                              </span>
                            )}
                          </div>

                          <div className="sena-song-cat-row">
                            {(
                              [
                                ['all', t.sfxCatAll],
                                ['lively', `⚡ ${t.sfxCatLively}`],
                                ['serene', `🌙 ${t.sfxCatSerene}`],
                                ['lyrical', `🌸 ${t.sfxCatLyrical}`],
                                ['joyful', `☀️ ${t.sfxCatJoyful}`],
                              ] as Array<[RepertoireCategory, string]>
                            ).map(([catId, catLabel]) => (
                              <button
                                key={catId}
                                type="button"
                                className={`sena-song-cat-chip ${
                                  songCategory === catId ? 'is-active' : ''
                                }`}
                                onClick={() => setSongCategory(catId)}
                              >
                                {catLabel}
                              </button>
                            ))}
                          </div>

                          {filteredPieces.length === 0 ? (
                            <div className="sena-song-empty">
                              <span>{t.sfxEmptySearchHint}</span>
                              <button
                                type="button"
                                className="sena-text-link"
                                onClick={() => {
                                  setSongQuery('');
                                  setSongCategory('all');
                                }}
                              >
                                {t.sfxResetFilterBtn}
                              </button>
                            </div>
                          ) : (
                            <div
                              className="sena-song-list"
                              role="listbox"
                              aria-label={t.sfxPianoPieceLabel}
                            >
                              {filteredPieces.map((piece) => {
                                const isSel = currentPieceId === piece.id;
                                return (
                                  <button
                                    key={piece.id}
                                    type="button"
                                    role="option"
                                    aria-selected={isSel}
                                    className={`sena-song-row ${
                                      isSel ? 'is-selected' : ''
                                    }`}
                                    onClick={() =>
                                      handleSelectRepertoirePiece(piece.id)
                                    }
                                  >
                                    <div className="sena-song-row-main">
                                      <span className="sena-song-title">
                                        {locale === 'en'
                                          ? piece.titleEn
                                          : piece.titleZh}
                                      </span>
                                      <span className="sena-song-composer">
                                        {locale === 'en'
                                          ? piece.composerEn
                                          : piece.composerZh}
                                      </span>
                                    </div>
                                    <div className="sena-song-row-meta">
                                      <span className="sena-song-tag">
                                        {locale === 'en'
                                          ? piece.tagEn
                                          : piece.tagZh}
                                      </span>
                                      {isSel ? (
                                        <Check
                                          size={12}
                                          color="var(--role-accent)"
                                        />
                                      ) : (
                                        <Play
                                          size={10}
                                          className="sena-song-hover-play"
                                        />
                                      )}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
              </section>
            )}

            {/* 分区 B：🤖 模型接口设置（纵向三通道解耦状态卡 + 失败回滚锁） */}
            {showSection('model') && (
              <section
                className="sena-settings-card"
                data-testid="settings-model-cards-section"
              >
                <div className="sena-settings-card-head">
                  <div className="sena-settings-card-title">
                    <Cpu size={13} color={activeAccent} />
                    <span>{t.apiSettingsTitle}</span>
                  </div>
                  <CollapsibleHintTrigger
                    hintId="model-scope-privacy"
                    open={Boolean(openHints['model-scope-privacy'])}
                    onToggle={() => toggleHint('model-scope-privacy')}
                    label={t.hintScopeAndPrivacy}
                    ariaLabel={
                      openHints['model-scope-privacy']
                        ? t.hintCollapseInfo
                        : `${t.hintMoreInfo}: ${t.hintScopeAndPrivacy}`
                    }
                  />
                </div>

                <CollapsibleHintBody
                  hintId="model-scope-privacy"
                  open={Boolean(openHints['model-scope-privacy'])}
                >
                  <p style={{ margin: '0 0 4px' }}>{t.modelCardInspectHint}</p>
                  <p style={{ margin: '0 0 4px' }}>
                    {t.modelQuickScopeHint(magicShortcutDisplay)}
                  </p>
                  <p style={{ margin: 0 }}>
                    🛡️ {t.officialRelayPrivacyStatement}
                  </p>
                </CollapsibleHintBody>

                <div className="sena-channel-cards-stack">
                  {channelView.orderedChannels.map((ch) => {
                    const cardTestRes = cardTestResultByMode[ch.mode] ?? null;
                    const hasRollbackLock = Boolean(
                      cardRollbackLockByMode[ch.mode]
                    );
                    const isVerifyingCard = verifyingProviderMode === ch.mode;

                    return (
                      <div
                        key={ch.mode}
                        className={`sena-channel-card ${
                          ch.isActive ? 'is-active-channel' : ''
                        } ${ch.isInspecting ? 'is-expanded' : ''} is-dot-${
                          ch.cardDotTone
                        }`}
                        data-testid={`channel-card-${ch.mode}`}
                      >
                        <div
                          className="sena-channel-card-header"
                          role="button"
                          tabIndex={0}
                          aria-expanded={ch.isInspecting}
                          onClick={() =>
                            setInspectingProviderMode((cur) =>
                              toggleInspectChannelCard(cur, ch.mode)
                            )
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setInspectingProviderMode((cur) =>
                                toggleInspectChannelCard(cur, ch.mode)
                              );
                            }
                          }}
                        >
                          <div className="sena-channel-head-left">
                            <span
                              className={`sena-health-dot is-${ch.cardDotTone}`}
                              aria-hidden="true"
                            />
                            <div className="sena-channel-head-copy">
                              <div className="sena-channel-title-row">
                                <span className="sena-channel-title">
                                  {ch.title}
                                </span>
                                {ch.isDirty && (
                                  <span className="sena-channel-dirty-tag">
                                    {t.modelCardDraftUnsavedTag}
                                  </span>
                                )}
                              </div>
                              <span className="sena-channel-summary">
                                {ch.summaryText}
                              </span>
                            </div>
                          </div>

                          <div className="sena-channel-head-right">
                            <span
                              className={`sena-channel-status-badge is-${ch.cardDotTone}`}
                            >
                              {ch.badgeText}
                            </span>
                            {!ch.isInspecting &&
                              ch.canQuickSwitch &&
                              !ch.isDirty && (
                                <button
                                  type="button"
                                  className="sena-quick-switch-btn"
                                  disabled={isGenerating}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleActivateCommittedCard(ch.mode);
                                  }}
                                >
                                  {t.modelCardSetActiveBtn}
                                </button>
                              )}
                            <ChevronDown
                              size={12}
                              className={`sena-more-chevron ${
                                ch.isInspecting ? 'is-open' : ''
                              }`}
                            />
                          </div>
                        </div>

                        {ch.isInspecting && (
                          <div className="sena-channel-card-body">
                            {ch.mode === 'official_relay' ? (
                              <>
                                <div className="sena-relay-ready-head">
                                  <div className="sena-relay-quota-pills">
                                    <span className="sena-relay-quota-pill">
                                      {t.officialRelayQuotaBadge
                                        .replace(
                                          '{remaining}',
                                          String(relayQuota.monthlyRemaining)
                                        )
                                        .replace(
                                          '{limit}',
                                          String(relayQuota.monthlyLimit)
                                        )}
                                    </span>
                                    <span className="sena-relay-daily-pill">
                                      {relayGovernanceDisclosure.dailyQuotaBadge}
                                    </span>
                                  </div>
                                  <CollapsibleHintTrigger
                                    hintId="relay-rules-quota"
                                    open={Boolean(openHints['relay-rules-quota'])}
                                    onToggle={() => toggleHint('relay-rules-quota')}
                                    label={t.hintRulesAndQuota}
                                    ariaLabel={
                                      openHints['relay-rules-quota']
                                        ? t.hintCollapseInfo
                                        : `${t.hintMoreInfo}: ${t.hintRulesAndQuota}`
                                    }
                                  />
                                </div>
                                <div
                                  className="sena-relay-quota-bar"
                                  aria-hidden="true"
                                >
                                  <span
                                    style={{
                                      width: `${Math.max(
                                        0,
                                        Math.min(
                                          100,
                                          Math.round(
                                            (relayQuota.monthlyRemaining /
                                              Math.max(
                                                1,
                                                relayQuota.monthlyLimit
                                              )) *
                                              100
                                          )
                                        )
                                      )}%`,
                                    }}
                                  />
                                </div>
                                {officialRelayCardExhaustion && (
                                  <div
                                    className="sena-exhaustion-callout sena-exhaustion-callout-compact"
                                    data-testid="settings-relay-exhaustion-callout"
                                  >
                                    <div className="sena-exhaustion-callout-head">
                                      <span className="sena-exhaustion-callout-title">
                                        {officialRelayCardExhaustion.headline}
                                      </span>
                                    </div>
                                    <div className="sena-exhaustion-callout-body">
                                      {officialRelayCardExhaustion.resetScheduleText}
                                    </div>
                                    <div className="sena-exhaustion-callout-actions">
                                      <button
                                        type="button"
                                        className="sena-primary-btn sena-exhaustion-byok-btn"
                                        onClick={() =>
                                          handleTriggerByokFallback(
                                            officialRelayCardExhaustion.ctaTargetMode
                                          )
                                        }
                                      >
                                        {officialRelayCardExhaustion.ctaLabel}
                                      </button>
                                    </div>
                                  </div>
                                )}
                                <div className="sena-field-group">
                                  <label>{t.officialRelayEndpointLabel}</label>
                                  <input
                                    type="text"
                                    value={modelDraft.relayBaseUrl}
                                    onChange={(e) =>
                                      handlePatchModelDraft('official_relay', {
                                        relayBaseUrl: e.target.value,
                                      })
                                    }
                                    placeholder={
                                      t.officialRelayEndpointPlaceholder
                                    }
                                    className="sena-text-input"
                                  />
                                </div>
                                <CollapsibleHintBody
                                  hintId="relay-rules-quota"
                                  open={Boolean(openHints['relay-rules-quota'])}
                                >
                                  <p style={{ margin: '0 0 6px' }}>
                                    {t.officialRelayCardSub}
                                  </p>
                                  <div
                                    className="sena-relay-governance-box"
                                    data-testid="official-relay-governance-box"
                                  >
                                    <div className="sena-relay-governance-title">
                                      {t.officialRelayGovernanceTitle}
                                    </div>
                                    <ul className="sena-relay-governance-list">
                                      <li>{relayGovernanceDisclosure.anchorSummaryLine}</li>
                                      <li>{relayGovernanceDisclosure.resetRuleLine}</li>
                                      <li>{relayGovernanceDisclosure.zeroLogAndByokLine}</li>
                                    </ul>
                                  </div>
                                </CollapsibleHintBody>
                              </>
                            ) : ch.mode === 'deepseek' ? (
                              <div className="sena-field-group">
                                <label>
                                  API Key ({DEFAULT_DEEPSEEK_MODEL})
                                </label>
                                <input
                                  ref={deepseekCardInputRef}
                                  type="password"
                                  value={modelDraft.deepseekApiKey}
                                  onChange={(e) =>
                                    handlePatchModelDraft('deepseek', {
                                      deepseekApiKey: e.target.value,
                                    })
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
                                      value={modelDraft.customModelName}
                                      onChange={(e) =>
                                        handlePatchModelDraft('custom', {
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
                                      value={modelDraft.customBaseUrl}
                                      onChange={(e) =>
                                        handlePatchModelDraft('custom', {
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
                                    ref={customCardInputRef}
                                    type="password"
                                    value={modelDraft.customApiKey}
                                    onChange={(e) =>
                                      handlePatchModelDraft('custom', {
                                        customApiKey: e.target.value,
                                      })
                                    }
                                    placeholder={t.apiKeyPlaceholder}
                                    className="sena-text-input"
                                  />
                                </div>
                              </>
                            )}

                            <div className="sena-channel-card-actions">
                              <button
                                type="button"
                                className="sena-mini-btn"
                                disabled={isVerifyingCard}
                                onClick={() =>
                                  void handleTestDraftOnly(ch.mode)
                                }
                              >
                                <Activity size={11} />
                                <span>
                                  {isVerifyingCard
                                    ? t.testingConnBtn
                                    : t.modelCardTestOnlyBtn}
                                </span>
                              </button>

                              {!ch.isActive ? (
                                ch.isDirty || !ch.isComplete ? (
                                  <button
                                    type="button"
                                    className="sena-mini-btn is-primary"
                                    disabled={isVerifyingCard || isGenerating}
                                    onClick={() =>
                                      void handleVerifyAndActivateCard(ch.mode)
                                    }
                                  >
                                    <span>
                                      {isVerifyingCard
                                        ? t.testingConnBtn
                                        : t.modelCardVerifyAndActivateBtn}
                                    </span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="sena-mini-btn is-primary"
                                    disabled={
                                      isVerifyingCard ||
                                      isGenerating ||
                                      (ch.mode === 'official_relay' &&
                                        relayExhaustedNow)
                                    }
                                    onClick={() =>
                                      handleActivateCommittedCard(ch.mode)
                                    }
                                  >
                                    <span>{t.modelCardActivateNowBtn}</span>
                                  </button>
                                )
                              ) : (
                                ch.isDirty && (
                                  <button
                                    type="button"
                                    className="sena-mini-btn is-primary"
                                    disabled={isVerifyingCard || isGenerating}
                                    onClick={() =>
                                      void handleVerifyAndActivateCard(ch.mode)
                                    }
                                  >
                                    <span>
                                      {isVerifyingCard
                                        ? t.testingConnBtn
                                        : t.modelCardSaveAndReverifyBtn}
                                    </span>
                                  </button>
                                )
                              )}

                              {ch.isDirty && (
                                <button
                                  type="button"
                                  className="sena-text-link"
                                  disabled={isVerifyingCard}
                                  onClick={() => handleRevertCardDraft(ch.mode)}
                                >
                                  {t.modelCardRevertDraftBtn}
                                </button>
                              )}

                              {hasRollbackLock && ch.isDraftComplete && (
                                <button
                                  type="button"
                                  className="sena-text-link"
                                  disabled={isGenerating}
                                  onClick={() =>
                                    handleForceActivateCard(ch.mode)
                                  }
                                >
                                  {t.modelCardForceActivateBtn}
                                </button>
                              )}
                            </div>

                            {cardTestRes && (
                              <div
                                className={`sena-conn-status ${
                                  cardTestRes.ok ? 'is-ok' : 'is-err'
                                }`}
                              >
                                {cardTestRes.message}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

              </section>
            )}

            {/* 分区 C：🐾 桌宠外观与伴随互动 */}
            {showSection('pet') && (
              <CompanionSettings
                t={t}
                locale={locale}
                activeExpert={effectiveRole.id}
              />
            )}

            {/* 分区 D1：✨ 10 秒主动魔法优化 */}
            {showSection('system') && (
              <section className="sena-settings-card sena-magic-settings-card">
                <div className="sena-settings-card-head">
                  <div className="sena-settings-card-title">
                    <Sparkles size={13} color={activeAccent} />
                    <span>{t.magicSectionTitle}</span>
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <CollapsibleHintTrigger
                      hintId="magic-rules-stats"
                      open={
                        openHints['magic-rules-stats'] ??
                        (userPrefs.magicOptimize.enabled &&
                          !userPrefs.magicOptimize.consentGranted)
                      }
                      onToggle={() =>
                        setOpenHints((prev) => {
                          const cur =
                            prev['magic-rules-stats'] ??
                            (userPrefs.magicOptimize.enabled &&
                              !userPrefs.magicOptimize.consentGranted);
                          return { ...prev, 'magic-rules-stats': !cur };
                        })
                      }
                      label={t.hintMagicRulesAndStats}
                      ariaLabel={t.hintMagicRulesAndStats}
                    />
                    <span className="sena-magic-shortcut-badge">
                      {userPrefs.magicOptimize.shortcut}
                    </span>
                  </div>
                </div>

                <div className="sena-switch-stack">
                  <label className="sena-switch-row">
                    <div className="sena-switch-copy">
                      <span className="sena-switch-title">
                        {t.magicEnableLabel}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      className="sena-switch-input"
                      checked={userPrefs.magicOptimize.enabled}
                      onChange={(e) =>
                        handleUpdateMagicOptimize({ enabled: e.target.checked })
                      }
                    />
                  </label>

                  <label className="sena-switch-row">
                    <div className="sena-switch-copy">
                      <span className="sena-switch-title">
                        {t.magicConsentLabel}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      className="sena-switch-input"
                      checked={userPrefs.magicOptimize.consentGranted}
                      onChange={(e) =>
                        handleUpdateMagicOptimize({
                          consentGranted: e.target.checked,
                        })
                      }
                    />
                  </label>

                  <CollapsibleHintBody
                    hintId="magic-rules-stats"
                    open={
                      openHints['magic-rules-stats'] ??
                      (userPrefs.magicOptimize.enabled &&
                        !userPrefs.magicOptimize.consentGranted)
                    }
                  >
                    <p style={{ margin: '0 0 4px' }}>{t.magicEnableSubHint}</p>
                    <p style={{ margin: '0 0 6px' }}>{t.magicConsentSubHint}</p>
                    <div className="sena-magic-stats-strip">
                      {t.magicStatsSummary(userPrefs.magicOptimize.stats)}
                    </div>
                  </CollapsibleHintBody>

                  <div className="sena-grid-2">
                    <div className="sena-field-group">
                      <label>
                        {t.magicIdleSecsLabel} ({userPrefs.magicOptimize.idleThresholdSecs}s)
                      </label>
                      <input
                        type="range"
                        min={5}
                        max={30}
                        step={1}
                        value={userPrefs.magicOptimize.idleThresholdSecs}
                        onChange={(e) =>
                          handleUpdateMagicOptimize({
                            idleThresholdSecs: Number(e.target.value),
                          })
                        }
                        className="sena-volume-slider"
                        style={{ width: '100%' }}
                      />
                    </div>

                    <div className="sena-field-group">
                      <label>{t.magicDepthLabel}</label>
                      <div className="sena-segmented-tabs is-3col">
                        {(
                          [
                            ['auto', t.magicDepthAuto],
                            ['direct', t.modeDirectShort],
                            ['deep', t.modeDeepShort],
                          ] as Array<[MagicThinkingSetting, string]>
                        ).map(([mKey, mLabel]) => (
                          <button
                            key={mKey}
                            type="button"
                            className={`sena-seg-tab ${
                              userPrefs.magicOptimize.thinkingMode === mKey
                                ? 'is-active'
                                : ''
                            }`}
                            onClick={() =>
                              handleUpdateMagicOptimize({ thinkingMode: mKey })
                            }
                          >
                            {mLabel}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="sena-field-group">
                    <label>{t.magicTriageLabel}</label>
                    <div className="sena-segmented-tabs is-3col">
                      {(
                        [
                          ['auto', t.magicTriageAuto],
                          ['on', t.magicTriageOn],
                          ['off', t.magicTriageOff],
                        ] as Array<[TriageMode, string]>
                      ).map(([trKey, trLabel]) => (
                        <button
                          key={trKey}
                          type="button"
                          className={`sena-seg-tab ${
                            activeTriageMode === trKey ? 'is-active' : ''
                          }`}
                          onClick={() =>
                            handleUpdateMagicOptimize({ triageMode: trKey })
                          }
                        >
                          {trLabel}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="sena-field-group">
                    <label>{t.magicRoleLabel}</label>
                    <select
                      value={userPrefs.magicOptimize.defaultRole}
                      onChange={(e) =>
                        handleUpdateMagicOptimize({
                          defaultRole: e.target.value as ExpertSelection,
                        })
                      }
                      className="sena-text-input"
                    >
                      <option value="auto">{t.autoRoleLabel}</option>
                      {allRoles.map((role) => (
                        <option key={role.id} value={role.id}>
                          {getPersonaLabel(role, locale)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sena-shortcut-row">
                    <label>{t.magicShortcutLabel}</label>
                    <div className="sena-shortcut-controls">
                      <input
                        type="text"
                        value={magicShortcutInput}
                        onChange={(e) => setMagicShortcutInput(e.target.value)}
                        className="sena-text-input"
                      />
                      <button
                        type="button"
                        className="sena-mini-btn"
                        onClick={() => void handleApplyMagicShortcut()}
                      >
                        {magicShortcutSavedTip
                          ? t.shortcutApplied
                          : t.shortcutApplyBtn}
                      </button>
                    </div>
                  </div>

                </div>
              </section>
            )}

            {/* 分区 D2：⚡ 面板习惯、吸附与外部联动 */}
            {showSection('system') && (
              <section className="sena-settings-card">
                <div className="sena-settings-card-head">
                  <div className="sena-settings-card-title">
                    <Sliders size={13} color={activeAccent} />
                    <span>{t.settingsSystemSectionTitle}</span>
                  </div>
                </div>

                <div className="sena-switch-stack">
                  <div>
                    <label className="sena-switch-row">
                      <div className="sena-switch-copy">
                        <span className="sena-label-with-hint">
                          <span className="sena-switch-title">
                            {t.autoClearToggleLabel}
                          </span>
                          <CollapsibleHintTrigger
                            hintId="sys-autoclear"
                            open={Boolean(openHints['sys-autoclear'])}
                            onToggle={() => toggleHint('sys-autoclear')}
                            ariaLabel={`${t.hintMoreInfo}: ${t.autoClearToggleLabel}`}
                          />
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        className="sena-switch-input"
                        checked={userPrefs.autoClearOnOpen}
                        onChange={(e) => handleToggleAutoClear(e.target.checked)}
                      />
                    </label>
                    <CollapsibleHintBody
                      hintId="sys-autoclear"
                      open={Boolean(openHints['sys-autoclear'])}
                    >
                      {t.autoClearSubHint}
                    </CollapsibleHintBody>
                  </div>

                  <div className="sena-integration-block">
                    <label className="sena-switch-row is-compact">
                      <span className="sena-label-with-hint">
                        <span className="sena-switch-title">
                          {t.agentBridgeToggleLabel}
                        </span>
                        <CollapsibleHintTrigger
                          hintId="sys-agent-bridge"
                          open={Boolean(openHints['sys-agent-bridge'])}
                          onToggle={() => toggleHint('sys-agent-bridge')}
                          ariaLabel={`${t.hintMoreInfo}: ${t.agentBridgeToggleLabel}`}
                        />
                      </span>
                      <input
                        type="checkbox"
                        className="sena-switch-input"
                        checked={userPrefs.agentBridgeEnabled}
                        onChange={(e) =>
                          handleToggleAgentBridge(e.target.checked)
                        }
                      />
                    </label>
                    <CollapsibleHintBody
                      hintId="sys-agent-bridge"
                      open={Boolean(openHints['sys-agent-bridge'])}
                    >
                      {t.agentBridgeHelperHint}
                    </CollapsibleHintBody>
                    <div className="sena-inline-btn-group">
                      <button
                        type="button"
                        className="sena-mini-btn"
                        disabled={!userPrefs.agentBridgeEnabled}
                        onClick={() => void handleTestAgentNotification()}
                      >
                        {t.agentBridgeTestBtn}
                      </button>
                      <button
                        type="button"
                        className="sena-mini-btn"
                        onClick={() => void handleCopyAgentHook()}
                      >
                        {hookCopiedTip
                          ? t.agentBridgeHookCopiedBtn
                          : t.agentBridgeCopyHookBtn}
                      </button>
                    </div>
                  </div>

                  {isTauriRuntime() && (
                    <>
                      <div className="sena-integration-block">
                        <div className="sena-perch-row">
                          <label className="sena-switch-row is-compact is-flex1">
                            <span className="sena-label-with-hint">
                              <span className="sena-switch-title">
                                {t.perchToggleLabel}
                              </span>
                              <CollapsibleHintTrigger
                                hintId="sys-perch"
                                open={Boolean(openHints['sys-perch'])}
                                onToggle={() => toggleHint('sys-perch')}
                                ariaLabel={`${t.hintMoreInfo}: ${t.perchToggleLabel}`}
                              />
                            </span>
                            <input
                              type="checkbox"
                              className="sena-switch-input"
                              checked={perchStatus.autoPerchEnabled}
                              onChange={(e) =>
                                void handleToggleAutoPerch(e.target.checked)
                              }
                            />
                          </label>
                        </div>
                        <CollapsibleHintBody
                          hintId="sys-perch"
                          open={Boolean(openHints['sys-perch'])}
                        >
                          {t.perchHelperHint}
                        </CollapsibleHintBody>
                        <div className="sena-perch-row">
                          <div className="sena-perch-actions-inline">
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
                            <button
                              type="button"
                              className="sena-mini-btn"
                              data-testid="perch-self-check-btn"
                              disabled={isCheckingPerch}
                              onClick={() => void handleRunPerchSelfCheck()}
                            >
                              <Activity size={11} style={{ marginRight: 4 }} />
                              {isCheckingPerch
                                ? t.perchSelfCheckingBtn
                                : t.perchSelfCheckBtn}
                            </button>
                          </div>
                        </div>
                        {perchDiagReport && (
                          <div
                            className={`sena-perch-diag-box ${
                              perchDiagReport.perchedAfter ||
                              perchDiagReport.outcome === 'already_healthy' ||
                              perchDiagReport.outcome === 'recovered'
                                ? 'is-healthy'
                                : 'is-warn'
                            }`}
                            data-testid="perch-self-check-report"
                            role="status"
                          >
                            {locale === 'en'
                              ? perchDiagReport.userHintEn
                              : perchDiagReport.userHintZh}
                          </div>
                        )}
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
                            {shortcutSavedTip
                              ? t.shortcutApplied
                              : t.shortcutApplyBtn}
                          </button>
                        </div>
                      </div>
                    </>
                  )}

                  <div className="sena-integration-block">
                    <div className="sena-perch-row">
                      <span className="sena-label-with-hint">
                        <span className="sena-switch-title">
                          {t.onboardingReopenLabel}
                        </span>
                        <CollapsibleHintTrigger
                          hintId="sys-onboarding"
                          open={Boolean(openHints['sys-onboarding'])}
                          onToggle={() => toggleHint('sys-onboarding')}
                          label={t.hintOnboardingProgress}
                          ariaLabel={`${t.hintMoreInfo}: ${t.hintOnboardingProgress}`}
                        />
                      </span>
                      <button
                        type="button"
                        className="sena-mini-btn"
                        onClick={() => {
                          setOnboardingEntry('full');
                          setShowSettings(false);
                          setShowOnboarding(true);
                        }}
                      >
                        {t.onboardingReopenBtn}
                      </button>
                    </div>
                    <CollapsibleHintBody
                      hintId="sys-onboarding"
                      open={Boolean(openHints['sys-onboarding'])}
                    >
                      <p style={{ margin: '0 0 6px' }}>{t.onboardingReopenHint}</p>
                      <ul className="sena-onboarding-checklist">
                        {buildOnboardingChecklist({
                          prefs: userPrefs,
                          hasModelConfig: resolveActiveEndpoint(
                            settings,
                            userPrefs.installClientId
                          ).isComplete,
                          isMac,
                          accessibilityTrusted: perchStatus.accessibilityTrusted,
                        }).map((item) => (
                          <li key={item.id} className={item.done ? 'is-done' : ''}>
                            <span aria-hidden="true">{item.done ? '✓' : '○'}</span>
                            <span>
                              {(item.id === 'model'
                                ? t.onboardingChecklistModel
                                : item.id === 'permission'
                                  ? t.onboardingChecklistPermission
                                  : t.onboardingChecklistFirstMagic
                              ).replace('{shortcut}', magicShortcutDisplay)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </CollapsibleHintBody>
                  </div>

                  <div className="sena-integration-block">
                    <div className="sena-perch-row">
                      <span
                        className="sena-switch-title"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                      >
                        <span>{t.updaterSectionTitle}</span>
                        <span className="sena-version-pill is-subtle">
                          {t.updaterCurrentVersionBadge(appVersion)}
                        </span>
                      </span>
                      <button
                        type="button"
                        disabled={isCheckingUpdate}
                        className="sena-mini-btn"
                        onClick={() => void handleManualCheckUpdate()}
                      >
                        {isCheckingUpdate ? t.updaterCheckingBtn : t.updaterCheckBtn}
                      </button>
                    </div>
                    <div className="sena-segmented-tabs">
                      {(
                        [
                          ['stable', t.updaterChannelStable],
                          ['beta', t.updaterChannelBeta],
                        ] as Array<[ReleaseChannel, string]>
                      ).map(([chKey, chLabel]) => (
                        <button
                          key={chKey}
                          type="button"
                          className={`sena-seg-tab ${
                            (userPrefs.releaseChannel ?? 'stable') === chKey
                              ? 'is-active'
                              : ''
                          }`}
                          onClick={() => handleSwitchReleaseChannel(chKey)}
                        >
                          {chLabel}
                        </button>
                      ))}
                    </div>
                    <div className="sena-shortcut-row">
                      <label>{t.updaterMirrorLabel}</label>
                      <div className="sena-shortcut-controls">
                        <input
                          type="text"
                          value={mirrorInput}
                          onChange={(e) => setMirrorInput(e.target.value)}
                          placeholder={t.updaterMirrorPlaceholder}
                          className="sena-text-input"
                        />
                        <button
                          type="button"
                          className="sena-mini-btn"
                          onClick={() => {
                            const trimmed = mirrorInput.trim();
                            const sanitized =
                              trimmed === '' || trimmed.toLowerCase().startsWith('https://')
                                ? trimmed
                                : '';
                            setMirrorInput(sanitized);
                            syncAllToDisk({ customUpdateEndpoint: sanitized });
                            setMirrorSavedTip(true);
                            window.setTimeout(() => setMirrorSavedTip(false), 1800);
                          }}
                        >
                          {mirrorSavedTip ? t.updaterMirrorSavedTip : t.shortcutApplyBtn}
                        </button>
                      </div>
                    </div>
                    {updateStatusTip && (
                      <span className="sena-helper-note">{updateStatusTip}</span>
                    )}
                  </div>
                </div>
              </section>
            )}
          </div>

          <footer
            className="sena-settings-footer"
            data-testid="settings-version-footer"
          >
            <span className="sena-settings-footer-meta">
              {t.settingsFooterBrand(
                appVersion,
                (userPrefs.releaseChannel ?? 'stable') === 'beta'
                  ? t.updaterChannelBeta
                  : t.updaterChannelStable
              )}
            </span>
            <div className="sena-settings-footer-actions">
              <button
                type="button"
                className="sena-settings-footer-link is-muted-star"
                data-testid="settings-about-star-link"
                onClick={() => handleStarPromptUiAction('support_about')}
              >
                {t.settingsAboutStarLink}
              </button>
              <button
                type="button"
                disabled={isCheckingUpdate}
                className="sena-settings-footer-link"
                onClick={() => void handleManualCheckUpdate()}
              >
                {pendingUpdate
                  ? t.updaterNewVersionTitle(pendingUpdate.version)
                  : isCheckingUpdate
                    ? t.updaterCheckingBtn
                    : updateStatusTip || t.updaterCheckBtn}
              </button>
            </div>
          </footer>
        </div>
      ) : (
        /* 3. 主界面：提示词优化工作流 */
        <>
          {pendingUpdate && (
            <UpdateBanner
              t={t}
              locale={locale}
              update={pendingUpdate}
              isInstalling={isInstallingUpdate}
              progress={updateProgress}
              installResult={updateInstallResult}
              onInstall={() => void handleInstallPendingUpdate()}
              onDismissOptional={() => {
                dismissOptionalUpdateVersion(pendingUpdate.version);
                setPendingUpdate(null);
                setUpdateInstallResult(null);
              }}
              onOpenManualDownload={(url) => void openUpdateFallbackUrl(url)}
            />
          )}

          <section className="sena-role-section" ref={roleSectionRef}>
            <div className="sena-role-meta-row">
              <span className="sena-section-label">{t.roleBarLabel}</span>
              <span
                className="sena-active-role-badge"
                title={roleBadgeTooltip}
              >
                {roleBadgeText}
                {effectiveRole.isCustom &&
                  selectedRole === effectiveRole.id && (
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
                className={`sena-role-pill is-auto-pill ${
                  selectedRole === 'auto' ? 'is-selected' : ''
                }`}
                onClick={() => {
                  setSelectedRole('auto');
                  setManualThinkingOverride(null);
                  setShowRoleMorePopover(false);
                }}
              >
                <span>{t.autoRoleLabel}</span>
              </button>

              {resolvedRoleShelf.visibleRoles.map((role) => {
                const isSel = selectedRole === role.id;
                const isTransient = resolvedRoleShelf.transientRoleId === role.id;
                return (
                  <button
                    key={role.id}
                    type="button"
                    className={`sena-role-pill ${
                      isSel ? 'is-selected' : ''
                    } ${isTransient ? 'is-transient' : ''}`}
                    onClick={() => {
                      setSelectedRole(role.id);
                      setManualThinkingOverride(null);
                      setLlmMatchedRole(null);
                      setShowRoleMorePopover(false);
                    }}
                    title={getPersonaRoleTitle(role, locale)}
                  >
                    <span
                      className="sena-role-dot"
                      style={{ background: role.accentHex }}
                    />
                    <span className="sena-role-pill-label">
                      {getPersonaLabel(role, locale)}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                className={`sena-role-pill sena-role-more-btn ${
                  showRoleMorePopover ? 'is-open' : ''
                }`}
                aria-expanded={showRoleMorePopover}
                aria-haspopup="dialog"
                onClick={() => {
                  setShowModelQuickPopover(false);
                  setShowRoleMorePopover((prev) => !prev);
                }}
              >
                {resolvedRoleShelf.dotPreviewHexes.length > 0 && (
                  <span className="sena-more-dots" aria-hidden="true">
                    {resolvedRoleShelf.dotPreviewHexes.map((hex, i) => (
                      <span
                        key={`${hex}-${i}`}
                        className="sena-more-dot"
                        style={{ background: hex }}
                      />
                    ))}
                  </span>
                )}
                <span>{t.roleMoreBtn(resolvedRoleShelf.overflowCount)}</span>
                <ChevronDown
                  size={11}
                  className={`sena-more-chevron ${
                    showRoleMorePopover ? 'is-open' : ''
                  }`}
                />
              </button>
            </div>

            {showRoleMorePopover && (
              <div
                className="sena-role-more-popover"
                role="dialog"
                aria-label={t.rolePopoverTitle}
              >
                <div className="sena-role-popover-head">
                  <span className="sena-role-popover-title">
                    {t.rolePopoverTitle}
                  </span>
                  <div className="sena-role-popover-actions">
                    {(roleShelf.pinnedIds.length > 0 ||
                      Object.keys(roleShelf.frecency).length > 0) && (
                      <button
                        type="button"
                        className="sena-role-popover-link"
                        onClick={handleResetRoleShelfOrder}
                      >
                        <RotateCcw size={10} />
                        <span>{t.roleResetOrderBtn}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="sena-role-popover-add"
                      onClick={openNewCustomRoleModal}
                    >
                      <Plus size={10} />
                      <span>{t.addCustomRoleBtn.replace(/^\+\s*/, '')}</span>
                    </button>
                  </div>
                </div>

                <div className="sena-role-popover-grid">
                  {allRoles.map((role) => {
                    const isSel = selectedRole === role.id;
                    const isPinned = roleShelf.pinnedIds.includes(role.id);
                    return (
                      <div
                        key={role.id}
                        className={`sena-role-popover-item ${
                          isSel ? 'is-selected' : ''
                        }`}
                      >
                        <button
                          type="button"
                          className="sena-role-popover-select"
                          onClick={() => {
                            setSelectedRole(role.id);
                            setManualThinkingOverride(null);
                            setLlmMatchedRole(null);
                            setShowRoleMorePopover(false);
                          }}
                        >
                          <span
                            className="sena-role-dot"
                            style={{ background: role.accentHex }}
                          />
                          <span className="sena-role-popover-name">
                            {getPersonaLabel(role, locale)}
                          </span>
                        </button>
                        <div className="sena-role-popover-item-tools">
                          {role.isCustom && (
                            <button
                              type="button"
                              className="sena-role-pin-btn"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                openEditCustomRoleModal(role);
                              }}
                              title={t.customRoleModalTitleEdit}
                            >
                              <Pencil size={10} />
                            </button>
                          )}
                          <button
                            type="button"
                            className={`sena-role-pin-btn ${
                              isPinned ? 'is-pinned' : ''
                            }`}
                            onClick={(ev) => handleToggleRolePin(role.id, ev)}
                            title={isPinned ? t.roleUnpinTip : t.rolePinTip}
                            aria-pressed={isPinned}
                          >
                            <Pin size={10} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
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

          {activeContextualGuide === 'deep_mode_tip' && (
            <div
              className="sena-contextual-guide-bar is-deep-tip"
              data-testid="l2-deep-mode-tip"
              role="status"
              aria-live="polite"
            >
              <div className="sena-contextual-guide-copy">
                {t.l2DeepModeTipText(depthShortcutDisplay)}
              </div>
              <div className="sena-contextual-guide-actions">
                <button
                  type="button"
                  className="sena-text-link"
                  onClick={() => handleSelectThinkingMode('direct')}
                >
                  {t.l2DeepModeRevertBtn}
                </button>
                <button
                  type="button"
                  className="sena-quick-setup-btn"
                  onClick={dismissDeepModeFirstTip}
                >
                  {t.l2GotItBtn}
                </button>
              </div>
            </div>
          )}

          {activeContextualGuide === 'low_quota_nudge' && (
            <div
              className="sena-contextual-guide-bar is-low-quota"
              data-testid="l2-low-quota-nudge"
              role="status"
              aria-live="polite"
            >
              <div className="sena-contextual-guide-copy">
                {t.l2LowQuotaText(
                  lowQuotaNudgeEval.remaining,
                  lowQuotaNudgeEval.limit
                )}
              </div>
              <div className="sena-contextual-guide-actions">
                {lowQuotaNudgeEval.standbyReadyMode ? (
                  <button
                    type="button"
                    className="sena-quick-switch-btn"
                    onClick={() => {
                      commitProgressiveGuides(
                        acknowledgeLowRelayQuotaNudge(progressiveGuides)
                      );
                      handleQuickSwitchFromPopover(
                        lowQuotaNudgeEval.standbyReadyMode!
                      );
                    }}
                  >
                    {t.l2LowQuotaSwitchReadyBtn}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="sena-quick-setup-btn"
                    onClick={() => {
                      commitProgressiveGuides(
                        acknowledgeLowRelayQuotaNudge(progressiveGuides)
                      );
                      openModelSettingsCard('deepseek');
                    }}
                  >
                    {t.l2LowQuotaSetupKeyBtn}
                  </button>
                )}
                <button
                  type="button"
                  className="sena-contextual-guide-close"
                  title={t.l2LowQuotaMuteMonthTip}
                  aria-label={t.l2LowQuotaMuteMonthTip}
                  onClick={() =>
                    commitProgressiveGuides(
                      acknowledgeLowRelayQuotaNudge(progressiveGuides)
                    )
                  }
                >
                  ×
                </button>
              </div>
            </div>
          )}

          {activeContextualGuide === 'whats_new_banner' && (
            <div
              className="sena-contextual-guide-bar is-whats-new"
              data-testid="l3-whats-new-banner"
              role="status"
              aria-live="polite"
            >
              <div className="sena-contextual-guide-copy">
                {t.l3WhatsNewPanelCopy(appVersion)}
              </div>
              <div className="sena-contextual-guide-actions">
                <button
                  type="button"
                  className="sena-quick-switch-btn"
                  onClick={() => {
                    commitProgressiveGuides(
                      acknowledgeWhatsNewVersion(progressiveGuides, appVersion)
                    );
                    setHelpManualInitialTab('whats_new');
                    setShowSettings(false);
                    setShowHelpManual(true);
                  }}
                >
                  {t.l3WhatsNewOpenBtn}
                </button>
                <button
                  type="button"
                  className="sena-contextual-guide-close"
                  title={t.l3WhatsNewDismissTip}
                  aria-label={t.l3WhatsNewDismissTip}
                  onClick={() =>
                    commitProgressiveGuides(
                      acknowledgeWhatsNewVersion(progressiveGuides, appVersion)
                    )
                  }
                >
                  ×
                </button>
              </div>
            </div>
          )}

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
              onClick={() => openModelSettingsCard('custom')}
            >
              <div className="sena-inline-key-label">
                <KeyRound size={12} color={activeAccent} />
                <span>{t.missingCustomFieldsHint}</span>
              </div>
            </div>
          )}

          <div
            className={`sena-input-card ${
              !optimizedPrompt && !isGenerating ? 'is-expanded' : ''
            }`}
          >
            <div className="sena-input-lines">
              <div className="sena-input-measure" aria-hidden="true">
                {(rawInput || t.inputPlaceholder) + '\u200b'}
              </div>
              <textarea
                ref={textareaRef}
                value={rawInput}
                onCompositionStart={() => {
                  isComposingRef.current = true;
                }}
                onCompositionEnd={() => {
                  isComposingRef.current = false;
                }}
                onChange={(e) => {
                  lastLocalInputAtRef.current = Date.now();
                  petBridge.emit({ type: 'OPTIMIZER_KEYSTROKE' });
                  setRawInput(e.target.value);
                  if (restorableDraft) setRestorableDraft(null);
                  if (errorMsg) setErrorMsg(null);
                }}
                onKeyDown={(e) => {
                  if (
                    (e.metaKey || e.ctrlKey) &&
                    e.key === 'Enter' &&
                    !isComposingRef.current
                  ) {
                    e.preventDefault();
                    void handleGenerate();
                    return;
                  }
                  if (
                    !e.repeat &&
                    !e.metaKey &&
                    !e.ctrlKey &&
                    !e.altKey &&
                    userPrefs.audio.enabled &&
                    userPrefs.audio.typingSoundEnabled &&
                    (e.key.length === 1 ||
                      e.key === 'Process' ||
                      e.keyCode === 229 ||
                      e.key === 'Backspace' ||
                      e.key === 'Delete' ||
                      e.key === 'Enter')
                  ) {
                    triggerInteractionSfx('typing_key_local');
                  }
                }}
                placeholder={t.inputPlaceholder}
                rows={1}
                className="sena-main-textarea"
              />
            </div>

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
                {rawInput ? (
                  <button
                    type="button"
                    className="sena-ghost-btn"
                    onClick={() => {
                      setRawInput('');
                      setOptimizedPrompt('');
                      setFlagged(null);
                      setTriageMeta(null);
                      setMissingHardTokens([]);
                      setRestorableDraft(null);
                      setManualThinkingOverride(null);
                      setLlmMatchedRole(null);
                      setErrorMsg(null);
                      textareaRef.current?.focus();
                    }}
                  >
                    <span>{t.clearBtn}</span>
                  </button>
                ) : restorableDraft ? (
                  <button
                    type="button"
                    className="sena-ghost-btn"
                    onClick={handleRestoreDraft}
                  >
                    <RotateCcw size={11} />
                    <span>{t.restoreDraftBtn}</span>
                  </button>
                ) : (
                  <span className="sena-kbd-hint-badge" aria-hidden="true">
                    <kbd className="sena-kbd-cap">{isMac ? '⌘↵' : 'Ctrl+↵'}</kbd>
                  </span>
                )}
              </div>

              <div className="sena-toolbar-right">
                <button
                  type="button"
                  className={`sena-quick-tone-chip ${
                    isMelodicMode &&
                    userPrefs.audio.enabled &&
                    userPrefs.audio.typingSoundEnabled
                      ? 'is-melodic'
                      : ''
                  }`}
                  onClick={openSoundRepertoireQuickPicker}
                  title={t.settingsSoundSectionTitle}
                >
                  {!userPrefs.audio.enabled ||
                  !userPrefs.audio.typingSoundEnabled ? (
                    <VolumeX size={11} />
                  ) : (
                    <Music size={11} />
                  )}
                  <span>{quickToolbarToneText}</span>
                </button>
                <button
                  type="button"
                  className={`sena-triage-mode-chip is-${activeTriageMode}`}
                  onClick={handleCycleTriageMode}
                  title={t.triageChipTip}
                >
                  <span>{triageChipLabel}</span>
                </button>
                <button
                  ref={modelQuickTriggerRef}
                  type="button"
                  className={`sena-model-switcher-pill is-tone-${
                    channelView.toolbarDotTone
                  } ${showModelQuickPopover ? 'is-open' : ''}`}
                  data-testid="model-switcher-pill"
                  title={channelView.toolbarStatusHint}
                  aria-haspopup="dialog"
                  aria-expanded={showModelQuickPopover}
                  onClick={() => {
                    setShowRoleMorePopover(false);
                    setShowModelQuickPopover((open) => !open);
                  }}
                >
                  <span
                    className={`sena-health-dot is-${channelView.toolbarDotTone}`}
                    aria-hidden="true"
                  />
                  <span className="sena-model-switcher-label">
                    {channelView.toolbarLabel}
                  </span>
                  <ChevronDown
                    size={10}
                    className={`sena-more-chevron ${
                      showModelQuickPopover ? 'is-open' : ''
                    }`}
                  />
                </button>
                <div
                  className="sena-depth-switch"
                  role="group"
                  aria-label="思考深度档位"
                >
                  <button
                    type="button"
                    className={`sena-depth-pill ${
                      activeThinkingMode === 'direct' ? 'is-active' : ''
                    }`}
                    onClick={() => handleSelectThinkingMode('direct')}
                    title={t.modeDirectTip}
                  >
                    {t.modeDirectShort}
                  </button>
                  <button
                    type="button"
                    className={`sena-depth-pill is-deep ${
                      activeThinkingMode === 'deep' ? 'is-active' : ''
                    }`}
                    onClick={() => handleSelectThinkingMode('deep')}
                    title={t.modeDeepTip}
                  >
                    {t.modeDeepShort}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {showModelQuickPopover && (
            <div
              ref={modelQuickPopoverRef}
              className="sena-model-quick-popover"
              data-testid="model-quick-popover"
              role="dialog"
              aria-label={t.modelQuickPopoverTitle}
            >
              <div className="sena-model-quick-head">
                <span className="sena-model-quick-title">
                  {t.modelQuickPopoverTitle}
                </span>
                <button
                  type="button"
                  className="sena-role-popover-link"
                  onClick={() => openModelSettingsCard(null)}
                >
                  <Settings size={10} />
                  <span>{t.modelQuickManageBtn}</span>
                </button>
              </div>

              <div className="sena-model-quick-list">
                {channelView.orderedChannels.map((ch) => {
                  const activeNeedsSetup =
                    ch.isActive &&
                    (!ch.isComplete ||
                      (ch.mode === 'official_relay' && relayExhaustedNow));
                  return (
                    <div
                      key={ch.mode}
                      className={`sena-model-quick-row ${
                        ch.isActive ? 'is-active' : ''
                      }`}
                    >
                      <div className="sena-model-quick-main">
                        <span
                          className={`sena-health-dot is-${ch.cardDotTone}`}
                          aria-hidden="true"
                        />
                        <div className="sena-model-quick-copy">
                          <span className="sena-model-quick-name">
                            {ch.title}
                          </span>
                          <span className="sena-model-quick-summary">
                            {ch.summaryText}
                          </span>
                        </div>
                      </div>

                      <div className="sena-model-quick-action">
                        {ch.isActive ? (
                          activeNeedsSetup ? (
                            <button
                              type="button"
                              className="sena-quick-setup-btn"
                              onClick={() =>
                                ch.mode === 'official_relay' && relayExhaustedNow
                                  ? handleTriggerByokFallback()
                                  : openModelSettingsCard(ch.mode)
                              }
                            >
                              {ch.mode === 'official_relay' && relayExhaustedNow
                                ? t.officialRelaySwitchByokBtn
                                : t.modelQuickSetupAction}
                            </button>
                          ) : (
                            <span
                              className={`sena-channel-status-badge is-${ch.cardDotTone}`}
                            >
                              {ch.badgeText}
                            </span>
                          )
                        ) : ch.canQuickSwitch ? (
                          <button
                            type="button"
                            className="sena-quick-switch-btn"
                            disabled={isGenerating}
                            onClick={() =>
                              handleQuickSwitchFromPopover(ch.mode)
                            }
                          >
                            {t.modelQuickSwitchAction}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="sena-quick-setup-btn"
                            onClick={() =>
                              ch.mode === 'official_relay' && relayExhaustedNow
                                ? handleTriggerByokFallback()
                                : openModelSettingsCard(ch.mode)
                            }
                          >
                            {ch.mode === 'official_relay' && relayExhaustedNow
                              ? t.officialRelaySwitchByokBtn
                              : t.modelQuickSetupAction}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="sena-model-quick-footer">
                {t.modelQuickScopeHint(magicShortcutDisplay)}
              </div>
            </div>
          )}

          {activePanelExhaustionCallout && (
            <div
              className="sena-exhaustion-callout"
              data-testid="relay-exhaustion-callout"
              role="status"
            >
              <div className="sena-exhaustion-callout-head">
                <span className="sena-exhaustion-callout-title">
                  {activePanelExhaustionCallout.headline}
                </span>
              </div>
              <div className="sena-exhaustion-callout-body">
                {activePanelExhaustionCallout.resetScheduleText}
              </div>
              <div className="sena-exhaustion-callout-actions">
                <button
                  type="button"
                  className="sena-primary-btn sena-exhaustion-byok-btn"
                  data-testid="relay-exhaustion-byok-cta"
                  onClick={() =>
                    handleTriggerByokFallback(
                      activePanelExhaustionCallout.ctaTargetMode
                    )
                  }
                >
                  {activePanelExhaustionCallout.ctaLabel}
                </button>
              </div>
            </div>
          )}

          {errorMsg && !(activePanelExhaustionCallout && errorExhaustionKind) && (
            <div className="sena-error-bar">
              <div>{errorMsg}</div>
              {settings.providerMode === 'official_relay' && (
                <button
                  type="button"
                  className="sena-mini-btn sena-error-switch-key-btn"
                  onClick={() => handleTriggerByokFallback()}
                >
                  {t.officialRelaySwitchByokBtn}
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={isGenerating}
            onClick={() => void handleGenerate()}
            className={`sena-generate-btn ${isGenerating ? 'is-generating' : ''}`}
          >
            <span className="sena-generate-btn-content">
              <span>{isGenerating ? t.generatingBtn : t.generateBtn}</span>
              {!isGenerating && rawInput.trim().length > 0 && (
                <kbd className="sena-btn-kbd" aria-hidden="true">
                  {isMac ? '⌘↵' : 'Ctrl+↵'}
                </kbd>
              )}
            </span>
          </button>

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
                  <span className="sena-copy-icon-stage" aria-hidden="true">
                    <Copy size={13} className="sena-copy-icon is-copy" />
                    <Check size={13} className="sena-copy-icon is-check" />
                  </span>
                  <span>{copied ? t.copiedBtn : t.copyBtn}</span>
                </button>
              </div>

              {triageMeta?.triggered && triageMeta.intent && (
                <div className="sena-triage-summary-bar">
                  <span className="sena-triage-intent-text">
                    {t.triageSummaryPrefix}
                    {triageMeta.intent}
                  </span>
                  {triageMeta.ambiguities && (
                    <span className="sena-triage-ambiguity-tag">
                      {t.triageAmbiguityPrefix}
                      {triageMeta.ambiguities}
                    </span>
                  )}
                </div>
              )}

              {!isGenerating && flagged && (
                <div className="sena-fidelity-bar" role="status">
                  <div className="sena-fidelity-copy">
                    <AlertTriangle size={12} className="sena-fidelity-icon" />
                    <span>{locale === 'en' ? 'Check constraints · ' : '条件可能有变 · '}{flagged.changes.join(' / ')}</span>
                  </div>
                  <button className="sena-fidelity-append-btn" type="button"
                    onClick={() => setReview({ ...flagged, missing: missingHardTokens, result: optimizedPrompt })}>
                    {locale === 'en' ? 'Review' : '核对改动'}
                  </button>
                </div>
              )}
              {!isGenerating && !flagged && missingHardTokens.length > 0 && (
                <div className="sena-fidelity-bar">
                  <div className="sena-fidelity-copy">
                    <AlertTriangle size={12} className="sena-fidelity-icon" />
                    <span>
                      {t.fidelityMissingPrefix}
                      {missingHardTokens
                        .map((tok) => `\`${tok}\``)
                        .join(locale === 'en' ? ', ' : '、')}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="sena-fidelity-append-btn"
                    onClick={handleAppendMissingConstraints}
                  >
                    {t.fidelityAppendBtn}
                  </button>
                </div>
              )}

              {isGenerating && !optimizedPrompt ? (
                <div className="sena-output-skeleton" role="status" aria-live="polite">
                  <div className="sena-skeleton-status">
                    <span className="sena-skeleton-pulse-dot" />
                    <span>
                      {locale === 'en'
                        ? 'Structuring expert prompt…'
                        : '正在精炼提示词结构…'}
                    </span>
                  </div>
                  <div className="sena-skeleton-line is-w72" />
                  <div className="sena-skeleton-line is-w90" />
                  <div className="sena-skeleton-line is-w54" />
                </div>
              ) : (
                <pre className="sena-output-pre">
                  {optimizedPrompt}
                  {isGenerating && (
                    <span className="sena-stream-caret" aria-hidden="true" />
                  )}
                </pre>
              )}
            </section>
          )}
        </>
      )}

      {modelSwitchToast && (
        <div
          className="sena-switch-confirm-toast"
          data-testid="model-switch-toast"
          role="status"
          aria-live="polite"
        >
          {modelSwitchToast}
        </div>
      )}

      {/* 右下角可视化缩放手柄 */}
      {onResizeCornerPointerDown && (
        <div
          className="sena-resize-grip"
          onPointerDown={onResizeCornerPointerDown}
          title="拖拽缩放窗口"
        />
      )}
    </div>
  );
};
