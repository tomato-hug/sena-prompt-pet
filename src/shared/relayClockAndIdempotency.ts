import type { DeviceAnchorStatus, RelayQuotaSnapshot } from './types.ts';

export const RELAY_CLOCK_STORAGE_KEY = 'sena_relay_clock_calibration_v1';
export const RELAY_PREFLIGHT_SILENT_PROBE_MS = 5 * 60 * 1000;
export const MAX_UNVERIFIED_WALL_JUMP_MS = 12 * 60 * 60 * 1000;

const MIN_VALID_SERVER_EPOCH_MS = 1_700_000_000_000; // 2023-11-14 UTC
const MAX_VALID_SERVER_EPOCH_MS = 4_102_444_800_000; // 2100-01-01 UTC

export interface PersistedClockCalibration {
  lastServerEpochMs: number;
  wallOffsetMs: number;
  calibratedAtLocalMs: number;
}

export interface CalibratedClockReading {
  serverNowMs: number;
  offsetMs: number;
  calibrated: boolean;
  monotonicBacked: boolean;
  wallJumpSuspected: boolean;
}

export type RelayPreflightExhaustionKind =
  | 'monthly_exhausted'
  | 'daily_limit'
  | 'budget_circuit_open';

export interface RelayPreflightDecision {
  allowed: boolean;
  isSilentProbe: boolean;
  exhaustionKind: RelayPreflightExhaustionKind | null;
  calibratedServerNowMs: number;
}

interface MonotonicClockAnchor {
  baseServerEpochMs: number;
  capturedPerfNowMs: number;
}

let monotonicClockAnchor: MonotonicClockAnchor | null = null;
let lastSilentProbeAtPerfMs: number | null = null;
let idempotencyCounter = 0;

function readPerfNowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export function isValidIdempotencyKey(raw?: string | null): boolean {
  const trimmed = (raw ?? '').trim();
  return (
    trimmed.length >= 16 &&
    trimmed.length <= 96 &&
    /^[a-zA-Z0-9_-]+$/.test(trimmed)
  );
}

export function generateIdempotencyKey(): string {
  const bytes = new Uint8Array(16);
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.getRandomValues === 'function'
  ) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    idempotencyCounter = (idempotencyCounter + 1) >>> 0;
    const now = Date.now();
    for (let i = 0; i < 16; i += 1) {
      const mix =
        ((now >>> ((i % 4) * 8)) ^
          (idempotencyCounter * 0x9e3779b1) ^
          Math.floor(Math.random() * 256)) &
        0xff;
      bytes[i] = mix;
    }
  }
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `idem_${hex}`;
}

export function ensureIdempotencyKey(raw?: string | null): string {
  if (raw && isValidIdempotencyKey(raw)) {
    return raw.trim();
  }
  return generateIdempotencyKey();
}

export function parseServerEpochMsFromValue(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms =
      raw >= 1_000_000_000 && raw < 1_000_000_000_000
        ? Math.round(raw * 1000)
        : Math.round(raw);
    return ms >= MIN_VALID_SERVER_EPOCH_MS && ms <= MAX_VALID_SERVER_EPOCH_MS
      ? ms
      : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      return parseServerEpochMsFromValue(Number(trimmed));
    }
    const parsed = Date.parse(trimmed);
    if (
      Number.isFinite(parsed) &&
      parsed >= MIN_VALID_SERVER_EPOCH_MS &&
      parsed <= MAX_VALID_SERVER_EPOCH_MS
    ) {
      return Math.round(parsed);
    }
  }
  return null;
}

export function extractServerEpochMsFromHeaders(
  headers?: Headers | null
): number | null {
  if (!headers) return null;
  const explicit = parseServerEpochMsFromValue(
    headers.get('x-sena-server-time')
  );
  if (explicit !== null) return explicit;
  return parseServerEpochMsFromValue(headers.get('date'));
}

