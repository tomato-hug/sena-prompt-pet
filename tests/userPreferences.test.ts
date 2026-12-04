import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AGENT_BRIDGE_PORT,
  buildAgentHookSnippet,
  computeOpenSessionReset,
  formatAgentStatusBubble,
  sanitizeAudioSettings,
  sanitizeMagicOptimizeSettings,
  sanitizeUserPreferences,
} from '../src/shared/userPreferences.ts';

test('autoClearOnOpen clears input and stashes uncopied draft on panel reopen while skipping initial mount', () => {
  assert.deepEqual(
    computeOpenSessionReset({
      focusSignal: 0,
      autoClearOnOpen: true,
      isGenerating: false,
      rawInput: '旧内容',
      copied: false,
    }),
    { shouldClear: false, savedDraft: null }
  );

  assert.deepEqual(
    computeOpenSessionReset({
      focusSignal: 1,
      autoClearOnOpen: true,
      isGenerating: false,
      rawInput: '写了一半还没生成的草稿',
      copied: false,
    }),
    { shouldClear: true, savedDraft: '写了一半还没生成的草稿' }
  );

  assert.deepEqual(
    computeOpenSessionReset({
      focusSignal: 2,
      autoClearOnOpen: true,
      isGenerating: false,
      rawInput: '已经生成并复制过的输入',
      copied: true,
    }),
    { shouldClear: true, savedDraft: null }
  );
});

test('disabling autoClearOnOpen or reopening mid-stream preserves active session content', () => {
  assert.deepEqual(
    computeOpenSessionReset({
      focusSignal: 3,
      autoClearOnOpen: false,
      isGenerating: false,
      rawInput: '保留上次记录',
      copied: true,
    }),
    { shouldClear: false, savedDraft: null }
  );

  assert.deepEqual(
    computeOpenSessionReset({
      focusSignal: 4,
      autoClearOnOpen: true,
      isGenerating: true,
      rawInput: '正在流式生成中的任务',
      copied: false,
    }),
    { shouldClear: false, savedDraft: null }
  );
});

test('audio, magicOptimize, and user preferences sanitizer clamps invalid numbers and defaults safely', () => {
  const audio = sanitizeAudioSettings({
    enabled: false,
    typingSoundEnabled: true,
    typingToneMode: 'music_box',
    typingVolume: 9.5,
    interactionVolume: -2,
  });
  assert.equal(audio.enabled, false);
  assert.equal(audio.typingSoundEnabled, true);
  assert.equal(audio.typingToneMode, 'music_box');
  assert.equal(audio.typingVolume, 1);
  assert.equal(audio.interactionVolume, 0);

  const magic = sanitizeMagicOptimizeSettings({
    enabled: true,
    consentGranted: true,
    idleThresholdSecs: 99,
    shortcut: '   ',
    defaultRole: 'software_architect',
    thinkingMode: 'bad_mode' as never,
    stats: {
      exposures: 8.9,
      triggered: 4,
      succeeded: 3,
      fallbackCopied: -1,
      undone: 1,
      autoMuted: 0,
    },
  });
  assert.equal(magic.enabled, true);
  assert.equal(magic.consentGranted, true);
  assert.equal(magic.idleThresholdSecs, 30);
  assert.equal(magic.shortcut, 'Alt+E');
  assert.equal(magic.defaultRole, 'software_architect');
  assert.equal(magic.thinkingMode, 'auto');
  assert.equal(magic.stats.exposures, 8);
  assert.equal(magic.stats.fallbackCopied, 0);

  const prefs = sanitizeUserPreferences({});
  assert.equal(prefs.autoClearOnOpen, true);
  assert.equal(prefs.agentBridgeEnabled, true);
  assert.equal(prefs.magicOptimize.enabled, true);
  assert.equal(prefs.magicOptimize.consentGranted, false);
  assert.equal(prefs.magicOptimize.idleThresholdSecs, 10);
  assert.equal(prefs.magicOptimize.shortcut, 'Alt+E');
  assert.equal(prefs.audio.enabled, true);
  assert.equal(prefs.audio.typingSoundEnabled, true);
  assert.equal(prefs.audio.streamSoundEnabled, false);
  assert.equal(prefs.audio.typingToneMode, 'pebble');
  assert.equal(prefs.audio.pianoPiece, 'fur_elise');
});

