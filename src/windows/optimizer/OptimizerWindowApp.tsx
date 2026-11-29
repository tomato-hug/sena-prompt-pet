import React, { useEffect, useState } from 'react';
import { PromptOptimizerPanel } from '../../components/PromptOptimizerPanel';
import { isTauriRuntime, petBridge } from '../../shared/bridge';

export const OptimizerWindowApp: React.FC = () => {
  const [pointerSide, setPointerSide] = useState<'right' | 'left'>('right');
  const [pinned, setPinned] = useState(false);
  const [focusSignal, setFocusSignal] = useState(0);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlistenPlacement: (() => void) | null = null;
    let unlistenOpened: (() => void) | null = null;

    import('@tauri-apps/api/event')
      .then(async ({ listen }) => {
        unlistenPlacement = await listen<{ pointerSide: string }>(
          'sena://popup-placement',
          (ev) => {
            setPointerSide(
              ev.payload.pointerSide === 'left' ? 'left' : 'right'
            );
          }
        );
        unlistenOpened = await listen<{ pointerSide: string }>(
          'sena://optimizer-opened',
          (ev) => {
            setPointerSide(
              ev.payload.pointerSide === 'left' ? 'left' : 'right'
            );
            setFocusSignal((n) => n + 1);
          }
        );
      })
      .catch(() => {});

    return () => {
      if (unlistenPlacement) unlistenPlacement();
      if (unlistenOpened) unlistenOpened();
    };
  }, []);

  const handleClose = async () => {
    if (isTauriRuntime()) {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      await getCurrentWindow().hide();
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

  return (
    <div style={{ padding: '6px 12px' }}>
      <PromptOptimizerPanel
        pointerSide={pointerSide}
        pinned={pinned}
        focusSignal={focusSignal}
        onTogglePin={() => void handleTogglePin()}
        onClose={() => void handleClose()}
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
