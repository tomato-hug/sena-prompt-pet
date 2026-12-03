# 安全与隐私策略 / Security & Privacy Policy

星奈（Sena Prompt Pet）坚持本地优先（Local-First）架构，不设任何收集用户提示词、对话或按键内容的官方后端服务。安全修复优先面向最新的 `main` 分支与最新稳定 Release 版本。

Sena Prompt Pet follows a strict **local-first** architecture with zero telemetry servers collecting your prompts, chats, or keystrokes. Security fixes target the latest `main` branch and latest published Release.

---

## 漏洞私密报告 / Reporting a Vulnerability

- 请优先通过本仓库的 GitHub 私密漏洞报告通道提交：**Security → Report a vulnerability**。
- 若该入口暂不可用，请提交一条不包含利用细节、密钥或私人文本的公开 Issue 以请求私密联络通道。**切勿在公开 Issue 或 PR 中附带真实的 API Key、签名私钥或本地配置目录压缩包。**
- 有效的安全报告建议包含：受影响的版本号 / Commit、操作系统版本、最小可复现步骤与潜在影响面。

Use GitHub's private vulnerability reporting interface (**Security → Report a vulnerability**) whenever enabled. If unavailable, open a minimal issue requesting a private contact channel—never post exploit details, real API keys, private signing keys, or local vault files publicly.

---

## 隐私与信任边界 / Privacy & Trust Boundaries

1. **物理级去识别化的键盘与活动感知（Zero Keystroke Logging）**
   - 为驱动键盘音乐弹奏与桌宠伴随动画，应用仅统计匿名敲击频率（`AtomicU32` KPM 计数）与停顿间隔，**底层绝不记录、保存或上传任何具体按键字符与密码内容**。
   - 用户可随时在「偏好设置 → 桌宠外观 → 回应键盘与桌面活动」中一键关闭活动感知。
2. **外部输入框贴附与原位优化边界（Accessibility & Terminal PTY Isolation）**
   - 在 macOS 上开启「跟随外部输入框」或使用 `⌥E` 原位一键优化时，应用通过系统标准辅助功能（`AXUIElement` / `AXObserver`）读取当前焦点编辑框几何边界或仅在用户主动触发魔法优化时读写当前编辑框草稿，并保留 8 秒本地内存原稿撤回槽（`OriginalTextVault`）。
   - 为防范命令行误注入风险，应用**主动隔离终端模拟器（Terminal / iTerm2 / PTY CLI）的自动吸附与按键注入**。
3. **本地大模型 API Key 存储边界（Local API Key Storage）**
   - 用户的 DeepSeek 或自定义 OpenAI 兼容接口密钥默认优先存入操作系统原生安全凭据库（如 macOS Keychain `com.sena.promptpet.credentials`）。
   - 当系统钥匙串不可用或用户关闭系统凭据库开关时，本地 `credentials.vault.json` 采用的字节掩码仅用于防止明文裸露，**不等同于主密码派生的强密码学磁盘加密**。请妥善保护本机账户安全，且切勿将 `credentials.vault.json` 提交或分享给他人。
4. **自动更新签名校验（Signed Updates）**
   - 客户端内置基于 `BLAKE2b-512 + Ed25519`（Minisign）的更新归档验签逻辑（验签公钥见 `src-tauri/src/app_updater.rs`），拒绝安装未经有效私钥签名的更新包。发版签名私钥仅保存在受保护的离线环境与 GitHub Actions Secrets 中，严禁进入代码仓库。
