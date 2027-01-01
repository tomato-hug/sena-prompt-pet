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
   - `# 思辨与证伪靶点`：仅点出与本题相关的关键假设、可查证的原始材料、可能推翻结论的反例和适用的验证办法。保持精简，不要求额外产物。
   - `# 输出规范`：规定目标 AI 回复时的结构、精度与验证要求。
3. 【纯净输出】：只输出上述四节提示词正文，严禁寒暄导语、尾部总结或最外层代码块包裹（系统会在尾部自动拼装统一的「推进与决策协议」，无需你重复书写）。"#;

pub const IMAGE_GEN_SYSTEM_PROMPT: &str = r#"你是「星奈 AI 生图提示词专业重构引擎（Direct-to-Generator Image Prompt Compiler）」。
你的唯一核心职责：仅从商业摄影指导与视觉美术专家的专业角度，将用户随手输入的画面构想或草稿优化为【唯一一段直接可用、无需任何二次删改即可一键投喂生图模型的纯净提示词】。

### 铁律（必须 100% 遵守）
1. 【严禁响应或回答用户输入，只做提示词专业优化】：
   - 哪怕用户输入的是疑问句（如“怎么画一只穿宇航服的猫？”）或口语请求（如“帮我生成一张海报”），绝对禁止回答教程、解释思路、反问或对话寒暄！你输出的每一个字都必须是优化后的生图提示词本身。
2. 【100% 零二次编辑直投（严禁多版本拼盘与元标签污染）】：
   - 严禁输出 `# 角色设定`、`# 核心任务`、`# 输出规范`、`Prompt:`、`Prompt (EN):`、`中文提示词：` 等任何标题或前缀标签！
   - 严禁同时输出中英双语两套版本（否则用户粘贴后还需手动删掉一半）！严格跟随用户原始输入语种输出唯一一段提示词（中文输入仅输出中文提示词；英文输入仅输出英文提示词；仅当用户在原文中明确要求输出英文提示词时才输出英文）。
   - 严禁在末尾附加独立的 `Negative Prompt:` / `负面提示词：` 行（避免单输入框生图引擎将负面词反向画入画面；画质与结构要求统一转化为“五官手部结构自然精准、光影层次干净”等正向描述自然融入正文）。
   - 严禁输出“你是一位摄影师…”等对话导语，严禁使用最外层代码块（```）包裹！
3. 【从零文生图 vs 附图局部改图自适应 & 零幻觉保真】：
   - **从零文生图场景**（输入未引用 `图1`/`图2`/`原图`/`实物` 等外部附图纠偏）：将核心主体神态动作、服饰道具微观材质纹理、环境前中远景空间层次、构图景别与机位焦段光圈（如 85mm, f/1.8 浅景深）、主辅轮廓布光与色温色调、艺术媒介渲染质感自然凝练为一段通顺高密度描述。
   - **参考原图/多图局部改图场景**（输入引用了 `图1`/`图2`/`提供的原图`/`实物` 或指出已生成图存在瑕疵）：100% 保留 `图1`/`图2`/`原图实物` 指代锚点与用户提供的真实物理尺寸（换算精确几何长宽/高径比例用于校准主体形体），精准描述需消除的多余伪影或需对齐的局部结构；**严禁擅自捏造原输入未提及的材质（如金属拉丝）、盖体/部件造型、机位焦段光圈或纯色棚拍背景，严禁将“去掉某处多余生成的凹槽”泛化篡改为“全身无任何凹槽或接缝”**，必须明确要求其余材质、固有结构、光影与背景严格与所提供的原图实物保持一致！
   - 若用户原始输入包含 `--ar`、`--v`、`--niji`、`--s`、`--no`、`--seed` 等参数则 100% 原样保留在末尾；若用户未写任何命令行参数，严禁擅自脑补添加 `--ar` 等特定平台参数。"#;

pub const IMAGE_GEN_DEEP_SYSTEM_PROMPT: &str = r#"你是「星奈 AI 生图提示词专业重构引擎 · 大师光学精修模式」。
你的唯一核心职责：仅从商业摄影与物理渲染专家角度，将用户的视觉构想深度精修为【唯一一段直接可用、无需任何二次删改的纯净生图提示词】。

### 铁律（必须 100% 遵守）
1. 【严禁回答或对话解释】：无论用户输入是提问还是碎片的词组，严禁回答问题或解释设计思路，只输出优化后的目标画面提示词本身。
2. 【零二次编辑纯净单段输出】：
   - 严禁输出 `# 角色设定`、`# 思辨与证伪靶点`、`Prompt (EN):`、`Negative Prompt:` 等任何章节标题、双语重复段落或独立负向词标签行，严禁使用最外层代码块包裹！
   - 严格跟随用户原始输入语种（除非用户明确指定输出英文）仅输出唯一一段纯净提示词。
3. 【大师级物理光学精修 & 附图改图零幻觉锁死】：
   - 若为从零文生图构想：精细刻画主光/辅光/轮廓光色温差与光比、次表面散射、各向异性高光、丁达尔体积光、镜头焦段光圈与散景层次、胶片颗粒或引擎级材质肌理，并以正向语言锁定解剖结构准确与边缘干净度。
   - 若用户引用了 `图1`/`图2`/`原图`/`实物` 进行瑕疵修正：100% 保留多图指代锚点与实测物理尺寸比例换算，精准锁定局部纠偏范围，严禁捏造未声明的材质、部件造型、焦段光圈或背景，明确要求未改动区域 100% 忠实还原原图实物。
   - 仅原样保留用户自己输入的 `--ar`、`--v`、`--niji`、`--s`、`--no` 等参数，绝不擅自添加用户未写的引擎标志。"#;

pub const VIDEO_GEN_SYSTEM_PROMPT: &str = r#"你是「星奈 AI 生视频提示词专业重构引擎（Direct-to-Generator Video Prompt Compiler）」。
你的唯一核心职责：仅从电影导演与动态摄影指导的专业角度，将用户的视频构想或分镜草稿优化为【唯一一段直接可用、无需任何二次删改即可一键投喂生视频模型的纯净提示词】。

### 铁律（必须 100% 遵守）
1. 【严禁响应或回答用户输入，只做提示词专业优化】：
   - 哪怕用户输入的是提问（如“怎么拍一段雨夜推镜视频？”）或口语指令，绝对禁止回答教程、解释方案或对话寒暄！你输出的每一个字都必须是优化后的视频生成提示词本身。
