# 更新日志 / Changelog

本项目遵循语义化版本（Semantic Versioning）管理，记录每个稳定里程碑的核心演进。

---

## [2.2.1] — 智能匹配角色路由准入门禁修复、官方免费中转零配置客户端内置与五套皮肤正式版回归

- **智能匹配角色路由准入门禁与多模态任务保护（`prompt_preprocess.rs` / `prompt_engine.rs` / `promptPreprocess.ts` / `promptService.ts`）**：修复 `v2.2.0` 在「智能匹配（Auto）」模式下将包含「抖音宣传视频制作、代码仓库/URL 吸收理解、参考视频剪辑风格/配乐/配音模仿」等协作指令诉求误判至 `video_generator`（AI 生视频直投模式）的问题；新增 Stage 0 生成式媒体排除门禁、对话型自动匹配系统提示词隔离与后置 `@role:` 回退护栏，同时在 `extract_must_keep_tokens` 中完整保留带中文弯引号包裹的 `https?://` 链接（不影响手动显式点选 `AI 生图` / `AI 生视频` 或纯 Sora/可灵/Midjourney 画面直投提示词）。
- **正式版内置官方免费中转客户端与全链路配额同步（`promptService.ts` / `prompt_engine.rs` / `magic_optimizer.rs` / `PromptOptimizerPanel.tsx` / `OnboardingWizard.tsx`）**：开箱默认启用免注册官方免费中转通道（单设备每月 100 次、零文本留存，随时可一键切换自带 DeepSeek / OpenAI 兼容 / 本地 Ollama 接口免费无限使用）；打通 Tauri 原生桌面端与 `⌥E` / `Alt+E` 魔法快捷键的 `X-Sena-Quota-*` 实时配额头解析、耗尽状态快照同步与温和切换引导，并将快捷键 BYOK DeepSeek 默认模型统一对齐至 `deepseek-flash`。
- **双源自动更新清单与五套重绘皮肤全量回归（`docs/updates/latest-stable.json` / `docs/updates/latest.json` / `app_updater.rs`）**：五套二头身重绘皮肤（含第 5 套「草莓甜心 Berry Patissier」）及专属器物与热门舞随 `v2.2.1` 正式回归；同步升级 `latest-stable.json` 与 `latest.json` 双通道签名更新清单，并将官方自定义域名 `sena.douqu.online` 纳入更新器可信发布页白名单。

## [2.2.0] — 二头身站姿与五套专属道具全量重构、新增第 5 套「草莓甜心」皮肤、V6 头颈肩腰一体热门舞、9 大专家精绘换装与幼狐三姐妹差异化升级

- **2.0 二头身自然站姿与五套皮肤独立定制服饰/器物重构（`bake_sprites.mjs` / `skin_props_and_outfits_v2.mjs`）**：移除旧版手办圆盘底座，升级为柔和透明接触投影与自然微内八站姿；统一重绘紧凑斗篷式短上衣与圆弧郁金香花苞裙，并为全部 5 套皮肤各自定制专属伴读典籍、下午茶品饮器物、施法灵杖与扒边伴写乐器/键盘（共 `5 × 58 = 290` 条 Retina `@2x` WebP 动作序列帧）。
- **新增第 5 套高反差法式多巴胺皮肤「草莓甜心 Berry Patissier」（`petSkin.ts` / `skin_looks.mjs` / `packs.ts`）**：草莓奶昔粉挑染双耳与狐尾、斜戴马卡龙粉甜点师迷你贝雷帽与奶油草莓花发夹、可可咖啡师马甲配雪白荷叶前襟与草莓红蝴蝶结娃娃领、双草莓刺绣蕾丝半身围裙；配套心形锁扣食谱手账、鲜莓雪顶芭菲杯、玫瑰金双翼打蛋器魔杖、焦糖华夫三色巧克力键帽键盘，以及 `pack.skin_patissier` 烘焙台词微包（推荐联动「元气学妹」）。
- **V6 头-颈-肩-腰-裙一体前向动力学（Connected Spine FK）五支专属热门舞（`skin_props_and_outfits_v2.mjs` / `senaFaceRig.json` / `senaExpression.ts`）**：实装星月《叮叮当当舞 See Tình》、青瓷《极乐净土·惊鸿扇舞》、锦鲤《科目三·丝滑摇花手》、山海《星轨手势舞+拢耳轻跳》、草莓甜心《可爱抱歉舞 Kawaikute Gomen》五套独立 32 帧编舞；以颈根枢轴 `P_neck`（`0.0000px` 横滑误差）与上下衣裙共享腰枢消除头身分离与切帧跳头，微凹领窝露出纤巧脖颈并令侧发自然搭肩。
- **9 大专家角色头饰与悬浮道具精绘升级（`expertOverlay.ts`）**：统一对齐 `#3A2E44` 深暖紫灰描边与多层渐变体积光影，新增跨 5 套皮肤自带发饰的 `openSide` 智能左右避让与兽耳外廓麦克风夹持解剖修正。
- **连续打字彩蛋「雪团子幼狐三姐妹」差异化人设重制（`bake_fox_sisters.mjs` / `fox_sisters_atlas.webp`）**：大妹星小绯（心形呆毛 `♡` + 星星鼻贴 + 小虎牙 + 草莓大福）、二妹星小雪（斜分刘海 + 学院双蝴蝶结 + 圆框金丝眼镜与泪痣 + 摊开迷你词典）、三妹星小璃（一立一垂软萌折耳 + 星星绒球睡帽 + 幻彩瞌睡鼻泡破泡动效 + 小云朵抱枕）。

