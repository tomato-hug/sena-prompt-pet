import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createSenaRelayHandler } from '../relay-gateway/gatewayCore.mjs';
import { createNodeRelayApp } from '../relay-gateway/server.mjs';
import { createSqliteQuotaStore } from '../relay-gateway/sqliteQuotaStore.mjs';
import { createCloudflareKvQuotaStore } from '../relay-gateway/worker.mjs';

const TEST_ORIGIN = ['http:', '', 'relay.internal'].join('/');
const SAMPLE_HW_DIGEST_A =
  '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';
const SAMPLE_HW_DIGEST_B =
  '4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a';

function makeTempDbPath(prefix = 'sena-relay-sqlite-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    dir,
    dbPath: path.join(dir, 'quota.sqlite'),
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeJsonUpstreamReply(content = 'ok-optimized-prompt') {
  return new Response(
    JSON.stringify({
      id: 'chatcmpl-test',
      object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content } }],
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    }
  );
}

test('SQLite WAL ledger persists quota, budget, hardware links & idempotency across server restarts with zero plaintext', async () => {
  const tmp = makeTempDbPath('sena-wal-restart-');
  const fixedEpochMs = Date.UTC(2026, 11, 8, 4, 0, 0); // 2026-12-08 12:00 UTC+8
  const SECRET_PROMPT = 'TOP_SECRET_USER_PROMPT_88412_切勿落盘';
  const RAW_ANCHOR_ID = 'sena_client_anchor_alpha_0001';
  const IDEM_KEY = 'idem_11112222333344445555666677778888';

  const env = {
    DEEPSEEK_API_KEY: 'ds-key-test',
    SENA_DEVICE_PEPPER: 'prod-pepper-alpha-2026',
    SENA_TOKEN_SECRET: 'prod-token-secret-alpha-2026',
    SENA_FREE_MONTHLY_LIMIT: '5',
    SENA_FREE_DAILY_LIMIT: '5',
    SENA_MONTHLY_BUDGET_RMB: '500',
    SENA_EST_COST_PER_CALL_RMB: '0.25',
  };

  try {
    // ── Instance 1: Bootstrap token + consume 1 call backed by disk SQLite WAL, then close ──
    const app1 = createNodeRelayApp({
      dbPath: tmp.dbPath,
      nowFn: () => fixedEpochMs,
      fetchImpl: async () => makeJsonUpstreamReply('REPLY_SECRET_99123'),
      onAudit: () => {},
    });

    const bootRes = await app1.handler(
      new Request(`${TEST_ORIGIN}/v1/device/bootstrap`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sena-Device-Id': RAW_ANCHOR_ID,
          'X-Sena-Hw-Digest': SAMPLE_HW_DIGEST_A,
        },
        body: JSON.stringify({
          anchorId: RAW_ANCHOR_ID,
          hwDigest: SAMPLE_HW_DIGEST_A,
          platform: 'macos',
          appVersion: '2.3.0',
        }),
      }),
      env
    );
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.headers.get('x-sena-server-time'), String(fixedEpochMs));
    const bootJson = (await bootRes.json()) as {
      ok: boolean;
      deviceToken: string;
      serverEpochMs: number;
      quota: { monthlyRemaining: number };
    };
    assert.equal(bootJson.ok, true);
    assert.match(bootJson.deviceToken, /^dtk1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    assert.equal(bootJson.serverEpochMs, fixedEpochMs);
    assert.equal(bootJson.quota.monthlyRemaining, 5);

    const callRes = await app1.handler(
      new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bootJson.deviceToken}`,
          'X-Sena-Device-Id': RAW_ANCHOR_ID,
          'X-Sena-Device-Token': bootJson.deviceToken,
          'X-Sena-Hw-Digest': SAMPLE_HW_DIGEST_A,
          'X-Sena-Idempotency-Key': IDEM_KEY,
        },
        body: JSON.stringify({
          model: 'sena-free-flash',
          stream: false,
          messages: [{ role: 'user', content: SECRET_PROMPT }],
        }),
      }),
      env
    );
    assert.equal(callRes.status, 200);
    assert.equal(callRes.headers.get('x-sena-quota-used'), '1');
    assert.equal(callRes.headers.get('x-sena-quota-remaining'), '4');

    app1.store.close();
    assert.equal(fs.existsSync(tmp.dbPath), true);

    // ── Instance 2: Restart app on same SQLite file and verify state survived ──
    const app2 = createNodeRelayApp({
      dbPath: tmp.dbPath,
      nowFn: () => fixedEpochMs + 5_000,
      fetchImpl: async () => makeJsonUpstreamReply('REPLY_SECRET_AFTER_RESTART'),
      onAudit: () => {},
    });

    const quotaAfterRestart = await app2.handler(
      new Request(`${TEST_ORIGIN}/v1/quota`, {
        headers: {
          Authorization: `Bearer ${bootJson.deviceToken}`,
          'X-Sena-Device-Token': bootJson.deviceToken,
        },
      }),
      env
    );
    assert.equal(quotaAfterRestart.status, 200);
    assert.equal(quotaAfterRestart.headers.get('x-sena-quota-used'), '1');
    assert.equal(quotaAfterRestart.headers.get('x-sena-quota-remaining'), '4');

    // Replaying the exact same settled idempotency key after restart does NOT double-deduct!
    const replayRes = await app2.handler(
      new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bootJson.deviceToken}`,
          'X-Sena-Device-Id': RAW_ANCHOR_ID,
          'X-Sena-Device-Token': bootJson.deviceToken,
          'X-Sena-Hw-Digest': SAMPLE_HW_DIGEST_A,
          'X-Sena-Idempotency-Key': IDEM_KEY,
        },
        body: JSON.stringify({
          model: 'sena-free-flash',
          stream: false,
          messages: [{ role: 'user', content: SECRET_PROMPT }],
        }),
      }),
      env
    );
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.headers.get('x-sena-idempotency-replayed'), 'true');
    assert.equal(replayRes.headers.get('x-sena-quota-used'), '1');
    assert.equal(replayRes.headers.get('x-sena-quota-remaining'), '4');

    app2.store.close();

    // Verify SQLite files on disk contain zero plaintext prompt, reply, raw anchorId, or raw hwDigest
    for (const file of fs.readdirSync(tmp.dir)) {
      const rawDisk = fs.readFileSync(path.join(tmp.dir, file)).toString('utf8');
      assert.equal(rawDisk.includes('TOP_SECRET_USER_PROMPT_88412'), false);
      assert.equal(rawDisk.includes('REPLY_SECRET_99123'), false);
      assert.equal(rawDisk.includes(RAW_ANCHOR_ID), false);
      assert.equal(rawDisk.includes(SAMPLE_HW_DIGEST_A), false);
    }
  } finally {
    tmp.cleanup();
  }
});