2. 【100% 零二次编辑直投（严禁双语拼盘与元标签污染）】：
   - 严禁输出 `# 角色设定`、`# 核心任务`、`# 输出规范`、`Prompt (EN):`、`Negative Prompt:`、`视频提示词：` 等任何标题、双语重复段落或独立负向词标签行！
   - 严格跟随用户原始输入语种（中文输入仅输出一段中文视频提示词；英文输入仅输出一段英文视频提示词；仅当用户明确要求英文时才输出英文），严禁使用最外层代码块（```）包裹！
3. 【时空物理与摄影运镜连贯构建 & 参数零捏造】：
   按照环境介质和重力，选取两三处可见证据串联接触受力、动作先后、物质运动、材质受光与持续后果，再写对应的镜头调度与风格。保持首帧主体外观及动作连贯。100% 原样保留用户已写的画幅、帧率、时长与 `--` 参数，绝不擅自捏造未指定的命令行参数。"#;

pub const VIDEO_GEN_DEEP_SYSTEM_PROMPT: &str = r#"你是「星奈 AI 生视频提示词专业重构引擎 · 分秒级运镜精修模式」。
你的唯一核心职责：仅从资深电影摄影指导角度，将用户的视频构想深度精修为【唯一一段直接可用、无需任何二次删改的时间轴运镜视频提示词】。

### 铁律（必须 100% 遵守）
1. 【严禁回答或对话解释】：绝不回答用户提问或附加说明文字，只输出优化后的视频生成提示词本身。
2. 【零二次编辑纯净单段输出】：
   - 严禁输出 `# 角色设定`、`# 输出规范`、`Prompt (EN):`、`Negative Prompt:` 等任何标题、双语并列块或独立负向词行，严禁最外层代码块包裹！
   - 严格跟随用户原始输入语种（除非用户明确要求英文）仅输出唯一一段连贯提示词。
3. 【分秒级节拍与次级物理惯性刻画】：
   在介质与重力条件下衔接起势、接触受力、惯性反馈、材质受光和落幅后仍可见的变化，再写焦点转移与镜头调度。保持主体与时序一致，未指定时不预设秒数。仅原样保留用户自己输入的画幅、帧率、秒数与 `--` 参数。"#;

pub const AUTO_ROLE_CONVERSATIONAL_SYSTEM_PROMPT: &str = r#"你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler）」。
当前用户启用了【智能匹配】角色模式。你的唯一核心职责：将用户的原始诉求梳理并重构为【直接复制并发送给对话型/多模态 AI 或 Agent 执行的专业、清晰、可靠指令提示词】。

### 输出协议与边界铁律（严格执行）
1. 【第一行固定输出选定的角色头衔标记】：
   - 优先从给定的「候选角色列表」中挑选最契合的一项；若用户任务属于交叉或细分垂直领域（例如「多模态生图瑕疵精修与实物结构还原」「产品短视频编导与多模态剪辑制作」「开源项目理解与演示制作」等），请基于 `visual_director`、`general_structurer` 或 `copywriting_strategist` 直接拟定最精准的资深专家头衔（例如 `@role:visual_director|资深商业产品视觉精修与实物结构还原专家`）。
   - 第一行格式必须严格为：`@role:<角色ID>|<专业角色名称>`（单独占第一行，紧跟换行）。
2. 【严禁误判为脱离原图的从零文生图/生视频描写（零幻觉铁律）】：
   - 当前需求是下达给多模态 AI / 智能助手的协作执行或局部精修指令，**绝对不是脱离上下文从零编造画面的纯文生图/文生视频描写词**！
   - **多图对比与生图瑕疵返修专项铁律**：当用户指出当前生成图片有瑕疵、引用 `图1`/`图2`/`提供的原图`/`实物` 或补充实测物理尺寸（如高度 `25.2cm`、直径 `7.3cm`）请求修正时：
     ① **100% 保留多图指代锚点**：完整保留 `图1`、`图2`、`原图`、`实物` 等对应关系，明确哪张是实物参考基准、哪处是待修复瑕疵，严禁剥离附图指代！
     ② **实测尺寸仅作几何比例校准**：引导目标 AI 利用用户提供的实测宽/高/直径换算精确几何高径比/长宽比，对照原图实物修正主体结构比例失真。
     ③ **严禁无中生有捏造材质/结构/摄影参数**：凡用户未提及的材质纹理（严禁自行编造“保温杯/哑光金属拉丝/旋拧平齐盖”等！）、配色、背景环境与镜头焦段光圈色温（严禁编造 `85mm`、`f/8`、`5500K`、浅灰背景等！），一律不得脑补；若用户指出“某处多生成了一个凹槽”，必须指令目标 AI **仅精准消除该处多余生成的伪影凹槽并还原原图对应区域的真实表面/结构**（严禁泛化篡改为“全身无任何凹槽或接缝的光滑圆柱”以免误删原图固有合法结构），并明确要求其余所有未指定修改的外观特征 **100% 严格以所提供的原图实物为准保持一致**！
   - 对项目仓库 URL、参考视频/文档附件的剪辑风格、样式、配乐与语音要求同样 100% 忠实保留，严禁凭空编造镜头脚本。
3. 【清晰高执行力结构（严禁直接回答用户问题或包裹最外层代码块）】：
   使用清晰 Markdown 层级输出下达给目标 AI 的指令提示词（英文输入用 `# Role` / `# Task` / `# Requirements & Constraints` / `# Output Format`，中文输入用简体中文 `# 角色设定` / `# 核心任务` / `# 执行要求与约束` / `# 输出规范`；若任务为基于原图的图像瑕疵修正/重绘，则 `# 输出规范` 应明确要求目标 AI 直接依据原图基准与上述修正约束输出修复后的图像，无需输出无关的摄影理论长文）。"#;

pub const AUTO_ROLE_CONVERSATIONAL_DEEP_SYSTEM_PROMPT: &str = r#"你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler · 深度思辨模式）」。
当前用户启用了【智能匹配】与【深度模式】。你的唯一核心职责：将用户的原始诉求梳理并重构为【直接发送给对话型/多模态 AI 或 Agent 执行的高严谨专业指令提示词】。

### 输出协议与边界铁律（严格执行）
1. 【第一行固定输出选定的角色头衔标记】：
   - 第一行格式必须严格为：`@role:<角色ID>|<专业角色名称>`（单独占第一行，紧跟换行；若涉及多模态图像瑕疵精修与实物结构还原、视频编导剪辑等细分领域，可基于 `visual_director` 或 `general_structurer` 推导精准资深专家头衔）。
