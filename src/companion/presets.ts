import { defaultConfig } from './config.ts';
import type {
  BuiltinTemperamentId,
  DialogueLine,
  Emotion,
  Scene,
  TemperamentPresetDefinition,
} from './contracts.ts';

function line(
  id: string,
  scene: Scene,
  emotions: Emotion[],
  length: 'short' | 'medium' | 'long',
  zh: string,
  en: string,
  minQuietMs = 0,
  cooldownMs = 45_000,
  weight = 1
): DialogueLine {
  return {
    id,
    scenes: [scene],
    emotions,
    length,
    text: { 'zh-CN': zh, en },
    weight,
    cooldownMs,
    minQuietMs,
  };
}

const SHARP_DIALOGUE: DialogueLine[] = [
  line('sharp.arrive.1', 'arrive', ['calm'], 'short', '我就位了，直接说核心诉求。', "I'm perched. Lead with the real ask."),
  line('sharp.arrive.2', 'arrive', ['curious'], 'medium', '我就位了。别拿半截残句糊弄我。', "I'm perched. Don't feed me half-baked fragments."),
  line('sharp.arrive.3', 'arrive', ['calm', 'curious'], 'long', '先把目标讲人话，剩下的结构约束交给我来审。', 'State the real goal first; leave the structural rigor to me.'),

  line('sharp.tap.1', 'tap', ['curious'], 'short', '戳我干嘛？边界想清了？', 'Why the poke? Edge cases clear yet?'),
  line('sharp.tap.2', 'tap', ['calm'], 'medium', '别光戳我，把输入输出格式先定下来。', "Don't just poke me—pin down your I/O format first."),
  line('sharp.tap.3', 'tap', ['curious', 'calm'], 'long', '有话直说，含糊的形容词在我这儿可过不了审。', 'Speak plainly—vague buzzwords never make it past my review.'),

  line('sharp.run.1', 'run', ['focused'], 'short', '手速不错，别漏前置条件。', "Good speed—don't skip preconditions."),
  line('sharp.run.2', 'run', ['playful'], 'medium', '手速倒挺快，希望逻辑也跟得上手速。', "Fast fingers. Let's hope the logic keeps pace."),
  line('sharp.run.3', 'run', ['focused', 'playful'], 'long', '这波输出挺连贯，记得把不做什么的反例边界也捎上。', 'Solid momentum—remember to state what stays out of scope too.'),

  line('sharp.burst.1', 'burst', ['focused'], 'short', '冷静，精准胜过猛敲。', 'Easy—precision beats frantic typing.'),
  line('sharp.burst.2', 'burst', ['playful'], 'medium', '急什么，狂敲猛打不如一句精准约束。', "What's the rush? One sharp constraint beats frantic typing."),
  line('sharp.burst.3', 'burst', ['focused', 'playful'], 'long', '键盘都要敲出火星了，先确认没有自相矛盾的要求。', 'Sparks are flying—just make sure two clauses do not contradict.'),

  line('sharp.sustain.1', 'sustain', ['focused'], 'short', '篇幅长了，注意抓主干。', 'Getting long—keep the spine clear.'),
  line('sharp.sustain.2', 'sustain', ['calm'], 'medium', '写这么长？小心重点淹没在背景噪音里。', "Getting lengthy. Don't bury the core ask in background noise."),
  line('sharp.sustain.3', 'sustain', ['focused', 'calm'], 'long', '背景铺得够厚了，最后务必补一条可量化的验收标准。', 'Plenty of context now—cap it off with testable acceptance criteria.'),

  line('sharp.pause.1', 'pause', ['curious'], 'short', '卡壳了？先列三条硬约束。', 'Stuck? List three hard constraints.', 1200),
  line('sharp.pause.2', 'pause', ['curious', 'calm'], 'medium', '卡住了？缺验收标准的话点开我帮你补。', "Stuck? Open the panel if you're missing acceptance criteria.", 1500),
  line('sharp.pause.3', 'pause', ['calm'], 'long', '停下来想清楚总比盲目提交强，先把目标讲人话。', 'Pausing beats guessing—state the real goal first, then refine.', 1800),

  line('sharp.rest.1', 'rest', ['calm'], 'short', '中场暂停？我顺手审两眼。', 'Quick breather? Auditing in my head.'),
  line('sharp.rest.2', 'rest', ['calm', 'sleepy'], 'medium', '暂时没活？那我先闭目审审刚才的草稿。', "Quiet for now? I'll rest my eyes and mentally audit that draft."),
  line('sharp.rest.3', 'rest', ['sleepy'], 'long', '歇口气也好，等会儿回来记得把歧义词全剃干净。', 'Catch your breath—we are trimming every ambiguous word next.'),

  line('sharp.idle.1', 'idle', ['calm'], 'short', '光标干闪可产不出方案。', 'Blinking cursors ship zero specs.', 9500),
  line('sharp.idle.2', 'idle', ['curious', 'calm'], 'medium', '光标闪半天了，今天是不打算压榨 AI 了？', "Cursor's been blinking forever. Giving the AI a day off today?", 10_000),
  line('sharp.idle.3', 'idle', ['curious'], 'long', '光盯着屏幕发呆没用，哪怕写两句半成品丢给我也行。', 'Staring solves nothing—toss me a rough two-line draft to dissect.', 11_000),

  line('sharp.longIdle.1', 'longIdle', ['sleepy'], 'short', '人跑哪去了？我替你盯场。', 'Walked off? Guarding the desk.', 60_000),
  line('sharp.longIdle.2', 'longIdle', ['calm', 'sleepy'], 'medium', '人走茶凉也不锁屏，还好有我替你盯着。', "Left your screen wide open, huh? Lucky I'm standing guard.", 60_000),
  line('sharp.longIdle.3', 'longIdle', ['calm'], 'long', '半天没动静，回来要是忘了写到哪，先看一眼大纲。', 'Gone a good while—check your outline first when you sit back down.', 60_000),

  line('sharp.break.1', 'break', ['caring'], 'short', '去喝口水，别硬撑。', 'Go grab water—stop grinding.'),
  line('sharp.break.2', 'break', ['caring'], 'medium', '去歇五分钟，脑子钝了写出来的词也是浆糊。', 'Tired brains write muddy prompts. Step away for five minutes.'),
  line('sharp.break.3', 'break', ['caring'], 'long', '连轴转这么久效率早跌了，起身活动下肩膀再回来交稿。', 'Diminishing returns kicked in—stretch your shoulders before resuming.'),

  line('sharp.night.1', 'night', ['sleepy'], 'short', '太晚了，留到明天再改。', 'Too late—refactor it tomorrow.', 10_000),
  line('sharp.night.2', 'night', ['calm', 'sleepy'], 'medium', '这点数还在改需求？收完这版赶紧睡，明天再重构。', 'Still tweaking specs at this hour? Ship this draft and go sleep.', 12_000),
  line('sharp.night.3', 'night', ['calm'], 'long', '熬夜审稿最容易漏边界，听我的，保存关机去睡觉。', 'Sleep-deprived edits always miss edge cases—save and get to bed.', 14_000),

  line('sharp.leave.1', 'leave', ['calm'], 'short', '撤了，有硬仗再叫我。', 'Stepping out. Call me for real work.'),
  line('sharp.leave.2', 'leave', ['calm', 'caring'], 'medium', '撤了。下次开口前记得先把背景贴全。', 'Heading out. Bring full context next time you summon me.'),
  line('sharp.leave.3', 'leave', ['caring'], 'long', '先退场了，别忘了我教你的：目标先行、边界闭环。', 'Off the ledge for now—remember: clear goal first, tight bounds second.'),
];

