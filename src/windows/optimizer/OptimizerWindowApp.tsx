import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { PromptOptimizerPanel } from '../../components/PromptOptimizerPanel';
import { isTauriRuntime, petBridge } from '../../shared/bridge';
import { PointerSide } from '../../shared/types';

import { trackMacResizeGrip, type ResizeDir } from './resizeGrip';

function parsePointerSide(raw?: string): PointerSide {
  if (raw === 'left') return 'left';
  if (raw === 'none') return 'none';
  return 'right';
}

export const OptimizerWindowApp: React.FC = () => {
  const [pointerSide, setPointerSide] = useState<PointerSide>('right');
  const [pinned, setPinned] = useState(false);
  const [focusSignal, setFocusSignal] = useState(0);
  const [manualHeight, setManualHeight] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!isTauriRuntime() || !panel?.parentElement || manualHeight) return;
    const viewport = getComputedStyle(panel.parentElement);
    const inset = parseFloat(viewport.paddingTop) + parseFloat(viewport.paddingBottom);
    let lastHeight = 0;
    const fit = () => {
      const panelHeight = panel.getBoundingClientRect().height;
      if (!panelHeight) return;
      const height = Math.ceil(panelHeight + inset);
      if (height === lastHeight) return;
      lastHeight = height;
      void invoke('fit_optimizer_height', { height }).catch(() => {});
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [focusSignal, manualHeight]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const subscriptions = [
      listen<{ pointerSide: string }>('sena://popup-placement', ({ payload }) => {
        setPointerSide(parsePointerSide(payload.pointerSide));
      }),
      listen<{ pointerSide: string }>('sena://optimizer-opened', ({ payload }) => {
        setPointerSide(parsePointerSide(payload.pointerSide));
        setManualHeight(false);
        setFocusSignal((n) => n + 1);
      }),
      listen<boolean>('sena://optimizer-manual-height', ({ payload }) => {
        setManualHeight(payload);
        if (payload) setPointerSide('none');
      }),
    ].map((subscription) => subscription.catch(() => () => {}));

    return () => {
      subscriptions.forEach((subscription) => void subscription.then((unlisten) => unlisten()));
    };
  }, []);

  const handleClose = async () => {
    petBridge.emit({ type: 'OPTIMIZER_CLOSED' });
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('dismiss_optimizer_and_restore_focus').catch(async () => {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        await getCurrentWindow().hide();
      });
    }
  };

  const handleTogglePin = async () => {
    const next = !pinned;
    setPinned(next);
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('set_pinned_state', { pinned: next });
    }
  };

  const handleStartHeaderDrag = async (e: React.MouseEvent) => {
    if (e.button !== 0 || !isTauriRuntime()) return;
    setPointerSide('none');
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      await getCurrentWindow().startDragging();
    } catch {
      // ignore drag cancel
    }
  };

  const handleStartResize =
    (dir: ResizeDir) => async (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || !isTauriRuntime()) return;
      e.preventDefault();
      e.stopPropagation();
      if (navigator.platform.startsWith('Mac')) {
        trackMacResizeGrip(e.currentTarget, e.nativeEvent, dir);
        return;
      }
      setPointerSide('none');
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        await getCurrentWindow().startResizeDragging(dir);
      } catch {
        // ignore resize cancel
      }
    };

  return (
    <div className={`sena-optimizer-viewport ${manualHeight ? 'is-manually-sized' : ''} ${isTauriRuntime() ? '' : 'is-preview'}`}>
      <div
        className="sena-resize-zone is-n"
        onPointerDown={handleStartResize('North')}
      />
      <div
        className="sena-resize-zone is-s"
        onPointerDown={handleStartResize('South')}
      />
      <div
        className="sena-resize-zone is-w"
        onPointerDown={handleStartResize('West')}
      />
      <div
        className="sena-resize-zone is-e"
        onPointerDown={handleStartResize('East')}
      />
      <div
        className="sena-resize-zone is-nw"
        onPointerDown={handleStartResize('NorthWest')}
      />
      <div
        className="sena-resize-zone is-ne"
        onPointerDown={handleStartResize('NorthEast')}
      />
      <div
        className="sena-resize-zone is-sw"
        onPointerDown={handleStartResize('SouthWest')}
      />
      <div
        className="sena-resize-zone is-se"
        onPointerDown={handleStartResize('SouthEast')}
      />

      <PromptOptimizerPanel
        panelRef={panelRef}
        pointerSide={pointerSide}
        pinned={pinned}
        focusSignal={focusSignal}
        onHeaderDragStart={(e) => void handleStartHeaderDrag(e)}
        onResizeCornerPointerDown={handleStartResize('SouthEast')}
        onTogglePin={() => void handleTogglePin()}
        onClose={() => void handleClose()}
        onAutoCollapseAfterCopy={() => void handleClose()}
        onThinkingStart={(expertId) =>
          petBridge.emit({
            type: 'OPTIMIZER_THINKING_START',
            activeExpert: expertId,
          })
        }
        onOptimizeDone={(expertId) =>
          petBridge.emit({
            type: 'OPTIMIZER_DONE',
            activeExpert: expertId,
          })
        }
        onPromptCopied={() =>
          petBridge.emit({
            type: 'OPTIMIZER_COPIED',
          })
        }
      />
    </div>
  );
};
