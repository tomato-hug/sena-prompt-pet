#!/usr/bin/env bash
set -euo pipefail
export COPYFILE_DISABLE=1

if [ $# -lt 1 ]; then
  echo "用法: bash scripts/release_version.sh <版本号，如 1.2 或 1.2.0> [版本说明]"
  exit 1
fi

RAW_VER="${1#v}"
SHORT_TAG="v$(echo "$RAW_VER" | cut -d. -f1,2)"
if [[ "$RAW_VER" =~ ^[0-9]+\.[0-9]+$ ]]; then
  SEMVER="${RAW_VER}.0"
else
  SEMVER="$RAW_VER"
fi
FULL_TAG="v${SEMVER}"
MSG="${2:-版本迭代 ${FULL_TAG}}"

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

node -e '
const fs = require("fs");
const ver = process.argv[1];
for (const file of ["package.json", "src-tauri/tauri.conf.json"]) {
  const obj = JSON.parse(fs.readFileSync(file, "utf8"));
  obj.version = ver;
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + "\n");
}
if (fs.existsSync("package-lock.json")) {
  const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
  lock.version = ver;
  if (lock.packages && lock.packages[""]) lock.packages[""].version = ver;
  fs.writeFileSync("package-lock.json", JSON.stringify(lock, null, 2) + "\n");
}
let cargo = fs.readFileSync("src-tauri/Cargo.toml", "utf8");
cargo = cargo.replace(/^version\s*=\s*"[^"]+"/m, `version = "${ver}"`);
fs.writeFileSync("src-tauri/Cargo.toml", cargo);
' "$SEMVER"

find public src src-tauri tests scripts -name '._*' -delete 2>/dev/null || true
npm run test:companion
npm run build

git add package.json package-lock.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock
if ! git diff --cached --quiet; then
  git commit -m "release(${SHORT_TAG}): ${MSG}"
fi
git tag -f -a "$SHORT_TAG" -m "$MSG"
if [ "$FULL_TAG" != "$SHORT_TAG" ]; then
  git tag -f -a "$FULL_TAG" -m "$MSG"
fi

echo "✦ 已锁定本地版本标签: ${SHORT_TAG} (${FULL_TAG})"
if git remote get-url origin >/dev/null 2>&1; then
  git push origin main --follow-tags
  git push origin "$SHORT_TAG" "$FULL_TAG" --force
  echo "✦ 已同步推送至 GitHub 远端仓库"
fi