function loadPersistedClockCalibration(): PersistedClockCalibration | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(RELAY_CLOCK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedClockCalibration>;
    if (
      typeof parsed?.lastServerEpochMs === 'number' &&
      parsed.lastServerEpochMs >= MIN_VALID_SERVER_EPOCH_MS &&
      parsed.lastServerEpochMs <= MAX_VALID_SERVER_EPOCH_MS &&
      typeof parsed?.wallOffsetMs === 'number' &&
      Number.isFinite(parsed.wallOffsetMs) &&
      typeof parsed?.calibratedAtLocalMs === 'number' &&
      Number.isFinite(parsed.calibratedAtLocalMs)
    ) {
      return {
        lastServerEpochMs: Math.round(parsed.lastServerEpochMs),
        wallOffsetMs: Math.round(parsed.wallOffsetMs),
        calibratedAtLocalMs: Math.round(parsed.calibratedAtLocalMs),
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function savePersistedClockCalibration(cal: PersistedClockCalibration): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(RELAY_CLOCK_STORAGE_KEY, JSON.stringify(cal));
  } catch {
    // ignore storage quota errors
  }
}

export function recordServerClockSample(
  serverEpochMs: number,
  localWallNowMs = Date.now()
): CalibratedClockReading | null {
  const validMs = parseServerEpochMsFromValue(serverEpochMs);
  if (validMs === null) return null;

  monotonicClockAnchor = {
    baseServerEpochMs: validMs,
    capturedPerfNowMs: readPerfNowMs(),
  };

  const wallOffsetMs = validMs - Math.round(localWallNowMs);
  savePersistedClockCalibration({
    lastServerEpochMs: validMs,
    wallOffsetMs,
    calibratedAtLocalMs: Math.round(localWallNowMs),
  });

  return {
    serverNowMs: validMs,
    offsetMs: wallOffsetMs,
    calibrated: true,
    monotonicBacked: true,
    wallJumpSuspected: false,
  };
}

export function observeServerClockFromHeadersAndSnapshot(
  headers?: Headers | null,
  quota?: Partial<RelayQuotaSnapshot> | null,
  localWallNowMs = Date.now()
): CalibratedClockReading | null {
  const fromHdr = extractServerEpochMsFromHeaders(headers);
  if (fromHdr !== null) {
    return recordServerClockSample(fromHdr, localWallNowMs);
  }
  const fromSnap = parseServerEpochMsFromValue(quota?.serverEpochMs);
  if (fromSnap !== null) {
    return recordServerClockSample(fromSnap, localWallNowMs);
  }
  return null;
}

export function syncClockFromNativeAnchorStatus(
  status?: Partial<DeviceAnchorStatus> | null,
  localWallNowMs = Date.now()
): void {
  if (!status?.clockCalibrated) return;
  const epoch = parseServerEpochMsFromValue(status.calibratedServerEpochMs);
  if (epoch !== null) {
    recordServerClockSample(epoch, localWallNowMs);
  }
}

export function getCalibratedServerNowMs(
  localWallNowMs = Date.now()
): CalibratedClockReading {
  if (monotonicClockAnchor) {
    const elapsed = Math.max(
      0,
      readPerfNowMs() - monotonicClockAnchor.capturedPerfNowMs
    );
    const serverNowMs = Math.round(
      monotonicClockAnchor.baseServerEpochMs + elapsed
    );
    return {
      serverNowMs,
      offsetMs: serverNowMs - Math.round(localWallNowMs),
      calibrated: true,
      monotonicBacked: true,
      wallJumpSuspected: false,
    };
  }

  const persisted = loadPersistedClockCalibration();
  if (persisted) {
    const localDelta = Math.round(localWallNowMs) - persisted.calibratedAtLocalMs;
    const wallJumpSuspected =
      localDelta < -60_000 || localDelta > MAX_UNVERIFIED_WALL_JUMP_MS;
    const candidateServerMs = Math.round(localWallNowMs) + persisted.wallOffsetMs;
    const monotonicFloorServerMs = Math.max(
      persisted.lastServerEpochMs,
      candidateServerMs
    );
    return {
      serverNowMs: wallJumpSuspected
        ? persisted.lastServerEpochMs
        : monotonicFloorServerMs,
      offsetMs: persisted.wallOffsetMs,
      calibrated: !wallJumpSuspected,
      monotonicBacked: false,
      wallJumpSuspected,
    };
  }

  return {
    serverNowMs: Math.round(localWallNowMs),
    offsetMs: 0,
    calibrated: false,
    monotonicBacked: false,
    wallJumpSuspected: false,
  };
}

/**
 * Determines whether a persisted quota snapshot has genuinely crossed `resetAtIso`
 * according to the server-calibrated clock.
 *
 * Security invariant: an exhausted quota (`monthlyRemaining <= 0`, `dailyRemaining <= 0`,
 * or `circuitOpen`) is NEVER auto-reset to 100 locally when the clock is uncalibrated or
 * an OS wall-clock jump is suspected. Instead, preflight permits a silent server probe.
 */
export function canResetQuotaByCalibratedClock(params: {
  resetAtIso: string;
  isExhausted: boolean;
  localWallNowMs?: number;
}): boolean {
  const resetMs = Date.parse(params.resetAtIso);
  if (!Number.isFinite(resetMs)) return false;
  const clock = getCalibratedServerNowMs(params.localWallNowMs);
  if (params.isExhausted && (!clock.calibrated || clock.wallJumpSuspected)) {
    return false;
  }
  return clock.serverNowMs >= resetMs;
}

export function evaluateRelayPreflightGate(
  quota: RelayQuotaSnapshot,
  localWallNowMs = Date.now()
): RelayPreflightDecision {
  const clock = getCalibratedServerNowMs(localWallNowMs);
  let exhaustionKind: RelayPreflightExhaustionKind | null = null;
  if (quota.circuitOpen) {
    exhaustionKind = 'budget_circuit_open';
  } else if (quota.monthlyRemaining <= 0) {
    exhaustionKind = 'monthly_exhausted';
  } else if (quota.dailyRemaining <= 0) {
    exhaustionKind = 'daily_limit';
  }

  if (!exhaustionKind) {
    return {
      allowed: true,
      isSilentProbe: false,
      exhaustionKind: null,
      calibratedServerNowMs: clock.serverNowMs,
    };
  }

  const resetMs = Date.parse(quota.resetAtIso);
  const crossedServerReset =
    clock.calibrated &&
    !clock.wallJumpSuspected &&
    Number.isFinite(resetMs) &&
    clock.serverNowMs >= resetMs;

  const perfNow = readPerfNowMs();
  const probeWindowElapsed =
    lastSilentProbeAtPerfMs === null ||
    perfNow - lastSilentProbeAtPerfMs >= RELAY_PREFLIGHT_SILENT_PROBE_MS;

  if (!clock.calibrated || clock.wallJumpSuspected || crossedServerReset || probeWindowElapsed) {
    lastSilentProbeAtPerfMs = perfNow;
    return {
      allowed: true,
      isSilentProbe: true,
      exhaustionKind,
      calibratedServerNowMs: clock.serverNowMs,
    };
  }

  return {
    allowed: false,
    isSilentProbe: false,
    exhaustionKind,
    calibratedServerNowMs: clock.serverNowMs,
  };
}

export function resetRelayClockStateForTests(): void {
  monotonicClockAnchor = null;
  lastSilentProbeAtPerfMs = null;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(RELAY_CLOCK_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}
