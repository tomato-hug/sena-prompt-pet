// 星奈官方免费中转网关 · Node.js SQLite (WAL) 权威持久化账本存储引擎
// 依赖：仅使用 Node.js 22+ 内置 `node:sqlite` / `node:fs` / `node:path`，零第三方 npm 包
// 铁律：零文本日志与零文本落盘（表中仅存不可逆 SHA-256 哈希、配额计数、状态枚举与毫秒时间戳）

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DEFAULT_STALE_RESERVATION_TTL_MS = 3 * 60 * 1000; // 3 分钟悬挂预占自动回滚
export const DEFAULT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 小时幂等记录保留期
export const DEFAULT_SETTLED_REPLAY_WINDOW_MS = 2 * 60 * 1000; // 2 分钟断连重试免双扣窗口
export const MAX_SETTLED_REPLAY_COUNT = 1; // 每个已结算幂等键最多允许 1 次同报文断连重放

/**
 * 创建基于 Node.js 内置 SQLite (WAL 模式) 的两阶段原子配额账本
 * @param {object} options
 * @param {string} [options.dbPath] SQLite 文件路径，传入 ':memory:' 可用于内存单元测试
 * @param {number} [options.staleReservationTtlMs] 崩溃/断流悬挂预占超时自动释放阈值
 * @param {number} [options.idempotencyTtlMs] 幂等键记录过期清理时间
 * @param {number} [options.settledReplayWindowMs] 已结算请求允许同报文重放的时间窗
 * @param {() => number} [options.nowFn] 账本时钟（默认 Date.now）；启动清理与未显式传 nowMs 的调用都用它，
 *   必须与网关 handler 的 nowFn 一致，否则启动清理会按另一条时间线提前清掉幂等记录
 */
