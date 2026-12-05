#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

APP_VERSION="${SENA_ANDROID_VERSION_NAME:-2.1.10-mobile.1}"
APP_VERSION_CODE="${SENA_ANDROID_VERSION_CODE:-2011000}"

echo "========================================================"
echo "  ✦ 星奈 (SenaPromptPet) · Android APK 一键构建脚本"
echo "  ✦ 版本: ${APP_VERSION} (versionCode=${APP_VERSION_CODE})"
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

# 2. Detect Fixed Release Signing Status
SIGNING_MODE="debug-fallback"
RELEASE_SUFFIX="release-debugsigned"
if [ -n "${SENA_ANDROID_KEYSTORE_PATH:-}" ] && [ -f "${SENA_ANDROID_KEYSTORE_PATH}" ] && [ -n "${SENA_ANDROID_KEYSTORE_PASSWORD:-}" ] && [ -n "${SENA_ANDROID_KEY_ALIAS:-}" ]; then
  SIGNING_MODE="fixed-release-env"
  RELEASE_SUFFIX="release-signed"
  echo "✦ 签名模式: 已启用环境变量固定 Release 签名 (支持真机直接覆盖升级)"
elif [ -f "$ROOT_DIR/android/keystore.properties" ]; then
  SIGNING_MODE="fixed-release-local"
  RELEASE_SUFFIX="release-signed"
  echo "✦ 签名模式: 已启用本地 android/keystore.properties 固定 Release 签名 (支持真机直接覆盖升级)"
else
  echo "⚠️ 签名模式: 未检测到固定 Release Keystore，本次将回退使用临时 Debug 签名"
  echo "   提示: 运行 npm run signing:android 可一键生成固定签名并同步至 GitHub Secrets"
fi

# 3. Detect Android SDK & NDK
SDK_DIR="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
if [ ! -d "$SDK_DIR" ]; then
  echo "⚠️ 未检测到本地 Android SDK ($SDK_DIR)。"
  echo "   提示：推送 feat/mobile-port 分支到 GitHub 后，GitHub Actions 会自动云端编译并产出固定签名 APK！"
  exit 1
fi
export ANDROID_HOME="$SDK_DIR"
export ANDROID_SDK_ROOT="$SDK_DIR"

NDK_DIR="${ANDROID_NDK_HOME:-}"
if [ -z "$NDK_DIR" ] && [ -d "$SDK_DIR/ndk" ]; then
  NDK_DIR="$(ls -1d "$SDK_DIR/ndk"/* 2>/dev/null | sort -V | tail -n 1 || true)"
fi

# 4. Cross-compile Rust `sena-mobile-core` -> `libsena_mobile_core.so` when NDK is available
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

    CARGO_TARGET_OUT="${CARGO_TARGET_DIR:-$ROOT_DIR/src-mobile-core/target}"
    cargo build --release --manifest-path "$ROOT_DIR/src-mobile-core/Cargo.toml" --target aarch64-linux-android
    cargo build --release --manifest-path "$ROOT_DIR/src-mobile-core/Cargo.toml" --target x86_64-linux-android

    mkdir -p "$ROOT_DIR/android/app/src/main/jniLibs/arm64-v8a"
    mkdir -p "$ROOT_DIR/android/app/src/main/jniLibs/x86_64"
    cp -f "$CARGO_TARGET_OUT/aarch64-linux-android/release/libsena_mobile_core.so" \
      "$ROOT_DIR/android/app/src/main/jniLibs/arm64-v8a/libsena_mobile_core.so"
    cp -f "$CARGO_TARGET_OUT/x86_64-linux-android/release/libsena_mobile_core.so" \
      "$ROOT_DIR/android/app/src/main/jniLibs/x86_64/libsena_mobile_core.so"
    echo "✦ Rust JNI 原生库 (arm64-v8a + x86_64) 编译完成！"
  fi
fi

# 5. Run Gradle unit tests & assemble APKs
echo "✦ 正在调用 Gradle 打包 Android APK..."
gradle -p "$ROOT_DIR/android" testDebugUnitTest assembleDebug assembleRelease

rm -rf "$ROOT_DIR/dist-mobile"
mkdir -p "$ROOT_DIR/dist-mobile"

DEBUG_OUT="$ROOT_DIR/dist-mobile/SenaPromptPet_${APP_VERSION}_debug.apk"
RELEASE_OUT="$ROOT_DIR/dist-mobile/SenaPromptPet_${APP_VERSION}_${RELEASE_SUFFIX}.apk"

cp -f "$ROOT_DIR/android/app/build/outputs/apk/debug/app-debug.apk" "$DEBUG_OUT"
cp -f "$ROOT_DIR/android/app/build/outputs/apk/release/app-release.apk" "$RELEASE_OUT"

# 6. Verify Release APK certificate digest (public fingerprint only) via apksigner if available
APKSIGNER_BIN=""
if [ -d "$SDK_DIR/build-tools" ]; then
  LATEST_BUILD_TOOLS="$(ls -1d "$SDK_DIR/build-tools"/* 2>/dev/null | sort -V | tail -n 1 || true)"
  if [ -n "$LATEST_BUILD_TOOLS" ] && [ -x "$LATEST_BUILD_TOOLS/apksigner" ]; then
    APKSIGNER_BIN="$LATEST_BUILD_TOOLS/apksigner"
  fi
fi

SIGNING_REPORT="$ROOT_DIR/dist-mobile/SIGNING_REPORT.txt"
{
  echo "SenaPromptPet Android APK Signing Report"
  echo "VersionName : ${APP_VERSION}"
  echo "VersionCode : ${APP_VERSION_CODE}"
  echo "SigningMode : ${SIGNING_MODE}"
  echo "ReleaseAPK  : $(basename "$RELEASE_OUT")"
  if [ -n "$APKSIGNER_BIN" ]; then
    echo ""
    echo "--- apksigner verify --v --print-certs ---"
    "$APKSIGNER_BIN" verify -v --print-certs "$RELEASE_OUT" | grep -E "Verified using|Signer #1 certificate" || true
  fi
} > "$SIGNING_REPORT"

cat "$SIGNING_REPORT"
echo "========================================================"
echo "✅ APK 打包成功！产物位于："
ls -lh "$ROOT_DIR/dist-mobile/"*.apk
echo "========================================================"
