import { constraintChanges } from './constraintAudit.ts';

export type TriageMode = 'auto' | 'on' | 'off';

export type ExemptReason =
  | 'short_clear'
  | 'proofread_or_translate'
  | 'code_or_regex_heavy'
  | 'style_mimicry'
  | 'oversized';

export type TriageTriggerSignal =
  | 'oral_self_correction'
  | 'unpunctuated_asr_stream'
  | 'glued_stack_and_prose'
  | 'manual_forced';

export interface PreprocessReport {
  losslessText: string;
  chaosScore: number;
  exemptReason: ExemptReason | null;
  triggerSignals: TriageTriggerSignal[];
  enableInlineTriage: boolean;
  mustKeepTokens: string[];
  excludeGenerativeMediaInAuto: boolean;
}

export interface ParsedTriageMeta {
  intent: string;
  ambiguities: string | null;
}

const MAX_MUST_KEEP_TOKENS = 16;

const ORAL_CORRECTION_PATTERNS_ZH = [
  '不对应该是',
  '不对，应该是',
  '不对改成',
  '不对，改成',
  '不对换成',
  '不对，换成',
  '不对我是说',
  '说错了应该是',
  '刚才说错了',
  '前面说错了',
  '算了改成',
  '算了，改成',
  '算了换成',
  '算了，换成',
  '算了不用',
  '更正一下',
  '哦不对',
  '啊不对',
];

const ORAL_CORRECTION_PATTERNS_EN = [
  'wait no ',
  'wait, no',
  'no wait,',
  'actually no,',
  'scratch that',
  'nevermind use ',
  'never mind, use ',
  'never mind use ',
  'i mean use ',
  'correction:',
];

const PROOFREAD_OR_TRANSLATE_PATTERNS = [
  '找错',
  '错别字',
  '纠错',
  '语病',
  '修改病句',
  '校对',
  '润色以下',
  '逐字翻译',
  '直译',
  '翻译成',
  '翻译以下',
  'proofread',
  'fix typos',
  'spot typos',
  'grammar check',
  'check grammar',
  'translate verbatim',
  'literal translation',
  'translate the following',
];

const STYLE_MIMICRY_PATTERNS = [
  '模仿文风',
  '保留口语',
  '按原话',
  '方言',
  '谐音梗',
  '押韵',
  '写一首诗',
  '七言绝句',
  '五言律诗',
  'rap歌词',
  'keep exact tone',
  'mimic the style',
  'preserve slang',
];

const STACK_LOG_MARKERS = [
  'traceback (most recent',
  'panicked at',
  'exception in thread',
  'error[e0',
  'caused by:',
  'syntaxerror:',
  'typeerror:',
  'referenceerror:',
  'at async ',
  'npm err!',
  'cargo error',
];

const STOP_TOKENS = new Set([
  'http',
  'https',
  'true',
  'false',
  'null',
  'none',
  'todo',
  'json',
  'bash',
  'text',
  'rust',
  'html',
]);

function isDisallowedControlChar(code: number): boolean {
  if (code === 0x09 || code === 0x0a) return false;
  if (code >= 0x00 && code <= 0x1f) return true;
  if (code === 0x7f) return true;
  if (code >= 0x200b && code <= 0x200d) return true;
  if (code === 0xfeff) return true;
  return false;
}

/**
 * Stage 0: 本地零损耗确定性规整（< 1ms 纯函数，零语义改写）
 * - 清理零宽字符与非法控制字节，统一 CRLF -> LF
 * - 代码块围栏内部 100% 原样保留缩进与符号
 * - 代码块围栏外部自动切分粘连在文字末尾的 ``` 围栏，并折叠 >=4 连续空行
 */
