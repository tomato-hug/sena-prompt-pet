import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

export type ResizeDir = 'North' | 'South' | 'East' | 'West' |
  'NorthEast' | 'NorthWest' | 'SouthEast' | 'SouthWest';

interface DragOrigin {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}

export function optimizerDragFrame(dir: ResizeDir, start: DragOrigin, dx: number, dy: number) {
  const west = dir.includes('West');
  const north = dir.includes('North');
  const dw = west ? -dx : dir.includes('East') ? dx : 0;
  const dh = north ? -dy : dy;
  const width = Math.max(340, Math.round(start.width + dw));
  const height = north || dir.includes('South') ? Math.max(280, Math.round(start.height + dh)) : null;
  return {
    x: start.x + (west ? Math.round((start.width - width) * start.scale) : 0),
    y: start.y + (north && height !== null ? Math.round((start.height - height) * start.scale) : 0),
    width,
    height,
  };
}

// Tao does not implement startResizeDragging on macOS. Capture the pointer so
// the inset handle continues to receive events outside the original frame.
export function trackMacResizeGrip(target: HTMLElement, press: PointerEvent, dir: ResizeDir) {
  const origin = getCurrentWindow().outerPosition().catch(() => null);
  const start = { width: window.innerWidth, height: window.innerHeight, scale: window.devicePixelRatio };
  let dx = 0;
  let dy = 0;
  let dragged = false;
  let applying = false;
  let pending: { dx: number; dy: number; finished: boolean } | undefined;

  async function submit(finished: boolean) {
    pending = { dx, dy, finished };
    if (applying) return;
    applying = true;
    try {
      const position = await origin;
      if (!position) return;
      const frame = { ...start, x: position.x, y: position.y };
      while (pending) {
        const next = pending;
        pending = undefined;
        const bounds = optimizerDragFrame(dir, frame, next.dx, next.dy);
        await invoke('resize_optimizer_from_grip', { ...bounds, finished: next.finished });
      }
    } finally {
      applying = false;
    }
  }

  function track(event: PointerEvent) {
    if (event.pointerId !== press.pointerId) return;
    const finished = event.type !== 'pointermove';
    if (event.type === 'pointermove' || event.type === 'pointerup') {
      dx = event.screenX - press.screenX;
      dy = event.screenY - press.screenY;
      dragged ||= dx !== 0 || dy !== 0;
    }
    if (finished) {
      target.removeEventListener('pointermove', track);
      target.removeEventListener('pointerup', track);
      target.removeEventListener('lostpointercapture', track);
      target.removeEventListener('pointercancel', track);
    }
    if (dragged) void submit(finished).catch(() => {});
  }

  target.setPointerCapture(press.pointerId);
  target.addEventListener('pointermove', track);
  target.addEventListener('pointerup', track);
  target.addEventListener('lostpointercapture', track);
  target.addEventListener('pointercancel', track);
}