export function createSqliteQuotaStore(options = {}) {
  const dbPath = String(options.dbPath || ':memory:').trim() || ':memory:';
  const nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
  const staleReservationTtlMs = Math.max(
    5_000,
    Number(options.staleReservationTtlMs ?? DEFAULT_STALE_RESERVATION_TTL_MS)
  );
  const idempotencyTtlMs = Math.max(
    60_000,
    Number(options.idempotencyTtlMs ?? DEFAULT_IDEMPOTENCY_TTL_MS)
  );
  const settledReplayWindowMs = Math.max(
    5_000,
    Number(options.settledReplayWindowMs ?? DEFAULT_SETTLED_REPLAY_WINDOW_MS)
  );

  if (dbPath !== ':memory:') {
    const parentDir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(parentDir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS device_monthly_quota (
      month_key TEXT NOT NULL,
      ledger_id TEXT NOT NULL,
      monthly_used INTEGER NOT NULL DEFAULT 0,
      day_key TEXT NOT NULL DEFAULT '',
      daily_used INTEGER NOT NULL DEFAULT 0,
      updated_at_ms INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (month_key, ledger_id)
    );

    CREATE TABLE IF NOT EXISTS monthly_budget_ledger (
      month_key TEXT PRIMARY KEY,
      settled_spend_rmb REAL NOT NULL DEFAULT 0,
      updated_at_ms INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS quota_reservations (
      reservation_id TEXT PRIMARY KEY,
      month_key TEXT NOT NULL,
      day_key TEXT NOT NULL,
      ledger_id TEXT NOT NULL,
      idem_key TEXT,
      est_cost_rmb REAL NOT NULL DEFAULT 0,
      state TEXT NOT NULL DEFAULT 'reserved',
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reservations_active
      ON quota_reservations (month_key, ledger_id, state);

    CREATE TABLE IF NOT EXISTS hardware_ledger_links (
      hw_hash TEXT PRIMARY KEY,
      ledger_id TEXT NOT NULL,
      first_linked_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS idempotency_records (
      month_key TEXT NOT NULL,
      ledger_id TEXT NOT NULL,
      idem_key TEXT NOT NULL,
      req_hash TEXT NOT NULL,
      state TEXT NOT NULL,
      reservation_id TEXT,
      replay_count INTEGER NOT NULL DEFAULT 0,
      settled_at_ms INTEGER NOT NULL DEFAULT 0,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      PRIMARY KEY (month_key, ledger_id, idem_key)
    );
  `);

  let reservationSeq = 0;
  function nextReservationId(nowMs) {
    reservationSeq = (reservationSeq + 1) >>> 0;
    return `rsv_${nowMs.toString(36)}_${reservationSeq.toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 10)}`;
  }

  const stmtExpireStaleReservations = db.prepare(`
    UPDATE quota_reservations
    SET state = 'refunded', updated_at_ms = ?
    WHERE state = 'reserved' AND created_at_ms <= ?
  `);

  const stmtSyncStaleIdempotency = db.prepare(`
    UPDATE idempotency_records
    SET state = 'refunded', updated_at_ms = ?
    WHERE state = 'reserved' AND created_at_ms <= ?
  `);

  const stmtPurgeExpiredIdempotency = db.prepare(`
    DELETE FROM idempotency_records
    WHERE expires_at_ms <= ?
  `);

  const stmtPurgeClosedReservations = db.prepare(`
    DELETE FROM quota_reservations
    WHERE state != 'reserved' AND updated_at_ms <= ?
  `);

  const stmtGetHwLink = db.prepare(`
    SELECT ledger_id FROM hardware_ledger_links WHERE hw_hash = ?
  `);

  const stmtInsertHwLink = db.prepare(`
    INSERT OR IGNORE INTO hardware_ledger_links (hw_hash, ledger_id, first_linked_at_ms, updated_at_ms)
    VALUES (?, ?, ?, ?)
  `);

  const stmtTouchHwLink = db.prepare(`
    UPDATE hardware_ledger_links SET updated_at_ms = ? WHERE hw_hash = ?
  `);

  const stmtGetSettledDevice = db.prepare(`
    SELECT monthly_used, day_key, daily_used
    FROM device_monthly_quota
    WHERE month_key = ? AND ledger_id = ?
  `);

  const stmtCountDeviceReservedMonthly = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM quota_reservations
    WHERE month_key = ? AND ledger_id = ? AND state = 'reserved'
  `);

  const stmtCountDeviceReservedDaily = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM quota_reservations
    WHERE month_key = ? AND day_key = ? AND ledger_id = ? AND state = 'reserved'
  `);

  const stmtGetSettledBudget = db.prepare(`
    SELECT settled_spend_rmb FROM monthly_budget_ledger WHERE month_key = ?
  `);

  const stmtSumReservedBudget = db.prepare(`
    SELECT COALESCE(SUM(est_cost_rmb), 0) AS reserved_sum
    FROM quota_reservations
    WHERE month_key = ? AND state = 'reserved'
  `);

  const stmtGetIdempotency = db.prepare(`
    SELECT req_hash, state, reservation_id, replay_count, settled_at_ms, expires_at_ms
    FROM idempotency_records
    WHERE month_key = ? AND ledger_id = ? AND idem_key = ?
  `);

  const stmtUpsertIdempotency = db.prepare(`
    INSERT INTO idempotency_records (
      month_key, ledger_id, idem_key, req_hash, state, reservation_id,
      replay_count, settled_at_ms, created_at_ms, updated_at_ms, expires_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
    ON CONFLICT (month_key, ledger_id, idem_key) DO UPDATE SET
      req_hash = excluded.req_hash,
      state = excluded.state,
      reservation_id = excluded.reservation_id,
      updated_at_ms = excluded.updated_at_ms,
      expires_at_ms = excluded.expires_at_ms
  `);

  const stmtIncrementIdemReplay = db.prepare(`
    UPDATE idempotency_records
    SET replay_count = replay_count + 1, updated_at_ms = ?
    WHERE month_key = ? AND ledger_id = ? AND idem_key = ?
  `);

  const stmtInsertReservation = db.prepare(`
    INSERT INTO quota_reservations (
      reservation_id, month_key, day_key, ledger_id, idem_key, est_cost_rmb, state, created_at_ms, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, 'reserved', ?, ?)
  `);

  const stmtGetReservation = db.prepare(`
    SELECT reservation_id, month_key, day_key, ledger_id, idem_key, est_cost_rmb, state
    FROM quota_reservations
    WHERE reservation_id = ?
  `);

  const stmtUpdateReservationState = db.prepare(`
    UPDATE quota_reservations
    SET state = ?, updated_at_ms = ?
    WHERE reservation_id = ? AND state = 'reserved'
  `);

  const stmtUpsertSettledDevice = db.prepare(`
    INSERT INTO device_monthly_quota (month_key, ledger_id, monthly_used, day_key, daily_used, updated_at_ms)
    VALUES (?, ?, 1, ?, 1, ?)
    ON CONFLICT (month_key, ledger_id) DO UPDATE SET
      monthly_used = device_monthly_quota.monthly_used + 1,
      daily_used = CASE
        WHEN device_monthly_quota.day_key = excluded.day_key THEN device_monthly_quota.daily_used + 1
        ELSE 1
      END,
      day_key = excluded.day_key,
      updated_at_ms = excluded.updated_at_ms
  `);

  const stmtUpsertSettledBudget = db.prepare(`
    INSERT INTO monthly_budget_ledger (month_key, settled_spend_rmb, updated_at_ms)
    VALUES (?, ?, ?)
    ON CONFLICT (month_key) DO UPDATE SET
      settled_spend_rmb = ROUND(monthly_budget_ledger.settled_spend_rmb + excluded.settled_spend_rmb, 6),
      updated_at_ms = excluded.updated_at_ms
  `);

  const stmtSetMonthlySpendForTest = db.prepare(`
    INSERT INTO monthly_budget_ledger (month_key, settled_spend_rmb, updated_at_ms)
    VALUES (?, ?, ?)
    ON CONFLICT (month_key) DO UPDATE SET
      settled_spend_rmb = excluded.settled_spend_rmb,
      updated_at_ms = excluded.updated_at_ms
  `);

  const stmtMarkIdemSettled = db.prepare(`
    UPDATE idempotency_records
    SET state = 'settled', settled_at_ms = ?, updated_at_ms = ?
    WHERE month_key = ? AND ledger_id = ? AND idem_key = ?
  `);

  const stmtMarkIdemRefunded = db.prepare(`
    UPDATE idempotency_records
    SET state = 'refunded', updated_at_ms = ?
    WHERE month_key = ? AND ledger_id = ? AND idem_key = ? AND state = 'reserved'
  `);

  function runInImmediateTx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  function cleanupStaleUnlocked(nowMs) {
    const staleCutoff = nowMs - staleReservationTtlMs;
    stmtExpireStaleReservations.run(nowMs, staleCutoff);
    stmtSyncStaleIdempotency.run(nowMs, staleCutoff);
    stmtPurgeExpiredIdempotency.run(nowMs);
    stmtPurgeClosedReservations.run(nowMs - idempotencyTtlMs);
  }

  function readUsageUnlocked(ledgerId, monthKey, dayKey) {
    const devRow = stmtGetSettledDevice.get(monthKey, ledgerId);
    const settledMonthly = Number(devRow?.monthly_used ?? 0);
    const settledDaily = devRow?.day_key === dayKey ? Number(devRow?.daily_used ?? 0) : 0;

    const rsvMonthly = Number(
      stmtCountDeviceReservedMonthly.get(monthKey, ledgerId)?.cnt ?? 0
    );
    const rsvDaily = Number(
      stmtCountDeviceReservedDaily.get(monthKey, dayKey, ledgerId)?.cnt ?? 0
    );

    const settledSpend = Number(stmtGetSettledBudget.get(monthKey)?.settled_spend_rmb ?? 0);
    const reservedSpend = Number(stmtSumReservedBudget.get(monthKey)?.reserved_sum ?? 0);
    const totalSpend = Number((settledSpend + reservedSpend).toFixed(6));

    return {
      monthlyUsed: settledMonthly + rsvMonthly,
      dailyUsed: settledDaily + rsvDaily,
      monthlySpendRmb: totalSpend,
      settledMonthlyUsed: settledMonthly,
      reservedMonthlyCount: rsvMonthly,
      activeConcurrent: rsvMonthly,
    };
  }

  // 启动时立即清理上次进程可能遗留的悬挂预占
  runInImmediateTx(() => {
    cleanupStaleUnlocked(nowFn());
  });

  return {
    isPersistentSqlite: true,
    dbPath,

    async resolveLedgerIdentity({ anchorHash, hwHash, tokenLedgerId = null, monthKey = '', dayKey = '', nowMs = nowFn() }) {
      return runInImmediateTx(() => {
        const baseCandidate = tokenLedgerId || anchorHash;
        if (!hwHash) {
          return {
            ledgerId: baseCandidate,
            reboundExistingHardware: false,
          };
        }

        const existingHw = stmtGetHwLink.get(hwHash);
        if (!existingHw) {
          stmtInsertHwLink.run(hwHash, baseCandidate, nowMs, nowMs);
          return {
            ledgerId: baseCandidate,
            reboundExistingHardware: false,
          };
        }

        stmtTouchHwLink.run(nowMs, hwHash);
        const hwLedgerId = String(existingHw.ledger_id);
        if (hwLedgerId === baseCandidate) {
          return {
            ledgerId: hwLedgerId,
            reboundExistingHardware: hwLedgerId !== anchorHash,
          };
        }

        // 防移植保护：若请求同时携带有效 DeviceToken (tokenLedgerId) 与不同账本的硬件摘要，
        // 取当月已消耗额度较高（更严格）的账本；若是重装生成的新随机 anchorHash（无 token），直接回归 hwLedgerId。
        if (tokenLedgerId && monthKey) {
          const hwUsage = readUsageUnlocked(hwLedgerId, monthKey, dayKey);
          const tkUsage = readUsageUnlocked(tokenLedgerId, monthKey, dayKey);
          if (tkUsage.monthlyUsed > hwUsage.monthlyUsed) {
            return {
              ledgerId: tokenLedgerId,
              reboundExistingHardware: false,
            };
          }
        }

        return {
          ledgerId: hwLedgerId,
          reboundExistingHardware: true,
        };
      });
    },

    async getUsage(ledgerId, monthKey, dayKey, nowMs = nowFn()) {
      return runInImmediateTx(() => {
        cleanupStaleUnlocked(nowMs);
        return readUsageUnlocked(ledgerId, monthKey, dayKey);
      });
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
      maxConcurrentPerDevice = 3,
      nowMs = nowFn(),
    }) {
      return runInImmediateTx(() => {
        cleanupStaleUnlocked(nowMs);

        if (idemKey) {
          const existingIdem = stmtGetIdempotency.get(monthKey, ledgerId, idemKey);
          if (existingIdem && Number(existingIdem.expires_at_ms) > nowMs) {
            if (reqHash && existingIdem.req_hash && existingIdem.req_hash !== reqHash) {
              return {
                status: 'idempotency_payload_mismatch',
                usage: readUsageUnlocked(ledgerId, monthKey, dayKey),
              };
            }
            if (existingIdem.state === 'reserved') {
              return {
                status: 'idempotency_inflight',
                usage: readUsageUnlocked(ledgerId, monthKey, dayKey),
              };
            }
            if (existingIdem.state === 'settled') {
              const withinWindow =
                nowMs - Number(existingIdem.settled_at_ms || 0) <= settledReplayWindowMs;
              const replayCount = Number(existingIdem.replay_count ?? 0);
              if (withinWindow && replayCount < MAX_SETTLED_REPLAY_COUNT) {
                stmtIncrementIdemReplay.run(nowMs, monthKey, ledgerId, idemKey);
                return {
                  status: 'idempotent_replay_allowed',
                  reservationId: null,
                  usage: readUsageUnlocked(ledgerId, monthKey, dayKey),
                };
              }
              return {
                status: 'idempotency_replay_exhausted',
                usage: readUsageUnlocked(ledgerId, monthKey, dayKey),
              };
            }
            // state === 'refunded'：前序请求因上游 5xx 失败已退回，允许继续走下方原子预占重试
          }
        }

        const usageBefore = readUsageUnlocked(ledgerId, monthKey, dayKey);

        if (usageBefore.monthlySpendRmb >= budgetLimitRmb) {
          return {
            status: 'budget_circuit_open',
            usage: usageBefore,
          };
        }
        if (usageBefore.monthlyUsed >= monthlyLimit) {
          return {
            status: 'monthly_exhausted',
            usage: usageBefore,
          };
        }
        if (usageBefore.dailyUsed >= dailyLimit) {
          return {
            status: 'daily_limit',
            usage: usageBefore,
          };
        }
        if (usageBefore.activeConcurrent >= maxConcurrentPerDevice) {
          return {
            status: 'concurrent_limit',
            usage: usageBefore,
          };
        }

        const reservationId = nextReservationId(nowMs);
        const cleanCost = Math.max(0, Number(estCostRmb) || 0);
        stmtInsertReservation.run(
          reservationId,
          monthKey,
          dayKey,
          ledgerId,
          idemKey,
          cleanCost,
          nowMs,
          nowMs
        );

        if (idemKey) {
          stmtUpsertIdempotency.run(
            monthKey,
            ledgerId,
            idemKey,
            reqHash,
            'reserved',
            reservationId,
            nowMs,
            nowMs,
            nowMs + idempotencyTtlMs
          );
        }

        return {
          status: 'reserved',
          reservationId,
          usage: readUsageUnlocked(ledgerId, monthKey, dayKey),
        };
      });
    },

    async settleReservation(reservationId, nowMs = nowFn()) {
      if (!reservationId) return null;
      return runInImmediateTx(() => {
        const row = stmtGetReservation.get(reservationId);
        if (!row) return null;
        if (row.state === 'settled') {
          return readUsageUnlocked(row.ledger_id, row.month_key, row.day_key);
        }
        if (row.state !== 'reserved') {
          return readUsageUnlocked(row.ledger_id, row.month_key, row.day_key);
        }

        const changed = stmtUpdateReservationState.run('settled', nowMs, reservationId);
        if (Number(changed?.changes ?? 0) > 0) {
          stmtUpsertSettledDevice.run(row.month_key, row.ledger_id, row.day_key, nowMs);
          stmtUpsertSettledBudget.run(
            row.month_key,
            Math.max(0, Number(row.est_cost_rmb) || 0),
            nowMs
          );
          if (row.idem_key) {
            stmtMarkIdemSettled.run(
              nowMs,
              nowMs,
              row.month_key,
              row.ledger_id,
              row.idem_key
            );
          }
        }
        return readUsageUnlocked(row.ledger_id, row.month_key, row.day_key);
      });
    },

    async refundReservation(reservationId, nowMs = nowFn()) {
      if (!reservationId) return null;
      return runInImmediateTx(() => {
        const row = stmtGetReservation.get(reservationId);
        if (!row) return null;
        if (row.state === 'reserved') {
          stmtUpdateReservationState.run('refunded', nowMs, reservationId);
          if (row.idem_key) {
            stmtMarkIdemRefunded.run(nowMs, row.month_key, row.ledger_id, row.idem_key);
          }
        }
        return readUsageUnlocked(row.ledger_id, row.month_key, row.day_key);
      });
    },

    // 保留旧接口向后兼容
    async commitSuccess(ledgerId, monthKey, dayKey, costRmb, nowMs = nowFn()) {
      return runInImmediateTx(() => {
        stmtUpsertSettledDevice.run(monthKey, ledgerId, dayKey, nowMs);
        stmtUpsertSettledBudget.run(monthKey, Math.max(0, Number(costRmb) || 0), nowMs);
        return readUsageUnlocked(ledgerId, monthKey, dayKey);
      });
    },

    async setMonthlySpendForTest(monthKey, spendRmb, nowMs = nowFn()) {
      return runInImmediateTx(() => {
        stmtSetMonthlySpendForTest.run(monthKey, Math.max(0, Number(spendRmb) || 0), nowMs);
      });
    },

    close() {
      db.close();
    },
  };
}
