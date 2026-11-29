import React, { useEffect, useMemo, useRef, useState } from 'react';
import { isTauriRuntime, petBridge } from '../shared/bridge';
import { CustomArtPack, loadCustomArtPack } from '../shared/customArtStore';
import { resolvePersona } from '../shared/personas';
import { ExpertId, KeyStrikePayload, PetMotionState } from '../shared/types';

export interface SenaCharacterProps {
  motionState: PetMotionState;
  activeExpert: ExpertId;
  keyStrike?: KeyStrikePayload | null;
  copiedPulseSeq?: number;
  bubbleText?: string;
  showHitboxGrid?: boolean;
  onClickPet?: () => void;
  onPatHead?: () => void;
}

const LOGICAL_W = 180;
const LOGICAL_H = 220;
const SPRITE_FW = 360;
const SPRITE_FH = 440;

interface ClipSpec {
  frames: number;
  fps: number;
  loop: boolean;
}

const CLIP_MANIFEST: Record<string, ClipSpec> = {
  idle_loop: { frames: 16, fps: 12, loop: true },
  fidget_single: { frames: 12, fps: 18, loop: false },
  pat_single: { frames: 14, fps: 22, loop: false },

  typing_start: { frames: 6, fps: 28, loop: false },
  typing_loop: { frames: 16, fps: 22, loop: true },
  typing_end: { frames: 6, fps: 26, loop: false },

  peeking_start: { frames: 8, fps: 24, loop: false },
  typing_to_peeking: { frames: 6, fps: 26, loop: false },
  peeking_loop: { frames: 24, fps: 20, loop: true },
  peeking_end: { frames: 7, fps: 24, loop: false },
  peeking_to_dancing: { frames: 6, fps: 24, loop: false },

  typing_to_dancing: { frames: 6, fps: 24, loop: false },
  dancing_start: { frames: 6, fps: 24, loop: false },
  dancing_loop: { frames: 16, fps: 22, loop: true },
  dancing_end: { frames: 6, fps: 24, loop: false },

  typing_to_cooldown: { frames: 5, fps: 24, loop: false },
  dancing_to_cooldown: { frames: 6, fps: 24, loop: false },
  cooldown_loop: { frames: 12, fps: 18, loop: true },
  cooldown_end: { frames: 5, fps: 24, loop: false },

  browsing_start: { frames: 6, fps: 24, loop: false },
  browsing_loop: { frames: 16, fps: 14, loop: true },
  browsing_end: { frames: 6, fps: 28, loop: false },

  sleepy_start: { frames: 6, fps: 20, loop: false },
  sleepy_loop: { frames: 16, fps: 10, loop: true },
  sleepy_end: { frames: 6, fps: 26, loop: false },

  thinking_start: { frames: 6, fps: 24, loop: false },
  thinking_loop: { frames: 16, fps: 20, loop: true },
  thinking_end: { frames: 6, fps: 24, loop: false },

  thinking_to_happy: { frames: 5, fps: 24, loop: false },
  happy_start: { frames: 6, fps: 24, loop: false },
  happy_loop: { frames: 16, fps: 20, loop: true },
  happy_end: { frames: 6, fps: 24, loop: false },
};

const ALL_CLIP_NAMES = Object.keys(CLIP_MANIFEST);

interface QueuedClip {
  clip: string;
  speedMul: number;
}

interface OverlaySparkle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
}

const EXIT_CLIP_OF: Partial<Record<PetMotionState, string>> = {
  typing: 'typing_end',
  peeking: 'peeking_end',
  dancing: 'dancing_end',
  cooldown: 'cooldown_end',
  browsing: 'browsing_end',
  sleepy: 'sleepy_end',
  thinking: 'thinking_end',
  happy: 'happy_end',
};

const ENTRY_CLIP_OF: Partial<Record<PetMotionState, string>> = {
  typing: 'typing_start',
  peeking: 'peeking_start',
  dancing: 'dancing_start',
  browsing: 'browsing_start',
  sleepy: 'sleepy_start',
  thinking: 'thinking_start',
  happy: 'happy_start',
};

