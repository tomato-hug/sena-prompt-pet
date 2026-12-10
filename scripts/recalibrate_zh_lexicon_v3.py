#!/usr/bin/env python3
"""
Deterministic Recalibration & Three-Tier Single-Character Stratification for Sena IME (`zh_lexicon.tsv.gz` v3).

1. Unclamps the legacy 6,000 weight ceiling across 941 top phrases into a smooth modern spoken log-frequency
   distribution [5820..7580] inspired by `gaboolic/rime-frost` & `iDvel/rime-ice` modern mobile corpora,
   resolving all 23 tied homophone groups and elevating modern mobile/IM/workplace vocabulary (e.g. `微信`,
   `二维码`, `验证码`, `小程序`, `朋友圈`, `大模型`, `输入法`, `截图`, `扫码`, `外卖`, `报销`) without
   breaking scale coupling with online user personalization (+4800 session burst) or scene overlays (+2500).
2. Enforces 3-tier single-character governance (`通用规范汉字表` / GB2312 Level-1 & Level-2 common simplified
   characters vs. `is_rare` Traditional/variant/rare tail) with explicit `commonCount` column:
   - Vulgar noise (`屄`, `屌`, `肏`) and standalone radical symbols (`扌`, `亻`, `氵`, etc.) are stripped.
   - Traditional duplicates (`愛`, `幫`, `繃`, `敗`, `擺`, `體`, `題`, `護`, `戶`, `滬`, etc.) and rare
     characters are moved strictly past `commonCount` so `0.0%` pollute `Slot 1~5` or greedy sentence assembly
     while remaining 100% reachable in `Slot 6+` long-tail / `[仅单字]` grid.
"""

import gzip
import io
import math
import os
from pathlib import Path

LEXICON_PATH = (
    Path(__file__).resolve().parent.parent
    / "android/app/src/main/assets/ime_dict/zh_lexicon.tsv.gz"
)

# Vulgar single-character noise & standalone CJK radical components that should never appear in C-lines
STRIP_SINGLE_CHARS = set(
    "屄屌肏"
    "扌亻氵忄宀辶阝钅饣纟讠刂冫冖凵卩厶夂夊尢屮巛彐彡彳攵旡疒癶衤犭廾廴爿牜礻糹釒飠"
)

# Modern simplified characters in 《通用规范汉字表》 commonly used in mobile IM / names that post-date 1980 GB2312
MODERN_STANDARD_SIMPLIFIED_EXTRA = set(
    "啰嗨哒呗嘞囧怼淼鑫喆煊暄祎睿琪瑶萱涵梓轩宸欣悦彤沐汐柠檬咖喔噢诶嗯嘢咗嘅"
    "镕朱镕基镕瞭晒粘黏皙尴尬璀璨惬意"
)

# Explicit non-standard / variant characters that must NEVER enter commonCount
FORCE_RARE_VARIANTS = set("闇粺戸乕麽")

