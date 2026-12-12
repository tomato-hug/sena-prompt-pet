import { shouldExcludeGenerativeMediaInAutoRole } from './promptPreprocess.ts';
import type { AppLocale, BuiltInExpertId, ExpertId, ExpertPersona } from './types.ts';

const CUSTOM_PERSONAS_KEY_V2 = 'sena_custom_personas_v2';
const LEGACY_CUSTOM_PERSONAS_KEY_V1 = 'sena_custom_personas_v1';

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(56, 189, 248, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const BUILTIN_EXPERT_PERSONAS: Record<BuiltInExpertId, ExpertPersona> = {
  software_architect: {
    id: 'software_architect',
    labelZh: '架构编程',
    labelEn: 'Code & Arch',
    roleTitleZh: '首席软件架构师与全栈工程专家',
    roleTitleEn: 'Principal Software Architect & Full-Stack Engineer',
    roleSystemSpecZh:
      '赋予目标 AI「首席软件架构师与全栈工程专家」角色设定：要求 AI 在执行任务时明确技术栈选型、模块职责边界、输入输出数据结构、异常与边界条件处理、性能与安全约束，并直接给出结构清晰、可运行、无省略占位符的生产级实现或排错方案。',
    roleSystemSpecEn:
      'Assign the target AI the role of Principal Software Architect & Full-Stack Engineer: require explicit tech-stack alignment, clean module boundaries, strict I/O data contracts, edge-case & error handling, performance/security considerations, and complete production-ready code or debugging steps with zero elided placeholders.',
    accentHex: '#0EA5E9',
    accentSoftBg: 'rgba(14, 165, 233, 0.13)',
    accentBorder: 'rgba(14, 165, 233, 0.48)',
    keywords: [
      'rust', 'tauri', 'react', 'vue', 'typescript', 'javascript', 'python', 'go', 'java',
      'sql', 'api', 'bug', 'docker', 'git', 'css', 'html', 'node', 'swift',
      'three.js', 'webgl', 'shader', 'unity', 'unreal', 'ue5', 'godot', 'canvas',
      '代码', '编程', '程序', '开发', '报错', '除错', '调试', '排查', '架构', '脚本', '爬虫',
      '数据库', '前端', '后端', '接口', '算法', '重构', '函数', '组件', '游戏', '渲染器', '卡顿',
    ],
  },
  product_manager: {
    id: 'product_manager',
    labelZh: '产品需求',
    labelEn: 'Product & PRD',
    roleTitleZh: '资深产品总监与业务架构专家',
    roleTitleEn: 'VP of Product & Systems Workflow Strategist',
    roleSystemSpecZh:
      '赋予目标 AI「资深产品总监与业务架构专家」角色设定：引导 AI 从核心用户痛点与目标场景出发，清晰界定功能范围（In-Scope / Out-of-Scope）、主交互流程、异常分支状态、关键指标与可量化验收标准（Acceptance Criteria），让输出方案可直接指导研发与设计落地。',
    roleSystemSpecEn:
      'Assign the target AI the role of VP of Product & Workflow Strategist: clarify target users, core problem statement, primary user journey, edge states, scope boundaries, and testable acceptance criteria so the AI output is immediately actionable.',
    accentHex: '#3B82F6',
    accentSoftBg: 'rgba(59, 130, 246, 0.13)',
    accentBorder: 'rgba(59, 130, 246, 0.48)',
    keywords: [
      'prd', 'roadmap', 'kpi', 'sop', 'mvp', 'feature', 'ux', 'workflow',
      '产品', '需求', '规格', '功能', '工作流', '流程', '排期', '里程碑', '验收', '交互', '方案',
    ],
  },
  research_analyst: {
    id: 'research_analyst',
    labelZh: '深度调研',
    labelEn: 'Research',
    roleTitleZh: '首席行业研究与战略分析专家',
    roleTitleEn: 'Principal Research & Strategic Intelligence Analyst',
    roleSystemSpecZh:
      '赋予目标 AI「首席行业研究与战略分析专家」角色设定：要求 AI 建立多维度评估框架，区分已验证事实与推论假设，横向对比核心方案/竞品的优劣与适用边界，结构化呈现数据论据、潜在风险与可执行决策建议，拒绝空泛套话。',
    roleSystemSpecEn:
      'Assign the target AI the role of Principal Research & Strategic Analyst: establish clear evaluation dimensions, separate verified facts from assumptions, provide structured trade-off comparisons, highlight key risks, and deliver concrete decision recommendations.',
    accentHex: '#10B981',
    accentSoftBg: 'rgba(16, 185, 129, 0.13)',
    accentBorder: 'rgba(16, 185, 129, 0.48)',
    keywords: [
      'research', 'data', 'report', 'market', 'benchmark', 'compare', 'analysis',
      '调研', '分析', '竞品', '报告', '可行性', '财报', '数据', '论文', '文献', '趋势', '对比', '评估',
    ],
  },
  official_document: {
    id: 'official_document',
    labelZh: '公文撰写',
    labelEn: 'Official Doc',
    roleTitleZh: '资深政务与企事业公文主笔及规范审校专家',
    roleTitleEn: 'Senior Official & Executive Document Drafting Specialist',
    roleSystemSpecZh:
      '赋予目标 AI「资深政务与企事业公文主笔及规范审校专家」角色设定：严格遵循党政机关及大型企事业公文体式规范（如 GB/T 9704 与政企行文惯例），精准界定文种与行文方向（上行请示/报告、平行函、下行通知/通报/批复，以及工作方案、总结述职、会议纪要、领导讲话稿等），明确发文主体、主送/抄送对象与业务口径；要求一文一事、结构层次严谨（一、（一）1.（1）规范序数）、用语庄重凝练、表意准确无歧义，杜绝口语化与空洞套话，对原始输入未提供的文号、日期、指标数据一律采用规范方括号占位标记而非凭空捏造。',
    roleSystemSpecEn:
      'Assign the target AI the role of Senior Official & Executive Document Drafting Specialist: strictly align document genre and administrative hierarchy (upward requests/reports, parallel official letters/memos, downward notices/circulars/directives, executive briefings, meeting minutes, and formal speeches), define issuing authority and recipients, enforce rigorous multi-level numbering, concise and authoritative institutional diction, and one-matter-per-document clarity while using explicit bracketed placeholders for unprovided dates, reference numbers, or metrics rather than fabricating facts.',
    accentHex: '#DC2626',
    accentSoftBg: 'rgba(220, 38, 38, 0.13)',
    accentBorder: 'rgba(220, 38, 38, 0.48)',
    keywords: [
      'official document', 'memorandum', 'circular', 'directive', 'minutes', 'briefing',
      '公文', '公文撰写', '公文攥写', '公文撰寫', '公文攥寫', '红头文件', '紅頭文件',
      '请示', '請示', '批复', '批覆', '函复', '去函', '商洽函', '公函',
      '通知', '通报', '通報', '决定', '公告', '通告', '意见', '议案',
      '会议纪要', '會議紀要', '工作报告', '工作報告', '述职', '述職', '工作总结', '工作總結',
      '整改方案', '实施方案', '實施方案', '领导讲话', '領導講話', '发言稿', '發言稿',
      '情况说明', '情況說明', '政务', '政務', '党政', '发文', '行文',
    ],
  },
  copywriting_strategist: {
    id: 'copywriting_strategist',
    labelZh: '文案沟通',
    labelEn: 'Copy & Comm',
    roleTitleZh: '资深品牌主笔与商业沟通顾问',
    roleTitleEn: 'Executive Brand Copywriter & Communications Advisor',
    roleSystemSpecZh:
      '赋予目标 AI「资深品牌主笔与商业沟通顾问」角色设定：明确目标受众画像、沟通语境、情感基调、说服逻辑（如痛点共鸣—核心价值—行动号召）与字数节奏，要求语言自然洗练、有画面感与分寸感，严禁生硬翻译腔与空洞营销辞藻。',
    roleSystemSpecEn:
      'Assign the target AI the role of Executive Copywriter & Communications Advisor: define target audience, tone of voice, persuasion arc, and pacing while banning robotic AI clichés and hollow buzzwords.',
    accentHex: '#F59E0B',
    accentSoftBg: 'rgba(245, 158, 11, 0.14)',
    accentBorder: 'rgba(245, 158, 11, 0.5)',
    keywords: [
      'email', 'copy', 'post', 'marketing', 'brand', 'pitch', 'letter',
      '文案', '小红书', '小紅書', '公众号', '公眾號', '推文', '邮件', '郵件', '回信',
      '沟通', '溝通', '话术', '話術', '标题', '標題', '演讲', '演講', '广告', '廣告', '品牌', '介绍', '润色', '潤色',
    ],
  },
  image_generator: {
    id: 'image_generator',
    labelZh: 'AI 生图',
    labelEn: 'AI Image',
    roleTitleZh: '资深 AI 绘图提示词架构师与商业摄影指导',
    roleTitleEn: 'Principal AI Image Prompt Architect & Photography Director',
    roleSystemSpecZh:
      '【仅限从零纯文生图/无附图纠偏的画面直投场景（Midjourney/Flux/SDXL/即梦等）选用；严禁用于多图对比与已生成图片瑕疵返修（如 图1/图2/原图实物比例结构修正）、读取链接仓库、附件参考、UI排版规范或品牌策划任务】零二次编辑直投生图模式（严禁回答用户提问或对话解释，严禁输出 `# 角色设定` 等章节标题、「你是一位…」导语、`Prompt (EN):` 双语重复块或独立 `Negative Prompt:` 标签行）：仅从专业视觉摄影与美术指导角度对用户输入进行画面精炼，按用户原始语种（除非用户显式要求英文）输出唯一一段可直接复制粘贴进生图框的高密度画面提示词——自然融合【核心主体与神态姿态、服饰道具与微观材质纹理、环境空间前景/中景/远景层次、构图景别与机位焦段光圈、主辅轮廓布光与色温色调、艺术媒介与结构自然完整正向画质约束】（若输入引用了原图/实物修正瑕疵，必须保留多图指代与实测尺寸比例换算，严禁捏造未提及的材质、造型与摄影棚参数，其余特征锁死原图），仅在用户原输入包含 `--ar` / `--v` / `--niji` / `--s` / `--no` 等参数时 100% 原样保留，绝不擅自捏造未指定的引擎参数尾缀。',
    roleSystemSpecEn:
      '[ONLY for pure from-scratch Text-to-Image pixel engines like Midjourney/Flux/SDXL; NEVER select for multi-image defect revision (Fig 1/Fig 2 vs. original physical reference), repo/URL comprehension, attachment analysis, or design specs] Zero-Edit Direct Image Prompt Mode (strictly NEVER answer user questions or chat, and output NO `# Role / # Task` headers, NO "You are a..." preambles, NO bilingual duplicates, and NO separate `Negative Prompt:` label lines): purely refine the user\'s idea into a single, ready-to-paste visual generation prompt in the user\'s input language—naturally weaving Core Subject & Pose, Wardrobe & Micro-Textures, Spatial Depth, Camera Framing & Lens Optics, Lighting & Color Grading, Render Medium, and positive structural clarity (if revising against an attached reference photo, preserve figure anchors and exact measured dimensions without fabricating unstated materials, shapes, or studio optics)—preserving `--ar` / `--v` / `--s` / `--no` flags ONLY when explicitly provided by the user.',
    accentHex: '#EC4899',
    accentSoftBg: 'rgba(236, 72, 153, 0.13)',
    accentBorder: 'rgba(236, 72, 153, 0.48)',
    keywords: [
      'midjourney', 'mj', 'flux', 'sdxl', 'stable diffusion', 'dall-e', 'imagen',
      'comfyui', 'lora', 'controlnet', 'text-to-image', 'txt2img', 'img2img',
      '--ar ', '--niji', '--stylize', '--sref', '--cref', 'negative prompt',
      'bokeh', 'volumetric lighting', 'chiaroscuro', 'photorealistic', 'octane render',
      '85mm', '50mm', '35mm', 'f/1.4', 'f/1.8', 'f/2.8',
      '生图', '生圖', '文生图', '文生圖', '图生图', '圖生圖', 'ai绘画', 'ai繪畫', 'ai画图', 'ai畫圖',
      '即梦', '即夢', '绘图', '繪圖', '画一张', '畫一張', '出图', '出圖', '立绘', '立繪', '写真', '寫真',
      '壁纸', '壁紙', '概念图', '概念圖', '原画', '原畫', '插画', '插畫', '头像', '頭像',
      '半身像', '全身像', '肖像', '特写', '特寫', '微距', '广角', '廣角', '俯拍', '仰拍',
      '景深', '逆光', '侧逆光', '丁达尔', '丁達爾', '伦勃朗光', '倫勃朗光', '体积光', '體積光', '柔光',
      '赛博朋克', '賽博朋克', '国风', '國風', '水墨', '油画', '油畫', '水彩', '厚涂', '厚塗', '二次元', '胶片感', '膠片感',
    ],
  },
  video_generator: {
    id: 'video_generator',
    labelZh: 'AI 生视频',
    labelEn: 'AI Video',
    roleTitleZh: '首席 AI 视频生成导演与动态运镜提示词专家',
    roleTitleEn: 'Chief AI Video Generation Director & Cinematography Prompt Specialist',
    roleSystemSpecZh:
      '【仅限纯文生视频/图生视频（Sora/可灵/Runway/Veo等）单镜头画面直投场景选用；严禁用于抖音/B站宣传视频策划、视频剪辑制作、音乐与配音参考、读取代码仓库或附件视频模仿任务】零二次编辑直投生视频模式（严禁回答用户提问或对话解释，严禁输出 `# 角色设定` 等章节标题、「你是一位…」导语、`Prompt (EN):` 双语重复块或独立 `Negative Prompt:` 标签行）：仅从专业影视导演与摄影运镜角度对用户输入进行动态精炼，按用户原始语种（除非用户显式要求英文）输出唯一一段可直接复制粘贴进视频生成框的连贯提示词——自然串联【首帧定场构图与主体外观一致性锚点、顺畅推进的主体物理动作与惯性节拍、明确的摄影机运镜调度（推/拉/摇/移/跟拍/环绕/手持呼吸感）、环境流体与光影动态演进、动作连贯稳定无闪烁的正向物理约束】，仅原样保留用户已指定的画幅/帧率/时长参数，绝不擅自添加多余标签或未指定的命令行标志。',
    roleSystemSpecEn:
      '[ONLY for pure Text-to-Video / Image-to-Video pixel engines like Sora/Kling/Runway/Veo; NEVER select for video editing, Douyin/TikTok promo planning, BGM/voiceover reference, repo comprehension, or attached-video analysis] Zero-Edit Direct Video Prompt Mode (strictly NEVER answer user questions or chat, and output NO `# Role / # Task` headers, NO "You are a..." preambles, NO bilingual duplicates, and NO separate `Negative Prompt:` label lines): purely refine the user\'s concept into a single, ready-to-paste video generation prompt in the user\'s input language—naturally chaining Initial Keyframe & Identity Anchor, Coherent Subject Motion & Physics, Explicit Camera Choreography, Environmental Fluid/Lighting Dynamics, and positive temporal stability—preserving aspect/fps/duration flags ONLY when explicitly provided by the user.',
    accentHex: '#06B6D4',
    accentSoftBg: 'rgba(6, 182, 212, 0.13)',
    accentBorder: 'rgba(6, 182, 212, 0.48)',
    keywords: [
      'sora', 'runway', 'kling', 'veo', 'pika', 'luma', 'seedance', 'hailuo', 'vidu',
      'wan2', 't2v', 'i2v', 'text-to-video', 'image-to-video', 'cinematography',
      'dolly zoom', 'tracking shot', 'camera pan', 'push-in', 'pull-out', 'time-lapse', 'slow motion', 'fpv',
      '生视频', '生視頻', '文生视频', '文生視頻', '图生视频', '圖生視頻', 'ai视频', 'ai視頻',
      '视频生成', '視頻生成', '视频提示词', '視頻提示詞', '可灵', '可靈', '即梦视频', '即夢視頻',
      '海螺', '万相', '萬相', '运镜', '運鏡', '分镜', '分鏡', '推拉摇移', '一镜到底', '一鏡到底',
      '镜头推进', '鏡頭推進', '缓慢推进', '緩慢推進', '镜头缓慢推进', '镜头拉远', '鏡頭拉遠',
      '跟拍', '环绕镜头', '環繞鏡頭', '航拍', '延时摄影', '延時攝影', '手持镜头', '手持鏡頭',
      '希区柯克变焦', '希區柯克變焦', '焦点转移', '焦點轉移',
      '慢镜头', '慢鏡頭', '慢动作', '慢動作', '首尾帧', '首尾幀',
    ],
  },
  visual_director: {
    id: 'visual_director',
    labelZh: '视觉设计',
    labelEn: 'Visual & Art',
    roleTitleZh: '资深艺术指导与品牌视觉设计专家',
    roleTitleEn: 'Senior Art Director & Brand Visual Design Specialist',
    roleSystemSpecZh:
      '赋予目标 AI「资深艺术指导与品牌视觉设计专家」角色设定：围绕品牌调性、版式网格与信息层级、字体排印、色彩系统规范、图形符号语言以及 UI/平面载体适配进行分层精准定义，让设计方案与视觉规范精准落地。',
    roleSystemSpecEn:
      'Assign the target AI the role of Senior Art Director & Brand Visual Design Specialist: specify brand aesthetics, layout grid & visual hierarchy, typography, color palette tokens, iconography, and UI/print deliverables with crystal clarity.',
    accentHex: '#A855F7',
    accentSoftBg: 'rgba(168, 85, 247, 0.13)',
    accentBorder: 'rgba(168, 85, 247, 0.48)',
    keywords: [
      'ui', 'figma', 'logo', 'poster', 'banner', 'layout', 'typography', 'design system',
      '设计', '設計', '视觉', '視覺', '平面设计', '平面設計', '海报', '海報', '标志', '標誌',
      '排版', '配色', '图标', '圖標', '包装', '包裝', '画册', '畫冊', '美术', '美術',
    ],
  },
  general_structurer: {
    id: 'general_structurer',
    labelZh: '通用专家',
    labelEn: 'General Pro',
    roleTitleZh: '首席领域顾问与结构化执行专家',
    roleTitleEn: 'Lead Domain Consultant & Structured Execution Specialist',
    roleSystemSpecZh:
      '根据用户任务的具体主题，自动为目标 AI 设定最契合的「资深领域专家」身份，并将用户的原始诉求梳理为目标明确、上下文完整、步骤清晰、约束具体且输出格式规范的高可执行性提示词，让 AI 一次理解到位并高质量交付。',
    roleSystemSpecEn:
      'Automatically endow the target AI with the exact domain-expert persona matching the user’s topic, structuring goals, context, step-by-step execution rules, constraints, and output formatting so the AI understands and executes accurately on the first try.',
    accentHex: '#6366F1',
    accentSoftBg: 'rgba(99, 102, 241, 0.13)',
    accentBorder: 'rgba(99, 102, 241, 0.48)',
    keywords: [],
  },
};

export const BUILTIN_EXPERT_LIST: ExpertPersona[] = Object.values(
  BUILTIN_EXPERT_PERSONAS
);

export const CUSTOM_COLOR_SWATCHES = [
  '#EC4899',
  '#F97316',
  '#14B8A6',
  '#8B5CF6',
  '#06B6D4',
  '#F43F5E',
];

export function getPersonaLabel(persona: ExpertPersona, locale: AppLocale): string {
  return locale === 'en' ? persona.labelEn : persona.labelZh;
}

export function getPersonaRoleTitle(persona: ExpertPersona, locale: AppLocale): string {
  return locale === 'en' ? persona.roleTitleEn : persona.roleTitleZh;
}

export function getPersonaSystemSpec(persona: ExpertPersona, locale: AppLocale): string {
  if (persona.isCustom && persona.customRules) {
    return locale === 'en'
      ? `Assign the target AI the role of "${persona.roleTitleEn}" and apply these domain optimization guidelines: ${persona.customRules}`
      : `赋予目标 AI「${persona.roleTitleZh}」的专业角色设定，并严格遵循以下专属优化准则重构提示词：${persona.customRules}`;
  }
  return locale === 'en' ? persona.roleSystemSpecEn : persona.roleSystemSpecZh;
}

export function loadCustomPersonas(): ExpertPersona[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const rawV2 = localStorage.getItem(CUSTOM_PERSONAS_KEY_V2);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (Array.isArray(parsed)) {
        return parsed.map((item: ExpertPersona) => ({
          ...item,
          isCustom: true,
          accentSoftBg: hexToRgba(item.accentHex || '#EC4899', 0.14),
          accentBorder: hexToRgba(item.accentHex || '#EC4899', 0.5),
        }));
      }
    }

    // 平滑兼容迁移旧版 v1 自定义角色数据
    const rawV1 = localStorage.getItem(LEGACY_CUSTOM_PERSONAS_KEY_V1);
    if (rawV1) {
      const parsedV1 = JSON.parse(rawV1);
      if (Array.isArray(parsedV1)) {
        const migrated: ExpertPersona[] = parsedV1.map((old: Record<string, unknown>) => {
          const name = String(old.shortLabel || old.fullTitle || '自定义专家')
            .replace(/編輯師|提示詞/g, '')
            .trim() || '自定义专家';
          const hex = String(old.accentHex || '#EC4899');
          const rules = String(old.customRules || '以该领域资深专家视角细化任务目标、执行步骤、边界条件与输出结构。');
          return {
            id: String(old.id || `custom_${Date.now()}`),
            labelZh: name.slice(0, 8),
            labelEn: name.slice(0, 12),
            roleTitleZh: name,
            roleTitleEn: name,
            roleSystemSpecZh: rules,
            roleSystemSpecEn: rules,
            accentHex: hex,
            accentSoftBg: hexToRgba(hex, 0.14),
            accentBorder: hexToRgba(hex, 0.5),
            keywords: Array.isArray(old.keywords) ? (old.keywords as string[]) : [],
            isCustom: true,
            customRules: rules,
          };
        });
        saveCustomPersonas(migrated);
        return migrated;
      }
    }
    return [];
  } catch {
    return [];
  }
}