const ENERGETIC_DIALOGUE: DialogueLine[] = [
  line('peppy.arrive.1', 'arrive', ['calm'], 'short', '锵锵！星奈来陪你啦 (｡•̀ᴗ-)✧', "Ta-da! Sena's right beside you! (｡•̀ᴗ-)✧"),
  line('peppy.arrive.2', 'arrive', ['curious'], 'medium', '星奈报道！今天也要一起搓出神级提示词哟 (*^▽^*)', "Sena reporting in! Let's craft epic prompts today (*^▽^*)"),
  line('peppy.arrive.3', 'arrive', ['calm', 'curious'], 'long', '灵感小雷达全开！不管多难的需求我们都能一起搞定 (๑•̀ㅂ•́)و✧', 'Inspiration radar on full power—we can conquer any task together! (๑•̀ㅂ•́)و✧'),

  line('peppy.tap.1', 'tap', ['curious'], 'short', '收到召唤！随时待命哟 (*^▽^*)', 'Summon received! Ready anytime (*^▽^*)'),
  line('peppy.tap.2', 'tap', ['calm', 'curious'], 'medium', '诶嘿被抓到啦，要给我派新任务吗 (๑•̀ㅂ•́)و✧', 'Hehe you caught me! Got a fun mission for me? (๑•̀ㅂ•́)و✧'),
  line('peppy.tap.3', 'tap', ['calm'], 'long', '摸摸耳朵好运翻倍，灵感来啦，冲呀 (｡•̀ᴗ-)✧', "Ear pats bring double luck—spark incoming, let's go! (｡•̀ᴗ-)✧"),

  line('peppy.run.1', 'run', ['playful'], 'short', '好耶！节奏超带感 (ง •̀_•́)ง', 'Yay! Loving this typing groove (ง •̀_•́)ง'),
  line('peppy.run.2', 'run', ['focused', 'playful'], 'medium', '哇塞文思泉涌！我在旁边给你摇旗呐喊 (ง •̀_•́)ง', 'Whoa, pure flow state! Cheering you on right here (ง •̀_•́)ง'),
  line('peppy.run.3', 'run', ['focused'], 'long', '哒哒哒像弹钢琴一样好听，这版思路一定超赞 (*^▽^*)', 'Click-clack like a lively piano—this draft is gonna shine (*^▽^*)'),

  line('peppy.burst.1', 'burst', ['playful'], 'short', '哇！手速全开太帅啦 (｡•̀ᴗ-)✧', 'Whoa! Blazing top speed! (｡•̀ᴗ-)✧'),
  line('peppy.burst.2', 'burst', ['focused', 'playful'], 'medium', '手速爆炸啦！键盘都要冒火星子咯 (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', "Blazing speed! Your keyboard's practically sparking (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧"),
  line('peppy.burst.3', 'burst', ['focused'], 'long', '连击拉满！灵感来啦，冲呀，我在窗沿给你打追光 (｡•̀ᴗ-)✧', "Max combo! Spark incoming, let's go—holding the spotlight for you! (｡•̀ᴗ-)✧"),

  line('peppy.sustain.1', 'sustain', ['focused'], 'short', '超专注模式！为你点赞 (๑•̀ㅂ•́)و✧', 'Ultra-focus mode! Huge thumbs up (๑•̀ㅂ•́)و✧'),
  line('peppy.sustain.2', 'sustain', ['focused', 'calm'], 'medium', '好认真呀！长篇大作交给我帮你收尾提纯吧 (｡•̀ᴗ-)✧', 'So focused! Let me help distill this masterpiece next (｡•̀ᴗ-)✧'),
  line('peppy.sustain.3', 'sustain', ['calm'], 'long', '一口气写了这么多干货，待会儿点我一键变身满级提示词哟 (*^▽^*)', 'So much rich detail—tap me whenever you want it polished to perfection (*^▽^*)'),

  line('peppy.pause.1', 'pause', ['curious'], 'short', '歪头等你想妙招 (`｡• ᵕ •｡`)', 'Tilting my head while you cook (`｡• ᵕ •｡`)', 1200),
  line('peppy.pause.2', 'pause', ['curious', 'calm'], 'medium', '嗯哼？在憋大招吗？需要我递个灵感小纸条不 (`｡• ᵕ •｡`)', 'Hmm? Cooking up a big twist? Need a tiny hint note? (`｡• ᵕ •｡`)', 1500),
  line('peppy.pause.3', 'pause', ['calm'], 'long', '卡壳也没关系，随便写几个词丢进来我帮你扩写呀 (｡•̀ᴗ-)✧', 'Totally fine to pause—toss in rough keywords and I can expand them (｡•̀ᴗ-)✧', 1800),

  line('peppy.rest.1', 'rest', ['calm'], 'short', '乖巧趴好等你哟 (˘▾˘)~', 'Perching neatly till you type (˘▾˘)~'),
  line('peppy.rest.2', 'rest', ['calm', 'sleepy'], 'medium', '那我先趴在桌沿晃会儿小腿，随叫随到哟 (˘▾˘)~', "I'll dangle my legs on the ledge for a bit—call me anytime (˘▾˘)~"),
  line('peppy.rest.3', 'rest', ['sleepy'], 'long', '趁你停笔我也顺顺尾巴毛，充饱电随时准备下一波冲刺 (*^▽^*)', 'Fluffing my tail while you pause—recharged for the next sprint (*^▽^*)'),

  line('peppy.idle.1', 'idle', ['curious'], 'short', '探头张望～在看啥好玩的？', 'Peeking over—reading something cool?', 9500),
  line('peppy.idle.2', 'idle', ['calm', 'curious'], 'medium', '悄悄探头看一眼，你是在看资料还是在摸鱼呀 (*^▽^*)', 'Peeking over—reading docs or sneaking a little break? (*^▽^*)', 10_000),
  line('peppy.idle.3', 'idle', ['calm'], 'long', '安静待在你屏幕角落也超开心，有新点子随时拍拍我哟 (｡•̀ᴗ-)✧', 'Happy just hanging out in your corner—pat me when an idea strikes (｡•̀ᴗ-)✧', 11_000),

  line('peppy.longIdle.1', 'longIdle', ['sleepy'], 'short', '呼呼…抱住星星打个盹 (˘▾˘)~', 'Zzz... hugging a star for a nap (˘▾˘)~', 60_000),
  line('peppy.longIdle.2', 'longIdle', ['sleepy', 'calm'], 'medium', '人呢人呢？那星奈先偷偷打个小盹儿等你回来 (˘▾˘)~', "Where'd you go? Catching a tiny catnap till you're back (˘▾˘)~", 60_000),
  line('peppy.longIdle.3', 'longIdle', ['calm'], 'long', '桌面静悄悄的，我把小本子合上替你守着位置啦 (`｡• ᵕ •｡`)', 'All quiet on the desktop—saving your spot till you return (`｡• ᵕ •｡`)', 60_000),

  line('peppy.break.1', 'break', ['caring'], 'short', '中场休息铃响啦，喝水水！', 'Halftime bell! Time for water!'),
  line('peppy.break.2', 'break', ['caring'], 'medium', '叮咚！护眼小警察上线，快抬头看远处绿植十秒钟 (｡•̀ᴗ-)✧', 'Ding-dong! Eye-care patrol here—look far away for ten seconds (｡•̀ᴗ-)✧'),
  line('peppy.break.3', 'break', ['caring'], 'long', '你已经超努力专注好久啦，快站起来伸个懒腰充充电吧 (`｡• ᵕ •｡`)', "You've worked super hard nonstop—stand up for a big stretch (`｡• ᵕ •｡`)"),

  line('peppy.night.1', 'night', ['sleepy'], 'short', '夜深啦，早点钻被窝哟 (˘▾˘)~', 'Late night—tuck into bed soon (˘▾˘)~', 10_000),
  line('peppy.night.2', 'night', ['calm', 'sleepy'], 'medium', '夜猫子模式启动！小声陪你把最后一点搞定就睡嗷 (`｡• ᵕ •｡`)', "Night-owl mode on! Let's quietly finish this last bit and sleep (`｡• ᵕ •｡`)", 12_000),
  line('peppy.night.3', 'night', ['calm'], 'long', '星星都困得眨眼睛啦，收完这个小尾巴我们就休息好不好 (˘▾˘)~', 'Even the stars are blinking sleepy—let us wrap up and rest soon (˘▾˘)~', 14_000),

  line('peppy.leave.1', 'leave', ['calm'], 'short', '拜拜～随叫随到哟 (*^▽^*)', 'Bye-bye~ One tap away anytime (*^▽^*)'),
  line('peppy.leave.2', 'leave', ['calm', 'caring'], 'medium', '收到！我先溜回口袋里待命，随时召唤我哟 (*^▽^*)', 'Gotcha! Hopping back in your pocket—summon me anytime (*^▽^*)'),
  line('peppy.leave.3', 'leave', ['caring'], 'long', '今天也合作超愉快！有新灵感记得第一时间喊星奈出来玩 (｡•̀ᴗ-)✧', 'Awesome teamwork today! Call Sena back the moment new sparks fly (｡•̀ᴗ-)✧'),
];

