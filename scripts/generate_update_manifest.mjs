#!/usr/bin/env node
/**
 * SenaPromptPet v2.1+ Update Manifest, Dual-CDN Composer & Minisign Generator
 *
 * Supports:
 * 1) Generating an Ed25519 Tauri Minisign keypair (`--keygen`)
 * 2) Signing an update archive (`.app.tar.gz` / `*-setup.exe`) using BLAKE2b-512 + Ed25519 ("ED")
 *    and producing per-platform partial manifest (`--sign`)
 * 3) Composing multi-platform (`darwin-aarch64`, `windows-x86_64`) dual-source (`GitHub` + `Mainland CDN`)
 *    channel manifests (`latest-stable.json`, `latest-beta.json`, `latest.json`) with bidirectional
 *    `fallbackUrls` (`--compose-dual`)
 *
 * Zero external npm dependencies (uses Node.js built-in `node:crypto` & `node:fs`).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

export function generateTauriMinisignKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' });
  const rawPub = spki.subarray(spki.length - 32);
  const rawSeed = pkcs8.subarray(pkcs8.length - 32);
  const keyId = crypto.randomBytes(8);
  const keyIdHex = Buffer.from(keyId).reverse().toString('hex').toUpperCase();

  // 42-byte Minisign pubkey: "Ed" (2B) + keyId (8B) + rawPub (32B)
  const pubPayload = Buffer.concat([Buffer.from('Ed', 'utf8'), keyId, rawPub]);
  const pubText = [
    `untrusted comment: minisign public key ${keyIdHex}`,
    pubPayload.toString('base64'),
    '',
  ].join('\n');

  const secretEnvelope = JSON.stringify(
    {
      keyIdBase64: keyId.toString('base64'),
      seedBase64: rawSeed.toString('base64'),
      publicKeyBase64: rawPub.toString('base64'),
    },
    null,
    2
  );

  return {
    tauriConfigPubkey: Buffer.from(pubText, 'utf8').toString('base64'),
    minisignPubText: pubText,
    secretEnvelopeJson: secretEnvelope,
  };
}

export function signArchiveWithMinisign(
  archiveBytes,
  secretJson,
  fileName = 'SenaPromptPet.app.tar.gz'
) {
  const parsed = typeof secretJson === 'string' ? JSON.parse(secretJson) : secretJson;
  const keyId = Buffer.from(parsed.keyIdBase64, 'base64');
  const rawSeed = Buffer.from(parsed.seedBase64, 'base64');
  const pkcs8 = Buffer.concat([PKCS8_ED25519_PREFIX, rawSeed]);
  const privateKey = crypto.createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });

  // Minisign "ED" prehash = BLAKE2b-512(archiveBytes)
  const digest = crypto.createHash('blake2b512').update(archiveBytes).digest();
  const edSig = crypto.sign(null, digest, privateKey);

  const sigBlock = Buffer.concat([Buffer.from('ED', 'utf8'), keyId, edSig]);
  const timestamp = Math.floor(Date.now() / 1000);
  const trustedComment = `timestamp:${timestamp}\tfile:${fileName}`;
  const globalMsg = Buffer.concat([edSig, Buffer.from(trustedComment, 'utf8')]);
  const globalSig = crypto.sign(null, globalMsg, privateKey);

  const sigFileText = [
    'untrusted comment: signature from SenaPromptPet release signer',
    sigBlock.toString('base64'),
    `trusted comment: ${trustedComment}`,
    globalSig.toString('base64'),
    '',
  ].join('\n');

  return {
    sigFileText,
    tauriManifestSignature: Buffer.from(sigFileText, 'utf8').toString('base64'),
  };
}

export function inferReleaseChannel(versionOrTag) {
  const clean = String(versionOrTag || '')
    .trim()
    .replace(/^[vV]/, '');
  return clean.includes('-') ? 'beta' : 'stable';
}

export function buildLatestManifest({
  version,
  notes,
  pubDate = new Date().toISOString(),
  platformKey = 'darwin-aarch64',
  downloadUrl,
  fallbackUrls = [],
  signature,
  rolloutPercentage = 100,
  minSupportedVersion = null,
  fallbackBrowserUrl = null,
}) {
  const cleanVersion = String(version).trim().replace(/^[vV]/, '');
  const formattedNotes = minSupportedVersion
    ? `[min_supported:${String(minSupportedVersion).trim().replace(/^[vV]/, '')}]\n${notes}`
    : notes;
  const cleanFallbacks = Array.isArray(fallbackUrls)
    ? fallbackUrls
        .map((u) => String(u).trim())
        .filter((u) => u.startsWith('https://') && u !== downloadUrl)
    : [];

  const asset = {
    signature,
    url: downloadUrl,
    ...(cleanFallbacks.length > 0 ? { fallbackUrls: cleanFallbacks } : {}),
  };

  return {
    version: cleanVersion,
    notes: formattedNotes,
    pub_date: pubDate,
    rolloutPercentage: Math.max(1, Math.min(100, Number(rolloutPercentage) || 100)),
    ...(fallbackBrowserUrl ? { fallbackBrowserUrl } : {}),
    platforms: {
      [platformKey]: asset,
    },
  };
}

/**
 * Merges one or more per-platform manifests (e.g. `latest-macos.json`, `latest-windows.json`)
 * and synthesizes bidirectional dual-source manifests:
 * - `githubManifest`: Primary = GitHub Releases URL, `fallbackUrls` = Mainland CDN URL (if configured)
 * - `cnManifest`: Primary = Mainland CDN URL (`<cnBaseUrl>/releases/<tag>/<fileName>`), `fallbackUrls` = GitHub Releases URL
 */
