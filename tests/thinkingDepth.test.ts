import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BUILTIN_EXPERT_LIST,
  BUILTIN_EXPERT_PERSONAS,
  detectBestExpertRole,
  resolvePersona,
} from '../src/shared/personas.ts';
import {
  buildDeepProtocolAppendix,
  defaultThinkingModeForRole,
  isGenerativeMediaRole,
  resolveThinkingDepthMode,
  thinkingBucketKeyForRole,
} from '../src/shared/thinkingDepth.ts';

test('coding, product and research roles default to deep rigor while writing, official doc, image, video and visual fall back to direct', () => {
  assert.equal(BUILTIN_EXPERT_LIST.length, 9);
  assert.equal(defaultThinkingModeForRole('software_architect'), 'deep');
  assert.equal(defaultThinkingModeForRole('product_manager'), 'deep');
  assert.equal(defaultThinkingModeForRole('research_analyst'), 'deep');
  assert.equal(defaultThinkingModeForRole('general_structurer'), 'deep');
  assert.equal(defaultThinkingModeForRole('official_document'), 'direct');
  assert.equal(defaultThinkingModeForRole('copywriting_strategist'), 'direct');
  assert.equal(defaultThinkingModeForRole('image_generator'), 'direct');
  assert.equal(defaultThinkingModeForRole('video_generator'), 'direct');
  assert.equal(defaultThinkingModeForRole('visual_director'), 'direct');
});

test('role-category memory isolates lightweight creative roles from engineering rigor and honors manual override', () => {
  const map: Record<string, 'direct' | 'deep'> = {};
  assert.equal(resolveThinkingDepthMode('software_architect', map, null), 'deep');
  assert.equal(resolveThinkingDepthMode('visual_director', map, null), 'direct');
  assert.equal(resolveThinkingDepthMode('official_document', map, null), 'direct');
  assert.equal(resolveThinkingDepthMode('image_generator', map, null), 'direct');
  assert.equal(resolveThinkingDepthMode('video_generator', map, null), 'direct');

  // User turns rigor bucket to direct -> remembered across engineering/product/research
  map[thinkingBucketKeyForRole('software_architect')] = 'direct';
  assert.equal(resolveThinkingDepthMode('product_manager', map, null), 'direct');
  assert.equal(resolveThinkingDepthMode('research_analyst', map, null), 'direct');

  // Explicit manual click overrides even on visual_director / official_document without polluting other buckets
  assert.equal(resolveThinkingDepthMode('visual_director', map, 'deep'), 'deep');
  map[thinkingBucketKeyForRole('visual_director')] = 'deep';
  map[thinkingBucketKeyForRole('official_document')] = 'deep';
  assert.equal(resolveThinkingDepthMode('visual_director', map, null), 'deep');
  assert.equal(resolveThinkingDepthMode('official_document', map, null), 'deep');
  assert.equal(resolveThinkingDepthMode('copywriting_strategist', map, null), 'direct');
  assert.equal(resolveThinkingDepthMode('image_generator', map, null), 'direct');
  assert.equal(resolveThinkingDepthMode('video_generator', map, null), 'direct');
});

test('smart role auto-router accurately disambiguates official document, AI image generation, AI video generation, and pure visual/camera prompts without tool names', () => {
  assert.equal(
    detectBestExpertRole('帮我起草一份关于年度安全生产专项整治的请示红头文件').id,
    'official_document'
  );
  assert.equal(
    detectBestExpertRole('請幫我公文攥寫一份部門季度工作總結與會議紀要').id,
    'official_document'
  );
  assert.equal(
    detectBestExpertRole('用 Midjourney 和 Flux 文生圖畫一張賽博朋克少女立繪').id,
    'image_generator'
  );
  assert.equal(
    detectBestExpertRole('赛博朋克雨夜霓虹少女半身像，85mm f/1.8 逆光丁达尔景深 --ar 3:4').id,
    'image_generator'
  );
  assert.equal(
    detectBestExpertRole('帮我写一段 Sora / 可灵 AI 文生视频的一镜到底推拉运镜分镜提示词').id,
    'video_generator'
  );
  assert.equal(
    detectBestExpertRole('雨夜霓虹小巷撑红伞少女，镜头缓慢推进特写，雨水滴落慢动作').id,
    'video_generator'
  );
  // Engineering graphics debugging must still route to software_architect
  assert.equal(
    detectBestExpertRole('Three.js WebGL 渲染器景深 shader 60fps 卡顿排查与重构').id,
    'software_architect'
  );
  assert.equal(resolvePersona('official_document').accentHex, BUILTIN_EXPERT_PERSONAS.official_document.accentHex);
  assert.equal(resolvePersona('image_generator').accentHex, BUILTIN_EXPERT_PERSONAS.image_generator.accentHex);
  assert.equal(resolvePersona('video_generator').accentHex, BUILTIN_EXPERT_PERSONAS.video_generator.accentHex);
});

test('deep protocol appendix adapts to Chinese vs English, never duplicates itself, and is suppressed on generative media roles', () => {
  assert.equal(isGenerativeMediaRole('image_generator'), true);
  assert.equal(isGenerativeMediaRole('video_generator'), true);
  assert.equal(isGenerativeMediaRole('visual_director'), false);

  assert.equal(
    buildDeepProtocolAppendix(
      '赛博朋克雨夜少女 --ar 3:4',
      '雨夜霓虹小巷撑伞少女，85mm, f/1.8 --ar 3:4',
      'image_generator'
    ),
    ''
  );
  assert.equal(
    buildDeepProtocolAppendix(
      '雨夜小巷推镜',
      '[0s-4s] 镜头缓慢推近少女侧脸',
      'video_generator'
    ),
    ''
  );

  const zh = buildDeepProtocolAppendix(
    '排查 Tauri 窗口焦点闪烁根因',
    '# 角色设定\n首席软件架构师\n\n# 核心任务\n定位焦点回弹',
    'software_architect'
  );
  assert.ok(zh.includes('# 推进与决策协议'));
  assert.ok(!zh.includes('3 版差异化方案'));
  assert.ok(zh.includes('反例检查'));
  assert.equal(
    buildDeepProtocolAppendix('排查 Tauri 窗口焦点闪烁根因', `# 角色设定\n架构师${zh}`),
    ''
  );

  const en = buildDeepProtocolAppendix(
    'Design a distributed rate limiter for multi-region gateways',
    '# Role\nPrincipal Systems Architect\n\n# Task\nDesign rate limiter',
    'software_architect'
  );
  assert.ok(en.includes('# Execution & Alignment Protocol'));
  assert.ok(en.includes('counterexamples'));
  assert.ok(!en.includes('3 distinct solution variants'));
  assert.equal(
    buildDeepProtocolAppendix(
      'Design a distributed rate limiter',
      `# Role\nArchitect${en}`
    ),
    ''
  );
});
