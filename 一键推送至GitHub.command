#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"
export COPYFILE_DISABLE=1
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

# 关键修复：关闭 Go HTTP/2 客户端协商（彻底根治 gh 在 Clash/FlClash 代理下报 Post "...": EOF 的握手中断缺陷）
export GODEBUG="http2client=0"

echo "========================================================"
echo "  ✦ 星奈 (SenaPromptPet) · GitHub 仓库创建与版本同步工具"
echo "========================================================"

# 1. 双域名（github.com 登录主站 + api.github.com 接口）连通性校验函数
probe_github() {
  local proxy_arg="${1:-}"
  if [ -n "$proxy_arg" ]; then
    curl --http1.1 -x "$proxy_arg" -sS -o /dev/null --connect-timeout 4 --max-time 8 "https://github.com/robots.txt" 2>/dev/null && \
    curl --http1.1 -x "$proxy_arg" -sS -o /dev/null --connect-timeout 4 --max-time 8 "https://api.github.com/zen" 2>/dev/null
  else
    curl --http1.1 -sS -o /dev/null --connect-timeout 3 --max-time 6 "https://github.com/robots.txt" 2>/dev/null && \
    curl --http1.1 -sS -o /dev/null --connect-timeout 3 --max-time 6 "https://api.github.com/zen" 2>/dev/null
  fi
}

# 智能选择最佳 GitHub 通道（优先测试系统代理混合端口 SOCKS5 远程解析，再测直连/TUN，最后回退 HTTP 代理）
choose_proxy_channel() {
  if command -v scutil >/dev/null 2>&1; then
    local socks_en socks_host socks_port http_en http_host http_port
    socks_en=$(scutil --proxy | awk '/SOCKSEnable :/{print $3; exit}')
    socks_host=$(scutil --proxy | awk '/SOCKSProxy :/{print $3; exit}')
    socks_port=$(scutil --proxy | awk '/SOCKSPort :/{print $3; exit}')
    http_en=$(scutil --proxy | awk '/HTTPEnable :/{print $3; exit}')
    http_host=$(scutil --proxy | awk '/HTTPProxy :/{print $3; exit}')
    http_port=$(scutil --proxy | awk '/HTTPPort :/{print $3; exit}')

    if [ "${socks_en:-0}" = "1" ] && [ -n "${socks_host:-}" ] && [ -n "${socks_port:-}" ]; then
      local sp="socks5://${socks_host}:${socks_port}"
      if probe_github "socks5h://${socks_host}:${socks_port}"; then
        export ALL_PROXY="$sp"
        export HTTPS_PROXY="$sp"
        export HTTP_PROXY="$sp"
        git config http.proxy "socks5h://${socks_host}:${socks_port}"
        echo "✦ 已锁定网络通道: SOCKS5 远程解析 (${sp} + GODEBUG=http2client=0)"
        return 0
      fi
    fi

    if [ "${http_en:-0}" = "1" ] && [ -n "${http_host:-}" ] && [ -n "${http_port:-}" ]; then
      # FlClash 默认混合端口同时支持 SOCKS5 与 HTTP，优先走 socks5 避免 Fake-IP TLS EOF
      local mp_socks="socks5://${http_host}:${http_port}"
      local mp_http="http://${http_host}:${http_port}"
      if probe_github "socks5h://${http_host}:${http_port}"; then
        export ALL_PROXY="$mp_socks"
        export HTTPS_PROXY="$mp_socks"
        export HTTP_PROXY="$mp_socks"
        git config http.proxy "socks5h://${http_host}:${http_port}"
        echo "✦ 已锁定网络通道: FlClash 混合端口 SOCKS5 (${mp_socks} + GODEBUG=http2client=0)"
        return 0
      elif probe_github "$mp_http"; then
        export HTTPS_PROXY="$mp_http"
        export HTTP_PROXY="$mp_http"
        git config http.proxy "$mp_http"
        echo "✦ 已锁定网络通道: HTTP 代理 (${mp_http} + GODEBUG=http2client=0)"
        return 0
      fi
    fi
  fi

  if probe_github ""; then
    unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy
    echo "✦ 已锁定网络通道: 系统直连 / TUN 模式 (HTTP/1.1)"
    return 0
  fi

  return 1
}

