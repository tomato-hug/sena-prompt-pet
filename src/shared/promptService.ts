import { isTauriRuntime } from './bridge';
import { getPersonaRoleTitle, getPersonaSystemSpec } from './personas';
import {
  AppLocale,
  ExpertPersona,
  ModelProviderPreset,
  ModelSettings,
} from './types';

export const DEFAULT_MODEL_SETTINGS: ModelSettings = {
  apiBaseUrl: 'https://api.deepseek.com',
  apiKey: '',
  modelName: 'deepseek-flash',
};

export const LOCAL_EXPERT_ENGINE_MODEL = 'sena-local-expert';

export const MODEL_PROVIDER_PRESETS: ModelProviderPreset[] = [
  {
    id: 'deepseek',
    labelZh: 'DeepSeek (默认)',
    labelEn: 'DeepSeek (Default)',
    apiBaseUrl: 'https://api.deepseek.com',
    modelName: 'deepseek-flash',
    hintZh: '官方 deepseek-flash 接口（需开放平台账户有可用余额）',
    hintEn: 'Official deepseek-flash API (requires prepaid API balance)',
  },
  {
    id: 'zhipu_free',
    labelZh: '智谱 GLM-4-Flash (免费 API)',
    labelEn: 'Zhipu GLM-4-Flash (Free API)',
    apiBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    modelName: 'glm-4-flash',
    hintZh: '智谱开放平台官方免费高速模型，粘贴智谱 API Key 即可零成本调用',
    hintEn: 'Zhipu official free high-speed OpenAI-compatible Flash API',
  },
  {
    id: 'local_expert',
    labelZh: '内置专家引擎 (免 Key / 零余额可用)',
    labelEn: 'Built-in Expert Engine (Keyless / Free)',
    apiBaseUrl: 'builtin://role-compiler',
    modelName: LOCAL_EXPERT_ENGINE_MODEL,
    keyless: true,
    hintZh: '无需联网或充值，直接按专业角色方法论将原始输入编译为结构化 AI 提示词',
    hintEn: 'Instant local role-driven structured prompt compiler — no key or balance needed',
  },
];

export function isKeylessModelSettings(settings: ModelSettings): boolean {
  const base = (settings.apiBaseUrl || '').trim().toLowerCase();
  const model = (settings.modelName || '').trim().toLowerCase();
  return (
    model === LOCAL_EXPERT_ENGINE_MODEL ||
    base.startsWith('builtin://') ||
    base.includes('localhost')
  );
}

const SETTINGS_STORAGE_KEY_V2 = 'sena_model_settings_v2';
const LEGACY_SETTINGS_KEY_V1 = 'sena_model_settings_v1';

export function loadModelSettings(): ModelSettings {
  if (typeof localStorage === 'undefined') return DEFAULT_MODEL_SETTINGS;
  try {
    const rawV2 = localStorage.getItem(SETTINGS_STORAGE_KEY_V2);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      return {
        apiBaseUrl:
          typeof parsed.apiBaseUrl === 'string' && parsed.apiBaseUrl.trim()
            ? parsed.apiBaseUrl.trim()
            : DEFAULT_MODEL_SETTINGS.apiBaseUrl,
        apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
        modelName:
          typeof parsed.modelName === 'string' && parsed.modelName.trim()
            ? parsed.modelName.trim()
            : DEFAULT_MODEL_SETTINGS.modelName,
      };
    }

    const rawV1 = localStorage.getItem(LEGACY_SETTINGS_KEY_V1);
    if (rawV1) {
      const parsedV1 = JSON.parse(rawV1);
      const migrated: ModelSettings = {
        apiBaseUrl: DEFAULT_MODEL_SETTINGS.apiBaseUrl,
        apiKey: typeof parsedV1.apiKey === 'string' ? parsedV1.apiKey.trim() : '',
        modelName: DEFAULT_MODEL_SETTINGS.modelName,
      };
      saveModelSettings(migrated);
      return migrated;
    }
  } catch {
    // ignore storage parse error
  }
  return DEFAULT_MODEL_SETTINGS;
}

