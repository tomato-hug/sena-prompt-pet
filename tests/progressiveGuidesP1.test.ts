import test from 'node:test';
import assert from 'node:assert/strict';

import {
  acknowledgeLowRelayQuotaNudge,
  acknowledgeWhatsNewVersion,
  compareSemver,
  currentNaturalMonthKey,
  evaluateLowRelayQuotaNudge,
  evaluateWhatsNewUpgradeState,
  FREE_RELAY_LOW_QUOTA_NUDGE_THRESHOLD,
  normalizeAppVersion,
  PROGRESSIVE_BUBBLE_MIN_IDLE_MS,
  resolveActivePanelContextualGuide,
  resolveFirstDeepSwitchTrigger,
  sanitizeProgressiveGuidesState,
  shouldRenderWhatsNewPetBubble,
} from '../src/shared/progressiveGuides.ts';
import { I18N_DICT } from '../src/shared/i18n.ts';
import { loadLocalUserPrefsMirror } from '../src/shared/userPreferences.ts';
import type {
  ModelSettings,
  RelayQuotaSnapshot,
  StoredUserPreferences,
} from '../src/shared/types.ts';

function makeSettings(overrides?: Partial<ModelSettings>): ModelSettings {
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
    monthlyUsed: 88,
    monthlyRemaining: 12,
    dailyLimit: 25,
    dailyRemaining: 13,
    resetAtIso: '2099-01-01T00:00:00+08:00',
    circuitOpen: false,
    updatedAtMs: 1_765_100_000_000,
    ...overrides,
  };
}

function makePrefs(
  overrides?: Partial<StoredUserPreferences>
): StoredUserPreferences {
  const base = loadLocalUserPrefsMirror();
  return {
    ...base,
    ...overrides,
  };
}

test('P1 L2-1: first Deep-Mode switch tip fires once on direct -> deep and skips generative media roles', () => {
  assert.deepEqual(sanitizeProgressiveGuidesState(null), {
    deepModeTipAckAtMs: 0,
    lowQuotaNudgeAckMonth: '',
    whatsNewSeenVersion: '',
  });

  // Generative media roles (image_generator / video_generator) do not inject conversational deep protocol -> never trigger
  const mediaAttempt = resolveFirstDeepSwitchTrigger({
    prevMode: 'direct',
    nextMode: 'deep',
    roleId: 'image_generator',
    guides: null,
    nowMs: 1_765_100_000_000,
  });
  assert.equal(mediaAttempt.shouldTrigger, false);
  assert.equal(mediaAttempt.nextGuides.deepModeTipAckAtMs, 0);

  // deep -> direct or direct -> direct never triggers
  const reverseAttempt = resolveFirstDeepSwitchTrigger({
    prevMode: 'deep',
    nextMode: 'direct',
    roleId: 'copywriting_strategist',
    guides: null,
    nowMs: 1_765_100_000_000,
  });
  assert.equal(reverseAttempt.shouldTrigger, false);

  // First direct -> deep on conversational role triggers once and stamps ack timestamp
  const firstDeep = resolveFirstDeepSwitchTrigger({
    prevMode: 'direct',
    nextMode: 'deep',
    roleId: 'copywriting_strategist',
    guides: null,
    nowMs: 1_765_100_555_000,
  });
  assert.equal(firstDeep.shouldTrigger, true);
  assert.equal(firstDeep.nextGuides.deepModeTipAckAtMs, 1_765_100_555_000);

  // Second switch never triggers again
  const secondDeep = resolveFirstDeepSwitchTrigger({
    prevMode: 'direct',
    nextMode: 'deep',
    roleId: 'software_architect',
    guides: firstDeep.nextGuides,
    nowMs: 1_765_100_999_000,
  });
  assert.equal(secondDeep.shouldTrigger, false);
  assert.equal(secondDeep.nextGuides.deepModeTipAckAtMs, 1_765_100_555_000);
});

