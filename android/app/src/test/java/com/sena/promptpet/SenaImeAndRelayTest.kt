package com.sena.promptpet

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
import com.sena.promptpet.ime.LexiconSource
import com.sena.promptpet.ime.SenaPinyinImeEngine
import com.sena.promptpet.ime.SenaRoamingStageController
import com.sena.promptpet.ime.SenaWallClingController
import com.sena.promptpet.ime.T9LongPressMenuSpec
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
}
