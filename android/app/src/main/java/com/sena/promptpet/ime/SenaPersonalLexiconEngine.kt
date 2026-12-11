package com.sena.promptpet.ime

import android.content.Context
import android.text.InputType
import android.view.inputmethod.EditorInfo
import com.sena.promptpet.core.SenaNativePrefs
import java.io.File
import java.io.FileOutputStream
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.zip.CRC32
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.roundToLong

/**
 * Five core host application contextual buckets (+ general baseline) resolved with zero extra permissions
 * purely from standard system [EditorInfo] metadata.
 */
enum class ImeHostScene {
    GENERAL,
    IM_SOCIAL,
    WORK_OFFICE,
    SEARCH_ECOMMERCE,
    ADDRESS_FORM,
    CODE_NOTES,
    AI_PROMPT,
}

enum class PersonalStoreLoadStatus {
    EMPTY_NEW,
    PRIMARY_OK,
    RECOVERED_FROM_BACKUP,
    CORRUPT_ISOLATED_RESET,
}

/**
 * Zero-permission privacy circuit breaker & host scene classifier.
 */
object ImePrivacyAndSceneGuard {

    private val TERMINAL_PACKAGES = setOf(
        "com.termux",
        "jackpal.androidterm",
        "com.sonelli.juicessh",
        "com.offsec.nethunter",
    )

    private val IM_SOCIAL_PACKAGES = setOf(
        "com.tencent.mm",
        "com.tencent.mobileqq",
        "com.tencent.tim",
        "com.xingin.xhs",
        "com.sina.weibo",
        "com.ss.android.ugc.aweme",
        "com.smile.gifmaker",
        "tv.danmaku.bili",
        "org.telegram.messenger",
        "org.thunderdog.challegram",
        "com.whatsapp",
        "com.whatsapp.w4b",
        "com.discord",
        "jp.naver.line.android",
        "com.facebook.orca",
        "com.instagram.android",
        "com.google.android.apps.messaging",
        "com.android.mms",
        "com.samsung.android.messaging",
    )

    private val WORK_OFFICE_PACKAGES = setOf(
        "com.ss.android.lark",
        "com.larksuite.suite",
        "com.alibaba.android.rimet",
        "com.tencent.wework",
        "com.Slack",
        "com.google.android.gm",
        "com.microsoft.office.outlook",
        "com.tencent.androidqqmail",
        "com.netease.mobimail",
        "cn.wps.moffice_eng",
        "com.tencent.docs",
        "com.microsoft.teams",
        "com.alibaba.alidocs",
    )

    private val SEARCH_ECOMMERCE_PACKAGES = setOf(
        "com.taobao.taobao",
        "com.tmall.wireless",
        "com.jingdong.app.mall",
        "com.xunmeng.pinduoduo",
        "com.sankuai.meituan",
        "com.dianping.v1",
        "me.ele",
        "ctrip.android.view",
        "com.Qunar",
        "com.taobao.idlefish",
        "com.shizhuang.duapp",
        "com.autonavi.minimap",
        "com.baidu.BaiduMap",
        "com.baidu.searchbox",
    )

    private val ADDRESS_PACKAGES = setOf(
        "com.sf.activity",
        "com.cainiao.wireless",
    )

    private val CODE_NOTES_PACKAGES = setOf(
        "com.termux",
        "com.sonelli.juicessh",
        "com.github.android",
        "md.obsidian",
        "notion.id",
        "com.evernote",
        "net.cozic.joplin",
        "com.foxdebug.acode",
    )

    private val AI_PROMPT_PACKAGES = setOf(
        "com.deepseek.chat",
        "com.larus.nova",
        "com.moonshot.kimichat",
        "com.aliyun.tongyi",
        "com.tencent.hunyuan.app.chat",
        "com.baichuan.ying",
        "com.zhipuai.qingyan",
        "com.minimax.hailuo",
        "com.butterfly.xingye",
        "com.openai.chatgpt",
        "com.anthropic.claude",
        "ai.perplexity.app.android",
        "com.google.android.apps.bard",
        "com.microsoft.copilot",
        "com.poe.android",
    )

    private val SENSITIVE_CONTENT_REGEX = Regex(
        """(\d{4,})|(1[3-9]\d{9})|(\d{15})|(\d{17}[\dXx])|([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})"""
    )

    fun isIncognitoOrSensitiveEditor(info: EditorInfo?): Boolean {
        if (info == null) return false
        return isIncognitoOrSensitiveEditor(
            packageName = info.packageName,
            inputType = info.inputType,
            imeOptions = info.imeOptions,
        )
    }

    fun isIncognitoOrSensitiveEditor(
        packageName: String?,
        inputType: Int = 0,
        imeOptions: Int = 0,
    ): Boolean {
        val pkg = packageName?.trim().orEmpty()
        if (pkg in TERMINAL_PACKAGES) return true
        if ((imeOptions and EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING) != 0) {
            return true
        }
        if (inputType == InputType.TYPE_NULL) return false
        val cls = inputType and InputType.TYPE_MASK_CLASS
        val variation = inputType and InputType.TYPE_MASK_VARIATION

        if (cls == InputType.TYPE_CLASS_NUMBER || cls == InputType.TYPE_CLASS_PHONE) {
            return true
        }
        if (cls == InputType.TYPE_CLASS_TEXT) {
            if (variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
                variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD ||
                variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD ||
                variation == InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS ||
                variation == InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS
            ) {
                return true
            }
        }
        return false
    }

    fun resolveHostScene(info: EditorInfo?): ImeHostScene {
        if (info == null) return ImeHostScene.GENERAL
        return resolveHostScene(
            packageName = info.packageName,
            inputType = info.inputType,
            imeOptions = info.imeOptions,
        )
    }

    fun resolveHostScene(
        packageName: String?,
        inputType: Int = 0,
        imeOptions: Int = 0,
    ): ImeHostScene {
        val cls = inputType and InputType.TYPE_MASK_CLASS
        val variation = inputType and InputType.TYPE_MASK_VARIATION
        if (cls == InputType.TYPE_CLASS_TEXT && variation == InputType.TYPE_TEXT_VARIATION_POSTAL_ADDRESS) {
            return ImeHostScene.ADDRESS_FORM
        }

        val pkg = packageName?.trim().orEmpty()
        val lower = pkg.lowercase(Locale.ROOT)
        if (pkg in ADDRESS_PACKAGES || lower.contains("cainiao") || lower.contains("express")) {
            return ImeHostScene.ADDRESS_FORM
        }
        if (pkg in CODE_NOTES_PACKAGES || lower.contains("obsidian") || lower.contains("github") || lower.contains("markdown")) {
            return ImeHostScene.CODE_NOTES
        }
        if (pkg in AI_PROMPT_PACKAGES || lower.contains("deepseek") || lower.contains("doubao") ||
            lower.contains("kimichat") || lower.contains("chatgpt") || lower.contains("claude") ||
            lower.contains("perplexity") || lower.contains("tongyi") || lower.contains("qingyan") ||
            lower.contains("yuanbao") || lower.contains("copilot")
        ) {
            return ImeHostScene.AI_PROMPT
        }
        if (pkg in WORK_OFFICE_PACKAGES || lower.contains("feishu") || lower.contains("lark") ||
            lower.contains("dingtalk") || lower.contains("wework") || lower.contains("mail") || lower.contains("docs")
        ) {
            return ImeHostScene.WORK_OFFICE
        }
        if (pkg in SEARCH_ECOMMERCE_PACKAGES || lower.contains("taobao") || lower.contains("jingdong") ||
            lower.contains("meituan") || lower.contains("pinduoduo") || lower.contains("map")
        ) {
            return ImeHostScene.SEARCH_ECOMMERCE
        }
        if (pkg in IM_SOCIAL_PACKAGES || lower.contains("wechat") || lower.contains("qq") ||
            lower.contains("mms") || lower.contains("messaging") || lower.contains("weibo")
        ) {
            return ImeHostScene.IM_SOCIAL
        }

        val action = imeOptions and EditorInfo.IME_MASK_ACTION
        if (action == EditorInfo.IME_ACTION_SEARCH) {
            return ImeHostScene.SEARCH_ECOMMERCE
        }
        return ImeHostScene.GENERAL
    }

    /**
     * Blocks phone numbers, IDs, bank cards, emails, continuous digits, and non-CJK tokens
     * from ever entering the personal user lexicon.
     */
    fun isUnlearnableOrSensitiveCandidate(word: String): Boolean {
        if (word.isEmpty() || word.length > 8) return true
        if (SENSITIVE_CONTENT_REGEX.containsMatchIn(word)) return true
        return !word.all { it in '\u4E00'..'\u9FFF' }
    }

    fun containsSensitivePattern(text: String): Boolean =
        text.isNotEmpty() && SENSITIVE_CONTENT_REGEX.containsMatchIn(text)
}

/**
 * Cold-start high-frequency phrase & host-scene overlay dictionary (`< 120KB` memory footprint)
 * providing multi-word Jianpin completion (`bhy`/`bhys` -> 不好意思, `zmy` -> 怎么样, `wsm` -> 为什么),
 * regional/workplace/colloquial vocabulary, and homophone scene disambiguation weights.
 */
object SenaSceneAndColdStartOverlay {

    data class OverlayPhrase(
        val word: String,
        val spacedPinyin: String,
        val compactPinyin: String,
        val initials: String,
        val t9Digits: String,
        val baseWeight: Int,
        val preferredScene: ImeHostScene,
    )

