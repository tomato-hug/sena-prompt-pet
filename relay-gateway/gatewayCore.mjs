// 星奈官方免费中转网关核心引擎（Web Standard Fetch API 同构：同时支持 Cloudflare Workers 与 Node.js HTTP 服务）
// 铁律：零文本日志（严禁落盘、打印或缓存 messages / content / delta 等任何用户提示词与模型输出文本）

export const DEFAULT_FREE_MONTHLY_LIMIT = 100;
export const DEFAULT_FREE_DAILY_LIMIT = 25;
export const DEFAULT_MONTHLY_BUDGET_RMB = 500;
export const DEFAULT_ESTIMATED_COST_PER_CALL_RMB = 0.0045;
export const MAX_REQUEST_BODY_BYTES = 64 * 1024;
export const MAX_ALLOWED_TOKENS = 4096;

/**
 * 计算东八区（UTC+8）自然月键 `YYYY-MM`、自然日键 `YYYY-MM-DD` 与下月 1 日 00:00:00+08:00 ISO 时间戳
 */
export function resolveChinaCalendarWindow(nowMs = Date.now()) {
  const utc8Ms = nowMs + 8 * 3600 * 1000;
  const d = new Date(utc8Ms);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1; // 1..12
  const day = d.getUTCDate();
  const pad2 = (n) => String(n).padStart(2, '0');
  const monthKey = `${year}-${pad2(month)}`;
  const dayKey = `${year}-${pad2(month)}-${pad2(day)}`;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const resetAtIso = `${nextYear}-${pad2(nextMonth)}-01T00:00:00+08:00`;
  return { monthKey, dayKey, resetAtIso };
}

/**
 * 使用服务端盐值对客户端匿名设备标识做不可逆 SHA-256 摘要，不在内存或存储中保留原始 Header 值
 */