test('P1 L2-2: free relay quota < 15 non-blocking reminder respects 1..14 window, monthly mute, standby detection, and streaming lock', () => {
  assert.equal(FREE_RELAY_LOW_QUOTA_NUDGE_THRESHOLD, 15);
  const dec2026Ms = Date.parse('2026-12-08T04:00:00Z');
  const jan2027Ms = Date.parse('2027-01-02T04:00:00Z');
  assert.equal(currentNaturalMonthKey(dec2026Ms), '2026-12');
  assert.equal(currentNaturalMonthKey(jan2027Ms), '2027-01');

  const baseSettings = makeSettings();

  // Boundary: 15 remaining -> does NOT show
  const at15 = evaluateLowRelayQuotaNudge({
    settings: baseSettings,
    relayQuota: makeQuota({ monthlyRemaining: 15 }),
    clientId: 'release-test-install-id-0001',
    guides: null,
    isGenerating: false,
    nowMs: dec2026Ms,
  });
  assert.equal(at15.shouldShow, false);

  // Boundary: 14 remaining -> shows non-blocking nudge with standbyReadyMode = null
  const at14 = evaluateLowRelayQuotaNudge({
    settings: baseSettings,
    relayQuota: makeQuota({ monthlyRemaining: 14 }),
    clientId: 'release-test-install-id-0001',
    guides: null,
    isGenerating: false,
    nowMs: dec2026Ms,
  });
  assert.equal(at14.shouldShow, true);
  assert.equal(at14.remaining, 14);
  assert.equal(at14.standbyReadyMode, null);

  // With standby DeepSeek key configured -> exposes 1-click switch target
  const withStandbyKey = evaluateLowRelayQuotaNudge({
    settings: makeSettings({ deepseekApiKey: 'saved-byok-placeholder-4412' }),
    relayQuota: makeQuota({ monthlyRemaining: 9 }),
    clientId: 'release-test-install-id-0001',
    guides: null,
    isGenerating: false,
    nowMs: dec2026Ms,
  });
  assert.equal(withStandbyKey.shouldShow, true);
  assert.equal(withStandbyKey.standbyReadyMode, 'deepseek');

  // Suppressed while streaming (isGenerating = true) or when already exhausted (0 remaining)
  const whileStreaming = evaluateLowRelayQuotaNudge({
    settings: baseSettings,
    relayQuota: makeQuota({ monthlyRemaining: 6 }),
    clientId: 'release-test-install-id-0001',
    guides: null,
    isGenerating: true,
    nowMs: dec2026Ms,
  });
  assert.equal(whileStreaming.shouldShow, false);

  const exhaustedZero = evaluateLowRelayQuotaNudge({
    settings: baseSettings,
    relayQuota: makeQuota({ monthlyRemaining: 0 }),
    clientId: 'release-test-install-id-0001',
    guides: null,
    isGenerating: false,
    nowMs: dec2026Ms,
  });
  assert.equal(exhaustedZero.shouldShow, false);

  // Monthly mute suppresses for rest of 2026-12, then re-arms in 2027-01
  const ackedDec = acknowledgeLowRelayQuotaNudge(null, dec2026Ms);
  assert.equal(ackedDec.lowQuotaNudgeAckMonth, '2026-12');

  const mutedSameMonth = evaluateLowRelayQuotaNudge({
    settings: baseSettings,
    relayQuota: makeQuota({ monthlyRemaining: 7 }),
    clientId: 'release-test-install-id-0001',
    guides: ackedDec,
    isGenerating: false,
    nowMs: dec2026Ms + 86_400_000,
  });
  assert.equal(mutedSameMonth.shouldShow, false);

  const nextMonthRearmed = evaluateLowRelayQuotaNudge({
    settings: baseSettings,
    relayQuota: makeQuota({ monthlyRemaining: 11 }),
    clientId: 'release-test-install-id-0001',
    guides: ackedDec,
    isGenerating: false,
    nowMs: jan2027Ms,
  });
  assert.equal(nextMonthRearmed.shouldShow, true);
});