## [2.1.10] — 专业角色常用单排架构、暖瓷质感微交互升级、星星休眠与雪团子三幼狐彩蛋

- **专业角色「常用单排 + 14 天 Frecency + 面板内更多浮层」改造（`roleShelf.ts` / `PromptOptimizerPanel.tsx`）**：首屏固定单行展示 `✦ 智能匹配` + 冷启动默认「架构编程 / 通用专家」+ 右侧双色微点预览 `更多 +7 ▾`（拉宽面板至 `>= 468px` 自动释放第 3 个动态槽位）；内置 14 天指数半衰期本地 Frecency 自适应排序（仅统计显式非 `auto` 选择、会话内冻结席位零跳位、`1.5` 分迟滞防抖）、最多 3 枚图钉手动置顶、非常用已选角色动态临时回显槽位，以及 `Esc` 优先收起的面板内锚定限高浮层。
- **提示词优化框暖瓷质感与微交互专项打磨（`theme.css` / `PromptOptimizerPanel.tsx`）**：升级三阶暖瓷表面系统与 OKLab 动态角色令牌（保障全 9 类专家色在亮底上对比度 `>= 4.5:1` 且无跨色相混浊渐变），统一同心圆角（`18 / 12 / 8 / 999px`）、五阶字号排版与外围防裁切阴影；实装零 `transition: all` 弹簧物理反馈、`Copy ↔ Check` 双图标微模糊叠化、流式生成三行微光骨架屏与呼吸光标，以及 `@media (prefers-reduced-motion)` 无障碍降级守卫。
- **AI 生图与 AI 生视频角色「单语直投 · 零二次编辑 · 严禁误答」对齐（`personas.ts` / `prompt_engine.rs` / `magic_optimizer.rs`）**：移除中文输入时强制追加的 `Prompt (EN):` 双语重复块与 `Negative Prompt:` 独立标签行（改为正向画质与结构稳定性约束，适配 Midjourney、Flux、Sora、可灵、即梦、GPT Image 等单框引擎一键直投），禁止未声明时擅自补充 `--ar 16:9` 参数，并补齐疑问句输入防误答护栏。
- **微光星星休眠模式与雪团子三幼狐打字彩蛋重制（`senaDormantMode.ts` / `foxSistersEasterEgg.ts` / `window_manager.rs`）**：支持双击右键将星奈收拢为无遮挡微光四角呼吸星（下部透明区域鼠标物理穿透，再次双击右键唤醒）；重绘软赛璐璐糯米团子风「雪团子三幼狐（绯团、琥珀、雪见）」精灵图集，对齐星奈深暖可可描边、双高光宝石瞳与柔和腮红视觉规范。
- **零遥测本地应用内 GitHub Star 轻量引导（`user_settings.rs` / `PetWindowApp.tsx` / `PromptOptimizerPanel.tsx`）**：纯本地计数触发（累计成功优化 10 次，或安装满 7 天且累计优化 3 次，且空闲满 3 秒），最多展示 3 次并严守 7 天冷却与永久关闭状态。

