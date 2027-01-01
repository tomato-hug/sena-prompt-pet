<div align="center">

<img src="docs/assets/hero-banner.png" alt="星奈 Sena Prompt Pet — 按一下 Option+E，口语草稿变专业提示词" width="100%">

### AI 理解人类话语的最后一公里。

**大模型再强，第一句话（提示词）仍然由人来写。** 这第一句话，就是人想表达的意思与 AI 能理解的指令之间的最后一公里。**星奈**解决的正是这最后一公里：在任何输入框打一句大白话，按一下 `⌥E`，原地变成带约束和验收标准的专业提示词。打字时，她还会跟着你的节奏弹钢琴。

[![下载 macOS 版](https://img.shields.io/badge/下载-macOS_DMG-0D9488?style=for-the-badge&logo=apple&logoColor=white)](https://sena.douqu.online/)
[![下载 Windows 版](https://img.shields.io/badge/下载-Windows_EXE-2563EB?style=for-the-badge&logo=windows&logoColor=white)](https://sena.douqu.online/)
[![看演示视频](https://img.shields.io/badge/▶_演示-68秒视频-FF0000?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/QXDlOvP1Ojg)
[![B站演示](https://img.shields.io/badge/▶_B站-演示视频-00A1D6?style=for-the-badge&logo=bilibili&logoColor=white)](https://www.bilibili.com/video/BV1HRkmzFExi)

[![Stars](https://img.shields.io/github/stars/tomato-hug/sena-prompt-pet?style=flat-square&color=F59E0B)](https://github.com/tomato-hug/sena-prompt-pet/stargazers)
[![Downloads](https://img.shields.io/github/downloads/tomato-hug/sena-prompt-pet/total?style=flat-square&color=0D9488&label=下载量)](https://github.com/tomato-hug/sena-prompt-pet/releases)
[![最新版本](https://img.shields.io/github/v/release/tomato-hug/sena-prompt-pet?style=flat-square&color=0D9488&label=版本)](https://github.com/tomato-hug/sena-prompt-pet/releases/latest)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-6366F1?style=flat-square)](LICENSE)
[![CI](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/ci.yml)
[![Tauri v2](https://img.shields.io/badge/Tauri_v2-Rust_%2B_React-F59E0B?style=flat-square)](src-tauri/)
[![QQ 交流群](https://img.shields.io/badge/QQ交流群-512365124-12B7F5?style=flat-square)](#-社区交流与问题反馈)

[简体中文](README.zh-CN.md) · [English](README.md) · [官网下载](https://sena.douqu.online/) · [Discussions](https://github.com/tomato-hug/sena-prompt-pet/discussions) · [Awesome Sena](https://github.com/tomato-hug/awesome-sena)

</div>

---

<div align="center">

<img src="docs/en/option-e-demo.gif" alt="按一下 Option+E，草稿原地变成结构化提示词" width="720">

*一键原地改写，8 秒内可撤回。支持 Cursor、Claude Code、ChatGPT、飞书等输入框。*

</div>

| ⌨️ 一键优化 | 🎹 键盘钢琴 | 🦊 鲜活陪伴 | 🔒 隐私设计 |
| :--- | :--- | :--- | :--- |
| `⌥E` / `Alt+E` 原地改写，9 类专家风格 + 无限自定义 | 打字节奏弹奏 17 首古典名曲 | 5 套皮肤带专属舞蹈、6 种性格、364 条双语台词 | 只计按键数、不记录按了什么键；Key 只存本机、只发往你自选的模型接口 |

---

## 星奈为何存在：最后一公里

大模型再进化，也要从人的一句话开始。后面的推理、编程、生成再强，都取决于这第一句话有没有把你的意思说准。「我想表达的」和「AI 理解到的」之间的这段距离，就是人机沟通的最后一公里——大多数 AI 结果不好用，问题都出在这里。

星奈就是为这最后一公里而生的。你继续按自己习惯的方式说话，星奈把它变成带角色、约束和验收标准的专业提示词——原地改写、任何应用可用、8 秒内可撤回。模型越强，这第一句话越重要；星奈保证你的这句话，说得准。

**在当前输入框写下草稿，按 macOS 的 `⌥E` 或 Windows 的 `Alt+E`，星奈就会把它改写成结构化的 AI 提示词。**

在 Cursor 编辑器、ChatGPT 网页等支持的输入框里，你可以直接写回结果，也可以打开独立浮窗编辑。9 种内置专家风格和你创建的自定义风格可以跨应用复用。桌面上的星奈会跟着打字弹奏 17 首曲子，有 5 套皮肤和 6 种性格可选。

```text
你输入的大白话：
帮我写个登录功能，要安全一点，顺便把报错处理好

使用「架构编程」风格后：
实现用户登录模块：密码使用 bcrypt 加盐哈希存储，登录态采用
JWT（access token 15 分钟过期 + refresh token 轮换）；接口层
统一异常处理，区分参数校验失败（400）、凭证错误（401）、
账号锁定（423，连续失败 5 次锁定 15 分钟）；补充单元测试覆盖
正常登录、密码错误、锁定触发三条路径。
```

## 当前版本与下载

| 平台 | 发布版本 | 安装包 |
| --- | --- | --- |
| macOS 13+ · Apple Silicon | v2.3.0-beta.3 正式版 | [下载 DMG（已通过 Apple 公证）](https://github.com/tomato-hug/sena-prompt-pet/releases/download/v2.3.0-beta.3/SenaPromptPet_2.3.0-beta.3_aarch64.dmg) |
| Windows 10（1809+）/ 11 · x64 | v2.3.0-beta.3 正式版 | [下载 Windows 安装程序（EXE）](https://github.com/tomato-hug/sena-prompt-pet/releases/download/v2.3.0-beta.3/SenaPromptPet_2.3.0-beta.3_x64-setup.exe) |

**桌面 v2.3.0-beta.3**（已转正为正式版）修复 Windows 富文本编辑器写回问题（Issue #20，如 WorkBuddy），新增 3 步首登引导、三通道模型卡片与官方中转配额治理（每月 100 次、零配置），五套皮肤保留。[完整更新日志](CHANGELOG.md)

最新版 macOS 和 Windows 安装包可从[星奈下载页](https://sena.douqu.online/)获取。

---

## 产品实机界面预览

<table>
  <tr>
    <th align="center">✨ 提示词专业优化浮窗 · 官定/自定义风格与智能匹配</th>
    <th align="center">🎨 四套国潮与学院皮肤 · 即点即换桌宠陪伴</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/screenshots/optimizer-panel.png" width="420" alt="星奈提示词专业优化浮窗与角色匹配"></td>
    <td align="center"><img src="docs/assets/screenshots/skins-switcher.png" width="420" alt="星奈五套皮肤切换与隐私活动设置"></td>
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
| **优化提示词的操作摩擦** | 无 AI 提示词能力 | 需复制草稿、切换窗口再粘回结果 | 在支持的输入框按 `⌥E`（macOS）或 `Alt+E`（Windows）即可写回结果，8 秒内可撤回。 |
| **优化风格定制与保真度** | — | 风格单一，改写易吞掉 URL、代码或硬约束 | **9 大官定专家 + 无限自定义优化风格**，搭配**门控式零漂移保真流水线**守护只读硬约束 |
| **跨软件、跨会话复用** | 固定悬浮，不感知当前编辑框 | 提示词模板通常只在当前会话可用 | 在支持的编辑器、桌面客户端和浏览器输入框之间复用同一套专家风格。 |
| **按键隐私与密钥安全** | 部分全局 Hook 易触发防毒或记录键码 | API Key 或历史草稿托管在第三方云端 | **物理级去识别化感知**：底层仅统计匿名敲击频率（零键码留存），API Key 仅保存在本机配置目录（混淆存储，只发给你配置的模型接口）。v2.2.1 起稳定版内置官方免费中转（每月 100 次、零配置）；自带 Key 仍免费不限。 |

---

## 三大核心亮点

### 1. 拉满日常情绪价值：指尖键盘音乐 × 鲜活桌宠陪伴

- **打字即演奏的键盘音乐厅**：内置 **清脆石子音（专注轴体）**、**古典三角钢琴**、**晶莹八音盒（钢片琴）**、**浮游和弦琴** 四大敲击音色模式，收录 **17 首世界名曲真半音阶逐键连奏**（兼容 8–12 键/秒快打与慢打，停手满 2 秒自动平滑归零重开，支持按拼音/作曲家检索与全曲轮换）。
- **四套高精国潮与学院皮肤**：内置 **星月学院、青瓷云鹤、锦鲤灯会、山海星图** 四套可即时切换皮肤，每套均含 **58 组动作序列帧**、专属四足接地透视案几与双层站台、60fps 独立呼吸入出场星芒（`StarCursorController`）及 9 大专家专属动态挂件层。
- **有分寸感的灵动互动与正交本地人格系统**：支持贴附输入框沿伴读（打字伴写 → 停笔 2 秒侧耳聆听 → 6 秒枕袖小憩）、自由桌面安全边界轻漫步、拖拽拎起惯性摆角、36 帧吹气散雾品茗与理耳伸懒腰微动作、摸头/戳脸颊/点狐尾三分区互动与三连抚摸星彩欢呼；内置 **6 大性格底色预设 + 4 套主题扩展微包（护眼番茄钟、深夜防破防、二十四节气彩蛋、国风清雅）共 364 条中英双语台词**，支持右键长按或托盘一键切换性格、打扰度与 1 小时气泡免打扰，以及 `.senapack.json` 词包导入导出。

### 2. 极致便捷的 AI 提示词优化：快捷键一键触发 × 官定与自定义风格

无需打断当前编码或对话心流，无需在多个会话间来回复制粘贴：

```text
  [在支持的编辑器或聊天输入框内写好草稿]
                     │
       ┌─────────────┴─────────────┐
       ▼                           ▼
  macOS 按 ⌥E / Windows 按 Alt+E   macOS 按 ⌥Space / Windows 按 Alt+S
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

- **跨应用复用风格**。在编辑器或网页聊天中使用同一套专家风格。如果目标控件无法原位写回，可以打开独立优化浮窗，生成后复制结果。
- **安全隔离终端 CLI**：在贴框与原位写回时主动识别并隔离 Terminal / iTerm2 等命令行 PTY 窗口，杜绝向 Shell 误注入指令。

---

## 平台支持

| 平台 | 可以怎样使用星奈 |
| --- | --- |
| **macOS** | 在支持「辅助功能」的编辑框旁贴附桌宠、原位改写，或用 `⌥Space` 打开独立面板。安装镜像和自动更新包中的应用都在发版时通过 Gatekeeper 检查。 |
| **Windows** | 在支持 UI Automation 的编辑框用 `Alt+E` 原位改写。遇到自绘控件或权限较高的窗口时，可使用独立面板复制结果。 |
| **Web 工作台** | 在 macOS、Windows 或 Linux 浏览器本地体验提示词优化、皮肤和键盘音效。启动命令见下方。 |
| **其他原生平台** | Linux 桌面适配仍在规划中，iOS 处于早期核心适配阶段。 |

---

## 3 分钟快速开始

### 安装后第一次使用

桌面版首次启动时，在引导中连接 DeepSeek 或其他兼容 OpenAI 的模型接口，即可试写第一段提示词。

- **macOS**　打开 DMG，将星奈拖入「应用程序」并从那里启动。首次使用外部输入框贴附或原位优化时，按系统提示授予「辅助功能」权限。
- **Windows**　双击 EXE，按提示为当前用户安装。按 `Alt+S` 或单击托盘图标可以打开优化面板。

桌面用户从 v2.1.5 至 v2.1.9 升级时，可在应用内选择「检查更新」。v2.1.4 及更早版本需要下载安装包覆盖安装一次。

### 从源码启动 Web 工作台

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
public/sprites/        星月学院、青瓷云鹤、锦鲤灯会、山海星图、草莓甜心五套皮肤 WebP 序列帧
docs/                  伴随人格规范、设计文档、实机截图与赞助资产
scripts/               精灵图/音效烘焙、Minisign 更新清单生成与版本发布辅助脚本
tests/                 伴随状态机、预规整保真度、滑轨交互与偏好设置自动化测试
```

- **[星奈贴墙行为、数据契约与 108 条双语台词矩阵](docs/companion-persona.md)** · **[角色视觉与 UI 设计规范](docs/design/character-and-ui-spec.md)** · **[动效与细节画面专项规范](docs/design/motion-and-visual-polish-spec.md)**
- **[贡献指南](CONTRIBUTING.md)** · **[社区行为准则](CODE_OF_CONDUCT.md)** · **[安全与隐私边界说明](SECURITY.md)** · **[更新日志](CHANGELOG.md)**

---

## 💬 社区交流与问题反馈

- **GitHub Discussions（自定义优化风格分享 / 新皮肤与曲目许愿 / 使用交流）**：[进入 Discussions](https://github.com/tomato-hug/sena-prompt-pet/discussions)
- [Awesome Sena](https://github.com/tomato-hug/awesome-sena)：社区皮肤、提示词风格与资源合集，欢迎投稿
- **GitHub Issues（提交可复现 Bug 与客户端适配反馈）**：[提交 Issue](https://github.com/tomato-hug/sena-prompt-pet/issues)
- **问题反馈与开发交流 QQ 群** **`512365124`**，欢迎交流自定义角色、新皮肤与曲包内测。
- 如果星奈帮你省下了改提示词的时间，欢迎给项目一颗 ⭐。我们希望带着 50 颗 Star 登上 Product Hunt。

---

## ☕ 支持与打赏（Support & Sponsor）

星奈采用 **Apache-2.0** 许可，应用无广告。模型 API Key 保存在本机配置中，发起模型请求时发送给你选择的 API 服务。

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

## 隐私与社区皮肤生态 (`.sena-skin`)

- **隐私承诺**：**官方中转不存储文本；自带 Key 直连数据不经我方服务器**（官方免费通道默认每月 100 次免注册即开即用，随时可切换自带 API Key 免费不限次）。
- **社区皮肤包**：在「设置 → 桌宠外观 → 导入皮肤包 (`.sena-skin`)」即可导入自定义角色皮肤，格式规范详见 [`docs/sena-skin-spec.md`](docs/sena-skin-spec.md)。
