#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"
export COPYFILE_DISABLE=1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

echo "========================================================"
echo "  ✦ 星奈 (SenaPromptPet) · GitHub 仓库创建与版本同步工具"
echo "========================================================"

# 1. 自动继承 macOS 系统代理（兼容 FlClash / ClashX 本地代理端口）
if [ -z "${HTTPS_PROXY:-}" ] && command -v scutil >/dev/null 2>&1; then
  HTTP_EN=$(scutil --proxy | awk '/HTTPEnable :/{print $3; exit}')
  HTTP_HOST=$(scutil --proxy | awk '/HTTPProxy :/{print $3; exit}')
  HTTP_PORT=$(scutil --proxy | awk '/HTTPPort :/{print $3; exit}')
  if [ "${HTTP_EN:-0}" = "1" ] && [ -n "${HTTP_HOST:-}" ] && [ -n "${HTTP_PORT:-}" ]; then
    export HTTP_PROXY="http://${HTTP_HOST}:${HTTP_PORT}"
    export HTTPS_PROXY="http://${HTTP_HOST}:${HTTP_PORT}"
    echo "✦ 已自动接入系统代理: ${HTTPS_PROXY}"
  fi
fi

if ! command -v gh >/dev/null 2>&1; then
  echo "❌ 未检测到 GitHub CLI (gh)，请先执行: brew install gh"
  exit 1
fi

# 2. 检查 GitHub 登录凭证；若历史 Token 已过期则自动唤起浏览器一键重新授权
if ! gh auth status -h github.com >/dev/null 2>&1; then
  echo "✦ 检测到本机 GitHub 登录凭证已过期或未授权，即将打开浏览器完成一键登录..."
  gh auth login -h github.com -p https -w
fi
gh auth setup-git -h github.com >/dev/null 2>&1 || true

GH_USER=$(gh api user -q .login)
echo "✦ 当前已验证 GitHub 账号: ${GH_USER}"

# 3. 选择仓库名称与可见性（支持命令行参数或交互式回车默认）
VIS_ARG="${1:-}"
REPO_NAME="${2:-}"

if [ -z "$REPO_NAME" ]; then
  read -r -p "✦ 请输入 GitHub 仓库名称 [默认回车使用 sena-prompt-pet]: " INPUT_NAME || true
  REPO_NAME="${INPUT_NAME:-sena-prompt-pet}"
fi

VIS_FLAG="--private"
if [ "$VIS_ARG" = "public" ] || [ "$VIS_ARG" = "--public" ]; then
  VIS_FLAG="--public"
elif [ -z "$VIS_ARG" ]; then
  read -r -p "✦ 请选择仓库可见性 [1=Private 私有(默认回车), 2=Public 公开]: " INPUT_VIS || true
  if [ "${INPUT_VIS:-1}" = "2" ]; then
    VIS_FLAG="--public"
  fi
fi

# 提升 Git HTTPS 缓冲区以顺畅推送 204 条 @2x WebP 动画资产
git config http.postBuffer 524288000
dot_clean -m . 2>/dev/null || true

FULL_REPO="${GH_USER}/${REPO_NAME}"
REMOTE_URL="https://github.com/${FULL_REPO}.git"

# 4. 创建或关联远端 GitHub 仓库
if gh repo view "$FULL_REPO" >/dev/null 2>&1; then
  echo "✦ 远端仓库 ${FULL_REPO} 已存在，正在绑定 origin..."
else
  echo "✦ 正在 GitHub 创建仓库 ${FULL_REPO} (${VIS_FLAG#--})..."
  gh repo create "$FULL_REPO" "$VIS_FLAG" \
    --description "星奈 · 桌面伴侣与专业角色提示词优化助手 (Tauri v2 + Rust + React)"
fi

if git remote get-url origin >/dev/null 2>&1; then
  git remote set-url origin "$REMOTE_URL"
else
  git remote add origin "$REMOTE_URL"
fi

# 5. 推送主分支、1.0 稳定分支与全部锁定标签 (v1.0 / v1.0.0 / v1.1 / v1.1.0)
echo "✦ 正在推送分支 main 与 release/1.0..."
git push -u origin main
git push origin release/1.0 --force

echo "✦ 正在推送锁定版本标签 (v1.0, v1.0.0, v1.1, v1.1.0)..."
git push origin v1.0 v1.0.0 v1.1 v1.1.0 --force

# 6. 同步创建 GitHub Releases 页面里程碑，方便网页端直观查看与下载回退
if ! gh release view v1.0 -R "$FULL_REPO" >/dev/null 2>&1; then
  gh release create v1.0 -R "$FULL_REPO" --target release/1.0 \
    --title "v1.0 稳定基线版" \
    --notes "锁定 P0 动画包接入前的 1.0 稳定版本：包含四套国潮与星月皮肤、17 首世界名曲真半音阶敲击演奏引擎、10 秒空闲主动魔法优化与防跳顶修复。" || true
fi

if ! gh release view v1.1 -R "$FULL_REPO" >/dev/null 2>&1; then
  gh release create v1.1 -R "$FULL_REPO" --target main \
    --title "v1.1 P0级交互动画包" \
    --notes "新增拖拽拎起悬空与速度惯性弹簧摆角、松手落地软弹、2.5D 光标视线微追随、快速晃鼠眩晕彩蛋，以及右键/Option 分部位（摸头/戳脸颊/点狐尾）差异化动画与音效。" || true
fi

echo ""
echo "✅ 全部推送与版本锁定完成！"
echo "   仓库地址: https://github.com/${FULL_REPO}"
echo "   已锁定标签: v1.0 (稳定版) / v1.1 (当前版)"
