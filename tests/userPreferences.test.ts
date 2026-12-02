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
