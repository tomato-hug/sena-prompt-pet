// 星奈官方免费中转网关核心引擎（Web Standard Fetch & WebCrypto 同构：同时支持 Node.js 22+ 与 Cloudflare Workers）
// 铁律：零文本日志（严禁落盘、打印或缓存 messages / content / delta 等任何用户提示词与模型输出文本）

export const DEFAULT_FREE_MONTHLY_LIMIT = 100;
export const DEFAULT_FREE_DAILY_LIMIT = 25;
export const DEFAULT_MONTHLY_BUDGET_RMB = 500;
export const DEFAULT_ESTIMATED_COST_PER_CALL_RMB = 0.0045;
export const DEFAULT_MAX_CONCURRENT_PER_DEVICE = 3;
export const DEFAULT_DEVICE_TOKEN_TTL_MS = 180 * 24 * 3600 * 1000; // 180 天
export const MAX_REQUEST_BODY_BYTES = 64 * 1024;
export const MAX_ALLOWED_TOKENS = 4096;

const MEM_STALE_RESERVATION_TTL_MS = 3 * 60 * 1000;
const MEM_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const MEM_SETTLED_REPLAY_WINDOW_MS = 2 * 60 * 1000;
const MEM_MAX_SETTLED_REPLAY_COUNT = 1;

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

function bytesToHex(bytes) {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function encodeBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]+$/.test(str)) {
    return null;
  }
  const padLen = (4 - (str.length % 4)) % 4;
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function timingSafeEqualBytes(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function hmacSha256Bytes(secretStr, messageBytes) {
  const keyBytes = new TextEncoder().encode(secretStr);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, messageBytes);
  return new Uint8Array(sig);
}

/**
 * 使用服务端盐值对客户端匿名设备标识做不可逆 SHA-256 摘要，不在内存或存储中保留原始 Header 值
 */
export async function hashDeviceFingerprint(rawDeviceId, pepper = 'sena-relay-v1') {
  const data = new TextEncoder().encode(`${pepper}:anchor:${rawDeviceId.trim().toLowerCase()}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

/**
 * 使用服务端盐值对客户端已脱敏硬件摘要再做一次服务端不可逆 SHA-256 哈希
 */
export async function hashHardwareDigest(rawHwDigest, pepper = 'sena-relay-v1') {
  const data = new TextEncoder().encode(`${pepper}:hw:${rawHwDigest.trim().toLowerCase()}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

/**
 * 对原始请求报文做单向不可逆 SHA-256 摘要，仅用于校验同一幂等键的重试报文一致性（零明文留存）
 */
export async function hashRequestBytes(arrayBuf, pepper = 'sena-relay-v1') {
  const prefix = new TextEncoder().encode(`${pepper}:idem-req:`);
  const bodyBytes = new Uint8Array(arrayBuf);
  const merged = new Uint8Array(prefix.length + bodyBytes.length);
  merged.set(prefix, 0);
  merged.set(bodyBytes, prefix.length);
  const digest = await crypto.subtle.digest('SHA-256', merged);
  return bytesToHex(new Uint8Array(digest));
}

export function isValidDeviceIdHeader(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return /^[a-zA-Z0-9_-]{16,128}$/.test(trimmed);
}

export function sanitizeHwDigest(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return { valid: false, value: null };
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (!/^[0-9a-f]{64}$/.test(trimmed)) {
    return { valid: false, value: null };
  }
  if (/^0+$/.test(trimmed) || /^f+$/.test(trimmed)) {
    return { valid: false, value: null };
  }
  return { valid: true, value: trimmed };
}

export function sanitizeIdempotencyKey(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return { valid: false, value: null };
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length < 16 || trimmed.length > 96 || !/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
    return { valid: false, value: null };
  }
  return { valid: true, value: trimmed };
}

/**
 * 签发服务端 HMAC-SHA256 认证的跨重装 DeviceToken (`dtk1.<payloadB64Url>.<sigB64Url>`)
 */
export async function issueDeviceToken({
  ledgerId,
  anchorHash,
  hwHash = null,
  nowMs = Date.now(),
  ttlMs = DEFAULT_DEVICE_TOKEN_TTL_MS,
  tokenSecret,
}) {
  const payloadObj = {
    v: 1,
    lid: ledgerId,
    aid: String(anchorHash || '').slice(0, 24),
    hwp: hwHash ? String(hwHash).slice(0, 24) : '',
    iat: Math.round(nowMs),
    exp: Math.round(nowMs + ttlMs),
  };
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
  const payloadPart = encodeBase64Url(payloadBytes);
  const signingInput = new TextEncoder().encode(`dtk1.${payloadPart}`);
  const sigBytes = await hmacSha256Bytes(tokenSecret, signingInput);
  const sigPart = encodeBase64Url(sigBytes);
  return `dtk1.${payloadPart}.${sigPart}`;
}

/**
 * 校验客户端提交的 DeviceToken 签名与有效期
 */
export async function verifyDeviceToken(rawToken, tokenSecret, nowMs = Date.now()) {
  if (typeof rawToken !== 'string') return null;
  const trimmed = rawToken.trim();
  if (trimmed.length < 24 || trimmed.length > 512 || !trimmed.startsWith('dtk1.')) {
    return null;
  }
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== 'dtk1') {
    return null;
  }
  const [, payloadPart, sigPart] = parts;
  const sigBytes = decodeBase64Url(sigPart);
  if (!sigBytes || sigBytes.length !== 32) {
    return null;
  }
  const signingInput = new TextEncoder().encode(`dtk1.${payloadPart}`);
  const expectedSig = await hmacSha256Bytes(tokenSecret, signingInput);
  if (!timingSafeEqualBytes(sigBytes, expectedSig)) {
    return null;
  }
  const payloadBytes = decodeBase64Url(payloadPart);
  if (!payloadBytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (
      parsed?.v !== 1 ||
      typeof parsed?.lid !== 'string' ||
      !/^[0-9a-f]{64}$/.test(parsed.lid) ||
      typeof parsed?.exp !== 'number' ||
      parsed.exp <= nowMs
    ) {
      return null;
    }
    return {
      ledgerId: parsed.lid,
      anchorPrefix: typeof parsed.aid === 'string' ? parsed.aid : '',
      hwPrefix: typeof parsed.hwp === 'string' ? parsed.hwp : '',
      issuedAtMs: Number(parsed.iat || 0),
      expiresAtMs: Number(parsed.exp),
    };
  } catch {
    return null;
  }
}

