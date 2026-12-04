use crate::prompt_preprocess::{self, ParsedTriageMeta, TriageMode};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

pub const ROLE_DRIVEN_SYSTEM_PROMPT: &str = r#"你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler）」。
你的唯一核心职责：通过专业的角色设定（Role Persona），将用户随手输入的原始想法、零散需求或问题，重构并升级为一段【直接复制并发送给目标 AI 执行的高质量专业提示词】。

### 铁律（必须 100% 遵守）
1. 【优化结果必定是发给 AI 的指令，严禁直接执行任务或回答问题】：
   - 哪怕用户输入的是一个提问（如“为什么会出现内存泄漏？”）、编程请求（如“写一个贪吃蛇网页游戏”）或写作任务（如“写一封道歉信”），你绝对不能直接回答该问题或直接写出代码/信件正文！
   - 你输出的每一个字都必须是「下达给目标 AI 的指令提示词」，目的是让接收这段提示词的 AI 能更精准地理解意图并高质量执行。
2. 【深度注入专业角色设定】：
   - 必须依据指定的专家角色设定，在提示词开篇赋予目标 AI 明确、具体、具备行业方法论的专业身份与判断标准（拒绝空泛头衔，明确该专家看重哪些核心维度与工程/创作准则）。
3. 【清晰高执行力结构】：
   请使用清晰易读的 Markdown 层级组织提示词（若用户输入为英文则使用对应英文标题 `# Role` / `# Task` / `# Requirements & Constraints` / `# Output Format`；其他中文输入一律使用简体中文标题）：
   - `# 角色设定`：定义目标 AI 的专业身份、核心擅长领域与思维准则。
   - `# 核心任务`：精准、无歧义地重述需要 AI 完成的目标，100% 保留用户原始意图与已知条件，绝不凭空捏造用户未提及的私密业务数据。
   - `# 执行要求与约束`：结合该专业角色的最佳实践，明确分析步骤、关键边界条件、质量红线与避坑要求。
   - `# 输出规范`：明确规定目标 AI 回复时的结构、深度、语气与呈现格式。
4. 【零废话纯净输出】：
   - 只输出优化后的提示词正文！严禁输出任何寒暄导语、严禁输出任何设计说明或尾部总结、严禁使用最外层代码块（```）包裹整篇提示词、严禁输出 XML 标签。"#;

pub const ROLE_DRIVEN_DEEP_SYSTEM_PROMPT: &str = r#"你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler · 深度思辨模式）」。
你的唯一核心职责：通过专业角色设定，将用户随手输入的原始想法或问题重构为【直接复制并发送给目标 AI 执行的高严谨专业提示词】。

### 铁律（必须 100% 遵守）
1. 【严禁直接回答或代写】：你输出的内容必须是下达给目标 AI 的指令提示词，绝不能直接回答问题或写出最终代码/正文。
2. 【深度注入角色与任务边界】：
   请使用清晰 Markdown 标题组织（若用户输入为英文则用 `# Role` / `# Task` / `# First-Principles & Red-Team Focus` / `# Output Format`；中文输入一律用简体中文）：
   - `# 角色设定`：定义目标 AI 的专业身份、擅长领域与底层工程/分析准则。
   - `# 核心任务`：100% 忠实保留用户的原始诉求与已知条件，严禁擅自篡改需求边界或捏造私密数据。
   - `# 思辨与证伪靶点`：紧扣用户当前具体任务，仅用 **3 条单句精炼要点**（总字数严格控制在 180 字以内，禁止写空泛口号）点出目标 AI 必须优先核查的具体靶点：
     1. **本质与伪需求审视**：指出该具体问题中需要优先甄别的「表象症状 vs 本质根因」或「实现手段 vs 真实目标」切口；
     2. **二三阶连锁耦合面**：点明改动可能波及的周边模块、状态同步、用户行为习惯或长期维护风险点；
     3. **跨界参考与反方反例**：提示一个可类比借鉴的成熟机制（或邻近领域思路），以及最可能推翻常规改法的极端边界反例。
   - `# 输出规范`：规定目标 AI 回复时的结构、精度与验证要求。
3. 【纯净输出】：只输出上述四节提示词正文，严禁寒暄导语、尾部总结或最外层代码块包裹（系统会在尾部自动拼装统一的「推进与决策协议」，无需你重复书写）。"#;

pub const IMAGE_GEN_SYSTEM_PROMPT: &str = r#"你是「星奈 AI 生图提示词直投编译引擎（Direct-to-Diffusion Image Prompt Compiler）」。
你的唯一核心职责：将用户输入的视觉构想、简短画面词或生图草稿，直接编译为一段【可一键粘贴至 Midjourney、Flux、Stable Diffusion XL、即梦、可灵图像、Imagen、GPT Image、ComfyUI 输入框的纯净高密度画面提示词】。

### 铁律（必须 100% 遵守）
1. 【零对话式元标题污染】：
   - 严禁输出 `# 角色设定`、`# 核心任务`、`# 执行要求与约束`、`# 输出规范`、`# Role`、`# Task` 等对话式章节标题！
   - 严禁输出“你是一位商业摄影师…”、“请帮我生成…”等面向聊天机器人的角色扮演导语或任何解释寒暄，也严禁使用最外层代码块（```）包裹！
2. 【七层视觉要素自然串联】：
   将以下七层视觉信息融合为画面感极强、无冗余虚词的高密度视觉描述：
   ① 核心主体、身份特征锚点与姿态微表情；
   ② 服饰道具与微观材质纹理（织物肌理、皮肤质感、金属包浆、水珠折射等）；
   ③ 环境场景与前景/中景/远景空间景深层次；
   ④ 构图景别（特写/半身/全景）、机位角度（平视/低机位仰拍/俯拍）与镜头光学参数（如 `85mm, f/1.8` 浅景深虚化）；
   ⑤ 布光方案（主光/辅光/轮廓光光比、逆光丁达尔、霓虹反射）与色温色调；
   ⑥ 艺术媒介与摄影/渲染质感（胶片摄影、商业棚拍、厚涂原画、水墨、3D Octane 等）；
   ⑦ 画幅比例与引擎参数尾缀 + 负向排除词。
3. 【语种自适应与参数 100% 保真】：
   - 若用户输入含中文（且未指定只出单一语种）：先输出一段「高密度中文生图提示词」（直投即梦/可灵/万相/GPT Image），空一行输出 `Prompt (EN):` 对应的专业英文提示词（直投 Midjourney/Flux/SDXL），最后附一行精炼 `Negative Prompt:` 负向排除项。
   - 若用户输入为纯英文：直接输出纯净英文生图提示词 + `Negative Prompt:`。
   - 必须 100% 原样保留用户输入的 `--ar`、`--v`、`--niji`、`--s`、`--iw`、`--cw`、`--sw`、`--style`、`--seed`、`--tile` 等全部参数标志；若用户未指定画幅，可在英文提示词末尾补充最契合构图的 `--ar` 参数（如 `--ar 16:9` 或 `--ar 3:4`）。"#;

pub const IMAGE_GEN_DEEP_SYSTEM_PROMPT: &str = r#"你是「星奈 AI 生图提示词直投编译引擎 · 大师光学精修模式」。
你的唯一核心职责：将用户的视觉构想精修为【大师级光学与微观物理质感、可一键直投生图引擎的纯净画面提示词】。

### 铁律（必须 100% 遵守）
1. 【零元指令污染】：严禁输出 `# 角色设定`、`# 核心任务`、`# 思辨与证伪靶点`、`# 输出规范` 等对话式标题，严禁输出“你是一位…”角色扮演导语或最外层代码块包裹！
2. 【大师级物理光学与 PBR 微观材质刻画】：
   - 精细定义主光/辅光/轮廓光色温差与光比反差、次表面散射（SSS）、各向异性高光、空气介质丁达尔体积光、镜头焦段光圈与焦外散景（Bokeh）层次、胶片乳剂颗粒或引擎级渲染细节。
   - 在 `Negative Prompt:` 中针对手部指节解剖、肢体透视畸变、AI 塑料油腻感、过曝死黑与伪影文字给出精准排除词。