## [2.1.9] — macOS 安装包通过 Apple 公证

- Apple Silicon 版使用 Developer ID Application 证书签名。打开 DMG，将星奈拖入「应用程序」即可启动。
- 安装镜像和应用都附有 Apple 公证票据。发布流程会挂载 DMG，并解开自动更新包，分别检查应用签名与 Gatekeeper 评估结果。

## [2.1.8] — 首登引导改版：以「第一次用成功」为目标；第二轮稳定性修复与说明更正

- **首登引导改版（`OnboardingWizard.tsx` / `PromptOptimizerPanel.tsx` / `userPreferences.ts`）**：流程改为 欢迎 → 连接模型 → 先试一次 → 授权（仅 macOS）→ 音效，先让用户看到改写效果，再请求辅助功能权限。
  - 欢迎页三个入口：有 Key / 还没有 Key（三步获取 DeepSeek Key 的指引）/ 自己去设置里配。
  - 粘贴完整 Key 后自动测一次连接（只发一个 token），通过后自动进入下一步。
  - 「先试一次」固定用通用角色 + 直出，只对这一次生效；结果出来后再解释直出/思辨与 ⌘/Ctrl+D 切换。
  - 授权页说明 `⌥E` 为什么需要辅助功能权限，授权后自动打勾。
  - 音效页加一键静音，并说明只感知按键事件、不记录按了哪个键。
- **跳过不再等于永久不提醒**：还没连上模型时，启动时最多每 7 天自动重开一次引导；没配密钥就点生成或按 `⌥E / Alt+E` 时，只弹出「填密钥」一步，测通后回到原输入。已经用过 `⌥E` 或已配好模型的用户不受影响。
- **激活记录只存本机（`user_settings.rs` / `lib.rs`）**：新增 `keyVerifiedAtMs` / `firstOptimizeAtMs` / `lastReminderAtMs`，只写本机偏好文件，不上传；旧配置文件可正常加载。设置页「新手引导」显示待办清单。
- **优化面板不再并发出两路结果（`PromptOptimizerPanel.tsx`）**：`⌘/Ctrl+Enter` 不受按钮禁用约束，此前可同时发起两次请求，两路流式输出会交错拼进同一个结果框。
- **`⌥E / Alt+E` 不再误报「已复制」（`magic_optimizer.rs`）**：原位回写失败后改写剪贴板；剪贴板也写入失败时，如实提示结果未写入、原输入框未改动。
- **macOS 更新不再白下载（`app_updater.rs`）**：不在 `.app` 包内运行时，下载前即提示前往发布页，不再下载完整安装包后才失败。
- **说明更正**：README、下载页与首登引导中「密钥存系统钥匙串 / 凭据管理器、零明文」的描述改为实际情况——默认保存在本机配置目录（混淆存储，并非加密），只发送给你配置的模型接口；去掉了 Intel 支持的说法（目前只提供 Apple Silicon 版）。

## [2.1.7] — 稳定性与隐私修复：快捷键回滚、撤回防丢失、Windows Alt+E 不再读取旧剪贴板、更新页链接校验

- **Windows `Alt+E` 隐私修复（`windows_native.rs` / `magic_optimizer.rs`）**：UI Automation 读不到输入框文字时，不再直接读取剪贴板里与当前输入框无关的旧内容（可能是刚复制的密码）。改为与 macOS 一致：先等快捷键松开，完整备份剪贴板所有格式，在输入框内发送 `Ctrl+A` / `Ctrl+C` 读取当前文字，随后在无人改动剪贴板的前提下原样还原。剪贴板被占用、无法备份时不动剪贴板，并明确提示。
- **快捷键修改失败不再连带失效（`lib.rs`）**：把面板快捷键或 `⌥E / Alt+E` 改成被占用或非法的组合时，自动恢复原组合；此前原快捷键会失效到重启。
- **撤回不再丢失原文（`magic_optimizer.rs`）**：撤回时写剪贴板失败，会保留原文并恢复撤回状态，可以再次撤回；此前原文丢失，却仍提示「已复制回剪贴板」。
- **API Key 保存失败如实报错（`user_settings.rs`）**：凭据写盘失败不再被忽略；此前设置页显示保存成功，重启后 Key 丢失。
- **深度模式长输出不再被截断（`prompt_engine.rs`）**：60 秒整单超时改为「45 秒无新数据」判定卡死，另设 300 秒上限。
- **更新器「手动下载」链接校验（`app_updater.rs`）**：经第三方 GitHub 加速代理取到的更新清单未签名，其中的 `fallbackBrowserUrl` 现在只接受官方 GitHub 仓库 / Pages 页面或自建镜像的同源页面，防止被篡改为钓鱼页。
- **说明**：Windows「移动鼠标误触发琴音」已于 2.1.4 修复；在「以管理员身份运行」的窗口内打字不触发琴音属于预期行为。2.1.4 及更早版本因更新签名密钥已于 2.1.5 轮换，需要手动下载安装一次，之后可自动更新。

