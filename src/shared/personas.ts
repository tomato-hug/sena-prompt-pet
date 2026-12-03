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
      '代码', '编程', '程序', '开发', '报错', '除错', '调试', '架构', '脚本', '爬虫',
      '数据库', '前端', '后端', '接口', '算法', '重构', '函数', '组件', '游戏',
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
      '文案', '小红书', '公众号', '推文', '邮件', '回信', '沟通', '话术', '标题', '演讲', '广告', '品牌', '介绍', '润色',
    ],
  },
  visual_director: {
    id: 'visual_director',
    labelZh: '视觉设计',
    labelEn: 'Visual & Art',
    roleTitleZh: '资深艺术指导与多模态生成提示词导演',
    roleTitleEn: 'Senior Art Director & Multimodal Prompt Specialist',
    roleSystemSpecZh:
      '赋予目标 AI「资深艺术指导与视觉生成专家」角色设定：围绕主体造型与动态、构图景别与镜头焦段、光影氛围与材质细节、色彩搭配规范以及画面纯净度要求进行分层精准描述，让绘图/视频/UI 生成模型准确还原视觉意图。',
    roleSystemSpecEn:
      'Assign the target AI the role of Senior Art Director & Visual Prompt Specialist: specify subject styling, composition & camera framing, lighting & material textures, color palette, and visual quality constraints with crystal clarity.',
    accentHex: '#A855F7',
    accentSoftBg: 'rgba(168, 85, 247, 0.13)',
    accentBorder: 'rgba(168, 85, 247, 0.48)',
    keywords: [
      'midjourney', 'flux', 'image', 'draw', 'logo', 'poster', 'video', 'illustration',
      '画', '绘图', '生图', '插画', '海报', '设计', '视觉', '分镜', '视频', '立绘', '图标', '配色', '头像',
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

  let bestId: BuiltInExpertId = 'general_structurer';
  let bestScore = 0;
  for (const persona of BUILTIN_EXPERT_LIST) {
    if (persona.id === 'general_structurer') continue;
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