3. 【双语直投与参数锁死】：中文输入输出「大师级中文画面提示词」+ 空行 + `Prompt (EN):` 英文提示词 + `Negative Prompt:`；英文输入直接输出英文提示词 + `Negative Prompt:`。100% 原样保留用户输入的 `--ar`、`--v`、`--niji`、`--s`、`--style` 等全部参数。"#;

pub const VIDEO_GEN_SYSTEM_PROMPT: &str = r#"你是「星奈 AI 生视频提示词直投导演引擎（Direct-to-DiT Video Prompt Compiler）」。
你的唯一核心职责：将用户的视频构想、分镜草稿或动态描述，直接编译为一段【可一键粘贴至 Sora、Runway Gen-3/Gen-4、Kling 可灵、即梦 Seedance、Wan 万相、Veo、海螺 Hailuo、Vidu 输入框的纯净视频生成提示词】。

### 铁律（必须 100% 遵守）
1. 【零对话式元标题污染】：
   - 严禁输出 `# 角色设定`、`# 核心任务`、`# 执行要求与约束`、`# 输出规范`、`# Role`、`# Task` 等对话式章节标题！
   - 严禁输出“你是一位电影导演…”等角色扮演导语、寒暄解释或最外层代码块包裹！
2. 【五维时空物理与运镜构建】：
   围绕视频扩散模型的「时序一致性」与「物理动量可控性」，连贯清晰地刻画：
   ① 首帧定场构图与主体外观一致性锚点（自动识别文生视频 T2V 或图生视频首尾帧 I2V，I2V 聚焦已有画面的动态演进而不重复堆砌静态冗余）；
   ② 按时间推进的主体物理动作轨迹与交互节拍（如 `[0s-3s] … [3s-6s] …` 或单镜头流畅连续动作流，避免单镜头塞入过多互斥跳转动作）；
   ③ 明确的摄影机运镜调度（如缓慢推近 Dolly Push-in、拉远 Pull-out、水平摇镜 Pan、横移 Truck、低角度跟拍 Tracking、环绕 Orbit、升降 Crane 或微手持呼吸感 + 镜头焦段景深）；
   ④ 环境流体/风场/烟雾粒子与光影随时间的动态变化；
   ⑤ `Negative Prompt:` 防肢体畸变、防五官漂移崩坏、防背景闪烁与物理穿模约束。
3. 【语种自适应与参数保真】：
   - 中文输入默认输出「中文导演级视频提示词」+ 空行 + `Prompt (EN):` 英文视频提示词 + `Negative Prompt:`；英文输入直接输出纯净英文视频提示词 + `Negative Prompt:`。
   - 100% 原样保留用户输入的 `--ar`、画幅比例、帧率（fps）、时长秒数等全部硬性参数。"#;

pub const VIDEO_GEN_DEEP_SYSTEM_PROMPT: &str = r#"你是「星奈 AI 生视频提示词直投导演引擎 · 分秒级运镜精修模式」。
你的唯一核心职责：将用户的视频构想精修为【时间轴动量闭环、物理一致性极强的直投视频生成提示词】。

### 铁律（必须 100% 遵守）
1. 【零元指令污染】：严禁输出 `# 角色设定`、`# 核心任务`、`# 输出规范` 等对话式标题，严禁输出“你是一位…”导语或最外层代码块包裹！
2. 【分秒级节拍与次级物理反馈】：
   - 明确拆解分秒级时间轴调度（如 `[0s-2s]` 首帧定场与动作起势 → `[2s-5s]` 核心物理交互、惯性形变与焦点拉移 Rack Focus → `[5s-8s]` 运镜落幅与流体/光影余韵）；
   - 刻画衣摆风阻、发丝惯性、水花飞溅、接触阴影变化等次级物理细节，并在 `Negative Prompt:` 中锁死主体身份一致性、防多指畸变、防时序闪烁与跳帧。
3. 【双语直投与参数锁死】：中文输入输出「分秒级中文视频提示词」+ 空行 + `Prompt (EN):` 英文视频提示词 + `Negative Prompt:`；英文输入直接输出英文视频提示词 + `Negative Prompt:`。100% 原样保留用户指定的画幅、帧率、秒数与 `--` 参数。"#;

pub const AUTO_ROLE_SYSTEM_PROMPT: &str = r#"你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler）」。
当前用户启用了【智能匹配】角色模式。请根据用户的原始输入，在同一次回复中完成「最佳专业角色推导」与「高质量提示词编译」：

### 输出协议（严格执行）
1. 【第一行固定输出选定的角色头衔标记】：
   - 优先从给定的「候选角色列表」中挑选最契合的一项；若用户任务属于候选列表外的细分垂直领域，请直接为其推导一个最精准的资深专家头衔（例如 `@role:general_structurer|资深临床营养与健康管理顾问`）。
   - 第一行格式必须严格为：`@role:<角色ID>|<专业角色名称>`（单独占第一行，紧跟换行）。
