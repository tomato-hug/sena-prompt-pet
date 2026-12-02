#!/bin/bash
set -e

cd "$(dirname "$0")"

export RUSTUP_HOME="/Users/fanqiege/.gemini/users/user1/.rustup"
export CARGO_HOME="/Users/fanqiege/.gemini/users/user1/.cargo"
export RUSTUP_TOOLCHAIN="stable-aarch64-apple-darwin"
export CARGO_TARGET_DIR="/Users/fanqiege/.gemini/users/user1/.sena-cargo-target"
export PATH="/opt/homebrew/bin:$RUSTUP_HOME/toolchains/stable-aarch64-apple-darwin/bin:$CARGO_HOME/bin:$PATH"

echo "✦ 正在清理旧的星奈进程..."
pkill -f "sena-prompt-pet" 2>/dev/null || true
pkill -f "SenaPromptPet" 2>/dev/null || true
sleep 0.35
pkill -9 -f "sena-prompt-pet" 2>/dev/null || true
sleep 0.15

# 清理残留旧版备份包，彻底杜绝 macOS LaunchServices 按 Bundle ID 误拉起历史版本
rm -rf "$PWD/.old_sena_app_backup" "$HOME/Applications"/.old_sena_*.app 2>/dev/null || true
if [ -d "$PWD/SenaPromptPet.app" ] && [ ! -f "$PWD/SenaPromptPet.app/Contents/Info.plist" ]; then
  rm -rf "$PWD/SenaPromptPet.app" 2>/dev/null || true
fi

SRC_BUNDLE="$PWD/星奈桌面版.app"
if [ ! -f "$SRC_BUNDLE/Contents/Info.plist" ]; then
  SRC_BUNDLE="/Users/fanqiege/.gemini/users/user1/Applications/SenaPromptPet.app"
fi

APFS_APPS_BUNDLE="$HOME/Applications/SenaPromptPet.app"
APFS_RUNTIME_DIR="$HOME/.sena-app-runtime"
APFS_RUNTIME_BUNDLE="$APFS_RUNTIME_DIR/SenaPromptPet.app"
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

sign_bundle() {
  local target="$1"
  dot_clean -m "$target" 2>/dev/null || true
  if [ -x "$PWD/scripts/macos_sign_and_repair_tcc.sh" ]; then
    "$PWD/scripts/macos_sign_and_repair_tcc.sh" "$target" "com.sena.promptpet" || true
  else
    xattr -cr "$target" 2>/dev/null || true
    codesign --force --deep --sign - "$target"
  fi
}

sync_bundle_safely() {
  local dest="$1"
  local parent
  parent="$(dirname "$dest")"
  mkdir -p "$parent"

  if [ -d "$dest/星奈桌面版.app" ]; then
    rm -rf "$dest/星奈桌面版.app" 2>/dev/null || true
  fi

  local src_sha
  src_sha="$(shasum -a 256 "$SRC_BUNDLE/Contents/MacOS/sena-prompt-pet" | awk '{print $1}')"

  # 若目标包已存在且记录的源二进制哈希或当前二进制哈希与最新包完全一致，则直接复用（保留已有辅助功能授权）
  if [ -f "$dest/Contents/MacOS/sena-prompt-pet" ]; then
    local cur_sha stamp_sha
    cur_sha="$(shasum -a 256 "$dest/Contents/MacOS/sena-prompt-pet" | awk '{print $1}')"
    stamp_sha="$(cat "$dest/Contents/.sena_source_sha256" 2>/dev/null || true)"
    if [ "$cur_sha" = "$src_sha" ] || [ "$stamp_sha" = "$src_sha" ]; then
      return 0
    fi
  fi

  local stage="$parent/.sena_stage_$$.app"
  rm -rf "$stage" 2>/dev/null || true
  cp -R "$SRC_BUNDLE" "$stage" || return 1
  printf "%s" "$src_sha" > "$stage/Contents/.sena_source_sha256"
  sign_bundle "$stage"

  # macOS Sonoma+ 禁止直接 rm .app 内部文件，先尝试移入 /tmp 归档目录（不带 .app 后缀以防 LaunchServices 索引）
  rm -rf "$dest" 2>/dev/null || mv "$dest" "/tmp/sena_archived_$(date +%s)_$$_dir" 2>/dev/null || true
  if [ -e "$dest" ]; then
    rm -rf "$stage" 2>/dev/null || true
    return 1
  fi
  mv "$stage" "$dest" || return 1
  [ -f "$dest/Contents/MacOS/sena-prompt-pet" ]
}

if [ "$1" != "--dev" ] && [ -f "$SRC_BUNDLE/Contents/MacOS/sena-prompt-pet" ]; then
  LAUNCH_BUNDLE=""
  if sync_bundle_safely "$APFS_APPS_BUNDLE"; then
    LAUNCH_BUNDLE="$APFS_APPS_BUNDLE"
  else
    echo "✦ ~/Applications 受 macOS 应用管理保护，自动同步至本机 APFS 独立运行目录..."
    if [ -x "$LSREGISTER" ] && [ -d "$APFS_APPS_BUNDLE" ]; then
      "$LSREGISTER" -u "$APFS_APPS_BUNDLE" 2>/dev/null || true
    fi
    if sync_bundle_safely "$APFS_RUNTIME_BUNDLE"; then
      LAUNCH_BUNDLE="$APFS_RUNTIME_BUNDLE"
    else
      LAUNCH_BUNDLE="$SRC_BUNDLE"
    fi
  fi

  if [ -x "$LSREGISTER" ]; then
    "$LSREGISTER" -f "$LAUNCH_BUNDLE" 2>/dev/null || true
  fi

  BIN_HASH=$(shasum -a 256 "$LAUNCH_BUNDLE/Contents/MacOS/sena-prompt-pet" | cut -c1-12)
  echo "✦ 已校验最新版本二进制 [SHA256: $BIN_HASH] -> $LAUNCH_BUNDLE"
  echo "✦ 正在秒速启动星奈 macOS 独立桌面版 (Option + Space 随时唤出提示词面板)..."

  if open -n "$LAUNCH_BUNDLE"; then
    echo "✦ 启动成功！49 键真半音阶钢琴连奏引擎（兼容 8~12 键/秒快打与 2 秒停手重置）已激活，可安全关闭此终端窗口。"
    exit 0
  fi
fi

echo "✦ 正在进入开发热重载模式 (tauri dev)..."
if lsof -ti:1420 >/dev/null 2>&1; then
  lsof -ti:1420 | xargs kill -9 2>/dev/null || true
  sleep 0.4
fi

dot_clean -m "/Volumes/ESD-USB/提示詞優化助手" 2>/dev/null || true
npm run tauri dev