test('external AI coding agent status formatter and hook generator produce localized safe strings', () => {
  assert.equal(
    formatAgentStatusBubble({ status: 'done', agent: 'Claude Code' }, 'zh-CN'),
    '✦ Claude Code 任务已完成！'
  );
  assert.equal(
    formatAgentStatusBubble(
      { status: 'waiting', agent: 'Codex', message: '需要确认运行迁移' },
      'zh-CN'
    ),
    '✦ Codex：需要确认运行迁移'
  );
  assert.equal(
    formatAgentStatusBubble({ status: 'idle', agent: 'Claude' }, 'en'),
    undefined
  );

  const snippet = buildAgentHookSnippet('zh-CN');
  assert.ok(snippet.includes(`127.0.0.1:${AGENT_BRIDGE_PORT}/agent-event`));
  assert.ok(snippet.includes('--notify done'));
  assert.ok(snippet.includes('--notify waiting'));
});

test('17-piece repertoire catalog supports multi-language, composer, Pinyin, and Pinyin-initials instant search', async () => {
  const {
    REPERTOIRE_PIECES,
    filterRepertoirePieces,
    isValidPianoPieceId,
  } = await import('../src/shared/repertoireCatalog.ts');

  assert.equal(REPERTOIRE_PIECES.length, 17);
  for (const piece of REPERTOIRE_PIECES) {
    assert.ok(isValidPianoPieceId(piece.id));
    assert.equal(piece.previewMidi.length, 6);
    const saved = sanitizeAudioSettings({
      typingToneMode: 'piano',
      pianoPiece: piece.id,
    });
    assert.equal(saved.pianoPiece, piece.id);
  }

  assert.equal(filterRepertoirePieces('kn')[0]?.id, 'canon_in_d');
  assert.equal(filterRepertoirePieces('teq')[0]?.id, 'turkish_march');
  assert.equal(filterRepertoirePieces('xb')[0]?.id, 'chopin_nocturne');
  assert.equal(filterRepertoirePieces('yg').length, 2);

  const mozartJoyful = filterRepertoirePieces('mozart', 'joyful');
  assert.deepEqual(mozartJoyful.map((p) => p.id), ['twinkle_variations']);
});

test('Schema v2 migration upgrades v1 users with keys to completed, keeps fresh installs pending, and redacts local mirror keys', async () => {
  const {
    CURRENT_PREFS_SCHEMA_VERSION,
    redactPreferencesForLocalMirror,
    shouldAutoOpenOnboarding,
  } = await import('../src/shared/userPreferences.ts');

  // 1) Fresh install -> schema v2, onboarding pending, auto-open true
  const fresh = sanitizeUserPreferences({});
  assert.equal(fresh.schemaVersion, CURRENT_PREFS_SCHEMA_VERSION);
  assert.equal(fresh.onboarding?.status, 'pending');
  assert.equal(fresh.releaseChannel, 'stable');
  assert.equal(fresh.autoPerchEnabled, true);
  assert.equal(shouldAutoOpenOnboarding(fresh), true);

  // 2) Legacy v1 user who already configured DeepSeek API key -> auto-migrated to completed
  const migratedV1 = sanitizeUserPreferences({
    autoClearOnOpen: true,
    agentBridgeEnabled: true,
    clientProfile: {
      locale: 'zh-CN',
      modelSettings: {
        providerMode: 'deepseek',
        deepseekApiKey: 'sk-existing-user-key',
        customBaseUrl: '',
        customModelName: '',
        customApiKey: '',
      },
    },
  });
  assert.equal(migratedV1.schemaVersion, CURRENT_PREFS_SCHEMA_VERSION);
  assert.equal(migratedV1.onboarding?.status, 'completed');
  assert.equal(shouldAutoOpenOnboarding(migratedV1), false);

  // 3) Skipped user without API key -> quiet for 7 days, then one passive reminder
  const skipped = sanitizeUserPreferences({
    schemaVersion: 2,
    onboarding: { status: 'skipped', completedVersion: '1.8.0', updatedAtMs: 100 },
    preferredRimRatios: { Antigravity: 0.25, BadHigh: 2.4, BadLow: -0.5 },
  });
  assert.equal(skipped.onboarding?.status, 'skipped');
  const week = 7 * 24 * 60 * 60 * 1000;
  assert.equal(shouldAutoOpenOnboarding(skipped, { nowMs: 100 + week - 1 }), false);
  assert.equal(shouldAutoOpenOnboarding(skipped, { nowMs: 100 + week }), true);
  assert.deepEqual(skipped.preferredRimRatios, {
    Antigravity: 0.25,
    BadHigh: 1,
    BadLow: 0,
  });

  // 4) LocalStorage mirror redaction strips raw API keys cleanly
  const redacted = redactPreferencesForLocalMirror(migratedV1);
  assert.equal(redacted.clientProfile?.modelSettings?.deepseekApiKey, '');
  assert.equal(redacted.clientProfile?.modelSettings?.customApiKey, '');
});

