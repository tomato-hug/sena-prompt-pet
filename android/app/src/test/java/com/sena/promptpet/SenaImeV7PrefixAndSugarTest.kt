package com.sena.promptpet

import com.sena.promptpet.core.ImeKeyboardLayout
import com.sena.promptpet.ime.LexiconSource
import com.sena.promptpet.ime.SenaPersonalLexiconStore
import com.sena.promptpet.ime.SenaPinyinImeEngine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * v7 Regression & Capability Suite:
 * - Arbitrary-length flat prefix prediction (`FlatPinyinPrefixIndex` & `FlatT9PrefixIndex`)
 * - 3~4 syllable phrase prefix completion (`北京大学`, `提示词`, `不好意思`, `我爱北京大学`)
 * - Continuous & >32-char sliding-window sentence composition (`北京欢迎你`, `今天天气真好`, `我们去吃饭吧`, 37+ chars)
 * - Localized 1-edit QWERTY spatial typo repair on long sentences (`beijinghuanyimgni -> 北京欢迎你`)
 * - Graceful furthest-reachable prefix backtrack on trailing garbage (`beijinghuanyingnixyz -> 北京欢迎你`, `isFullMatch=false`)
 * - Anti-hijack guard on high-frequency exact 2-char words (`不大`, `不信`, `笔记`)
 * - User custom synthesized phrase prefix recall (`linx` / `linxi` / `linxing -> 林星奈`)
 */
class SenaImeV7PrefixAndSugarTest {

    @Test
    fun arbitraryLengthPinyinAndT9PrefixesPredictHighFrequencyPhrasesWithoutExactWordHijack() {
        val store = SenaPersonalLexiconStore()
        val engine = SenaPinyinImeEngine(personalStore = store)

        // Diagnostics & lexicon provenance check
        assertEquals(LexiconSource.FULL_ASSET_GZ, SenaPinyinImeEngine.loadedSource())
        val health = SenaPinyinImeEngine.lexiconHealthSummary()
        assertTrue("Unexpected lexiconHealthSummary: $health", health.contains("source=FULL_ASSET_GZ"))
        assertTrue("Expected >100k prefixKeys in summary: $health", health.contains("phrases=146343"))

        // A. Arbitrary-length 2-syllable prefixes (eliminating old 3..5 build vs 3..6 query gap & +5200/+400 cliff)
        val slot1PrefixBenchmarks = listOf(
            "beij" to "北京",
            "beiji" to "北京",
            "beijin" to "北京",
            "zhongg" to "中国",
            "zhonggu" to "中国",
            "shangh" to "上海",
            "shangha" to "上海",
            "huany" to "欢迎",
            "huanyin" to "欢迎",
            "daj" to "大家",
        )
        for ((prefix, expectedTop1) in slot1PrefixBenchmarks) {
            engine.clear()
            for (ch in prefix) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val topCands = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.take(5).map { it.text }
            assertEquals(
                "Expected '$expectedTop1' at Slot-1 for prefix '$prefix', got $topCands",
                expectedTop1,
                topCands.firstOrNull(),
            )
        }

        // 9-Key T9 6-digit prefix ("234546" = beijin) recalls "北京" in Top-3
        engine.clear()
        for (ch in "234546") engine.appendKey(ch, ImeKeyboardLayout.T9_PINYIN)
        val t9BeijinTop3 = engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN).candidates.take(3).map { it.text }
        assertTrue("Expected '北京' in T9 '234546' Top-3, got $t9BeijinTop3", t9BeijinTop3.contains("北京"))

        // B. 3~4 syllable phrase prefix completion (both standalone and in-sentence trailing)
        val multiSylPrefixBenchmarks = listOf(
            "beijingd" to "北京大学",
            "tishic" to "提示词",
            "buhaoy" to "不好意思",
            "woaibeijingd" to "我爱北京大学",
        )
        for ((prefix, expectedPhrase) in multiSylPrefixBenchmarks) {
            engine.clear()
            for (ch in prefix) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val top3 = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.take(3).map { it.text }
            assertTrue(
                "Expected '$expectedPhrase' in Top-3 for '$prefix', got $top3",
                top3.contains(expectedPhrase),
            )
        }

