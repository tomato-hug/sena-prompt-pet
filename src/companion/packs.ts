import type {
  CompanionTonePack,
  DialogueTimeCondition,
  Emotion,
  PackDialogueEntry,
  QuarantineNotice,
  Scene,
} from './contracts.ts';
import { EMOTIONS, SCENES, SOLAR_TERMS } from './contracts.ts';

function entry(
  id: string,
  scenes: Scene[],
  emotions: Emotion[],
  length: 'short' | 'medium' | 'long',
  zh: string,
  en: string,
  options?: {
    weight?: number;
    cooldownMs?: number;
    minQuietMs?: number;
    when?: DialogueTimeCondition;
  }
): PackDialogueEntry {
  return {
    id,
    scenes,
    emotions,
    length,
    text: { 'zh-CN': zh, en },
    weight: options?.weight ?? 1.35,
    cooldownMs: options?.cooldownMs ?? 900_000,
    minQuietMs: options?.minQuietMs ?? 0,
    ...(options?.when ? { when: options.when } : {}),
  };
}

// ============================================================================
// 1. 国风皮肤联动微包（青瓷雲鶴 / 錦鯉燈會 / 山海星圖 皮肤专属 + 合并总包）
// ============================================================================

export const SKIN_QINGCI_PACK: CompanionTonePack = {
  format: 'senapack-v1',
  id: 'pack.skin_qingci',
  name: { 'zh-CN': '青瓷雲鶴 · 雅言微包', en: 'Celadon Cranes Micro-Pack' },
  description: {
    'zh-CN': '适配「青瓷雲鶴」皮肤的茶烟釉光与闲云意象台词。',
    en: 'Celadon tea glaze and drifting crane imagery paired with the Celadon Cranes skin.',
  },
  recommendedSkins: ['qingci'],
  skinAutoBound: 'qingci',
  builtin: true,
  dialogue: [
    entry('pack.qingci.01', ['arrive', 'rest'], ['calm'], 'medium',
      '青釉映天光，案上清茶刚冒第一缕白烟。',
      'Celadon glaze catches the light as fresh tea sends up its first wisp.'),
    entry('pack.qingci.02', ['pause', 'idle'], ['curious', 'calm'], 'medium',
      '云鹤掠过窗棂，慢工细琢出来的词才最温润。',
      'Cranes drift past the lattice; unhurried words hold the warmest sheen.',
      { minQuietMs: 1500 }),
    entry('pack.qingci.03', ['break'], ['caring'], 'medium',
      '茶凉半盏啦，起身续口热茶再往下写吧。',
      "Your celadon cup's gone half-cool—rise for a warm refill first.",
      { weight: 1.55 }),
    entry('pack.qingci.04', ['sustain'], ['focused', 'calm'], 'medium',
      '落笔温润如宋瓷开片，细密处自有风骨。',
      'Lines settle like fine celadon crackle—quiet, poised, and enduring.'),
  ],
};

export const SKIN_JINLI_PACK: CompanionTonePack = {
  format: 'senapack-v1',
  id: 'pack.skin_jinli',
  name: { 'zh-CN': '錦鯉燈會 · 吉庆微包', en: 'Koi Lantern Micro-Pack' },
  description: {
    'zh-CN': '适配「錦鯉燈會」皮肤的灯火暖意与锦鲤好运彩蛋。',
    en: 'Warm lantern glow and lucky koi blessings paired with the Koi Lantern skin.',
  },
  recommendedSkins: ['jinli'],
  skinAutoBound: 'jinli',
  builtin: true,
  dialogue: [
    entry('pack.jinli.01', ['arrive', 'burst'], ['calm', 'playful'], 'medium',
      '红灯笼亮起啦，这一版提示词定能一发入魂！',
      'Lanterns aglow—this next prompt is bound to land on the first try!'),
    entry('pack.jinli.02', ['tap', 'run'], ['curious', 'playful'], 'medium',
      '锦鲤摆尾讨个好彩头，思路一路顺风顺水。',
      'A koi flicks its tail for luck—may your thoughts flow snag-free.'),
    entry('pack.jinli.03', ['night'], ['sleepy', 'calm'], 'medium',
      '灯会都要散场咯，收好这盏小灯早些安歇吧。',
      'Even the lantern fair is winding down; tuck in soon for the night.',
      { minQuietMs: 12_000, weight: 1.5 }),
    entry('pack.jinli.04', ['leave'], ['calm', 'caring'], 'short',
      '提灯暂退幕后，愿你今日事事顺心。',
      'Tucking my lantern backstage—wishing smooth luck ahead.'),
  ],
};