export function sanitizeLosslessInput(raw: string): string {
  if (!raw) return '';

  let cleaned = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '\r') {
      if (raw[i + 1] === '\n') continue;
      cleaned += '\n';
      continue;
    }
    const code = ch.charCodeAt(0);
    if (isDisallowedControlChar(code)) continue;
    cleaned += ch;
  }

  const rawLines = cleaned.split('\n');
  const outLines: string[] = [];
  let inFence = false;
  let blankStreak = 0;

  for (const line of rawLines) {
    const trimmedStart = line.trimStart();
    if (trimmedStart.startsWith('```') || trimmedStart.startsWith('~~~')) {
      inFence = !inFence;
      blankStreak = 0;
      outLines.push(line);
      continue;
    }

    if (inFence) {
      outLines.push(line);
      continue;
    }

    // Outside fence: split prose glued right before opening ```lang
    const fenceIdx = line.indexOf('```');
    if (fenceIdx > 0) {
      const prefix = line.slice(0, fenceIdx);
      const suffix = line.slice(fenceIdx);
      const backticksInPrefix = (prefix.match(/`/g) || []).length;
      if (
        backticksInPrefix === 0 &&
        prefix.trim().length > 0 &&
        /^```[a-zA-Z0-9_-]*\s*$/.test(suffix)
      ) {
        blankStreak = 0;
        outLines.push(prefix.trimEnd());
        outLines.push(suffix.trim());
        inFence = true;
        continue;
      }
    }

    if (line.trim().length === 0) {
      blankStreak += 1;
      if (blankStreak <= 2) {
        outLines.push('');
      }
    } else {
      blankStreak = 0;
      outLines.push(line);
    }
  }

  return outLines.join('\n').trim();
}

function stripFencedCodeBlocks(text: string): string {
  const lines = text.split('\n');
  const prose: string[] = [];
  let inFence = false;
  for (const line of lines) {
    const ts = line.trimStart();
    if (ts.startsWith('```') || ts.startsWith('~~~')) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) {
      prose.push(line);
    }
  }
  return prose.join('\n');
}

function hasOralSelfCorrection(prose: string): boolean {
  const lower = prose.toLowerCase();
  for (const pat of ORAL_CORRECTION_PATTERNS_ZH) {
    if (prose.includes(pat)) return true;
  }
  for (const pat of ORAL_CORRECTION_PATTERNS_EN) {
    if (lower.includes(pat)) return true;
  }
  return false;
}

function hasLongUnpunctuatedAsrRun(prose: string): boolean {
  const withoutUrls = prose.replace(/https?:\/\/\S+/g, ' ');
  const clauses = withoutUrls.split(/[，。！？；：,.!?;:\n\r()（）【】[\]—…]+/);
  for (const clause of clauses) {
    const trimmed = clause.trim();
    if (!trimmed) continue;
    let cjkCount = 0;
    for (const ch of trimmed) {
      const cp = ch.codePointAt(0) ?? 0;
      if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf)) {
        cjkCount += 1;
      }
    }
    if (cjkCount >= 70) return true;
    const words = trimmed.split(/\s+/).filter((w) => /^[a-zA-Z']+$/.test(w));
    if (words.length >= 48) return true;
  }
  return false;
}

function hasGluedStackAndProse(text: string, prose: string): boolean {
  if (text.includes('```')) return false;
  const lower = text.toLowerCase();
  const hasStack = STACK_LOG_MARKERS.some((m) => lower.includes(m));
  if (!hasStack) return false;
  let proseChars = 0;
  for (const ch of prose) {
    const cp = ch.codePointAt(0) ?? 0;
    if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf)) {
      proseChars += 1;
    }
  }
  return proseChars >= 10 || prose.split(/\s+/).length >= 16;
}

