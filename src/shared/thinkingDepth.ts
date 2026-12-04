import type { ExpertId, ThinkingDepthMode } from './types.ts';

export const THINKING_DEPTH_STORAGE_KEY_V1 = 'sena_thinking_depth_map_v1';

const DIRECT_DEFAULT_ROLE_BUCKETS = new Set<string>([
  'official_document',
  'copywriting_strategist',
  'image_generator',
  'video_generator',
  'visual_director',
]);

export function isGenerativeMediaRole(roleId?: string | null): boolean {
  const clean = (roleId || '').trim();
  return clean === 'image_generator' || clean === 'video_generator';
}

export function isLightweightPersonaId(roleId: ExpertId): boolean {
  return DIRECT_DEFAULT_ROLE_BUCKETS.has(roleId);
}

export function thinkingBucketKeyForRole(roleId: ExpertId): string {
  if (DIRECT_DEFAULT_ROLE_BUCKETS.has(roleId)) {
    return roleId;
  }
  return 'rigor';
}

export function defaultThinkingModeForRole(
  roleId: ExpertId
): ThinkingDepthMode {
  return isLightweightPersonaId(roleId) ? 'direct' : 'deep';
}

export function resolveThinkingDepthMode(
  roleId: ExpertId,
  map: Record<string, ThinkingDepthMode>,
  sessionOverride?: ThinkingDepthMode | null
): ThinkingDepthMode {
  if (sessionOverride === 'direct' || sessionOverride === 'deep') {
    return sessionOverride;
  }
  const bucket = thinkingBucketKeyForRole(roleId);
  const saved = map[bucket];
  if (saved === 'direct' || saved === 'deep') {
    return saved;
  }
  return defaultThinkingModeForRole(roleId);
}

export function loadThinkingDepthMap(): Record<string, ThinkingDepthMode> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(THINKING_DEPTH_STORAGE_KEY_V1);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, ThinkingDepthMode> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v === 'direct' || v === 'deep') {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveThinkingDepthMap(
  map: Record<string, ThinkingDepthMode>
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(THINKING_DEPTH_STORAGE_KEY_V1, JSON.stringify(map));
  } catch {
    // ignore storage write error
  }
}

export function isMostlyEnglishText(rawInput: string, body: string): boolean {
  const sample = `${rawInput}\n${body}`;
  let cjk = 0;
  let latin = 0;
  for (const ch of sample) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf)
    ) {
      cjk += 1;
    } else if (
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a)
    ) {
      latin += 1;
    }
  }
  return cjk === 0 && latin >= 12;
}

export const ZH_DEEP_PROTOCOL_APPENDIX = `

# 推进与决策协议
1. **第一性原理与伪需求校准**：动笔前先甄别上述诉求是否把表面症状当根因、把实现手段当最终目标；若存在更本质的核心问题，开篇直接点破并校准目标。
2. **按需拦截分流（严禁机械盘问或盲目硬干）**：
   - **触发拦截**：仅当存在会导致「架构路线分叉、数据或接口不可逆破坏、核心验收边界缺失」的模糊项时，先提出不超过 3 个聚焦问题对齐需求与偏好，待确认后再输出 **3 版差异化方案**（含跨领域类比思路与二三阶连锁影响对比）。
   - **免拦截直出**：若上下文与约束已闭环，跳过形式化提问，直接推进最优方案。
3. **最强反方自证伪**：敲定最终方案或代码前，先假设当前首选方案是错的，站在最强反对者视角检验边界条件、并发/异常反例及长期维护代价，完成迭代修正后再交付最终结果。`;

export const EN_DEEP_PROTOCOL_APPENDIX = `

# Execution & Alignment Protocol
1. **First-Principles & XY-Problem Check**: Before executing, verify whether the stated request mistakes symptoms for root causes or means for ends; if a deeper core problem exists, call it out upfront.
2. **Conditional Ambiguity Gate (No Mechanical Interrogation)**:
   - **Halt & Align**: ONLY if missing constraints cause architectural forks, irreversible data/API impact, or unclear acceptance criteria, ask at most 3 focused questions first, then present **3 distinct solution variants** (with cross-domain analogies and 2nd/3rd-order trade-offs) once aligned.
   - **Direct Delivery**: If constraints are already sufficient, skip perfunctory questions and deliver the optimal solution directly.
3. **Red-Team Self-Falsification**: Before finalizing, assume your favored approach is wrong—stress-test it from the strongest opposing viewpoint for counterexamples, edge cases, and long-term maintenance traps, then refine and present the final result.`;

export function buildDeepProtocolAppendix(
  rawInput: string,
  currentBody: string,
  roleId?: string | null
): string {
  if (isGenerativeMediaRole(roleId)) return '';
  const trimmed = currentBody.trimEnd();
  if (!trimmed) return '';
  if (
    trimmed.includes('# 推进与决策协议') ||
    trimmed.includes('# Execution & Alignment Protocol')
  ) {
    return '';
  }
  return isMostlyEnglishText(rawInput, trimmed)
    ? EN_DEEP_PROTOCOL_APPENDIX
    : ZH_DEEP_PROTOCOL_APPENDIX;
}