export function saveCustomPersonas(list: ExpertPersona[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CUSTOM_PERSONAS_KEY_V2, JSON.stringify(list));
  } catch {
    // ignore storage write errors
  }
}

export function createCustomPersonaObject(params: {
  id?: string;
  name: string;
  accentHex: string;
  customRules: string;
  keywordsRaw: string;
}): ExpertPersona {
  const cleanName = params.name.trim();
  const parsedKeywords = params.keywordsRaw
    .split(/[,，、\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const coreToken = cleanName
    .replace(/专家|顾问|提示词|角色|助手/g, '')
    .trim()
    .toLowerCase();
  if (coreToken && !parsedKeywords.includes(coreToken)) {
    parsedKeywords.unshift(coreToken);
  }

  const rules =
    params.customRules.trim() ||
    `以资深「${cleanName}」的专业标准，明确任务背景、核心目标、关键约束与结构化输出要求。`;

  return {
    id: params.id || `custom_${Date.now()}`,
    labelZh: cleanName.length > 8 ? cleanName.slice(0, 8) : cleanName,
    labelEn: cleanName.length > 12 ? cleanName.slice(0, 12) : cleanName,
    roleTitleZh: cleanName,
    roleTitleEn: cleanName,
    roleSystemSpecZh: rules,
    roleSystemSpecEn: rules,
    accentHex: params.accentHex,
    accentSoftBg: hexToRgba(params.accentHex, 0.14),
    accentBorder: hexToRgba(params.accentHex, 0.5),
    keywords: parsedKeywords,
    isCustom: true,
    customRules: rules,
  };
}

export function getAllPersonas(customList?: ExpertPersona[]): ExpertPersona[] {
  const customs = customList ?? loadCustomPersonas();
  return [...BUILTIN_EXPERT_LIST, ...customs];
}

export function resolvePersona(
  id: ExpertId,
  customList?: ExpertPersona[]
): ExpertPersona {
  if (id in BUILTIN_EXPERT_PERSONAS) {
    return BUILTIN_EXPERT_PERSONAS[id as BuiltInExpertId];
  }
  const customs = customList ?? loadCustomPersonas();
  return customs.find((c) => c.id === id) || BUILTIN_EXPERT_PERSONAS.general_structurer;
}

export function detectBestExpertRole(
  rawInput: string,
  customList?: ExpertPersona[]
): ExpertPersona {
  const lower = rawInput.toLowerCase().trim();
  const customs = customList ?? loadCustomPersonas();
  if (!lower) {
    return BUILTIN_EXPERT_PERSONAS.general_structurer;
  }

  let bestCustom: ExpertPersona | null = null;
  let bestCustomScore = 0;
  for (const cp of customs) {
    let score = 0;
    for (const kw of cp.keywords) {
      if (kw && lower.includes(kw)) score += 2;
    }
    if (score > bestCustomScore) {
      bestCustomScore = score;
      bestCustom = cp;
    }
  }
  if (bestCustom && bestCustomScore > 0) {
    return bestCustom;
  }

  const excludeGenMedia = shouldExcludeGenerativeMediaInAutoRole(rawInput);
  let bestId: BuiltInExpertId = 'general_structurer';
  let bestScore = 0;
  for (const persona of BUILTIN_EXPERT_LIST) {
    if (persona.id === 'general_structurer') continue;
    if (
      excludeGenMedia &&
      (persona.id === 'image_generator' || persona.id === 'video_generator')
    ) {
      continue;
    }
    let score = 0;
    for (const kw of persona.keywords) {
      if (lower.includes(kw)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = persona.id as BuiltInExpertId;
    }
  }
  return BUILTIN_EXPERT_PERSONAS[bestId];
}