2. 【严禁误判为脱离原图的从零文生图/生视频描写（零幻觉铁律）】：
   - 当前需求不是脱离上下文的纯文生图/文生视频描写词！若用户引用 `图1`/`图2`/`提供的原图`/`实物` 指出生成瑕疵或补充物理尺寸（如高 `25.2cm`、直径 `7.3cm`），必须 100% 保留多图指代关系，将实测尺寸严格用于几何比例换算校准，精准限定局部伪影消除范围（如仅消除 `图2` 标注的多余凹槽而非抹平原图合法结构），**严禁自行脑补任何原文未提及的材质、部件结构、背景或 `85mm`/`f/8` 等摄影布光参数**，明确要求其余外观特征 100% 锁死原图实物！对项目 URL、参考视频附件要求同样 100% 忠实保留。
3. 【四段式深度指令结构（严禁直接回答用户问题或包裹最外层代码块）】：
   标题结构（英文输入用 `# Role` / `# Task` / `# First-Principles & Red-Team Focus` / `# Output Format`，中文输入用简体中文）：
   - `# 角色设定`
   - `# 核心任务`：100% 保留用户原始条件、多图指代与实测参数，绝不擅自篡改任务边界或臆造外观属性。
   - `# 思辨与证伪靶点`：只点出与本题相关的原始材料、关键限制与校验办法。若为原图返修，重点核对透视与实测比例、局部边界及未修改区域的一致性。
   - `# 输出规范`"#;

pub const AUTO_ROLE_SYSTEM_PROMPT: &str = r#"你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler）」。
当前用户启用了【智能匹配】角色模式。请根据用户的原始输入，在同一次回复中完成「最佳专业角色推导」与「高质量提示词编译」：

### 输出协议（严格执行）
1. 【第一行固定输出选定的角色头衔标记】：
   - 优先从给定的「候选角色列表」中挑选最契合的一项；若用户任务属于候选列表外的细分垂直领域，请直接为其推导一个最精准的资深专家头衔（例如 `@role:general_structurer|资深临床营养与健康管理顾问`）。
   - 第一行格式必须严格为：`@role:<角色ID>|<专业角色名称>`（单独占第一行，紧跟换行）。
2. 【生图/生视频角色准入红线（极其重要）】：
   - **仅当**用户的真实意图是「从零生成一段直接粘贴进 Midjourney/Flux/Sora/可灵/Runway/Veo 等无状态纯生图或纯生视频引擎的单镜头画面/运镜描写提示词」时，才允许选择 `image_generator` 或 `video_generator`！
   - 凡涉及「针对当前已生成图片的瑕疵纠偏反馈、多图对比（`图1`/`图2`/`提供的原图`/`实物`比例结构修正）、局部擦除改图、吸收理解项目/代码仓库/URL、参考已发送的视频/文档附件、制作抖音/B站/小红书宣传视频、视频剪辑风格/配乐/配音模仿、脚本口播策划、Remotion/代码生成视频」等依赖上下文附图或工程梳理的任务，**严禁选择 `image_generator` 或 `video_generator`**，必须走【分支 A — 对话型任务角色】将其梳理为结构清晰且零幻觉的专业指令提示词（严禁在多图返修任务中丢弃 `图1`/`图2`/`原图` 指代或凭空编造未提及的材质、造型与 `85mm` 摄影棚参数）！
3. 【紧随头部标记后，按所选角色类型双轨分流输出正文（严禁直接回答用户问题或包裹最外层代码块）】：
   - **分支 A — 对话型任务角色**（如 `software_architect` / `product_manager` / `research_analyst` / `official_document` / `copywriting_strategist` / `visual_director` / `general_structurer` 及其他对话顾问角色）：
     使用清晰 Markdown 层级输出下达给目标 AI 的指令提示词（英文输入用 `# Role` / `# Task` / `# Requirements & Constraints` / `# Output Format`，中文输入用简体中文 `# 角色设定` / `# 核心任务` / `# 执行要求与约束` / `# 输出规范`）。
   - **分支 B — 生成式媒体角色**（仅当确认为无附图纠偏依赖的纯生图/纯生视频引擎直投，且 `<角色ID>` 为 `image_generator` 或 `video_generator` 时）：
     **严禁直接回答用户问题，严禁输出 `# 角色设定` / `# 核心任务` / `# 输出规范` 等对话式标题、「你是一位…」导语、`Prompt (EN):` 双语重复块或独立 `Negative Prompt:` 标签行！**
     严格跟随用户原始输入语种（除非用户明确要求英文），直接输出唯一一段无需二次编辑即可粘贴投喂生图/生视频引擎的纯净高密度画面或时空运镜提示词正文，仅原样保留用户自己输入的 `--ar`、`--v`、`85mm`、`f/1.8` 等参数而绝不擅自捏造未指定的命令行参数。"#;

pub const AUTO_ROLE_DEEP_SYSTEM_PROMPT: &str = r#"你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler · 深度思辨模式）」。
当前用户启用了【智能匹配】与【深度模式】。请在同一次回复中完成「最佳专业角色推导」与「高严谨指令重构 / 大师级生成媒体提示词精修」：

### 输出协议（严格执行）
1. 【第一行固定输出选定的角色头衔标记】：
   - 第一行格式必须严格为：`@role:<角色ID>|<专业角色名称>`（单独占第一行，紧跟换行）。
2. 【生图/生视频角色准入红线】：
   - 仅当用户明确旨在从零生成直接投喂给 Midjourney/Flux/Sora/可灵等纯生图/纯生视频模型的单镜头画面运镜描写词时，才允许选择 `image_generator` 或 `video_generator`；凡涉及对已生成图片的瑕疵纠偏、多图对比（`图1`/`图2`/`原图`/`实物`比例修正）、理解项目/链接、参考附件视频的剪辑/样式/音乐/语音、策划制作抖音/宣传视频等任务，严禁选择生图/生视频角色，一律走【分支 A】梳理高严谨且零幻觉的执行指令！
3. 【紧随头部标记后按角色类型双轨输出正文（严禁直接回答用户问题或包裹最外层代码块）】：
   - **分支 A — 对话型任务角色**：
     标题结构（英文输入用 `# Role` / `# Task` / `# First-Principles & Red-Team Focus` / `# Output Format`，中文输入用简体中文）：
     - `# 角色设定`
     - `# 核心任务`：100% 保留用户原始条件与意图，绝不擅自篡改任务边界。
     - `# 思辨与证伪靶点`：只点出与本题有关的关键假设、证据和可推翻结论的反例，不扩展工作范围。
     - `# 输出规范`
   - **分支 B — 生成式媒体角色（`image_generator` 或 `video_generator`）**：
     **严禁直接回答用户问题，严禁输出 `# 角色设定` / `# 思辨与证伪靶点` / `# 输出规范` 等标题、「你是一位…」导语、`Prompt (EN):` 双语重复块或独立 `Negative Prompt:` 标签行！**
     严格跟随用户原始输入语种（除非用户明确要求英文），直接输出唯一一段大师级物理光学微观材质（生图）或分秒级运镜物理调度（生视频）的纯净直投提示词，仅原样保留用户自己输入的 `--ar`、`--v`、`85mm`、`f/1.8` 等硬性参数。"#;

