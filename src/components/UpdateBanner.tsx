import React from 'react';
import { ArrowDownCircle, ExternalLink, ShieldAlert, X } from 'lucide-react';
import type { UiDictionary } from '../shared/i18n';
import type {
  AppLocale,
  AppUpdateInfo,
  AppUpdateInstallResult,
  AppUpdateProgressPayload,
} from '../shared/types';
import { formatUpdateProgressLabel } from '../shared/updaterClient';

export interface UpdateBannerProps {
  t: UiDictionary;
  locale: AppLocale;
  update: AppUpdateInfo;
  isInstalling: boolean;
  progress: AppUpdateProgressPayload | null;
  installResult: AppUpdateInstallResult | null;
  onInstall: () => void;
  onDismissOptional: () => void;
  onOpenManualDownload: (url: string) => void;
}

export const UpdateBanner: React.FC<UpdateBannerProps> = ({
  t,
  locale,
  update,
  isInstalling,
  progress,
  installResult,
  onInstall,
  onDismissOptional,
  onOpenManualDownload,
}) => {
  const isEn = locale === 'en';
  const pct =
    typeof progress?.percent === 'number'
      ? Math.min(100, Math.max(4, progress.percent))
      : isInstalling
        ? 35
        : 0;

  return (
    <div
      className={`sena-update-banner ${update.mandatory ? 'is-mandatory' : ''}`}
      role={update.mandatory ? 'alertdialog' : 'status'}
      data-testid="update-banner"
    >
      <div className="sena-update-head">
        <div className="sena-update-title-wrap">
          {update.mandatory ? (
            <ShieldAlert size={13} color="#d97706" />
          ) : (
            <ArrowDownCircle size={13} color="var(--role-accent)" />
          )}
          <span>{t.updaterNewVersionTitle(update.version)}</span>
          {update.mandatory && (
            <span className="sena-update-mandatory-pill">
              {t.updaterMandatoryBadge}
            </span>
          )}
        </div>

        {!update.mandatory && !isInstalling && (
          <button
            type="button"
            className="sena-icon-btn"
            style={{ width: 20, height: 20 }}
            onClick={onDismissOptional}
            aria-label={t.updaterLaterBtn}
          >
            <X size={12} />
          </button>
        )}
      </div>

      {update.notes ? (
        <div className="sena-update-notes">{update.notes}</div>
      ) : null}

      {isInstalling && (
        <>
          <div className="sena-update-progress-track">
            <div
              className="sena-update-progress-bar"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="sena-helper-note">
            {formatUpdateProgressLabel(progress, isEn)}
          </span>
        </>
      )}

      {installResult && (
        <div
          className={`sena-conn-status ${
            installResult.ok ? 'is-ok' : 'is-err'
          }`}
        >
          {installResult.message}
        </div>
      )}

      <div className="sena-update-actions">
        {!update.mandatory && !isInstalling && !installResult?.ok && (
          <button
            type="button"
            className="sena-mini-btn"
            onClick={onDismissOptional}
          >
            {t.updaterLaterBtn}
          </button>
        )}

        {installResult?.requiresManualDownload &&
        installResult.fallbackBrowserUrl ? (
          <button
            type="button"
            className="sena-mini-btn is-primary"
            onClick={() =>
              onOpenManualDownload(installResult.fallbackBrowserUrl!)
            }
          >
            <ExternalLink
              size={11}
              style={{ display: 'inline', marginRight: 4 }}
            />
            {t.updaterManualDownloadBtn}
          </button>
        ) : !installResult?.ok ? (
          <button
            type="button"
            disabled={isInstalling}
            className="sena-mini-btn is-primary"
            onClick={onInstall}
          >
            {isInstalling ? t.updaterInstallingBtn : t.updaterInstallBtn}
          </button>
        ) : null}
      </div>
    </div>
  );
};
