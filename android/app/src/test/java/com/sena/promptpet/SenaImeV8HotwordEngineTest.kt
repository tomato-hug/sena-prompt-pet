package com.sena.promptpet

import com.sena.promptpet.core.ImeKeyboardLayout
import com.sena.promptpet.ime.HotwordAdmissionRejectReason
import com.sena.promptpet.ime.HotwordPatchApplyStatus
import com.sena.promptpet.ime.HotwordTier
import com.sena.promptpet.ime.ImeHostScene
import com.sena.promptpet.ime.ImePrivacyAndSceneGuard
import com.sena.promptpet.ime.SenaHotwordOverlayEngine
import com.sena.promptpet.ime.SenaPersonalLexiconStore
import com.sena.promptpet.ime.SenaPinyinImeEngine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class SenaImeV8HotwordEngineTest {

    @Test
    fun aiPromptSceneRoutingAndBuiltinHotwordsRecallAcrossFullPrefixJianpinT9AndLattice() {
        assertEquals(ImeHostScene.AI_PROMPT, ImePrivacyAndSceneGuard.resolveHostScene("com.deepseek.chat"))
        assertEquals(ImeHostScene.AI_PROMPT, ImePrivacyAndSceneGuard.resolveHostScene("com.larus.nova"))
        assertEquals(ImeHostScene.AI_PROMPT, ImePrivacyAndSceneGuard.resolveHostScene("com.openai.chatgpt"))
        assertEquals(ImeHostScene.CODE_NOTES, ImePrivacyAndSceneGuard.resolveHostScene("com.termux"))
        assertEquals(ImeHostScene.IM_SOCIAL, ImePrivacyAndSceneGuard.resolveHostScene("com.tencent.mm"))
        assertEquals(ImeHostScene.WORK_OFFICE, ImePrivacyAndSceneGuard.resolveHostScene("com.ss.android.lark"))

        val baseTs = SenaHotwordOverlayEngine.DEFAULT_BUILTIN_PUBLISHED_AT_MS + 3_600_000L
        val hotEngine = SenaHotwordOverlayEngine(defaultAnchorNowMs = SenaHotwordOverlayEngine.DEFAULT_BUILTIN_PUBLISHED_AT_MS)
        val store = SenaPersonalLexiconStore()
        val engine = SenaPinyinImeEngine(personalStore = store, hotwordEngine = hotEngine)
        engine.activeScene = ImeHostScene.AI_PROMPT
        // Sync synthetic clock to baseline window
        engine.recordUserSelection("提示词", nowMs = baseTs, wasExplicitChoice = false, spacedPinyin = "ti'shi'ci")
        engine.clearRecentContext()

        // 1. Exact Full Pinyin & Prefix & Jianpin & T9 for AI_PROMPT / Evergreen hotwords
        for ((query, expected) in listOf(
            "zhinengti" to "智能体",
            "zhinengt" to "智能体",
            "shendusikao" to "深度思考",
            "shendus" to "深度思考",
            "siweilian" to "思维链",
            "shoukuanma" to "收款码",
        )) {
            engine.clear()
            for (ch in query) engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
            val top3 = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.take(3).map { it.text }
            assertTrue("Expected '$expected' in Top-3 for '$query', got $top3", top3.contains(expected))
        }

        // Jianpin "znt" -> "智能体"
        engine.clear()
        for (ch in "znt") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val jianTop5 = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.take(5).map { it.text }
        assertTrue("Expected '智能体' in Jianpin 'znt' Top-5, got $jianTop5", jianTop5.contains("智能体"))

        // 9-Key T9 "944636484" (`zhi'neng'ti`) -> "智能体"
        engine.clear()
        for (ch in "944636484") engine.appendKey(ch, ImeKeyboardLayout.T9_PINYIN)
        val t9Top3 = engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN).candidates.take(3).map { it.text }
        assertTrue("Expected '智能体' in T9 '944636484' Top-3, got $t9Top3", t9Top3.contains("智能体"))

        // Continuous multi-word Word-Lattice sentence containing hotword ("xianzaiyongzhinengti" -> "现在用智能体")
        engine.clear()
        for (ch in "xianzaiyongzhinengti") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val sentSnap = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("现在用智能体", sentSnap.candidates.first().text)
    }

    @Test
    fun fourHardAdmissionGatesRejectSingleCharTraditionalSpamLowPmiPrivacyAndLowKAnonymity() {
        val ts = 1_765_400_000_000L

        // Gate 1: Word length (reject single-char & >6-char)
        assertEquals(
            HotwordAdmissionRejectReason.INVALID_WORD_LENGTH,
            SenaHotwordOverlayEngine.validateAdmission("爱", "ai", HotwordTier.TRENDING_BURST, 100, 2000, 85, 1000, ts, ImeHostScene.GENERAL).rejectReason,
        )
        assertEquals(
            HotwordAdmissionRejectReason.INVALID_WORD_LENGTH,
            SenaHotwordOverlayEngine.validateAdmission("这是一个超长句子词", "zhe'shi'yi'ge'chao'chang'ju'zi'ci", HotwordTier.TRENDING_BURST, 100, 2000, 85, 1000, ts, ImeHostScene.GENERAL).rejectReason,
        )

        // Gate 2: Traditional / vulgar / non-CJK character rejection
        assertEquals(
            HotwordAdmissionRejectReason.NON_STANDARD_SIMPLIFIED_CJK,
            SenaHotwordOverlayEngine.validateAdmission("顯眼包", "xian'yan'bao", HotwordTier.TRENDING_BURST, 100, 2000, 85, 1000, ts, ImeHostScene.IM_SOCIAL).rejectReason,
        )
        assertEquals(
            HotwordAdmissionRejectReason.NON_STANDARD_SIMPLIFIED_CJK,
            SenaHotwordOverlayEngine.validateAdmission("體系课", "ti'xi'ke", HotwordTier.TRENDING_BURST, 100, 2000, 85, 1000, ts, ImeHostScene.WORK_OFFICE).rejectReason,
        )

        // Gate 3: Sensitive / privacy / illegal spam blacklist
        assertEquals(
            HotwordAdmissionRejectReason.SENSITIVE_OR_PRIVACY_PATTERN,
            SenaHotwordOverlayEngine.validateAdmission("手机13812", "shou'ji'yi'san'ba", HotwordTier.TRENDING_BURST, 100, 2000, 85, 1000, ts, ImeHostScene.GENERAL).rejectReason,
        )
        assertEquals(
            HotwordAdmissionRejectReason.SENSITIVE_OR_PRIVACY_PATTERN,
            SenaHotwordOverlayEngine.validateAdmission("博彩平台", "bo'cai'ping'tai", HotwordTier.TRENDING_BURST, 100, 2000, 85, 1000, ts, ImeHostScene.GENERAL).rejectReason,
        )

        // Gate 4: Repetition noise, stop-particle low-PMI pseudo-words, & k-anonymity threshold
        assertEquals(
            HotwordAdmissionRejectReason.SPAM_REPETITION_NOISE,
            SenaHotwordOverlayEngine.validateAdmission("哈哈哈哈", "ha'ha'ha'ha", HotwordTier.TRENDING_BURST, 100, 2000, 85, 1000, ts, ImeHostScene.IM_SOCIAL).rejectReason,
        )
        assertEquals(
            HotwordAdmissionRejectReason.LOW_COHESION_PMI,
            SenaHotwordOverlayEngine.validateAdmission("的了", "de'le", HotwordTier.TRENDING_BURST, 100, 2000, 35, 1000, ts, ImeHostScene.GENERAL).rejectReason,
        )
        assertEquals(
            HotwordAdmissionRejectReason.INSUFFICIENT_DEVICE_K_ANONYMITY,
            SenaHotwordOverlayEngine.validateAdmission("小众刷榜", "xiao'zhong'shua'bang", HotwordTier.TRENDING_BURST, 100, 2000, 85, 42, ts, ImeHostScene.IM_SOCIAL, minKAnonymity = 500).rejectReason,
        )
        assertEquals(
            HotwordAdmissionRejectReason.INVALID_PINYIN_SYLLABLES,
            SenaHotwordOverlayEngine.validateAdmission("智能体", "zhi'neng", HotwordTier.EVERGREEN_COLLOQUIAL, 2000, 800, 85, 1000, ts, ImeHostScene.AI_PROMPT).rejectReason,
        )
    }

    @Test
    fun coreHomophoneSlot1ProtectionLockPreventsBurstHijackUntilUserExplicitlyConfirms() {
        val pubTs = 1_765_400_000_000L
        val hotEngine = SenaHotwordOverlayEngine(defaultAnchorNowMs = pubTs)
        val store = SenaPersonalLexiconStore()
        val engine = SenaPinyinImeEngine(personalStore = store, hotwordEngine = hotEngine)
        engine.activeScene = ImeHostScene.IM_SOCIAL

        // Inject extreme burst homophone "时鉴" (`shi'jian`) and "收稻" (`shou'dao`) via signed OTA patch
        val signedPatch = SenaHotwordOverlayEngine.buildSignedPatchPayload(
            version = "ota-20261210-burst",
            publishedAtMs = pubTs,
            tsvBodyLines = listOf(
                "H\t时鉴\tshi'jian\tburst\t3500\t4000\t90\t5000\tIM_SOCIAL",
                "H\t收稻\tshou'dao\tburst\t3500\t4000\t90\t5000\tIM_SOCIAL",
            ),
        )
        assertEquals(HotwordPatchApplyStatus.APPLIED_OK, hotEngine.applyHotPatchPayload(signedPatch, persistToDisk = false))
        engine.recordUserSelection("你好", nowMs = pubTs + 1_000L, wasExplicitChoice = false, spacedPinyin = "ni'hao")
        engine.clearRecentContext()

        // 1. Core word "时间" (`shi'jian`, wt=7480) MUST hold Slot-1 on both 26-Key and T9 ("热词不夺魁"!)
        for (ch in "shijian") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val shijianCands = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.take(4).map { it.text }
        assertEquals("Core word '时间' must stay protected at Slot-1!", "时间", shijianCands[0])
        assertTrue("Burst hotword '时鉴' should appear in first screen Slot 2..4, got $shijianCands", shijianCands.drop(1).contains("时鉴"))

        engine.clear()
        for (ch in "7445426") engine.appendKey(ch, ImeKeyboardLayout.T9_PINYIN)
        val t9Shijian = engine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN).candidates.take(4).map { it.text }
        assertEquals("Core word '时间' must stay protected at T9 Slot-1!", "时间", t9Shijian[0])
        assertTrue(t9Shijian.drop(1).contains("时鉴"))

        // 2. Once user explicitly picks "时鉴" from non-Slot-1, Slot-1 lock unlocks for that user!
        engine.clear()
        for (ch in "shijian") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        val snapBeforePick = engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN)
        val burstIdx = snapBeforePick.candidates.indexOfFirst { it.text == "时鉴" }
        assertTrue(burstIdx >= 1)
        engine.chooseCandidate(burstIdx, ImeKeyboardLayout.QWERTY_PINYIN, nowMs = pubTs + 5_000L)

        for (ch in "shijian") engine.appendKey(ch, ImeKeyboardLayout.QWERTY_PINYIN)
        assertEquals("After user explicitly selects '时鉴', it unlocks Slot-1!", "时鉴", engine.decodeCurrent(ImeKeyboardLayout.QWERTY_PINYIN).candidates.first().text)
    }

    @Test
    fun dualTrackTimeDecaySceneSuppressionLocalCtrHibernationAndCrc32RollbackHold() {
        val tmpDir = Files.createTempDirectory("sena_hotword_v8_test").toFile()
        try {
            val pFile = File(tmpDir, "ime_hotword_patch_v1.tsv")
            val bFile = File(tmpDir, "ime_hotword_patch_v1.tsv.bak")
            val pubTs = 1_765_400_000_000L
            val hotEngine = SenaHotwordOverlayEngine(primaryPatchFile = pFile, backupPatchFile = bFile, defaultAnchorNowMs = pubTs)

            // 1. Scene suppression: IM_SOCIAL trending slang ("显眼包") is strongly suppressed (0.22x -> null/below gate) in WORK_OFFICE
            val xianYanEntry = hotEngine.snapshot().byWord.getValue("显眼包")
            val imHit = hotEngine.evaluateEntry(xianYanEntry, ImeHostScene.IM_SOCIAL, pubTs + 60_000L)
            val workHit = hotEngine.evaluateEntry(xianYanEntry, ImeHostScene.WORK_OFFICE, pubTs + 60_000L)
            assertNotNull("Expected '显眼包' active in IM_SOCIAL", imHit)
            assertTrue(
                "Expected '显眼包' heavily suppressed or gated out in WORK_OFFICE",
                workHit == null || workHit.dynamicWeight * 3 < imHit!!.dynamicWeight,
            )

            // 2. Dual-track exponential decay: after +60 days, pure TRENDING_BURST fades out while EVERGREEN_COLLOQUIAL stays active
            val sixtyDaysLater = pubTs + 60L * 86_400_000L
            assertNull(
                "Trending burst '显眼包' must auto-decay below gate after 60 days without manual cleanup",
                hotEngine.evaluateEntry(xianYanEntry, ImeHostScene.IM_SOCIAL, sixtyDaysLater),
            )
            val evergreenAi = hotEngine.snapshot().byWord.getValue("智能体")
            assertNotNull(
                "Evergreen '智能体' (tau_long=180d) must remain active after 60 days",
                hotEngine.evaluateEntry(evergreenAi, ImeHostScene.AI_PROMPT, sixtyDaysLater),
            )

            // 3. Local Bayesian CTR & 3-second Backspace self-healing hibernation (zero cloud upload)
            val banWeiEntry = hotEngine.snapshot().byWord.getValue("班味")
            assertNotNull(hotEngine.evaluateEntry(banWeiEntry, ImeHostScene.IM_SOCIAL, pubTs + 10_000L))
            // 10 first-screen exposures where user always picks another word -> auto-hibernates locally!
            repeat(10) { step ->
                hotEngine.recordFirstScreenFeedback(
                    firstScreenWords = listOf("班委", "班味"),
                    chosenWord = "班委",
                    incognitoReadOnly = false,
                    nowMs = pubTs + 20_000L + step * 500L,
                )
            }
            assertNull(
                "Hotword ignored 10 times in first screen must locally hibernate",
                hotEngine.evaluateEntry(banWeiEntry, ImeHostScene.IM_SOCIAL, pubTs + 30_000L),
            )

            // Two 3-second Backspace rollbacks also hibernate an unwanted hotword
            val yingKongEntry = hotEngine.snapshot().byWord.getValue("硬控")
            repeat(2) { idx ->
                val tCommit = pubTs + 50_000L + idx * 5_000L
                hotEngine.recordFirstScreenFeedback(listOf("硬控"), "硬控", incognitoReadOnly = false, nowMs = tCommit)
                assertTrue(hotEngine.recordImmediateBackspaceRollback(incognitoReadOnly = false, nowMs = tCommit + 1_200L))
            }
            assertNull(
                "Hotword rolled back twice within 3s must locally hibernate",
                hotEngine.evaluateEntry(yingKongEntry, ImeHostScene.IM_SOCIAL, pubTs + 65_000L),
            )

            // 4. Dual-file CRC32 OTA persistence, corrupt primary -> .bak recovery, & instant poison-pack rollback
            val otaV1 = SenaHotwordOverlayEngine.buildSignedPatchPayload(
                version = "ota-v1",
                publishedAtMs = pubTs,
                tsvBodyLines = listOf("H\t具身智能\tju'shen'zhi'neng\tevergreen\t2400\t1500\t88\t3000\tAI_PROMPT"),
            )
            assertEquals(HotwordPatchApplyStatus.APPLIED_OK, hotEngine.applyHotPatchPayload(otaV1, persistToDisk = true))
            assertTrue(pFile.isFile)
            assertTrue(hotEngine.snapshot().byWord.containsKey("具身智能"))

            val otaV2 = SenaHotwordOverlayEngine.buildSignedPatchPayload(
                version = "ota-v2",
                publishedAtMs = pubTs + 1000L,
                tsvBodyLines = listOf("H\t世界模型\tshi'jie'mo'xing\tevergreen\t2300\t1400\t86\t2800\tAI_PROMPT"),
            )
            assertEquals(HotwordPatchApplyStatus.APPLIED_OK, hotEngine.applyHotPatchPayload(otaV2, persistToDisk = true))
            assertTrue(bFile.isFile)

            // Tampered CRC32 payload is rejected without corrupting active pack
            val tampered = otaV2.replace("世界模型", "篡改词条")
            assertEquals(HotwordPatchApplyStatus.REJECTED_BAD_HEADER_OR_CRC, hotEngine.applyHotPatchPayload(tampered, persistToDisk = true))
            assertEquals("ota-v2", hotEngine.packVersion)

            // Corrupt primary file on disk -> new engine instance self-heals from .bak ("ota-v1")
            pFile.writeText("SENA_HOTWORD_V1|corrupt|123|deadbeef|1\nCORRUPT", Charsets.UTF_8)
            val recoveredEngine = SenaHotwordOverlayEngine(primaryPatchFile = pFile, backupPatchFile = bFile, defaultAnchorNowMs = pubTs)
            assertEquals("RECOVERED_FROM_BACKUP", recoveredEngine.loadFromDiskWithSelfHealing(pubTs))
            assertEquals("ota-v1", recoveredEngine.packVersion)
            assertTrue(recoveredEngine.snapshot().byWord.containsKey("具身智能"))

            // 1-call poison-pack rollback restores verified built-in baseline immediately
            recoveredEngine.rollbackToBuiltinPack(pubTs)
            assertEquals("FALLBACK_ROLLBACK", recoveredEngine.packSource)
            assertFalse(pFile.exists())
            assertTrue(recoveredEngine.snapshot().byWord.containsKey("智能体"))
        } finally {
            tmpDir.deleteRecursively()
        }
    }
}
