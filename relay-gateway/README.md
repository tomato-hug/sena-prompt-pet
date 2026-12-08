# 星奈官方免费中转网关（`relay-gateway`）

为桌面端实现**全新安装零配置开箱即用**的轻量转发与配额治理网关，聚焦免费版体验层（100 次/自然月 · 免注册跨重装设备锚点与硬件摘要联合防刷）。

## 核心特性与风控防线

1. **零文本日志与零明文落盘铁律（Zero-Text Logging）**：
   - 代码与存储层：网关仅在内存中透传流式 SSE 字节流，不设任何打印、缓存或落盘 `messages`、`content` 或流式输出的语句；SQLite / KV 账本与审计输出仅保存服务端加盐后的不可逆 `SHA-256` 哈希、配额计数、状态枚举与毫秒时间戳。
   - 边缘基础设施层：`wrangler.toml` 已显式设定 `[observability] enabled = false`，Nginx 配置使用 `sena_zero_text` 脱敏日志格式。
2. **SQLite (WAL) 持久化账本与两阶段原子预占（Reserve → Settle / Refund）**：
   - Node.js 部署默认启用 Node 22+ 内置 `node:sqlite`（`WAL` 模式，`BEGIN IMMEDIATE` 串行事务，零第三方 npm 依赖），容器重启或进程升级绝不丢失当月设备配额与 500 元总预算账本。
   - 转发上游前先原子预扣 1 次额度并校验单设备并发上限（默认 `3` 路并发流）；若主备上游全部 `5xx`失败或 SSE 流在产出首字节前异常断流，自动触发 `Refund` 退回额度；进程崩溃遗留的悬挂预占超过 3 分钟自动回滚。
3. **跨重装身份锚点与幂等防双扣契约**：
   - `POST /v1/device/bootstrap`（兼容 `POST /v1/device/activate`）：签发服务端 `HMAC-SHA256` 认证的 `DeviceToken`（`dtk1.<payload>.<sig>`），令牌损坏或过期返回 `401 invalid_device_token` 触发客户端自动静默续签。
   - `X-Sena-Hw-Digest` 硬件摘要关联：客户端清空钥匙串并卸载重装后，同月物理硬件摘要自动回归原账本，防止重装重置免费额度，并拦截跨设备移植新令牌绕过已耗尽硬件账本。
   - `X-Sena-Idempotency-Key` 全链路幂等：网络抖动或 `502..=504` 触发客户端同 key 重试时免双扣（即使在最后 1 次额度结算后断连重放亦放行 1 次同报文恢复，篡改报文复用旧 key 则以 `422 idempotency_payload_mismatch` 拦截）。
   - `X-Sena-Server-Time` 与 JSON `serverEpochMs`：所有响应统一携带权威毫秒级服务端时间戳，供客户端单调时钟偏移校准，彻底免疫本机系统时间回拨或跨月前跳。
4. **双上游主备自动切换与三级限额熔断**：
   - 主通道：**DeepSeek Flash**（`DEEPSEEK_API_KEY`，默认 `deepseek-chat`）
   - 备通道：**阿里云百炼 Qwen3.8-Flash**（`BAILIAN_API_KEY`，默认 `qwen3.8-flash`）
   - 单设备免费额度：`100 次/自然月`（东八区每月 1 日 00:00 自动重置）；单日防刷限额：`25 次/日`；全网月度总预算硬熔断：`500 元/月`（触顶返回 `503 relay_budget_circuit_open`）。

## 方式一：自有云服务器 Docker / Node.js 22+ 独立部署（SQLite WAL 强一致账本）

### 1. Docker Compose 一键启动（自动挂载 `sena-relay-data:/data` 持久化卷）

```bash
cd relay-gateway
cp .env.example .env
# 编辑 .env 填入 DEEPSEEK_API_KEY、BAILIAN_API_KEY、SENA_DEVICE_PEPPER 与 SENA_TOKEN_SECRET
docker compose up -d --build
node verify_deployment.mjs http://localhost:8787
```

### 2. Linux Systemd 裸机守护进程部署

零外部 npm 依赖，直接基于 Node.js 22.5+ 运行（`deploy/sena-relay.service` 已配置 `StateDirectory=sena-official-relay` 与 `ProtectSystem=strict` 读写白名单）：

```bash
DEEPSEEK_API_KEY="你的主通道密钥" \
BAILIAN_API_KEY="你的百炼备通道密钥" \
SENA_DEVICE_PEPPER="填写64位随机十六进制盐值" \
SENA_TOKEN_SECRET="填写64位随机十六进制签名密钥" \
SENA_QUOTA_DB_PATH="./data/sena_relay_quota.sqlite" \
PORT=8787 \
node relay-gateway/server.mjs
```

## 方式二：Cloudflare Workers 一键部署

在终端执行：

```bash
bash relay-gateway/deploy_cloudflare.sh
```

脚本会自动创建或复用 `SENA_QUOTA_KV` 命名空间、加密上传密钥并输出线上 `/v1` 地址；部署完成后可执行 `node relay-gateway/verify_deployment.mjs` 传入线上网关地址完成五步自动化验收。
