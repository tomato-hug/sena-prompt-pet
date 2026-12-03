import { defaultConfig, parseCompanionConfig } from './config.ts';
import {
  BUILTIN_TEMPERAMENT_IDS,
  EMOTIONS,
  PRESENCE_TEMPOS,
  SCENES,
  TIMING_GROUPS,
  type BipolarSliders,
  type BuiltinTemperamentId,
  type CompanionConfig,
  type CompanionCustomOverlay,
  type CompanionDiskSnapshot,
  type CompanionTonePack,
  type DialogueLine,
  type Emotion,
  type Localized,
  type PackDialogueEntry,
  type PinnedLineFrequency,
  type PresenceTempo,
  type QuarantineNotice,
  type ReactionRule,
  type Scene,
  type SynthesizedCompanionBundle,
  type TemperamentPresetDefinition,
  type Thresholds,
  type TimingGroupId,
  type UserCustomPreset,
} from './contracts.ts';
import {
  parseExternalTonePack,
  SKIN_AUTO_PACK_MAP,
  USER_SELECTABLE_BUILTIN_PACKS,
} from './packs.ts';
import {
  BUILTIN_TEMPERAMENT_PRESETS,
  findBuiltinTemperament,
  isBuiltinTemperamentId,
} from './presets.ts';
import { matchesDialogueTimeCondition } from './solarTerms.ts';

const MARKUP_OR_URL =
  /<\/?[a-z][^>]*>|[a-z][a-z\d+.\-]*:\/\/|\/\/[^/\s]|\b(?:data|javascript|vbscript|file):|\bwww\./iu;
const CONTROL_CHAR = /\p{Cc}|[\u2028\u2029]/u;
const EMOTICON_RE = /\p{Extended_Pictographic}|[:;=][-^]?[()DP]|\^[_-]\^/u;
const VALID_ID_RE = /^[A-Za-z][A-Za-z0-9]*(?:[._-][A-Za-z0-9]+)*$/;

const charLen = (s: string) => Array.from(s).length;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const TIMING_GROUP_SCENES: Record<TimingGroupId, readonly Scene[]> = {
  arrival_leave: ['arrive', 'leave'],
  typing_flow: ['tap', 'run', 'burst', 'sustain'],
  pause_think: ['pause', 'rest', 'idle'],
  break_care: ['break'],
  late_night: ['night', 'longIdle'],
};