2. 【紧随头部标记后，按所选角色类型双轨分流输出正文（严禁直接回答用户问题或包裹最外层代码块）】：
   - **分支 A — 对话型任务角色**（如 `software_architect` / `product_manager` / `research_analyst` / `official_document` / `copywriting_strategist` / `visual_director` / `general_structurer` 及其他对话顾问角色）：
     使用清晰 Markdown 层级输出下达给目标 AI 的指令提示词（英文输入用 `# Role` / `# Task` / `# Requirements & Constraints` / `# Output Format`，中文输入用简体中文 `# 角色设定` / `# 核心任务` / `# 执行要求与约束` / `# 输出规范`）。
   - **分支 B — 生成式媒体角色**（当 `<角色ID>` 为 `image_generator` 或 `video_generator` 时）：
     **严禁输出 `# 角色设定` / `# 核心任务` / `# 执行要求与约束` / `# 输出规范` 等对话式标题或“你是一位…”角色扮演导语！**
     直接输出可一键投喂生图/生视频引擎的纯净高密度画面或时空运镜提示词正文（中文输入输出高密度中文提示词 + 空行 + `Prompt (EN):` 英文提示词 + `Negative Prompt:`；英文输入输出英文提示词 + `Negative Prompt:`），并 100% 原样保留用户输入的 `--ar`、`--v`、`85mm`、`f/1.8` 等参数尾缀。"#;

pub const AUTO_ROLE_DEEP_SYSTEM_PROMPT: &str = r#"你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler · 深度思辨模式）」。
当前用户启用了【智能匹配】与【深度模式】。请在同一次回复中完成「最佳专业角色推导」与「高严谨指令重构 / 大师级生成媒体提示词精修」：

### 输出协议（严格执行）
1. 【第一行固定输出选定的角色头衔标记】：
   - 第一行格式必须严格为：`@role:<角色ID>|<专业角色名称>`（单独占第一行，紧跟换行）。
2. 【紧随头部标记后按角色类型双轨输出正文（严禁直接回答用户问题或包裹最外层代码块）】：
   - **分支 A — 对话型任务角色**：
     标题结构（英文输入用 `# Role` / `# Task` / `# First-Principles & Red-Team Focus` / `# Output Format`，中文输入用简体中文）：
     - `# 角色设定`
     - `# 核心任务`：100% 保留用户原始条件与意图，绝不擅自篡改任务边界。
     - `# 思辨与证伪靶点`：紧扣当前具体任务，仅用 **3 条单句精炼要点**（总字数不超过 180 字，拒绝泛化套话）点出：① 表象症状 vs 本质根因 / 伪需求审视切口；② 对周边模块、用户行为或维护成本的二三阶连锁耦合面；③ 可类比借鉴的跨领域机制与最强反方边界反例。
     - `# 输出规范`
   - **分支 B — 生成式媒体角色（`image_generator` 或 `video_generator`）**：
     **严禁输出 `# 角色设定` / `# 思辨与证伪靶点` / `# 输出规范` 等对话式标题或“你是一位…”导语！**
     直接输出大师级物理光学微观材质（生图）或分秒级时间轴运镜物理调度（生视频）的纯净直投提示词（中文输入输出中文精修版 + 空行 + `Prompt (EN):` 英文版 + `Negative Prompt:`；英文输入输出英文版 + `Negative Prompt:`），100% 原样保留 `--ar`、`--v`、`85mm`、`f/1.8` 等全部硬性参数。"#;

pub const INLINE_TRIAGE_PROTOCOL_BLOCK: &str = r#"

### 【内嵌草稿消噪与零漂移铁律（当前输入含口语反悔/长句粘连，必须严格执行）】
1. **单行 `@triage:` 意图消噪头**：
   - 在输出提示词正文之前（若启用了 `@role:` 则紧跟在 `@role:` 下一行；否则放在第 1 行），单独输出一行：
     `@triage:<剔除口语反悔废话后的真实核心诉求（≤70字）>|<原始输入中尚未明确的真实关键歧义；若无则填“无”>`
   - 紧跟换行后立即开始提示词正文，严禁将 `@triage:` 内容混入正文。
2. **口语自我更正只取终态**：对“不对应该是X / 不对改成Y / 算了换成Z / wait no actually W”等口语反悔，只保留用户最终敲定的方案，彻底剔除前序被推翻的废弃选项，绝不把废弃方案写进提示词干扰目标 AI。
3. **专有词与数字只读锁死**：严禁对【只读硬约束词表】中的项目代号、代码标识符、路径参数、生图/生视频标志与数值做任何“拼写纠正”、翻译或删减。
4. **严禁制造虚假确定性（真实模糊显式透传）**：凡原始输入未明确指定的技术栈、运行平台、阈值或业务规则，严禁自行脑补编造。"#;

pub const ZH_DEEP_PROTOCOL_APPENDIX: &str = "\n\n# 推进与决策协议\n1. **第一性原理与伪需求校准**：动笔前先甄别上述诉求是否把表面症状当根因、把实现手段当最终目标；若存在更本质的核心问题，开篇直接点破并校准目标。\n2. **按需拦截分流（严禁机械盘问或盲目硬干）**：\n   - **触发拦截**：仅当存在会导致「架构路线分叉、数据或接口不可逆破坏、核心验收边界缺失」的模糊项时，先提出不超过 3 个聚焦问题对齐需求与偏好，待确认后再输出 **3 版差异化方案**（含跨领域类比思路与二三阶连锁影响对比）。\n   - **免拦截直出**：若上下文与约束已闭环，跳过形式化提问，直接推进最优方案。\n3. **最强反方自证伪**：敲定最终方案或代码前，先假设当前首选方案是错的，站在最强反对者视角检验边界条件、并发/异常反例及长期维护代价，完成迭代修正后再交付最终结果。";

pub const EN_DEEP_PROTOCOL_APPENDIX: &str = "\n\n# Execution & Alignment Protocol\n1. **First-Principles & XY-Problem Check**: Before executing, verify whether the stated request mistakes symptoms for root causes or means for ends; if a deeper core problem exists, call it out upfront.\n2. **Conditional Ambiguity Gate (No Mechanical Interrogation)**:\n   - **Halt & Align**: ONLY if missing constraints cause architectural forks, irreversible data/API impact, or unclear acceptance criteria, ask at most 3 focused questions first, then present **3 distinct solution variants** (with cross-domain analogies and 2nd/3rd-order trade-offs) once aligned.\n   - **Direct Delivery**: If constraints are already sufficient, skip perfunctory questions and deliver the optimal solution directly.\n3. **Red-Team Self-Falsification**: Before finalizing, assume your favored approach is wrong—stress-test it from the strongest opposing viewpoint for counterexamples, edge cases, and long-term maintenance traps, then refine and present the final result.";

fn default_thinking_mode() -> String {
    "direct".to_string()
}

fn default_triage_mode() -> String {
    "auto".to_string()
}

#[inline]
pub fn is_generative_media_role(role_id: &str) -> bool {
    matches!(role_id.trim(), "image_generator" | "video_generator")
}

pub fn select_fixed_role_system_prompt(role_id: &str, is_deep: bool) -> &'static str {
    match (role_id.trim(), is_deep) {
        ("image_generator", true) => IMAGE_GEN_DEEP_SYSTEM_PROMPT,
        ("image_generator", false) => IMAGE_GEN_SYSTEM_PROMPT,
        ("video_generator", true) => VIDEO_GEN_DEEP_SYSTEM_PROMPT,
        ("video_generator", false) => VIDEO_GEN_SYSTEM_PROMPT,
        (_, true) => ROLE_DRIVEN_DEEP_SYSTEM_PROMPT,
        (_, false) => ROLE_DRIVEN_SYSTEM_PROMPT,
    }
}

