#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "$SCRIPT_DIR"

export COPYFILE_DISABLE=1
export GODEBUG="http2client=0"
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

echo "========================================================"
echo "  ✦ 星奈 (SenaPromptPet) · 官方免费中转网关 Cloudflare 一键部署工具"
echo "  ✦ 零文本日志 · 100次/月免注册配额 · 5000元预算熔断 · 主备自动切换"
echo "========================================================"

if ! command -v node >/dev/null 2>&1; then
  echo "❌ 未检测到 Node.js，请先安装 Node.js 20+ (例如: brew install node)"
  exit 1
fi

# 1. 自动识别 macOS 系统代理（兼容 FlClash / Clash / Surge HTTP 代理端口，确保 Wrangler OAuth 与 API 顺畅）
if [ -z "${HTTPS_PROXY:-}" ] && command -v scutil >/dev/null 2>&1; then
  http_en=$(scutil --proxy | awk '/HTTPEnable :/{print $3; exit}')
  http_host=$(scutil --proxy | awk '/HTTPProxy :/{print $3; exit}')
  http_port=$(scutil --proxy | awk '/HTTPPort :/{print $3; exit}')
  if [ "${http_en:-0}" = "1" ] && [ -n "${http_host:-}" ] && [ -n "${http_port:-}" ]; then
    export HTTPS_PROXY="http://${http_host}:${http_port}"
    export HTTP_PROXY="http://${http_host}:${http_port}"
    echo "✦ 已自动挂载系统网络代理通道 (${http_host}:${http_port})"
  fi
fi

# 2. 在本地高速临时目录准备 Wrangler CLI（彻底规避 exFAT 外置盘软链接权限限制）
WRANGLER_DIR="/tmp/sena-wrangler-cli"
WRANGLER_BIN="${WRANGLER_DIR}/node_modules/wrangler/bin/wrangler.js"
if [ ! -f "$WRANGLER_BIN" ]; then
  echo "⏳ 正在准备 Cloudflare Wrangler 部署引擎 (首次约需 15~30 秒)..."
  mkdir -p "$WRANGLER_DIR"
  npm install --prefix "$WRANGLER_DIR" --no-audit --no-fund --loglevel=error wrangler@3
fi

wrangler_cmd() {
  node "$WRANGLER_BIN" "$@"
}

# 3. 检查 Cloudflare 登录授权
echo "✦ 正在校验 Cloudflare 账号授权状态..."
if ! wrangler_cmd whoami >/dev/null 2>&1; then
  echo "✦ 即将打开浏览器登录 Cloudflare 进行 OAuth 授权..."
  wrangler_cmd login
fi
wrangler_cmd whoami | grep -E "Account Name|Account ID|logged in" || true