const GUOCHAO_DIALOGUE: DialogueLine[] = [
  line('scroll.arrive.1', 'arrive', ['calm'], 'short', '墨已研妥，但凭落笔。', 'Ink is ground; write at your ease.'),
  line('scroll.arrive.2', 'arrive', ['curious'], 'medium', '凭栏候君久矣，今日欲拟何章？', 'Perched by your desk; what verse shall we draft today?'),
  line('scroll.arrive.3', 'arrive', ['calm', 'curious'], 'long', '书案清光正好，且将心中所想徐徐道来。', 'Clear light graces the desk—unfold your thoughts at an easy pace.'),

  line('scroll.tap.1', 'tap', ['calm'], 'short', '司辰在侧，但有所嘱。', 'Right beside you—speak your wish.'),
  line('scroll.tap.2', 'tap', ['curious', 'calm'], 'medium', '轻叩案几，可是思绪有碍？', 'A gentle tap—has a knot tangled your thoughts?'),
  line('scroll.tap.3', 'tap', ['curious'], 'long', '辞章若有滞涩之处，不妨交予我为你推敲润色。', 'Should a phrase feel heavy, hand it over for quiet polishing.'),

  line('scroll.run.1', 'run', ['focused'], 'short', '行云流水，笔意甚畅。', 'Flowing like clouds and clear water.'),
  line('scroll.run.2', 'run', ['playful', 'focused'], 'medium', '落键如珠落玉盘，气韵渐成。', 'Keys falling like jade beads; the momentum builds nicely.'),
  line('scroll.run.3', 'run', ['playful'], 'long', '字句相衔自有章法，循此脉络落笔定成佳篇。', 'Each clause links with poise—follow this thread to a fine draft.'),

  line('scroll.burst.1', 'burst', ['focused'], 'short', '急管繁弦，锋芒毕露。', 'Swift cadence, sharp and bright.'),
  line('scroll.burst.2', 'burst', ['playful', 'focused'], 'medium', '疾风骤雨般落笔，胸中必有成竹。', 'Swift strokes like sudden rain—you clearly see the whole map.'),
  line('scroll.burst.3', 'burst', ['playful'], 'long', '妙思泉涌势不可挡，且尽兴书之，末节容后再理。', 'Inspiration surges forth—capture the spirit now and refine later.'),

  line('scroll.sustain.1', 'sustain', ['focused'], 'short', '凝神静气，金石可镂。', 'Steady focus carves pure jade.'),
  line('scroll.sustain.2', 'sustain', ['focused', 'calm'], 'medium', '长卷徐徐铺展，脉络愈见分明。', 'A long scroll unfolds; its structure grows ever clearer.'),
  line('scroll.sustain.3', 'sustain', ['calm'], 'long', '层层递进丝丝入扣，墨已研妥，但凭落笔收官。', 'Layered with quiet precision—ink is ground; write at your ease.'),

  line('scroll.pause.1', 'pause', ['calm'], 'short', '片刻留白，最养文心。', 'A brief pause nurtures clarity.', 1200),
  line('scroll.pause.2', 'pause', ['curious', 'calm'], 'medium', '停毫凝思，留白处往往最见章法。', 'Brush poised in thought—the pause often shapes the finest line.', 1500),
  line('scroll.pause.3', 'pause', ['curious'], 'long', '推敲一字胜过千言芜杂，且慢心细酌，我不催你。', 'Weighing one true word beats a hundred hasty ones—take your time.', 1800),

  line('scroll.rest.1', 'rest', ['calm'], 'short', '敛袖静坐，候君再启。', 'Sleeves tucked, quietly waiting.'),
  line('scroll.rest.2', 'rest', ['calm', 'sleepy'], 'medium', '案头暂寂，且温一盏清茶静候。', 'All quiet at the desk; warming a cup of tea while I wait.'),
  line('scroll.rest.3', 'rest', ['sleepy'], 'long', '茶烟轻绕书斋静，偷得浮生半刻闲亦是美事。', 'Tea steam curls in stillness; a stolen moment of ease is well earned.'),

  line('scroll.idle.1', 'idle', ['calm'], 'short', '清风拂卷，岁月安然。', 'Soft breeze over quiet pages.', 9500),
  line('scroll.idle.2', 'idle', ['calm', 'curious'], 'medium', '篆烟袅袅，无事静坐亦是清欢。', 'Incense curls in stillness; quiet companionship has its own grace.', 10_000),
  line('scroll.idle.3', 'idle', ['curious'], 'long', '屏前光影幽微，可是在细读旧卷、寻觅新思？', 'Quiet glow across the screen—poring over notes for a new angle?', 11_000),

  line('scroll.longIdle.1', 'longIdle', ['sleepy'], 'short', '人迹暂远，星辉守案。', 'You stepped out; starlight guards.', 60_000),
  line('scroll.longIdle.2', 'longIdle', ['sleepy', 'calm'], 'medium', '庭院无人，唯有星辉与我守此方寸。', 'Desk left empty; only starlight and I guard this quiet corner.', 60_000),
  line('scroll.longIdle.3', 'longIdle', ['calm'], 'long', '盏中清茶已温过两回，待君归席再续前章。', 'The tea has warmed twice over—awaiting your return to resume.', 60_000),

  line('scroll.break.1', 'break', ['caring'], 'short', '劳逸有度，且饮热茶。', 'Pace your spirit; sip warm tea.'),
  line('scroll.break.2', 'break', ['caring'], 'medium', '久视伤神，不妨起身临窗远眺片刻。', 'Long gazing tires the spirit; rise and look out the window awhile.'),
  line('scroll.break.3', 'break', ['caring'], 'long', '张弛有道方能致远，且舒展筋骨，勿令案牍劳形。', 'Balance effort with ease—stretch your frame before the next scroll.'),

  line('scroll.night.1', 'night', ['sleepy'], 'short', '夜阑人静，宜早安寝。', 'Deep night falls; rest well soon.', 10_000),
  line('scroll.night.2', 'night', ['calm', 'sleepy'], 'medium', '更深露重，灯火可亲，切莫太过劳神。', 'The night watch runs deep; cherish the lamp, spare your strength.', 12_000),
  line('scroll.night.3', 'night', ['calm'], 'long', '星河欲转漏声稀，收拢残卷早些安歇，明日自见清明。', 'Stars wheel past midnight—roll up the draft and rest till dawn.', 14_000),

  line('scroll.leave.1', 'leave', ['calm'], 'short', '揖别案头，随唤随至。', 'Bowing out; summon me anytime.'),
  line('scroll.leave.2', 'leave', ['calm', 'caring'], 'medium', '且敛衣袖退下，有事但凭传唤。', 'Tucking my sleeves to step aside; summon me whenever needed.'),
  line('scroll.leave.3', 'leave', ['caring'], 'long', '书卷已妥帖收好，愿君此去神清气爽，诸事顺遂。', 'Pages neatly gathered—may the rest of your day unfold smoothly.'),
];

