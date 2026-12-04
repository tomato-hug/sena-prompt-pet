import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dismissOptionalUpdateVersion,
  formatUpdateProgressLabel,
  isOptionalUpdateDismissed,
} from '../src/shared/updaterClient.ts';
import {
  buildLatestManifest,
  composeDualSourceManifests,
  DEFAULT_PUBLIC_MIRROR_PREFIXES,
  generateTauriMinisignKeypair,
  inferReleaseChannel,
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

test('composeDualSourceManifests merges macOS + Windows assets and wires bidirectional CN <-> GitHub fallbackUrls', () => {
  assert.equal(inferReleaseChannel('v2.1.0'), 'stable');
  assert.equal(inferReleaseChannel('v2.2.0-beta.1'), 'beta');

  const kp = generateTauriMinisignKeypair();
  const macSig = signArchiveWithMinisign(
    Buffer.from('mock-macos-tar-gz'),
    kp.secretEnvelopeJson,
    'SenaPromptPet.app.tar.gz'
  );
  const winSig = signArchiveWithMinisign(
    Buffer.from('mock-win-setup-exe'),
    kp.secretEnvelopeJson,
    'SenaPromptPet_2.1.0_x64-setup.exe'
  );

  const macPartial = buildLatestManifest({
    version: '2.1.0',
    notes: 'Release v2.1.0',
    platformKey: 'darwin-aarch64',
    downloadUrl: 'https://localhost:8443/gh/SenaPromptPet.app.tar.gz',
    signature: macSig.tauriManifestSignature,
  });
  const winPartial = buildLatestManifest({
    version: '2.1.0',
    notes: 'Release v2.1.0',
    platformKey: 'windows-x86_64',
    downloadUrl: 'https://localhost:8443/gh/SenaPromptPet_2.1.0_x64-setup.exe',
    signature: winSig.tauriManifestSignature,
  });

  const composed = composeDualSourceManifests({
    partialManifests: [macPartial, winPartial],
    version: '2.1.0',
    tagName: 'v2.1.0',
    githubRepo: 'tomato-hug/sena-prompt-pet',
    notes: '支持双源自动故障切换',
    rolloutPercentage: 100,
    minSupportedVersion: '1.9.0',
    cnBaseUrl: 'https://localhost:9443/sena-cdn/',
  });

  assert.equal(composed.channel, 'stable');
  assert.equal(composed.channelFileName, 'latest-stable.json');
  assert.equal(composed.alsoEmitLegacyLatestJson, true);
  assert.ok(composed.cnManifest);

  const ghMac = composed.githubManifest.platforms['darwin-aarch64'];
  const cnMac = composed.cnManifest.platforms['darwin-aarch64'];
  const cnWin = composed.cnManifest.platforms['windows-x86_64'];
  assert.ok(ghMac.url.endsWith('/v2.1.0/SenaPromptPet.app.tar.gz'));
  assert.deepEqual(ghMac.fallbackUrls, [
    'https://localhost:9443/sena-cdn/releases/v2.1.0/SenaPromptPet.app.tar.gz',
  ]);
  assert.equal(
    cnMac.url,
    'https://localhost:9443/sena-cdn/releases/v2.1.0/SenaPromptPet.app.tar.gz'
  );
  assert.deepEqual(cnMac.fallbackUrls, [ghMac.url]);
  assert.equal(cnMac.signature, ghMac.signature);
  assert.ok(cnWin.url.endsWith('/v2.1.0/SenaPromptPet_2.1.0_x64-setup.exe'));
  assert.match(composed.cnManifest.notes, /^\[min_supported:1\.9\.0\]\n/);

  const betaComposed = composeDualSourceManifests({
    partialManifests: [macPartial],
    version: '2.2.0-beta.1',
    tagName: 'v2.2.0-beta.1',
    githubRepo: 'tomato-hug/sena-prompt-pet',
    cnBaseUrl: '',
  });
  assert.equal(betaComposed.channel, 'beta');
  assert.equal(betaComposed.channelFileName, 'latest-beta.json');
  assert.equal(betaComposed.alsoEmitLegacyLatestJson, false);
  assert.equal(betaComposed.cnManifest, null);

  const pagesComposed = composeDualSourceManifests({
    partialManifests: [macPartial, winPartial],
    version: '2.1.6',
    tagName: 'v2.1.6',
    githubRepo: 'tomato-hug/sena-prompt-pet',
    cnBaseUrl: '',
    publicMirrorPrefixes: DEFAULT_PUBLIC_MIRROR_PREFIXES,
  });
  assert.ok(pagesComposed.pagesManifest);
  assert.equal(
    pagesComposed.pagesManifest.fallbackBrowserUrl,
    'https://tomato-hug.github.io/sena-prompt-pet/#download'
  );
  const pagesWin = pagesComposed.pagesManifest.platforms['windows-x86_64'];
  assert.ok(pagesWin.url.startsWith('https://ghfast.top/https://github.com/'));
  assert.deepEqual(pagesWin.fallbackUrls, [
    'https://gh-proxy.com/https://github.com/tomato-hug/sena-prompt-pet/releases/download/v2.1.6/SenaPromptPet_2.1.0_x64-setup.exe',
    'https://github.com/tomato-hug/sena-prompt-pet/releases/download/v2.1.6/SenaPromptPet_2.1.0_x64-setup.exe',
  ]);
});
