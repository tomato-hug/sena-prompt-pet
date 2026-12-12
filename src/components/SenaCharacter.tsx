import React, { useEffect, useMemo, useRef, useState } from 'react';
import { petBridge } from '../shared/bridge';
import { CustomArtPack, loadCustomArtPack } from '../shared/customArtStore';
import {
  computeOpaqueCrossfadeWeights,
  LOOP_CLIP_OF,
  MICRO_CROSSFADE_DURATION_MS,
  planPreemptiveTransition,
  QueuedClipStep,
  selectTargetFrameStepMs,
  shouldHoldClipFrameWhileLoading,
} from '../shared/motionStateMachine';
import { resolveAvailableRestClip } from '../shared/circadianRestPoses';
import { resolvePersona } from '../shared/personas';
import {
  approachPerchExitGrip,
  computeDragBodyTiltDeg,
  handoffPerchClipPhaseMatched,
  isPerchLoop,
  PERCH_LOOP_FRAMES,
} from '../shared/perchMotion';
import {
  evaluatePetClickDispatch,
  resolvePetSpatialMode,
  shouldSuppressPostDragClick,
} from '../shared/petInteraction';
import {
  extractUgcSkinSlug,
  isUgcPetSkinId,
  PetSkinId,
  resolveSpriteUrl,
} from '../shared/petSkin';
import {
  loadUgcSkinRuntimeAssets,
  type LoadedUgcSkinRuntime,
} from '../shared/skinPackStore';
import {
  ExpertId,
  KeyStrikePayload,
  PetMotionState,
  PetParticleBurst,
  PetTouchZone,
} from '../shared/types';

import type { Emotion, GestureCue, WallPose } from '../companion/contracts';
import {
  AMBIENT_AND_FLOW_CLIPS,
  AtlasCache,
  atlasPixelWidth,
  CLIP_MANIFEST,
  CORE_RESIDENT_CLIPS,
  DecodedAtlasSurface,
  disposeDecodedAtlas,
  gestureAmount,
  loadDecodedAtlas,
  TRANSITION_AND_INTERACTION_CLIPS,
} from '../companion/animation';
import {
  drawDeliveryCheckmarkBadge,
  drawExpertPropOverlay,
  drawStarCursorLayer,
  drawThemedArcaneMagicCircle,
  resolveClipHeadAnchor,
  shouldShowExpertOverlay,
  StarCursorController,
} from './expertOverlay';
import {
  DEFAULT_FOX_SISTERS_CONFIG,
  drawFoxSistersLayer,
  FOX_SISTERS_ATLAS_URL,
  FoxSistersConfig,
  FoxSistersController,
} from './foxSistersEasterEgg';
import {
  SenaDormantController,
  SenaDormantPhase,
} from '../shared/senaDormantMode';
import { triggerInteractionSfx } from '../shared/userPreferences';
import { createCharacterPainter } from './senaExpression';

export interface SenaStagePointerEvent {
  x: number;
  y: number;
  altKey: boolean;
  rightButton?: boolean;
}

export interface StarPromptBubbleModel {
  copy: string;
  goLabel: string;
  neverLabel: string;
  laterTip: string;
}

export interface WhatsNewPetBubbleModel {
  copy: string;
  openLabel: string;
  dismissTip: string;
}

export interface SenaCharacterProps {
  cancelSerial?: number;
  wallPose?: WallPose | null;
  ambient?: GestureCue | null;
  reactionCue?: GestureCue | null;
  expression?: Emotion | null;
  interactive?: boolean;
  skin?: PetSkinId;
  motionState: PetMotionState;
  activeExpert: ExpertId;
  expertShowcase?: boolean;
  keyStrike?: KeyStrikePayload | null;
  copiedPulseSeq?: number;
  impulseSeq?: number;
  impulseStrength?: number;
  facingDir?: 1 | -1;
  dragVx?: number;
  railSliding?: boolean;
  landImpulseSeq?: number;
  gazeOffset?: { x: number; y: number } | null;
  particleBurst?: PetParticleBurst | null;
  magicCasting?: boolean;
  isOptimizing?: boolean;
  dormantRequested?: boolean;
  dormantCompletionTwinkleSeq?: number;
  onDormantPhaseChange?: (phase: SenaDormantPhase) => void;
  foxSistersConfig?: FoxSistersConfig;
  liveTypingKpm?: number;
  farewell?: boolean;
  magicBubbleInteractive?: boolean;
  onMagicBubbleClick?: () => void;
  starPromptBubble?: StarPromptBubbleModel | null;
  onStarPromptAction?: (
    action: 'open_star' | 'dismiss_forever' | 'dismiss_later'
  ) => void;
  whatsNewBubble?: WhatsNewPetBubbleModel | null;
  onWhatsNewAction?: (
    action: 'open_whats_new' | 'dismiss_whats_new'
  ) => void;
  onStarBubbleHeightChange?: (heightPx: number) => void;
  onStarBubbleHoverChange?: (hovered: boolean) => void;
  bubbleText?: string;
  showHitboxGrid?: boolean;
  onStageActivate?: (point: SenaStagePointerEvent) => void;
  onClickPet?: () => void;
  onPatHead?: () => void;
  onTouchZone?: (zone: PetTouchZone) => void;
}

const LOGICAL_W = 180;
const LOGICAL_H = 220;
const SPRITE_FW = 360;

export { CLIP_MANIFEST };

interface OverlaySparkle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity?: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
  star?: boolean;
  heart?: boolean;
  ribbon?: boolean;
  rot?: number;
  vRot?: number;
}

function isAnyPerchLoop(clip: string): boolean {
  return isPerchLoop(clip) || clip === 'peeking_magic_loop';
}

function isStrikeInteractiveClip(clipName: string): boolean {
  return clipName === 'typing_loop';
}

function configureStrikeFrames(
  hand: 'left' | 'right' | 'both'
): { start: number; end: number } {
  return hand === 'left' ? { start: 0, end: 3.95 } : { start: 8, end: 11.95 };
}

function configurePerchedStrikeSlice(
  hand: 'left' | 'right' | 'both',
  seq: number
): { start: number; end: number; sparkX: number } {
  if (hand === 'both' || seq % 9 === 0) {
    return { start: 17, end: 22.85, sparkX: 94 };
  }
  if (hand === 'left') {
    return { start: 1, end: 7.85, sparkX: 80.5 };
  }
  return { start: 9, end: 15.85, sparkX: 107.5 };
}

function drawFourPointSparkle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string
) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.6);
  ctx.quadraticCurveTo(x + r * 0.3, y - r * 0.3, x + r * 1.6, y);
  ctx.quadraticCurveTo(x + r * 0.3, y + r * 0.3, x, y + r * 1.6);
  ctx.quadraticCurveTo(x - r * 0.3, y + r * 0.3, x - r * 1.6, y);
  ctx.quadraticCurveTo(x - r * 0.3, y - r * 0.3, x, y - r * 1.6);
  ctx.closePath();
  ctx.fill();
}

function drawMiniHeart(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string
) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y + r * 0.45);
  ctx.bezierCurveTo(x, y - r * 0.45, x - r * 1.15, y - r * 0.45, x - r * 1.15, y + r * 0.3);
  ctx.bezierCurveTo(x - r * 1.15, y + r * 1.05, x, y + r * 1.55, x, y + r * 1.85);
  ctx.bezierCurveTo(x, y + r * 1.55, x + r * 1.15, y + r * 1.05, x + r * 1.15, y + r * 0.3);
  ctx.bezierCurveTo(x + r * 1.15, y - r * 0.45, x, y - r * 0.45, x, y + r * 0.45);
  ctx.closePath();
  ctx.fill();
}

const GAZE_ATTENTIVE_CLIPS = new Set<string>([
  'idle_loop',
  'peeking_loop',
  'peeking_listen_loop',
  'peeking_rest_loop',
  'waiting_perk_loop',
  'browsing_loop',
  'cooldown_loop',
]);