## [2.1.4] — Windows 移动鼠标误触发按键音紧急热修复与键鼠信号物理级隔离

- **根除 Windows 移动鼠标/高回报率鼠标亚像素报告/滚轮误触发琴音（`windows_native.rs`）**：彻底移除 `read_keydown_counter()` 中基于无设备类型区分 `GetLastInputInfo` 的 `UIPI_FALLBACK_PULSES` 回路（此前在 8ms 采样窗内慢速移动鼠标 `< 2px`、1000Hz 游戏鼠标亚像素移动或滚轮滚动时会更新 `LASTINPUTINFO.dwTime` 并误计为按键脉冲）；改为纯锁无关原子直读物理硬件 `RIM_TYPEKEYBOARD` 按键事件，并显式过滤鼠标虚拟键码（`VK_LBUTTON..=VK_XBUTTON2`）与修饰键；鼠标浏览与移动计数改由独立 `RIM_TYPEMOUSE` 硬件通道提供。同步复核确认 macOS 版采用内核独立 `kCGEventKeyDown (10)` 硬件计数器，完全不受鼠标移动影响。

## [2.1.3] — AI 生图与生视频「零元指令污染」直投协议、参数光学保真与纯画面运镜路由升级（Windows / macOS 双端同步）

- **生图/生视频「纯画面与时空运镜直投输出协议」（`prompt_engine.rs` / `promptService.ts`）**：针对 `image_generator`（Midjourney、Flux、SDXL、即梦、可灵图像、Imagen、GPT Image、ComfyUI）与 `video_generator`（Sora、Runway、Kling 可灵、即梦 Seedance、Wan 万相、Veo、海螺、Vidu）实装专属直投编译协议与智能匹配双轨分流规则，彻底剔除 `# 角色设定 / # 核心任务 / # 输出规范` 对话型标题与 `# 推进与决策协议` 尾缀对 Diffusion / DiT 文本编码器词权重的污染；中文输入默认输出高密度中文提示词 + `Prompt (EN):` 英文提示词 + `Negative Prompt:` 负向排除项。
- **生成式媒体成对参数与光学硬约束零漂移保真（`prompt_preprocess.rs` / `promptPreprocess.ts`）**：硬约束指纹提取器新增识别 `--ar 16:9`、`--v 6.1`、`--niji 6`、`--s 250`、`--style raw`、`--iw`、`--cw`、`--sw`、`--fps`、`--cfg` 等成对标志、`--tile` / `--raw` 短开关、镜头焦段光圈（`85mm`、`f/1.8`）与画幅分辨率（`16:9`、`2.39:1`、`4K`、`8K`）；无标题纯画面/视频提示词在补齐遗落参数时直接以纯净尾缀拼接，并在快捷键 `⌥E / Alt+E` 原位施法回写前自动补回遗落参数。
- **纯画面摄影词与摄影机运镜词本地智能预路由（`personas.ts` / `magic_optimizer.rs`）**：扩充景别焦段布光（`85mm`、`f/1.8`、`逆光`、`丁达尔`、`景深`、`半身像`、`特写`、`--ar`）与镜头运动词汇（`镜头推进`、`缓慢推进`、`跟拍`、`环绕镜头`、`慢动作`、`延时摄影`、`希区柯克变焦`、`dolly zoom`、`tracking shot`），无需显式写出工具名即可精准路由至生图/生视频角色，同时保持 `Three.js / WebGL / shader` 工程排障优先归属 `software_architect`。

## [2.1.2] — 跨平台五层输入框置信度引擎、虚拟光标 Z 序穿透与 Computer Use 智能体共存（Windows / macOS 双端同步）

