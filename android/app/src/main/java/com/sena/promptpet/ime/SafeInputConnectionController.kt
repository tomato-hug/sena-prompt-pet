package com.sena.promptpet.ime

import android.text.InputType
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.ExtractedTextRequest
import android.view.inputmethod.InputConnection
import java.util.concurrent.atomic.AtomicLong

data class InputFieldSnapshot(
    val sessionToken: Long,
    val packageName: String,
    val fieldId: Int,
    val fullText: String,
    val selectedText: String,
    val isSelectionOnly: Boolean,
    val isTruncated: Boolean,
)

sealed interface WriteBackOutcome {
    data object ReplacedInPlace : WriteBackOutcome
    data object SessionChangedFallbackToClipboard : WriteBackOutcome
    data object TruncatedFallbackToClipboard : WriteBackOutcome
    data object ConnectionFailedFallbackToClipboard : WriteBackOutcome
}

/**
 * Atomic InputConnection transaction manager & 8-second lossless `OriginalTextVault`
 * inspired by FlorisBoard's EditorInstance state machine.
 *
 * Guarantees:
 * 1. Never reads or modifies password, PIN, web-password, or terminal PTY editors.
 * 2. Flushes uncommitted Pinyin composing spans cleanly before capturing snapshots.
 * 3. Validates monotonic `sessionToken` before paste-back so switching chat windows
 *    during a 2-second SSE stream can NEVER overwrite the wrong input box.
 * 4. Preserves an 8-second lossless undo snapshot bound strictly to the same editor token.
 */