export const SKIN_SHANHAI_PACK: CompanionTonePack = {
  format: 'senapack-v1',
  id: 'pack.skin_shanhai',
  name: { 'zh-CN': '山海星圖 · 观星微包', en: 'Shanhai Star Atlas Micro-Pack' },
  description: {
    'zh-CN': '适配「山海星圖」皮肤的星盘经纬与山海守夜意象。',
    en: 'Astrolabe meridians and starlit watchfulness paired with Shanhai Star Atlas.',
  },
  recommendedSkins: ['shanhai'],
  skinAutoBound: 'shanhai',
  builtin: true,
  dialogue: [
    entry('pack.shanhai.01', ['arrive', 'sustain'], ['curious', 'focused'], 'medium',
      '星盘已校准方位，再繁复的架构也能理出经纬。',
      'Astrolabe aligned—even sprawling architectures map cleanly to the stars.'),
    entry('pack.shanhai.02', ['pause', 'idle'], ['curious', 'calm'], 'medium',
      '观星寻脉最忌急躁，且看那颗主星落在何处。',
      'Star-charting rewards patience; find where your north star rests first.',
      { minQuietMs: 1500 }),
    entry('pack.shanhai.03', ['night', 'longIdle'], ['sleepy', 'calm'], 'medium',
      '银河斜挂窗角，山海万象都在替你守夜呢。',
      'The Milky Way leans by your window while ancient stars keep watch.',
      { minQuietMs: 12_000, weight: 1.5 }),
    entry('pack.shanhai.04', ['break'], ['caring'], 'medium',
      '推演星图最耗心力，暂敛神思远眺片刻吧。',
      'Charting constellations taxes the mind—lift your gaze awhile.',
      { weight: 1.5 }),
  ],
};

export const SKIN_PATISSIER_PACK: CompanionTonePack = {
  format: 'senapack-v1',
  id: 'pack.skin_patissier',
  name: { 'zh-CN': '草莓甜心 · 烘焙微包', en: 'Berry Patissier Micro-Pack' },
  description: {
    'zh-CN': '适配「草莓甜心」皮肤的鲜莓芭菲、可可华夫与下午茶治愈台词。',
    en: 'Sweet berry parfaits, warm waffles, and cozy café cheer for Berry Patissier.',
  },
  recommendedSkins: ['patissier'],
  skinAutoBound: 'patissier',
  builtin: true,
  dialogue: [
    entry('pack.patissier.01', ['arrive', 'run'], ['playful', 'curious'], 'medium',
      '鲜莓奶油刚打发好，今天的灵感也要甜度满分哟！',
      'Fresh berry cream is whipped—may your ideas taste extra sweet today!'),
    entry('pack.patissier.02', ['pause', 'idle'], ['curious', 'caring'], 'medium',
      '卡壳的时候尝口草莓芭菲，多巴胺一上来思路就通啦。',
      'Stuck on a line? A spoonful of berry parfait sparks instant clarity.',
      { minQuietMs: 1500 }),
    entry('pack.patissier.03', ['break', 'rest'], ['caring', 'playful'], 'medium',
      '焦糖华夫刚出炉，歇歇手腕来份下午茶充充电吧！',
      'Warm caramel waffles are ready—rest your wrists for a sweet break!',
      { weight: 1.5 }),
    entry('pack.patissier.04', ['night', 'longIdle'], ['sleepy', 'caring'], 'medium',
      '甜点铺都要打烊咯，留杯热可可陪你收个温柔的尾。',
      "The patisserie's closing soon—here's warm cocoa to wrap up gently.",
      { minQuietMs: 12_000, weight: 1.5 }),
  ],
};

export const GUOCHAO_ELEGANCE_PACK: CompanionTonePack = {
  format: 'senapack-v1',
  id: 'pack.guochao_elegance',
  name: { 'zh-CN': '国风雅言合集包', en: 'Classical Guochao Pack' },
  description: {
    'zh-CN': '汇集青瓷茶烟、锦鲤灯火与山海星盘 12 句国风雅致台词。',
    en: '12 poetic lines uniting celadon tea steam, koi lanterns, and star charts.',
  },
  recommendedSkins: ['qingci', 'jinli', 'shanhai'],
  builtin: true,
  dialogue: [
    ...SKIN_QINGCI_PACK.dialogue.map((d) => ({ ...d, id: `guochao.${d.id}` })),
    ...SKIN_JINLI_PACK.dialogue.map((d) => ({ ...d, id: `guochao.${d.id}` })),
    ...SKIN_SHANHAI_PACK.dialogue.map((d) => ({ ...d, id: `guochao.${d.id}` })),
  ],
};

