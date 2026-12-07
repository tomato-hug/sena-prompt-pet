# 星奈官方免费中转网关（`relay-gateway`）

为桌面端实现**全新安装零配置开箱即用**的轻量无状态转发网关，一期聚焦免费版体验层（100 次/自然月 · 设备匿名指纹绑定免注册）。

## 核心特性与风控防线

1. **零文本日志铁律（Zero-Text Logging）**：
   - 代码层：网关仅在内存中透传流式 SSE 字节流，不设任何打印或落盘 `messages`、`content` 或流式输出的日志语句；审计回调仅保留不可逆哈希设备前缀（前 10 位）、目标通道、HTTP 状态码、耗时与当月累计预算。
   - 边缘基础设施层：`wrangler.toml` 已显式设定 `[observability] enabled = false`，从 Cloudflare 平台侧彻底关闭请求与控制台日志采样。
2. **双上游主备自动切换**：
   - 主通道：**DeepSeek Flash**（`DEEPSEEK_API_KEY`，默认 `deepseek-chat`）
   - 备通道：**阿里云百炼 Qwen3.8-Flash**（`BAILIAN_API_KEY`，默认 `qwen3.8-flash`）
   - 支持通过 `wrangler.toml` 中的 `SENA_PRIMARY_PROVIDER = "deepseek" | "bailian"` 一键切换主通道；主通道出现 `429/5xx` 或网络抖动时自动故障转移至备通道，**只有上游成功响应才扣减次数**（连通性测试 `ping` 零扣减）。
3. **三级防刷与月度总预算熔断**：
   - 单设备免费额度：`100 次/自然月`（东八区每月 1 日 00:00 自动重置，KV 记录 45 天 TTL 自动过期清理）
   - 单日防刷限额：`25 次/日`（可通过 `SENA_FREE_DAILY_LIMIT` 调整）
   - 月度总预算熔断：`5000 元/月`（可通过 `SENA_MONTHLY_BUDGET_RMB` 调整），触顶立即返回 `relay_budget_circuit_open`，客户端桌宠自动弹出温和引导气泡提示切换「自带 Key（免费不限次）」。

## 方式一：Cloudflare Workers 一键部署（推荐线上生产使用）

目录已配齐 `wrangler.toml`、`package.json`、`.dev.vars.example` 与全自动部署脚本 `deploy_cloudflare.sh`（根目录亦提供双击启动器 **`一键部署官方中转网关.command`**）。

### 1. 一键运行部署向导

直接双击项目根目录的 **`一键部署官方中转网关.command`**，或在终端执行：

```bash
bash relay-gateway/deploy_cloudflare.sh
```

脚本会自动完成以下全部流程（内置 macOS 代理自动识别与 exFAT 外置盘兼容处理）：
1. 检查 Cloudflare 登录状态（首次运行自动拉起浏览器完成 OAuth 授权）；
2. 自动创建或复用 **`SENA_QUOTA_KV`** 命名空间，并将真实 `id` 回写至 `relay-gateway/wrangler.toml`；
3. 以不回显加密管道录入 `DEEPSEEK_API_KEY` 与可选备通道 `BAILIAN_API_KEY`（密钥直传 Cloudflare Secrets，绝不落盘），并自动生成 256-bit 随机盐值 `SENA_DEVICE_PEPPER`；
4. 一键发布至 Cloudflare 边缘节点并输出线上 `/v1` 接口地址与 `/healthz` 自检地址；
5. 可选一键执行 `gh variable set SENA_OFFICIAL_RELAY_URL` 将网关地址写入 GitHub 仓库变量，后续桌面端云端打包自动内嵌该地址。

### 2. 国内用户免代理直连建议（绑定自定义子域名）

由于默认的 `*.workers.dev` 域名在部分国内网络环境下可能受 DNS 干扰，建议在部署完成后：
1. 打开 Cloudflare 控制台 → **Workers & Pages** → **`sena-official-relay`** → **Settings** → **Domains & Routes**；
2. 点击 **Add** → **Custom Domain**，填入你托管在 Cloudflare 下的任意子域名；
3. 将完整的 `/v1` 地址同步至 GitHub 仓库变量 `SENA_OFFICIAL_RELAY_URL`（或在 `v2.3.0-beta.1` 客户端「设置 → 模型接口 → 官方免费 (100次/月) → 中转网关地址」中填入即可立即联调）。

## 方式二：本地或自有云服务器 Node.js 启动

零外部 npm 依赖，直接通过 Node.js 20+ 启动：

```bash
DEEPSEEK_API_KEY="你的主通道密钥" \
BAILIAN_API_KEY="你的百炼备通道密钥" \
SENA_DEVICE_PEPPER="自定义随机哈希盐值" \
PORT=8787 \
node relay-gateway/server.mjs
```

启动后可通过 `GET /healthz` 核验 `zeroTextLogging: true` 状态，并在星奈 `v2.3.0-beta.1` 设置页填入对应 `/v1` 地址完成本地全链路联调。
