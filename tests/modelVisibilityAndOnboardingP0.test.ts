import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyDraftToChannelSettings,
  attemptQuickSwitchChannel,
  createModelDraftFromSettings,
  deriveModelChannelViewState,
  extractHostSummary,
  inspectChannelCard,
  isChannelDraftDirty,
  maskApiKeySummary,
  MODEL_PROVIDER_ORDER,
  resolveVerifyAndCommitChannel,
  revertChannelDraft,
  updateModelDraftFields,
} from '../src/shared/modelChannelState.ts';
import {
  buildHelpManualTabs,
  formatShortcutForDisplay,
  resolveOnboardingExitStatus,
  visibleWizardSteps,
} from '../src/shared/helpCatalog.ts';
import { I18N_DICT } from '../src/shared/i18n.ts';
import {
  loadLocalUserPrefsMirror,
  shouldAutoOpenOnboarding,
} from '../src/shared/userPreferences.ts';
import type { ModelSettings, RelayQuotaSnapshot } from '../src/shared/types.ts';

const SAMPLE_PREFIX = ['s', 'k', '-'].join('');

function makeBaseSettings(overrides?: Partial<ModelSettings>): ModelSettings {
  return {
    providerMode: 'official_relay',
    relayBaseUrl: 'https://relay.example/v1',
    deepseekApiKey: '',
    customBaseUrl: '',
    customModelName: '',
    customApiKey: '',
    ...overrides,
  };
}

function makeQuota(overrides?: Partial<RelayQuotaSnapshot>): RelayQuotaSnapshot {
  return {
    monthlyLimit: 100,
    monthlyUsed: 12,
    monthlyRemaining: 88,
    dailyLimit: 25,
    dailyRemaining: 16,
    resetAtIso: '2099-01-01T00:00:00+08:00',
    circuitOpen: false,
    updatedAtMs: 1_765_000_000_000,
    ...overrides,
  };
}

test('Module 1: inspecting and editing another channel card never mutates committed providerMode', () => {
  const committed = makeBaseSettings({
    providerMode: 'official_relay',
    deepseekApiKey: '',
  });
  let draft = createModelDraftFromSettings(committed);
  const inspecting = inspectChannelCard('official_relay', 'deepseek');

  assert.equal(inspecting, 'deepseek');
  assert.equal(committed.providerMode, 'official_relay');

  draft = updateModelDraftFields(draft, {
    deepseekApiKey: `${SAMPLE_PREFIX}mock-draft-8899`,
  });
  assert.equal(isChannelDraftDirty(draft, committed, 'deepseek'), true);
  assert.equal(isChannelDraftDirty(draft, committed, 'official_relay'), false);
  assert.equal(committed.deepseekApiKey, '');

  const view = deriveModelChannelViewState({
    committedSettings: committed,
    draft,
    inspectingMode: inspecting,
    relayQuota: makeQuota(),
    clientId: 'release-test-install-id-0001',
    locale: 'zh-CN',
  });

  assert.equal(view.activeMode, 'official_relay');
  assert.equal(view.inspectingMode, 'deepseek');
  assert.equal(view.channels.official_relay.isActive, true);
  assert.equal(view.channels.deepseek.isActive, false);
  assert.equal(view.channels.deepseek.isInspecting, true);
  assert.equal(view.channels.deepseek.isDirty, true);
  assert.equal(view.channels.deepseek.isComplete, false);
  assert.equal(view.channels.deepseek.isDraftComplete, true);

  const reverted = revertChannelDraft(draft, committed, 'deepseek');
  assert.equal(reverted.deepseekApiKey, '');
  assert.equal(isChannelDraftDirty(reverted, committed, 'deepseek'), false);
});

