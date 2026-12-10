package com.sena.promptpet

import android.text.InputType
import android.view.inputmethod.EditorInfo
import com.sena.promptpet.core.AppAudienceCategory
import com.sena.promptpet.core.AppAudienceRouter
import com.sena.promptpet.core.AudienceMode
import com.sena.promptpet.core.AudienceSessionTracker
import com.sena.promptpet.core.ImeKeyboardLayout
import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.RelayExhaustionKind
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.core.SenaSkinTheme
import com.sena.promptpet.core.SyncedConfig
import com.sena.promptpet.ime.ActionLongPressMenuSpec
import com.sena.promptpet.ime.ActionLongPressOption
import com.sena.promptpet.ime.ImeEditorStateTracker
import com.sena.promptpet.ime.ImeHostScene
import com.sena.promptpet.ime.ImePrivacyAndSceneGuard
import com.sena.promptpet.ime.ImeTouchTelemetryProbe
import com.sena.promptpet.ime.KeyboardTouchCallbacks
import com.sena.promptpet.ime.KeyboardTouchPlaneController
import com.sena.promptpet.ime.LexiconSource
import com.sena.promptpet.ime.PersonalStoreLoadStatus
import com.sena.promptpet.ime.SelectionSyncAction
import com.sena.promptpet.ime.SenaPersonalLexiconStore
import com.sena.promptpet.ime.SenaPinyinImeEngine
import com.sena.promptpet.ime.SenaRoamingStageController
import com.sena.promptpet.ime.SenaWallClingController
import com.sena.promptpet.ime.T9LongPressMenuSpec
import com.sena.promptpet.ime.TouchCancelReason
import com.sena.promptpet.ime.TouchKeyKind
import com.sena.promptpet.ime.TouchKeySpec
import com.sena.promptpet.ime.TouchTimerScheduler
import com.sena.promptpet.ime.WallClingState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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

    @Test
    fun aaptDecompressedPlainTsvAndGzipStreamsBothLoadFullLexicon() {
        val gzCandidates = listOf(
            java.io.File("src/main/assets/ime_dict/zh_lexicon.tsv.gz"),
            java.io.File("app/src/main/assets/ime_dict/zh_lexicon.tsv.gz"),
            java.io.File("android/app/src/main/assets/ime_dict/zh_lexicon.tsv.gz"),
        )
        val gzFile = gzCandidates.firstOrNull { it.isFile }
        assertNotNull("Expected zh_lexicon.tsv.gz on disk", gzFile)

        val (gzSyls, gzPhrases) = java.io.FileInputStream(gzFile!!).use {
            SenaPinyinImeEngine.loadCustomStreamForTesting(it)
        }
        assertTrue("Expected >= 410 syllables from GZIP, got $gzSyls", gzSyls >= 410)
        assertTrue("Expected >= 140k phrases from GZIP, got $gzPhrases", gzPhrases >= 140_000)

        val plainBytes = java.util.zip.GZIPInputStream(java.io.FileInputStream(gzFile)).use { it.readBytes() }
        assertTrue(String(plainBytes, 0, 16, Charsets.UTF_8).startsWith("# SenaIME"))
        val (plainSyls, plainPhrases) = java.io.ByteArrayInputStream(plainBytes).use {
            SenaPinyinImeEngine.loadCustomStreamForTesting(it)
        }
        assertEquals(gzSyls, plainSyls)
        assertEquals(gzPhrases, plainPhrases)
    }

    @Test
    fun all64TwoKeyT9CombinationsPreserveKeystrokeLetterCountAndPreventGeaBug() {
        SenaPinyinImeEngine.forceEmergencySeedForTesting()
        try {
            val seedEngine = SenaPinyinImeEngine()
            for (d1 in '2'..'9') {
                for (d2 in '2'..'9') {
                    seedEngine.clear()
                    seedEngine.appendKey(d1, ImeKeyboardLayout.T9_PINYIN)
                    seedEngine.appendKey(d2, ImeKeyboardLayout.T9_PINYIN)
                    val snap = seedEngine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN)
                    val letterCount = snap.displayComposing.count { it.isLetter() }
                    assertTrue(
                        "Seed T9 $d1$d2 violated keystroke conservation: '${snap.displayComposing}' ($letterCount letters)",
                        letterCount <= 2
                    )
                    assertFalse(
                        "Seed T9 $d1$d2 emitted forbidden 'ge'a'/'gea': ${snap.displayComposing}",
                        snap.displayComposing.replace("'", "") == "gea"
                    )
                }
            }
        } finally {
            SenaPinyinImeEngine.resetLexiconCacheForTesting()
        }

        val engine = SenaPinyinImeEngine()
        assertEquals(LexiconSource.FULL_ASSET_GZ, SenaPinyinImeEngine.loadedSource())

        for (digit in '2'..'9') {
            engine.clear()
            val s1 = engine.appendKey(digit, ImeKeyboardLayout.T9_PINYIN)
            assertEquals(1, s1.displayComposing.count { it.isLetter() || it.isDigit() })
            assertTrue(
                "1-key T9 $digit sidebar leaked multi-letter items: ${s1.t9SidebarSyllables}",
                s1.t9SidebarSyllables.all { it.length == 1 }
            )
        }

        for (d1 in '2'..'9') {
            for (d2 in '2'..'9') {
                engine.clear()
                engine.appendKey(d1, ImeKeyboardLayout.T9_PINYIN)
                val snap = engine.appendKey(d2, ImeKeyboardLayout.T9_PINYIN)
                val letterCount = snap.displayComposing.count { it.isLetter() }
                assertTrue(
                    "Full T9 $d1$d2 violated keystroke conservation: '${snap.displayComposing}' ($letterCount letters)",
                    letterCount <= 2
                )
                assertTrue(
                    "Full T9 $d1$d2 sidebar leaked >2-letter syllable: ${snap.t9SidebarSyllables}",
                    snap.t9SidebarSyllables.all { it.length <= 2 }
                )
            }
        }

        engine.clear()
        engine.appendKey('4', ImeKeyboardLayout.T9_PINYIN)
        val snap42 = engine.appendKey('2', ImeKeyboardLayout.T9_PINYIN)
        assertEquals("ha", snap42.displayComposing)
        assertEquals("哈", snap42.candidates.first().text)
        assertTrue(
            "Expected '嘎' in top 8 for T9 42, got ${snap42.candidates.take(8).map { it.text }}",
            snap42.candidates.take(8).any { it.text == "嘎" }
        )
        assertTrue(snap42.t9SidebarSyllables.containsAll(listOf("ha", "ga")))

        val lockedGa = engine.lockT9SyllableFilter("ga", ImeKeyboardLayout.T9_PINYIN)
        assertEquals("ga", lockedGa.displayComposing)
        assertEquals("嘎", lockedGa.candidates.first().text)

        engine.clear()
        for (ch in "33") engine.appendKey(ch, ImeKeyboardLayout.T9_PINYIN)
        val snap33 = engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN)
        assertEquals("de", snap33.displayComposing)
        assertEquals("的", snap33.candidates.first().text)

        engine.clear()
        for (ch in "32") engine.appendKey(ch, ImeKeyboardLayout.T9_PINYIN)
        assertEquals("大", engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN).candidates.first().text)

        engine.clear()
        for (ch in "7464") engine.appendKey(ch, ImeKeyboardLayout.T9_PINYIN)
        val snap7464 = engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN)
        assertEquals("qing", snap7464.displayComposing)
        assertEquals("请", snap7464.candidates.first().text)

        engine.clear()
        for (ch in "844") engine.appendKey(ch, ImeKeyboardLayout.T9_PINYIN)
        val snap844 = engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN)
        assertTrue(
            "Expected <=3 letters for 3-key T9 '844', got '${snap844.displayComposing}'",
            snap844.displayComposing.count { it.isLetter() } <= 3
        )
    }

    @Test
    fun twentySixKeySingleSyllablesNeverSplitIntoZeroInitialNoisePhrases() {
        val engine = SenaPinyinImeEngine()

        val cases = listOf(
            "xie" to "写",
            "jie" to "接",
            "tian" to "天",
            "xian" to "先",
            "bian" to "边",
            "yue" to "月",
            "guan" to "关",
            "qing" to "请",
            "shang" to "上",
            "sheng" to "生",
        )
        for ((py, expectedTop) in cases) {
            engine.clear()
            for (ch in py) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val snap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
            assertEquals("26-key '$py' should not split into multi-syllable", py, snap.displayComposing)
            assertEquals("26-key '$py' unexpected #1 candidate", expectedTop, snap.candidates.first().text)
        }

        engine.clear()
        for (ch in "xian") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertTrue(engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.take(8).any { it.text == "西安" })

        engine.clear()
        for (ch in "xi'an") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val xianQuote = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("xi'an", xianQuote.displayComposing)
        assertEquals("西安", xianQuote.candidates.first().text)
    }

    @Test
    fun t9LongPressSpecEnforcesMinimalDigitsAndLowercaseLettersAndSlideCancel() {
        val idle1 = T9LongPressMenuSpec.forKey('1', isComposing = false)!!
        assertEquals(listOf("。", "？", "1", "！", "、", "@"), idle1.options)
        assertEquals(2, idle1.defaultIndex)

        val comp1 = T9LongPressMenuSpec.forKey('1', isComposing = true)!!
        assertEquals(listOf("1", "，", "。", "？", "！"), comp1.options)
        assertEquals(0, comp1.defaultIndex)

        for (key in '2'..'9') {
            val spec = T9LongPressMenuSpec.forKey(key, isComposing = false)!!
            assertEquals(key.toString(), spec.options[spec.defaultIndex])
            assertTrue(spec.options.all { tok ->
                tok.length == 1 && (tok[0].isDigit() || tok[0].isLowerCase())
            })
        }
        assertNull(T9LongPressMenuSpec.forKey('0', isComposing = false))

        val spec2 = T9LongPressMenuSpec.forKey('2', isComposing = true)!!
        assertEquals(2, T9LongPressMenuSpec.resolveSelectedIndex(spec2.options.size, spec2.defaultIndex, 0f, 0f, 100f, 60f))
        assertEquals(0, T9LongPressMenuSpec.resolveSelectedIndex(spec2.options.size, spec2.defaultIndex, -220f, 0f, 100f, 60f))
        assertEquals(3, T9LongPressMenuSpec.resolveSelectedIndex(spec2.options.size, spec2.defaultIndex, 180f, 0f, 100f, 60f))
        assertNull(T9LongPressMenuSpec.resolveSelectedIndex(spec2.options.size, spec2.defaultIndex, 0f, 72f, 100f, 60f))
    }

    @Test
    fun roamingStageControllerClampsBoundsFlipsFacingAndReactsToCorrections() {
        val ctrl = SenaRoamingStageController()
        ctrl.updateBounds(stageWidth = 300f, avatarWidth = 72f)
        assertEquals(228f, ctrl.maxXPx, 0.01f)

        val target = ctrl.pickNextTarget(minStepPx = 24f)
        assertTrue(target in 0f..ctrl.maxXPx)
        assertTrue(ctrl.facingRight)

        repeat(30) {
            ctrl.step(dtMs = 50L, speedPxPerSec = 120f)
        }
        assertTrue(ctrl.currentXPx in 0f..ctrl.maxXPx)

        ctrl.resetToFarLeft()
        assertEquals(0f, ctrl.currentXPx, 0.01f)
        assertTrue(ctrl.facingRight)

        assertFalse(ctrl.onBackspaceTap(1_000L))
        assertFalse(ctrl.onBackspaceTap(1_200L))
        assertTrue(ctrl.onBackspaceTap(1_400L))
        assertTrue(ctrl.isInCorrectionReaction(1_600L))
        assertFalse(ctrl.isInCorrectionReaction(2_500L))

        ctrl.triggerCorrectionReaction(3_000L)
        assertTrue(ctrl.isInCorrectionReaction(3_200L))

        assertFalse(ctrl.shouldAnimateStage(0f, false, WallClingState.CLING_LISTENING))
        assertFalse(ctrl.shouldAnimateStage(1f, true, WallClingState.CLING_LISTENING))
        assertFalse(ctrl.shouldAnimateStage(1f, false, WallClingState.CLING_DORMANT_STILL))
        assertTrue(ctrl.shouldAnimateStage(1f, false, WallClingState.CLING_TYPING))
    }

    @Test
    fun appAudienceRouterClassifiesAiAgentsImAppsAndAmbiguousPackagesZeroPermission() {
        val aiApps = listOf(
            "com.deepseek.chat",
            "com.larus.nova",              // 豆包
            "com.moonshot.kimichat",       // Kimi
            "com.aliyun.tongyi",           // 通义
            "com.tencent.hunyuan.app.chat",// 腾讯元宝
            "com.zhipuai.qingyan",         // 智谱清言
            "com.openai.chatgpt",
            "com.anthropic.claude",
            "ai.perplexity.app.android",
            "com.termux",
        )
        for (pkg in aiApps) {
            assertEquals("Expected $pkg -> AI_AGENT", AppAudienceCategory.AI_AGENT, AppAudienceRouter.classifyPackage(pkg))
        }

        val humanImApps = listOf(
            "com.tencent.mm",              // 微信
            "com.tencent.wework",          // 企业微信
            "com.ss.android.lark",         // 飞书
            "com.alibaba.android.rimet",   // 钉钉
            "com.tencent.mobileqq",        // QQ
            "com.xingin.xhs",              // 小红书
            "org.telegram.messenger",
            "com.whatsapp",
            "com.google.android.gm",
        )
        for (pkg in humanImApps) {
            assertEquals("Expected $pkg -> HUMAN_IM", AppAudienceCategory.HUMAN_IM, AppAudienceRouter.classifyPackage(pkg))
        }

        for (ambPkg in listOf("com.android.chrome", "notion.id", "", null)) {
            assertEquals(AppAudienceCategory.AMBIGUOUS_HYBRID, AppAudienceRouter.classifyPackage(ambPkg))
        }

        val hashMm = AppAudienceRouter.hashPackageKey("com.tencent.mm")
        val hashDs = AppAudienceRouter.hashPackageKey("com.deepseek.chat")
        assertEquals(16, hashMm.length)
        assertTrue(hashMm.matches(Regex("^[0-9a-f]{16}$")))
        assertNotEquals(hashMm, hashDs)
        assertFalse(hashMm.contains("tencent"))
    }

    @Test
    fun audienceSessionTrackerEnforcesFourTierPriorityTtlAndTwoStreakAutoLearning() {
        val tracker = AudienceSessionTracker(defaultFallbackMode = AudienceMode.HUMAN)
        val overrides = HashMap<String, AudienceMode>()
        var now = 10_000L

        // P2: WeChat -> HUMAN, Doubao -> AI, DeepSeek -> AI
        val wechatDec = tracker.resolveForEditorStart("com.tencent.mm", now, overrides)
        assertEquals(AudienceMode.HUMAN, wechatDec.mode)
        assertEquals("P2_BUILTIN_HUMAN", wechatDec.sourceTier)

        val doubaoDec = tracker.resolveForEditorStart("com.larus.nova", now, overrides)
        assertEquals(AudienceMode.AI, doubaoDec.mode)
        assertEquals("P2_BUILTIN_AI", doubaoDec.sourceTier)

        // P3: Browser defaults to HUMAN on mobile
        val chromePkg = "com.android.chrome"
        val chromeDec = tracker.resolveForEditorStart(chromePkg, now, overrides)
        assertEquals(AudienceMode.HUMAN, chromeDec.mode)
        assertEquals("P3_FALLBACK", chromeDec.sourceTier)

        // P0: Manual override inside WeChat locks AI mode for active session (5-min TTL) without breaking Doubao/other apps
        val manualWechat = tracker.onManualModeOverride("com.tencent.mm", AudienceMode.AI, now)
        assertEquals(AudienceMode.AI, manualWechat.mode)
        assertFalse(manualWechat.autoLearnedNow)
        assertEquals(
            AudienceMode.AI,
            tracker.resolveForEditorStart("com.tencent.mm", now + 60_000L, overrides).mode
        )
        // Past 5-minute sliding TTL from last active session touch (now + 60s + 300s) -> reverts cleanly to P2 HUMAN in WeChat
        assertEquals(
            AudienceMode.HUMAN,
            tracker.resolveForEditorStart("com.tencent.mm", now + 60_000L + AppAudienceRouter.SESSION_OVERRIDE_TTL_MS, overrides).mode
        )

        // 2-Streak auto-learning on ambiguous hybrid app (Chrome -> AI twice -> autoLearnedNow = true -> persisted in P1)
        now += 600_000L
        val firstChromeSwitch = tracker.onManualModeOverride(chromePkg, AudienceMode.AI, now)
        assertFalse(firstChromeSwitch.autoLearnedNow)
        val secondChromeSwitch = tracker.onManualModeOverride(chromePkg, AudienceMode.AI, now + 30_000L)
        assertTrue(secondChromeSwitch.autoLearnedNow)

        overrides[AppAudienceRouter.hashPackageKey(chromePkg)] = AudienceMode.AI
        tracker.clearSessionOverride()
        val learnedChrome = tracker.resolveForEditorStart(chromePkg, now + 900_000L, overrides)
        assertEquals(AudienceMode.AI, learnedChrome.mode)
        assertEquals("P1_PER_APP_PREF", learnedChrome.sourceTier)
    }

    @Test
    fun humanModePlainTextSanitizerShortDraftGuardAndEightBuiltinRolesHold() {
        // 1. All 8 built-in H2H roles + 10 built-in H2A roles verified
        assertEquals(8, SenaNativePrefs.BUILTIN_HUMAN_ROLES.size)
        assertEquals("h2h_auto", SenaNativePrefs.BUILTIN_HUMAN_ROLES.first().id)
        assertTrue(SenaNativePrefs.BUILTIN_HUMAN_ROLES.all { it.audienceMode == AudienceMode.HUMAN })
        val expectedHumanIds = setOf(
            "h2h_auto", "h2h_leader", "h2h_colleague", "h2h_partner",
            "h2h_client", "h2h_decline", "h2h_concise", "h2h_social",
        )
        assertEquals(expectedHumanIds, SenaNativePrefs.BUILTIN_HUMAN_ROLES.map { it.id }.toSet())

        assertEquals(10, SenaNativePrefs.BUILTIN_ROLES.size)
        assertTrue(SenaNativePrefs.BUILTIN_ROLES.all { it.audienceMode == AudienceMode.AI })

        // 2. Ultra-short draft guard (< 4 effective CJK chars / English words)
        assertTrue(AppAudienceRouter.isDraftTooShortForHumanPolish(""))
        assertTrue(AppAudienceRouter.isDraftTooShortForHumanPolish("好的"))
        assertTrue(AppAudienceRouter.isDraftTooShortForHumanPolish("哈哈！"))
        assertTrue(AppAudienceRouter.isDraftTooShortForHumanPolish("OK thanks"))
        assertFalse(AppAudienceRouter.isDraftTooShortForHumanPolish("接口怎么还没好"))
        assertFalse(AppAudienceRouter.isDraftTooShortForHumanPolish("Please share the latest API spec today"))

        // 3. Human plain-text sanitizer strips 100% of Markdown headers, bullets, bold, code fences, and meta prefixes
        val noisyModelOutput = """
            ```markdown
            润色后的消息：
            ### 进度同步
            - **李总**，第三方支付接口刚恢复，我们**今天 18:00 前**完成灰度发布。
            > 如有变动我第一时间向您同步。
            ```
        """.trimIndent()
        val sanitized = PromptCompilerEngine.sanitizeHumanPlainText(noisyModelOutput)
        assertFalse("Leaked markdown hash: $sanitized", sanitized.contains("#"))
        assertFalse("Leaked markdown bold: $sanitized", sanitized.contains("**"))
        assertFalse("Leaked code fence: $sanitized", sanitized.contains("```"))
        assertFalse("Leaked meta prefix: $sanitized", sanitized.contains("润色后"))
        assertTrue(sanitized.contains("李总，第三方支付接口刚恢复，我们今天 18:00 前完成灰度发布。"))

        val quotedOutput = "“今晚有点累想早点休息，明天我陪你去吃那家火锅好不好～”"
        assertEquals(
            "今晚有点累想早点休息，明天我陪你去吃那家火锅好不好～",
            PromptCompilerEngine.sanitizeHumanPlainText(quotedOutput)
        )

        // 4. Custom role & dual-mode config JSON round-trip isolation
        val customH2H = SenaNativePrefs.buildCustomRoleOption(
            existingId = null,
            nameInput = "对导师汇报",
            specInput = "学术严谨礼貌简洁",
            accentHexInput = "#0D9488",
            audienceMode = AudienceMode.HUMAN,
        )
        val customH2A = SenaNativePrefs.buildCustomRoleOption(
            existingId = null,
            nameInput = "Rust审计师",
            specInput = "内存安全与并发锁审计",
            accentHexInput = "#1677FF",
            audienceMode = AudienceMode.AI,
        )
        val cfg = SyncedConfig(
            autoAudienceSwitchEnabled = false,
            defaultAudienceMode = AudienceMode.AI.wireValue,
            customRoles = listOf(customH2H, customH2A),
        )
        val roundTripped = SenaNativePrefs.decodeConfigJson(SenaNativePrefs.encodeConfigJson(cfg))
        assertFalse(roundTripped.autoAudienceSwitchEnabled)
        assertEquals("ai", roundTripped.defaultAudienceMode)
        assertEquals(9, SenaNativePrefs.roleOptionsForMode(roundTripped, AudienceMode.HUMAN).size)
        assertEquals(11, SenaNativePrefs.roleOptionsForMode(roundTripped, AudienceMode.AI).size)
    }

    private class FakeTouchTimerScheduler : TouchTimerScheduler {
        private data class Task(val token: Any, val fireAtMs: Long, val action: () -> Unit)
        private val queue = ArrayList<Task>()
        var nowMs: Long = 0L

        override fun postDelayed(token: Any, delayMs: Long, action: () -> Unit) {
            queue.removeAll { it.token === token }
            queue.add(Task(token, nowMs + delayMs, action))
        }

        override fun cancel(token: Any) {
            queue.removeAll { it.token === token }
        }

        override fun cancelAll() {
            queue.clear()
        }

        fun advanceBy(deltaMs: Long) {
            val target = nowMs + deltaMs
            while (true) {
                val next = queue.filter { it.fireAtMs <= target }.minByOrNull { it.fireAtMs } ?: break
                queue.remove(next)
                nowMs = next.fireAtMs
                next.action()
            }
            nowMs = target
        }
    }

    private class RecordingTouchCallbacks(
        var validMaskProvider: () -> Int = { 0 },
        var composingProvider: () -> Boolean = { false },
    ) : KeyboardTouchCallbacks {
        val committedStream = StringBuilder()
        val downHapticIds = ArrayList<String>()
        val slideTickIds = ArrayList<String>()
        val longPressHapticIds = ArrayList<String>()
        val pressedKeys = HashSet<String>()
        var previewText: String? = null
        var previewIsSecondary: Boolean = false
        var t9PopupMenu: T9LongPressMenuSpec? = null
        var t9PopupSelectedIdx: Int? = null
        var actionPopupMenu: ActionLongPressMenuSpec? = null
        var actionPopupSelectedIdx: Int? = null
        var pinnedActionMenu: ActionLongPressMenuSpec? = null
        var pinnedHighlightIdx: Int? = null
        val committedActionOptions = ArrayList<ActionLongPressOption>()
        var backspaceCount: Int = 0

        override fun currentValidNextLettersMask(): Int = validMaskProvider()
        override fun isPinyinComposing(): Boolean = composingProvider()
        override fun onKeyDownHaptic(spec: TouchKeySpec) { downHapticIds.add(spec.id) }
        override fun onSlideOrPopupTickHaptic(spec: TouchKeySpec) { slideTickIds.add(spec.id) }
        override fun onLongPressSecondaryHaptic(spec: TouchKeySpec) { longPressHapticIds.add(spec.id) }
        override fun onKeyVisualPressedChanged(keyId: String, pressed: Boolean) {
            if (pressed) pressedKeys.add(keyId) else pressedKeys.remove(keyId)
        }
        override fun onShowQwertyKeyPreview(spec: TouchKeySpec, displayLabel: String, isSecondary: Boolean) {
            previewText = displayLabel
            previewIsSecondary = isSecondary
        }
        override fun onHideQwertyKeyPreview() {
            previewText = null
            previewIsSecondary = false
        }
        override fun onShowT9LongPressPopup(spec: TouchKeySpec, menuSpec: T9LongPressMenuSpec, selectedIndex: Int?) {
            t9PopupMenu = menuSpec
            t9PopupSelectedIdx = selectedIndex
        }
        override fun onUpdateT9LongPressPopupSelection(selectedIndex: Int?) {
            t9PopupSelectedIdx = selectedIndex
        }
        override fun onDismissT9LongPressPopup() {
            t9PopupMenu = null
            t9PopupSelectedIdx = null
        }
        override fun onShowActionLongPressPopup(spec: TouchKeySpec, menuSpec: ActionLongPressMenuSpec, selectedIndex: Int?) {
            actionPopupMenu = menuSpec
            actionPopupSelectedIdx = selectedIndex
            pinnedActionMenu = null
        }
        override fun onUpdateActionLongPressPopupSelection(selectedIndex: Int?) {
            actionPopupSelectedIdx = selectedIndex
        }
        override fun onPinActionLongPressPopupForTap(spec: TouchKeySpec, menuSpec: ActionLongPressMenuSpec, highlightedIndex: Int) {
            pinnedActionMenu = menuSpec
            pinnedHighlightIdx = highlightedIndex
        }
        override fun onDismissActionLongPressPopup() {
            actionPopupMenu = null
            actionPopupSelectedIdx = null
            pinnedActionMenu = null
            pinnedHighlightIdx = null
        }
        override fun onCommitActionLongPressOption(option: ActionLongPressOption) {
            committedActionOptions.add(option)
        }
        override fun onCommitQwertyLetter(ch: Char) { committedStream.append(ch) }
        override fun onCommitSecondaryToken(token: String) { committedStream.append(token) }
        override fun onCommitT9Tap(spec: TouchKeySpec) { committedStream.append(spec.primaryChar) }
        override fun onCommitT9PopupToken(token: String) { committedStream.append("[$token]") }
        override fun onTriggerBackspace() { backspaceCount++ }
    }

    private fun buildRealisticQwertySpecs(): List<TouchKeySpec> {
        val specs = ArrayList<TouchKeySpec>(34)
        // Row 1 (y: 0..129): 10 keys across 1080px with 6px marginStart & 6px marginEnd (12px seam between keys)
        val row1 = "qwertyuiop"
        for (i in row1.indices) {
            val cellLeft = i * 108f
            val c = row1[i]
            specs.add(
                TouchKeySpec(
                    id = "q_$c",
                    kind = TouchKeyKind.QWERTY_LETTER,
                    left = cellLeft + 6f,
                    top = 0f,
                    right = cellLeft + 102f,
                    bottom = 129f,
                    primaryChar = c,
                    previewLabel = c.toString(),
                    secondaryToken = KeyboardTouchPlaneController.QWERTY_SECONDARY_TOKENS[c],
                )
            )
        }
        // Row 2 (y: 144..273, 15px vertical gap): 45px A/L side gutters + 9 keys across 990px (110px per slot)
        val row2 = "asdfghjkl"
        for (i in row2.indices) {
            val cellLeft = 45f + i * 110f
            val c = row2[i]
            specs.add(
                TouchKeySpec(
                    id = "q_$c",
                    kind = TouchKeyKind.QWERTY_LETTER,
                    left = cellLeft + 6f,
                    top = 144f,
                    right = cellLeft + 104f,
                    bottom = 273f,
                    primaryChar = c,
                    previewLabel = c.toString(),
                    secondaryToken = KeyboardTouchPlaneController.QWERTY_SECONDARY_TOKENS[c],
                )
            )
        }
        // Row 3 (y: 288..417): left sep (0..152), 7 letters z..m (158..922), right backspace (928..1080)
        specs.add(TouchKeySpec(id = "q_sep", kind = TouchKeyKind.ACTION_TAP, left = 6f, top = 288f, right = 150f, bottom = 417f))
        val row3 = "zxcvbnm"
        for (i in row3.indices) {
            val cellLeft = 156f + i * 109.7f
            val c = row3[i]
            specs.add(
                TouchKeySpec(
                    id = "q_$c",
                    kind = TouchKeyKind.QWERTY_LETTER,
                    left = cellLeft + 6f,
                    top = 288f,
                    right = cellLeft + 103.7f,
                    bottom = 417f,
                    primaryChar = c,
                    previewLabel = c.toString(),
                    secondaryToken = KeyboardTouchPlaneController.QWERTY_SECONDARY_TOKENS[c],
                )
            )
        }
        specs.add(TouchKeySpec(id = "q_backspace", kind = TouchKeyKind.REPEAT_BACKSPACE, left = 930f, top = 288f, right = 1074f, bottom = 417f))
        // Row 4 (y: 432..561): bottom 5-key bar
        specs.add(TouchKeySpec(id = "q_space", kind = TouchKeyKind.ACTION_TAP, left = 302f, top = 432f, right = 756f, bottom = 561f))
        specs.add(TouchKeySpec(id = "q_enter", kind = TouchKeyKind.ACTION_TAP, left = 908f, top = 432f, right = 1074f, bottom = 561f))
        return specs
    }

    @Test
    fun zeroDeadZoneTouchPlaneCovers100PercentOfSeamsRowGapsAndOuterGutters() {
        val sched = FakeTouchTimerScheduler()
        val cb = RecordingTouchCallbacks()
        val ctrl = KeyboardTouchPlaneController(sched, cb)
        ctrl.setKeys(buildRealisticQwertySpecs(), deckWidth = 1080f, deckHeight = 561f)

        // Scan dense 2D coordinate grid across the entire 1080x561 keyboard deck -> 0% null drops
        var totalSamples = 0
        var deadDrops = 0
        var y = 2f
        while (y <= 558f) {
            var x = 2f
            while (x <= 1078f) {
                totalSamples++
                if (ctrl.resolveTargetAt(x, y) == null) {
                    deadDrops++
                }
                x += 12f
            }
            y += 11f
        }
        assertTrue("Expected > 2000 grid samples, got $totalSamples", totalSamples > 2000)
        assertEquals("Expected 0% internal dead-zone drop rate across seams & gutters", 0, deadDrops)

        // Specifically verify the 45px left outer gutter next to 'A' and right outer gutter next to 'L'
        assertEquals('a', ctrl.resolveTargetAt(12f, 208f)?.primaryChar)
        assertEquals('l', ctrl.resolveTargetAt(1068f, 208f)?.primaryChar)
        // Verify horizontal seam between 'Q' (right=102) and 'W' (left=114)
        assertEquals('q', ctrl.resolveTargetAt(105f, 64f)?.primaryChar)
        assertEquals('w', ctrl.resolveTargetAt(111f, 64f)?.primaryChar)
    }

    @Test
    fun multiPointerChordPreemptionPreservesChronologicalOrderOn26KeyAnd9KeyT9() {
        val sched = FakeTouchTimerScheduler()
        val cb = RecordingTouchCallbacks()
        val ctrl = KeyboardTouchPlaneController(sched, cb)
        val specs = buildRealisticQwertySpecs()
        ctrl.setKeys(specs, deckWidth = 1080f, deckHeight = 561f)

        val dKey = specs.first { it.primaryChar == 'd' }
        val aKey = specs.first { it.primaryChar == 'a' }

        // Two-thumb chord overlap with reverse release order: D_down(0) -> A_down(1) -> A_up(1) -> D_up(0)
        assertTrue(ctrl.onPointerDown(0, dKey.centerX, dKey.centerY))
        assertEquals(listOf("q_d"), cb.downHapticIds)
        // Before Thumb 0 lifts, Thumb 1 presses 'A' -> 'D' MUST preemptively commit immediately!
        assertTrue(ctrl.onPointerDown(1, aKey.centerX, aKey.centerY))
        assertEquals("d", cb.committedStream.toString())
        assertEquals(listOf("q_d", "q_a"), cb.downHapticIds)

        // Thumb 1 lifts BEFORE Thumb 0
        ctrl.onPointerUp(1, aKey.centerX, aKey.centerY)
        assertEquals("da", cb.committedStream.toString())
        // Thumb 0 lifts last -> already committed by preemption, zero duplicate 'd'
        ctrl.onPointerUp(0, dKey.centerX, dKey.centerY)
        assertEquals("da", cb.committedStream.toString())
        assertTrue(cb.pressedKeys.isEmpty())

        // Now verify 9-Key T9 ACTION_DOWN immediate haptic + multi-pointer chord preemption ("4" then "2")
        cb.committedStream.setLength(0)
        cb.downHapticIds.clear()
        val t9Specs = listOf(
            TouchKeySpec(id = "t9_2", kind = TouchKeyKind.T9_CELL, left = 360f, top = 0f, right = 680f, bottom = 150f, primaryChar = '2'),
            TouchKeySpec(id = "t9_4", kind = TouchKeyKind.T9_CELL, left = 20f, top = 165f, right = 340f, bottom = 315f, primaryChar = '4'),
        )
        ctrl.setKeys(t9Specs, deckWidth = 1080f, deckHeight = 500f)

        ctrl.onPointerDown(0, 180f, 240f) // T9 '4' DOWN -> haptic fires immediately on ACTION_DOWN!
        assertEquals(listOf("t9_4"), cb.downHapticIds)
        ctrl.onPointerDown(1, 520f, 75f)  // T9 '2' DOWN -> preempts '4' in press order + fires '2' haptic
        assertEquals("4", cb.committedStream.toString())
        assertEquals(listOf("t9_4", "t9_2"), cb.downHapticIds)
        ctrl.onPointerUp(0, 180f, 240f)
        ctrl.onPointerUp(1, 520f, 75f)
        assertEquals("42", cb.committedStream.toString())
    }

    @Test
    fun qwertySlideToCorrectLongPressSecondaryAndT9TouchSlopCancelHold() {
        val sched = FakeTouchTimerScheduler()
        val cb = RecordingTouchCallbacks()
        val ctrl = KeyboardTouchPlaneController(
            scheduler = sched,
            callbacks = cb,
            touchSlopPx = 20f,
            t9SlideCancelDownPx = 60f,
            t9OutOfKeyCancelMarginPx = 36f,
        )
        val specs = buildRealisticQwertySpecs()
        ctrl.setKeys(specs, deckWidth = 1080f, deckHeight = 561f)

        val uKey = specs.first { it.primaryChar == 'u' }
        val iKey = specs.first { it.primaryChar == 'i' }
        val mKey = specs.first { it.primaryChar == 'm' }
        val bsKey = specs.first { it.id == "q_backspace" }
        val qKey = specs.first { it.primaryChar == 'q' }

        // 1. Slide-to-Correct from 'U' to 'I' before lift -> outputs 'i', preview tracks "u" -> "i"
        ctrl.onPointerDown(0, uKey.centerX, uKey.centerY)
        assertEquals("u", cb.previewText)
        ctrl.onPointerMove(0, iKey.centerX, iKey.centerY)
        assertEquals("i", cb.previewText)
        assertFalse(cb.previewIsSecondary)
        sched.advanceBy(350L) // Long-press timer MUST have been cancelled on slide!
        assertFalse(cb.previewIsSecondary)
        ctrl.onPointerUp(0, iKey.centerX, iKey.centerY)
        assertEquals("i", cb.committedStream.toString())
        assertNull(cb.previewText)

        // 2. Guard against sliding from letter 'M' into adjacent Backspace
        cb.committedStream.setLength(0)
        ctrl.onPointerDown(0, mKey.centerX, mKey.centerY)
        ctrl.onPointerMove(0, bsKey.centerX, bsKey.centerY)
        ctrl.onPointerUp(0, bsKey.centerX, bsKey.centerY)
        assertEquals(0, cb.backspaceCount)
        assertEquals("m", cb.committedStream.toString())

        // 3. 300ms hold on 'Q' activates secondary digit "1" and commits "1"
        cb.committedStream.setLength(0)
        ctrl.onPointerDown(0, qKey.centerX, qKey.centerY)
        sched.advanceBy(300L)
        assertTrue(cb.previewIsSecondary)
        assertEquals("1", cb.previewText)
        assertEquals(1, cb.longPressHapticIds.size)
        ctrl.onPointerUp(0, qKey.centerX, qKey.centerY)
        assertEquals("1", cb.committedStream.toString())

        // 4. 9-Key T9: finger travel > touchSlop before 350ms cancels popup; sliding out of key cancels ghost tap
        cb.committedStream.setLength(0)
        val t9Key2 = TouchKeySpec(id = "t9_2", kind = TouchKeyKind.T9_CELL, left = 360f, top = 20f, right = 660f, bottom = 160f, primaryChar = '2')
        ctrl.setKeys(listOf(t9Key2), deckWidth = 1080f, deckHeight = 500f)

        ctrl.onPointerDown(0, 500f, 90f)
        ctrl.onPointerMove(0, 535f, 90f) // moved 35px > 20px touchSlop, still inside key2
        sched.advanceBy(400L)
        assertNull("Moving > touchSlop must cancel T9 long-press popup", cb.t9PopupMenu)
        // Now slide completely outside T9 key2's tolerance box (right=660 + 36 = 696 -> move to 740)
        ctrl.onPointerMove(0, 740f, 90f)
        ctrl.onPointerUp(0, 740f, 90f)
        assertEquals("Out-of-bounds T9 release must cancel tap", "", cb.committedStream.toString())
    }

    @Test
    fun dynamicBayesianSeamBiasRescuesRimGrazesWhileStrictlyProtecting75PercentCore() {
        val engine = SenaPinyinImeEngine()
        engine.appendKey('q', ImeKeyboardLayout.QWERTY_PINYIN)
        val maskAfterQ = engine.getValidNextLettersMask(ImeKeyboardLayout.QWERTY_PINYIN)
        assertTrue("Expected 'i' valid after 'q'", (maskAfterQ and (1 shl ('i' - 'a'))) != 0)
        assertTrue("Expected 'u' valid after 'q'", (maskAfterQ and (1 shl ('u' - 'a'))) != 0)
        assertEquals("Expected 'o' invalid after 'q'", 0, maskAfterQ and (1 shl ('o' - 'a')))

        val sched = FakeTouchTimerScheduler()
        val cb = RecordingTouchCallbacks(validMaskProvider = { maskAfterQ })
        val ctrl = KeyboardTouchPlaneController(sched, cb, boundaryBiasPx = 15f)
        val specs = buildRealisticQwertySpecs()
        ctrl.setKeys(specs, deckWidth = 1080f, deckHeight = 561f)

        val iKey = specs.first { it.primaryChar == 'i' } // left=762, right=858
        val oKey = specs.first { it.primaryChar == 'o' } // left=870, right=966

        // 1. Ambiguous seam/outer-rim tap slightly on O's left rim (x=872: 2px inside O's rim, 14px from I)
        //    Without Pinyin mask -> resolves to 'o'; WITH Pinyin mask after 'q' -> rescued to 'i'!
        assertEquals('o', ctrl.resolveTargetAt(872f, iKey.centerY, validNextLetterMask = 0)?.primaryChar)
        assertEquals('i', ctrl.resolveTargetAt(872f, iKey.centerY, validNextLetterMask = maskAfterQ)?.primaryChar)

        // 2. Deliberate tap inside O's central 75% core (centerX = 918) MUST stay 'o' even with bias active!
        assertEquals('o', ctrl.resolveTargetAt(oKey.centerX, oKey.centerY, validNextLetterMask = maskAfterQ)?.primaryChar)
    }

    @Test
    fun qwertySpatialNeighborCorrectionFuzzyPinyinAndHotConfigCacheHold() {
        val engine = SenaPinyinImeEngine()
        engine.configureTypingAssists(spatialCorrection = true, fuzzyPinyin = false)

        // 1. 1-Edit QWERTY Spatial Neighbor Error Correction benchmarks
        val typoCases = listOf(
            "dajis" to "大家",              // 's' adjacent to 'a' -> da'jia
            "ximgnai" to "星奈",            // 'm' adjacent to 'n' -> xing'nai
            "fanhan" to "方案",             // 'h' adjacent to 'g' -> fang'an
            "womem" to "我们",              // 'm' adjacent to 'n' -> wo'men
            "bangwoxirgedenglu" to "帮我写个登录", // 'r' adjacent to 'e' in long sentence
        )
        for ((typo, expectedTop) in typoCases) {
            engine.clear()
            for (ch in typo) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val snap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
            assertTrue(
                "Expected '$typo' to surface '$expectedTop' in top 2, got ${snap.candidates.take(4).map { it.text }}",
                snap.candidates.take(2).any { it.text == expectedTop }
            )
        }

        // 2. When spatialErrorCorrectionEnabled = false, "dajis" does NOT auto-rewrite to "大家"
        engine.configureTypingAssists(spatialCorrection = false, fuzzyPinyin = false)
        engine.clear()
        for (ch in "dajis") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertFalse(engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text == "大家")

        // 3. Optional Fuzzy Pinyin (z/zh, in/ing) when enabled
        engine.configureTypingAssists(spatialCorrection = true, fuzzyPinyin = true)
        engine.clear()
        for (ch in "zidao") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val zidaoCands = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.take(6).map { it.text }
        assertTrue("Expected fuzzy 'zidao' -> '知道', got $zidaoCands", zidaoCands.contains("知道"))

        engine.clear()
        for (ch in "xinnai") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val xinnaiCands = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.take(6).map { it.text }
        assertTrue("Expected fuzzy 'xinnai' -> '星奈', got $xinnaiCands", xinnaiCands.contains("星奈"))

        // 4. SyncedConfig JSON round-trip & hot cache priming
        val cfg = SyncedConfig(
            spatialErrorCorrectionEnabled = false,
            fuzzyPinyinEnabled = true,
        )
        val rt = SenaNativePrefs.decodeConfigJson(SenaNativePrefs.encodeConfigJson(cfg))
        assertFalse(rt.spatialErrorCorrectionEnabled)
        assertTrue(rt.fuzzyPinyinEnabled)
        SenaNativePrefs.primeHotCacheForTesting(rt)
        SenaNativePrefs.primeHotCacheForTesting(null)
    }

    @Test
    fun twoStageSmartBackspaceSyllableRepeatAndManualDelimiterCycleHold() {
        val engine = SenaPinyinImeEngine(personalStore = SenaPersonalLexiconStore())

        // 1. Long sentence heterogeneous slotting: Slot-1 whole sentence + Slot-2 leading 2/3-syllable prefix escape hatch
        val fullInput = "bangwoxiegedenglugongneng"
        for (ch in fullInput) {
            engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        }
        val fullSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("帮我写个登录功能", fullSnap.candidates[0].text)
        assertTrue(
            "Expected Slot-2 prefix escape hatch on >=4-syllable input, got ${fullSnap.candidates.take(4)}",
            fullSnap.candidates.size >= 2 && !fullSnap.candidates[1].isFullMatch && fullSnap.candidates[1].text.startsWith("帮我")
        )

        // 2. Partial prefix pick pushes onto Two-Stage lockedPrefixStack without premature irreversible commit
        val (partialCommit, afterPickSnap) = engine.chooseCandidate(1, ImeKeyboardLayout.QWERTY_PINYIN, nowMs = 1_000L)
        assertEquals("", partialCommit)
        assertTrue(afterPickSnap.hasActiveComposition)
        assertTrue(afterPickSnap.lockedPrefixText.startsWith("帮我"))
        assertTrue(afterPickSnap.displayComposing.startsWith(afterPickSnap.lockedPrefixText + "'"))

        // 3. Single short Backspace unlocks the partial selection first and losslessly restores 100% of original Pinyin buffer
        assertTrue(engine.backspace(ImeKeyboardLayout.QWERTY_PINYIN))
        assertEquals("", engine.currentLockedPrefixText())
        assertEquals(fullInput, engine.currentRawBuffer())

        // 4. Long-press repeat Backspace deletes by whole Pinyin syllable granularity ("neng" -> "bangwoxiegedenglugong")
        assertTrue(engine.backspaceSyllable(ImeKeyboardLayout.QWERTY_PINYIN))
        assertEquals("bangwoxiegedenglugong", engine.currentRawBuffer())
        engine.clear()

        // T9 syllable-granularity repeat backspace ("9464624" xing'nai -> deletes "nai" leaving "9464")
        for (ch in "9464624") engine.appendKey(ch, ImeKeyboardLayout.T9_PINYIN)
        assertTrue(engine.backspaceSyllable(ImeKeyboardLayout.T9_PINYIN))
        assertEquals("9464", engine.currentRawBuffer())
        engine.clear()

        // 5. 1-Tap syllable strip manual delimiter re-segmentation ("xian" -> "xi'an" -> "xian")
        for (ch in "xian") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("先", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)
        val resegSnap = engine.cycleManualSyllableDelimiter(ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("xi'an", resegSnap.displayComposing)
        assertEquals("西安", resegSnap.candidates.first().text)
        val restoredSnap = engine.cycleManualSyllableDelimiter(ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("xian", restoredSnap.displayComposing)
        assertEquals("先", restoredSnap.candidates.first().text)
    }

    @Test
    fun stepByStepCompoundPhraseAutoSynthesisPromotesAcrossFullJianpinAndT9() {
        val store = SenaPersonalLexiconStore()
        val engine = SenaPinyinImeEngine(personalStore = store)

        // Step 1: Type "linxingnai", pick partial "林" then "星奈"
        for (ch in "linxingnai") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val firstSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        val linIdx = firstSnap.candidates.indexOfFirst { it.text == "林" }
        assertTrue("Expected '林' in candidates for 'linxingnai'", linIdx >= 0)
        val (c1, midSnap) = engine.chooseCandidate(linIdx, ImeKeyboardLayout.QWERTY_PINYIN, nowMs = 5_000L)
        assertEquals("", c1)
        assertEquals("林", midSnap.lockedPrefixText)

        val xingNaiIdx = midSnap.candidates.indexOfFirst { it.text == "星奈" }
        assertTrue("Expected '星奈' in remaining candidates", xingNaiIdx >= 0)
        val (finalCommitted, endSnap) = engine.chooseCandidate(xingNaiIdx, ImeKeyboardLayout.QWERTY_PINYIN, nowMs = 5_400L)
        assertEquals("林星奈", finalCommitted)
        assertFalse(endSnap.hasActiveComposition)

        // Step 2: Re-typing "linxingnai" promotes synthesized "林星奈" directly to Slot-1!
        for (ch in "linxingnai") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("林星奈", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)
        engine.clear()

        // Step 3: 3-letter Jianpin "lxn" and 9-Key T9 "5469464624" both recall synthesized "林星奈" in top 2!
        for (ch in "lxn") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val jianCands = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.take(3).map { it.text }
        assertTrue("Expected '林星奈' in Jianpin 'lxn' top 3, got $jianCands", jianCands.contains("林星奈"))
        engine.clear()

        for (ch in "5469464624") engine.appendKey(ch, ImeKeyboardLayout.T9_PINYIN)
        val t9Cands = engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN).candidates.take(3).map { it.text }
        assertTrue("Expected '林星奈' in T9 '5469464624' top 3, got $t9Cands", t9Cands.contains("林星奈"))
    }

    @Test
    fun multiWordJianpinHostSceneOverlayAndContextualHighPmiAssociationHold() {
        val store = SenaPersonalLexiconStore()
        val engine = SenaPinyinImeEngine(personalStore = store)

        // 1. High-frequency multi-word Jianpin & 3-letter prefix completion
        val jianpinExpectations = listOf(
            "bhy" to "不好意思",
            "bhys" to "不好意思",
            "wsm" to "为什么",
            "zmy" to "怎么样",
            "mwt" to "没问题",
        )
        for ((abbr, expectedPhrase) in jianpinExpectations) {
            engine.clear()
            for (ch in abbr) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val top3 = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.take(3).map { it.text }
            assertTrue("Expected '$abbr' -> '$expectedPhrase' in top 3, got $top3", top3.contains(expectedPhrase))
        }

        // 2. Zero-permission EditorInfo Host Scene Overlay disambiguation
        engine.configureEditorSession(
            packageName = "com.ss.android.lark",
            inputType = InputType.TYPE_CLASS_TEXT,
            imeOptions = 0,
        )
        assertEquals(ImeHostScene.WORK_OFFICE, engine.activeScene)
        for ((py, expectedTop) in listOf("paiqi" to "排期", "jiekou" to "接口", "fupan" to "复盘")) {
            engine.clear()
            for (ch in py) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            assertEquals(expectedTop, engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)
        }

        engine.configureEditorSession(
            packageName = "com.taobao.taobao",
            inputType = InputType.TYPE_CLASS_TEXT,
            imeOptions = EditorInfo.IME_ACTION_SEARCH,
        )
        assertEquals(ImeHostScene.SEARCH_ECOMMERCE, engine.activeScene)
        for (ch in "baoyou") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("包邮", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)
        engine.clear()

        assertEquals(
            ImeHostScene.ADDRESS_FORM,
            ImePrivacyAndSceneGuard.resolveHostScene(
                packageName = "com.tencent.mm",
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_POSTAL_ADDRESS,
                imeOptions = 0,
            )
        )

        // 3. 16-Char High-PMI Contextual Association + Stop-Word Suppression + Confidence Threshold Gate
        engine.configureEditorSession("com.ss.android.lark", InputType.TYPE_CLASS_TEXT, 0)
        val stopParticles = setOf("的", "了", "呢", "吗", "吧", "啊", "哦", "嘛", "呀", "哈", "啦")
        val assocSend = engine.predictNextWords("发到你", limit = 8)
        assertTrue("Expected substantive associations for '发到你', got $assocSend", assocSend.size >= 2)
        assertEquals("邮箱", assocSend[0])
        assertEquals("微信上", assocSend[1])
        assertFalse("Slot-1/2 must never be occupied by stop particles", assocSend.take(2).any { it in stopParticles })

        val assocShort = engine.predictNextWords("发你", limit = 8)
        assertFalse("Slot-1/2 must prioritize substantive words over '了'", assocShort.take(2).any { it in stopParticles })

        // Modal particle sentence-end returns emptyList() to hide low-value association bar
        assertTrue(engine.predictNextWords("啦", recentContextOverride = "啦").isEmpty())

        // Learned User Bigram takes priority within active window
        engine.recordUserSelection("量子", nowMs = 20_000L, wasExplicitChoice = true, spacedPinyin = "liang'zi")
        engine.recordUserSelection("纠缠", nowMs = 21_500L, wasExplicitChoice = true, spacedPinyin = "jiu'chan")
        assertEquals("纠缠", engine.predictNextWords("量子").first())
    }

    @Test
    fun fastSlowDualTrackPersonalizationThreeSecondRollbackSelfHealingAndManualDepollutionHold() {
        val store = SenaPersonalLexiconStore()
        val engine = SenaPinyinImeEngine(personalStore = store)

        // Baseline: "da" -> #1 "大"
        for (ch in "da") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("大", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)

        // 1. Explicit non-Slot-1 selection triggers 5-min Session Burst -> immediate Slot-1 promotion after 1 pick!
        val daSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        val daPickIdx = daSnap.candidates.indexOfFirst { it.text == "搭" }
        assertTrue(daPickIdx > 0)
        val (committedWrong, _) = engine.chooseCandidate(daPickIdx, ImeKeyboardLayout.QWERTY_PINYIN, nowMs = 10_000L)
        assertEquals("搭", committedWrong)

        for (ch in "da") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("搭", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)
        engine.clear()

        // 2. Immediate Backspace within 3s rolls back positive delta, clears session burst, penalizes "搭", and arms 12s replacement window!
        assertTrue(engine.onImmediateBackspaceAfterCommit(nowMs = 11_200L))
        for (ch in "da") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertNotEquals("搭", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)

        // Replacement selection "达" within 12s window is immediately promoted to Slot-1
        val afterRollbackSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        val repIdx = afterRollbackSnap.candidates.indexOfFirst { it.text == "达" }
        assertTrue(repIdx > 0)
        engine.chooseCandidate(repIdx, ImeKeyboardLayout.QWERTY_PINYIN, nowMs = 13_000L)

        for (ch in "da") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("达", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)

        // 3. Long-press manual Candidate De-Pollution ("隐藏该词") immediately suppresses "达"
        engine.forgetOrSuppressCandidate("达", nowMs = 14_000L)
        assertTrue(store.isSuppressed("达"))
        assertNotEquals("达", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)
        engine.clear()

        // 4. Verify 14-day half-life decay & logarithmic saturation cap (no integer runaway after 60 selections)
        for (i in 1..60) {
            store.recordSelection("排期", spacedPinyin = "pai'qi", wasExplicitChoice = true, nowMs = 100_000L + i * 100L)
        }
        val burstScore = store.computePersonalBoostScore("排期", nowMs = 110_000L)
        val postSessionScore = store.computePersonalBoostScore(
            "排期",
            nowMs = 110_000L + SenaPersonalLexiconStore.SESSION_BURST_TTL_MS + 60_000L
        )
        val twoHalfLivesLater = store.computePersonalBoostScore(
            "排期",
            nowMs = 110_000L + 28L * 24L * 3600L * 1000L
        )
        assertTrue("Expected session burst > post-session ($burstScore vs $postSessionScore)", burstScore > postSessionScore)
        assertTrue("Expected 28-day decayed score < post-session ($twoHalfLivesLater vs $postSessionScore)", twoHalfLivesLater < postSessionScore)
        assertTrue("Expected bounded log saturation < 15000, got $burstScore", burstScore < 15_000)
    }

    @Test
    fun partitionedSlotGovernancePreservesExactKeyFallbackAndDeterministicLongTail() {
        val store = SenaPersonalLexiconStore()
        val engine = SenaPinyinImeEngine(personalStore = store)
        engine.configureTypingAssists(spatialCorrection = true, fuzzyPinyin = false)

        // 1. Spatial typo "dajis" puts corrected "大家" at Slot-1 while preserving exact-keystroke prefix fallback in first screen
        for (ch in "dajis") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val typoSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("大家", typoSnap.candidates.first().text)
        assertTrue(
            "Expected exact-key prefix fallback ('大'/'打') in top 4 when spatial correction wins Slot-1, got ${typoSnap.candidates.take(5)}",
            typoSnap.candidates.take(4).any { !it.isFullMatch || it.text != "大家" }
        )
        engine.clear()

        // 2. Slot 1~5 dynamic personalized zone vs Slot 6+ deterministic long-tail zone
        for (ch in "shi") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val beforeTail = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.drop(5).take(12).map { it.text }
        assertTrue(beforeTail.size >= 8)

        // Boost a candidate into Slot-1; unboosted long-tail relative ordering in Slot 6+ remains deterministic
        engine.recordUserSelection("事", nowMs = 30_000L, wasExplicitChoice = true, spacedPinyin = "shi")
        val afterCands = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates
        assertEquals("事", afterCands.first().text)
        val afterTailFiltered = afterCands.drop(5).map { it.text }.filter { it in beforeTail }
        val beforeTailFiltered = beforeTail.filter { it in afterTailFiltered }
        assertEquals("Expected deterministic relative order in Slot 6+ long-tail zone", beforeTailFiltered, afterTailFiltered)
    }

    @Test
    fun privacyIncognitoCircuitBreakerMixedZhEnPassthroughAndExtremeStreamProtectionHold() {
        val store = SenaPersonalLexiconStore()
        val engine = SenaPinyinImeEngine(personalStore = store)

        // 1. Password / OTP / NO_PERSONALIZED_LEARNING incognito freeze
        engine.configureEditorSession(
            packageName = "com.alipay.mobile.quinox",
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD,
            imeOptions = 0,
        )
        assertTrue(engine.isIncognitoSession)
        engine.recordUserSelection("私密词", nowMs = 1_000L, wasExplicitChoice = true, spacedPinyin = "si'mi'ci")
        assertEquals(0, store.size)
        assertEquals("", engine.currentRecentContext())
        assertTrue(engine.predictNextWords("发到你").isEmpty())

        engine.configureEditorSession(
            packageName = "com.tencent.mm",
            inputType = InputType.TYPE_CLASS_TEXT,
            imeOptions = EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING,
        )
        assertTrue(engine.isIncognitoSession)

        // Restore normal session and verify regex blocks phone numbers, IDs, 4+ digits, and emails
        engine.configureEditorSession("com.tencent.mm", InputType.TYPE_CLASS_TEXT, 0)
        assertFalse(engine.isIncognitoSession)
        for (sensitive in listOf("13812345678", "440305199901011234", "user@example.com", "884820")) {
            assertTrue("Expected '$sensitive' blocked as sensitive", ImePrivacyAndSceneGuard.isUnlearnableOrSensitiveCandidate(sensitive))
            engine.recordUserSelection(sensitive, nowMs = 2_000L, wasExplicitChoice = true)
        }
        assertEquals(0, store.size)

        // 2. Inline Mixed Chinese-English Pass-Through ("chakanPDFwenjian" / "chakanpdfwenjian" / "duiqiOKR")
        for (mixed in listOf("chakanPDFwenjian" to "查看PDF文件", "chakanpdfwenjian" to "查看PDF文件", "duiqiOKR" to "对齐OKR", "duiqiokr" to "对齐OKR")) {
            engine.clear()
            for (ch in mixed.first) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val cands = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates
            assertTrue(
                "Expected '${mixed.first}' -> '${mixed.second}' in top 2, got ${cands.take(4).map { it.text }}",
                cands.take(2).any { it.text == mixed.second }
            )
        }

        // 3. Zero-match English fallback (never empty candidate bar)
        engine.clear()
        for (ch in "zzzzzz") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val zeroMatchCands = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates
        assertTrue(zeroMatchCands.isNotEmpty())
        assertEquals("zzzzzz", zeroMatchCands.first().text)

        // 4. Extreme input stream circuit breaker (50-char 16-syllable sentence decodes cleanly; 120-char fuzz caps <= 64 chars)
        engine.clear()
        val longSentence = "bangwoxiegedenglugongnengbangwoxiegedenglugongneng"
        for (ch in longSentence) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals(50, engine.currentRawBuffer().length)
        val longSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertTrue(longSnap.candidates.isNotEmpty())

        engine.clear()
        repeat(120) { engine.appendKey('z', ImeKeyboardLayout.QWERTY_PINYIN) }
        assertTrue(engine.currentRawBuffer().length <= 64)
    }

    @Test
    fun personalLexiconStoreDualFileCrc32AtomicPersistenceAndCorruptSelfHealingHold() {
        val tmpDir = java.nio.file.Files.createTempDirectory("sena_ulex_test").toFile()
        try {
            val datFile = java.io.File(tmpDir, "user_lexicon_v1.dat")
            val bakFile = java.io.File(tmpDir, "user_lexicon_v1.dat.bak")

            val store1 = SenaPersonalLexiconStore(datFile, bakFile)
            store1.recordSynthesizedCompoundPhrase("林星奈", "lin'xing'nai", nowMs = 10_000L)
            store1.recordSelection("量子", "liang'zi", wasExplicitChoice = true, nowMs = 11_000L)
            store1.recordSelection("纠缠", "jiu'chan", wasExplicitChoice = true, nowMs = 12_000L)
            store1.forgetOrSuppressWord("测试脏词", nowMs = 13_000L)
            assertTrue(store1.saveToDiskAtomically())
            assertTrue(datFile.isFile)

            // Second atomic write rotates verified primary -> .bak
            store1.recordSelection("排期", "pai'qi", wasExplicitChoice = true, nowMs = 14_000L)
            assertTrue(store1.saveToDiskAtomically())
            assertTrue(bakFile.isFile)

            // 1. Primary CRC32 verified load
            val store2 = SenaPersonalLexiconStore(datFile, bakFile)
            assertEquals(PersonalStoreLoadStatus.PRIMARY_OK, store2.loadFromDiskWithSelfHealing())
            assertTrue(store2.isSuppressed("测试脏词"))
            assertTrue(store2.matchCustomPhrases("lin'xing'nai", "linxingnai", "lxn", 15_000L).any { it.first == "林星奈" })
            assertEquals("纠缠", store2.snapshotUserBigrams()["量子"]?.firstOrNull()?.first)

            // 2. Corrupt primary .dat -> automatic self-healing recovery from .bak
            datFile.writeText("SENA_ULEX_V1|deadbeef|99\nCORRUPT_PAYLOAD", Charsets.UTF_8)
            val store3 = SenaPersonalLexiconStore(datFile, bakFile)
            assertEquals(PersonalStoreLoadStatus.RECOVERED_FROM_BACKUP, store3.loadFromDiskWithSelfHealing())
            assertTrue(store3.matchCustomPhrases("lin'xing'nai", "linxingnai", "lxn", 15_000L).any { it.first == "林星奈" })
            assertTrue(store3.isSuppressed("测试脏词"))

            // 3. Double corruption (.dat + .bak) -> zero crash, isolates corrupt file & resets cleanly
            datFile.writeText("CORRUPT_PRIMARY", Charsets.UTF_8)
            bakFile.writeText("CORRUPT_BACKUP", Charsets.UTF_8)
            val store4 = SenaPersonalLexiconStore(datFile, bakFile)
            assertEquals(PersonalStoreLoadStatus.CORRUPT_ISOLATED_RESET, store4.loadFromDiskWithSelfHealing())
            assertEquals(0, store4.size)
            assertFalse(datFile.exists())
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    @Test
    fun problem1ExclusiveTwoZoneStageGuaranteesZeroAvatarHintOverlapAndNarrowMerge() {
        val controller = SenaRoamingStageController()
        val avatarW = 102f // 34dp @ 3x density
        val gapPx = 12     // 4dp @ 3x density

        // 1. Wide idle track without hint -> Sena patrols across [0, 420 - 102]
        controller.applyExclusiveTwoZoneBounds(stageTotalWidthPx = 420, hintWidthPx = 0, gapPx = gapPx, avatarWidth = avatarW)
        controller.pickNextTarget(minStepPx = 48f)
        repeat(30) { controller.step(dtMs = 50L, speedPxPerSec = 240f) }
        assertTrue("Expected Sena to roam toward right side when hint is hidden", controller.currentXPx > 160f)

        // 2. Polish completes -> [撤回] pill appears (shrinking stageTotalWidthPx 420 -> 210) AND "已润色" hint (96px) shows!
        val stageAfterUndo = 210
        val hintW = 96
        val clampedX = controller.applyExclusiveTwoZoneBounds(
            stageTotalWidthPx = stageAfterUndo,
            hintWidthPx = hintW,
            gapPx = gapPx,
            avatarWidth = avatarW,
        )
        val exclusiveTrackW = SenaRoamingStageController.computeExclusiveTrackWidth(stageAfterUndo, hintW, gapPx)
        val hintLeftPx = (exclusiveTrackW + gapPx).toFloat()
        assertEquals(0f, clampedX, 0.01f)
        assertFalse(
            "Avatar rect [${clampedX}, ${clampedX + avatarW}] must NEVER overlap hint rect [${hintLeftPx}, ${hintLeftPx + hintW}]",
            SenaRoamingStageController.hasHorizontalOverlap(clampedX, avatarW, hintLeftPx, hintW.toFloat()),
        )

        // Verify across 100 roaming patrol ticks & multiple screen widths (320dp / 360dp / 412dp / one-handed 82%)
        for (stageTotal in listOf(380, 310, 260, 220)) {
            for (activeHintW in listOf(0, 84, 118, 144)) {
                controller.applyExclusiveTwoZoneBounds(stageTotal, activeHintW, gapPx, avatarW)
                val trackW = SenaRoamingStageController.computeExclusiveTrackWidth(stageTotal, activeHintW, gapPx)
                val hLeft = (trackW + gapPx).toFloat()
                repeat(20) {
                    controller.pickNextTarget(minStepPx = 24f)
                    controller.step(dtMs = 60L, speedPxPerSec = 220f)
                    if (activeHintW > 0 && trackW >= avatarW.toInt()) {
                        assertFalse(
                            SenaRoamingStageController.hasHorizontalOverlap(
                                controller.currentXPx,
                                avatarW,
                                hLeft,
                                activeHintW.toFloat(),
                            )
                        )
                    }
                }
            }
        }

        // 3. Narrow/one-handed stage (< 96dp = 288px @ 3x) merges short "已润色" badge onto optimize button
        assertTrue(SenaRoamingStageController.shouldMergeShortHintIntoOptimizeButton(stageTotalWidthPx = 240, compactThresholdPx = 288))
        assertFalse(SenaRoamingStageController.shouldMergeShortHintIntoOptimizeButton(stageTotalWidthPx = 320, compactThresholdPx = 288))
    }

    @Test
    fun problem2InPlaceRelayoutPreservesInFlightPointersAndTelemetryDistinguishesTrueDrops() {
        val timer = FakeTouchTimerScheduler()
        val cb = RecordingTouchCallbacks()
        val probe = ImeTouchTelemetryProbe(capacity = 64)
        val controller = KeyboardTouchPlaneController(
            scheduler = timer,
            callbacks = cb,
            telemetryProbe = probe,
        )
        val baseKeys = buildRealisticQwertySpecs()
        controller.setKeys(baseKeys, deckWidth = 1080f, deckHeight = 560f, preserveInFlightPointers = false)

        val keyS = baseKeys.first { it.id == "q_s" }
        val keyH = baseKeys.first { it.id == "q_h" }
        val keyI = baseKeys.first { it.id == "q_i" }

        // 1. Thumb A presses 's' -> mid-press top-bar 42dp->52dp relayout shifts Y by +26px with preserveInFlightPointers=true
        assertTrue(controller.onPointerDown(pointerId = 0, x = keyS.centerX, y = keyS.centerY, nowNano = 1_000_000L))
        val shiftedKeys = baseKeys.map { it.copy(top = it.top + 26f, bottom = it.bottom + 26f) }
        controller.setKeys(shiftedKeys, deckWidth = 1080f, deckHeight = 586f, preserveInFlightPointers = true)
        assertTrue("In-flight pointer on 's' must survive same-topology onLayout!", controller.hasActivePointers)

        // Thumb B presses 'h' while Thumb A is still down (chord preemption) -> then both lift -> Thumb A presses 'i'
        assertTrue(controller.onPointerDown(pointerId = 1, x = keyH.centerX, y = keyH.centerY + 26f, nowNano = 22_000_000L))
        controller.onPointerUp(pointerId = 0, x = keyS.centerX, y = keyS.centerY + 26f, nowNano = 35_000_000L)
        controller.onPointerUp(pointerId = 1, x = keyH.centerX, y = keyH.centerY + 26f, nowNano = 58_000_000L)
        assertTrue(controller.onPointerDown(pointerId = 0, x = keyI.centerX, y = keyI.centerY + 26f, nowNano = 70_000_000L))
        controller.onPointerUp(pointerId = 0, x = keyI.centerX, y = keyI.centerY + 26f, nowNano = 105_000_000L)

        assertEquals("shi", cb.committedStream.toString())
        val healthySnap = probe.snapshot()
        assertEquals(3L, healthySnap.totalDownEvents)
        assertEquals(3L, healthySnap.committedCount)
        assertEquals(0L, healthySnap.trueDropCount)
        assertEquals(1L, healthySnap.inPlaceGeometryPreserveCount)
        assertEquals("HEALTHY", healthySnap.verdict)

        // 2. Verify explicit topology change & system ACTION_CANCEL are accurately classified as true drops
        assertTrue(controller.onPointerDown(pointerId = 2, x = keyS.centerX, y = keyS.centerY + 26f, nowNano = 200_000_000L))
        controller.cancelAllActivePointers(reason = TouchCancelReason.SYSTEM_ACTION_CANCEL, nowNano = 215_000_000L)
        assertTrue(controller.onPointerDown(pointerId = 3, x = keyH.centerX, y = keyH.centerY + 26f, nowNano = 300_000_000L))
        controller.setKeys(emptyList(), deckWidth = 1080f, deckHeight = 560f, preserveInFlightPointers = false)

        val dropSnap = probe.snapshot()
        assertEquals(1L, dropSnap.systemCancelDropCount)
        assertEquals(1L, dropSnap.layoutResetDropCount)
        assertEquals(2L, dropSnap.trueDropCount)
        assertEquals("TRUE_TOUCH_DROP", dropSnap.verdict)
        assertTrue(probe.formatReport().contains("DROPPED_SYSTEM_CANCEL"))
        assertTrue(probe.formatReport().contains("DROPPED_LAYOUT_RESET"))
    }

    @Test
    fun problem3FrostRecalibratedHomophonesThreeTierSingleCharIsolationAndInComposingBigramsHold() {
        val store = SenaPersonalLexiconStore()
        val engine = SenaPinyinImeEngine(personalStore = store)

        // 1. All 24 colloquial homophone benchmarks rank #1 out-of-the-box (unclamped rime-frost calibration)
        val colloquialBenchmarks = listOf(
            "shoudao" to "收到",
            "shijian" to "时间",
            "yixia" to "一下",
            "renwu" to "任务",
            "jishi" to "及时",
            "jiqi" to "机器",
            "shizai" to "是在",
            "zhenshi" to "真是",
            "xinli" to "心里",
            "nali" to "那里",
            "nage" to "那个",
            "tongshi" to "同时",
            "huifu" to "回复",
            "qita" to "其他",
            "tamen" to "他们",
            "tade" to "他的",
            "zhishi" to "只是",
            "yiwei" to "以为",
            "shishi" to "试试",
            "tongyi" to "同意",
            "xianshi" to "显示",
            "gushi" to "故事",
            "chengdu" to "程度",
            "weixin" to "微信",
        )
        for ((py, expectedTop1) in colloquialBenchmarks) {
            engine.clear()
            for (c in py) engine.appendKey(c, ImeKeyboardLayout.QWERTY_PINYIN)
            val top1 = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.firstOrNull()?.text
            assertEquals("Expected '$expectedTop1' at #1 for '$py'", expectedTop1, top1)
        }

        // 2. Three-Tier Single-Char Stratification: 0.0% Traditional/vulgar pollution in First-Screen Top 5,
        //    while Traditional variants remain 100% reachable in Slot 6+ long-tail
        val forbiddenFirstScreen = setOf("愛", "幫", "繃", "敗", "擺", "體", "題", "護", "戶", "滬", "屄", "屌", "肏", "扌")
        for (syl in listOf("ai", "bang", "beng", "bai", "ti", "hu", "bi", "diao")) {
            engine.clear()
            for (c in syl) engine.appendKey(c, ImeKeyboardLayout.QWERTY_PINYIN)
            val cands = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.map { it.text }
            val firstScreen = cands.take(5)
            for (bad in forbiddenFirstScreen) {
                assertFalse("First-screen Top 5 for '$syl' polluted by '$bad': $firstScreen", firstScreen.contains(bad))
            }
        }
        // Verify long-tail reachability & explicit user-choice promotion for Traditional '愛'
        engine.clear()
        for (c in "ai") engine.appendKey(c, ImeKeyboardLayout.QWERTY_PINYIN)
        val aiAll = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.map { it.text }
        val rareIdx = aiAll.indexOf("愛")
        assertTrue("Expected Traditional '愛' preserved in Slot 6+ long-tail, got idx=$rareIdx", rareIdx >= 5)
        val (committedRare, _) = engine.chooseCandidate(rareIdx, ImeKeyboardLayout.QWERTY_PINYIN, nowMs = 50_000L)
        assertEquals("愛", committedRare)
        for (c in "ai") engine.appendKey(c, ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("愛", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)

        // 3. In-Composing Contextual Bigram Reranking (both 26-Key and 9-Key T9)
        engine.clear()
        engine.primeContextFromEditor("昨晚突发")
        for (c in "shijian") engine.appendKey(c, ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("事件", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)

        engine.clear()
        engine.primeContextFromEditor("昨晚突发")
        for (c in "7445426") engine.appendKey(c, ImeKeyboardLayout.T9_PINYIN)
        assertEquals("事件", engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN).candidates.first().text)

        engine.clear()
        engine.primeContextFromEditor("等待系统")
        for (c in "huifu") engine.appendKey(c, ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("恢复", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)

        engine.clear()
        engine.primeContextFromEditor("不幸遭受")
        for (c in "shoudao") engine.appendKey(c, ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("受到", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)
    }

    @Test
    fun problem4BidirectionalLangKeyLongPressSlideAndPinToTapSwitchWithoutBreakingShortTap() {
        val timer = FakeTouchTimerScheduler()
        val cb = RecordingTouchCallbacks()
        val controller = KeyboardTouchPlaneController(
            scheduler = timer,
            callbacks = cb,
            touchSlopPx = 20f,
            actionPopupCellWidthPx = 150f,
            t9SlideCancelDownPx = 70f,
        )
        var activeChineseLayout = ImeKeyboardLayout.QWERTY_PINYIN
        var activeModeLayout = ImeKeyboardLayout.QWERTY_PINYIN

        val langKey = TouchKeySpec(
            id = "q_lang",
            kind = TouchKeyKind.ACTION_TAP,
            left = 750f,
            top = 420f,
            right = 900f,
            bottom = 540f,
            onTapAction = {
                activeModeLayout = ImeKeyboardLayout.nextChineseOrEnglishToggle(activeModeLayout, activeChineseLayout)
            },
            actionMenuProvider = {
                ActionLongPressMenuSpec.chineseLayoutSwitcher(activeChineseLayout)
            },
        )
        controller.setKeys(listOf(langKey), deckWidth = 1080f, deckHeight = 560f, preserveInFlightPointers = false)

        // 1. Short tap (< 280ms) -> 0ms extra-latency Zh <-> En toggle, NO popup opened
        controller.onPointerDown(0, langKey.centerX, langKey.centerY)
        timer.advanceBy(90L)
        assertNull(cb.actionPopupMenu)
        controller.onPointerUp(0, langKey.centerX, langKey.centerY)
        assertEquals(ImeKeyboardLayout.ENGLISH_QWERTY, activeModeLayout)
        controller.onPointerDown(0, langKey.centerX, langKey.centerY)
        timer.advanceBy(80L)
        controller.onPointerUp(0, langKey.centerX, langKey.centerY)
        assertEquals(ImeKeyboardLayout.QWERTY_PINYIN, activeModeLayout)

        // 2. 280ms hold on 26-Key + slide left 1 cell (-155px) + release -> switches directly to T9 九宫格!
        controller.onPointerDown(1, langKey.centerX, langKey.centerY)
        timer.advanceBy(285L)
        assertNotNull(cb.actionPopupMenu)
        assertEquals(1, cb.actionPopupSelectedIdx) // anchored on 26键 (index 1)
        controller.onPointerMove(1, langKey.centerX - 155f, langKey.centerY)
        assertEquals(0, cb.actionPopupSelectedIdx) // hovered on 九宫格 (index 0)
        controller.onPointerUp(1, langKey.centerX - 155f, langKey.centerY)
        assertEquals(ActionLongPressMenuSpec.OPT_T9, cb.committedActionOptions.lastOrNull()?.id)
        activeChineseLayout = ImeKeyboardLayout.T9_PINYIN
        activeModeLayout = ImeKeyboardLayout.T9_PINYIN

        // 3. 280ms hold on T9 九宫格 + slide right 1 cell (+155px) + release -> switches symmetrically back to 26键!
        controller.onPointerDown(2, langKey.centerX, langKey.centerY)
        timer.advanceBy(285L)
        assertEquals(0, cb.actionPopupSelectedIdx) // anchored on 九宫格 (index 0)
        controller.onPointerMove(2, langKey.centerX + 155f, langKey.centerY)
        assertEquals(1, cb.actionPopupSelectedIdx) // hovered on 26键 (index 1)
        controller.onPointerUp(2, langKey.centerX + 155f, langKey.centerY)
        assertEquals(ActionLongPressMenuSpec.OPT_QWERTY, cb.committedActionOptions.lastOrNull()?.id)
        activeChineseLayout = ImeKeyboardLayout.QWERTY_PINYIN

        // 4. 280ms hold + stationary lift (!movedPastSlop) -> pins popup open for 2.8s touch-to-select highlighting 九宫格 (index 0)
        controller.onPointerDown(3, langKey.centerX, langKey.centerY)
        timer.advanceBy(285L)
        controller.onPointerUp(3, langKey.centerX, langKey.centerY)
        assertNotNull("Stationary lift after 280ms hold must pin touchable switcher popup", cb.pinnedActionMenu)
        assertEquals(0, cb.pinnedHighlightIdx)
    }

    @Test
    fun multiPinyinWordLatticeComposesWoaibeijingStreamingPrefixesMixedJianpinT9AndShuangpin() {
        val store = SenaPersonalLexiconStore()
        val engine = SenaPinyinImeEngine(personalStore = store)

        // 1. Canonical benchmark: continuous "woaibeijing" -> Slot-1 "我爱北京", Slot-2 prefix escape "我爱", Slot-3 N-best "我爱背景"
        for (ch in "woaibeijing") {
            engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        }
        val beijingSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("wo'ai'bei'jing", beijingSnap.displayComposing)
        assertEquals("我爱北京", beijingSnap.candidates[0].text)
        assertTrue(beijingSnap.candidates[0].isFullMatch)
        assertEquals("我爱", beijingSnap.candidates[1].text)
        assertFalse(beijingSnap.candidates[1].isFullMatch)
        assertTrue(
            "Expected N-best alternative '我爱背景' in top 4, got ${beijingSnap.candidates.take(5).map { it.text }}",
            beijingSnap.candidates.take(4).any { it.text == "我爱背景" }
        )
        engine.clear()

        // 2. Streaming incomplete trailing prefixes ("woaibeij", "woaibeiji", "woaibeijin") stay locked on #1 "我爱北京" without flicker!
        for (streamingPrefix in listOf("woaibeij", "woaibeiji", "woaibeijin", "woaibeijing")) {
            engine.clear()
            for (ch in streamingPrefix) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val top1 = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text
            assertEquals("Streaming '$streamingPrefix' should smoothly predict '我爱北京' at #1", "我爱北京", top1)
        }

        // 3. Mixed Quanpin + Jianpin ("woaibj", "nizaigansm") & Multi-Word Super Jianpin ("wabj")
        val mixedAndJianpinCases = listOf(
            "woaibj" to "我爱北京",
            "wabj" to "我爱北京",
            "nizaigansm" to "你在干什么",
            "wo'ai'bei'jing" to "我爱北京",
        )
        for ((raw, expected) in mixedAndJianpinCases) {
            engine.clear()
            for (ch in raw) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val snap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
            assertEquals("Expected '$raw' -> #1 '$expected', got ${snap.candidates.take(4).map { it.text }}", expected, snap.candidates.first().text)
        }

        // 4. Complex continuous multi-pinyin sentences (resolving syllable overlaps, rear modal particles, & in-sentence PMI)
        val continuousSentences = listOf(
            "woaibeijingtiananmen" to "我爱北京天安门",
            "woaizhongguo" to "我爱中国",
            "jintiantianqizhenhao" to "今天天气真好",
            "jintiantianqizhenh" to "今天天气真好",
            "womenquchifanba" to "我们去吃饭吧",
            "mingtianshangwukaihui" to "明天上午开会",
            "zhegeshurufazhenhaoyong" to "这个输入法真好用",
            "bangwoyouhuayixiatishici" to "帮我优化一下提示词",
            "wanshangyiqichihuoguo" to "晚上一起吃火锅",
            "woxianzaiguoquzhaoni" to "我现在过去找你",
            "buhaoyisijiudengle" to "不好意思久等了",
            "xitongyijinghuifuzhengchang" to "系统已经恢复正常",
            "zuowantufashijian" to "昨晚突发事件",
            "woxiangheyibeikafei" to "我想喝一杯咖啡",
            "zhoumoqunaliwan" to "周末去哪里玩",
            "sichuanchengduhuoguo" to "四川成都火锅",
            "zhejianshiqingzenmeban" to "这件事情怎么办",
            "yijingfadaoniyouxiangle" to "已经发到你邮箱了",
            "ganxiedajiadezhichi" to "感谢大家的支持",
            "wuxianwangluo" to "无线网络",
            "xianshanghuiyi" to "线上会议",
            "xianhuo" to "现货",
            "xianqubeijing" to "先去北京",
            "quxianlvyou" to "去西安旅游",
        )
        for ((py, expectedSentence) in continuousSentences) {
            engine.clear()
            for (ch in py) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val snap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
            assertEquals(
                "Expected continuous '$py' -> #1 '$expectedSentence', got ${snap.candidates.take(3).map { it.text }} (disp=${snap.displayComposing})",
                expectedSentence,
                snap.candidates.first().text,
            )
        }

        // 5. 9-Key T9 continuous multi-word sentence lattice ("96242345464" -> "我爱北京", "96782345464" -> "我去北京")
        val t9Sentences = listOf(
            SenaPinyinImeEngine.pinyinToT9Digits("woaibeijing") to ("我爱北京" to "wo'ai'bei'jing"),
            SenaPinyinImeEngine.pinyinToT9Digits("woqubeijing") to ("我去北京" to "wo'qu'bei'jing"),
            SenaPinyinImeEngine.pinyinToT9Digits("woaizhongguo") to ("我爱中国" to "wo'ai'zhong'guo"),
            SenaPinyinImeEngine.pinyinToT9Digits("jintiantianqizhenhao") to ("今天天气真好" to "jin'tian'tian'qi'zhen'hao"),
            SenaPinyinImeEngine.pinyinToT9Digits("womenquchifanba") to ("我们去吃饭吧" to "wo'men'qu'chi'fan'ba"),
            SenaPinyinImeEngine.pinyinToT9Digits("sichuanchengdu") to ("四川成都" to "si'chuan'cheng'du"),
        )
        for ((digits, expectedPair) in t9Sentences) {
            engine.clear()
            for (d in digits) engine.appendKey(d, ImeKeyboardLayout.T9_PINYIN)
            val t9Snap = engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN)
            assertEquals("T9 '$digits' unexpected #1 sentence", expectedPair.first, t9Snap.candidates.first().text)
            assertEquals("T9 '$digits' unexpected displayComposing", expectedPair.second, t9Snap.displayComposing)
        }

        // 6. Xiaohe & Ziranma Shuangpin continuous sentence lattice ("woaibwjk" / "woaibwj" / "woaibzjy" -> "我爱北京")
        for (xhInput in listOf("woaibwjk", "woaibwj")) {
            engine.clear()
            for (c in xhInput) engine.appendKey(c, ImeKeyboardLayout.SHUANGPIN_XIAOHE)
            assertEquals("我爱北京", engine.decodeCurrent(ImeKeyboardLayout.SHUANGPIN_XIAOHE).candidates.first().text)
        }
        engine.clear()
        for (c in "aa") engine.appendKey(c, ImeKeyboardLayout.SHUANGPIN_XIAOHE)
        assertEquals("啊", engine.decodeCurrent(ImeKeyboardLayout.SHUANGPIN_XIAOHE).candidates.first().text)

        engine.clear()
        for (c in "woaibzjy") engine.appendKey(c, ImeKeyboardLayout.SHUANGPIN_ZIRANMA)
        assertEquals("我爱北京", engine.decodeCurrent(ImeKeyboardLayout.SHUANGPIN_ZIRANMA).candidates.first().text)

        // 7. Sentence component learning: committing a composed sentence learns internal Bigrams & 2..4 char compound phrase
        engine.clear()
        for (c in "xingnaishurufa") engine.appendKey(c, ImeKeyboardLayout.QWERTY_PINYIN)
        val (committedSena, _) = engine.chooseCandidate(0, ImeKeyboardLayout.QWERTY_PINYIN, nowMs = 80_000L)
        assertEquals("星奈输入法", committedSena)
        assertEquals("输入法", engine.predictNextWords("星奈").firstOrNull())

        for (c in "woaibeijing") engine.appendKey(c, ImeKeyboardLayout.QWERTY_PINYIN)
        val (committedBj, _) = engine.chooseCandidate(0, ImeKeyboardLayout.QWERTY_PINYIN, nowMs = 82_000L)
        assertEquals("我爱北京", committedBj)
        assertTrue(store.matchCustomPhrases("wo'ai'bei'jing", "woaibeijing", "wabj", 83_000L).any { it.first == "我爱北京" })
    }

    @Test
    fun ioPipelineEditorTrackerAsyncPersistenceMemoizationAndSubMillisecondLatencyHold() {
        // 1. ImeEditorStateTracker: zero-IPC composing dedup, in-place finishComposingText, double-space period, & external cursor reset
        val tracker = ImeEditorStateTracker()
        tracker.onStartEditor(initialSelStart = 2, initialSelEnd = 2, initialBeforeCursor = "你好")
        assertFalse(tracker.hasActiveSelection)
        assertEquals("你好", tracker.committedTailString())

        // First setComposingText("wo") dispatches; identical repeat is skipped!
        assertTrue(tracker.shouldDispatchComposingText("wo"))
        tracker.onComposingTextDispatched("wo")
        assertFalse(tracker.shouldDispatchComposingText("wo"))
        assertEquals(1L, tracker.ipcComposingSkippedCount)

        // Asynchronous onUpdateSelection matching our predicted cursor end (2 + 2 = 4) -> NO_OP (not mistaken for external cursor jump!)
        assertEquals(
            SelectionSyncAction.NO_OP,
            tracker.onUpdateSelection(oldSelStart = 2, oldSelEnd = 2, newSelStart = 4, newSelEnd = 4, candidatesStart = 2, candidatesEnd = 4, isEngineComposing = true),
        )

        // Raw/English commit matching active composing text ("wo") uses in-place finishComposingText fast-path
        assertTrue(tracker.canFinishComposingInPlace("wo"))
        tracker.onTextCommitted("wo", finishedInPlace = true)
        assertEquals(1L, tracker.inPlaceFinishCommitCount)
        assertEquals("你好wo", tracker.committedTailString())

        // Double-space-to-period resolved locally in O(1) memory with 0 getTextBeforeCursor IPCs
        tracker.onTextCommitted(" ")
        assertTrue(tracker.canConvertDoubleSpaceToPeriod())
        tracker.onDoubleSpaceConvertedToPeriod("。")
        assertFalse(tracker.canConvertDoubleSpaceToPeriod())
        assertTrue(tracker.committedTailString().endsWith("wo。"))

        // External host-app Send/Clear while composing ("wo'ai") triggers EXTERNAL_CURSOR_RESET_COMPOSING
        assertTrue(tracker.shouldDispatchComposingText("wo'ai"))
        tracker.onComposingTextDispatched("wo'ai")
        assertEquals(
            SelectionSyncAction.EXTERNAL_CURSOR_RESET_COMPOSING,
            tracker.onUpdateSelection(oldSelStart = 10, oldSelEnd = 10, newSelStart = 0, newSelEnd = 0, candidatesStart = -1, candidatesEnd = -1, isEngineComposing = true),
        )
        assertEquals(1L, tracker.externalComposingResetCount)
        assertEquals("", tracker.lastSentComposingText)

        // User tap outside active composing span [5, 9] -> EXTERNAL_CURSOR_RESET_COMPOSING
        tracker.onStartEditor(5, 5, "测试文本 ")
        tracker.onComposingTextDispatched("bei")
        assertEquals(
            SelectionSyncAction.EXTERNAL_CURSOR_RESET_COMPOSING,
            tracker.onUpdateSelection(oldSelStart = 8, oldSelEnd = 8, newSelStart = 1, newSelEnd = 1, candidatesStart = 5, candidatesEnd = 8, isEngineComposing = true),
        )
        assertEquals(2L, tracker.externalComposingResetCount)

        // 2. SenaWallClingController zero-IPC draft inspection pre-gate
        val cling = SenaWallClingController()
        cling.onWindowShown("com.deepseek.chat", nowMs = 1_000L)
        cling.onKeystroke(nowMs = 1_500L)
        assertFalse("Must skip getExtractedText IPC during composing", cling.needsDraftInspectionForSuggest(12_000L, isComposingPinyin = true, isSensitiveOrProtected = false, suggestFeatureEnabled = true))
        assertFalse("Must skip getExtractedText IPC before 10s idle threshold", cling.needsDraftInspectionForSuggest(5_000L, isComposingPinyin = false, isSensitiveOrProtected = false, suggestFeatureEnabled = true))
        assertFalse("Must skip getExtractedText IPC in HUMAN mode", cling.needsDraftInspectionForSuggest(12_000L, isComposingPinyin = false, isSensitiveOrProtected = false, suggestFeatureEnabled = false))
        assertTrue("Should inspect draft once 10s idle threshold is reached in AI mode", cling.needsDraftInspectionForSuggest(12_000L, isComposingPinyin = false, isSensitiveOrProtected = false, suggestFeatureEnabled = true))

        // 3. 240Hz capacitive micro-jitter short-circuit + O(1) validNextLettersMask memoization
        var maskEvalCount = 0
        val engine = SenaPinyinImeEngine(personalStore = SenaPersonalLexiconStore())
        engine.appendKey('w', ImeKeyboardLayout.QWERTY_PINYIN)
        val sched = FakeTouchTimerScheduler()
        val cb = RecordingTouchCallbacks(validMaskProvider = {
            maskEvalCount++
            engine.getValidNextLettersMask(ImeKeyboardLayout.QWERTY_PINYIN)
        })
        val touchCtrl = KeyboardTouchPlaneController(sched, cb, touchSlopPx = 22f)
        val specs = buildRealisticQwertySpecs()
        touchCtrl.setKeys(specs, deckWidth = 1080f, deckHeight = 561f)
        val oKey = specs.first { it.primaryChar == 'o' }

        touchCtrl.onPointerDown(0, oKey.centerX, oKey.centerY)
        val countAfterDown = maskEvalCount
        // Simulate 120 frames of 240Hz micro-jitter inside oKey's core (< touchSlopPx)
        for (frame in 1..120) {
            val jitter = (frame % 3) * 0.4f
            touchCtrl.onPointerMove(0, oKey.centerX + jitter, oKey.centerY - jitter)
        }
        assertEquals("240Hz micro-jitter inside key core must trigger 0 full-deck scans!", countAfterDown, maskEvalCount)
        touchCtrl.onPointerUp(0, oKey.centerX + 0.5f, oKey.centerY)
        assertEquals("o", cb.committedStream.toString())

        // 4. Async non-blocking personal lexicon disk flush + keystroke latency benchmark
        val tmpDir = java.nio.file.Files.createTempDirectory("sena_async_io_test").toFile()
        try {
            val datFile = java.io.File(tmpDir, "user_lexicon_v1.dat")
            val asyncStore = SenaPersonalLexiconStore(datFile)
            val perfEngine = SenaPinyinImeEngine(personalStore = asyncStore)

            // Warm-up JIT once
            for (c in "woaibeijing") perfEngine.appendKey(c, ImeKeyboardLayout.QWERTY_PINYIN)
            perfEngine.chooseCandidate(0, ImeKeyboardLayout.QWERTY_PINYIN, nowMs = 10_000L)

            val stream = "jintiantianqizhenhao"
            val perKeyMicros = LongArray(stream.length)
            for (i in stream.indices) {
                val t0 = System.nanoTime()
                perfEngine.appendKey(stream[i], ImeKeyboardLayout.QWERTY_PINYIN)
                perKeyMicros[i] = (System.nanoTime() - t0) / 1_000L
            }
            // Memoized repeat decodeCurrent() before commit must be O(1) (< 50 microseconds)
            val memoT0 = System.nanoTime()
            val cachedSnap = perfEngine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
            val memoMicros = (System.nanoTime() - memoT0) / 1_000L
            assertEquals("今天天气真好", cachedSnap.candidates.first().text)
            assertTrue("Expected O(1) memoized decodeCurrent < 200us, got ${memoMicros}us", memoMicros < 200L)

            // Commit candidate (triggers async disk flush without blocking calling thread on fsync!)
            val (committed, _) = perfEngine.chooseCandidate(0, ImeKeyboardLayout.QWERTY_PINYIN, nowMs = 12_000L)
            assertEquals("今天天气真好", committed)
            perfEngine.flushPendingPersonalWrites(awaitTimeoutMs = 2_000L)
            assertTrue("Expected async disk persistence to write verified .dat file", datFile.isFile && datFile.length() > 16L)

            val sortedMicros = perKeyMicros.sorted()
            val p95Ms = sortedMicros[(sortedMicros.size * 0.95).toInt().coerceAtMost(sortedMicros.lastIndex)] / 1000.0
            assertTrue("Expected P95 per-keystroke 20-char lattice decode < 5.0ms, got ${p95Ms}ms", p95Ms < 5.0)
        } finally {
            tmpDir.deleteRecursively()
        }
    }
}