    private val RAW_PHRASES: List<Triple<String, String, Pair<Int, ImeHostScene>>> = listOf(
        // Colloquial & IM Daily High-Frequency
        Triple("不好意思", "bu'hao'yi'si", 5650 to ImeHostScene.IM_SOCIAL),
        Triple("为什么", "wei'shen'me", 5900 to ImeHostScene.GENERAL),
        Triple("怎么样", "zen'me'yang", 5850 to ImeHostScene.GENERAL),
        Triple("没问题", "mei'wen'ti", 5800 to ImeHostScene.GENERAL),
        Triple("发你了", "fa'ni'le", 5250 to ImeHostScene.IM_SOCIAL),
        Triple("稍等哈", "shao'deng'ha", 5100 to ImeHostScene.IM_SOCIAL),
        Triple("辛苦了", "xin'ku'le", 5450 to ImeHostScene.WORK_OFFICE),
        Triple("收到啦", "shou'dao'la", 5050 to ImeHostScene.IM_SOCIAL),
        Triple("在干嘛", "zai'gan'ma", 5000 to ImeHostScene.IM_SOCIAL),
        Triple("真的吗", "zhen'de'ma", 5150 to ImeHostScene.IM_SOCIAL),
        Triple("晚点聊", "wan'dian'liao", 4950 to ImeHostScene.IM_SOCIAL),
        Triple("等一下", "deng'yi'xia", 5450 to ImeHostScene.GENERAL),
        Triple("顺便问下", "shun'bian'wen'xia", 4900 to ImeHostScene.IM_SOCIAL),
        Triple("好滴好滴", "hao'di'hao'di", 4750 to ImeHostScene.IM_SOCIAL),
        Triple("麻烦了", "ma'fan'le", 5100 to ImeHostScene.GENERAL),
        Triple("搞定了", "gao'ding'le", 5050 to ImeHostScene.GENERAL),
        // Workplace & Collaboration
        Triple("颗粒度", "ke'li'du", 4950 to ImeHostScene.WORK_OFFICE),
        Triple("对齐", "dui'qi", 3600 to ImeHostScene.WORK_OFFICE),
        Triple("对齐一下", "dui'qi'yi'xia", 5250 to ImeHostScene.WORK_OFFICE),
        Triple("同步一下", "tong'bu'yi'xia", 5200 to ImeHostScene.WORK_OFFICE),
        Triple("已发邮箱", "yi'fa'you'xiang", 5000 to ImeHostScene.WORK_OFFICE),
        Triple("排期", "pai'qi", 4750 to ImeHostScene.WORK_OFFICE),
        Triple("复盘", "fu'pan", 4800 to ImeHostScene.WORK_OFFICE),
        Triple("里程碑", "li'cheng'bei", 4850 to ImeHostScene.WORK_OFFICE),
        Triple("评审会", "ping'shen'hui", 4800 to ImeHostScene.WORK_OFFICE),
        Triple("接口文档", "jie'kou'wen'dang", 5050 to ImeHostScene.WORK_OFFICE),
        Triple("灰度发布", "hui'du'fa'bu", 4850 to ImeHostScene.WORK_OFFICE),
        Triple("闭环", "bi'huan", 4600 to ImeHostScene.WORK_OFFICE),
        Triple("优先级", "you'xian'ji", 5050 to ImeHostScene.WORK_OFFICE),
        // Search & E-Commerce
        Triple("优惠券", "you'hui'quan", 5100 to ImeHostScene.SEARCH_ECOMMERCE),
        Triple("性价比", "xing'jia'bi", 5150 to ImeHostScene.SEARCH_ECOMMERCE),
        Triple("旗舰店", "qi'jian'dian", 4950 to ImeHostScene.SEARCH_ECOMMERCE),
        Triple("包邮", "bao'you", 4700 to ImeHostScene.SEARCH_ECOMMERCE),
        Triple("退货运费险", "tui'huo'yun'fei'xian", 4700 to ImeHostScene.SEARCH_ECOMMERCE),
        // Address & Form
        Triple("快递柜", "kuai'di'gui", 5000 to ImeHostScene.ADDRESS_FORM),
        Triple("丰巢柜", "feng'chao'gui", 4750 to ImeHostScene.ADDRESS_FORM),
        Triple("菜鸟驿站", "cai'niao'yi'zhan", 5100 to ImeHostScene.ADDRESS_FORM),
        Triple("单元楼", "dan'yuan'lou", 4700 to ImeHostScene.ADDRESS_FORM),
        // Code & Engineering Notes
        Triple("高并发", "gao'bing'fa", 4950 to ImeHostScene.CODE_NOTES),
        Triple("单元测试", "dan'yuan'ce'shi", 5100 to ImeHostScene.CODE_NOTES),
        Triple("内存泄漏", "nei'cun'xie'lou", 4850 to ImeHostScene.CODE_NOTES),
        Triple("端侧推理", "duan'ce'tui'li", 4750 to ImeHostScene.CODE_NOTES),
        // Cold-start High-Frequency Regional Cities & Districts
        Triple("陆家嘴", "lu'jia'zui", 4600 to ImeHostScene.GENERAL),
        Triple("中关村", "zhong'guan'cun", 4650 to ImeHostScene.GENERAL),
        Triple("南山区", "nan'shan'qu", 4600 to ImeHostScene.ADDRESS_FORM),
        Triple("朝阳区", "chao'yang'qu", 4650 to ImeHostScene.ADDRESS_FORM),
        Triple("西湖区", "xi'hu'qu", 4550 to ImeHostScene.ADDRESS_FORM),
    )

    val PHRASES: List<OverlayPhrase> = RAW_PHRASES.map { (w, sp, meta) ->
        val syls = sp.split("'")
        val compact = syls.joinToString("")
        val inits = syls.mapNotNull { it.firstOrNull() }.joinToString("")
        val t9 = SenaPinyinImeEngine.pinyinToT9Digits(compact)
        OverlayPhrase(
            word = w,
            spacedPinyin = sp,
            compactPinyin = compact,
            initials = inits,
            t9Digits = t9,
            baseWeight = meta.first,
            preferredScene = meta.second,
        )
    }

    val BY_EXACT_SPACED: Map<String, List<OverlayPhrase>> = PHRASES.groupBy { it.spacedPinyin }
    val BY_COMPACT: Map<String, List<OverlayPhrase>> = PHRASES.groupBy { it.compactPinyin }
    val BY_T9_DIGITS: Map<String, List<OverlayPhrase>> = PHRASES.groupBy { it.t9Digits }

    // Supports both exact Jianpin (e.g. "bhys") and >=3-letter leading Jianpin prefix for 4+ char idioms/phrases (e.g. "bhy" -> "不好意思")
    val BY_JIANPIN_OR_PREFIX: Map<String, List<OverlayPhrase>> = run {
        val map = HashMap<String, MutableList<OverlayPhrase>>(128)
        for (p in PHRASES) {
            if (p.initials.length >= 2) {
                map.getOrPut(p.initials) { ArrayList(2) }.add(p)
            }
            if (p.initials.length >= 4) {
                val pref3 = p.initials.substring(0, 3)
                val bucket = map.getOrPut(pref3) { ArrayList(2) }
                if (!bucket.contains(p)) bucket.add(p)
            }
        }
        map
    }

    val BY_T9_INITIALS: Map<String, List<OverlayPhrase>> = run {
        val map = HashMap<String, MutableList<OverlayPhrase>>(128)
        for (p in PHRASES) {
            val dInit = SenaPinyinImeEngine.pinyinToT9Digits(p.initials)
            if (dInit.length in 3..5) {
                map.getOrPut(dInit) { ArrayList(2) }.add(p)
            }
        }
        map
    }

    private val SCENE_HOMOPHONE_WEIGHT_OVERLAY: Map<ImeHostScene, Map<String, Int>> = mapOf(
        ImeHostScene.WORK_OFFICE to mapOf(
            "排期" to 2800,
            "复盘" to 2800,
            "对齐" to 2500,
            "接口" to 2600,
            "上线" to 2500,
            "公事" to 2000,
            "方案" to 1800,
            "同步" to 1800,
            "闭环" to 2200,
            "评审" to 2000,
            "周报" to 2200,
            "需求" to 1800,
        ),
        ImeHostScene.IM_SOCIAL to mapOf(
            "哈哈" to 1800,
            "哈哈哈" to 1800,
            "借口" to 1600,
            "好的" to 1500,
            "没事" to 1500,
            "吃饭" to 1400,
            "休息" to 1400,
        ),
        ImeHostScene.SEARCH_ECOMMERCE to mapOf(
            "包邮" to 2800,
            "优惠" to 2200,
            "测评" to 2400,
            "攻略" to 2200,
            "同款" to 2200,
            "现货" to 2200,
            "退款" to 2000,
        ),
        ImeHostScene.ADDRESS_FORM to mapOf(
            "单元" to 2600,
            "小区" to 2500,
            "街道" to 2400,
            "大厦" to 2400,
            "号楼" to 2600,
            "园区" to 2200,
            "门口" to 2000,
        ),
        ImeHostScene.CODE_NOTES to mapOf(
            "接口" to 2800,
            "上线" to 2400,
            "并发" to 2500,
            "缓存" to 2400,
            "架构" to 2400,
            "部署" to 2400,
            "编译" to 2400,
            "公式" to 2200,
            "配置" to 2000,
        ),
        ImeHostScene.AI_PROMPT to mapOf(
            "提示词" to 2800,
            "上下文" to 2600,
            "结构化" to 2400,
            "推理" to 2400,
            "幻觉" to 2400,
            "约束" to 2200,
            "角色" to 2000,
            "示例" to 2000,
            "输出" to 1800,
        ),
    )

    fun sceneBonusForWord(scene: ImeHostScene, word: String): Int {
        if (scene == ImeHostScene.GENERAL) return 0
        return SCENE_HOMOPHONE_WEIGHT_OVERLAY[scene]?.get(word) ?: 0
    }

    fun effectiveOverlayWeight(phrase: OverlayPhrase, activeScene: ImeHostScene): Int {
        val sceneMatchBonus = when {
            activeScene != ImeHostScene.GENERAL && phrase.preferredScene == activeScene -> 2200
            phrase.preferredScene == ImeHostScene.GENERAL -> 600
            else -> 0
        }
        return phrase.baseWeight + sceneMatchBonus
    }