test('Module 1: 5-state channel health, 3-color toolbar dot, and API key redaction', () => {
  assert.deepEqual(MODEL_PROVIDER_ORDER, [
    'official_relay',
    'deepseek',
    'custom',
  ]);

  const maskedPrefixed = maskApiKeySummary(
    `${SAMPLE_PREFIX}mock-value-a9f2`,
    'zh-CN'
  );
  assert.equal(maskedPrefixed, `${SAMPLE_PREFIX}****a9f2`);
  assert.equal(maskedPrefixed.includes('mock-value'), false);
  assert.equal(maskApiKeySummary('demo-placeholder-9876', 'en'), '****9876');
  assert.equal(maskApiKeySummary('', 'zh-CN'), '未填写密钥');
  assert.equal(
    extractHostSummary('https://api.example.com/v1/chat/completions'),
    'api.example.com'
  );

  // 0) Active official relay without gateway URL in non-Vite env -> red dot & unconfigured
  const unconfiguredRelay = makeBaseSettings({
    providerMode: 'official_relay',
    relayBaseUrl: '',
  });
  const unconfiguredView = deriveModelChannelViewState({
    committedSettings: unconfiguredRelay,
    draft: createModelDraftFromSettings(unconfiguredRelay),
    inspectingMode: 'official_relay',
    relayQuota: makeQuota(),
    clientId: 'release-test-install-id-0001',
    locale: 'zh-CN',
  });
  assert.equal(unconfiguredView.toolbarDotTone, 'red');
  assert.equal(
    unconfiguredView.channels.official_relay.healthStatus,
    'unconfigured'
  );

  // 1) Healthy active official relay + configured standby DeepSeek + unconfigured Custom
  const settings = makeBaseSettings({
    providerMode: 'official_relay',
    deepseekApiKey: `${SAMPLE_PREFIX}mock-ready-7741`,
  });
  const draft = createModelDraftFromSettings(settings);

  const greenView = deriveModelChannelViewState({
    committedSettings: settings,
    draft,
    inspectingMode: 'official_relay',
    relayQuota: makeQuota({ monthlyRemaining: 88, dailyRemaining: 15 }),
    clientId: 'release-test-install-id-0001',
    locale: 'zh-CN',
  });
  assert.equal(greenView.toolbarDotTone, 'green');
  assert.equal(greenView.toolbarLabel, '官方免费 · 88/100');
  assert.equal(greenView.channels.official_relay.healthStatus, 'active_ready');
  assert.equal(greenView.channels.deepseek.healthStatus, 'standby_ready');
  assert.equal(greenView.channels.deepseek.canQuickSwitch, true);
  assert.equal(
    greenView.channels.deepseek.summaryText.endsWith('****7741'),
    true
  );
  assert.equal(greenView.channels.custom.healthStatus, 'unconfigured');
  assert.equal(greenView.channels.custom.cardDotTone, 'gray');
  assert.equal(greenView.channels.custom.canQuickSwitch, false);

  // 2) Low quota warning (<= 10 monthly) -> amber dot
  const amberLowView = deriveModelChannelViewState({
    committedSettings: settings,
    draft,
    inspectingMode: 'official_relay',
    relayQuota: makeQuota({ monthlyRemaining: 8, dailyRemaining: 8 }),
    clientId: 'release-test-install-id-0001',
    locale: 'zh-CN',
  });
  assert.equal(amberLowView.toolbarDotTone, 'amber');
  assert.equal(
    amberLowView.channels.official_relay.healthStatus,
    'active_warning'
  );

  // 3) Verifying in progress -> amber dot
  const verifyingView = deriveModelChannelViewState({
    committedSettings: settings,
    draft,
    inspectingMode: 'official_relay',
    relayQuota: makeQuota({ monthlyRemaining: 88 }),
    verifyingMode: 'official_relay',
    clientId: 'release-test-install-id-0001',
    locale: 'en',
  });
  assert.equal(verifyingView.toolbarDotTone, 'amber');
  assert.equal(verifyingView.channels.official_relay.healthStatus, 'verifying');

  // 4) Exhausted quota or circuit open -> red dot & standby cannot quick-switch to exhausted relay
  const redExhaustedView = deriveModelChannelViewState({
    committedSettings: settings,
    draft,
    inspectingMode: 'official_relay',
    relayQuota: makeQuota({ monthlyRemaining: 0, dailyRemaining: 0 }),
    clientId: 'release-test-install-id-0001',
    locale: 'zh-CN',
  });
  assert.equal(redExhaustedView.toolbarDotTone, 'red');

  const activeDeepseekSettings = makeBaseSettings({
    providerMode: 'deepseek',
    deepseekApiKey: `${SAMPLE_PREFIX}mock-ready-7741`,
  });
  const standbyExhaustedRelay = deriveModelChannelViewState({
    committedSettings: activeDeepseekSettings,
    draft: createModelDraftFromSettings(activeDeepseekSettings),
    inspectingMode: 'deepseek',
    relayQuota: makeQuota({ circuitOpen: true, monthlyRemaining: 0 }),
    clientId: 'release-test-install-id-0001',
    locale: 'zh-CN',
  });
  assert.equal(standbyExhaustedRelay.channels.official_relay.canQuickSwitch, false);
});

