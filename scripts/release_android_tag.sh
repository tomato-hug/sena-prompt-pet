#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "========================================================"
echo "  ✦ 星奈 (SenaPromptPet) · Android 预览版打标与直链发布工具"
echo "========================================================"

CURRENT_BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$CURRENT_BRANCH" != feat/mobile* ]]; then
  echo "⚠️ 当前目录分支为 ${CURRENT_BRANCH}，请在移动端 worktree (.mobile-worktree / feat/mobile-port) 下执行！"
  exit 1
fi

if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "❌ 检测到未提交的本地修改，请先 git commit 后再打标发版。"
  exit 1
fi

# Always attach socks5h://127.0.0.1:7890 + HTTP/1.1 when local Clash/FlClash port 7890 is listening
GIT_PROXY_ARGS=(-c "http.version=HTTP/1.1" -c "http.postBuffer=524288000")
if nc -z 127.0.0.1 7890 >/dev/null 2>&1; then
  GIT_PROXY_ARGS=(-c "http.proxy=socks5h://127.0.0.1:7890" -c "http.version=HTTP/1.1" -c "http.postBuffer=524288000")
  echo "✦ 已锁定 Git 推送通道: socks5h://127.0.0.1:7890 (HTTP/1.1)"
fi

# Determine next v*-mobile.N tag automatically if not explicitly provided
TARGET_TAG="${1:-}"
if [ -z "$TARGET_TAG" ]; then
  BASE_DESKTOP_VER="$(node -p "require('./package.json').version" 2>/dev/null || echo "2.1.10")"
  LAST_MOBILE_TAG="$(git tag --list "v${BASE_DESKTOP_VER}-mobile.*" --sort=-version:refname | head -n 1 || true)"
  if [ -z "$LAST_MOBILE_TAG" ]; then
    TARGET_TAG="v${BASE_DESKTOP_VER}-mobile.1"
  else
    # Check if LAST_MOBILE_TAG already exists on remote origin; if never pushed yet, reuse it cleanly!
    REMOTE_HAS_LAST="$(git "${GIT_PROXY_ARGS[@]}" ls-remote --tags origin "refs/tags/${LAST_MOBILE_TAG}" 2>/dev/null || true)"
    if [ -z "$REMOTE_HAS_LAST" ]; then
      TARGET_TAG="$LAST_MOBILE_TAG"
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
fi

if [[ "$TARGET_TAG" != v*-mobile* ]]; then
  echo "❌ 标签名必须包含 '-mobile'（例如 v2.1.10-mobile.1），以避免触发桌面端正式版流水线。"
  exit 1
fi

echo "✦ 正在标记并推送移动端预览版标签: ${TARGET_TAG} (分支: ${CURRENT_BRANCH})"
git tag -f -a "$TARGET_TAG" -m "SenaPromptPet Android Mobile Preview ${TARGET_TAG}"

git "${GIT_PROXY_ARGS[@]}" push -u origin "$CURRENT_BRANCH"
git "${GIT_PROXY_ARGS[@]}" push origin "$TARGET_TAG" --force

REPO_SLUG="tomato-hug/sena-prompt-pet"
echo "========================================================"
echo "✅ 分支 ${CURRENT_BRANCH} 与标签 ${TARGET_TAG} 已成功推送到 GitHub！"
echo "   • Actions 进度: https://github.com/${REPO_SLUG}/actions"
echo "   • 扫码下载页  : https://github.com/${REPO_SLUG}/releases/tag/${TARGET_TAG}"
echo "========================================================"
