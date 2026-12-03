#!/usr/bin/env bash
set -euo pipefail

APP_BUNDLE="${1:-${HOME}/Applications/SenaPromptPet.app}"
BUNDLE_ID="${2:-com.sena.promptpet}"
CERT_NAME="SenaPromptPet Local Signer"
KEYCHAIN_DIR="${HOME}/Library/Keychains"
CUSTOM_KC="${KEYCHAIN_DIR}/sena-codesign.keychain-db"
KC_PASS_FILE="${HOME}/.sena-codesign-kc-pass"
if [ -n "${SENA_LOCAL_KC_PASS:-}" ]; then
  KC_PASS="$SENA_LOCAL_KC_PASS"
elif [ -f "$KC_PASS_FILE" ]; then
  KC_PASS="$(cat "$KC_PASS_FILE")"
else
  KC_PASS="$(openssl rand -hex 16)"
  (umask 077 && printf '%s' "$KC_PASS" > "$KC_PASS_FILE")
fi

if [ ! -d "$APP_BUNDLE" ]; then
  echo "错误: 未找到应用包 $APP_BUNDLE" >&2
  exit 1
fi

mkdir -p "$KEYCHAIN_DIR"

ensure_local_signer() {
  if [ -f "$CUSTOM_KC" ]; then
    security unlock-keychain -p "$KC_PASS" "$CUSTOM_KC" 2>/dev/null || true
    if security find-identity -v -p codesigning "$CUSTOM_KC" 2>/dev/null | grep -q "$CERT_NAME"; then
      return 0
    fi
  fi

  TMP_DIR=$(mktemp -d)
  trap 'rm -rf "$TMP_DIR"' RETURN

  cat > "$TMP_DIR/codesign.cnf" <<EOF
[ req ]
distinguished_name = req_dn
x509_extensions = codesign_ext
prompt = no

[ req_dn ]
CN = $CERT_NAME
O = SenaPromptPet Local Dev

[ codesign_ext ]
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
basicConstraints = critical, CA:FALSE
EOF

  openssl req -x509 -newkey rsa:2048 -nodes \
    -keyout "$TMP_DIR/key.pem" \
    -out "$TMP_DIR/cert.pem" \
    -days 3650 \
    -config "$TMP_DIR/codesign.cnf" >/dev/null 2>&1

  openssl pkcs12 -export \
    -legacy \
    -inkey "$TMP_DIR/key.pem" \
    -in "$TMP_DIR/cert.pem" \
    -out "$TMP_DIR/cert.p12" \
    -passout "pass:$KC_PASS" >/dev/null 2>&1 || \
  openssl pkcs12 -export \
    -inkey "$TMP_DIR/key.pem" \
    -in "$TMP_DIR/cert.pem" \
    -out "$TMP_DIR/cert.p12" \
    -passout "pass:$KC_PASS" >/dev/null 2>&1

  if [ ! -f "$CUSTOM_KC" ]; then
    security create-keychain -p "$KC_PASS" "$CUSTOM_KC" 2>/dev/null || return 1
  fi
  security set-keychain-settings -lut 21600 "$CUSTOM_KC" 2>/dev/null || true
  security unlock-keychain -p "$KC_PASS" "$CUSTOM_KC" 2>/dev/null || return 1

  EXISTING_KCS=$(security list-keychains -d user | tr -d '"' | awk '{$1=$1};1')
  if ! echo "$EXISTING_KCS" | grep -Fq "$CUSTOM_KC"; then
    # shellcheck disable=SC2086
    security list-keychains -d user -s "$CUSTOM_KC" $EXISTING_KCS 2>/dev/null || true
  fi

  security import "$TMP_DIR/cert.p12" -k "$CUSTOM_KC" -P "$KC_PASS" -T /usr/bin/codesign -T /usr/bin/security >/dev/null 2>&1 || return 1
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KC_PASS" "$CUSTOM_KC" >/dev/null 2>&1 || true
  security add-trusted-cert -r trustRoot -p codeSign -k "$CUSTOM_KC" "$TMP_DIR/cert.pem" >/dev/null 2>&1 || true
  security find-identity -v -p codesigning "$CUSTOM_KC" 2>/dev/null | grep -q "$CERT_NAME"
}

xattr -cr "$APP_BUNDLE" 2>/dev/null || true

if ensure_local_signer && codesign --force --deep --keychain "$CUSTOM_KC" --sign "$CERT_NAME" "$APP_BUNDLE" 2>/dev/null; then
  echo "✦ 已使用固定本地代码签名证书 [$CERT_NAME] 完成签名（后续升级保持同一证书锚点）"
else
  codesign --force --deep --sign - "$APP_BUNDLE"
  echo "✦ 已完成应用包统一签名校验"
fi

codesign --verify --deep --strict "$APP_BUNDLE"

if [ "${3:-}" = "--reset-tcc" ]; then
  tccutil reset Accessibility "$BUNDLE_ID" 2>/dev/null || true
fi
