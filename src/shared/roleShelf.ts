import type { ExpertId, ExpertPersona, ExpertSelection } from './types.ts';

export const ROLE_SHELF_STORAGE_KEY_V1 = 'sena_role_shelf_v1';

/** 冷启动默认外露的 2 个常用角色（第 1 位永久锁定为 'auto' 自动识别） */
export const COLD_START_DEFAULT_ROLES: readonly ExpertId[] = [
  'software_architect',
  'general_structurer',
];

/** 本地 Frecency 自适应排序半衰期：14 天 */
export const ROLE_FRECENCY_HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;

/** 用户手动图钉置顶上限 */
export const MAX_PINNED_ROLES = 3;

/** 防临界抖动迟滞余量：新候选需超越旧外排末位至少 1.5 分才替换 */
export const FRECENCY_HYSTERESIS_MARGIN = 1.5;

export interface RoleFrecencyEntry {
  score: number;
  updatedAtMs: number;
}

export interface RoleShelfState {
  pinnedIds: string[];
  frecency: Record<string, RoleFrecencyEntry>;
}

export const DEFAULT_ROLE_SHELF_STATE: RoleShelfState = {
  pinnedIds: [],
  frecency: {},
};

export function sanitizeRoleShelfState(raw?: unknown): RoleShelfState {
  if (!raw || typeof raw !== 'object') {
    return { pinnedIds: [], frecency: {} };
  }
  const obj = raw as Record<string, unknown>;
  const pinnedIds: string[] = [];
  if (Array.isArray(obj.pinnedIds)) {
    for (const item of obj.pinnedIds) {
      if (typeof item !== 'string') continue;
      const id = item.trim();
      if (!id || id === 'auto' || pinnedIds.includes(id)) continue;
      pinnedIds.push(id);
      if (pinnedIds.length >= MAX_PINNED_ROLES) break;
    }
  }

  const frecency: Record<string, RoleFrecencyEntry> = {};
  if (obj.frecency && typeof obj.frecency === 'object') {
    let count = 0;
    for (const [k, v] of Object.entries(obj.frecency as Record<string, unknown>)) {
      const id = k.trim();
      if (!id || id === 'auto' || !v || typeof v !== 'object') continue;
      const rec = v as Record<string, unknown>;
      const score = Number(rec.score);
      const updatedAtMs = Number(rec.updatedAtMs);
      if (!Number.isFinite(score) || score <= 0) continue;
      frecency[id] = {
        score: Math.min(1000, Math.max(0, score)),
        updatedAtMs:
          Number.isFinite(updatedAtMs) && updatedAtMs > 0 ? updatedAtMs : 0,
      };
      count += 1;
      if (count >= 64) break;
    }
  }

  return { pinnedIds, frecency };
}

export function loadRoleShelfState(): RoleShelfState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { pinnedIds: [], frecency: {} };
  }
  try {
    const raw = window.localStorage.getItem(ROLE_SHELF_STORAGE_KEY_V1);
    if (!raw) return { pinnedIds: [], frecency: {} };
    return sanitizeRoleShelfState(JSON.parse(raw));
  } catch {
    return { pinnedIds: [], frecency: {} };
  }
}

export function saveRoleShelfState(state: RoleShelfState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      ROLE_SHELF_STORAGE_KEY_V1,
      JSON.stringify(sanitizeRoleShelfState(state))
    );
  } catch {
    // ignore storage quota errors
  }
}

/** 计算经过 14 天指数衰减后的当前有效得分：S(t) = S0 * 2^(-dt / T_half) */
export function computeDecayedRoleScore(
  entry: RoleFrecencyEntry | undefined,
  nowMs: number
): number {
  if (!entry || !Number.isFinite(entry.score) || entry.score <= 0) {
    return 0;
  }
  if (entry.updatedAtMs <= 0 || nowMs <= entry.updatedAtMs) {
    return entry.score;
  }
  const elapsedMs = nowMs - entry.updatedAtMs;
  const decayFactor = Math.pow(2, -elapsedMs / ROLE_FRECENCY_HALF_LIFE_MS);
  return entry.score * decayFactor;
}

/**
 * 记录用户显式点选某专业角色并执行优化：
 * 保持 'auto' 自动识别时不计入个人偏好，防止系统自动路由引发马太效应锁死。
 */
export function recordExplicitRoleUsage(
  state: RoleShelfState,
  selectedRole: ExpertSelection,
  nowMs: number = Date.now()
): RoleShelfState {
  const clean = sanitizeRoleShelfState(state);
  const id = typeof selectedRole === 'string' ? selectedRole.trim() : '';
  if (!id || id === 'auto') {
    return clean;
  }
  const prev = clean.frecency[id];
  const decayed = computeDecayedRoleScore(prev, nowMs);
  return {
    ...clean,
    frecency: {
      ...clean.frecency,
      [id]: {
        score: Number(Math.min(500, decayed + 1).toFixed(4)),
        updatedAtMs: nowMs,
      },
    },
  };
}

/** 切换角色手动图钉置顶（最多保留 MAX_PINNED_ROLES = 3 个，超限时自动挤出最早置顶项） */
export function toggleRolePin(
  state: RoleShelfState,
  roleId: string
): RoleShelfState {
  const clean = sanitizeRoleShelfState(state);
  const id = roleId.trim();
  if (!id || id === 'auto') return clean;
  if (clean.pinnedIds.includes(id)) {
    return {
      ...clean,
      pinnedIds: clean.pinnedIds.filter((item) => item !== id),
    };
  }
  const nextPinned = [...clean.pinnedIds, id];
  if (nextPinned.length > MAX_PINNED_ROLES) {
    nextPinned.shift();
  }
  return {
    ...clean,
    pinnedIds: nextPinned,
  };
}