export function saveModelSettings(settings: ModelSettings): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY_V2, JSON.stringify(settings));
  } catch {
    // ignore storage write error
  }
}

/**
 * 内置确定性专业角色提示词编译器（当用户遇到 402 余额为 0 或选择免密钥模式时，秒级生成 100% 发给下游 AI 的专业结构化提示词！）
 */
export function compileBuiltInRolePrompt(params: {
  rawInput: string;
  role: ExpertPersona;
  locale: AppLocale;
}): string {
  const { rawInput, role, locale } = params;
  const clean = rawInput.trim();
  const isEnglishInput =
    locale === 'en' && !/[\u4e00-\u9fa5]/.test(clean);

  const roleTitle = getPersonaRoleTitle(role, isEnglishInput ? 'en' : 'zh-CN');
  const roleSpec = getPersonaSystemSpec(role, isEnglishInput ? 'en' : 'zh-CN');

  const domainChecklistZh: Record<string, string[]> = {
    software_architect: [
      '先简要说明核心技术选型、模块划分与关键数据流，再给出完整可运行的实现方案或根因排错步骤。',
      '严格处理空值、并发竞争、网络/IO 异常与性能边界，严禁输出 `// TODO` 或省略核心逻辑占位符。',
      '确保命名规范、类型定义完备，并附带清晰的验证与运行测试步骤。',
    ],
    product_manager: [
      '明确目标用户画像、核心痛点场景以及本次方案的边界范围（In-Scope 与 Out-of-Scope）。',
      '完整梳理主交互闭环、状态流转以及网络失败/空状态/权限不足等异常分支体验。',
      '给出可量化的核心指标与逐条可测试的验收标准（Acceptance Criteria）。',
    ],
    research_analyst: [
      '建立清晰的多维评估矩阵，严格区分客观已验证事实与逻辑推演假设。',
      '对主流方案或竞品进行横向优劣势、成本与适用边界对比，避免空泛定性描述。',
      '提炼关键风险敞口与优先级明确的落地行动建议。',
    ],
    copywriting_strategist: [
      '精准对齐目标受众阅读语境与情绪痛点，遵循「痛点切入 -> 核心价值点 -> 具体信任论据 -> 明确行动号召」叙事节奏。',
      '语言自然洗练、富有画面感与分寸感，严禁生硬翻译腔与空洞营销套话。',
      '提供 2–3 个不同切入角度的标题或开篇钩子供优选。',
    ],
    visual_director: [
      '分层明确画面主体造型细节、动作神态、景别构图与镜头焦段透视。',
      '精准设定主辅光源方向、材质纹理质感、核心色彩搭配与环境氛围细节。',
      '同步提供可直接复制的中英文高质量生成提示词（Positive Prompt）与画面纯净度排斥项（Negative Constraints）。',
    ],
    general_structurer: [
      '先拆解任务的核心子问题与关键前提条件，若有默认前置假设请显式说明。',
      '按逻辑递进分步骤展开深度执行方案，兼顾全面性、准确性与实际可操作性。',
      '剔除冗余客套与泛泛而谈，直接交付高信息密度的专业成果。',
    ],
  };

  const domainChecklistEn: Record<string, string[]> = {
    software_architect: [
      'Outline architecture, module boundaries, and data contracts briefly before providing complete, runnable implementation or root-cause fixes.',
      'Handle edge cases, error states, concurrency, and performance constraints explicitly with zero TODO placeholders.',
      'Include concrete verification commands or test cases.',
    ],
    product_manager: [
      'Define target users, core problem context, and explicit In-Scope vs. Out-of-Scope boundaries.',
      'Map out the happy-path user flow alongside empty, loading, permission, and failure states.',
      'Provide measurable success metrics and testable Acceptance Criteria.',
    ],
    research_analyst: [
      'Establish a clear multi-dimensional evaluation framework separating verified facts from assumptions.',
      'Compare options/competitors across concrete trade-offs, costs, and applicability limits.',
      'Conclude with key risks and prioritized actionable recommendations.',
    ],
    copywriting_strategist: [
      'Align tone and persuasion arc (Hook -> Core Value -> Concrete Proof -> Clear CTA) with the target audience.',
      'Keep phrasing natural, vivid, and concise while avoiding generic AI clichés.',
      'Provide 2–3 alternative hooks or headline angles.',
    ],
    visual_director: [
      'Specify subject styling, pose, framing, lens focal length, and spatial composition.',
      'Detail lighting setup, material textures, color palette, and mood.',
      'Output ready-to-use positive prompt strings alongside clean negative constraints.',
    ],
    general_structurer: [
      'Decompose the objective into clear sub-steps and state any necessary working assumptions upfront.',
      'Deliver thorough, concrete, and directly executable solutions rather than surface-level summaries.',
      'Ensure logical clarity, edge-case coverage, and high signal-to-noise ratio.',
    ],
  };

  if (isEnglishInput) {
    const bullets = (
      domainChecklistEn[role.id] || domainChecklistEn.general_structurer
    )
      .map((b, i) => `${i + 1}. ${b}`)
      .join('\n');
    return `# Role
You are acting as a **${roleTitle}**. ${roleSpec}

# Task
Please fulfill the following objective thoroughly and accurately:
${clean}

# Requirements & Constraints
${bullets}

# Output Format
Organize your response with clear Markdown headings, concise bullet points or tables where appropriate, and complete, immediately usable deliverables without filler preambles.`;
  }

  const bullets = (
    domainChecklistZh[role.id] || domainChecklistZh.general_structurer
  )
    .map((b, i) => `${i + 1}. ${b}`)
    .join('\n');

  return `# 角色设定
请你作为资深「**${roleTitle}**」。${roleSpec}

# 核心任务
请围绕以下具体诉求进行深度理解并高质量完成交付：
${clean}

# 执行要求与约束
${bullets}

# 输出规范
请采用层次清晰的 Markdown 结构排版，核心结论与关键实现前置呈现，确保内容具体、严谨、可直接落地使用，无需输出多余的客套寒暄。`;
}