// ============================================================================
// 2. 『码农深夜防破防包』（pack.coder_shield · 完整 20 句双语清单）
// ============================================================================

export const CODER_SHIELD_PACK: CompanionTonePack = {
  format: 'senapack-v1',
  id: 'pack.coder_shield',
  name: { 'zh-CN': '码农深夜防破防包', en: 'Late-Night Dev Shield Pack' },
  description: {
    'zh-CN': '专为调 Bug、贴报错栈、重构与深夜攻坚打造的 20 句懂行搭档台词。',
    en: '20 grounded dev-buddy lines for stack traces, flaky bugs, refactors, and late builds.',
  },
  builtin: true,
  dialogue: [
    entry('pack.coder.01', ['arrive'], ['calm'], 'short',
      '环境就绪，今天先拆哪个硬骨头？',
      "Environment's ready—which tough bug are we cracking first?"),
    entry('pack.coder.02', ['tap'], ['curious'], 'medium',
      '被报错气笑了吗？把栈贴进来，一起剥茧。',
      "Annoyed by a stack trace? Paste it in and let's peel it back."),
    entry('pack.coder.03', ['tap'], ['calm'], 'short',
      '深呼吸，代码不会背叛清晰的因果链。',
      'Breathe easy—code always bows to a clean chain of cause and effect.'),
    entry('pack.coder.04', ['run'], ['focused'], 'medium',
      '模块边界越理越清了，保持这个推进节奏。',
      'Module boundaries are sharpening nicely—keep riding this groove.'),
    entry('pack.coder.05', ['run'], ['playful'], 'short',
      '这段敲得好丝滑，像一遍跑通了单测！',
      'Smooth keystrokes—feels like green unit tests on the first run!'),
    entry('pack.coder.06', ['burst'], ['focused'], 'medium',
      '别急着暴力试错，先锁定最小复现步骤更省劲。',
      'Skip brute-force guessing; isolate a minimal repro first.'),
    entry('pack.coder.07', ['burst'], ['playful'], 'medium',
      '退格键快敲冒烟啦，要不要换个干净思路重来？',
      'Your backspace key is smoking—want to step back for a fresh angle?'),
    entry('pack.coder.08', ['sustain'], ['focused'], 'long',
      '上下文给得越扎实，待会儿定位根因就越能一击即中。',
      'Solid context up front turns root-cause hunting into a single shot.'),
    entry('pack.coder.09', ['sustain'], ['calm'], 'medium',
      '长链路重构最考定力，一步一提交最稳妥。',
      'Big refactors reward patience—small, steady commits win the race.'),
    entry('pack.coder.10', ['pause'], ['curious'], 'medium',
      '盯屏幕发呆中？试试把诡异现象用一句话讲给我听。',
      'Staring at the screen? Try rubber-ducking the weird symptom to me.',
      { minQuietMs: 1600 }),
    entry('pack.coder.11', ['pause'], ['calm'], 'long',
      '偶现问题八成藏在时序或缓存里，慢半拍反而看得清。',
      'Flaky bugs love hiding in timing or cache—slowing down reveals them.',
      { minQuietMs: 1800 }),
    entry('pack.coder.12', ['rest'], ['calm'], 'short',
      '等编译的空档，刚好松开鼠标歇歇手腕。',
      'While the build runs, let go of the mouse and rest your wrist.'),
    entry('pack.coder.13', ['idle'], ['curious'], 'medium',
      '光标停好久咯，是在翻文档，还是在脑内推演状态机？',
      "Cursor's quiet—digging through docs or tracing states in your head?",
      { minQuietMs: 10_000 }),
    entry('pack.coder.14', ['break'], ['caring'], 'long',
      '死磕四十五分钟啦，站起来接杯水，回来往往一眼看穿。',
      'Forty-five minutes straight—grab water; fresh eyes spot bugs fast.',
      { weight: 1.55 }),
    entry('pack.coder.15', ['break'], ['caring'], 'medium',
      '脑子过热时别硬改核心逻辑，歇五分钟防手滑。',
      "Don't touch core logic on an overheated brain—take five first.",
      { weight: 1.5 }),
    entry('pack.coder.16', ['night'], ['sleepy'], 'long',
      '深夜很容易把一处小错改成三处新坑，留个备注先睡吧。',
      'Late-night fixes love breeding three new bugs—leave a note and sleep.',
      { minQuietMs: 12_000, weight: 1.45 }),
    entry('pack.coder.17', ['night'], ['calm'], 'medium',
      '凌晨的提交记录最诚实，收完这个分支就合上电脑吧。',
      'Midnight git logs never lie—wrap up this branch and call it a night.',
      { minQuietMs: 12_000 }),
    entry('pack.coder.18', ['night'], ['sleepy'], 'short',
      '服务器也要喘口气，明早清醒再发版更稳。',
      'Even servers need quiet hours—ship it fresh tomorrow morning.',
      { minQuietMs: 12_000 }),
    entry('pack.coder.19', ['longIdle'], ['calm'], 'short',
      '去泡咖啡了吗？工作区我替你稳稳守着。',
      "Stepped out for coffee? I'm keeping an eye on your workspace.",
      { minQuietMs: 60_000 }),
    entry('pack.coder.20', ['leave'], ['caring'], 'medium',
      '收工大吉！记得保存草稿，把烦心报错留在今天。',
      'Calling it a wrap! Save your work and leave stubborn bugs behind.'),
  ],
};

