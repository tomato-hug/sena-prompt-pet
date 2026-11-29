import React, { useEffect, useRef, useState } from 'react';
import { PromptOptimizerPanel } from '../../components/PromptOptimizerPanel';
import { isTauriRuntime, petBridge } from '../../shared/bridge';
import { PointerSide } from '../../shared/types';

type ResizeDir =
  | 'North'
  | 'South'
  | 'East'
  | 'West'
  | 'NorthEast'
  | 'NorthWest'
  | 'SouthEast'
  | 'SouthWest';

function parsePointerSide(raw?: string): PointerSide {
  if (raw === 'left') return 'left';
  if (raw === 'none') return 'none';
  return 'right';
}

export const OptimizerWindowApp: React.FC = () => {
  const [pointerSide, setPointerSide] = useState<PointerSide>('right');
  const [pinned, setPinned] = useState(false);
  const [focusSignal, setFocusSignal] = useState(0);
  const saveBoundsTimerRef = useRef<number | null>(null);

  const schedulePersistGeometry = (delayMs = 220) => {
    if (!isTauriRuntime()) return;
    if (saveBoundsTimerRef.current) {
      window.clearTimeout(saveBoundsTimerRef.current);
    }
    saveBoundsTimerRef.current = window.setTimeout(() => {
      import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke('record_optimizer_user_geometry'))
        .catch(() => {});
      saveBoundsTimerRef.current = null;
    }, delayMs);
  };

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlistenPlacement: (() => void) | null = null;
    let unlistenOpened: (() => void) | null = null;

    import('@tauri-apps/api/event')
      .then(async ({ listen }) => {
        unlistenPlacement = await listen<{ pointerSide: string }>(
          'sena://popup-placement',
          (ev) => {
            setPointerSide(parsePointerSide(ev.payload.pointerSide));
          }
        );
        unlistenOpened = await listen<{ pointerSide: string }>(
          'sena://optimizer-opened',
          (ev) => {
            setPointerSide(parsePointerSide(ev.payload.pointerSide));
            setFocusSignal((n) => n + 1);
          }
        );
      })
      .catch(() => {});

    const onWindowResize = () => {
      setPointerSide('none');
      schedulePersistGeometry(260);
    };
    window.addEventListener('resize', onWindowResize);

    return () => {
      window.removeEventListener('resize', onWindowResize);
      if (saveBoundsTimerRef.current) {
        window.clearTimeout(saveBoundsTimerRef.current);
      }
      if (unlistenPlacement) unlistenPlacement();
      if (unlistenOpened) unlistenOpened();
    };
  }, []);

  const handleClose = async () => {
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
      schedulePersistGeometry(120);
    } catch {
      // ignore drag cancel
    }
  };

  const handleStartResize =
    (dir: ResizeDir) => async (e: React.MouseEvent) => {
      if (e.button !== 0 || !isTauriRuntime()) return;
      e.preventDefault();
      e.stopPropagation();
      setPointerSide('none');
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        await getCurrentWindow().startResizeDragging(dir);
        schedulePersistGeometry(150);
      } catch {
        // ignore resize cancel
      }
    };

  return (
    <div className="sena-optimizer-viewport">
      {/* 八方向边缘与四角自由缩放热区（解决无边框透明窗缩放手势） */}
      <div
        className="sena-resize-zone is-n"
        onMouseDown={handleStartResize('North')}
      />
      <div
        className="sena-resize-zone is-s"
        onMouseDown={handleStartResize('South')}
      />
      <div
        className="sena-resize-zone is-w"
        onMouseDown={handleStartResize('West')}
      />
      <div
        className="sena-resize-zone is-e"
        onMouseDown={handleStartResize('East')}
      />
      <div
        className="sena-resize-zone is-nw"
        onMouseDown={handleStartResize('NorthWest')}
      />
      <div
        className="sena-resize-zone is-ne"
        onMouseDown={handleStartResize('NorthEast')}
      />
      <div
        className="sena-resize-zone is-sw"
        onMouseDown={handleStartResize('SouthWest')}
      />
      <div
        className="sena-resize-zone is-se"
        onMouseDown={handleStartResize('SouthEast')}
      />

      <PromptOptimizerPanel
        pointerSide={pointerSide}
        pinned={pinned}
        focusSignal={focusSignal}
        onHeaderDragStart={(e) => void handleStartHeaderDrag(e)}
        onResizeCornerMouseDown={handleStartResize('SouthEast')}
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
