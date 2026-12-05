import type {
  AppUpdateCheckResult,
  AppUpdateConfigStatus,
  AppUpdateInfo,
  AppUpdateInstallResult,
  AppUpdateProgressPayload,
  ReleaseChannel,
} from './types.ts';

declare const __APP_VERSION__: string | undefined;

export function getBundledAppVersion(): string {
  if (typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim().length > 0) {
    return __APP_VERSION__.trim().replace(/^v/i, '');
  }
  return '2.1.10';
}

function inTauri(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__)
  );
}

export const UPDATE_DISMISSED_KEY_V1 = 'sena_dismissed_update_ver_v1';

export function isOptionalUpdateDismissed(
  version: string,
  mandatory: boolean
): boolean {
  if (mandatory) return false;
  if (typeof localStorage === 'undefined') return false;
  return localStorage.getItem(UPDATE_DISMISSED_KEY_V1) === version.trim();
}

export function dismissOptionalUpdateVersion(version: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(UPDATE_DISMISSED_KEY_V1, version.trim());
  } catch {
    // ignore storage errors
  }
}

export function formatUpdateProgressLabel(
  prog: AppUpdateProgressPayload | null,
  isEn: boolean
): string {
  if (!prog) return isEn ? 'Preparing…' : '正在准备更新…';
  switch (prog.phase) {
    case 'downloading': {
      const pctText =
        typeof prog.percent === 'number' ? ` ${prog.percent}%` : '';
      return isEn ? `Downloading${pctText}…` : `正在下载更新包${pctText}…`;
    }
    case 'verifying':
      return isEn
        ? 'Verifying Ed25519 signature…'
        : '正在校验 Ed25519 数字签名…';
    case 'extracting':
    case 'installing':
      return isEn
        ? 'Replacing app bundle…'
        : '正在原子替换应用包…';
    case 'done':
      return isEn
        ? 'Update installed! Restart to apply.'
        : '更新已完成！重启应用即可生效。';
    case 'error':
      return isEn ? 'Update failed' : '更新未完成';
  }
}

export async function getAppUpdateConfig(): Promise<AppUpdateConfigStatus | null> {
  if (!inTauri()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<AppUpdateConfigStatus>('get_app_update_config').catch(() => null);
}

export async function checkAppUpdate(
  silent = true
): Promise<AppUpdateCheckResult | null> {
  if (!inTauri()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<AppUpdateCheckResult>('check_app_update', { silent }).catch(
    () => null
  );
}

export async function setAppReleaseChannel(
  channel: ReleaseChannel
): Promise<AppUpdateConfigStatus | null> {
  if (!inTauri()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<AppUpdateConfigStatus>('set_release_channel', {
    channel,
  }).catch(() => null);
}

export async function downloadAndInstallAppUpdate(
  update: AppUpdateInfo
): Promise<AppUpdateInstallResult> {
  if (!inTauri()) {
    return {
      ok: false,
      requiresManualDownload: true,
      fallbackBrowserUrl: update.fallbackBrowserUrl,
      errorCode: 'NOT_TAURI_RUNTIME',
      message: 'Preview mode cannot replace native app bundles.',
    };
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<AppUpdateInstallResult>('download_and_install_update', {
    update,
  });
}

export async function openUpdateFallbackUrl(url: string): Promise<void> {
  if (!inTauri()) {
    if (typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    return;
  }
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('open_external_update_url', { url }).catch(() => {});
}
