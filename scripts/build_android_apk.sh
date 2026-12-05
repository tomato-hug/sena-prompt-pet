#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "========================================================"
echo "  ✦ 星奈 (SenaPromptPet) · Android APK 一键构建脚本"
echo "========================================================"

# 1. Stage lightweight 4-skin peeking_loop.webp sprites (< 700 KB total) into Android assets
ASSETS_SPRITES_DIR="$ROOT_DIR/android/app/src/main/assets/www/sprites"
rm -rf "$ASSETS_SPRITES_DIR"
for skin in classic qingci jinli shanhai; do
  if [ -f "$ROOT_DIR/public/sprites/$skin/peeking_loop.webp" ]; then
    mkdir -p "$ASSETS_SPRITES_DIR/$skin"
    cp -f "$ROOT_DIR/public/sprites/$skin/peeking_loop.webp" "$ASSETS_SPRITES_DIR/$skin/peeking_loop.webp"
  fi
done
echo "✦ 已同步四套皮肤扒沿精灵图集至 Android assets"

# 2. Detect Android SDK & NDK
SDK_DIR="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
if [ ! -d "$SDK_DIR" ]; then
  echo "⚠️ 未检测到本地 Android SDK ($SDK_DIR)。"
  echo "   提示：推送 feat/mobile-port 分支到 GitHub 后，GitHub Actions 会自动云端编译并产出可下载 APK！"
  exit 1
fi
export ANDROID_HOME="$SDK_DIR"
export ANDROID_SDK_ROOT="$SDK_DIR"

NDK_DIR="${ANDROID_NDK_HOME:-}"
if [ -z "$NDK_DIR" ] && [ -d "$SDK_DIR/ndk" ]; then
  NDK_DIR="$(ls -1d "$SDK_DIR/ndk"/* 2>/dev/null | sort -V | tail -n 1 || true)"
fi

# 3. Cross-compile Rust `sena-mobile-core` -> `libsena_mobile_core.so` when NDK is available
if [ -n "$NDK_DIR" ] && [ -d "$NDK_DIR" ]; then
  echo "✦ 检测到 Android NDK: $NDK_DIR，正在编译 Rust JNI 核心库..."
  HOST_TAG=""
  for candidate in darwin-x86_64 darwin-arm64 linux-x86_64; do
    if [ -d "$NDK_DIR/toolchains/llvm/prebuilt/$candidate/bin" ]; then
      HOST_TAG="$candidate"
      break
    fi
  done

  if [ -n "$HOST_TAG" ]; then
    TOOLCHAIN_BIN="$NDK_DIR/toolchains/llvm/prebuilt/$HOST_TAG/bin"
    rustup target add aarch64-linux-android x86_64-linux-android

    export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$TOOLCHAIN_BIN/aarch64-linux-android26-clang"
    export CC_aarch64_linux_android="$TOOLCHAIN_BIN/aarch64-linux-android26-clang"
    export AR_aarch64_linux_android="$TOOLCHAIN_BIN/llvm-ar"

    export CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER="$TOOLCHAIN_BIN/x86_64-linux-android26-clang"
    export CC_x86_64_linux_android="$TOOLCHAIN_BIN/x86_64-linux-android26-clang"
    export AR_x86_64_linux_android="$TOOLCHAIN_BIN/llvm-ar"

    cargo build --release --manifest-path "$ROOT_DIR/src-mobile-core/Cargo.toml" --target aarch64-linux-android
    cargo build --release --manifest-path "$ROOT_DIR/src-mobile-core/Cargo.toml" --target x86_64-linux-android

    mkdir -p "$ROOT_DIR/android/app/src/main/jniLibs/arm64-v8a"
    mkdir -p "$ROOT_DIR/android/app/src/main/jniLibs/x86_64"
    cp -f "$ROOT_DIR/src-mobile-core/target/aarch64-linux-android/release/libsena_mobile_core.so" \
      "$ROOT_DIR/android/app/src/main/jniLibs/arm64-v8a/libsena_mobile_core.so"
    cp -f "$ROOT_DIR/src-mobile-core/target/x86_64-linux-android/release/libsena_mobile_core.so" \
      "$ROOT_DIR/android/app/src/main/jniLibs/x86_64/libsena_mobile_core.so"
    echo "✦ Rust JNI 原生库 (arm64-v8a + x86_64) 编译完成！"
  fi
fi

# 4. Run Gradle unit tests & assemble APKs
echo "✦ 正在调用 Gradle 打包 Android APK..."
gradle -p "$ROOT_DIR/android" testDebugUnitTest assembleDebug assembleRelease

mkdir -p "$ROOT_DIR/dist-mobile"
cp -f "$ROOT_DIR/android/app/build/outputs/apk/debug/app-debug.apk" \
  "$ROOT_DIR/dist-mobile/SenaPromptPet_2.1.10-mobile.1_debug.apk"
cp -f "$ROOT_DIR/android/app/build/outputs/apk/release/app-release.apk" \
  "$ROOT_DIR/dist-mobile/SenaPromptPet_2.1.10-mobile.1_release.apk"

echo "========================================================"
echo "✅ APK 打包成功！产物位于："
ls -lh "$ROOT_DIR/dist-mobile/"*.apk
echo "========================================================"