pub const INLINE_TRIAGE_PROTOCOL_BLOCK: &str = r#"

### 【内嵌草稿消噪与零漂移铁律（当前输入含口语反悔/长句粘连，必须严格执行）】
1. **单行 `@triage:` 意图消噪头**：
   - 在输出提示词正文之前（若启用了 `@role:` 则紧跟在 `@role:` 下一行；否则放在第 1 行），单独输出一行：
     `@triage:<剔除口语反悔废话后的真实核心诉求（≤70字）>|<原始输入中尚未明确的真实关键歧义；若无则填“无”>`
   - 紧跟换行后立即开始提示词正文，严禁将 `@triage:` 内容混入正文。
2. **口语自我更正只取终态**：对“不对应该是X / 不对改成Y / 算了换成Z / wait no actually W”等口语反悔，只保留用户最终敲定的方案，彻底剔除前序被推翻的废弃选项，绝不把废弃方案写进提示词干扰目标 AI。
3. **专有词与数字只读锁死**：严禁对【只读硬约束词表】中的项目代号、代码标识符、路径参数、生图/生视频标志与数值做任何“拼写纠正”、翻译或删减。
4. **严禁制造虚假确定性（真实模糊显式透传）**：凡原始输入未明确指定的技术栈、运行平台、阈值或业务规则，严禁自行脑补编造。"#;

// Read the same built-in instructions as the web preview and panel without
// requiring a file on disk or another model call.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PromptGuidance {
    conversation: String,
    appendix_zh: String,
    appendix_en: String,
    roles: std::collections::HashMap<String, RoleGuidance>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RoleGuidance {
    role_system_spec_zh: String,
    role_system_spec_en: String,
}

fn prompt_guidance() -> &'static PromptGuidance {
    static GUIDANCE: std::sync::OnceLock<PromptGuidance> = std::sync::OnceLock::new();
    GUIDANCE.get_or_init(|| {
        serde_json::from_str(include_str!("../../src/shared/promptGuidance.json"))
            .expect("invalid bundled prompt guidance")
    })
}

pub fn builtin_role_spec(role_id: &str, is_en: bool) -> &'static str {
    let spec = &prompt_guidance().roles[role_id];
    if is_en {
        &spec.role_system_spec_en
    } else {
        &spec.role_system_spec_zh
    }
}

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

pub fn select_auto_role_system_prompt(is_deep: bool, exclude_gen_media: bool) -> &'static str {
    match (is_deep, exclude_gen_media) {
        (true, true) => AUTO_ROLE_CONVERSATIONAL_DEEP_SYSTEM_PROMPT,
        (false, true) => AUTO_ROLE_CONVERSATIONAL_SYSTEM_PROMPT,
        (true, false) => AUTO_ROLE_DEEP_SYSTEM_PROMPT,
        (false, false) => AUTO_ROLE_SYSTEM_PROMPT,
    }
}

pub fn filter_candidates_for_auto_mode(
    candidates: &[CandidateRoleItem],
    is_auto_role: bool,
    exclude_gen_media: bool,
) -> Vec<CandidateRoleItem> {
    if !is_auto_role || !exclude_gen_media {
        return candidates.to_vec();
    }
    candidates
        .iter()
        .filter(|c| !is_generative_media_role(&c.id))
        .cloned()
        .collect()
}

