# 参与贡献指南 / Contributing to Sena Prompt Pet

感谢你关注并参与 **星奈（Sena Prompt Pet）** 的共建！提交代码或建议前，请先阅读以下工程规范。若涉及安全漏洞，请遵循 [SECURITY.md](SECURITY.md) 私密上报，切勿公开披露密钥或利用细节。

Start with a focused issue or pull request describing the user-visible problem, expected behavior, and affected platforms. For security issues, follow [SECURITY.md](SECURITY.md) instead of posting sensitive details publicly.

---

## 1. 开发环境要求 / Prerequisites

- **Node.js 22+** & `npm`（若仅开发前端界面、伴随状态机或提示词预规整逻辑，无需安装 Rust 即可运行浏览器双窗口工作台）
- **Rust stable**（`rustc` & `cargo`）：编译原生 Tauri v2 双透明桌面窗口时必需
- **macOS 13+**（若需联调 `AXObserver` 外部输入框贴框跟随与原生系统托盘）

> **外接 ExFAT 磁盘兼容说明**：仓库内 `.npmrc` 默认开启了 `bin-links=false` 以兼容不支持软链接的外部磁盘，所有 `package.json` 脚本均直接调用 `node ./node_modules/...` 入口，开箱即用。

---

## 2. 本地启动与调试 / Local Development

```bash
# 1. 安装前端依赖
npm install

# 2. 启动浏览器双窗口交互工作台（零 Rust 编译，访问 http://localhost:1420）
npm run dev

# 3. 启动原生 Tauri v2 桌面开发模式（含热重载）
npm run tauri dev
```

---

## 3. 提交前验证门禁 / Validation Gates

在发起 Pull Request 前，请确保通过以下检查：

```bash
# 1. 运行伴随引擎、状态机与门控预规整单元测试
npm run test:companion

# 2. 执行 TypeScript 严格类型检查与前端生产构建
npm run build

# 3. 运行 Rust 核心层单元测试（涉及 src-tauri/ 修改时必跑）
cargo test --manifest-path src-tauri/Cargo.toml
```

### 敏感信息与仓库卫生自检 / Hygiene & Secret Checks

- 若在 macOS 外接卷上开发，提交前请清理 AppleDouble 元数据文件：`find . -name '._*' -delete`
- 强烈建议在提交前运行 `gitleaks git .` 并人工审阅 `git diff --cached`，确保**绝不提交**：
  - 任何真实的模型 API Key（`sk-...`）、`credentials.vault.json` 或 `.env`
  - 任何 Ed25519 更新私钥（`*.key.json`）、Apple 签名证书（`*.p12` / `*.pem`）
  - 本机个人绝对路径（如 `/Users/<your-name>/...`）或私人对话记录

---

## 4. Pull Request 规范与许可 / Pull Requests & License

- 请保持单个 PR 职责聚焦，清晰说明修改动机、测试结果以及已验证的平台范围（区分自动化单测与真机窗口联调结果）。
- 请勿无故重排无关文件格式，亦勿修改 `docs/assets/sponsor/` 等受 `CODEOWNERS` 保护的治理资产。
- 所有提交的贡献均默认遵循本项目的 [Apache License 2.0](LICENSE) 开源协议，并保留 [NOTICE](NOTICE) 中的相关声明。
