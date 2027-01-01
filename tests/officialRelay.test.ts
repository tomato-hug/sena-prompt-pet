import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  applyRelayExhaustionToQuotaSnapshot,
  classifyRelayExhaustionError,
  createDefaultRelayQuotaSnapshot,
  DEFAULT_MODEL_SETTINGS,
  DEFAULT_OFFICIAL_RELAY_BASE_URL,
  formatGentleRelayNudgeBubble,
  loadModelSettings,
  looksReadyForAutoTest,
  parseRelayQuotaFromHeaders,
  resolveActiveEndpoint,
} from '../src/shared/promptService.ts';
import { getBundledAppVersion } from '../src/shared/updaterClient.ts';
import {
  buildOnboardingChecklist,
  ensureInstallClientId,
  hasReadyModelChannel,
  isValidInstallClientId,
  sanitizeUserPreferences,
  shouldAutoOpenOnboarding,
} from '../src/shared/userPreferences.ts';

test('official relay uses valid >=16-char install ID, isolates BYOK credentials, and accurately reflects URL completeness', () => {
  const unconfigured = resolveActiveEndpoint(DEFAULT_MODEL_SETTINGS, '');
  assert.equal(unconfigured.apiBaseUrl, DEFAULT_OFFICIAL_RELAY_BASE_URL);
  assert.equal(unconfigured.isComplete, false);
  assert.equal(looksReadyForAutoTest(DEFAULT_MODEL_SETTINGS), false);
  assert.ok(
    isValidInstallClientId(unconfigured.apiKey),
    `expected valid fallback anonymous device ID, got: ${unconfigured.apiKey}`
  );

  const settings = {
    ...DEFAULT_MODEL_SETTINGS,
    relayBaseUrl: 'https://relay.example/v1',
    deepseekApiKey: 'saved-deepseek-key',
    customApiKey: 'saved-custom-key',
  };
  assert.equal(settings.providerMode, 'official_relay');
  const endpoint = resolveActiveEndpoint(settings, 'release-test-install-id');
  assert.equal(endpoint.apiBaseUrl, settings.relayBaseUrl);
  assert.equal(endpoint.apiKey, 'release-test-install-id');
  assert.equal(endpoint.modelName, 'sena-free-flash');
  assert.equal(endpoint.isComplete, true);
  assert.equal(looksReadyForAutoTest(settings), true);

  const byok = resolveActiveEndpoint({ ...settings, providerMode: 'deepseek' });
  assert.equal(byok.apiBaseUrl, 'https://api.deepseek.com');
  assert.equal(byok.apiKey, settings.deepseekApiKey);
});

test('upgrading from v1 model settings preserves the saved DeepSeek provider', (t) => {
  const stored = new Map([['sena_model_settings_v1', JSON.stringify({ apiKey: 'test-legacy-key' })]]);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const migrated = loadModelSettings();
  assert.equal(migrated.providerMode, 'deepseek');
  assert.equal(resolveActiveEndpoint(migrated).apiKey, 'test-legacy-key');
  const reloaded = loadModelSettings();
  assert.equal(reloaded.providerMode, 'deepseek');
  assert.deepEqual(resolveActiveEndpoint(reloaded), resolveActiveEndpoint(migrated));
});

test('fresh install on official_relay opens welcome onboarding once while skipped users with working relay are not nagged', () => {
  const freshPrefs = sanitizeUserPreferences({
    clientProfile: {
      locale: 'zh-CN',
      modelSettings: {
        ...DEFAULT_MODEL_SETTINGS,
        relayBaseUrl: 'https://relay.example/v1',
      },
      customPersonas: [],
      thinkingDepthMap: {},
    },
  });
  assert.ok(isValidInstallClientId(freshPrefs.installClientId));
  assert.equal(hasReadyModelChannel(freshPrefs.clientProfile), true);
  assert.equal(
    shouldAutoOpenOnboarding(freshPrefs, { hasModelConfig: true }),
    true,
    'fresh install (pending) must still show first-run welcome wizard once'
  );

  const skippedWithRelay = sanitizeUserPreferences({
    ...freshPrefs,
    onboarding: {
      status: 'skipped',
      completedVersion: '2.2.1',
      updatedAtMs: 1000,
    },
  });
  const week = 7 * 24 * 60 * 60 * 1000;
  assert.equal(
    shouldAutoOpenOnboarding(skippedWithRelay, {
      nowMs: 1000 + 2 * week,
      hasModelConfig: true,
    }),
    false,
    'skipped user with configured official relay should not be nagged after 7 days'
  );
  assert.equal(
    shouldAutoOpenOnboarding(skippedWithRelay, {
      nowMs: 1000 + 2 * week,
      hasModelConfig: false,
    }),
    true,
    'skipped user without usable relay or BYOK key gets 7-day reminder'
  );

  const checklistUnconfigured = buildOnboardingChecklist({
    prefs: freshPrefs,
    hasModelConfig: false,
    isMac: false,
    accessibilityTrusted: false,
  });
  assert.equal(checklistUnconfigured[0]?.done, false);

  const checklistConfigured = buildOnboardingChecklist({
    prefs: freshPrefs,
    hasModelConfig: true,
    isMac: false,
    accessibilityTrusted: false,
  });
  assert.equal(checklistConfigured[0]?.done, true);
});

