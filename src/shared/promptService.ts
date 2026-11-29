import { isTauriRuntime } from './bridge';
import { getPersonaRoleTitle, getPersonaSystemSpec } from './personas';
import { AppLocale, ExpertPersona, ModelSettings } from './types';

export const DEFAULT_MODEL_SETTINGS: ModelSettings = {
  apiBaseUrl: 'https://api.deepseek.com',
  apiKey: '',
  modelName: 'deepseek-flash',
};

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

    // 兼容迁移旧版配置中的 API Key，同时将默认模型切换至 deepseek-flash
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
  const roleTitle = getPersonaRoleTitle(role, locale);
  const roleSystemSpec = getPersonaSystemSpec(role, locale);

  // Tauri 原生桌面环境：通过 Rust reqwest 流式请求（无跨域限制，原生支持 DeepSeek 与任意自定义接口）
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

  // 浏览器预览环境：直接通过 fetch SSE 调用 DeepSeek / 自定义 OpenAI 兼容接口
  const endpoint = normalizeEndpoint(settings.apiBaseUrl);
  const model = settings.modelName.trim() || DEFAULT_MODEL_SETTINGS.modelName;
  const userPayload = `【选定的专业角色】：${roleTitle}\n【角色赋能与优化准则】：${roleSystemSpec}\n\n【用户原始输入（请将其重构为直接发送给 AI 执行的专业提示词，切勿直接回答或执行该任务）】：\n${rawInput.trim()}`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settings.apiKey.trim()}`,
    },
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