function isCodeLineLikely(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (
    /^(fn |pub |let |const |var |import |export |from |def |class |return |if |for |while |match |SELECT |INSERT |UPDATE |DELETE |CREATE |ALTER |#include |package |func )/i.test(
      t
    )
  ) {
    return true;
  }
  if (/^(\/\/|\/\*|\* |#!\s*\/|\$\s)/.test(t)) return true;
  if (/[{};()=<>[\]|&\\]{3,}/.test(t) && !/[\u4e00-\u9fff]{4,}/.test(t)) {
    return true;
  }
  return false;
}

export function detectExemptionReason(losslessText: string): ExemptReason | null {
  const charCount = Array.from(losslessText).length;
  if (charCount > 4000) {
    return 'oversized';
  }

  const prose = stripFencedCodeBlocks(losslessText);
  const lowerProse = prose.toLowerCase();

  const headSlice = lowerProse.slice(0, 260);
  if (PROOFREAD_OR_TRANSLATE_PATTERNS.some((p) => headSlice.includes(p))) {
    return 'proofread_or_translate';
  }
  if (STYLE_MIMICRY_PATTERNS.some((p) => headSlice.includes(p))) {
    return 'style_mimicry';
  }

  const trimmed = losslessText.trim();
  if (
    (trimmed.startsWith('```') &&
      trimmed.endsWith('```') &&
      trimmed.slice(3, -3).indexOf('```') === -1) ||
    !prose.trim() || (prose.trim().length < 8 && isCodeLineLikely(prose))
  ) {
    return 'code_or_regex_heavy';
  }

  const nonEmptyLines = losslessText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (nonEmptyLines.length >= 3 && !hasGluedStackAndProse(losslessText, prose)) {
    const codeLines = nonEmptyLines.filter(isCodeLineLikely).length;
    if (codeLines / nonEmptyLines.length > 0.6) {
      return 'code_or_regex_heavy';
    }
  }

  if (charCount < 45 && !hasOralSelfCorrection(prose)) {
    return 'short_clear';
  }

  return null;
}

/**
 * 提取不可漂移硬约束词指纹（标识符、路径、CLI/生图/生视频参数、焦段光圈、画幅分辨率、版本号、带单位数值，上限 16 个）
 */
export function extractMustKeepTokens(losslessText: string): string[] {
  const found: string[] = [];
  const seenLower = new Set<string>();

  const pushCandidate = (rawTok: string, maxLen = 48) => {
    const tok = rawTok
      .trim()
      .replace(/^[`'"“”‘’「」『』《》()（）【】[\]]+|[`'"“”‘’「」『』《》,.;:!?，。；：！？)）\]】]+$/g, '');
    if (tok.length < 2 || tok.length > maxLen) return;
    const low = tok.toLowerCase();
    if (STOP_TOKENS.has(low)) return;
    const isHttpCode =
      /^(?:401|402|403|404|409|422|429|500|502|503|504)$/.test(tok);
    if (/^\d+$/.test(tok) && !isHttpCode) return;
    if (seenLower.has(low)) return;
    seenLower.add(low);
    found.push(tok);
  };

  // 1) Inline backticked short technical literals
  for (const m of losslessText.matchAll(/`([^`\n]{2,96})`/g)) {
    const inner = m[1].trim();
    if (!/\s{2,}/.test(inner) && inner.split(/\s+/).length <= 3) {
      pushCandidate(inner, 128);
    }
    if (found.length >= MAX_MUST_KEEP_TOKENS) return found;
  }

  // 1.2) Full HTTP/HTTPS URLs (including URLs wrapped in Chinese quotes “...”)
  const protectedSpans: Array<[number, number]> = [];
  const urlRe = new RegExp('https?' + '://[^\\s\'"`“”‘’<>()（）【】\\[\\]「」『』《》，。！？；、]+', 'gi');
  for (const m of losslessText.matchAll(urlRe)) {
    const start = m.index ?? 0;
    protectedSpans.push([start, start + m[0].length]);
    pushCandidate(m[0], 128);
    if (found.length >= MAX_MUST_KEEP_TOKENS) return found;
  }

  // 1.5) Paired generative media flags (Midjourney / Flux / Runway / Kling / SDXL, e.g. --ar 16:9, --v 6.1, --s 250, --style raw)
  const pairedGenFlagSpans: Array<[number, number]> = [];
  const pairedGenFlagRe =
    /(?:^|(?<=\s))(--(?:ar|aspect|v|version|niji|s|stylize|c|chaos|w|weird|iw|cw|sw|q|quality|seed|sref|cref|oref|p|profile|style|stop|repeat|r|fps|motion|cfg|gs|steps|duration|dur|camera|zoom|pan))(?:[ \t]+|=)(?!-)([a-zA-Z0-9_.:/-]{1,32})(?=\s|$|[，。！？；、,;!?)])/gi;
  for (const m of losslessText.matchAll(pairedGenFlagRe)) {
    const flag = m[1];
    const val = m[2].replace(/[,.;:!?)]+$/g, '');
    if (flag && val) {
      pushCandidate(`${flag} ${val}`);
      const start = m.index ?? 0;
      pairedGenFlagSpans.push([start, start + m[0].length]);
    }
    if (found.length >= MAX_MUST_KEEP_TOKENS) return found;
  }

  const isInsidePairedFlag = (idx: number): boolean =>
    pairedGenFlagSpans.some(([s, e]) => idx >= s && idx < e) ||
    protectedSpans.some(([s, e]) => idx >= s && idx < e);

  // Standalone short generative boolean flags (--tile, --raw, --turbo, --relax, --fast, --loop, --hd)
  const shortGenBoolRe =
    /(?:^|(?<=\s))(--(?:tile|raw|turbo|relax|fast|draft|hd|video|loop))(?=\s|$|[，。！？；、,;!?)])/gi;
  for (const m of losslessText.matchAll(shortGenBoolRe)) {
    if (!isInsidePairedFlag(m.index ?? 0)) {
      pushCandidate(m[1]);
    }
    if (found.length >= MAX_MUST_KEEP_TOKENS) return found;
  }

  // 2) CLI flags, file paths, filenames with code/doc extensions
  const pathAndFlagRe =
    /(?:--[a-zA-Z0-9][a-zA-Z0-9_-]{1,30}|(?:\/[\w.-]+){2,}|(?:[\w.-]+\/)*[\w.-]+\.(?:rs|ts|tsx|js|mjs|py|go|json|toml|yaml|yml|md|sql|sh|css|html|swift|kt|cpp|h))\b/g;
  for (const m of losslessText.matchAll(pathAndFlagRe)) {
    if (!isInsidePairedFlag(m.index ?? 0)) {
      pushCandidate(m[0]);
    }
    if (found.length >= MAX_MUST_KEEP_TOKENS) return found;
  }

  // 2.5) Camera optics (f/1.8), aspect ratios (16:9, 2.39:1), and resolutions (4K, 8K, 1080p)
  const opticsAndAspectRe =
    /(?:(?<![a-zA-Z0-9])f\/\d+(?:\.\d+)?|\b(?:16:9|9:16|21:9|4:3|3:4|3:2|2:3|1:1|4:5|5:4|2\.35:1|2\.39:1|1\.85:1|4K|8K|2K|2160p|1440p|1080p|720p))(?![a-zA-Z0-9])/gi;
  for (const m of losslessText.matchAll(opticsAndAspectRe)) {
    if (!isInsidePairedFlag(m.index ?? 0)) {
      pushCandidate(m[0]);
    }
    if (found.length >= MAX_MUST_KEEP_TOKENS) return found;
  }

  // 2.8) Multi-image / figure positional anchors (图1, 图2, 图一, Fig. 1, Image 2)
  const zhFigureRefRe =
    /(?<![试企意贪宏蓝版拼修生抠绘截导构草])(?:图|圖)(?:\s*\d+|[一二三四五六七八九十](?=[所示中里的与和、，。：:\s]|$))/g;
  for (const m of losslessText.matchAll(zhFigureRefRe)) {
    if (!isInsidePairedFlag(m.index ?? 0)) {
      pushCandidate(m[0].replace(/\s+/g, ''));
    }
    if (found.length >= MAX_MUST_KEEP_TOKENS) return found;
  }
  const enFigureRefRe = /\b(?:figure|fig\.?|image|img)\s*#?\d+\b/gi;
  for (const m of losslessText.matchAll(enFigureRefRe)) {
    if (!isInsidePairedFlag(m.index ?? 0)) {
      pushCandidate(m[0].replace(/\s+/g, ' '));
    }
    if (found.length >= MAX_MUST_KEEP_TOKENS) return found;
  }

  // 3) Versions, error codes, HTTP status codes & numbers with units (including physical cm/mm/m/kg/g/ml & focal lengths)
  const versionAndMetricRe =
    /\b(?:v\d+\.\d+(?:\.\d+)?|E\d{4}|(?:401|402|403|404|409|422|429|500|502|503|504)|\d+(?:\.\d+)?(?:cm|mm|km|m|kg|mg|g|ml|mL|L|ms|s|sec|fps|Hz|kHz|MB|GB|KB|TB|px|pt|vw|vh|in|inch|ft|%))(?![a-zA-Z0-9_])/g;
  for (const m of losslessText.matchAll(versionAndMetricRe)) {
    if (!isInsidePairedFlag(m.index ?? 0)) {
      pushCandidate(m[0]);
    }
    if (found.length >= MAX_MUST_KEEP_TOKENS) return found;
  }
  for (const m of losslessText.matchAll(
    /\d+(?:\.\d+)?\s*(?:厘米|毫米|千米|千克|毫升|秒|毫秒|分钟|小时|帧|度)/g
  )) {
    pushCandidate(m[0].replace(/\s+/g, ''));
    if (found.length >= MAX_MUST_KEEP_TOKENS) return found;
  }

  // 4) snake_case, kebab-case, camelCase, PascalCase identifiers
  const identifierRe =
    /\b(?:[a-zA-Z][a-zA-Z0-9]*_[a-zA-Z0-9_]+|[a-zA-Z][a-zA-Z0-9]*-[a-zA-Z0-9-]+|[a-z]+[A-Z][a-zA-Z0-9]*|[A-Z]{2,}[a-z][a-zA-Z0-9]*|[A-Z][a-z0-9]+[A-Z][a-zA-Z0-9]*)\b/g;
  for (const m of losslessText.matchAll(identifierRe)) {
    if (!isInsidePairedFlag(m.index ?? 0)) {
      pushCandidate(m[0]);
    }
    if (found.length >= MAX_MUST_KEEP_TOKENS) return found;
  }

  return found;
}