export const DEFAULT_PUBLIC_MIRROR_PREFIXES = [
  'https://ghfast.top/',
  'https://gh-proxy.com/',
];

export function composeDualSourceManifests({
  partialManifests,
  version,
  tagName,
  githubRepo,
  notes = '',
  pubDate = new Date().toISOString(),
  rolloutPercentage = 100,
  minSupportedVersion = null,
  cnBaseUrl = '',
  cnBrowserFallbackUrl = '',
  publicMirrorPrefixes = [],
  pagesFallbackBrowserUrl = '',
}) {
  if (!Array.isArray(partialManifests) || partialManifests.length === 0) {
    throw new Error('composeDualSourceManifests requires at least one partial manifest');
  }
  const cleanVersion = String(version || partialManifests[0].version || '')
    .trim()
    .replace(/^[vV]/, '');
  if (!cleanVersion) {
    throw new Error('composeDualSourceManifests could not determine version');
  }
  const resolvedTag = tagName ? String(tagName).trim() : `v${cleanVersion}`;
  const channel = inferReleaseChannel(cleanVersion);
  const cleanCnBase = String(cnBaseUrl || '')
    .trim()
    .replace(/\/+$/, '');
  const hasCnCdn = cleanCnBase.startsWith('https://');

  const rawNotes = notes || partialManifests[0].notes || `SenaPromptPet ${resolvedTag}`;
  const strippedNotes = String(rawNotes).replace(/^\[min_supported:[^\]]+\]\s*/i, '');
  const formattedNotes = minSupportedVersion
    ? `[min_supported:${String(minSupportedVersion).trim().replace(/^[vV]/, '')}]\n${strippedNotes}`
    : strippedNotes;

  const pct = Math.max(1, Math.min(100, Number(rolloutPercentage) || 100));
  const cleanMirrors = Array.isArray(publicMirrorPrefixes)
    ? publicMirrorPrefixes
        .map((p) => String(p || '').trim())
        .filter((p) => p.startsWith('https://'))
        .map((p) => (p.endsWith('/') ? p : `${p}/`))
    : [];
  const ghPlatforms = {};
  const cnPlatforms = {};
  const pagesPlatforms = {};

  for (const partial of partialManifests) {
    const platforms = partial?.platforms || {};
    for (const [platKey, asset] of Object.entries(platforms)) {
      if (!asset?.url || !asset?.signature) continue;
      const fileName = decodeURIComponent(new URL(asset.url).pathname.split('/').pop() || '');
      const ghUrl = githubRepo
        ? `https://github.com/${githubRepo}/releases/download/${resolvedTag}/${fileName}`
        : asset.url;
      const cnUrl = hasCnCdn ? `${cleanCnBase}/releases/${resolvedTag}/${fileName}` : '';
      const mirrorUrls = ghUrl.startsWith('https://github.com/')
        ? cleanMirrors.map((prefix) => `${prefix}${ghUrl}`)
        : [];

      const ghFallbacks = [...(cnUrl ? [cnUrl] : []), ...mirrorUrls];
      ghPlatforms[platKey] = {
        url: ghUrl,
        signature: asset.signature,
        ...(ghFallbacks.length > 0 ? { fallbackUrls: ghFallbacks } : {}),
      };

      if (hasCnCdn) {
        cnPlatforms[platKey] = {
          url: cnUrl,
          signature: asset.signature,
          fallbackUrls: [...mirrorUrls, ghUrl],
        };
      }

      const pagesPrimary = cnUrl || mirrorUrls[0] || ghUrl;
      const pagesFallbackCandidates = [
        ...(cnUrl ? mirrorUrls : mirrorUrls.slice(1)),
        ghUrl,
      ].filter((u) => u && u !== pagesPrimary);
      pagesPlatforms[platKey] = {
        url: pagesPrimary,
        signature: asset.signature,
        ...(pagesFallbackCandidates.length > 0
          ? { fallbackUrls: [...new Set(pagesFallbackCandidates)] }
          : {}),
      };
    }
  }

  if (Object.keys(ghPlatforms).length === 0) {
    throw new Error('No valid signed platform assets found in partial manifests');
  }

  const ghReleasePage = githubRepo
    ? `https://github.com/${githubRepo}/releases/tag/${resolvedTag}`
    : undefined;

  const githubManifest = {
    version: cleanVersion,
    notes: formattedNotes,
    pub_date: pubDate,
    rolloutPercentage: pct,
    ...(ghReleasePage ? { fallbackBrowserUrl: ghReleasePage } : {}),
    platforms: ghPlatforms,
  };

  const cnManifest = hasCnCdn
    ? {
        version: cleanVersion,
        notes: formattedNotes,
        pub_date: pubDate,
        rolloutPercentage: pct,
        fallbackBrowserUrl:
          (cnBrowserFallbackUrl && cnBrowserFallbackUrl.startsWith('https://')
            ? cnBrowserFallbackUrl
            : `${cleanCnBase}/releases/${resolvedTag}/`) || ghReleasePage,
        platforms: cnPlatforms,
      }
    : null;

  const defaultPagesSite = githubRepo
    ? `https://${githubRepo.split('/')[0]}.github.io/${githubRepo.split('/')[1]}/#download`
    : ghReleasePage;
  const resolvedPagesBrowserUrl =
    pagesFallbackBrowserUrl && pagesFallbackBrowserUrl.startsWith('https://')
      ? pagesFallbackBrowserUrl
      : cnBrowserFallbackUrl && cnBrowserFallbackUrl.startsWith('https://')
        ? cnBrowserFallbackUrl
        : defaultPagesSite;

  const pagesManifest = {
    version: cleanVersion,
    notes: formattedNotes,
    pub_date: pubDate,
    rolloutPercentage: pct,
    ...(resolvedPagesBrowserUrl ? { fallbackBrowserUrl: resolvedPagesBrowserUrl } : {}),
    platforms: pagesPlatforms,
  };

  const channelFileName = `latest-${channel}.json`;
  return {
    channel,
    channelFileName,
    alsoEmitLegacyLatestJson: channel === 'stable',
    githubManifest,
    cnManifest,
    pagesManifest,
  };
}