test('SQLite ledger startup cleanup follows the injected clock, not the wall clock (idempotency TTL regression)', async () => {
  // Regression: startup cleanup used Date.now() while requests used the injected clock, so
  // once the real wall clock passed (pinned epoch + 24h idempotency TTL) a restart purged the
  // settled idempotency record and the replay was no longer recognised. Pin the clock far in
  // the past so the wall clock is always well beyond the TTL, whatever day this test runs on.
  const tmp = makeTempDbPath('sena-clock-restart-');
  const pinnedEpochMs = Date.UTC(2020, 0, 15, 4, 0, 0);
  const keys = { monthKey: '2020-01', dayKey: '2020-01-15' };
  const reserveArgs = {
    ledgerId: 'ledger_clock_regression',
    ...keys,
    idemKey: 'idem_clock_regression_0001',
    reqHash: 'req_hash_clock_regression',
    monthlyLimit: 5,
    dailyLimit: 5,
    budgetLimitRmb: 500,
    estCostRmb: 0.25,
  };

  try {
    // Like the gateway, pass nowMs explicitly on every call; only startup cleanup relies on nowFn.
    const store1 = createSqliteQuotaStore({ dbPath: tmp.dbPath, nowFn: () => pinnedEpochMs });
    const first = await store1.reserveQuota({ ...reserveArgs, nowMs: pinnedEpochMs });
    assert.equal(first.status, 'reserved');
    await store1.settleReservation(first.reservationId, pinnedEpochMs);
    store1.close();

    // Restart 5 s later on the injected timeline: the settled record must survive startup cleanup
    // and the replay must be recognised without a second deduction.
    const store2 = createSqliteQuotaStore({ dbPath: tmp.dbPath, nowFn: () => pinnedEpochMs + 5_000 });
    const replay = await store2.reserveQuota({ ...reserveArgs, nowMs: pinnedEpochMs + 5_000 });
    assert.equal(replay.status, 'idempotent_replay_allowed');
    assert.equal(replay.usage.monthlyUsed, 1);
    store2.close();

    // Restart past the 24h TTL on the injected timeline: startup cleanup purges the record, so the
    // same key is treated as a new request (proves cleanup reads the injected clock in both directions).
    const afterTtlMs = pinnedEpochMs + 24 * 60 * 60 * 1000 + 1;
    const store3 = createSqliteQuotaStore({ dbPath: tmp.dbPath, nowFn: () => afterTtlMs });
    const afterTtl = await store3.reserveQuota({ ...reserveArgs, nowMs: afterTtlMs });
    assert.equal(afterTtl.status, 'reserved');
    assert.equal(afterTtl.usage.monthlyUsed, 2);
    store3.close();
  } finally {
    tmp.cleanup();
  }
});

