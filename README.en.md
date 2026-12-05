# Sena · Prompt Optimizer (Sena Prompt Pet)

[简体中文](README.md) | English

[![CI](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/ci.yml)
[![Windows Native](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/windows.yml/badge.svg?branch=main)](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/windows.yml)
[![Release Updates](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/release-updater.yml/badge.svg)](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/release-updater.yml)
[![Release](https://img.shields.io/github/v/release/tomato-hug/sena-prompt-pet?include_prereleases&label=Release&color=0D9488)](https://github.com/tomato-hug/sena-prompt-pet/releases/latest)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-0D9488.svg)](LICENSE)
[![Tauri v2](https://img.shields.io/badge/Tauri_v2-Rust_%2B_React-F59E0B.svg)](src-tauri/)
[![Skins & Music](https://img.shields.io/badge/Companion-4_Skins_%2B_17_Piano_Pieces-6366F1.svg)](#1-emotional-value-chromatic-keyboard-music--living-companion)
[![Discussions](https://img.shields.io/github/discussions/tomato-hug/sena-prompt-pet?color=6366F1)](https://github.com/tomato-hug/sena-prompt-pet/discussions)

**Press ⌥E in any text field and turn a rough, spoken-style draft into a structured prompt your AI actually understands — cross-app, cross-session, zero copy-paste.**

**Sena Prompt Pet** is an open-source, cross-session AI prompt optimizer (**Tauri v2 + Rust + React + TypeScript**). Type a rough draft in Claude Code, Cursor, ChatGPT, DeepSeek, or any other input box, hit one hotkey, and Sena rewrites it in place into an expert-grade structured prompt — 9 built-in expert styles plus unlimited custom styles, one setup that works everywhere. It also ships with a keyboard-music desktop pet that plays 17 classical pieces as you type, with 4 skins and 6 personalities. Productivity first, companionship as a bonus.

```text
You type:
write me a login feature, make it secure, handle errors properly

After ⌥E (Software Architecture style):
Implement a user login module: store passwords with bcrypt + per-user
salt; session via JWT (15-min access token + rotating refresh token);
unified API error handling distinguishing validation failures (400),
bad credentials (401), and account lockout (423 after 5 failed
attempts, 15-min lock). Add unit tests covering successful login,
wrong password, and lockout paths.
```

> **⬇️ Download**: Head to the **[Sena download page](https://tomato-hug.github.io/sena-prompt-pet/)** for one-click macOS (`.dmg`) and Windows 10/11 (`*-setup.exe`) installers (always the latest release), or grab them from [GitHub Releases](https://github.com/tomato-hug/sena-prompt-pet/releases/latest). If Sena helps you, a ⭐ Star is the best support — we are aiming for 50 stars to launch on Product Hunt, and yours helps Sena reach more people. New skins, music packs and beta builds land first in our QQ community **512365124**. You can also run the zero-Rust browser workbench (`npm run dev`) on any OS.

---

## Product Showcase

<table>
  <tr>
    <th align="center">✨ Floating Prompt Optimizer · Official & Custom Personas</th>
    <th align="center">🎨 4 Switchable Skins · Guochao & Academy Outfits</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/screenshots/optimizer-panel.png" width="420" alt="Sena floating prompt optimizer panel and auto-matched expert persona"></td>
    <td align="center"><img src="docs/assets/screenshots/skins-switcher.png" width="420" alt="Sena 4 switchable skins and privacy-first activity settings"></td>
  </tr>
</table>

<table>
  <tr>
    <th align="center">🦊 Rim-Perching Companion · Rhythm-Aware Transitions (Read Along → Listen → Nap)</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/screenshots/perch-actions-demo.gif" width="520" alt="Sena three-phase rim-perching animations"></td>
  </tr>
</table>

---

## Why Sena Prompt Pet?

Classic desktop pets bring charm without utility, while web-based prompt tools trap your workflow in repetitive tab-switching, copy-pasting, and isolated chat threads:

| Daily Pain Point | Classic Desktop Pets | Web Prompt Tools / Single-Thread Prompts | **Sena (Open Source)** |
| :--- | :--- | :--- | :--- |
| **Emotional Value & Joy** | Repetitive basic tap loops | Sterile forms with zero companionship | **Keyboard Music × Living Companion**: play 17 chromatic classical pieces as you type, paired with 4 skins, 6 personas & 364 bilingual lines |
| **Prompting Friction** | No AI productivity features | Write draft → copy → switch tab/chat → optimize → paste back | **1-Key Hotkey Optimization**: press `⌥E` to optimize & replace **in place** (with 8s 1-click undo) or `⌥Space` for the floating panel—**zero copy-paste or session switching** |
| **Style Control & Fidelity** | — | Rigid templates; rewrites often drop URLs, code, or exact specs | **9 Official Expert Personas + Unlimited Custom Styles**, backed by a **Gated Zero-Drift Fidelity Pipeline** |
| **Cross-App & Cross-Session** | Static overlay unaware of active inputs | Custom instructions locked inside one app or chat session | **Every App, Every Session**: one hotkey & shared custom style library across IDEs, desktop AI clients, and web chats |
| **Privacy & Key Security** | Intrusive hooks may log raw keycodes | Prompts & API keys hosted on third-party clouds | **De-identified by Design**: counts anonymous KPM via `AtomicU32` (zero keycode logging); keeps API keys only in the local config folder (obfuscated, sent only to the model API you configure) |

---

## Three Core Highlights

### 1. Emotional Value: Chromatic Keyboard Music & Living Companion

- **Turn Every Keystroke into Music**: Choose from four tactile/musical modes—**Crisp Pebble Switch**, **Classical Grand Piano**, **Celesta Music Box**, and **Floating Chord Flow**—performing **17 world-famous classical pieces** note-by-note in true chromatic pitch (adapts smoothly to 8–12 keys/sec bursts and resets cleanly after a 2s pause).
- **4 Handcrafted Skins (58 Motion Strips Each)**: Switch instantly between **Starlight Academy**, **Celadon Crane**, **Koi Lantern**, and **Mythic Star Chart** in Settings—each featuring tailored seamless outfits, grounded 2-tier credence desks & daises, a live 60fps spawn/despawn star cursor, and 9 domain-specific expert prop overlays.
- **Warm, Non-Intrusive Presence & Orthogonal Persona Engine**: Perches gently along your active input rim, strolls safely within desktop bounds, sips steaming tea with gentle steam-blow physics, and responds to zoned head-pats / cheek-pokes / tail-taps plus 3-hit combo cheers; ships with **6 temperament presets + 4 mountable micro-packs (Pomodoro Eye-Care, Late-Night Coder Shield, 24 Solar Terms Almanac, Guochao Elegance) totaling 364 bilingual (`zh-CN` / `en`) lines**, right-click-hold / tray quick switching, 1-hour speech mute, and `.senapack.json` pack sharing.

### 2. Zero-Friction AI Prompt Optimization: 1-Key Hotkey & Custom Styles

Refine prompts right where you work—no copy-pasting, no switching windows, and no polluting your active coding or chat thread:

```text
  [Type a rough draft inside any IDE or chat input box]
                           │
            ┌──────────────┴──────────────┐
            ▼                             ▼
  Press ⌥E (Customizable Hotkey)   Press ⌥Space or Click Sena
  [In-Place Magic Mode]            [Floating Workbench Mode]
  ├─ Reads focused input draft     ├─ Pick Official/Custom Style & Direct/Deep mode
  ├─ Stage 0 <1ms lossless clean   ├─ Live SSE streaming + hard-constraint check
  ├─ Applies Official/Custom style └─ 1-click copy & auto-hide (or pin window)
  └─ Streams & writes back in place (with 8-second 1-click OriginalTextVault undo)
```

- **Official Expert Personas + Custom Optimization Styles**:
  - **9 Official Domain Personas**: `Code & Arch`, `Product & PRD`, `Research`, `Official Doc`, `Copy & Comm`, `AI Image`, `AI Video`, `Visual & Art`, and `General Pro`, with **`✦ Auto Match`** routing your draft automatically;
  - **Custom Styles & Guidelines**: Click `+ Custom` to define your own role name, domain optimization rules, and trigger keywords—tailored once and available everywhere.
- **Gated Zero-Drift Fidelity Pipeline**: Combines `<1ms` deterministic local normalization, 5 automatic raw-fidelity bypasses (short phrases, proofreading/translation, pure code/SQL/regex, style mimicry, ultra-long inputs), inline `@triage:` self-correction denoising, and post-stream verification for up to **16 read-only hard constraints** (URLs, paths, exact identifiers).
- **Bring Your Own Model**: Supports **DeepSeek** out of the box plus any **OpenAI-compatible Base URL & Model ID** (OpenAI, Claude-compatible gateways, Qwen, local Ollama, etc.).

### 3. Cross-Platform Foundation & Cross-Session Continuity

- **Cross-App & Cross-Session Everywhere**: Sena lives outside any single vendor chat tab. Whether you switch between **Claude Code, Codex, Cursor, Windsurf, VS Code, Antigravity**, browser tabs (**ChatGPT, Claude, DeepSeek**), or team messengers (**Feishu/Lark, Slack, Notion AI**), your hotkeys and custom prompt styles work identically across every session.
- **Terminal CLI Safety Isolation**: Actively excludes terminal emulators (Terminal, iTerm2, PTY CLIs) from automatic rim-attachment and keystroke write-back to prevent accidental shell command execution.

---

## Platform & Capability Matrix (Accurate Disclosure)

We state clearly what works natively today versus what is planned next so expectations stay accurate:

| Platform / Runtime | Status | Exact Capabilities & Scope |
| :--- | :---: | :--- |
| **macOS 13+** (Apple Silicon) | ✅ Ready | **Full Native Experience**: dual transparent always-on-top windows (`32×32` Alpha click-through mask), `AXObserver` external input-rim tracking & rail sliding, `⌥E` in-place magic optimization, `⌥Space` global floating panel, 17-piece keyboard music, 4 skins, local API key storage, Launch at Login, and Ed25519-verified auto-updates. |
| **Windows 10 (1809+) / 11** (`x86_64`) | ✅ Ready | **Full Native Experience**: per-user NSIS installer (`*-setup.exe`), border-free DWM transparent windows (`WS_EX_NOACTIVATE` focus protection), Per-Monitor DPI v2 multi-screen work-area positioning, left-click tray toggle + Login autostart, fullscreen game/presentation auto-hide & mute, 17-piece `rodio` polyphonic audio, local API key storage, UI Automation input-rim perching, and `Alt+E` one-key optimization (gracefully falls back to clipboard copy for custom non-`ValuePattern` or elevated windows; default panel hotkey is `Alt+S`). |
| **Cross-Platform Web Workbench** (macOS / Windows / Linux Browsers) | ✅ Ready | Run `npm run dev` and open `http://localhost:1420` with zero Rust build: includes the **full Prompt Optimizer panel (official + custom styles, streaming rewrite, hard-constraint check)**, **all 4 skins & 27 motion previews**, and **Web Audio feedback**. |
| **Linux Native Desktop** | 🚧 Planned | Frontend, `rodio` audio bank, and keyring store build cross-platform; Linux compositor click-through and window-rim tracking adapters are planned. |

---

## 3-Minute Quick Start

### Option 1: Prebuilt Desktop Installers (Zero Compile)

| Platform | Install & First-Run Guide |
| :--- | :--- |
| **macOS 13+** | Download the `.dmg` from **[GitHub Latest Release](https://github.com/tomato-hug/sena-prompt-pet/releases/latest)** and drag into `/Applications`. Press **`⌥Space`** for the floating panel or **`⌥E`** for in-place optimization (grant **Accessibility** permission if you enable external input-box perching). |
| **Windows 10 / 11 (x64)** | Download `SenaPromptPet_*_x64-setup.exe` from **[GitHub Latest Release](https://github.com/tomato-hug/sena-prompt-pet/releases/latest)** and run (per-user install, no UAC admin required). Press **`Alt+S`** (or left-click the tray icon) to toggle the panel, and **`Alt+E`** for one-key optimization.<br>*Note: If Windows SmartScreen warns about an unsigned open-source installer on first launch, click **More info → Run anyway**.* |

### Option 2: Cross-Platform Browser Workbench (Requires Only Node.js 22+)

```bash
git clone https://github.com/tomato-hug/sena-prompt-pet.git
cd sena-prompt-pet
npm install
npm run dev
```

Open **`http://localhost:1420`** in your browser to use the Prompt Optimizer and interactive Sena companion workbench immediately.

<details>
<summary>Build Native Tauri v2 Desktop App from Source (Requires Node.js 22+ & Rust stable)</summary>

```bash
# 1. Run frontend companion/preprocessing unit tests & Rust core tests
npm run test:companion
cargo test --manifest-path src-tauri/Cargo.toml

# 2. Launch native dual-transparent-window dev mode
npm run tauri dev

# 3. Build production desktop bundle
npm run tauri build
```

</details>

---

## Repository Structure & Documentation

```text
src/
  ├─ windows/          Three entry views: pet window, floating optimizer, and browser workbench
  ├─ components/       PromptOptimizerPanel, Settings Hub, SenaCharacter renderer & Onboarding Wizard
  ├─ companion/        Companion rule engine, 24 activity rules & live persona hot-reload
  └─ shared/           9 official + custom personas, zero-drift preprocessing & i18n (zh-CN / en)
src-tauri/src/
  ├─ magic_optimizer.rs  ⌥E in-place magic optimization state machine & 8s OriginalTextVault undo
  ├─ prompt_engine.rs    CORS-free multi-provider SSE streaming engine & connection tester
  ├─ prompt_preprocess.rs Stage 0 lossless normalizer, ChaosScore gate & hard-constraint fingerprinter
  ├─ window_perch.rs     macOS AXObserver input-rim tracking, rail sliding & damped spring follower
  ├─ input_sensor.rs     De-identified anonymous KPM activity sensor (zero keycode logging)
  ├─ audio_engine.rs     49-key chromatic classical sequencer & low-latency audio synthesizer
  ├─ credential_store.rs local obfuscated credential file (default) & optional OS Keychain
  └─ app_updater.rs      BLAKE2b-512 + Ed25519 (Minisign) verified dual-endpoint updater
public/sprites/        WebP sprite sheets for all 4 built-in skins
docs/                  Companion persona spec, UI design docs, screenshots & sponsor assets
scripts/               Sprite/SFX bakers, Minisign manifest generator & release helpers
tests/                 Automated tests for companion engine, preprocessing fidelity & interactions
```

- **[Companion Behavior, Data Contracts & 108 Bilingual Lines](docs/companion-persona.md)** · **[Character & UI Design Spec](docs/design/character-and-ui-spec.md)** · **[Motion & Visual Polish Spec](docs/design/motion-and-visual-polish-spec.md)**
- **[Contributing](CONTRIBUTING.md)** · **[Code of Conduct](CODE_OF_CONDUCT.md)** · **[Security & Privacy Policy](SECURITY.md)** · **[Changelog](CHANGELOG.md)**

---

## 💬 Community & Feedback

- **GitHub Discussions**: [Share custom optimization styles, request skins/music & ask questions](https://github.com/tomato-hug/sena-prompt-pet/discussions)
- **GitHub Issues**: [Submit reproducible bug reports & app-compatibility feedback](https://github.com/tomato-hug/sena-prompt-pet/issues)
- **QQ Group**: **`512365124`** (setup Q&A, custom prompt persona sharing & feedback)

---

## ☕ Support & Sponsor

Sena Prompt Pet is **Apache-2.0 open source, ad-free, and local-first** (your API keys never leave your own device).

If Sena's keyboard melodies brighten your coding sessions or one-hotkey prompt optimization saves you daily copy-pasting, feel free to buy the author a cup of hot cocoa via WeChat Pay or Alipay. All tips help cover Apple Developer notarization renewals and new character skin & soundscape assets. Supporters can leave their **GitHub ID / handle** in the payment note to be credited in [SPONSORS.md](SPONSORS.md) (anonymous optional).

<details>
<summary><b>👉 Expand WeChat Pay / Alipay QR Codes</b></summary>
<br>

| WeChat Pay | Alipay |
| :---: | :---: |
| <img src="docs/assets/sponsor/wechat-reward.png" width="220" alt="WeChat Pay QR"> | <img src="docs/assets/sponsor/alipay-reward.png" width="220" alt="Alipay QR"> |

</details>

---

## 🙏 Acknowledgments

- **Open-Source Inspiration**: Thanks to [ayangweb/BongoCat](https://github.com/ayangweb/BongoCat) and [liwenka1/bongo-cat-next](https://github.com/liwenka1/bongo-cat-next) for pioneering lightweight desktop companion patterns, and [LangGPT](https://github.com/langgptai/LangGPT) for structured persona prompt design inspiration.
- **Core Libraries**: Built with `Tauri v2`, `Rust`, `Tokio`, `Reqwest`, `React`, `TypeScript`, `Vite`, and `Lucide Icons`. See [SPONSORS.md](SPONSORS.md) for full acknowledgments.

---

## License

Source code is licensed under the [Apache License 2.0](LICENSE). Original character artwork, audio assets, and third-party dependencies remain subject to the terms documented in [NOTICE](NOTICE).