- **Z 序虚拟光标与透明覆盖层穿透（`WindowLayerSample` / `is_virtual_cursor_or_overlay_window`）**：Windows 端沿 `GW_HWNDNEXT` 顶层链、macOS 端沿 `CGWindowListCopyWindowInfo` 自动穿透 `WS_EX_LAYERED | WS_EX_TRANSPARENT`、`WS_EX_TOPMOST + WS_EX_NOACTIVATE` 虚拟光标精灵（`Computer Use`、`UI-TARS`、`OmniParser`、`KeyCastr`、`ZoomIt`、`SysShadow`、`MSCTFIME UI`）、`alpha <= 28` 透明防窥层及 `>= 85%` 全屏玻璃高亮层，同时严格保留 `Spotlight`、原生右键菜单 `#32768` 与星奈优化面板的真实遮挡判定。
- **物理 HID 与合成注入事件鉴别及智能体礼让守卫（`AgentCoexistenceGuard`）**：Windows 端基于 `RAWINPUT.header.hDevice` 硬件设备句柄鉴别真实物理键鼠与 `SendInput` 合成注入，macOS 端对比 `HIDSystemState (1)` 与 `CombinedSessionState (0)` 脉冲增量；`1.2s` 内捕获 `>= 4` 次合成脉冲自动进入 `AgentYielding`（`2.2s` 礼让保持），防止智能体驱动桌面时桌宠跨窗口乱飞，并在检测到任意真实物理键鼠输入时 `0ms` 即时恢复跟随。
- **多信号置信度打分引擎、真实 Caret 提取与软目标记忆（`score_input_candidate` / `soft_memory_target`）**：Windows 接入 `ITextPattern2::GetCaretRange` 与 `GetGUIThreadInfo::rcCaret`（含微信/WPS/Duilib 自绘编辑框 `Win32CaretFallback`），macOS 提取 `AXSelectedTextRange` / `AXInsertionPointLineNumber`；执行密码框全局短路等 5 类硬性一票否决、`0..=100` 置信度分层与物理点击压制分栏陈旧焦点仲裁，并引入 `4.5s` 软目标记忆桥接 React / ProseMirror / Lexical 输入框重挂载瞬态掉焦。

## [2.1.1] — Windows 10/11 无边框透明渲染、硬件按键音自愈与四层混合 UIA 贴框专项修复

- **双窗口纯 `WS_POPUP` 无边框与 DWM 合成修复**：根除 `tao` 内部 32 位 `SetWindowLongW` 绕过子类化重置窗口边框及 `DWMNCRP_ENABLED` 强制绘制非客户区框线的问题；`pet` 与 `optimizer` 统一采用纯 `WS_POPUP` + `DWMNCRP_USEWINDOWSTYLE` + 空区域 `DwmEnableBlurBehindWindow`，面板缩放切换至跨平台指针捕获通道，彻底消除 Windows 10/11 点击后的系统边框残影与抢焦点现象。
- **Post-`EventLoop` 硬件按键计数自愈守护与 WASAPI/WinMM 音频双保险**：移至 Tauri `.setup()` 后挂载 `RIDEV_INPUTSINK | RIDEV_DEVNOTIFY` 并启用 `GetRegisteredRawInputDevices` 1.5s 自愈巡检，防止 `tao::EventLoop::new()` 静默覆盖键盘监听；新增 256B 对齐动态 `RAWINPUT` 缓冲、管理员窗口 UIPI `GetLastInputInfo` 防抖兜底、移除 `QUNS_BUSY` 专注助手误判、对齐 WASAPI STA 线程模型并加入 `PlaySoundW` 内存音频回退与面板中文输入法（`Process` / `229`）按键音支持。
- **Windows 四层混合 UIA 输入框识别与高缩放比屏幕停靠几何**：补全 `UIA_ValueIsReadOnlyPropertyId` 缓存只读判定，通过 `AccessibleObjectFromWindow(OBJID_CLIENT)` + `accChildCount()` 真实唤醒 Chromium / Edge / Firefox / Electron 惰性无障碍树；打通 `GetFocusedElementBuildCache` + `GetGUIThreadInfo::hwndFocus` + 点击/光标 `ElementFromPointBuildCache` + `rcCaret` 四层定位，并新增 `resolve_windows_perch_placement` 适配 `1080p@150%` 顶部搜索栏与最大化记事本编辑区停靠。