# 4. 自动检测或创建 KV 命名空间 SENA_QUOTA_KV 并回写 wrangler.toml
HAS_ACTIVE_KV=$(node -e '
const fs = require("node:fs");
const toml = fs.readFileSync("wrangler.toml", "utf8");
const active = /^\s*\[\[kv_namespaces\]\][\s\S]*?binding\s*=\s*"SENA_QUOTA_KV"[\s\S]*?id\s*=\s*"([0-9a-f]{32})"/m.test(toml);
process.stdout.write(active ? "1" : "0");
')

if [ "$HAS_ACTIVE_KV" = "1" ]; then
  echo "✦ 检测到 wrangler.toml 已绑定有效的 SENA_QUOTA_KV 命名空间。"
else
  echo "✦ 正在检查或创建 Cloudflare KV 命名空间 (SENA_QUOTA_KV)..."
  KV_LIST_JSON=$(wrangler_cmd kv namespace list 2>/dev/null || echo "[]")
  KV_ID=$(node -e '
    try {
      const list = JSON.parse(process.argv[1]);
      const found = Array.isArray(list)
        ? list.find((item) => typeof item.title === "string" && item.title.includes("SENA_QUOTA_KV"))
        : null;
      process.stdout.write(found && found.id ? found.id : "");
    } catch {
      process.stdout.write("");
    }
  ' "$KV_LIST_JSON")

  if [ -z "$KV_ID" ]; then
    CREATE_OUT=$(wrangler_cmd kv namespace create SENA_QUOTA_KV 2>&1)
    echo "$CREATE_OUT"
    KV_ID=$(node -e '
      const m = process.argv[1].match(/id\s*=\s*"([0-9a-f]{32})"/i);
      process.stdout.write(m ? m[1] : "");
    ' "$CREATE_OUT")
  fi

  if [ -z "$KV_ID" ]; then
    echo "❌ 未能自动解析 SENA_QUOTA_KV 的 Namespace ID，请手动检查 Cloudflare KV 权限。"
    exit 1
  fi

  node -e '
    const fs = require("node:fs");
    const kvId = process.argv[1];
    let toml = fs.readFileSync("wrangler.toml", "utf8");
    const block = `\n[[kv_namespaces]]\nbinding = "SENA_QUOTA_KV"\nid = "${kvId}"\n`;
    if (toml.includes("# [[kv_namespaces]]")) {
      toml = toml.replace(/#\s*\[\[kv_namespaces\]\]\n#\s*binding\s*=\s*"SENA_QUOTA_KV"\n#\s*id\s*=\s*"[^"]*"/, block.trim());
    } else {
      toml = toml.trimEnd() + "\n" + block;
    }
    fs.writeFileSync("wrangler.toml", toml);
  ' "$KV_ID"
  echo "✅ 已绑定 KV 命名空间 SENA_QUOTA_KV (${KV_ID}) 并写入 wrangler.toml"
fi

# 5. 检查并加密注入 Secrets（全程内存管道传输，绝不落盘）
EXISTING_SECRETS=$(wrangler_cmd secret list --config wrangler.toml 2>/dev/null || echo "[]")
has_secret() {
  node -e '
    try {
      const arr = JSON.parse(process.argv[1]);
      const ok = Array.isArray(arr) && arr.some((x) => x && x.name === process.argv[2]);
      process.stdout.write(ok ? "1" : "0");
    } catch {
      process.stdout.write("0");
    }
  ' "$EXISTING_SECRETS" "$1"
}

if [ -n "${DEEPSEEK_API_KEY:-}" ]; then
  printf '%s' "$DEEPSEEK_API_KEY" | wrangler_cmd secret put DEEPSEEK_API_KEY --config wrangler.toml
elif [ "$(has_secret DEEPSEEK_API_KEY)" = "1" ]; then
  echo "✦ 云端已存在加密密钥 DEEPSEEK_API_KEY。"
  if [ -t 0 ]; then
    read -r -p "  是否需要更新 DEEPSEEK_API_KEY？[y/N，默认回车保持不变]: " UPD_DS || true
    if [[ "${UPD_DS:-N}" =~ ^[Yy]$ ]]; then
      read -r -s -p "  请粘贴新的主通道 DEEPSEEK_API_KEY (输入不回显): " INPUT_DS
      echo ""
      if [ -n "$INPUT_DS" ]; then
        printf '%s' "$INPUT_DS" | wrangler_cmd secret put DEEPSEEK_API_KEY --config wrangler.toml
      fi
    fi
  fi
elif [ -t 0 ]; then
  read -r -s -p "✦ 请粘贴主通道 DEEPSEEK_API_KEY (必填，输入不回显，加密直传 Cloudflare): " INPUT_DS
  echo ""
  if [ -z "$INPUT_DS" ]; then
    echo "❌ 主通道 DEEPSEEK_API_KEY 不能为空！"
    exit 1
  fi
  printf '%s' "$INPUT_DS" | wrangler_cmd secret put DEEPSEEK_API_KEY --config wrangler.toml
else
  echo "❌ 首次非交互部署请通过环境变量传入 DEEPSEEK_API_KEY"
  exit 1
fi

if [ -n "${BAILIAN_API_KEY:-}" ]; then
  printf '%s' "$BAILIAN_API_KEY" | wrangler_cmd secret put BAILIAN_API_KEY --config wrangler.toml
elif [ "$(has_secret BAILIAN_API_KEY)" = "1" ]; then
  echo "✦ 云端已存在备通道加密密钥 BAILIAN_API_KEY (百炼 Qwen3.8-Flash)。"
elif [ -t 0 ]; then
  read -r -s -p "✦ 请粘贴备通道阿里云百炼 BAILIAN_API_KEY [可选，直接回车可跳过]: " INPUT_BL || true
  echo ""
  if [ -n "${INPUT_BL:-}" ]; then
    printf '%s' "$INPUT_BL" | wrangler_cmd secret put BAILIAN_API_KEY --config wrangler.toml
  fi
fi

if [ -n "${SENA_DEVICE_PEPPER:-}" ]; then
  printf '%s' "$SENA_DEVICE_PEPPER" | wrangler_cmd secret put SENA_DEVICE_PEPPER --config wrangler.toml
elif [ "$(has_secret SENA_DEVICE_PEPPER)" = "0" ]; then
  AUTO_PEPPER=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')
  printf '%s' "$AUTO_PEPPER" | wrangler_cmd secret put SENA_DEVICE_PEPPER --config wrangler.toml
  echo "✦ 已自动生成并注入 256-bit 匿名设备指纹哈希盐值 (SENA_DEVICE_PEPPER)"
fi

# 6. 正式部署 Worker
echo "🚀 正在发布星奈官方免费中转网关至 Cloudflare 全球边缘节点..."
DEPLOY_OUT=$(wrangler_cmd deploy --config wrangler.toml 2>&1)
echo "$DEPLOY_OUT"

WORKER_URL=$(node -e '
  const m = process.argv[1].match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i);
  process.stdout.write(m ? m[0] : "");
' "$DEPLOY_OUT")

FINAL_BASE_URL=""
if [ -n "$WORKER_URL" ]; then
  FINAL_BASE_URL="${WORKER_URL}/v1"
  echo ""
  echo "========================================================"
  echo "✅ Cloudflare Workers 网关部署成功！"
  echo "   • 默认边缘地址 : ${FINAL_BASE_URL}"
  echo "   • 健康自检地址 : ${WORKER_URL}/healthz"
  echo "   💡 大陆直连建议：可在 Cloudflare 控制台 -> Workers -> sena-official-relay -> Settings -> Domains & Routes"
  echo "      绑定你的自有子域名（如 relay.你的域名），即可让国内用户免代理由边缘节点直连！"
  echo "========================================================"
fi

# 7. 可选一键写入 GitHub Actions 仓库变量 SENA_OFFICIAL_RELAY_URL（后续桌面端打包自动内嵌此地址）
if command -v gh >/dev/null 2>&1 && [ -t 0 ]; then
  echo ""
  read -r -p "✦ 如已绑定自定义域名可在此输入完整 /v1 地址，或直接回车采用 [${FINAL_BASE_URL:-跳过写入 GitHub 变量}]: " CUSTOM_RELAY_URL || true
  TARGET_RELAY_URL="${CUSTOM_RELAY_URL:-$FINAL_BASE_URL}"
  if [ -n "$TARGET_RELAY_URL" ]; then
    read -r -p "✦ 是否将该网关地址写入 GitHub 仓库变量 SENA_OFFICIAL_RELAY_URL 以便新构建自动内嵌？[Y/n]: " SYNC_GH || true
    if [[ ! "${SYNC_GH:-Y}" =~ ^[Nn]$ ]]; then
      (cd "$REPO_ROOT" && gh variable set SENA_OFFICIAL_RELAY_URL --body "$TARGET_RELAY_URL") && \
        echo "✅ 已将 SENA_OFFICIAL_RELAY_URL = ${TARGET_RELAY_URL} 同步至 GitHub 仓库变量！" || \
        echo "⚠️ GitHub 变量自动写入未完成，可稍后手动执行: gh variable set SENA_OFFICIAL_RELAY_URL --body \"${TARGET_RELAY_URL}\""
    fi
  fi
fi

echo ""
echo "👉 现在即可打开星奈 v2.3.0-beta.1 -> 设置 -> 模型接口 -> 官方免费 (100次/月)，"
echo "   在「中转网关地址」填入上方 /v1 地址立即开始真机联调！"
