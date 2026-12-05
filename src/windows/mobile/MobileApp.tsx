import React, { useCallback, useEffect, useState } from 'react';
import { Sparkles, Smartphone, ChevronUp, ChevronDown } from 'lucide-react';
import { usePetSkin } from '../../companion/usePetSkin';
import { SenaCharacter } from '../../components/SenaCharacter';
import { PromptOptimizerPanel } from '../../components/PromptOptimizerPanel';
import { petBridge } from '../../shared/bridge';
import { I18N_DICT, loadAppLocale } from '../../shared/i18n';
import {
  type AndroidRuntimeStatus,
  fetchAndroidRuntimeStatus,
  openAndroidImeSettings,
  requestAndroidOverlayPermission,
  resolveMobileStageLayout,
  setAndroidFloatingBadgeEnabled,
  sharePromptCrossPlatform,
  showAndroidImePicker,
} from '../../shared/mobilePlatform';
import type {
  AppLocale,
  ExpertId,
  PetMotionState,
  PetParticleBurst,
  PetTouchZone,
} from '../../shared/types';

export const MobileApp: React.FC = () => {
  const [locale, setLocale] = useState<AppLocale>(() => loadAppLocale());
  const t = I18N_DICT[locale];
  const { skin } = usePetSkin();

  const [activeExpert, setActiveExpert] =
    useState<ExpertId>('software_architect');
  const [motionState, setMotionState] = useState<PetMotionState>('peeking');
  const [stageBubble, setStageBubble] = useState<string>(() =>
    locale === 'en'
      ? 'Tap me anytime — ready to polish prompts on mobile ✦'
      : '点我互动～已适配手机划词、悬浮星芒与伴写键盘 ✦'
  );
  const [particleBurst, setParticleBurst] = useState<PetParticleBurst | null>(
    null
  );
  const [copiedPulseSeq, setCopiedPulseSeq] = useState<number>(0);
  const [impulseSeq, setImpulseSeq] = useState<number>(0);

  const [stageLayout, setStageLayout] = useState(() =>
    resolveMobileStageLayout({
      layoutViewportHeight:
        typeof window !== 'undefined' ? window.innerHeight : 844,
      visualViewportHeight:
        typeof window !== 'undefined'
          ? window.visualViewport?.height ?? window.innerHeight
          : 844,
    })
  );

  const [androidStatus, setAndroidStatus] = useState<AndroidRuntimeStatus>(() =>
    fetchAndroidRuntimeStatus()
  );
  const [showQuickHub, setShowQuickHub] = useState<boolean>(false);
  const [sandboxSample, setSandboxSample] = useState<string>(
    '帮我写一个手机端高并发秒杀接口方案 要防超卖和幂等'
  );
  const [initialSharedDraft, setInitialSharedDraft] = useState<string>('');

  const refreshAndroidStatus = useCallback(() => {
    setAndroidStatus(fetchAndroidRuntimeStatus());
  }, []);

  useEffect(() => {
    refreshAndroidStatus();
    const onFocus = () => refreshAndroidStatus();
    const onVis = () => {
      if (!document.hidden) refreshAndroidStatus();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);

    // 支持 URL 查询参数 ?draft=... 由外部 Intent 带入待优化草稿
    const params = new URLSearchParams(window.location.search);
    const draft = params.get('draft');
    if (draft && draft.trim()) {
      setInitialSharedDraft(draft.trim());
    }

    // 监听 Android 原生层注入的外部文本事件
    const onNativeDraft = (ev: Event) => {
      const detail = (ev as CustomEvent<{ text?: string }>).detail;
      if (detail?.text?.trim()) {
        setInitialSharedDraft(detail.text.trim());
      }
    };
    window.addEventListener('sena:android-incoming-draft', onNativeDraft);

    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('sena:android-incoming-draft', onNativeDraft);
    };
  }, [refreshAndroidStatus]);

  useEffect(() => {
    const baseHeight = window.innerHeight || 844;
    const updateViewport = () => {
      const visH = window.visualViewport?.height ?? window.innerHeight;
      setStageLayout(
        resolveMobileStageLayout({
          layoutViewportHeight: Math.max(baseHeight, window.innerHeight),
          visualViewportHeight: visH,
        })
      );
    };
    window.visualViewport?.addEventListener('resize', updateViewport);
    window.addEventListener('resize', updateViewport);
    return () => {
      window.visualViewport?.removeEventListener('resize', updateViewport);
      window.removeEventListener('resize', updateViewport);
    };
  }, []);

  useEffect(() => {
    return petBridge.subscribe((msg) => {
      if (msg.type === 'LOCALE_CHANGED' && msg.locale) {
        setLocale(msg.locale);
      } else if (msg.type === 'OPTIMIZER_ROLE_CHANGED' && msg.activeExpert) {
        setActiveExpert(msg.activeExpert);
        setImpulseSeq((s) => s + 1);
      }
    });
  }, []);

  const handleTouchPet = (zone: PetTouchZone) => {
    setImpulseSeq((s) => s + 1);
    setParticleBurst((prev) => ({
      kind: zone === 'cheek' ? 'blush' : zone === 'tail' ? 'tail_star' : 'heart',
      seq: (prev?.seq ?? 0) + 1,
    }));
    setStageBubble(
      zone === 'cheek'
        ? t.bubblePokeCheek
        : zone === 'tail'
          ? t.bubbleTouchTail
          : t.bubblePat
    );
  };

  const handleToggleFloatingBadge = () => {
    if (!androidStatus.overlayPermissionGranted) {
      requestAndroidOverlayPermission();
      return;
    }
    const next = !androidStatus.floatingBadgeActive;
    setAndroidFloatingBadgeEnabled(next);
    window.setTimeout(refreshAndroidStatus, 180);
  };

  const isEn = locale === 'en';

  return (
    <main className="sena-mobile-app-shell">
      {/* 1. 三级自适应星奈扒沿伴侣舞台（软键盘弹出时自动收拢至 42px 窄条防遮挡） */}
      <section
        className={`sena-mobile-stage-card ${
          stageLayout.keyboardOpen ? 'is-compact' : ''
        }`}
        aria-label="星奈伴侣状态栏"
      >
        <div className="sena-mobile-avatar-viewport">
          <div
            className="sena-mobile-avatar-scaler"
            style={{
              transform: `scale(${stageLayout.characterScale}) translateY(${
                stageLayout.keyboardOpen ? '28px' : '16px'
              })`,
            }}
          >
            <SenaCharacter
              skin={skin}
              motionState={motionState}
              activeExpert={activeExpert}
              expertShowcase={true}
              copiedPulseSeq={copiedPulseSeq}
              impulseSeq={impulseSeq}
              particleBurst={particleBurst}
              onTouchZone={handleTouchPet}
              onClickPet={() => handleTouchPet('head')}
            />
          </div>
        </div>

        <div className="sena-mobile-stage-copy">
          <div className="sena-mobile-stage-bubble">{stageBubble}</div>
          {!stageLayout.keyboardOpen && (
            <div className="sena-mobile-stage-sub">
              {isEn
                ? '劃詞選單 · Floating Star · Peeking AI Keyboard'
                : '支持长按划词原地改写 · 贴边悬浮星芒 · 扒沿伴写键盘'}
            </div>
          )}
        </div>

        <button
          type="button"
          className="sena-mobile-hub-toggle"
          onClick={() => {
            refreshAndroidStatus();
            setShowQuickHub((v) => !v);
          }}
        >
          <Smartphone size={13} />
          <span>{isEn ? 'Quick Modes' : '跨应用联动'}</span>
          {showQuickHub ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>
      </section>

      {/* 2. Android 三大跨应用「一键优化」控制台 */}
      {showQuickHub && (
        <section className="sena-mobile-hub-card">
          <div className="sena-mobile-hub-head">
            <span className="sena-mobile-hub-title">
              <Sparkles
                size={13}
                style={{ verticalAlign: '-2px', marginRight: 5 }}
              />
              {isEn
                ? 'Cross-App 1-Tap Optimization Modes'
                : '安卓跨应用「快速一键优化」三通道'}
            </span>
            <span className="sena-version-pill is-subtle">
              {androidStatus.rustCoreLoaded ? 'Rust JNI ✓' : 'Hybrid Core'}
            </span>
          </div>

          {/* 通道 1：ACTION_PROCESS_TEXT 划词菜单原地替换 */}
          <div className="sena-mobile-hub-item">
            <div className="sena-mobile-hub-item-copy">
              <span className="sena-mobile-hub-item-name">
                {isEn
                  ? '① Text Selection Menu (Zero Permission)'
                  : '① 系统划词菜单「✦ 星奈优化」（零权限即用）'}
              </span>
              <span className="sena-mobile-hub-item-desc">
                {isEn
                  ? 'Select text in any app input box and tap "✦ Sena Optimize" to replace in place.'
                  : '在微信/豆包/浏览器任意输入框全选草稿，点弹出菜单「✦ 星奈优化」直接原地替换。'}
              </span>
            </div>
            <span className="sena-ax-ok-badge">
              {isEn ? 'Ready' : '默认就绪'}
            </span>
          </div>

          <input
            type="text"
            value={sandboxSample}
            onChange={(e) => setSandboxSample(e.target.value)}
            className="sena-mobile-sandbox-input"
            aria-label="划词原地替换测试输入框"
          />

          {/* 通道 2：44dp 贴边星芒悬浮微章 */}
          <div className="sena-mobile-hub-item">
            <div className="sena-mobile-hub-item-copy">
              <span className="sena-mobile-hub-item-name">
                {isEn
                  ? '② 44dp Edge-Tucked Floating Star Badge'
                  : '② 44dp 贴边磁吸星芒悬浮微章'}
              </span>
              <span className="sena-mobile-hub-item-desc">
                {isEn
                  ? 'Half-tucks to screen edge after 3s idle without stealing focus; tap for instant mini sheet.'
                  : '平时半隐贴边不挡视野、不抢键盘焦点，点一下即弹迷你快改抽屉（密码界面自动避让）。'}
              </span>
            </div>
            <div className="sena-mobile-hub-actions">
              <button
                type="button"
                className={`sena-mini-btn ${
                  androidStatus.floatingBadgeActive ? 'is-primary' : ''
                }`}
                onClick={handleToggleFloatingBadge}
              >
                {!androidStatus.overlayPermissionGranted
                  ? isEn
                    ? 'Grant Overlay'
                    : '授权悬浮窗'
                  : androidStatus.floatingBadgeActive
                    ? isEn
                      ? 'Active ✓'
                      : '已开启 ✓'
                    : isEn
                      ? 'Enable'
                      : '开启微章'}
              </button>
            </div>
          </div>

          {/* 通道 3：48dp 扒沿探头星奈 AI 伴写辅助键盘 */}
          <div className="sena-mobile-hub-item">
            <div className="sena-mobile-hub-item-copy">
              <span className="sena-mobile-hub-item-name">
                {isEn
                  ? '③ 48dp Peeking AI Companion Keyboard'
                  : '③ 48dp 扒沿探头「星奈 AI 伴写键盘」'}
              </span>
              <span className="sena-mobile-hub-item-desc">
                {isEn
                  ? 'Reads focused input via InputConnection, rewrites in place with 8s 1-tap Undo & quick IME switch.'
                  : '自动感知任意输入框，点顶栏「✦ 一键优化」原地改写并带 8 秒撤回，支持一键切回原输入法或语音输入。'}
              </span>
            </div>
            <div className="sena-mobile-hub-actions">
              {!androidStatus.imeEnabled ? (
                <button
                  type="button"
                  className="sena-mini-btn"
                  onClick={openAndroidImeSettings}
                >
                  {isEn ? 'Enable IME' : '去启用键盘'}
                </button>
              ) : (
                <button
                  type="button"
                  className={`sena-mini-btn ${
                    androidStatus.imeSelected ? 'is-primary' : ''
                  }`}
                  onClick={showAndroidImePicker}
                >
                  {androidStatus.imeSelected
                    ? isEn
                      ? 'In Use ✓'
                      : '当前使用 ✓'
                    : isEn
                      ? 'Switch IME'
                      : '切换体验'}
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* 3. 完整复用的专业提示词优化核心面板（移动端响应式触控模式） */}
      <PromptOptimizerPanel
        mobileMode={true}
        pointerSide="none"
        pinned={true}
        initialDraftText={initialSharedDraft}
        onTogglePin={() => {}}
        onClose={() => {}}
        onThinkingStart={(expertId) => {
          setActiveExpert(expertId);
          setMotionState('thinking');
          setStageBubble(t.bubbleThinking);
        }}
        onOptimizeDone={(expertId) => {
          setActiveExpert(expertId);
          setMotionState('happy');
          setCopiedPulseSeq((n) => n + 1);
          setParticleBurst((prev) => ({
            kind: 'confetti',
            seq: (prev?.seq ?? 0) + 1,
          }));
          setStageBubble(t.bubbleDone);
          window.setTimeout(() => setMotionState('peeking'), 2400);
        }}
        onPromptCopied={() => {
          setCopiedPulseSeq((n) => n + 1);
          setStageBubble(t.bubbleCopiedPrompt);
        }}
        onSharePrompt={(txt) => {
          void sharePromptCrossPlatform(txt);
        }}
      />
    </main>
  );
};
