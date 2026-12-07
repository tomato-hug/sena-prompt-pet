export const PET_SKIN_IDS = ['classic', 'qingci', 'jinli', 'shanhai', 'patissier'] as const;

export type BuiltInPetSkinId = (typeof PET_SKIN_IDS)[number];
export type UgcPetSkinId = `ugc:${string}`;
export type PetSkinId = BuiltInPetSkinId | UgcPetSkinId;

export const UGC_SKIN_PREFIX = 'ugc:';

export interface PetSkinDefinition {
  id: BuiltInPetSkinId;
  labelZh: string;
  labelEn: string;
  accent: string;
  swatches: readonly string[];
}

export const PET_SKINS: readonly PetSkinDefinition[] = [
  {
    id: 'classic',
    labelZh: '星月学院',
    labelEn: 'Moonlit Academy',
    accent: '#7DD3FC',
    swatches: ['#2A324E', '#F8F3E8', '#F6C658'],
  },
  {
    id: 'qingci',
    labelZh: '青瓷雲鶴',
    labelEn: 'Celadon Cranes',
    accent: '#7FA99B',
    swatches: ['#516F66', '#EEF4E8', '#A7C7B7'],
  },
  {
    id: 'jinli',
    labelZh: '錦鯉燈會',
    labelEn: 'Koi Lantern',
    accent: '#E2A346',
    swatches: ['#9A312D', '#FFF3DF', '#E1A64A'],
  },
  {
    id: 'shanhai',
    labelZh: '山海星圖',
    labelEn: 'Shanhai Star Atlas',
    accent: '#7FB8C7',
    swatches: ['#274B55', '#D1AE72', '#4A7F8C'],
  },
  {
    id: 'patissier',
    labelZh: '草莓甜心',
    labelEn: 'Berry Patissier',
    accent: '#F4729A',
    swatches: ['#FFF0F5', '#F4729A', '#6B423A'],
  },
] as const;

export const PET_SKIN_STORAGE_KEY = 'sena_pet_skin_v1';

export function isBuiltInPetSkinId(value: unknown): value is BuiltInPetSkinId {
  return typeof value === 'string' && (PET_SKIN_IDS as readonly string[]).includes(value);
}

export function isUgcPetSkinId(value: unknown): value is UgcPetSkinId {
  if (typeof value !== 'string' || !value.startsWith(UGC_SKIN_PREFIX)) return false;
  const slug = value.slice(UGC_SKIN_PREFIX.length);
  return /^[a-z0-9][a-z0-9_-]{1,47}$/.test(slug);
}

export function isPetSkinId(value: unknown): value is PetSkinId {
  return isBuiltInPetSkinId(value) || isUgcPetSkinId(value);
}

export function extractUgcSkinSlug(skin: PetSkinId): string | null {
  return isUgcPetSkinId(skin) ? skin.slice(UGC_SKIN_PREFIX.length) : null;
}

export function toUgcPetSkinId(slug: string): UgcPetSkinId {
  return `ugc:${slug.trim().toLowerCase()}`;
}

export function normalizePetSkin(value: unknown): PetSkinId {
  return isPetSkinId(value) ? value : 'classic';
}

export function loadPetSkin(): PetSkinId {
  if (typeof localStorage === 'undefined') return 'classic';
  try {
    return normalizePetSkin(localStorage.getItem(PET_SKIN_STORAGE_KEY));
  } catch {
    return 'classic';
  }
}

export function savePetSkin(skin: PetSkinId): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PET_SKIN_STORAGE_KEY, normalizePetSkin(skin));
  } catch {
    // Skin selection remains usable for the current session when storage is blocked.
  }
}

export function resolveSpriteUrl(
  skin: PetSkinId,
  clip: string
): string {
  if (isUgcPetSkinId(skin)) {
    return `/sprites/${clip}.webp`;
  }
  return skin === 'classic'
    ? `/sprites/${clip}.webp`
    : `/sprites/skins/${skin}/${clip}.webp`;
}

export function petSkinLabel(
  skin: PetSkinId,
  locale: 'zh-CN' | 'en',
  ugcNameLookup?: Record<string, { zh: string; en: string }>
): string {
  const slug = extractUgcSkinSlug(skin);
  if (slug) {
    const custom = ugcNameLookup?.[slug];
    if (custom) return locale === 'en' ? custom.en : custom.zh;
    return slug;
  }
  const definition = PET_SKINS.find((item) => item.id === skin) ?? PET_SKINS[0];
  return locale === 'en' ? definition.labelEn : definition.labelZh;
}