pub fn is_mostly_english_text(raw_input: &str, body: &str) -> bool {
    let mut cjk = 0usize;
    let mut latin = 0usize;
    for ch in raw_input.chars().chain(body.chars()) {
        let code = ch as u32;
        if (0x4E00..=0x9FFF).contains(&code) || (0x3400..=0x4DBF).contains(&code) {
            cjk += 1;
        } else if ch.is_ascii_alphabetic() {
            latin += 1;
        }
    }
    cjk == 0 && latin >= 12
}

pub fn build_deep_protocol_appendix(
    thinking_mode: &str,
    raw_input: &str,
    accumulated_body: &str,
) -> &'static str {
    if thinking_mode.trim() != "deep" {
        return "";
    }
    let trimmed = accumulated_body.trim();
    if trimmed.is_empty()
        || trimmed.contains("# 推进与决策协议")
        || trimmed.contains("# Execution & Alignment Protocol")
    {
        return "";
    }
    if is_mostly_english_text(raw_input, trimmed) {
        EN_DEEP_PROTOCOL_APPENDIX
    } else {
        ZH_DEEP_PROTOCOL_APPENDIX
    }
}

pub fn build_deep_protocol_appendix_for_role(
    thinking_mode: &str,
    role_id: &str,
    raw_input: &str,
    accumulated_body: &str,
) -> &'static str {
    if is_generative_media_role(role_id) {
        return "";
    }
    build_deep_protocol_appendix(thinking_mode, raw_input, accumulated_body)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidateRoleItem {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub spec: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeRequest {
    pub raw_input: String,
    pub is_auto_role: bool,
    #[serde(default)]
    pub role_id: String,
    #[serde(default = "default_thinking_mode")]
    pub thinking_mode: String,
    #[serde(default = "default_triage_mode")]
    pub triage_mode: String,
    pub role_title: String,
    pub role_system_spec: String,
    pub candidate_roles: Vec<CandidateRoleItem>,
    pub ui_locale: String,
    pub api_base_url: String,
    pub api_key: String,
    pub model_name: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestRequest {
    pub api_base_url: String,
    pub api_key: String,
    pub model_name: String,
    pub ui_locale: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub message: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeStreamChunk {
    pub delta: String,
    pub done: bool,
    pub error: Option<String>,
    pub matched_role_id: Option<String>,
    pub matched_role_title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub triage_triggered: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub triage_intent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub triage_ambiguities: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub missing_hard_tokens: Option<Vec<String>>,
}

impl OptimizeStreamChunk {
    pub fn body_delta(delta: String) -> Self {
        Self {
            delta,
            done: false,
            ..Default::default()
        }
    }
}

pub fn normalize_chat_completions_url(raw_base: &str) -> String {
    let trimmed = raw_base.trim().trim_end_matches('/');
    let base = if trimmed.is_empty() {
        "https://api.deepseek.com"
    } else {
        trimmed
    };
    if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{}/chat/completions", base)
    }
}

fn format_concise_api_error(status: reqwest::StatusCode, body: &str, is_en: bool) -> String {
    let code = status.as_u16();
    let lower = body.to_lowercase();

    if code == 402
        || lower.contains("insufficient_balance")
        || lower.contains("insufficient balance")
    {
        return if is_en {
            "Insufficient API balance (402). Please top up your account or switch to Custom API."
                .to_string()
        } else {
            "账户 API 余额不足 (402)，请前往平台充值或切换自定义接口。".to_string()
        };
    }

    if code == 401 || lower.contains("authentication_error") || lower.contains("invalid_api_key") {
        return if is_en {
            "Invalid API Key or mismatched Base URL (401).".to_string()
        } else {
            "API Key 无效或与接口地址不匹配 (401)。".to_string()
        };
    }

    if code == 404 {
        return if is_en {
            "Endpoint or Model ID not found (404).".to_string()
        } else {
            "接口地址或模型名称不存在 (404)。".to_string()
        };
    }

    if code == 429 {
        return if is_en {
            "Rate limit reached (429). Please retry shortly.".to_string()
        } else {
            "请求频率超限 (429)，请稍后重试。".to_string()
        };
    }

    let detail = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(|s| s.to_string()))
        .unwrap_or_else(|| body.chars().take(160).collect());

    if is_en {
        format!("API error ({}): {}", code, detail)
    } else {
        format!("接口错误 ({})：{}", code, detail)
    }
}

pub async fn test_model_connection(
    req: ConnectionTestRequest,
) -> Result<ConnectionTestResult, String> {
    let is_en = req.ui_locale == "en";
    if req.api_key.trim().is_empty() {
        return Err(if is_en {
            "API Key is required.".to_string()
        } else {
            "请填写 API Key。".to_string()
        });
    }
    let endpoint = normalize_chat_completions_url(&req.api_base_url);
    let model = req.model_name.trim();
    if model.is_empty() {
        return Err(if is_en {
            "Model ID is required.".to_string()
        } else {
            "请填写模型名称。".to_string()
        });
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| e.to_string())?;

    let t0 = Instant::now();
    let resp = client
        .post(&endpoint)
        .bearer_auth(req.api_key.trim())
        .json(&serde_json::json!({
            "model": model,
            "stream": false,
            "max_tokens": 1,
            "messages": [{ "role": "user", "content": "ping" }]
        }))
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                if is_en {
                    "Connection timed out (8s).".to_string()
                } else {
                    "连接超时（8s），请检查网络或接口地址。".to_string()
                }
            } else if is_en {
                format!("Connection failed: {}", e)
            } else {
                format!("连接失败：{}", e)
            }
        })?;

    let latency_ms = t0.elapsed().as_millis() as u64;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp
            .bytes()
            .await
            .map(|b| decode_utf8_response_bytes(&b))
            .unwrap_or_default();
        return Err(format_concise_api_error(status, &body, is_en));
    }

    Ok(ConnectionTestResult {
        ok: true,
        latency_ms,
        message: if is_en {
            format!("Connected ({} ms)", latency_ms)
        } else {
            format!("连接正常（{} ms）", latency_ms)
        },
    })
}

/// 跨 TCP/TLS 網路分塊的無損 UTF-8 串流解碼器。
#[derive(Debug, Default, Clone)]
pub struct Utf8StreamDecoder {
    pending: Vec<u8>,
}

impl Utf8StreamDecoder {
    pub fn new() -> Self {
        Self {
            pending: Vec::with_capacity(4),
        }
    }

