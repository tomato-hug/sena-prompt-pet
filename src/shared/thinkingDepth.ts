import promptGuidance from './promptGuidance.json' with { type: 'json' };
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

export const ZH_DEEP_PROTOCOL_APPENDIX = promptGuidance.appendixZh;
export const EN_DEEP_PROTOCOL_APPENDIX = promptGuidance.appendixEn;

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
