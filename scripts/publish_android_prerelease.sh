#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

: "${REPO:?Missing REPO}"
: "${TAG_NAME:?Missing TAG_NAME}"
: "${VERSION_NAME:?Missing VERSION_NAME}"
: "${VERSION_CODE:?Missing VERSION_CODE}"

PRIMARY_APK="$(ls -1 dist-mobile/*_release-signed.apk 2>/dev/null | head -n 1 || true)"
IS_FIXED_SIGNED="true"
if [ -z "$PRIMARY_APK" ]; then
  PRIMARY_APK="$(ls -1 dist-mobile/*_release-debugsigned.apk | head -n 1)"
  IS_FIXED_SIGNED="false"
fi
DEBUG_APK="$(ls -1 dist-mobile/*_debug.apk | head -n 1)"

# Stable-named copy for the rolling `mobile-latest` Pre-release channel
STABLE_APK_PATH="dist-mobile/SenaPromptPet-Android-latest.apk"
cp -f "$PRIMARY_APK" "$STABLE_APK_PATH"

PRIMARY_NAME="$(basename "$PRIMARY_APK")"
APK_SHA256="$(sha256sum "$PRIMARY_APK" | awk '{print $1}')"
APK_SIZE_HUMAN="$(du -h "$PRIMARY_APK" | awk '{print $1}')"
DIRECT_URL="https://github.com/${REPO}/releases/download/${TAG_NAME}/${PRIMARY_NAME}"
ROLLING_DIRECT_URL="https://github.com/${REPO}/releases/download/mobile-latest/SenaPromptPet-Android-latest.apk"
QR_FILENAME="SenaPromptPet_${VERSION_NAME}_QR.png"
QR_URL="https://github.com/${REPO}/releases/download/${TAG_NAME}/${QR_FILENAME}"
ROLLING_QR_FILENAME="SenaPromptPet_mobile-latest_QR.png"
MANIFEST_PATH="dist-mobile/mobile-latest.json"

PREV_TAG="$(git tag --list 'v*-mobile*' --sort=-creatordate | grep -vxF "$TAG_NAME" | head -n 1 || true)"
if [ -z "$PREV_TAG" ]; then
  PREV_TAG="v2.1.10"
fi
CHANGELOG_LINES="$(git log "${PREV_TAG}..HEAD" --no-merges --pretty=format:'- %s (`%h`)' 2>/dev/null || git log -n 8 --no-merges --pretty=format:'- %s (`%h`)')"

python3 -m pip install --quiet "qrcode[pil]"

export PRIMARY_NAME APK_SHA256 APK_SIZE_HUMAN DIRECT_URL ROLLING_DIRECT_URL
export QR_FILENAME QR_URL ROLLING_QR_FILENAME PREV_TAG CHANGELOG_LINES IS_FIXED_SIGNED MANIFEST_PATH

python3 - <<'PY'
import io
import json
import os
import pathlib
import qrcode

def build_qr_png(target_url: str, out_path: str) -> str:
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=9,
        border=3,
    )
    qr.add_data(target_url)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#1E1B18", back_color="#FFFDF9")
    img.save(out_path)
    buf = io.StringIO()
    qr.print_ascii(out=buf, invert=True)
    return buf.getvalue()

tag_name = os.environ["TAG_NAME"]
ver_name = os.environ["VERSION_NAME"]
ver_code = int(os.environ["VERSION_CODE"])
repo = os.environ["REPO"]
primary_name = os.environ["PRIMARY_NAME"]
apk_sha256 = os.environ["APK_SHA256"]
apk_size = os.environ["APK_SIZE_HUMAN"]
direct_url = os.environ["DIRECT_URL"]
rolling_url = os.environ["ROLLING_DIRECT_URL"]
qr_filename = os.environ["QR_FILENAME"]
qr_url = os.environ["QR_URL"]
rolling_qr_filename = os.environ["ROLLING_QR_FILENAME"]
prev_tag = os.environ["PREV_TAG"]
changelog = os.environ.get("CHANGELOG_LINES", "").strip() or "- 移动端功能更新与稳定性优化"
is_fixed = os.environ["IS_FIXED_SIGNED"] == "true"
manifest_path = os.environ["MANIFEST_PATH"]

ascii_qr = build_qr_png(direct_url, f"dist-mobile/{qr_filename}")
build_qr_png(rolling_url, f"dist-mobile/{rolling_qr_filename}")
pathlib.Path("dist-mobile/QR_ASCII.txt").write_text(ascii_qr, encoding="utf-8")

# Machine-readable manifest for rate-limit-free fallback in Android in-app updater
manifest_payload = {
    "tagName": tag_name,
    "versionName": ver_name,
    "versionCode": ver_code,
    "fixedSigned": is_fixed,
    "apkDownloadUrl": direct_url,
    "rollingApkUrl": rolling_url,
    "releasePageUrl": f"https://github.com/{repo}/releases/tag/{tag_name}",
    "apkSizeHuman": apk_size,
    "apkSha256": apk_sha256,
    "changelog": changelog,
}
pathlib.Path(manifest_path).write_text(
    json.dumps(manifest_payload, ensure_ascii=False, indent=2) + "\n",
    encoding="utf-8",
)

sign_badge = (
    "✅ 固定正式签名（支持手机直接点击覆盖升级，完整保留 API Key、角色与键盘开关）"
    if is_fixed
    else "⚠️ 临时调试签名（运行 `npm run signing:android` 同步密钥后即可启用无损覆盖升级）"
)