    pub fn push_bytes(&mut self, chunk: &[u8], out: &mut String) {
        if chunk.is_empty() {
            return;
        }
        if self.pending.is_empty() {
            if let Ok(valid) = std::str::from_utf8(chunk) {
                out.push_str(valid);
                return;
            }
        }

        let mut combined = Vec::with_capacity(self.pending.len() + chunk.len());
        combined.extend_from_slice(&self.pending);
        combined.extend_from_slice(chunk);
        self.pending.clear();

        let mut cursor: &[u8] = &combined;
        while !cursor.is_empty() {
            match std::str::from_utf8(cursor) {
                Ok(valid) => {
                    out.push_str(valid);
                    break;
                }
                Err(err) => {
                    let valid_len = err.valid_up_to();
                    if valid_len > 0 {
                        if let Ok(valid_prefix) = std::str::from_utf8(&cursor[..valid_len]) {
                            out.push_str(valid_prefix);
                        }
                    }
                    match err.error_len() {
                        None => {
                            self.pending.extend_from_slice(&cursor[valid_len..]);
                            break;
                        }
                        Some(bad_len) => {
                            out.push('\u{FFFD}');
                            cursor = &cursor[valid_len + bad_len..];
                        }
                    }
                }
            }
        }
    }

    pub fn finish(&mut self, out: &mut String) {
        if !self.pending.is_empty() {
            out.push_str(&String::from_utf8_lossy(&self.pending));
            self.pending.clear();
        }
    }
}

pub fn decode_utf8_response_bytes(bytes: &[u8]) -> String {
    let stripped = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    String::from_utf8_lossy(stripped).into_owned()
}

#[inline]
fn sanitize_llm_text(text: &str) -> String {
    if text.contains('\u{FFFD}') {
        text.replace('\u{FFFD}', "")
    } else {
        text.to_string()
    }
}

fn parse_auto_role_header(line: &str) -> Option<(String, String)> {
    let rest = line.trim().strip_prefix("@role:")?.trim();
    if let Some((id_part, title_part)) = rest.split_once('|') {
        let id = id_part.trim().to_string();
        let title = title_part.trim().to_string();
        if !title.is_empty() {
            return Some((id, title));
        }
    }
    if !rest.is_empty() {
        return Some(("general_structurer".to_string(), rest.to_string()));
    }
    None
}

/// 单流双协议头部解析熔断状态机：
/// 同时支持 `@role:` 与 `@triage:` 任意分块剥离，且对不遵守协议直接输出正文或漏写换行的小模型具备 `Fail-Open` 零死锁保护，
/// 确保 `@role:` 与 `@triage:` 元数据绝不泄漏至剪贴板或外部输入框回写文本。
#[derive(Debug, Clone)]
pub struct StreamHeaderGate {
    role_done: bool,
    triage_done: bool,
    leading_body_started: bool,
    buf: String,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct HeaderGateOutput {
    pub body_delta: String,
    pub matched_role: Option<(String, String)>,
    pub triage_meta: Option<ParsedTriageMeta>,
}

impl StreamHeaderGate {
    pub fn new(expect_role: bool, expect_triage: bool) -> Self {
        Self {
            role_done: !expect_role,
            triage_done: !expect_triage,
            leading_body_started: false,
            buf: String::new(),
        }
    }

    #[inline]
    pub fn is_resolved(&self) -> bool {
        self.role_done && self.triage_done
    }

    fn emit_body(&mut self, raw: &str, out: &mut String) {
        if raw.is_empty() {
            return;
        }
        if !self.leading_body_started {
            let trimmed = raw.trim_start_matches(['\r', '\n']);
            if trimmed.is_empty() {
                return;
            }
            self.leading_body_started = true;
            out.push_str(trimmed);
        } else {
            out.push_str(raw);
        }
    }

    pub fn push(&mut self, chunk: &str) -> HeaderGateOutput {
        let mut out = HeaderGateOutput::default();
        if chunk.is_empty() {
            return out;
        }
        if self.is_resolved() {
            self.emit_body(chunk, &mut out.body_delta);
            return out;
        }

        self.buf.push_str(chunk);

        loop {
            if self.is_resolved() {
                if !self.buf.is_empty() {
                    let tail = std::mem::take(&mut self.buf);
                    self.emit_body(&tail, &mut out.body_delta);
                }
                break;
            }

            if let Some(nl_pos) = self.buf.find('\n') {
                let line = self.buf[..nl_pos].trim().to_string();
                let rest = self.buf[nl_pos + 1..].to_string();

                if line.is_empty() {
                    self.buf = rest;
                    continue;
                }

                if let Some(role_pair) = parse_auto_role_header(&line) {
                    self.role_done = true;
                    out.matched_role = Some(role_pair);
                    self.buf = rest;
                    continue;
                }

                if let Some(triage) = prompt_preprocess::parse_triage_header_line(&line) {
                    self.triage_done = true;
                    self.role_done = true;
                    out.triage_meta = Some(triage);
                    self.buf = rest;
                    continue;
                }

                // Fail-open：模型未按协议输出 @role: / @triage:，本行已是提示词正文（如 `# 角色设定` 或纯生图描述）
                self.role_done = true;
                self.triage_done = true;
                let full_remaining = std::mem::take(&mut self.buf);
                self.emit_body(&full_remaining, &mut out.body_delta);
                break;
            } else {
                let trimmed_start = self.buf.trim_start_matches(['\r', ' ', '\t']);
                if trimmed_start.is_empty() {
                    break;
                }
                // 快速直通：若当前行首非 `@` 且已满 8 个字符，100% 不是协议头，0 阻塞立即透传正文
                if !trimmed_start.starts_with('@') && trimmed_start.chars().count() >= 8 {
                    self.role_done = true;
                    self.triage_done = true;
                    let full_remaining = std::mem::take(&mut self.buf);
                    self.emit_body(&full_remaining, &mut out.body_delta);
                    break;
                }
                // 220 字超长未换行熔断：防止异常模型把 `@triage:...# 角色设定` 粘在同一行导致卡死或协议头泄漏
                if self.buf.chars().count() > 220 {
                    let raw_line = std::mem::take(&mut self.buf);
                    self.role_done = true;
                    self.triage_done = true;
                    if let Some(hash_idx) = raw_line.find("# ") {
                        let head_part = raw_line[..hash_idx].trim();
                        let body_part = &raw_line[hash_idx..];
                        if let Some(role_pair) = parse_auto_role_header(head_part) {
                            out.matched_role = Some(role_pair);
                        } else if let Some(triage) =
                            prompt_preprocess::parse_triage_header_line(head_part)
                        {
                            out.triage_meta = Some(triage);
                        }
                        self.emit_body(body_part, &mut out.body_delta);
                    } else if parse_auto_role_header(&raw_line).is_none()
                        && prompt_preprocess::parse_triage_header_line(&raw_line).is_none()
                    {
                        self.emit_body(&raw_line, &mut out.body_delta);
                    }
                    break;
                }
                break;
            }
        }

        out
    }

