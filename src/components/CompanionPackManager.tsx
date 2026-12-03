import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Download,
  Eye,
  EyeOff,
  Plus,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  EMOTIONS,
  TIMING_GROUPS,
} from '../companion/contracts';
import type {
  CompanionCustomOverlay,
  Emotion,
  PinnedLineFrequency,
  SynthesizedCompanionBundle,
  TimingGroupId,
  UserPinnedLine,
} from '../companion/contracts';
import {
  parseExternalTonePack,
  USER_SELECTABLE_BUILTIN_PACKS,
} from '../companion/packs';
import {
  deleteCompanionPack,
  importCompanionPack,
  resetCompanionOverlay,
  saveCompanionOverlay,
} from '../companion/preferences';
import {
  isSafePlainPhrase,
  TIMING_GROUP_SCENES,
} from '../companion/synthesizer';
import type { UiDictionary } from '../shared/i18n';

interface CompanionPackManagerProps {
  bundle: SynthesizedCompanionBundle;
  locale: 'zh-CN' | 'en';
  t: UiDictionary;
  onBack: () => void;
}

const TIMING_LABELS: Record<TimingGroupId, Record<'zh-CN' | 'en', string>> = {
  arrival_leave: { 'zh-CN': '初见 / 离开', en: 'Arrive / Leave' },
  typing_flow: { 'zh-CN': '打字连击中', en: 'Typing Flow' },
  pause_think: { 'zh-CN': '停笔思考时', en: 'Pause & Idle' },
  break_care: { 'zh-CN': '久坐休息提醒', en: 'Break Care' },
  late_night: { 'zh-CN': '深夜陪伴', en: 'Late Night' },
};

const FREQ_LABELS: Record<PinnedLineFrequency, Record<'zh-CN' | 'en', string>> = {
  occasional: { 'zh-CN': '偶发', en: 'Light' },
  normal: { 'zh-CN': '常驻', en: 'Normal' },
  signature: { 'zh-CN': '高频金句', en: 'Frequent' },
};

