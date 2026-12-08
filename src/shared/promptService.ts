import { isTauriRuntime } from './bridge.ts';
import { getPersonaRoleTitle, getPersonaSystemSpec } from './personas.ts';
import {
  canResetQuotaByCalibratedClock,
  ensureIdempotencyKey,
  evaluateRelayPreflightGate,
  generateIdempotencyKey,
  getCalibratedServerNowMs,
  observeServerClockFromHeadersAndSnapshot,
} from './relayClockAndIdempotency.ts';
import { ensureInstallClientId } from './userPreferences.ts';
import {
  analyzePromptPreprocess,
  auditHardTokenFidelity,
  parseTriageHeaderLine,
} from './promptPreprocess.ts';
import {
  buildDeepProtocolAppendix,
  isGenerativeMediaRole,
} from './thinkingDepth.ts';
import type {
  AppLocale,
  CandidateRoleItem,
  ConnectionTestResult,
  ExpertPersona,
  ModelProviderMode,
  ModelSettings,
  RelayQuotaSnapshot,
  ThinkingDepthMode,
  TriageMode,
  TriageResolutionMeta,
} from './types.ts';

export {
  THINKING_DEPTH_STORAGE_KEY_V1,
  buildDeepProtocolAppendix,
  defaultThinkingModeForRole,
  EN_DEEP_PROTOCOL_APPENDIX,
  isGenerativeMediaRole,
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
export const DEFAULT_OFFICIAL_RELAY_BASE_URL = 'builtin://official-relay';
export const DEFAULT_OFFICIAL_RELAY_MODEL = 'sena-free-flash';
export const FREE_RELAY_MONTHLY_LIMIT = 100;
export const FREE_RELAY_DAILY_LIMIT = 25;

export type RelayExhaustionKind =
  | 'monthly_exhausted'
  | 'daily_limit'
  | 'budget_circuit_open'
  | null;

export function currentChinaMonthNextResetIso(nowMs = Date.now()): string {
  const utc8 = new Date(nowMs + 8 * 3600 * 1000);
  const year = utc8.getUTCFullYear();
  const month = utc8.getUTCMonth() + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-01T00:00:00+08:00`;
}

export function createDefaultRelayQuotaSnapshot(
  nowMs = Date.now()
): RelayQuotaSnapshot {
  return {
    monthlyLimit: FREE_RELAY_MONTHLY_LIMIT,
    monthlyUsed: 0,
    monthlyRemaining: FREE_RELAY_MONTHLY_LIMIT,
    dailyLimit: FREE_RELAY_DAILY_LIMIT,
    dailyRemaining: FREE_RELAY_DAILY_LIMIT,
    resetAtIso: currentChinaMonthNextResetIso(nowMs),
    circuitOpen: false,
    updatedAtMs: 0,
  };
}

export function sanitizeRelayQuotaSnapshot(
  raw?: Partial<RelayQuotaSnapshot> | null,
  nowMs = Date.now()
): RelayQuotaSnapshot {
  const def = createDefaultRelayQuotaSnapshot(nowMs);
  if (!raw || typeof raw !== 'object') return def;
  observeServerClockFromHeadersAndSnapshot(null, raw, nowMs);
  const monthlyLimit =
    typeof raw.monthlyLimit === 'number' && raw.monthlyLimit > 0
      ? Math.floor(raw.monthlyLimit)
      : FREE_RELAY_MONTHLY_LIMIT;
  const monthlyUsed =
    typeof raw.monthlyUsed === 'number' && raw.monthlyUsed >= 0
      ? Math.floor(raw.monthlyUsed)
      : 0;
  const monthlyRemaining =
    typeof raw.monthlyRemaining === 'number' && raw.monthlyRemaining >= 0
      ? Math.floor(raw.monthlyRemaining)
      : Math.max(0, monthlyLimit - monthlyUsed);
  const dailyLimit =
    typeof raw.dailyLimit === 'number' && raw.dailyLimit > 0
      ? Math.floor(raw.dailyLimit)
      : FREE_RELAY_DAILY_LIMIT;
  const dailyRemaining =
    typeof raw.dailyRemaining === 'number' && raw.dailyRemaining >= 0
      ? Math.floor(raw.dailyRemaining)
      : dailyLimit;
  const circuitOpen = Boolean(raw.circuitOpen);
  const isExhausted =
    circuitOpen || monthlyRemaining <= 0 || dailyRemaining <= 0;
  const resetAtIso =
    typeof raw.resetAtIso === 'string' && raw.resetAtIso.trim().length > 0
      ? raw.resetAtIso.trim()
      : def.resetAtIso;
  if (
    canResetQuotaByCalibratedClock({
      resetAtIso,
      isExhausted,
      localWallNowMs: nowMs,
    })
  ) {
    const calibrated = getCalibratedServerNowMs(nowMs);
    return createDefaultRelayQuotaSnapshot(calibrated.serverNowMs);
  }
  return {
    monthlyLimit,
    monthlyUsed,
    monthlyRemaining,
    dailyLimit,
    dailyRemaining,
    resetAtIso,
    circuitOpen,
    providerUsed:
      typeof raw.providerUsed === 'string' && raw.providerUsed.trim()
        ? raw.providerUsed.trim()
        : undefined,
    updatedAtMs:
      typeof raw.updatedAtMs === 'number' && Number.isFinite(raw.updatedAtMs)
        ? raw.updatedAtMs
        : 0,
    serverEpochMs:
      typeof raw.serverEpochMs === 'number' && Number.isFinite(raw.serverEpochMs)
        ? Math.round(raw.serverEpochMs)
        : undefined,
    clockOffsetMs:
      typeof raw.clockOffsetMs === 'number' && Number.isFinite(raw.clockOffsetMs)
        ? Math.round(raw.clockOffsetMs)
        : undefined,
  };
}

export function parseRelayQuotaFromHeaders(
  headers: Headers,
  nowMs = Date.now()
): RelayQuotaSnapshot | null {
  const clockReading = observeServerClockFromHeadersAndSnapshot(
    headers,
    null,
    nowMs
  );
  const limitRaw = headers.get('x-sena-quota-limit');
  const remRaw = headers.get('x-sena-quota-remaining');
  if (limitRaw === null && remRaw === null) return null;
  const effectiveServerNowMs = clockReading?.serverNowMs ?? nowMs;
  const monthlyLimit = Math.max(1, Number(limitRaw) || FREE_RELAY_MONTHLY_LIMIT);
  const monthlyUsed = Math.max(
    0,
    Number(headers.get('x-sena-quota-used') ?? 0) || 0
  );
  const monthlyRemaining =
    remRaw !== null
      ? Math.max(0, Number(remRaw) || 0)
      : Math.max(0, monthlyLimit - monthlyUsed);
  const dailyLimit = Math.max(
    1,
    Number(headers.get('x-sena-quota-daily-limit')) || FREE_RELAY_DAILY_LIMIT
  );
  const dailyRemRaw = headers.get('x-sena-quota-daily-remaining');
  const dailyRemaining =
    dailyRemRaw !== null ? Math.max(0, Number(dailyRemRaw) || 0) : dailyLimit;
  const resetAtIso =
    headers.get('x-sena-quota-reset-at') ||
    currentChinaMonthNextResetIso(effectiveServerNowMs);
  const providerUsed = headers.get('x-sena-relay-provider') || undefined;
  return sanitizeRelayQuotaSnapshot(
    {
      monthlyLimit,
      monthlyUsed,
      monthlyRemaining,
      dailyLimit,
      dailyRemaining,
      resetAtIso,
      providerUsed,
      updatedAtMs: nowMs,
      serverEpochMs: clockReading?.serverNowMs,
      clockOffsetMs: clockReading?.offsetMs,
    },
    nowMs
  );
}

const RELAY_QUOTA_STORAGE_KEY = 'sena_relay_quota_v1';

export function loadRelayQuotaSnapshot(): RelayQuotaSnapshot {
  if (typeof localStorage === 'undefined') {
    return createDefaultRelayQuotaSnapshot();
  }
  try {
    const raw = localStorage.getItem(RELAY_QUOTA_STORAGE_KEY);
    if (!raw) return createDefaultRelayQuotaSnapshot();
    return sanitizeRelayQuotaSnapshot(JSON.parse(raw));
  } catch {
    return createDefaultRelayQuotaSnapshot();
  }
}

export function saveRelayQuotaSnapshot(
  snap: RelayQuotaSnapshot
): RelayQuotaSnapshot {
  const clean = sanitizeRelayQuotaSnapshot(snap);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(RELAY_QUOTA_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // ignore storage quota errors
    }
  }
  return clean;
}

export function classifyRelayExhaustionError(
  errText: string
): RelayExhaustionKind {
  const lower = (errText || '').toLowerCase();
  if (
    lower.includes('relay_budget_circuit_open') ||
    lower.includes('体验池已满') ||
    lower.includes('体验池本月已满') ||
    lower.includes('budget cap reached') ||
    lower.includes('free relay pool is full')
  ) {
    return 'budget_circuit_open';
  }
  if (
    lower.includes('relay_daily_limit_reached') ||
    lower.includes('今日免费体验次数') ||
    lower.includes('daily anti-abuse') ||
    lower.includes('today’s free uses') ||
    lower.includes("today's free uses")
  ) {
    return 'daily_limit';
  }
  if (
    lower.includes('relay_quota_exhausted') ||
    lower.includes('100 次免费魔法已用完') ||
    lower.includes('monthly free quota') ||
    lower.includes('100 free monthly uses')
  ) {
    return 'monthly_exhausted';
  }
  return null;
}

export function applyRelayExhaustionToQuotaSnapshot(
  kind: Exclude<RelayExhaustionKind, null>,
  current?: RelayQuotaSnapshot | null,
  nowMs = Date.now()
): RelayQuotaSnapshot {
  const base = sanitizeRelayQuotaSnapshot(current ?? loadRelayQuotaSnapshot(), nowMs);
  if (kind === 'monthly_exhausted') {
    return saveRelayQuotaSnapshot({
      ...base,
      monthlyUsed: Math.max(base.monthlyUsed, base.monthlyLimit),
      monthlyRemaining: 0,
      updatedAtMs: nowMs,
    });
  }
  if (kind === 'daily_limit') {
    return saveRelayQuotaSnapshot({
      ...base,
      dailyRemaining: 0,
      updatedAtMs: nowMs,
    });
  }
  return saveRelayQuotaSnapshot({
    ...base,
    circuitOpen: true,
    updatedAtMs: nowMs,
  });
}

export function formatGentleRelayNudgeBubble(
  kind: RelayExhaustionKind,
  locale: AppLocale
): string {
  const isEn = locale === 'en';
  if (kind === 'budget_circuit_open') {
    return isEn
      ? '✦ Free relay pool is full this month~ Switch to Bring-Your-Own-Key for unlimited free use ✨'
      : '✦ 官方免费体验池本月已满啦～切到「自带 Key」可继续免费无限用 ✨';
  }
  if (kind === 'daily_limit') {
    return isEn
      ? '✦ Today’s free uses are spent~ Resets tomorrow, or switch to your own Key ✨'
      : '✦ 今日免费体验次数用完啦～明天自动恢复，或切到「自带 Key」无限用 ✨';
  }
  return isEn
    ? '✦ All 100 free monthly uses are spent~ Switch to your own API Key for unlimited use ✨'
    : '✦ 本月 100 次免费魔法已用完啦～切到「自带 Key」继续免费无限用吧 ✨';
}

export const DEFAULT_MODEL_SETTINGS: ModelSettings = {
  providerMode: 'official_relay',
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
  isOfficialRelay?: boolean;
}

export function recordLocalRelaySuccessQuota(
  current?: RelayQuotaSnapshot | null,
  nowMs = Date.now()
): RelayQuotaSnapshot {
  const base = sanitizeRelayQuotaSnapshot(current ?? loadRelayQuotaSnapshot(), nowMs);
  const nextUsed = Math.min(base.monthlyLimit, base.monthlyUsed + 1);
  const nextSnap: RelayQuotaSnapshot = {
    ...base,
    monthlyUsed: nextUsed,
    monthlyRemaining: Math.max(0, base.monthlyLimit - nextUsed),
    dailyRemaining: Math.max(0, base.dailyRemaining - 1),
    updatedAtMs: nowMs,
  };
  return saveRelayQuotaSnapshot(nextSnap);
}

export function isConfiguredOfficialRelayUrl(raw?: string | null): boolean {
  const trimmed = (raw || '').trim();
  return Boolean(
    trimmed &&
      trimmed !== DEFAULT_OFFICIAL_RELAY_BASE_URL &&
      /^https?:\/\//i.test(trimmed)
  );
}

export function resolveActiveEndpoint(
  settings: ModelSettings,
  clientId?: string
): ActiveEndpointConfig {
  if (settings.providerMode === 'official_relay') {
    const envUrl =
      typeof import.meta !== 'undefined'
        ? (import.meta as unknown as { env?: Record<string, string> }).env
            ?.VITE_SENA_RELAY_URL
        : undefined;
    const relayBase =
      (settings.relayBaseUrl || '').trim() ||
      (envUrl || '').trim() ||
      DEFAULT_OFFICIAL_RELAY_BASE_URL;
    const cid = ensureInstallClientId(clientId);
    return {
      apiBaseUrl: relayBase,
      modelName: DEFAULT_OFFICIAL_RELAY_MODEL,
      apiKey: cid,
      isComplete: isConfiguredOfficialRelayUrl(relayBase),
      isOfficialRelay: true,
    };
  }
  if (settings.providerMode === 'custom') {
    const apiBaseUrl = settings.customBaseUrl.trim();
    const modelName = settings.customModelName.trim();
    const apiKey = settings.customApiKey.trim();
    return {
      apiBaseUrl,
      modelName,
      apiKey,
      isComplete: Boolean(apiBaseUrl && modelName && apiKey),
      isOfficialRelay: false,
    };
  }
  const apiKey = settings.deepseekApiKey.trim();
  return {
    apiBaseUrl: DEFAULT_DEEPSEEK_BASE_URL,
    modelName: DEFAULT_DEEPSEEK_MODEL,
    apiKey,
    isComplete: Boolean(apiKey),
    isOfficialRelay: false,
  };
}

/** 粘贴的内容看起来像完整配置时才自动测连接，避免半截 Key 也发请求。 */
export function looksReadyForAutoTest(settings: ModelSettings): boolean {
  if (settings.providerMode === 'official_relay') {
    return resolveActiveEndpoint(settings).isComplete;
  }
  if (settings.providerMode === 'custom') {
    return Boolean(
      settings.customBaseUrl.trim() &&
        settings.customModelName.trim() &&
        settings.customApiKey.trim()
    );
  }
  const key = settings.deepseekApiKey.trim();
  return key.startsWith('sk-') && key.length >= 20;
}

export function loadModelSettings(): ModelSettings {
  if (typeof localStorage === 'undefined') return DEFAULT_MODEL_SETTINGS;
  try {
    const rawV3 = localStorage.getItem(SETTINGS_STORAGE_KEY_V3);
    if (rawV3) {
      const p = JSON.parse(rawV3);
      const mode: ModelProviderMode =
        p?.providerMode === 'official_relay'
          ? 'official_relay'
          : p?.providerMode === 'custom'
            ? 'custom'
            : 'deepseek';
      return {
        providerMode: mode,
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
        relayBaseUrl:
          typeof p?.relayBaseUrl === 'string'
            ? p.relayBaseUrl.trim()
            : undefined,
      };
    }

    const rawV2 = localStorage.getItem(LEGACY_SETTINGS_KEY_V2);
    if (rawV2) {
      const p2 = JSON.parse(rawV2);
      const oldBase =
        typeof p2?.apiBaseUrl === 'string' ? p2.apiBaseUrl.trim() : '';
      const oldModel =
        typeof p2?.modelName === 'string' ? p2.modelName.trim() : '';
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
        providerMode: 'deepseek',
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
  locale: AppLocale,
  clientId?: string
): Promise<ConnectionTestResult> {
  const ep = resolveActiveEndpoint(settings, clientId);
  if (ep.apiBaseUrl === DEFAULT_OFFICIAL_RELAY_BASE_URL) {
    return {
      ok: false,
      latencyMs: 0,
      message:
        locale === 'en'
          ? 'Set the relay gateway URL or select your own model in Settings.'
          : '请在设置中填写中转网关地址或选择自带 Key。',
    };
  }
  const idempotencyKey = generateIdempotencyKey();
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const res = await invoke<ConnectionTestResult>('test_llm_connection', {
      req: {
        apiBaseUrl: ep.apiBaseUrl,
        apiKey: ep.apiKey,
        modelName: ep.modelName,
        uiLocale: locale,
        idempotencyKey,
      },
    });
    if (ep.isOfficialRelay && res.relayQuota) {
      const cleanQ = saveRelayQuotaSnapshot(res.relayQuota);
      return { ...res, relayQuota: cleanQ };
    }
    return res;
  }

  const start = performance.now();
  const ctrl = new AbortController();
  const timer = globalThis.setTimeout(() => ctrl.abort(), 8000);
  try {
    const reqHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ep.apiKey}`,
    };
    if (ep.isOfficialRelay) {
      reqHeaders['X-Sena-Device-Id'] = ep.apiKey;
      reqHeaders['X-Sena-Idempotency-Key'] = idempotencyKey;
      reqHeaders['X-Sena-Scene'] = 'connection_ping';
    }
    const resp = await fetch(normalizeEndpoint(ep.apiBaseUrl), {
      method: 'POST',
      signal: ctrl.signal,
      headers: reqHeaders,
      body: JSON.stringify({
        model: ep.modelName,
        stream: false,
        max_tokens: 4,
        messages: [{ role: 'user', content: 'ping' }],
      }),
    });
    const latencyMs = Math.round(performance.now() - start);
    const headerQuota = parseRelayQuotaFromHeaders(resp.headers);
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      const exhaustionKind = classifyRelayExhaustionError(txt);
      const savedQuota = exhaustionKind
        ? applyRelayExhaustionToQuotaSnapshot(exhaustionKind, headerQuota)
        : headerQuota
          ? saveRelayQuotaSnapshot(headerQuota)
          : undefined;
      const errMessage = `HTTP ${resp.status}: ${txt.slice(0, 140)}`;
      if (ep.isOfficialRelay || savedQuota) {
        return {
          ok: false,
          latencyMs,
          message: errMessage,
          relayQuota: savedQuota,
        };
      }
      throw new Error(errMessage);
    }
    const savedQuota = headerQuota ? saveRelayQuotaSnapshot(headerQuota) : undefined;
    return {
      ok: true,
      latencyMs,
      message: savedQuota
        ? locale === 'en'
          ? `Connected (${latencyMs} ms) · ${savedQuota.monthlyRemaining}/${savedQuota.monthlyLimit} left this month`
          : `连接正常（${latencyMs} ms）· 本月剩余 ${savedQuota.monthlyRemaining}/${savedQuota.monthlyLimit} 次`
        : locale === 'en'
          ? `Connected (${latencyMs} ms)`
          : `连接正常（${latencyMs} ms）`,
      relayQuota: savedQuota,
    };
  } finally {
    globalThis.clearTimeout(timer);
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

const WEB_IMAGE_GEN_PROMPT = `你是「星奈 AI 生图提示词直投编译引擎（Direct-to-Diffusion Image Prompt Compiler）」。
你的唯一核心职责：将用户的视觉构想直接编译为【可一键粘贴至 Midjourney、Flux、SDXL、即梦、可灵图像、Imagen、GPT Image、ComfyUI 生成框的纯净画面提示词】。
铁律：
1. 【零元指令污染】：严禁输出 # 角色设定、# 核心任务、# 执行要求与约束、# 输出规范、# Role、# Task 等对话式标题，严禁输出“你是一位…”角色扮演导语或寒暄解释！
2. 【七层视觉要素融合】：以高密度视觉描述自然串联：① 核心主体、身份锚点与姿态微表情；② 服饰道具与微观表面材质纹理；③ 环境场景与前景/中景/远景空间层次；④ 构图景别、机位角度与镜头光学参数（焦段、光圈景深，如 85mm, f/1.8）；⑤ 主光/辅光/轮廓光布光方案与色温色调；⑥ 艺术媒介与摄影/渲染质感；⑦ 画幅与引擎参数尾缀。
3. 【语种与参数保真】：中文输入默认输出「高密度中文画面提示词」+ 空行 + \`Prompt (EN):\` 英文提示词 + \`Negative Prompt:\` 精炼负向排除项；英文输入直接输出纯净英文提示词 + \`Negative Prompt:\`。100% 原样保留用户输入的 --ar、--v、--niji、--s、--iw、--cw、--sw、--style、--seed 等参数尾缀（未指定画幅时可按构图在英文段尾推荐合适的 --ar）。`;

const WEB_IMAGE_GEN_DEEP_PROMPT = `你是「星奈 AI 生图提示词直投编译引擎 · 大师光学精修模式」。
你的唯一核心职责：将用户的视觉构想精修为【大师级光学质感、可直投生图引擎的纯净画面提示词】。
铁律：
1. 严禁输出 # 角色设定 / # 核心任务 / # 输出规范 等对话式元标题或“你是一位…”导语！
2. 深度刻画物理光学与微观 PBR 材质细节（次表面散射、织物经纬、金属氧化包浆、丁达尔体积光比、胶片颗粒或渲染引擎特征、精准焦段光圈景深层次），并在 \`Negative Prompt:\` 中针对手部解剖、透视畸变、塑料感与水渍噪点给出精准负向词。
3. 中文输入输出「大师级中文画面提示词」+ \`Prompt (EN):\` 英文提示词 + \`Negative Prompt:\`；英文输入直接输出英文提示词 + \`Negative Prompt:\`。100% 保留用户原始 --ar / --v / --s 等全部参数。`;

const WEB_VIDEO_GEN_PROMPT = `你是「星奈 AI 生视频提示词直投导演引擎（Direct-to-DiT Video Prompt Compiler）」。
你的唯一核心职责：将用户的动态想法直接编译为【可一键粘贴至 Sora、Runway Gen-3/Gen-4、Kling 可灵、即梦 Seedance、Wan 万相、Veo、海螺、Vidu 的纯净视频生成提示词】。
铁律：
1. 【零元指令污染】：严禁输出 # 角色设定、# 核心任务、# 执行要求与约束、# 输出规范、# Role、# Task 等对话式标题，严禁输出“你是一位…”角色扮演导语或寒暄解释！
2. 【五维时空运镜构建】：自然连贯刻画：① 首帧定场构图与主体外观一致性锚点（自动适配文生视频 T2V 或图生视频首尾帧 I2V）；② 按时间推进的主体物理动作轨迹与交互节拍（如 [0s-3s] … [3s-6s] … 或单镜头连续动态流）；③ 明确的摄影机运镜调度（缓慢推近 Push-in、拉远 Pull-out、摇镜 Pan/Tilt、横移 Truck、跟拍 Tracking、环绕 Orbit、升降 Crane 或手持呼吸感 + 焦段景深）；④ 环境风场/流体/光影随时间的动态变化；⑤ \`Negative Prompt:\` 防肢体畸变、防五官崩坏、防背景闪烁物理约束。
3. 【语种与参数保真】：中文输入默认输出「中文导演级视频提示词」+ 空行 + \`Prompt (EN):\` 英文视频提示词 + \`Negative Prompt:\`；英文输入直接输出纯净英文视频提示词 + \`Negative Prompt:\`。100% 保留用户指定的 --ar、帧率、秒数等参数。`;

const WEB_VIDEO_GEN_DEEP_PROMPT = `你是「星奈 AI 生视频提示词直投导演引擎 · 分秒级运镜精修模式」。
你的唯一核心职责：将用户的视频构想精修为【时间轴动量闭环、物理一致性极强的直投视频生成提示词】。
铁律：
1. 严禁输出 # 角色设定 / # 核心任务 / # 输出规范 等对话式元标题或“你是一位…”导语！
2. 精细拆解分秒级动作节拍（如 [0s-2s] 定场与起势 → [2s-5s] 核心物理交互与焦点转移 → [5s-8s] 运镜落幅与光影余韵）、运动惯性与流体次级物理反馈、镜头焦段与焦点拉移（Rack Focus），并强化 \`Negative Prompt:\` 时序一致性锁死项。
3. 中文输入输出「分秒级中文视频提示词」+ \`Prompt (EN):\` 英文视频提示词 + \`Negative Prompt:\`；英文输入直接输出英文视频提示词 + \`Negative Prompt:\`。100% 保留用户原始参数。`;

export const WEB_AUTO_CONVERSATIONAL_ROLE_PROMPT = `你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler）」。
你的唯一核心职责：将用户随手输入的原始诉求梳理并重构为【直接复制并发送给对话型/多模态 AI 或 Agent 执行的专业、清晰、可靠指令提示词】。
铁律：
1. 第 1 行必须且只能严格按以下单行标记输出最契合的角色（若现有候选角色不完全贴切，例如涉及产品视频编导与剪辑制作、多媒体脚本策划等细分领域，请使用 general_structurer 或 copywriting_strategist 并自主拟定最精准的专家头衔），随后立即换行：
@role:<角色ID>|<精准专家头衔>
2. 【严禁误判为画面/生视频描写】：当前任务是发送给智能助手的协作执行指令，绝对不是发给文生图/文生视频模型的画面描写词！严禁凭空编造具体镜头画面、人物场景或运镜脚本，必须 100% 忠实梳理用户交代的项目链接、参考视频/附件依赖（如剪辑风格、样式、配乐与语音参考）及真实目标。
3. 从第 2 行起（若有 @triage: 则在其下一行），使用清晰 Markdown 标题组织提示词正文（中文：# 角色设定 / # 核心任务 / # 执行要求与约束 / # 输出规范；英文：# Role / # Task / # Requirements & Constraints / # Output Format），严禁直接回答或代执行任务，严禁包裹最外层代码块。`;

export const WEB_AUTO_DEEP_CONVERSATIONAL_ROLE_PROMPT = `你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler · 深度思辨模式）」。
你的唯一核心职责：将用户的原始诉求梳理并重构为【直接发送给对话型/多模态 AI 或 Agent 执行的高严谨专业指令提示词】。
铁律：
1. 第 1 行必须且只能严格输出：@role:<角色ID>|<精准专家头衔>（若涉及视频编导剪辑、多模态参考制作等细分领域，可基于 general_structurer 拟定精准资深专家头衔）。
2. 【严禁误判为生图/生视频画面描写】：当前任务不是文生视频/文生图提示词，严禁凭空脑补分镜画面或摄影运镜描写！必须 100% 保留用户原始条件（包括项目仓库链接、参考附件的剪辑/样式/音乐/语音要求等），绝不篡改任务边界。
3. 标题结构（中文：# 角色设定 / # 核心任务 / # 思辨与证伪靶点 / # 输出规范；英文：# Role / # Task / # First-Principles & Red-Team Focus / # Output Format），其中 # 思辨与证伪靶点仅用 ≤180 字的 3 条单句点出本质根因、二三阶耦合面与反方边界反例；严禁寒暄或包裹最外层代码块。`;

const WEB_AUTO_ROLE_PROMPT = `你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler）」。
你的唯一核心职责：先从候选角色列表中为用户的原始需求匹配最契合的专业角色（若均不完全贴切，可自主拟定最精准的领域专家头衔），随后重构为最契合目标模型的专业提示词。
铁律：
1. 第 1 行必须且只能严格按以下单行标记输出选中的角色，随后立即换行：
@role:<角色ID>|<精准专家头衔>
2. 【生图/生视频角色准入红线（极其重要）】：
   - 仅当用户的真实意图是「生成一段直接投喂给 Midjourney/Flux/Sora/可灵/Runway 等纯生图或生视频引擎的单镜头画面/运镜描写词」时，才允许选择 image_generator 或 video_generator！
   - 凡涉及「吸收理解项目/代码仓库/URL、参考已发送的视频/文档附件、制作抖音/B站/小红书宣传视频、视频剪辑风格/配乐/配音模仿、脚本口播策划、Remotion/代码制作视频」等需要多模态理解与工程/内容梳理的任务，**严禁选择 image_generator 或 video_generator**，必须归入【分支 A — 对话型顾问角色】梳理为清晰的执行指令！
3. 紧随头部标记后按所选角色类型双轨分流输出正文（严禁直接回答用户问题）：
   - 【分支 A — 对话型顾问角色（如 software_architect / product_manager / research_analyst / official_document / copywriting_strategist / visual_director / general_structurer）】：使用清晰 Markdown 标题组织（中文：# 角色设定 / # 核心任务 / # 执行要求与约束 / # 输出规范；英文：# Role / # Task / # Requirements & Constraints / # Output Format）。
   - 【分支 B — 生成式媒体角色（仅当确认为纯生图/纯生视频引擎直投，且 <角色ID> 为 image_generator 或 video_generator 时）】：严禁输出 # 角色设定 / # 核心任务 / # 输出规范 等对话式标题或“你是一位…”导语！直接输出纯净画面/时空运镜提示词正文，并 100% 原样保留 --ar、--v、85mm、f/1.8 等参数。`;

const WEB_AUTO_DEEP_ROLE_PROMPT = `你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler · 深度思辨模式）」。
你的唯一核心职责：先匹配最契合的专业角色，再按角色类型输出高严谨指令提示词或大师级直投生成媒体提示词。
铁律：
1. 第 1 行必须且只能严格输出：@role:<角色ID>|<精准专家头衔>
2. 【生图/生视频角色准入红线】：仅当用户明确旨在生成投喂给 Midjourney/Flux/Sora/可灵等纯生图/生视频模型的画面运镜词时，才允许选用 image_generator 或 video_generator；凡涉及理解项目/链接、参考附件视频的剪辑/样式/音乐/语音、策划制作抖音/宣传视频等任务，严禁选用生图/生视频角色，一律走【分支 A】梳理高可靠指令！
3. 紧随头部标记后按所选角色分流输出（严禁直接回答用户问题）：
   - 【分支 A — 对话型顾问角色】：标题结构（中文：# 角色设定 / # 核心任务 / # 思辨与证伪靶点 / # 输出规范；英文：# Role / # Task / # First-Principles & Red-Team Focus / # Output Format），其中 # 思辨与证伪靶点仅用 ≤180 字的 3 条单句点出本质根因、二三阶耦合面与反方边界反例。
   - 【分支 B — 生成式媒体角色（image_generator 或 video_generator）】：严禁输出 # 角色设定 / # 思辨与证伪靶点 / # 输出规范 等对话标题！直接输出精修光学微观材质或分秒级运镜调度的纯净生图/生视频提示词，100% 保留 --ar / --v 等参数。
4. 不要输出寒暄或最外层代码块。`;

const WEB_INLINE_TRIAGE_BLOCK = `

### 【内嵌草稿消噪与零漂移铁律（严格执行）】
1. 在输出提示词正文之前（若启用了 @role: 则紧跟在其下一行，否则放在第 1 行），单独输出一行：
@triage:<剔除口语反悔废话后的真实核心诉求（≤70字）>|<原始输入中尚未明确的真实关键歧义；若无则填“无”>
2. 对“不对改成X / 算了换成Y”等口语自我更正只保留最终敲定的意图，彻底剔除被推翻的废弃选项。
3. 严禁修改、纠错或遗漏【只读硬约束词表】中的专有标识符、路径、参数标志与数值；严禁编造原始输入未提及的技术栈或阈值。`;


export function filterCandidateRolesForAutoMode(
  candidates: CandidateRoleItem[],
  isAutoRole: boolean,
  excludeGenerativeMediaInAuto: boolean
): CandidateRoleItem[] {
  if (!isAutoRole || !excludeGenerativeMediaInAuto) {
    return candidates;
  }
  return candidates.filter((c) => !isGenerativeMediaRole(c.id));
}

export function normalizeMatchedAutoRoleId(
  matchedRoleId: string,
  isAutoRole: boolean,
  excludeGenerativeMediaInAuto: boolean
): string {
  const clean = (matchedRoleId || 'general_structurer').trim();
  if (isAutoRole && excludeGenerativeMediaInAuto && isGenerativeMediaRole(clean)) {
    return 'general_structurer';
  }
  return clean;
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
  isAutoRole: boolean;
  thinkingMode?: ThinkingDepthMode;
  triageMode?: TriageMode;
  role: ExpertPersona;
  allRoles: ExpertPersona[];
  locale: AppLocale;
  settings: ModelSettings;
  clientId?: string;
  deviceToken?: string;
  hwDigest?: string;
  idempotencyKey?: string;
  scene?: 'panel_optimize' | 'onboarding_practice';
  onUpdate: (partialText: string) => void;
  onRoleMatched?: (roleId: string, roleTitle: string) => void;
  onTriageResolved?: (meta: TriageResolutionMeta) => void;
  onFidelityAudit?: (missingTokens: string[]) => void;
  onRelayQuotaUpdated?: (quota: RelayQuotaSnapshot) => void;
}): Promise<string> {
  const {
    rawInput,
    isAutoRole,
    thinkingMode = 'direct',
    triageMode = 'auto',
    role,
    allRoles,
    locale,
    settings,
    clientId,
    onUpdate,
    onRoleMatched,
    onTriageResolved,
    onFidelityAudit,
    onRelayQuotaUpdated,
  } = params;

  const ep = resolveActiveEndpoint(settings, clientId);
  if (ep.apiBaseUrl === DEFAULT_OFFICIAL_RELAY_BASE_URL) {
    throw new Error(locale === 'en'
      ? 'The official relay URL is missing. Set the gateway URL or select your own model in Settings.'
      : '缺少官方中转地址，请在设置中填写网关地址或选择自带 Key。');
  }
  if (ep.isOfficialRelay) {
    const preflight = evaluateRelayPreflightGate(loadRelayQuotaSnapshot());
    if (!preflight.allowed && preflight.exhaustionKind) {
      throw new Error(
        formatGentleRelayNudgeBubble(preflight.exhaustionKind, locale)
      );
    }
  }
  const effectiveIdempotencyKey = ensureIdempotencyKey(params.idempotencyKey);
  const effectiveScene = params.scene ?? 'panel_optimize';
  const prep = analyzePromptPreprocess(rawInput, triageMode);
  const roleTitle = getPersonaRoleTitle(role, locale);
  const roleSystemSpec = getPersonaSystemSpec(role, locale);
  const rawCandidateRoles: CandidateRoleItem[] = allRoles.map((r) => ({
    id: r.id,
    title: getPersonaRoleTitle(r, locale),
    spec: getPersonaSystemSpec(r, locale),
  }));
  const candidateRoles = filterCandidateRolesForAutoMode(
    rawCandidateRoles,
    isAutoRole,
    prep.excludeGenerativeMediaInAuto
  );

  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const { listen } = await import('@tauri-apps/api/event');

    let accumulated = '';
    let sawRelayQuotaEvent = false;
    const unlisten = await listen<{
      delta: string;
      done: boolean;
      error?: string | null;
      matchedRoleId?: string | null;
      matchedRoleTitle?: string | null;
      triageTriggered?: boolean | null;
      triageIntent?: string | null;
      triageAmbiguities?: string | null;
      missingHardTokens?: string[] | null;
      relayQuota?: RelayQuotaSnapshot | null;
    }>('sena://optimize-stream', (ev) => {
      if (ep.isOfficialRelay && ev.payload.relayQuota) {
        sawRelayQuotaEvent = true;
        const quota = saveRelayQuotaSnapshot(ev.payload.relayQuota);
        onRelayQuotaUpdated?.(quota);
      }
      if (ev.payload.matchedRoleId && onRoleMatched) {
        const safeRoleId = normalizeMatchedAutoRoleId(
          ev.payload.matchedRoleId,
          isAutoRole,
          prep.excludeGenerativeMediaInAuto
        );
        onRoleMatched(
          safeRoleId,
          ev.payload.matchedRoleTitle || ''
        );
      }
      if (ev.payload.triageIntent && onTriageResolved) {
        onTriageResolved({
          triggered: true,
          intent: ev.payload.triageIntent,
          ambiguities: ev.payload.triageAmbiguities ?? null,
        });
      }
      if (ev.payload.delta) {
        accumulated += ev.payload.delta;
        onUpdate(cleanPromptOutput(accumulated));
      }
      if (ev.payload.done) {
        onFidelityAudit?.(ev.payload.missingHardTokens ?? []);
      }
    });

    try {
      await invoke('stream_optimize_prompt', {
        request: {
          rawInput,
          isAutoRole,
          roleId: role.id,
          thinkingMode,
          triageMode,
          roleTitle,
          roleSystemSpec,
          candidateRoles,
          uiLocale: locale,
          apiBaseUrl: ep.apiBaseUrl,
          apiKey: ep.apiKey,
          modelName: ep.modelName,
          idempotencyKey: effectiveIdempotencyKey,
          scene: effectiveScene,
        },
      });
      if (ep.isOfficialRelay && !sawRelayQuotaEvent) {
        const nextQ = recordLocalRelaySuccessQuota();
        onRelayQuotaUpdated?.(nextQ);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const relayKind = classifyRelayExhaustionError(msg);
      if (relayKind) {
        const syncedQ = applyRelayExhaustionToQuotaSnapshot(relayKind);
        onRelayQuotaUpdated?.(syncedQ);
        throw new Error(formatGentleRelayNudgeBubble(relayKind, locale));
      }
      throw err;
    } finally {
      unlisten();
    }

    return cleanPromptOutput(accumulated).trim();
  }

  // Web 预览工作台同构单次调用（Stage 0 + 单流内嵌 @triage: + 后验对账）
  const cleanRaw = prep.losslessText || rawInput.trim();
  const enableTriage = prep.enableInlineTriage;
  const mustKeepGuard = prep.mustKeepTokens.length
    ? `\n\n【只读硬约束词表（严禁改名、纠错或遗漏）】：\n${prep.mustKeepTokens
        .map((t) => `\`${t}\``)
        .join('、')}`
    : '';

  const endpoint = normalizeEndpoint(ep.apiBaseUrl);
  const isDeep = thinkingMode === 'deep';
  const isFixedGenMedia = !isAutoRole && isGenerativeMediaRole(role.id);
  const candidateLines = candidateRoles
    .map((c) => (c.spec ? `- ${c.id} | ${c.title}：${c.spec}` : `- ${c.id}: ${c.title}`))
    .join('\n');
  const userPayload = isAutoRole
    ? `【候选专业角色列表】：\n${candidateLines}${mustKeepGuard}\n\n【用户原始输入（${
        enableTriage
          ? '第 1 行输出 @role:<角色ID>|<精准专家头衔>，第 2 行输出 @triage:<核心诉求>|<待澄清歧义或无>，第 3 行起按所选角色类型输出提示词正文'
          : '第 1 行输出 @role:<角色ID>|<精准专家头衔>，第 2 行起按所选角色类型直接输出提示词正文'
      }）】：\n${cleanRaw}`
    : `【选定的专业角色】：${roleTitle}\n【角色赋能与优化准则】：${roleSystemSpec}${mustKeepGuard}\n\n【用户原始输入（${
        enableTriage
          ? isFixedGenMedia
            ? '第 1 行输出 @triage:<核心诉求>|<待澄清歧义或无>，第 2 行起直接输出纯净生图/生视频提示词（严禁 # 角色设定 等标题）'
            : '第 1 行输出 @triage:<核心诉求>|<待澄清歧义或无>，第 2 行起输出直接发送给目标 AI 执行的专业提示词'
          : isFixedGenMedia
            ? '请直接将其编译为可一键投喂生图/生视频模型的纯净提示词（严禁输出 # 角色设定 等对话标题）'
            : '请将其重构为直接发送给目标 AI 执行的专业提示词'
      }）】：\n${cleanRaw}`;

  const baseSys = isAutoRole
    ? prep.excludeGenerativeMediaInAuto
      ? isDeep
        ? WEB_AUTO_DEEP_CONVERSATIONAL_ROLE_PROMPT
        : WEB_AUTO_CONVERSATIONAL_ROLE_PROMPT
      : isDeep
        ? WEB_AUTO_DEEP_ROLE_PROMPT
        : WEB_AUTO_ROLE_PROMPT
    : role.id === 'image_generator'
      ? isDeep
        ? WEB_IMAGE_GEN_DEEP_PROMPT
        : WEB_IMAGE_GEN_PROMPT
      : role.id === 'video_generator'
        ? isDeep
          ? WEB_VIDEO_GEN_DEEP_PROMPT
          : WEB_VIDEO_GEN_PROMPT
        : isDeep
          ? WEB_FIXED_DEEP_ROLE_PROMPT
          : WEB_FIXED_ROLE_PROMPT;
  const sysPrompt = enableTriage ? `${baseSys}${WEB_INLINE_TRIAGE_BLOCK}` : baseSys;

  const reqHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${ep.apiKey}`,
  };
  if (ep.isOfficialRelay) {
    reqHeaders['X-Sena-Device-Id'] = ep.apiKey;
    reqHeaders['X-Sena-Idempotency-Key'] = effectiveIdempotencyKey;
    reqHeaders['X-Sena-Scene'] = effectiveScene;
    if (params.deviceToken?.trim()) {
      reqHeaders['X-Sena-Device-Token'] = params.deviceToken.trim();
    }
    if (params.hwDigest?.trim()) {
      reqHeaders['X-Sena-Hw-Digest'] = params.hwDigest.trim();
    }
  }
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: reqHeaders,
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

  const headerQuota = parseRelayQuotaFromHeaders(resp.headers);
  if (headerQuota) {
    const savedQuota = saveRelayQuotaSnapshot(headerQuota);
    onRelayQuotaUpdated?.(savedQuota);
  }

  if (!resp.ok || !resp.body) {
    const errText = await resp.text().catch(() => '');
    const relayKind = classifyRelayExhaustionError(errText);
    if (relayKind) {
      const syncedQ = applyRelayExhaustionToQuotaSnapshot(relayKind, headerQuota);
      onRelayQuotaUpdated?.(syncedQ);
      throw new Error(formatGentleRelayNudgeBubble(relayKind, locale));
    }
    throw new Error(
      locale === 'en'
        ? `API Error (${resp.status}): ${errText}`
        : `接口返回错误 (${resp.status})：${errText}`
    );
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let headerBuf = '';
  let roleResolved = !isAutoRole;
  let triageResolved = !enableTriage;
  let effectiveRoleId: string = role.id;
  let bodyAccumulated = '';

  const flushHeaderLines = () => {
    while (!(roleResolved && triageResolved)) {
      const nl = headerBuf.indexOf('\n');
      if (nl === -1) {
        const ts = headerBuf.trimStart();
        if (ts.length >= 8 && !ts.startsWith('@')) {
          roleResolved = true;
          triageResolved = true;
          bodyAccumulated += headerBuf.replace(/^\r?\n+/, '');
          headerBuf = '';
        } else if (headerBuf.length > 220) {
          roleResolved = true;
          triageResolved = true;
          bodyAccumulated += headerBuf;
          headerBuf = '';
        }
        break;
      }
      const line = headerBuf.slice(0, nl).trim();
      headerBuf = headerBuf.slice(nl + 1);
      if (!line) continue;
      if (line.startsWith('@role:')) {
        roleResolved = true;
        const parts = line.slice(6).split('|');
        const matchedId = normalizeMatchedAutoRoleId(
          (parts[0] || 'general_structurer').trim(),
          isAutoRole,
          prep.excludeGenerativeMediaInAuto
        );
        effectiveRoleId = matchedId;
        onRoleMatched?.(matchedId, (parts[1] || '').trim());
        continue;
      }
      const parsedTriage = parseTriageHeaderLine(line);
      if (parsedTriage) {
        roleResolved = true;
        triageResolved = true;
        onTriageResolved?.({
          triggered: true,
          intent: parsedTriage.intent,
          ambiguities: parsedTriage.ambiguities,
        });
        continue;
      }
      roleResolved = true;
      triageResolved = true;
      bodyAccumulated += `${line}\n${headerBuf}`;
      headerBuf = '';
      break;
    }
    if (roleResolved && triageResolved && headerBuf) {
      bodyAccumulated += headerBuf.replace(/^\r?\n+/, '');
      headerBuf = '';
    }
  };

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
        if (!(roleResolved && triageResolved)) {
          headerBuf += delta;
          flushHeaderLines();
          if (bodyAccumulated) onUpdate(cleanPromptOutput(bodyAccumulated));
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

  if (headerBuf) {
    const trimmedLeft = headerBuf.trim();
    const parsedTriage = parseTriageHeaderLine(trimmedLeft);
    if (parsedTriage) {
      onTriageResolved?.({
        triggered: true,
        intent: parsedTriage.intent,
        ambiguities: parsedTriage.ambiguities,
      });
    } else if (!trimmedLeft.startsWith('@role:')) {
      bodyAccumulated += headerBuf;
      onUpdate(cleanPromptOutput(bodyAccumulated));
    }
  }

  let cleaned = cleanPromptOutput(bodyAccumulated).trim();
  if (isDeep && cleaned) {
    const appendix = buildDeepProtocolAppendix(
      cleanRaw,
      cleaned,
      effectiveRoleId
    );
    if (appendix) {
      cleaned = `${cleaned}${appendix}`;
      onUpdate(cleaned);
    }
  }
  if (ep.isOfficialRelay && !headerQuota) {
    const nextQ = recordLocalRelaySuccessQuota();
    onRelayQuotaUpdated?.(nextQ);
  }
  const missingTokens = auditHardTokenFidelity(prep.mustKeepTokens, cleaned);
  onFidelityAudit?.(missingTokens);
  return cleaned;
}