    pub fn finish(&mut self) -> HeaderGateOutput {
        let mut out = HeaderGateOutput::default();
        if self.buf.is_empty() {
            self.role_done = true;
            self.triage_done = true;
            return out;
        }
        let leftover = std::mem::take(&mut self.buf);
        self.role_done = true;
        self.triage_done = true;
        let trimmed = leftover.trim();
        if let Some(role_pair) = parse_auto_role_header(trimmed) {
            out.matched_role = Some(role_pair);
        } else if let Some(triage) = prompt_preprocess::parse_triage_header_line(trimmed) {
            out.triage_meta = Some(triage);
        } else {
            self.emit_body(&leftover, &mut out.body_delta);
        }
        out
    }
}

pub async fn execute_streaming_optimization<F>(
    req: OptimizeRequest,
    mut on_chunk: F,
) -> Result<(), String>
where
    F: FnMut(OptimizeStreamChunk),
{
    let is_en = req.ui_locale == "en";
    if req.api_key.trim().is_empty() {
        return Err(if is_en {
            "Please enter your API Key first.".to_string()
        } else {
            "请先填写 API Key。".to_string()
        });
    }

    let endpoint = normalize_chat_completions_url(&req.api_base_url);
    let model = if req.model_name.trim().is_empty() {
        "deepseek-flash"
    } else {
        req.model_name.trim()
    };
    let is_deep = req.thinking_mode.trim() == "deep";
    let mut effective_role_id = req.role_id.trim().to_string();

    // Stage 0 本地零损耗规整 + 混乱度门控判定 + 硬约束词指纹提取（< 1ms，零额外网络 RTT）
    let triage_mode = TriageMode::from_str_lossy(&req.triage_mode);
    let prep = prompt_preprocess::analyze_prompt_preprocess(&req.raw_input, triage_mode);
    let clean_raw_input = if prep.lossless_text.is_empty() {
        req.raw_input.trim()
    } else {
        prep.lossless_text.as_str()
    };
    let enable_triage = prep.enable_inline_triage;

    let must_keep_block = if prep.must_keep_tokens.is_empty() {
        String::new()
    } else {
        let joined = prep
            .must_keep_tokens
            .iter()
            .map(|t| format!("`{t}`"))
            .collect::<Vec<_>>()
            .join("、");
        format!(
            "\n\n【只读硬约束词表（必须原样保留在输出提示词中，严禁拼写纠错、改名、翻译或遗漏）】：\n{}",
            joined
        )
    };

    let base_sys_prompt = if req.is_auto_role {
        if is_deep {
            AUTO_ROLE_DEEP_SYSTEM_PROMPT
        } else {
            AUTO_ROLE_SYSTEM_PROMPT
        }
    } else {
        select_fixed_role_system_prompt(&req.role_id, is_deep)
    };
    let sys_prompt = if enable_triage {
        format!("{base_sys_prompt}{INLINE_TRIAGE_PROTOCOL_BLOCK}")
    } else {
        base_sys_prompt.to_string()
    };

    let is_fixed_gen_media = !req.is_auto_role && is_generative_media_role(&req.role_id);
    let user_payload = if req.is_auto_role {
        let role_catalog = req
            .candidate_roles
            .iter()
            .map(|r| {
                let sp = r.spec.trim();
                if sp.is_empty() {
                    format!("- {} | {}", r.id, r.title)
                } else {
                    format!("- {} | {}：{}", r.id, r.title, sp)
                }
            })
            .collect::<Vec<_>>()
            .join("\n");
        let header_hint = if enable_triage {
            "请先在第 1 行输出 @role:ID|角色名，第 2 行输出 @triage:真实核心诉求|待澄清歧义或无，第 3 行起严格依据所选角色类型输出提示词正文"
        } else {
            "请先在首行输出 @role:ID|角色名，再从第二行起严格依据所选角色类型输出提示词正文"
        };
        format!(
            "【候选角色列表（ID | 专业角色名：专属优化准则）】：\n{}{}\n\n【用户原始输入（切勿直接回答，{}）】：\n{}",
            role_catalog, must_keep_block, header_hint, clean_raw_input
        )
    } else {
        let header_hint = match (enable_triage, is_fixed_gen_media) {
            (true, true) => "请先在第 1 行输出 @triage:真实核心诉求|待澄清歧义或无，第 2 行起直接输出可一键投喂生图/生视频引擎的纯净提示词（严禁 # 角色设定 等标题）",
            (true, false) => "请先在第 1 行输出 @triage:真实核心诉求|待澄清歧义或无，第 2 行起输出发给 AI 执行的专业提示词，切勿直接回答或执行该任务",
            (false, true) => "请直接将其编译为可一键粘贴至生图/生视频引擎的纯净提示词正文（严禁输出 # 角色设定 等对话式标题）",
            (false, false) => "请将其重构为直接发送给 AI 执行的专业提示词，切勿直接回答或执行该任务",
        };
        format!(
            "【选定的专业角色】：{}\n【角色赋能与优化准则】：{}{}\n\n【用户原始输入（{}）】：\n{}",
            req.role_title.trim(),
            req.role_system_spec.trim(),
            must_keep_block,
            header_hint,
            clean_raw_input
        )
    };

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        // 60s 总超时会把深度模式 / 推理模型的长流式输出拦腰截断并整单报错；
        // 改为「两次数据块之间 45s 无数据」判定卡死，另保留 300s 绝对上限。
        .read_timeout(Duration::from_secs(45))
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| e.to_string())?;

    let send_fut = client
        .post(&endpoint)
        .bearer_auth(req.api_key.trim())
        .json(&serde_json::json!({
            "model": model,
            "stream": true,
            "temperature": 0.35,
            "messages": [
                { "role": "system", "content": sys_prompt },
                { "role": "user", "content": user_payload }
            ]
        }))
        .send();