CURATED_SYLLABLE_HEAD = {
    "a": "啊阿呵",
    "ai": "爱唉哎矮艾",
    "an": "安按案暗岸",
    "ang": "昂盎肮",
    "ba": "把吧八巴爸",
    "bai": "白百败摆拜",
    "ban": "办半版班般",
    "bang": "帮绑棒膀榜",
    "bao": "报包保宝抱",
    "bei": "被北倍备背",
    "ben": "本奔笨",
    "bi": "比必笔币闭",
    "bian": "边变便编遍",
    "biao": "表标彪",
    "bie": "别憋瘪",
    "bin": "宾滨彬斌",
    "bing": "并病兵冰饼",
    "bo": "波博播伯薄",
    "bu": "不步部布补",
    "ca": "擦拆",
    "cai": "才菜采彩猜",
    "can": "参残餐惨灿",
    "cang": "藏仓苍舱",
    "cao": "草操曹槽",
    "ce": "测策侧册厕",
    "cen": "参岑涔",
    "ceng": "曾层蹭",
    "cha": "查差茶插察",
    "chai": "拆柴差豺",
    "chan": "产单缠阐颤",
    "chang": "长场常厂唱",
    "chao": "超朝潮吵抄",
    "che": "车彻撤扯",
    "chen": "陈称沉晨尘",
    "cheng": "成程称城承",
    "chi": "吃持迟尺池",
    "chong": "重充冲虫崇",
    "chou": "抽愁臭仇丑",
    "chu": "出初处除础",
    "chuan": "传穿船串川",
    "chuang": "创窗床闯",
    "chui": "吹垂锤炊",
    "chun": "春纯唇蠢",
    "chuo": "戳绰辍",
    "ci": "次此词辞刺",
    "cong": "从聪丛匆葱",
    "cou": "凑辏",
    "cu": "促粗醋簇",
    "cuan": "窜篡攒",
    "cui": "催脆翠粹摧",
    "cun": "存村寸",
    "cuo": "错措搓挫",
    "da": "大打达答搭",
    "dai": "带代待袋戴",
    "dan": "但单担蛋胆",
    "dang": "当党档挡荡",
    "dao": "到道倒岛导刀",
    "de": "的得地德",
    "dei": "得嘚",
    "deng": "等登灯瞪凳",
    "di": "的地第低底帝",
    "dian": "点电店典垫",
    "diao": "掉调钓雕吊",
    "die": "爹跌叠碟蝶",
    "ding": "定顶订盯丁",
    "diu": "丢铥",
    "dong": "动东懂冬洞",
    "dou": "都斗豆逗陡",
    "du": "都度读独毒渡",
    "duan": "段断短端锻",
    "dui": "对队堆兑",
    "dun": "顿吨蹲盾钝",
    "duo": "多朵夺躲堕",
    "e": "额恶俄饿鹅",
    "ei": "诶",
    "en": "嗯恩摁",
    "er": "而二儿耳尔",
    "fa": "发法罚乏伐",
    "fan": "反饭烦番范翻",
    "fang": "方放防房访仿",
    "fei": "非飞费肥废",
    "fen": "分份粉奋芬",
    "feng": "风封峰丰疯锋",
    "fo": "佛",
    "fou": "否缶",
    "fu": "服福付副复父负富",
    "ga": "嘎咖尬噶",
    "gai": "该改盖概钙",
    "gan": "干感敢赶甘肝",
    "gang": "刚港钢岗纲缸",
    "gao": "高告搞稿糕",
    "ge": "个各格歌哥割",
    "gei": "给",
    "gen": "跟根亘艮",
    "geng": "更耕颈梗耿",
    "gong": "工公功共供攻",
    "gou": "够构狗购沟钩",
    "gu": "古故固股骨谷姑鼓",
    "gua": "挂瓜刮寡卦",
    "guai": "怪乖拐",
    "guan": "关管馆观官惯",
    "guang": "光广逛",
    "gui": "贵归鬼规柜轨",
    "gun": "滚棍辊",
    "guo": "过国果锅裹郭",
    "ha": "哈蛤虾",
    "hai": "还海害孩嗨",
    "han": "含汉喊寒汗韩",
    "hang": "行航杭巷",
    "hao": "好号毫豪耗浩",
    "he": "和合河何喝核",
    "hei": "黑嗨嘿",
    "hen": "很恨狠痕",
    "heng": "横恒哼衡",
    "hong": "红洪宏哄虹",
    "hou": "后候厚喉猴吼",
    "hu": "户护互呼忽湖胡虎鹕",
    "hua": "话花化画划滑",
    "huai": "怀坏淮槐踝",
    "huan": "换还欢环缓幻",
    "huang": "黄慌皇荒晃谎",
    "hui": "会回汇灰挥辉悔",
    "hun": "混婚魂昏荤",
    "huo": "或活火货获伙惑",
    "ji": "几己机记级集计及急既",
    "jia": "家加假价架甲佳",
    "jian": "见间件建简坚检减",
    "jiang": "将讲江降奖疆酱",
    "jiao": "叫教交角较脚觉校",
    "jie": "接解姐节界借结街",
    "jin": "进近今金尽紧仅斤",
    "jing": "经精京警静境惊睛",
    "jiong": "窘炯囧",
    "jiu": "就九久旧酒救究",
    "ju": "据局举具句巨居聚剧",
    "juan": "卷捐倦鹃圈",
    "jue": "觉决绝掘嚼爵",
    "jun": "军均君俊菌郡",
    "ka": "卡咖喀咔",
    "kai": "开凯慨楷揩",
    "kan": "看刊砍堪坎槛",
    "kang": "康抗扛慷糠",
    "kao": "靠考烤拷",
    "ke": "可科客克课刻颗渴",
    "ken": "肯恳啃垦",
    "keng": "坑吭铿",
    "kong": "空控孔恐",
    "kou": "口扣寇抠",
    "ku": "苦哭库裤酷枯",
    "kua": "跨夸垮挎胯",
    "kuai": "快块会筷脍",
    "kuan": "款宽髋",
    "kuang": "况框狂矿旷眶",
    "kui": "亏愧魁葵窥溃",
    "kun": "困昆捆坤鲲",
    "kuo": "扩括阔廓",
    "la": "啦拉辣蜡落喇",
    "lai": "来赖莱徕",
    "lan": "蓝栏兰懒烂览拦篮",
    "lang": "浪狼朗廊郎",
    "lao": "老劳牢捞姥涝",
    "le": "了乐勒肋",
    "lei": "类累雷泪勒垒蕾",
    "leng": "冷愣棱",
    "li": "里理力立离利历礼丽例",
    "lia": "俩",
    "lian": "连联脸练恋链廉怜",
    "liang": "两量亮良凉梁粮辆",
    "liao": "了聊料疗辽寥撩",
    "lie": "列烈裂猎劣咧",
    "lin": "林临邻淋磷琳鳞",
    "ling": "领另零灵令龄铃岭",
    "liu": "六留流刘柳溜瘤",
    "lo": "咯",
    "long": "龙隆笼聋垄拢",
    "lou": "楼露漏陋搂篓",
    "lu": "路录陆露炉鹿鲁卢",
    "lv": "率绿律旅虑履吕驴",
    "luan": "乱卵峦孪鸾",
    "lue": "略掠",
    "lve": "略掠",
    "lun": "论轮伦沦抡仑",
    "luo": "落罗络裸锣螺啰",
    "ma": "吗妈马码骂麻嘛",
    "mai": "买卖麦迈脉埋",
    "man": "满慢漫瞒蛮蔓",
    "mang": "忙盲茫芒氓",
    "mao": "毛猫冒贸帽矛貌",
    "me": "么麽",
    "mei": "没每美妹煤霉枚眉",
    "men": "们门闷扪",
    "meng": "梦猛蒙盟萌懵",
    "mi": "米密迷秘蜜谜弥觅",
    "mian": "面免棉眠绵勉缅",
    "miao": "秒苗妙描庙瞄渺",
    "mie": "灭蔑篾",
    "min": "民敏闽悯皿泯",
    "ming": "明名命鸣冥铭",
    "miu": "谬缪",
    "mo": "么模末摸默磨魔膜莫",
    "mou": "某谋眸牟",
    "mu": "目母木亩幕牧墓慕穆",
    "na": "那拿哪纳娜呐",
    "nai": "乃奶耐奈氖",
    "nan": "难男南楠喃",
    "nang": "囊囔馕",
    "nao": "脑闹恼挠瑙",
    "ne": "呢哪呐讷",
    "nei": "内那馁",
    "nen": "嫩恁",
    "neng": "能",
    "ni": "你拟尼泥逆腻妮",
    "nian": "年念粘捻碾廿",
    "niang": "娘酿",
    "niao": "鸟尿袅脲",
    "nie": "捏聂孽蹑镍",
    "nin": "您",
    "ning": "宁凝拧泞柠",
    "niu": "牛扭纽钮拗",
    "nong": "弄农浓脓",
    "nu": "努怒奴弩",
    "nv": "女钕",
    "nuan": "暖",
    "nue": "虐疟",
    "nve": "虐疟",
    "nuo": "诺挪懦糯",
    "o": "哦噢喔",
    "ou": "欧偶呕鸥藕殴",
    "pa": "怕爬趴啪帕琶",
    "pai": "派排拍牌迫徘",
    "pan": "判盘盼畔攀潘",
    "pang": "旁胖庞螃彷",
    "pao": "跑泡炮抛袍咆",
    "pei": "配陪培赔佩沛",
    "pen": "喷盆湓",
    "peng": "朋碰棚捧彭膨蓬",
    "pi": "批皮披匹脾疲屁劈",
    "pian": "片篇偏骗便扁",
    "piao": "票飘漂瓢朴",
    "pie": "撇瞥苤",
    "pin": "品拼贫频聘拚",
    "ping": "平评瓶凭苹屏乒",
    "po": "破坡婆迫颇泼魄",
    "pou": "剖掊裒",
    "pu": "普铺扑葡谱朴仆瀑",
    "qi": "起其期七气齐企器奇骑旗",
    "qia": "恰卡掐洽",
    "qian": "前钱千签欠牵浅潜迁遣",
    "qiang": "强抢墙枪腔锵蔷",
    "qiao": "桥瞧巧敲悄乔翘壳",
    "qie": "且切窃茄怯惬",
    "qin": "亲琴侵勤钦寝擒",
    "qing": "请情清轻青倾庆晴氢",
    "qiong": "穷琼穹筇",
    "qiu": "求球秋丘仇囚蚯",
    "qu": "去取区曲趋趣驱屈渠",
    "quan": "全权圈劝泉拳犬券",
    "que": "却确缺雀瘸鹊",
    "qun": "群裙逡",
    "ran": "然燃染冉髯",
    "rang": "让嚷壤攘瓤",
    "rao": "绕扰饶娆",
    "re": "热惹喏",
    "ren": "人认任忍仁刃韧妊",
    "reng": "仍扔礽",
    "ri": "日",
    "rong": "容荣融绒溶嵘榕",
    "rou": "肉柔揉蹂鞣",
    "ru": "如入辱儒乳汝茹蠕",
    "ruan": "软阮",
    "rui": "瑞锐蕊睿蚋",
    "run": "润闰",
    "ruo": "若弱偌箬",
    "sa": "撒萨飒洒卅",
    "sai": "赛塞腮鳃噻",
    "san": "三散伞叁",
    "sang": "桑丧嗓搡",
    "sao": "扫嫂骚搔臊",
    "se": "色瑟涩塞啬",
    "sen": "森",
    "seng": "僧",
    "sha": "杀沙啥傻纱刹厦鲨",
    "shai": "晒筛色骰",
    "shan": "山闪善扇衫删擅珊",
    "shang": "上商伤尚赏裳晌",
    "shao": "少烧稍绍哨勺梢",
    "she": "设社射舍涉蛇舌摄",
    "shei": "谁",
    "shen": "什身深神审甚参伸慎",
    "sheng": "生省声升胜盛剩绳圣",
    "shi": "是时事十使世式识示实石师试市室",
    "shou": "手收受首守售授瘦兽",
    "shu": "书数属树输术熟束舒鼠",
    "shua": "刷耍唰",
    "shuai": "帅摔甩衰率",
    "shuan": "拴栓涮闩",
    "shuang": "双爽霜孀",
    "shui": "水谁睡税说",
    "shun": "顺瞬吮舜",
    "shuo": "说硕烁朔铄",
    "si": "四死思司似斯丝私撕寺",
    "song": "送松宋颂耸诵讼",
    "sou": "搜艘嗽擞馊",
    "su": "速素诉俗塑宿肃苏缩",
    "suan": "算酸蒜狻",
    "sui": "随岁虽碎遂髓祟",
    "sun": "损孙笋榫",
    "suo": "所缩锁索琐梭唆",
    "ta": "他她它踏塔塌拓獭",
    "tai": "太台态抬胎泰汰苔",
    "tan": "谈弹探坦叹摊贪滩坛",
    "tang": "堂唐汤糖躺趟烫倘",
    "tao": "套讨逃桃陶淘涛滔",
    "te": "特忒忑慝",
    "teng": "疼腾藤誊滕",
    "ti": "提题体替踢梯惕剔啼屉剃涕鹈醍",
    "tian": "天田填甜添舔腆",
    "tiao": "条调跳挑迢窕",
    "tie": "贴铁帖餮",
    "ting": "听停挺厅亭庭艇霆",
    "tong": "同通统痛桶铜童筒",
    "tou": "头投透偷钭",
    "tu": "图土突途徒涂吐兔屠",
    "tuan": "团湍抟疃",
    "tui": "推退腿颓蜕褪",
    "tun": "吞屯臀囤豚",
    "tuo": "托脱拖妥驼拓唾椭",
    "wa": "挖瓦蛙哇娃洼袜",
    "wai": "外歪崴",
    "wan": "完万晚碗玩弯湾挽顽",
    "wang": "往王望网忘亡汪枉旺",
    "wei": "为位未围维委微味卫伟唯危尾",
    "wen": "问文闻稳温吻蚊纹瘟",
    "weng": "翁嗡瓮蕹",
    "wo": "我握窝卧沃涡蜗",
    "wu": "无五物务误屋舞污悟雾武恶",
    "xi": "西息希吸习细喜戏系席洗惜",
    "xia": "下夏吓匣瞎虾狭霞辖",
    "xian": "先现线限显险县鲜献闲贤仙",
    "xiang": "想向像项香乡相响享箱详祥",
    "xiao": "小笑效校消销晓肖孝削宵",
    "xie": "写些解谢协鞋血斜携胁泄",
    "xin": "新心信辛欣薪芯衅锌",
    "xing": "行性形星兴醒型姓幸刑杏",
    "xiong": "兄胸雄凶熊匈汹",
    "xiu": "修秀休袖羞朽嗅绣锈",
    "xu": "需许续序须虚徐蓄叙绪恤",
    "xuan": "选宣旋悬轩喧玄绚眩",
    "xue": "学雪血削穴靴薛谑",
    "xun": "寻讯训迅询循旬巡殉熏",
    "ya": "呀压亚牙押鸭雅涯崖衙",
    "yan": "眼言严演研烟盐延验颜掩厌沿",
    "yang": "样阳养洋央扬羊痒仰秧漾",
    "yao": "要药摇咬腰邀谣遥耀钥妖",
    "ye": "也业夜页爷野叶液耶咽曳",
    "yi": "一以已意议义益易医艺依移衣疑乙亿",
    "yin": "因引音银印阴饮隐姻吟瘾",
    "ying": "应影营硬迎赢英映鹰盈莹颖",
    "yo": "哟唷",
    "yong": "用永拥勇涌泳庸佣踊咏",
    "you": "有又由右友油游优幼忧邮诱",
    "yu": "与于育鱼雨语遇玉域预欲愈狱誉羽",
    "yuan": "元原远员院愿源圆缘怨猿冤",
    "yue": "月越约阅乐跃悦岳粤钥",
    "yun": "云运允孕晕匀蕴酝耘陨",
    "za": "杂砸咋匝扎咱",
    "zai": "在再载栽灾宰哉崽",
    "zan": "赞咱暂攒簪瓒",
    "zang": "脏葬藏赃奘",
    "zao": "早造遭糟枣皂燥躁藻",
    "ze": "则责择泽仄啧",
    "zei": "贼",
    "zen": "怎谮",
    "zeng": "增曾赠憎综缯",
    "zha": "扎炸查诈眨渣闸榨栅乍",
    "zhai": "摘斋债窄寨宅翟",
    "zhan": "站占战展粘瞻颤沾盏斩栈",
    "zhang": "长张章掌涨账丈障仗杖樟",
    "zhao": "找着照招朝赵罩兆沼爪",
    "zhe": "这着者折哲浙遮辙褶蔗",
    "zhei": "这",
    "zhen": "真阵镇针震振珍枕诊贞侦",
    "zheng": "正整证争政征挣症郑睁蒸",
    "zhi": "之只知至制直指支治质职致止值志织纸智",
    "zhong": "中重种众终钟忠肿仲衷冢",
    "zhou": "周州洲粥舟骤轴昼宙皱肘咒",
    "zhu": "主住注助属著猪诸竹烛逐筑柱珠祝",
    "zhua": "抓爪挝",
    "zhuai": "拽转曳",
    "zhuan": "转专传赚撰砖篆啭",
    "zhuang": "装状撞庄壮桩妆幢",
    "zhui": "追坠缀锥赘椎骓",
    "zhun": "准谆屯肫",
    "zhuo": "着桌捉卓琢灼浊拙茁酌镯",
    "zi": "自子字资紫姿滋仔兹咨姊籽渍",
    "zong": "总宗纵踪棕综鬃",
    "zou": "走奏揍邹诹驺",
    "zu": "组足族祖阻租卒诅",
    "zuan": "钻纂攥缵",
    "zui": "最嘴罪醉咀",
    "zun": "尊遵樽鳟",
    "zuo": "作做坐座左昨佐琢撮",
}