test('P1 L3: single What’s New incremental bubble targets upgrading returning users only and enforces idle / mute / Star-bubble exclusion', () => {
  assert.equal(normalizeAppVersion('v2.2.2'), '2.2.2');
  assert.equal(compareSemver('2.2.1', '2.2.2'), -1);
  assert.equal(compareSemver('2.2.2-beta.2', '2.2.2'), -1);
  assert.equal(compareSemver('2.2.2', '2.2.2'), 0);
  assert.equal(compareSemver('2.3.0', '2.2.2'), 1);

  // 1) Brand-new install (pending onboarding, 0 optimizations, no BYOK) -> silent baseline seed, zero double-nag
  const freshInstallPrefs = makePrefs({
    onboarding: {
      status: 'pending',
      completedVersion: null,
      updatedAtMs: 0,
    },
    clientProfile: {
      modelSettings: makeSettings(),
    },
  });
  const freshDecision = evaluateWhatsNewUpgradeState({
    prefs: freshInstallPrefs,
    currentVersion: '2.2.2',
  });
  assert.equal(freshDecision.kind, 'seed_baseline_silently');
  assert.equal(freshDecision.eligible, false);
  assert.equal(freshDecision.nextGuides.whatsNewSeenVersion, '2.2.2');

  // 2) Same-version onboarding completion -> silent baseline seed, not eligible
  const sameVerCompletedPrefs = makePrefs({
    onboarding: {
      status: 'completed',
      completedVersion: '2.2.2',
      updatedAtMs: 1_765_000_000_000,
    },
  });
  const sameVerDecision = evaluateWhatsNewUpgradeState({
    prefs: sameVerCompletedPrefs,
    currentVersion: '2.2.2',
  });
  assert.equal(sameVerDecision.eligible, false);

  // 3) Returning user upgrading from 2.2.1 -> 2.2.2 -> eligible for single What's New bubble
  const upgradedUserPrefs = makePrefs({
    onboarding: {
      status: 'completed',
      completedVersion: '2.2.1',
      updatedAtMs: 1_760_000_000_000,
      firstOptimizeAtMs: 1_760_000_100_000,
    },
    clientProfile: {
      modelSettings: makeSettings(),
    },
  });
  const upgradeDecision = evaluateWhatsNewUpgradeState({
    prefs: upgradedUserPrefs,
    currentVersion: '2.2.2',
  });
  assert.equal(upgradeDecision.kind, 'eligible_upgrade');
  assert.equal(upgradeDecision.eligible, true);

  // Pet bubble anti-disturbance gates
  assert.equal(PROGRESSIVE_BUBBLE_MIN_IDLE_MS, 3000);
  // Blocked when user is actively typing (idleMs < 3000)
  assert.equal(
    shouldRenderWhatsNewPetBubble({
      prefs: upgradedUserPrefs,
      currentVersion: '2.2.2',
      petBubbleAvailable: true,
      isDormant: false,
      isBusy: false,
      starBubbleVisible: false,
      idleMs: 1200,
    }),
    false
  );
  // Blocked when Dormant Star mode, 1-hour bubble mute, busy casting, or Star Prompt bubble is visible
  assert.equal(
    shouldRenderWhatsNewPetBubble({
      prefs: upgradedUserPrefs,
      currentVersion: '2.2.2',
      petBubbleAvailable: true,
      isDormant: true,
      isBusy: false,
      starBubbleVisible: false,
      idleMs: 5000,
    }),
    false
  );
  assert.equal(
    shouldRenderWhatsNewPetBubble({
      prefs: upgradedUserPrefs,
      currentVersion: '2.2.2',
      petBubbleAvailable: false,
      isDormant: false,
      isBusy: false,
      starBubbleVisible: false,
      idleMs: 5000,
    }),
    false
  );
  assert.equal(
    shouldRenderWhatsNewPetBubble({
      prefs: upgradedUserPrefs,
      currentVersion: '2.2.2',
      petBubbleAvailable: true,
      isDormant: false,
      isBusy: false,
      starBubbleVisible: true,
      idleMs: 5000,
    }),
    false
  );
  // Allowed when idle >= 3000ms and calm
  assert.equal(
    shouldRenderWhatsNewPetBubble({
      prefs: upgradedUserPrefs,
      currentVersion: '2.2.2',
      petBubbleAvailable: true,
      isDormant: false,
      isBusy: false,
      starBubbleVisible: false,
      idleMs: 3200,
    }),
    true
  );

  // Once acknowledged on 2.2.2, never shows again on 2.2.2, and re-enables on future 2.3.0 upgrade
  const seen222 = acknowledgeWhatsNewVersion(null, '2.2.2');
  const postAckPrefs: StoredUserPreferences = {
    ...upgradedUserPrefs,
    clientProfile: {
      ...(upgradedUserPrefs.clientProfile ?? {}),
      progressiveGuides: seen222,
    },
  };
  assert.equal(
    evaluateWhatsNewUpgradeState({
      prefs: postAckPrefs,
      currentVersion: '2.2.2',
    }).eligible,
    false
  );
  assert.equal(
    evaluateWhatsNewUpgradeState({
      prefs: postAckPrefs,
      currentVersion: '2.3.0',
    }).eligible,
    true
  );
});