export function analyzePromptPreprocess(
  rawInput: string,
  mode: TriageMode = 'auto'
): PreprocessReport {
  const losslessText = sanitizeLosslessInput(rawInput);
  const mustKeepTokens = extractMustKeepTokens(losslessText);
  const exemptReason = detectExemptionReason(losslessText);
  const prose = stripFencedCodeBlocks(losslessText);

  const triggerSignals: TriageTriggerSignal[] = [];
  let rawScore = 0;

  if (hasOralSelfCorrection(prose)) {
    triggerSignals.push('oral_self_correction');
    rawScore += 0.6;
  }
  if (hasLongUnpunctuatedAsrRun(prose)) {
    triggerSignals.push('unpunctuated_asr_stream');
    rawScore += 0.55;
  }
  if (hasGluedStackAndProse(losslessText, prose)) {
    triggerSignals.push('glued_stack_and_prose');
    rawScore += 0.5;
  }

  const chaosScore = Math.min(1, Math.round(rawScore * 100) / 100);
  const charCount = Array.from(losslessText).length;

  let enableInlineTriage = false;
  if (mode === 'off') {
    enableInlineTriage = false;
  } else if (
    exemptReason === 'proofread_or_translate' ||
    exemptReason === 'style_mimicry' ||
    exemptReason === 'oversized' ||
    exemptReason === 'code_or_regex_heavy'
  ) {
    enableInlineTriage = false;
  } else if (mode === 'on') {
    if (charCount >= 12) {
      enableInlineTriage = true;
      if (triggerSignals.length === 0) {
        triggerSignals.push('manual_forced');
      }
    }
  } else {
    enableInlineTriage = exemptReason === null && chaosScore >= 0.48;
  }

  const excludeGenerativeMediaInAuto =
    shouldExcludeGenerativeMediaInAutoRole(losslessText);

  return {
    losslessText,
    chaosScore,
    exemptReason,
    triggerSignals,
    enableInlineTriage,
    mustKeepTokens,
    excludeGenerativeMediaInAuto,
  };
}