/**
 * 内存级两阶段原子额度、硬件关联与幂等存储适配器（用于单元测试及无持久化环境回退）
 */
export function createMemoryQuotaStore(options = {}) {
  const staleReservationTtlMs = Math.max(
    5_000,
    Number(options.staleReservationTtlMs ?? MEM_STALE_RESERVATION_TTL_MS)
  );
  const idempotencyTtlMs = Math.max(
    60_000,
    Number(options.idempotencyTtlMs ?? MEM_IDEMPOTENCY_TTL_MS)
  );
  const settledReplayWindowMs = Math.max(
    5_000,
    Number(options.settledReplayWindowMs ?? MEM_SETTLED_REPLAY_WINDOW_MS)
  );

  const deviceRecords = new Map(); // `${monthKey}:${ledgerId}` -> { monthlyUsed, dayKey, dailyUsed }
  const budgetRecords = new Map(); // `${monthKey}` -> settledSpendRmb
  const reservations = new Map(); // reservationId -> { reservationId, monthKey, dayKey, ledgerId, idemKey, estCostRmb, state, createdAtMs }
  const hardwareLinks = new Map(); // hwHash -> ledgerId
  const idempotencyRecords = new Map(); // `${monthKey}:${ledgerId}:${idemKey}` -> { reqHash, state, reservationId, replayCount, settledAtMs, createdAtMs, expiresAtMs }
  let seq = 0;

  function cleanupStale(nowMs) {
    const staleCutoff = nowMs - staleReservationTtlMs;
    for (const rsv of reservations.values()) {
      if (rsv.state === 'reserved' && rsv.createdAtMs <= staleCutoff) {
        rsv.state = 'refunded';
        if (rsv.idemKey) {
          const idemMapKey = `${rsv.monthKey}:${rsv.ledgerId}:${rsv.idemKey}`;
          const idem = idempotencyRecords.get(idemMapKey);
          if (idem && idem.state === 'reserved') {
            idem.state = 'refunded';
          }
        }
      }
    }
    for (const [k, idem] of idempotencyRecords.entries()) {
      if (idem.expiresAtMs <= nowMs) {
        idempotencyRecords.delete(k);
      }
    }
  }

  function readUsageSync(ledgerId, monthKey, dayKey) {
    const key = `${monthKey}:${ledgerId}`;
    const rec = deviceRecords.get(key) ?? {
      monthlyUsed: 0,
      dayKey,
      dailyUsed: 0,
    };
    const settledDaily = rec.dayKey === dayKey ? rec.dailyUsed : 0;

    let rsvMonthly = 0;
    let rsvDaily = 0;
    let rsvSpend = 0;
    for (const rsv of reservations.values()) {
      if (rsv.state === 'reserved' && rsv.monthKey === monthKey) {
        rsvSpend += rsv.estCostRmb;
        if (rsv.ledgerId === ledgerId) {
          rsvMonthly += 1;
          if (rsv.dayKey === dayKey) {
            rsvDaily += 1;
          }
        }
      }
    }

    const settledSpend = budgetRecords.get(monthKey) ?? 0;
    const totalSpend = Number((settledSpend + rsvSpend).toFixed(6));

    return {
      monthlyUsed: rec.monthlyUsed + rsvMonthly,
      dailyUsed: settledDaily + rsvDaily,
      monthlySpendRmb: totalSpend,
      settledMonthlyUsed: rec.monthlyUsed,
      reservedMonthlyCount: rsvMonthly,
      activeConcurrent: rsvMonthly,
    };
  }

  return {
    async resolveLedgerIdentity({
      anchorHash,
      hwHash,
      tokenLedgerId = null,
      monthKey = '',
      dayKey = '',
    }) {
      const baseCandidate = tokenLedgerId || anchorHash;
      if (!hwHash) {
        return { ledgerId: baseCandidate, reboundExistingHardware: false };
      }
      const existing = hardwareLinks.get(hwHash);
      if (!existing) {
        hardwareLinks.set(hwHash, baseCandidate);
        return { ledgerId: baseCandidate, reboundExistingHardware: false };
      }
      if (existing === baseCandidate) {
        return { ledgerId: existing, reboundExistingHardware: existing !== anchorHash };
      }
      if (tokenLedgerId && monthKey) {
        const hwUsage = readUsageSync(existing, monthKey, dayKey);
        const tkUsage = readUsageSync(tokenLedgerId, monthKey, dayKey);
        if (tkUsage.monthlyUsed > hwUsage.monthlyUsed) {
          return { ledgerId: tokenLedgerId, reboundExistingHardware: false };
        }
      }
      return { ledgerId: existing, reboundExistingHardware: true };
    },

    async getUsage(ledgerId, monthKey, dayKey, nowMs = Date.now()) {
      cleanupStale(nowMs);
      return readUsageSync(ledgerId, monthKey, dayKey);
    },

    async reserveQuota({
      ledgerId,
      monthKey,
      dayKey,
      idemKey = null,
      reqHash = '',
      monthlyLimit,
      dailyLimit,
      budgetLimitRmb,
      estCostRmb,
      maxConcurrentPerDevice = DEFAULT_MAX_CONCURRENT_PER_DEVICE,
      nowMs = Date.now(),
    }) {
      cleanupStale(nowMs);

      if (idemKey) {
        const idemMapKey = `${monthKey}:${ledgerId}:${idemKey}`;
        const existingIdem = idempotencyRecords.get(idemMapKey);
        if (existingIdem && existingIdem.expiresAtMs > nowMs) {
          if (reqHash && existingIdem.reqHash && existingIdem.reqHash !== reqHash) {
            return {
              status: 'idempotency_payload_mismatch',
              usage: readUsageSync(ledgerId, monthKey, dayKey),
            };
          }
          if (existingIdem.state === 'reserved') {
            return {
              status: 'idempotency_inflight',
              usage: readUsageSync(ledgerId, monthKey, dayKey),
            };
          }
          if (existingIdem.state === 'settled') {
            const withinWindow =
              nowMs - (existingIdem.settledAtMs || 0) <= settledReplayWindowMs;
            if (withinWindow && existingIdem.replayCount < MEM_MAX_SETTLED_REPLAY_COUNT) {
              existingIdem.replayCount += 1;
              return {
                status: 'idempotent_replay_allowed',
                reservationId: null,
                usage: readUsageSync(ledgerId, monthKey, dayKey),
              };
            }
            return {
              status: 'idempotency_replay_exhausted',
              usage: readUsageSync(ledgerId, monthKey, dayKey),
            };
          }
        }
      }

      const usageBefore = readUsageSync(ledgerId, monthKey, dayKey);
      if (usageBefore.monthlySpendRmb >= budgetLimitRmb) {
        return { status: 'budget_circuit_open', usage: usageBefore };
      }
      if (usageBefore.monthlyUsed >= monthlyLimit) {
        return { status: 'monthly_exhausted', usage: usageBefore };
      }
      if (usageBefore.dailyUsed >= dailyLimit) {
        return { status: 'daily_limit', usage: usageBefore };
      }
      if (usageBefore.activeConcurrent >= maxConcurrentPerDevice) {
        return { status: 'concurrent_limit', usage: usageBefore };
      }

      seq = (seq + 1) >>> 0;
      const reservationId = `mem_rsv_${nowMs}_${seq}`;
      const cleanCost = Math.max(0, Number(estCostRmb) || 0);
      reservations.set(reservationId, {
        reservationId,
        monthKey,
        dayKey,
        ledgerId,
        idemKey,
        estCostRmb: cleanCost,
        state: 'reserved',
        createdAtMs: nowMs,
      });

      if (idemKey) {
        idempotencyRecords.set(`${monthKey}:${ledgerId}:${idemKey}`, {
          reqHash,
          state: 'reserved',
          reservationId,
          replayCount: 0,
          settledAtMs: 0,
          createdAtMs: nowMs,
          expiresAtMs: nowMs + idempotencyTtlMs,
        });
      }

      return {
        status: 'reserved',
        reservationId,
        usage: readUsageSync(ledgerId, monthKey, dayKey),
      };
    },

    async settleReservation(reservationId, nowMs = Date.now()) {
      if (!reservationId) return null;
      const rsv = reservations.get(reservationId);
      if (!rsv) return null;
      if (rsv.state === 'reserved') {
        rsv.state = 'settled';
        const key = `${rsv.monthKey}:${rsv.ledgerId}`;
        const prev = deviceRecords.get(key) ?? {
          monthlyUsed: 0,
          dayKey: rsv.dayKey,
          dailyUsed: 0,
        };
        const nextDaily = (prev.dayKey === rsv.dayKey ? prev.dailyUsed : 0) + 1;
        deviceRecords.set(key, {
          monthlyUsed: prev.monthlyUsed + 1,
          dayKey: rsv.dayKey,
          dailyUsed: nextDaily,
        });
        const nextSpend = Number(
          ((budgetRecords.get(rsv.monthKey) ?? 0) + rsv.estCostRmb).toFixed(6)
        );
        budgetRecords.set(rsv.monthKey, nextSpend);

        if (rsv.idemKey) {
          const idem = idempotencyRecords.get(
            `${rsv.monthKey}:${rsv.ledgerId}:${rsv.idemKey}`
          );
          if (idem) {
            idem.state = 'settled';
            idem.settledAtMs = nowMs;
          }
        }
      }
      return readUsageSync(rsv.ledgerId, rsv.monthKey, rsv.dayKey);
    },

    async refundReservation(reservationId) {
      if (!reservationId) return null;
      const rsv = reservations.get(reservationId);
      if (!rsv) return null;
      if (rsv.state === 'reserved') {
        rsv.state = 'refunded';
        if (rsv.idemKey) {
          const idem = idempotencyRecords.get(
            `${rsv.monthKey}:${rsv.ledgerId}:${rsv.idemKey}`
          );
          if (idem && idem.state === 'reserved') {
            idem.state = 'refunded';
          }
        }
      }
      return readUsageSync(rsv.ledgerId, rsv.monthKey, rsv.dayKey);
    },

    async commitSuccess(ledgerId, monthKey, dayKey, costRmb) {
      const key = `${monthKey}:${ledgerId}`;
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
      return readUsageSync(ledgerId, monthKey, dayKey);
    },

    async setMonthlySpendForTest(monthKey, spendRmb) {
      budgetRecords.set(monthKey, spendRmb);
    },
  };
}

