package com.sena.promptpet

import com.sena.promptpet.core.ImeKeyboardLayout
import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.RelayExhaustionKind
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.core.SenaSkinTheme
import com.sena.promptpet.core.SyncedConfig
import com.sena.promptpet.ime.LexiconSource
import com.sena.promptpet.ime.SenaPinyinImeEngine
import com.sena.promptpet.ime.SenaWallClingController
import com.sena.promptpet.ime.WallClingState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SenaImeAndRelayTest {

    @Test
    fun fullPinyinJianpinT9AndXiaoheShuangpinDecodeAccurateChineseCandidates() {
        val engine = SenaPinyinImeEngine()
        assertTrue(
            "Expected full offline lexicon loaded (>= 100k phrases), got ${SenaPinyinImeEngine.loadedPhraseCount}",
            SenaPinyinImeEngine.loadedPhraseCount >= 100_000
        )

        // 1. Continuous multi-syllable Full Pinyin sentence assembly
        for (ch in "bangwoxiegedenglugongneng") {
            engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        }
        val fullSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("bang'wo'xie'ge'deng'lu'gong'neng", fullSnap.displayComposing)
        assertEquals("帮我写个登录功能", fullSnap.candidates.first().text)
        engine.clear()

        // 2. Jianpin first-letter abbreviation ("tsc" -> "提示词")
        for (ch in "tsc") {
            engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        }
        val jianSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertTrue(jianSnap.candidates.any { it.text == "提示词" })
        engine.clear()

        // 3. Xiaohe Shuangpin ("ul" -> sh+uang -> "双", "pb" -> p+in -> "拼")
        for (ch in "ulpb") {
            engine.appendKey(ch, ImeKeyboardLayout.SHUANGPIN_XIAOHE)
        }
        val shuangSnap = engine.decodeCurrent(ImeKeyboardLayout.SHUANGPIN_XIAOHE)
        assertEquals("shuang'pin", shuangSnap.displayComposing)
        assertTrue(shuangSnap.candidates.first().text.startsWith("双"))
        engine.clear()

        // 4. 9-Key T9 Pinyin ("9464624" -> xing'nai -> "星奈")
        for (ch in "9464624") {
            engine.appendKey(ch, ImeKeyboardLayout.T9_PINYIN)
        }
        val t9Snap = engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN)
        assertTrue(t9Snap.t9SidebarSyllables.isNotEmpty())
        assertTrue(t9Snap.candidates.any { it.text == "星奈" })
    }

    @Test
    fun pelicanAcceptanceCaseResolvesT9LatticeFullPinyinJianpinAndBigramAssociation() {
        val engine = SenaPinyinImeEngine()

        // 1. 9-Key T9 "8448" -> must resolve ambiguity 48=(gu|hu) via lattice to "ti'hu" -> #1 "鹈鹕"
        for (ch in "8448") {
            engine.appendKey(ch, ImeKeyboardLayout.T9_PINYIN)
        }
        val t9Pelican = engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN)
        assertEquals("ti'hu", t9Pelican.displayComposing)
        assertEquals("鹈鹕", t9Pelican.candidates.first().text)
        assertTrue(t9Pelican.t9SidebarSyllables.contains("ti"))
        assertTrue(t9Pelican.t9SidebarSyllables.contains("hu"))
        engine.clear()

        // 2. 26-Key Full Pinyin "tihu" -> #1 "鹈鹕"
        for (ch in "tihu") {
            engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        }
        val fullPelican = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("ti'hu", fullPelican.displayComposing)
        assertEquals("鹈鹕", fullPelican.candidates.first().text)
        engine.clear()

        // 3. Jianpin "th" -> includes "鹈鹕"
        for (ch in "th") {
            engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        }
        val jianPelican = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertTrue(jianPelican.candidates.any { it.text == "鹈鹕" })
        engine.clear()

        // 4. Single characters "鹈" in "ti", "鹕" in "hu", and Bigram association "鹈" -> "鹕"
        for (ch in "ti") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertTrue(engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.any { it.text == "鹈" })
        engine.clear()

        for (ch in "hu") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertTrue(engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.any { it.text == "鹕" })
        engine.clear()

        val nextAssoc = engine.predictNextWords("鹈")
        assertTrue(nextAssoc.isNotEmpty())
        assertEquals("鹕", nextAssoc.first())
    }

    @Test
    fun allFiveSkinKeyboardPalettesMeetWcagContrastThresholds() {
        for (skin in SenaNativePrefs.SKINS_CATALOG) {
            val pal = SenaSkinTheme.forSkin(skin.id)
            val primaryContrast = SenaSkinTheme.contrastRatio(pal.textPrimaryHex, pal.keyPrimaryHex)
            val funcContrast = SenaSkinTheme.contrastRatio(pal.textPrimaryHex, pal.keyFuncHex)
            val accentBtnContrast = SenaSkinTheme.contrastRatio("#FFFFFF", pal.accentHex)
            val accentCandContrast = SenaSkinTheme.contrastRatio(pal.accentHex, pal.chassisHex)
            assertTrue("${skin.id} primary key contrast=$primaryContrast < 7.0", primaryContrast >= 7.0)
            assertTrue("${skin.id} func key contrast=$funcContrast < 7.0", funcContrast >= 7.0)
            assertTrue("${skin.id} accent white text contrast=$accentBtnContrast < 4.5", accentBtnContrast >= 4.5)
            assertTrue("${skin.id} accent candidate contrast=$accentCandContrast < 3.5", accentCandContrast >= 3.5)
        }
    }

    @Test
    fun wallClingStateMachineRestrictsToClingClipsAndEnforcesTenSecondSuggestWithAutoMute() {
        val ctrl = SenaWallClingController()
        var now = 1_000L

        assertEquals(WallClingState.CLING_ENTER, ctrl.onWindowShown("com.tencent.mm", now))
        now += 350L
        assertEquals(WallClingState.CLING_LISTENING, ctrl.onEnterClipFinished(now))

        now += 100L
        assertEquals(WallClingState.CLING_TYPING, ctrl.onKeystroke(now))
        assertEquals(
            WallClingState.CLING_LISTENING,
            ctrl.onIdleTick(now + 2_100L, "短草稿", false, false, true, false)
        )
        assertEquals(
            WallClingState.CLING_RESTING,
            ctrl.onIdleTick(now + 6_200L, "短草稿", false, false, true, false)
        )
        val dormant = ctrl.onIdleTick(now + 20_500L, "短草稿", false, false, true, false)
        assertEquals(WallClingState.CLING_DORMANT_STILL, dormant)
        assertEquals(0, dormant.fps)

        for (round in 1..3) {
            now += 30_000L
            ctrl.onKeystroke(now)
            val draft = "帮我设计第${round}版高并发微服务订单幂等防重架构方案"
            assertEquals(
                WallClingState.CLING_TYPING,
                ctrl.onIdleTick(now + 11_000L, draft, isComposingPinyin = true, false, true, false)
            )
            now += 11_000L
            assertEquals(
                WallClingState.CLING_SUGGEST_READY,
                ctrl.onIdleTick(now + 10_500L, draft, isComposingPinyin = false, false, true, false)
            )
            now += 10_600L
            assertEquals(WallClingState.CLING_TYPING, ctrl.onKeystroke(now))
        }

        assertTrue(ctrl.isAppCurrentlyMuted("com.tencent.mm", now + 60_000L))
    }

    @Test
    fun relayGatewayHeadersDeviceIdAndExhaustionErrorsAlignWithGatewayCore() {
        val devId = SenaNativePrefs.generateInstallClientId()
        assertTrue(devId.matches(Regex("^[a-zA-Z0-9_-]{16,128}$")))

        val prodRelay = SenaNativePrefs.DEFAULT_OFFICIAL_RELAY_URL
        assertEquals("https://relay.douqu.online/v1", prodRelay)
        assertEquals(
            "$prodRelay/chat/completions",
            PromptCompilerEngine.normalizeChatEndpoint(prodRelay, isOfficialRelay = true)
        )
        assertEquals(
            "$prodRelay/chat/completions",
            PromptCompilerEngine.normalizeChatEndpoint("$prodRelay/", isOfficialRelay = true)
        )

        val quota = PromptCompilerEngine.parseRelayQuotaHeaders(
            mapOf(
                "X-Sena-Quota-Limit" to "100",
                "X-Sena-Quota-Used" to "14",
                "X-Sena-Quota-Remaining" to "86",
                "X-Sena-Quota-Daily-Limit" to "25",
                "X-Sena-Quota-Daily-Remaining" to "21",
                "X-Sena-Quota-Reset-At" to "2027-01-01T00:00:00+08:00",
                "X-Sena-Relay-Provider" to "deepseek",
            )
        )
        assertNotNull(quota)
        assertEquals(86, quota!!.monthlyRemaining)
        assertEquals(21, quota.dailyRemaining)
        assertEquals("deepseek", quota.providerUsed)

        assertEquals(
            RelayExhaustionKind.MONTHLY_EXHAUSTED,
            PromptCompilerEngine.classifyRelayExhaustion("""{"error":{"code":"relay_quota_exhausted"}}""")
        )
        assertEquals(
            RelayExhaustionKind.DAILY_LIMIT,
            PromptCompilerEngine.classifyRelayExhaustion("""{"error":{"code":"relay_daily_limit_reached"}}""")
        )
        assertEquals(
            RelayExhaustionKind.BUDGET_CIRCUIT_OPEN,
            PromptCompilerEngine.classifyRelayExhaustion("""{"error":{"code":"relay_budget_circuit_open"}}""")
        )

        assertEquals(5, SenaNativePrefs.SKINS_CATALOG.size)
        val cfg = SyncedConfig(
            skin = "jinli",
            providerMode = "official_relay",
            officialRelayUrl = prodRelay,
            imeLayout = ImeKeyboardLayout.T9_PINYIN.wireValue,
            keyboardHeightTier = "tall",
            candidateFontLarge = true,
            oneHandMode = "right",
            doubleSpacePeriodEnabled = true,
        )
        val decoded = SenaNativePrefs.decodeConfigJson(SenaNativePrefs.encodeConfigJson(cfg))
        assertEquals("jinli", decoded.skin)
        assertEquals("official_relay", decoded.providerMode)
        assertEquals(prodRelay, decoded.officialRelayUrl)
        assertEquals("t9_pinyin", decoded.imeLayout)
        assertEquals("tall", decoded.keyboardHeightTier)
        assertTrue(decoded.candidateFontLarge)
        assertEquals("right", decoded.oneHandMode)
        assertTrue(decoded.doubleSpacePeriodEnabled)
    }

    @Test
    fun singleKeyT9And26KeyStrictlyEmitSingleCharsWithoutPhrases() {
        val engine = SenaPinyinImeEngine()
        assertEquals(LexiconSource.FULL_ASSET_GZ, SenaPinyinImeEngine.loadedSource())

        // 1. Nine-key T9 single-tap '2'..'9' must emit ONLY 1-char candidates (zero "帮我写个")
        for (digit in '2'..'9') {
            engine.clear()
            engine.appendKey(digit, ImeKeyboardLayout.T9_PINYIN)
            val snap = engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN)
            assertTrue("T9 key $digit produced empty candidates", snap.candidates.isNotEmpty())
            assertTrue(
                "T9 key $digit emitted multi-char candidate: ${snap.candidates.map { it.text }}",
                snap.candidates.all { it.text.length == 1 }
            )
            assertFalse(snap.candidates.any { it.text == "帮我写个" })
        }

        // 2. 26-Key single-tap consonants/vowels must emit ONLY 1-char high-frequency candidates
        for (ch in listOf('d', 'b', 's', 'w', 'a')) {
            engine.clear()
            engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val snap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
            assertTrue("26-key '$ch' produced empty candidates", snap.candidates.isNotEmpty())
            assertTrue(
                "26-key '$ch' emitted multi-char candidate: ${snap.candidates.map { it.text }}",
                snap.candidates.all { it.text.length == 1 }
            )
        }
        engine.clear()
        engine.appendKey('d', ImeKeyboardLayout.QWERTY_PINYIN)
        val dTop = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text
        assertTrue("Expected 'd' top candidate to be 的/大, got $dTop", dTop == "的" || dTop == "大")
    }

    @Test
    fun fullPinyinDagAndMixedAsciiCircuitBreakerPreventDajiaRegression() {
        val engine = SenaPinyinImeEngine()

        // 1. "da" -> curated #1 "大"
        for (ch in "da") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("大", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)
        engine.clear()

        // 2. "daj" (syl + initial) -> #1 "大家"
        for (ch in "daj") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val dajSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("大家", dajSnap.candidates.first().text)
        engine.clear()

        // 3. "dajia" -> global DP segments "da'jia" -> #1 "大家", zero "等ajia"
        for (ch in "dajia") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val dajiaSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("da'jia", dajiaSnap.displayComposing)
        assertEquals("大家", dajiaSnap.candidates.first().text)
        assertFalse(dajiaSnap.candidates.any { it.text.contains("等a") || (it.text.contains("ajia") && it.text != "dajia") })
        engine.clear()

        // 4. "fangan" -> global DP prefers dictionary "fang'an" ("方案")
        for (ch in "fangan") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val fangSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("fang'an", fangSnap.displayComposing)
        assertEquals("方案", fangSnap.candidates.first().text)
        engine.clear()

        // 5. Mixed invalid suffix "dajiaxyz" -> partial "大家" (consumedInputLen=5, isFullMatch=false), NEVER "等ajia" or "大家xyz"
        for (ch in "dajiaxyz") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val mixedSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertFalse(mixedSnap.candidates.any { it.text.contains("等") || it.text == "大家xyz" })
        val partialHit = mixedSnap.candidates.firstOrNull { it.text == "大家" }
        assertNotNull("Expected partial prefix candidate '大家' for 'dajiaxyz'", partialHit)
        assertEquals(5, partialHit!!.consumedInputLen)
        assertFalse(partialHit.isFullMatch)
        engine.clear()

        // 6. Xiaohe Shuangpin "dajx" -> "da'jia" -> #1 "大家"
        for (ch in "dajx") engine.appendKey(ch, ImeKeyboardLayout.SHUANGPIN_XIAOHE)
        val xiaoheSnap = engine.decodeCurrent(ImeKeyboardLayout.SHUANGPIN_XIAOHE)
        assertEquals("da'jia", xiaoheSnap.displayComposing)
        assertEquals("大家", xiaoheSnap.candidates.first().text)
    }

    @Test
    fun frecencyGuardImmediateBackspaceRollbackAndBufferCapHold() {
        val engine = SenaPinyinImeEngine()

        // Non-CJK input must never pollute Frecency boost map
        engine.recordUserSelection("abc", nowMs = 1_000L)
        engine.onImmediateBackspaceAfterCommit(nowMs = 1_500L)

        // Immediate backspace within 2.5s rolls back user boost
        for (ch in "da") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val beforeFirst = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text
        assertEquals("大", beforeFirst)
        engine.recordUserSelection("打", nowMs = 10_000L)
        engine.recordUserSelection("打", nowMs = 10_200L)
        assertEquals("打", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)
        engine.onImmediateBackspaceAfterCommit(nowMs = 11_000L)
        engine.onImmediateBackspaceAfterCommit(nowMs = 11_100L)
        engine.clear()

        // Buffer cap at 32 chars prevents OOM / hang
        for (i in 1..40) {
            engine.appendKey('a', ImeKeyboardLayout.QWERTY_PINYIN)
        }
        assertEquals(32, engine.currentRawBuffer().length)
    }
}
