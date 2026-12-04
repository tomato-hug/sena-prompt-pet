#!/usr/bin/env bash
set -euo pipefail

: "${APPLE_CERTIFICATE:?Missing the base64-encoded Developer ID .p12}"
: "${APPLE_CERTIFICATE_PASSWORD:?Missing the .p12 password}"
: "${APPLE_TEAM_ID:?Missing the Apple Developer team ID}"
if [[ ${APPLE_SIGNING_IDENTITY:-} != 'Developer ID Application: '* ]]; then
  echo 'A Developer ID Application signing identity is required.' >&2
  exit 1
fi

work=$(mktemp -d)
mounted=false
cleanup() {
  if [[ $mounted == true ]]; then
    hdiutil detach "$work/mount" >/dev/null || return 1
  fi
  rm -rf "$work"
}
trap cleanup EXIT

if [[ -n ${APPLE_API_KEY_P8:-}${APPLE_API_KEY:-}${APPLE_API_ISSUER:-} ]]; then
  : "${APPLE_API_KEY_P8:?Missing the App Store Connect .p8 contents}"
  : "${APPLE_API_KEY:?Missing the App Store Connect key ID}"
  : "${APPLE_API_ISSUER:?Missing the App Store Connect issuer ID}"
  export APPLE_API_KEY_PATH="$work/notarization.p8"
  (umask 077 && printf '%s\n' "$APPLE_API_KEY_P8" > "$APPLE_API_KEY_PATH")
  unset APPLE_API_KEY_P8 APPLE_ID APPLE_PASSWORD
  auth=(--key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER")
else
  : "${APPLE_ID:?Missing the Apple ID for notarization}"
  : "${APPLE_PASSWORD:?Missing the app-specific password for notarization}"
  unset APPLE_API_KEY APPLE_API_ISSUER
  auth=(--apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_PASSWORD")
fi

# Tauri imports the certificate, signs both bundles and staples the app before creating the DMG.
target=aarch64-apple-darwin
npm run tauri -- bundle --target "$target" --bundles app,dmg
unset APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD
bundle_dir="src-tauri/target/$target/release/bundle"
version=$(jq -er '.version' src-tauri/tauri.conf.json)
dmg="$bundle_dir/dmg/SenaPromptPet_${version}_aarch64.dmg"
signer="anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = \"$APPLE_TEAM_ID\""
codesign --verify --strict -R="$signer" "$dmg"
xcrun notarytool submit "$dmg" "${auth[@]}" --wait --output-format json | tee "$work/dmg-result.json"
jq -e '.status == "Accepted"' "$work/dmg-result.json" >/dev/null
xcrun stapler staple "$dmg"
xcrun stapler validate "$dmg"
spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"

verify_app() {
  codesign --verify --deep --strict -R="$signer" "$1"
  codesign --display --verbose=4 "$1" 2>&1 | grep -E 'flags=0x[[:xdigit:]]+\([^)]*runtime'
  xcrun stapler validate "$1"
  spctl --assess --type execute --verbose=2 "$1"
}

mkdir "$work/mount" "$work/unpacked"
hdiutil attach -readonly -nobrowse -mountpoint "$work/mount" "$dmg" >/dev/null
mounted=true
verify_app "$work/mount/SenaPromptPet.app"

stage=dist-release/macos
mkdir -p "$stage"
archive="$stage/SenaPromptPet.app.tar.gz"
COPYFILE_DISABLE=1 tar -czf "$archive" -C "$bundle_dir/macos" SenaPromptPet.app
tar -xzf "$archive" -C "$work/unpacked"
verify_app "$work/unpacked/SenaPromptPet.app"
cp "$dmg" "$stage/"
