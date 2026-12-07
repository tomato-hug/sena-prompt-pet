import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_MODEL_SETTINGS,
  loadModelSettings,
  resolveActiveEndpoint,
} from '../src/shared/promptService.ts';

test('official relay uses the install ID and keeps both BYOK credentials out of its requests', () => {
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
