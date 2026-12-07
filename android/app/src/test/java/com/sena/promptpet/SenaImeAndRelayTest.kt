package com.sena.promptpet

import com.sena.promptpet.core.ImeKeyboardLayout
import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.RelayExhaustionKind
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.core.SyncedConfig
import com.sena.promptpet.ime.SenaPinyinImeEngine
import com.sena.promptpet.ime.SenaWallClingController
import com.sena.promptpet.ime.WallClingState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SenaImeAndRelayTest {

    @Test
    fun fullPinyinJianpinT9AndXiaoheShuangpinDecodeAccurateChineseCandidates() {
        val engine = SenaPinyinImeEngine()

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
    fun wallClingStateMachineRestrictsToClingClipsAndEnforcesTenSecondSuggestWithAutoMute() {
        val ctrl = SenaWallClingController()
        var now = 1_000L

        assertEquals(WallClingState.CLING_ENTER, ctrl.onWindowShown("com.tencent.mm", now))
        now += 350L
        assertEquals(WallClingState.CLING_LISTENING, ctrl.onEnterClipFinished(now))

        // Verify 2s listen -> 6s rest -> 20s 0fps dormant freeze when draft is empty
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

        // Verify 3 ignored 10-second suggestions auto-mute the host app for 30 minutes
        for (round in 1..3) {
            now += 30_000L
            ctrl.onKeystroke(now)
            val draft = "帮我设计第${round}版高并发微服务订单幂等防重架构方案"
            // Composing Pinyin blocks premature suggestion
            assertEquals(
                WallClingState.CLING_TYPING,
                ctrl.onIdleTick(now + 11_000L, draft, isComposingPinyin = true, false, true, false)
            )
            // Once committed and idle >= 10s -> CLING_SUGGEST_READY
            now += 11_000L
            assertEquals(
                WallClingState.CLING_SUGGEST_READY,
                ctrl.onIdleTick(now + 10_500L, draft, isComposingPinyin = false, false, true, false)
            )
            // Continuing to type dismisses in 0ms and counts an ignore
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

        // Verify all 5 v2.2.0 skins (including patissier) round-trip cleanly
        assertEquals(5, SenaNativePrefs.SKINS_CATALOG.size)
        val cfg = SyncedConfig(
            skin = "patissier",
            providerMode = "official_relay",
            officialRelayUrl = prodRelay,
            imeLayout = ImeKeyboardLayout.T9_PINYIN.wireValue,
        )
        val decoded = SenaNativePrefs.decodeConfigJson(SenaNativePrefs.encodeConfigJson(cfg))
        assertEquals("patissier", decoded.skin)
        assertEquals("official_relay", decoded.providerMode)
        assertEquals(prodRelay, decoded.officialRelayUrl)
        assertEquals("t9_pinyin", decoded.imeLayout)
    }
}