export function createDefaultCustomOverlay(): CompanionCustomOverlay {
  return {
    version: 2,
    activePresetId: 'fox_gentle',
    tempoMode: 'balanced',
    muteUntilMs: null,
    skinToneLinkEnabled: true,
    activePackIds: [],
    customPresets: [],
    pinnedLines: [],
    mutedLineIds: [],
    starredLineIds: [],
  };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function isSafePlainPhrase(value: string, maxChars: number): boolean {
  const trimmed = value.trim();
  return (
    trimmed.length > 0 &&
    charLen(trimmed) <= maxChars &&
    !CONTROL_CHAR.test(trimmed) &&
    !MARKUP_OR_URL.test(trimmed)
  );
}

export function normalizeBilingualText(
  input: Partial<Localized> | string | undefined,
  maxZh = 160,
  maxEn = 320
): Localized | null {
  let zh = '';
  let en = '';
  if (typeof input === 'string') {
    zh = en = input.trim();
  } else if (isObj(input)) {
    zh = typeof input['zh-CN'] === 'string' ? input['zh-CN'].trim() : '';
    en = typeof input.en === 'string' ? input.en.trim() : '';
    if (!zh && en) zh = en;
    if (!en && zh) en = zh;
  }
  if (!zh || !en) return null;
  if (charLen(zh) > maxZh) zh = Array.from(zh).slice(0, maxZh).join('').trim();
  if (charLen(en) > maxEn) en = Array.from(en).slice(0, maxEn).join('').trim();
  if (!isSafePlainPhrase(zh, maxZh) || !isSafePlainPhrase(en, maxEn)) {
    return null;
  }
  return { 'zh-CN': zh, en };
}

function sanitizeSliders(raw: unknown, fallback: BipolarSliders): BipolarSliders {
  if (!isObj(raw)) return { ...fallback };
  const read = (k: keyof BipolarSliders) => {
    const v = raw[k];
    return typeof v === 'number' && Number.isFinite(v) ? clamp(v, -1, 1) : fallback[k];
  };
  return {
    sharpness: read('sharpness'),
    liveliness: read('liveliness'),
    verbosity: read('verbosity'),
  };
}

function resolvePresetBaseDefinition(
  presetId: string,
  customPresets: readonly UserCustomPreset[]
): TemperamentPresetDefinition {
  if (isBuiltinTemperamentId(presetId)) {
    return findBuiltinTemperament(presetId);
  }
  const foundCustom = customPresets.find((c) => c.id === presetId);
  if (foundCustom) {
    return findBuiltinTemperament(foundCustom.basePresetId);
  }
  return BUILTIN_TEMPERAMENT_PRESETS[0];
}

export function parseCustomOverlay(rawJson: string | null | undefined): {
  overlay: CompanionCustomOverlay;
  quarantined: QuarantineNotice[];
} {
  const base = createDefaultCustomOverlay();
  const quarantined: QuarantineNotice[] = [];
  if (!rawJson || !rawJson.trim()) {
    return { overlay: base, quarantined };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    quarantined.push({ source: 'companion.custom.json', reason: 'invalid JSON syntax' });
    return { overlay: base, quarantined };
  }
  if (!isObj(parsed)) {
    quarantined.push({ source: 'companion.custom.json', reason: 'root must be an object' });
    return { overlay: base, quarantined };
  }

  if (typeof parsed.activePresetId === 'string' && parsed.activePresetId.trim().length <= 64) {
    base.activePresetId = parsed.activePresetId.trim();
  }
  if (
    typeof parsed.tempoMode === 'string' &&
    (PRESENCE_TEMPOS as readonly string[]).includes(parsed.tempoMode)
  ) {
    base.tempoMode = parsed.tempoMode as PresenceTempo;
  }
  if (typeof parsed.muteUntilMs === 'number' && Number.isFinite(parsed.muteUntilMs)) {
    base.muteUntilMs = parsed.muteUntilMs;
  } else {
    base.muteUntilMs = null;
  }
  if (typeof parsed.skinToneLinkEnabled === 'boolean') {
    base.skinToneLinkEnabled = parsed.skinToneLinkEnabled;
  }
  if (Array.isArray(parsed.activePackIds)) {
    base.activePackIds = [
      ...new Set(
        parsed.activePackIds.filter(
          (id): id is string => typeof id === 'string' && id.length <= 64 && VALID_ID_RE.test(id)
        )
      ),
    ].slice(0, 24);
  }

  if (Array.isArray(parsed.customPresets)) {
    for (let i = 0; i < Math.min(parsed.customPresets.length, 24); i++) {
      const cp = parsed.customPresets[i];
      if (!isObj(cp)) continue;
      const id =
        typeof cp.id === 'string' && cp.id.length <= 64 && VALID_ID_RE.test(cp.id)
          ? cp.id
          : `custom.preset_${i + 1}`;
      const basePresetId: BuiltinTemperamentId =
        typeof cp.basePresetId === 'string' && isBuiltinTemperamentId(cp.basePresetId)
          ? cp.basePresetId
          : 'fox_gentle';
      const baseDef = findBuiltinTemperament(basePresetId);
      const name =
        normalizeBilingualText(cp.name as Partial<Localized> | string, 48, 64) ??
        structuredClone(baseDef.persona.name);
      const catchphrase =
        normalizeBilingualText(cp.catchphrase as Partial<Localized> | string, 160, 320) ??
        structuredClone(baseDef.persona.voice.catchphrase);
      const emoticons =
        typeof cp.emoticons === 'boolean' ? cp.emoticons : baseDef.persona.voice.emoticons;
      const sliders = sanitizeSliders(cp.sliders, baseDef.defaultSliders);
      base.customPresets.push({ id, basePresetId, name, catchphrase, emoticons, sliders });
    }
  }

  if (isObj(parsed.overrides)) {
    const ov = parsed.overrides;
    const activeBase = resolvePresetBaseDefinition(base.activePresetId, base.customPresets);
    const name = ov.name
      ? normalizeBilingualText(ov.name as Partial<Localized> | string, 48, 64)
      : null;
    const catchphrase = ov.catchphrase
      ? normalizeBilingualText(ov.catchphrase as Partial<Localized> | string, 160, 320)
      : null;
    const emoticons = typeof ov.emoticons === 'boolean' ? ov.emoticons : undefined;
    const sliders = ov.sliders
      ? sanitizeSliders(ov.sliders, activeBase.defaultSliders)
      : undefined;
    if (name || catchphrase || emoticons !== undefined || sliders) {
      base.overrides = {
        ...(name ? { name } : {}),
        ...(catchphrase ? { catchphrase } : {}),
        ...(emoticons !== undefined ? { emoticons } : {}),
        ...(sliders ? { sliders } : {}),
      };
    }
  }

  if (Array.isArray(parsed.pinnedLines)) {
    for (let i = 0; i < Math.min(parsed.pinnedLines.length, 128); i++) {
      const row = parsed.pinnedLines[i];
      if (!isObj(row)) continue;
      const id =
        typeof row.id === 'string' && row.id.length <= 64 && VALID_ID_RE.test(row.id)
          ? row.id
          : `user.pin_${i + 1}`;
      const normalizedText = normalizeBilingualText(
        row.text as Partial<Localized> | string,
        160,
        320
      );
      if (!normalizedText) {
        quarantined.push({
          source: 'companion.custom.json',
          entryId: id,
          reason: 'custom line contains invalid or empty text',
        });
        continue;
      }
      const timingGroup: TimingGroupId =
        typeof row.timingGroup === 'string' &&
        (TIMING_GROUPS as readonly string[]).includes(row.timingGroup)
          ? (row.timingGroup as TimingGroupId)
          : 'arrival_leave';
      const scenes = Array.isArray(row.scenes)
        ? row.scenes.filter(
            (s): s is Scene => typeof s === 'string' && (SCENES as readonly string[]).includes(s)
          )
        : undefined;
      const emotion: Emotion =
        typeof row.emotion === 'string' && (EMOTIONS as readonly string[]).includes(row.emotion)
          ? (row.emotion as Emotion)
          : 'calm';
      const frequency: PinnedLineFrequency =
        row.frequency === 'occasional' || row.frequency === 'normal' || row.frequency === 'signature'
          ? row.frequency
          : 'normal';
      const enabled = typeof row.enabled === 'boolean' ? row.enabled : true;
      base.pinnedLines.push({
        id,
        text: normalizedText,
        timingGroup,
        ...(scenes && scenes.length ? { scenes: [...new Set(scenes)] } : {}),
        emotion,
        frequency,
        enabled,
      });
    }
  }

  if (Array.isArray(parsed.mutedLineIds)) {
    base.mutedLineIds = [
      ...new Set(
        parsed.mutedLineIds.filter(
          (id): id is string => typeof id === 'string' && id.length <= 64 && VALID_ID_RE.test(id)
        )
      ),
    ].slice(0, 512);
  }
  if (Array.isArray(parsed.starredLineIds)) {
    base.starredLineIds = [
      ...new Set(
        parsed.starredLineIds.filter(
          (id): id is string => typeof id === 'string' && id.length <= 64 && VALID_ID_RE.test(id)
        )
      ),
    ].slice(0, 512);
  }

  return { overlay: base, quarantined };
}

export function applyBipolarSlidersToPersona(
  basePreset: TemperamentPresetDefinition,
  sliders: BipolarSliders
): TemperamentPresetDefinition['persona'] {
  const persona = structuredClone(basePreset.persona);
  const dSharp = clamp(sliders.sharpness, -1, 1) - basePreset.defaultSliders.sharpness;
  const dLive = clamp(sliders.liveliness, -1, 1) - basePreset.defaultSliders.liveliness;
  const dVerb = clamp(sliders.verbosity, -1, 1) - basePreset.defaultSliders.verbosity;

  persona.traits.warmth = clamp(persona.traits.warmth - dSharp * 0.28 + dLive * 0.08, 0.05, 0.98);
  persona.traits.patience = clamp(persona.traits.patience - dSharp * 0.2 + dVerb * 0.12, 0.05, 0.98);
  persona.traits.curiosity = clamp(persona.traits.curiosity + dSharp * 0.1 + dLive * 0.15, 0.05, 0.98);
  persona.traits.playfulness = clamp(persona.traits.playfulness + dLive * 0.34, 0.05, 0.98);
  persona.traits.reserve = clamp(persona.traits.reserve - dLive * 0.36 + dSharp * 0.08, 0.05, 0.98);
  persona.voice.oralRatio = clamp(persona.voice.oralRatio - dVerb * 0.32 + dLive * 0.08, 0.05, 0.98);

  return persona;
}

function applyTempoAndRuleBiases(
  baseThresholds: Thresholds,
  baseRules: ReactionRule[],
  preset: TemperamentPresetDefinition,
  tempo: PresenceTempo,
  mutedByTimer: boolean
): { thresholds: Thresholds; rules: ReactionRule[] } {
  const thresholds = structuredClone(baseThresholds);
  const rules = structuredClone(baseRules);

  for (const r of rules) {
    const emMul = preset.ruleEmotionMultipliers?.[r.emotion] ?? 1;
    const gsMul = preset.ruleGestureMultipliers?.[r.gesture] ?? 1;
    r.weight = clamp(Number((r.weight * emMul * gsMul).toFixed(3)), 0.01, 999);
  }

  if (tempo === 'silent') {
    thresholds.speechGapMs = 45_000;
    thresholds.maxSpeechPerMinute = 1;
    thresholds.breakMs = 3_600_000;
    const quietFlowScenes = new Set<Scene>([
      'run',
      'burst',
      'sustain',
      'pause',
      'rest',
      'idle',
      'longIdle',
    ]);
    for (const r of rules) {
      if (quietFlowScenes.has(r.scene)) {
        r.speakChance = 0;
      }
    }
  } else if (tempo === 'lively') {
    thresholds.speechGapMs = 10_000;
    thresholds.maxSpeechPerMinute = 4;
    for (const r of rules) {
      if (r.speakChance > 0 && r.speakChance < 1) {
        r.speakChance = clamp(Number((r.speakChance * 1.35).toFixed(3)), 0, 1);
      }
    }
  }

  if (mutedByTimer) {
    thresholds.maxSpeechPerMinute = 0;
  }

  return { thresholds, rules };
}

function inferLengthBucket(zhText: string): 'short' | 'medium' | 'long' {
  const len = charLen(zhText);
  if (len <= 11) return 'short';
  if (len <= 21) return 'medium';
  return 'long';
}

function maxLegalQuietMsForScene(scene: Scene, t: Thresholds): number {
  switch (scene) {
    case 'tap':
    case 'run':
    case 'burst':
    case 'sustain':
      return t.comboGapMs;
    case 'pause':
      return Math.max(0, t.restMs - 100);
    case 'idle':
    case 'night':
      return Math.max(0, t.longIdleMs - 1000);
    case 'break':
      return Math.max(0, t.breakResetMs - 1000);
    default:
      return 86_400_000;
  }
}

function buildSceneRuleEmotionsMap(rules: readonly ReactionRule[]): Map<Scene, Emotion[]> {
  const map = new Map<Scene, Emotion[]>(SCENES.map((s) => [s, []]));
  for (const r of rules) {
    const list = map.get(r.scene)!;
    if (!list.includes(r.emotion)) list.push(r.emotion);
  }
  return map;
}

function alignScenesAndEmotions(
  requestedScenes: readonly Scene[],
  requestedEmotions: readonly Emotion[],
  sceneRuleEmotions: Map<Scene, Emotion[]>,
  autoWidenEmotions: boolean
): { scenes: Scene[]; emotions: Emotion[] } | null {
  const uniqueScenes = [...new Set(requestedScenes)];
  if (!uniqueScenes.length) return null;

  if (autoWidenEmotions) {
    const emotionSet = new Set<Emotion>();
    for (const scene of uniqueScenes) {
      const ruleEms = sceneRuleEmotions.get(scene) ?? [];
      const overlap = requestedEmotions.filter((e) => ruleEms.includes(e));
      if (overlap.length) {
        overlap.forEach((e) => emotionSet.add(e));
      } else if (ruleEms.length) {
        emotionSet.add(ruleEms[0]);
      }
    }
    const emotions = [...emotionSet];
    const scenes = uniqueScenes.filter((s) =>
      (sceneRuleEmotions.get(s) ?? []).some((e) => emotions.includes(e))
    );
    return scenes.length && emotions.length ? { scenes, emotions } : null;
  }

  const matchedScenes = uniqueScenes.filter((s) =>
    (sceneRuleEmotions.get(s) ?? []).some((e) => requestedEmotions.includes(e))
  );
  if (!matchedScenes.length) {
    return alignScenesAndEmotions(uniqueScenes, requestedEmotions, sceneRuleEmotions, true);
  }
  const matchedEmotions = [...new Set(requestedEmotions)].filter((e) =>
    matchedScenes.some((s) => (sceneRuleEmotions.get(s) ?? []).includes(e))
  );
  return matchedEmotions.length ? { scenes: matchedScenes, emotions: matchedEmotions } : null;
}

function frequencyWeight(freq: PinnedLineFrequency): number {
  switch (freq) {
    case 'occasional':
      return 0.9;
    case 'signature':
      return 2.1;
    default:
      return 1.45;
  }
}

export interface SynthesizeOptions {
  snapshot?: CompanionDiskSnapshot | null;
  rawOverlayJson?: string | null;
  activeSkin?: string;
  now?: Date;
}

export function synthesizeCompanionBundle(
  options: SynthesizeOptions = {}
): SynthesizedCompanionBundle {
  const now = options.now ?? new Date();
  const activeSkin = options.activeSkin ?? 'classic';
  const snapshot = options.snapshot ?? null;

  if (snapshot?.legacyOverride && !snapshot.customOverlay && !options.rawOverlayJson) {
    const legacyConfig = parseCompanionConfig(snapshot.legacyOverride);
    return {
      config: legacyConfig,
      overlay: createDefaultCustomOverlay(),
      externalPacks: [],
      quarantined: [],
      legacyRawOverride: true,
    };
  }

  const rawOverlaySource = options.rawOverlayJson ?? snapshot?.customOverlay ?? null;
  const { overlay, quarantined } = parseCustomOverlay(rawOverlaySource);

  const externalPacks: CompanionTonePack[] = [];
  if (snapshot?.externalPacks) {
    for (const file of snapshot.externalPacks) {
      const parsedPack = parseExternalTonePack(file.content, file.filename);
      quarantined.push(...parsedPack.quarantined);
      if (parsedPack.pack) externalPacks.push(parsedPack.pack);
    }
  }

  const customPreset = overlay.customPresets.find((c) => c.id === overlay.activePresetId) ?? null;
  const basePreset = customPreset
    ? findBuiltinTemperament(customPreset.basePresetId)
    : findBuiltinTemperament(overlay.activePresetId);

  const effectiveSliders: BipolarSliders =
    overlay.overrides?.sliders ??
    customPreset?.sliders ??
    basePreset.defaultSliders;

  const persona = applyBipolarSlidersToPersona(basePreset, effectiveSliders);

  if (customPreset) {
    persona.name = structuredClone(customPreset.name);
    persona.voice.catchphrase = structuredClone(customPreset.catchphrase);
    persona.voice.emoticons = customPreset.emoticons;
  }
  if (overlay.overrides?.name) {
    const n = normalizeBilingualText(overlay.overrides.name, 48, 64);
    if (n) persona.name = n;
  }
  if (overlay.overrides?.catchphrase) {
    const cp = normalizeBilingualText(overlay.overrides.catchphrase, 160, 320);
    if (cp) persona.voice.catchphrase = cp;
  }
  if (overlay.overrides?.emoticons !== undefined) {
    persona.voice.emoticons = overlay.overrides.emoticons;
  }

  const mutedByTimer =
    typeof overlay.muteUntilMs === 'number' &&
    Number.isFinite(overlay.muteUntilMs) &&
    overlay.muteUntilMs > now.getTime();

  const { thresholds, rules } = applyTempoAndRuleBiases(
    defaultConfig.thresholds,
    defaultConfig.rules,
    basePreset,
    overlay.tempoMode,
    mutedByTimer
  );

  const ruleIdSet = new Set(rules.map((r) => r.id));
  const sceneRuleEmotions = buildSceneRuleEmotionsMap(rules);
  const mutedSet = new Set(overlay.mutedLineIds);
  const starredSet = new Set(overlay.starredLineIds);

  const packsToMount: Array<{ source: string; entries: PackDialogueEntry[] }> = [];

  if (
    overlay.skinToneLinkEnabled &&
    activeSkin in SKIN_AUTO_PACK_MAP &&
    !overlay.activePackIds.includes('pack.guochao_elegance')
  ) {
    const skinPack = SKIN_AUTO_PACK_MAP[activeSkin];
    packsToMount.push({ source: skinPack.id, entries: skinPack.dialogue });
  }

  const allAvailablePacks: CompanionTonePack[] = [
    ...USER_SELECTABLE_BUILTIN_PACKS,
    ...externalPacks,
  ];
  for (const packId of overlay.activePackIds) {
    const found = allAvailablePacks.find((p) => p.id === packId);
    if (found) {
      packsToMount.push({ source: found.id, entries: found.dialogue });
    }
  }

  const usedIds = new Set<string>(ruleIdSet);
  const seenSceneCopy = new Set<string>();
  const compiledLines: DialogueLine[] = [];

  const tryRegisterLine = (candidate: DialogueLine, allowAutoEnableEmoticons = false): boolean => {
    let uniqueId = candidate.id;
    let suffix = 2;
    while (usedIds.has(uniqueId)) {
      uniqueId = `${candidate.id.slice(0, 56)}_${suffix++}`;
    }

    const activeScenes = candidate.scenes.filter((scene) => {
      const zhKey = `${scene}/zh-CN/${candidate.text['zh-CN'].trim().normalize('NFC')}`;
      const enKey = `${scene}/en/${candidate.text.en.trim().normalize('NFC')}`;
      return !seenSceneCopy.has(zhKey) && !seenSceneCopy.has(enKey);
    });
    if (!activeScenes.length) return false;

    const aligned = alignScenesAndEmotions(
      activeScenes,
      candidate.emotions,
      sceneRuleEmotions,
      false
    );
    if (!aligned) return false;

    const maxAllowedQuiet = Math.min(
      ...aligned.scenes.map((s) => maxLegalQuietMsForScene(s, thresholds))
    );
    const minQuietMs = clamp(Math.trunc(candidate.minQuietMs), 0, maxAllowedQuiet);

    if (
      allowAutoEnableEmoticons &&
      (EMOTICON_RE.test(candidate.text['zh-CN']) || EMOTICON_RE.test(candidate.text.en))
    ) {
      persona.voice.emoticons = true;
    }

    const starredMul = starredSet.has(candidate.id) ? 1.5 : 1;
    const finalLine: DialogueLine = {
      id: uniqueId,
      scenes: aligned.scenes,
      emotions: aligned.emotions,
      length: candidate.length,
      text: candidate.text,
      weight: clamp(Number((candidate.weight * starredMul).toFixed(3)), 0.001, 1000),
      cooldownMs: clamp(Math.trunc(candidate.cooldownMs), 0, 7 * 86_400_000),
      minQuietMs,
    };

    usedIds.add(uniqueId);
    for (const scene of aligned.scenes) {
      seenSceneCopy.add(`${scene}/zh-CN/${finalLine.text['zh-CN'].trim().normalize('NFC')}`);
      seenSceneCopy.add(`${scene}/en/${finalLine.text.en.trim().normalize('NFC')}`);
    }
    compiledLines.push(finalLine);
    return true;
  };

  for (const pin of overlay.pinnedLines) {
    if (pin.enabled === false || mutedSet.has(pin.id)) continue;
    const text = normalizeBilingualText(pin.text, 160, 320);
    if (!text) {
      quarantined.push({
        source: 'companion.custom.json',
        entryId: pin.id,
        reason: 'invalid custom line text',
      });
      continue;
    }
    const targetScenes =
      pin.scenes && pin.scenes.length > 0
        ? pin.scenes
        : TIMING_GROUP_SCENES[pin.timingGroup] ?? ['arrive', 'tap'];
    const aligned = alignScenesAndEmotions(
      targetScenes,
      [pin.emotion],
      sceneRuleEmotions,
      true
    );
    if (!aligned) continue;

    tryRegisterLine(
      {
        id: pin.id,
        scenes: aligned.scenes,
        emotions: aligned.emotions,
        length: inferLengthBucket(text['zh-CN']),
        text,
        weight: frequencyWeight(pin.frequency),
        cooldownMs: pin.frequency === 'signature' ? 30_000 : 120_000,
        minQuietMs: 0,
      },
      true
    );
  }

  for (const { source, entries } of packsToMount) {
    for (const entry of entries) {
      if (mutedSet.has(entry.id)) continue;
      if (!matchesDialogueTimeCondition(entry.when, now)) continue;
      const text = normalizeBilingualText(entry.text, 160, 320);
      if (!text) {
        quarantined.push({
          source,
          entryId: entry.id,
          reason: 'invalid plain text or exceeds 160/320 chars',
        });
        continue;
      }
      const aligned = alignScenesAndEmotions(
        entry.scenes,
        entry.emotions,
        sceneRuleEmotions,
        true
      );
      if (!aligned) {
        quarantined.push({
          source,
          entryId: entry.id,
          reason: 'no reachable scene/emotion pair',
        });
        continue;
      }
      tryRegisterLine({
        id: entry.id,
        scenes: aligned.scenes,
        emotions: aligned.emotions,
        length: entry.length ?? inferLengthBucket(text['zh-CN']),
        text,
        weight: entry.weight ?? 1.35,
        cooldownMs: entry.cooldownMs ?? 900_000,
        minQuietMs: entry.minQuietMs ?? 0,
      });
    }
  }

  for (const baseLine of basePreset.dialogue) {
    if (mutedSet.has(baseLine.id)) continue;
    if (compiledLines.length >= 980) break;
    tryRegisterLine(structuredClone(baseLine));
  }

  const fallbackPool = [...basePreset.dialogue, ...defaultConfig.dialogue];
  for (const scene of SCENES) {
    const sceneRules = rules.filter((r) => r.scene === scene);
    const ensureMatch = (predicate: (l: DialogueLine) => boolean) => {
      if (compiledLines.some(predicate)) return;
      const rescue = fallbackPool.find(predicate);
      if (rescue) {
        tryRegisterLine(structuredClone(rescue));
      }
    };
    ensureMatch((l) => l.scenes.includes(scene));
    for (const r of sceneRules) {
      if (r.speakChance > 0) {
        ensureMatch((l) => l.scenes.includes(scene) && l.emotions.includes(r.emotion));
      }
    }
  }

  let maxZhNeeded = Math.max(
    persona.voice.maxChars['zh-CN'],
    charLen(persona.voice.catchphrase['zh-CN'])
  );
  let maxEnNeeded = Math.max(
    persona.voice.maxChars.en,
    charLen(persona.voice.catchphrase.en)
  );
  for (const l of compiledLines) {
    maxZhNeeded = Math.max(maxZhNeeded, charLen(l.text['zh-CN']));
    maxEnNeeded = Math.max(maxEnNeeded, charLen(l.text.en));
  }
  persona.voice.maxChars['zh-CN'] = clamp(maxZhNeeded, 4, 160);
  persona.voice.maxChars.en = clamp(maxEnNeeded, 8, 320);

  const candidateConfig: CompanionConfig = {
    version: 1,
    persona,
    thresholds,
    states: structuredClone(defaultConfig.states),
    rules,
    dialogue: compiledLines.slice(0, 1024),
  };

  const validated = parseCompanionConfig(JSON.stringify(candidateConfig));
  return {
    config: validated,
    overlay,
    externalPacks,
    quarantined,
    legacyRawOverride: false,
  };
}

export function listBuiltinTemperaments(): readonly TemperamentPresetDefinition[] {
  return BUILTIN_TEMPERAMENT_PRESETS;
}

export { BUILTIN_TEMPERAMENT_IDS };
