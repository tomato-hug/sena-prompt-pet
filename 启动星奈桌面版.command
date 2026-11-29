#!/bin/bash
set -e

cd "$(dirname "$0")"

# 显式注入 Rust 工具链目录与直连编译器路径，彻底消除 ~/.rustup: File exists (os error 17)
export RUSTUP_HOME="/Users/fanqiege/.gemini/users/user1/.rustup"
export CARGO_HOME="/Users/fanqiege/.gemini/users/user1/.cargo"
export RUSTUP_TOOLCHAIN="stable-aarch64-apple-darwin"
export CARGO_TARGET_DIR="/Users/fanqiege/.gemini/users/user1/.sena-cargo-target"
export PATH="/opt/homebrew/bin:$RUSTUP_HOME/toolchains/stable-aarch64-apple-darwin/bin:$CARGO_HOME/bin:$PATH"

APP_BUNDLE="/Users/fanqiege/.gemini/users/user1/Applications/SenaPromptPet.app"

echo "✦ 正在清理旧的星奈进程..."
pkill -f "sena-prompt-pet" 2>/dev/null || true
pkill -f "SenaPromptPet" 2>/dev/null || true
sleep 0.3

# 默认秒速启动已编译签名的独立 Release 桌面版（内置完整静态资源，无需等待编译且不占 1420 端口）
if [ "$1" != "--dev" ]; then
  if [ -d "$APP_BUNDLE" ]; then
    echo "✦ 正在秒速启动星奈 macOS 独立桌面版 (Option + Space 随时唤出提示词面板)..."
    if open "$APP_BUNDLE" 2>/dev/null; then
      echo "✦ 启动成功！星奈已出现在屏幕右下角与顶部菜单栏，可安全关闭此终端窗口。"
      exit 0
    fi
  fi
  if [ -x "./bin/sena-prompt-pet" ]; then
    echo "✦ 正在启动星奈原生桌面进程..."
    nohup ./bin/sena-prompt-pet >/tmp/sena-pet.log 2>&1 &
    sleep 0.5
    echo "✦ 启动成功！星奈已出现在屏幕右下角与顶部菜单栏，可安全关闭此终端窗口。"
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