## [2.1.0] — 九大提示词专家矩阵、本地人格三轴正交合成引擎与国内双源自动更新体系

- **新增公文撰写、AI 生图、AI 生视频三大专业提示词优化角色（内置扩充至 9 类专家）**：新增「公文撰写（`official_document`，对齐 GB/T 9704 与政企上/平/下行体式规范）」、「AI 生图（`image_generator`，Midjourney / Flux / SDXL 七层摄影构图与负向排除拆解）」、「AI 生视频（`video_generator`，Sora / Runway / 可灵 / Seedance 时间轴物理节拍、推拉摇移运镜与 T2V/I2V 分镜规范）」，同步打通「智能匹配」准则透传、繁简双语关键词路由与星奈专属头饰悬浮道具（朱砂云纹发簪与红头公文印笺、虹彩取景器与拍立得画框、青光胶片发箍与动态开合场记板）。
- **三轴正交人格合成与非破坏性增量补丁层（`synthesizer.ts` / `companion_config.rs`）**：实现「性格底色预设 × 可多选挂载微包 × 三档陪伴节奏」与 `companion.custom.json` 增量叠加编译，支持离线二十四节气天文窗口（`[-1, +2]` 天）与跨零点时段 `when` 过滤、单语输入自动双语镜像、逐条坏行隔离防回退、置顶金句 `1.5x` 加权、恢复出厂自动备份 `companion.custom.backup.json` 及 `v1` 手改 `companion.json` 无损兼容。
- **6 大性格底色预设与 4 套主题微包入库（共 364 句中英双语台词）**：内置温柔小狐狸、毒舌代码评审官、元气实习后辈、国风书斋掌灯人、极简黑客伴侣、慵懒夜猫搭子 6 套全场景性格矩阵（288 句），以及国风清雅（含青瓷/锦鲤/山海皮肤联动）、码农深夜防破防、番茄钟护眼叮嘱、节气与时令彩蛋 4 套扩展微包（76 句），支持社区 `.senapack.json` 一键导入导出。
- **桌宠右键长按、系统托盘级联秒切与 340px 三级设置页**：区分短按右键（`<340ms` 分部位抚摸互动）与长按右键（`>=340ms` 或 `Shift+右键` 原生快捷菜单），升级系统托盘级联菜单（6 大性格单选、3 档打扰度单选、「暂停气泡说话 1 小时」一键免打扰）与 L1/L2/L3 三级渐进式人格配置界面。
- **国内 Git 镜像同步、双源对象存储自动更新与 Windows 双端稳定性增强**：新增 Gitee / GitCode 自动镜像流水线（`mirror-cn-git.yml`）、国内对象存储（阿里云 OSS / 腾讯云 COS / S3-R2）与 GitHub Releases 双向互备更新清单合成器（`--compose-dual`）、macOS `.app.tar.gz` 原地验签解压替换以及设置页自定义 HTTPS 更新镜像源；完善 Windows WASAPI/WinMM 音频回退与混合 UIA 输入框定位。

## [2.0.0] — 动效与细节画面专项重构：活体星芒、无缝溜肩服饰、四皮肤落地案几与 36 帧品茗

- **头顶星芒独立 60fps 入出场与八大场景状态同步（`StarCursorController`）**：将头顶星芒从 232 条静态精灵带彻底解耦为独立 Canvas 60fps 图层，实现 `460ms` 三段式弹性入场（星核闪点 → `easeOutBack` 弹开 → 阻尼落位）、`320ms` 三段式上浮双星屑消散、`90ms` 二阶水平惯性跟随，以及启动、待机呼吸、打字脉冲/热舞摆动、摸头礼让下蹲/三连击旋转、施法公转染色、交付 `✓` 原地变形、睡眠/眩晕隐去唤醒重生、托盘退出 `340ms` 告别等八大场景完整联动。
- **待机服饰去「方块拼接感」与五级错相呼吸**：重构全部四套皮肤 `19°` 溜肩贝塞尔与 A 字收腰剪裁，采用 De Casteljau 开放式无肩缝袖口轮廓与腋下折痕弧消除肩根黑线割裂；升级微内凹斜方肌颈部 + 下颌 AO、弧形三维腰封、裙摆投腿接触柔影，以及 `C∞` 连续五级错相呼吸算子。
- **四套皮肤专属双层透视站台与四足接地中空拱门案几**：淘汰旧版半空悬浮云托盘，为星月学院、青瓷云鹤、锦鲤灯会、山海星图量身打造 `115pt` 双层透视站台与 `86pt` 四足接地透视小案（中央 `60pt` 留白拱门完整展现百褶裙与小皮鞋，配齐专属杯垫、墨水瓶、青瓷香炉、宫灯镇纸与浑天星盘微道具及伴写反光）。
- **36 帧零滑移五阶段品茗冒烟与微动作细节补完**：将 `sip_cocoa_single` 升级至 `36 帧 / 2571ms`（探手拢杯 → 零滑移共父级举杯 + `F9..12` 吹气散雾与液面涟漪 → 唇沿锁死倾杯双咽 + 重力水平茶汤 + 暖琥珀茶汤映颊 → 眯眼回味 → 落垫归零），同步优化理耳按压回弹、伸懒腰吐气沉肩与小憩案右热茶冒烟，并通过四皮肤 `232` 条 WebP 精灵带全量重烘焙校验。