// ============================================================================
// 3. 『番茄钟护眼叮嘱包』（pack.eye_pomodoro · 完整 20 句双语清单）
// ============================================================================

export const EYE_POMODORO_PACK: CompanionTonePack = {
  format: 'senapack-v1',
  id: 'pack.eye_pomodoro',
  name: { 'zh-CN': '番茄钟护眼叮嘱包', en: 'Pomodoro & Eye-Care Pack' },
  description: {
    'zh-CN': '遵循 20-20-20 护眼法则、眨眼润目、肩颈松弛与 45 分钟番茄钟温柔提醒。',
    en: '20 gentle reminders for 20-20-20远眺, posture checks, hydration, and Pomodoro breaks.',
  },
  builtin: true,
  dialogue: [
    entry('pack.eye.01', ['arrive'], ['calm'], 'medium',
      '新一轮专注开始啦，先把坐姿调舒服再开动吧。',
      'Starting a fresh focus block—settle your posture comfortably first.',
      { weight: 1.25, cooldownMs: 1_200_000 }),
    entry('pack.eye.02', ['tap'], ['calm'], 'short',
      '趁点我的这三秒，顺便用力眨两下眼睛润一润。',
      "While you're tapping me, give your eyes two slow, full blinks.",
      { weight: 1.25, cooldownMs: 1_200_000 }),
    entry('pack.eye.03', ['run'], ['focused'], 'short',
      '专注节奏真稳，记得下巴微收别凑屏幕太近哟。',
      'Steady focus flow—just keep a gentle distance from the screen.',
      { weight: 1.2, cooldownMs: 1_200_000 }),
    entry('pack.eye.04', ['sustain'], ['calm'], 'medium',
      '盯同一行字久了容易干涩，顺手抿一口温水吧。',
      'Long stretches dry your eyes out—take a quick sip of warm water.',
      { weight: 1.3, cooldownMs: 1_200_000 }),
    entry('pack.eye.05', ['sustain'], ['focused'], 'medium',
      '连续输出很投入呢，留意双肩自然下沉别耸着。',
      'Deep in the zone—let your shoulders drop loose away from your ears.',
      { weight: 1.25, cooldownMs: 1_200_000 }),
    entry('pack.eye.06', ['pause'], ['calm'], 'medium',
      '停笔想词的间隙，正好抬头望望六米外的远处。',
      'While pausing to think, lift your gaze twenty feet across the room.',
      { minQuietMs: 1800, weight: 1.3, cooldownMs: 1_200_000 }),
    entry('pack.eye.07', ['pause'], ['curious'], 'short',
      '脖子有没有往前探呀？轻轻往后靠回椅背吧。',
      'Creeping toward the monitor? Lean gently back into your chair.',
      { minQuietMs: 1800, weight: 1.25, cooldownMs: 1_200_000 }),
    entry('pack.eye.08', ['rest'], ['calm'], 'medium',
      '手指离开键盘的时候，顺便转转手腕松开紧绷感。',
      'Hands off the keys—roll your wrists slowly to shake off tension.',
      { weight: 1.25, cooldownMs: 1_200_000 }),
    entry('pack.eye.09', ['rest'], ['sleepy'], 'short',
      '闭眼默数五个数，给视网膜放个迷你小假。',
      'Close your eyes for five slow counts and give them a mini break.',
      { weight: 1.25, cooldownMs: 1_200_000 }),
    entry('pack.eye.10', ['idle'], ['calm'], 'medium',
      '窗外光线变了呢，看看屏幕亮度是不是刚刚好。',
      'Ambient light shifted—check that your screen brightness feels soft.',
      { minQuietMs: 12_000, weight: 1.25, cooldownMs: 1_200_000 }),
    entry('pack.eye.11', ['break'], ['caring'], 'long',
      '满一个番茄钟啦！离开座位走两步，眼睛和思路一起透透气。',
      'Full Pomodoro done! Stand up for a short walk to refresh your eyes.',
      { weight: 1.65, cooldownMs: 1_200_000 }),
    entry('pack.eye.12', ['break'], ['caring'], 'medium',
      '四十五分钟达成，去窗边看看树影或远处的天空吧。',
      'Forty-five minutes complete—go look at distant trees or open sky.',
      { weight: 1.6, cooldownMs: 1_200_000 }),
    entry('pack.eye.13', ['break'], ['caring'], 'long',
      '眼睛亮红灯前要先哄哄它，闭目揉揉眉心再继续。',
      'Pamper your eyes before they ache—close them and ease your brow.',
      { weight: 1.6, cooldownMs: 1_200_000 }),
    entry('pack.eye.14', ['break'], ['caring'], 'medium',
      '水杯是不是见底啦？起身添满温水顺便拉伸一下后背。',
      'Water cup running low? Rise for a warm refill and stretch your back.',
      { weight: 1.6, cooldownMs: 1_200_000 }),
    entry('pack.eye.15', ['break'], ['caring'], 'short',
      '这一节高效收官，先歇够五分钟再开下一局。',
      'Great focus sprint—take a full five-minute breather before the next.',
      { weight: 1.55, cooldownMs: 1_200_000 }),
    entry('pack.eye.16', ['night'], ['calm'], 'medium',
      '入夜后记得开暖色护眼灯，别留屏幕一束孤光刺眼。',
      "Keep a warm desk lamp on at night so the screen isn't glaring alone.",
      { minQuietMs: 12_000, weight: 1.4, cooldownMs: 1_200_000 }),
    entry('pack.eye.17', ['night'], ['sleepy'], 'long',
      '夜深瞳孔更容易疲劳，调低两档亮度，看完这段就歇吧。',
      'Eyes tire twice as fast late at night—dim two notches and wrap up.',
      { minQuietMs: 12_000, weight: 1.45, cooldownMs: 1_200_000 }),
    entry('pack.eye.18', ['night'], ['sleepy'], 'short',
      '干涩的眼睛在催你睡觉啦，热敷一下最解乏。',
      'Tired eyes are voting for sleep—a warm compress works wonders now.',
      { minQuietMs: 12_000, weight: 1.4, cooldownMs: 1_200_000 }),
    entry('pack.eye.19', ['longIdle'], ['calm'], 'medium',
      '离开屏幕去休息了吗？真棒，眼睛一定松了一大口气。',
      'Away from the screen for a real break? Nice—your eyes thank you.',
      { minQuietMs: 60_000, weight: 1.3, cooldownMs: 1_200_000 }),
    entry('pack.eye.20', ['leave'], ['caring'], 'short',
      '暂别屏幕，记得往远处多看两眼绿色哟。',
      'Stepping away—treat your eyes to something green in the distance.',
      { weight: 1.35, cooldownMs: 1_200_000 }),
  ],
};

