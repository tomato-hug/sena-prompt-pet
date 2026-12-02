import { useEffect, useRef, useSyncExternalStore } from 'react';
import { BrowserActivity, SAMPLE_MS } from './browserActivity';
import { browserCompanionEnabled, subscribeBrowserPreference } from './preferences';
import type { ActivitySample } from './contracts';

export function useWorkbenchActivity(perched: () => boolean, sample: (value: ActivitySample, wheel: boolean) => void,
  cancel: () => void, copied: () => void) {
  const enabled = useSyncExternalStore(subscribeBrowserPreference, browserCompanionEnabled);
  const callbacks = useRef({ perched, sample, cancel, copied });
  callbacks.current = { perched, sample, cancel, copied };
  const source = useRef<BrowserActivity>();
  if (!source.current) source.current = new BrowserActivity(performance.now());

  useEffect(() => {
    const batch = source.current!;
    let wheel = false;
    let composing = false;
    const reset = () => {
      batch.reset(performance.now());
      wheel = composing = false;
      callbacks.current.cancel();
    };
    if (!enabled) { reset(); return; }
    const safeFocus = () => !document.hidden && document.hasFocus() &&
      !(document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'password');
    const liveInput = (event: Event) => safeFocus() &&
      !(event.target instanceof Element && event.target.closest('[data-companion-preview]'));
    const key = (e: KeyboardEvent) => { if (!composing && liveInput(e)) batch.key(e); };
    const start = (e: Event) => { if (liveInput(e)) { batch.startComposition(); composing = true; } };
    const end = (e: Event) => { if (composing && liveInput(e)) batch.committedComposition(); composing = false; };
    const pointer = (e: Event) => { if (liveInput(e)) batch.pointer(); };
    const scroll = (e: Event) => { if (liveInput(e)) { batch.pointer(); wheel = true; } };
    const copy = (e: Event) => { if (liveInput(e)) { batch.pointer(); callbacks.current.copied(); } };
    const focus = () => { if (!safeFocus()) reset(); else batch.reset(performance.now()); };
    const sensitiveFocus = () => { if (!safeFocus()) reset(); };
    window.addEventListener('keydown', key, true);
    window.addEventListener('compositionstart', start, true);
    window.addEventListener('compositionend', end, true);
    window.addEventListener('pointermove', pointer, { passive: true });
    window.addEventListener('pointerdown', pointer, { passive: true });
    window.addEventListener('wheel', scroll, { passive: true });
    window.addEventListener('copy', copy);
    window.addEventListener('blur', reset);
    window.addEventListener('focus', focus);
    document.addEventListener('focusin', sensitiveFocus);
    document.addEventListener('visibilitychange', focus);
    batch.reset(performance.now());
    const timer = window.setInterval(() => {
      if (safeFocus()) callbacks.current.sample(batch.flush(performance.now(), callbacks.current.perched()), wheel);
      wheel = false;
    }, SAMPLE_MS);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('compositionstart', start, true);
      window.removeEventListener('compositionend', end, true);
      window.removeEventListener('pointermove', pointer);
      window.removeEventListener('pointerdown', pointer);
      window.removeEventListener('wheel', scroll);
      window.removeEventListener('copy', copy);
      window.removeEventListener('blur', reset);
      window.removeEventListener('focus', focus);
      document.removeEventListener('focusin', sensitiveFocus);
      document.removeEventListener('visibilitychange', focus);
      batch.reset(performance.now());
    };
  }, [enabled]);
}