    /**
     * Inline English tokens allowed to pass straight through mixed Chinese-English input
     * (e.g. `chakanPDFwenjian` -> `查看PDF文件`, `duiqiOKR` -> `对齐OKR`).
     * Excludes ambiguous valid Chinese Pinyin syllables like `ai`, `ou`, `bi`, `pi` in lowercase.
     */
    val INLINE_ENGLISH_PASSTHROUGH_TOKENS: Map<String, String> = linkedMapOf(
        "excel" to "Excel",
        "email" to "Email",
        "word" to "Word",
        "wifi" to "WiFi",
        "pdf" to "PDF",
        "ppt" to "PPT",
        "app" to "App",
        "api" to "API",
        "okr" to "OKR",
        "kpi" to "KPI",
        "apk" to "APK",
        "sdk" to "SDK",
        "sql" to "SQL",
        "url" to "URL",
        "vip" to "VIP",
        "ios" to "iOS",
        "bug" to "Bug",
        "ok" to "OK",
        "oa" to "OA",
        "hr" to "HR",
        "pr" to "PR",
    )

    val UPPERCASE_ONLY_PASSTHROUGH_TOKENS: Map<String, String> = mapOf(
        "AI" to "AI",
        "UI" to "UI",
        "UX" to "UX",
        "ID" to "ID",
        "IP" to "IP",
        "IT" to "IT",
        "QA" to "QA",
        "PM" to "PM",
    )
}

/**
 * High-PMI Contextual Next-Word Association Engine with:
 * - 16-char sliding committed context window
 * - User-learned consecutive Bigram transitions
 * - Stop-word particle suppression (`Slot-1` and `Slot-2` strictly prioritize content words)
 * - Confidence threshold gate ($\tau_{\text{assoc}}$): returns `emptyList()` instead of low-value filler
 */
object SenaContextualAssociationEngine {

    private val STOP_PARTICLES: Set<String> = setOf(
        "的", "了", "呢", "吗", "吧", "啊", "哦", "嘛", "呀", "哈", "啦",
    )

    private val SENTENCE_FINAL_MODAL_NO_ASSOC: Set<String> = setOf(
        "啦", "吧", "呢", "吗", "喔", "噢", "呗", "嘞",
    )

    private val HIGH_PMI_COLLOCATIONS: Map<String, List<Pair<String, Int>>> = mapOf(
        "发到你" to listOf("邮箱" to 96, "微信上" to 92, "群里" to 85),
        "已经发" to listOf("给你了" to 94, "邮箱了" to 90, "群里了" to 86),
        "发你" to listOf("微信了" to 92, "邮箱" to 88, "看看" to 82, "了" to 40),
        "发给" to listOf("你了" to 92, "大家" to 88, "领导" to 82),
        "不好" to listOf("意思" to 98),
        "不好意思" to listOf("打扰了" to 92, "久等了" to 88, "刚看到" to 86),
        "辛苦" to listOf("大家" to 90, "老师" to 85, "跟进" to 82, "了" to 45),
        "麻烦" to listOf("帮我看下" to 90, "确认下" to 88, "同步一下" to 84),
        "对齐" to listOf("一下" to 92, "颗粒度" to 88, "目标" to 86, "排期" to 84),
        "同步" to listOf("一下" to 92, "进展" to 88, "文档" to 84),
        "帮我" to listOf("看下" to 92, "写个" to 90, "确认下" to 86, "优化" to 84),
        "接口" to listOf("文档" to 94, "联调" to 90, "耗时" to 84, "报错" to 82),
        "登录" to listOf("功能" to 92, "接口" to 88, "状态" to 84, "页面" to 82),
        "提示" to listOf("词" to 95, "信息" to 86),
        "星奈" to listOf("输入法" to 95, "助手" to 88, "主题" to 84),
        "下午" to listOf("开会" to 90, "沟通" to 86, "发你" to 84),
        "明天" to listOf("上午" to 90, "开会" to 86, "同步" to 84, "见" to 80),
        "稍等" to listOf("一下" to 94, "片刻" to 86, "马上好" to 84),
        "没问" to listOf("题" to 98),
        "没问题" to listOf("收到" to 86, "我来跟进" to 84),
        "收到" to listOf("谢谢" to 90, "马上处理" to 88, "明白" to 84),
        "谢谢" to listOf("大家" to 88, "老板" to 84, "支持" to 84),
        "优惠" to listOf("券" to 95, "活动" to 86, "力度" to 82),
        "快递" to listOf("驿站" to 90, "放门口" to 88, "单号" to 86),
        "单元" to listOf("测试" to 88, "楼" to 85),
        // High-PMI homophone disambiguation pairs for in-composing contextual reranking
        "遭受" to listOf("受到" to 96, "损失" to 88),
        "突发" to listOf("事件" to 96, "情况" to 88),
        "历史" to listOf("人物" to 95, "事件" to 92),
        "重点" to listOf("任务" to 92, "关注" to 86),
        "推进" to listOf("时间" to 92, "任务" to 90, "进度" to 86),
        "系统" to listOf("恢复" to 94, "设置" to 88, "升级" to 86),
        "系统已经" to listOf("恢复" to 96, "升级" to 86),
        "数据" to listOf("恢复" to 94, "同步" to 88),
        "消息" to listOf("回复" to 94, "通知" to 86),
        "及时" to listOf("回复" to 94, "处理" to 88, "同步" to 84),
        "加个" to listOf("微信" to 96, "好友" to 90),
        "发个" to listOf("微信" to 95, "红包" to 88, "定位" to 84),
        "树立" to listOf("威信" to 96, "榜样" to 86),
        "客观" to listOf("事实" to 96, "原因" to 86),
        "方案" to listOf("实施" to 94, "落地" to 90, "评审" to 86),
        "各位" to listOf("同事" to 94, "老师" to 88),
        "关注" to listOf("股市" to 92, "进展" to 86),
        "四川" to listOf("成都" to 96),
        "去过" to listOf("成都" to 90),
        "专业" to listOf("知识" to 95, "技能" to 88),
        "基础" to listOf("知识" to 95, "设施" to 88),
        "心理" to listOf("测试" to 94, "咨询" to 92, "健康" to 90),
        "我爱" to listOf("北京" to 96, "中国" to 94, "你" to 88),
        "今天" to listOf("天气" to 92, "下午" to 88, "晚上" to 86),
        "天气" to listOf("真好" to 95, "不错" to 90),
        "西安" to listOf("旅游" to 88),
    )

    /**
     * In-sentence multi-pinyin lattice transition collocations (1..4 char left-context suffixes)
     * inspired by `rime/librime` `Poet` & `fcitx/libime` Bigram grammar transitions.
     * Used exclusively during continuous multi-syllable sentence composition so single-char
     * directional/verb cues (e.g. `去 -> 西安`, `去 -> 哪里 -> 玩`, `想 -> 喝 -> 一杯 -> 咖啡`)
     * disambiguate whole sentences without triggering noisy post-commit association bars.
     */
    private val IN_SENTENCE_LATTICE_COLLOCATIONS: Map<String, Map<String, Int>> = mapOf(
        "我爱" to mapOf("北京" to 5200, "中国" to 3600, "你" to 2200, "大家" to 1800),
        "北京" to mapOf("欢迎" to 3200, "天安门" to 2400, "大学" to 2000, "天气" to 1600, "时间" to 1400),
        "欢迎" to mapOf("你" to 2600, "大家" to 2200, "来到" to 2200, "光临" to 1900, "使用" to 1600),
        "来到" to mapOf("北京" to 1900, "上海" to 1800, "这里" to 1500, "中国" to 1600),
        "想去" to mapOf("北京" to 1800, "上海" to 1800, "成都" to 1800, "西安" to 1800, "旅游" to 1600),
        "我去" to mapOf("北京" to 1800, "上海" to 1800, "成都" to 1800, "西安" to 1800),
        "去" to mapOf("哪里" to 1450, "西安" to 1900, "北京" to 1200, "上海" to 1200, "成都" to 1500, "吃饭" to 1300, "旅游" to 1400),
        "西安" to mapOf("旅游" to 1250),
        "非常" to mapOf("感谢" to 2400, "好用" to 2000, "不错" to 1800, "开心" to 1700, "喜欢" to 1700),
        "感谢" to mapOf("大家" to 2000, "你" to 1600, "支持" to 1800),
        "帮我" to mapOf("写个" to 2200, "优化" to 2000, "看看" to 1900, "检查" to 1800, "看下" to 1900),
        "请问" to mapOf("一下" to 1900, "这个" to 1500, "怎么" to 1500),
        "现在" to mapOf("可以" to 1600, "过去" to 1700, "开始" to 1600, "准备" to 1500),
        "明天" to mapOf("上午" to 1800, "下午" to 1800, "晚上" to 1700, "早上" to 1600, "开会" to 1600),
        "希望" to mapOf("大家" to 1800, "能够" to 1600, "可以" to 1500),
        "觉得" to mapOf("这个" to 1600, "不错" to 1700, "很好" to 1600),
        "喜欢" to mapOf("你" to 1800, "这个" to 1400, "大家" to 1400),
        "在" to mapOf("哪里" to 1450, "一起" to 1100),
        "到" to mapOf("哪里" to 1450),
        "哪里" to mapOf("玩" to 1950, "吃" to 1200),
        "出去" to mapOf("玩" to 1950, "吃饭" to 1400),
        "一起" to mapOf("玩" to 1650, "吃" to 1250, "吃饭" to 1450, "去" to 1100),
        "我想" to mapOf("喝" to 1900, "吃" to 1500, "去" to 1350, "问" to 1350),
        "想" to mapOf("喝" to 1650, "吃" to 1400, "去" to 1200),
        "喝" to mapOf("一杯" to 1650, "咖啡" to 1600, "奶茶" to 1600),
        "一杯" to mapOf("咖啡" to 1900, "奶茶" to 1800),
        "今天" to mapOf("天气" to 2400, "上午" to 1400, "下午" to 1400, "晚上" to 1400),
        "天气" to mapOf("真好" to 4600, "不错" to 2800),
        "不好意思" to mapOf("久等" to 2200, "打扰" to 2000),
        "四川" to mapOf("成都" to 2400),
        "去过" to mapOf("成都" to 1900),
        "突发" to mapOf("事件" to 2400),
        "系统" to mapOf("恢复" to 2200),
        "系统已经" to mapOf("恢复" to 2400),
        "已经" to mapOf("恢复" to 750),
        "等待" to mapOf("恢复" to 1800),
        "数据" to mapOf("恢复" to 2200),
        "遭受" to mapOf("受到" to 2200),
        "及时" to mapOf("回复" to 2200),
        "消息" to mapOf("回复" to 2200),
        "树立" to mapOf("威信" to 2400),
        "加个" to mapOf("微信" to 2200),
        "发个" to mapOf("微信" to 2200, "红包" to 1800),
        "客观" to mapOf("事实" to 2200),
        "方案" to mapOf("实施" to 2100, "评审" to 1800),
        "历史" to mapOf("人物" to 2200, "事件" to 2100),
        "重点" to mapOf("任务" to 2000),
        "各位" to mapOf("同事" to 2200),
        "关注" to mapOf("股市" to 2100),
        "专业" to mapOf("知识" to 2100),
        "基础" to mapOf("知识" to 2100),
        "心理" to mapOf("测试" to 2000, "咨询" to 2000, "健康" to 1900),
    )