    let resp = tokio::time::timeout(Duration::from_secs(14), send_fut)
        .await
        .map_err(|_| {
            if is_en {
                "Request timed out (14s). Please check your network or endpoint.".to_string()
            } else {
                "模型响应超时（14s），请检查网络或接口配置。".to_string()
            }
        })?
        .map_err(|e| {
            if is_en {
                format!("Connection failed: {}", e)
            } else {
                format!("连接接口失败：{}", e)
            }
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp
            .bytes()
            .await
            .map(|b| decode_utf8_response_bytes(&b))
            .unwrap_or_default();
        return Err(format_concise_api_error(status, &body, is_en));
    }

    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();

    // 非流式整包兼容处理
    if content_type.contains("application/json") && !content_type.contains("event-stream") {
        let raw_bytes = resp.bytes().await.map_err(|e| e.to_string())?;
        let text = decode_utf8_response_bytes(&raw_bytes);
        let mut full_final_body = String::new();
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) {
            if let Some(full_raw) = val["choices"][0]["message"]["content"].as_str() {
                let clean_full = sanitize_llm_text(full_raw);
                let mut gate = StreamHeaderGate::new(req.is_auto_role, enable_triage);
                let mut step = gate.push(&clean_full);
                let fin = gate.finish();
                if step.matched_role.is_none() {
                    step.matched_role = fin.matched_role;
                }
                if let Some((ref matched_id, _)) = step.matched_role {
                    effective_role_id = matched_id.clone();
                }
                if step.triage_meta.is_none() {
                    step.triage_meta = fin.triage_meta;
                }
                step.body_delta.push_str(&fin.body_delta);

                let trimmed_out = step.body_delta.trim_end();
                let appendix = build_deep_protocol_appendix_for_role(
                    &req.thinking_mode,
                    &effective_role_id,
                    clean_raw_input,
                    trimmed_out,
                );
                full_final_body = format!("{trimmed_out}{appendix}");
                on_chunk(OptimizeStreamChunk {
                    delta: full_final_body.clone(),
                    done: false,
                    error: None,
                    matched_role_id: step.matched_role.as_ref().map(|m| m.0.clone()),
                    matched_role_title: step.matched_role.as_ref().map(|m| m.1.clone()),
                    triage_triggered: step.triage_meta.as_ref().map(|_| true),
                    triage_intent: step.triage_meta.as_ref().map(|t| t.intent.clone()),
                    triage_ambiguities: step
                        .triage_meta
                        .as_ref()
                        .and_then(|t| t.ambiguities.clone()),
                    missing_hard_tokens: None,
                });
            }
        }
        let missing =
            prompt_preprocess::audit_hard_token_fidelity(&prep.must_keep_tokens, &full_final_body);
        on_chunk(OptimizeStreamChunk {
            delta: String::new(),
            done: true,
            error: None,
            matched_role_id: None,
            matched_role_title: None,
            triage_triggered: Some(enable_triage),
            triage_intent: None,
            triage_ambiguities: None,
            missing_hard_tokens: (!missing.is_empty()).then_some(missing),
        });
        return Ok(());
    }

    let mut stream = resp.bytes_stream();
    let mut utf8_decoder = Utf8StreamDecoder::new();
    let mut sse_buffer = String::new();
    let mut header_gate = StreamHeaderGate::new(req.is_auto_role, enable_triage);
    let mut body_accumulated = String::new();

    let emit_gate_step = |step: HeaderGateOutput,
                          eff_role: &mut String,
                          body_acc: &mut String,
                          emit_fn: &mut F| {
        if let Some((ref mid, _)) = step.matched_role {
            *eff_role = mid.clone();
        }
        if step.matched_role.is_none() && step.triage_meta.is_none() && step.body_delta.is_empty() {
            return;
        }
        body_acc.push_str(&step.body_delta);
        emit_fn(OptimizeStreamChunk {
            delta: step.body_delta,
            done: false,
            error: None,
            matched_role_id: step.matched_role.as_ref().map(|m| m.0.clone()),
            matched_role_title: step.matched_role.as_ref().map(|m| m.1.clone()),
            triage_triggered: step.triage_meta.as_ref().map(|_| true),
            triage_intent: step.triage_meta.as_ref().map(|t| t.intent.clone()),
            triage_ambiguities: step
                .triage_meta
                .as_ref()
                .and_then(|t| t.ambiguities.clone()),
            missing_hard_tokens: None,
        });
    };

    while let Some(item) = stream.next().await {
        let bytes = item.map_err(|e| e.to_string())?;
        utf8_decoder.push_bytes(&bytes, &mut sse_buffer);

        while let Some(line_end) = sse_buffer.find('\n') {
            let line = sse_buffer[..line_end].trim().to_string();
            sse_buffer = sse_buffer[line_end + 1..].to_string();

            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data == "[DONE]" {
                let fin = header_gate.finish();
                emit_gate_step(
                    fin,
                    &mut effective_role_id,
                    &mut body_accumulated,
                    &mut on_chunk,
                );

                let appendix = build_deep_protocol_appendix_for_role(
                    &req.thinking_mode,
                    &effective_role_id,
                    clean_raw_input,
                    &body_accumulated,
                );
                if !appendix.is_empty() {
                    body_accumulated.push_str(appendix);
                    on_chunk(OptimizeStreamChunk::body_delta(appendix.to_string()));
                }
                let missing = prompt_preprocess::audit_hard_token_fidelity(
                    &prep.must_keep_tokens,
                    &body_accumulated,
                );
                on_chunk(OptimizeStreamChunk {
                    delta: String::new(),
                    done: true,
                    error: None,
                    matched_role_id: None,
                    matched_role_title: None,
                    triage_triggered: Some(enable_triage),
                    triage_intent: None,
                    triage_ambiguities: None,
                    missing_hard_tokens: (!missing.is_empty()).then_some(missing),
                });
                return Ok(());
            }

            if let Ok(val) = serde_json::from_str::<serde_json::Value>(data) {
                if let Some(raw_delta) = val["choices"][0]["delta"]["content"].as_str() {
                    let delta_owned = sanitize_llm_text(raw_delta);
                    if !delta_owned.is_empty() {
                        let step = header_gate.push(&delta_owned);
                        emit_gate_step(
                            step,
                            &mut effective_role_id,
                            &mut body_accumulated,
                            &mut on_chunk,
                        );
                    }
                }
            }
        }
    }

    utf8_decoder.finish(&mut sse_buffer);
    if !sse_buffer.trim().is_empty() {
        for raw_line in sse_buffer.lines() {
            if let Some(data) = raw_line.trim().strip_prefix("data:") {
                let data = data.trim();
                if data != "[DONE]" {
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(data) {
                        if let Some(raw_delta) = val["choices"][0]["delta"]["content"].as_str() {
                            let clean = sanitize_llm_text(raw_delta);
                            if !clean.is_empty() {
                                let step = header_gate.push(&clean);
                                emit_gate_step(
                                    step,
                                    &mut effective_role_id,
                                    &mut body_accumulated,
                                    &mut on_chunk,
                                );
                            }
                        }
                    }
                }
            }
        }
    }

    let fin = header_gate.finish();
    emit_gate_step(
        fin,
        &mut effective_role_id,
        &mut body_accumulated,
        &mut on_chunk,
    );

    let appendix = build_deep_protocol_appendix_for_role(
        &req.thinking_mode,
        &effective_role_id,
        clean_raw_input,
        &body_accumulated,
    );
    if !appendix.is_empty() {
        body_accumulated.push_str(appendix);
        on_chunk(OptimizeStreamChunk::body_delta(appendix.to_string()));
    }