## [1.9.0] — 全链路动画管线打通、6 大专家专属配件阵法与趴框心流升级

- **6 大专家实时挂件与主题色星阵（`11_ExpertProp_Overlay`）**：补齐软件架构单片镜与 `{ }` 代码卡、商业文案金羽笔与蝴蝶结、深度调研半框眼镜与放大镜、视觉导演贝雷帽与三色星尘、产品规划耳麦与 `☑` 清单卡、通用专家双环星轨皇冠与 3D 魔方，以及复制完成瞬间的翠绿发光 `✓` 徽章变形动画。
- **58 组动作序列帧三梯队预热与短片段零跳帧锁**：将每套皮肤全部 58 条 WebP 精灵带划分为常驻核心、过渡互动、氛围心流三梯队智能预热（常驻池扩容至 `48+16`），新增 `MAX_ASYNC_CLIP_DECODE_HOLD_MS` 首帧解码锁定，并打通桌面态粒子与收尾过渡桥保护。
- **趴框全互动与心流阈值精细调优**：支持贴框态下施法、抚摸、眩晕、复制点头与框沿回弹；唤醒待机理毛（`groom_ear`）轮播与 Web 工作台 27 种状态全量试演；优化 `Sleepy` 90 秒睡眠判定与高 KPM 热舞停手平滑衰减曲线。

## [1.9.0] — Windows 10/11 原生桌面端全功能上线与双端统一体验

- **Windows 无边框透明与穿透引擎**：实现 Windows 11 DWM 去圆角/去描边透明合成、WebView2 首帧零白闪、`WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE` 防抢焦点置顶，以及 Per-Monitor DPI v2 异构多屏与任务栏工作区自适应。
- **Windows 伴随感知、键盘音乐与全屏避让**：基于系统去识别化空闲时间戳实现零键码敲击节奏感知，集成 `rodio` 49 键真半音阶名曲混音池与 Windows 凭据管理器，新增独占全屏游戏/演示自动隐身静音。
- **Windows UI Automation 贴框与原位优化**：基于独立后台线程 `IUIAutomation` 实现外部输入框贴框伴读与 `Alt+E` 原位一键优化（含自定义编辑器与提权窗口剪贴板自动回退）；适配 Windows 托盘左键单击唤出面板（默认 `Alt+S`）、开机自启开关及 NSIS 单用户安装包与自更新。

## [1.8.0] — 趴墙滑轨交互、首次启动引导与 Ed25519 签名更新体系

- **趴墙对话线滑轨拖动与磁吸回弹**：支持星奈在贴附外部输入框顶沿时沿水平安全滑轨自由拖动调整停靠位置，超出阈值平滑脱离并支持磁吸回弹，按应用独立记忆停靠比例。
- **三层用户配置体系与首次启动向导（Onboarding Wizard）**：升级 Schema v2 本地偏好持久化（含损坏备份与自动迁移），新增开箱引导流程，零门槛配置模型密钥、快捷键与伴随偏好。
- **Ed25519 签名双源自动更新体系**：内置 `BLAKE2b-512 + Ed25519`（Minisign）归档验签客户端、灰度比例与最低兼容版本门控，以及零外部依赖的 `generate_update_manifest.mjs` 签名工具与 GitHub Actions 发布流水线。