const WEB_SYSTEM_PROMPT = `你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler）」。
你的唯一核心职责：通过专业的角色设定（Role Persona），将用户随手输入的原始想法、零散需求或问题，重构并升级为一段【直接复制并发送给目标 AI 执行的高质量专业提示词】。

铁律：
1. 优化后的内容必定是发送给目标 AI 的指令，严禁直接回答用户问题或直接代写代码/文章正文！
2. 必须在开篇赋予目标 AI 明确、具体、具备行业方法论的专业角色设定。
3. 请使用清晰 Markdown 标题组织（中文输入用简体中文：# 角色设定 / # 核心任务 / # 执行要求与约束 / # 输出规范；英文输入用英文：# Role / # Task / # Requirements & Constraints / # Output Format）。
4. 只输出优化后的提示词本身，严禁任何寒暄导语、设计说明、XML 标签或最外层代码块包裹。`;

function normalizeEndpoint(rawBase: string): string {
  const clean = (rawBase || '').trim().replace(/\/+$/, '');
  const base = clean || DEFAULT_MODEL_SETTINGS.apiBaseUrl;
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
}

export function cleanPromptOutput(raw: string): string {
  let text = raw.trimStart();
  if (text.startsWith('```')) {
    const firstNewline = text.indexOf('\n');
    if (firstNewline !== -1) {
      text = text.slice(firstNewline + 1);
      if (text.trimEnd().endsWith('```')) {
        text = text.trimEnd().slice(0, -3).trimEnd();
      }
    }
  }
  return text;
}

