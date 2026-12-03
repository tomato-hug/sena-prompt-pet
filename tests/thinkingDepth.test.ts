import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildDeepProtocolAppendix,
  defaultThinkingModeForRole,
  resolveThinkingDepthMode,
  thinkingBucketKeyForRole,
} from '../src/shared/thinkingDepth.ts';

test('coding, product and research roles default to deep rigor while visual and copywriting fall back to direct', () => {
  assert.equal(defaultThinkingModeForRole('software_architect'), 'deep');
  assert.equal(defaultThinkingModeForRole('product_manager'), 'deep');
  assert.equal(defaultThinkingModeForRole('research_analyst'), 'deep');
  assert.equal(defaultThinkingModeForRole('general_structurer'), 'deep');
  assert.equal(defaultThinkingModeForRole('visual_director'), 'direct');
  assert.equal(defaultThinkingModeForRole('copywriting_strategist'), 'direct');
});

test('role-category memory isolates lightweight creative roles from engineering rigor and honors manual override', () => {
  const map: Record<string, 'direct' | 'deep'> = {};
  assert.equal(resolveThinkingDepthMode('software_architect', map, null), 'deep');
  assert.equal(resolveThinkingDepthMode('visual_director', map, null), 'direct');

  // User turns rigor bucket to direct -> remembered across engineering/product/research
  map[thinkingBucketKeyForRole('software_architect')] = 'direct';
  assert.equal(resolveThinkingDepthMode('product_manager', map, null), 'direct');
  assert.equal(resolveThinkingDepthMode('research_analyst', map, null), 'direct');

  // Explicit manual click overrides even on visual_director without polluting rigor bucket
  assert.equal(resolveThinkingDepthMode('visual_director', map, 'deep'), 'deep');
  map[thinkingBucketKeyForRole('visual_director')] = 'deep';
  assert.equal(resolveThinkingDepthMode('visual_director', map, null), 'deep');
  assert.equal(resolveThinkingDepthMode('copywriting_strategist', map, null), 'direct');
});

test('deep protocol appendix adapts to Chinese vs English and never duplicates itself', () => {
  const zh = buildDeepProtocolAppendix(
    '排查 Tauri 窗口焦点闪烁根因',
    '# 角色设定\n首席软件架构师\n\n# 核心任务\n定位焦点回弹'
  );
  assert.ok(zh.includes('# 推进与决策协议'));
  assert.ok(zh.includes('3 版差异化方案'));
  assert.ok(zh.includes('最强反方自证伪'));
  assert.equal(
    buildDeepProtocolAppendix('排查 Tauri 窗口焦点闪烁根因', `# 角色设定\n架构师${zh}`),
    ''
  );

  const en = buildDeepProtocolAppendix(
    'Design a distributed rate limiter for multi-region gateways',
    '# Role\nPrincipal Systems Architect\n\n# Task\nDesign rate limiter'
  );
  assert.ok(en.includes('# Execution & Alignment Protocol'));
  assert.ok(en.includes('3 distinct solution variants'));
  assert.equal(
    buildDeepProtocolAppendix(
      'Design a distributed rate limiter',
      `# Role\nArchitect${en}`
    ),
    ''
  );
});