test('relay exhaustion classifier, quota snapshot mutator, and header parser stay consistent in zh-CN and en without leaking enum prefixes', () => {
  const kinds = ['monthly_exhausted', 'daily_limit', 'budget_circuit_open'] as const;
  for (const kind of kinds) {
    for (const locale of ['zh-CN', 'en'] as const) {
      const bubble = formatGentleRelayNudgeBubble(kind, locale);
      assert.ok(!bubble.includes(kind), `user bubble must not leak enum prefix: ${bubble}`);
      assert.equal(
        classifyRelayExhaustionError(bubble),
        kind,
        `expected classifyRelayExhaustionError to recognize ${locale} bubble for ${kind}`
      );
    }
  }

  const base = createDefaultRelayQuotaSnapshot(1_796_660_000_000);
  const afterDaily = applyRelayExhaustionToQuotaSnapshot('daily_limit', base, 1_796_660_001_000);
  assert.equal(afterDaily.dailyRemaining, 0);
  assert.equal(afterDaily.monthlyRemaining, 100);

  const afterCircuit = applyRelayExhaustionToQuotaSnapshot(
    'budget_circuit_open',
    base,
    1_796_660_002_000
  );
  assert.equal(afterCircuit.circuitOpen, true);

  const afterMonthly = applyRelayExhaustionToQuotaSnapshot(
    'monthly_exhausted',
    base,
    1_796_660_003_000
  );
  assert.equal(afterMonthly.monthlyRemaining, 0);
  assert.equal(afterMonthly.monthlyUsed, 100);

  const headers = new Headers({
    'x-sena-quota-limit': '100',
    'x-sena-quota-used': '14',
    'x-sena-quota-remaining': '86',
    'x-sena-quota-daily-limit': '25',
    'x-sena-quota-daily-remaining': '19',
    'x-sena-quota-reset-at': '2027-01-01T00:00:00+08:00',
    'x-sena-relay-provider': 'deepseek',
  });
  const parsed = parseRelayQuotaFromHeaders(headers, 1_796_660_005_000);
  assert.ok(parsed);
  assert.equal(parsed.monthlyRemaining, 86);
  assert.equal(parsed.dailyRemaining, 19);
  assert.equal(parsed.providerUsed, 'deepseek');

  assert.equal(ensureInstallClientId('short'), ensureInstallClientId(''));
});

test('distribution manifests match the promoted or current stable release and are signed', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const packaged = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(getBundledAppVersion(), packaged.version);
  const latest = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'docs/updates/latest.json'), 'utf8')
  );
  const stable = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'docs/updates/latest-stable.json'), 'utf8')
  );

  assert.deepEqual(latest, stable);
  for (const [name, manifest] of [
    ['latest.json', latest],
    ['latest-stable.json', stable],
  ] as const) {
    // The signed feed advances only after the new installers have been published.
    assert.ok(['2.3.0-beta.3', '2.3.1'].includes(manifest.version), `${name} unexpected release`);
    for (const plat of ['darwin-aarch64', 'windows-x86_64'] as const) {
      const asset = manifest.platforms?.[plat];
      assert.ok(asset?.url?.includes(`/v${manifest.version}/`), `${name} ${plat} URL must match version`);
      assert.ok(!asset.url.includes('/v2.2.0/'), `${name} ${plat} must not reference v2.2.0`);
      const sigText = Buffer.from(asset.signature, 'base64').toString('utf8').trim();
      const lines = sigText.split('\n');
      assert.equal(lines.length, 4, `${name} ${plat} Minisign signature must have 4 lines`);
      // Key ID 7F73D092BADE46D8 in Minisign "ED" block base64 starts with "RUTYRt66ktBzf"
      assert.ok(
        lines[1].startsWith('RUTYRt66ktBzf'),
        `${name} ${plat} signature keyId must match official release pubkey`
      );
    }
  }
});