export function resetRoleShelfToDefaults(): RoleShelfState {
  return { pinnedIds: [], frecency: {} };
}

/**
 * 在每次打开面板（新会话）时冻结当次常用槽位顺序，同一打开会话内点击角色绝不重排跳位：
 * 优先级：手动置顶 (Pin) > 本地 14 天 Frecency 高分角色（含 1.5 分防抖迟滞） > 冷启动默认集（架构编程 + 通用专家）。
 */
export function computeSessionFrozenSlotIds(params: {
  allRoles: readonly ExpertPersona[];
  shelf: RoleShelfState;
  slotCount: number;
  previousSlotIds?: readonly string[];
  nowMs?: number;
}): string[] {
  const { allRoles, shelf } = params;
  const slotCount = Math.max(1, Math.min(4, Math.floor(params.slotCount || 2)));
  const nowMs = params.nowMs ?? Date.now();
  const prevSet = new Set(params.previousSlotIds ?? []);
  const validRoleIds = new Set(allRoles.map((r) => r.id));

  const chosen: string[] = [];

  // 1) 用户手动置顶项严格按置顶顺序优先入列
  for (const pid of shelf.pinnedIds) {
    if (validRoleIds.has(pid) && !chosen.includes(pid)) {
      chosen.push(pid);
      if (chosen.length >= slotCount) return chosen;
    }
  }

  // 2) 有显式使用记录的角色按 14 天衰减分排序（原在榜且有得分者享 1.5 分防跳动保护）
  const scoredCandidates = allRoles
    .filter((r) => !chosen.includes(r.id))
    .map((r, idx) => {
      const baseScore = computeDecayedRoleScore(shelf.frecency[r.id], nowMs);
      const effectiveScore =
        baseScore > 0 && prevSet.has(r.id)
          ? baseScore + FRECENCY_HYSTERESIS_MARGIN
          : baseScore;
      return { id: r.id, baseScore, effectiveScore, idx };
    })
    .filter((item) => item.baseScore > 0.05)
    .sort((a, b) => {
      if (Math.abs(b.effectiveScore - a.effectiveScore) > 1e-6) {
        return b.effectiveScore - a.effectiveScore;
      }
      return a.idx - b.idx;
    });

  for (const cand of scoredCandidates) {
    if (!chosen.includes(cand.id)) {
      chosen.push(cand.id);
      if (chosen.length >= slotCount) return chosen;
    }
  }

  // 3) 冷启动兜底：架构编程 + 通用专家
  for (const defId of COLD_START_DEFAULT_ROLES) {
    if (validRoleIds.has(defId) && !chosen.includes(defId)) {
      chosen.push(defId);
      if (chosen.length >= slotCount) return chosen;
    }
  }

  // 4) 极端回退：按内置角色列表顺序补齐
  for (const role of allRoles) {
    if (!chosen.includes(role.id)) {
      chosen.push(role.id);
      if (chosen.length >= slotCount) return chosen;
    }
  }

  return chosen;
}

export interface ResolvedRoleShelfRow {
  visibleRoles: ExpertPersona[];
  overflowRoles: ExpertPersona[];
  overflowCount: number;
  transientRoleId: string | null;
  dotPreviewHexes: string[];
}

/**
 * 解析当前首屏单行展示的角色胶囊与「更多」折叠池：
 * 若当前选中的角色不在常用排内，自动启用「动态临时席位（Transient Active Slot）」替换末位槽，
 * 确保已选角色 100% 在首屏可见且总胶囊个数恒定单行不折行。
 */
export function resolveVisibleRoleRow(params: {
  allRoles: readonly ExpertPersona[];
  frozenSlotIds: readonly string[];
  selectedRole: ExpertSelection;
  slotCount: number;
}): ResolvedRoleShelfRow {
  const { allRoles, frozenSlotIds, selectedRole } = params;
  const slotCount = Math.max(1, Math.min(4, Math.floor(params.slotCount || 2)));
  const roleMap = new Map(allRoles.map((r) => [r.id, r]));

  const baseIds: string[] = [];
  for (const id of frozenSlotIds) {
    if (roleMap.has(id) && !baseIds.includes(id)) {
      baseIds.push(id);
      if (baseIds.length >= slotCount) break;
    }
  }
  if (baseIds.length < slotCount) {
    for (const defId of COLD_START_DEFAULT_ROLES) {
      if (roleMap.has(defId) && !baseIds.includes(defId)) {
        baseIds.push(defId);
        if (baseIds.length >= slotCount) break;
      }
    }
    for (const r of allRoles) {
      if (!baseIds.includes(r.id)) {
        baseIds.push(r.id);
        if (baseIds.length >= slotCount) break;
      }
    }
  }

  let transientRoleId: string | null = null;
  if (
    selectedRole !== 'auto' &&
    roleMap.has(selectedRole) &&
    !baseIds.includes(selectedRole)
  ) {
    transientRoleId = selectedRole;
    baseIds[baseIds.length - 1] = selectedRole;
  }

  const visibleSet = new Set(baseIds);
  const visibleRoles = baseIds
    .map((id) => roleMap.get(id))
    .filter((r): r is ExpertPersona => Boolean(r));
  const overflowRoles = allRoles.filter((r) => !visibleSet.has(r.id));
  const dotPreviewHexes = overflowRoles.slice(0, 2).map((r) => r.accentHex);

  return {
    visibleRoles,
    overflowRoles,
    overflowCount: overflowRoles.length,
    transientRoleId,
    dotPreviewHexes,
  };
}