export const SenaCharacter: React.FC<SenaCharacterProps> = ({
  motionState,
  cancelSerial = 0,
  wallPose = null,
  ambient = null,
  reactionCue = null,
  expression = null,
  interactive = true,
  skin = 'classic',
  activeExpert,
  expertShowcase = false,
  keyStrike = null,
  copiedPulseSeq = 0,
  impulseSeq = 0,
  impulseStrength = 0.018,
  facingDir = 1,
  dragVx = 0,
  railSliding = false,
  landImpulseSeq = 0,
  gazeOffset = null,
  particleBurst = null,
  magicCasting = false,
  isOptimizing = false,
  dormantRequested = false,
  dormantCompletionTwinkleSeq = 0,
  onDormantPhaseChange,
  foxSistersConfig = DEFAULT_FOX_SISTERS_CONFIG,
  liveTypingKpm = 0,
  farewell = false,
  magicBubbleInteractive = false,
  onMagicBubbleClick,
  starPromptBubble = null,
  onStarPromptAction,
  whatsNewBubble = null,
  onWhatsNewAction,
  onStarBubbleHeightChange,
  onStarBubbleHoverChange,
  bubbleText,
  showHitboxGrid = false,
  onStageActivate,
  onClickPet,
  onPatHead,
  onTouchZone,
}) => {
  const starCardRef = useRef<HTMLDivElement | null>(null);
  const dormantControllerRef = useRef<SenaDormantController>(
    new SenaDormantController()
  );
  const foxSistersRef = useRef<FoxSistersController>(
    new FoxSistersController(foxSistersConfig)
  );
  const dormantRequestedRef = useRef<boolean>(dormantRequested);
  dormantRequestedRef.current = dormantRequested;
  const isOptimizingRef = useRef<boolean>(isOptimizing);
  isOptimizingRef.current = isOptimizing;
  const liveKpmRef = useRef<number>(liveTypingKpm);
  liveKpmRef.current = liveTypingKpm;
  const onDormantPhaseChangeRef = useRef(onDormantPhaseChange);
  onDormantPhaseChangeRef.current = onDormantPhaseChange;
  const lastReportedDormantPhaseRef = useRef<SenaDormantPhase>('normal');
  const prevDormantRequestedRef = useRef<boolean>(dormantRequested);
  const lastDormantTwinkleSeqRef = useRef<number>(0);

  useEffect(() => {
    foxSistersRef.current.updateConfig(foxSistersConfig);
  }, [foxSistersConfig]);

  useEffect(() => {
    if (prevDormantRequestedRef.current === dormantRequested) return;
    prevDormantRequestedRef.current = dormantRequested;
    const nowPerf = performance.now();
    const curPhase = dormantControllerRef.current.currentPhase;
    const isPeek =
      logicalStateRef.current === 'peeking' ||
      activeClipRef.current.clip.startsWith('peeking');
    const starTargetY = isPeek ? 56 : 21;
    if (dormantRequested) {
      if (curPhase === 'normal' || curPhase === 'emerging') {
        dormantControllerRef.current.toggle(nowPerf);
      }
      foxSistersRef.current.forceRetreatAll(nowPerf, false);
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const sx = 94 + Math.cos(ang) * 28;
        const sy = (isPeek ? 118 : 96) + Math.sin(ang) * 24;
        sparklesRef.current.push({
          x: sx,
          y: sy,
          vx: (94 - sx) * 2.4,
          vy: (starTargetY - sy) * 2.4,
          size: 1.9 + (i % 2) * 0.7,
          life: 0,
          maxLife: 0.42,
          color: i % 2 === 0 ? '#FDE047' : '#7DD3FC',
          star: true,
        });
      }
    } else {
      if (curPhase === 'dormant' || curPhase === 'retracting') {
        dormantControllerRef.current.toggle(nowPerf);
      }
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const spd = 24 + (i % 3) * 10;
        sparklesRef.current.push({
          x: 94,
          y: starTargetY + 4,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd + 10,
          size: 2.0 + (i % 2) * 0.6,
          life: 0,
          maxLife: 0.52,
          color: i % 2 === 0 ? '#FDE047' : '#6EE0FC',
          star: true,
        });
      }
    }
  }, [dormantRequested]);

  useEffect(() => {
    if (
      !dormantCompletionTwinkleSeq ||
      dormantCompletionTwinkleSeq === lastDormantTwinkleSeqRef.current
    ) {
      return;
    }
    lastDormantTwinkleSeqRef.current = dormantCompletionTwinkleSeq;
    dormantControllerRef.current.triggerCompletionTwinkle(performance.now());
  }, [dormantCompletionTwinkleSeq]);

  useEffect(() => {
    if ((!starPromptBubble && !whatsNewBubble) || dormantRequested) {
      onStarBubbleHoverChange?.(false);
      onStarBubbleHeightChange?.(0);
      return;
    }
    const measure = () => {
      const el = starCardRef.current;
      if (!el) return;
      const stageEl = el.closest('.sena-pet-stage') as HTMLElement | null;
      const rect = el.getBoundingClientRect();
      const stageTop = stageEl?.getBoundingClientRect().top ?? rect.top - 2;
      const layoutHeight = Math.max(rect.height, el.offsetHeight);
      const bottomInStage = Math.ceil(
        Math.max(2, rect.top - stageTop) + layoutHeight + 8
      );
      onStarBubbleHeightChange?.(Math.min(160, Math.max(82, bottomInStage)));
    };
    measure();
    const raf = requestAnimationFrame(measure);
    const settleTimer = window.setTimeout(measure, 220);
    const ro =
      typeof ResizeObserver !== 'undefined' && starCardRef.current
        ? new ResizeObserver(measure)
        : null;
    if (ro && starCardRef.current) {
      ro.observe(starCardRef.current);
    }
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(settleTimer);
      ro?.disconnect();
    };
  }, [starPromptBubble, whatsNewBubble, dormantRequested, onStarBubbleHeightChange, onStarBubbleHoverChange]);
  const persona = useMemo(() => resolvePersona(activeExpert), [activeExpert]);
  const activeExpertRef = useRef<ExpertId>(activeExpert);
  activeExpertRef.current = activeExpert;
  const expertShowcaseRef = useRef<boolean>(expertShowcase);
  expertShowcaseRef.current = expertShowcase;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [customPack, setCustomPack] = useState<CustomArtPack | null>(null);
  const [ugcRuntime, setUgcRuntime] = useState<LoadedUgcSkinRuntime | null>(null);
  const atlas = useMemo(
    () =>
      new AtlasCache<DecodedAtlasSurface>(48, loadDecodedAtlas, {
        maxConcurrent: 4,
        dispose: disposeDecodedAtlas,
      }),
    [customPack]
  );
  const faceAtlas = useMemo(
    () =>
      new AtlasCache<DecodedAtlasSurface>(4, loadDecodedAtlas, {
        maxConcurrent: 2,
        dispose: disposeDecodedAtlas,
      }),
    []
  );

  useEffect(() => {
    const slug = extractUgcSkinSlug(skin);
    if (!slug) {
      setUgcRuntime(null);
      return;
    }
    let cancelled = false;
    let activeRevoke: (() => void) | null = null;
    const loadPack = async () => {
      const loaded = await loadUgcSkinRuntimeAssets(slug).catch(() => null);
      if (cancelled) {
        loaded?.dispose();
        return;
      }
      if (activeRevoke) activeRevoke();
      activeRevoke = loaded ? loaded.dispose : null;
      setUgcRuntime(loaded);
    };
    void loadPack();
    const stop = petBridge.subscribe((msg) => {
      if (msg.type === 'SKIN_PACKS_UPDATED') {
        void loadPack();
      }
    });
    return () => {
      cancelled = true;
      stop();
      if (activeRevoke) {
        activeRevoke();
        activeRevoke = null;
      }
    };
  }, [skin]);

  // Pin 16 core resident strips + staggered prewarm of remaining 42 transition & ambient strips
  useEffect(() => {
    atlas.clear();
    faceAtlas.pin(['/sprites/companion_faces.webp', FOX_SISTERS_ATLAS_URL]);
    if (customPack) return () => atlas.clear();
    if (isUgcPetSkinId(skin) && !ugcRuntime) return () => atlas.clear();

    const resolveClipUrl = (clip: string) =>
      ugcRuntime
        ? (ugcRuntime.blobUrls[clip] ?? ugcRuntime.blobUrls.idle_loop)
        : resolveSpriteUrl(skin, clip);

    atlas.pin(CORE_RESIDENT_CLIPS.map(resolveClipUrl).filter(Boolean));
    const warmTransitionsTimer = window.setTimeout(() => {
      atlas.prewarm(
        TRANSITION_AND_INTERACTION_CLIPS.map(resolveClipUrl).filter(Boolean)
      );
    }, 80);
    const warmAmbientTimer = window.setTimeout(() => {
      atlas.prewarm(
        AMBIENT_AND_FLOW_CLIPS.map(resolveClipUrl).filter(Boolean)
      );
    }, 420);
    return () => {
      window.clearTimeout(warmTransitionsTimer);
      window.clearTimeout(warmAmbientTimer);
    };
  }, [skin, ugcRuntime, atlas, faceAtlas, customPack]);

  useEffect(
    () => () => {
      atlas.clear();
      faceAtlas.clear();
    },
    [atlas, faceAtlas]
  );

  const face = useRef(expression);
  face.current = expression;
  const facingDirRef = useRef<1 | -1>(facingDir);
  facingDirRef.current = facingDir;
  const magicCastingRef = useRef(magicCasting);
  magicCastingRef.current = magicCasting;
  const farewellRef = useRef(farewell);
  farewellRef.current = farewell;
  const command = useRef(wallPose);
  const accent = useRef<GestureCue | null>(null);
  const gestureStart = useRef(0);
  const reactionRef = useRef<GestureCue | null>(null);
  const reactionStartRef = useRef(0);
  const startOnPreviewPaint = useRef(false);
  const lastCueReplay = useRef(cancelSerial);

  useEffect(() => {
    const next = wallPose ?? ambient;
    if (
      next?.serial !== accent.current?.serial ||
      next?.gesture !== accent.current?.gesture ||
      (!interactive && cancelSerial !== lastCueReplay.current)
    ) {
      gestureStart.current = performance.now();
      startOnPreviewPaint.current = !interactive && Boolean(next);
    }
    accent.current = next;
    command.current = wallPose;
    lastCueReplay.current = cancelSerial;
  }, [wallPose, ambient, cancelSerial, interactive]);

  useEffect(() => {
    if (
      reactionCue &&
      (reactionCue.serial !== reactionRef.current?.serial ||
        reactionCue.gesture !== reactionRef.current?.gesture)
    ) {
      reactionRef.current = reactionCue;
      reactionStartRef.current = performance.now();
    } else if (!reactionCue) {
      reactionRef.current = null;
    }
  }, [reactionCue]);

  const previewClip = interactive ? null : wallPose?.clip ?? LOOP_CLIP_OF[motionState];
  const lastCancel = useRef(cancelSerial);
  const logicalStateRef = useRef<PetMotionState>(previewClip ? motionState : 'idle');
  const activeClipRef = useRef<QueuedClipStep>({ clip: previewClip ?? 'idle_loop', speedMul: 1.0 });
  const activeClipStartedAtRef = useRef<number>(performance.now());
  const lastValidPaintRef = useRef<{
    sheet: DecodedAtlasSurface;
    sheetName: string;
    frame: number;
    frameFloat: number;
    loop: boolean;
    perched: boolean;
  } | null>(null);
  const crossfadeRef = useRef<{
    sheet: DecodedAtlasSurface;
    sheetName: string;
    frame: number;
    frameFloat: number;
    loop: boolean;
    perched: boolean;
    startedAtMs: number;
  } | null>(null);
  const armMicroCrossfade = (nowPerf = performance.now()) => {
    const prevPaint = lastValidPaintRef.current;
    if (!prevPaint) return;
    crossfadeRef.current = {
      ...prevPaint,
      startedAtMs: nowPerf,
    };
  };
  const clipQueueRef = useRef<QueuedClipStep[]>([]);
  const frameFloatRef = useRef<number>(0);

  const pendingStrikeHandRef = useRef<'left' | 'right' | 'both' | null>(null);
  const strikeBurstEndFrameRef = useRef<number | null>(null);
  const perchedStrikeEndFrameRef = useRef<number | null>(null);
  const perchedHoldUntilRef = useRef<number>(0);
  const lastPerchedHandRef = useRef<'left' | 'right' | 'both'>('right');
  const lastStrikeSeqRef = useRef<number>(0);
  const lastPeekKeyAtRef = useRef<number>(0);

  const springBounceRef = useRef<number>(0);
  const lastImpulseSeqRef = useRef<number>(0);
  const sparklesRef = useRef<OverlaySparkle[]>([]);
  const copiedGlowUntilRef = useRef<number>(0);
  const lastCopiedSeqRef = useRef<number>(0);
  const expertOverlayAlphaRef = useRef<number>(0);
  const starCursorRef = useRef<StarCursorController>(
    new StarCursorController({ immediate: !interactive, bootNowMs: performance.now() })
  );

  const dragVxRef = useRef<number>(0);
  const railSlidingRef = useRef<boolean>(railSliding);
  railSlidingRef.current = railSliding;
  const pendulumAngleRef = useRef<number>(0);
  const pendulumVelRef = useRef<number>(0);
  const landSquashRef = useRef<number>(0);
  const landSquashVelRef = useRef<number>(0);
  const lastLandSeqRef = useRef<number>(0);
  const targetGazeRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const curGazeRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const lastBurstSeqRef = useRef<number>(0);

  useEffect(() => {
    dragVxRef.current = dragVx;
  }, [dragVx]);

  useEffect(() => {
    targetGazeRef.current = gazeOffset ?? { x: 0, y: 0 };
  }, [gazeOffset]);

  useEffect(() => {
    if (!impulseSeq || impulseSeq === lastImpulseSeqRef.current) return;
    lastImpulseSeqRef.current = impulseSeq;
    springBounceRef.current = Math.max(springBounceRef.current, impulseStrength);
  }, [impulseSeq, impulseStrength]);

  useEffect(() => {
    if (!landImpulseSeq || landImpulseSeq === lastLandSeqRef.current) return;
    lastLandSeqRef.current = landImpulseSeq;
    landSquashRef.current = 0.065;
    landSquashVelRef.current = 0.45;
  }, [landImpulseSeq]);

  useEffect(() => {
    if (!particleBurst || particleBurst.seq === lastBurstSeqRef.current) return;
    lastBurstSeqRef.current = particleBurst.seq;
    const isPeek =
      logicalStateRef.current === 'peeking' ||
      activeClipRef.current.clip.startsWith('peeking');
    if (particleBurst.kind === 'heart') {
      starCursorRef.current.notifyPat(performance.now());
      for (let i = 0; i < 6; i++) {
        sparklesRef.current.push({
          x: 70 + Math.random() * 48,
          y: (isPeek ? 68 : 42) + Math.random() * 14,
          vx: (Math.random() - 0.5) * 15,
          vy: -(16 + Math.random() * 11),
          size: 2.5 + Math.random() * 1.2,
          life: 0,
          maxLife: 1.0 + Math.random() * 0.28,
          color: i % 2 === 0 ? '#FB7185' : '#FDA4AF',
          heart: true,
        });
      }
    } else if (particleBurst.kind === 'blush') {
      for (let i = 0; i < 6; i++) {
        sparklesRef.current.push({
          x: 68 + Math.random() * 52,
          y: (isPeek ? 132 : 98) + (Math.random() - 0.5) * 14,
          vx: (Math.random() - 0.5) * 22,
          vy: -(11 + Math.random() * 10),
          size: 2.2 + Math.random() * 0.9,
          life: 0,
          maxLife: 0.78 + Math.random() * 0.2,
          color: i % 2 === 0 ? '#FDA4AF' : '#F472B6',
        });
      }
    } else if (particleBurst.kind === 'tail_star') {
      for (let i = 0; i < 7; i++) {
        sparklesRef.current.push({
          x: 28 + Math.random() * 36,
          y: (isPeek ? 142 : 148) + (Math.random() - 0.5) * 24,
          vx: -8 + Math.random() * 18,
          vy: -(12 + Math.random() * 14),
          size: 2.0 + Math.random() * 1.1,
          life: 0,
          maxLife: 0.9 + Math.random() * 0.25,
          color: i % 2 === 0 ? '#FACC15' : '#7DD3FC',
          star: true,
        });
      }
    } else if (particleBurst.kind === 'dizzy_star') {
      for (let i = 0; i < 7; i++) {
        sparklesRef.current.push({
          x: 64 + Math.random() * 58,
          y: (isPeek ? 64 : 36) + Math.random() * 14,
          vx: (Math.random() - 0.5) * 26,
          vy: -(11 + Math.random() * 12),
          size: 2.1 + Math.random() * 1.1,
          life: 0,
          maxLife: 1.1 + Math.random() * 0.25,
          color: i % 2 === 0 ? '#FDE047' : '#38BDF8',
          star: true,
        });
      }
    } else if (particleBurst.kind === 'confetti') {
      starCursorRef.current.notifyCombo(performance.now());
      const palette = ['#FACC15', '#FB7185', '#38BDF8', '#A78BFA', '#34D399', '#F472B6'];
      for (let i = 0; i < 16; i++) {
        const ang = -Math.PI * 0.5 + (Math.random() - 0.5) * 1.7;
        const spd = 36 + Math.random() * 38;
        sparklesRef.current.push({
          x: 78 + Math.random() * 32,
          y: isPeek ? 92 : 76,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 12,
          gravity: 64,
          size: 2.3 + Math.random() * 1.4,
          life: 0,
          maxLife: 1.2 + Math.random() * 0.35,
          color: palette[i % palette.length],
          ribbon: i % 3 !== 0,
          star: i % 3 === 0,
          rot: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 11,
        });
      }
    } else if (particleBurst.kind === 'sleep_pop') {
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + Math.random() * 0.35;
        const spd = 16 + Math.random() * 16;
        sparklesRef.current.push({
          x: 108 + Math.cos(ang) * 4,
          y: (isPeek ? 118 : 104) + Math.sin(ang) * 4,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 6,
          gravity: 22,
          size: 1.6 + Math.random() * 1.0,
          life: 0,
          maxLife: 0.62 + Math.random() * 0.18,
          color: i % 2 === 0 ? '#7DD3FC' : '#DDD6FE',
        });
      }
    }
  }, [particleBurst]);

  useEffect(() => {
    if (previewClip) {
      if (cancelSerial !== lastCancel.current || previewClip !== activeClipRef.current.clip) {
        frameFloatRef.current = 0;
        clipQueueRef.current = [];
        activeClipRef.current = { clip: previewClip, speedMul: 1 };
        activeClipStartedAtRef.current = performance.now();
      }
      lastCancel.current = cancelSerial;
      logicalStateRef.current = motionState;
      return;
    }

    // 关键修复：交互态下 `cancelSerial` 仅代表陪伴引擎取消环境微手势/台词，
    // 绝不可抹除活跃粒子池 (`sparklesRef`)、交付翠绿勾标光环 (`copiedGlowUntilRef`) 或篡改 `logicalStateRef` 破坏专属桥接剪辑！
    if (cancelSerial !== lastCancel.current) {
      lastCancel.current = cancelSerial;
      if (!wallPose && !ambient) {
        accent.current = null;
      }
    }

    const prev = logicalStateRef.current;
    if (prev === motionState) return;
    logicalStateRef.current = motionState;
    if (motionState !== 'peeking') {
      lastPeekKeyAtRef.current = 0;
    }

    const plan = planPreemptiveTransition(prev, motionState);
    if (plan.queue.length > 0) {
      const [first, ...rest] = plan.queue;
      const curClip = activeClipRef.current.clip;
      const holdingRim = isAnyPerchLoop(curClip);
      if (holdingRim && motionState === 'peeking') {
        clipQueueRef.current = [];
      } else if (curClip === 'peeking_end' && motionState === 'peeking') {
        const duckProgress = Math.min(1, Math.max(0, frameFloatRef.current / 6));
        activeClipRef.current = { clip: 'peeking_start', speedMul: 1.18 };
        activeClipStartedAtRef.current = performance.now();
        frameFloatRef.current = Math.max(1.2, (1 - duckProgress) * 6.5);
        clipQueueRef.current = [{ clip: 'peeking_loop', speedMul: 1.0 }];
      } else if (holdingRim && prev === 'peeking' && !plan.preemptImmediate) {
        // 自然离开贴墙时经 80ms 快速收爪后再出队列（包含 peeking -> dancing 的 peeking_to_dancing 桥接！）
        clipQueueRef.current = plan.queue;
      } else {
        // 高优先级抢占或中途切出循环时记录上一姿态微叠化快照，消除半途打断跳帧！
        const switchNow = performance.now();
        if (curClip !== first.clip) {
          armMicroCrossfade(switchNow);
        }
        activeClipRef.current = first;
        activeClipStartedAtRef.current = switchNow;
        clipQueueRef.current = rest;
        frameFloatRef.current = 0;
        if (plan.impulseBounce > 0) {
          springBounceRef.current = Math.max(
            springBounceRef.current,
            plan.impulseBounce
          );
        }
      }
      if (motionState === 'peeking') {
        pendingStrikeHandRef.current = null;
      }
      strikeBurstEndFrameRef.current = null;
    }
  }, [motionState, customPack, cancelSerial, previewClip, wallPose, ambient]);

  useEffect(() => {
    if (!keyStrike || keyStrike.seq === lastStrikeSeqRef.current) return;
    lastStrikeSeqRef.current = keyStrike.seq;
    const nowStrike = performance.now();
    if (!dormantRequestedRef.current) {
      foxSistersRef.current.notifyKeyStrike(nowStrike, keyStrike.kpm, 1);
    }
    if (magicCastingRef.current || dormantRequestedRef.current) return;
    starCursorRef.current.notifyKeyStrike(nowStrike);

    const isPeek =
      logicalStateRef.current === 'peeking' ||
      activeClipRef.current.clip.startsWith('peeking');

    if (keyStrike.state === 'peeking' || isPeek) {
      const nowPerf = performance.now();
      const prevGap = nowPerf - lastPeekKeyAtRef.current;
      lastPeekKeyAtRef.current = nowPerf;

      const resolvedHand: 'left' | 'right' | 'both' =
        keyStrike.hand === 'both' || prevGap < 34
          ? 'both'
          : keyStrike.hand === lastPerchedHandRef.current
            ? lastPerchedHandRef.current === 'left'
              ? 'right'
              : 'left'
            : keyStrike.hand;
      lastPerchedHandRef.current = resolvedHand;
      const slice = configurePerchedStrikeSlice(resolvedHand, keyStrike.seq);

      if (isAnyPerchLoop(activeClipRef.current.clip) && nowPerf >= perchedHoldUntilRef.current) {
        if (Math.abs(frameFloatRef.current - slice.start) > 2.4) {
          armMicroCrossfade(nowPerf);
        }
        activeClipRef.current = { clip: 'peeking_loop', speedMul: 1.0 };
        frameFloatRef.current = slice.start;
        perchedStrikeEndFrameRef.current = slice.end;
        perchedHoldUntilRef.current = nowPerf + 45;
      }

      if (sparklesRef.current.length < 10) {
        sparklesRef.current.push({
          x: slice.sparkX + (Math.random() - 0.5) * 6,
          y: 168.5 + Math.random() * 2.0,
          vx: (Math.random() - 0.5) * 10,
          vy: -(10 + Math.random() * 8),
          size: 1.15 + Math.random() * 0.65,
          life: 0,
          maxLife: 0.34,
          color: Math.random() > 0.35 ? '#FDE047' : '#7DD3FC',
        });
      }
      return;
    }

    springBounceRef.current = 0.014;
    const spawnKeySpark = (hand: 'left' | 'right' | 'both') => {
      sparklesRef.current.push({
        x: hand === 'left' ? 79 : 106,
        y: 150,
        vx: (hand === 'left' ? -1 : 1) * (7 + Math.random() * 9),
        vy: -(13 + Math.random() * 10),
        size: 1.5 + Math.random() * 1.0,
        life: 0,
        maxLife: 0.4,
        color: '#FDE047',
      });
    };

    const curClip = activeClipRef.current.clip;
    if (isStrikeInteractiveClip(curClip)) {
      const cfg = configureStrikeFrames(keyStrike.hand);
      const curF = frameFloatRef.current;
      if (curF < cfg.start || curF > cfg.start + 1.1) {
        if (Math.abs(curF - cfg.start) > 2.2) {
          armMicroCrossfade(nowStrike);
        }
        frameFloatRef.current = cfg.start;
      }
      strikeBurstEndFrameRef.current = cfg.end;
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
    springBounceRef.current = Math.max(springBounceRef.current, 0.018);
    const isPeek =
      logicalStateRef.current === 'peeking' ||
      activeClipRef.current.clip.startsWith('peeking');
    for (let i = 0; i < 6; i++) {
      sparklesRef.current.push({
        x: 68 + Math.random() * 52,
        y: (isPeek ? 66 : 32) + Math.random() * 24,
        vx: (Math.random() - 0.5) * 20,
        vy: -(14 + Math.random() * 14),
        size: 2.0 + Math.random() * 1.3,
        life: 0,
        maxLife: 0.95 + Math.random() * 0.4,
        color: i % 2 === 0 ? '#FACC15' : '#34D399',
        star: true,
      });
    }
  }, [copiedPulseSeq]);

  useEffect(() => {
    let generation = 0;
    const reload = async () => {
      const id = ++generation;
      const pack = await loadCustomArtPack().catch(() => null);
      if (id === generation) setCustomPack(pack);
    };
    void reload();
    const stop = petBridge.subscribe((msg) => {
      if (msg.type === 'CUSTOM_ART_UPDATED') void reload();
    });
    return () => {
      ++generation;
      stop();
    };
  }, []);

  useEffect(() => {
    lastValidPaintRef.current = null;
    crossfadeRef.current = null;
  }, [skin, ugcRuntime, customPack]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let currentDpr = Math.min(window.devicePixelRatio || 2, 3);
    canvas.width = LOGICAL_W * currentDpr;
    canvas.height = LOGICAL_H * currentDpr;

    let rafId = 0;
    let lastTs = performance.now();
    let danceSparkTimer = 0;
    let magicSparkTimer = 0;
    let customFrame = 0;
    let lastPaintedSig = '';
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const paintCharacter = createCharacterPainter();

    const renderLoop = (now: number) => {
      if (document.hidden) return;

      const nextDpr = Math.min(window.devicePixelRatio || 2, 3);
      if (nextDpr !== currentDpr) {
        currentDpr = nextDpr;
        canvas.width = LOGICAL_W * currentDpr;
        canvas.height = LOGICAL_H * currentDpr;
        lastPaintedSig = '';
      }

      const elapsed = now - lastTs;
      const reduced = motion.matches;
      const activeClipName = activeClipRef.current.clip;
      const hasCopyGlowNow = now < copiedGlowUntilRef.current;
      const isSummonCircleActive =
        magicCastingRef.current ||
        activeClipName.startsWith('magic_cast') ||
        activeClipName.startsWith('thinking') ||
        activeClipName === 'peeking_magic_loop';
      const wantExpertOverlay = shouldShowExpertOverlay({
        expertShowcase: expertShowcaseRef.current,
        castingNow: isSummonCircleActive,
        activeClipName,
        hasCopyGlow: hasCopyGlowNow,
        expertId: activeExpertRef.current,
      });

      const gazeDelta =
        Math.abs(targetGazeRef.current.x - curGazeRef.current.x) +
        Math.abs(targetGazeRef.current.y - curGazeRef.current.y);
      const reactionActive = Boolean(
        reactionRef.current &&
          now - reactionStartRef.current < reactionRef.current.durationMs
      );
      const gestureActive =
        reactionActive ||
        Boolean(accent.current && now - gestureStart.current < accent.current.durationMs);
      const overlayFading =
        Math.abs((wantExpertOverlay ? 1 : 0) - expertOverlayAlphaRef.current) > 0.01 ||
        expertOverlayAlphaRef.current > 0.02;
      const dormantAnimating = dormantControllerRef.current.isAnimatingContinuously(
        now,
        isOptimizingRef.current || isSummonCircleActive
      );
      const foxAnimating = foxSistersRef.current.isAnimatingOrVisible();
      const starAnimating = starCursorRef.current.isAnimatingContinuously({
        nowMs: now,
        clipName: activeClipName,
        motionState: logicalStateRef.current,
        castingOrThinking: isSummonCircleActive,
        farewell: farewellRef.current,
      });
      const crossfadeActive = Boolean(
        crossfadeRef.current &&
          now - crossfadeRef.current.startedAtMs < MICRO_CROSSFADE_DURATION_MS
      );
      const physicsMoving =
        Math.abs(pendulumAngleRef.current) > 0.04 ||
        Math.abs(pendulumVelRef.current) > 0.2 ||
        Math.abs(landSquashRef.current) > 0.001 ||
        Math.abs(landSquashVelRef.current) > 0.01 ||
        springBounceRef.current > 0.0008 ||
        gazeDelta > 0.008 ||
        gestureActive ||
        overlayFading ||
        starAnimating ||
        dormantAnimating ||
        foxAnimating ||
        crossfadeActive ||
        hasCopyGlowNow;
      const isQuietLowFpsClip =
        !isSummonCircleActive &&
        !physicsMoving &&
        (activeClipName === 'idle_loop' ||
          activeClipName === 'sleepy_loop' ||
          activeClipName === 'bedtime_quilt_loop') &&
        clipQueueRef.current.length === 0 &&
        sparklesRef.current.length === 0;

      const targetStepMs = selectTargetFrameStepMs({
        reducedMotion: reduced,
        continuousTransformActive: isSummonCircleActive || physicsMoving,
        quietLowFpsLoop: isQuietLowFpsClip,
      });
      if (elapsed < targetStepMs - 1) {
        rafId = requestAnimationFrame(renderLoop);
        return;
      }
      const degraded = elapsed > 140 || reduced;
      const dt = Math.min(0.125, Math.max(0.001, elapsed / 1000));
      lastTs = now;

      const isUgcSkin = isUgcPetSkinId(skin);
      const hasSkinClipAsset = (name: string): boolean =>
        isUgcSkin
          ? Boolean(ugcRuntime?.blobUrls[name])
          : !atlas.hasFailed(resolveSpriteUrl(skin, name));
      const localAtlas = (name: string) => {
        const resolvedName = resolveAvailableRestClip(name, hasSkinClipAsset);
        return atlas.get(
          isUgcSkin
            ? (ugcRuntime?.blobUrls[resolvedName] ?? ugcRuntime?.blobUrls.idle_loop)
            : resolveSpriteUrl(skin, resolvedName)
        );
      };
      const resolveClipSpec = (name: string) =>
        (isUgcSkin ? ugcRuntime?.summary.clipSpecs?.[name] : undefined) ??
        CLIP_MANIFEST[name];
      const customUrl =
        customPack?.mode === 'sprite_strip'
          ? customPack.dataUrls.all
          : customPack?.dataUrls[logicalStateRef.current] ?? customPack?.dataUrls.idle;
      const customSheet = atlas.get(customUrl);

      // 三级缺失资源自愈降级：若当前皮肤（如旧版 58 剪辑 UGC 包或缺失 WebP）不含新增时段剪辑，自动平滑切换至语义降级剪辑
      if (!customSheet && !hasSkinClipAsset(activeClipRef.current.clip)) {
        const downgraded = resolveAvailableRestClip(
          activeClipRef.current.clip,
          hasSkinClipAsset
        );
        if (downgraded !== activeClipRef.current.clip) {
          activeClipRef.current = {
            clip: downgraded,
            speedMul: activeClipRef.current.speedMul,
          };
          frameFloatRef.current = 0;
        }
      }

      const curQueued = activeClipRef.current;
      const desiredPrimarySheet = customSheet ?? localAtlas(curQueued.clip);
      const holdForAsyncDecode = shouldHoldClipFrameWhileLoading({
        sheetReady: Boolean(desiredPrimarySheet),
        clipWaitMs: now - activeClipStartedAtRef.current,
      });

      const spec = resolveClipSpec(curQueued.clip) || CLIP_MANIFEST.idle_loop;

      if (!holdForAsyncDecode) {
        if (isAnyPerchLoop(curQueued.clip) && clipQueueRef.current.length > 0) {
          frameFloatRef.current = degraded ? 0 : approachPerchExitGrip(frameFloatRef.current, dt);
          if (frameFloatRef.current === 0) {
            activeClipRef.current = clipQueueRef.current.shift()!;
            activeClipStartedAtRef.current = now;
          }
        } else if (isAnyPerchLoop(curQueued.clip)) {
          if (magicCastingRef.current) {
            perchedStrikeEndFrameRef.current = null;
            if (curQueued.clip !== 'peeking_magic_loop') {
              frameFloatRef.current = degraded
                ? 0
                : approachPerchExitGrip(frameFloatRef.current, dt);
              if (frameFloatRef.current === 0) {
                activeClipRef.current = { clip: 'peeking_magic_loop', speedMul: 1.0 };
                activeClipStartedAtRef.current = now;
              }
            } else {
              frameFloatRef.current =
                (frameFloatRef.current + dt * spec.fps * curQueued.speedMul) %
                PERCH_LOOP_FRAMES;
            }
          } else if (curQueued.clip === 'peeking_magic_loop') {
            frameFloatRef.current = degraded
              ? 0
              : approachPerchExitGrip(frameFloatRef.current, dt);
            if (frameFloatRef.current === 0) {
              activeClipRef.current = { clip: 'peeking_loop', speedMul: 1.0 };
              activeClipStartedAtRef.current = now;
            }
          } else {
            const target = command.current;
            const sincePeekKey =
              lastPeekKeyAtRef.current > 0 ? now - lastPeekKeyAtRef.current : Infinity;
            if (interactive && !reduced && sincePeekKey < 900) {
              if (curQueued.clip !== 'peeking_loop') {
                activeClipRef.current = { clip: 'peeking_loop', speedMul: 1.0 };
                activeClipStartedAtRef.current = now;
              }
              if (perchedStrikeEndFrameRef.current !== null) {
                frameFloatRef.current += dt * 32.0;
                if (frameFloatRef.current >= perchedStrikeEndFrameRef.current) {
                  perchedStrikeEndFrameRef.current = null;
                  frameFloatRef.current = 23.0;
                }
              } else {
                const hoverSpan =
                  ((Math.max(23.0, frameFloatRef.current) - 23.0) + dt * 10.5) % 8.95;
                frameFloatRef.current = 23.0 + hoverSpan;
              }
            } else {
              perchedStrikeEndFrameRef.current = null;
              let desiredClip = target?.clip ?? 'peeking_loop';
              let desiredSpeed = target?.speed ?? 1;
              if (
                interactive &&
                !reduced &&
                lastPeekKeyAtRef.current > 0 &&
                desiredClip !== 'peeking_rest_loop'
              ) {
                desiredClip = 'peeking_listen_loop';
                desiredSpeed = 1.05;
              }
              const pose = handoffPerchClipPhaseMatched(
                curQueued.clip as 'peeking_loop' | 'peeking_listen_loop' | 'peeking_rest_loop',
                degraded ? 0 : frameFloatRef.current,
                desiredClip,
                desiredSpeed,
                dt
              );
              frameFloatRef.current = pose.frame;
              if (pose.clip !== curQueued.clip) {
                activeClipRef.current = { clip: pose.clip, speedMul: 1 };
                activeClipStartedAtRef.current = now;
              }
            }
          }
        } else if (isStrikeInteractiveClip(curQueued.clip)) {
          if (strikeBurstEndFrameRef.current !== null) {
            frameFloatRef.current += dt * 28.0;
            if (frameFloatRef.current >= strikeBurstEndFrameRef.current) {
              const finishedRight = strikeBurstEndFrameRef.current >= 11.0;
              strikeBurstEndFrameRef.current = null;
              // 左爪回弹后顺滑进入 4..8 悬停段，右手落笔后顺滑进入 12..16 自然眨眼悬停段，彻底消除 11.95 -> 4.0 回跳！
              frameFloatRef.current = finishedRight ? 12.0 : 4.0;
            }
          } else {
            let nextHover = frameFloatRef.current + dt * 9.5;
            if (nextHover >= 16.0) {
              nextHover = 4.0 + ((nextHover - 16.0) % 4.0);
            } else if (nextHover >= 8.0 && frameFloatRef.current < 8.0) {
              nextHover = 12.0 + ((nextHover - 8.0) % 4.0);
            } else if (nextHover < 4.0) {
              nextHover = 4.0;
            }
            frameFloatRef.current = nextHover;
          }
        } else {
          const frameCount = spec.frames;
          const effFps = spec.fps * curQueued.speedMul;
          frameFloatRef.current += dt * effFps;
          if (frameFloatRef.current >= frameCount) {
            if (spec.loop && clipQueueRef.current.length === 0) {
              frameFloatRef.current %= frameCount;
            } else if (clipQueueRef.current.length > 0) {
              const nextClip = clipQueueRef.current.shift()!;
              activeClipRef.current = nextClip;
              activeClipStartedAtRef.current = now;
              frameFloatRef.current = 0;
              if (
                isStrikeInteractiveClip(nextClip.clip) &&
                pendingStrikeHandRef.current
              ) {
                const h = pendingStrikeHandRef.current;
                pendingStrikeHandRef.current = null;
                const cfg = configureStrikeFrames(h);
                frameFloatRef.current = cfg.start;
                strikeBurstEndFrameRef.current = cfg.end;
              }
            } else {
              activeClipRef.current = { clip: 'idle_loop', speedMul: 1.0 };
              activeClipStartedAtRef.current = now;
              logicalStateRef.current = 'idle';
              frameFloatRef.current = 0;
            }
          }
        }
      }

      if (springBounceRef.current > 0.0005) {
        springBounceRef.current *= Math.pow(0.04, dt);
      } else {
        springBounceRef.current = 0;
      }

      const targetOverlayAlpha = wantExpertOverlay ? 1 : 0;
      const alphaStep = 1 - Math.exp(-dt * (wantExpertOverlay ? 11 : 7));
      expertOverlayAlphaRef.current +=
        (targetOverlayAlpha - expertOverlayAlphaRef.current) * alphaStep;
      if (expertOverlayAlphaRef.current < 0.01 && !wantExpertOverlay) {
        expertOverlayAlphaRef.current = 0;
      }

      danceSparkTimer += dt;
      magicSparkTimer += dt;
      const curName = activeClipRef.current.clip;
      const isPeekingNow = curName.startsWith('peeking');
      const isLiftedNow =
        logicalStateRef.current === 'lifted' ||
        curName === 'lifted_start' ||
        curName === 'lifted_loop';
      const castingNow =
        magicCastingRef.current ||
        curName.startsWith('magic_cast') ||
        curName === 'peeking_magic_loop';
      const summonCircleNow = castingNow || curName.startsWith('thinking');

      if (reduced) {
        pendulumAngleRef.current = 0;
        pendulumVelRef.current = 0;
        landSquashRef.current = 0;
        landSquashVelRef.current = 0;
        curGazeRef.current = { x: 0, y: 0 };
      } else {
        const isRailNow = isPeekingNow && railSlidingRef.current;
        if (isLiftedNow || isRailNow) {
          dragVxRef.current *= Math.pow(0.015, dt);
        } else {
          dragVxRef.current = 0;
        }
        const targetTilt = computeDragBodyTiltDeg(
          dragVxRef.current,
          isLiftedNow,
          isRailNow
        );
        const pAcc =
          (targetTilt - pendulumAngleRef.current) * 196 -
          pendulumVelRef.current * 17.4;
        pendulumVelRef.current += pAcc * dt;
        pendulumAngleRef.current += pendulumVelRef.current * dt;
        if (
          targetTilt === 0 &&
          Math.abs(pendulumAngleRef.current) < 0.03 &&
          Math.abs(pendulumVelRef.current) < 0.15
        ) {
          pendulumAngleRef.current = 0;
          pendulumVelRef.current = 0;
        }

        const sqAcc =
          -landSquashRef.current * 240 - landSquashVelRef.current * 18.5;
        landSquashVelRef.current += sqAcc * dt;
        landSquashRef.current += landSquashVelRef.current * dt;
        if (
          Math.abs(landSquashRef.current) < 0.0006 &&
          Math.abs(landSquashVelRef.current) < 0.008
        ) {
          landSquashRef.current = 0;
          landSquashVelRef.current = 0;
        }

        const gazeActive = GAZE_ATTENTIVE_CLIPS.has(curName) && !castingNow;
        const tgx = gazeActive ? targetGazeRef.current.x : 0;
        const tgy = gazeActive ? targetGazeRef.current.y : 0;
        const gAlpha = 1 - Math.exp(-dt * 14);
        curGazeRef.current.x += (tgx - curGazeRef.current.x) * gAlpha;
        curGazeRef.current.y += (tgy - curGazeRef.current.y) * gAlpha;
        if (Math.abs(curGazeRef.current.x) < 0.005) curGazeRef.current.x = 0;
        if (Math.abs(curGazeRef.current.y) < 0.005) curGazeRef.current.y = 0;
      }

      if (!degraded && curName === 'dancing_loop' && danceSparkTimer >= 0.28) {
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
          star: true,
        });
      }

      if (!degraded && summonCircleNow && magicSparkTimer >= 0.16 && sparklesRef.current.length < 18) {
        magicSparkTimer = 0;
        const colors = [persona.accentHex, '#FDE047', '#7DD3FC'];
        sparklesRef.current.push({
          x: 46 + Math.random() * 96,
          y: (isPeekingNow ? 156 : 164) - Math.random() * 48,
          vx: (Math.random() - 0.5) * 14,
          vy: -(18 + Math.random() * 16),
          size: 1.5 + Math.random() * 1.2,
          life: 0,
          maxLife: 0.85,
          color: colors[Math.floor(Math.random() * colors.length)],
          star: true,
        });
      }

      const hasCopyGlow = now < copiedGlowUntilRef.current;
      const anchorY = isPeekingNow ? 178 : 188;
      const b = springBounceRef.current;

      if (canvas.dataset.clip !== curName) canvas.dataset.clip = curName;
      const renderMode = reduced ? 'reduced' : degraded ? 'degraded' : 'normal';
      if (canvas.dataset.renderMode !== renderMode) canvas.dataset.renderMode = renderMode;

      const pose = isPerchLoop(curName) ? command.current : null;
      const activeReaction =
        reactionRef.current &&
        now - reactionStartRef.current < reactionRef.current.durationMs
          ? reactionRef.current
          : null;
      const cue =
        activeReaction ??
        pose ??
        (curName === 'peeking_start'
          ? command.current
          : isPeekingNow
            ? null
            : accent.current);

      let sheetName = curName;
      let sheet = customSheet ?? localAtlas(curName);
      let usingHeldLastPaint = false;
      if (!sheet && holdForAsyncDecode && lastValidPaintRef.current) {
        sheet = lastValidPaintRef.current.sheet;
        sheetName = lastValidPaintRef.current.sheetName;
        usingHeldLastPaint = true;
      } else {
        if (!sheet && pose && pose.fallback !== curName) {
          sheetName = pose.fallback;
          sheet = localAtlas(sheetName);
        }
        if (!sheet && sheetName !== 'idle_loop') {
          sheetName = 'idle_loop';
          sheet = localAtlas(sheetName);
        }
      }

      const sheetSpec = resolveClipSpec(sheetName) || spec;
      let frame = 0;
      let activeFrameFloat = 0;
      let amount = 0;
      if (sheet) {
        if (startOnPreviewPaint.current) {
          gestureStart.current = now;
          startOnPreviewPaint.current = false;
        }
        const cueStart = activeReaction ? reactionStartRef.current : gestureStart.current;
        const elapsedCue = now - cueStart;
        amount =
          cue && elapsedCue < cue.durationMs
            ? degraded
              ? 0.9
              : gestureAmount(elapsedCue, cue.durationMs)
            : 0;
        const frames = Math.max(1, Math.floor(atlasPixelWidth(sheet) / SPRITE_FW));
        if (usingHeldLastPaint && lastValidPaintRef.current) {
          frame = lastValidPaintRef.current.frame % frames;
          activeFrameFloat = lastValidPaintRef.current.frameFloat;
        } else {
          if (customSheet && customPack?.mode === 'sprite_strip') {
            customFrame = (customFrame + dt * spec.fps * (pose?.speed ?? 1)) % frames;
          }
          const position =
            customSheet && customPack?.mode === 'sprite_strip'
              ? customFrame
              : frameFloatRef.current;
          activeFrameFloat = reduced ? 0 : position;
          frame = reduced ? 0 : Math.floor(position) % frames;
          lastValidPaintRef.current = {
            sheet,
            sheetName,
            frame,
            frameFloat: activeFrameFloat,
            loop: sheetSpec.loop,
            perched: sheetName.startsWith('peeking'),
          };
        }
      }

      const gxNow = curGazeRef.current.x;
      const gyNow = curGazeRef.current.y;
      const gazeDrivenCalm =
        !face.current &&
        curName === 'idle_loop' &&
        frame < 18 &&
        (Math.abs(gxNow) > 0.16 || Math.abs(gyNow) > 0.16)
          ? ('calm' as Emotion)
          : null;
      const dancingNow =
        sheetName.startsWith('dancing') || sheetName.endsWith('_to_dancing');
      const effectiveExpression =
        castingNow || dancingNow ? null : (face.current ?? gazeDrivenCalm);
      const faceImg =
        effectiveExpression && !customSheet
          ? faceAtlas.get('/sprites/companion_faces.webp')
          : undefined;

      if (degraded) sparklesRef.current = [];
      const hasSparkles = sparklesRef.current.length > 0;
      const hasAmbientGlow =
        summonCircleNow ||
        curName.startsWith('dancing') ||
        hasCopyGlow;
      const pendDeg = pendulumAngleRef.current;
      const sqVal = landSquashRef.current;
      const overlayAlpha = expertOverlayAlphaRef.current;
      const dormantEnv = dormantControllerRef.current.step(
        now,
        isOptimizingRef.current || summonCircleNow,
        reduced
      );
      if (dormantEnv.phase !== lastReportedDormantPhaseRef.current) {
        const prevDormantPhase = lastReportedDormantPhaseRef.current;
        lastReportedDormantPhaseRef.current = dormantEnv.phase;
        if (prevDormantPhase === 'emerging' && dormantEnv.phase === 'normal') {
          springBounceRef.current = Math.max(springBounceRef.current, 0.016);
        }
        onDormantPhaseChangeRef.current?.(dormantEnv.phase);
      }

      const sheetPerched = sheetName.startsWith('peeking');
      const foxSamples = foxSistersRef.current.step({
        nowMs: now,
        dt,
        blocked:
          dormantEnv.hideCompanionsAndProps ||
          isLiftedNow ||
          farewellRef.current ||
          logicalStateRef.current === 'sleepy' ||
          logicalStateRef.current === 'dizzy',
        liveKpm: liveKpmRef.current,
        reducedMotion: reduced,
      });
      const foxAudioEvents = foxSistersRef.current.consumeAudioEvents();
      if (!dormantEnv.hideCompanionsAndProps && foxAudioEvents.length > 0) {
        for (const ev of foxAudioEvents) {
          triggerInteractionSfx(ev);
        }
      }
      const anyFoxVisible = foxSamples.some((s) => s.visible);

      const hasPhysicsTransform =
        Math.abs(pendDeg) > 0.03 ||
        Math.abs(sqVal) > 0.0006 ||
        Math.abs(gxNow) > 0.012 ||
        Math.abs(gyNow) > 0.012;

      if (
        !summonCircleNow &&
        !hasSparkles &&
        !hasAmbientGlow &&
        !hasPhysicsTransform &&
        !starAnimating &&
        !dormantAnimating &&
        !anyFoxVisible &&
        !crossfadeActive &&
        dormantEnv.phase === 'normal' &&
        overlayAlpha <= 0.01 &&
        b === 0 &&
        amount === 0
      ) {
        const breathBucket = reduced ? 0 : Math.floor(now / 65);
        const faceSubBucket = effectiveExpression
          ? Math.floor(activeFrameFloat * 4)
          : frame;
        const sig = `${skin}|${sheet ? sheetName : 'loading'}|${Boolean(customSheet)}|${frame}|${faceSubBucket}|${facingDirRef.current}|${effectiveExpression ?? ''}|${Boolean(faceImg)}|${renderMode}|${currentDpr}|${starCursorRef.current.currentPhase}|${breathBucket}`;
        if (sig === lastPaintedSig) {
          rafId = requestAnimationFrame(renderLoop);
          return;
        }
        lastPaintedSig = sig;
      } else {
        lastPaintedSig = '';
      }

      ctx.save();
      ctx.scale(currentDpr, currentDpr);
      ctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      const mirrorWalk =
        facingDirRef.current === -1 &&
        (sheetName.startsWith('walk_') || sheetName === 'edge_peek_single');
      let headAnchor = resolveClipHeadAnchor(
        customSheet ? null : sheetName,
        activeFrameFloat,
        sheetPerched,
        skin,
        sheetSpec.loop
      );
      let activeXfProgress = -1;
      if (crossfadeRef.current) {
        const xf = crossfadeRef.current;
        const rawP = (now - xf.startedAtMs) / MICRO_CROSSFADE_DURATION_MS;
        if (
          rawP >= 1 ||
          degraded ||
          Boolean(customSheet) ||
          xf.perched !== sheetPerched ||
          dormantEnv.phase !== 'normal'
        ) {
          crossfadeRef.current = null;
        } else {
          activeXfProgress = Math.max(0, rawP);
          const easeU = 1 - Math.pow(1 - activeXfProgress, 3);
          const xfHead = resolveClipHeadAnchor(
            xf.sheetName,
            xf.frameFloat,
            xf.perched,
            skin,
            xf.loop
          );
          const angDelta =
            ((((headAnchor.angleDeg - xfHead.angleDeg) % 360) + 540) % 360) - 180;
          headAnchor = {
            x: xfHead.x + (headAnchor.x - xfHead.x) * easeU,
            y: xfHead.y + (headAnchor.y - xfHead.y) * easeU,
            angleDeg: xfHead.angleDeg + angDelta * easeU,
            clipY: xfHead.clipY + (headAnchor.clipY - xfHead.clipY) * easeU,
          };
        }
      }

      const starSample = starCursorRef.current.step({
        nowMs: now,
        dt,
        head: headAnchor,
        perched: sheetPerched,
        mirrorWalk,
        clipName: sheetName,
        motionState: logicalStateRef.current,
        castingOrThinking: summonCircleNow,
        accentHex: persona.accentHex,
        farewell: farewellRef.current,
        reducedMotion: reduced,
        dormantModulation: dormantEnv.starModulation,
      });

      if (
        !reduced &&
        dormantEnv.stardustTrailIntensity > 0.15 &&
        sparklesRef.current.length < 26 &&
        Math.random() < dormantEnv.stardustTrailIntensity * 0.72
      ) {
        const bodyOriginY = sheetPerched ? 132 : 118;
        const p = dormantEnv.pullToStarProgress;
        const curX = 94 + (starSample.x - 94) * p + dormantEnv.pullArcOffsetX;
        const curY =
          bodyOriginY +
          dormantEnv.landingOffsetY +
          (starSample.y - bodyOriginY) * p;
        const upDir = dormantEnv.phase === 'retracting' ? -1 : 1;
        sparklesRef.current.push({
          x: curX + (Math.random() - 0.5) * 16 * Math.max(0.25, 1 - p),
          y: curY + (Math.random() - 0.5) * 18 * Math.max(0.25, 1 - p),
          vx: (Math.random() - 0.5) * 26 - dormantEnv.pullArcOffsetX * 1.4,
          vy: upDir * (14 + Math.random() * 22),
          size: 1.3 + Math.random() * 1.15,
          life: 0,
          maxLife: 0.36 + Math.random() * 0.16,
          color: Math.random() > 0.42 ? '#FDE047' : '#7DD3FC',
          star: true,
        });
      }

      const showBodyLayer =
        dormantEnv.bodyAlpha > 0.01 &&
        dormantEnv.bodyScaleX > 0.01 &&
        dormantEnv.bodyScaleY > 0.01;

      if (showBodyLayer && !dormantEnv.hideCompanionsAndProps) {
        if (summonCircleNow) {
          drawThemedArcaneMagicCircle(
            ctx,
            now,
            sheetPerched,
            persona.accentHex,
            castingNow ? 1.0 : 0.85
          );
        } else if (hasAmbientGlow) {
          const grad = ctx.createRadialGradient(94, 132, 8, 94, 132, 66);
          const tint = hasCopyGlow
            ? 'rgba(16, 185, 129, 0.22)'
            : 'rgba(56, 189, 248, 0.18)';
          grad.addColorStop(0, tint);
          grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(94, 132, 66, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (showBodyLayer) {
        const bodyOriginY = sheetPerched ? 132 : 118;
        const dormantTx =
          (starSample.x - 94) * dormantEnv.pullToStarProgress +
          dormantEnv.pullArcOffsetX;
        const dormantTy =
          (starSample.y - bodyOriginY) * dormantEnv.pullToStarProgress +
          dormantEnv.landingOffsetY;

        // 化光升腾 / 破茧下落时的柔美星光彗尾光束，消除硬边缘剪纸缩小感
        if (dormantEnv.starlightGlowAlpha > 0.04) {
          ctx.save();
          const beamCx = 94 + dormantTx;
          const beamCy = bodyOriginY + dormantTy;
          const beamRx = Math.max(7, 30 * dormantEnv.bodyScaleX);
          const beamRy = Math.max(12, 46 * dormantEnv.bodyScaleY);
          ctx.translate(beamCx, beamCy);
          ctx.rotate((dormantEnv.bodySpinDeg * Math.PI) / 180);
          ctx.scale(1, beamRy / Math.max(1, beamRx));
          const aura = ctx.createRadialGradient(0, 0, 1.5, 0, 0, beamRx * 1.35);
          aura.addColorStop(
            0,
            `rgba(254, 249, 195, ${(dormantEnv.starlightGlowAlpha * 0.72).toFixed(3)})`
          );
          aura.addColorStop(
            0.52,
            `rgba(125, 211, 252, ${(dormantEnv.starlightGlowAlpha * 0.42).toFixed(3)})`
          );
          aura.addColorStop(1, 'rgba(125, 211, 252, 0)');
          ctx.fillStyle = aura;
          ctx.beginPath();
          ctx.arc(0, 0, beamRx * 1.35, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        ctx.save();
        if (
          sheetPerched &&
          dormantEnv.pullToStarProgress < 0.02 &&
          Math.abs(dormantEnv.landingOffsetY) < 0.2
        ) {
          ctx.beginPath();
          ctx.rect(0, 0, LOGICAL_W, 178);
          ctx.clip();
        }
        if (
          dormantEnv.pullToStarProgress > 0.001 ||
          Math.abs(dormantEnv.pullArcOffsetX) > 0.01 ||
          Math.abs(dormantEnv.landingOffsetY) > 0.01 ||
          Math.abs(dormantEnv.bodyScaleX - 1) > 0.001 ||
          Math.abs(dormantEnv.bodyScaleY - 1) > 0.001
        ) {
          ctx.translate(94 + dormantTx, bodyOriginY + dormantTy);
          if (Math.abs(dormantEnv.bodySpinDeg) > 0.05) {
            ctx.rotate((dormantEnv.bodySpinDeg * Math.PI) / 180);
          }
          ctx.scale(dormantEnv.bodyScaleX, dormantEnv.bodyScaleY);
          ctx.translate(-94, -bodyOriginY);
        }
        ctx.globalAlpha *= dormantEnv.bodyAlpha;

        if (mirrorWalk) {
          ctx.translate(LOGICAL_W * 0.5, 0);
          ctx.scale(-1, 1);
          ctx.translate(-LOGICAL_W * 0.5, 0);
        }
        if (Math.abs(pendDeg) > 0.03) {
          const pivotY = sheetPerched ? 178 : 48;
          ctx.translate(94, pivotY);
          ctx.rotate((pendDeg * Math.PI) / 180);
          ctx.translate(-94, -pivotY);
        }
        // 放开贴墙态 `y = 178` 框沿锚点的微压回弹，使摸头、滑轨回吸与复制脉冲在贴墙态同样饱满鲜活
        const totalBounce = b + sqVal;
        if (Math.abs(totalBounce) > 0.0005) {
          const sx = 1.0 + totalBounce;
          const sy = 1.0 - totalBounce * 0.85;
          ctx.translate(94, anchorY);
          ctx.scale(sx, sy);
          ctx.translate(-94, -anchorY);
        }
        if ((Math.abs(gxNow) > 0.012 || Math.abs(gyNow) > 0.012) && !isLiftedNow) {
          const collarY = sheetPerched ? 162 : 146;
          ctx.translate(94 + gxNow * 1.15, collarY + gyNow * 0.65);
          ctx.rotate((gxNow * 1.35 * Math.PI) / 180);
          ctx.translate(-94, -collarY);
        }

        if (sheet) {
          let incomingAlpha = 1;
          if (activeXfProgress >= 0 && crossfadeRef.current) {
            const xf = crossfadeRef.current;
            const weights = computeOpaqueCrossfadeWeights(activeXfProgress);
            incomingAlpha = weights.incomingAlpha;
            if (weights.outgoingAlpha > 0.01) {
              ctx.save();
              ctx.globalAlpha *= weights.outgoingAlpha;
              paintCharacter(ctx, {
                sheet: xf.sheet,
                frame: xf.frame,
                frameFloat: xf.frameFloat,
                loop: xf.loop,
                clip: isUgcSkin ? null : xf.sheetName,
                perched: xf.perched,
                expression:
                  xf.sheetName.startsWith('dancing') ||
                  xf.sheetName.endsWith('_to_dancing') ||
                  castingNow
                    ? null
                    : effectiveExpression,
                faces: faceImg,
                gesture: undefined,
                amount: 0,
                steady: degraded,
                gazeX: gxNow,
                gazeY: gyNow,
                skinId: skin,
              });
              ctx.restore();
            }
          }

          if (incomingAlpha < 0.999) {
            ctx.save();
            ctx.globalAlpha *= incomingAlpha;
          }
          paintCharacter(ctx, {
            sheet,
            frame,
            frameFloat: activeFrameFloat,
            loop: sheetSpec.loop,
            clip: customSheet || isUgcSkin ? null : sheetName,
            perched: sheetPerched,
            expression: effectiveExpression,
            faces: faceImg,
            gesture: castingNow ? undefined : cue?.gesture,
            amount: castingNow ? 0 : amount,
            steady: degraded,
            gazeX: gxNow,
            gazeY: gyNow,
            skinId: skin,
          });
          if (incomingAlpha < 0.999) {
            ctx.restore();
          }

          if (!customSheet && overlayAlpha > 0.02 && !dormantEnv.hideCompanionsAndProps) {
            drawExpertPropOverlay(ctx, {
              expertId: activeExpertRef.current,
              accentHex: persona.accentHex,
              head: headAnchor,
              perched: sheetPerched,
              nowMs: now,
              alpha: overlayAlpha,
              gazeX: gxNow,
              gazeY: gyNow,
              skinId: skin,
            });
          }
        } else {
          ctx.font = '28px system-ui';
          ctx.fillStyle = persona.accentHex;
          ctx.fillText('✦', 83, anchorY - 14);
        }
        ctx.restore();
      }

      if (anyFoxVisible && !dormantEnv.hideCompanionsAndProps) {
        drawFoxSistersLayer(ctx, foxSamples, {
          perched: sheetPerched,
          rimY: sheetPerched ? 177.5 : 187.5,
          atlas: customSheet ? undefined : faceAtlas.get(FOX_SISTERS_ATLAS_URL),
        });
      }

      if (hasCopyGlow && dormantEnv.phase === 'normal') {
        const remain = (copiedGlowUntilRef.current - now) / 2600;
        drawDeliveryCheckmarkBadge(
          ctx,
          remain,
          sheetPerched,
          headAnchor.y,
          starSample.x,
          starSample.y
        );
      } else if (!customSheet || dormantEnv.phase !== 'normal') {
        drawStarCursorLayer(ctx, starSample, sheetPerched);
      }

      const alive: OverlaySparkle[] = [];
      for (const sp of sparklesRef.current) {
        sp.life += dt;
        if (sp.life >= sp.maxLife) continue;
        if (sp.gravity) sp.vy += sp.gravity * dt;
        if (sp.vRot) sp.rot = (sp.rot ?? 0) + sp.vRot * dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        if (sheetPerched && sp.y > 175.5) continue;
        const alpha = Math.sin((sp.life / sp.maxLife) * Math.PI) * 0.92;
        ctx.save();
        ctx.globalAlpha = alpha;
        if (sp.heart) {
          drawMiniHeart(ctx, sp.x + Math.sin(sp.life * 8) * 1.6, sp.y, sp.size, sp.color);
        } else if (sp.ribbon) {
          ctx.translate(sp.x, sp.y);
          ctx.rotate(sp.rot ?? 0);
          const flutter = 0.55 + 0.45 * Math.abs(Math.cos((sp.rot ?? 0) * 1.7));
          ctx.fillStyle = sp.color;
          ctx.fillRect(-sp.size * 1.15, -sp.size * 0.55 * flutter, sp.size * 2.3, sp.size * 1.1 * flutter);
        } else if (sp.star) {
          drawFourPointSparkle(ctx, sp.x, sp.y, sp.size, sp.color);
        } else {
          ctx.fillStyle = sp.color;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        alive.push(sp);
      }
      sparklesRef.current = alive;

      ctx.restore();
      rafId = requestAnimationFrame(renderLoop);
    };

    const schedule = () => {
      cancelAnimationFrame(rafId);
      if (!document.hidden) {
        lastTs = performance.now();
        rafId = requestAnimationFrame(renderLoop);
      }
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [customPack, ugcRuntime, atlas, faceAtlas, persona.accentSoftBg, persona.accentHex, skin, interactive]);

  const spatialMode = resolvePetSpatialMode(motionState, Boolean(wallPose));
  const spatialModeRef = useRef(spatialMode);
  spatialModeRef.current = spatialMode;
  const lastFallbackClickAtRef = useRef<number>(0);
  const pressScreenPosRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const isPeekingLayout = spatialMode === 'wall_perched';

  return (
    <div
      className="sena-pet-stage"
      data-skin={skin}
      style={{
        position: 'relative',
        width: LOGICAL_W,
        height: LOGICAL_H,
        userSelect: 'none',
        cursor: interactive ? 'pointer' : undefined,
      }}
      onMouseDownCapture={
        interactive
          ? (e) => {
              if (e.button === 0) {
                pressScreenPosRef.current = {
                  x: e.screenX,
                  y: e.screenY,
                  moved: false,
                };
              }
            }
          : undefined
      }
      onMouseMoveCapture={
        interactive
          ? (e) => {
              const p = pressScreenPosRef.current;
              if (p && !p.moved && Math.hypot(e.screenX - p.x, e.screenY - p.y) > 5) {
                p.moved = true;
              }
            }
          : undefined
      }
      onClick={
        interactive
          ? (e) => {
              if (
                (e.target as HTMLElement | null)?.closest?.(
                  '.sena-star-bubble-card'
                )
              ) {
                return;
              }
              const press = pressScreenPosRef.current;
              pressScreenPosRef.current = null;
              if (
                press &&
                (press.moved ||
                  shouldSuppressPostDragClick({
                    dragging: false,
                    nowMs: Date.now(),
                    lastDragEndedAtMs: 0,
                    screenDown: press,
                    screenUp: { x: e.screenX, y: e.screenY },
                    hysteresisPx: 5,
                  }))
              ) {
                return;
              }
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = e.clientX - rect.left;
              const relY = e.clientY - rect.top;
              if (onStageActivate) {
                onStageActivate({ x: relX, y: relY, altKey: e.altKey });
                return;
              }
              const { action, nextAcceptedClickAtMs } = evaluatePetClickDispatch({
                x: relX,
                y: relY,
                spatialMode: spatialModeRef.current,
                altKey: e.altKey,
                dragMovedBeyondThreshold: false,
                nowMs: Date.now(),
                lastAcceptedClickAtMs: lastFallbackClickAtRef.current,
              });
              lastFallbackClickAtRef.current = nextAcceptedClickAtMs;
              if (action.type === 'pat_head') {
                if (onTouchZone) onTouchZone('head');
                else onPatHead?.();
              } else if (action.type === 'poke_cheek') {
                if (onTouchZone) onTouchZone('cheek');
                else onPatHead?.();
              } else if (action.type === 'touch_tail') {
                if (onTouchZone) onTouchZone('tail');
                else onPatHead?.();
              } else if (action.type === 'toggle_optimizer') {
                onClickPet?.();
              }
            }
          : undefined
      }
      data-dormant={dormantRequested ? 'true' : 'false'}
    >
      {!dormantRequested && starPromptBubble && (
        <div
          style={{
            position: 'absolute',
            top: 2,
            left: 0,
            width: '100%',
            display: 'flex',
            justifyContent: 'center',
            zIndex: 15,
            pointerEvents: 'none',
          }}
        >
          <div
            ref={starCardRef}
            className="sena-star-bubble-card"
            role="dialog"
            aria-live="polite"
            data-testid="pet-star-prompt-bubble"
            onPointerEnter={() => onStarBubbleHoverChange?.(true)}
            onPointerLeave={() => onStarBubbleHoverChange?.(false)}
            onMouseEnter={() => onStarBubbleHoverChange?.(true)}
            onMouseLeave={() => onStarBubbleHoverChange?.(false)}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="sena-star-bubble-close"
              data-star-action="dismiss_later"
              aria-label={starPromptBubble.laterTip}
              title={starPromptBubble.laterTip}
              onClick={(e) => {
                e.stopPropagation();
                onStarPromptAction?.('dismiss_later');
              }}
            >
              ×
            </button>
            <div className="sena-star-bubble-text">
              {starPromptBubble.copy}
            </div>
            <div className="sena-star-bubble-actions">
              <button
                type="button"
                className="sena-star-btn-primary"
                data-star-action="open_star"
                onClick={(e) => {
                  e.stopPropagation();
                  onStarPromptAction?.('open_star');
                }}
              >
                {starPromptBubble.goLabel}
              </button>
              <button
                type="button"
                className="sena-star-btn-secondary"
                data-star-action="dismiss_forever"
                onClick={(e) => {
                  e.stopPropagation();
                  onStarPromptAction?.('dismiss_forever');
                }}
              >
                {starPromptBubble.neverLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {!dormantRequested && !starPromptBubble && whatsNewBubble && (
        <div
          style={{
            position: 'absolute',
            top: 2,
            left: 0,
            width: '100%',
            display: 'flex',
            justifyContent: 'center',
            zIndex: 15,
            pointerEvents: 'none',
          }}
        >
          <div
            ref={starCardRef}
            className="sena-star-bubble-card sena-whats-new-pet-card"
            role="dialog"
            aria-live="polite"
            data-testid="pet-whats-new-bubble"
            onPointerEnter={() => onStarBubbleHoverChange?.(true)}
            onPointerLeave={() => onStarBubbleHoverChange?.(false)}
            onMouseEnter={() => onStarBubbleHoverChange?.(true)}
            onMouseLeave={() => onStarBubbleHoverChange?.(false)}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="sena-star-bubble-close"
              data-whats-new-action="dismiss_whats_new"
              aria-label={whatsNewBubble.dismissTip}
              title={whatsNewBubble.dismissTip}
              onClick={(e) => {
                e.stopPropagation();
                onWhatsNewAction?.('dismiss_whats_new');
              }}
            >
              ×
            </button>
            <div className="sena-star-bubble-text">
              {whatsNewBubble.copy}
            </div>
            <div className="sena-star-bubble-actions">
              <button
                type="button"
                className="sena-star-btn-primary"
                data-whats-new-action="open_whats_new"
                onClick={(e) => {
                  e.stopPropagation();
                  onWhatsNewAction?.('open_whats_new');
                }}
              >
                {whatsNewBubble.openLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {!dormantRequested && !starPromptBubble && !whatsNewBubble && bubbleText && (
        <div
          style={{
            position: 'absolute',
            top: magicBubbleInteractive ? (isPeekingLayout ? 4 : 2) : 2,
            left: 0,
            width: '100%',
            height: magicBubbleInteractive ? 42 : 68,
            display: 'flex',
            flexDirection: 'column',
            zIndex: 12,
            pointerEvents: 'none',
          }}
        >
          <div
            role={magicBubbleInteractive ? 'button' : 'status'}
            onMouseDown={
              magicBubbleInteractive
                ? (e) => {
                    e.stopPropagation();
                  }
                : undefined
            }
            onClick={
              magicBubbleInteractive
                ? (e) => {
                    e.stopPropagation();
                    onMagicBubbleClick?.();
                  }
                : undefined
            }
            style={{
              position: 'relative',
              marginTop: !magicBubbleInteractive && isPeekingLayout ? 'auto' : 0,
              flexShrink: 0,
              left: '50%',
              transform: 'translateX(-50%)',
              width: 'max-content',
              maxWidth: 174,
              boxSizing: 'border-box',
              overflowWrap: 'anywhere',
              textAlign: 'center',
              lineHeight: 1.24,
              background: magicBubbleInteractive
                ? 'linear-gradient(135deg, rgba(255, 253, 245, 0.98), rgba(240, 249, 255, 0.98))'
                : 'rgba(255, 253, 249, 0.96)',
              border: magicBubbleInteractive
                ? '1.3px solid rgba(56, 189, 248, 0.72)'
                : `1.2px solid ${persona.accentBorder}`,
              borderRadius: 14,
              padding: '3.5px 9px',
              fontSize: 10.5,
              fontWeight: 650,
              color: '#1E293B',
              boxShadow: magicBubbleInteractive
                ? '0 6px 18px rgba(14, 165, 233, 0.22)'
                : '0 6px 16px rgba(15, 23, 42, 0.14)',
              animation: 'senaBubbleFadeIn 200ms ease-out',
              pointerEvents: magicBubbleInteractive ? 'auto' : 'none',
              cursor: magicBubbleInteractive ? 'pointer' : 'default',
            }}
          >
            {bubbleText}
          </div>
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
            left: isPeekingLayout ? 34 : 42,
            top: isPeekingLayout ? 42 : 22,
            width: isPeekingLayout ? 118 : 104,
            height: isPeekingLayout ? 135 : 180,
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
