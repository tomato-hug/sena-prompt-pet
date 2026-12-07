# `.sena-skin` 角色皮肤包格式规范 (v1.0)

本规范定义 **星奈 (SenaPromptPet)** 社区自定义角色皮肤包（`.sena-skin`）的文件结构、`manifest.json` 字段定义、画布像素规格与安全红线，可直接作为社区投稿规范同步至 `tomato-hug/awesome-sena` 皮肤与角色库。

## 1. 文件本质与目录结构

`.sena-skin` 本质上是一个标准的 **ZIP 压缩归档文件**（仅后缀命名为 `.sena-skin`，支持 `Store (0)` 与 `Deflate (8)` 压缩方式）。包内仅允许包含 **1 个 `manifest.json`** 与 **透明背景 PNG 序列帧图片**，不执行任何代码。

支持以下 **两种等价目录布局**（社区画师可任选其一，也可在同一皮肤包内按动作混用）：

### 方式 A：横向序列帧条带模式（推荐，体积更小、加载更快）

每个动作对应一张横向拼接的透明 PNG 条带 `clips/<动作名>.png`：

```text
celadon-cranes.sena-skin (ZIP)
├── manifest.json
├── preview.png                  # 可选，360×440 透明预览立绘
└── clips/
    ├── idle_loop.png            # 24 帧横向拼接 -> 8640×440 RGBA PNG
    ├── typing_loop.png          # 16 帧横向拼接 -> 5760×440 RGBA PNG
    ├── thinking_loop.png        # 16 帧横向拼接 -> 5760×440 RGBA PNG
    ├── peeking_loop.png         # 24 帧横向拼接 -> 8640×440 RGBA PNG
    └── ...                      # 其余动作条带（共 58 组标准动作）
```

### 方式 B：逐帧独立透明 PNG 序列模式（适合 Live2D / Spine / Aseprite 逐帧直出）

每个动作放在 `frames/<动作名>/` 文件夹下，按帧序号递增命名（客户端导入时自动在内存中校验并合成标准条带）：

```text
celadon-cranes.sena-skin (ZIP)
├── manifest.json
└── frames/
    ├── idle_loop/
    │   ├── 00.png               # 360×440 RGBA PNG
    │   ├── 01.png               # 360×440 RGBA PNG
    │   └── ...
    └── ...
```

## 2. 画布与像素规格（与内置 Retina `@2x` 完全对齐）

| 参数 | 规格要求 | 说明 |
| :--- | :--- | :--- |
| 单帧像素尺寸 | **`360 × 440 px`** | 对应桌面逻辑画布 `180 × 220 pt` 的 `@2x` Retina 高清采样 |
| 横向条带尺寸 | **`(360 × frames) × 440 px`** | 第 `i` 帧（从 `0` 开始）位于 `x = i * 360`、`y = 0` |
| 图像编码 | **PNG（必须含 Alpha 透明通道）** | `IHDR` 色彩类型须为 `RGBA (6)`、`Grayscale+Alpha (4)` 或含 `tRNS` 透明通道；拒绝纯不透明底色 RGB 图 |
| 角色脚底基准线 | 建议落在 `y = 392 ~ 416 px` 区间 | 确保桌面站立、漫步与拖拽落地阴影自然贴合 |
| 窗沿探头基准线 | `peeking_*` 动作建议下沿落在 `y = 436 ~ 440 px` | 确保吸附在外部输入框上沿时手臂自然搭在边框上 |

## 3. `manifest.json` 字段规范

`manifest.json` 必须为 UTF-8 编码的合法 JSON 对象：

