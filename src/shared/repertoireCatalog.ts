import type { AppLocale, PianoPieceId, RepertoireCategory } from './types.ts';

export interface RepertoirePieceMeta {
  id: Exclude<PianoPieceId, 'auto_cycle'>;
  titleZh: string;
  titleEn: string;
  composerZh: string;
  composerEn: string;
  category: Exclude<RepertoireCategory, 'all'>;
  tagZh: string;
  tagEn: string;
  /** 6-note Web preview MIDI motif for browser workbench */
  previewMidi: [number, number, number, number, number, number];
  /** Lowercase searchable tokens: Chinese, English, composer, full Pinyin & Pinyin initials */
  searchTokens: string[];
}

export const REPERTOIRE_PIECES: readonly RepertoirePieceMeta[] = [
  // ⚡ 轻快灵动 (lively) — 极速连打爽感
  {
    id: 'fur_elise',
    titleZh: '致爱丽丝',
    titleEn: 'Für Elise',
    composerZh: '贝多芬',
    composerEn: 'Beethoven',
    category: 'lively',
    tagZh: '经典首选',
    tagEn: 'Iconic',
    previewMidi: [76, 75, 76, 75, 76, 71],
    searchTokens: ['致爱丽丝', '致愛麗絲', 'fur elise', 'für elise', 'beethoven', '贝多芬', '貝多芬', 'zhiailisi', 'zels', 'als', 'bdf'],
  },
  {
    id: 'turkish_march',
    titleZh: '土耳其进行曲',
    titleEn: 'Turkish March',
    composerZh: '莫扎特',
    composerEn: 'Mozart',
    category: 'lively',
    tagZh: '高速绝配',
    tagEn: 'Fast Flow',
    previewMidi: [71, 69, 68, 69, 72, 74],
    searchTokens: ['土耳其进行曲', '土耳其進行曲', 'turkish march', 'rondo alla turca', 'mozart', '莫扎特', 'tuerqijinxingqu', 'teqjxq', 'teq', 'mzt'],
  },
  {
    id: 'minuet_in_g',
    titleZh: 'G大调小步舞曲',
    titleEn: 'Minuet in G',
    composerZh: '巴赫',
    composerEn: 'Bach',
    category: 'lively',
    tagZh: '清新律动',
    tagEn: 'Baroque',
    previewMidi: [74, 67, 69, 71, 72, 74],
    searchTokens: ['g大调小步舞曲', '小步舞曲', '小步舞', 'minuet in g', 'bach', 'petzold', '巴赫', 'xiaobuwuqu', 'xbwq', 'gdadiao', 'bh'],
  },
  {
    id: 'spring_vivaldi',
    titleZh: '四季 · 春',
    titleEn: 'Four Seasons: Spring',
    composerZh: '维瓦尔第',
    composerEn: 'Vivaldi',
    category: 'lively',
    tagZh: '明快朝气',
    tagEn: 'Bright',
    previewMidi: [76, 80, 80, 80, 78, 76],
    searchTokens: ['四季春', '四季·春', '春', 'spring', 'four seasons', 'vivaldi', '维瓦尔第', '維瓦爾第', 'sijichun', 'sjc', 'chun', 'wwed'],
  },
  {
    id: 'la_campanella',
    titleZh: '钟',
    titleEn: 'La Campanella',
    composerZh: '李斯特',
    composerEn: 'Liszt',
    category: 'lively',
    tagZh: '晶莹跳跃',
    tagEn: 'Virtuoso',
    previewMidi: [71, 83, 71, 83, 81, 79],
    searchTokens: ['钟', '鐘', '帕格尼尼', 'la campanella', 'liszt', 'paganini', '李斯特', 'zhong', 'lst', 'pgnn', 'bell'],
  },

  // 🌙 静谧夜曲 (serene) — 深夜专注沉浸
  {
    id: 'moonlight',
    titleZh: '月光奏鸣曲',
    titleEn: 'Moonlight Sonata',
    composerZh: '贝多芬',
    composerEn: 'Beethoven',
    category: 'serene',
    tagZh: '深邃沉静',
    tagEn: 'Deep Focus',
    previewMidi: [68, 61, 64, 68, 68, 69],
    searchTokens: ['月光奏鸣曲', '月光奏鳴曲', 'moonlight sonata', 'beethoven', '贝多芬', 'yueguangzoumingqu', 'ygzmq', 'yg', 'bdf'],
  },
  {
    id: 'clair_de_lune',
    titleZh: '月光 (印象派)',
    titleEn: 'Clair de Lune',
    composerZh: '德彪西',
    composerEn: 'Debussy',
    category: 'serene',
    tagZh: '梦幻流光',
    tagEn: 'Dreamy',
    previewMidi: [80, 77, 75, 77, 75, 73],
    searchTokens: ['月光', '德彪西月光', 'clair de lune', 'debussy', '德彪西', 'yueguang', 'yg', 'dbx'],
  },
  {
    id: 'chopin_nocturne',
    titleZh: '降E大调夜曲',
    titleEn: 'Nocturne Op.9 No.2',
    composerZh: '肖邦',
    composerEn: 'Chopin',
    category: 'serene',
    tagZh: '浪漫夜曲',
    tagEn: 'Nocturne',
    previewMidi: [70, 79, 77, 79, 77, 75],
    searchTokens: ['降e大调夜曲', '夜曲', '肖邦夜曲', 'nocturne', 'chopin', 'op9', '肖邦', '蕭邦', 'yequ', 'yq', 'xiaobang', 'xb'],
  },
  {
    id: 'gymnopedie_no1',
    titleZh: '裸体歌舞 第一号',
    titleEn: 'Gymnopédie No. 1',
    composerZh: '萨蒂',
    composerEn: 'Satie',
    category: 'serene',
    tagZh: '极简空灵',
    tagEn: 'Minimal',
    previewMidi: [78, 81, 79, 78, 73, 71],
    searchTokens: ['裸体歌舞', '萨蒂', '薩蒂', 'gymnopedie', 'gymnopédie', 'satie', 'luotigewu', 'ltgw', 'sadi', 'sd'],
  },
  {
    id: 'traumerei',
    titleZh: '梦幻曲',
    titleEn: 'Träumerei',
    composerZh: '舒曼',
    composerEn: 'Schumann',
    category: 'serene',
    tagZh: '温柔诗意',
    tagEn: 'Poetic',
    previewMidi: [60, 65, 64, 65, 69, 72],
    searchTokens: ['梦幻曲', '夢幻曲', '童年情景', 'traumerei', 'träumerei', 'schumann', '舒曼', 'menghuanqu', 'mhq', 'sm'],
  },

  // 🌸 抒情经典 (lyrical) — 行云流水
  {
    id: 'canon_in_d',
    titleZh: 'D大调卡农',
    titleEn: 'Canon in D',
    composerZh: '帕赫贝尔',
    composerEn: 'Pachelbel',
    category: 'lyrical',
    tagZh: '治愈长流',
    tagEn: 'Timeless',
    previewMidi: [78, 76, 74, 73, 71, 69],
    searchTokens: ['卡农', '卡農', 'd大调卡农', 'canon in d', 'pachelbel', '帕赫贝尔', 'kanong', 'kn', 'phbe'],
  },
  {
    id: 'swan_lake',
    titleZh: '天鹅湖',
    titleEn: 'Swan Lake',
    composerZh: '柴可夫斯基',
    composerEn: 'Tchaikovsky',
    category: 'lyrical',
    tagZh: '优雅叙事',
    tagEn: 'Graceful',
    previewMidi: [78, 71, 73, 74, 76, 78],
    searchTokens: ['天鹅湖', '天鵝湖', 'swan lake', 'tchaikovsky', '柴可夫斯基', '老柴', 'tianehu', 'teh', 'ckfsj'],
  },
  {
    id: 'liebestraum',
    titleZh: '爱之梦 第三号',
    titleEn: 'Liebestraum No. 3',
    composerZh: '李斯特',
    composerEn: 'Liszt',
    category: 'lyrical',
    tagZh: '深情咏叹',
    tagEn: 'Romantic',
    previewMidi: [72, 72, 71, 72, 75, 73],
    searchTokens: ['爱之梦', '愛之夢', 'liebestraum', 'love dream', 'liszt', '李斯特', 'aizhimeng', 'azm', 'lst'],
  },
  {
    id: 'greensleeves',
    titleZh: '绿袖子',
    titleEn: 'Greensleeves',
    composerZh: '英格兰古曲',
    composerEn: 'Traditional',
    category: 'lyrical',
    tagZh: '古典民谣',
    tagEn: 'Folk Ballad',
    previewMidi: [69, 72, 74, 76, 77, 76],
    searchTokens: ['绿袖子', '綠袖子', 'greensleeves', 'traditional', 'english folk', 'lvxiuzi', 'lxz'],
  },

  // ☀️ 恢弘欢快 (joyful) — 振奋昂扬
  {
    id: 'ode_to_joy',
    titleZh: '欢乐颂',
    titleEn: 'Ode to Joy',
    composerZh: '贝多芬',
    composerEn: 'Beethoven',
    category: 'joyful',
    tagZh: '庄严昂扬',
    tagEn: 'Uplifting',
    previewMidi: [64, 64, 65, 67, 67, 65],
    searchTokens: ['欢乐颂', '歡樂頌', '第九交响曲', 'ode to joy', 'symphony 9', 'beethoven', '贝多芬', 'huanlesong', 'hls', 'bdf'],
  },
  {
    id: 'hungarian_dance_5',
    titleZh: '匈牙利舞曲 第五号',
    titleEn: 'Hungarian Dance No. 5',
    composerZh: '勃拉姆斯',
    composerEn: 'Brahms',
    category: 'joyful',
    tagZh: '热情张力',
    tagEn: 'Passionate',
    previewMidi: [62, 67, 70, 74, 70, 79],
    searchTokens: ['匈牙利舞曲', '第五号', 'hungarian dance', 'brahms', '勃拉姆斯', '布拉姆斯', 'xiongyaliwuqu', 'xylwq', 'xyl', 'blms'],
  },
  {
    id: 'twinkle_variations',
    titleZh: '小星星变奏曲',
    titleEn: 'Twinkle Variations',
    composerZh: '莫扎特',
    composerEn: 'Mozart',
    category: 'joyful',
    tagZh: '童趣华彩',
    tagEn: 'Playful',
    previewMidi: [72, 72, 79, 79, 81, 81],
    searchTokens: ['小星星', '小星星变奏曲', '小星星變奏曲', 'twinkle', 'k265', 'mozart', '莫扎特', 'xiaoxingxing', 'xxx', 'mzt'],
  },
] as const;