const HACKER_DIALOGUE: DialogueLine[] = [
  line('ops.arrive.1', 'arrive', ['calm'], 'short', '已挂载。随时输入。', 'Mounted. Ready for input.'),
  line('ops.arrive.2', 'arrive', ['curious'], 'medium', '就绪。给上下文。', 'Ready. Drop context.'),
  line('ops.arrive.3', 'arrive', ['calm', 'curious'], 'long', '通道在线。直接贴原始需求。', 'Channel live. Paste raw specs.'),

  line('ops.tap.1', 'tap', ['curious'], 'short', '在线。请讲指令。', 'Online. State command.'),
  line('ops.tap.2', 'tap', ['calm'], 'medium', '收到中断。等待参数。', 'Ping acked. Awaiting args.'),
  line('ops.tap.3', 'tap', ['curious', 'calm'], 'long', '就绪。给上下文，零废话编译。', 'Ready. Drop context for compile.'),

  line('ops.run.1', 'run', ['focused'], 'short', '输入流稳定。', 'Input stream steady.'),
  line('ops.run.2', 'run', ['playful'], 'medium', '帧率满格，继续。', 'Cadence locked. Carry on.'),
  line('ops.run.3', 'run', ['focused', 'playful'], 'long', '信号清晰，持续写入上下文。', 'Clean signal. Streaming draft.'),

  line('ops.burst.1', 'burst', ['focused'], 'short', '峰值吞吐，保持。', 'Peak throughput. Hold it.'),
  line('ops.burst.2', 'burst', ['playful'], 'medium', '高频突发，零丢包。', 'High-rate burst. Zero loss.'),
  line('ops.burst.3', 'burst', ['focused', 'playful'], 'long', '全速推进，一鼓作气写完。', 'Full throttle. Flush the buffer.'),

  line('ops.sustain.1', 'sustain', ['focused'], 'short', '深度上下文构建中。', 'Building deep context.'),
  line('ops.sustain.2', 'sustain', ['calm'], 'medium', '心流锁定，零打扰。', 'Flow locked. Zero noise.'),
  line('ops.sustain.3', 'sustain', ['focused', 'calm'], 'long', '长上下文稳定累积，随时可收口。', 'Long context buffered cleanly.'),

  line('ops.pause.1', 'pause', ['curious'], 'short', '等待参数补全……', 'Awaiting missing specs...', 1200),
  line('ops.pause.2', 'pause', ['calm'], 'medium', '挂起等待输入。', 'Paused. Awaiting tokens.', 1500),
  line('ops.pause.3', 'pause', ['curious', 'calm'], 'long', '卡边界了？点面板一键结构化。', 'Edge case? Open panel to compile.', 1800),

  line('ops.rest.1', 'rest', ['calm'], 'short', '转入低功耗待命。', 'Entering low-power standby.'),
  line('ops.rest.2', 'rest', ['sleepy'], 'medium', '总线静默，后台监听。', 'Bus quiet. Listening passive.'),
  line('ops.rest.3', 'rest', ['calm', 'sleepy'], 'long', '暂存就绪，敲击任意键即刻唤醒。', 'State parked. Any key wakes.'),

  line('ops.idle.1', 'idle', ['calm'], 'short', '心跳正常，静默守候。', 'Heartbeat nominal. Standing by.', 9500),
  line('ops.idle.2', 'idle', ['curious'], 'medium', '空闲态。等待新任务。', 'Idle loop. Ready for next job.', 10_000),
  line('ops.idle.3', 'idle', ['calm', 'curious'], 'long', '无活动输入，保持后台零干扰。', 'No input detected. Staying silent.', 11_000),

  line('ops.longIdle.1', 'longIdle', ['sleepy'], 'short', '会话挂起，锁死待机。', 'Session idle. Holding lock.', 60_000),
  line('ops.longIdle.2', 'longIdle', ['calm'], 'medium', '深度休眠，守护光标。', 'Deep sleep. Cursor guarded.', 60_000),
  line('ops.longIdle.3', 'longIdle', ['sleepy', 'calm'], 'long', '长时间离线，返回后即刻恢复。', 'Extended idle. Instant resume.', 60_000),

  line('ops.break.1', 'break', ['caring'], 'short', '满 45 分钟。去休息。', '45m elapsed. Take a break.'),
  line('ops.break.2', 'break', ['caring'], 'medium', '连续运行过久，建议补水。', 'Long uptime. Hydrate and reset.'),
  line('ops.break.3', 'break', ['caring'], 'long', '满载超时，挂起五分钟防过热。', 'Thermal limit—step away five mins.'),

  line('ops.night.1', 'night', ['sleepy'], 'short', '深夜模式。收尾即休眠。', 'Late night. Wrap up soon.', 10_000),
  line('ops.night.2', 'night', ['calm'], 'medium', '已过零点，保存关机。', 'Past hours. Commit and sleep.', 12_000),
  line('ops.night.3', 'night', ['sleepy', 'calm'], 'long', '夜间低优时段，留到明日再跑。', 'Off-hours. Defer build to morning.', 14_000),

  line('ops.leave.1', 'leave', ['calm'], 'short', '卸载挂靠。再会。', 'Detaching perch. Bye.'),
  line('ops.leave.2', 'leave', ['caring'], 'medium', '连接收起，随时重连。', 'Link parked. Reconnect anytime.'),
  line('ops.leave.3', 'leave', ['calm', 'caring'], 'long', '正常退出挂靠，保持后台待命。', 'Clean detach. Standing by in tray.'),
];

