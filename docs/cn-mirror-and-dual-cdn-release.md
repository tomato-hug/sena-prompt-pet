# 中国大陆 Git 镜像同步与对象存储双源自动更新部署指南

本文档说明如何为 [星奈 · 提示词优化助手（Sena Prompt Pet）](https://github.com/tomato-hug/sena-prompt-pet) 启用 **「国内代码仓库自动镜像（Gitee + GitCode）」** 与 **「国内对象存储 CDN + GitHub Releases 双源自动更新」** 流水线。

## 一、整体双轨架构设计

由于星奈内嵌四套高清序列帧与离线曲库，macOS 归档包体积接近或超过 [Gitee 社区版单附件 100 MB 与总容量 1 GB 配额](https://help.gitee.com/account/usage-quota)，因此发布体系将 **「源码镜像」** 与 **「安装包/更新清单分发」** 解耦为两条独立自动化工作流：

1. **源码镜像轨（`.github/workflows/mirror-cn-git.yml`）**：每次推送 `main`、`release/**` 分支或 `v*` 标签时，自动通过 SSH 或 HTTPS 令牌（`http.extraHeader` 零日志明文泄露）向 Gitee 与 [AtomGit / GitCode](https://docs.gitcode.com/docs/help/home/org_project/project_manage/release_management/release_overview) 同步分支与标签（主动过滤 GitHub 内部 `refs/pull/*` 引用，避免远端拒收）。
2. **双源构建与签名分发轨（`.github/workflows/release-updater.yml`）**：
   - 在编译 macOS（`darwin-aarch64`）与 Windows（`windows-x86_64`）安装包时自动注入国内 CDN 主更新源模板 `<CN_CDN_BASE_URL>/updates/latest-{{channel}}.json`；
   - 使用符合 [Tauri v2 Updater 签名规范](https://v2.tauri.app/plugin/updater/) 的 `BLAKE2b-512 + Ed25519`（Minisign）对双端安装包签名；
   - 汇总合并生成两套双向互备清单：`cn/latest-{stable,beta}.json`（主链指向国内 CDN，`fallbackUrls` 指向 GitHub Releases）与 `github/latest-{stable,beta}.json`（主链指向 GitHub，`fallbackUrls` 指向国内 CDN）；
   - 自动将安装包与 `no-cache` 更新清单同步至 [阿里云 OSS + CDN](https://help.aliyun.com/zh/oss/user-guide/cdn-acceleration)、[腾讯云 COS + CDN](https://cloud.tencent.com/document/product/436/18670) 或任意 S3 兼容存储（如 Cloudflare R2、华为云 OBS、七牛云 Kodo）。

## 二、第一步：生成并配置 Ed25519 更新签名密钥

在本地仓库根目录执行零依赖密钥生成命令：

```bash
node scripts/generate_update_manifest.mjs --keygen ./tmp-updater-keys
```

生成后请按以下对应关系配置到 GitHub 仓库的 **Settings -> Secrets and variables -> Actions**（切勿将 `sena-updater.key.json` 提交进 Git）：

| 配置位置 | 名称 | 取值来源 |
| :--- | :--- | :--- |
| **Actions Secret** | `SENA_UPDATER_PRIVATE_KEY_JSON` | 复制 `./tmp-updater-keys/sena-updater.key.json` 的完整 JSON 文本 |
| **Actions Variable** | `SENA_UPDATER_PUBKEY` | 复制 `./tmp-updater-keys/sena-updater.pub` 的完整两行文本（若沿用内置默认公钥可不填） |

配置完成后立即执行 `rm -rf ./tmp-updater-keys` 清理本地临时目录，并妥善离线备份私钥。

### macOS 安装包的 Developer ID 签名和 Apple 公证

在同一仓库的 Actions Secrets 中配置签名身份及一组公证凭据。

| 用途 | Actions Secrets |
| --- | --- |
| Developer ID Application 签名 | `APPLE_CERTIFICATE` 为包含私钥的 `.p12` 的 Base64，`APPLE_CERTIFICATE_PASSWORD` 为导出密码，`APPLE_SIGNING_IDENTITY` 为证书完整名称，`APPLE_TEAM_ID` 为开发团队 ID |
| 公证方式一，App Store Connect 团队密钥 | `APPLE_API_KEY` 为 Key ID，`APPLE_API_ISSUER` 为 Issuer ID，`APPLE_API_KEY_P8` 为下载的 `.p8` 原文 |
| 公证方式二，Apple 账户 | `APPLE_ID` 为账户邮箱，`APPLE_PASSWORD` 为 App 专用密码 |

在 Actions 手动运行 `Release SenaPromptPet Dual-Source Updater Bundle`，选择分支并留空 `target_tag`，可生成验证用的构建产物。macOS 步骤会检查 DMG 的公证票据，并分别对镜像内和更新压缩包内的应用执行 Gatekeeper 评估。正式版本在 macOS 检查通过后进入发布阶段。

## 三、第二步：配置国内 Git 源码镜像（Gitee / GitCode）

在 GitHub 仓库 **Settings -> Secrets and variables -> Actions** 中按需配置一个或两个平台（未配置的平台会自动温和跳过，不会导致 Actions 报错）：

### 1. Gitee 镜像配置（二选一：推荐 SSH 部署公钥或 HTTPS 私人令牌）

- **方式 A（HTTPS 私人令牌）**：
  - **Variable** `GITEE_HTTPS_REPO_URL`：填写目标仓库 HTTPS 地址（形如 `<https-gitee-repo-url>.git`）
  - **Secret** `GITEE_USERNAME`：Gitee 用户名
  - **Secret** `GITEE_TOKEN`：拥有 `projects` 写入权限的 Gitee 私人令牌
- **方式 B（SSH 密钥）**：
  - **Variable** `GITEE_SSH_REPO_URL`：填写目标仓库 SSH 地址（形如 `git@<host>:<owner>/<repo>.git`）
  - **Secret** `GITEE_SSH_PRIVATE_KEY`：对应仓库具备写入权限的 Ed25519 私钥全文

### 2. GitCode / AtomGit 镜像配置（二选一）

- **方式 A（HTTPS 访问令牌）**：
  - **Variable** `GITCODE_HTTPS_REPO_URL`：目标仓库 HTTPS 地址
  - **Secret** `GITCODE_USERNAME`：GitCode 用户名
  - **Secret** `GITCODE_TOKEN`：个人访问令牌（读写仓库权限）
- **方式 B（SSH 密钥）**：
  - **Variable** `GITCODE_SSH_REPO_URL`：目标仓库 SSH 地址
  - **Secret** `GITCODE_SSH_PRIVATE_KEY`：Ed25519 私钥全文

## 四、第三步：配置国内对象存储 + CDN 双源自动更新

在 GitHub **Actions Variables** 中设置通用入口参数：

- `SENA_CN_STORAGE_PROVIDER`：填写 `aliyun_oss`、`tencent_cos` 或 `s3_compatible` 三者之一
- `SENA_CN_CDN_BASE_URL`：填写绑定至存储桶的 HTTPS CDN 加速根路径（例如 `https://<your-icp-cdn-domain>/sena`，末尾无需斜杠）
- `SENA_CN_STORAGE_PREFIX`（可选）：桶内目录前缀（例如 `sena`；若 `SENA_CN_CDN_BASE_URL` 已包含该前缀则保持一致）
- `SENA_CN_FALLBACK_BROWSER_URL`（可选）：只读目录场景下引导用户浏览器手动下载的国内发布页地址

随后根据所选的 `SENA_CN_STORAGE_PROVIDER` 填写对应云厂商凭证：

| 云存储类型 (`SENA_CN_STORAGE_PROVIDER`) | 必填 Actions Variables | 必填 Actions Secrets | 缓存头策略（流水线已自动设置） |
| :--- | :--- | :--- | :--- |
| **`aliyun_oss`**（[阿里云 OSS + CDN](https://help.aliyun.com/zh/oss/user-guide/cdn-acceleration)） | `SENA_OSS_ENDPOINT`、`SENA_OSS_BUCKET` | `SENA_OSS_ACCESS_KEY_ID`、`SENA_OSS_ACCESS_KEY_SECRET` | `releases/v*/*` 设为 `max-age=31536000, immutable`；`updates/*.json` 设为 `no-cache, max-age=60` |
| **`tencent_cos`**（[腾讯云 COS + CDN](https://cloud.tencent.com/document/product/436/18670)） | `SENA_COS_REGION`、`SENA_COS_BUCKET` | `SENA_COS_SECRET_ID`、`SENA_COS_SECRET_KEY` | 同上 |
| **`s3_compatible`**（Cloudflare R2 / 华为云 OBS / 七牛云 Kodo） | `SENA_S3_ENDPOINT`、`SENA_S3_BUCKET`、`SENA_S3_REGION`（默认 `auto`） | `SENA_S3_ACCESS_KEY_ID`、`SENA_S3_SECRET_ACCESS_KEY` | 同上 |

## 五、客户端多级故障切换与双发布通道机制

1. **四级更新清单源优先级**：
   - 用户在「偏好设置 -> 联动快捷 -> 版本更新与发布通道」中填写的 **自定义 HTTPS 镜像源**（支持直接填 CDN 根路径，自动补全 `/updates/latest-{{channel}}.json`）；
   - 运行时环境变量 `SENA_UPDATE_PRIMARY_ENDPOINT` / 编译期注入的 `SENA_CN_CDN_BASE_URL`；
   - 运行时/编译期备用环境变量；
   - 内置 GitHub Releases 双通道源（稳定版读取 `releases/latest/download/latest-stable.json`，抢先版读取滚动索引 `releases/download/channel-beta/latest-beta.json` 并自动兜底最新稳定版）。
2. **安装包下载级双源互备（`fallbackUrls`）**：即便清单从主源拉取成功，若下载百兆安装包途中遇主源超时或网关抖动，客户端也会自动切换至 `fallbackUrls` 中的备用源下载，并在本地完成严格的 `Ed25519 + BLAKE2b-512` 签名校验后再执行原子替换（macOS 解压替换 `.app` 重启 / Windows 静默执行 `setup.exe /S`）。
3. **稳定版与 Beta 抢先版发版约定**：
   - 推送标准语义化标签（如 `v2.1.0`）自动归入 `stable` 通道，更新 `latest-stable.json` 与兼容 `latest.json`；
   - 推送带预发布后缀的标签（如 `v2.2.0-beta.1`）自动归入 `beta` 通道，仅更新 `latest-beta.json` 与 GitHub `channel-beta` 滚动预发布索引，绝不污染稳定版用户。