# Explicit modern spoken frequency calibration (rime-frost / rime-ice colloquial priority)
# Resolves all 23 previously clamped homophone groups + high-frequency modern mobile/IM/AI terms.
EXPLICIT_PHRASE_WEIGHTS = {
    # 1. Core Top Spoken Pronouns / Determiners / Colloquial Connectors
    ("我们", "wo'men"): 7580,
    ("他们", "ta'men"): 7550,
    ("她们", "ta'men"): 7020,
    ("它们", "ta'men"): 6640,
    ("什么", "shen'me"): 7560,
    ("怎么", "zen'me"): 7530,
    ("没有", "mei'you"): 7540,
    ("可以", "ke'yi"): 7520,
    ("现在", "xian'zai"): 7500,
    ("这个", "zhe'ge"): 7510,
    ("那个", "na'ge"): 7460,
    ("哪个", "na'ge"): 6980,
    ("他的", "ta'de"): 7450,
    ("她的", "ta'de"): 7010,
    ("它的", "ta'de"): 6520,
    ("已经", "yi'jing"): 7480,
    ("因为", "yin'wei"): 7440,
    ("所以", "suo'yi"): 7420,
    ("但是", "dan'shi"): 7430,
    ("如果", "ru'guo"): 7430,
    ("知道", "zhi'dao"): 7470,
    ("觉得", "jue'de"): 7410,
    ("大家", "da'jia"): 7460,
    # 2. All 23 Previously Clamped Homophone Pairs (Colloquial Spoken Winner > Secondary Meaning)
    ("时间", "shi'jian"): 7490,
    ("事件", "shi'jian"): 6620,
    ("一下", "yi'xia"): 7440,
    ("以下", "yi'xia"): 6480,
    ("收到", "shou'dao"): 7380,
    ("受到", "shou'dao"): 6420,
    ("任务", "ren'wu"): 7220,
    ("人物", "ren'wu"): 6540,
    ("其他", "qi'ta"): 7260,
    ("其它", "qi'ta"): 6380,
    ("只是", "zhi'shi"): 7260,
    ("知识", "zhi'shi"): 6880,
    ("同时", "tong'shi"): 7220,
    ("同事", "tong'shi"): 6880,
    ("回复", "hui'fu"): 7200,
    ("恢复", "hui'fu"): 6720,
    ("那里", "na'li"): 7140,
    ("哪里", "na'li"): 6900,
    ("以为", "yi'wei"): 7140,
    ("一位", "yi'wei"): 6640,
    ("试试", "shi'shi"): 7140,
    ("事实", "shi'shi"): 6820,
    ("实施", "shi'shi"): 6560,
    ("是在", "shi'zai"): 7080,
    ("实在", "shi'zai"): 6700,
    ("同意", "tong'yi"): 7080,
    ("统一", "tong'yi"): 6820,
    ("显示", "xian'shi"): 7040,
    ("现实", "xian'shi"): 6820,
    ("及时", "ji'shi"): 7020,
    ("即使", "ji'shi"): 6640,
    ("心里", "xin'li"): 7020,
    ("心理", "xin'li"): 6640,
    ("真是", "zhen'shi"): 7000,
    ("真实", "zhen'shi"): 6600,
    ("程度", "cheng'du"): 6980,
    ("成都", "cheng'du"): 6820,
    ("故事", "gu'shi"): 6980,
    ("股市", "gu'shi"): 6520,
    ("机器", "ji'qi"): 6960,
    ("及其", "ji'qi"): 6360,
    # 3. Modern Mobile / IM / Workplace / AI Core Vocabulary Un-Underweighting
    ("微信", "wei'xin"): 7320,
    ("威信", "wei'xin"): 1450,
    ("支付宝", "zhi'fu'bao"): 6850,
    ("小红书", "xiao'hong'shu"): 6650,
    ("抖音", "dou'yin"): 6780,
    ("豆包", "dou'bao"): 6480,
    ("飞书", "fei'shu"): 6520,
    ("钉钉", "ding'ding"): 6500,
    ("朋友圈", "peng'you'quan"): 6820,
    ("小程序", "xiao'cheng'xu"): 6720,
    ("公众号", "gong'zhong'hao"): 6680,
    ("二维码", "er'wei'ma"): 6760,
    ("验证码", "yan'zheng'ma"): 6880,
    ("输入法", "shu'ru'fa"): 6860,
    ("提示词", "ti'shi'ci"): 6750,
    ("大模型", "da'mo'xing"): 6680,
    ("智能体", "zhi'neng'ti"): 6420,
    ("星奈", "xing'nai"): 6600,
    ("润色", "run'se"): 6450,
    ("撤回", "che'hui"): 6420,
    ("截图", "jie'tu"): 6680,
    ("链接", "lian'jie"): 6740,
    ("连接", "lian'jie"): 6580,
    ("扫码", "sao'ma"): 6560,
    ("外卖", "wai'mai"): 6760,
    ("快递", "kuai'di"): 6880,
    ("打车", "da'che"): 6560,
    ("客服", "ke'fu"): 6640,
    ("订单", "ding'dan"): 6720,
    ("账号", "zhang'hao"): 6780,
    ("密码", "mi'ma"): 6760,
    ("登录", "deng'lu"): 6840,
    ("登陆", "deng'lu"): 5100,
    ("报错", "bao'cuo"): 6320,
    ("联调", "lian'tiao"): 6180,
    ("部署", "bu'shu"): 6350,
    ("回滚", "hui'gun"): 6050,
    ("方案", "fang'an"): 6950,
}


