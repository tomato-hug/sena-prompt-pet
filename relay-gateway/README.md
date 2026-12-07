# 星奈官方免费中转网关（`relay-gateway`）

为桌面端实现**全新安装零配置开箱即用**的轻量无状态转发网关，一期聚焦免费版体验层（100 次/月 · 设备匿名指纹绑定免注册）。

## 核心特性与风控防线

1. **零文本日志铁律（Zero-Text Logging）**：网关仅在内存中透传流式 SSE 字节流，不设任何记录 `messages`、`content` 或流式输出的日志语句；结构化审计仅包含哈希设备前缀（前 10 位十六进制）、目标通道、HTTP 状态码、延迟与当月累计成本。
2. **双上游主备自动切换**：
   - 主通道：**DeepSeek Flash**（`DEEPSEEK_API_KEY`，默认 `deepseek-chat` / `deepseek-flash`）
   - 备通道：**阿里云百炼 Qwen3.8-Flash**（`BAILIAN_API_KEY`，默认 `qwen3.8-flash`）
   - 支持通过环境变量 `SENA_PRIMARY_PROVIDER=deepseek|bailian` 一键热切主通道；主通道触发 `429/5xx` 或网络抖动时自动无缝切至备通道，上游报错**绝不扣减**用户免费次数。
3. **三级防刷与月度预算熔断**：
   - 单设备免费额度：`100 次/自然月`（东八区每月 1 日 00:00 自动重置）
   - 单日防刷限额：`25 次/日`（可通过 `SENA_FREE_DAILY_LIMIT` 调整）
   - 月度总预算熔断：`5000 元/月`（可通过 `SENA_MONTHLY_BUDGET_RMB` 调整），触顶立即返回 `relay_budget_circuit_open`，客户端桌宠自动温和提示切换「自带 API Key（免费不限次）」。

## 快速启动

### 方式一：Node.js / Docker 部署

```bash
DEEPSEEK_API_KEY="sk-..." \
BAILIAN_API_KEY="sk-..." \
SENA_DEVICE_PEPPER="replace-with-random-secret" \
PORT=8787 \
node relay-gateway/server.mjs
```

### 方式二：Cloudflare Workers 部署

以 `relay-gateway/worker.mjs` 作为 `main` 入口，绑定 KV 命名空间 `SENA_QUOTA_KV`，并在 Workers Secrets 中配置 `DEEPSEEK_API_KEY`、`BAILIAN_API_KEY` 与 `SENA_DEVICE_PEPPER`。