const EXPLICIT_GEN_ENGINE_ASCII_RE =
  /\b(?:sora|runway|kling|veo|pika|luma|seedance|hailuo|vidu|wan2|midjourney|mj|flux|sdxl|comfyui|imagen|controlnet|lora|txt2img|img2img|t2v|i2v)\b/i;

const EXPLICIT_GEN_PHRASES = [
  'stable diffusion',
  'dall-e',
  'text-to-image',
  'text-to-video',
  'image-to-video',
  'negative prompt',
  '文生视频',
  '文生視頻',
  '图生视频',
  '圖生視頻',
  '生视频',
  '生視頻',
  '视频生成提示词',
  '視頻生成提示詞',
  '生视频提示词',
  'ai生视频',
  'ai生視頻',
  '可灵',
  '可靈',
  '即梦',
  '即夢',
  '海螺视频',
  '万相',
  '萬相',
  '文生图',
  '文生圖',
  '图生图',
  '圖生圖',
  '生图提示词',
  'ai生图',
  'ai生圖',
  'ai绘画',
  'ai繪畫',
  'ai画图',
  'ai畫圖',
];

const EXPLICIT_GEN_CLI_FLAG_RE =
  /(?:^|\s)--(?:ar|aspect|v|version|niji|sref|cref|oref|stylize|chaos|weird|tile|motion|cfg|steps)(?:\s|=|$)/i;