    private val CONTEXT_TOPIC_BOOSTS: List<Triple<List<String>, ImeHostScene?, List<Pair<String, Int>>>> = listOf(
        Triple(listOf("邮件", "发到", "附件", "抄送"), ImeHostScene.WORK_OFFICE, listOf("邮箱" to 86, "查收" to 84, "附件" to 80)),
        Triple(listOf("会议", "评审", "排期", "周报"), ImeHostScene.WORK_OFFICE, listOf("同步" to 82, "推进" to 80, "纪要" to 78)),
        Triple(listOf("代码", "接口", "联调", "上线", "分支"), ImeHostScene.CODE_NOTES, listOf("测试" to 84, "部署" to 82, "文档" to 80)),
        Triple(listOf("下单", "快递", "地址", "外卖"), ImeHostScene.ADDRESS_FORM, listOf("放门口" to 84, "快递柜" to 82)),
    )

    const val MIN_CONFIDENCE_GATE = 55

    fun predictContextualAssociations(
        committedWord: String,
        recentContext16: String,
        scene: ImeHostScene,
        userBigrams: Map<String, List<Pair<String, Int>>>,
        lexiconBigrams: Map<String, Array<String>>,
        suppressedWords: Set<String>,
        limit: Int = 10,
    ): List<String> {
        val clean = committedWord.trim()
        if (clean.isEmpty() || limit <= 0) return emptyList()
        if (!clean.any { it in '\u4E00'..'\u9FFF' }) return emptyList()
        if (ImePrivacyAndSceneGuard.containsSensitivePattern(clean)) return emptyList()
        if (clean in SENTENCE_FINAL_MODAL_NO_ASSOC && recentContext16.length <= 2) return emptyList()

        val window = (if (recentContext16.endsWith(clean)) recentContext16 else (recentContext16 + clean))
            .takeLast(16)

        val candidateScores = LinkedHashMap<String, Int>(24)
        fun accumulate(word: String, score: Int) {
            if (word.isEmpty() || word == clean || word in suppressedWords) return
            if (ImePrivacyAndSceneGuard.containsSensitivePattern(word)) return
            val adjusted = if (word in STOP_PARTICLES) minOf(score, 46) else score
            val prev = candidateScores[word] ?: 0
            if (adjusted > prev) {
                candidateScores[word] = adjusted
            }
        }

        // 1. User's own learned consecutive Bigram transitions (highest personalized priority)
        userBigrams[clean]?.forEachIndexed { idx, (nextW, cnt) ->
            accumulate(nextW, (96 + minOf(18, cnt * 4) - idx * 3))
        }

        // 2. Multi-character sliding suffix match on the 16-char context window (4 -> 3 -> 2 chars)
        for (span in minOf(4, window.length) downTo 2) {
            val suffix = window.takeLast(span)
            HIGH_PMI_COLLOCATIONS[suffix]?.forEach { (nextW, pmiScore) ->
                val sceneBoost = SenaSceneAndColdStartOverlay.sceneBonusForWord(scene, nextW) / 250
                accumulate(nextW, pmiScore + span * 3 + sceneBoost)
            }
        }
        HIGH_PMI_COLLOCATIONS[clean]?.forEach { (nextW, pmiScore) ->
            val sceneBoost = SenaSceneAndColdStartOverlay.sceneBonusForWord(scene, nextW) / 250
            accumulate(nextW, pmiScore + sceneBoost)
        }

        // 3. Base lexicon morphological Bigram completions (e.g., "鹈" -> "鹕", bound 2-4 char words)
        lexiconBigrams[clean]?.forEachIndexed { idx, s ->
            val isContentOrBound = s !in STOP_PARTICLES
            val base = if (clean.length == 1 && idx == 0 && isContentOrBound) {
                // Preserves strong bound-morpheme completion such as "鹈" -> "鹕"
                88
            } else if (s.length >= 2) {
                76 - idx * 3
            } else if (isContentOrBound) {
                64 - idx * 3
            } else {
                42 - idx * 2
            }
            val sceneBoost = SenaSceneAndColdStartOverlay.sceneBonusForWord(scene, s) / 300
            accumulate(s, base + sceneBoost)
        }

        if (clean.length >= 2 && candidateScores.size < 6) {
            val tailChar = clean.takeLast(1)
            if (tailChar !in STOP_PARTICLES && tailChar !in SENTENCE_FINAL_MODAL_NO_ASSOC) {
                lexiconBigrams[tailChar]?.forEachIndexed { idx, s ->
                    if (s.length >= 2 && s !in STOP_PARTICLES) {
                        accumulate(s, 60 - idx * 4)
                    }
                }
            }
        }

        // 4. 16-char context topic co-occurrence boost (only when relevant to context keywords)
        for ((keywords, prefScene, boosts) in CONTEXT_TOPIC_BOOSTS) {
            if (keywords.any { window.contains(it) }) {
                val bonus = if (prefScene == scene) 8 else 0
                for ((w, sc) in boosts) {
                    accumulate(w, sc + bonus)
                }
            }
        }

        if (candidateScores.isEmpty()) return emptyList()

        val maxScore = candidateScores.values.maxOrNull() ?: 0
        // Confidence gate: actively suppress noisy/low-confidence association bar instead of showing junk
        if (maxScore < MIN_CONFIDENCE_GATE) {
            return emptyList()
        }

        // Partition into substantive content words vs stop particles (Slot-1 & Slot-2 strictly content words!)
        val contentRanked = candidateScores.entries
            .filter { it.key !in STOP_PARTICLES && it.value >= MIN_CONFIDENCE_GATE }
            .sortedByDescending { it.value }
            .map { it.key }

        if (contentRanked.isEmpty()) {
            return emptyList()
        }

        val particleRanked = candidateScores.entries
            .filter { it.key in STOP_PARTICLES }
            .sortedByDescending { it.value }
            .take(1) // Stop-word quota cap: at most 1 particle, placed at Slot-3 or later!
            .map { it.key }

        val out = ArrayList<String>(limit)
        for (i in contentRanked.indices) {
            if (out.size >= limit) break
            out.add(contentRanked[i])
            if (i == 1 && particleRanked.isNotEmpty() && out.size < limit) {
                out.add(particleRanked[0])
            }
        }
        if (contentRanked.size == 1 && particleRanked.isNotEmpty() && out.size < limit) {
            out.add(particleRanked[0])
        }
        return out
    }

    /**
     * Computes an in-composing contextual Bigram bonus (0..2200) when the user is actively typing
     * a word immediately after `recentContext16` (or after an already-locked prefix in the same buffer).
     * Resolves homophone ties contextually (e.g. "突发" + `shijian` -> "事件" > "时间";
     * "系统" + `huifu` -> "恢复" > "回复"; "遭受" + `shoudao` -> "受到" > "收到") while staying strictly
     * bounded (`<= 2200`) so explicit user personalization (`+4800..+6300`) always wins.
     */
    fun lookupInComposingCollocationBonus(
        recentContext16: String,
        lockedPrefix: String,
        candidateWord: String,
        scene: ImeHostScene,
        userBigrams: Map<String, List<Pair<String, Int>>>,
    ): Int {
        if (candidateWord.isEmpty()) return 0
        val combined = (recentContext16 + lockedPrefix).takeLast(16)
        if (combined.isEmpty()) return 0

        var bestBonus = 0

        // 1. User's learned consecutive Bigram transitions on 1..4 char trailing context suffixes
        for (span in minOf(4, combined.length) downTo 1) {
            val suffix = combined.takeLast(span)
            val hitList = userBigrams[suffix] ?: continue
            val idx = hitList.indexOfFirst { it.first == candidateWord }
            if (idx >= 0) {
                val cnt = hitList[idx].second
                val bonus = (1350 + minOf(650, cnt * 180) - idx * 120).coerceIn(450, 2200)
                if (bonus > bestBonus) bestBonus = bonus
            }
        }

        // 2. High-PMI modern Chinese collocation suffixes (4 -> 3 -> 2 chars)
        for (span in minOf(4, combined.length) downTo 2) {
            val suffix = combined.takeLast(span)
            val hit = HIGH_PMI_COLLOCATIONS[suffix]?.firstOrNull { it.first == candidateWord }
            if (hit != null) {
                val pmiScore = hit.second
                val sceneExtra = (SenaSceneAndColdStartOverlay.sceneBonusForWord(scene, candidateWord) / 8)
                    .coerceIn(0, 260)
                val bonus = ((pmiScore - 50).coerceAtLeast(10) * 34 + span * 45 + sceneExtra).coerceIn(400, 1950)
                if (bonus > bestBonus) bestBonus = bonus
            }
        }
        return bestBonus
    }

