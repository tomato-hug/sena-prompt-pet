import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';

import { I18N_DICT } from '../src/shared/i18n.ts';
import {
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_DEEPSEEK_MODEL,
  DEFAULT_OFFICIAL_RELAY_BASE_URL,
} from '../src/shared/promptService.ts';
import {
  buildOfficialRelayGovernanceDisclosure,
  buildRelayExhaustionCallout,
  formatUtc8ResetTimestamp,
  maskAnonymousAnchorId,
  resolvePreferredByokTarget,
  resolveRelayExhaustionKind,
} from '../src/shared/relayExhaustionUx.ts';
import type { ModelSettings, RelayQuotaSnapshot } from '../src/shared/types.ts';

// These snapshots and the simulated server share a billing month ending Jan 1 (UTC+8).
beforeEach((t) => {
  const now = Date.parse('2026-12-15T12:00:00.000Z');
  t.mock.method(Date, 'now', () => now);
});

function createBaseSettings(overrides?: Partial<ModelSettings>): ModelSettings {
  return {
    providerMode: 'official_relay',
    relayBaseUrl: DEFAULT_OFFICIAL_RELAY_BASE_URL,
    deepseekApiKey: '',
    deepseekBaseUrl: DEFAULT_DEEPSEEK_BASE_URL,
    deepseekModelName: DEFAULT_DEEPSEEK_MODEL,
    customApiKey: '',
    customBaseUrl: '',
    customModelName: '',
    ...overrides,
  };
}

function createQuota(overrides?: Partial<RelayQuotaSnapshot>): RelayQuotaSnapshot {
  return {
    monthlyRemaining: 18,
    monthlyLimit: 20,
    dailyRemaining: 7,
    dailyLimit: 8,
    resetAtIso: '2026-12-31T16:00:00.000Z',
    circuitOpen: false,
    updatedAt: 1_765_000_000_000,
    ...overrides,
  };
}

test('resolveRelayExhaustionKind distinguishes monthly_exhausted, daily_limit, and budget_circuit_open', () => {
  assert.equal(resolveRelayExhaustionKind(createQuota()), null);
  assert.equal(
    resolveRelayExhaustionKind(createQuota({ monthlyRemaining: 0 })),
    'monthly_exhausted'
  );
  assert.equal(
    resolveRelayExhaustionKind(createQuota({ dailyRemaining: 0, monthlyRemaining: 12 })),
    'daily_limit'
  );
  assert.equal(
    resolveRelayExhaustionKind(createQuota({ circuitOpen: true })),
    'budget_circuit_open'
  );

  // Explicit error string or enum overrides stale optimistic local snapshot
  assert.equal(
    resolveRelayExhaustionKind(createQuota(), '[RELAY_DAILY_LIMIT] 今日体验次数已达上限'),
    'daily_limit'
  );
  assert.equal(
    resolveRelayExhaustionKind(createQuota(), 'budget_circuit_open'),
    'budget_circuit_open'
  );
});

test('formatUtc8ResetTimestamp renders deterministic UTC+8 boundary regardless of host timezone', () => {
  // 2026-12-31T16:00:00.000Z === 2027-01-01 00:00 (UTC+8)
  assert.equal(
    formatUtc8ResetTimestamp('2026-12-31T16:00:00.000Z'),
    '2027-01-01 00:00 (UTC+8)'
  );
});