const CONVERSATIONAL_OR_PRODUCTION_PHRASES = [
  'github.com/',
  'gitlab.com/',
  '吸收理解',
  '理解项目',
  '阅读项目',
  '分析项目',
  '读取项目',
  '读取仓库',
  '代码仓库',
  '项目仓库',
  '开源项目',
  '参考我给你发',
  '我给你发的',
  '我发给你的',
  '发给你的这个',
  '参考这个视频',
  '参考这段视频',
  '参考原视频',
  '参考附件',
  '上传的视频',
  '上传的文件',
  'read the repo',
  'understand the project',
  'attached video',
  'reference video',
  '剪辑',
  '剪輯',
  '剪映',
  'capcut',
  'premiere',
  'final cut',
  'davinci',
  '达芬奇',
  'after effects',
  'remotion',
  'ffmpeg',
  '混剪',
  '粗剪',
  '精剪',
  '卡点',
  '转场',
  '花字',
  '字幕',
  '片头',
  '片尾',
  '后期制作',
  '音乐和语音',
  '配音',
  '旁白',
  '口播',
  '解说词',
  '台词',
  '脚本',
  '腳本',
  '策划',
  '策劃',
  '宣传视频',
  '宣传片',
  '演示视频',
  '推广视频',
  '产品视频',
  '介绍视频',
  '抖音',
  '小红书',
  '小紅書',
  'b站',
  'bilibili',
  '视频号',
  '視頻號',
  '快手',
  '公众号',
  '公眾號',
  'tiktok',
  'youtube',
  '桌宠',
  '桌面端',
  '客户端',
  '开发进入',
  '重新制作',
  '梳理需求',
];

const MULTIMODAL_REVISION_OR_REFERENCE_PHRASES = [
  '当前生成的',
  '刚才生成的',
  '目前生成的',
  '刚生成的',
  '生成的图片有',
  '生成的图有',
  '生成结果有',
  '有几处瑕疵',
  '存在瑕疵',
  '处瑕疵',
  '几处问题',
  '以下几个问题',
  '多生成了',
  '少生成了',
  '漏生成了',
  '画错了',
  '画多了',
  '画少了',
  '生成错了',
  '比例不对',
  '结构不对',
  '结构比例',
  '尺寸不对',
  '位置不对',
  '提供的原图',
  '原图中的',
  '参考原图',
  '对比原图',
  '上传的图',
  '上传的原图',
  '上传的照片',
  '给你的图',
  '给你的原图',
  '发你的图',
  '实拍图',
  '實拍圖',
  '实物图',
  '實物圖',
  '和原图',
  '与原图',
  '跟原图',
  '和实物',
  '与实物',
  '跟实物',
  '中的实物',
  '保持原图',
  '其余保持不变',
  '其他部分保持不变',
  '其余不变',
  '在原图基础上',
  '看是否有帮助',
  '是否有帮助',
  'generated image has',
  'flaws in the',
  'defects in the',
  'extra groove',
  'compared to the original',
  'original reference',
  'provided photo',
  'provided image',
  'attached image',
  'attached photo',
  'uploaded image',
  'keep the rest unchanged',
  'keep everything else unchanged',
  'see if this helps',
];