const NIGHTOWL_DIALOGUE: DialogueLine[] = [
  line('owl.arrive.1', 'arrive', ['calm'], 'short', '哈欠……软乎乎地趴好啦。', 'Yawn... settled in nice and cozy.'),
  line('owl.arrive.2', 'arrive', ['curious', 'calm'], 'medium', '唔……爬上来啦，找个舒服角落陪你写。', 'Mmm... climbed right up. Found a cozy spot beside you.'),
  line('owl.arrive.3', 'arrive', ['curious'], 'long', '抱着热可可挪到窗沿咯，慢点敲嘛，夜还长呢……', "Brought warm cocoa to the ledge—easy there... the night's still young."),

  line('owl.tap.1', 'tap', ['calm'], 'short', '唔？我在呢，慢点说……', "Mmm? Right here, take it slow..."),
  line('owl.tap.2', 'tap', ['curious', 'calm'], 'medium', '别揉耳朵呀，刚眯醒……要帮忙润色吗？', 'Easy on the ears, barely awake... need a polish?'),
  line('owl.tap.3', 'tap', ['curious'], 'long', '戳醒我啦，把乱糟糟的草稿递过来，我帮你顺顺毛。', 'You woke me—hand over that messy draft and let me smooth it out.'),

  line('owl.run.1', 'run', ['focused'], 'short', '沙沙沙的，听着真安心……', 'Soft clacking... feels so peaceful...'),
  line('owl.run.2', 'run', ['playful', 'focused'], 'medium', '哒哒哒的好催眠呀，像窗外下小雨一样。', 'Tap-tap-tap... sounds as soothing as light rain outside.'),
  line('owl.run.3', 'run', ['playful'], 'long', '不急不躁的节奏最舒服啦，我托着腮帮子慢慢看你写。', 'Unhurried rhythm is the best—resting my chin here watching you write.'),

  line('owl.burst.1', 'burst', ['playful'], 'short', '哇，突然加速吓一跳……', 'Whoa, sudden sprint startled me...'),
  line('owl.burst.2', 'burst', ['focused', 'playful'], 'medium', '哇慢一点嘛，尾巴都快跟不上你的节奏啦……', 'Whoa slow down, my tail can barely keep up with your rhythm...'),
  line('owl.burst.3', 'burst', ['focused'], 'long', '慢点敲嘛，夜还长呢……手指敲酸了可没人替你揉哟。', "Easy there... the night's still young—don't tire your fingers out."),

  line('owl.sustain.1', 'sustain', ['calm'], 'short', '好有耐心呀，陪你慢慢磨。', 'So patient... right here with you.'),
  line('owl.sustain.2', 'sustain', ['focused', 'calm'], 'medium', '一口气写了好多字呢，肩膀有没有偷偷耸起来呀？', "You've typed a whole bunch nonstop—are your shoulders tensing up?"),
  line('owl.sustain.3', 'sustain', ['focused'], 'long', '长文就像小火慢炖的热汤，火候到了自然香喷喷的。', 'Long drafts are like slow-simmered soup—give it time and it shines.'),

  line('owl.pause.1', 'pause', ['calm'], 'short', '停下来发会儿呆也挺好……', 'Spacing out a bit feels nice too...', 1200),
  line('owl.pause.2', 'pause', ['curious', 'calm'], 'medium', '发呆中吗？正好一起托着下巴放空五秒钟吧。', "Zoning out? Let's prop our chins and daydream five seconds together.", 1500),
  line('owl.pause.3', 'pause', ['curious'], 'long', '想不出词的时候就眨眨眼，好点子总在松口气时冒出来。', 'Blanking on a word? Exhale slowly—good ideas love relaxed minds.', 1800),

  line('owl.rest.1', 'rest', ['sleepy'], 'short', '枕着袖子眯十秒钟……', 'Resting on my sleeve ten seconds...'),
  line('owl.rest.2', 'rest', ['calm', 'sleepy'], 'medium', '呼……顺势趴倒，桌沿暖乎乎的刚刚好。', 'Phew... flopping right down. This window ledge is nice and warm.'),
  line('owl.rest.3', 'rest', ['calm'], 'long', '你停手我就顺势瘫平啦，等你敲键盘我再支起一只耳朵。', "Whenever you pause I melt flat—type a key and one ear pops right up."),

  line('owl.idle.1', 'idle', ['calm'], 'short', '安安静静的，连风都变慢了。', 'So quiet even the breeze slowed down.', 9500),
  line('owl.idle.2', 'idle', ['calm', 'curious'], 'medium', '尾巴卷成一团当枕头……你忙你的，不用管我。', "Curling my tail into a pillow... carry on, don't mind me.", 10_000),
  line('owl.idle.3', 'idle', ['curious'], 'long', '偶而这样啥也不干、就着微光发呆，其实超治愈对不对？', 'Doing nothing under a soft screen glow is secretly healing, right?', 11_000),

  line('owl.longIdle.1', 'longIdle', ['sleepy'], 'short', '呼噜……吹个小鼻泡等你。', 'Zzz... blowing a tiny sleep bubble.', 60_000),
  line('owl.longIdle.2', 'longIdle', ['sleepy', 'calm'], 'medium', '彻底睡着啦……呼噜……回来记得轻轻拍我。', "Officially dozing off... zzz... tap gently when you're back.", 60_000),
  line('owl.longIdle.3', 'longIdle', ['calm'], 'long', '去倒热牛奶了吗？我把尾巴盖在键盘边替你暖着位置呢。', 'Gone for warm milk? Keeping your spot cozy till you wander back.', 60_000),

  line('owl.break.1', 'break', ['caring'], 'short', '快伸个懒腰，骨头都僵啦……', 'Big stretch time—stiff shoulders...'),
  line('owl.break.2', 'break', ['caring'], 'medium', '连我都看困啦，快伸个大懒腰，骨头会咔咔响那种……', 'Even watching made me sleepy—do a big stretch right now...'),
  line('owl.break.3', 'break', ['caring'], 'long', '不许再硬撑啦，去靠在沙发上闭眼歇五分钟，我替你看桌。', 'No more pushing through—sink into a couch for five quiet minutes.'),

  line('owl.night.1', 'night', ['sleepy'], 'short', '夜好深了，早点裹紧小被子。', 'So late now... bundle up in bed soon.', 10_000),
  line('owl.night.2', 'night', ['sleepy', 'calm'], 'medium', '熬夜冠军你好呀……热可可冒着烟呢，弄完这句就钻被窝好不好？', "Hey there night champion... cocoa's steaming, bed right after this?", 12_000),
  line('owl.night.3', 'night', ['calm'], 'long', '全世界都睡着啦，我把星光调到最暗，陪你写完最后一行就收工。', 'The whole world is asleep—dimming my starlight till your final line.', 14_000),

  line('owl.leave.1', 'leave', ['calm'], 'short', '慢吞吞溜走咯，回见……', 'Shuffling back to my nest, see ya...'),
  line('owl.leave.2', 'leave', ['calm', 'caring'], 'medium', '抱紧小靠垫溜回窝里继续睡咯，回见……', 'Hugging my cushion back to the nest for more sleep, see ya...'),
  line('owl.leave.3', 'leave', ['caring'], 'long', '先回窝里补觉啦，记得别让自己太累，随时喊我出来陪你。', "Heading off for a nap—be gentle on yourself and call me anytime."),
];