/**
 * 兼容旧版最小 Store（仅实现 getUsage + commitSuccess）的包装垫片
 */
function ensureTwoPhaseStoreAdapter(rawStore) {
  if (
    typeof rawStore.resolveLedgerIdentity === 'function' &&
    typeof rawStore.reserveQuota === 'function' &&
    typeof rawStore.settleReservation === 'function' &&
    typeof rawStore.refundReservation === 'function'
  ) {
    return rawStore;
  }

  const pendingLegacy = new Map();
  let legacySeq = 0;

  return {
    ...rawStore,
    async resolveLedgerIdentity({ anchorHash, tokenLedgerId = null }) {
      return {
        ledgerId: tokenLedgerId || anchorHash,
        reboundExistingHardware: false,
      };
    },
    async reserveQuota({
      ledgerId,
      monthKey,
      dayKey,
      monthlyLimit,
      dailyLimit,
      budgetLimitRmb,
      estCostRmb,
      nowMs = Date.now(),
    }) {
      const usageBefore = await rawStore.getUsage(ledgerId, monthKey, dayKey, nowMs);
      if (usageBefore.monthlySpendRmb >= budgetLimitRmb) {
        return { status: 'budget_circuit_open', usage: usageBefore };
      }
      if (usageBefore.monthlyUsed >= monthlyLimit) {
        return { status: 'monthly_exhausted', usage: usageBefore };
      }
      if (usageBefore.dailyUsed >= dailyLimit) {
        return { status: 'daily_limit', usage: usageBefore };
      }
      legacySeq = (legacySeq + 1) >>> 0;
      const reservationId = `legacy_rsv_${nowMs}_${legacySeq}`;
      pendingLegacy.set(reservationId, {
        ledgerId,
        monthKey,
        dayKey,
        estCostRmb,
        settled: false,
      });
      return {
        status: 'reserved',
        reservationId,
        usage: {
          ...usageBefore,
          monthlyUsed: usageBefore.monthlyUsed + 1,
          dailyUsed: usageBefore.dailyUsed + 1,
          monthlySpendRmb: Number((usageBefore.monthlySpendRmb + estCostRmb).toFixed(6)),
        },
      };
    },
    async settleReservation(reservationId) {
      const item = pendingLegacy.get(reservationId);
      if (!item || item.settled) return null;
      item.settled = true;
      pendingLegacy.delete(reservationId);
      return rawStore.commitSuccess(
        item.ledgerId,
        item.monthKey,
        item.dayKey,
        item.estCostRmb
      );
    },
    async refundReservation(reservationId) {
      const item = pendingLegacy.get(reservationId);
      if (!item) return null;
      pendingLegacy.delete(reservationId);
      return rawStore.getUsage(item.ledgerId, item.monthKey, item.dayKey);
    },
  };
}

function buildCorsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Sena-Device-Id, X-Sena-Device-Token, X-Sena-Hw-Digest, X-Sena-Idempotency-Key, X-Sena-Scene, X-Sena-Client-Version, X-Client-Id',
    'Access-Control-Expose-Headers':
      'X-Sena-Quota-Limit, X-Sena-Quota-Used, X-Sena-Quota-Remaining, X-Sena-Quota-Daily-Limit, X-Sena-Quota-Daily-Remaining, X-Sena-Quota-Reset-At, X-Sena-Relay-Provider, X-Sena-Server-Time, X-Sena-Idempotency-Replayed',
  };
}

function buildQuotaHeaders(quota, providerId = '', serverEpochMs = Date.now(), extra = {}) {
  const headers = {
    ...buildCorsHeaders(),
    'X-Sena-Server-Time': String(Math.round(serverEpochMs)),
    'X-Sena-Quota-Limit': String(quota.monthlyLimit),
    'X-Sena-Quota-Used': String(quota.monthlyUsed),
    'X-Sena-Quota-Remaining': String(quota.monthlyRemaining),
    'X-Sena-Quota-Daily-Limit': String(quota.dailyLimit),
    'X-Sena-Quota-Daily-Remaining': String(quota.dailyRemaining),
    'X-Sena-Quota-Reset-At': quota.resetAtIso,
    ...extra,
  };
  if (providerId) {
    headers['X-Sena-Relay-Provider'] = providerId;
  }
  return headers;
}

function jsonResponse(status, payload, serverEpochMs, extraHeaders = {}) {
  const enrichedPayload =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? { serverEpochMs: Math.round(serverEpochMs), ...payload }
      : payload;
  return new Response(JSON.stringify(enrichedPayload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...buildCorsHeaders(),
      'X-Sena-Server-Time': String(Math.round(serverEpochMs)),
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
 * 零文本缓冲流式结算守卫：仅统计已透传字节数（不解码任何文本），
 * 若上游未输出任何字节即断流则自动退回预占额度；只要成功输出字节则落账结算。
 */
function wrapStreamWithSettlementGuard(upstreamBody, { onSettle, onRefund }) {
  const reader = upstreamBody.getReader();
  let forwardedBytes = 0;
  let finalized = false;

  async function finalize(succeeded) {
    if (finalized) return;
    finalized = true;
    try {
      if (succeeded) {
        await onSettle();
      } else {
        await onRefund();
      }
    } catch {
      // ignore ledger callback error during stream close
    }
  }

  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          await finalize(forwardedBytes > 0);
          controller.close();
          return;
        }
        if (value && value.byteLength > 0) {
          forwardedBytes += value.byteLength;
        }
        controller.enqueue(value);
      } catch (err) {
        await finalize(forwardedBytes > 0);
        controller.error(err);
      }
    },
    async cancel(reason) {
      await finalize(forwardedBytes > 0);
      try {
        await reader.cancel(reason);
      } catch {
        // ignore upstream cancel errors
      }
    },
  });
}

