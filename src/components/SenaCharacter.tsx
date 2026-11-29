import React, { useEffect, useMemo, useRef, useState } from 'react';
import { isTauriRuntime, petBridge } from '../shared/bridge';
import { CustomArtPack, loadCustomArtPack } from '../shared/customArtStore';
import { resolvePersona } from '../shared/personas';
import { ExpertId, PetMotionState } from '../shared/types';

export interface SenaCharacterProps {
  motionState: PetMotionState;
  activeExpert: ExpertId;
  bubbleText?: string;
  showHitboxGrid?: boolean;
  onClickPet?: () => void;
  onPatHead?: () => void;
}

const LOGICAL_W = 180;
const LOGICAL_H = 220;
const SPRITE_FW = 360;
const SPRITE_FH = 440;
const TOTAL_FRAMES = 16;
const CROSSFADE_MS = 420;

const ALL_SPRITE_STATES: PetMotionState[] = [
  'idle',
  'browsing',
  'typing',
  'copied',
  'thinking',
  'happy',
  'sleepy',
];

const STATE_FPS: Record<PetMotionState, number> = {
  sleepy: 6.0,
  idle: 7.5,
  browsing: 7.5,
  typing: 9.0,
  thinking: 8.5,
  copied: 9.5,
  happy: 9.5,
};

interface SoftMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
}

function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * Math.min(1, Math.max(0, t))) - 1) / 2;
}

