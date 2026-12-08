import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  createSenaRelayHandler,
  DEFAULT_MONTHLY_BUDGET_RMB,
} from '../relay-gateway/gatewayCore.mjs';
import { buildZipArchive } from '../scripts/pack_sena_skin.mjs';
import { I18N_DICT } from '../src/shared/i18n.ts';
import {
  classifyRelayExhaustionError,
  DEFAULT_MODEL_SETTINGS,
  formatGentleRelayNudgeBubble,
  FREE_RELAY_MONTHLY_LIMIT,
  parseRelayQuotaFromHeaders,
  resolveActiveEndpoint,
} from '../src/shared/promptService.ts';
import { validateAndParseSenaSkinArchive } from '../src/shared/skinPackStore.ts';
import {
  DEFAULT_USER_PREFERENCES,
  hasReadyModelChannel,
} from '../src/shared/userPreferences.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const TEST_ORIGIN = ['http:', '', 'relay.internal'].join('/');

function makeMiniRgbaPng(width: number, height: number, colorType = 6): Buffer {
  // Valid PNG signature + IHDR + minimal IDAT + IEND for structural parser verification
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bitDepth
  ihdrData[9] = colorType; // 6 = RGBA, 2 = RGB (no alpha)
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  const makeChunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(0, 0);
    return Buffer.concat([len, typeBuf, data, crc]);
  };

  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdrData),
    makeChunk('IDAT', Buffer.from([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01])),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

test('Priority 1: fresh install defaults to official_relay with zero-config readiness & required privacy copy', () => {
  assert.equal(DEFAULT_MODEL_SETTINGS.providerMode, 'official_relay');
  assert.equal(FREE_RELAY_MONTHLY_LIMIT, 100);
  assert.equal(DEFAULT_USER_PREFERENCES.releaseChannel, 'stable');

  // Uninjected bare Node environment (without Vite build-time VITE_SENA_RELAY_URL) accurately reports false
  assert.equal(
    hasReadyModelChannel({
      locale: 'zh-CN',
      modelSettings: DEFAULT_MODEL_SETTINGS,
      customPersonas: [],
      thinkingDepthMap: {},
    }),
    false
  );
  const uninjectedEp = resolveActiveEndpoint(
    DEFAULT_MODEL_SETTINGS,
    'device-alpha-001-uuid'
  );
  assert.equal(uninjectedEp.isOfficialRelay, true);
  assert.equal(uninjectedEp.isComplete, false);

  // Build-injected / configured official relay URL is ready out of the box with zero setup
  assert.equal(
    hasReadyModelChannel(
      {
        locale: 'zh-CN',
        modelSettings: DEFAULT_MODEL_SETTINGS,
        customPersonas: [],
        thinkingDepthMap: {},
      },
      { relayGatewayConfigured: true }
    ),
    true
  );
  const configuredRelayUrl = `${TEST_ORIGIN.replace('http:', 'https:')}/v1`;
  const ep = resolveActiveEndpoint(
    { ...DEFAULT_MODEL_SETTINGS, relayBaseUrl: configuredRelayUrl },
    'device-alpha-001-uuid'
  );
  assert.equal(ep.isOfficialRelay, true);
  assert.equal(ep.isComplete, true);

  assert.equal(
    I18N_DICT['zh-CN'].officialRelayPrivacyStatement,
    '官方中转不存储文本；自带 Key 直连数据不经我方服务器'
  );
  assert.match(
    I18N_DICT.en.officialRelayPrivacyStatement,
    /Official relay never stores your text/
  );
});