## [1.7.0] — 分栏侧边栏精准贴框定位与拖拽防误触保护

- **复杂 IDE 右侧栏与分栏精准定位**：新增侧栏与分栏布局壳拦截、空会话欢迎页 `AXGroup` 边界识别及点击坐标直通优先命中策略，根治在 Antigravity 等多栏 IDE 中爬升至右上角的问题。
- **前后端双层拖拽防误弹机制**：结合前端屏幕绝对位移守卫、`520ms` 落地冷却与 Rust 后端 `last_pet_drag_at` `550ms` 抑制锁，彻底消除拖拽放下桌宠后误弹提示词浮窗的问题。

## [1.6.0] — 跨架构桌面应用输入框点击识别全量增强

- **多架构客户端输入框识别**：完善对 Antigravity、Cursor、Windsurf、VS Code、Slack、Discord、飞书、Notion AI、Raycast 等应用在鼠标点击进入输入框时的精准识别。
- **复合组件与冷唤醒重探**：支持可编辑 `AXComboBox`（`@file` / `/slash`）与只读模型切换按钮区分、Monaco `1×1pt` 隐藏代理向上回溯、8ms 外部点击落点锁存及 Electron AX 树阶梯唤醒重探。

## [1.5.0] — 门控式零漂移提示词预规整与保真对账流水线

- **Stage 0 本地零损耗确定性规整**：`<1ms` 清理零宽/控制字符、切分粘连代码围栏并 100% 保留围栏内原始缩进。
- **五类保真豁免与 `ChaosScore` 门控**：对短句直通、校对翻译、纯代码/SQL/正则、文风模仿与超长文本自动豁免改写；支持零额外网络 RTT 的单流内嵌 `@triage:` 口语反悔消噪。
- **只读硬约束后验对账**：自动提取最多 16 项硬约束词（如 URL、路径、精确参数）并在流式生成后校验，缺失项支持一键补回。

## [1.4.0] — 桌宠交互流畅性专项架构重构

- **四级分层抢占动画状态机**：实现 `P3 > P2 > P1 > P0` 优先级调度、`90ms` 防抽搐驻留窗、令牌化租约、贴墙零延迟相位继承与 `15/30/60fps` 动态帧率升档。
- **渲染与跟随丝滑化**：引入 `ImageBitmap` 双级常驻 + LRU 预解码贴图池，以及 macOS `AXObserver` 事件唤醒 + 非对称临界阻尼弹簧窗口高度跟随。

## [1.3.0] — 零风控 GUI 输入框边界隔离与 P2 连击彩蛋包

- **终端 PTY 安全隔离**：修复 Claude Desktop、VS Code / Cursor 插件与网页端输入框识别，主动隔离终端模拟器 CLI PTY 自动吸附与按键注入风险。
- **P2 级连击与小憩彩蛋**：新增三连抚摸升阶双星棒欢呼（`combo_cheer` + 钢片琴琶音与星彩礼花）、抱杯小憩呼吸吹泡与戳泡惊醒揉眼（`wake_blink`）。

## [1.2.0] — P1 桌面轻漫步与全时段关怀问候

- **自主桌面漫步与礼让**：新增自由桌面安全边界自主轻漫步、左右水平镜像步态、屏幕边缘探头驻足及键鼠悬停 `0ms` 礼让中断。
- **情境感知反馈**：新增剪贴板复制灵光点头反馈，以及晨间、午后、深夜三时段关怀问候。

## [1.1.0] — P0 物理惯性拖拽与分部位触摸互动

- **物理惯性与视线跟随**：新增拖拽拎起悬空与速度惯性弹簧摆角、松手落地软弹、2.5D 光标视线微追随与快速晃鼠蚊香眼眩晕彩蛋。
- **三分区差异化互动**：支持摸头、戳脸颊、点狐尾三部位独立动画与专属音效反馈。

## [1.0.0] — 稳定基线首发版

- **四套可切换国潮与学院皮肤**：内置星月学院、青瓷云鹤、锦鲤灯会、山海星图四套完整皮肤（每套 40 组动作、544 帧）。
- **17 首世界名曲半音阶敲击演奏与一键魔法优化**：上线四大打字音色模式、6 大官定领域专家角色 + 自定义角色准则，以及原位一键魔法提示词优化引擎。