const LOOP_CLIP_OF: Record<PetMotionState, string> = {
  idle: 'idle_loop',
  typing: 'typing_loop',
  peeking: 'peeking_loop',
  dancing: 'dancing_loop',
  cooldown: 'cooldown_loop',
  browsing: 'browsing_loop',
  fidget: 'fidget_single',
  sleepy: 'sleepy_loop',
  pat: 'pat_single',
  thinking: 'thinking_loop',
  happy: 'happy_loop',
};

function isStrikeInteractiveClip(clipName: string): boolean {
  return clipName === 'typing_loop' || clipName === 'peeking_loop';
}

function configureStrikeFrames(
  clipName: string,
  hand: 'left' | 'right'
): { start: number; end: number; nextAmbientCursor: number } {
  if (clipName === 'peeking_loop') {
    // 24 帧贴边精修序列：0..4 左爪轻拍框沿，12..16 右爪轻拍微笑，5..11 扫读摆尾，17..23 抖耳眨眼
    return hand === 'left'
      ? { start: 0, end: 4.92, nextAmbientCursor: 0 }
      : { start: 12, end: 16.92, nextAmbientCursor: 7 };
  }
  return hand === 'left'
    ? { start: 0, end: 3.95, nextAmbientCursor: 0 }
    : { start: 8, end: 11.95, nextAmbientCursor: 0 };
}

function buildTransitionQueue(
  fromState: PetMotionState,
  toState: PetMotionState
): QueuedClip[] {
  if (fromState === toState) return [];

  const speedMul =
    toState === 'peeking' ? 1.08 : toState === 'typing' ? 1.35 : 1.0;

  if (fromState === 'typing' && toState === 'peeking') {
    return [
      { clip: 'typing_to_peeking', speedMul: 1.15 },
      { clip: 'peeking_loop', speedMul: 1.0 },
    ];
  }
  if (fromState === 'typing' && toState === 'dancing') {
    return [
      { clip: 'typing_to_dancing', speedMul: 1.0 },
      { clip: 'dancing_loop', speedMul: 1.0 },
    ];
  }
  if (fromState === 'peeking' && toState === 'dancing') {
    return [
      { clip: 'peeking_to_dancing', speedMul: 1.0 },
      { clip: 'dancing_loop', speedMul: 1.0 },
    ];
  }
  if (fromState === 'typing' && toState === 'cooldown') {
    return [
      { clip: 'typing_to_cooldown', speedMul: 1.0 },
      { clip: 'cooldown_loop', speedMul: 1.0 },
    ];
  }
  if (fromState === 'dancing' && toState === 'cooldown') {
    return [
      { clip: 'dancing_to_cooldown', speedMul: 1.0 },
      { clip: 'cooldown_loop', speedMul: 1.0 },
    ];
  }
  if (fromState === 'dancing' && toState === 'typing') {
    return [
      { clip: 'dancing_end', speedMul: 1.2 },
      { clip: 'typing_start', speedMul: 1.2 },
      { clip: 'typing_loop', speedMul: 1.0 },
    ];
  }
  if (fromState === 'thinking' && toState === 'happy') {
    return [
      { clip: 'thinking_to_happy', speedMul: 1.0 },
      { clip: 'happy_loop', speedMul: 1.0 },
    ];
  }

  const queue: QueuedClip[] = [];
  const exitClip = EXIT_CLIP_OF[fromState];
  if (exitClip) {
    queue.push({ clip: exitClip, speedMul });
  }

  if (toState === 'fidget' || toState === 'pat') {
    queue.push({ clip: LOOP_CLIP_OF[toState], speedMul: 1.0 });
    queue.push({ clip: 'idle_loop', speedMul: 1.0 });
    return queue;
  }

  const entryClip = ENTRY_CLIP_OF[toState];
  if (entryClip) {
    queue.push({ clip: entryClip, speedMul });
  }
  queue.push({ clip: LOOP_CLIP_OF[toState], speedMul: 1.0 });
  return queue;
}

