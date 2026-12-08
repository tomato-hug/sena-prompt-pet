// Cloudflare Workers 部署入口（KV 持久化配额适配器 + 硬件摘要关联 + 幂等与两阶段预占保护）
import {
  createMemoryQuotaStore,
  createSenaRelayHandler,
  DEFAULT_MAX_CONCURRENT_PER_DEVICE,
} from './gatewayCore.mjs';

const KV_RETENTION_TTL_SEC = 45 * 24 * 3600; // 45 天自动清理自然月历史记录
const KV_HW_LINK_TTL_SEC = 180 * 24 * 3600; // 180 天跨重装硬件映射保留期
const KV_IDEM_TTL_SEC = 24 * 3600; // 24 小时幂等记录
const KV_SETTLED_REPLAY_WINDOW_MS = 2 * 60 * 1000;

export function createCloudflareKvQuotaStore(kv) {
  if (!kv) return createMemoryQuotaStore();

  // 单 Worker isolate 内的在飞预占表（结合 KV 持久化计数）
  const activeReservations = new Map();
  let rsvSeq = 0;

  async function readKvUsage(ledgerId, monthKey, dayKey) {
    const devKey = `q:${monthKey}:${ledgerId}`;
    const budKey = `b:${monthKey}`;
    const [rawDev, rawBud] = await Promise.all([
      kv.get(devKey, 'json'),
      kv.get(budKey, 'text'),
    ]);
    const settledMonthly = Number(rawDev?.monthlyUsed ?? 0);
    const settledDaily = rawDev?.dayKey === dayKey ? Number(rawDev?.dailyUsed ?? 0) : 0;
    const settledSpend = Number(rawBud ?? 0) || 0;

    let rsvMonthly = 0;
    let rsvDaily = 0;
    let rsvSpend = 0;
    for (const r of activeReservations.values()) {
      if (r.monthKey === monthKey) {
        rsvSpend += r.estCostRmb;
        if (r.ledgerId === ledgerId) {
          rsvMonthly += 1;
          if (r.dayKey === dayKey) rsvDaily += 1;
        }
      }
    }

    return {
      monthlyUsed: settledMonthly + rsvMonthly,
      dailyUsed: settledDaily + rsvDaily,
      monthlySpendRmb: Number((settledSpend + rsvSpend).toFixed(6)),
      settledMonthlyUsed: settledMonthly,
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
      const hwKey = `hw:${hwHash}`;
      const existingLedger = await kv.get(hwKey, 'text');
      if (!existingLedger) {
        await kv.put(hwKey, baseCandidate, { expirationTtl: KV_HW_LINK_TTL_SEC });
        return { ledgerId: baseCandidate, reboundExistingHardware: false };
      }
      if (existingLedger === baseCandidate) {
        return {
          ledgerId: existingLedger,
          reboundExistingHardware: existingLedger !== anchorHash,
        };
      }
      if (tokenLedgerId && monthKey) {
        const [hwUsage, tkUsage] = await Promise.all([
          readKvUsage(existingLedger, monthKey, dayKey),
          readKvUsage(tokenLedgerId, monthKey, dayKey),
        ]);
        if (tkUsage.monthlyUsed > hwUsage.monthlyUsed) {
          return { ledgerId: tokenLedgerId, reboundExistingHardware: false };
        }
      }
      return { ledgerId: existingLedger, reboundExistingHardware: true };
    },

    async getUsage(ledgerId, monthKey, dayKey) {
      return readKvUsage(ledgerId, monthKey, dayKey);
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
      if (idemKey) {
        const idemKvKey = `idem:${monthKey}:${ledgerId}:${idemKey}`;
        const existingIdem = await kv.get(idemKvKey, 'json');
        if (existingIdem) {
          if (reqHash && existingIdem.reqHash && existingIdem.reqHash !== reqHash) {
            return {
              status: 'idempotency_payload_mismatch',
              usage: await readKvUsage(ledgerId, monthKey, dayKey),
            };
          }
          if (existingIdem.state === 'reserved') {
            return {
              status: 'idempotency_inflight',
              usage: await readKvUsage(ledgerId, monthKey, dayKey),
            };
          }
          if (existingIdem.state === 'settled') {
            const replayCount = Number(existingIdem.replayCount ?? 0);
            const withinWindow =
              nowMs - Number(existingIdem.settledAtMs || 0) <= KV_SETTLED_REPLAY_WINDOW_MS;
            if (withinWindow && replayCount < 1) {
              await kv.put(
                idemKvKey,
                JSON.stringify({ ...existingIdem, replayCount: replayCount + 1 }),
                { expirationTtl: KV_IDEM_TTL_SEC }
              );
              return {
                status: 'idempotent_replay_allowed',
                reservationId: null,
                usage: await readKvUsage(ledgerId, monthKey, dayKey),
              };
            }
            return {
              status: 'idempotency_replay_exhausted',
              usage: await readKvUsage(ledgerId, monthKey, dayKey),
            };
          }
        }
      }

      const usageBefore = await readKvUsage(ledgerId, monthKey, dayKey);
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

      rsvSeq = (rsvSeq + 1) >>> 0;
      const reservationId = `kv_rsv_${nowMs}_${rsvSeq}`;
      const cleanCost = Math.max(0, Number(estCostRmb) || 0);
      activeReservations.set(reservationId, {
        reservationId,
        ledgerId,
        monthKey,
        dayKey,
        idemKey,
        reqHash,
        estCostRmb: cleanCost,
      });

      if (idemKey) {
        await kv.put(
          `idem:${monthKey}:${ledgerId}:${idemKey}`,
          JSON.stringify({
            reqHash,
            state: 'reserved',
            replayCount: 0,
            settledAtMs: 0,
          }),
          { expirationTtl: KV_IDEM_TTL_SEC }
        );
      }

      return {
        status: 'reserved',
        reservationId,
        usage: await readKvUsage(ledgerId, monthKey, dayKey),
      };
    },

    async settleReservation(reservationId, nowMs = Date.now()) {
      const rsv = activeReservations.get(reservationId);
      if (!rsv) return null;
      activeReservations.delete(reservationId);

      const devKey = `q:${rsv.monthKey}:${rsv.ledgerId}`;
      const budKey = `b:${rsv.monthKey}`;
      const [rawDev, rawBud] = await Promise.all([
        kv.get(devKey, 'json'),
        kv.get(budKey, 'text'),
      ]);
      const prevMonthly = Number(rawDev?.monthlyUsed ?? 0);
      const prevDaily = rawDev?.dayKey === rsv.dayKey ? Number(rawDev?.dailyUsed ?? 0) : 0;
      const nextDev = {
        monthlyUsed: prevMonthly + 1,
        dayKey: rsv.dayKey,
        dailyUsed: prevDaily + 1,
      };
      const nextSpend = Number(((Number(rawBud ?? 0) || 0) + rsv.estCostRmb).toFixed(6));

      const writes = [
        kv.put(devKey, JSON.stringify(nextDev), { expirationTtl: KV_RETENTION_TTL_SEC }),
        kv.put(budKey, String(nextSpend), { expirationTtl: KV_RETENTION_TTL_SEC }),
      ];
      if (rsv.idemKey) {
        writes.push(
          kv.put(
            `idem:${rsv.monthKey}:${rsv.ledgerId}:${rsv.idemKey}`,
            JSON.stringify({
              reqHash: rsv.reqHash,
              state: 'settled',
              replayCount: 0,
              settledAtMs: nowMs,
            }),
            { expirationTtl: KV_IDEM_TTL_SEC }
          )
        );
      }
      await Promise.all(writes);
      return readKvUsage(rsv.ledgerId, rsv.monthKey, rsv.dayKey);
    },

    async refundReservation(reservationId) {
      const rsv = activeReservations.get(reservationId);
      if (!rsv) return null;
      activeReservations.delete(reservationId);
      if (rsv.idemKey) {
        await kv.delete(`idem:${rsv.monthKey}:${rsv.ledgerId}:${rsv.idemKey}`);
      }
      return readKvUsage(rsv.ledgerId, rsv.monthKey, rsv.dayKey);
    },
  };
}

let cachedFallbackHandler = null;

export default {
  async fetch(request, env) {
    if (env?.SENA_QUOTA_KV) {
      const handler = createSenaRelayHandler({
        store: createCloudflareKvQuotaStore(env.SENA_QUOTA_KV),
      });
      return handler(request, env);
    }
    if (!cachedFallbackHandler) {
      cachedFallbackHandler = createSenaRelayHandler();
    }
    return cachedFallbackHandler(request, env);
  },
};