git config --unset http.proxy 2>/dev/null || true
if ! choose_proxy_channel; then
  echo ""
  echo "❌ 当前网络或代理节点无法同时连通 github.com 与 api.github.com（握手中断 EOF）。"
  echo "👉 请先检查："
  echo "   1) FlClash 是否已开启，且当前选中的节点能在浏览器正常打开 https://github.com ；"
  echo "   2) 若开启了 LuLu 防火墙，请放行 curl / gh / git 的出站连接；"
  echo "   确认正常后再次双击本脚本即可！"
  exit 1
fi

if ! command -v gh >/dev/null 2>&1; then
  echo "❌ 未检测到 GitHub CLI (gh)，请先执行: brew install gh"
  exit 1
fi

# 2. 检查 GitHub 登录状态；若过期则通过修复后的 HTTP/1.1 + SOCKS5 通道完成浏览器登录
if ! gh auth status -h github.com >/dev/null 2>&1; then
  echo "✦ 正在打开浏览器进行 GitHub 授权登录..."
  if ! gh auth login -h github.com -p https -w; then
    echo ""
    echo "⚠️ 浏览器设备码登录被网络中断，可粘贴 GitHub Personal Access Token (需勾 repo 权限) 直接登录："
    read -r -s -p "✦ 请粘贴 Token 并回车: " GH_PAT
    echo ""
    printf '%s\n' "$GH_PAT" | gh auth login -h github.com -p https --with-token
  fi
fi
gh auth setup-git -h github.com >/dev/null 2>&1 || true

GH_USER=$(gh api user -q .login)
echo "✦ 当前已验证 GitHub 账号: ${GH_USER}"

# 3. 仓库名称与可见性（回车直接采用默认私有仓库 sena-prompt-pet）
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

git config http.version HTTP/1.1
git config http.postBuffer 524288000
dot_clean -m . 2>/dev/null || true

FULL_REPO="${GH_USER}/${REPO_NAME}"
REMOTE_URL="https://github.com/${FULL_REPO}.git"

if gh repo view "$FULL_REPO" >/dev/null 2>&1; then
  echo "✦ 远端仓库 ${FULL_REPO} 已存在，正在关联 origin..."
else
  echo "✦ 正在创建 GitHub 仓库 ${FULL_REPO} (${VIS_FLAG#--})..."
  gh repo create "$FULL_REPO" "$VIS_FLAG" \
    --description "星奈 · 桌面伴侣与专业角色提示词优化助手 (Tauri v2 + Rust + React)"
fi

if git remote get-url origin >/dev/null 2>&1; then
  git remote set-url origin "$REMOTE_URL"
else
  git remote add origin "$REMOTE_URL"
fi

echo "✦ 正在推送主分支 main 与各版本锁定分支..."
git push -u origin main
for br in $(git for-each-ref --format='%(refname:short)' refs/heads/release/); do
  git push origin "${br}" --force
done

echo "✦ 正在推送全部版本标签 (v1.0, v1.1, v1.2 等)..."
git push origin --tags --force

# 同步创建 GitHub Releases 页面里程碑
if git show-ref --tags --verify --quiet "refs/tags/v1.0" && ! gh release view v1.0 -R "$FULL_REPO" >/dev/null 2>&1; then
  gh release create v1.0 -R "$FULL_REPO" --target release/1.0 \
    --title "v1.0 稳定基线版" \
    --notes "锁定 P0 动画包接入前的 1.0 稳定版本：包含四套国潮与星月皮肤、17 首世界名曲真半音阶敲击演奏引擎、10 秒空闲主动魔法优化与防跳顶修复。" || true
fi

if git show-ref --tags --verify --quiet "refs/tags/v1.1" && ! gh release view v1.1 -R "$FULL_REPO" >/dev/null 2>&1; then
  gh release create v1.1 -R "$FULL_REPO" --target release/1.1 \
    --title "v1.1 P0级交互动画包" \
    --notes "新增拖拽拎起悬空与速度惯性弹簧摆角、松手落地软弹、2.5D 光标视线微追随、快速晃鼠眩晕彩蛋，以及右键/Option 分部位（摸头/戳脸颊/点狐尾）差异化动画与音效。" || true
fi