```json
{
  "schemaVersion": 1,
  "id": "celadon-cranes",
  "name": "天青云鹤 · 示例包",
  "nameEn": "Celadon Cranes (Sample)",
  "author": "Sena Studio",
  "version": "1.0.0",
  "description": "宋韵汝窑天青釉色国风示例皮肤包，包含完整 58 组动作透明 PNG 序列帧。",
  "license": "CC-BY-4.0",
  "accent": "#5A9AA8",
  "swatches": ["#88B9C3", "#F4EFE4", "#C89B54"],
  "fps": 10,
  "frameWidth": 360,
  "frameHeight": 440,
  "clips": {
    "idle_loop": { "frames": 24, "fps": 10, "loop": true, "file": "clips/idle_loop.png" },
    "typing_loop": { "frames": 16, "fps": 22, "loop": true, "file": "clips/typing_loop.png" }
  }
}
```

### 必填与可选字段说明

| 字段 | 必填 | 类型与约束 | 说明 |
| :--- | :---: | :--- | :--- |
| `id` | 是 | `string` (`^[a-z0-9][a-z0-9_-]{1,47}$`) | 唯一标识符，不可占用内置保留 ID（`classic`、`qingci`、`jinli`、`shanhai`、`patissier`） |
| `name` | 是 | `string` (1～40 字符) | 皮肤中文或主显示名称 |
| `nameEn` | 否 | `string` (1～60 字符) | 英文界面下的显示名称 |
| `author` | 是 | `string` (1～48 字符) | 创作者署名（展示在设置页皮肤卡片底部） |
| `version` | 是 | `string` (`x.y.z` SemVer) | 版本号，重复导入同 `id` 皮肤包时支持无缝覆盖更新 |
| `fps` | 否 | `number` (`1 ~ 60`，默认取标准动作表帧率) | 全局默认播放帧率，可被单个动作的 `clips.<name>.fps` 覆盖 |
| `frameWidth` | 否 | `number`（固定 `360`） | 若填写必须等于 `360` |
| `frameHeight` | 否 | `number`（固定 `440`） | 若填写必须等于 `440` |
| `accent` | 否 | `#RRGGBB` | 设置页选中态高亮主题色 |
| `swatches` | 否 | `string[1..3]` (`#RRGGBB`) | 设置页皮肤卡片展示的三色圆点 |
| `clips` | 是 | `Record<ClipName, ClipEntry>` | 动作清单；**必须至少提供 `idle_loop`** |

### 缺省动作自动回退机制

- **全量精修包（58 动作）**：提供全部 58 组标准动作（如官方示例包 `examples/skins/celadon-cranes.sena-skin`），星奈在打字、探头、跳舞、施法、休憩等全部状态下均播放专属动画。
- **轻量入门包（最低 1～8 核心动作）**：只要提供 `idle_loop`（推荐同时提供 `typing_loop`、`thinking_loop`、`happy_loop`、`peeking_loop`、`sleepy_loop`、`walk_loop`、`dancing_loop`），未单独提供的过渡动作会自动回退至主循环或 `idle_loop`。

## 4. 标准 58 动作清单参考（与 `CLIP_MANIFEST` 完全对齐）