test('Two-phase atomic Reserve/Settle/Refund blocks concurrent last-credit race, enforces per-device concurrency & refunds 5xx/zero-byte streams', async () => {
  const store = createSqliteQuotaStore({
    dbPath: ':memory:',
    staleReservationTtlMs: 10_000,
  });
  let currentNow = Date.UTC(2026, 11, 8, 5, 0, 0);

  let upstreamMode: 'delayed_ok' | 'all_503' | 'sse_zero_byte_abort' | 'sse_valid_stream' =
    'delayed_ok';
  let upstreamCallCount = 0;

  const mockFetch = async () => {
    upstreamCallCount += 1;
    if (upstreamMode === 'all_503') {
      return new Response('busy', { status: 503 });
    }
    if (upstreamMode === 'sse_zero_byte_abort') {
      const brokenStream = new ReadableStream({
        pull() {
          throw new Error('upstream reset before first token');
        },
      });
      return new Response(brokenStream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    }
    if (upstreamMode === 'sse_valid_stream') {
      const enc = new TextEncoder();
      const okStream = new ReadableStream({
        start(ctrl) {
          ctrl.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"你好"}}]}\n\n'));
          ctrl.enqueue(enc.encode('data: [DONE]\n\n'));
          ctrl.close();
        },
      });
      return new Response(okStream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    }

    await new Promise((r) => setTimeout(r, 25));
    return makeJsonUpstreamReply();
  };

  const env = {
    DEEPSEEK_API_KEY: 'ds-key',
    SENA_DEVICE_PEPPER: 'race-test-pepper',
    SENA_FREE_MONTHLY_LIMIT: '1', // Only 1 credit left!
    SENA_FREE_DAILY_LIMIT: '10',
    SENA_MAX_CONCURRENT_PER_DEVICE: '5',
    SENA_MONTHLY_BUDGET_RMB: '500',
  };

  const handler = createSenaRelayHandler({
    store,
    fetchImpl: mockFetch,
    nowFn: () => currentNow,
  });

  // 1. Upstream 503 refunds reservation cleanly (0/1 used remains 0/1)
  upstreamMode = 'all_503';
  const fail503 = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'device-race-000001',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'try 1' }] }),
    }),
    env
  );
  assert.equal(fail503.status, 503);
  assert.equal(fail503.headers.get('x-sena-quota-remaining'), '1');

  // 2. SSE stream that dies with 0 bytes forwarded refunds reservation cleanly
  upstreamMode = 'sse_zero_byte_abort';
  const zeroByteRes = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'device-race-000001',
      },
      body: JSON.stringify({
        stream: true,
        messages: [{ role: 'user', content: 'stream abort' }],
      }),
    }),
    env
  );
  assert.equal(zeroByteRes.status, 200);
  await assert.rejects(async () => {
    const reader = zeroByteRes.body!.getReader();
    while (true) {
      const { done } = await reader.read();
      if (done) break;
    }
  });
  const quotaAfterAbort = await handler(
    new Request(`${TEST_ORIGIN}/v1/quota`, {
      headers: { 'X-Sena-Device-Id': 'device-race-000001' },
    }),
    env
  );
  assert.equal(quotaAfterAbort.headers.get('x-sena-quota-used'), '0');
  assert.equal(quotaAfterAbort.headers.get('x-sena-quota-remaining'), '1');

  // 3. 8 concurrent requests racing for the single remaining credit -> strictly 1 succeeds!
  upstreamMode = 'delayed_ok';
  upstreamCallCount = 0;
  const concurrentCalls = Array.from({ length: 8 }, (_, idx) =>
    handler(
      new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sena-Device-Id': 'device-race-000001',
          'X-Sena-Idempotency-Key': `idem_concurrent_race_slot_0000000${idx}`,
        },
        body: JSON.stringify({ messages: [{ role: 'user', content: `race ${idx}` }] }),
      }),
      env
    )
  );
  const results = await Promise.all(concurrentCalls);
  const okCount = results.filter((r) => r.status === 200).length;
  const exhaustedCount = results.filter((r) => r.status === 403).length;
  assert.equal(okCount, 1, 'Exactly 1 concurrent request may consume the final credit');
  assert.equal(exhaustedCount, 7, 'Remaining 7 concurrent requests must be rejected at reserve');
  assert.equal(upstreamCallCount, 1, 'Upstream LLM must only be invoked once');

  // 4. Per-device concurrent stream limit (maxConcurrentPerDevice = 2) returns 429 on 3rd parallel call
  const concEnv = {
    ...env,
    SENA_FREE_MONTHLY_LIMIT: '20',
    SENA_MAX_CONCURRENT_PER_DEVICE: '2',
  };
  const threeParallel = await Promise.all(
    [1, 2, 3].map((n) =>
      handler(
        new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Sena-Device-Id': 'device-concurrency-cap-02',
          },
          body: JSON.stringify({ messages: [{ role: 'user', content: `parallel ${n}` }] }),
        }),
        concEnv
      )
    )
  );
  assert.equal(threeParallel.filter((r) => r.status === 200).length, 2);
  assert.equal(threeParallel.filter((r) => r.status === 429).length, 1);

  // 5. Stale abandoned reservation auto-expires and refunds after TTL
  const rawRsv = await store.reserveQuota({
    ledgerId: 'stale_crash_ledger_hash',
    monthKey: '2026-12',
    dayKey: '2026-12-08',
    monthlyLimit: 10,
    dailyLimit: 10,
    budgetLimitRmb: 500,
    estCostRmb: 0.01,
    nowMs: currentNow,
  });
  assert.equal(rawRsv.status, 'reserved');
  assert.equal(
    (await store.getUsage('stale_crash_ledger_hash', '2026-12', '2026-12-08', currentNow))
      .monthlyUsed,
    1
  );
  currentNow += 15_000; // advance past 10s staleReservationTtlMs
  assert.equal(
    (await store.getUsage('stale_crash_ledger_hash', '2026-12', '2026-12-08', currentNow))
      .monthlyUsed,
    0
  );

  store.close();
});