// ============================================================================
// 4. 『节气与时令彩蛋包』（pack.seasonal_almanac · 完整 24 句双语 + 本地时令过滤）
// ============================================================================

export const SEASONAL_ALMANAC_PACK: CompanionTonePack = {
  format: 'senapack-v1',
  id: 'pack.seasonal_almanac',
  name: { 'zh-CN': '节气与时令彩蛋包', en: 'Solar Terms & Weekly Almanac Pack' },
  description: {
    'zh-CN': '覆盖四季 16 节气、周一早安、周中续航、周五收工与周末慢享 24 句本地日历彩蛋。',
    en: '24 offline calendar Easter eggs for solar terms, Monday mornings, Friday sign-offs, and weekends.',
  },
  builtin: true,
  dialogue: [
    entry('pack.season.01', ['arrive'], ['calm'], 'medium',
      '立春风解冻，新岁第一缕好思路也跟着发芽啦。',
      'Spring begins and frost thaws—fresh ideas are sprouting right on cue.',
      { weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['lichun'] } }),
    entry('pack.season.02', ['idle', 'pause'], ['calm'], 'medium',
      '雨水润物细无声，慢点铺垫上下文最养好词。',
      'Gentle spring rain—patiently laying out context grows the richest prose.',
      { minQuietMs: 1500, weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['yushui'] } }),
    entry('pack.season.03', ['burst', 'run'], ['playful'], 'short',
      '春雷一响万物醒，这串连击直接把灵感震醒啦！',
      'Spring thunder wakes the earth—that typing burst sparked pure magic!',
      { weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['jingzhe'] } }),
    entry('pack.season.04', ['break'], ['caring'], 'medium',
      '谷雨宜饮新茶，起身泡杯热茶润润嗓子再忙吧。',
      'Grain Rain calls for fresh tea—step up for a warm cup before going on.',
      { weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['guyu', 'qingming'] } }),
    entry('pack.season.05', ['arrive', 'tap'], ['curious'], 'short',
      '立夏风暖，案头清朗，今天想摘哪颗灵感果子？',
      'Early summer breeze at your desk—which bright idea are we picking first?',
      { weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['lixia'] } }),
    entry('pack.season.06', ['sustain'], ['focused'], 'medium',
      '芒种忙种，今天埋下的细致约束都会结成稳当交付。',
      'Busy planting season—every clear constraint you sow pays off in full.',
      { weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['mangzhong', 'xiaoman'] } }),
    entry('pack.season.07', ['break'], ['caring'], 'long',
      '夏至白昼最长，也别把精力一次透支完，歇五分钟乘乘凉。',
      'Longest daylight of the year, yet pace yourself—take five to cool down.',
      { weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['xiazhi'] } }),
    entry('pack.season.08', ['rest', 'idle'], ['calm'], 'medium',
      '暑气蒸腾时最忌心浮，心静下来词句自然清凉通透。',
      'Midsummer heat tests patience; a calm mind keeps every line crisp.',
      { weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['dashu', 'xiaoshu'] } }),
    entry('pack.season.09', ['arrive'], ['calm'], 'short',
      '一叶知秋，暑气渐消，正是沉下心梳理长文的好时候。',
      'First touch of autumn—crisp air makes structuring deep thoughts effortless.',
      { weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['liqiu', 'chushu'] } }),
    entry('pack.season.10', ['night'], ['calm'], 'medium',
      '白露夜凉如水，披件薄外套再陪你收完这段尾。',
      'White Dew brings cool nights—drape a light layer on while we wrap up.',
      { minQuietMs: 10_000, weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['bailu'] } }),
    entry('pack.season.11', ['sustain', 'pause'], ['calm'], 'medium',
      '秋分昼夜均平，背景与指令也要讲究个恰到好处的平衡。',
      'Autumn Equinox balances day and night—just like context and constraints.',
      { weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['qiufen', 'chunfen'] } }),
    entry('pack.season.12', ['break'], ['caring'], 'medium',
      '霜降柿子红，手脚容易凉，去捧杯热饮暖暖手掌吧。',
      "Frost's Descent chills the fingertips—go cradle a warm mug for a bit.",
      { weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['shuangjiang', 'hanlu'] } }),
    entry('pack.season.13', ['arrive'], ['calm'], 'medium',
      '立冬宜藏锋蓄力，桌角热可可备好啦，暖暖和和开工。',
      'Winter arrives—steaming cocoa is waiting on the desk as we dive in.',
      { weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['lidong'] } }),
    entry('pack.season.14', ['idle', 'rest'], ['sleepy', 'calm'], 'medium',
      '小雪天最适合窝在暖光里，把碎念头慢慢焙成好词。',
      'Light Snow weather—cozy desk light is made for slow-roasting raw ideas.',
      { weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['xiaoxue', 'daxue'] } }),
    entry('pack.season.15', ['night'], ['sleepy'], 'long',
      '冬至夜最长，记得吃口热乎的早点歇，别和漫漫长夜硬熬。',
      'Winter Solstice holds the longest night—have a warm bite and rest early.',
      { minQuietMs: 10_000, weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['dongzhi'] } }),
    entry('pack.season.16', ['leave'], ['caring'], 'medium',
      '大寒岁底寒意重，收好电脑揣暖兜，春信就在转角啦。',
      'Deepest winter chill outside—pack up warm; spring is right round the bend.',
      { weight: 1.65, cooldownMs: 14_400_000, when: { solarTerms: ['dahan', 'xiaohan'] } }),

    entry('pack.season.17', ['arrive'], ['calm'], 'medium',
      '周一早安！不用一下冲太猛，先挑件最顺手的小事热身。',
      'Happy Monday morning! Start gentle—pick one easy win to warm up first.',
      { weight: 1.75, cooldownMs: 7_200_000, when: { weekdays: [1], hourRange: [6, 12] } }),
    entry('pack.season.18', ['tap', 'pause'], ['curious'], 'medium',
      '脑袋还在开机读条吗？把零散想法丢给我帮你排个序。',
      "Brain still booting up? Toss me your messy notes and let's sort them out.",
      { weight: 1.7, cooldownMs: 7_200_000, when: { weekdays: [1], hourRange: [6, 12] } }),
    entry('pack.season.19', ['sustain', 'break'], ['focused', 'caring'], 'medium',
      '一周过半啦，稳住这个配速，下半场会越写越顺手。',
      'Halfway through the week—hold this steady pace and coast smoothly home.',
      { weight: 1.6, cooldownMs: 7_200_000, when: { weekdays: [3] } }),
    entry('pack.season.20', ['run', 'burst'], ['playful'], 'medium',
      '周五下午手速都变轻快啦，早点清完待办迎周末哟！',
      'Friday afternoon fingers fly faster—clear that queue and claim the weekend!',
      { weight: 1.75, cooldownMs: 7_200_000, when: { weekdays: [5], hourRange: [15, 19] } }),
    entry('pack.season.21', ['leave'], ['caring'], 'medium',
      '周五收工快乐！合上屏幕去吹吹晚风，工作留给下周吧。',
      'Happy Friday sign-off! Close the lid, catch the breeze, and truly unplug.',
      { weight: 1.8, cooldownMs: 7_200_000, when: { weekdays: [5], hourRange: [16, 23] } }),
    entry('pack.season.22', ['break', 'leave'], ['caring'], 'short',
      '本周圆满通关，快去赴你的周末好心情吧！',
      'Week officially cleared—go enjoy every bit of your well-earned weekend!',
      { weight: 1.75, cooldownMs: 7_200_000, when: { weekdays: [5], hourRange: [17, 24] } }),
    entry('pack.season.23', ['arrive', 'idle'], ['calm'], 'medium',
      '周末还来记灵感呀？不赶死线的时候，词句最自在灵动。',
      'Tinkering on the weekend? Ideas sparkle brightest with zero deadlines.',
      { weight: 1.65, cooldownMs: 7_200_000, when: { weekdays: [0, 6], hourRange: [7, 21] } }),
    entry('pack.season.24', ['night'], ['sleepy'], 'medium',
      '周日夜里别给自己攒焦虑，早点睡个好觉明天自然从容。',
      'Skip the Sunday-night stress—a good sleep sets tomorrow up effortlessly.',
      { minQuietMs: 10_000, weight: 1.7, cooldownMs: 7_200_000, when: { weekdays: [0], hourRange: [21, 24] } }),
  ],
};