        // F. High-frequency exact 2-char phrases MUST NOT be hijacked by longer prefix completions
        val exactAntiHijackCases = listOf(
            "buda" to "不大",
            "buxin" to "不信",
            "biji" to "笔记",
        )
        for ((exactPy, expectedExactWord) in exactAntiHijackCases) {
            engine.clear()
            for (ch in exactPy) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val top1 = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.firstOrNull()?.text
            assertEquals("Exact '$exactPy' must keep '$expectedExactWord' at Slot-1", expectedExactWord, top1)
        }
    }

    @Test
    fun longSentencesSlidingWindowSpatialTypoRepairAndTrailingGarbageBacktrackHold() {
        val store = SenaPersonalLexiconStore()
        val engine = SenaPinyinImeEngine(personalStore = store)
        engine.configureTypingAssists(spatialCorrection = true, fuzzyPinyin = false)

        // C. Long-sentence auto-composition & streaming trailing prefix stability
        val sentenceCases = listOf(
            "beijinghuanyingni" to "北京欢迎你",
            "beijinghuanyin" to "北京欢迎",
            "jintiantianqizhenhao" to "今天天气真好",
            "womenquchifanba" to "我们去吃饭吧",
        )
        for ((rawPy, expectedTop1) in sentenceCases) {
            engine.clear()
            for (ch in rawPy) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val snap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
            assertEquals(
                "Expected '$rawPy' -> Slot-1 '$expectedTop1', got ${snap.candidates.take(4).map { it.text }}",
                expectedTop1,
                snap.candidates.firstOrNull()?.text,
            )
        }

        // C2. Ultra-long (>32 letters) sliding-window sentence composition (37 letters, previously cut off at >48)
        val ultraLongPy = "beijinghuanyingnijintiantianqizhenhao"
        engine.clear()
        for (ch in ultraLongPy) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val ultraSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        val ultraTop1 = ultraSnap.candidates.firstOrNull()
        assertNotNull("Sliding window must compose >32-char continuous Pinyin", ultraTop1)
        assertEquals("北京欢迎你今天天气真好", ultraTop1!!.text)
        assertTrue(ultraTop1.isFullMatch)

        // Also verify >48-char continuous Pinyin (52 letters, previously returned emptyList() in v6)
        val fiftyTwoCharPy = "beijinghuanyingnijintiantianqizhenhaowomenquchifanba"
        engine.clear()
        for (ch in fiftyTwoCharPy) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val fiftyTwoSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        val fiftyTwoTop1 = fiftyTwoSnap.candidates.firstOrNull()
        assertNotNull("52-char Pinyin must never empty-out candidate bar", fiftyTwoTop1)
        assertTrue(
            "Expected 52-char sliding-window composition to start with '北京欢迎你', got '${fiftyTwoTop1!!.text}'",
            fiftyTwoTop1.text.startsWith("北京欢迎你") && fiftyTwoTop1.text.length >= 12,
        )

        // D. Localized 1-Edit QWERTY spatial typo repair on long sentence ("beijinghuanyimgni": 'm' neighbor of 'n')
        engine.clear()
        for (ch in "beijinghuanyimgni") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val typoTop3 = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.take(3).map { it.text }
        assertTrue(
            "Expected 1-edit spatial repair to recover '北京欢迎你' in Top-3 for 'beijinghuanyimgni', got $typoTop3",
            typoTop3.contains("北京欢迎你"),
        )

        // E. Unrecoverable trailing garbage -> graceful furthest-reachable prefix backtrack (`isFullMatch == false`)
        engine.clear()
        for (ch in "beijinghuanyingnixyz") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val garbageSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertTrue("Candidate bar must never be empty on trailing garbage", garbageSnap.candidates.isNotEmpty())
        val partialRecovered = garbageSnap.candidates.firstOrNull { it.text.startsWith("北京欢迎你") }
        assertNotNull(
            "Expected furthest-reachable prefix '北京欢迎你' on 'beijinghuanyingnixyz', got ${garbageSnap.candidates.take(5)}",
            partialRecovered,
        )
        assertFalse("Partial backtrack candidate must report isFullMatch=false", partialRecovered!!.isFullMatch)
        assertEquals(17, partialRecovered.consumedInputLen)
    }

    @Test
    fun userSynthesizedCustomPhraseSupportsArbitraryCompactAndT9Prefixes() {
        val store = SenaPersonalLexiconStore()
        val engine = SenaPinyinImeEngine(personalStore = store)

        // Synthesize "林星奈" (`lin'xing'nai`) via step-by-step partial candidate selection
        for (ch in "linxingnai") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val firstSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        val linIdx = firstSnap.candidates.indexOfFirst { it.text == "林" }
        assertTrue(linIdx >= 0)
        val (_, midSnap) = engine.chooseCandidate(linIdx, ImeKeyboardLayout.QWERTY_PINYIN, nowMs = 10_000L)
        val xingNaiIdx = midSnap.candidates.indexOfFirst { it.text == "星奈" }
        assertTrue(xingNaiIdx >= 0)
        val (committed, _) = engine.chooseCandidate(xingNaiIdx, ImeKeyboardLayout.QWERTY_PINYIN, nowMs = 10_500L)
        assertEquals("林星奈", committed)

        // G. Arbitrary compact Pinyin prefixes ("linx", "linxi", "linxing") recall "林星奈" in Top-3
        for (userPref in listOf("linx", "linxi", "linxing")) {
            engine.clear()
            for (ch in userPref) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val top3 = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.take(3).map { it.text }
            assertTrue("Expected synthesized '林星奈' in Top-3 for '$userPref', got $top3", top3.contains("林星奈"))
        }

        // T9 digit prefix ("54694" = linxi) also recalls "林星奈" in Top-5
        engine.clear()
        for (ch in "54694") engine.appendKey(ch, ImeKeyboardLayout.T9_PINYIN)
        val t9Top5 = engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN).candidates.take(5).map { it.text }
        assertTrue("Expected synthesized '林星奈' in T9 prefix '54694' Top-5, got $t9Top5", t9Top5.contains("林星奈"))
    }
}