const INDEXED_FIGURE_OR_PHOTO_RE =
  /(?:(?<![试企意贪宏蓝版拼修生抠绘截导构草])(?:图|圖)(?:\s*\d+|[一二三四五六七八九十](?=[所示中里的与和、，。：:\s]|$))|第\s*(?:\d+|[一二三四五六七八九十]+)\s*张(?:图|圖|照片)|(?:上一张|前一张)(?:图|圖)|\b(?:figure|fig\.?|image|img|photo)\s*#?\d+\b)/i;

export function hasMultimodalReferenceOrIterativeEditSignal(rawText: string): boolean {
  if (!rawText) return false;
  if (INDEXED_FIGURE_OR_PHOTO_RE.test(rawText)) return true;
  const lower = rawText.toLowerCase();
  return MULTIMODAL_REVISION_OR_REFERENCE_PHRASES.some((kw) => lower.includes(kw));
}

export function hasExplicitGenerativeEngineSignal(rawText: string): boolean {
  if (!rawText) return false;
  const lower = rawText.toLowerCase();
  if (EXPLICIT_GEN_ENGINE_ASCII_RE.test(lower)) return true;
  if (EXPLICIT_GEN_CLI_FLAG_RE.test(rawText)) return true;
  return EXPLICIT_GEN_PHRASES.some((kw) => lower.includes(kw));
}

/**
 * 智能匹配（isAutoRole=true）下的生成式媒体误判熔断门控：
 * 1) 当输入包含多图指代（图1/图2/Fig 1）、原图实物对比或对已生成图片的瑕疵纠偏反馈（且未携带 --ar/--sref 等无状态生图引擎 CLI 标志）时，
 *    必须走对话型/多模态精修指令分支，严禁路由至 `image_generator` 从零编造脱离原图的摄影画面描写！
 * 2) 当用户未显式点名 Sora/可灵/Midjourney/--ar 等生图生视频引擎，且输入包含外部 URL/代码仓库理解、
 *    附件参考、视频剪辑/配音配乐/脚本策划/抖音宣传片等对话式或工程制作信号时，同样严禁路由至直投画面模式。
 */
export function shouldExcludeGenerativeMediaInAutoRole(rawText: string): boolean {
  if (!rawText || !rawText.trim()) return false;
  if (
    hasMultimodalReferenceOrIterativeEditSignal(rawText) &&
    !EXPLICIT_GEN_CLI_FLAG_RE.test(rawText)
  ) {
    return true;
  }
  if (hasExplicitGenerativeEngineSignal(rawText)) {
    return false;
  }
  const lower = rawText.toLowerCase();
  const httpPrefix = ['http', '://'].join('');
  const httpsPrefix = ['https', '://'].join('');
  if (
    lower.includes(httpPrefix) ||
    lower.includes(httpsPrefix) ||
    rawText.includes('```')
  ) {
    return true;
  }
  if (
    /\b[\w./-]+\.(?:rs|ts|tsx|js|mjs|py|go|json|toml|yaml|yml|md|sql|sh|swift|kt|cpp)\b/i.test(
      rawText
    )
  ) {
    return true;
  }
  return CONVERSATIONAL_OR_PRODUCTION_PHRASES.some((kw) => lower.includes(kw));
}


export function normalizeAmbiguityField(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const lower = t.toLowerCase();
  if (
    lower === 'none' ||
    lower === 'n/a' ||
    lower === 'null' ||
    t === '无' ||
    t === '暂无' ||
    t === '-' ||
    t === '—'
  ) {
    return null;
  }
  return t;
}

export function parseTriageHeaderLine(line: string): ParsedTriageMeta | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('@triage:')) return null;
  const rest = trimmed.slice('@triage:'.length).trim();
  if (!rest) return null;
  const sep = rest.indexOf('|');
  if (sep === -1) {
    return {
      intent: rest,
      ambiguities: null,
    };
  }
  const intent = rest.slice(0, sep).trim();
  const ambRaw = rest.slice(sep + 1).trim();
  if (!intent) return null;
  return {
    intent,
    ambiguities: normalizeAmbiguityField(ambRaw),
  };
}

