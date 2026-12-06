# Sena · Prompt Optimizer (Sena Prompt Pet)

[简体中文](README.md) | English · [Downloads](#current-releases-and-downloads)

[![CI](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/ci.yml)
[![Windows Native](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/windows.yml/badge.svg?branch=main)](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/windows.yml)
[![Release Updates](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/release-updater.yml/badge.svg)](https://github.com/tomato-hug/sena-prompt-pet/actions/workflows/release-updater.yml)
[![Desktop release](https://img.shields.io/github/v/release/tomato-hug/sena-prompt-pet?label=Desktop&color=0D9488)](https://github.com/tomato-hug/sena-prompt-pet/releases/latest)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-0D9488.svg)](LICENSE)
[![Tauri v2](https://img.shields.io/badge/Tauri_v2-Rust_%2B_React-F59E0B.svg)](src-tauri/)
[![Skins & Music](https://img.shields.io/badge/Companion-4_Skins_%2B_17_Piano_Pieces-6366F1.svg)](#1-emotional-value-chromatic-keyboard-music--living-companion)
[![Discussions](https://img.shields.io/github/discussions/tomato-hug/sena-prompt-pet?color=6366F1)](https://github.com/tomato-hug/sena-prompt-pet/discussions)

**Write a rough draft in a text field, then press `⌥E` on macOS or `Alt+E` on Windows to turn it into a structured AI prompt.**

Sena can write the result back into supported fields, such as a Cursor editor or a ChatGPT conversation. You can also work in a floating panel. Take the same nine built-in expert styles and your own custom styles from one app to the next. The desktop pet plays 17 pieces as you type and comes with four skins and six personalities.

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
| macOS 13+ · Apple Silicon | v2.1.10 stable | [Download the Apple-notarized DMG](https://github.com/tomato-hug/sena-prompt-pet/releases/download/v2.1.10/SenaPromptPet_2.1.10_aarch64.dmg) |
| Windows 10 (1809+) / 11 · x64 | v2.1.10 stable | [Download the Windows installer (EXE)](https://github.com/tomato-hug/sena-prompt-pet/releases/download/v2.1.10/SenaPromptPet_2.1.10_x64-setup.exe) |
| Android 8.0+ · arm64-v8a / x86_64 | v2.1.10-mobile.2 preview | [Download the signed APK](https://github.com/tomato-hug/sena-prompt-pet/releases/download/v2.1.10-mobile.2/SenaPromptPet_2.1.10-mobile.2_release-signed.apk) · [Scan the QR code on your phone](https://github.com/tomato-hug/sena-prompt-pet/releases/tag/v2.1.10-mobile.2) |

**Desktop v2.1.10** puts frequently used expert styles on the first row of the optimizer. You can pin up to three. Right-click Sena twice to fold her into a small star, then twice again to wake her. Keep typing and three little foxes will peek out one by one. [Full changelog](CHANGELOG.md)

For future releases, bookmark the [desktop download page](https://tomato-hug.github.io/sena-prompt-pet/) or the [latest Android preview APK](https://github.com/tomato-hug/sena-prompt-pet/releases/download/mobile-latest/SenaPromptPet-Android-latest.apk).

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
| **Prompting Friction** | No prompt tools | Copy the draft, switch windows, then paste the result back | In supported fields, `⌥E` (macOS) or `Alt+E` (Windows) writes back the result. You have eight seconds to undo. |
| **Style Control & Fidelity** | — | Rigid templates; rewrites often drop URLs, code, or exact specs | **9 Official Expert Personas + Unlimited Custom Styles**, backed by a **Gated Zero-Drift Fidelity Pipeline** |
| **Cross-App & Cross-Session** | Static overlay unaware of active inputs | Custom instructions tied to one app or chat | Reuse the same expert styles across supported editors, desktop clients, and browser fields. |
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
| **Android preview** | Select text in an app that offers Android’s text-selection menu and tap **✦ 星奈优化**, or share text to Sena. You can also enable the floating star or the companion keyboard in the workbench. |
| **Web workbench** | Run the prompt optimizer locally in a macOS, Windows, or Linux browser to try the skins and typing sounds. See the commands below. |
| **Other native platforms** | Linux desktop support is planned. iOS work is at the shared-core stage. Android is the current public mobile build. |

---

## 3-Minute Quick Start

### First launch

On desktop, the setup wizard walks you through connecting DeepSeek or another OpenAI-compatible model and trying your first prompt.

- **macOS** — Open the DMG, drag Sena into Applications, and launch it from there. Grant Accessibility permission when prompted to use input-field tracking or in-place rewriting.
- **Windows** — Run the EXE to install Sena for the current user. Press `Alt+S` or click the tray icon to open the optimizer.
- **Android** — Install the signed APK and enter your model API key in the workbench. Try a draft there first. Then select text in a compatible app and tap **✦ 星奈优化**. The update button in the upper-right corner of the workbench checks for new versions.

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
public/sprites/        WebP sprite sheets for all 4 built-in skins
docs/                  Companion persona spec, UI design docs, screenshots & sponsor assets
scripts/               Sprite/SFX bakers, Minisign manifest generator & release helpers
tests/                 Automated tests for companion engine, preprocessing fidelity & interactions
```

- **[Companion Behavior, Data Contracts & 108 Bilingual Lines](docs/companion-persona.md)** · **[Character & UI Design Spec](docs/design/character-and-ui-spec.md)** · **[Motion & Visual Polish Spec](docs/design/motion-and-visual-polish-spec.md)**
- **[Contributing](CONTRIBUTING.md)** · **[Code of Conduct](CODE_OF_CONDUCT.md)** · **[Security & Privacy Policy](SECURITY.md)** · **[Changelog](CHANGELOG.md)**
- [Android source for the published preview](https://github.com/tomato-hug/sena-prompt-pet/tree/v2.1.10-mobile.2/android)

---

## 💬 Community & Feedback

- **GitHub Discussions**: [Share custom optimization styles, request skins/music & ask questions](https://github.com/tomato-hug/sena-prompt-pet/discussions)
- **GitHub Issues**: [Submit reproducible bug reports & app-compatibility feedback](https://github.com/tomato-hug/sena-prompt-pet/issues)
- **QQ group `512365124`** for setup questions, custom styles, and previews of new skins and music packs.
- If Sena saves you time, a ⭐ helps others find it. We’re aiming for 50 stars before our Product Hunt launch.

---

## ☕ Support & Sponsor

Sena Prompt Pet is **Apache-2.0 licensed and ad-free**. It stores your model API key on your device and sends it to the API service you choose when it makes a model request.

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