if git show-ref --tags --verify --quiet "refs/tags/v1.2" && ! gh release view v1.2 -R "$FULL_REPO" >/dev/null 2>&1; then
  gh release create v1.2 -R "$FULL_REPO" --target release/1.2 \
    --title "v1.2 P1级桌面轻漫步与情境感知动画包" \
    --notes "新增自由桌面安全边界自主轻漫步与左右镜像步态、屏幕边缘探头驻足、剪贴板复制灵光点头反馈，以及晨间/午后/深夜三时段关怀问候。" || true
fi

if git show-ref --tags --verify --quiet "refs/tags/v1.3" && ! gh release view v1.3 -R "$FULL_REPO" >/dev/null 2>&1; then
  gh release create v1.3 -R "$FULL_REPO" --target release/1.3 \
    --title "v1.3 Claude Code GUI输入框修复与P2级交互连击动画包" \
    --notes "按零封控安全边界修复 Claude Desktop Code / VS Code & Cursor Claude Code 插件输入框识别（隔离终端 PTY 风险），新增三连抚摸升阶欢呼、抱杯小憩呼吸吹泡与戳泡惊醒揉眼、任务完工星彩礼花彩蛋。" || true
fi

if git show-ref --tags --verify --quiet "refs/tags/v1.4" && ! gh release view v1.4 -R "$FULL_REPO" >/dev/null 2>&1; then
  gh release create v1.4 -R "$FULL_REPO" --target release/1.4 \
    --title "v1.4 桌宠交互流畅性专项架构升级" \
    --notes "实现四级分层抢占动画状态机（90ms防抽搐窗、令牌化租约、贴墙相位继承与60fps动态升档）、ImageBitmap双级常驻+LRU预解码缓存池，以及AXObserver事件唤醒+32ms窄探针+非对称临界阻尼弹簧窗口高度丝滑跟随与双窗单事务同步。" || true
fi

if git show-ref --tags --verify --quiet "refs/tags/v1.5" && ! gh release view v1.5 -R "$FULL_REPO" >/dev/null 2>&1; then
  gh release create v1.5 -R "$FULL_REPO" --target release/1.5 \
    --title "v1.5 门控式零漂移提示词预规整与保真对账流水线" \
    --notes "实现 Stage 0 本地零损耗确定性规整、五类豁免识别（短句/校对翻译/纯代码正则/文风模仿/超长）、ChaosScore 混乱度门控、零额外网络 RTT 的单流内嵌 @triage: 口语反悔消噪与真实歧义透传协议，以及硬约束词指纹后验对账一键补回机制。" || true
fi

if git show-ref --tags --verify --quiet "refs/tags/v1.6" && ! gh release view v1.6 -R "$FULL_REPO" >/dev/null 2>&1; then
  gh release create v1.6 -R "$FULL_REPO" --target release/1.6 \
    --title "v1.6 Antigravity与跨架构桌面应用输入框点击识别全量修复" \
    --notes "根治 Antigravity (Antigravity.app / Antigravity IDE) 及 Cursor / Windsurf / VS Code / Slack / Discord / 飞书 / Notion AI / Raycast 等应用在鼠标点击进入输入框时的漏识别问题：支持可编辑 AXComboBox (@file / /slash) 输入框识别、Monaco 1x1 隐藏代理向上回溯并排除源码标签页、8ms 外部点击落点锁存与 Electron AX 树冷唤醒阶梯重探，以及 AXUIElementCopyElementAtPosition 坐标直通与无边框窗口回退。" || true
fi

if git show-ref --tags --verify --quiet "refs/tags/v1.7" && ! gh release view v1.7 -R "$FULL_REPO" >/dev/null 2>&1; then
  gh release create v1.7 -R "$FULL_REPO" --target release/1.7 \
    --title "v1.7 Antigravity右侧栏精准贴框定位与拖拽放下防误弹优化窗修复" \
    --notes "修复 Antigravity 右侧栏/分栏识别后跑到右上角问题（拦截侧栏与分栏布局壳、识别空会话欢迎页 AXGroup、限制上方托盘合并高度并优先执行坐标直通命中），同时通过前端 screenX/Y 位移守卫与后端 last_pet_drag_at 双层联防彻底修复拖拽桌宠放下后误弹提示词优化窗口问题。" || true
fi

git config --unset http.proxy 2>/dev/null || true

echo ""
echo "✅ 全部推送与版本锁定完成！"
echo "   🔗 仓库地址: https://github.com/${FULL_REPO}"
echo "   🏷️  已锁定版本: $(git tag -l | tr '\n' ' ')"