export function auditConstraintChanges(raw: string, output: string): string[] {
  const source = stripFencedCodeBlocks(raw);
  return constraintChanges(source, stripFencedCodeBlocks(output), hasOralSelfCorrection(source));
}

function containsLiteral(hay: string, needle: string): boolean {
  if (!needle) return true;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    const end = i + needle.length;
    if (/^[0-9]/.test(needle) && /[0-9]\.?$/.test(hay.slice(Math.max(0, i - 2), i))) continue;
    if (/[0-9]$/.test(needle) && /^(?:[0-9]|\.[0-9])/.test(hay.slice(end, end + 2))) continue;
    return true;
  }
  return false;
}

export function auditHardTokenFidelity(
  mustKeepTokens: string[],
  optimizedPrompt: string
): string[] {
  if (!mustKeepTokens.length || !optimizedPrompt.trim()) return [];
  const hayLower = optimizedPrompt.toLowerCase();
  const compactHay = hayLower.replace(/\s+/g, '');
  return mustKeepTokens.filter((tok) => {
    if (/^https?:\/\//i.test(tok)) {
      return !Array.from(optimizedPrompt.matchAll(/https?:\/\/[^\s'"`“”‘’<>()（）【】\[\]「」『』《》，。！？；、]+/gi))
        .some(m => m[0].replace(/[.,;:!?]+$/, '') === tok);
    }
    const needle = tok.toLowerCase();
    const compactNeedle = needle.replace(/\s+/g, '');
    return !containsLiteral(hayLower, needle) && !containsLiteral(compactHay, compactNeedle);
  });
}

export function appendMissingHardConstraints(
  optimizedPrompt: string,
  missingTokens: string[],
  isEn: boolean
): string {
  if (!missingTokens.length) return optimizedPrompt;
  const base = optimizedPrompt.trimEnd();
  const hasStructuredHeadings =
    base.startsWith('# ') || base.includes('\n# ');
  if (!hasStructuredHeadings) {
    const flagTokens = missingTokens.filter((t) => t.startsWith('--'));
    const specTokens = missingTokens.filter((t) => !t.startsWith('--'));
    let out = base;
    if (specTokens.length) {
      const sep = /[.,;!?，。；！？\n]$/.test(out) ? ' ' : ', ';
      out = `${out}${sep}${specTokens.join(', ')}`;
    }
    if (flagTokens.length) {
      out = `${out} ${flagTokens.join(' ')}`;
    }
    return out;
  }

  const formatted = missingTokens.map((t) => `\`${t}\``).join(isEn ? ', ' : '、');
  const sectionTitle = isEn
    ? '# Preserved Hard Constraints'
    : '# 补充硬性约束（源自原始输入）';
  if (base.includes(sectionTitle)) {
    return `${base}\n- ${formatted}`;
  }
  const clause = isEn
    ? `\n\n${sectionTitle}\n- Strictly preserve and honor these exact identifiers, flags, paths, and metrics from the raw request without renaming or altering them: ${formatted}.`
    : `\n\n${sectionTitle}\n- 执行时请严格保留并对齐以下源自原始输入的专有标识符、路径参数与量化指标，禁止擅自改名或省略：${formatted}。`;
  return `${base}${clause}`;
}
