import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzePromptPreprocess,
  appendMissingHardConstraints,
  auditHardTokenFidelity,
  extractMustKeepTokens,
  parseTriageHeaderLine,
  sanitizeLosslessInput,
} from '../src/shared/promptPreprocess.ts';

test('Stage 0 sanitizer strips zero-width chars, splits glued code fences, and preserves code blocks verbatim', () => {
  const raw =
    '\uFEFF帮我看看这段报错\u200B```rust\r\nfn main() {\r\n\r\n\r\n\r\n    println!("keep   spaces");\r\n}\r\n```\r\n\r\n\r\n\r\n谢谢';
  const out = sanitizeLosslessInput(raw);
  assert.ok(!out.includes('\uFEFF'));
  assert.ok(!out.includes('\u200B'));
  assert.ok(!out.includes('\r'));
  // Outside fence: glued ```rust is moved onto its own line and >=4 newlines collapsed
  assert.ok(out.startsWith('帮我看看这段报错\n```rust\n'));
  // Inside fence: blank lines and indentation remain untouched
  assert.ok(
    out.includes('fn main() {\n\n\n\n    println!("keep   spaces");\n}')
  );
  assert.ok(out.endsWith('```\n\n\n谢谢'));
});

test('Exemption detector bypasses proofreading, translation, style mimicry, pure code, and short clear prompts', () => {
  // 1) Short clear input -> short_clear exempt
  const shortRep = analyzePromptPreprocess(
    '用 Rust 写一个带超时的无锁环形队列',
    'auto'
  );
  assert.equal(shortRep.exemptReason, 'short_clear');
  assert.equal(shortRep.enableInlineTriage, false);

  // 2) Proofreading / typo spotting -> proofread_or_translate exempt even if mode='on'
  const proofRep = analyzePromptPreprocess(
    '请帮我校对并找出下面这段话里的错别字和语病：这个方案得效果非常显著，但是不对应该是有很多细节需要打磨完善的地方需要继续观察',
    'on'
  );
  assert.equal(proofRep.exemptReason, 'proofread_or_translate');
  assert.equal(proofRep.enableInlineTriage, false);

  // 3) Pure code snippet -> code_or_regex_heavy exempt
  const codeRep = analyzePromptPreprocess(
    '```sql\nSELECT user_id, COUNT(*) FROM orders WHERE status = 402 GROUP BY user_id;\n```',
    'auto'
  );
  assert.equal(codeRep.exemptReason, 'code_or_regex_heavy');
  assert.equal(codeRep.enableInlineTriage, false);
});

test('ChaosScore gate triggers on oral self-correction and long unpunctuated ASR streams', () => {
  // Oral backtracking -> triggers inline triage in auto mode even under 45 chars
  const oralRep = analyzePromptPreprocess(
    '帮我写一个贪吃蛇网页小游戏不对改成俄罗斯方块用 Three.js 做并且帧率锁定 60fps',
    'auto'
  );
  assert.equal(oralRep.exemptReason, null);
  assert.ok(oralRep.triggerSignals.includes('oral_self_correction'));
  assert.equal(oralRep.enableInlineTriage, true);

  // Unpunctuated >=70 CJK ASR voice stream -> triggers inline triage
  const asrStream =
    '我现在在做一个桌面宠物应用想让它在跟随外部窗口输入框高度变化的时候更加丝滑顺畅不要出现卡顿掉帧另外切换不同角色动作的时候也要零延迟响应同时兼顾低功耗省电模式不要在后台空转消耗太多处理器资源';
  const asrRep = analyzePromptPreprocess(asrStream, 'auto');
  assert.ok(asrRep.triggerSignals.includes('unpunctuated_asr_stream'));
  assert.equal(asrRep.enableInlineTriage, true);
});