test('resolvePreferredByokTarget prefers ready DeepSeek, then ready Custom, then partial Custom draft, else DeepSeek setup', () => {
  const emptyTarget = resolvePreferredByokTarget(
    createBaseSettings(),
    'zh-CN',
    'sena_hw_0123456789abcdef01234567'
  );
  assert.equal(emptyTarget.action, 'open_setup');
  assert.equal(emptyTarget.targetMode, 'deepseek');

  const partialCustomTarget = resolvePreferredByokTarget(
    createBaseSettings({
      customBaseUrl: DEFAULT_DEEPSEEK_BASE_URL,
      customModelName: 'custom-pro-model',
    }),
    'zh-CN'
  );
  assert.equal(partialCustomTarget.action, 'open_setup');
  assert.equal(partialCustomTarget.targetMode, 'custom');

  const readyCustomTarget = resolvePreferredByokTarget(
    createBaseSettings({
      customBaseUrl: DEFAULT_DEEPSEEK_BASE_URL,
      customModelName: 'custom-pro-model',
      customApiKey: 'demo-byok-credential-custom',
    }),
    'zh-CN'
  );
  assert.equal(readyCustomTarget.action, 'quick_switch');
  assert.equal(readyCustomTarget.targetMode, 'custom');
  assert.equal(readyCustomTarget.targetTitle, 'custom-pro-model');

  const readyDeepSeekTarget = resolvePreferredByokTarget(
    createBaseSettings({
      deepseekApiKey: 'demo-byok-credential-ds',
      customBaseUrl: DEFAULT_DEEPSEEK_BASE_URL,
      customModelName: 'custom-pro-model',
      customApiKey: 'demo-byok-credential-custom',
    }),
    'en'
  );
  assert.equal(readyDeepSeekTarget.action, 'quick_switch');
  assert.equal(readyDeepSeekTarget.targetMode, 'deepseek');
});

test('buildRelayExhaustionCallout produces actionable CTA and UTC+8 reset schedule across all 3 exhaustion modes', () => {
  const unconfiguredSettings = createBaseSettings();
  const monthlyCalloutZh = buildRelayExhaustionCallout({
    settings: unconfiguredSettings,
    quota: createQuota({ monthlyRemaining: 0 }),
    locale: 'zh-CN',
  });
  assert.ok(monthlyCalloutZh);
  assert.equal(monthlyCalloutZh.kind, 'monthly_exhausted');
  assert.equal(monthlyCalloutZh.ctaAction, 'open_setup');
  assert.equal(monthlyCalloutZh.ctaTargetMode, 'deepseek');
  assert.match(monthlyCalloutZh.resetScheduleText, /2027-01-01 00:00 \(UTC\+8\)/);
  assert.match(monthlyCalloutZh.ctaLabel, /一键配置自有 API Key/);

  const readyDeepSeekSettings = createBaseSettings({
    deepseekApiKey: 'demo-byok-credential-ds',
  });
  const dailyCalloutZh = buildRelayExhaustionCallout({
    settings: readyDeepSeekSettings,
    quota: createQuota({ dailyRemaining: 0, monthlyRemaining: 12 }),
    locale: 'zh-CN',
  });
  assert.ok(dailyCalloutZh);
  assert.equal(dailyCalloutZh.kind, 'daily_limit');
  assert.equal(dailyCalloutZh.ctaAction, 'quick_switch');
  assert.equal(dailyCalloutZh.ctaTargetMode, 'deepseek');
  assert.match(dailyCalloutZh.resetScheduleText, /12\/20/);
  assert.match(dailyCalloutZh.ctaLabel, /一键切换至/);

  const circuitCalloutEn = buildRelayExhaustionCallout({
    settings: createBaseSettings({
      customBaseUrl: DEFAULT_DEEPSEEK_BASE_URL,
      customModelName: 'claude-sonnet-relay',
      customApiKey: 'demo-byok-credential-custom',
    }),
    quota: createQuota({ circuitOpen: true }),
    locale: 'en',
  });
  assert.ok(circuitCalloutEn);
  assert.equal(circuitCalloutEn.kind, 'budget_circuit_open');
  assert.equal(circuitCalloutEn.ctaAction, 'quick_switch');
  assert.equal(circuitCalloutEn.ctaTargetMode, 'custom');
  assert.match(circuitCalloutEn.ctaLabel, /Switch to claude-sonnet-relay Now/);
});