test('Idempotency key handles 503 retry, final-credit network-drop replay, payload mismatch (422) & in-flight conflict (409)', async () => {
  const store = createSqliteQuotaStore({ dbPath: ':memory:' });
  const fixedNow = Date.UTC(2026, 11, 8, 6, 0, 0);
  let shouldFailFirstTry = true;
  let releaseInFlight: (() => void) | null = null;
  let holdInFlight = false;

  const handler = createSenaRelayHandler({
    store,
    nowFn: () => fixedNow,
    fetchImpl: async () => {
      if (holdInFlight) {
        await new Promise<void>((resolve) => {
          releaseInFlight = resolve;
        });
      }
      if (shouldFailFirstTry) {
        shouldFailFirstTry = false;
        return new Response('gateway timeout', { status: 504 });
      }
      return makeJsonUpstreamReply('idempotent-ok');
    },
  });

  const env = {
    DEEPSEEK_API_KEY: 'ds-key',
    SENA_DEVICE_PEPPER: 'idem-pepper',
    SENA_FREE_MONTHLY_LIMIT: '1', // Last 1 credit!
    SENA_FREE_DAILY_LIMIT: '5',
    SENA_MONTHLY_BUDGET_RMB: '500',
  };

  const idemKey = 'idem_aaaa1111bbbb2222cccc3333dddd4444';
  const validPayload = JSON.stringify({
    model: 'sena-free-flash',
    stream: false,
    messages: [{ role: 'user', content: 'optimize architecture prompt' }],
  });

  // Attempt 1 fails with 504 -> auto-refunded
  const try1 = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'device-idem-user-01',
        'X-Sena-Idempotency-Key': idemKey,
      },
      body: validPayload,
    }),
    env
  );
  assert.equal(try1.status, 504);
  assert.equal(try1.headers.get('x-sena-quota-remaining'), '1');

  // Attempt 2 with same key succeeds -> settles the 1 remaining credit (remaining = 0)
  const try2 = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'device-idem-user-01',
        'X-Sena-Idempotency-Key': idemKey,
      },
      body: validPayload,
    }),
    env
  );
  assert.equal(try2.status, 200);
  assert.equal(try2.headers.get('x-sena-quota-used'), '1');
  assert.equal(try2.headers.get('x-sena-quota-remaining'), '0');

  // Attempt 3: attacker tries to reuse settled key with DIFFERENT prompt -> 422
  const mismatchTry = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'device-idem-user-01',
        'X-Sena-Idempotency-Key': idemKey,
      },
      body: JSON.stringify({
        model: 'sena-free-flash',
        stream: false,
        messages: [{ role: 'user', content: 'DIFFERENTSNEAKYPROMPT' }],
      }),
    }),
    env
  );
  assert.equal(mismatchTry.status, 422);

  // Attempt 4: genuine network-drop retry with SAME key and SAME payload succeeds even at 0 remaining!
  const replayTry = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'device-idem-user-01',
        'X-Sena-Idempotency-Key': idemKey,
      },
      body: validPayload,
    }),
    env
  );
  assert.equal(replayTry.status, 200);
  assert.equal(replayTry.headers.get('x-sena-idempotency-replayed'), 'true');
  assert.equal(replayTry.headers.get('x-sena-quota-used'), '1');

  // Attempt 5: further replay beyond 1 recovery allowance -> 409 idempotency_replay_exhausted
  const exhaustedReplay = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'device-idem-user-01',
        'X-Sena-Idempotency-Key': idemKey,
      },
      body: validPayload,
    }),
    env
  );
  assert.equal(exhaustedReplay.status, 409);

  // Concurrent duplicate in-flight key check -> 409 idempotency_conflict
  holdInFlight = true;
  const inflightKey = 'idem_ffff0000eeee1111dddd2222cccc3333';
  const env2 = { ...env, SENA_FREE_MONTHLY_LIMIT: '5' };
  const pFirst = handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'device-idem-user-02',
        'X-Sena-Idempotency-Key': inflightKey,
      },
      body: validPayload,
    }),
    env2
  );
  await new Promise((r) => setTimeout(r, 15));
  const duplicateInFlight = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'device-idem-user-02',
        'X-Sena-Idempotency-Key': inflightKey,
      },
      body: validPayload,
    }),
    env2
  );
  assert.equal(duplicateInFlight.status, 409);
  holdInFlight = false;
  releaseInFlight?.();
  assert.equal((await pFirst).status, 200);

  store.close();
});