export const CompanionPackManager: React.FC<CompanionPackManagerProps> = ({
  bundle,
  locale,
  t,
  onBack,
}) => {
  const isEn = locale === 'en';
  const { overlay, config, externalPacks, quarantined } = bundle;

  const [draftLine, setDraftLine] = useState('');
  const [draftTiming, setDraftTiming] = useState<TimingGroupId>('typing_flow');
  const [draftEmotion, setDraftEmotion] = useState<Emotion>('calm');
  const [draftFreq, setDraftFreq] = useState<PinnedLineFrequency>('normal');
  const [lineError, setLineError] = useState<string | null>(null);
  const [packFeedback, setPackFeedback] = useState<string | null>(null);

  const [filterGroup, setFilterGroup] = useState<'all' | TimingGroupId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const maxInputChars = isEn ? 140 : 64;
  const draftLen = Array.from(draftLine.trim()).length;

  const commitOverlay = async (next: CompanionCustomOverlay) => {
    await saveCompanionOverlay(next);
  };

  const togglePack = (packId: string) => {
    const exists = overlay.activePackIds.includes(packId);
    const activePackIds = exists
      ? overlay.activePackIds.filter((id) => id !== packId)
      : [...overlay.activePackIds, packId];
    void commitOverlay({ ...overlay, activePackIds });
  };

  const handleAddPinnedLine = () => {
    const clean = draftLine.trim();
    if (!clean) {
      setLineError(
        isEn ? 'Please enter a dialogue line first.' : '请先输入一句专属台词～'
      );
      return;
    }
    if (!isSafePlainPhrase(clean, maxInputChars)) {
      setLineError(
        isEn
          ? `Plain text up to ${maxInputChars} chars without URLs or HTML tags.`
          : `限 ${maxInputChars} 字以内纯文本，不支持网址链接或代码标签`
      );
      return;
    }
    const nextPin: UserPinnedLine = {
      id: `user.pin_${Date.now().toString(36)}`,
      text: clean,
      timingGroup: draftTiming,
      emotion: draftEmotion,
      frequency: draftFreq,
      enabled: true,
    };
    setDraftLine('');
    setLineError(null);
    void commitOverlay({
      ...overlay,
      pinnedLines: [nextPin, ...overlay.pinnedLines],
    });
  };

  const handleDeletePinnedLine = (id: string) => {
    void commitOverlay({
      ...overlay,
      pinnedLines: overlay.pinnedLines.filter((p) => p.id !== id),
    });
  };

  const handleToggleStarLine = (id: string) => {
    const starred = overlay.starredLineIds.includes(id);
    const starredLineIds = starred
      ? overlay.starredLineIds.filter((x) => x !== id)
      : [...overlay.starredLineIds, id];
    void commitOverlay({ ...overlay, starredLineIds });
  };

  const handleToggleMuteLine = (id: string) => {
    const muted = overlay.mutedLineIds.includes(id);
    const mutedLineIds = muted
      ? overlay.mutedLineIds.filter((x) => x !== id)
      : [...overlay.mutedLineIds, id];
    void commitOverlay({ ...overlay, mutedLineIds });
  };

  const handleClearMuted = () => {
    void commitOverlay({ ...overlay, mutedLineIds: [] });
  };

  const handleImportPackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const content = await file.text();
      const check = parseExternalTonePack(content, file.name);
      if (!check.pack) {
        setPackFeedback(
          isEn
            ? `Invalid .senapack.json: ${check.quarantined[0]?.reason ?? 'format error'}`
            : `词包格式校验未通过：${check.quarantined[0]?.reason ?? '请检查 senapack-v1 字段'}`
        );
        return;
      }
      const safeStem = check.pack.id.replace(/[^A-Za-z0-9._-]/g, '_');
      await importCompanionPack(`${safeStem}.senapack.json`, content);
      if (!overlay.activePackIds.includes(check.pack.id)) {
        await commitOverlay({
          ...overlay,
          activePackIds: [...overlay.activePackIds, check.pack.id],
        });
      }
      setPackFeedback(
        isEn
          ? `Imported "${check.pack.name.en}" (${check.pack.dialogue.length} lines)`
          : `已导入并启用「${check.pack.name['zh-CN']}」（${check.pack.dialogue.length} 句）`
      );
    } catch (err) {
      setPackFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportCustomPack = () => {
    const exportPayload = {
      format: 'senapack-v1',
      id: 'pack.my_sena_lines',
      name: {
        'zh-CN': '我的星奈专属词包',
        en: 'My Custom Sena Tone Pack',
      },
      dialogue: overlay.pinnedLines.map((pin, idx) => ({
        id: pin.id || `custom.line_${idx + 1}`,
        scenes: pin.scenes ?? TIMING_GROUP_SCENES[pin.timingGroup],
        emotions: [pin.emotion],
        text: pin.text,
        weight: pin.frequency === 'signature' ? 2.0 : 1.4,
      })),
    };
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'my_sena_lines.senapack.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFactoryReset = async () => {
    await resetCompanionOverlay();
    setPackFeedback(
      isEn
        ? 'Restored default persona & backed up custom lines.'
        : '已恢复默认陪伴设定（原自定义项已自动备份）'
    );
  };

  const filteredPool = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const groupScenes =
      filterGroup === 'all' ? null : new Set(TIMING_GROUP_SCENES[filterGroup]);

    return config.dialogue.filter((item) => {
      if (groupScenes && !item.scenes.some((s) => groupScenes.has(s))) {
        return false;
      }
      if (!q) return true;
      return (
        item.text[locale].toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [config.dialogue, filterGroup, searchQuery, locale]);

  return (
    <section className="sena-settings-card sena-pack-manager">
      <div className="sena-settings-card-head">
        <button type="button" className="sena-back-pill" onClick={onBack}>
          <ArrowLeft size={11} />
          <span>{isEn ? 'Back' : '返回陪伴设置'}</span>
        </button>

        <div className="sena-inline-btn-group">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => void handleImportPackFile(e)}
          />
          <button
            type="button"
            className="sena-mini-pill-btn"
            onClick={() => fileInputRef.current?.click()}
            title={isEn ? 'Import .senapack.json' : '导入 .senapack.json 词包'}
          >
            <Upload size={10} />
            <span>{isEn ? 'Import' : '导入词包'}</span>
          </button>
          <button
            type="button"
            className="sena-mini-pill-btn"
            onClick={handleExportCustomPack}
            title={isEn ? 'Export custom lines as .senapack.json' : '导出自建金句为分享词包'}
          >
            <Download size={10} />
            <span>{isEn ? 'Export' : '导出分享'}</span>
          </button>
        </div>
      </div>

      {quarantined.length > 0 && (
        <div className="sena-fidelity-bar" role="status">
          <div className="sena-fidelity-copy">
            <AlertTriangle size={12} className="sena-fidelity-icon" />
            <span>
              {isEn
                ? `Skipped ${quarantined.length} malformed pack line(s); valid lines remain active.`
                : `已自动隔离 ${quarantined.length} 条格式异常词条，其余台词正常生效`}
            </span>
          </div>
        </div>
      )}

      {packFeedback && (
        <div className="sena-pack-feedback-bar" role="status">
          <span>{packFeedback}</span>
          <button
            type="button"
            className="sena-song-search-clear"
            onClick={() => setPackFeedback(null)}
            aria-label={t.clearBtn}
          >
            <X size={10} />
          </button>
        </div>
      )}

      {/* 1. 可挂载主题词包区 */}
      <div className="sena-pack-section">
        <div className="sena-skin-picker-head">
          <span className="sena-sub-heading">
            {isEn ? 'Mountable Tone & Theme Packs' : '可叠加主题与场景词包'}
          </span>
          <span className="sena-helper-note">
            {isEn ? 'Multi-select to enrich active lines' : '可多选混搭，高优混入抽样池'}
          </span>
        </div>

        <div className="sena-pack-grid">
          {USER_SELECTABLE_BUILTIN_PACKS.map((pack) => {
            const mounted = overlay.activePackIds.includes(pack.id);
            return (
              <button
                key={pack.id}
                type="button"
                aria-pressed={mounted}
                className={`sena-pack-chip-card${mounted ? ' is-active' : ''}`}
                onClick={() => togglePack(pack.id)}
              >
                <div className="sena-pack-chip-top">
                  <span className="sena-pack-chip-title">
                    {pack.name[locale]}
                  </span>
                  <span className="sena-pack-count-pill">
                    {mounted ? '✓ ' : '+ '}
                    {pack.dialogue.length}
                  </span>
                </div>
                {pack.description && (
                  <span className="sena-pack-chip-desc">
                    {pack.description[locale]}
                  </span>
                )}
              </button>
            );
          })}

          {externalPacks.map((pack, idx) => {
            const mounted = overlay.activePackIds.includes(pack.id);
            const extFilename = `${pack.id.replace(/[^A-Za-z0-9._-]/g, '_')}.senapack.json`;
            return (
              <div
                key={`${pack.id}_${idx}`}
                className={`sena-pack-chip-card is-external${mounted ? ' is-active' : ''}`}
              >
                <div className="sena-pack-chip-top">
                  <button
                    type="button"
                    className="sena-pack-ext-toggle"
                    onClick={() => togglePack(pack.id)}
                  >
                    <span className="sena-pack-chip-title">
                      {pack.name[locale]}
                    </span>
                    <span className="sena-pack-count-pill">
                      {mounted ? '✓ ' : '+ '}
                      {pack.dialogue.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="sena-icon-mini-danger"
                    title={isEn ? 'Remove imported pack' : '移除外部词包'}
                    onClick={() => void deleteCompanionPack(extFilename)}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. 我的专属金句速填器（免双语，回车即存） */}
      <div className="sena-custom-line-composer">
        <div className="sena-skin-picker-head">
          <span className="sena-sub-heading">
            {isEn ? 'Add My Pinned Line' : '添加我的专属金句'}
          </span>
          <span className="sena-helper-note">
            {draftLen}/{maxInputChars}
          </span>
        </div>

        <div className="sena-shortcut-controls">
          <input
            type="text"
            value={draftLine}
            maxLength={maxInputChars}
            onChange={(e) => {
              setDraftLine(e.target.value);
              if (lineError) setLineError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddPinnedLine();
              }
            }}
            placeholder={
              isEn
                ? 'Write a custom line (single language OK)…'
                : '输入想让星奈对你说的话（支持单语直接生效）…'
            }
            className="sena-text-input"
          />
          <button
            type="button"
            className="sena-mini-btn is-primary"
            onClick={handleAddPinnedLine}
          >
            <Plus size={11} />
            <span>{isEn ? 'Add' : '添加'}</span>
          </button>
        </div>

        <div className="sena-composer-options-row">
          <select
            aria-label={isEn ? 'Trigger timing' : '触发时机'}
            value={draftTiming}
            onChange={(e) => setDraftTiming(e.target.value as TimingGroupId)}
            className="sena-text-input sena-compact-select"
          >
            {TIMING_GROUPS.map((grp) => (
              <option key={grp} value={grp}>
                {TIMING_LABELS[grp][locale]}
              </option>
            ))}
          </select>

          <select
            aria-label={t.companionPreview.expression}
            value={draftEmotion}
            onChange={(e) => setDraftEmotion(e.target.value as Emotion)}
            className="sena-text-input sena-compact-select"
          >
            {EMOTIONS.map((em) => (
              <option key={em} value={em}>
                {t.companionPreview.emotions[em]}
              </option>
            ))}
          </select>

          <select
            aria-label={isEn ? 'Frequency' : '出现频率'}
            value={draftFreq}
            onChange={(e) => setDraftFreq(e.target.value as PinnedLineFrequency)}
            className="sena-text-input sena-compact-select"
          >
            {(['occasional', 'normal', 'signature'] as PinnedLineFrequency[]).map(
              (fq) => (
                <option key={fq} value={fq}>
                  {FREQ_LABELS[fq][locale]}
                </option>
              )
            )}
          </select>
        </div>

        {lineError && (
          <span className="sena-inline-field-err" role="alert">
            {lineError}
          </span>
        )}
      </div>

      {/* 3. 当前生效词池浏览、星标加权与单句屏蔽 */}
      <div className="sena-pack-section">
        <div className="sena-skin-picker-head">
          <span className="sena-sub-heading">
            {isEn
              ? `Active Pool (${filteredPool.length})`
              : `当前生效台词池（${filteredPool.length} 句）`}
          </span>
          {overlay.mutedLineIds.length > 0 && (
            <button
              type="button"
              className="sena-text-link"
              onClick={handleClearMuted}
            >
              <Eye size={11} />
              <span>
                {isEn
                  ? `Unmute ${overlay.mutedLineIds.length}`
                  : `恢复已屏蔽(${overlay.mutedLineIds.length})`}
              </span>
            </button>
          )}
        </div>

        <div className="sena-song-search-box">
          <Search size={12} className="sena-song-search-icon" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isEn ? 'Filter active lines…' : '搜台词关键字快速筛选 / 屏蔽…'
            }
            className="sena-song-search-input"
          />
          {searchQuery && (
            <button
              type="button"
              className="sena-song-search-clear"
              onClick={() => setSearchQuery('')}
              aria-label={t.clearBtn}
            >
              <X size={10} />
            </button>
          )}
        </div>

        <div className="sena-song-cat-row">
          <button
            type="button"
            className={`sena-song-cat-chip${filterGroup === 'all' ? ' is-active' : ''}`}
            onClick={() => setFilterGroup('all')}
          >
            {isEn ? 'All' : '全部'}
          </button>
          {TIMING_GROUPS.map((grp) => (
            <button
              key={grp}
              type="button"
              className={`sena-song-cat-chip${filterGroup === grp ? ' is-active' : ''}`}
              onClick={() => setFilterGroup(grp)}
            >
              {TIMING_LABELS[grp][locale]}
            </button>
          ))}
        </div>

        <div className="sena-dialogue-pool-list">
          {filteredPool.slice(0, 60).map((item) => {
            const isUserPin = overlay.pinnedLines.some((p) => p.id === item.id);
            const isStarred = overlay.starredLineIds.includes(item.id);
            return (
              <div key={item.id} className="sena-dialogue-pool-row">
                <div className="sena-dialogue-pool-copy">
                  {isUserPin && (
                    <span className="sena-pin-tag">
                      {isEn ? 'Mine' : '自建'}
                    </span>
                  )}
                  <span className="sena-dialogue-pool-text">
                    {item.text[locale]}
                  </span>
                </div>
                <div className="sena-dialogue-pool-actions">
                  <button
                    type="button"
                    className={`sena-line-icon-btn${isStarred ? ' is-starred' : ''}`}
                    title={
                      isEn ? 'Boost weight 1.5x' : '星标偏爱（提高 1.5 倍出现率）'
                    }
                    onClick={() => handleToggleStarLine(item.id)}
                  >
                    <Star size={11} />
                  </button>
                  {isUserPin ? (
                    <button
                      type="button"
                      className="sena-line-icon-btn is-danger"
                      title={t.deleteRoleBtn}
                      onClick={() => handleDeletePinnedLine(item.id)}
                    >
                      <Trash2 size={11} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="sena-line-icon-btn"
                      title={isEn ? 'Mute this line' : '不再说这句'}
                      onClick={() => handleToggleMuteLine(item.id)}
                    >
                      <EyeOff size={11} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="sena-pack-footer">
        <button
          type="button"
          className="sena-text-link is-danger"
          onClick={() => void handleFactoryReset()}
        >
          <RotateCcw size={11} />
          <span>
            {isEn
              ? 'Reset all persona customizations (auto-backup)'
              : '恢复默认陪伴设定（自动备份自建金句）'}
          </span>
        </button>
      </div>
    </section>
  );
};