notes = f"""## ✦ 星奈 (SenaPromptPet) · Android 移动端预览版 `{tag_name}`

### 📲 手机浏览器扫码或点击直链安装 / 无损覆盖升级

👉 **[点击直接下载 `{primary_name}` ({apk_size})]({direct_url})**

<p align="left">
  <a href="{direct_url}">
    <img src="{qr_url}" width="220" alt="手机浏览器扫码下载 {primary_name}" />
  </a>
</p>

> **扫码直装**：打开手机系统相机或浏览器「扫一扫」对准上方二维码，即可直接拉起下载 `.apk` 安装包；若手机已安装固定签名的旧版，直接点击 **「继续安装 / 更新」** 即可原位覆盖升级，无需卸载。
> **永久最新直链**：[`SenaPromptPet-Android-latest.apk`]({rolling_url})（每次发版自动指向最新移动端预览包）

### 📦 构建与签名信息
- **版本号**: `{ver_name}` (`versionCode={ver_code}`)
- **签名状态**: {sign_badge}
- **安装包 SHA-256**: `{apk_sha256}`
- **支持架构**: `arm64-v8a`（主流 Android 真机） + `x86_64`（模拟器）

### 📝 本次更新摘要（对比 `{prev_tag}`）
{changelog}
"""
pathlib.Path("dist-mobile/RELEASE_NOTES.md").write_text(notes, encoding="utf-8")

rolling_notes = f"""## ✦ 星奈 (SenaPromptPet) · Android 滚动最新预览通道 (`mobile-latest`)

当前最新指向版本：**[`{tag_name}`](https://github.com/{repo}/releases/tag/{tag_name})** (`versionCode={ver_code}`)

👉 **[点击直接下载最新安装包 `SenaPromptPet-Android-latest.apk` ({apk_size})]({rolling_url})**

<p align="left">
  <a href="{rolling_url}">
    <img src="https://github.com/{repo}/releases/download/mobile-latest/{rolling_qr_filename}" width="220" alt="手机扫码下载最新 Android 预览包" />
  </a>
</p>

- **当前版本 SHA-256**: `{apk_sha256}`
- **签名状态**: {sign_badge}

### 📝 本次更新摘要（对比 `{prev_tag}`）
{changelog}
"""
pathlib.Path("dist-mobile/ROLLING_NOTES.md").write_text(rolling_notes, encoding="utf-8")
PY

# 1) Create or update the versioned Pre-release (`v*-mobile*`) — strictly `--prerelease` so desktop `Latest` stays untouched
VERSIONED_ASSETS=(
  "$PRIMARY_APK"
  "$DEBUG_APK"
  "dist-mobile/${QR_FILENAME}"
  "dist-mobile/SIGNING_REPORT.txt"
  "$MANIFEST_PATH"
)

if gh release view "$TAG_NAME" >/dev/null 2>&1; then
  gh release upload "$TAG_NAME" "${VERSIONED_ASSETS[@]}" --clobber
  gh release edit "$TAG_NAME" \
    --title "星奈 Android 移动端预览版 ${TAG_NAME}" \
    --notes-file dist-mobile/RELEASE_NOTES.md \
    --prerelease
else
  gh release create "$TAG_NAME" \
    "${VERSIONED_ASSETS[@]}" \
    --title "星奈 Android 移动端预览版 ${TAG_NAME}" \
    --notes-file dist-mobile/RELEASE_NOTES.md \
    --prerelease
fi

# 2) Maintain rolling `mobile-latest` Pre-release so one bookmarked URL / QR / in-app updater always finds the newest build
git tag -f mobile-latest HEAD
git push origin refs/tags/mobile-latest --force
ROLLING_ASSETS=(
  "$STABLE_APK_PATH"
  "dist-mobile/${ROLLING_QR_FILENAME}"
  "dist-mobile/SIGNING_REPORT.txt"
  "$MANIFEST_PATH"
)

if gh release view mobile-latest >/dev/null 2>&1; then
  gh release upload mobile-latest "${ROLLING_ASSETS[@]}" --clobber
  gh release edit mobile-latest \
    --title "星奈 Android 最新预览直装通道 (mobile-latest)" \
    --notes-file dist-mobile/ROLLING_NOTES.md \
    --prerelease
else
  gh release create mobile-latest \
    "${ROLLING_ASSETS[@]}" \
    --title "星奈 Android 最新预览直装通道 (mobile-latest)" \
    --notes-file dist-mobile/ROLLING_NOTES.md \
    --prerelease
fi

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### 🚀 已自动发布 GitHub Pre-release: [\`${TAG_NAME}\`](https://github.com/${REPO}/releases/tag/${TAG_NAME})"
    echo "- **本版 APK 下载直链**: [${PRIMARY_NAME} (${APK_SIZE_HUMAN})](${DIRECT_URL})"
    echo "- **永久最新直装直链**: [SenaPromptPet-Android-latest.apk](${ROLLING_DIRECT_URL})"
    echo "- **应用内更新清单**: [mobile-latest.json](https://github.com/${REPO}/releases/download/mobile-latest/mobile-latest.json)"
    echo "- **安装包 SHA-256**: \`${APK_SHA256}\`"
    echo ""
    echo "<details open><summary>📱 手机浏览器直接扫码下载（${TAG_NAME}）</summary>"
    echo ""
    echo '```text'
    cat dist-mobile/QR_ASCII.txt
    echo '```'
    echo "</details>"
    echo ""
  } >> "$GITHUB_STEP_SUMMARY"
fi
