# 星奈 · 提示词优化助手（Sena Prompt Pet）

简体中文 | [English](README.en.md)

[![CI](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/ci.yml)
[![Windows Native](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/windows.yml/badge.svg?branch=main)](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/windows.yml)
[![Release Updates](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/release-updater.yml/badge.svg)](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/release-updater.yml)
[![GitHub Stars](https://img.shields.io/github/stars/tomato-hug/sena-prompt-pet?style=social)](https://github.com/tomato-hug/sena-prompt-pet)
[![Release](https://img.shields.io/github/v/release/tomato-hug/sena-prompt-pet?include_prereleases&label=Release&color=0D9488)](https://github.com/tomato-hug/sena-prompt-pet/releases/latest)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-0D9488.svg)](LICENSE)
[![Tauri v2](https://img.shields.io/badge/Tauri_v2-Rust_%2B_React-F59E0B.svg)](src-tauri/)
[![Skins & Music](https://img.shields.io/badge/陪伴体验-4套皮肤_%2B_17首键盘名曲-6366F1.svg)](#1-拉满日常情绪价值指尖键盘音乐--鲜活桌宠陪伴)
[![QQ 交流群](https://img.shields.io/badge/QQ交流群-512365124-12B7F5.svg)](#社区交流与问题反馈)

**在任何输入框里按 ⌥E，把随口说的大白话一键变成 AI 读得懂的专业提示词——跨应用、跨会话，零复制粘贴。**

**星奈（Sena Prompt Pet）** 是一款开源的跨会话 AI 提示词优化助手（**Tauri v2 + Rust + React + TypeScript**）：在 Claude Code、Cursor、ChatGPT、豆包、DeepSeek 等任何输入框里写好口语草稿，按一下快捷键，它就原位改写成结构化的专家级提示词，9 大官定专家风格 + 无限自定义风格，一套风格处处可用。附带一只会随打字弹奏 17 首名曲的键盘音乐桌宠，4 套皮肤、6 大性格——生产力是主角，陪伴是加分项。

```text
你输入的大白话：
帮我写个登录功能，要安全一点，顺便把报错处理好

按 ⌥E 后（架构编程风格）：
实现用户登录模块：密码使用 bcrypt 加盐哈希存储，登录态采用
JWT（access token 15 分钟过期 + refresh token 轮换）；接口层
统一异常处理，区分参数校验失败（400）、凭证错误（401）、
账号锁定（423，连续失败 5 次锁定 15 分钟）；补充单元测试覆盖
正常登录、密码错误、锁定触发三条路径。
```

> **⬇️ 快速下载**：前往 **[星奈下载页](https://tomato-hug.github.io/sena-prompt-pet/)** 一键获取 macOS（`.dmg`）与 Windows 10/11（`*-setup.exe`）预编译安装包（自动对接最新版本）；也可直接在 [Releases](https://github.com/tomato-hug/sena-prompt-pet/releases/latest) 下载。觉得好用请顺手点个 ⭐ Star 支持作者——我们正在冲 **50 Star** 上 Product Hunt，你的 Star 能帮星奈被更多人看到；新皮肤、新曲包与内测资格都在 QQ 交流群 **512365124**。任意桌面系统亦可通过内置 Web 双窗口工作台（`npm run dev`）零 Rust 编译即刻体验。

---

## 产品实机界面预览

<table>
  <tr>
    <th align="center">✨ 提示词专业优化浮窗 · 官定/自定义风格与智能匹配</th>
    <th align="center">🎨 四套国潮与学院皮肤 · 即点即换桌宠陪伴</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/screenshots/optimizer-panel.png" width="420" alt="星奈提示词专业优化浮窗与角色匹配"></td>
    <td align="center"><img src="docs/assets/screenshots/skins-switcher.png" width="420" alt="星奈四套皮肤切换与隐私活动设置"></td>
  </tr>
</table>

<table>
  <tr>
    <th align="center">🦊 趴框伴读动态演示 · 随输入节奏切换「伴读 → 聆听 → 枕袖小憩」</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/screenshots/perch-actions-demo.gif" width="520" alt="星奈贴附输入框沿三阶段动态对比"></td>
  </tr>
</table>

---

## 为什么需要星奈（Sena Prompt Pet）？

传统桌面宠物「只有动画没有生产力」，而网页端提示词工具或聊天会话内的调优提示词又受限于「必须频繁复制粘贴、切窗口、换会话就失效」：

| 高频痛点场景 | 传统娱乐桌面宠物 | 网页工具 / 单一会话调优 | **星奈（Sena 开源方案）** |
| :--- | :--- | :--- | :--- |
| **工作流情绪价值** | 仅有单调机械敲击动画 | 冰冷表单界面，枯燥无陪伴感 | **键盘音乐 × 鲜活桌宠双陪伴**：打字即弹奏 17 首半音阶名曲，4 套国潮/学院皮肤 + 6 大性格与 364 条双语台词暖心回应 |
| **优化提示词的操作摩擦** | 无 AI 提示词能力 | 需「写草稿 → 复制 → 切去优化页 → 再粘回目标框」 | **快捷键一键直达**：按 `⌥E` 原位一键优化并写回当前输入框（8 秒可撤回），或按 `⌥Space` 唤出悬浮窗，**省去复制粘贴与切换会话** |
| **优化风格定制与保真度** | — | 风格单一，改写易吞掉 URL、代码或硬约束 | **9 大官定专家 + 无限自定义优化风格**，搭配**门控式零漂移保真流水线**守护只读硬约束 |
| **跨软件、跨会话复用** | 固定悬浮，不感知当前编辑框 | 提示词模板困在单一平台或单个聊天会话内 | **跨应用、跨会话全局生效**：横跨主流 AI 编程 IDE、桌面客户端与浏览器会话，一套风格处处可用 |
| **按键隐私与密钥安全** | 部分全局 Hook 易触发防毒或记录键码 | API Key 或历史草稿托管在第三方云端 | **物理级去识别化感知**：底层仅统计匿名敲击频率（零键码留存），API Key 仅保存在本机配置目录（混淆存储，只发给你配置的模型接口） |

---

## 三大核心亮点

### 1. 拉满日常情绪价值：指尖键盘音乐 × 鲜活桌宠陪伴

- **打字即演奏的键盘音乐厅**：内置 **清脆石子音（专注轴体）**、**古典三角钢琴**、**晶莹八音盒（钢片琴）**、**浮游和弦琴** 四大敲击音色模式，收录 **17 首世界名曲真半音阶逐键连奏**（兼容 8–12 键/秒快打与慢打，停手满 2 秒自动平滑归零重开，支持按拼音/作曲家检索与全曲轮换）。
- **四套高精国潮与学院皮肤**：内置 **星月学院、青瓷云鹤、锦鲤灯会、山海星图** 四套可即时切换皮肤，每套均含 **58 组动作序列帧**、专属四足接地透视案几与双层站台、60fps 独立呼吸入出场星芒（`StarCursorController`）及 9 大专家专属动态挂件层。
- **有分寸感的灵动互动与正交本地人格系统**：支持贴附输入框沿伴读（打字伴写 → 停笔 2 秒侧耳聆听 → 6 秒枕袖小憩）、自由桌面安全边界轻漫步、拖拽拎起惯性摆角、36 帧吹气散雾品茗与理耳伸懒腰微动作、摸头/戳脸颊/点狐尾三分区互动与三连抚摸星彩欢呼；内置 **6 大性格底色预设 + 4 套主题扩展微包（护眼番茄钟、深夜防破防、二十四节气彩蛋、国风清雅）共 364 条中英双语台词**，支持右键长按或托盘一键切换性格、打扰度与 1 小时气泡免打扰，以及 `.senapack.json` 词包导入导出。

### 2. 极致便捷的 AI 提示词优化：快捷键一键触发 × 官定与自定义风格

无需打断当前编码或对话心流，无需在多个会话间来回复制粘贴：

```text
  [任意 IDE / 聊天软件输入框内写好口语草稿]
                     │
       ┌─────────────┴─────────────┐
       ▼                           ▼
  按下 ⌥E (可自定义快捷键)      按下 ⌥Space 或轻点星奈
  【原位一键魔法优化模式】      【独立悬浮工作台模式】
  ├─ 自动读取当前焦点输入框     ├─ 自由切换官定/自定义风格与直出/思辨深度
  ├─ Stage 0 本地零损耗规整     ├─ 实时 SSE 流式生成与硬约束缺失对账提示
  ├─ 匹配官定或自定义专家风格   └─ 一键复制结果并自动收起浮窗（支持钉住）
  └─ 流式重写并原位写回输入框（附 8 秒一键撤回原稿保护）
```

- **官定专家矩阵 + 自定义提示词优化风格**：
  - **9 大官定领域专家风格**：`架构编程`、`产品需求`、`深度调研`、`公文撰写`、`文案沟通`、`AI 生图`、`AI 生视频`、`视觉设计`、`通用专家`，支持 **`✦ 智能匹配`** 根据草稿意图毫秒级自动路由并透传专属重构准则；
  - **自定义专属优化风格**：点击 `+ 自定义` 即可创建你的私人角色名称、专属系统优化准则与触发关键词（例如“硬件结构评审师”“小红书爆款主笔”“学术润色顾问”），一次配置永久复用。
- **门控式零漂移保真流水线**：内置 `<1ms` Stage 0 本地零损耗规整、五类原样保真自动豁免（短句、校对翻译、纯代码/SQL/正则、文风模仿、超长文本）、单流 `@triage:` 口语自我反悔消噪，以及最多 **16 项只读硬约束词（URL、路径、精确参数）后验对账与一键补回**。
- **开放模型接入**：开箱默认支持 DeepSeek 接口，同时支持切换任意 **OpenAI 兼容自定义 Base URL 与 Model ID**（如 OpenAI、Claude 兼容网关、通义千问、本地 Ollama 等）。

### 3. 跨平台技术底座 × 跨应用、跨会话无缝优化

- **跨应用、跨会话一致性体验**：星奈独立于任何单一 AI 聊天窗口运行。无论你今天在 **Claude Code、Codex、Cursor、Windsurf、VS Code、Antigravity** 中写代码，还是在浏览器 **ChatGPT、Claude、DeepSeek** 或 **飞书、Slack、Notion AI** 中开启新会话，同一组快捷键与你沉淀的所有自定义优化风格均可跨应用、跨会话即时调用。
- **安全隔离终端 CLI**：在贴框与原位写回时主动识别并隔离 Terminal / iTerm2 等命令行 PTY 窗口，杜绝向 Shell 误注入指令。

---

## 平台与能力边界准确披露

我们如实区分当前各操作系统与运行形态下已就绪的原生能力与规划范围，确保预期清晰透明：

| 运行平台 / 形态 | 当前状态 | 覆盖能力与准确边界说明 |
| :--- | :---: | :--- |
| **macOS 13+** (Apple Silicon) | ✅ 已就绪 | **全功能原生支持**：双独立透明置顶窗口（`32×32` Alpha 点击穿透遮罩）、`AXObserver` 外部输入框丝滑贴附与水平滑轨拖动、`⌥E` 原位一键读写优化、`⌥Space` 全局浮窗、17 首键盘音乐、四套皮肤、API Key 本机存储、开机自启与 Ed25519 签名更新。 |
| **Windows 10 (1809+) / 11** (`x86_64`) | ✅ 已就绪 | **全功能原生支持**：NSIS 免管理员安装包（`*-setup.exe`）、DWM 无描边双透明置顶窗口与无激活防抢焦点、Per-Monitor DPI v2 多屏工作区自适应、托盘左键唤出/右键菜单与开机自启、全屏游戏/演示自动隐身静音、`rodio` 17 首半音阶名曲混音、API Key 本机存储、UI Automation 外部输入框贴附及 `Alt+E` 原位优化（对不支持 `ValuePattern` 或管理员提权窗口自动优雅降级为剪贴板复制提示；唤出面板默认快捷键为 `Alt+S`）。 |
| **跨平台 Web 交互工作台**（macOS / Windows / Linux 浏览器） | ✅ 已就绪 | 运行 `npm run dev` 打开 `http://localhost:1420` 即可零 Rust 编译使用：完整包含**提示词专业优化浮窗（官定 + 自定义风格、流式优化、保真对账）**、**四套皮肤 27 种状态试演**与**网页端流式音效**。 |
| **Linux 原生桌面端** | 🚧 规划中 | 核心前端、`rodio` 音频池与凭据模块已支持跨平台编译，Linux 桌面合成器透明穿透与窗口贴框适配规划中。 |

---

## 3 分钟快速开始

### 方式一：下载预编译桌面安装包（推荐 · 零编译开箱即用）

| 系统平台 | 安装与首次启动说明 |
| :--- | :--- |
| **macOS 13+** | 前往 **[星奈下载页](https://tomato-hug.github.io/sena-prompt-pet/)** 下载 `.dmg` 安装包（默认国内高速直连线路，免代理；也可去 [GitHub Latest Release](https://github.com/tomato-hug/sena-prompt-pet/releases/latest)），拖入 `/Applications` 启动。默认按 **`⌥Space`** 唤出面板、**`⌥E`** 原位一键优化；如需贴附外部输入框，按提示授予「辅助功能」权限即可。 |
| **Windows 10 / 11 (x64)** | 前往 **[星奈下载页](https://tomato-hug.github.io/sena-prompt-pet/)** 下载 `SenaPromptPet_*_x64-setup.exe` 双击安装（默认国内高速直连线路，免代理；单用户免管理员提权）。默认按 **`Alt+S`** 唤出面板（或左键单击右下角托盘图标）、按 **`Alt+E`** 原位一键优化。<br>*注：首次运行开源未商业签名安装包若遇 Windows SmartScreen 提示，点击「更多信息 → 仍要运行」即可。* |

### 方式二：任意系统运行 Web 双窗口预览工作台（无需安装 Rust）

只需本地安装 **Node.js 22+**，30 秒即可启动完整交互工作台：

```bash
git clone https://github.com/tomato-hug/sena-prompt-pet.git
cd sena-prompt-pet
npm install
npm run dev
```

浏览器打开 **`http://localhost:1420`** 即可体验提示词优化与星奈全套皮肤互动。

<details>
<summary>从源码编译原生 Tauri v2 桌面应用（需 Node.js 22+ 与 Rust stable）</summary>

```bash
# 若尚未安装 Rust 工具链，可先执行：
# curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# 1. 运行前端伴随与预规整单测 + Rust 核心层测试
npm run test:companion
cargo test --manifest-path src-tauri/Cargo.toml

# 2. 启动原生双透明窗口开发热重载模式
npm run tauri dev

# 3. 构建生产环境桌面应用包
npm run tauri build
```

</details>

---

## 仓库结构与延伸文档

```text
src/
  ├─ windows/          三入口视图：透明桌宠窗 (pet)、独立优化浮窗 (optimizer)、Web 预览台 (workbench)
  ├─ components/       提示词优化面板、偏好设置中心、角色渲染器与首次启动引导向导
  ├─ companion/        伴随行为引擎、24 条情境规则与本地人格热加载监听
  └─ shared/           9 大官定 + 自定义角色库、门控零漂移预规整、双语词典 (zh-CN / en)
src-tauri/src/
  ├─ magic_optimizer.rs  ⌥E 原位一键魔法优化状态机与 8 秒原稿撤回槽 (OriginalTextVault)
  ├─ prompt_engine.rs    无 CORS 多模型 SSE 流式重写引擎与连通性探测
  ├─ prompt_preprocess.rs Stage 0 本地零损耗规整、ChaosScore 门控与硬约束指纹提取
  ├─ window_perch.rs     macOS AXObserver 输入框沿识别、水平滑轨拖动与临界阻尼弹簧跟随
  ├─ input_sensor.rs     物理级去识别化匿名敲击频率感知器（零键码记录）
  ├─ audio_engine.rs     49 键真半音阶名曲连奏与多音色低延迟音频合成引擎
  ├─ credential_store.rs 本机凭据文件存储（默认）与可选系统 Keychain 封装
  └─ app_updater.rs      BLAKE2b-512 + Ed25519 (Minisign) 双源签名校验自动更新器
public/sprites/        星月学院、青瓷云鹤、锦鲤灯会、山海星图四套皮肤 WebP 序列帧
docs/                  伴随人格规范、设计文档、实机截图与赞助资产
scripts/               精灵图/音效烘焙、Minisign 更新清单生成与版本发布辅助脚本
tests/                 伴随状态机、预规整保真度、滑轨交互与偏好设置自动化测试
```

- **[星奈贴墙行为、数据契约与 108 条双语台词矩阵](docs/companion-persona.md)** · **[角色视觉与 UI 设计规范](docs/design/character-and-ui-spec.md)** · **[动效与细节画面专项规范](docs/design/motion-and-visual-polish-spec.md)**
- **[贡献指南](CONTRIBUTING.md)** · **[社区行为准则](CODE_OF_CONDUCT.md)** · **[安全与隐私边界说明](SECURITY.md)** · **[更新日志](CHANGELOG.md)**

---

## 💬 社区交流与问题反馈

- **GitHub Discussions（自定义优化风格分享 / 新皮肤与曲目许愿 / 使用交流）**：[进入 Discussions](https://github.com/tomato-hug/sena-prompt-pet/discussions)
- **GitHub Issues（提交可复现 Bug 与客户端适配反馈）**：[提交 Issue](https://github.com/tomato-hug/sena-prompt-pet/issues)
- **问题反馈与开发交流 QQ 群**：**`512365124`**（使用答疑、自定义提示词角色交流、实测 Bug 反馈）

---

## ☕ 支持与打赏（Support & Sponsor）

星奈（Sena Prompt Pet）坚持 **Apache-2.0 开源、无广告、本地优先隐私安全**（你的大模型 API Key 仅保存在本机设备，不经过任何第三方中转服务器）。

如果星奈的键盘琴音与桌面陪伴给你带来了好心情，或通过一键优化帮你省下了反复切窗口改提示词的时间，欢迎通过微信或支付宝请作者喝杯热可可——所有打赏将全部用于分担 Apple Developer 签名公证年费、新皮肤绘制与音效制作成本；支持者可备注 **GitHub ID 或昵称** 列入 [SPONSORS.md](SPONSORS.md) 鸣谢榜（支持匿名）。

<details>
<summary><b>👉 点击展开：微信收款码 / 支付宝收款码</b></summary>
<br>

| 微信收款码（微信扫一扫） | 支付宝收款码（支付宝扫一扫） |
| :---: | :---: |
| <img src="docs/assets/sponsor/wechat-reward.png" width="220" alt="微信收款码"> | <img src="docs/assets/sponsor/alipay-reward.png" width="220" alt="支付宝收款码"> |

</details>

---

## 🙏 致谢（Acknowledgments）

- **开源灵感**：感谢 [ayangweb/BongoCat](https://github.com/ayangweb/BongoCat) 与 [liwenka1/bongo-cat-next](https://github.com/liwenka1/bongo-cat-next) 在桌面伴侣工程架构上的先行探索，以及 [LangGPT](https://github.com/langgptai/LangGPT) 在结构化角色提示词领域的启发。
- **核心开源组件**：感谢 `Tauri v2`、`Rust`、`Tokio`、`Reqwest`、`React`、`TypeScript`、`Vite` 与 `Lucide Icons`。完整致谢与赞助者名单见 [SPONSORS.md](SPONSORS.md)。

---

## 开源许可

本项目源码基于 [Apache License 2.0](LICENSE) 开源发布。原创角色美术资源、音频素材与第三方开源组件遵循 [NOTICE](NOTICE) 中所载明的权利与许可说明。