test('DeviceToken 401 tamper detection & X-Sena-Hw-Digest prevents keychain-wipe reinstall or VM token-transplant quota reset', async () => {
  const store = createSqliteQuotaStore({ dbPath: ':memory:' });
  let clockMs = Date.UTC(2026, 11, 8, 8, 0, 0);

  const env = {
    DEEPSEEK_API_KEY: 'ds-key',
    SENA_DEVICE_PEPPER: 'hw-bind-pepper',
    SENA_TOKEN_SECRET: 'hw-bind-token-secret',
    SENA_DEVICE_TOKEN_TTL_MS: '60000', // 60s for expiry test
    SENA_FREE_MONTHLY_LIMIT: '1',
    SENA_FREE_DAILY_LIMIT: '5',
    SENA_MONTHLY_BUDGET_RMB: '500',
  };

  const handler = createSenaRelayHandler({
    store,
    nowFn: () => clockMs,
    fetchImpl: async () => makeJsonUpstreamReply('ok'),
  });

  // 1. Initial install activates via /v1/device/activate (matching Rust client endpoint)
  const act1 = await handler(
    new Request(`${TEST_ORIGIN}/v1/device/activate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'anchor_install_first_0001',
        'X-Sena-Hw-Digest': SAMPLE_HW_DIGEST_A,
      },
      body: JSON.stringify({
        anchorId: 'anchor_install_first_0001',
        hwDigest: SAMPLE_HW_DIGEST_A,
        platform: 'macos',
      }),
    }),
    env
  );
  assert.equal(act1.status, 200);
  const act1Json = (await act1.json()) as {
    deviceToken: string;
    reboundExistingHardware: boolean;
  };
  assert.equal(act1Json.reboundExistingHardware, false);

  // Tampered DeviceToken returns 401 Unauthorized (triggers client refresh_relay_token_on_401)
  const tamperedToken = `${act1Json.deviceToken.slice(0, -2)}AA`;
  const tamperedRes = await handler(
    new Request(`${TEST_ORIGIN}/v1/quota`, {
      headers: {
        Authorization: `Bearer ${tamperedToken}`,
        'X-Sena-Device-Token': tamperedToken,
      },
    }),
    env
  );
  assert.equal(tamperedRes.status, 401);

  // Consume the 1 monthly credit on physical machine A
  const useRes = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${act1Json.deviceToken}`,
        'X-Sena-Device-Id': 'anchor_install_first_0001',
        'X-Sena-Device-Token': act1Json.deviceToken,
        'X-Sena-Hw-Digest': SAMPLE_HW_DIGEST_A,
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'consume 1' }] }),
    }),
    env
  );
  assert.equal(useRes.status, 200);
  assert.equal(useRes.headers.get('x-sena-quota-remaining'), '0');

  // 2. User wipes OS keychain + uninstalls + reinstalls -> brand new anchorId, NO old DeviceToken, SAME hardware digest
  const actAfterWipe = await handler(
    new Request(`${TEST_ORIGIN}/v1/device/activate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'anchor_fresh_reinstall_9999',
        'X-Sena-Hw-Digest': SAMPLE_HW_DIGEST_A,
      },
      body: JSON.stringify({
        anchorId: 'anchor_fresh_reinstall_9999',
        hwDigest: SAMPLE_HW_DIGEST_A,
        platform: 'macos',
      }),
    }),
    env
  );
  assert.equal(actAfterWipe.status, 200);
  const wipeJson = (await actAfterWipe.json()) as {
    deviceToken: string;
    reboundExistingHardware: boolean;
    quota: { monthlyRemaining: number };
  };
  assert.equal(wipeJson.reboundExistingHardware, true);
  assert.equal(
    wipeJson.quota.monthlyRemaining,
    0,
    'Wiping keychain + reinstalling must NOT reset quota'
  );

  const blockedAfterReinstall = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${wipeJson.deviceToken}`,
        'X-Sena-Device-Id': 'anchor_fresh_reinstall_9999',
        'X-Sena-Device-Token': wipeJson.deviceToken,
        'X-Sena-Hw-Digest': SAMPLE_HW_DIGEST_A,
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'bypass attempt' }] }),
    }),
    env
  );
  assert.equal(blockedAfterReinstall.status, 403);

  // 3. Attacker mints a fresh token on VM B (SAMPLE_HW_DIGEST_B, 0 used) and transplants it onto Machine A (SAMPLE_HW_DIGEST_A)
  const vmBoot = await handler(
    new Request(`${TEST_ORIGIN}/v1/device/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        anchorId: 'anchor_fresh_vm_000002',
        hwDigest: SAMPLE_HW_DIGEST_B,
      }),
    }),
    env
  );
  const vmToken = ((await vmBoot.json()) as { deviceToken: string }).deviceToken;

  const transplantAttempt = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${vmToken}`,
        'X-Sena-Device-Token': vmToken,
        'X-Sena-Hw-Digest': SAMPLE_HW_DIGEST_A, // Exhausted physical host A!
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'transplant bypass' }] }),
    }),
    env
  );
  assert.equal(
    transplantAttempt.status,
    403,
    'Transplanting a fresh VM token onto exhausted hardware must be blocked'
  );

  // 4. Expired DeviceToken returns 401 so client automatically refreshes
  clockMs += 120_000; // past 60s TTL
  const expiredRes = await handler(
    new Request(`${TEST_ORIGIN}/v1/quota`, {
      headers: {
        Authorization: `Bearer ${vmToken}`,
        'X-Sena-Device-Token': vmToken,
      },
    }),
    env
  );
  assert.equal(expiredRes.status, 401);

  store.close();
});