export const VALID_PIANO_PIECE_IDS: ReadonlySet<PianoPieceId> = new Set<PianoPieceId>([
  ...REPERTOIRE_PIECES.map((p) => p.id),
  'auto_cycle',
]);

export function isValidPianoPieceId(raw: unknown): raw is PianoPieceId {
  return typeof raw === 'string' && VALID_PIANO_PIECE_IDS.has(raw as PianoPieceId);
}

export function findRepertoirePiece(
  id?: PianoPieceId | null
): RepertoirePieceMeta | undefined {
  if (!id || id === 'auto_cycle') return undefined;
  return REPERTOIRE_PIECES.find((item) => item.id === id);
}

export function formatActivePieceLabel(
  id: PianoPieceId | undefined,
  locale: AppLocale
): string {
  if (id === 'auto_cycle') {
    return locale === 'en' ? 'Auto Cycle (17)' : '全曲轮换 (17首)';
  }
  const found = findRepertoirePiece(id ?? 'fur_elise') ?? REPERTOIRE_PIECES[0];
  return locale === 'en' ? found.titleEn : found.titleZh;
}

/**
 * Zero-latency multi-field & Pinyin-initials search + category filter.
 * Supports Chinese, Traditional Chinese, English, Composer names, full Pinyin (`kanong`),
 * and fast single-hand Pinyin initials (`kn`, `yg`, `teq`, `xb`, `zels`, `hls`).
 */