test('Must-keep token extractor and post-hoc fidelity audit preserve domain codenames and metrics', () => {
  const raw =
    '请排查 `homing-server` 在 `ralph_loop` 下调用 `AXObserver` 超过 224ms 报 402 的问题，文件路径 src/window_perch.rs 且带 --notify 参数';
  const tokens = extractMustKeepTokens(raw);
  assert.ok(tokens.includes('homing-server'));
  assert.ok(tokens.includes('ralph_loop'));
  assert.ok(tokens.includes('AXObserver'));
  assert.ok(tokens.includes('224ms'));
  assert.ok(tokens.includes('402'));
  assert.ok(tokens.includes('src/window_perch.rs'));
  assert.ok(tokens.includes('--notify'));

  const driftedOutput =
    '# 角色设定\n首席架构师\n\n# 核心任务\n排查后台服务在循环调用窗口监听超过 224ms 时的报错问题。';
  const missing = auditHardTokenFidelity(tokens, driftedOutput);
  assert.ok(missing.includes('homing-server'));
  assert.ok(missing.includes('ralph_loop'));
  assert.ok(!missing.includes('224ms'));

  const recovered = appendMissingHardConstraints(driftedOutput, missing, false);
  assert.ok(recovered.includes('# 补充硬性约束（源自原始输入）'));
  assert.ok(recovered.includes('`homing-server`'));
  assert.equal(auditHardTokenFidelity(tokens, recovered).length, 0);
});

test('Generative media flags (--ar 16:9, --v 6.1, --s 250, --tile), camera optics (85mm, f/1.8) and 4K are preserved cleanly without Markdown wrapper pollution', () => {
  const raw =
    '赛博朋克雨夜霓虹少女半身像，85mm f/1.8 浅景深，4K 电影胶片感 --ar 16:9 --v 6.1 --s 250 --style raw --tile';
  const tokens = extractMustKeepTokens(raw);
  assert.ok(tokens.includes('--ar 16:9'));
  assert.ok(tokens.includes('--v 6.1'));
  assert.ok(tokens.includes('--s 250'));
  assert.ok(tokens.includes('--style raw'));
  assert.ok(tokens.includes('--tile'));
  assert.ok(tokens.includes('85mm'));
  assert.ok(tokens.includes('f/1.8'));
  assert.ok(tokens.includes('4K'));

  const pureGenPrompt =
    'Cyberpunk girl half-body portrait in neon rain alley, 85mm lens, shallow bokeh, 4K cinematic film --ar 16:9 --s 250 --style raw';
  const missing = auditHardTokenFidelity(tokens, pureGenPrompt);
  assert.ok(missing.includes('--v 6.1'));
  assert.ok(missing.includes('--tile'));
  assert.ok(missing.includes('f/1.8'));

  const patched = appendMissingHardConstraints(pureGenPrompt, missing, true);
  assert.ok(!patched.includes('# Preserved Hard Constraints'));
  assert.ok(!patched.includes('# 补充硬性约束'));
  assert.ok(patched.endsWith('--v 6.1 --tile'));
  assert.ok(patched.includes('f/1.8'));
  assert.equal(auditHardTokenFidelity(tokens, patched).length, 0);
});

test('@triage header parser extracts cleaned intent and normalizes empty ambiguity markers', () => {
  const p1 = parseTriageHeaderLine(
    '@triage:使用 Three.js 实现锁 60fps 的俄罗斯方块网页游戏|未指明移动端触控或键盘键位方案'
  );
  assert.deepEqual(p1, {
    intent: '使用 Three.js 实现锁 60fps 的俄罗斯方块网页游戏',
    ambiguities: '未指明移动端触控或键盘键位方案',
  });

  const p2 = parseTriageHeaderLine('@triage:排查 AXObserver 224ms 超时|无');
  assert.deepEqual(p2, {
    intent: '排查 AXObserver 224ms 超时',
    ambiguities: null,
  });
  assert.equal(parseTriageHeaderLine('# 角色设定'), null);
});