export const USER_SELECTABLE_BUILTIN_PACKS: readonly CompanionTonePack[] = [
  GUOCHAO_ELEGANCE_PACK,
  CODER_SHIELD_PACK,
  EYE_POMODORO_PACK,
  SEASONAL_ALMANAC_PACK,
] as const;

export const SKIN_AUTO_PACK_MAP: Record<string, CompanionTonePack> = {
  qingci: SKIN_QINGCI_PACK,
  jinli: SKIN_JINLI_PACK,
  shanhai: SKIN_SHANHAI_PACK,
  patissier: SKIN_PATISSIER_PACK,
};

const VALID_ID_RE = /^[A-Za-z][A-Za-z0-9]*(?:[._-][A-Za-z0-9]+)*$/;

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Tolerant parser for external `.senapack.json` files:
 * Isolates bad individual dialogue entries into `quarantined` rather than crashing the whole pack.
 */
export function parseExternalTonePack(
  rawJson: string,
  sourceName: string
): { pack: CompanionTonePack | null; quarantined: QuarantineNotice[] } {
  const quarantined: QuarantineNotice[] = [];
  if (typeof rawJson !== 'string' || new TextEncoder().encode(rawJson).byteLength > 64 * 1024) {
    quarantined.push({ source: sourceName, reason: 'exceeds 64 KiB pack limit' });
    return { pack: null, quarantined };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    quarantined.push({ source: sourceName, reason: 'invalid JSON syntax' });
    return { pack: null, quarantined };
  }
  if (!isObj(parsed) || parsed.format !== 'senapack-v1' || typeof parsed.id !== 'string' || !VALID_ID_RE.test(parsed.id)) {
    quarantined.push({ source: sourceName, reason: 'missing format="senapack-v1" or valid pack id' });
    return { pack: null, quarantined };
  }
  const rawName = parsed.name;
  let zhName = parsed.id;
  let enName = parsed.id;
  if (typeof rawName === 'string' && rawName.trim()) {
    zhName = enName = rawName.trim().slice(0, 48);
  } else if (isObj(rawName)) {
    const z = typeof rawName['zh-CN'] === 'string' ? rawName['zh-CN'].trim() : '';
    const e = typeof rawName.en === 'string' ? rawName.en.trim() : '';
    zhName = (z || e || parsed.id).slice(0, 48);
    enName = (e || z || parsed.id).slice(0, 64);
  }
  if (!Array.isArray(parsed.dialogue)) {
    quarantined.push({ source: sourceName, reason: 'dialogue must be an array' });
    return { pack: null, quarantined };
  }

  const validEntries: PackDialogueEntry[] = [];
  for (let i = 0; i < Math.min(parsed.dialogue.length, 256); i++) {
    const row = parsed.dialogue[i];
    if (!isObj(row)) {
      quarantined.push({ source: sourceName, entryId: `#${i}`, reason: 'entry is not an object' });
      continue;
    }
    const rowId = typeof row.id === 'string' && row.id.length <= 64 && VALID_ID_RE.test(row.id)
      ? row.id
      : `${parsed.id}.line_${i + 1}`;
    const rawScenes = Array.isArray(row.scenes)
      ? row.scenes.filter((s): s is Scene => typeof s === 'string' && (SCENES as readonly string[]).includes(s))
      : [];
    const rawEmotions = Array.isArray(row.emotions)
      ? row.emotions.filter((em): em is Emotion => typeof em === 'string' && (EMOTIONS as readonly string[]).includes(em))
      : [];
    if (rawScenes.length === 0 || rawEmotions.length === 0) {
      quarantined.push({ source: sourceName, entryId: rowId, reason: 'missing valid scenes or emotions' });
      continue;
    }
    let text: PackDialogueEntry['text'] | null = null;
    if (typeof row.text === 'string' && row.text.trim()) {
      text = row.text.trim();
    } else if (isObj(row.text)) {
      const z = typeof row.text['zh-CN'] === 'string' ? row.text['zh-CN'].trim() : '';
      const e = typeof row.text.en === 'string' ? row.text.en.trim() : '';
      if (z || e) text = { ...(z ? { 'zh-CN': z } : {}), ...(e ? { en: e } : {}) };
    }
    if (!text) {
      quarantined.push({ source: sourceName, entryId: rowId, reason: 'empty text' });
      continue;
    }
    const length = row.length === 'short' || row.length === 'medium' || row.length === 'long'
      ? row.length
      : undefined;
    const weight = typeof row.weight === 'number' && Number.isFinite(row.weight) && row.weight > 0
      ? Math.min(100, Math.max(0.05, row.weight))
      : 1.3;
    const cooldownMs = typeof row.cooldownMs === 'number' && Number.isInteger(row.cooldownMs) && row.cooldownMs >= 0
      ? Math.min(7 * 86_400_000, row.cooldownMs)
      : 600_000;
    const minQuietMs = typeof row.minQuietMs === 'number' && Number.isInteger(row.minQuietMs) && row.minQuietMs >= 0
      ? row.minQuietMs
      : 0;

    let when: DialogueTimeCondition | undefined;
    if (isObj(row.when)) {
      const st = Array.isArray(row.when.solarTerms)
        ? row.when.solarTerms.filter((t): t is typeof SOLAR_TERMS[number] =>
            typeof t === 'string' && (SOLAR_TERMS as readonly string[]).includes(t))
        : undefined;
      const wd = Array.isArray(row.when.weekdays)
        ? row.when.weekdays.filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6)
        : undefined;
      const hr = Array.isArray(row.when.hourRange) &&
        row.when.hourRange.length === 2 &&
        typeof row.when.hourRange[0] === 'number' &&
        typeof row.when.hourRange[1] === 'number'
        ? ([row.when.hourRange[0], row.when.hourRange[1]] as const)
        : undefined;
      if ((st && st.length) || (wd && wd.length) || hr) {
        when = { ...(st?.length ? { solarTerms: st } : {}), ...(wd?.length ? { weekdays: wd } : {}), ...(hr ? { hourRange: hr } : {}) };
      }
    }

    validEntries.push({
      id: rowId,
      scenes: [...new Set(rawScenes)],
      emotions: [...new Set(rawEmotions)],
      ...(length ? { length } : {}),
      text,
      weight,
      cooldownMs,
      minQuietMs,
      ...(when ? { when } : {}),
    });
  }

  return {
    pack: {
      format: 'senapack-v1',
      id: parsed.id,
      name: { 'zh-CN': zhName, en: enName },
      ...(isObj(parsed.description)
        ? {
            description: {
              'zh-CN': String(parsed.description['zh-CN'] ?? parsed.description.en ?? '').slice(0, 160),
              en: String(parsed.description.en ?? parsed.description['zh-CN'] ?? '').slice(0, 240),
            },
          }
        : {}),
      ...(typeof parsed.author === 'string' ? { author: parsed.author.slice(0, 64) } : {}),
      builtin: false,
      dialogue: validEntries,
    },
    quarantined,
  };
}