export const SenaCharacter: React.FC<SenaCharacterProps> = ({
  motionState,
  activeExpert,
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

  // 平滑交叉淡入淡出状态引用（彻底消除动作切换闪烁与跳变感）
  const activeStateRef = useRef<PetMotionState>(motionState);
  const prevStateRef = useRef<PetMotionState | null>(null);
  const transitionStartRef = useRef<number>(0);

  const curFrameFloatRef = useRef<number>(0);
  const prevFrameFloatRef = useRef<number>(0);
  const motesRef = useRef<SoftMote[]>([]);
  const pointerPosRef = useRef<{ x: number; y: number; inside: boolean }>({
    x: 90,
    y: 110,
    inside: false,
  });
  const clickThroughRef = useRef<boolean>(false);

  useEffect(() => {
    if (motionState !== activeStateRef.current) {
      prevStateRef.current = activeStateRef.current;
      prevFrameFloatRef.current = curFrameFloatRef.current;
      activeStateRef.current = motionState;
      curFrameFloatRef.current = 0;
      transitionStartRef.current = performance.now();
    }
  }, [motionState]);

  // 预加载全套 7 态统一星月软垫序列图
  useEffect(() => {
    let loaded = 0;
    ALL_SPRITE_STATES.forEach((key) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        spriteCacheRef.current[key] = img;
        loaded += 1;
        if (loaded >= ALL_SPRITE_STATES.length) {
          setSpritesReady(true);
        }
      };
      img.src = `/sprites/${key}.png`;
    });
  }, []);

  // 支持可选自定义立绘包兼容读取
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
      if (msg.type === 'CUSTOM_ART_UPDATED') {
        void reloadCustom();
      }
    });
  }, []);

  // 60FPS 丝滑 Canvas 合成与 420ms Alpha 交叉淡入淡出循环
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
    let moteTimer = 0;

    const drawSingleSpriteState = (
      st: PetMotionState,
      frameIdx: number,
      alpha: number
    ) => {
      if (alpha <= 0.005) return;
      ctx.save();
      ctx.globalAlpha = alpha;

      if (customPack) {
        if (customPack.mode === 'sprite_strip' && customImagesRef.current.all) {
          const sheet = customImagesRef.current.all;
          const total = Math.max(1, customPack.frameCount);
          const f = frameIdx % total;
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
          ctx.restore();
          return;
        }
        const fallbackImg =
          customImagesRef.current[st] || customImagesRef.current.idle;
        if (fallbackImg) {
          ctx.drawImage(
            fallbackImg,
            0,
            0,
            SPRITE_FW,
            SPRITE_FH,
            0,
            0,
            LOGICAL_W,
            LOGICAL_H
          );
          ctx.restore();
          return;
        }
      }

      const sheet =
        spriteCacheRef.current[st] || spriteCacheRef.current.idle;
      if (sheet) {
        ctx.drawImage(
          sheet,
          (frameIdx % TOTAL_FRAMES) * SPRITE_FW,
          0,
          SPRITE_FW,
          SPRITE_FH,
          0,
          0,
          LOGICAL_W,
          LOGICAL_H
        );
      }
      ctx.restore();
    };

    const renderLoop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const curState = activeStateRef.current;
      const prevState = prevStateRef.current;

      curFrameFloatRef.current =
        (curFrameFloatRef.current + dt * STATE_FPS[curState]) % TOTAL_FRAMES;
      if (prevState) {
        prevFrameFloatRef.current =
          (prevFrameFloatRef.current + dt * STATE_FPS[prevState]) % TOTAL_FRAMES;
      }

      let blend = 1.0;
      if (prevState && transitionStartRef.current > 0) {
        const rawT = (now - transitionStartRef.current) / CROSSFADE_MS;
        if (rawT >= 1.0) {
          prevStateRef.current = null;
          blend = 1.0;
        } else {
          blend = easeInOutSine(rawT);
        }
      }

      // 仅在思考、复制捕获与开心状态下生成极低频、柔和漂浮的微光尘（安静不刺眼）
      moteTimer += dt;
      const shouldSpawnMote =
        (curState === 'thinking' || curState === 'copied' || curState === 'happy') &&
        moteTimer >= 0.75;
      if (shouldSpawnMote) {
        moteTimer = 0;
        const color =
          curState === 'thinking'
            ? '#7DD3FC'
            : curState === 'copied'
              ? '#FDE047'
              : '#FDA4AF';
        motesRef.current.push({
          x: 62 + Math.random() * 64,
          y: 126 + Math.random() * 24,
          vx: (Math.random() - 0.5) * 6,
          vy: -(9 + Math.random() * 8),
          size: 1.6 + Math.random() * 1.4,
          life: 0,
          maxLife: 1.6 + Math.random() * 0.6,
          color,
        });
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      // 1. 柔和背景氛围微光（思考与复制捕获时泛起温暖柔光）
      if (curState === 'thinking' || curState === 'copied' || curState === 'happy') {
        const glowPulse = 0.75 + Math.sin(now * 0.0028) * 0.25;
        const grad = ctx.createRadialGradient(94, 134, 8, 94, 134, 62);
        const tint =
          curState === 'thinking'
            ? persona.accentSoftBg
            : curState === 'copied'
              ? 'rgba(251, 191, 36, 0.16)'
              : 'rgba(251, 113, 133, 0.15)';
        grad.addColorStop(0, tint);
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.save();
        ctx.globalAlpha = glowPulse;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(94, 134, 62, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 2. 绘制前后状态 420ms 丝滑交叉淡入淡出角色本体
      if (prevState && blend < 1.0) {
        drawSingleSpriteState(
          prevState,
          Math.floor(prevFrameFloatRef.current),
          1.0 - blend
        );
      }
      drawSingleSpriteState(
        curState,
        Math.floor(curFrameFloatRef.current),
        blend
      );

      // 3. 前景轻柔微光星尘
      const alive: SoftMote[] = [];
      for (const m of motesRef.current) {
        m.life += dt;
        if (m.life >= m.maxLife) continue;
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        const prog = m.life / m.maxLife;
        const alpha = Math.sin(prog * Math.PI) * 0.72;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = m.color;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        alive.push(m);
      }
      motesRef.current = alive;

      ctx.restore();
      rafId = requestAnimationFrame(renderLoop);
    };

    rafId = requestAnimationFrame(renderLoop);
    return () => cancelAnimationFrame(rafId);
  }, [customPack, persona.accentSoftBg, spritesReady]);

  // 鼠标透明区域穿透检测（椭圆软垫+角色命中区）
  const isOpaqueHit = (x: number, y: number): boolean => {
    const inBody = x >= 44 && x <= 144 && y >= 24 && y <= 202;
    const inTail = x >= 22 && x <= 78 && y >= 92 && y <= 186;
    return inBody || inTail;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pointerPosRef.current = { x, y, inside: true };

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
        pointerPosRef.current.inside = false;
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
            animation: 'senaBubbleFadeIn 220ms ease-out',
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
            left: 44,
            top: 24,
            width: 100,
            height: 178,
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