test('maskAnonymousAnchorId and buildOfficialRelayGovernanceDisclosure mask full device IDs and disclose reset + zero-log rules', () => {
  const fullHwAnchor = 'sena_hw_9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d';
  const maskedHw = maskAnonymousAnchorId(fullHwAnchor);
  assert.equal(maskedHw, 'sena_hw_9a8b…5c4d');
  assert.ok(!maskedHw.includes('7c6d5e4f3a2b'));

  const uuidAnchor = '550e8400-e29b-41d4-a716-446655440000';
  assert.equal(maskAnonymousAnchorId(uuidAnchor), '550e84…0000');
  assert.equal(maskAnonymousAnchorId(''), 'anon-local');

  const disclosureZh = buildOfficialRelayGovernanceDisclosure({
    quota: createQuota({
      monthlyRemaining: 15,
      monthlyLimit: 20,
      dailyRemaining: 6,
      dailyLimit: 8,
    }),
    anchorStatus: {
      anchorId: fullHwAnchor,
      hasHardwareDigest: true,
      hasDeviceToken: true,
      serverClockOffsetSec: 0,
    },
    locale: 'zh-CN',
  });

  assert.equal(disclosureZh.dailyQuotaBadge, '今日余 6/8 次');
  assert.ok(disclosureZh.anchorSummaryLine.includes('sena_hw_9a8b…5c4d'));
  assert.ok(!disclosureZh.anchorSummaryLine.includes(fullHwAnchor));
  assert.match(disclosureZh.anchorSummaryLine, /HMAC/);
  assert.match(disclosureZh.anchorSummaryLine, /系统钥匙串/);
  assert.match(disclosureZh.resetRuleLine, /2027-01-01 00:00 \(UTC\+8\)/);
  assert.match(disclosureZh.resetRuleLine, /改本机时间无效/);
  assert.match(disclosureZh.zeroLogAndByokLine, /零提示词文本落盘/);

  const disclosureEn = buildOfficialRelayGovernanceDisclosure({
    quota: createQuota(),
    anchorStatus: {
      anchorId: uuidAnchor,
      hasHardwareDigest: false,
      hasDeviceToken: false,
      serverClockOffsetSec: 0,
    },
    locale: 'en',
  });
  assert.equal(disclosureEn.dailyQuotaBadge, '7/8 today');
  assert.ok(disclosureEn.anchorSummaryLine.includes('550e84…0000'));
  assert.ok(!disclosureEn.anchorSummaryLine.includes(uuidAnchor));
  assert.match(disclosureEn.resetRuleLine, /00:00 \(UTC\+8\)/);

  assert.equal(DEFAULT_OFFICIAL_RELAY_BASE_URL, 'builtin://official-relay');
  assert.equal(
    I18N_DICT['zh-CN'].officialRelayPrivacyStatement,
    '官方中转不存储文本；自带 Key 直连数据不经我方服务器'
  );
  assert.ok(I18N_DICT['zh-CN'].officialRelayGovernanceTitle.length > 0);
  assert.ok(I18N_DICT.en.officialRelayGovernanceTitle.length > 0);
});

test('testModelConnection preserves relayQuota snapshot on HTTP 403 relay_quota_exhausted', async () => {
  const { testModelConnection } = await import('../src/shared/promptService.ts');
  const store = new Map<string, string>();
  const origLocalStorage = globalThis.localStorage;
  const origFetch = globalThis.fetch;

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
    },
  });

  globalThis.fetch = (async () => {
    return new Response(
      JSON.stringify({
        error: {
          code: 'relay_quota_exhausted',
          message: '[relay_quota_exhausted] Simulated exhaustion',
        },
      }),
      {
        status: 403,
        headers: {
          'Content-Type': 'application/json',
          'X-Sena-Server-Time': String(Date.now()),
          'X-Sena-Quota-Limit': '100',
          'X-Sena-Quota-Used': '100',
          'X-Sena-Quota-Remaining': '0',
          'X-Sena-Quota-Daily-Limit': '25',
          'X-Sena-Quota-Daily-Remaining': '0',
          'X-Sena-Quota-Reset-At': '2027-01-01T00:00:00+08:00',
        },
      }
    );
  }) as typeof fetch;

  try {
    const res = await testModelConnection(
      createBaseSettings({ relayBaseUrl: 'http://127.0.0.1:18787/v1' }),
      'zh-CN',
      'test_client_id_1234567890'
    );
    assert.equal(res.ok, false);
    assert.ok(res.relayQuota);
    assert.equal(res.relayQuota.monthlyRemaining, 0);
    assert.equal(res.relayQuota.monthlyLimit, 100);
    assert.equal(res.relayQuota.resetAtIso, '2027-01-01T00:00:00+08:00');
    const persisted = JSON.parse(store.get('sena_relay_quota_v1') || '{}');
    assert.equal(persisted.monthlyRemaining, 0);
  } finally {
    globalThis.fetch = origFetch;
    if (origLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: origLocalStorage,
      });
    }
  }
});
