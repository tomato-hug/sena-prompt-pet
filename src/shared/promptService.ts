import { isTauriRuntime } from './bridge';
import { getPersonaRoleTitle, getPersonaSystemSpec } from './personas';
import {
  buildDeepProtocolAppendix,
} from './thinkingDepth.ts';
import {
  AppLocale,
  CandidateRoleItem,
  ConnectionTestResult,
  ExpertPersona,
  ModelSettings,
  ThinkingDepthMode,
} from './types';

export {
  THINKING_DEPTH_STORAGE_KEY_V1,
  buildDeepProtocolAppendix,
  defaultThinkingModeForRole,
  EN_DEEP_PROTOCOL_APPENDIX,
  isLightweightPersonaId,
  isMostlyEnglishText,
  loadThinkingDepthMap,
  resolveThinkingDepthMode,
  saveThinkingDepthMap,
  thinkingBucketKeyForRole,
  ZH_DEEP_PROTOCOL_APPENDIX,
} from './thinkingDepth.ts';

export const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';

export const DEFAULT_MODEL_SETTINGS: ModelSettings = {
  providerMode: 'deepseek',
  deepseekApiKey: '',
  customBaseUrl: '',
  customModelName: '',
  customApiKey: '',
};

const SETTINGS_STORAGE_KEY_V3 = 'sena_model_settings_v3';
const LEGACY_SETTINGS_KEY_V2 = 'sena_model_settings_v2';
const LEGACY_SETTINGS_KEY_V1 = 'sena_model_settings_v1';

export interface ActiveEndpointConfig {
  apiBaseUrl: string;
  modelName: string;
  apiKey: string;
  isComplete: boolean;
}

export function resolveActiveEndpoint(
  settings: ModelSettings
): ActiveEndpointConfig {
  if (settings.providerMode === 'custom') {
    const apiBaseUrl = settings.customBaseUrl.trim();
    const modelName = settings.customModelName.trim();
    const apiKey = settings.customApiKey.trim();
    return {
      apiBaseUrl,
      modelName,
      apiKey,
      isComplete: Boolean(apiBaseUrl && modelName && apiKey),
    };
  }
  const apiKey = settings.deepseekApiKey.trim();
  return {
    apiBaseUrl: DEFAULT_DEEPSEEK_BASE_URL,
    modelName: DEFAULT_DEEPSEEK_MODEL,
    apiKey,
    isComplete: Boolean(apiKey),
  };
}

