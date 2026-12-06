#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "========================================================"
echo "  ✦ 星奈 (SenaPromptPet) · Android 预览版打标与直链发布工具"
echo "========================================================"

CURRENT_BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$CURRENT_BRANCH" != feat/mobile* ]]; then
  echo "⚠️ 当前分支为 ${CURRENT_BRANCH}，建议在 feat/mobile-port 分支上执行移动端发版！"
  exit 1
fi

if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "❌ 检测到未提交的本地修改，请先 git commit 后再打标发版。"
  exit 1
fi

# Determine next v*-mobile.N tag automatically if not explicitly provided
TARGET_TAG="${1:-}"
if [ -z "$TARGET_TAG" ]; then
  BASE_DESKTOP_VER="$(node -p "require('./package.json').version" 2>/dev/null || echo "2.1.10")"
  LAST_MOBILE_TAG="$(git tag --list "v${BASE_DESKTOP_VER}-mobile.*" --sort=-version:refname | head -n 1 || true)"
  if [ -z "$LAST_MOBILE_TAG" ]; then
    TARGET_TAG="v${BASE_DESKTOP_VER}-mobile.1"
  else
    LAST_NUM="${LAST_MOBILE_TAG##*.}"
    if [[ "$LAST_NUM" =~ ^[0-9]+$ ]]; then
      NEXT_NUM=$((LAST_NUM + 1))
    else
      NEXT_NUM=1
    fi
    TARGET_TAG="v${BASE_DESKTOP_VER}-mobile.${NEXT_NUM}"
  fi
fi

if [[ "$TARGET_TAG" != v*-mobile* ]]; then
  echo "❌ 标签名必须包含 '-mobile'（例如 v2.1.10-mobile.1），以避免触发桌面端正式版流水线。"
  exit 1
fi

echo "✦ 即将创建并推送移动端预览版标签: ${TARGET_TAG} (分支: ${CURRENT_BRANCH})"
git tag -f -a "$TARGET_TAG" -m "SenaPromptPet Android Mobile Preview ${TARGET_TAG}"

GIT_PROXY_ARGS=()
if [ -z "${HTTPS_PROXY:-}${ALL_PROXY:-}" ] && nc -z 127.0.0.1 7890 >/dev/null 2>&1; then
  GIT_PROXY_ARGS=(-c "http.proxy=socks5h://127.0.0.1:7890" -c "http.version=HTTP/1.1")
  echo "✦ 已自动挂载本地代理通道: socks5h://127.0.0.1:7890"
fi

git "${GIT_PROXY_ARGS[@]}" push -u origin "$CURRENT_BRANCH"
git "${GIT_PROXY_ARGS[@]}" push origin "$TARGET_TAG" --force

REPO_SLUG="tomato-hug/sena-prompt-pet"
echo "========================================================"
echo "✅ 标签 ${TARGET_TAG} 已推送！GitHub Actions 正在编译签名 APK 并生成扫码 Pre-release："
echo "   • Actions 进度: https://github.com/${REPO_SLUG}/actions/workflows/build-android-apk.yml"
echo "   • 扫码下载页  : https://github.com/${REPO_SLUG}/releases/tag/${TARGET_TAG}"
echo "========================================================"