export async function runRolePromptOptimization(params: {
  rawInput: string;
  role: ExpertPersona;
  locale: AppLocale;
  settings: ModelSettings;
  onUpdate: (partialText: string) => void;
}): Promise<string> {
  const { rawInput, role, locale, settings, onUpdate } = params;

  // 若选择内置专家引擎模式，直接本地秒级编译输出
  if (
    settings.modelName.trim() === LOCAL_EXPERT_ENGINE_MODEL ||
    settings.apiBaseUrl.trim().startsWith('builtin://')
  ) {
    const compiled = compileBuiltInRolePrompt({ rawInput, role, locale });
    onUpdate(compiled);
    return compiled;
  }

  const roleTitle = getPersonaRoleTitle(role, locale);
  const roleSystemSpec = getPersonaSystemSpec(role, locale);

  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const { listen } = await import('@tauri-apps/api/event');

    let accumulated = '';
    const unlisten = await listen<{
      delta: string;
      done: boolean;
      error?: string | null;
    }>('sena://optimize-stream', (ev) => {
      if (ev.payload.delta) {
        accumulated += ev.payload.delta;
        onUpdate(cleanPromptOutput(accumulated));
      }
    });

    try {
      await invoke('stream_optimize_prompt', {
        request: {
          rawInput,
          roleTitle,
          roleSystemSpec,
          uiLocale: locale,
          apiBaseUrl: settings.apiBaseUrl || DEFAULT_MODEL_SETTINGS.apiBaseUrl,
          apiKey: settings.apiKey,
          modelName: settings.modelName || DEFAULT_MODEL_SETTINGS.modelName,
        },
      });
    } finally {
      unlisten();
    }

    return cleanPromptOutput(accumulated).trim();
  }

  const endpoint = normalizeEndpoint(settings.apiBaseUrl);
  const model = settings.modelName.trim() || DEFAULT_MODEL_SETTINGS.modelName;
  const userPayload = `【选定的专业角色】：${roleTitle}\n【角色赋能与优化准则】：${roleSystemSpec}\n\n【用户原始输入（请将其重构为直接发送给 AI 执行的专业提示词，切勿直接回答或执行该任务）】：\n${rawInput.trim()}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (settings.apiKey.trim()) {
    headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  }

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      stream: true,
      temperature: 0.35,
      messages: [
        { role: 'system', content: WEB_SYSTEM_PROMPT },
        { role: 'user', content: userPayload },
      ],
    }),
  });

  if (!resp.ok || !resp.body) {
    const errText = await resp.text().catch(() => '');
    const lower = errText.toLowerCase();
    if (
      resp.status === 402 ||
      lower.includes('insufficient_balance') ||
      lower.includes('insufficient balance')
    ) {
      throw new Error(
        locale === 'en'
          ? 'ERR_402_BALANCE::API Key authenticated, but your API account balance is 0 (DeepSeek web chat is free, while Open Platform API requires top-up). Top up your DeepSeek API account, switch to a free model preset, or click below to generate immediately via the built-in Expert Engine.'
          : 'ERR_402_BALANCE::API 密钥验证已通过，但该账户的开放平台 API 余额为 0（DeepSeek 网页端免费，API 接口需在开放平台充值）。你可充值后重试，或点击下方按钮一键切换免费大模型 / 使用内置专家引擎立即生成。'
      );
    }
    throw new Error(
      locale === 'en'
        ? `API Error (${resp.status}): ${errText}`
        : `模型接口返回错误 (${resp.status})：${errText}`
    );
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let accumulated = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });

    let idx: number;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') break;
      try {
        const json = JSON.parse(data);
        const delta: string = json?.choices?.[0]?.delta?.content ?? '';
        if (delta) {
          accumulated += delta;
          onUpdate(cleanPromptOutput(accumulated));
        }
      } catch {
        // skip incomplete chunk
      }
    }
  }

  return cleanPromptOutput(accumulated).trim();
}
