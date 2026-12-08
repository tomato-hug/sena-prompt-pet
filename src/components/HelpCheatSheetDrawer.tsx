import React, { useEffect, useMemo, useState } from 'react';
import { RotateCcw, Sparkles } from 'lucide-react';
import {
  buildHelpManualTabs,
  type HelpManualTabId,
} from '../shared/helpCatalog';
import type { UiDictionary } from '../shared/i18n';
import type { AppLocale } from '../shared/types';

export interface HelpCheatSheetDrawerProps {
  t: UiDictionary;
  locale: AppLocale;
  isMac: boolean;
  panelShortcut: string;
  magicShortcut: string;
  appVersion: string;
  initialTab?: HelpManualTabId;
  onTabViewed?: (tabId: HelpManualTabId) => void;
  onReplayOnboarding: () => void;
}

export const HelpCheatSheetDrawer: React.FC<HelpCheatSheetDrawerProps> = ({
  t,
  locale,
  isMac,
  panelShortcut,
  magicShortcut,
  appVersion,
  initialTab = 'core',
  onTabViewed,
  onReplayOnboarding,
}) => {
  const [activeTab, setActiveTab] = useState<HelpManualTabId>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const tabs = useMemo(
    () =>
      buildHelpManualTabs({
        locale,
        isMac,
        panelShortcut,
        magicShortcut,
        appVersion,
      }),
    [locale, isMac, panelShortcut, magicShortcut, appVersion]
  );

  const currentTab = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];

  useEffect(() => {
    onTabViewed?.(currentTab.id);
  }, [currentTab.id, onTabViewed]);

  return (
    <div
      className="sena-help-manual"
      data-testid="help-cheatsheet-drawer"
      role="region"
      aria-label={t.helpManualTitle}
    >
      <nav className="sena-help-tabs" role="tablist" aria-label={t.helpManualTitle}>
        {tabs.map((tab) => {
          const isSelected = tab.id === currentTab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={`sena-help-tab-pill ${isSelected ? 'is-active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      <div className="sena-help-scroll">
        {currentTab.items.map((item) => (
          <article key={item.id} className="sena-help-item-card">
            <div className="sena-help-item-head">
              <span className="sena-help-item-title">{item.title}</span>
              {item.kbd && <kbd className="sena-help-kbd">{item.kbd}</kbd>}
            </div>
            <p className="sena-help-item-desc">{item.desc}</p>
          </article>
        ))}
      </div>

      <footer className="sena-help-footer">
        <span className="sena-help-footer-hint">
          <Sparkles size={11} color="var(--role-accent)" />
          <span>{t.helpManualSub}</span>
        </span>
        <button
          type="button"
          className="sena-mini-btn"
          onClick={onReplayOnboarding}
        >
          <RotateCcw size={11} />
          <span>{t.helpManualReplayWizardBtn}</span>
        </button>
      </footer>
    </div>
  );
};
