import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RELAY_CLOCK_STORAGE_KEY,
  canResetQuotaByCalibratedClock,
  ensureIdempotencyKey,
  evaluateRelayPreflightGate,
  extractServerEpochMsFromHeaders,
  generateIdempotencyKey,
  getCalibratedServerNowMs,
  isValidIdempotencyKey,
  parseServerEpochMsFromValue,
  recordServerClockSample,
  resetRelayClockStateForTests,
} from '../src/shared/relayClockAndIdempotency.ts';
import type { RelayQuotaSnapshot } from '../src/shared/types.ts';

function installMockLocalStorage(): Map<string, string> {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
  return store;
}

test('idempotency key generation and validation enforces format and reuses valid keys', () => {
  const key = generateIdempotencyKey();
  assert.match(key, /^idem_[0-9a-f]{32}$/);
  assert.equal(isValidIdempotencyKey(key), true);
  assert.equal(ensureIdempotencyKey(key), key);

  assert.equal(isValidIdempotencyKey('short'), false);
  assert.equal(isValidIdempotencyKey('bad key with spaces!'), false);
  const replaced = ensureIdempotencyKey('short');
  assert.match(replaced, /^idem_[0-9a-f]{32}$/);
});

test('extractServerEpochMsFromHeaders prefers X-Sena-Server-Time over Date', () => {
  const headers = new Headers({
    'x-sena-server-time': '1796601600000',
    date: 'Mon, 01 Dec 2025 00:00:00 GMT',
  });
  assert.equal(extractServerEpochMsFromHeaders(headers), 1796601600000);

  const dateOnly = new Headers({
    date: 'Mon, 07 Dec 2026 12:00:00 GMT',
  });
  assert.equal(
    extractServerEpochMsFromHeaders(dateOnly),
    Date.parse('Mon, 07 Dec 2026 12:00:00 GMT')
  );

  assert.equal(parseServerEpochMsFromValue('1796601600'), 1796601600000);
  assert.equal(parseServerEpochMsFromValue('12345'), null);
});

test('rejects +40 day OS wall-clock forward jump for exhausted quota and allows true server rollover', () => {
  const store = installMockLocalStorage();
  resetRelayClockStateForTests();

  const serverTimeDec07 = Date.parse('2026-12-07T12:00:00.000Z');
  const resetAtJan01 = '2027-01-01T00:00:00.000Z';

  // Persist a calibrated sample at Dec 07, then simulate app restart (clear in-memory monotonic anchor)
  // while keeping persisted localStorage calibration.
  recordServerClockSample(serverTimeDec07, serverTimeDec07);
  const saved = store.get(RELAY_CLOCK_STORAGE_KEY);
  assert.ok(saved);

  // Clear only in-memory state by re-hydrating localStorage after reset
  resetRelayClockStateForTests();
  store.set(RELAY_CLOCK_STORAGE_KEY, saved);

  // User tampers OS clock +40 days forward into Jan 16, 2027
  const tamperedOsNow = serverTimeDec07 + 40 * 24 * 60 * 60 * 1000;
  const reading = getCalibratedServerNowMs(tamperedOsNow);
  assert.equal(reading.wallJumpSuspected, true);
  assert.equal(reading.calibrated, false);

  assert.equal(
    canResetQuotaByCalibratedClock({
      resetAtIso: resetAtJan01,
      isExhausted: true,
      localWallNowMs: tamperedOsNow,
    }),
    false
  );

  // Now server genuinely returns Jan 02, 2027
  const serverTimeJan02 = Date.parse('2027-01-02T00:05:00.000Z');
  recordServerClockSample(serverTimeJan02, tamperedOsNow);
  assert.equal(
    canResetQuotaByCalibratedClock({
      resetAtIso: resetAtJan01,
      isExhausted: true,
      localWallNowMs: tamperedOsNow,
    }),
    true
  );
});

test('evaluateRelayPreflightGate throttles silent probes to once per 5-minute window when calibrated and exhausted', () => {
  installMockLocalStorage();
  resetRelayClockStateForTests();

  const now = Date.parse('2026-12-07T12:00:00.000Z');
  recordServerClockSample(now, now);

  const exhaustedQuota: RelayQuotaSnapshot = {
    monthlyLimit: 100,
    monthlyUsed: 100,
    monthlyRemaining: 0,
    dailyLimit: 20,
    dailyUsed: 20,
    dailyRemaining: 0,
    resetAtIso: '2027-01-01T00:00:00.000Z',
    circuitOpen: false,
    updatedAtIso: '2026-12-07T12:00:00.000Z',
  };

  const first = evaluateRelayPreflightGate(exhaustedQuota, now);
  assert.equal(first.allowed, true);
  assert.equal(first.isSilentProbe, true);
  assert.equal(first.exhaustionKind, 'monthly_exhausted');

  const second = evaluateRelayPreflightGate(exhaustedQuota, now + 1000);
  assert.equal(second.allowed, false);
  assert.equal(second.isSilentProbe, false);
  assert.equal(second.exhaustionKind, 'monthly_exhausted');
});