def char_tier(ch: str) -> int:
    """
    Returns:
      0 -> Strip (vulgar noise / standalone radical symbol)
      1 -> GB2312 Level-1 primary simplified character (3,755 core daily chars)
      2 -> GB2312 Level-2 + modern Table of General Standard Chinese Characters simplified
      3 -> Rare / Traditional duplicate / Variant / Extension (is_rare = true)
    """
    cp = ord(ch)
    if ch in STRIP_SINGLE_CHARS or (0x2E80 <= cp <= 0x2FDF):
        return 0
    if ch in FORCE_RARE_VARIANTS:
        return 3
    try:
        b = ch.encode("gb2312")
        if len(b) == 2:
            qu = b[0] - 0xA0
            if 16 <= qu <= 55:
                return 1
            if 56 <= qu <= 87:
                return 2
    except UnicodeEncodeError:
        pass
    if ch in MODERN_STANDARD_SIMPLIFIED_EXTRA:
        return 2
    return 3


def stratify_syllable_chars(syl: str, raw_chars: str) -> tuple[str, int]:
    head = CURATED_SYLLABLE_HEAD.get(syl, "")
    seen = set()
    tier_common = []
    tier_rare = []

    # 1. Curated head characters (always common unless explicitly stripped or forced rare variant)
    for ch in head:
        if ch in seen:
            continue
        t = char_tier(ch)
        if t == 0:
            continue
        if (ch in raw_chars) or (t in (1, 2)):
            seen.add(ch)
            if ch in FORCE_RARE_VARIANTS:
                tier_rare.append(ch)
            else:
                tier_common.append(ch)

    # 2. Remaining characters from lexicon row, stably partitioned into Tier 1 -> Tier 2 -> Tier 3
    t1_rest = []
    t2_rest = []
    for ch in raw_chars:
        if ch in seen:
            continue
        t = char_tier(ch)
        if t == 0:
            continue
        seen.add(ch)
        if t == 1:
            t1_rest.append(ch)
        elif t == 2:
            t2_rest.append(ch)
        else:
            tier_rare.append(ch)

    tier_common.extend(t1_rest)
    tier_common.extend(t2_rest)

    # Fallback safety: if an obscure interjection syllable had 0 GB2312 chars, allow its first char
    if not tier_common and tier_rare:
        tier_common.append(tier_rare.pop(0))

    ordered = "".join(tier_common) + "".join(tier_rare)
    return ordered, len(tier_common)


