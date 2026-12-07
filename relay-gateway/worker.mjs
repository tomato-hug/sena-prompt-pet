// Cloudflare Workers 部署入口（KV 持久化配额适配器 + 零文本日志保护）
import { createMemoryQuotaStore, createSenaRelayHandler } from './gatewayCore.mjs';

function createCloudflareKvQuotaStore(kv) {
  if (!kv) return createMemoryQuotaStore();

  return {
    async getUsage(deviceHash, monthKey, dayKey) {
      const devKey = `q:${monthKey}:${deviceHash}`;
      const budKey = `b:${monthKey}`;
      const [rawDev, rawBud] = await Promise.all([
        kv.get(devKey, 'json'),
        kv.get(budKey, 'text'),
      ]);
      const monthlyUsed = Number(rawDev?.monthlyUsed ?? 0);
      const dailyUsed = rawDev?.dayKey === dayKey ? Number(rawDev?.dailyUsed ?? 0) : 0;
      const monthlySpendRmb = Number(rawBud ?? 0) || 0;
      return { monthlyUsed, dailyUsed, monthlySpendRmb };
    },

    async commitSuccess(deviceHash, monthKey, dayKey, costRmb) {
      const devKey = `q:${monthKey}:${deviceHash}`;
      const budKey = `b:${monthKey}`;
      const [rawDev, rawBud] = await Promise.all([
        kv.get(devKey, 'json'),
        kv.get(budKey, 'text'),
      ]);
      const prevMonthly = Number(rawDev?.monthlyUsed ?? 0);
      const prevDaily = rawDev?.dayKey === dayKey ? Number(rawDev?.dailyUsed ?? 0) : 0;
      const nextDev = {
        monthlyUsed: prevMonthly + 1,
        dayKey,
        dailyUsed: prevDaily + 1,
      };
      const nextSpend = Number(((Number(rawBud ?? 0) || 0) + Math.max(0, costRmb)).toFixed(6));
      // TTL 45 days: 自动清理历史自然月计数
      const ttl = 45 * 24 * 3600;
      await Promise.all([
        kv.put(devKey, JSON.stringify(nextDev), { expirationTtl: ttl }),
        kv.put(budKey, String(nextSpend), { expirationTtl: ttl }),
      ]);
      return {
        monthlyUsed: nextDev.monthlyUsed,
        dailyUsed: nextDev.dailyUsed,
        monthlySpendRmb: nextSpend,
      };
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