class SafeInputConnectionController(
    private val clockMs: () -> Long = { System.currentTimeMillis() },
) {
    companion object {
        const val MAX_SIDE_CHARS = 8_000
        const val UNDO_WINDOW_MS = 8_000L

        private val TERMINAL_PACKAGES = setOf(
            "com.termux",
            "jackpal.androidterm",
            "com.sonelli.juicessh",
            "com.offsec.nethunter",
        )
    }

    private data class UndoVault(
        val sessionToken: Long,
        val originalFullText: String,
        val expiresAtMs: Long,
    )

    private val seq = AtomicLong(1L)

    @Volatile
    var activeSessionToken: Long = 0L
        private set

    @Volatile
    var activePackageName: String = ""
        private set

    @Volatile
    var activeFieldId: Int = 0
        private set

    @Volatile
    var isProtectedField: Boolean = false
        private set

    @Volatile
    private var undoVault: UndoVault? = null

    fun onStartEditorSession(info: EditorInfo?): Long {
        val next = seq.incrementAndGet()
        activeSessionToken = next
        activePackageName = info?.packageName.orEmpty()
        activeFieldId = info?.fieldId ?: 0
        isProtectedField = isPasswordOrTerminalEditor(info)
        undoVault = null
        return next
    }

    fun onFinishEditorSession() {
        activeSessionToken = seq.incrementAndGet()
        undoVault = null
    }

    fun canUndoNow(): Boolean {
        val v = undoVault ?: return false
        return v.sessionToken == activeSessionToken && clockMs() < v.expiresAtMs
    }

    fun clearUndoVault() {
        undoVault = null
    }

    fun peekCurrentDraftForIdleCheck(ic: InputConnection?): String {
        if (isProtectedField || ic == null) return ""
        return try {
            val extracted = ic.getExtractedText(ExtractedTextRequest(), 0)
            if (extracted?.text != null) {
                extracted.text.toString()
            } else {
                val before = ic.getTextBeforeCursor(600, 0)?.toString().orEmpty()
                val after = ic.getTextAfterCursor(200, 0)?.toString().orEmpty()
                before + after
            }
        } catch (_: Throwable) {
            ""
        }
    }

    /**
     * Flushes any pending Pinyin composition first, then captures a thread-safe editor snapshot.
     */
    fun captureSnapshotForOptimization(
        ic: InputConnection?,
        flushPendingComposing: (() -> Unit)? = null,
    ): InputFieldSnapshot? {
        if (isProtectedField || ic == null) return null
        val token = activeSessionToken
        return try {
            flushPendingComposing?.invoke()
            ic.finishComposingText()

            val selected = ic.getSelectedText(0)?.toString().orEmpty()
            val extracted = ic.getExtractedText(ExtractedTextRequest(), 0)
            if (extracted?.text != null) {
                val full = extracted.text.toString()
                InputFieldSnapshot(
                    sessionToken = token,
                    packageName = activePackageName,
                    fieldId = activeFieldId,
                    fullText = full,
                    selectedText = selected,
                    isSelectionOnly = selected.trim().length >= 2 && selected.length < full.length,
                    isTruncated = false,
                )
            } else {
                val before = ic.getTextBeforeCursor(MAX_SIDE_CHARS + 1, 0)?.toString().orEmpty()
                val after = ic.getTextAfterCursor(MAX_SIDE_CHARS + 1, 0)?.toString().orEmpty()
                val truncated = before.length > MAX_SIDE_CHARS || after.length > MAX_SIDE_CHARS
                val merged = before.takeLast(MAX_SIDE_CHARS) + selected + after.take(MAX_SIDE_CHARS)
                InputFieldSnapshot(
                    sessionToken = token,
                    packageName = activePackageName,
                    fieldId = activeFieldId,
                    fullText = merged,
                    selectedText = selected,
                    isSelectionOnly = selected.trim().length >= 2,
                    isTruncated = truncated,
                )
            }
        } catch (_: Throwable) {
            null
        }
    }

    fun writeOptimizedPromptAtomically(
        ic: InputConnection?,
        snapshot: InputFieldSnapshot,
        optimizedText: String,
    ): WriteBackOutcome {
        if (isProtectedField || snapshot.sessionToken != activeSessionToken) {
            return WriteBackOutcome.SessionChangedFallbackToClipboard
        }
        if (ic == null) {
            return WriteBackOutcome.ConnectionFailedFallbackToClipboard
        }
        if (snapshot.isTruncated && !snapshot.isSelectionOnly) {
            return WriteBackOutcome.TruncatedFallbackToClipboard
        }

        return try {
            ic.beginBatchEdit()
            try {
                ic.finishComposingText()
                if (snapshot.isSelectionOnly) {
                    // Replace only the user's highlighted selection
                    ic.commitText(optimizedText, 1)
                } else {
                    val extracted = ic.getExtractedText(ExtractedTextRequest(), 0)
                    if (extracted?.text != null) {
                        ic.setSelection(0, extracted.text.length)
                        ic.commitText(optimizedText, 1)
                    } else {
                        val beforeLen = ic.getTextBeforeCursor(MAX_SIDE_CHARS, 0)?.length ?: 0
                        val afterLen = ic.getTextAfterCursor(MAX_SIDE_CHARS, 0)?.length ?: 0
                        ic.deleteSurroundingText(beforeLen, afterLen)
                        ic.commitText(optimizedText, 1)
                    }
                }
            } finally {
                ic.endBatchEdit()
            }

            if (!snapshot.isSelectionOnly) {
                undoVault = UndoVault(
                    sessionToken = snapshot.sessionToken,
                    originalFullText = snapshot.fullText,
                    expiresAtMs = clockMs() + UNDO_WINDOW_MS,
                )
            }
            WriteBackOutcome.ReplacedInPlace
        } catch (_: Throwable) {
            WriteBackOutcome.ConnectionFailedFallbackToClipboard
        }
    }

    fun performLosslessUndo(ic: InputConnection?): Boolean {
        val vault = undoVault ?: return false
        if (isProtectedField || vault.sessionToken != activeSessionToken || clockMs() >= vault.expiresAtMs) {
            undoVault = null
            return false
        }
        if (ic == null) return false

        return try {
            ic.beginBatchEdit()
            try {
                ic.finishComposingText()
                val extracted = ic.getExtractedText(ExtractedTextRequest(), 0)
                if (extracted?.text != null) {
                    ic.setSelection(0, extracted.text.length)
                    ic.commitText(vault.originalFullText, 1)
                } else {
                    val beforeLen = ic.getTextBeforeCursor(MAX_SIDE_CHARS, 0)?.length ?: 0
                    val afterLen = ic.getTextAfterCursor(MAX_SIDE_CHARS, 0)?.length ?: 0
                    ic.deleteSurroundingText(beforeLen, afterLen)
                    ic.commitText(vault.originalFullText, 1)
                }
            } finally {
                ic.endBatchEdit()
            }
            undoVault = null
            true
        } catch (_: Throwable) {
            false
        }
    }

    fun saveManualUndoSnapshot(currentText: String) {
        if (isProtectedField || currentText.isBlank()) return
        undoVault = UndoVault(
            sessionToken = activeSessionToken,
            originalFullText = currentText,
            expiresAtMs = clockMs() + UNDO_WINDOW_MS,
        )
    }

    companion object Helpers {
        fun isPasswordOrTerminalEditor(info: EditorInfo?): Boolean {
            if (info == null) return false
            if (info.packageName in TERMINAL_PACKAGES) return true
            val inputType = info.inputType
            if (inputType == InputType.TYPE_NULL) return false
            val cls = inputType and InputType.TYPE_MASK_CLASS
            val variation = inputType and InputType.TYPE_MASK_VARIATION
            if (cls == InputType.TYPE_CLASS_TEXT) {
                if (variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
                    variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD ||
                    variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                ) {
                    return true
                }
            } else if (cls == InputType.TYPE_CLASS_NUMBER &&
                variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD
            ) {
                return true
            }
            return (info.imeOptions and EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING) != 0 &&
                variation == InputType.TYPE_TEXT_VARIATION_PASSWORD
        }
    }
}