export const SenaCharacter: React.FC<SenaCharacterProps> = ({
  motionState,
  activeExpert,
  keyStrike = null,
  copiedPulseSeq = 0,
  bubbleText,
  showHitboxGrid = false,
  onClickPet,
  onPatHead,
}) => {
  const persona = useMemo(() => resolvePersona(activeExpert), [activeExpert]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const spriteCacheRef = useRef<Record<string, HTMLImageElement>>({});
  const customImagesRef = useRef<Record<string, HTMLImageElement>>({});
  const [customPack, setCustomPack] = useState<CustomArtPack | null>(null);
  const [spritesReady, setSpritesReady] = useState(false);

  const logicalStateRef = useRef<PetMotionState>('idle');
  const activeClipRef = useRef<QueuedClip>({ clip: 'idle_loop', speedMul: 1.0 });
  const clipQueueRef = useRef<QueuedClip[]>([]);
  const frameFloatRef = useRef<number>(0);
  const peekAmbientCursorRef = useRef<number>(0);

  const pendingStrikeHandRef = useRef<'left' | 'right' | null>(null);
  const strikeBurstEndFrameRef = useRef<number | null>(null);
  const lastStrikeSeqRef = useRef<number>(0);

  const springBounceRef = useRef<number>(0);
  const sparklesRef = useRef<OverlaySparkle[]>([]);
  const copiedGlowUntilRef = useRef<number>(0);
  const lastCopiedSeqRef = useRef<number>(0);
  const clickThroughRef = useRef<boolean>(false);

  useEffect(() => {
    let count = 0;
    ALL_CLIP_NAMES.forEach((name) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        spriteCacheRef.current[name] = img;
        count += 1;
        if (count >= ALL_CLIP_NAMES.length) {
          setSpritesReady(true);
        }
      };
      img.src = `/sprites/${name}.png`;
    });
  }, []);

  useEffect(() => {
    const prev = logicalStateRef.current;
    if (prev === motionState) return;
    logicalStateRef.current = motionState;

    const steps = buildTransitionQueue(prev, motionState);
    if (steps.length > 0) {
      const [first, ...rest] = steps;
      activeClipRef.current = first;
      clipQueueRef.current = rest;
      frameFloatRef.current = 0;
      peekAmbientCursorRef.current = 0;
      strikeBurstEndFrameRef.current = null;
      springBounceRef.current = Math.max(springBounceRef.current, 0.014);
    }
  }, [motionState]);

  useEffect(() => {
    if (!keyStrike || keyStrike.seq === lastStrikeSeqRef.current) return;
    lastStrikeSeqRef.current = keyStrike.seq;
    springBounceRef.current = 0.014;

    const isPeek =
      logicalStateRef.current === 'peeking' ||
      activeClipRef.current.clip.startsWith('peeking');

    const spawnKeySpark = (hand: 'left' | 'right') => {
      sparklesRef.current.push({
        x: isPeek
          ? hand === 'left'
            ? 66
            : 122
          : hand === 'left'
            ? 78
            : 110,
        y: isPeek ? 177 : 168,
        vx: (hand === 'left' ? -1 : 1) * (7 + Math.random() * 9),
        vy: -(14 + Math.random() * 11),
        size: 1.6 + Math.random() * 1.1,
        life: 0,
        maxLife: 0.42,
        color: '#FDE047',
      });
    };

    const curClip = activeClipRef.current.clip;
    if (isStrikeInteractiveClip(curClip)) {
      const cfg = configureStrikeFrames(curClip, keyStrike.hand);
      frameFloatRef.current = cfg.start;
      strikeBurstEndFrameRef.current = cfg.end;
      peekAmbientCursorRef.current = cfg.nextAmbientCursor;
      spawnKeySpark(keyStrike.hand);
    } else {
      pendingStrikeHandRef.current = keyStrike.hand;
      spawnKeySpark(keyStrike.hand);
    }
  }, [keyStrike]);

  useEffect(() => {
    if (!copiedPulseSeq || copiedPulseSeq === lastCopiedSeqRef.current) return;
    lastCopiedSeqRef.current = copiedPulseSeq;
    copiedGlowUntilRef.current = performance.now() + 2600;
    springBounceRef.current = 0.016;
    const isPeek = logicalStateRef.current === 'peeking';
    for (let i = 0; i < 5; i++) {
      sparklesRef.current.push({
        x: 74 + Math.random() * 40,
        y: (isPeek ? 66 : 32) + Math.random() * 24,
        vx: (Math.random() - 0.5) * 18,
        vy: -(14 + Math.random() * 14),
        size: 2.0 + Math.random() * 1.3,
        life: 0,
        maxLife: 0.9 + Math.random() * 0.4,
        color: '#FACC15',
      });
    }
  }, [copiedPulseSeq]);

  useEffect(() => {
    const reloadCustom = async () => {
      const pack = await loadCustomArtPack();
      if (!pack) {
        customImagesRef.current = {};
        setCustomPack(null);
        return;
      }
      const map: Record<string, HTMLImageElement> = {};
      await Promise.all(
        Object.entries(pack.dataUrls).map(
          ([k, url]) =>
            new Promise<void>((resolve) => {
              const im = new Image();
              im.onload = () => {
                map[k] = im;
                resolve();
              };
              im.onerror = () => resolve();
              im.src = url;
            })
        )
      );
      customImagesRef.current = map;
      setCustomPack(pack);
    };

    void reloadCustom();
    return petBridge.subscribe((msg) => {
      if (msg.type === 'CUSTOM_ART_UPDATED') void reloadCustom();
    });
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 2, 3);
    canvas.width = LOGICAL_W * dpr;
    canvas.height = LOGICAL_H * dpr;

    let rafId = 0;
    let lastTs = performance.now();
    let danceSparkTimer = 0;

    const renderLoop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const curQueued = activeClipRef.current;
      const spec = CLIP_MANIFEST[curQueued.clip] || CLIP_MANIFEST.idle_loop;

      if (isStrikeInteractiveClip(curQueued.clip)) {
        if (strikeBurstEndFrameRef.current !== null) {
          frameFloatRef.current += dt * 28.0;
          if (frameFloatRef.current >= strikeBurstEndFrameRef.current) {
            strikeBurstEndFrameRef.current = null;
          }
        } else if (curQueued.clip === 'peeking_loop') {
          // 停手阅读间隙：在 14 帧贴边呼吸细节帧（5..11 目光随字扫读+三节狐尾摆动，17..23 右耳微颤+自然眨眼）之间连贯流转
          peekAmbientCursorRef.current =
            (peekAmbientCursorRef.current + dt * 11.2) % 14.0;
          const c = peekAmbientCursorRef.current;
          frameFloatRef.current = c < 7.0 ? 5.0 + c : 17.0 + (c - 7.0);
        } else {
          // 桌面 typing_loop 停手间隙在待命呼吸帧 (4..7) 柔和停留
          const hoverOffset = ((frameFloatRef.current - 4) + dt * 9.5) % 4.0;
          frameFloatRef.current = 4.0 + Math.max(0, hoverOffset);
        }
      } else {
        const effFps = spec.fps * curQueued.speedMul;
        frameFloatRef.current += dt * effFps;
        if (frameFloatRef.current >= spec.frames) {
          if (spec.loop && clipQueueRef.current.length === 0) {
            frameFloatRef.current %= spec.frames;
          } else if (clipQueueRef.current.length > 0) {
            const nextClip = clipQueueRef.current.shift()!;
            activeClipRef.current = nextClip;
            frameFloatRef.current =
              nextClip.clip === 'peeking_loop' ? 5.0 : 0.0;
            peekAmbientCursorRef.current = 0;
            if (
              isStrikeInteractiveClip(nextClip.clip) &&
              pendingStrikeHandRef.current
            ) {
              const h = pendingStrikeHandRef.current;
              pendingStrikeHandRef.current = null;
              const cfg = configureStrikeFrames(nextClip.clip, h);
              frameFloatRef.current = cfg.start;
              strikeBurstEndFrameRef.current = cfg.end;
              peekAmbientCursorRef.current = cfg.nextAmbientCursor;
            }
          } else {
            activeClipRef.current = { clip: 'idle_loop', speedMul: 1.0 };
            logicalStateRef.current = 'idle';
            frameFloatRef.current = 0;
          }
        }
      }

      if (springBounceRef.current > 0.0005) {
        springBounceRef.current *= Math.pow(0.04, dt);
      } else {
        springBounceRef.current = 0;
      }

      danceSparkTimer += dt;
      const curName = activeClipRef.current.clip;
      if (curName === 'dancing_loop' && danceSparkTimer >= 0.28) {
        danceSparkTimer = 0;
        sparklesRef.current.push({
          x: 42 + Math.random() * 104,
          y: 78 + Math.random() * 48,
          vx: (Math.random() - 0.5) * 16,
          vy: -(16 + Math.random() * 14),
          size: 1.8 + Math.random() * 1.4,
          life: 0,
          maxLife: 0.95,
          color: Math.random() > 0.5 ? '#FDE047' : '#38BDF8',
        });
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      const hasCopyGlow = now < copiedGlowUntilRef.current;
      const isPeekingNow = curName.startsWith('peeking');
      const anchorY = isPeekingNow ? 178 : 188;

      if (
        curName.startsWith('thinking') ||
        curName.startsWith('dancing') ||
        hasCopyGlow
      ) {
        const grad = ctx.createRadialGradient(94, 132, 8, 94, 132, 66);
        const tint = hasCopyGlow
          ? 'rgba(250, 204, 21, 0.22)'
          : curName.startsWith('thinking')
            ? persona.accentSoftBg
            : 'rgba(56, 189, 248, 0.16)';
        grad.addColorStop(0, tint);
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(94, 132, 66, 0, Math.PI * 2);
        ctx.fill();
      }

      const b = springBounceRef.current;
      ctx.save();
      if (b > 0) {
        const sx = 1.0 + b;
        const sy = 1.0 - b * 0.85;
        ctx.translate(94, anchorY);
        ctx.scale(sx, sy);
        ctx.translate(-94, -anchorY);
      }

      const activeSpec =
        CLIP_MANIFEST[activeClipRef.current.clip] || CLIP_MANIFEST.idle_loop;
      const frameIdx =
        Math.floor(frameFloatRef.current) % Math.max(1, activeSpec.frames);

      if (customPack) {
        if (customPack.mode === 'sprite_strip' && customImagesRef.current.all) {
          const sheet = customImagesRef.current.all;
          const f = frameIdx % Math.max(1, customPack.frameCount);
          ctx.drawImage(
            sheet,
            f * SPRITE_FW,
            0,
            SPRITE_FW,
            SPRITE_FH,
            0,
            0,
            LOGICAL_W,
            LOGICAL_H
          );
        } else {
          const fallback =
            customImagesRef.current[logicalStateRef.current] ||
            customImagesRef.current.idle;
          if (fallback) {
            ctx.drawImage(
              fallback,
              0,
              0,
              SPRITE_FW,
              SPRITE_FH,
              0,
              0,
              LOGICAL_W,
              LOGICAL_H
            );
          }
        }
      } else {
        const sheet =
          spriteCacheRef.current[activeClipRef.current.clip] ||
          spriteCacheRef.current.idle_loop;
        if (sheet) {
          ctx.drawImage(
            sheet,
            frameIdx * SPRITE_FW,
            0,
            SPRITE_FW,
            SPRITE_FH,
            0,
            0,
            LOGICAL_W,
            LOGICAL_H
          );
        }
      }
      ctx.restore();

      if (hasCopyGlow) {
        const remain = (copiedGlowUntilRef.current - now) / 2600;
        const pulseR = 11 + (1 - remain) * 14;
        const starCy = isPeekingNow ? 64 : 19;
        ctx.save();
        ctx.strokeStyle = `rgba(250, 204, 21, ${(remain * 0.85).toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(94, starCy, pulseR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      const alive: OverlaySparkle[] = [];
      for (const sp of sparklesRef.current) {
        sp.life += dt;
        if (sp.life >= sp.maxLife) continue;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        const alpha = Math.sin((sp.life / sp.maxLife) * Math.PI) * 0.88;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        alive.push(sp);
      }
      sparklesRef.current = alive;

      ctx.restore();
      rafId = requestAnimationFrame(renderLoop);
    };

    rafId = requestAnimationFrame(renderLoop);
    return () => cancelAnimationFrame(rafId);
  }, [customPack, persona.accentSoftBg, spritesReady]);

  // 扒边伴写模式下：Y > 177 的区域（即搭过外部输入框上边框的小指尖与下方透明区）100% 鼠标穿透，不阻挡点击输入框
  const isOpaqueHit = (x: number, y: number): boolean => {
    if (logicalStateRef.current === 'peeking') {
      const inPeekBody = x >= 44 && x <= 144 && y >= 62 && y <= 177;
      const inPeekTail = x >= 18 && x <= 74 && y >= 96 && y <= 177;
      return inPeekBody || inPeekTail;
    }
    const inBody = x >= 42 && x <= 146 && y >= 22 && y <= 202;
    const inTail = x >= 20 && x <= 78 && y >= 90 && y <= 186;
    return inBody || inTail;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (isTauriRuntime()) {
      const shouldIgnore = !isOpaqueHit(x, y);
      if (shouldIgnore !== clickThroughRef.current) {
        clickThroughRef.current = shouldIgnore;
        import('@tauri-apps/api/core')
          .then(({ invoke }) =>
            invoke('set_pet_click_through', { ignore: shouldIgnore })
          )
          .catch(() => {});
      }
    }
  };

  const isPeekingLayout = motionState === 'peeking';

  return (
    <div
      className="sena-pet-stage"
      onMouseMove={handleMouseMove}
      onMouseLeave={() => {
        if (isTauriRuntime() && clickThroughRef.current) {
          clickThroughRef.current = false;
          import('@tauri-apps/api/core')
            .then(({ invoke }) =>
              invoke('set_pet_click_through', { ignore: false })
            )
            .catch(() => {});
        }
      }}
      style={{
        position: 'relative',
        width: LOGICAL_W,
        height: LOGICAL_H,
        userSelect: 'none',
        cursor: 'pointer',
      }}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const relY = e.clientY - rect.top;
        const patTop = isPeekingLayout ? 64 : 24;
        const patBot = isPeekingLayout ? 116 : 78;
        if (relY >= patTop && relY <= patBot && onPatHead) {
          onPatHead();
        } else if (onClickPet) {
          onClickPet();
        }
      }}
    >
      {bubbleText && (
        <div
          style={{
            position: 'absolute',
            top: isPeekingLayout ? 38 : 2,
            left: '50%',
            transform: 'translateX(-50%)',
            whiteSpace: 'nowrap',
            background: 'rgba(255, 253, 249, 0.96)',
            border: `1.2px solid ${persona.accentBorder}`,
            borderRadius: 999,
            padding: '3px 10px',
            fontSize: 11,
            fontWeight: 600,
            color: '#252B3B',
            boxShadow: '0 6px 16px rgba(15, 23, 42, 0.14)',
            zIndex: 10,
            pointerEvents: 'none',
            animation: 'senaBubbleFadeIn 200ms ease-out',
          }}
        >
          {bubbleText}
        </div>
      )}

      <canvas
        ref={canvasRef}
        style={{
          width: LOGICAL_W,
          height: LOGICAL_H,
          display: 'block',
        }}
      />

      {showHitboxGrid && (
        <div
          style={{
            position: 'absolute',
            left: 42,
            top: isPeekingLayout ? 62 : 22,
            width: 104,
            height: isPeekingLayout ? 115 : 180,
            border: '1.5px dashed rgba(56, 189, 248, 0.85)',
            borderRadius: 18,
            background: 'rgba(56, 189, 248, 0.08)',
            pointerEvents: 'none',
          }}
        />
      )}
    </div>
  );
};