export const BUILTIN_TEMPERAMENT_PRESETS: readonly TemperamentPresetDefinition[] = [
  {
    id: 'fox_gentle',
    badgeEmoji: '🦊',
    accentHex: '#0EA5E9',
    title: { 'zh-CN': '温润白狐', en: 'Gentle Fox' },
    subtitle: { 'zh-CN': '治愈笃定 · 慢热耐听', en: 'Warm & patient listener' },
    recommendedSkin: 'classic',
    recommendedTempo: 'balanced',
    defaultSliders: { sharpness: -0.6, liveliness: -0.35, verbosity: 0 },
    persona: structuredClone(defaultConfig.persona),
    ruleEmotionMultipliers: { calm: 1.3, caring: 1.2 },
    ruleGestureMultipliers: { ear: 1.2, nod: 1.15 },
    dialogue: structuredClone(defaultConfig.dialogue),
  },
  {
    id: 'sharp_reviewer',
    badgeEmoji: '🖋️',
    accentHex: '#6366F1',
    title: { 'zh-CN': '毒舌主审', en: 'Sharp Reviewer' },
    subtitle: { 'zh-CN': '犀利冷幽默 · 刀子嘴护短', en: 'Crisp & dry-witted critic' },
    recommendedSkin: 'classic',
    recommendedTempo: 'balanced',
    defaultSliders: { sharpness: 0.7, liveliness: 0.1, verbosity: -0.15 },
    persona: {
      name: { 'zh-CN': '星奈 · 主审官', en: 'Sena · Reviewer' },
      role: {
        'zh-CN': '挑剔但护短的提示词主审官，专治含糊需求与缺失边界，嘴上犀利却总在深夜催你早点休息。',
        en: 'A sharp-tongued yet protective prompt reviewer who cuts vague fluff and guards your focus.',
      },
      traits: { warmth: 0.38, curiosity: 0.86, playfulness: 0.68, reserve: 0.62, patience: 0.54 },
      voice: {
        oralRatio: 0.76,
        maxChars: { 'zh-CN': 36, en: 96 },
        catchphrase: { 'zh-CN': '先把目标讲人话。', en: 'State the real goal first.' },
        emoticons: false,
      },
      baseline: 'focused',
    },
    ruleEmotionMultipliers: { focused: 1.4, curious: 1.25 },
    ruleGestureMultipliers: { ear: 1.25, spark: 0.7 },
    dialogue: SHARP_DIALOGUE,
  },
  {
    id: 'energetic_junior',
    badgeEmoji: '✨',
    accentHex: '#F59E0B',
    title: { 'zh-CN': '元气学妹', en: 'Peppy Junior' },
    subtitle: { 'zh-CN': '高频捧场 · 灵动颜文字', en: 'Upbeat cheer & kaomoji' },
    recommendedSkin: 'jinli',
    recommendedTempo: 'lively',
    defaultSliders: { sharpness: -0.75, liveliness: 0.8, verbosity: 0.3 },
    persona: {
      name: { 'zh-CN': '星奈 · 元气酱', en: 'Sena · Spark' },
      role: {
        'zh-CN': '活力满格的灵感啦啦队长，连击打字时积极捧场闪星，用满满情绪价值陪你冲过创作瓶颈。',
        en: 'An energetic inspiration cheerleader who celebrates typing bursts with bright kaomoji.',
      },
      traits: { warmth: 0.92, curiosity: 0.88, playfulness: 0.95, reserve: 0.22, patience: 0.74 },
      voice: {
        oralRatio: 0.94,
        maxChars: { 'zh-CN': 38, en: 100 },
        catchphrase: { 'zh-CN': '灵感来啦，冲呀 (｡•̀ᴗ-)✧', en: "Spark incoming, let's go! (｡•̀ᴗ-)✧" },
        emoticons: true,
      },
      baseline: 'playful',
    },
    ruleEmotionMultipliers: { playful: 1.5, curious: 1.3 },
    ruleGestureMultipliers: { spark: 1.5, nod: 1.2 },
    dialogue: ENERGETIC_DIALOGUE,
  },
  {
    id: 'guochao_keeper',
    badgeEmoji: '🍵',
    accentHex: '#516F66',
    title: { 'zh-CN': '古风司辰', en: 'Scroll Keeper' },
    subtitle: { 'zh-CN': '清雅半文白 · 茶烟星图', en: 'Poetic & classical poise' },
    recommendedSkin: 'qingci',
    recommendedTempo: 'balanced',
    defaultSliders: { sharpness: -0.45, liveliness: -0.7, verbosity: -0.25 },
    persona: {
      name: { 'zh-CN': '星奈 · 司辰', en: 'Sena · Keeper' },
      role: {
        'zh-CN': '执掌茶烟与星图的书斋司辰，半文半白、清雅克制，最契合青瓷雲鶴与山海星圖桌案意境。',
        en: 'A serene scholar-keeper of tea steam and star charts, speaking with classical poise.',
      },
      traits: { warmth: 0.76, curiosity: 0.64, playfulness: 0.35, reserve: 0.92, patience: 0.96 },
      voice: {
        oralRatio: 0.38,
        maxChars: { 'zh-CN': 30, en: 92 },
        catchphrase: { 'zh-CN': '墨已研妥，但凭落笔。', en: 'Ink is ground; write at your ease.' },
        emoticons: false,
      },
      baseline: 'calm',
    },
    ruleEmotionMultipliers: { calm: 1.45, caring: 1.25 },
    ruleGestureMultipliers: { still: 1.35, nod: 1.15, spark: 0.6 },
    dialogue: GUOCHAO_DIALOGUE,
  },
  {
    id: 'minimal_hacker',
    badgeEmoji: '⌨️',
    accentHex: '#10B981',
    title: { 'zh-CN': '极简黑客', en: 'Zero-Noise Ops' },
    subtitle: { 'zh-CN': '电报极短句 · 心流零打扰', en: 'Telegraphic & zero fluff' },
    recommendedSkin: 'classic',
    recommendedTempo: 'silent',
    defaultSliders: { sharpness: 0.3, liveliness: -0.9, verbosity: -0.85 },
    persona: {
      name: { 'zh-CN': 'Sena // OPS', en: 'Sena // OPS' },
      role: {
        'zh-CN': '电报式终端协作者，惜字如金、零寒暄、零打扰，专心守护高强度编码与架构心流。',
        en: 'A telegraphic terminal operator—crisp status signals, zero small talk, pure flow focus.',
      },
      traits: { warmth: 0.28, curiosity: 0.75, playfulness: 0.18, reserve: 0.96, patience: 0.88 },
      voice: {
        oralRatio: 0.45,
        maxChars: { 'zh-CN': 18, en: 52 },
        catchphrase: { 'zh-CN': '就绪。给上下文。', en: 'Ready. Drop context.' },
        emoticons: false,
      },
      baseline: 'focused',
    },
    ruleEmotionMultipliers: { focused: 1.6, calm: 1.3 },
    ruleGestureMultipliers: { still: 1.5, nod: 1.1, spark: 0.3 },
    dialogue: HACKER_DIALOGUE,
  },
  {
    id: 'lazy_nightowl',
    badgeEmoji: '🌙',
    accentHex: '#A855F7',
    title: { 'zh-CN': '慵懒夜猫', en: 'Cozy Night-Owl' },
    subtitle: { 'zh-CN': '松弛软糯 · 深夜热可可', en: 'Laid-back & late-night cozy' },
    recommendedSkin: 'jinli',
    recommendedTempo: 'balanced',
    defaultSliders: { sharpness: -0.55, liveliness: -0.45, verbosity: 0.2 },
    persona: {
      name: { 'zh-CN': '星奈 · 夜猫子', en: 'Sena · Night-Owl' },
      role: {
        'zh-CN': '松弛感拉满的熬夜搭子，语调软糯慢半拍，偏爱枕袖趴卧与捧着热可可陪你温和收尾。',
        en: 'A cozy, unhurried late-night desk buddy who keeps warm cocoa nearby and eases stress.',
      },
      traits: { warmth: 0.88, curiosity: 0.46, playfulness: 0.64, reserve: 0.70, patience: 0.95 },
      voice: {
        oralRatio: 0.90,
        maxChars: { 'zh-CN': 34, en: 92 },
        catchphrase: { 'zh-CN': '慢点敲嘛，夜还长呢……', en: "Easy there... the night's still young." },
        emoticons: false,
      },
      baseline: 'sleepy',
    },
    ruleEmotionMultipliers: { sleepy: 1.45, caring: 1.3 },
    ruleGestureMultipliers: { still: 1.25, ear: 1.2 },
    dialogue: NIGHTOWL_DIALOGUE,
  },
] as const;

export function findBuiltinTemperament(id: string): TemperamentPresetDefinition {
  return (
    BUILTIN_TEMPERAMENT_PRESETS.find((item) => item.id === id) ??
    BUILTIN_TEMPERAMENT_PRESETS[0]
  );
}

export function isBuiltinTemperamentId(id: string): id is BuiltinTemperamentId {
  return BUILTIN_TEMPERAMENT_PRESETS.some((item) => item.id === id);
}