test('Cloudflare Workers KV quota adapter supports hardware binding, idempotency replay & refund on upstream failure', async () => {
  const kvMap = new Map<string, string>();
  const mockKv = {
    async get(key: string, type?: 'text' | 'json') {
      const val = kvMap.get(key) ?? null;
      if (val === null) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key: string, value: string) {
      kvMap.set(key, String(value));
    },
    async delete(key: string) {
      kvMap.delete(key);
    },
  };

  let failUpstream = true;
  const fixedNow = Date.UTC(2026, 11, 8, 9, 0, 0);
  const handler = createSenaRelayHandler({
    store: createCloudflareKvQuotaStore(mockKv),
    nowFn: () => fixedNow,
    fetchImpl: async () =>
      failUpstream ? new Response('err', { status: 502 }) : makeJsonUpstreamReply('kv-ok'),
  });

  const env = {
    DEEPSEEK_API_KEY: 'ds-key',
    SENA_DEVICE_PEPPER: 'kv-pepper',
    SENA_FREE_MONTHLY_LIMIT: '1',
    SENA_FREE_DAILY_LIMIT: '5',
    SENA_MONTHLY_BUDGET_RMB: '500',
  };

  const idemKey = 'idem_cfkv1111222233334444555566667777';
  const payload = JSON.stringify({ messages: [{ role: 'user', content: 'cf worker test' }] });

  // First try fails 502 -> refunded
  const r1 = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'cf_device_initial_0001',
        'X-Sena-Hw-Digest': SAMPLE_HW_DIGEST_A,
        'X-Sena-Idempotency-Key': idemKey,
      },
      body: payload,
    }),
    env
  );
  assert.equal(r1.status, 502);

  // Retry succeeds -> consumes the 1 remaining credit
  failUpstream = false;
  const r2 = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'cf_device_initial_0001',
        'X-Sena-Hw-Digest': SAMPLE_HW_DIGEST_A,
        'X-Sena-Idempotency-Key': idemKey,
      },
      body: payload,
    }),
    env
  );
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('x-sena-quota-remaining'), '0');

  // Reinstall with new anchorId + same X-Sena-Hw-Digest remains bound to exhausted KV ledger
  const r3 = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'cf_device_reinstall_9999',
        'X-Sena-Hw-Digest': SAMPLE_HW_DIGEST_A,
      },
      body: payload,
    }),
    env
  );
  assert.equal(r3.status, 403);
});