test('Module 1: bottom quick-switch popover switches ready channels in 1 step, redirects unconfigured, and locks during streaming', () => {
  const committed = makeBaseSettings({
    providerMode: 'official_relay',
    deepseekApiKey: 'saved-deepseek-placeholder-3310',
    customBaseUrl: '',
    customModelName: '',
    customApiKey: '',
  });

  const switched = attemptQuickSwitchChannel({
    targetMode: 'deepseek',
    committedSettings: committed,
    relayQuota: makeQuota(),
    clientId: 'release-test-install-id-0001',
    isGenerating: false,
    locale: 'zh-CN',
    magicShortcutLabel: '⌥E',
  });
  assert.equal(switched.kind, 'switched');
  if (switched.kind === 'switched') {
    assert.equal(switched.committedSettings.providerMode, 'deepseek');
    assert.match(switched.toastMessage, /自带 DeepSeek/);
    assert.match(switched.toastMessage, /⌥E/);
  }

  const redirected = attemptQuickSwitchChannel({
    targetMode: 'custom',
    committedSettings: committed,
    relayQuota: makeQuota(),
    clientId: 'release-test-install-id-0001',
    isGenerating: false,
    locale: 'zh-CN',
    magicShortcutLabel: '⌥E',
  });
  assert.equal(redirected.kind, 'redirect_to_settings');
  if (redirected.kind === 'redirect_to_settings') {
    assert.equal(redirected.inspectMode, 'custom');
    assert.equal(redirected.committedSettings.providerMode, 'official_relay');
  }

  const blocked = attemptQuickSwitchChannel({
    targetMode: 'deepseek',
    committedSettings: committed,
    relayQuota: makeQuota(),
    clientId: 'release-test-install-id-0001',
    isGenerating: true,
    locale: 'zh-CN',
  });
  assert.equal(blocked.kind, 'blocked_generating');
  assert.equal(blocked.committedSettings.providerMode, 'official_relay');
});

test('Module 1: verify-and-commit rollback lock preserves previous active channel on connection failure', () => {
  const committed = makeBaseSettings({
    providerMode: 'official_relay',
  });
  const badDraft = updateModelDraftFields(
    createModelDraftFromSettings(committed),
    {
      deepseekApiKey: 'invalid-placeholder-0000',
    }
  );

  const failedOutcome = resolveVerifyAndCommitChannel({
    targetMode: 'deepseek',
    committedSettings: committed,
    draft: badDraft,
    testResult: {
      ok: false,
      latencyMs: 142,
      message: 'HTTP 401 Invalid Authentication',
    },
    clientId: 'release-test-install-id-0001',
    isGenerating: false,
    locale: 'zh-CN',
    magicShortcutLabel: '⌥E',
  });
  assert.equal(failedOutcome.committed, false);
  if (!failedOutcome.committed) {
    assert.equal(failedOutcome.reason, 'verify_failed_rollback');
    assert.equal(
      failedOutcome.nextCommittedSettings.providerMode,
      'official_relay'
    );
    assert.equal(failedOutcome.nextCommittedSettings.deepseekApiKey, '');
    assert.match(failedOutcome.message, /官方免费通道/);
  }

  const goodDraft = updateModelDraftFields(badDraft, {
    deepseekApiKey: 'verified-placeholder-9988',
  });
  const okOutcome = resolveVerifyAndCommitChannel({
    targetMode: 'deepseek',
    committedSettings: committed,
    draft: goodDraft,
    testResult: {
      ok: true,
      latencyMs: 88,
      message: 'Connected (88ms)',
    },
    clientId: 'release-test-install-id-0001',
    isGenerating: false,
    locale: 'zh-CN',
    magicShortcutLabel: '⌥E',
  });
  assert.equal(okOutcome.committed, true);
  if (okOutcome.committed) {
    assert.equal(okOutcome.nextCommittedSettings.providerMode, 'deepseek');
    assert.equal(
      okOutcome.nextCommittedSettings.deepseekApiKey,
      'verified-placeholder-9988'
    );
    assert.match(okOutcome.toastMessage, /⌥E/);
  }

  const incompleteCustomDraft = updateModelDraftFields(goodDraft, {
    customBaseUrl: 'https://api.example.com/v1',
    customModelName: '',
    customApiKey: 'custom-placeholder-1111',
  });
  const incompleteRes = resolveVerifyAndCommitChannel({
    targetMode: 'custom',
    committedSettings: committed,
    draft: incompleteCustomDraft,
    testResult: null,
    forceSkipVerify: true,
    clientId: 'release-test-install-id-0001',
    isGenerating: false,
    locale: 'en',
  });
  assert.equal(incompleteRes.committed, false);
  if (!incompleteRes.committed) {
    assert.equal(incompleteRes.reason, 'incomplete_draft');
  }

  const completeCustomDraft = updateModelDraftFields(incompleteCustomDraft, {
    customModelName: 'qwen-max',
  });
  const forcedRes = resolveVerifyAndCommitChannel({
    targetMode: 'custom',
    committedSettings: committed,
    draft: completeCustomDraft,
    testResult: null,
    forceSkipVerify: true,
    clientId: 'release-test-install-id-0001',
    isGenerating: false,
    locale: 'en',
    magicShortcutLabel: 'Alt+E',
  });
  assert.equal(forcedRes.committed, true);
  if (forcedRes.committed) {
    assert.equal(forcedRes.nextCommittedSettings.providerMode, 'custom');
    assert.equal(forcedRes.nextCommittedSettings.customModelName, 'qwen-max');
  }

  const merged = applyDraftToChannelSettings(
    okOutcome.committed ? okOutcome.nextCommittedSettings : committed,
    completeCustomDraft,
    'custom'
  );
  assert.equal(merged.deepseekApiKey, 'verified-placeholder-9988');
  assert.equal(merged.customModelName, 'qwen-max');
});