    /**
     * Collects target words/chars that receive a positive in-sentence transition bonus from the
     * trailing 1..4 chars of [contextTail], preventing Beam Search pruning of contextually favored
     * homophones (e.g. `天气 -> 真好`, `哪里 -> 玩`, `四川 -> 成都`).
     */
    fun collectInSentenceCollocationTargets(
        contextTail: String,
        userBigrams: Map<String, List<Pair<String, Int>>>,
        outTargets: MutableSet<String>,
    ) {
        if (contextTail.isEmpty()) return
        val maxSpan = minOf(4, contextTail.length)
        for (span in maxSpan downTo 1) {
            val suf = contextTail.substring(contextTail.length - span)
            IN_SENTENCE_LATTICE_COLLOCATIONS[suf]?.keys?.let { outTargets.addAll(it) }
            userBigrams[suf]?.forEach { (w, _) -> outTargets.add(w) }
            if (span >= 2) {
                HIGH_PMI_COLLOCATIONS[suf]?.forEach { (w, sc) ->
                    if (sc >= 82) outTargets.add(w)
                }
            }
        }
    }

    /**
     * Computes in-sentence Word-Lattice transition bonus (`0..5200`) between [contextTail] (1..8 chars)
     * and [candidateWord] during multi-pinyin continuous sentence composition.
     */
    fun lookupInSentenceTransitionBonus(
        contextTail: String,
        candidateWord: String,
        scene: ImeHostScene,
        userBigrams: Map<String, List<Pair<String, Int>>>,
    ): Int {
        if (contextTail.isEmpty() || candidateWord.isEmpty()) return 0
        var best = 0
        val maxSpan = minOf(4, contextTail.length)

        // 1. User's learned consecutive Bigram transitions
        for (span in maxSpan downTo 1) {
            val suf = contextTail.substring(contextTail.length - span)
            val hitList = userBigrams[suf] ?: continue
            val idx = hitList.indexOfFirst { it.first == candidateWord }
            if (idx >= 0) {
                val cnt = hitList[idx].second
                val bonus = (1650 + minOf(950, cnt * 220) - idx * 120).coerceIn(500, 2800)
                if (bonus > best) best = bonus
            }
        }

        // 2. Curated in-sentence grammatical & multi-word collocations (1..4 char suffixes,
        //    plus 65% head-compound inheritance so e.g. `我爱 -> 北京` also promotes `我爱 -> 北京大学`)
        val head2 = if (candidateWord.length >= 3) candidateWord.substring(0, 2) else null
        for (span in maxSpan downTo 1) {
            val suf = contextTail.substring(contextTail.length - span)
            val table = IN_SENTENCE_LATTICE_COLLOCATIONS[suf] ?: continue
            val exactGram = table[candidateWord] ?: 0
            val gramBonus = if (exactGram > 0) {
                exactGram
            } else if (head2 != null) {
                ((table[head2] ?: 0) * 65) / 100
            } else {
                0
            }
            if (gramBonus > best) {
                best = gramBonus
            }
        }

        // 3. General 2..4 char High-PMI collocations + host-scene synergy
        for (span in maxSpan downTo 2) {
            val suf = contextTail.substring(contextTail.length - span)
            val hit = HIGH_PMI_COLLOCATIONS[suf]?.firstOrNull { it.first == candidateWord }
            if (hit != null) {
                val sceneExtra = (SenaSceneAndColdStartOverlay.sceneBonusForWord(scene, candidateWord) / 8)
                    .coerceIn(0, 260)
                val bonus = ((hit.second - 50).coerceAtLeast(10) * 36 + span * 45 + sceneExtra).coerceIn(400, 2200)
                if (bonus > best) best = bonus
            }
        }
        return best
    }
}

/**
 * Dual-Track Online Personalized Ranking & Custom User Lexicon Store with:
 * - Fast 5-minute Session Burst ($\alpha$) + 14-day Half-Life Exponential Decay ($\lambda$) + Log Saturation
 * - 3-second Backspace Negative Feedback Rollback + Immediate Replacement Promotion Self-Healing
 * - Step-by-Step Compound Word Auto-Synthesis (e.g. picking "林" + "星奈" -> learns "林星奈" `lin'xing'nai`)
 * - Strict Privacy / Incognito Read-Only Circuit Breaker
 * - Dual-File Atomic Replacement (`tmp -> dat` + `.bak`) with `CRC32` Checksum Self-Healing
 */
