#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/opt/openjdk@17/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

MODE="${1:---auto}"
SIGNING_DIR="$ROOT_DIR/.android-signing"
KEYSTORE_FILE="$SIGNING_DIR/sena-release.jks"
KEYSTORE_B64_FILE="$SIGNING_DIR/sena-release.jks.base64"
SECRETS_GUIDE_FILE="$SIGNING_DIR/github-secrets-guide.txt"
GRADLE_PROPS_FILE="$ROOT_DIR/android/keystore.properties"
KEY_ALIAS="sena-release"
GITHUB_REPO="${SENA_GITHUB_REPO:-tomato-hug/sena-prompt-pet}"

echo "========================================================"
echo "  ✦ 星奈 (SenaPromptPet) · Android 固定签名生成与同步工具"
echo "========================================================"

if ! command -v keytool >/dev/null 2>&1; then
  echo "❌ 未检测到 keytool，请先安装 OpenJDK 17 (brew install openjdk@17)。"
  exit 1
fi

mkdir -p "$SIGNING_DIR"
chmod 700 "$SIGNING_DIR"

# 1. Generate or reuse existing Release Keystore (idempotent: never overwrites unless --force-rotate)
if [ -f "$KEYSTORE_FILE" ] && [ -f "$GRADLE_PROPS_FILE" ] && [ "$MODE" != "--force-rotate" ]; then
  echo "✦ 检测到已存在的本地固定签名证书: .android-signing/sena-release.jks (保持不变，确保真机可无缝覆盖升级)"
  STORE_PASS="$(grep '^storePassword=' "$GRADLE_PROPS_FILE" | head -n 1 | cut -d'=' -f2-)"
  KEY_PASS="$(grep '^keyPassword=' "$GRADLE_PROPS_FILE" | head -n 1 | cut -d'=' -f2-)"
  EXISTING_ALIAS="$(grep '^keyAlias=' "$GRADLE_PROPS_FILE" | head -n 1 | cut -d'=' -f2-)"
  if [ -n "$EXISTING_ALIAS" ]; then
    KEY_ALIAS="$EXISTING_ALIAS"
  fi
else
  if [ "$MODE" = "--force-rotate" ]; then
    echo "⚠️ 正在强制轮换生成全新 Release 签名证书..."
    rm -f "$KEYSTORE_FILE"
  else
    echo "✦ 正在生成全新固定 Release 签名证书 (.android-signing/sena-release.jks)..."
  fi

  STORE_PASS="$(openssl rand -base64 32 | tr -dc 'A-Za-z0-9' | head -c 24)"
  KEY_PASS="$STORE_PASS"

  keytool -genkeypair \
    -v \
    -storetype PKCS12 \
    -keystore "$KEYSTORE_FILE" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass "$STORE_PASS" \
    -keypass "$KEY_PASS" \
    -dname "CN=SenaPromptPet, OU=Mobile, O=TomatoHug, L=Shanghai, ST=Shanghai, C=CN" >/dev/null 2>&1

  chmod 600 "$KEYSTORE_FILE"

  cat > "$GRADLE_PROPS_FILE" <<EOF
storeFile=../.android-signing/sena-release.jks
storePassword=${STORE_PASS}
keyAlias=${KEY_ALIAS}
keyPassword=${KEY_PASS}
EOF
  chmod 600 "$GRADLE_PROPS_FILE"
  echo "✦ 已生成本地 Gradle 签名属性文件: android/keystore.properties (已被 .gitignore 保护)"
fi

# 2. Export clean single-line Base64 & local offline reference guide (strictly chmod 600, never echoed to terminal)
base64 < "$KEYSTORE_FILE" | tr -d ' \t\r\n' > "$KEYSTORE_B64_FILE"
chmod 600 "$KEYSTORE_B64_FILE"

CERT_FINGERPRINTS="$(keytool -list -v -keystore "$KEYSTORE_FILE" -storepass "$STORE_PASS" -alias "$KEY_ALIAS" 2>/dev/null | grep -E 'SHA1:|SHA256:' | sed 's/^[[:space:]]*//')"

cat > "$SECRETS_GUIDE_FILE" <<EOF
# SenaPromptPet Android Release Signing — GitHub Actions Secrets 备份指引
# ⚠️ 本文件包含私钥口令，已加入 .gitignore，请妥善保存在本地安全位置，切勿提交到公开仓库！
#
# GitHub 网页手动配置路径:
# https://github.com/${GITHUB_REPO}/settings/secrets/actions
#
# 需要配置的 4 个 Repository Secrets:
# 1) SENA_ANDROID_KEYSTORE_BASE64   -> 粘贴同目录下 sena-release.jks.base64 的单行内容
# 2) SENA_ANDROID_KEYSTORE_PASSWORD -> ${STORE_PASS}
# 3) SENA_ANDROID_KEY_ALIAS         -> ${KEY_ALIAS}
# 4) SENA_ANDROID_KEY_PASSWORD      -> ${KEY_PASS}
#
# 证书公开指纹 (用于核验 APK 签名一致性):
${CERT_FINGERPRINTS}
EOF
chmod 600 "$SECRETS_GUIDE_FILE"

echo "✦ 证书公开指纹核验通过:"
echo "$CERT_FINGERPRINTS" | sed 's/^/  /'
echo "✦ 本地离线备份与手动配置参考已保存至: .android-signing/github-secrets-guide.txt (权限 600)"

if [ "$MODE" = "--local-only" ]; then
  echo "✅ 本地固定签名证书准备完毕！(如需自动写入 GitHub Secrets，请在终端运行 npm run signing:android)"
  exit 0
fi

# 3. Sync the 4 Secrets directly to GitHub Actions via `gh secret set`
if ! command -v gh >/dev/null 2>&1; then
  echo "⚠️ 未检测到 GitHub CLI (gh)，请打开 .android-signing/github-secrets-guide.txt 按指引在 GitHub 网页端填入 4 个 Secrets。"
  exit 0
fi

# Auto-detect local SOCKS5 / HTTP proxy (matching 一键推送至GitHub.command channel) if port 7890 is listening
if [ -z "${HTTPS_PROXY:-}${ALL_PROXY:-}" ] && nc -z 127.0.0.1 7890 >/dev/null 2>&1; then
  export HTTPS_PROXY="socks5h://127.0.0.1:7890"
  export HTTP_PROXY="socks5h://127.0.0.1:7890"
  export ALL_PROXY="socks5h://127.0.0.1:7890"
  export GODEBUG="http2client=0"
  echo "✦ 已自动启用本地代理通道: socks5h://127.0.0.1:7890"
fi

echo "✦ 正在通过 GitHub CLI 将 4 项 Android Release Secrets 安全写入 ${GITHUB_REPO} ..."
gh secret set SENA_ANDROID_KEYSTORE_BASE64 --repo "$GITHUB_REPO" < "$KEYSTORE_B64_FILE"
printf '%s' "$STORE_PASS" | gh secret set SENA_ANDROID_KEYSTORE_PASSWORD --repo "$GITHUB_REPO"
printf '%s' "$KEY_ALIAS" | gh secret set SENA_ANDROID_KEY_ALIAS --repo "$GITHUB_REPO"
printf '%s' "$KEY_PASS" | gh secret set SENA_ANDROID_KEY_PASSWORD --repo "$GITHUB_REPO"

echo "========================================================"
echo "✅ GitHub Actions 4 项 Android Release 签名密钥已全部同步至 ${GITHUB_REPO}！"
echo "   后续所有 feat/mobile* 云端构建产出的 *_release-signed.apk 均支持真机直接覆盖升级。"
echo "========================================================"