function readArgValue(args, flag, fallback = '') {
  const idx = args.indexOf(flag);
  if (idx < 0 || idx + 1 >= args.length) return fallback;
  return args[idx + 1];
}

function readMultiArgValues(args, flag) {
  const values = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === flag && i + 1 < args.length) {
      values.push(args[i + 1]);
    }
  }
  return values;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const args = process.argv.slice(2);
  if (args.includes('--keygen')) {
    const outDir = readArgValue(args, '--keygen', '.');
    fs.mkdirSync(outDir, { recursive: true });
    const kp = generateTauriMinisignKeypair();
    fs.writeFileSync(path.join(outDir, 'sena-updater.pub'), kp.minisignPubText, 'utf8');
    fs.writeFileSync(path.join(outDir, 'sena-updater.key.json'), kp.secretEnvelopeJson, {
      encoding: 'utf8',
      mode: 0o600,
    });
    console.log('TAURI_CONFIG_PUBKEY=' + kp.tauriConfigPubkey);
  } else if (args.includes('--sign')) {
    const archivePath = readArgValue(args, '--file');
    const keyPath = readArgValue(args, '--key');
    const version = readArgValue(args, '--version');
    const downloadUrl = readArgValue(args, '--url');
    const platformKey = readArgValue(args, '--platform', 'darwin-aarch64');
    const notes = readArgValue(args, '--notes', `SenaPromptPet v${version}`);
    const outPath = readArgValue(args, '--out', 'latest.json');
    const mergePath = readArgValue(args, '--merge');
    const rollout = Number(readArgValue(args, '--rollout', '100')) || 100;
    const minSupported = readArgValue(args, '--min-supported') || null;
    const fallbackBrowserUrl = readArgValue(args, '--fallback-browser-url') || null;
    const fallbackUrls = readMultiArgValues(args, '--fallback-url');

    if (!archivePath || !keyPath || !version || !downloadUrl) {
      console.error(
        'Usage: generate_update_manifest.mjs --sign --file <bundle> --key <key.json> --version <2.1.0> --url <https://...> [--fallback-url <https://...>] [--platform darwin-aarch64|windows-x86_64] [--rollout 100] [--min-supported 1.8.0] [--merge prev.json] [--notes "..."] [--out latest.json]'
      );
      process.exit(1);
    }

    const archiveBytes = fs.readFileSync(archivePath);
    const keyJson = fs.readFileSync(keyPath, 'utf8');

    const { sigFileText, tauriManifestSignature } = signArchiveWithMinisign(
      archiveBytes,
      keyJson,
      path.basename(archivePath)
    );
    fs.writeFileSync(`${archivePath}.sig`, sigFileText, 'utf8');
    const manifest = buildLatestManifest({
      version,
      notes,
      platformKey,
      downloadUrl,
      fallbackUrls,
      signature: tauriManifestSignature,
      rolloutPercentage: rollout,
      minSupportedVersion: minSupported,
      fallbackBrowserUrl,
    });
    if (mergePath && fs.existsSync(mergePath)) {
      const prev = JSON.parse(fs.readFileSync(mergePath, 'utf8'));
      manifest.platforms = { ...(prev.platforms || {}), ...manifest.platforms };
    }
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    console.log(`Generated ${archivePath}.sig and ${outPath} (${platformKey})`);
  } else if (args.includes('--compose-dual')) {
    const inputPaths = readMultiArgValues(args, '--input');
    const version = readArgValue(args, '--version');
    const tagName = readArgValue(args, '--tag');
    const githubRepo = readArgValue(args, '--repo', 'tomato-hug/sena-prompt-pet');
    const notes = readArgValue(args, '--notes');
    const rollout = Number(readArgValue(args, '--rollout', '100')) || 100;
    const minSupported = readArgValue(args, '--min-supported') || null;
    const cnBaseUrl = readArgValue(args, '--cn-base-url');
    const cnBrowserUrl = readArgValue(args, '--cn-browser-url');
    const outDir = readArgValue(args, '--out-dir', 'dist-manifests');

    const loadedPartials = inputPaths
      .filter((p) => p && fs.existsSync(p))
      .map((p) => JSON.parse(fs.readFileSync(p, 'utf8')));

    if (loadedPartials.length === 0) {
      console.error(
        'Usage: generate_update_manifest.mjs --compose-dual --input latest-macos.json [--input latest-windows.json] --version <2.1.0> [--tag v2.1.0] [--repo owner/name] [--cn-base-url <https-mirror-prefix>] [--out-dir dist-manifests]'
      );
      process.exit(1);
    }

    const composed = composeDualSourceManifests({
      partialManifests: loadedPartials,
      version,
      tagName,
      githubRepo,
      notes,
      rolloutPercentage: rollout,
      minSupportedVersion: minSupported,
      cnBaseUrl,
      cnBrowserFallbackUrl: cnBrowserUrl,
      publicMirrorPrefixes: DEFAULT_PUBLIC_MIRROR_PREFIXES,
    });

    const ghDir = path.join(outDir, 'github');
    fs.mkdirSync(ghDir, { recursive: true });
    const ghJson = JSON.stringify(composed.githubManifest, null, 2) + '\n';
    fs.writeFileSync(path.join(ghDir, composed.channelFileName), ghJson, 'utf8');
    if (composed.alsoEmitLegacyLatestJson) {
      fs.writeFileSync(path.join(ghDir, 'latest.json'), ghJson, 'utf8');
    }

    if (composed.pagesManifest) {
      const pagesDir = path.join(outDir, 'pages');
      fs.mkdirSync(pagesDir, { recursive: true });
      const pagesJson = JSON.stringify(composed.pagesManifest, null, 2) + '\n';
      fs.writeFileSync(path.join(pagesDir, composed.channelFileName), pagesJson, 'utf8');
      if (composed.alsoEmitLegacyLatestJson) {
        fs.writeFileSync(path.join(pagesDir, 'latest.json'), pagesJson, 'utf8');
      }
    }

    if (composed.cnManifest) {
      const cnDir = path.join(outDir, 'cn');
      fs.mkdirSync(cnDir, { recursive: true });
      const cnJson = JSON.stringify(composed.cnManifest, null, 2) + '\n';
      fs.writeFileSync(path.join(cnDir, composed.channelFileName), cnJson, 'utf8');
      if (composed.alsoEmitLegacyLatestJson) {
        fs.writeFileSync(path.join(cnDir, 'latest.json'), cnJson, 'utf8');
      }
    }

    console.log(
      `Composed ${composed.channelFileName} (platforms: ${Object.keys(composed.githubManifest.platforms).join(', ')}; CN mirror: ${composed.cnManifest ? 'enabled' : 'disabled'})`
    );
  }
}
