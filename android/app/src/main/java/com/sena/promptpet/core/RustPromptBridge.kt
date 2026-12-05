package com.sena.promptpet.core

import org.json.JSONObject

/**
 * JNI wrapper over `libsena_mobile_core.so` (`src-mobile-core`).
 * Uses standard UTF-8 `ByteArray` across the JNI boundary so 4-byte Emojis (`⭐`, `🦊`) and CJK
 * text never suffer Modified-UTF-8 surrogate mangling.
 */
object RustPromptBridge {
    val isLoaded: Boolean = try {
        System.loadLibrary("sena_mobile_core")
        true
    } catch (_: Throwable) {
        false
    }

    @JvmStatic
    external fun nativeEngineVersionBytes(): ByteArray

    @JvmStatic
    external fun nativePreprocessDraftBytes(reqBytes: ByteArray): ByteArray

    @JvmStatic
    external fun nativeTestConnectionBytes(reqBytes: ByteArray): ByteArray

    @JvmStatic
    external fun nativeOptimizePromptBytes(reqBytes: ByteArray): ByteArray

    fun preprocessDraft(rawInput: String, triageMode: String, uiLocale: String): JSONObject? {
        if (!isLoaded) return null
        return try {
            val req = JSONObject()
                .put("rawInput", rawInput)
                .put("triageMode", triageMode)
                .put("uiLocale", uiLocale)
                .toString()
            val outBytes = nativePreprocessDraftBytes(req.toByteArray(Charsets.UTF_8))
            JSONObject(outBytes.toString(Charsets.UTF_8))
        } catch (_: Throwable) {
            null
        }
    }

    fun optimizePromptBlocking(reqJson: String): JSONObject? {
        if (!isLoaded) return null
        return try {
            val outBytes = nativeOptimizePromptBytes(reqJson.toByteArray(Charsets.UTF_8))
            JSONObject(outBytes.toString(Charsets.UTF_8))
        } catch (_: Throwable) {
            null
        }
    }
}