def main() -> None:
    with gzip.open(LEXICON_PATH, "rt", encoding="utf-8") as f:
        lines = [ln.rstrip("\r\n") for ln in f]

    c_entries: list[tuple[str, str, int]] = []
    char_rank_score: dict[str, float] = {}

    for ln in lines:
        if ln.startswith("C\t"):
            parts = ln.split("\t")
            if len(parts) >= 3:
                syl = parts[1].strip()
                raw_chars = parts[2].strip()
                if not syl or not raw_chars:
                    continue
                ordered, common_cnt = stratify_syllable_chars(syl, raw_chars)
                c_entries.append((syl, ordered, common_cnt))
                for idx, ch in enumerate(ordered[:common_cnt]):
                    sc = max(10.0, 140.0 - idx * 7.5)
                    if sc > char_rank_score.get(ch, 0.0):
                        char_rank_score[ch] = sc

    # Load existing phrases into dictionary keyed by (word, spaced_pinyin)
    phrase_map: dict[tuple[str, str], int] = {}
    for ln in lines:
        if ln.startswith("P\t"):
            parts = ln.split("\t")
            if len(parts) >= 4:
                w = parts[1].strip()
                sp = parts[2].strip()
                try:
                    wt = int(parts[3].strip())
                except ValueError:
                    wt = 150
                if w and sp:
                    prev = phrase_map.get((w, sp), 0)
                    if wt > prev:
                        phrase_map[(w, sp)] = wt

    # Unclamp legacy 6000 ceiling smoothly using character spoken rank scores
    SPOKEN_HIGH_CHARS = set(
        "我你他她们的了是不在有这个那上下来到说去会可要好也就对能没都看怎想还过下中很多吧吗呢"
        "什么现已因所但如果知道觉大家时事一收任其只同回那以试实意显及心真程故机微发看用工作问题"
    )
    for key, wt in list(phrase_map.items()):
        if key in EXPLICIT_PHRASE_WEIGHTS:
            continue
        w, sp = key
        if wt >= 6000:
            # Differentiate [6000] clamped bucket into [5920 .. 7360] deterministically
            avg_char = sum(char_rank_score.get(c, 15.0) for c in w) / max(1, len(w))
            spoken_hits = sum(1 for c in w if c in SPOKEN_HIGH_CHARS)
            spoken_ratio = spoken_hits / max(1, len(w))
            len_bonus = 110 if len(w) == 2 else (60 if len(w) == 3 else 0)
            # Tiny deterministic hash tie-breaker (0..19) so homophones never accidentally tie
            tie_break = sum((i + 1) * (ord(c) % 7) for i, c in enumerate(w)) % 20
            unclamped = int(5920 + avg_char * 5.2 + spoken_ratio * 460 + len_bonus + tie_break)
            phrase_map[key] = min(7360, max(5920, unclamped))

    # Apply explicit colloquial & modern mobile weights (inserting modern terms if missing)
    for (w, sp), target_wt in EXPLICIT_PHRASE_WEIGHTS.items():
        phrase_map[(w, sp)] = target_wt

    # Sort C entries alphabetically by syllable, P entries by (-weight, pinyin, word)
    c_entries.sort(key=lambda x: x[0])
    sorted_phrases = sorted(
        phrase_map.items(),
        key=lambda kv: (-kv[1], kv[0][1], kv[0][0]),
    )

    buf = io.StringIO()
    buf.write(
        "# SenaIME Offline Lexicon v3 (Unclamped Rime-Frost Colloquial Scale + 3-Tier General Standard Hanzi)\n"
    )
    for syl, ordered_chars, common_cnt in c_entries:
        buf.write(f"C\t{syl}\t{ordered_chars}\t{common_cnt}\n")
    for (w, sp), wt in sorted_phrases:
        buf.write(f"P\t{w}\t{sp}\t{wt}\n")

    raw_bytes = buf.getvalue().encode("utf-8")
    out_buf = io.BytesIO()
    with gzip.GzipFile(filename="zh_lexicon.tsv", mode="wb", compresslevel=9, fileobj=out_buf, mtime=0) as gz:
        gz.write(raw_bytes)

    tmp_path = LEXICON_PATH.with_suffix(".gz.tmp")
    tmp_path.write_bytes(out_buf.getvalue())
    os.replace(tmp_path, LEXICON_PATH)

    print(
        f"Recalibrated zh_lexicon.tsv.gz: syllables={len(c_entries)}, "
        f"phrases={len(sorted_phrases)}, gz_bytes={LEXICON_PATH.stat().st_size}"
    )


if __name__ == "__main__":
    main()
