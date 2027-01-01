<div align="center">

<img src="docs/assets/hero-banner.png" alt="Sena Prompt Pet — press Option+E, rough drafts become structured prompts" width="100%">

### The last mile between what you mean and what AI understands.

**No matter how smart models get, the first sentence is still written by a human.** That first sentence — the prompt — is the last mile between what you mean and what AI understands. **Sena Prompt Pet** owns that last mile: type a rough draft in any text field, press `⌥E`, and it becomes a structured, professional prompt right where you type. Then Sena stays by your input box, playing piano as you type.

[![Download for macOS](https://img.shields.io/badge/Download-macOS_DMG-0D9488?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/tomato-hug/sena-prompt-pet/releases/download/v2.3.1/SenaPromptPet_2.3.1_aarch64.dmg)
[![Download for Windows](https://img.shields.io/badge/Download-Windows_EXE-2563EB?style=for-the-badge&logo=data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0id2hpdGUiPjxwYXRoIGQ9Ik0zIDUuNWw4LTEuMXY3LjFIM3pNMTIuNSA0LjJMMjEgM3Y4LjVoLTguNXpNMyAxM2g4djcuMWwtOC0xLjF6TTEyLjUgMTNIMjF2OC41bC04LjUtMS4yeiIvPjwvc3ZnPg==&logoColor=white)](https://github.com/tomato-hug/sena-prompt-pet/releases/download/v2.3.1/SenaPromptPet_2.3.1_x64-setup.exe)
[![Watch the demo](https://img.shields.io/badge/▶_Watch-68s_Demo-FF0000?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/QXDlOvP1Ojg)
[![Bilibili demo](https://img.shields.io/badge/▶_Bilibili-Demo_Video-00A1D6?style=for-the-badge&logo=bilibili&logoColor=white)](https://www.bilibili.com/video/BV1HRkmzFExi)

[![Stars](https://img.shields.io/github/stars/tomato-hug/sena-prompt-pet?style=flat-square&color=F59E0B)](https://github.com/tomato-hug/sena-prompt-pet/stargazers)
[![Downloads](https://img.shields.io/github/downloads/tomato-hug/sena-prompt-pet/total?style=flat-square&color=0D9488&label=downloads)](https://github.com/tomato-hug/sena-prompt-pet/releases)
[![Latest release](https://img.shields.io/github/v/release/tomato-hug/sena-prompt-pet?style=flat-square&color=0D9488&label=release)](https://github.com/tomato-hug/sena-prompt-pet/releases/latest)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-6366F1?style=flat-square)](LICENSE)
[![CI](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/ci.yml)
[![Tauri v2](https://img.shields.io/badge/Tauri_v2-Rust_%2B_React-F59E0B?style=flat-square)](src-tauri/)
[![Discussions](https://img.shields.io/github/discussions/tomato-hug/sena-prompt-pet?style=flat-square&color=6366F1)](https://github.com/tomato-hug/sena-prompt-pet/discussions)

[English](README.md) · [简体中文](README.zh-CN.md) · [Website](https://sena.douqu.online/en/) · [Demo video](https://youtu.be/QXDlOvP1Ojg) · [Discussions](https://github.com/tomato-hug/sena-prompt-pet/discussions) · [Awesome Sena](https://github.com/tomato-hug/awesome-sena)

</div>

---

<div align="center">

<img src="docs/en/option-e-demo.gif" alt="Pressing Option+E turns a rough draft into a structured prompt in place" width="720">

*One hotkey, in place, with an 8-second undo. Works in Cursor, Claude Code, ChatGPT, Feishu and other supported fields.*

</div>

| ⌨️ One-Key Optimization | 🎹 Keyboard Piano | 🦊 Living Companion | 🔒 Privacy by Design |
| :--- | :--- | :--- | :--- |
| `⌥E` / `Alt+E` rewrites your draft in place — 9 expert personas + unlimited custom styles | Your typing rhythm plays 17 classical pieces note by note | 5 skins with signature dances, 6 personalities, 364 bilingual lines | Counts keystrokes, never logs keycodes; keys stay local, sent only to your chosen API |

---

## Why Sena exists: the last mile

Models keep getting smarter, but they still start from a human sentence. Everything downstream — reasoning, coding, generation — depends on how well that first sentence carries your intent. That gap between "what I mean" and "what the model understands" is the last mile of human–AI communication, and it is where most AI results are quietly lost.

Sena is built for exactly that mile. You keep talking the way you naturally talk; Sena turns it into a prompt with role, constraints and acceptance criteria — in place, in any app, with an 8-second undo. The better models get, the more this first sentence matters. Sena makes sure yours lands.

**Write a rough draft in a text field, then press `⌥E` on macOS or `Alt+E` on Windows to turn it into a structured AI prompt.**

Sena can write the result back into supported fields, such as a Cursor editor or a ChatGPT conversation. You can also work in a floating panel. Take the same nine built-in expert styles and your own custom styles from one app to the next. The desktop pet plays 17 pieces as you type and comes with five skins and six personalities.

```text
You type:
write me a login feature, make it secure, handle errors properly

With the Software Architecture style:
Implement a user login module: store passwords with bcrypt + per-user
salt; session via JWT (15-min access token + rotating refresh token);
unified API error handling distinguishing validation failures (400),
bad credentials (401), and account lockout (423 after 5 failed
attempts, 15-min lock). Add unit tests covering successful login,
wrong password, and lockout paths.
```

## Current releases and downloads

| Platform | Release | Installer |
| --- | --- | --- |
| macOS 13+ · Apple Silicon | v2.3.1 stable | [Download the Apple-notarized DMG](https://github.com/tomato-hug/sena-prompt-pet/releases/download/v2.3.1/SenaPromptPet_2.3.1_aarch64.dmg) |
| Windows 10 (1809+) / 11 · x64 | v2.3.1 stable | [Download the Windows installer (EXE)](https://github.com/tomato-hug/sena-prompt-pet/releases/download/v2.3.1/SenaPromptPet_2.3.1_x64-setup.exe) |

**Desktop v2.3.1** improves prompts for research, product decisions and code. When you ask Sena to “focus on price,” its new guidance favors comparing costs at the same usage level and discourages invented percentage targets. If a shortcut rewrite appears to change a key requirement, Sena keeps your draft intact. Click the bubble to compare, edit and copy the revision. [Full changelog](CHANGELOG.md)

Get the latest macOS and Windows installers from the [desktop download page](https://sena.douqu.online/en/).

---

## Product Showcase

<table>
  <tr>
    <th align="center">✨ Floating Prompt Optimizer · Official & Custom Personas</th>
    <th align="center">🎨 5 Switchable Skins · Each with a Signature Dance</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/assets/screenshots/optimizer-panel-en.png" width="420" alt="Sena floating prompt optimizer panel and auto-matched expert persona"></td>
    <td align="center"><img src="docs/assets/screenshots/skins-switcher.png" width="420" alt="Sena 5 switchable skins and privacy-first activity settings"></td>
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
| **Emotional Value & Joy** | Repetitive basic tap loops | Sterile forms with zero companionship | **Keyboard Music × Living Companion**: play 17 chromatic classical pieces as you type, paired with 5 skins, 6 personas & 364 bilingual lines |
| **Prompting Friction** | No prompt tools | Copy the draft, switch windows, then paste the result back | In supported fields, `⌥E` (macOS) or `Alt+E` (Windows) writes back the result. You have eight seconds to undo. |
| **Style Control & Fidelity** | — | Rigid templates; rewrites often drop URLs, code, or exact specs | **9 Official Expert Personas + Unlimited Custom Styles**, backed by a **Gated Zero-Drift Fidelity Pipeline** |
| **Cross-App & Cross-Session** | Static overlay unaware of active inputs | Custom instructions tied to one app or chat | Reuse the same expert styles across supported editors, desktop clients, and browser fields. |
| **Privacy & Key Security** | Intrusive hooks may log raw keycodes | Prompts & API keys hosted on third-party clouds | **De-identified by Design**: counts anonymous KPM via `AtomicU32` (zero keycode logging); keeps API keys only in the local config folder (obfuscated, sent only to the model API you configure). Since v2.2.1 the stable build includes the official free relay (100 optimizations/month, zero setup); BYOK remains free and unlimited. |

---

## Three Core Highlights

### 1. Emotional Value: Chromatic Keyboard Music & Living Companion

- **Turn Every Keystroke into Music**: Choose from four tactile/musical modes—**Crisp Pebble Switch**, **Classical Grand Piano**, **Celesta Music Box**, and **Floating Chord Flow**—performing **17 world-famous classical pieces** note-by-note in true chromatic pitch (adapts smoothly to 8–12 keys/sec bursts and resets cleanly after a 2s pause).
- **5 Handcrafted Skins**: Switch instantly between **Moonlit Academy**, **Celadon Cranes**, **Koi Lantern**, **Shanhai Star Atlas**, and **Berry Patissier** in Settings—each featuring tailored seamless outfits, grounded 2-tier credence desks & daises, a live 60fps spawn/despawn star cursor, and 9 domain-specific expert prop overlays.
- **Warm, Non-Intrusive Presence & Orthogonal Persona Engine**: Perches gently along your active input rim, strolls safely within desktop bounds, sips steaming tea with gentle steam-blow physics, and responds to zoned head-pats / cheek-pokes / tail-taps plus 3-hit combo cheers; ships with **6 temperament presets + 4 mountable micro-packs (Pomodoro Eye-Care, Late-Night Coder Shield, 24 Solar Terms Almanac, Guochao Elegance) totaling 364 bilingual (`zh-CN` / `en`) lines**, right-click-hold / tray quick switching, 1-hour speech mute, and `.senapack.json` pack sharing.

### 2. Zero-Friction AI Prompt Optimization: 1-Key Hotkey & Custom Styles

Refine prompts right where you work—no copy-pasting, no switching windows, and no polluting your active coding or chat thread:

```text
  [Type a rough draft in a supported editor or chat field]
                           │
            ┌──────────────┴──────────────┐
            ▼                             ▼
  macOS ⌥E / Windows Alt+E         macOS ⌥Space / Windows Alt+S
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

- **Reuse styles across apps.** Apply the same expert style in an editor or a browser chat. If the field does not support in-place editing, open the floating panel and copy the result.
- **Terminal CLI Safety Isolation**: Actively excludes terminal emulators (Terminal, iTerm2, PTY CLIs) from automatic rim-attachment and keystroke write-back to prevent accidental shell command execution.

---

## Platform support

| Platform | How to use Sena |
| --- | --- |
| **macOS** | Sena can perch beside and rewrite text in fields that support Accessibility. Press `⌥Space` to open the floating panel. The release workflow checks the disk image and the app inside the updater archive with Gatekeeper. |
| **Windows** | Press `Alt+E` in fields that support UI Automation. For custom controls or elevated windows, use the floating panel and copy the result. |
| **Web workbench** | Run the prompt optimizer locally in a macOS, Windows, or Linux browser to try the skins and typing sounds. See the commands below. |
| **Other native platforms** | Linux desktop support is planned. iOS work is at the shared-core stage. |

---

## 3-Minute Quick Start

### First launch

On desktop, the setup wizard walks you through connecting DeepSeek or another OpenAI-compatible model and trying your first prompt.

- **macOS** — Open the DMG, drag Sena into Applications, and launch it from there. Grant Accessibility permission when prompted to use input-field tracking or in-place rewriting.
- **Windows** — Run the EXE to install Sena for the current user. Press `Alt+S` or click the tray icon to open the optimizer.

If you have desktop v2.1.5 through v2.1.9, choose **Check for updates** in the app. For v2.1.4 and earlier, install the current desktop package over your existing copy once.

### Run the web workbench from source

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
public/sprites/        WebP sprite sheets for all 5 built-in skins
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
- **QQ group `512365124`** for setup questions, custom styles, and previews of new skins and music packs.
- If Sena saves you time, a ⭐ helps others find it. We’re aiming for 50 stars before our Product Hunt launch.

---

## ☕ Support & Sponsor

Sena Prompt Pet is **Apache-2.0 licensed and ad-free**. It stores your model API key on your device and sends it to the API service you choose when it makes a model request.

If Sena's keyboard melodies brighten your coding sessions or one-hotkey prompt optimization saves you daily copy-pasting, a ⭐ on GitHub is the best support right now — it helps more people find the project. Tips via WeChat Pay / Alipay are available in the [Chinese README](README.zh-CN.md).

---

## 🙏 Acknowledgments

- **Open-Source Inspiration**: Thanks to [ayangweb/BongoCat](https://github.com/ayangweb/BongoCat) and [liwenka1/bongo-cat-next](https://github.com/liwenka1/bongo-cat-next) for pioneering lightweight desktop companion patterns, and [LangGPT](https://github.com/langgptai/LangGPT) for structured persona prompt design inspiration.
- **Core Libraries**: Built with `Tauri v2`, `Rust`, `Tokio`, `Reqwest`, `React`, `TypeScript`, `Vite`, and `Lucide Icons`. See [SPONSORS.md](SPONSORS.md) for full acknowledgments.

---

## License

Source code is licensed under the [Apache License 2.0](LICENSE). Original character artwork, audio assets, and third-party dependencies remain subject to the terms documented in [NOTICE](NOTICE).

## Privacy & Community Skin Packs (`.sena-skin`)

- **Privacy Guarantee**: Official free relay streams in memory with **zero prompt text logging**; Bring-Your-Own-Key connects directly to your provider without touching our servers.
- **Community Skin Packs**: Import custom character skins via **Settings -> Companion -> Import Skin Pack (`.sena-skin`)** (transparent sprite frames + `manifest.json`, zero code execution; see [`docs/sena-skin-spec.md`](docs/sena-skin-spec.md)).
