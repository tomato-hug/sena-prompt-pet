import promptGuidance from './promptGuidance.json' with { type: 'json' };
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
    ...promptGuidance.roles.software_architect,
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
    ...promptGuidance.roles.product_manager,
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
    ...promptGuidance.roles.research_analyst,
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
    ...promptGuidance.roles.official_document,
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
    ...promptGuidance.roles.copywriting_strategist,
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
    ...promptGuidance.roles.image_generator,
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
    ...promptGuidance.roles.video_generator,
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
    ...promptGuidance.roles.visual_director,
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
    ...promptGuidance.roles.general_structurer,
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