/**
 * 脱敏结构化审计事件（从类型构造上杜绝记录任何用户文本或原始设备号）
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
    replayed: Boolean(meta.replayed || false),
  });
}

export function createSenaRelayHandler(options = {}) {
  const store = ensureTwoPhaseStoreAdapter(
    options.store ?? createMemoryQuotaStore(options)
  );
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
    const maxConcurrentPerDevice = Math.max(
      1,
      Number(
        env.SENA_MAX_CONCURRENT_PER_DEVICE ??
          options.maxConcurrentPerDevice ??
          DEFAULT_MAX_CONCURRENT_PER_DEVICE
      )
    );
    const pepper = String(
      env.SENA_DEVICE_PEPPER ?? options.devicePepper ?? 'sena-official-relay-v1'
    );
    const tokenSecret = String(
      env.SENA_TOKEN_SECRET ?? options.tokenSecret ?? `${pepper}::device-token-hmac-v1`
    );
    const tokenTtlMs = Math.max(
      60_000,
      Number(env.SENA_DEVICE_TOKEN_TTL_MS ?? options.deviceTokenTtlMs ?? DEFAULT_DEVICE_TOKEN_TTL_MS)
    );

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
      maxConcurrentPerDevice,
      pepper,
      tokenSecret,
      tokenTtlMs,
      primaryChoice,
      upstreams: upstreams.filter((u) => u.apiKey.length > 0),
    };
  };

  return async function handleRelayRequest(request, env = {}) {
    const t0 = nowFn();
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...buildCorsHeaders(),
          'X-Sena-Server-Time': String(Math.round(t0)),
        },
      });
    }

    if (request.method === 'GET' && (path === '/healthz' || path === '/v1/healthz')) {
      return jsonResponse(
        200,
        {
          ok: true,
          service: 'sena-official-relay',
          zeroTextLogging: true,
          persistentSqlite: Boolean(store.isPersistentSqlite),
        },
        t0
      );
    }

    const cfg = getConfig(env);
    const { monthKey, dayKey, resetAtIso } = resolveChinaCalendarWindow(t0);

    const makeQuotaSnapshot = (u, epochMs = nowFn()) => ({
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
      serverEpochMs: Math.round(epochMs),
    });

    // ── 设备身份锚点签发：同时兼容 /v1/device/bootstrap 与客户端 /v1/device/activate ──
    const isBootstrapEndpoint =
      request.method === 'POST' &&
      (path === '/v1/device/bootstrap' ||
        path === '/device/bootstrap' ||
        path === '/v1/device/activate' ||
        path === '/device/activate');

    if (isBootstrapEndpoint) {
      let bodyObj = {};
      const rawBuf = await request.arrayBuffer();
      if (rawBuf.byteLength > 16 * 1024) {
        return jsonResponse(
          413,
          { error: { code: 'payload_too_large', message: 'Bootstrap payload too large.' } },
          t0
        );
      }
      if (rawBuf.byteLength > 0) {
        try {
          bodyObj = JSON.parse(new TextDecoder().decode(rawBuf)) || {};
        } catch {
          return jsonResponse(
            400,
            { error: { code: 'invalid_json', message: 'Invalid JSON bootstrap payload.' } },
            t0
          );
        }
      }

      const bearerFallback = (request.headers.get('authorization') || '')
        .replace(/^Bearer\s+/i, '')
        .trim();
      const rawAnchorId = String(
        bodyObj.anchorId ||
          request.headers.get('x-sena-device-id') ||
          request.headers.get('x-client-id') ||
          (!bearerFallback.startsWith('dtk1.') ? bearerFallback : '')
      ).trim();

      if (!isValidDeviceIdHeader(rawAnchorId)) {
        return jsonResponse(
          400,
          {
            error: {
              code: 'invalid_device_id',
              message: 'Missing or invalid anchorId / X-Sena-Device-Id.',
            },
          },
          t0
        );
      }

      const rawHwCandidate =
        bodyObj.hwDigest !== undefined && bodyObj.hwDigest !== null
          ? bodyObj.hwDigest
          : request.headers.get('x-sena-hw-digest');
      const hwCheck = sanitizeHwDigest(rawHwCandidate);
      if (hwCheck && !hwCheck.valid) {
        return jsonResponse(
          400,
          {
            error: {
              code: 'invalid_hw_digest',
              message: 'Invalid X-Sena-Hw-Digest (expected 64 non-placeholder hex chars).',
            },
          },
          t0
        );
      }

      const anchorHash = await hashDeviceFingerprint(rawAnchorId, cfg.pepper);
      const hwHash = hwCheck?.value
        ? await hashHardwareDigest(hwCheck.value, cfg.pepper)
        : null;

      const { ledgerId, reboundExistingHardware } = await store.resolveLedgerIdentity({
        anchorHash,
        hwHash,
        monthKey,
        dayKey,
        nowMs: t0,
      });

      const deviceToken = await issueDeviceToken({
        ledgerId,
        anchorHash,
        hwHash,
        nowMs: t0,
        ttlMs: cfg.tokenTtlMs,
        tokenSecret: cfg.tokenSecret,
      });

      const usage = await store.getUsage(ledgerId, monthKey, dayKey, t0);
      const snap = makeQuotaSnapshot(usage, t0);

      emitZeroTextAudit(onAudit, {
        event: reboundExistingHardware ? 'device_bootstrap_hw_rebound' : 'device_bootstrap_ok',
        devicePrefix: ledgerId.slice(0, 10),
        provider: 'none',
        status: 200,
        latencyMs: nowFn() - t0,
        monthlySpendRmb: usage.monthlySpendRmb,
      });

      return jsonResponse(
        200,
        {
          ok: true,
          deviceToken,
          anchorId: rawAnchorId,
          reboundExistingHardware,
          quota: snap,
        },
        t0,
        buildQuotaHeaders(snap, '', t0)
      );
    }

    // ── 常规请求鉴权：支持 HMAC DeviceToken 校验 + 硬件摘要防重装绑定 + 旧版匿名 ID 兼容 ──
    const explicitTokenHeader = (request.headers.get('x-sena-device-token') || '').trim();
    const bearerRaw = (request.headers.get('authorization') || '')
      .replace(/^Bearer\s+/i, '')
      .trim();
    const candidateToken =
      explicitTokenHeader || (bearerRaw.startsWith('dtk1.') ? bearerRaw : '');

    let verifiedToken = null;
    if (candidateToken) {
      verifiedToken = await verifyDeviceToken(candidateToken, cfg.tokenSecret, t0);
      if (!verifiedToken) {
        return jsonResponse(
          401,
          {
            error: {
              code: 'invalid_device_token',
              message:
                'Invalid or expired DeviceToken. Please re-activate via /v1/device/bootstrap.',
            },
          },
          t0
        );
      }
    }

    const rawDeviceHeader =
      request.headers.get('x-sena-device-id') ||
      request.headers.get('x-client-id') ||
      (!bearerRaw.startsWith('dtk1.') ? bearerRaw : '');

    if (!verifiedToken && !isValidDeviceIdHeader(rawDeviceHeader)) {
      return jsonResponse(
        400,
        {
          error: {
            code: 'invalid_device_id',
            message: 'Missing or invalid anonymous device identifier (X-Sena-Device-Id).',
          },
        },
        t0
      );
    }

    const anchorHash = isValidDeviceIdHeader(rawDeviceHeader)
      ? await hashDeviceFingerprint(rawDeviceHeader, cfg.pepper)
      : verifiedToken.ledgerId;

    const hwHeaderCheck = sanitizeHwDigest(request.headers.get('x-sena-hw-digest'));
    const hwHash =
      hwHeaderCheck && hwHeaderCheck.valid && hwHeaderCheck.value
        ? await hashHardwareDigest(hwHeaderCheck.value, cfg.pepper)
        : null;

    const { ledgerId } = await store.resolveLedgerIdentity({
      anchorHash,
      hwHash,
      tokenLedgerId: verifiedToken ? verifiedToken.ledgerId : null,
      monthKey,
      dayKey,
      nowMs: t0,
    });
    const devicePrefix = ledgerId.slice(0, 10);

    if (request.method === 'GET' && (path === '/v1/quota' || path === '/quota')) {
      const usage = await store.getUsage(ledgerId, monthKey, dayKey, t0);
      const snap = makeQuotaSnapshot(usage, t0);
      return jsonResponse(
        200,
        { ok: true, quota: snap, primaryProvider: cfg.primaryChoice },
        t0,
        buildQuotaHeaders(snap, cfg.primaryChoice, t0)
      );
    }

    if (
      request.method !== 'POST' ||
      (path !== '/v1/chat/completions' && path !== '/chat/completions')
    ) {
      return jsonResponse(
        404,
        { error: { code: 'not_found', message: 'Endpoint not found.' } },
        t0
      );
    }

    const idemCheck = sanitizeIdempotencyKey(request.headers.get('x-sena-idempotency-key'));
    if (idemCheck && !idemCheck.valid) {
      return jsonResponse(
        400,
        {
          error: {
            code: 'invalid_idempotency_key',
            message: 'Invalid X-Sena-Idempotency-Key (expected 16..96 [A-Za-z0-9_-] chars).',
          },
        },
        t0
      );
    }
    const idemKey = idemCheck?.value ?? null;

    // 1. 读取并校验请求结构（仅在内存解析结构，绝不输出/记录 messages 内容）
    const rawBuf = await request.arrayBuffer();
    if (rawBuf.byteLength === 0 || rawBuf.byteLength > MAX_REQUEST_BODY_BYTES) {
      const usage = await store.getUsage(ledgerId, monthKey, dayKey, t0);
      const snap = makeQuotaSnapshot(usage, t0);
      return jsonResponse(
        413,
        {
          error: {
            code: 'payload_too_large',
            message: 'Request payload exceeds 64 KB relay safety limit.',
          },
          quota: snap,
        },
        t0,
        buildQuotaHeaders(snap, '', t0)
      );
    }

    let parsedBody;
    try {
      parsedBody = JSON.parse(new TextDecoder().decode(rawBuf));
    } catch {
      const usage = await store.getUsage(ledgerId, monthKey, dayKey, t0);
      const snap = makeQuotaSnapshot(usage, t0);
      return jsonResponse(
        400,
        {
          error: { code: 'invalid_json', message: 'Invalid JSON request body.' },
          quota: snap,
        },
        t0,
        buildQuotaHeaders(snap, '', t0)
      );
    }

    if (!Array.isArray(parsedBody?.messages) || parsedBody.messages.length === 0) {
      const usage = await store.getUsage(ledgerId, monthKey, dayKey, t0);
      const snap = makeQuotaSnapshot(usage, t0);
      return jsonResponse(
        400,
        {
          error: { code: 'invalid_messages', message: 'messages array is required.' },
          quota: snap,
        },
        t0,
        buildQuotaHeaders(snap, '', t0)
      );
    }

    // 2. 连通性测试（ping）不预占、不扣减用户的 100 次免费额度
    if (isConnectionPingPayload(parsedBody)) {
      const usage = await store.getUsage(ledgerId, monthKey, dayKey, t0);
      const snap = makeQuotaSnapshot(usage, t0);
      if (cfg.upstreams.length === 0) {
        return jsonResponse(
          503,
          {
            error: {
              code: 'relay_upstream_unconfigured',
              message: 'Relay upstream credentials are not configured.',
            },
            quota: snap,
          },
          t0,
          buildQuotaHeaders(snap, '', t0)
        );
      }
      return jsonResponse(
        200,
        {
          id: 'sena-relay-ping',
          object: 'chat.completion',
          choices: [{ index: 0, message: { role: 'assistant', content: 'pong' } }],
          quota: snap,
        },
        t0,
        buildQuotaHeaders(snap, cfg.upstreams[0].id, t0)
      );
    }

    if (cfg.upstreams.length === 0) {
      const usage = await store.getUsage(ledgerId, monthKey, dayKey, t0);
      const snap = makeQuotaSnapshot(usage, t0);
      return jsonResponse(
        503,
        {
          error: {
            code: 'relay_upstream_unconfigured',
            message: 'Relay upstream API keys are not configured on gateway.',
          },
          quota: snap,
        },
        t0,
        buildQuotaHeaders(snap, '', t0)
      );
    }

    // 3. 两阶段原子预占（Reserve）+ 幂等检查 + 500 元总预算熔断 + 月/日限额 + 单设备并发限流
    const reqHash = idemKey ? await hashRequestBytes(rawBuf, cfg.pepper) : '';
    const rsvResult = await store.reserveQuota({
      ledgerId,
      monthKey,
      dayKey,
      idemKey,
      reqHash,
      monthlyLimit: cfg.monthlyLimit,
      dailyLimit: cfg.dailyLimit,
      budgetLimitRmb: cfg.budgetLimitRmb,
      estCostRmb: cfg.estCostPerCallRmb,
      maxConcurrentPerDevice: cfg.maxConcurrentPerDevice,
      nowMs: t0,
    });

    const snapCurrent = makeQuotaSnapshot(rsvResult.usage, t0);

    if (rsvResult.status === 'budget_circuit_open') {
      emitZeroTextAudit(onAudit, {
        event: 'budget_circuit_open',
        devicePrefix,
        provider: 'none',
        status: 503,
        latencyMs: nowFn() - t0,
        monthlySpendRmb: rsvResult.usage.monthlySpendRmb,
      });
      return jsonResponse(
        503,
        {
          error: {
            code: 'relay_budget_circuit_open',
            message:
              '[relay_budget_circuit_open] Official free relay monthly budget cap reached. Please switch to Bring-Your-Own-Key (free & unlimited).',
          },
          quota: snapCurrent,
        },
        t0,
        buildQuotaHeaders(snapCurrent, '', t0)
      );
    }

    if (rsvResult.status === 'monthly_exhausted') {
      emitZeroTextAudit(onAudit, {
        event: 'monthly_quota_exhausted',
        devicePrefix,
        provider: 'none',
        status: 403,
        latencyMs: nowFn() - t0,
        monthlySpendRmb: rsvResult.usage.monthlySpendRmb,
      });
      return jsonResponse(
        403,
        {
          error: {
            code: 'relay_quota_exhausted',
            message: `[relay_quota_exhausted] Monthly free quota (${cfg.monthlyLimit} uses) exhausted. Resets at ${resetAtIso}.`,
          },
          quota: snapCurrent,
        },
        t0,
        buildQuotaHeaders(snapCurrent, '', t0)
      );
    }

    if (rsvResult.status === 'daily_limit') {
      emitZeroTextAudit(onAudit, {
        event: 'daily_limit_reached',
        devicePrefix,
        provider: 'none',
        status: 403,
        latencyMs: nowFn() - t0,
        monthlySpendRmb: rsvResult.usage.monthlySpendRmb,
      });
      return jsonResponse(
        403,
        {
          error: {
            code: 'relay_daily_limit_reached',
            message: `[relay_daily_limit_reached] Daily anti-abuse free limit (${cfg.dailyLimit} uses/day) reached. Please retry tomorrow or switch to your own API key.`,
          },
          quota: snapCurrent,
        },
        t0,
        buildQuotaHeaders(snapCurrent, '', t0)
      );
    }

    if (rsvResult.status === 'concurrent_limit') {
      emitZeroTextAudit(onAudit, {
        event: 'concurrent_limit_exceeded',
        devicePrefix,
        provider: 'none',
        status: 429,
        latencyMs: nowFn() - t0,
        monthlySpendRmb: rsvResult.usage.monthlySpendRmb,
      });
      return jsonResponse(
        429,
        {
          error: {
            code: 'relay_concurrent_limit_exceeded',
            message:
              'Too many concurrent optimization streams on this device. Please wait for the current generation to finish.',
          },
          quota: snapCurrent,
        },
        t0,
        buildQuotaHeaders(snapCurrent, '', t0)
      );
    }

    if (rsvResult.status === 'idempotency_inflight') {
      return jsonResponse(
        409,
        {
          error: {
            code: 'idempotency_conflict',
            message: 'A request with the same X-Sena-Idempotency-Key is currently in flight.',
          },
          quota: snapCurrent,
        },
        t0,
        buildQuotaHeaders(snapCurrent, '', t0)
      );
    }

    if (rsvResult.status === 'idempotency_payload_mismatch') {
      return jsonResponse(
        422,
        {
          error: {
            code: 'idempotency_payload_mismatch',
            message:
              'X-Sena-Idempotency-Key cannot be reused with a different request payload.',
          },
          quota: snapCurrent,
        },
        t0,
        buildQuotaHeaders(snapCurrent, '', t0)
      );
    }

    if (rsvResult.status === 'idempotency_replay_exhausted') {
      return jsonResponse(
        409,
        {
          error: {
            code: 'idempotency_replay_exhausted',
            message:
              'Retry replay allowance for this X-Sena-Idempotency-Key has already been consumed.',
          },
          quota: snapCurrent,
        },
        t0,
        buildQuotaHeaders(snapCurrent, '', t0)
      );
    }

    const reservationId = rsvResult.reservationId || null;
    const isIdempotentReplay = rsvResult.status === 'idempotent_replay_allowed';
    const replayHeaderExtra = isIdempotentReplay
      ? { 'X-Sena-Idempotency-Replayed': 'true' }
      : {};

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
          const contentType =
            upResp.headers.get('content-type') ||
            (isStream ? 'text/event-stream; charset=utf-8' : 'application/json; charset=utf-8');

          if (!isStream) {
            const upBytes = await upResp.arrayBuffer();
            if (upBytes.byteLength === 0) {
              lastStatus = 502;
              continue;
            }
            const tSettled = nowFn();
            const settledUsage = reservationId
              ? (await store.settleReservation(reservationId, tSettled)) ?? rsvResult.usage
              : rsvResult.usage;
            const snapAfter = makeQuotaSnapshot(settledUsage, tSettled);

            emitZeroTextAudit(onAudit, {
              event: isIdempotentReplay ? 'relay_replayed_ok' : 'relay_forwarded_ok',
              devicePrefix,
              provider: upstream.id,
              status: 200,
              latencyMs: tSettled - t0,
              monthlySpendRmb: settledUsage.monthlySpendRmb,
              replayed: isIdempotentReplay,
            });

            return new Response(upBytes, {
              status: upResp.status,
              headers: {
                'Content-Type': contentType,
                'Cache-Control': 'no-store',
                ...buildQuotaHeaders(snapAfter, upstream.id, tSettled, replayHeaderExtra),
              },
            });
          }

          // 流式响应：响应头立即反映预占后的精确剩余次数，流关闭时按是否产出有效字节自动 Settle 或 Refund
          const tStreamStart = nowFn();
          const snapReserved = makeQuotaSnapshot(rsvResult.usage, tStreamStart);
          const guardedStream = reservationId
            ? wrapStreamWithSettlementGuard(upResp.body, {
                onSettle: async () => {
                  const u =
                    (await store.settleReservation(reservationId, nowFn())) ?? rsvResult.usage;
                  emitZeroTextAudit(onAudit, {
                    event: 'relay_stream_settled_ok',
                    devicePrefix,
                    provider: upstream.id,
                    status: 200,
                    latencyMs: nowFn() - t0,
                    monthlySpendRmb: u.monthlySpendRmb,
                    replayed: false,
                  });
                },
                onRefund: async () => {
                  const u =
                    (await store.refundReservation(reservationId, nowFn())) ?? rsvResult.usage;
                  emitZeroTextAudit(onAudit, {
                    event: 'relay_stream_zero_byte_refunded',
                    devicePrefix,
                    provider: upstream.id,
                    status: 502,
                    latencyMs: nowFn() - t0,
                    monthlySpendRmb: u.monthlySpendRmb,
                    replayed: false,
                  });
                },
              })
            : upResp.body;

          if (isIdempotentReplay) {
            emitZeroTextAudit(onAudit, {
              event: 'relay_stream_replayed_ok',
              devicePrefix,
              provider: upstream.id,
              status: 200,
              latencyMs: tStreamStart - t0,
              monthlySpendRmb: rsvResult.usage.monthlySpendRmb,
              replayed: true,
            });
          }

          return new Response(guardedStream, {
            status: upResp.status,
            headers: {
              'Content-Type': contentType,
              'Cache-Control': 'no-store',
              ...buildQuotaHeaders(snapReserved, upstream.id, tStreamStart, replayHeaderExtra),
            },
          });
        }

        lastStatus = upResp.status;
        // 4xx（非 429/402）参数类错误直接中止；402/429/5xx 自动尝试备选通道
        if (
          upResp.status >= 400 &&
          upResp.status < 500 &&
          upResp.status !== 429 &&
          upResp.status !== 402
        ) {
          break;
        }
      } catch {
        lastStatus = 502;
      }
    }

    // 所有上游均失败：立即原子退回（Refund）预占额度，确保不扣用户次数
    const tFail = nowFn();
    const refundedUsage = reservationId
      ? (await store.refundReservation(reservationId, tFail)) ??
        (await store.getUsage(ledgerId, monthKey, dayKey, tFail))
      : rsvResult.usage;
    const snapRefunded = makeQuotaSnapshot(refundedUsage, tFail);

    emitZeroTextAudit(onAudit, {
      event: 'relay_upstream_failed_refunded',
      devicePrefix,
      provider: 'all_failed',
      status: lastStatus,
      latencyMs: tFail - t0,
      monthlySpendRmb: refundedUsage.monthlySpendRmb,
    });

    return jsonResponse(
      lastStatus >= 400 ? lastStatus : 502,
      {
        error: {
          code: 'relay_upstream_unavailable',
          message:
            'Official relay upstream is temporarily busy. Your free quota was not deducted.',
        },
        quota: snapRefunded,
      },
      tFail,
      buildQuotaHeaders(snapRefunded, '', tFail)
    );
  };
}
