import { SOLAR_TERMS, type DialogueTimeCondition, type SolarTermId } from './contracts.ts';

/**
 * 21st-century solar-term astronomical approximation constants [month (1-12), C].
 * Formula: day = floor(Y * 0.2422 + C) - floor((Y - 1) / 4) for minor terms in Jan/Feb,
 * or floor(Y * 0.2422 + C) - floor(Y / 4) for Mar..Dec, accurate within <= 1 day across 2000..2099.
 */
const TERM_SPECS: Record<SolarTermId, { month: number; c: number; janFebLeapShift?: boolean }> = {
  xiaohan: { month: 1, c: 5.4055, janFebLeapShift: true },
  dahan: { month: 1, c: 20.12, janFebLeapShift: true },
  lichun: { month: 2, c: 3.87, janFebLeapShift: true },
  yushui: { month: 2, c: 18.73, janFebLeapShift: true },
  jingzhe: { month: 3, c: 5.63 },
  chunfen: { month: 3, c: 20.646 },
  qingming: { month: 4, c: 4.81 },
  guyu: { month: 4, c: 20.1 },
  lixia: { month: 5, c: 5.52 },
  xiaoman: { month: 5, c: 21.04 },
  mangzhong: { month: 6, c: 5.678 },
  xiazhi: { month: 6, c: 21.37 },
  xiaoshu: { month: 7, c: 7.108 },
  dashu: { month: 7, c: 22.83 },
  liqiu: { month: 8, c: 7.5 },
  chushu: { month: 8, c: 23.13 },
  bailu: { month: 9, c: 7.646 },
  qiufen: { month: 9, c: 23.042 },
  hanlu: { month: 10, c: 8.318 },
  shuangjiang: { month: 10, c: 23.438 },
  lidong: { month: 11, c: 7.438 },
  xiaoxue: { month: 11, c: 22.36 },
  daxue: { month: 12, c: 7.18 },
  dongzhi: { month: 12, c: 21.94 },
};

const MS_PER_DAY = 86_400_000;

export function estimateSolarTermDate(year: number, term: SolarTermId): Date {
  const clampedYear = Math.max(2000, Math.min(2099, Math.trunc(year)));
  const y = clampedYear % 100;
  const spec = TERM_SPECS[term];
  const leap = spec.janFebLeapShift ? Math.floor((y - 1) / 4) : Math.floor(y / 4);
  const day = Math.floor(y * 0.2422 + spec.c) - leap;
  return new Date(clampedYear, spec.month - 1, Math.max(1, Math.min(31, day)), 12, 0, 0, 0);
}

/**
 * Returns all solar terms whose active window [-1 day, +2 days] contains the local date `now`.
 */
export function activeSolarTermsAt(now: Date): SolarTermId[] {
  const localNoon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0).getTime();
  const matched: SolarTermId[] = [];
  const candidateYears = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];

  for (const term of SOLAR_TERMS) {
    for (const yr of candidateYears) {
      if (yr < 2000 || yr > 2099) continue;
      const anchor = estimateSolarTermDate(yr, term).getTime();
      const diffDays = Math.round((localNoon - anchor) / MS_PER_DAY);
      if (diffDays >= -1 && diffDays <= 2) {
        matched.push(term);
        break;
      }
    }
  }
  return matched;
}

export function hourInWindow(hour: number, range: readonly [number, number]): boolean {
  const [start, end] = range;
  if (!Number.isFinite(hour) || hour < 0 || hour >= 24) return false;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
  if (start === end) return true;
  return start < end
    ? hour >= start && hour < end
    : hour >= start || hour < end;
}

/**
 * Pure local-clock gate for seasonal / weekday / time-of-day Easter-egg dialogue entries.
 */
export function matchesDialogueTimeCondition(
  when: DialogueTimeCondition | undefined,
  now: Date
): boolean {
  if (!when) return true;

  if (when.solarTerms && when.solarTerms.length > 0) {
    const activeTerms = activeSolarTermsAt(now);
    if (!when.solarTerms.some((term) => activeTerms.includes(term))) {
      return false;
    }
  }

  if (when.weekdays && when.weekdays.length > 0) {
    const day = now.getDay();
    if (!when.weekdays.includes(day)) {
      return false;
    }
  }

  if (when.hourRange) {
    const hour = now.getHours();
    if (!hourInWindow(hour, when.hourRange)) {
      return false;
    }
  }

  return true;
}