test('P1 single-slot panel guide arbitrator and bilingual i18n copy parity', () => {
  // Suppressed during settings, help manual, onboarding, or streaming generation
  assert.equal(
    resolveActivePanelContextualGuide({
      showSettings: true,
      showHelpManual: false,
      showOnboarding: false,
      isGenerating: false,
      deepTipActive: true,
      lowQuotaShouldShow: true,
      whatsNewEligible: true,
      whatsNewIdleReady: true,
    }),
    'none'
  );
  assert.equal(
    resolveActivePanelContextualGuide({
      showSettings: false,
      showHelpManual: false,
      showOnboarding: false,
      isGenerating: true,
      deepTipActive: true,
      lowQuotaShouldShow: true,
      whatsNewEligible: true,
      whatsNewIdleReady: true,
    }),
    'none'
  );

  // Priority: deep_mode_tip > low_quota_nudge > whats_new_banner (strictly 1 at a time)
  assert.equal(
    resolveActivePanelContextualGuide({
      showSettings: false,
      showHelpManual: false,
      showOnboarding: false,
      isGenerating: false,
      deepTipActive: true,
      lowQuotaShouldShow: true,
      whatsNewEligible: true,
      whatsNewIdleReady: true,
    }),
    'deep_mode_tip'
  );
  assert.equal(
    resolveActivePanelContextualGuide({
      showSettings: false,
      showHelpManual: false,
      showOnboarding: false,
      isGenerating: false,
      deepTipActive: false,
      lowQuotaShouldShow: true,
      whatsNewEligible: true,
      whatsNewIdleReady: true,
    }),
    'low_quota_nudge'
  );
  assert.equal(
    resolveActivePanelContextualGuide({
      showSettings: false,
      showHelpManual: false,
      showOnboarding: false,
      isGenerating: false,
      deepTipActive: false,
      lowQuotaShouldShow: false,
      whatsNewEligible: true,
      whatsNewIdleReady: true,
    }),
    'whats_new_banner'
  );

  assert.deepEqual(
    Object.keys(I18N_DICT['zh-CN']).sort(),
    Object.keys(I18N_DICT.en).sort()
  );
  assert.match(I18N_DICT['zh-CN'].l2DeepModeTipText('⌘D'), /⌘D/);
  assert.match(I18N_DICT.en.l2DeepModeTipText('Ctrl+D'), /Ctrl\+D/);
  assert.match(I18N_DICT['zh-CN'].l2LowQuotaText(12, 100), /12\/100/);
  assert.match(I18N_DICT.en.l2LowQuotaText(12, 100), /12\/100/);
  assert.match(I18N_DICT['zh-CN'].l3WhatsNewPetCopy('2.2.2'), /v2\.2\.2/);
  assert.match(I18N_DICT.en.l3WhatsNewPanelCopy('2.2.2'), /v2\.2\.2/);
});