test('Module 2: streamlined 3-step first-run wizard and zero-nag skip guard when ready channel exists', () => {
  assert.deepEqual(visibleWizardSteps(true), ['welcome', 'practice', 'ready']);
  assert.deepEqual(visibleWizardSteps(false), ['welcome', 'practice', 'ready']);
  assert.equal(visibleWizardSteps(true).length, 3);

  const skipWithReadyRelay = resolveOnboardingExitStatus({
    requested: 'skipped',
    hasReadyChannel: true,
  });
  assert.equal(skipWithReadyRelay, 'completed');

  const eightDaysLaterMs = 1_765_000_000_000 + 8 * 86_400_000;
  const prefsReadySkipped = {
    ...loadLocalUserPrefsMirror(),
    onboarding: {
      status: skipWithReadyRelay,
      updatedAtMs: 1_765_000_000_000,
    },
  };
  assert.equal(
    shouldAutoOpenOnboarding(prefsReadySkipped, {
      hasModelConfig: true,
      nowMs: eightDaysLaterMs,
    }),
    false
  );

  const skipWithoutChannel = resolveOnboardingExitStatus({
    requested: 'skipped',
    hasReadyChannel: false,
  });
  assert.equal(skipWithoutChannel, 'skipped');

  const prefsUnconfiguredSkipped = {
    ...loadLocalUserPrefsMirror(),
    onboarding: {
      status: skipWithoutChannel,
      updatedAtMs: 1_765_000_000_000,
    },
  };
  assert.equal(
    shouldAutoOpenOnboarding(prefsUnconfiguredSkipped, {
      hasModelConfig: false,
      nowMs: eightDaysLaterMs,
    }),
    true
  );
});

test('Module 2: top-bar ? 4-tab cheat-sheet manual and zh-CN / en dictionary parity', () => {
  assert.equal(formatShortcutForDisplay('Alt+E', true), '⌥E');
  assert.equal(formatShortcutForDisplay('Alt+Space', true), '⌥Space');
  assert.equal(formatShortcutForDisplay('Alt+E', false), 'Alt+E');

  const zhTabs = buildHelpManualTabs({
    locale: 'zh-CN',
    isMac: true,
    panelShortcut: 'Alt+Space',
    magicShortcut: 'Alt+E',
    appVersion: '2.2.2',
  });
  assert.deepEqual(
    zhTabs.map((tab) => tab.id),
    ['core', 'gestures', 'roles', 'whats_new']
  );
  assert.equal(zhTabs[0].items[0].kbd, '⌥E');
  assert.equal(
    zhTabs[1].items.some((it) => it.id === 'double_right_dormant'),
    true
  );
  assert.equal(
    zhTabs[3].items.some((it) => it.id === 'model_status_pill'),
    true
  );

  const enTabs = buildHelpManualTabs({
    locale: 'en',
    isMac: false,
    panelShortcut: 'Alt+Space',
    magicShortcut: 'Alt+E',
    appVersion: '2.2.2',
  });
  assert.deepEqual(
    enTabs.map((tab) => tab.id),
    ['core', 'gestures', 'roles', 'whats_new']
  );
  assert.equal(enTabs[0].items[0].kbd, 'Alt+E');

  const zhKeys = Object.keys(I18N_DICT['zh-CN']).sort();
  const enKeys = Object.keys(I18N_DICT.en).sort();
  assert.deepEqual(zhKeys, enKeys);

  for (const requiredKey of [
    'helpManualTip',
    'helpManualTitle',
    'helpManualReplayWizardBtn',
    'modelQuickPopoverTitle',
    'modelQuickSwitchAction',
    'modelQuickSetupAction',
    'modelCardVerifyAndActivateBtn',
    'modelCardForceActivateBtn',
  ] as const) {
    assert.ok(I18N_DICT['zh-CN'][requiredKey].length > 0);
    assert.ok(I18N_DICT.en[requiredKey].length > 0);
  }
});