class SenaPersonalLexiconStore(
    private val primaryFile: File? = null,
    private val backupFile: File? = primaryFile?.let { File(it.parentFile, it.name + ".bak") },
) {

    data class UserPhraseEntry(
        val word: String,
        var spacedPinyin: String,
        var decayedCount: Double,
        var lastUpdatedMs: Long,
        var lastSessionBurstMs: Long = 0L,
        var negPenalty: Double = 0.0,
        var suppressed: Boolean = false,
    )

    private data class CommitTrace(
        val word: String,
        val pinyinKey: String,
        val addedDelta: Double,
        val prevSessionBurstMs: Long,
        val committedAtMs: Long,
    )

    private data class PendingCorrectionContext(
        val rejectedWord: String,
        val pinyinKey: String,
        val backspacedAtMs: Long,
    )

    companion object {
        const val MAX_USER_ENTRIES = 20_000
        const val SESSION_BURST_TTL_MS = 5 * 60 * 1000L
        const val BACKSPACE_ROLLBACK_WINDOW_MS = 3_000L
        const val CORRECTION_REPLACEMENT_WINDOW_MS = 12_000L
        const val SUPPRESSED_PENALTY_SCORE = -50_000
        private const val HALF_LIFE_MS = 14.0 * 24.0 * 3600.0 * 1000.0
        private val DECAY_LAMBDA = ln(2.0) / HALF_LIFE_MS
        private const val FILE_MAGIC = "SENA_ULEX_V1"

        private val sharedDiskIoExecutor = Executors.newSingleThreadExecutor { r ->
            Thread(r, "sena-ime-ulex-io").apply {
                isDaemon = true
                priority = Thread.NORM_PRIORITY - 1
            }
        }

        private fun appendFixed4(sb: StringBuilder, value: Double) {
            val clamped = if (value.isNaN() || value.isInfinite()) 0.0 else value.coerceIn(-999_999.0, 999_999.0)
            val neg = clamped < 0.0
            val scaled = ((if (neg) -clamped else clamped) * 10_000.0).roundToLong()
            if (neg && scaled > 0L) sb.append('-')
            val whole = scaled / 10_000L
            val frac = (scaled % 10_000L).toInt()
            sb.append(whole).append('.')
            if (frac < 1000) sb.append('0')
            if (frac < 100) sb.append('0')
            if (frac < 10) sb.append('0')
            sb.append(frac)
        }

        fun createForContext(context: Context?): SenaPersonalLexiconStore {
            if (context == null) return SenaPersonalLexiconStore(null, null)
            val safeCtx = SenaNativePrefs.safeStorageContext(context)
            val dir = File(safeCtx.filesDir, "ime_personal")
            if (!dir.exists()) {
                runCatching { dir.mkdirs() }
            }
            val dat = File(dir, "user_lexicon_v1.dat")
            val bak = File(dir, "user_lexicon_v1.dat.bak")
            return SenaPersonalLexiconStore(dat, bak).also {
                it.loadFromDiskWithSelfHealing()
            }
        }
    }

    private val lock = Any()
    private val diskWriteLock = Any()
    private val entries = LinkedHashMap<String, UserPhraseEntry>(256, 0.75f, true)
    private val customByExactSpaced = HashMap<String, MutableSet<String>>(128)
    private val customByCompact = HashMap<String, MutableSet<String>>(128)
    private val customByInitials = HashMap<String, MutableSet<String>>(128)
    private val customByT9Digits = HashMap<String, MutableSet<String>>(128)
    private val userBigramCounts = HashMap<String, MutableMap<String, Int>>(128)

    @Volatile
    var incognitoReadOnly: Boolean = false

    @Volatile
    var lastLoadStatus: PersonalStoreLoadStatus = PersonalStoreLoadStatus.EMPTY_NEW
        private set

    @Volatile
    var mutationVersion: Long = 0L
        private set

    private var cachedBigramsSnapshot: Map<String, List<Pair<String, Int>>>? = null
    private val dirtySaveGen = AtomicLong(0L)
    private val flushedSaveGen = AtomicLong(0L)
    private val asyncFlushScheduled = AtomicBoolean(false)

    private var lastCommitTrace: CommitTrace? = null
    private var pendingCorrection: PendingCorrectionContext? = null
    private var lastBigramHeadWord: String? = null
    private var lastBigramHeadAtMs: Long = 0L
    private var writesSinceLastFlush: Int = 0

    val hasPendingAsyncDiskWrite: Boolean
        get() = dirtySaveGen.get() > flushedSaveGen.get()

    private fun scheduleAsyncDiskFlush() {
        if (primaryFile == null) return
        dirtySaveGen.incrementAndGet()
        pumpAsyncDiskFlushIfNeeded()
    }

    private fun pumpAsyncDiskFlushIfNeeded() {
        if (primaryFile == null) return
        if (!asyncFlushScheduled.compareAndSet(false, true)) return
        runCatching {
            sharedDiskIoExecutor.execute {
                try {
                    while (true) {
                        val targetGen = dirtySaveGen.get()
                        if (targetGen <= flushedSaveGen.get()) break
                        saveToDiskAtomically()
                        flushedSaveGen.set(targetGen)
                    }
                } finally {
                    asyncFlushScheduled.set(false)
                    if (dirtySaveGen.get() > flushedSaveGen.get()) {
                        pumpAsyncDiskFlushIfNeeded()
                    }
                }
            }
        }.onFailure {
            asyncFlushScheduled.set(false)
        }
    }

    /**
     * Triggers an immediate off-thread flush of any dirty in-memory writes (or awaits up to [awaitTimeoutMs]
     * in tests / lifecycle shutdown). Never blocks the UI thread when `awaitTimeoutMs == 0L`.
     */
    fun flushPendingDiskWrites(awaitTimeoutMs: Long = 0L) {
        if (primaryFile == null) return
        val hasUnflushed = synchronized(lock) { writesSinceLastFlush > 0 } || dirtySaveGen.get() > flushedSaveGen.get()
        if (!hasUnflushed) return
        synchronized(lock) {
            writesSinceLastFlush = 0
        }
        dirtySaveGen.incrementAndGet()
        if (awaitTimeoutMs > 0L) {
            runCatching {
                val future = sharedDiskIoExecutor.submit {
                    val targetGen = dirtySaveGen.get()
                    if (targetGen > flushedSaveGen.get()) {
                        saveToDiskAtomically()
                        flushedSaveGen.set(targetGen)
                    }
                }
                future.get(awaitTimeoutMs, TimeUnit.MILLISECONDS)
            }
        } else {
            pumpAsyncDiskFlushIfNeeded()
        }
    }

    val size: Int
        get() = synchronized(lock) { entries.size }

    fun isSuppressed(word: String): Boolean = synchronized(lock) {
        entries[word]?.suppressed == true
    }

    fun suppressedWordSet(): Set<String> = synchronized(lock) {
        val out = HashSet<String>()
        for ((w, e) in entries) {
            if (e.suppressed) out.add(w)
        }
        out
    }

    fun clearSessionTransientState() {
        synchronized(lock) {
            lastCommitTrace = null
            pendingCorrection = null
            lastBigramHeadWord = null
            lastBigramHeadAtMs = 0L
        }
    }

    /**
     * Computes personalized ranking delta in O(1) time (`< 0.01ms` per candidate).
     */
    fun computePersonalBoostScore(word: String, nowMs: Long): Int = synchronized(lock) {
        val e = entries[word] ?: return 0
        if (e.suppressed) return SUPPRESSED_PENALTY_SCORE

        val dt = (nowMs - e.lastUpdatedMs).coerceAtLeast(0L).toDouble()
        val decayed = e.decayedCount * exp(-DECAY_LAMBDA * dt)
        val inSession = e.lastSessionBurstMs > 0L && (nowMs - e.lastSessionBurstMs) <= SESSION_BURST_TTL_MS
        val sessionBonus = if (inSession) 4800 else 0
        val longTermBonus = (1900.0 * ln(1.0 + decayed)).toInt()
        val penalty = (e.negPenalty * 2200.0).toInt()
        (sessionBonus + longTermBonus - penalty)
    }

    /**
     * Records a committed candidate selection with strong vs. weak positive signal differentiation
     * and automatic post-backspace correction promotion.
     */
    fun recordSelection(
        word: String,
        spacedPinyin: String = "",
        wasExplicitChoice: Boolean,
        nowMs: Long = System.currentTimeMillis(),
    ) {
        if (incognitoReadOnly) return
        if (ImePrivacyAndSceneGuard.isUnlearnableOrSensitiveCandidate(word)) return

        var shouldFlush = false
        synchronized(lock) {
            val cleanSpaced = sanitizeSpacedPinyin(spacedPinyin)
            val normKey = cleanSpaced.replace("'", "")

            // Check if this commit immediately resolves a recent (<12s) backspace correction!
            val corr = pendingCorrection
            val isCorrectionReplacement = corr != null &&
                corr.rejectedWord != word &&
                (nowMs - corr.backspacedAtMs) <= CORRECTION_REPLACEMENT_WINDOW_MS &&
                (corr.pinyinKey.isEmpty() || normKey.isEmpty() ||
                    corr.pinyinKey == normKey ||
                    corr.pinyinKey.startsWith(normKey.take(2)) ||
                    normKey.startsWith(corr.pinyinKey.take(2)))
            if (isCorrectionReplacement) {
                pendingCorrection = null
            }

            val strongSignal = wasExplicitChoice || isCorrectionReplacement
            val delta = when {
                isCorrectionReplacement -> 1.8
                wasExplicitChoice -> 1.2
                else -> 0.25
            }

            val existing = entries[word]
            val prevBurst = existing?.lastSessionBurstMs ?: 0L
            val entry = if (existing != null) {
                val dt = (nowMs - existing.lastUpdatedMs).coerceAtLeast(0L).toDouble()
                val baseDecayed = existing.decayedCount * exp(-DECAY_LAMBDA * dt)
                existing.decayedCount = (baseDecayed + delta).coerceAtMost(80.0)
                existing.lastUpdatedMs = nowMs
                if (strongSignal) {
                    existing.lastSessionBurstMs = nowMs
                    existing.suppressed = false
                    existing.negPenalty = (existing.negPenalty - 0.8).coerceAtLeast(0.0)
                }
                if (existing.spacedPinyin.isEmpty() && cleanSpaced.isNotEmpty() && word.length >= 2) {
                    existing.spacedPinyin = cleanSpaced
                    indexCustomPhraseLocked(word, cleanSpaced)
                }
                existing
            } else {
                evictIfNeededLocked()
                val created = UserPhraseEntry(
                    word = word,
                    spacedPinyin = if (word.length >= 2) cleanSpaced else "",
                    decayedCount = delta,
                    lastUpdatedMs = nowMs,
                    lastSessionBurstMs = if (strongSignal) nowMs else 0L,
                )
                entries[word] = created
                if (created.spacedPinyin.isNotEmpty()) {
                    indexCustomPhraseLocked(word, created.spacedPinyin)
                }
                created
            }

            lastCommitTrace = CommitTrace(
                word = entry.word,
                pinyinKey = normKey,
                addedDelta = delta,
                prevSessionBurstMs = prevBurst,
                committedAtMs = nowMs,
            )

            // Learn user consecutive Bigram transition if committed within 15s in the same flow
            val prevHead = lastBigramHeadWord
            if (prevHead != null && prevHead != word && (nowMs - lastBigramHeadAtMs) <= 15_000L) {
                val nextMap = userBigramCounts.getOrPut(prevHead) { HashMap(4) }
                if (nextMap.size < 16 || nextMap.containsKey(word)) {
                    nextMap[word] = ((nextMap[word] ?: 0) + 1).coerceAtMost(50)
                    cachedBigramsSnapshot = null
                }
            }
            lastBigramHeadWord = word
            lastBigramHeadAtMs = nowMs
            mutationVersion++

            writesSinceLastFlush++
            if (strongSignal || writesSinceLastFlush >= 6) {
                writesSinceLastFlush = 0
                shouldFlush = true
            }
        }

        if (shouldFlush) {
            scheduleAsyncDiskFlush()
        }
    }

    /**
     * Records multi-word sentence composition learning (inspired by `librime` `ConcatenatePhrases`
     * and `fcitx/libime` `PinyinContext::learn`):
     * - Learns internal consecutive word-to-word Bigram transitions (`w_0 -> w_1`, `w_1 -> w_2`, ...)
     *   so future continuous multi-pinyin sentences & contextual associations reinforce user phrasing.
     * - If the composed multi-word phrase is `2..4` CJK characters (`wordPieces.size >= 2`), indexes it
     *   into the personal store so 4-letter Jianpin (`wabj -> 我爱北京`) and T9 recall it in O(1).
     */
    fun recordCommittedSentenceComponents(
        wordPieces: List<String>,
        wordSpacedPinyins: List<String>,
        wasExplicitChoice: Boolean,
        nowMs: Long = System.currentTimeMillis(),
    ) {
        if (incognitoReadOnly || wordPieces.size < 2) return
        val fullWord = wordPieces.joinToString("")
        if (ImePrivacyAndSceneGuard.containsSensitivePattern(fullWord)) return

        var shouldFlush = false
        synchronized(lock) {
            var prevValid: String? = lastBigramHeadWord?.takeIf { (nowMs - lastBigramHeadAtMs) <= 15_000L }
            var bigramMutated = false
            for (piece in wordPieces) {
                if (ImePrivacyAndSceneGuard.isUnlearnableOrSensitiveCandidate(piece)) {
                    prevValid = null
                    continue
                }
                if (prevValid != null && prevValid != piece) {
                    val nextMap = userBigramCounts.getOrPut(prevValid) { HashMap(4) }
                    if (nextMap.size < 16 || nextMap.containsKey(piece)) {
                        nextMap[piece] = ((nextMap[piece] ?: 0) + 1).coerceAtMost(50)
                        bigramMutated = true
                    }
                }
                prevValid = piece
            }
            if (prevValid != null) {
                lastBigramHeadWord = prevValid
                lastBigramHeadAtMs = nowMs
            }
            if (bigramMutated) {
                cachedBigramsSnapshot = null
            }

            // Index compact 2..4 char composed compound phrase (e.g. "我爱" + "北京" -> "我爱北京" `wo'ai'bei'jing`)
            if (fullWord.length in 2..4 &&
                !ImePrivacyAndSceneGuard.isUnlearnableOrSensitiveCandidate(fullWord) &&
                wordSpacedPinyins.size == wordPieces.size &&
                wordSpacedPinyins.all { it.isNotEmpty() }
            ) {
                val joinedSpaced = sanitizeSpacedPinyin(wordSpacedPinyins.joinToString("'"))
                val sylCount = if (joinedSpaced.isEmpty()) 0 else (joinedSpaced.count { it == '\'' } + 1)
                if (sylCount == fullWord.length) {
                    val delta = if (wasExplicitChoice) 1.2 else 0.45
                    val existing = entries[fullWord]
                    val prevBurst = existing?.lastSessionBurstMs ?: 0L
                    if (existing != null) {
                        val dt = (nowMs - existing.lastUpdatedMs).coerceAtLeast(0L).toDouble()
                        val baseDecayed = existing.decayedCount * exp(-DECAY_LAMBDA * dt)
                        existing.decayedCount = (baseDecayed + delta).coerceAtMost(80.0)
                        existing.lastUpdatedMs = nowMs
                        if (wasExplicitChoice) {
                            existing.lastSessionBurstMs = nowMs
                            existing.suppressed = false
                        }
                        if (existing.spacedPinyin.isEmpty()) {
                            existing.spacedPinyin = joinedSpaced
                            indexCustomPhraseLocked(fullWord, joinedSpaced)
                        }
                    } else {
                        evictIfNeededLocked()
                        val created = UserPhraseEntry(
                            word = fullWord,
                            spacedPinyin = joinedSpaced,
                            decayedCount = delta,
                            lastUpdatedMs = nowMs,
                            lastSessionBurstMs = if (wasExplicitChoice) nowMs else 0L,
                        )
                        entries[fullWord] = created
                        indexCustomPhraseLocked(fullWord, joinedSpaced)
                    }
                    lastCommitTrace = CommitTrace(
                        word = fullWord,
                        pinyinKey = joinedSpaced.replace("'", ""),
                        addedDelta = delta,
                        prevSessionBurstMs = prevBurst,
                        committedAtMs = nowMs,
                    )
                }
            }

            mutationVersion++
            writesSinceLastFlush++
            if (wasExplicitChoice || writesSinceLastFlush >= 6) {
                writesSinceLastFlush = 0
                shouldFlush = true
            }
        }
        if (shouldFlush) {
            scheduleAsyncDiskFlush()
        }
    }

    /**
     * Synthesizes a new multi-syllable custom user phrase when the user composed a phrase/name
     * step-by-step across 2..4 partial selections in one composing session (e.g. "林" + "星奈" -> "林星奈").
     */
    fun recordSynthesizedCompoundPhrase(
        compoundWord: String,
        compoundSpacedPinyin: String,
        nowMs: Long = System.currentTimeMillis(),
    ) {
        if (incognitoReadOnly) return
        if (compoundWord.length !in 2..6) return
        if (ImePrivacyAndSceneGuard.isUnlearnableOrSensitiveCandidate(compoundWord)) return
        val cleanSpaced = sanitizeSpacedPinyin(compoundSpacedPinyin)
        val syls = cleanSpaced.split("'").filter { it.isNotEmpty() }
        if (syls.size != compoundWord.length) return

        recordSelection(
            word = compoundWord,
            spacedPinyin = cleanSpaced,
            wasExplicitChoice = true,
            nowMs = nowMs,
        )
    }

    /**
     * Negative feedback rollback & self-healing: if the user taps Backspace within 3 seconds
     * after committing a candidate, undo its boost, apply a negative penalty, and arm replacement promotion.
     */
    fun onImmediateBackspaceAfterCommit(nowMs: Long = System.currentTimeMillis()): Boolean {
        if (incognitoReadOnly) return false
        var rolledBack = false
        synchronized(lock) {
            val trace = lastCommitTrace ?: return false
            lastCommitTrace = null
            if (nowMs - trace.committedAtMs <= BACKSPACE_ROLLBACK_WINDOW_MS) {
                val entry = entries[trace.word]
                if (entry != null) {
                    entry.decayedCount = (entry.decayedCount - trace.addedDelta).coerceAtLeast(0.0)
                    entry.lastSessionBurstMs = 0L
                    entry.negPenalty = (entry.negPenalty + 1.25).coerceAtMost(10.0)
                    entry.lastUpdatedMs = nowMs
                    rolledBack = true
                }
                pendingCorrection = PendingCorrectionContext(
                    rejectedWord = trace.word,
                    pinyinKey = trace.pinyinKey,
                    backspacedAtMs = nowMs,
                )
                if (lastBigramHeadWord == trace.word) {
                    lastBigramHeadWord = null
                }
                mutationVersion++
            }
        }
        if (rolledBack) {
            scheduleAsyncDiskFlush()
        }
        return rolledBack
    }

    /**
     * Explicit manual de-pollution ("隐藏/删除该词"): deletes custom phrase indexes and suppresses the word.
     */
    fun forgetOrSuppressWord(word: String, nowMs: Long = System.currentTimeMillis()) {
        if (word.isEmpty()) return
        synchronized(lock) {
            val existing = entries[word]
            if (existing != null) {
                if (existing.spacedPinyin.isNotEmpty()) {
                    unindexCustomPhraseLocked(word, existing.spacedPinyin)
                    existing.spacedPinyin = ""
                }
                existing.decayedCount = 0.0
                existing.lastSessionBurstMs = 0L
                existing.negPenalty = 10.0
                existing.suppressed = true
                existing.lastUpdatedMs = nowMs
            } else {
                evictIfNeededLocked()
                entries[word] = UserPhraseEntry(
                    word = word,
                    spacedPinyin = "",
                    decayedCount = 0.0,
                    lastUpdatedMs = nowMs,
                    lastSessionBurstMs = 0L,
                    negPenalty = 10.0,
                    suppressed = true,
                )
            }
            for (nextMap in userBigramCounts.values) {
                nextMap.remove(word)
            }
            userBigramCounts.remove(word)
            cachedBigramsSnapshot = null
            mutationVersion++
        }
        scheduleAsyncDiskFlush()
    }

    fun matchCustomPhrases(
        exactSpaced: String,
        compact: String,
        initials: String,
        nowMs: Long,
    ): List<Pair<String, Int>> = synchronized(lock) {
        val hitWords = LinkedHashSet<String>()
        if (exactSpaced.isNotEmpty()) customByExactSpaced[exactSpaced]?.let { hitWords.addAll(it) }
        if (compact.isNotEmpty()) customByCompact[compact]?.let { hitWords.addAll(it) }
        if (initials.length in 2..6) customByInitials[initials]?.let { hitWords.addAll(it) }
        if (hitWords.isEmpty()) return emptyList()

        val scored = ArrayList<Pair<String, Int>>(hitWords.size)
        for (w in hitWords) {
            val e = entries[w] ?: continue
            if (e.suppressed) continue
            val isExact = e.spacedPinyin == exactSpaced || e.spacedPinyin.replace("'", "") == compact
            val base = if (isExact) 5400 else 3200
            scored.add(w to (base + computePersonalBoostScore(w, nowMs)))
        }
        scored.sortByDescending { it.second }
        scored
    }

    fun matchCustomT9Phrases(
        cleanDigits: String,
        nowMs: Long,
    ): List<Pair<String, Pair<String, Int>>> = synchronized(lock) {
        if (cleanDigits.length < 2) return emptyList()
        val hitWords = customByT9Digits[cleanDigits] ?: return emptyList()
        val out = ArrayList<Pair<String, Pair<String, Int>>>(hitWords.size)
        for (w in hitWords) {
            val e = entries[w] ?: continue
            if (e.suppressed || e.spacedPinyin.isEmpty()) continue
            val isExactLen = e.spacedPinyin.count { it != '\'' } == cleanDigits.length
            val base = if (isExactLen) 5400 else 3000
            out.add(w to (e.spacedPinyin to (base + computePersonalBoostScore(w, nowMs))))
        }
        out.sortByDescending { it.second.second }
        out
    }

    /**
     * Scans user-learned/synthesized multi-char phrases for strict compact-Pinyin prefix completions
     * (e.g. `linx` / `linxi` / `linxing` -> `林星奈`). Bounded by custom store size (`< 0.05ms`).
     */
    fun matchCustomPrefixPhrases(
        queryCompact: String,
        nowMs: Long,
        maxMissingChars: Int = 8,
        limit: Int = 6,
    ): List<Triple<String, String, Int>> = synchronized(lock) {
        val qLen = queryCompact.length
        if (qLen < 3 || customByCompact.isEmpty() || limit <= 0) return emptyList()
        val out = ArrayList<Triple<String, String, Int>>(limit + 2)
        val seen = HashSet<String>(limit * 2)
        for ((compact, words) in customByCompact) {
            val missing = compact.length - qLen
            if (missing !in 1..maxMissingChars || !compact.startsWith(queryCompact)) continue
            for (w in words) {
                val e = entries[w] ?: continue
                if (e.suppressed || w.length < 2 || !seen.add(w)) continue
                val score = 3800 - missing * 340 + computePersonalBoostScore(w, nowMs)
                out.add(Triple(w, e.spacedPinyin, score))
            }
        }
        if (out.size > 1) {
            out.sortByDescending { it.third }
        }
        if (out.size > limit) out.subList(0, limit) else out
    }

    /**
     * Scans user-learned/synthesized multi-char phrases for strict T9 digit prefix completions.
     */
    fun matchCustomT9PrefixPhrases(
        cleanDigits: String,
        nowMs: Long,
        maxMissingDigits: Int = 8,
        limit: Int = 6,
    ): List<Triple<String, String, Int>> = synchronized(lock) {
        val dLen = cleanDigits.length
        if (dLen < 3 || customByT9Digits.isEmpty() || limit <= 0) return emptyList()
        val out = ArrayList<Triple<String, String, Int>>(limit + 2)
        val seen = HashSet<String>(limit * 2)
        for ((digits, words) in customByT9Digits) {
            val missing = digits.length - dLen
            if (missing !in 1..maxMissingDigits || !digits.startsWith(cleanDigits)) continue
            for (w in words) {
                val e = entries[w] ?: continue
                if (e.suppressed || w.length < 2 || e.spacedPinyin.isEmpty() || !seen.add(w)) continue
                val score = 3400 - missing * 280 + computePersonalBoostScore(w, nowMs)
                out.add(Triple(w, e.spacedPinyin, score))
            }
        }
        if (out.size > 1) {
            out.sortByDescending { it.third }
        }
        if (out.size > limit) out.subList(0, limit) else out
    }

    fun snapshotUserBigrams(): Map<String, List<Pair<String, Int>>> = synchronized(lock) {
        if (userBigramCounts.isEmpty()) return emptyMap()
        val cached = cachedBigramsSnapshot
        if (cached != null) return cached
        val out = HashMap<String, List<Pair<String, Int>>>(userBigramCounts.size)
        for ((head, map) in userBigramCounts) {
            out[head] = map.entries.sortedByDescending { it.value }.map { it.key to it.value }
        }
        cachedBigramsSnapshot = out
        out
    }

    /**
     * Dual-file atomic disk flush with `CRC32` integrity header (`tmp -> fsync -> bak -> dat`).
     */
    fun saveToDiskAtomically(): Boolean = synchronized(diskWriteLock) {
        val target = primaryFile ?: return false
        val bak = backupFile ?: File(target.parentFile, target.name + ".bak")
        val genSnapshot = dirtySaveGen.get()
        val payload: String
        val entryCount: Int
        synchronized(lock) {
            val sb = StringBuilder(entries.size * 36)
            for (e in entries.values) {
                sb.append("E\t")
                    .append(e.word).append('\t')
                    .append(e.spacedPinyin).append('\t')
                appendFixed4(sb, e.decayedCount)
                sb.append('\t')
                    .append(e.lastUpdatedMs).append('\t')
                appendFixed4(sb, e.negPenalty)
                sb.append('\t')
                    .append(if (e.suppressed) '1' else '0')
                    .append('\n')
            }
            for ((head, map) in userBigramCounts) {
                for ((nextW, cnt) in map) {
                    sb.append("B\t").append(head).append('\t').append(nextW).append('\t').append(cnt).append('\n')
                }
            }
            payload = sb.toString()
            entryCount = entries.size
        }

        val ok = runCatching {
            target.parentFile?.let { if (!it.exists()) it.mkdirs() }
            val payloadBytes = payload.toByteArray(StandardCharsets.UTF_8)
            val crc = CRC32().apply { update(payloadBytes) }.value
            val header = "$FILE_MAGIC|${java.lang.Long.toHexString(crc)}|$entryCount\n"
            val headerBytes = header.toByteArray(StandardCharsets.UTF_8)

            val tmpFile = File(target.parentFile, target.name + ".tmp")
            FileOutputStream(tmpFile).use { fos ->
                fos.write(headerBytes)
                fos.write(payloadBytes)
                fos.flush()
                runCatching { fos.fd.sync() }
            }

            if (target.isFile && verifyFileCrcOnly(target)) {
                runCatching { target.copyTo(bak, overwrite = true) }
            }

            if (!tmpFile.renameTo(target)) {
                tmpFile.copyTo(target, overwrite = true)
                tmpFile.delete()
            }
            true
        }.getOrDefault(false)
        if (ok) {
            flushedSaveGen.accumulateAndGet(genSnapshot, ::maxOf)
        }
        ok
    }

    /**
     * Loads personal store from disk, verifying `CRC32` checksum and automatically falling back to `.bak`
     * or isolating corrupt files in `< 5ms` so storage corruption can NEVER crash or block the IME.
     */
    fun loadFromDiskWithSelfHealing(): PersonalStoreLoadStatus = synchronized(diskWriteLock) {
        val target = primaryFile
        val bak = backupFile
        if (target == null || (!target.exists() && (bak == null || !bak.exists()))) {
            lastLoadStatus = PersonalStoreLoadStatus.EMPTY_NEW
            return lastLoadStatus
        }

        if (target.isFile && tryLoadVerifiedFile(target)) {
            lastLoadStatus = PersonalStoreLoadStatus.PRIMARY_OK
            return lastLoadStatus
        }

        if (bak != null && bak.isFile && tryLoadVerifiedFile(bak)) {
            runCatching { bak.copyTo(target, overwrite = true) }
            lastLoadStatus = PersonalStoreLoadStatus.RECOVERED_FROM_BACKUP
            return lastLoadStatus
        }

        runCatching { if (target.exists()) target.delete() }
        runCatching { if (bak != null && bak.exists()) bak.delete() }
        synchronized(lock) {
            clearAllLocked()
        }
        lastLoadStatus = PersonalStoreLoadStatus.CORRUPT_ISOLATED_RESET
        return lastLoadStatus
    }

    /**
     * Releases non-essential session caches & trims low-weight entries under OS memory pressure (`onTrimMemory`).
     */
    fun trimMemoryOnPressure(aggressive: Boolean) {
        synchronized(lock) {
            lastCommitTrace = null
            pendingCorrection = null
            if (aggressive && entries.size > 1024) {
                val keepTarget = 1024
                val iter = entries.entries.iterator()
                while (entries.size > keepTarget && iter.hasNext()) {
                    val victim = iter.next().value
                    if (victim.spacedPinyin.isNotEmpty()) {
                        unindexCustomPhraseLocked(victim.word, victim.spacedPinyin)
                    }
                    iter.remove()
                }
            }
        }
    }

    private fun verifyFileCrcOnly(file: File): Boolean = runCatching {
        val bytes = file.readBytes()
        val nl = bytes.indexOf('\n'.code.toByte())
        if (nl <= 0) return false
        val header = String(bytes, 0, nl, StandardCharsets.UTF_8)
        val parts = header.split('|')
        if (parts.size < 2 || parts[0] != FILE_MAGIC) return false
        val expectedCrc = parts[1].toLong(16)
        val actualCrc = CRC32().apply { update(bytes, nl + 1, bytes.size - (nl + 1)) }.value
        expectedCrc == actualCrc
    }.getOrDefault(false)

    private fun tryLoadVerifiedFile(file: File): Boolean = runCatching {
        val bytes = file.readBytes()
        val nl = bytes.indexOf('\n'.code.toByte())
        if (nl <= 0) return false
        val header = String(bytes, 0, nl, StandardCharsets.UTF_8)
        val parts = header.split('|')
        if (parts.size < 2 || parts[0] != FILE_MAGIC) return false
        val expectedCrc = parts[1].toLong(16)
        val payloadLen = bytes.size - (nl + 1)
        val actualCrc = CRC32().apply { update(bytes, nl + 1, payloadLen) }.value
        if (expectedCrc != actualCrc) return false

        val payload = String(bytes, nl + 1, payloadLen, StandardCharsets.UTF_8)
        val parsedEntries = ArrayList<UserPhraseEntry>()
        val parsedBigrams = HashMap<String, MutableMap<String, Int>>()

        for (line in payload.lineSequence()) {
            if (line.isEmpty()) continue
            if (line.startsWith("E\t")) {
                val cols = line.split('\t')
                if (cols.size >= 7) {
                    val word = cols[1]
                    if (ImePrivacyAndSceneGuard.isUnlearnableOrSensitiveCandidate(word)) continue
                    val sp = sanitizeSpacedPinyin(cols[2])
                    val cnt = cols[3].toDoubleOrNull() ?: 0.0
                    val ts = cols[4].toLongOrNull() ?: 0L
                    val neg = cols[5].toDoubleOrNull() ?: 0.0
                    val sup = cols[6] == "1"
                    parsedEntries.add(
                        UserPhraseEntry(
                            word = word,
                            spacedPinyin = sp,
                            decayedCount = cnt,
                            lastUpdatedMs = ts,
                            lastSessionBurstMs = 0L,
                            negPenalty = neg,
                            suppressed = sup,
                        )
                    )
                }
            } else if (line.startsWith("B\t")) {
                val cols = line.split('\t')
                if (cols.size >= 4) {
                    val h = cols[1]
                    val n = cols[2]
                    val c = cols[3].toIntOrNull() ?: 1
                    if (!ImePrivacyAndSceneGuard.isUnlearnableOrSensitiveCandidate(h) &&
                        !ImePrivacyAndSceneGuard.isUnlearnableOrSensitiveCandidate(n)
                    ) {
                        parsedBigrams.getOrPut(h) { HashMap(4) }[n] = c
                    }
                }
            }
        }

        synchronized(lock) {
            clearAllLocked()
            for (e in parsedEntries.takeLast(MAX_USER_ENTRIES)) {
                entries[e.word] = e
                if (e.spacedPinyin.isNotEmpty() && !e.suppressed) {
                    indexCustomPhraseLocked(e.word, e.spacedPinyin)
                }
            }
            userBigramCounts.putAll(parsedBigrams)
            cachedBigramsSnapshot = null
            mutationVersion++
        }
        true
    }.getOrDefault(false)

    private fun clearAllLocked() {
        entries.clear()
        customByExactSpaced.clear()
        customByCompact.clear()
        customByInitials.clear()
        customByT9Digits.clear()
        userBigramCounts.clear()
        cachedBigramsSnapshot = null
        lastCommitTrace = null
        pendingCorrection = null
        mutationVersion++
    }

    private fun evictIfNeededLocked() {
        while (entries.size >= MAX_USER_ENTRIES) {
            val eldest = entries.entries.iterator().next()
            val v = eldest.value
            if (v.spacedPinyin.isNotEmpty()) {
                unindexCustomPhraseLocked(v.word, v.spacedPinyin)
            }
            entries.remove(eldest.key)
        }
    }

    private fun indexCustomPhraseLocked(word: String, spacedPinyin: String) {
        if (spacedPinyin.isEmpty()) return
        customByExactSpaced.getOrPut(spacedPinyin) { LinkedHashSet(2) }.add(word)
        val syls = spacedPinyin.split("'").filter { it.isNotEmpty() }
        val compact = syls.joinToString("")
        val inits = syls.mapNotNull { it.firstOrNull() }.joinToString("")
        if (compact.isNotEmpty()) {
            customByCompact.getOrPut(compact) { LinkedHashSet(2) }.add(word)
            val t9Full = SenaPinyinImeEngine.pinyinToT9Digits(compact)
            if (t9Full.length >= 2) {
                customByT9Digits.getOrPut(t9Full) { LinkedHashSet(2) }.add(word)
            }
        }
        if (inits.length in 2..6) {
            customByInitials.getOrPut(inits) { LinkedHashSet(2) }.add(word)
            val t9Inits = SenaPinyinImeEngine.pinyinToT9Digits(inits)
            if (t9Inits.length in 2..6) {
                customByT9Digits.getOrPut(t9Inits) { LinkedHashSet(2) }.add(word)
            }
        }
    }

    private fun unindexCustomPhraseLocked(word: String, spacedPinyin: String) {
        customByExactSpaced[spacedPinyin]?.remove(word)
        val syls = spacedPinyin.split("'").filter { it.isNotEmpty() }
        val compact = syls.joinToString("")
        val inits = syls.mapNotNull { it.firstOrNull() }.joinToString("")
        customByCompact[compact]?.remove(word)
        customByInitials[inits]?.remove(word)
        customByT9Digits[SenaPinyinImeEngine.pinyinToT9Digits(compact)]?.remove(word)
        customByT9Digits[SenaPinyinImeEngine.pinyinToT9Digits(inits)]?.remove(word)
    }

    private fun sanitizeSpacedPinyin(raw: String): String =
        raw.trim().lowercase(Locale.ROOT)
            .split("'")
            .map { seg -> seg.filter { it in 'a'..'z' } }
            .filter { it.isNotEmpty() }
            .joinToString("'")
}