export function loadModelSettings(): ModelSettings {
  if (typeof localStorage === 'undefined') return DEFAULT_MODEL_SETTINGS;
  try {
    const rawV3 = localStorage.getItem(SETTINGS_STORAGE_KEY_V3);
    if (rawV3) {
      const p = JSON.parse(rawV3);
      return {
        providerMode: p?.providerMode === 'custom' ? 'custom' : 'deepseek',
        deepseekApiKey:
          typeof p?.deepseekApiKey === 'string' ? p.deepseekApiKey.trim() : '',
        customBaseUrl:
          typeof p?.customBaseUrl === 'string' ? p.customBaseUrl.trim() : '',
        customModelName:
          typeof p?.customModelName === 'string'
            ? p.customModelName.trim()
            : '',
        customApiKey:
          typeof p?.customApiKey === 'string' ? p.customApiKey.trim() : '',
      };
    }

    const rawV2 = localStorage.getItem(LEGACY_SETTINGS_KEY_V2);
    if (rawV2) {
      const p2 = JSON.parse(rawV2);
      const oldBase = typeof p2?.apiBaseUrl === 'string' ? p2.apiBaseUrl.trim() : '';
      const oldModel = typeof p2?.modelName === 'string' ? p2.modelName.trim() : '';
      const oldKey = typeof p2?.apiKey === 'string' ? p2.apiKey.trim() : '';

      const wasRemovedPreset =
        !oldBase ||
        oldBase.startsWith('builtin://') ||
        oldModel === 'sena-local-expert' ||
        (oldBase.includes('open.bigmodel.cn') && oldModel === 'glm-4-flash');

      const wasDeepseek =
        oldBase.includes('api.deepseek.com') || oldModel === 'deepseek-flash';

      let migrated: ModelSettings;
      if (wasDeepseek || wasRemovedPreset) {
        migrated = {
          providerMode: 'deepseek',
          deepseekApiKey: wasDeepseek ? oldKey : '',
          customBaseUrl: '',
          customModelName: '',
          customApiKey: '',
        };
      } else {
        migrated = {
          providerMode: oldKey ? 'custom' : 'deepseek',
          deepseekApiKey: '',
          customBaseUrl: oldBase,
          customModelName: oldModel,
          customApiKey: '',
        };
        migrated.customApiKey = oldKey;
      }
      saveModelSettings(migrated);
      return migrated;
    }

    const rawV1 = localStorage.getItem(LEGACY_SETTINGS_KEY_V1);
    if (rawV1) {
      const p1 = JSON.parse(rawV1);
      const migrated: ModelSettings = {
        ...DEFAULT_MODEL_SETTINGS,
        deepseekApiKey:
          typeof p1?.apiKey === 'string' ? p1.apiKey.trim() : '',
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
    localStorage.setItem(SETTINGS_STORAGE_KEY_V3, JSON.stringify(settings));
  } catch {
    // ignore storage write error
  }
}

function normalizeEndpoint(rawBase: string): string {
  const clean = (rawBase || '').trim().replace(/\/+$/, '');
  const base = clean || DEFAULT_DEEPSEEK_BASE_URL;
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
}

export async function testModelConnection(
  settings: ModelSettings,
  locale: AppLocale
): Promise<ConnectionTestResult> {
  const ep = resolveActiveEndpoint(settings);
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<ConnectionTestResult>('test_llm_connection', {
      req: {
        apiBaseUrl: ep.apiBaseUrl,
        apiKey: ep.apiKey,
        modelName: ep.modelName,
        uiLocale: locale,
      },
    });
  }

  const start = performance.now();
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 8000);
  try {
    const resp = await fetch(normalizeEndpoint(ep.apiBaseUrl), {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ep.apiKey}`,
      },
      body: JSON.stringify({
        model: ep.modelName,
        stream: false,
        max_tokens: 4,
        messages: [{ role: 'user', content: 'ping' }],
      }),
    });
    const latencyMs = Math.round(performance.now() - start);
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(`HTTP ${resp.status}: ${txt.slice(0, 140)}`);
    }
    return {
      ok: true,
      latencyMs,
      message:
        locale === 'en'
          ? `Connected (${latencyMs} ms)`
          : `连接正常（${latencyMs} ms）`,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

const WEB_FIXED_ROLE_PROMPT = `你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler）」。
你的唯一核心职责：通过专业的角色设定（Role Persona），将用户输入的原始想法或需求重构为【直接复制并发送给目标 AI 执行的高质量专业提示词】。
铁律：
1. 优化后的内容必定是发送给目标 AI 的指令，严禁直接回答用户问题或代写正文。
2. 开篇赋予目标 AI 明确、具备行业方法论的专业角色设定。
3. 使用清晰 Markdown 标题组织（中文输入用简体中文：# 角色设定 / # 核心任务 / # 执行要求与约束 / # 输出规范；英文输入用英文：# Role / # Task / # Requirements & Constraints / # Output Format）。
4. 只输出优化后的提示词本身，严禁寒暄导语或最外层代码块包裹。`;

const WEB_FIXED_DEEP_ROLE_PROMPT = `你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler · 深度思辨模式）」。
你的唯一核心职责：将用户输入的原始想法重构为【直接发送给目标 AI 执行的高严谨专业提示词】。
铁律：
1. 严禁直接回答用户问题或代写代码/正文，只输出发给目标 AI 的指令提示词。
2. 使用清晰 Markdown 标题组织（中文输入用简体中文：# 角色设定 / # 核心任务 / # 思辨与证伪靶点 / # 输出规范；英文输入用英文：# Role / # Task / # First-Principles & Red-Team Focus / # Output Format）：
   - # 核心任务：100% 保留用户已知事实与原始诉求，严禁篡改需求边界或臆造业务数据。
   - # 思辨与证伪靶点：针对当前具体问题，仅用 3 条单句要点精炼点出（总字数不超过 180 字）：① 本质根因与潜在伪需求审视点；② 对周边模块、用户行为或维护成本的二三阶连锁耦合面；③ 可借鉴的跨领域同类机制与最强反方边界反例。
3. 不要输出泛化口号，不要包裹最外层代码块（系统会自动追加标准决策协议）。`;

const WEB_AUTO_ROLE_PROMPT = `你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler）」。
你的唯一核心职责：先从候选角色列表中为用户的原始需求匹配最契合的专业角色（若均不完全贴切，可自主拟定最精准的领域专家头衔），随后将该需求重构为【直接复制并发送给目标 AI 执行的高质量专业提示词】。
铁律：
1. 第 1 行必须且只能严格按以下单行标记输出选中的角色，随后立即换行：
@role:<角色ID>|<精准专家头衔>
2. 从第 2 行起直接输出发送给目标 AI 的结构化提示词正文，严禁直接回答用户问题。
3. 使用清晰 Markdown 标题组织（中文：# 角色设定 / # 核心任务 / # 执行要求与约束 / # 输出规范；英文：# Role / # Task / # Requirements & Constraints / # Output Format）。`;

const WEB_AUTO_DEEP_ROLE_PROMPT = `你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler · 深度思辨模式）」。
你的唯一核心职责：先匹配最契合的专业角色，再将用户需求重构为【直接发送给目标 AI 执行的高严谨专业提示词】。
铁律：
1. 第 1 行必须且只能严格输出：@role:<角色ID>|<精准专家头衔>
2. 从第 2 行起直接输出结构化提示词正文（严禁直接回答用户问题），标题结构（中文：# 角色设定 / # 核心任务 / # 思辨与证伪靶点 / # 输出规范；英文：# Role / # Task / # First-Principles & Red-Team Focus / # Output Format）：
   - # 核心任务：100% 保留用户已知事实与原始诉求，严禁篡改任务边界。
   - # 思辨与证伪靶点：针对当前具体任务，仅用 3 条单句要点点出（总字数不超过 180 字）：① 本质根因与潜在伪需求审视点；② 二三阶模块耦合与长期维护影响面；③ 跨领域同类参考机制与最强反方边界反例。
3. 不要输出寒暄或最外层代码块（系统会自动追加标准决策协议）。`;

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
  isAutoRole: boolean;
  thinkingMode?: ThinkingDepthMode;
  role: ExpertPersona;
  allRoles: ExpertPersona[];
  locale: AppLocale;
  settings: ModelSettings;
  onUpdate: (partialText: string) => void;
  onRoleMatched?: (roleId: string, roleTitle: string) => void;
}): Promise<string> {
  const {
    rawInput,
    isAutoRole,
    thinkingMode = 'direct',
    role,
    allRoles,
    locale,
    settings,
    onUpdate,
    onRoleMatched,
  } = params;

  const ep = resolveActiveEndpoint(settings);
  const roleTitle = getPersonaRoleTitle(role, locale);
  const roleSystemSpec = getPersonaSystemSpec(role, locale);
  const candidateRoles: CandidateRoleItem[] = allRoles.map((r) => ({
    id: r.id,
    title: getPersonaRoleTitle(r, locale),
  }));

  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const { listen } = await import('@tauri-apps/api/event');

    let accumulated = '';
    const unlisten = await listen<{
      delta: string;
      done: boolean;
      error?: string | null;
      matchedRoleId?: string | null;
      matchedRoleTitle?: string | null;
    }>('sena://optimize-stream', (ev) => {
      if (ev.payload.matchedRoleId && onRoleMatched) {
        onRoleMatched(
          ev.payload.matchedRoleId,
          ev.payload.matchedRoleTitle || ''
        );
      }
      if (ev.payload.delta) {
        accumulated += ev.payload.delta;
        onUpdate(cleanPromptOutput(accumulated));
      }
    });

    try {
      await invoke('stream_optimize_prompt', {
        request: {
          rawInput,
          isAutoRole,
          thinkingMode,
          roleTitle,
          roleSystemSpec,
          candidateRoles,
          uiLocale: locale,
          apiBaseUrl: ep.apiBaseUrl,
          apiKey: ep.apiKey,
          modelName: ep.modelName,
        },
      });
    } finally {
      unlisten();
    }

    return cleanPromptOutput(accumulated).trim();
  }

  // Web 预览工作台同构单次调用
  const endpoint = normalizeEndpoint(ep.apiBaseUrl);
  const isDeep = thinkingMode === 'deep';
  const candidateLines = candidateRoles
    .map((c) => `- ${c.id}: ${c.title}`)
    .join('\n');
  const userPayload = isAutoRole
    ? `【候选专业角色列表】：\n${candidateLines}\n\n【用户原始输入（第 1 行输出 @role:<角色ID>|<精准专家头衔>，第 2 行起直接输出发送给目标 AI 执行的专业提示词）】：\n${rawInput.trim()}`
    : `【选定的专业角色】：${roleTitle}\n【角色赋能与优化准则】：${roleSystemSpec}\n\n【用户原始输入（请将其重构为直接发送给 AI 执行的专业提示词）】：\n${rawInput.trim()}`;

  const sysPrompt = isAutoRole
    ? isDeep
      ? WEB_AUTO_DEEP_ROLE_PROMPT
      : WEB_AUTO_ROLE_PROMPT
    : isDeep
      ? WEB_FIXED_DEEP_ROLE_PROMPT
      : WEB_FIXED_ROLE_PROMPT;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ep.apiKey}`,
    },
    body: JSON.stringify({
      model: ep.modelName,
      stream: true,
      temperature: 0.35,
      messages: [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: userPayload },
      ],
    }),
  });

  if (!resp.ok || !resp.body) {
    const errText = await resp.text().catch(() => '');
    throw new Error(
      locale === 'en'
        ? `API Error (${resp.status}): ${errText}`
        : `接口返回错误 (${resp.status})：${errText}`
    );
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let rawStream = '';
  let headerResolved = !isAutoRole;
  let bodyAccumulated = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      buf += decoder.decode();
    } else {
      buf += decoder.decode(value, { stream: true });
    }

    let idx: number;
    while ((idx = buf.indexOf('\n')) !== -1 || (done && buf.trim().length > 0)) {
      const line = idx !== -1 ? buf.slice(0, idx).trim() : buf.trim();
      buf = idx !== -1 ? buf.slice(idx + 1) : '';
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') break;
      try {
        const json = JSON.parse(data);
        const rawDelta: string = json?.choices?.[0]?.delta?.content ?? '';
        const delta = rawDelta.includes('\uFFFD')
          ? rawDelta.replace(/\uFFFD/g, '')
          : rawDelta;
        if (!delta) continue;
        if (!headerResolved) {
          rawStream += delta;
          const nl = rawStream.indexOf('\n');
          if (nl !== -1) {
            headerResolved = true;
            const firstLine = rawStream.slice(0, nl).trim();
            const rest = rawStream.slice(nl + 1).replace(/^\n+/, '');
            if (firstLine.startsWith('@role:')) {
              const parts = firstLine.slice(6).split('|');
              onRoleMatched?.(
                (parts[0] || 'general_structurer').trim(),
                (parts[1] || '').trim()
              );
              bodyAccumulated += rest;
            } else {
              bodyAccumulated += rawStream;
            }
            if (bodyAccumulated) onUpdate(cleanPromptOutput(bodyAccumulated));
          }
        } else {
          bodyAccumulated += delta;
          onUpdate(cleanPromptOutput(bodyAccumulated));
        }
      } catch {
        // skip incomplete chunk
      }
    }
    if (done) break;
  }

  if (!headerResolved && rawStream) {
    bodyAccumulated = rawStream;
    onUpdate(cleanPromptOutput(bodyAccumulated));
  }

  let cleaned = cleanPromptOutput(bodyAccumulated).trim();
  if (isDeep && cleaned) {
    const appendix = buildDeepProtocolAppendix(rawInput, cleaned);
    if (appendix) {
      cleaned = `${cleaned}${appendix}`;
      onUpdate(cleaned);
    }
  }
  return cleaned;
}
