import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import guidance from '../src/shared/promptGuidance.json' with { type: 'json' };
import {
  BUILTIN_EXPERT_LIST,
  BUILTIN_EXPERT_PERSONAS,
  createCustomPersonaObject,
} from '../src/shared/personas.ts';
import { runRolePromptOptimization } from '../src/shared/promptService.ts';
import type { ExpertPersona, ThinkingDepthMode, TriageMode } from '../src/shared/types.ts';

function captureRewrites(t: TestContext) {
  let response = '';
  const sent: Array<{ system: string; user: string }> = [];
  t.mock.method(globalThis, 'fetch', async (_: string, options: RequestInit) => {
    const { messages } = JSON.parse(String(options.body));
    sent.push({ system: messages[0].content, user: messages[1].content });
    const data = JSON.stringify({ choices: [{ delta: { content: response } }] });
    return new Response('data: ' + data + '\n\ndata: [DONE]\n\n');
  });
  return async (
    rawInput: string,
    role: ExpertPersona,
    auto: boolean,
    thinkingMode: ThinkingDepthMode,
    triageMode: TriageMode = 'auto'
  ) => {
    response = (auto ? '@role:' + role.id + '|专家\n' : '')
      + (triageMode === 'on' ? '@triage:明确意图|无\n' : '')
      + '改写内容';
    const count = sent.length;
    const result = await runRolePromptOptimization({
      rawInput, role, isAutoRole: auto, thinkingMode, triageMode,
      allRoles: BUILTIN_EXPERT_LIST, locale: 'zh-CN',
      settings: {
        providerMode: 'custom', customBaseUrl: 'https://local.invalid/v1',
        customModelName: 'fixture', customApiKey: 'fixture', deepseekApiKey: '',
      },
      onUpdate: () => {},
    });
    assert.equal(sent.length, count + 1, 'one model call per rewrite');
    return { ...sent[count], result };
  };
}

test('short drafts preserve scope independently of triage, expert selection and depth', async (t) => {
  const rewrite = captureRewrites(t);
  const input = '帮我分析下这几个竞品，老板明早要看，别太长，重点说价格';
  for (const auto of [false, true]) {
    for (const mode of ['direct', 'deep'] as const) {
      for (const triage of ['auto', 'on', 'off'] as const) {
        const { system, user, result } = await rewrite(
          input, BUILTIN_EXPERT_PERSONAS.research_analyst, auto, mode, triage
        );
        assert.equal(system.split(guidance.conversation).length, 2);
        assert.match(system, /不得把.*偏好量化成字数、页数或占比/);
        assert.equal(system.includes('@triage:'), triage === 'on');
        assert.ok(user.endsWith(input));
        assert.match(user, /币种、税费.*相同用量和计费周期/);
        assert.match(system, /用户明确要求占比时按原口径核对成稿/);
        assert.equal(user.includes('最小对照'), auto);
        assert.equal(result, '改写内容' + (mode === 'deep' ? guidance.appendixZh : ''));
      }
    }
  }
});

test('role advice follows the task and keeps user-defined guidance', async (t) => {
  const rewrite = captureRewrites(t);
  const cases = [
    ['product_manager', '先判断新手引导值不值得改短，别写需求文档', /维持现状.*实施成本.*仅改变待验证因素做最小对照/],
    ['software_architect', '这个函数太慢了，加注释，不改接口', /先测基线.*耗时瓶颈.*重复计时.*结果一致性.*可复现步骤/],
    ['official_document', '起草通知', /方括号占位/],
    ['copywriting_strategist', '给同事写条提醒', /承诺边界/],
    ['visual_director', '改一下这个图标', /仅调整指定区域/],
    ['general_structurer', '修改这段话', /不确定性/],
  ] as const;
  for (const [id, input, rule] of cases) {
    const { user } = await rewrite(input, BUILTIN_EXPERT_PERSONAS[id], false, 'direct');
    assert.match(user, rule);
  }
  const custom = createCustomPersonaObject({
    id: 'custom_a', name: '价格审核员', keywordsRaw: '核价',
    customRules: '核查原始报价', accentHex: '#123456',
  });
  const { system, user } = await rewrite('检查报价', custom, false, 'direct');
  assert.ok(system.includes(guidance.conversation));
  assert.match(user, /价格审核员.*核查原始报价/);
  assert.doesNotMatch(user, /最小对照/);
});

test('media stays single-paragraph, excludes direct conversation guard and respects revision routing', async (t) => {
  const rewrite = captureRewrites(t);
  for (const [id, input, rule] of [
    ['image_generator', 'Midjourney 生图，金属水壶 --ar 3:4', /材质受光/],
    ['video_generator', '可灵生视频，宇宙飞船在真空中点火', /介质和重力.*真空喷流来自推进物/],
  ] as const) {
    for (const auto of [true, false]) {
      for (const mode of ['direct', 'deep'] as const) {
        const { system, user, result } = await rewrite(input, BUILTIN_EXPERT_PERSONAS[id], auto, mode);
        assert.equal(system.includes(guidance.conversation), auto);
        assert.match(user, rule);
        assert.equal(result, '改写内容');
      }
    }
  }
  const { system, user } = await rewrite(
    '图1是原图，请仅修复图2的多余凹槽，保留实物高度 25.2cm',
    BUILTIN_EXPERT_PERSONAS.visual_director, true, 'direct'
  );
  assert.ok(system.includes(guidance.conversation));
  assert.doesNotMatch(user, /image_generator|video_generator/);
  assert.match(user, /25\.2cm/);
});
