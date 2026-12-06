package com.sena.promptpet

import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.core.SenaTactileAudioEngine
import com.sena.promptpet.core.SyncedConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class TactileAudioEngineTest {

    @Test
    fun pebbleSynthesisProducesClickFreeBoundedModalWaveform() {
        for (idx in SenaTactileAudioEngine.PEBBLE_PITCH_FACTORS.indices) {
            val factor = SenaTactileAudioEngine.PEBBLE_PITCH_FACTORS[idx]
            val pcm = SenaTactileAudioEngine.synthesizePebblePcm16(
                pitchFactor = factor,
                seed = 1009 + idx * 7919
            )
            // ~36 ms @ 24 kHz = 864 samples
            assertEquals(864, pcm.size)
            // Zero-crossing click-free endpoints
            assertEquals(0.toShort(), pcm.first())
            assertEquals(0.toShort(), pcm.last())

            var peak = 0
            for (s in pcm) {
                val av = abs(s.toInt())
                if (av > peak) peak = av
            }
            assertTrue("Expected audible modal peak, got $peak", peak in 20000..32767)
        }
    }

    @Test
    fun pebbleVariantSelectionNeverRepeatsLastTwoIndices() {
        var last = -1
        var secondLast = -1
        for (step in 0 until 80) {
            val next = SenaTactileAudioEngine.selectNextPebbleVariant(
                lastIdx = last,
                secondLastIdx = secondLast,
                rawRandom = step * 2654435761L.toInt()
            )
            assertTrue(next in SenaTactileAudioEngine.PEBBLE_PITCH_FACTORS.indices)
            if (last >= 0) assertNotEquals(last, next)
            if (secondLast >= 0) assertNotEquals(secondLast, next)
            secondLast = last
            last = next
        }
    }

    @Test
    fun musicBoxSynthesisAndRepertoireSteppingFollowDesktopMotifs() {
        // Fur Elise opening motif: E5 (76), D#5 (75), E5 (76), D#5 (75), E5 (76), B4 (71)
        val expectedOpening = listOf(76, 75, 76, 75, 76, 71)
        val actualOpening = (0 until 6).map { idx ->
            SenaTactileAudioEngine.stepMusicBoxNote("fur_elise", idx)
        }
        assertEquals(expectedOpening, actualOpening)

        // Sub-60 MIDI notes fold up cleanly into crystal music-box register (>= 60)
        assertEquals(64, SenaTactileAudioEngine.foldMusicBoxMidi(52))

        val notePcm = SenaTactileAudioEngine.synthesizeMusicBoxNotePcm16(76)
        assertTrue(notePcm.size > 4000)
        assertEquals(0.toShort(), notePcm.first())
        assertEquals(0.toShort(), notePcm.last())
        val maxAmp = notePcm.maxOf { abs(it.toInt()) }
        assertTrue("Expected crisp music-box amplitude, got $maxAmp", maxAmp in 18000..32767)

        val chimePcm = SenaTactileAudioEngine.synthesizeSuccessChimePcm16("music_box")
        assertEquals(0.toShort(), chimePcm.first())
        assertEquals(0.toShort(), chimePcm.last())
        assertTrue(chimePcm.maxOf { abs(it.toInt()) } > 15000)
    }

    @Test
    fun syncedConfigRoundTripsTactileAndSoundSettingsCleanly() {
        // Cycle helper: pebble -> music_box -> off -> pebble
        assertEquals("music_box", SenaNativePrefs.cycleTypingSoundMode("pebble"))
        assertEquals("off", SenaNativePrefs.cycleTypingSoundMode("music_box"))
        assertEquals("pebble", SenaNativePrefs.cycleTypingSoundMode("off"))

        val original = SyncedConfig(
            locale = "zh-CN",
            skin = "jinli",
            providerMode = "deepseek",
            apiBaseUrl = "https://api.deepseek.com",
            modelName = "deepseek-chat",
            apiKey = "sk-test-local",
            triageMode = "auto",
            defaultThinkingMode = "direct",
            customRoles = emptyList(),
            hapticEnabled = false,
            typingSoundMode = "music_box",
            soundVolume = 0.75f,
            musicBoxPiece = "canon_in_d",
        )
        val json = SenaNativePrefs.encodeConfigJson(original)
        val decoded = SenaNativePrefs.decodeConfigJson(json)

        assertEquals(false, decoded.hapticEnabled)
        assertEquals("music_box", decoded.typingSoundMode)
        assertEquals(0.75f, decoded.soundVolume, 0.01f)
        assertEquals("canon_in_d", decoded.musicBoxPiece)
    }
}
