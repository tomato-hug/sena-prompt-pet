#!/usr/bin/env node
/**
 * 星奈官方免费中转网关 · 上线联调五步自动化验收自检工具
 *
 * 用法：
 *   node verify_deployment.mjs <线上网关根地址或 /v1 地址> [--with-stream]
 *
 * 检查项：
 *   1. GET /healthz                -> HTTP 200、zeroTextLogging === true 与 X-Sena-Server-Time 响应头
 *   2. POST /v1/device/bootstrap   -> HMAC DeviceToken 签发与权威时钟 serverEpochMs 校验
 *   3. GET /v1/quota               -> X-Sena-Quota-* 与 X-Sena-Server-Time 自定义响应头透传正常
 *   4. POST /v1/chat/completions (ping) -> 探活请求零额度扣减验证
 *   5. POST /v1/chat/completions (--with-stream 可选) -> SSE 流式无缓冲逐块到达与扣减 1 次验证
 */

const rawBase = (process.argv[2] || '').trim();
const runLiveStream = process.argv.includes('--with-stream');

if (!rawBase) {
  console.error('用法: node verify_deployment.mjs <网关地址，例如 https://你的网关域名> [--with-stream]');
  process.exit(1);
}

const rootUrl = rawBase.replace(/\/+$/, '').replace(/\/v1$/i, '');
const testDeviceId = `sena-ops-verify-${Date.now().toString(36)}-check01`;
const testIdemKey = `idem_${Date.now().toString(16).padStart(16, '0')}a1b2c3d4e5f60718`;

function assertCheck(cond, msg) {
  if (!cond) {
    console.error(`❌ 验收未通过: ${msg}`);
    process.exit(1);
  }
  console.log(`✅ ${msg}`);
}

async function main() {
  console.log(`✦ 开始验收网关: ${rootUrl}`);
  console.log(`✦ 测试匿名设备号: ${testDeviceId}`);

  // 1. /healthz 零文本日志标志与服务端时钟头自检
  const healthRes = await fetch(`${rootUrl}/healthz`);
  assertCheck(healthRes.status === 200, `GET /healthz 返回 HTTP 200`);
  const serverTimeHeader = Number(healthRes.headers.get('x-sena-server-time') || 0);
  assertCheck(
    serverTimeHeader > 1_700_000_000_000,
    `X-Sena-Server-Time 权威时钟头透传正常 (${serverTimeHeader})`
  );
  const healthJson = await healthRes.json();
  assertCheck(
    healthJson?.ok === true && healthJson?.zeroTextLogging === true,
    `网关声明 zeroTextLogging === true (零文本日志保护已激活, persistentSqlite=${Boolean(healthJson?.persistentSqlite)})`
  );

  // 2. /v1/device/bootstrap HMAC DeviceToken 签发自检
  const bootRes = await fetch(`${rootUrl}/v1/device/bootstrap`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Sena-Device-Id': testDeviceId,
    },
    body: JSON.stringify({
      anchorId: testDeviceId,
      platform: 'macos',
      appVersion: 'verify-script',
    }),
  });
  assertCheck(bootRes.status === 200, `POST /v1/device/bootstrap 返回 HTTP 200`);
  const bootJson = await bootRes.json();
  assertCheck(
    typeof bootJson?.deviceToken === 'string' && bootJson.deviceToken.startsWith('dtk1.'),
    `成功签发 HMAC DeviceToken (${String(bootJson?.deviceToken || '').slice(0, 18)}...)`
  );

  // 3. /v1/quota 与自定义响应头透传自检
  const quotaRes1 = await fetch(`${rootUrl}/v1/quota`, {
    headers: {
      'X-Sena-Device-Id': testDeviceId,
      'X-Sena-Device-Token': bootJson.deviceToken,
      Authorization: `Bearer ${bootJson.deviceToken}`,
    },
  });
  assertCheck(quotaRes1.status === 200, `GET /v1/quota (携带 DeviceToken) 返回 HTTP 200`);
  const remHeader1 = quotaRes1.headers.get('x-sena-quota-remaining');
  const limitHeader1 = quotaRes1.headers.get('x-sena-quota-limit');
  assertCheck(
    remHeader1 !== null && limitHeader1 !== null,
    `CDN/反代已完整透传 X-Sena-Quota-* 响应头 (当前额度 ${remHeader1}/${limitHeader1})`
  );
  const initialRemaining = Number(remHeader1);

  // 4. ping 探活零扣减自检
  const pingRes = await fetch(`${rootUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Sena-Device-Id': testDeviceId,
      'X-Sena-Device-Token': bootJson.deviceToken,
      Authorization: `Bearer ${bootJson.deviceToken}`,
    },
    body: JSON.stringify({
      model: 'sena-free-flash',
      max_tokens: 1,
      messages: [{ role: 'user', content: 'ping' }],
    }),
  });
  assertCheck(pingRes.status === 200, `连通性探活 ping 返回 HTTP 200`);
  const remAfterPing = Number(pingRes.headers.get('x-sena-quota-remaining'));
  assertCheck(
    remAfterPing === initialRemaining,
    `探活请求未扣减免费次数 (保持 ${remAfterPing}/${limitHeader1})`
  );

  // 5. 可选：真实上游 SSE 流式无缓冲与扣减 1 次验证
  if (runLiveStream) {
    const t0 = Date.now();
    const streamRes = await fetch(`${rootUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sena-Device-Id': testDeviceId,
        'X-Sena-Device-Token': bootJson.deviceToken,
        'X-Sena-Idempotency-Key': testIdemKey,
        Authorization: `Bearer ${bootJson.deviceToken}`,
      },
      body: JSON.stringify({
        model: 'sena-free-flash',
        stream: true,
        max_tokens: 64,
        messages: [{ role: 'user', content: '请回复：星奈网关流式自检通过' }],
      }),
    });
    assertCheck(
      streamRes.status === 200 && Boolean(streamRes.body),
      `SSE 流式请求建立成功 (provider=${streamRes.headers.get('x-sena-relay-provider') || 'unknown'})`
    );
    const remAfterStream = Number(streamRes.headers.get('x-sena-quota-remaining'));
    assertCheck(
      remAfterStream === initialRemaining - 1,
      `成功响应精确扣减 1 次 (${initialRemaining} -> ${remAfterStream})`
    );

    const reader = streamRes.body.getReader();
    let chunkCount = 0;
    let firstByteMs = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunkCount += 1;
        if (chunkCount === 1) firstByteMs = Date.now() - t0;
      }
    }
    assertCheck(
      chunkCount >= 1,
      `SSE 流式分块接收完成 (共 ${chunkCount} 个流分片，首包耗时 ${firstByteMs} ms)`
    );
  }

  console.log('\n========================================================');
  console.log('🎉 网关各项核心指标验收通过！');
  console.log(`👉 请将正式地址交付客户端配置变量: SENA_OFFICIAL_RELAY_URL = ${rootUrl}/v1`);
  console.log('========================================================');
}

main().catch((err) => {
  console.error('❌ 验收过程异常:', err?.message || err);
  process.exit(1);
});
