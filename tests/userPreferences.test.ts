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

test('in-app Star prompt enforces 10-optimize primary & 7d+3 fallback thresholds, >=3s idle & busy deferral, 7d cooldown, 3-show cap, permanent dismissals, and 0-count legacy upgrade', async () => {
  const {
    SENA_GITHUB_REPO_URL,
    STAR_PROMPT_SEVEN_DAYS_SECS,
    applyStarPromptActionLocal,
    canTriggerStarPrompt,
    mergeStarPromptMonotonic,
    recordStarOptimizeSuccessLocal,
    recordStarPromptShownLocal,
    sanitizeStarPromptState,
    shouldRenderStarPromptSurface,
  } = await import('../src/shared/userPreferences.ts');
  const { I18N_DICT } = await import('../src/shared/i18n.ts');

  assert.equal(SENA_GITHUB_REPO_URL, 'https://github.com/tomato-hug/sena-prompt-pet');

  // 1) Legacy <= v2.1.8 config with existing magicOptimize.stats.succeeded must start star_prompt.optimize_count at 0 (never mis-trigger)
  const upgradedLegacy = sanitizeUserPreferences({
    schemaVersion: 2,
    magicOptimize: {
      enabled: true,
      consentGranted: true,
      idleThresholdSecs: 10,
      shortcut: 'Alt+E',
      defaultRole: 'auto',
      thinkingMode: 'auto',
      triageMode: 'auto',
      stats: {
        exposures: 42,
        triggered: 25,
        succeeded: 22,
        fallbackCopied: 3,
        undone: 2,
        autoMuted: 0,
      },
    },
  });
  assert.equal(upgradedLegacy.star_prompt?.optimize_count, 0);
  assert.equal(upgradedLegacy.star_prompt?.state, 'pending');
  assert.equal(canTriggerStarPrompt(upgradedLegacy.star_prompt, 1_800_000_000), false);

  // 2) Fresh user reaches 10 optimizations: triggers only when idle >= 3000ms and not busy; copy dynamically embeds {n}
  const t0 = 1_800_000_000;
  let state = sanitizeStarPromptState({ first_launch_at: t0 });
  for (let i = 1; i <= 9; i++) {
    state = recordStarOptimizeSuccessLocal(state, t0 + i * 10);
    assert.equal(canTriggerStarPrompt(state, t0 + 100), false);
  }
  state = recordStarOptimizeSuccessLocal(state, t0 + 100);
  assert.equal(state.optimize_count, 10);
  assert.equal(canTriggerStarPrompt(state, t0 + 105), true);
  assert.equal(
    I18N_DICT['zh-CN'].starPromptCopy(state.optimize_count),
    '星奈已经帮你优化了 10 次啦 ⭐ 去 GitHub 点个 Star，能帮我被更多人看到（在冲 50 Star 上 Product Hunt）'
  );

  // Deferral during streaming/write-back or typing (< 3s idle)
  assert.equal(
    shouldRenderStarPromptSurface({
      starPrompt: state,
      sessionActive: false,
      nowSecs: t0 + 105,
      idleMs: 1800,
      isBusy: false,
    }),
    false
  );
  assert.equal(
    shouldRenderStarPromptSurface({
      starPrompt: state,
      sessionActive: false,
      nowSecs: t0 + 105,
      idleMs: 5000,
      isBusy: true,
    }),
    false
  );
  assert.equal(
    shouldRenderStarPromptSurface({
      starPrompt: state,
      sessionActive: false,
      nowSecs: t0 + 105,
      idleMs: 3000,
      isBusy: false,
    }),
    true
  );

  // 2b) Regression: once latched (sessionActive: true), moving the mouse toward "不再提醒" (idleMs -> 0)
  // MUST NOT hide the bubble! Only isBusy or terminal state hides it; after retiring sessionActive -> false,
  // 7-day last_shown_at cooldown blocks same-session 3s re-popping.
  const shownOnce = recordStarPromptShownLocal(state, t0 + 106);
  assert.equal(
    shouldRenderStarPromptSurface({
      starPrompt: shownOnce,
      sessionActive: true,
      nowSecs: t0 + 107,
      idleMs: 0,
      isBusy: false,
    }),
    true
  );
  assert.equal(
    shouldRenderStarPromptSurface({
      starPrompt: shownOnce,
      sessionActive: true,
      nowSecs: t0 + 107,
      idleMs: 120,
      isBusy: true,
    }),
    false
  );
  assert.equal(
    shouldRenderStarPromptSurface({
      starPrompt: shownOnce,
      sessionActive: false,
      nowSecs: t0 + 112,
      idleMs: 5000,
      isBusy: false,
    }),
    false
  );

  // 3) Fallback condition: 7 days after first_launch_at AND optimize_count >= 3
  let lowFreq = sanitizeStarPromptState({ first_launch_at: t0 });
  lowFreq = recordStarOptimizeSuccessLocal(lowFreq, t0 + 60);
  lowFreq = recordStarOptimizeSuccessLocal(lowFreq, t0 + 120);
  lowFreq = recordStarOptimizeSuccessLocal(lowFreq, t0 + 180);
  assert.equal(lowFreq.optimize_count, 3);
  assert.equal(canTriggerStarPrompt(lowFreq, t0 + STAR_PROMPT_SEVEN_DAYS_SECS - 1), false);
  assert.equal(canTriggerStarPrompt(lowFreq, t0 + STAR_PROMPT_SEVEN_DAYS_SECS), true);

  // 4) Clicking × (dismiss_later): 7-day cooldown, max 3 total appearances, 4th appearance permanently blocked
  const s1 = recordStarPromptShownLocal(state, t0 + 200);
  const afterClose1 = applyStarPromptActionLocal(s1, 'dismiss_later', t0 + 205, true);
  assert.equal(afterClose1.shown_count, 1);
  assert.equal(afterClose1.state, 'pending');
  assert.equal(canTriggerStarPrompt(afterClose1, t0 + 205 + STAR_PROMPT_SEVEN_DAYS_SECS - 1), false);

  const day8 = t0 + 205 + STAR_PROMPT_SEVEN_DAYS_SECS;
  assert.equal(canTriggerStarPrompt(afterClose1, day8), true);
  const s2 = recordStarPromptShownLocal(afterClose1, day8);
  const afterClose2 = applyStarPromptActionLocal(s2, 'dismiss_later', day8 + 5, true);
  assert.equal(afterClose2.shown_count, 2);
  assert.equal(afterClose2.state, 'pending');

  const day15 = day8 + 5 + STAR_PROMPT_SEVEN_DAYS_SECS;
  assert.equal(canTriggerStarPrompt(afterClose2, day15), true);
  const s3 = recordStarPromptShownLocal(afterClose2, day15);
  const afterClose3 = applyStarPromptActionLocal(s3, 'dismiss_later', day15 + 5, true);
  assert.equal(afterClose3.shown_count, 3);
  assert.equal(afterClose3.state, 'dismissed_forever');
  assert.equal(canTriggerStarPrompt(afterClose3, day15 + 10 * STAR_PROMPT_SEVEN_DAYS_SECS), false);

  // 5) "去 Star" -> done (permanent), "不再提醒" -> dismissed_forever (survives reload & monotonic merge)
  const starred = applyStarPromptActionLocal(state, 'open_star', t0 + 300, true);
  assert.equal(starred.state, 'done');
  assert.equal(canTriggerStarPrompt(starred, t0 + 99 * STAR_PROMPT_SEVEN_DAYS_SECS), false);

  const neverAgain = applyStarPromptActionLocal(state, 'dismiss_forever', t0 + 300, true);
  assert.equal(neverAgain.state, 'dismissed_forever');
  const merged = mergeStarPromptMonotonic(neverAgain, {
    optimize_count: 25,
    first_launch_at: t0,
    state: 'pending',
    shown_count: 0,
    last_shown_at: 0,
  });
  assert.equal(merged.state, 'dismissed_forever');
  assert.equal(merged.optimize_count, 25);
  assert.equal(canTriggerStarPrompt(merged, t0 + 99 * STAR_PROMPT_SEVEN_DAYS_SECS), false);
});