| 分类 | 动作 ID (`clip`) | 默认帧数 | 默认 FPS | 循环 (`loop`) |
| :--- | :--- | :---: | :---: | :---: |
| 待机与守候 | `idle_loop` / `waiting_perk_loop` / `fidget_single` | 24 / 24 / 16 | 10 / 10 / 14 | `true` / `true` / `false` |
| 睡眠与苏醒 | `sleepy_start` / `sleepy_loop` / `sleepy_end` / `sleepy_pop_wake_single` | 6 / 24 / 6 / 18 | 20 / 8 / 26 / 16 | `false` / `true` / `false` / `false` |
| 敲击伴奏 | `typing_start` / `typing_loop` / `typing_end` | 6 / 16 / 6 | 28 / 22 / 26 | `false` / `true` / `false` |
| 心流劲舞与回气 | `typing_to_dancing` / `peeking_to_dancing` / `dancing_start` / `dancing_loop` / `dancing_end` | 6 / 6 / 6 / 32 / 6 | 24 / 24 / 24 / 18 / 24 | 仅 `dancing_loop` 为 `true` |
| 心流劲舞与回气 | `typing_to_cooldown` / `dancing_to_cooldown` / `cooldown_loop` / `cooldown_end` | 5 / 6 / 12 / 5 | 24 / 24 / 18 / 24 | 仅 `cooldown_loop` 为 `true` |
| 窗沿吸附 | `peeking_start` / `typing_to_peeking` / `peeking_end` | 8 / 6 / 7 | 24 / 26 / 24 | `false` |
| 窗沿吸附 | `peeking_loop` / `peeking_listen_loop` / `peeking_rest_loop` / `peeking_magic_loop` | 24 / 24 / 24 / 24 | 8 / 8 / 8 / 18 | `true` |
| 浏览、思考与庆祝 | `browsing_start` / `browsing_loop` / `browsing_end` | 6 / 16 / 6 | 24 / 14 / 28 | 仅 `browsing_loop` 为 `true` |
| 浏览、思考与庆祝 | `thinking_start` / `thinking_loop` / `thinking_end` / `thinking_to_happy` | 6 / 16 / 6 / 5 | 24 / 20 / 24 / 24 | 仅 `thinking_loop` 为 `true` |
| 浏览、思考与庆祝 | `happy_start` / `happy_loop` / `happy_end` | 6 / 16 / 6 | 24 / 20 / 24 | 仅 `happy_loop` 为 `true` |
| 魔法施放 | `magic_cast_start` / `magic_cast_loop` / `magic_cast_end` / `magic_cast_to_happy` | 6 / 20 / 6 / 5 | 24 / 20 / 24 / 24 | 仅 `magic_cast_loop` 为 `true` |
| 拖拽与漫步 | `lifted_start` / `lifted_loop` / `land_bounce` | 4 / 16 / 8 | 24 / 18 / 24 | 仅 `lifted_loop` 为 `true` |
| 拖拽与漫步 | `walk_start` / `walk_loop` / `walk_end` | 4 / 16 / 5 | 24 / 18 / 24 | 仅 `walk_loop` 为 `true` |
| 抚摸与小动作 | `pat_single` / `poke_cheek_single` / `tail_flick_single` / `dizzy_single` / `combo_cheer_single` | 14 / 16 / 16 / 18 / 20 | 22 / 18 / 18 / 16 / 18 | `false` |
| 抚摸与小动作 | `edge_peek_single` / `inspire_nod_single` / `wave_hello_single` / `stretch_break_single` / `sip_cocoa_single` / `groom_ear_single` / `console_concern_single` | 20 / 16 / 24 / 28 / 36 / 22 / 24 | 15 / 18 / 16 / 14 / 14 / 14 / 14 | `false` |

## 5. 安全红线（客户端导入器硬性校验）

星奈皮肤导入器（`src/shared/skinPackStore.ts`）在本地浏览器沙箱内执行严格静态验证：

1. **纯静态资源，零代码执行**：包内仅允许 `manifest.json`、透明 `.png` 图像与纯文本说明文件，包含任何脚本或可执行二进制后缀的压缩包会被直接拦截。
2. **路径与链接隔离**：拒绝任何相对上级路径跳转、绝对路径或符号链接归档项。
3. **体积、校验和与帧尺寸护栏**：单包上限 `120 MB`、解压总字节上限 `240 MB`、归档条目数上限 `2000`、单动作帧数范围 `1..64`，并逐项核验 `CRC32` 与 PNG `IHDR` 真实像素宽高，损坏或尺寸不符的皮肤包会返回精确到动作与帧的中文/英文可读报错。

## 6. 打包工具与官方示例包

仓库内置打包工具 `scripts/pack_sena_skin.mjs` 与官方示例皮肤包 `examples/skins/celadon-cranes.sena-skin`：

```bash
# 重新生成官方示例 .sena-skin 皮肤包
node scripts/pack_sena_skin.mjs

# 应用内体验路径：打开星奈面板 -> 设置 -> 桌宠外观 -> 「导入皮肤包 (.sena-skin)」
# 选择 examples/skins/celadon-cranes.sena-skin 即可导入切换
```