export function filterRepertoirePieces(
  query: string,
  category: RepertoireCategory = 'all'
): RepertoirePieceMeta[] {
  const normalizedQuery = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const terms = normalizedQuery ? normalizedQuery.split(' ') : [];

  const filtered = REPERTOIRE_PIECES.filter((piece) => {
    if (category !== 'all' && piece.category !== category) {
      return false;
    }
    if (terms.length === 0) {
      return true;
    }
    return terms.every((term) =>
      piece.searchTokens.some((tok) => tok.includes(term)) ||
      piece.titleZh.toLowerCase().includes(term) ||
      piece.titleEn.toLowerCase().includes(term) ||
      piece.composerZh.toLowerCase().includes(term) ||
      piece.composerEn.toLowerCase().includes(term) ||
      piece.tagZh.toLowerCase().includes(term) ||
      piece.tagEn.toLowerCase().includes(term)
    );
  });

  if (terms.length === 0) {
    return filtered;
  }

  const scorePiece = (piece: RepertoirePieceMeta): number => {
    const fields = [
      ...piece.searchTokens,
      piece.titleZh.toLowerCase(),
      piece.titleEn.toLowerCase(),
      piece.composerZh.toLowerCase(),
      piece.composerEn.toLowerCase(),
    ];
    let total = 0;
    for (const term of terms) {
      if (fields.some((f) => f === term)) {
        total += 100;
      } else if (fields.some((f) => f.startsWith(term))) {
        total += 60;
      } else {
        total += 20;
      }
    }
    return total;
  };

  return [...filtered].sort((a, b) => scorePiece(b) - scorePiece(a));
}