test('Priority 1: relay gateway enforces 100/month, 25/day, 500 RMB circuit breaker, Bailian failover & zero text logs', async () => {
  assert.equal(DEFAULT_MONTHLY_BUDGET_RMB, 500);
  const auditRecords: Array<Record<string, unknown>> = [];
  const SECRET_USER_PROMPT = 'SENSITIVE_PROMPT_99481_帮我重构核心交易撮合提示词';
  const SECRET_MODEL_REPLY = 'SENSITIVE_REPLY_77210_结构化专家提示词输出';

  let primaryShouldFail = false;
  const fixedNow = () => Date.UTC(2026, 4, 15, 4, 0, 0); // 2026-05-15 12:00 UTC+8

  const mockUpstreamFetch = async (url: string | URL) => {
    const target = String(url);
    if (target.includes('deepseek') && primaryShouldFail) {
      return new Response('upstream 503', { status: 503 });
    }
    const providerReply = target.includes('dashscope')
      ? `${SECRET_MODEL_REPLY} [bailian-qwen3.8-flash]`
      : `${SECRET_MODEL_REPLY} [deepseek-flash]`;
    return new Response(
      JSON.stringify({
        id: 'chatcmpl-1',
        choices: [{ index: 0, message: { role: 'assistant', content: providerReply } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const relayEnv = {
    DEEPSEEK_API_KEY: 'ds-upstream-token',
    BAILIAN_API_KEY: 'bl-upstream-token',
    SENA_DEVICE_PEPPER: 'unit-test-salt',
    SENA_FREE_MONTHLY_LIMIT: '3',
    SENA_FREE_DAILY_LIMIT: '2',
    SENA_MONTHLY_BUDGET_RMB: '500',
    SENA_EST_COST_PER_CALL_RMB: '0.01',
  };
  const rawHandler = createSenaRelayHandler({
    fetchImpl: mockUpstreamFetch,
    nowFn: fixedNow,
    onAudit: (ev: Record<string, unknown>) => auditRecords.push(ev),
  });
  const handler = (req: Request) => rawHandler(req, relayEnv);

  // 1. Ping test does NOT deduct quota
  const pingRes = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'install-device-001',
      },
      body: JSON.stringify({
        model: 'sena-free-flash',
        max_tokens: 1,
        messages: [{ role: 'user', content: 'ping' }],
      }),
    })
  );
  assert.equal(pingRes.status, 200);
  assert.equal(pingRes.headers.get('X-Sena-Quota-Remaining'), '3');

  // 2. First real optimization deducts 1 (3 -> 2)
  const firstRes = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'install-device-001',
      },
      body: JSON.stringify({
        model: 'sena-free-flash',
        stream: false,
        messages: [{ role: 'user', content: SECRET_USER_PROMPT }],
      }),
    })
  );
  assert.equal(firstRes.status, 200);
  const quotaSnap = parseRelayQuotaFromHeaders(firstRes.headers, fixedNow());
  assert.ok(quotaSnap);
  assert.equal(quotaSnap.monthlyUsed, 1);
  assert.equal(quotaSnap.monthlyRemaining, 2);

  // 3. Automatic failover from DeepSeek Flash -> Bailian Qwen3.8-Flash deducts 1 (2 -> 1)
  primaryShouldFail = true;
  const secondRes = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'install-device-001',
      },
      body: JSON.stringify({
        model: 'sena-free-flash',
        stream: false,
        messages: [{ role: 'user', content: SECRET_USER_PROMPT }],
      }),
    })
  );
  assert.equal(secondRes.status, 200);
  assert.equal(secondRes.headers.get('X-Sena-Relay-Provider'), 'bailian');
  assert.equal(secondRes.headers.get('X-Sena-Quota-Remaining'), '1');

  // 4. Third call on same day hits daily anti-abuse cap (2/day) & triggers gentle bubble classification
  const dailyBlocked = await handler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': 'install-device-001',
      },
      body: JSON.stringify({
        model: 'sena-free-flash',
        messages: [{ role: 'user', content: SECRET_USER_PROMPT }],
      }),
    })
  );
  assert.equal(dailyBlocked.status, 403);
  const dailyErrText = await dailyBlocked.text();
  assert.equal(classifyRelayExhaustionError(dailyErrText), 'daily_limit');
  assert.match(formatGentleRelayNudgeBubble('daily_limit', 'zh-CN'), /自带 Key/);

  // 5. 500 RMB monthly circuit breaker immediately degrades with gentle BYOK guidance
  primaryShouldFail = false;
  const circuitEnv = {
    DEEPSEEK_API_KEY: 'ds-upstream-token',
    SENA_MONTHLY_BUDGET_RMB: '1',
    SENA_EST_COST_PER_CALL_RMB: '1',
  };
  const rawCircuitHandler = createSenaRelayHandler({
    fetchImpl: mockUpstreamFetch,
    nowFn: fixedNow,
  });
  const firstBudgetCall = await rawCircuitHandler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sena-Device-Id': 'device-budget-0001' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }),
    }),
    circuitEnv
  );
  assert.equal(firstBudgetCall.status, 200);
  const trippedCall = await rawCircuitHandler(
    new Request(`${TEST_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sena-Device-Id': 'device-budget-0002' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hello again' }] }),
    }),
    circuitEnv
  );
  assert.equal(trippedCall.status, 503);
  const trippedText = await trippedCall.text();
  assert.equal(classifyRelayExhaustionError(trippedText), 'budget_circuit_open');
  assert.match(formatGentleRelayNudgeBubble('budget_circuit_open', 'zh-CN'), /自带 Key/);

  // 6. Strict zero-text-logging guarantee: neither user prompt nor LLM reply nor raw device ID appears anywhere in audit logs
  assert.ok(auditRecords.length >= 3);
  const serializedAudit = JSON.stringify(auditRecords);
  assert.equal(serializedAudit.includes('SENSITIVE_PROMPT_99481'), false);
  assert.equal(serializedAudit.includes('SENSITIVE_REPLY_77210'), false);
  assert.equal(serializedAudit.includes('install-device-001'), false);
});

test('Priority 2: official sample .sena-skin imports cleanly and invalid/unsafe packs fail with readable errors', async () => {
  const samplePath = path.join(REPO_ROOT, 'examples/skins/celadon-cranes.sena-skin');
  assert.equal(fs.existsSync(samplePath), true, 'Official sample .sena-skin must exist');

  const sampleBytes = fs.readFileSync(samplePath);
  const parsed = await validateAndParseSenaSkinArchive(
    sampleBytes.buffer.slice(
      sampleBytes.byteOffset,
      sampleBytes.byteOffset + sampleBytes.byteLength
    ),
    'zh-CN'
  );
  assert.equal(parsed.summary.slug, 'celadon-cranes');
  assert.equal(parsed.summary.author, 'Sena Studio');
  assert.ok(parsed.summary.clipCount >= 13);
  assert.ok(parsed.clipPngBlobs.idle_loop instanceof Uint8Array);

  // Case A: Reject missing manifest.json
  const noManifestZip = buildZipArchive([
    { name: 'clips/idle_loop.png', data: makeMiniRgbaPng(360 * 24, 440, 6) },
  ]);
  await assert.rejects(
    () => validateAndParseSenaSkinArchive(noManifestZip.buffer.slice(noManifestZip.byteOffset, noManifestZip.byteOffset + noManifestZip.byteLength), 'zh-CN'),
    /manifest\.json/
  );

  // Case B: Reject reserved built-in skin id ('qingci')
  const reservedIdZip = buildZipArchive([
    {
      name: 'manifest.json',
      data: Buffer.from(
        JSON.stringify({
          id: 'qingci',
          name: '非法覆盖内置ID',
          author: 'Tester',
          version: '1.0.0',
          clips: { idle_loop: { frames: 24, file: 'clips/idle_loop.png' } },
        })
      ),
    },
    { name: 'clips/idle_loop.png', data: makeMiniRgbaPng(360 * 24, 440, 6) },
  ]);
  await assert.rejects(
    () => validateAndParseSenaSkinArchive(reservedIdZip.buffer.slice(reservedIdZip.byteOffset, reservedIdZip.byteOffset + reservedIdZip.byteLength), 'zh-CN'),
    /内置|保留|qingci/i
  );

  // Case C: Reject path traversal ('../outside.png')
  const traversalZip = buildZipArchive([
    { name: '../outside.png', data: makeMiniRgbaPng(360, 440, 6) },
  ]);
  await assert.rejects(
    () => validateAndParseSenaSkinArchive(traversalZip.buffer.slice(traversalZip.byteOffset, traversalZip.byteOffset + traversalZip.byteLength), 'zh-CN'),
    /路径|非法/
  );

  // Case D: Reject embedded script file (zero code execution red-line)
  const scriptZip = buildZipArchive([
    {
      name: 'manifest.json',
      data: Buffer.from(
        JSON.stringify({
          id: 'bad-script-pack',
          name: '脚本注入测试',
          author: 'Tester',
          version: '1.0.0',
          clips: { idle_loop: { frames: 1, file: 'clips/idle_loop.png' } },
        })
      ),
    },
    { name: 'payload.mjs', data: Buffer.from('console.log(1)') },
    { name: 'clips/idle_loop.png', data: makeMiniRgbaPng(360, 440, 6) },
  ]);
  await assert.rejects(
    () => validateAndParseSenaSkinArchive(scriptZip.buffer.slice(scriptZip.byteOffset, scriptZip.byteOffset + scriptZip.byteLength), 'zh-CN'),
    /禁止|不支持|代码|文件/
  );

  // Case E: Reject wrong PNG dimensions or non-transparent RGB PNG
  const nonAlphaZip = buildZipArchive([
    {
      name: 'manifest.json',
      data: Buffer.from(
        JSON.stringify({
          id: 'opaque-pack',
          name: '非透明测试',
          author: 'Tester',
          version: '1.0.0',
          clips: { idle_loop: { frames: 2, file: 'clips/idle_loop.png' } },
        })
      ),
    },
    { name: 'clips/idle_loop.png', data: makeMiniRgbaPng(720, 440, 2) },
  ]);
  await assert.rejects(
    () => validateAndParseSenaSkinArchive(nonAlphaZip.buffer.slice(nonAlphaZip.byteOffset, nonAlphaZip.byteOffset + nonAlphaZip.byteLength), 'zh-CN'),
    /透明|Alpha/i
  );

  // Case F: Reject corrupted CRC32 archive
  const corruptCrcZip = buildZipArchive([
    {
      name: 'manifest.json',
      data: Buffer.from('{"id":"crc-broken"}'),
      overrideCrc: 0xdeadbeef,
    },
  ]);
  await assert.rejects(
    () => validateAndParseSenaSkinArchive(corruptCrcZip.buffer.slice(corruptCrcZip.byteOffset, corruptCrcZip.byteOffset + corruptCrcZip.byteLength), 'zh-CN'),
    /校验|损坏|CRC/i
  );
});