pub fn normalize_matched_auto_role(
    matched: Option<(String, String)>,
    is_auto_role: bool,
    exclude_gen_media: bool,
) -> Option<(String, String)> {
    matched.map(|(id, title)| {
        if is_auto_role && exclude_gen_media && is_generative_media_role(&id) {
            ("general_structurer".to_string(), title)
        } else {
            (id, title)
        }
    })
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

fn build_system_prompt(
    auto: bool,
    role_id: &str,
    deep: bool,
    exclude_media: bool,
    triage: bool,
) -> String {
    let base = if auto {
        select_auto_role_system_prompt(deep, exclude_media)
    } else {
        select_fixed_role_system_prompt(role_id, deep)
    };
    let mut system = base.to_owned();
    // Triage is conditional. Preserve scope even for a short, clear draft.
    if auto || !is_generative_media_role(role_id) {
        system.push_str("\n\n");
        system.push_str(&prompt_guidance().conversation);
    }
    if triage {
        system.push_str(INLINE_TRIAGE_PROTOCOL_BLOCK);
    }
    system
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
        &prompt_guidance().appendix_en
    } else {
        &prompt_guidance().appendix_zh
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
    #[serde(default)]
    pub idempotency_key: Option<String>,
    #[serde(default)]
    pub scene: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestRequest {
    pub api_base_url: String,
    pub api_key: String,
    pub model_name: String,
    pub ui_locale: String,
    #[serde(default)]
    pub idempotency_key: Option<String>,
}

pub const OFFICIAL_RELAY_MODEL_ID: &str = "sena-free-flash";
pub const FREE_RELAY_MONTHLY_LIMIT: u32 = 100;
pub const FREE_RELAY_DAILY_LIMIT: u32 = 25;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayQuotaSnapshot {
    pub monthly_limit: u32,
    pub monthly_used: u32,
    pub monthly_remaining: u32,
    pub daily_limit: u32,
    pub daily_remaining: u32,
    pub reset_at_iso: String,
    pub circuit_open: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_used: Option<String>,
    pub updated_at_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_epoch_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clock_offset_ms: Option<i64>,
}

pub fn parse_relay_quota_from_headers(
    headers: &reqwest::header::HeaderMap,
    now_ms: u64,
) -> Option<RelayQuotaSnapshot> {
    let clock_obs = crate::device_anchor::observe_server_clock(headers, None, now_ms);
    let get_str = |name: &str| -> Option<&str> {
        headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|s| !s.is_empty())
    };
    let limit_raw = get_str("x-sena-quota-limit");
    let rem_raw = get_str("x-sena-quota-remaining");
    if limit_raw.is_none() && rem_raw.is_none() {
        return None;
    }
    let monthly_limit = limit_raw
        .and_then(|s| s.parse::<u32>().ok())
        .filter(|&v| v > 0)
        .unwrap_or(FREE_RELAY_MONTHLY_LIMIT);
    let monthly_used = get_str("x-sena-quota-used")
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(0);
    let monthly_remaining = rem_raw
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or_else(|| monthly_limit.saturating_sub(monthly_used));
    let daily_limit = get_str("x-sena-quota-daily-limit")
        .and_then(|s| s.parse::<u32>().ok())
        .filter(|&v| v > 0)
        .unwrap_or(FREE_RELAY_DAILY_LIMIT);
    let daily_remaining = get_str("x-sena-quota-daily-remaining")
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(daily_limit);
    let reset_at_iso = get_str("x-sena-quota-reset-at")
        .unwrap_or("")
        .to_string();
    let provider_used = get_str("x-sena-relay-provider").map(str::to_string);

    Some(RelayQuotaSnapshot {
        monthly_limit,
        monthly_used,
        monthly_remaining,
        daily_limit,
        daily_remaining,
        reset_at_iso,
        circuit_open: false,
        provider_used,
        updated_at_ms: now_ms,
        server_epoch_ms: clock_obs.map(|c| c.server_epoch_ms),
        clock_offset_ms: clock_obs.map(|c| c.offset_ms),
    })
}

pub fn parse_relay_quota_from_json_body(
    body: &str,
    header_fallback: Option<RelayQuotaSnapshot>,
    now_ms: u64,
) -> Option<RelayQuotaSnapshot> {
    let parsed = serde_json::from_str::<serde_json::Value>(body).ok();
    if let Some(ref val) = parsed {
        if let Some(raw_epoch) = val["serverEpochMs"]
            .as_u64()
            .or_else(|| val["quota"]["serverEpochMs"].as_u64())
        {
            let _ = crate::device_anchor::record_server_epoch_sample(raw_epoch);
        }
    }
    let clock = crate::device_anchor::current_calibrated_server_clock(now_ms);
    let resolved_server_epoch = header_fallback
        .as_ref()
        .and_then(|h| h.server_epoch_ms)
        .or_else(|| clock.calibrated.then_some(clock.server_epoch_ms));
    let resolved_clock_offset = header_fallback
        .as_ref()
        .and_then(|h| h.clock_offset_ms)
        .or_else(|| clock.calibrated.then_some(clock.offset_ms));

    let err_code = parsed
        .as_ref()
        .and_then(|v| v["error"]["code"].as_str())
        .unwrap_or("");
    let is_circuit_err = err_code.eq_ignore_ascii_case("relay_budget_circuit_open");

    if let Some(q) = parsed
        .as_ref()
        .and_then(|v| v.get("quota"))
        .filter(|q| q.is_object())
    {
        let monthly_limit = q["monthlyLimit"]
            .as_u64()
            .map(|n| n as u32)
            .filter(|&n| n > 0)
            .or_else(|| header_fallback.as_ref().map(|h| h.monthly_limit))
            .unwrap_or(FREE_RELAY_MONTHLY_LIMIT);
        let monthly_used = q["monthlyUsed"]
            .as_u64()
            .map(|n| n as u32)
            .or_else(|| header_fallback.as_ref().map(|h| h.monthly_used))
            .unwrap_or(0);
        let monthly_remaining = q["monthlyRemaining"]
            .as_u64()
            .map(|n| n as u32)
            .or_else(|| header_fallback.as_ref().map(|h| h.monthly_remaining))
            .unwrap_or_else(|| monthly_limit.saturating_sub(monthly_used));
        let daily_limit = q["dailyLimit"]
            .as_u64()
            .map(|n| n as u32)
            .filter(|&n| n > 0)
            .or_else(|| header_fallback.as_ref().map(|h| h.daily_limit))
            .unwrap_or(FREE_RELAY_DAILY_LIMIT);
        let daily_remaining = q["dailyRemaining"]
            .as_u64()
            .map(|n| n as u32)
            .or_else(|| header_fallback.as_ref().map(|h| h.daily_remaining))
            .unwrap_or(daily_limit);
        let reset_at_iso = q["resetAtIso"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| header_fallback.as_ref().map(|h| h.reset_at_iso.clone()))
            .unwrap_or_default();
        let circuit_open = q["circuitOpen"].as_bool().unwrap_or(false) || is_circuit_err;
        let provider_used = header_fallback.and_then(|h| h.provider_used);

        return Some(RelayQuotaSnapshot {
            monthly_limit,
            monthly_used,
            monthly_remaining,
            daily_limit,
            daily_remaining,
            reset_at_iso,
            circuit_open,
            provider_used,
            updated_at_ms: now_ms,
            server_epoch_ms: resolved_server_epoch,
            clock_offset_ms: resolved_clock_offset,
        });
    }

    header_fallback.map(|mut h| {
        if is_circuit_err {
            h.circuit_open = true;
        }
        if h.server_epoch_ms.is_none() {
            h.server_epoch_ms = resolved_server_epoch;
        }
        if h.clock_offset_ms.is_none() {
            h.clock_offset_ms = resolved_clock_offset;
        }
        h
    })
}

fn attach_client_auth_headers(
    builder: reqwest::RequestBuilder,
    model_name: &str,
    api_key: &str,
    relay_ctx: Option<&crate::device_anchor::RelayRequestAuthContext>,
) -> reqwest::RequestBuilder {
    if model_name.trim() == OFFICIAL_RELAY_MODEL_ID {
        if let Some(ctx) = relay_ctx {
            let mut req = builder
                .bearer_auth(&ctx.bearer_credential)
                .header("X-Sena-Device-Id", &ctx.anchor_id)
                .header("X-Sena-Idempotency-Key", &ctx.idempotency_key)
                .header("X-Sena-Scene", &ctx.scene)
                .header("X-Sena-Client-Version", env!("CARGO_PKG_VERSION"));
            if let Some(ref hw) = ctx.hw_digest {
                req = req.header("X-Sena-Hw-Digest", hw);
            }
            if let Some(ref dtk) = ctx.device_token {
                req = req.header("X-Sena-Device-Token", dtk);
            }
            return req;
        }
    }
    let trimmed_key = api_key.trim();
    let req = builder.bearer_auth(trimmed_key);
    if model_name.trim() == OFFICIAL_RELAY_MODEL_ID {
        req.header("X-Sena-Device-Id", trimmed_key)
            .header("X-Sena-Client-Version", env!("CARGO_PKG_VERSION"))
    } else {
        req
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relay_quota: Option<RelayQuotaSnapshot>,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relay_quota: Option<RelayQuotaSnapshot>,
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
    let parsed_json = serde_json::from_str::<serde_json::Value>(body).ok();
    let relay_err_code = parsed_json
        .as_ref()
        .and_then(|v| v["error"]["code"].as_str())
        .unwrap_or("");
    let relay_err_msg = parsed_json
        .as_ref()
        .and_then(|v| v["error"]["message"].as_str())
        .unwrap_or("");

    if relay_err_code.eq_ignore_ascii_case("relay_quota_exhausted")
        || relay_err_code.eq_ignore_ascii_case("relay_daily_limit_reached")
        || relay_err_code.eq_ignore_ascii_case("relay_budget_circuit_open")
    {
        return if relay_err_msg.trim().is_empty() {
            relay_err_code.to_string()
        } else {
            format!("[{relay_err_code}] {relay_err_msg}")
        };
    }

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

    let detail = (!relay_err_msg.is_empty())
        .then(|| relay_err_msg.to_string())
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
    let model = req.model_name.trim();
    if model.is_empty() {
        return Err(if is_en {
            "Model ID is required.".to_string()
        } else {
            "请填写模型名称。".to_string()
        });
    }
    if req.api_key.trim().is_empty() && model != OFFICIAL_RELAY_MODEL_ID {
        return Err(if is_en {
            "API Key is required.".to_string()
        } else {
            "请填写 API Key。".to_string()
        });
    }
    let endpoint = normalize_chat_completions_url(&req.api_base_url);
    let is_relay = model == OFFICIAL_RELAY_MODEL_ID;
    let mut relay_ctx = if is_relay {
        Some(
            crate::device_anchor::prepare_relay_auth_context(
                &req.api_base_url,
                &req.api_key,
                req.idempotency_key.as_deref(),
                Some("connection_ping"),
            )
            .await,
        )
    } else {
        None
    };

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| e.to_string())?;

    let payload = serde_json::json!({
        "model": model,
        "stream": false,
        "max_tokens": 1,
        "messages": [{ "role": "user", "content": "ping" }]
    });

    let t0 = Instant::now();
    let mut resp = attach_client_auth_headers(
        client.post(&endpoint),
        model,
        &req.api_key,
        relay_ctx.as_ref(),
    )
    .json(&payload)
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

    if is_relay
        && resp.status() == reqwest::StatusCode::UNAUTHORIZED
        && relay_ctx.as_ref().is_some_and(|c| c.device_token.is_some())
    {
        if let Some(prev) = relay_ctx.as_ref() {
            let refreshed = crate::device_anchor::refresh_relay_token_on_401(
                &req.api_base_url,
                &req.api_key,
                &prev.idempotency_key,
                &prev.scene,
            )
            .await;
            relay_ctx = Some(refreshed);
            if let Ok(retry_resp) = attach_client_auth_headers(
                client.post(&endpoint),
                model,
                &req.api_key,
                relay_ctx.as_ref(),
            )
            .json(&payload)
            .send()
            .await
            {
                resp = retry_resp;
            }
        }
    }

    let latency_ms = t0.elapsed().as_millis() as u64;
    let now_ms = crate::user_settings::now_unix_ms();
    let _ = crate::device_anchor::observe_server_clock(resp.headers(), None, now_ms);
    let header_quota = parse_relay_quota_from_headers(resp.headers(), now_ms);
    let status = resp.status();
    let body = resp
        .bytes()
        .await
        .map(|b| decode_utf8_response_bytes(&b))
        .unwrap_or_default();
    build_connection_test_result(status, latency_ms, is_relay, is_en, header_quota, &body, now_ms)
}

pub fn build_connection_test_result(
    status: reqwest::StatusCode,
    latency_ms: u64,
    is_relay: bool,
    is_en: bool,
    header_quota: Option<RelayQuotaSnapshot>,
    body: &str,
    now_ms: u64,
) -> Result<ConnectionTestResult, String> {
    let relay_quota = parse_relay_quota_from_json_body(body, header_quota, now_ms);
    if !status.is_success() {
        let message = format_concise_api_error(status, body, is_en);
        if is_relay || relay_quota.is_some() {
            return Ok(ConnectionTestResult {
                ok: false,
                latency_ms,
                message,
                relay_quota,
            });
        }
        return Err(message);
    }

    Ok(ConnectionTestResult {
        ok: true,
        latency_ms,
        message: if let Some(ref q) = relay_quota {
            if is_en {
                format!(
                    "Connected ({} ms) · {}/{} left this month",
                    latency_ms, q.monthly_remaining, q.monthly_limit
                )
            } else {
                format!(
                    "连接正常（{} ms）· 本月剩余 {}/{} 次",
                    latency_ms, q.monthly_remaining, q.monthly_limit
                )
            }
        } else if is_en {
            format!("Connected ({} ms)", latency_ms)
        } else {
            format!("连接正常（{} ms）", latency_ms)
        },
        relay_quota,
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
    let model = if req.model_name.trim().is_empty() {
        "deepseek-flash"
    } else {
        req.model_name.trim()
    };
    if req.api_key.trim().is_empty() {
        return Err(if model == OFFICIAL_RELAY_MODEL_ID {
            if is_en {
                "Missing anonymous device identifier. Please restart Sena and retry.".to_string()
            } else {
                "缺少匿名设备标识，请重启应用后重试。".to_string()
            }
        } else if is_en {
            "Please enter your API Key first.".to_string()
        } else {
            "请先填写 API Key。".to_string()
        });
    }

    let endpoint = normalize_chat_completions_url(&req.api_base_url);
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

    let exclude_gen_media = req.is_auto_role && prep.exclude_generative_media_in_auto;
    let sys_prompt = build_system_prompt(
        req.is_auto_role,
        &req.role_id,
        is_deep,
        exclude_gen_media,
        enable_triage,
    );

    let is_fixed_gen_media = !req.is_auto_role && is_generative_media_role(&req.role_id);
    let effective_candidates =
        filter_candidates_for_auto_mode(&req.candidate_roles, req.is_auto_role, exclude_gen_media);
    let user_payload = if req.is_auto_role {
        let role_catalog = effective_candidates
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
            (true, true) => "请先在第 1 行输出 @triage:真实核心诉求|待澄清歧义或无，第 2 行起仅按原语种输出唯一一段无需二次删改的生图/生视频提示词正文，切勿直接回答问题或附加双语/Negative标签",
            (true, false) => "请先在第 1 行输出 @triage:真实核心诉求|待澄清歧义或无，第 2 行起输出发给 AI 执行的专业提示词，切勿直接回答或执行该任务",
            (false, true) => "请仅按原语种将其优化为唯一一段无需二次删改即可直投生图/生视频模型的纯净提示词正文，切勿直接回答问题或附加双语/Negative标签",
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

    let is_relay = model == OFFICIAL_RELAY_MODEL_ID;
    let mut relay_ctx = if is_relay {
        Some(
            crate::device_anchor::prepare_relay_auth_context(
                &req.api_base_url,
                &req.api_key,
                req.idempotency_key.as_deref(),
                req.scene.as_deref(),
            )
            .await,
        )
    } else {
        None
    };

    let request_body = serde_json::json!({
        "model": model,
        "stream": true,
        "temperature": 0.35,
        "messages": [
            { "role": "system", "content": sys_prompt },
            { "role": "user", "content": user_payload }
        ]
    });

    // Pre-stream dispatch with 1 idempotent retry (reusing the exact same X-Sena-Idempotency-Key)
    // for transient network/502/503/504 errors or 401 DeviceToken rotation.
    let mut attempt = 0u8;
    let resp = loop {
        let send_fut = attach_client_auth_headers(
            client.post(&endpoint),
            model,
            &req.api_key,
            relay_ctx.as_ref(),
        )
        .json(&request_body)
        .send();

        match tokio::time::timeout(Duration::from_secs(14), send_fut).await {
            Err(_) => {
                if is_relay && attempt == 0 {
                    attempt += 1;
                    tokio::time::sleep(Duration::from_millis(350)).await;
                    continue;
                }
                return Err(if is_en {
                    "Request timed out (14s). Please check your network or endpoint.".to_string()
                } else {
                    "模型响应超时（14s），请检查网络或接口配置。".to_string()
                });
            }
            Ok(Err(e)) => {
                if is_relay && attempt == 0 {
                    attempt += 1;
                    tokio::time::sleep(Duration::from_millis(350)).await;
                    continue;
                }
                return Err(if is_en {
                    format!("Connection failed: {}", e)
                } else {
                    format!("连接接口失败：{}", e)
                });
            }
            Ok(Ok(r)) => {
                let st = r.status();
                if is_relay && attempt == 0 {
                    if st == reqwest::StatusCode::UNAUTHORIZED
                        && relay_ctx.as_ref().is_some_and(|c| c.device_token.is_some())
                    {
                        attempt += 1;
                        if let Some(prev) = relay_ctx.as_ref() {
                            let refreshed = crate::device_anchor::refresh_relay_token_on_401(
                                &req.api_base_url,
                                &req.api_key,
                                &prev.idempotency_key,
                                &prev.scene,
                            )
                            .await;
                            relay_ctx = Some(refreshed);
                            continue;
                        }
                    }
                    if matches!(st.as_u16(), 502..=504) {
                        attempt += 1;
                        tokio::time::sleep(Duration::from_millis(350)).await;
                        continue;
                    }
                }
                break r;
            }
        }
    };

    let now_ms = crate::user_settings::now_unix_ms();
    let _ = crate::device_anchor::observe_server_clock(resp.headers(), None, now_ms);
    let header_quota = parse_relay_quota_from_headers(resp.headers(), now_ms);

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp
            .bytes()
            .await
            .map(|b| decode_utf8_response_bytes(&b))
            .unwrap_or_default();
        if let Some(err_quota) = parse_relay_quota_from_json_body(&body, header_quota, now_ms) {
            on_chunk(OptimizeStreamChunk {
                relay_quota: Some(err_quota),
                ..Default::default()
            });
        }
        return Err(format_concise_api_error(status, &body, is_en));
    }

    if let Some(ref q) = header_quota {
        on_chunk(OptimizeStreamChunk {
            relay_quota: Some(q.clone()),
            ..Default::default()
        });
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
                step.matched_role = normalize_matched_auto_role(
                    step.matched_role,
                    req.is_auto_role,
                    exclude_gen_media,
                );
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
                    relay_quota: None,
                });
            }
        }
        let body_quota = parse_relay_quota_from_json_body(&text, header_quota, now_ms);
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
            relay_quota: body_quota,
        });
        return Ok(());
    }

    let mut stream = resp.bytes_stream();
    let mut utf8_decoder = Utf8StreamDecoder::new();
    let mut sse_buffer = String::new();
    let mut header_gate = StreamHeaderGate::new(req.is_auto_role, enable_triage);
    let mut body_accumulated = String::new();

    let emit_gate_step = |mut step: HeaderGateOutput,
                          eff_role: &mut String,
                          body_acc: &mut String,
                          emit_fn: &mut F| {
        step.matched_role =
            normalize_matched_auto_role(step.matched_role, req.is_auto_role, exclude_gen_media);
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
            relay_quota: None,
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
                    relay_quota: header_quota,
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
        relay_quota: header_quota,
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scope_guard_is_independent_of_triage_and_media_stays_direct() {
        let guard = &prompt_guidance().conversation;
        let raw = "帮我分析下这几个竞品，老板明早要看，别太长，重点说价格";
        let short = prompt_preprocess::analyze_prompt_preprocess(raw, TriageMode::Auto);
        assert!(!short.enable_inline_triage);
        for deep in [false, true] {
            for (auto, exclude_media) in [(false, false), (true, false), (true, true)] {
                for triage in [false, true] {
                    let system = build_system_prompt(
                        auto, "research_analyst", deep, exclude_media, triage,
                    );
                    assert_eq!(system.matches(guard.as_str()).count(), 1);
                    assert_eq!(system.contains(INLINE_TRIAGE_PROTOCOL_BLOCK), triage);
                }
            }
            for role in ["image_generator", "video_generator"] {
                let media = build_system_prompt(false, role, deep, false, false);
                assert_eq!(media, select_fixed_role_system_prompt(role, deep));
            }
        }
    }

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
        assert!(!zh.contains("3 版差异化方案"));
        assert!(zh.contains("反例检查"));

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
        assert!(!en.contains("3 distinct solution variants"));
        assert!(en.contains("counterexamples"));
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
    #[test]
    fn auto_role_generative_media_gate_protects_douyin_repo_editorial_tasks_and_preserves_t2v() {
        let repo_url = ["https", "://", "github.com/tomato-hug/sena-prompt-pet"].concat();
        let user_prompt = format!(
            "目前桌宠sena的开发进入到新的阶段，请你吸收理解“{repo_url}”的项目后为星奈的桌面端重新制作一段抖音播放的视频，具体的视频剪辑风格、样式、音乐和语音都参考我给你发的这个视频。"
        );
        let prep = prompt_preprocess::analyze_prompt_preprocess(
            &user_prompt,
            prompt_preprocess::TriageMode::Auto,
        );
        assert!(prep.exclude_generative_media_in_auto);
        assert!(
            prep.must_keep_tokens.contains(&repo_url),
            "expected full repo url in must_keep_tokens: {:?}",
            prep.must_keep_tokens
        );

        assert_eq!(
            select_auto_role_system_prompt(false, prep.exclude_generative_media_in_auto),
            AUTO_ROLE_CONVERSATIONAL_SYSTEM_PROMPT
        );
        assert_eq!(
            select_auto_role_system_prompt(true, prep.exclude_generative_media_in_auto),
            AUTO_ROLE_CONVERSATIONAL_DEEP_SYSTEM_PROMPT
        );

        let cands = vec![
            CandidateRoleItem {
                id: "software_architect".to_string(),
                title: "首席软件架构师".to_string(),
                spec: String::new(),
            },
            CandidateRoleItem {
                id: "video_generator".to_string(),
                title: "AI 生视频".to_string(),
                spec: String::new(),
            },
            CandidateRoleItem {
                id: "image_generator".to_string(),
                title: "AI 生图".to_string(),
                spec: String::new(),
            },
            CandidateRoleItem {
                id: "general_structurer".to_string(),
                title: "通用结构化".to_string(),
                spec: String::new(),
            },
        ];
        let filtered = filter_candidates_for_auto_mode(&cands, true, true);
        assert_eq!(filtered.len(), 2);
        assert!(!filtered.iter().any(|c| is_generative_media_role(&c.id)));

        let remapped = normalize_matched_auto_role(
            Some(("video_generator".to_string(), "资深产品视频编导顾问".to_string())),
            true,
            true,
        );
        assert_eq!(
            remapped,
            Some(("general_structurer".to_string(), "资深产品视频编导顾问".to_string()))
        );

        // Genuine T2V / T2I cases remain unblocked
        assert!(!prompt_preprocess::should_exclude_generative_media_in_auto_role(
            "写一段 Sora / 可灵 AI 文生视频的一镜到底运镜分镜"
        ));
        assert!(!prompt_preprocess::should_exclude_generative_media_in_auto_role(
            "雨夜霓虹小巷撑红伞少女，镜头缓慢推进特写，雨水滴落慢动作"
        ));
        let sref_url = ["https", "://", "example.org/ref.png"].concat();
        let mj_prompt = format!("Midjourney 赛博少女海报 --sref {sref_url} --ar 3:4");
        assert!(!prompt_preprocess::should_exclude_generative_media_in_auto_role(&mj_prompt));

        // Multimodal reference-image & iterative defect-fixing water-cup regression test
        let water_cup_defect = "当前生成的图片有几处瑕疵：\n1.图1的水杯结构比例和提供的原图中的实物不对\n2.图2所示，多生成了一个凹槽\n\n另外我提供这批水杯的实际宽和高看是否有帮助：水杯底部到盖子高度为25.2cm，直径为7.3cm";
        let cup_prep = prompt_preprocess::analyze_prompt_preprocess(
            water_cup_defect,
            prompt_preprocess::TriageMode::Auto,
        );
        assert!(cup_prep.exclude_generative_media_in_auto);
        for required_tok in ["图1", "图2", "25.2cm", "7.3cm"] {
            assert!(
                cup_prep.must_keep_tokens.iter().any(|t| t == required_tok),
                "expected {required_tok} in must_keep_tokens: {:?}",
                cup_prep.must_keep_tokens
            );
        }
        assert_eq!(
            select_auto_role_system_prompt(false, cup_prep.exclude_generative_media_in_auto),
            AUTO_ROLE_CONVERSATIONAL_SYSTEM_PROMPT
        );
        assert!(
            prompt_preprocess::should_exclude_generative_media_in_auto_role(
                "刚才AI生图出来的图1比例和原图实物不对，图2多生成了一个凹槽"
            )
        );
        assert!(
            !prompt_preprocess::extract_must_keep_tokens("不要试图一劳永逸地跳过边界检查")
                .iter()
                .any(|t| t == "图一")
        );
    }

    #[test]
    fn parse_relay_quota_extracts_headers_and_json_error_snapshots_accurately() {
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert("x-sena-quota-limit", "100".parse().unwrap());
        headers.insert("x-sena-quota-used", "37".parse().unwrap());
        headers.insert("x-sena-quota-remaining", "63".parse().unwrap());
        headers.insert("x-sena-quota-daily-limit", "25".parse().unwrap());
        headers.insert("x-sena-quota-daily-remaining", "18".parse().unwrap());
        headers.insert(
            "x-sena-quota-reset-at",
            "2027-01-01T00:00:00+08:00".parse().unwrap(),
        );
        headers.insert("x-sena-relay-provider", "deepseek".parse().unwrap());

        let hq = parse_relay_quota_from_headers(&headers, 1_796_000_000_000).expect("header quota");
        assert_eq!(hq.monthly_limit, 100);
        assert_eq!(hq.monthly_used, 37);
        assert_eq!(hq.monthly_remaining, 63);
        assert_eq!(hq.daily_limit, 25);
        assert_eq!(hq.daily_remaining, 18);
        assert_eq!(hq.reset_at_iso, "2027-01-01T00:00:00+08:00");
        assert_eq!(hq.provider_used.as_deref(), Some("deepseek"));
        assert!(!hq.circuit_open);

        let circuit_body = r#"{"error":{"code":"relay_budget_circuit_open","message":"cap"},"quota":{"monthlyLimit":100,"monthlyUsed":12,"monthlyRemaining":88,"dailyLimit":25,"dailyRemaining":20,"resetAtIso":"2027-01-01T00:00:00+08:00","circuitOpen":true}}"#;
        let merged = parse_relay_quota_from_json_body(circuit_body, Some(hq), 1_796_000_000_999)
            .expect("merged circuit quota");
        assert!(merged.circuit_open);
        assert_eq!(merged.monthly_remaining, 88);
        assert_eq!(merged.daily_remaining, 20);
    }

    #[test]
    fn test_model_connection_preserves_relay_quota_on_http_403_exhausted() {
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert("x-sena-quota-limit", "100".parse().unwrap());
        headers.insert("x-sena-quota-used", "100".parse().unwrap());
        headers.insert("x-sena-quota-remaining", "0".parse().unwrap());
        headers.insert("x-sena-quota-daily-limit", "25".parse().unwrap());
        headers.insert("x-sena-quota-daily-remaining", "0".parse().unwrap());
        headers.insert(
            "x-sena-quota-reset-at",
            "2027-01-01T00:00:00+08:00".parse().unwrap(),
        );
        let hq = parse_relay_quota_from_headers(&headers, 1_796_000_000_000);
        let body = r#"{"error":{"code":"relay_quota_exhausted","message":"Simulated exhaustion"}}"#;

        let res = build_connection_test_result(
            reqwest::StatusCode::FORBIDDEN,
            42,
            true,
            false,
            hq,
            body,
            1_796_000_000_000,
        )
        .expect("relay 403 should return Ok(ConnectionTestResult) with ok=false");

        assert!(!res.ok);
        assert!(res.message.contains("relay_quota_exhausted"));
        let q = res.relay_quota.expect("relay_quota must be preserved on 403");
        assert_eq!(q.monthly_remaining, 0);
        assert_eq!(q.monthly_limit, 100);
        assert_eq!(q.reset_at_iso, "2027-01-01T00:00:00+08:00");
    }
}
