import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dismissOptionalUpdateVersion,
  formatUpdateProgressLabel,
  isOptionalUpdateDismissed,
} from '../src/shared/updaterClient.ts';
import {
  buildLatestManifest,
  generateTauriMinisignKeypair,
  signArchiveWithMinisign,
} from '../scripts/generate_update_manifest.mjs';

test('formatUpdateProgressLabel formats all phases in Simplified Chinese and English', () => {
  assert.equal(formatUpdateProgressLabel(null, false), '正在准备更新…');
  assert.equal(
    formatUpdateProgressLabel(
      { phase: 'downloading', downloadedBytes: 512, totalBytes: 1024, percent: 50 },
      false
    ),
    '正在下载更新包 50%…'
  );
  assert.equal(
    formatUpdateProgressLabel(
      { phase: 'verifying', downloadedBytes: 1024, totalBytes: 1024, percent: 100 },
      true
    ),
    'Verifying Ed25519 signature…'
  );
  assert.equal(
    formatUpdateProgressLabel(
      { phase: 'done', downloadedBytes: 1024, totalBytes: 1024, percent: 100 },
      false
    ),
    '更新已完成！重启应用即可生效。'
  );
});

test('mandatory updates ignore dismissed version cache while optional updates respect user dismissal', () => {
  const store = new Map<string, string>();
  const origLocalStorage = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    },
  });

  try {
    assert.equal(isOptionalUpdateDismissed('1.8.1', false), false);
    dismissOptionalUpdateVersion('1.8.1');
    assert.equal(isOptionalUpdateDismissed('1.8.1', false), true);
    assert.equal(
      isOptionalUpdateDismissed('1.8.1', true),
      false,
      'mandatory security update must never be suppressed by dismissed cache'
    );
    assert.equal(isOptionalUpdateDismissed('1.8.2', false), false);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: origLocalStorage,
    });
  }
});

test('generate_update_manifest produces valid Tauri v2 latest.json and Minisign ED signature structure', () => {
  const kp = generateTauriMinisignKeypair();
  assert.ok(kp.minisignPubText.startsWith('untrusted comment: minisign public key '));
  const archive = Buffer.from('mock-bundle-payload', 'utf8');
  const signed = signArchiveWithMinisign(archive, kp.secretEnvelopeJson, 'bundle.pkg');
  const lines = signed.sigFileText.trim().split('\n');
  assert.equal(lines.length, 4);
  assert.ok(lines[0].startsWith('untrusted comment:'));
  assert.ok(lines[2].startsWith('trusted comment: timestamp:'));

  const manifest = buildLatestManifest({
    version: '1.8.0',
    notes: '1. 趴墙滑轨拖动\n2. 首次引导与版本更新推送',
    downloadUrl: 'https://localhost:8443/releases/v1.8.0/bundle',
    signature: signed.tauriManifestSignature,
    rolloutPercentage: 20,
    minSupportedVersion: '1.6.0',
  });
  assert.equal(manifest.version, '1.8.0');
  assert.equal(manifest.rolloutPercentage, 20);
  assert.ok(manifest.notes.startsWith('[min_supported:1.6.0]\n'));
  assert.ok(manifest.platforms['darwin-aarch64'].signature.length > 80);
});
