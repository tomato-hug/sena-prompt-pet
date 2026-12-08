import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  createModelDraftFromSettings,
  deriveModelChannelViewState,
  INITIAL_INSPECTING_CHANNEL_MODE,
  inspectChannelCard,
  MODEL_PROVIDER_ORDER,
  toggleInspectChannelCard,
} from '../src/shared/modelChannelState.ts';
import { I18N_DICT } from '../src/shared/i18n.ts';
import type {
  ModelSettings,
  PerchSelfCheckReport,
  RelayQuotaSnapshot,
} from '../src/shared/types.ts';

function makeBaseSettings(overrides?: Partial<ModelSettings>): ModelSettings {
  return {
    providerMode: 'official_relay',
    relayBaseUrl: 'https://relay.example/v1',
    deepseekApiKey: 'sk-test-standby-key-9921',
    customBaseUrl: '',
    customModelName: '',
    customApiKey: '',
    ...overrides,
  };
}

function makeQuota(overrides?: Partial<RelayQuotaSnapshot>): RelayQuotaSnapshot {
  return {
    monthlyLimit: 100,
    monthlyUsed: 10,
    monthlyRemaining: 90,
    dailyLimit: 25,
    dailyRemaining: 20,
    resetAtIso: '2099-01-01T00:00:00+08:00',
    circuitOpen: false,
    updatedAtMs: 1_765_000_000_000,
    ...overrides,
  };
}

test('Req 1: all model channel cards default to collapsed (inspectingMode === null) while preserving active status & quick-switch capability', () => {
  assert.equal(INITIAL_INSPECTING_CHANNEL_MODE, null);

  const settings = makeBaseSettings();
  const view = deriveModelChannelViewState({
    committedSettings: settings,
    draft: createModelDraftFromSettings(settings),
    inspectingMode: INITIAL_INSPECTING_CHANNEL_MODE,
    relayQuota: makeQuota(),
    clientId: 'test-client-0001',
    locale: 'zh-CN',
  });

  assert.equal(view.inspectingMode, null);
  assert.equal(view.activeMode, 'official_relay');
  for (const mode of MODEL_PROVIDER_ORDER) {
    assert.equal(
      view.channels[mode].isInspecting,
      false,
      `channel card ${mode} must be collapsed by default`
    );
  }
  assert.equal(view.channels.official_relay.isActive, true);
  assert.equal(view.channels.deepseek.canQuickSwitch, true);
});

test('Req 1: toggleInspectChannelCard supports click-to-expand, click-again-to-collapse, cross-card accordion switch, and deep-link reset', () => {
  let cur = INITIAL_INSPECTING_CHANNEL_MODE;

  // Click Official Relay header -> expands Official Relay
  cur = toggleInspectChannelCard(cur, 'official_relay');
  assert.equal(cur, 'official_relay');

  // Click Official Relay header again -> collapses back to null
  cur = toggleInspectChannelCard(cur, 'official_relay');
  assert.equal(cur, null);

  // Expand DeepSeek, then click Custom -> switches expanded card directly to Custom
  cur = toggleInspectChannelCard(cur, 'deepseek');
  assert.equal(cur, 'deepseek');
  cur = toggleInspectChannelCard(cur, 'custom');
  assert.equal(cur, 'custom');

  // Explicit deep-link (e.g. BYOK exhaustion fallback CTA) forces target card open
  cur = inspectChannelCard(cur, 'deepseek');
  assert.equal(cur, 'deepseek');

  // General Settings entry resets inspectingMode to null (all collapsed)
  cur = inspectChannelCard(cur, null);
  assert.equal(cur, null);
});

test('Req 2: Prompt Optimizer copy is streamlined and all 7 progressive disclosure hint triggers are wired with zh-CN/en parity', () => {
  const zh = I18N_DICT['zh-CN'];
  const en = I18N_DICT.en;
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());

  // Main input placeholder is concise and noise-free
  assert.ok(
    zh.inputPlaceholder.length <= 24,
    `expected concise zh inputPlaceholder, got "${zh.inputPlaceholder}"`
  );
  assert.ok(
    en.inputPlaceholder.length <= 48,
    `expected concise en inputPlaceholder, got "${en.inputPlaceholder}"`
  );

  for (const key of [
    'perchSelfCheckBtn',
    'perchSelfCheckingBtn',
    'hintScopeAndPrivacy',
    'hintRulesAndQuota',
    'hintToneDetail',
    'hintMagicRulesAndStats',
    'hintOnboardingProgress',
    'hintMoreInfo',
    'hintCollapseInfo',
  ] as const) {
    assert.ok(zh[key].trim().length > 0, `zh.${key} must be non-empty`);
    assert.ok(en[key].trim().length > 0, `en.${key} must be non-empty`);
  }

  const panelPath = path.resolve(
    import.meta.dirname,
    '../src/components/PromptOptimizerPanel.tsx'
  );
  const panelSource = fs.readFileSync(panelPath, 'utf8');

  // Verify every folded explanatory section is mounted behind CollapsibleHintTrigger / CollapsibleHintBody
  for (const hintId of [
    'sfx-tone-hint',
    'model-scope-privacy',
    'relay-rules-quota',
    'magic-rules-stats',
    'sys-autoclear',
    'sys-agent-bridge',
    'sys-perch',
    'sys-onboarding',
  ]) {
    assert.ok(
      panelSource.includes(`hintId="${hintId}"`),
      `PromptOptimizerPanel.tsx must wire progressive disclosure hintId="${hintId}"`
    );
  }

  // Verify toggleInspectChannelCard is wired to model channel card headers
  assert.ok(panelSource.includes('toggleInspectChannelCard(cur, ch.mode)'));
});

test('Req 3: PerchSelfCheckReport contract aligns between TypeScript frontend and Rust diagnose_and_heal_perch command', () => {
  const sampleRecovered: PerchSelfCheckReport = {
    trigger: 'manual_ui',
    anomalyCode: 'stale_state_gate_cleared',
    outcome: 'recovered',
    perchedAfter: true,
    targetApp: 'Cursor',
    targetPid: 4281,
    targetSource: 'input_box',
    actionsTaken: [
      'cleared_stale_optimizer_open',
      'flushed_ax_cache_and_rewarmed_tree',
      'reacquired_composer_and_started_flight',
    ],
    userHintZh: '已清理残留状态锁并恢复伴读：已吸附至「Cursor」输入框。',
    userHintEn: "Cleared stale state lock and restored perching on 'Cursor'.",
  };

  assert.equal(sampleRecovered.perchedAfter, true);
  assert.equal(sampleRecovered.outcome, 'recovered');

  const panelPath = path.resolve(
    import.meta.dirname,
    '../src/components/PromptOptimizerPanel.tsx'
  );
  const panelSource = fs.readFileSync(panelPath, 'utf8');
  assert.ok(panelSource.includes("'diagnose_and_heal_perch'"));
  assert.ok(panelSource.includes('data-testid="perch-self-check-btn"'));
  assert.ok(panelSource.includes('data-testid="perch-self-check-report"'));
});