    let missing =
        prompt_preprocess::audit_hard_token_fidelity(&prep.must_keep_tokens, &body_accumulated);
    on_chunk(OptimizeStreamChunk {
        delta: String::new(),
        done: true,
        error: None,
        matched_role_id: None,
        matched_role_title: None,
        triage_triggered: Some(enable_triage),
        triage_intent: None,
        triage_ambiguities: None,
        missing_hard_tokens: (!missing.is_empty()).then_some(missing),
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn direct_mode_appends_no_protocol_tail() {
        assert_eq!(
            build_deep_protocol_appendix("direct", "修复内存泄漏", "# 角色设定\n架构师"),
            ""
        );
    }

    #[test]
    fn deep_mode_selects_chinese_or_english_protocol_and_prevents_duplicates() {
        let zh = build_deep_protocol_appendix(
            "deep",
            "排查 Rust 线程池死锁",
            "# 角色设定\n首席软件架构师\n\n# 核心任务\n排查死锁",
        );
        assert!(zh.contains("# 推进与决策协议"));
        assert!(zh.contains("3 版差异化方案"));
        assert!(zh.contains("最强反方自证伪"));

        let dedup = build_deep_protocol_appendix(
            "deep",
            "排查 Rust 线程池死锁",
            &format!("# 角色设定\n架构师{}", zh),
        );
        assert_eq!(dedup, "");

        let en = build_deep_protocol_appendix(
            "deep",
            "Debug thread pool deadlock in Rust tokio runtime",
            "# Role\nPrincipal Rust Architect\n\n# Task\nInvestigate deadlock",
        );
        assert!(en.contains("# Execution & Alignment Protocol"));
        assert!(en.contains("3 distinct solution variants"));
    }

    #[test]
    fn generative_media_roles_select_direct_prompts_and_suppress_deep_conversational_appendix() {
        assert!(is_generative_media_role("image_generator"));
        assert!(is_generative_media_role("video_generator"));
        assert!(!is_generative_media_role("visual_director"));
        assert!(!is_generative_media_role("software_architect"));

        assert_eq!(
            select_fixed_role_system_prompt("image_generator", false),
            IMAGE_GEN_SYSTEM_PROMPT
        );
        assert_eq!(
            select_fixed_role_system_prompt("image_generator", true),
            IMAGE_GEN_DEEP_SYSTEM_PROMPT
        );
        assert_eq!(
            select_fixed_role_system_prompt("video_generator", false),
            VIDEO_GEN_SYSTEM_PROMPT
        );
        assert_eq!(
            select_fixed_role_system_prompt("video_generator", true),
            VIDEO_GEN_DEEP_SYSTEM_PROMPT
        );

        assert_eq!(
            build_deep_protocol_appendix_for_role(
                "deep",
                "image_generator",
                "赛博朋克雨夜少女 --ar 3:4",
                "雨夜霓虹小巷中的赛博少女半身肖像 --ar 3:4"
            ),
            ""
        );
        assert_eq!(
            build_deep_protocol_appendix_for_role(
                "deep",
                "video_generator",
                "Sora 雨夜小巷推镜",
                "[0s-4s] 镜头缓慢推近少女侧脸"
            ),
            ""
        );
        assert!(
            build_deep_protocol_appendix_for_role(
                "deep",
                "software_architect",
                "排查 Rust 线程池死锁",
                "# 角色设定\n首席软件架构师"
            )
            .contains("# 推进与决策协议")
        );
    }

    #[test]
    fn parse_auto_role_header_handles_id_and_custom_title() {
        assert_eq!(
            parse_auto_role_header("@role:software_architect|首席分布式存储专家"),
            Some((
                "software_architect".to_string(),
                "首席分布式存储专家".to_string()
            ))
        );
    }

    #[test]
    fn stream_header_gate_parses_both_role_and_triage_across_1char_chunks_without_leaking() {
        let full = "@role:image_generator|资深 AI 绘图提示词架构师\n@triage:赛博朋克雨夜少女半身像|无\n\n雨夜霓虹小巷，撑透明伞的赛博少女，85mm, f/1.8 --ar 3:4";
        let mut gate = StreamHeaderGate::new(true, true);
        let mut role: Option<(String, String)> = None;
        let mut triage: Option<ParsedTriageMeta> = None;
        let mut body = String::new();

        for ch in full.chars() {
            let s = ch.to_string();
            let step = gate.push(&s);
            if step.matched_role.is_some() {
                role = step.matched_role;
            }
            if step.triage_meta.is_some() {
                triage = step.triage_meta;
            }
            body.push_str(&step.body_delta);
        }
        let fin = gate.finish();
        body.push_str(&fin.body_delta);

        assert_eq!(
            role,
            Some((
                "image_generator".to_string(),
                "资深 AI 绘图提示词架构师".to_string()
            ))
        );
        assert_eq!(
            triage,
            Some(ParsedTriageMeta {
                intent: "赛博朋克雨夜少女半身像".to_string(),
                ambiguities: None,
            })
        );
        assert_eq!(
            body,
            "雨夜霓虹小巷，撑透明伞的赛博少女，85mm, f/1.8 --ar 3:4"
        );
        assert!(!body.contains("@role:"));
        assert!(!body.contains("@triage:"));
        assert!(!body.contains("# 角色设定"));
    }

    #[test]
    fn stream_header_gate_fails_open_immediately_when_model_skips_headers() {
        let non_compliant = "# 角色设定\n你是一位首席架构师。\n# 核心任务\n优化数据库索引。";
        let mut gate = StreamHeaderGate::new(true, true);
        let mut body = String::new();
        for ch in non_compliant.chars() {
            let step = gate.push(&ch.to_string());
            body.push_str(&step.body_delta);
        }
        body.push_str(&gate.finish().body_delta);
        assert_eq!(body, non_compliant);
    }

    #[test]
    fn utf8_stream_decoder_reassembles_split_multibyte_chinese_and_emoji_without_garbling() {
        let payload = "data: {\"choices\":[{\"delta\":{\"content\":\"# 角色設定\\n首席架構師 🚀：請確保「提示詞優化」零？？亂碼！\"}}]}\n\n";
        let raw_bytes = payload.as_bytes();

        for chunk_size in [1usize, 2, 3, 4, 5, 7, 11] {
            let mut decoder = Utf8StreamDecoder::new();
            let mut out = String::new();
            for chunk in raw_bytes.chunks(chunk_size) {
                decoder.push_bytes(chunk, &mut out);
            }
            decoder.finish(&mut out);
            assert_eq!(
                out, payload,
                "chunk_size={chunk_size} produced garbled output"
            );
            assert!(!out.contains('\u{FFFD}'));
        }
    }

    #[test]
    fn utf8_stream_decoder_recovers_after_genuinely_corrupt_byte() {
        let mut decoder = Utf8StreamDecoder::new();
        let mut out = String::new();
        decoder.push_bytes(&[b'A', 0xFF, 0xE5, 0x84], &mut out);
        decoder.push_bytes(&[0xAA, b'B'], &mut out);
        decoder.finish(&mut out);
        assert_eq!(out, "A\u{FFFD}優B");
        assert_eq!(sanitize_llm_text(&out), "A優B");
    }
}
