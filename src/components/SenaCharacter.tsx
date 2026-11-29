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
  dancing: 'dancing_end',
  cooldown: 'cooldown_end',
  browsing: 'browsing_end',
  sleepy: 'sleepy_end',
  thinking: 'thinking_end',
  happy: 'happy_end',
};

const ENTRY_CLIP_OF: Partial<Record<PetMotionState, string>> = {
  typing: 'typing_start',
  dancing: 'dancing_start',
  browsing: 'browsing_start',
  sleepy: 'sleepy_start',
  thinking: 'thinking_start',
  happy: 'happy_start',
};

const LOOP_CLIP_OF: Record<PetMotionState, string> = {
  idle: 'idle_loop',
  typing: 'typing_loop',
  dancing: 'dancing_loop',
  cooldown: 'cooldown_loop',
  browsing: 'browsing_loop',
  fidget: 'fidget_single',
  sleepy: 'sleepy_loop',
  pat: 'pat_single',
  thinking: 'thinking_loop',
  happy: 'happy_loop',
};

/**
 * 计算从 fromState -> toState 的合法三段式过渡切片队列（严格经由专属桥接或 Idle 中枢归位，零切屏幕！）
 */
function buildTransitionQueue(
  fromState: PetMotionState,
  toState: PetMotionState
): QueuedClip[] {
  if (fromState === toState) return [];

  // P1 按键抢占时加速收手与起手（1.35x 速度，约 130ms 内灵敏响应落键！）
  const speedMul = toState === 'typing' ? 1.35 : 1.0;

  // 1. 专属直接桥接路径（无需绕回 Idle）
  if (fromState === 'typing' && toState === 'dancing') {
    return [
      { clip: 'typing_to_dancing', speedMul: 1.0 },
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

  // 2. 标准中枢路径：from.C_End -> (Idle Hub) -> to.A_Start -> to.B_Loop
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

  // 三段式动画队列控制器（Track 0：身体姿态）
  const logicalStateRef = useRef<PetMotionState>('idle');
  const activeClipRef = useRef<QueuedClip>({ clip: 'idle_loop', speedMul: 1.0 });
  const clipQueueRef = useRef<QueuedClip[]>([]);
  const frameFloatRef = useRef<number>(0);

  // BongoCat 逐键左右爪击打窗口（在 typing_loop 中精确播放 0..3 左击或 8..11 右击）
  const pendingStrikeHandRef = useRef<'left' | 'right' | null>(null);
  const strikeBurstEndFrameRef = useRef<number | null>(null);
  const lastStrikeSeqRef = useRef<number>(0);

  // 物理微弹性缩放阻尼（Track 1：消除姿态衔接机械感 + 击键弹性反馈）
  const springBounceRef = useRef<number>(0);
  const sparklesRef = useRef<OverlaySparkle[]>([]);
  const copiedGlowUntilRef = useRef<number>(0);
  const lastCopiedSeqRef = useRef<number>(0);
  const clickThroughRef = useRef<boolean>(false);

  // 预加载全部 27 组三段式高清序列图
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

  // 响应外部状态转移 -> 压入 Start/Loop/End 过渡队列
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
      strikeBurstEndFrameRef.current = null;
      springBounceRef.current = Math.max(springBounceRef.current, 0.014);
    }
  }, [motionState]);

  // 响应 45ms 实时逐键敲击脉冲（BongoCat 左右交替落键 + 微弹性回弹！）
  useEffect(() => {
    if (!keyStrike || keyStrike.seq === lastStrikeSeqRef.current) return;
    lastStrikeSeqRef.current = keyStrike.seq;
    springBounceRef.current = 0.018;

    const spawnKeySpark = (hand: 'left' | 'right') => {
      sparklesRef.current.push({
        x: hand === 'left' ? 78 : 110,
        y: 168,
        vx: (hand === 'left' ? -1 : 1) * (8 + Math.random() * 10),
        vy: -(18 + Math.random() * 14),
        size: 1.8 + Math.random() * 1.2,
        life: 0,
        maxLife: 0.45,
        color: '#FDE047',
      });
    };

    if (activeClipRef.current.clip === 'typing_loop') {
      // 立即跳至左击帧 (0..3) 或右击帧 (8..11) 并以 28FPS 清脆打出！
      const startFrame = keyStrike.hand === 'left' ? 0 : 8;
      frameFloatRef.current = startFrame;
      strikeBurstEndFrameRef.current = startFrame + 3.95;
      spawnKeySpark(keyStrike.hand);
    } else {
      // 若正在播放 typing_start 起手帧 (仅 ~140ms)，记录待击手，起手一结束立即落键！
      pendingStrikeHandRef.current = keyStrike.hand;
      spawnKeySpark(keyStrike.hand);
    }
  }, [keyStrike]);

  // 响应 Track 1 剪贴板复制灵感星微光脉冲（完全不打断 Track 0 动作状态！）
  useEffect(() => {
    if (!copiedPulseSeq || copiedPulseSeq === lastCopiedSeqRef.current) return;
    lastCopiedSeqRef.current = copiedPulseSeq;
    copiedGlowUntilRef.current = performance.now() + 2600;
    springBounceRef.current = 0.016;
    for (let i = 0; i < 5; i++) {
      sparklesRef.current.push({
        x: 74 + Math.random() * 40,
        y: 32 + Math.random() * 24,
        vx: (Math.random() - 0.5) * 18,
        vy: -(14 + Math.random() * 14),
        size: 2.0 + Math.random() * 1.3,
        life: 0,
        maxLife: 0.9 + Math.random() * 0.4,
        color: '#FACC15',
      });
    }
  }, [copiedPulseSeq]);

  // 兼容可选自定义立绘包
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

  // 60FPS 主渲染循环（推进三段式队列 + 逐键落键控制 + Track 1 星尘特效）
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

      // 计算当前帧推进速率
      if (curQueued.clip === 'typing_loop') {
        if (strikeBurstEndFrameRef.current !== null) {
          // 正在执行一次清脆击键冲程 (28 FPS)
          frameFloatRef.current += dt * 28.0;
          if (frameFloatRef.current >= strikeBurstEndFrameRef.current) {
            strikeBurstEndFrameRef.current = null;
          }
        } else {
          // 两次按键间隙（750ms 防抖期内）：保持在键盘待命帧 (4..7) 柔和呼吸 (10 FPS)，绝不空敲乱跳！
          const hoverOffset = ((frameFloatRef.current - 4) + dt * 10.0) % 4.0;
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
            frameFloatRef.current = 0;
            // 若刚完成 typing_start 进入 typing_loop 且已有待触发按键，立即打出第一掌！
            if (nextClip.clip === 'typing_loop' && pendingStrikeHandRef.current) {
              const h = pendingStrikeHandRef.current;
              pendingStrikeHandRef.current = null;
              const startF = h === 'left' ? 0 : 8;
              frameFloatRef.current = startF;
              strikeBurstEndFrameRef.current = startF + 3.95;
            }
          } else {
            // 单次动作结束自动回落 idle_loop
            activeClipRef.current = { clip: 'idle_loop', speedMul: 1.0 };
            logicalStateRef.current = 'idle';
            frameFloatRef.current = 0;
          }
        }
      }

      // 衰减微弹性缩放阻尼
      if (springBounceRef.current > 0.0005) {
        springBounceRef.current *= Math.pow(0.04, dt);
      } else {
        springBounceRef.current = 0;
      }

      // 热舞与 AI 思考时的轻快氛围星尘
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

      // Track 1 背景柔光（AI 思考角色色晕 / 复制灵感金晕 / 心流热舞暖光）
      const hasCopyGlow = now < copiedGlowUntilRef.current;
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

      // 应用坐垫锚点 (94, 188) 处的物理微弹性 Squash & Stretch（100% 不透明无残影！）
      const b = springBounceRef.current;
      ctx.save();
      if (b > 0) {
        const sx = 1.0 + b;
        const sy = 1.0 - b * 0.85;
        ctx.translate(94, 188);
        ctx.scale(sx, sy);
        ctx.translate(-94, -188);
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

      // Track 1：外部复制脉冲时的头顶金环扩散（不干扰 Track 0 身体动作）
      if (hasCopyGlow) {
        const remain = (copiedGlowUntilRef.current - now) / 2600;
        const pulseR = 11 + (1 - remain) * 14;
        ctx.save();
        ctx.strokeStyle = `rgba(250, 204, 21, ${(remain * 0.85).toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(94, 19, pulseR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 前景微星火粒子渲染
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

  const isOpaqueHit = (x: number, y: number): boolean => {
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
        if (relY >= 24 && relY <= 78 && onPatHead) {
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
            top: 2,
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
            top: 22,
            width: 104,
            height: 180,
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