export async function hashDeviceFingerprint(rawDeviceId, pepper = 'sena-relay-v1') {
  const data = new TextEncoder().encode(`${pepper}:${rawDeviceId.trim().toLowerCase()}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function isValidDeviceIdHeader(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return /^[a-zA-Z0-9_-]{16,128}$/.test(trimmed);
}

/**
 * 内存级额度与月度预算存储适配器（可无缝替换为 Cloudflare KV / Durable Objects / Redis 适配器）
 */
export function createMemoryQuotaStore() {
  const deviceRecords = new Map();
  const budgetRecords = new Map();

  return {
    async getUsage(deviceHash, monthKey, dayKey) {
      const key = `${monthKey}:${deviceHash}`;
      const rec = deviceRecords.get(key) ?? {
        monthlyUsed: 0,
        dayKey,
        dailyUsed: 0,
      };
      const dailyUsed = rec.dayKey === dayKey ? rec.dailyUsed : 0;
      const monthlySpendRmb = budgetRecords.get(monthKey) ?? 0;
      return {
        monthlyUsed: rec.monthlyUsed,
        dailyUsed,
        monthlySpendRmb,
      };
    },

    async commitSuccess(deviceHash, monthKey, dayKey, costRmb) {
      const key = `${monthKey}:${deviceHash}`;
      const prev = deviceRecords.get(key) ?? {
        monthlyUsed: 0,
        dayKey,
        dailyUsed: 0,
      };
      const nextDaily = (prev.dayKey === dayKey ? prev.dailyUsed : 0) + 1;
      const nextMonthly = prev.monthlyUsed + 1;
      deviceRecords.set(key, {
        monthlyUsed: nextMonthly,
        dayKey,
        dailyUsed: nextDaily,
      });
      const nextSpend = Number(
        ((budgetRecords.get(monthKey) ?? 0) + Math.max(0, costRmb)).toFixed(6)
      );
      budgetRecords.set(monthKey, nextSpend);
      return {
        monthlyUsed: nextMonthly,
        dailyUsed: nextDaily,
        monthlySpendRmb: nextSpend,
      };
    },

    async setMonthlySpendForTest(monthKey, spendRmb) {
      budgetRecords.set(monthKey, spendRmb);
    },
  };
}

function buildCorsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Sena-Device-Id, X-Sena-Client-Version',
    'Access-Control-Expose-Headers':
      'X-Sena-Quota-Limit, X-Sena-Quota-Used, X-Sena-Quota-Remaining, X-Sena-Quota-Daily-Limit, X-Sena-Quota-Daily-Remaining, X-Sena-Quota-Reset-At, X-Sena-Relay-Provider',
  };
}

function buildQuotaHeaders(quota, providerId = '') {
  const headers = {
    ...buildCorsHeaders(),
    'X-Sena-Quota-Limit': String(quota.monthlyLimit),
    'X-Sena-Quota-Used': String(quota.monthlyUsed),
    'X-Sena-Quota-Remaining': String(quota.monthlyRemaining),
    'X-Sena-Quota-Daily-Limit': String(quota.dailyLimit),
    'X-Sena-Quota-Daily-Remaining': String(quota.dailyRemaining),
    'X-Sena-Quota-Reset-At': quota.resetAtIso,
  };
  if (providerId) {
    headers['X-Sena-Relay-Provider'] = providerId;
  }
  return headers;
}

function jsonResponse(status, payload, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...buildCorsHeaders(),
      ...extraHeaders,
    },
  });
}

function isConnectionPingPayload(parsed) {
  if (!parsed || typeof parsed !== 'object') return false;
  const maxTokens = Number(parsed.max_tokens ?? 999);
  if (maxTokens > 4 || parsed.stream === true) return false;
  const msgs = Array.isArray(parsed.messages) ? parsed.messages : [];
  if (msgs.length !== 1) return false;
  return typeof msgs[0]?.content === 'string' && msgs[0].content.trim().toLowerCase() === 'ping';
}

/**
 * 脱敏结构化审计事件（从类型构造上杜绝记录任何用户文本）
 */
function emitZeroTextAudit(onAudit, meta) {
  if (typeof onAudit !== 'function') return;
  onAudit({
    ts: new Date().toISOString(),
    event: String(meta.event || 'relay_call'),
    devicePrefix: String(meta.devicePrefix || 'anon').slice(0, 10),
    provider: String(meta.provider || 'none'),
    status: Number(meta.status || 0),
    latencyMs: Number(meta.latencyMs || 0),
    monthlySpendRmb: Number(meta.monthlySpendRmb || 0),
  });
}

export function createSenaRelayHandler(options = {}) {
  const store = options.store ?? createMemoryQuotaStore();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const nowFn = options.nowFn ?? (() => Date.now());
  const onAudit = options.onAudit ?? null;

  const getConfig = (env = {}) => {
    const monthlyLimit = Math.max(
      1,
      Number(env.SENA_FREE_MONTHLY_LIMIT ?? options.monthlyLimit ?? DEFAULT_FREE_MONTHLY_LIMIT)
    );
    const dailyLimit = Math.max(
      1,
      Number(env.SENA_FREE_DAILY_LIMIT ?? options.dailyLimit ?? DEFAULT_FREE_DAILY_LIMIT)
    );
    const budgetLimitRmb = Math.max(
      1,
      Number(env.SENA_MONTHLY_BUDGET_RMB ?? options.budgetLimitRmb ?? DEFAULT_MONTHLY_BUDGET_RMB)
    );
    const estCostPerCallRmb = Math.max(
      0.0001,
      Number(
        env.SENA_EST_COST_PER_CALL_RMB ??
          options.estCostPerCallRmb ??
          DEFAULT_ESTIMATED_COST_PER_CALL_RMB
      )
    );
    const pepper = String(env.SENA_DEVICE_PEPPER ?? options.devicePepper ?? 'sena-official-relay-v1');
    const primaryChoice =
      String(env.SENA_PRIMARY_PROVIDER ?? options.primaryProvider ?? 'deepseek')
        .trim()
        .toLowerCase() === 'bailian'
        ? 'bailian'
        : 'deepseek';

    const deepseek = {
      id: 'deepseek',
      baseUrl: String(
        env.DEEPSEEK_BASE_URL ??
          options.deepseekBaseUrl ??
          'https://api.deepseek.com/chat/completions'
      ),
      model: String(env.DEEPSEEK_MODEL ?? options.deepseekModel ?? 'deepseek-chat'),
      apiKey: String(env.DEEPSEEK_API_KEY ?? options.deepseekApiKey ?? '').trim(),
    };
    const bailian = {
      id: 'bailian',
      baseUrl: String(
        env.BAILIAN_BASE_URL ??
          options.bailianBaseUrl ??
          'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'
      ),
      model: String(env.BAILIAN_MODEL ?? options.bailianModel ?? 'qwen3.8-flash'),
      apiKey: String(env.BAILIAN_API_KEY ?? options.bailianApiKey ?? '').trim(),
    };

    const upstreams =
      primaryChoice === 'bailian' ? [bailian, deepseek] : [deepseek, bailian];

    return {
      monthlyLimit,
      dailyLimit,
      budgetLimitRmb,
      estCostPerCallRmb,
      pepper,
      primaryChoice,
      upstreams: upstreams.filter((u) => u.apiKey.length > 0),
    };
  };

  return async function handleRelayRequest(request, env = {}) {
    const t0 = nowFn();
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: buildCorsHeaders() });
    }

    if (request.method === 'GET' && (path === '/healthz' || path === '/v1/healthz')) {
      return jsonResponse(200, {
        ok: true,
        service: 'sena-official-relay',
        zeroTextLogging: true,
      });
    }

    const cfg = getConfig(env);
    const rawDeviceHeader =
      request.headers.get('x-sena-device-id') ||
      request.headers.get('x-client-id') ||
      (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();

    if (!isValidDeviceIdHeader(rawDeviceHeader)) {
      return jsonResponse(400, {
        error: {
          code: 'invalid_device_id',
          message: 'Missing or invalid anonymous device identifier (X-Sena-Device-Id).',
        },
      });
    }

    const deviceHash = await hashDeviceFingerprint(rawDeviceHeader, cfg.pepper);
    const devicePrefix = deviceHash.slice(0, 10);
    const { monthKey, dayKey, resetAtIso } = resolveChinaCalendarWindow(t0);
    const usage = await store.getUsage(deviceHash, monthKey, dayKey);
    const circuitOpen = usage.monthlySpendRmb >= cfg.budgetLimitRmb;

    const makeQuotaSnapshot = (u) => ({
      tier: 'free',
      monthKey,
      monthlyLimit: cfg.monthlyLimit,
      monthlyUsed: u.monthlyUsed,
      monthlyRemaining: Math.max(0, cfg.monthlyLimit - u.monthlyUsed),
      dailyLimit: cfg.dailyLimit,
      dailyUsed: u.dailyUsed,
      dailyRemaining: Math.max(0, cfg.dailyLimit - u.dailyUsed),
      resetAtIso,
      circuitOpen: u.monthlySpendRmb >= cfg.budgetLimitRmb,
    });

    if (request.method === 'GET' && (path === '/v1/quota' || path === '/quota')) {
      const snap = makeQuotaSnapshot(usage);
      return jsonResponse(
        200,
        { ok: true, quota: snap, primaryProvider: cfg.primaryChoice },
        buildQuotaHeaders(snap, cfg.primaryChoice)
      );
    }

    if (
      request.method !== 'POST' ||
      (path !== '/v1/chat/completions' && path !== '/chat/completions')
    ) {
      return jsonResponse(404, {
        error: { code: 'not_found', message: 'Endpoint not found.' },
      });
    }

    const snapBefore = makeQuotaSnapshot(usage);

    // 1. 月度总预算熔断（500 元/月）优先判定：到顶立即平滑降级，提示切换自带 Key
    if (circuitOpen) {
      emitZeroTextAudit(onAudit, {
        event: 'budget_circuit_open',
        devicePrefix,
        provider: 'none',
        status: 503,
        latencyMs: nowFn() - t0,
        monthlySpendRmb: usage.monthlySpendRmb,
      });
      return jsonResponse(
        503,
        {
          error: {
            code: 'relay_budget_circuit_open',
            message:
              '[relay_budget_circuit_open] Official free relay monthly budget cap reached. Please switch to Bring-Your-Own-Key (free & unlimited).',
          },
          quota: snapBefore,
        },
        buildQuotaHeaders(snapBefore)
      );
    }

    // 2. 读取并校验请求结构（仅在内存解析结构，绝不输出/记录 messages 内容）
    const rawBuf = await request.arrayBuffer();
    if (rawBuf.byteLength === 0 || rawBuf.byteLength > MAX_REQUEST_BODY_BYTES) {
      return jsonResponse(
        413,
        {
          error: {
            code: 'payload_too_large',
            message: 'Request payload exceeds 64 KB relay safety limit.',
          },
        },
        buildQuotaHeaders(snapBefore)
      );
    }

    let parsedBody;
    try {
      parsedBody = JSON.parse(new TextDecoder().decode(rawBuf));
    } catch {
      return jsonResponse(
        400,
        {
          error: { code: 'invalid_json', message: 'Invalid JSON request body.' },
        },
        buildQuotaHeaders(snapBefore)
      );
    }

    if (!Array.isArray(parsedBody?.messages) || parsedBody.messages.length === 0) {
      return jsonResponse(
        400,
        {
          error: { code: 'invalid_messages', message: 'messages array is required.' },
        },
        buildQuotaHeaders(snapBefore)
      );
    }

    // 连通性测试（ping）不扣减用户的 100 次免费额度
    if (isConnectionPingPayload(parsedBody)) {
      if (cfg.upstreams.length === 0) {
        return jsonResponse(
          503,
          {
            error: {
              code: 'relay_upstream_unconfigured',
              message: 'Relay upstream credentials are not configured.',
            },
          },
          buildQuotaHeaders(snapBefore)
        );
      }
      return jsonResponse(
        200,
        {
          id: 'sena-relay-ping',
          object: 'chat.completion',
          choices: [{ index: 0, message: { role: 'assistant', content: 'pong' } }],
          quota: snapBefore,
        },
        buildQuotaHeaders(snapBefore, cfg.upstreams[0].id)
      );
    }

    // 3. 单设备自然月额度（100次/月）与单日防刷限额核验
    if (usage.monthlyUsed >= cfg.monthlyLimit) {
      emitZeroTextAudit(onAudit, {
        event: 'monthly_quota_exhausted',
        devicePrefix,
        provider: 'none',
        status: 403,
        latencyMs: nowFn() - t0,
        monthlySpendRmb: usage.monthlySpendRmb,
      });
      return jsonResponse(
        403,
        {
          error: {
            code: 'relay_quota_exhausted',
            message: `[relay_quota_exhausted] Monthly free quota (${cfg.monthlyLimit} uses) exhausted. Resets at ${resetAtIso}.`,
          },
          quota: snapBefore,
        },
        buildQuotaHeaders(snapBefore)
      );
    }

    if (usage.dailyUsed >= cfg.dailyLimit) {
      emitZeroTextAudit(onAudit, {
        event: 'daily_limit_reached',
        devicePrefix,
        provider: 'none',
        status: 403,
        latencyMs: nowFn() - t0,
        monthlySpendRmb: usage.monthlySpendRmb,
      });
      return jsonResponse(
        403,
        {
          error: {
            code: 'relay_daily_limit_reached',
            message: `[relay_daily_limit_reached] Daily anti-abuse free limit (${cfg.dailyLimit} uses/day) reached. Please retry tomorrow or switch to your own API key.`,
          },
          quota: snapBefore,
        },
        buildQuotaHeaders(snapBefore)
      );
    }

    if (cfg.upstreams.length === 0) {
      return jsonResponse(
        503,
        {
          error: {
            code: 'relay_upstream_unconfigured',
            message: 'Relay upstream API keys are not configured on gateway.',
          },
        },
        buildQuotaHeaders(snapBefore)
      );
    }

    // 4. 转发主通道 DeepSeek Flash -> 异常时自动故障转移至备通道百炼 Qwen3.8-Flash
    const isStream = Boolean(parsedBody.stream);
    const clampedMaxTokens = Math.min(
      MAX_ALLOWED_TOKENS,
      Math.max(64, Number(parsedBody.max_tokens) || 2048)
    );
    const temperature =
      typeof parsedBody.temperature === 'number'
        ? Math.min(1.5, Math.max(0, parsedBody.temperature))
        : 0.35;

    let lastStatus = 502;
    for (let i = 0; i < cfg.upstreams.length; i++) {
      const upstream = cfg.upstreams[i];
      const forwardPayload = JSON.stringify({
        model: upstream.model,
        stream: isStream,
        temperature,
        max_tokens: clampedMaxTokens,
        messages: parsedBody.messages,
      });

      try {
        const upResp = await fetchImpl(upstream.baseUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${upstream.apiKey}`,
          },
          body: forwardPayload,
        });

        if (upResp.ok && upResp.body) {
          // 成功建立上游响应后精确扣减 1 次额度并累加预算消耗
          const updatedUsage = await store.commitSuccess(
            deviceHash,
            monthKey,
            dayKey,
            cfg.estCostPerCallRmb
          );
          const snapAfter = makeQuotaSnapshot(updatedUsage);
          const contentType =
            upResp.headers.get('content-type') ||
            (isStream ? 'text/event-stream; charset=utf-8' : 'application/json; charset=utf-8');

          emitZeroTextAudit(onAudit, {
            event: 'relay_forwarded_ok',
            devicePrefix,
            provider: upstream.id,
            status: 200,
            latencyMs: nowFn() - t0,
            monthlySpendRmb: updatedUsage.monthlySpendRmb,
          });

          return new Response(upResp.body, {
            status: upResp.status,
            headers: {
              'Content-Type': contentType,
              'Cache-Control': 'no-store',
              ...buildQuotaHeaders(snapAfter, upstream.id),
            },
          });
        }

        lastStatus = upResp.status;
        // 4xx（非 429/402）参数类错误直接中止；402/429/5xx 自动尝试备选通道
        if (upResp.status >= 400 && upResp.status < 500 && upResp.status !== 429 && upResp.status !== 402) {
          break;
        }
      } catch {
        lastStatus = 502;
      }
    }

    emitZeroTextAudit(onAudit, {
      event: 'relay_upstream_failed',
      devicePrefix,
      provider: 'all_failed',
      status: lastStatus,
      latencyMs: nowFn() - t0,
      monthlySpendRmb: usage.monthlySpendRmb,
    });

    return jsonResponse(
      lastStatus >= 400 ? lastStatus : 502,
      {
        error: {
          code: 'relay_upstream_unavailable',
          message: 'Official relay upstream is temporarily busy. Your free quota was not deducted.',
        },
        quota: snapBefore,
      },
      buildQuotaHeaders(snapBefore)
    );
  };
}
