import React from 'react';
import { ChevronDown, Info } from 'lucide-react';

export interface CollapsibleHintTriggerProps {
  hintId: string;
  open: boolean;
  onToggle: () => void;
  /** 胶囊文字标签；省略时渲染为紧凑圆标 `ⓘ` */
  label?: string;
  ariaLabel: string;
  testId?: string;
}

export const CollapsibleHintTrigger: React.FC<CollapsibleHintTriggerProps> = ({
  hintId,
  open,
  onToggle,
  label,
  ariaLabel,
  testId,
}) => {
  const controlsId = `sena-hint-panel-${hintId}`;
  if (!label) {
    return (
      <button
        type="button"
        className={`sena-hint-icon-trigger ${open ? 'is-open' : ''}`}
        aria-expanded={open}
        aria-controls={controlsId}
        aria-label={ariaLabel}
        title={ariaLabel}
        data-testid={testId ?? `hint-trigger-${hintId}`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onToggle();
        }}
      >
        <Info size={11} />
      </button>
    );
  }

  return (
    <button
      type="button"
      className={`sena-hint-pill-trigger ${open ? 'is-open' : ''}`}
      aria-expanded={open}
      aria-controls={controlsId}
      aria-label={ariaLabel}
      title={ariaLabel}
      data-testid={testId ?? `hint-trigger-${hintId}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
    >
      <Info size={10.5} />
      <span>{label}</span>
      <ChevronDown
        size={10}
        className={`sena-more-chevron ${open ? 'is-open' : ''}`}
      />
    </button>
  );
};

export interface CollapsibleHintBodyProps {
  hintId: string;
  open: boolean;
  children: React.ReactNode;
  testId?: string;
}

export const CollapsibleHintBody: React.FC<CollapsibleHintBodyProps> = ({
  hintId,
  open,
  children,
  testId,
}) => {
  if (!open) return null;
  return (
    <div
      id={`sena-hint-panel-${hintId}`}
      role="region"
      className="sena-collapsible-hint-drawer"
      data-testid={testId ?? `hint-body-${hintId}`}
    >
      {children}
    </div>
  );
};
