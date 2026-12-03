#!/usr/bin/env node
/**
 * SenaPromptPet v1.8+ Update Manifest & Minisign Generator
 *
 * Supports:
 * 1) Generating an Ed25519 Tauri Minisign keypair (`--keygen`)
 * 2) Signing an update archive (`.app.tar.gz`) using BLAKE2b-512 + Ed25519 ("ED")
 *    and producing Tauri v2 `latest.json` (`--sign`)
 *
 * Zero external npm dependencies (uses Node.js built-in `node:crypto` & `node:fs`).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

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

export function signArchiveWithMinisign(archiveBytes, secretJson, fileName = 'SenaPromptPet.app.tar.gz') {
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

export function buildLatestManifest({
  version,
  notes,
  pubDate = new Date().toISOString(),
  platformKey = 'darwin-aarch64',
  downloadUrl,
  signature,
  rolloutPercentage = 100,
  minSupportedVersion = null,
}) {
  const formattedNotes = minSupportedVersion
    ? `[min_supported:${minSupportedVersion}]\n${notes}`
    : notes;
  return {
    version,
    notes: formattedNotes,
    pub_date: pubDate,
    rolloutPercentage,
    platforms: {
      [platformKey]: {
        signature,
        url: downloadUrl,
      },
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  if (args.includes('--keygen')) {
    const outDir = args[args.indexOf('--keygen') + 1] || '.';
    fs.mkdirSync(outDir, { recursive: true });
    const kp = generateTauriMinisignKeypair();
    fs.writeFileSync(path.join(outDir, 'sena-updater.pub'), kp.minisignPubText, 'utf8');
    fs.writeFileSync(path.join(outDir, 'sena-updater.key.json'), kp.secretEnvelopeJson, {
      encoding: 'utf8',
      mode: 0o600,
    });
    console.log('TAURI_CONFIG_PUBKEY=' + kp.tauriConfigPubkey);
  } else if (args.includes('--sign')) {
    const fileIdx = args.indexOf('--file');
    const keyIdx = args.indexOf('--key');
    const verIdx = args.indexOf('--version');
    const urlIdx = args.indexOf('--url');
    const notesIdx = args.indexOf('--notes');
    const outIdx = args.indexOf('--out');
    const platIdx = args.indexOf('--platform');
    const mergeIdx = args.indexOf('--merge');

    if (fileIdx < 0 || keyIdx < 0 || verIdx < 0 || urlIdx < 0) {
      console.error(
        'Usage: generate_update_manifest.mjs --sign --file <bundle> --key <key.json> --version <1.9.0> --url <https://...> [--platform darwin-aarch64|windows-x86_64] [--merge prev.json] [--notes "..."] [--out latest.json]'
      );
      process.exit(1);
    }
    const archivePath = args[fileIdx + 1];
    const archiveBytes = fs.readFileSync(archivePath);
    const keyJson = fs.readFileSync(args[keyIdx + 1], 'utf8');
    const version = args[verIdx + 1];
    const downloadUrl = args[urlIdx + 1];
    const platformKey = platIdx >= 0 ? args[platIdx + 1] : 'darwin-aarch64';
    const notes = notesIdx >= 0 ? args[notesIdx + 1] : `SenaPromptPet v${version}`;
    const outPath = outIdx >= 0 ? args[outIdx + 1] : 'latest.json';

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
      signature: tauriManifestSignature,
    });
    if (mergeIdx >= 0 && fs.existsSync(args[mergeIdx + 1])) {
      const prev = JSON.parse(fs.readFileSync(args[mergeIdx + 1], 'utf8'));
      manifest.platforms = { ...(prev.platforms || {}), ...manifest.platforms };
    }
    fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    console.log(`Generated ${archivePath}.sig and ${outPath} (${platformKey})`);
  }
}