test('onboarding activation, reminder throttling, milestones and checklist', async () => {
  const {
    applyOnboardingMilestone,
    buildOnboardingChecklist,
    isOnboardingActivated,
    shouldAutoOpenOnboarding,
  } = await import('../src/shared/userPreferences.ts');
  const week = 7 * 24 * 60 * 60 * 1000;

  // 老配置文件没有新字段 -> 补 0，不丢原有状态
  const legacy = sanitizeUserPreferences({
    schemaVersion: 2,
    onboarding: { status: 'skipped', completedVersion: '2.1.7', updatedAtMs: 1000 },
  });
  assert.equal(legacy.onboarding?.keyVerifiedAtMs, 0);
  assert.equal(legacy.onboarding?.firstOptimizeAtMs, 0);
  assert.equal(legacy.onboarding?.lastReminderAtMs, 0);

  // 提醒过一次后，从提醒时间起再算 7 天
  const reminded = sanitizeUserPreferences({
    ...legacy,
    onboarding: applyOnboardingMilestone(legacy.onboarding, 'reminder_shown', 1000 + week),
  });
  assert.equal(shouldAutoOpenOnboarding(reminded, { nowMs: 1000 + week + 1 }), false);
  assert.equal(shouldAutoOpenOnboarding(reminded, { nowMs: 1000 + 2 * week }), true);

  // 配好模型、或已经用 ⌥E 成功过的用户都不再自动打开
  assert.equal(shouldAutoOpenOnboarding(legacy, { nowMs: 9e12, hasModelConfig: true }), false);
  const usedMagic = sanitizeUserPreferences({
    ...legacy,
    magicOptimize: { ...legacy.magicOptimize, stats: { ...legacy.magicOptimize.stats, fallbackCopied: 1 } },
  });
  assert.equal(isOnboardingActivated(usedMagic), true);
  assert.equal(shouldAutoOpenOnboarding(usedMagic, { nowMs: 9e12, hasModelConfig: false }), false);

  // 里程碑只记第一次
  const once = applyOnboardingMilestone(legacy.onboarding, 'first_optimize', 50);
  const twice = applyOnboardingMilestone(once, 'first_optimize', 99);
  assert.equal(twice.firstOptimizeAtMs, 50);
  assert.equal(isOnboardingActivated(sanitizeUserPreferences({ ...legacy, onboarding: twice })), true);

  // 清单：Windows 不显示授权；配置项要“有配置 + 测试通过过”才算完成
  const verified = sanitizeUserPreferences({
    ...legacy,
    onboarding: applyOnboardingMilestone(legacy.onboarding, 'key_verified', 7),
  });
  const win = buildOnboardingChecklist({
    prefs: verified, hasModelConfig: true, isMac: false, accessibilityTrusted: false,
  });
  assert.deepEqual(win.map((i) => i.id), ['model', 'first_magic']);
  assert.deepEqual(win.map((i) => i.done), [true, false]);
  const mac = buildOnboardingChecklist({
    prefs: legacy, hasModelConfig: true, isMac: true, accessibilityTrusted: true,
  });
  assert.deepEqual(mac.map((i) => [i.id, i.done]), [
    ['model', false],
    ['permission', true],
    ['first_magic', false],
  ]);
});
