import { useCallback, useEffect, useRef, useState } from 'react';
import { isTauriRuntime } from '../shared/bridge';
import { defaultConfig } from './config';
import { CompanionEngine } from './engine';
import { NativeBatchClock, type NativeEnvelope } from './nativeDelivery';
import { watchCompanionConfig } from './watchConfig';
import type { ActivitySample, CompanionDecision, Locale, GestureCue, WallPose } from './contracts';

type View = Pick<CompanionDecision, 'state' | 'emotion' | 'expression' | 'pose' | 'ambient'>;
type CancelReason = 'focus' | 'drag' | 'disabled';
const initialView: View = { state: 'offWall', emotion: 'calm', expression: null, pose: null, ambient: null };

function sameGesture(a: GestureCue | null, b: GestureCue | null) {
  return a === b || Boolean(a && b && a.serial === b.serial && a.gesture === b.gesture && a.durationMs === b.durationMs);
}

function samePose(a: WallPose | null, b: WallPose | null) {
  return a === b || Boolean(a && b && a.clip === b.clip && a.fallback === b.fallback &&
    a.speed === b.speed && sameGesture(a, b));
}

export function useCompanion(locale: Locale, blocked: () => boolean, onInterrupt?: (reason: CancelReason) => void) {
  const engine = useRef<CompanionEngine>();
  if (!engine.current) engine.current = new CompanionEngine(defaultConfig);
  const inputs = useRef({ locale, blocked, onInterrupt });
  inputs.current = { locale, blocked, onInterrupt };
  const [view, setView] = useState<View>(initialView);
  const [bubble, setBubble] = useState<string>();
  const [cancelSerial, setCancelSerial] = useState(0);
  const expiry = useRef<number>();
  const deadline = useRef<number | null>(null);
  const currentView = useRef(initialView);
  const wire = useRef(new NativeBatchClock());

  const apply = useCallback(function applyDecision(decision: CompanionDecision) {
    const { state, emotion, expression, pose, ambient, speech, clearSpeech, nextChangeAtMs } = decision;
    const prev = currentView.current;
    if (state !== prev.state || emotion !== prev.emotion || expression !== prev.expression ||
        !samePose(pose, prev.pose) || !sameGesture(ambient, prev.ambient)) {
      currentView.current = { state, emotion, expression, pose, ambient };
      setView(currentView.current);
    }
    if (clearSpeech || speech) setBubble(speech?.text);
    if (nextChangeAtMs !== deadline.current) {
      window.clearTimeout(expiry.current);
      deadline.current = nextChangeAtMs;
      if (nextChangeAtMs !== null) {
        // A stalled or hidden input source must not leave an expression or an old line onscreen.
        expiry.current = window.setTimeout(() => {
          deadline.current = null;
          applyDecision(engine.current!.viewAt(Math.max(nextChangeAtMs, performance.now())));
        }, Math.max(0, Math.ceil(nextChangeAtMs - performance.now())));
      }
    }
  }, []);
  const interrupt = useCallback(() => {
    wire.current.interrupt(Date.now());
    apply(engine.current!.interrupt());
    setCancelSerial(n => n + 1);
  }, [apply]);
  const sample = useCallback((batch: ActivitySample, now = performance.now()) => {
    if (inputs.current.blocked()) return;
    apply(engine.current!.step(batch, now, new Date().getHours(), inputs.current.locale));
  }, [apply]);

  useEffect(() => {
    apply(engine.current!.cancelPresentation());
  }, [apply, locale]);

  useEffect(() => {
    const stop = watchCompanionConfig(next => apply(engine.current!.replaceConfig(next)));
    return () => {
      stop();
      window.clearTimeout(expiry.current);
      deadline.current = null;
    };
  }, [apply]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let alive = true;
    const detach: Array<() => void> = [];
    const keep = (stop: () => void) => { if (alive) detach.push(stop); else stop(); };
    void import('@tauri-apps/api/event').then(({ listen }) => Promise.all([
      listen<NativeEnvelope>('sena://companion-sample', e => {
        if (!alive) return;
        const { reset, at } = wire.current.receive(e.payload, Date.now(), performance.now());
        if (reset) {
          apply(engine.current!.interrupt());
          if (!inputs.current.blocked()) inputs.current.onInterrupt?.('focus');
        }
        if (at !== null) sample(e.payload.sample, at);
      }).then(keep),
      listen<CancelReason>('sena://companion-interrupt', e => {
        if (!alive) return;
        wire.current.interrupt(Date.now());
        if (inputs.current.blocked()) apply(engine.current!.interrupt());
        else interrupt();
        inputs.current.onInterrupt?.(e.payload);
      }).then(keep),
    ])).catch(() => {});
    return () => { alive = false; detach.forEach(stop => stop()); };
  }, [sample, interrupt, apply]);
  return { ...view, bubble, sample, interrupt, cancelSerial };
}
