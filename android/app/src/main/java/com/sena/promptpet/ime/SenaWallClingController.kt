package com.sena.promptpet.ime

/**
 * Pure deterministic 7-state Wall-Cling (peeking) state machine & 10-second idle suggestion
 * tracker for Sena Input Method.
 *
 * Strictly retains ONLY wall-cling clips (`peeking_start`, `peeking_loop`, `peeking_listen_loop`,
 * `peeking_rest_loop`, `peeking_magic_loop`), omitting all desktop standing/walking/dancing clips.
 * Zero Android UI dependency so 100% of state transitions & anti-annoyance gates run in fast JVM tests.
 */
enum class WallClingState(
    val clipFileName: String,
    val fps: Int,
    val loop: Boolean,
) {
    HIDDEN("", fps = 0, loop = false),
    CLING_ENTER("peeking_start.webp", fps = 24, loop = false),
    CLING_TYPING("peeking_loop.webp", fps = 12, loop = true),
    CLING_LISTENING("peeking_listen_loop.webp", fps = 8, loop = true),
    CLING_SUGGEST_READY("peeking_listen_loop.webp", fps = 10, loop = true),
    CLING_RESTING("peeking_rest_loop.webp", fps = 6, loop = true),
    CLING_DORMANT_STILL("peeking_rest_loop.webp", fps = 0, loop = false),
    CLING_CASTING("peeking_magic_loop.webp", fps = 18, loop = true),
    CLING_FEEDBACK("peeking_magic_loop.webp", fps = 18, loop = false),
}

class SenaWallClingController {
    companion object {
        const val LISTEN_IDLE_MS = 2_000L
        const val REST_IDLE_MS = 6_000L
        const val SUGGEST_IDLE_MS = 10_000L
        const val DORMANT_STILL_IDLE_MS = 20_000L
        const val FEEDBACK_DURATION_MS = 650L
        const val SUGGEST_EXPIRE_MS = 18_000L
        const val MIN_SUGGEST_CHARS = 10
        const val MAX_IGNORES_BEFORE_MUTE = 3
        const val APP_MUTE_COOLDOWN_MS = 30 * 60 * 1_000L
    }

    var state: WallClingState = WallClingState.HIDDEN
        private set

    private var lastKeystrokeAtMs: Long = 0L
    private var stateEnteredAtMs: Long = 0L
    private var sessionEdited: Boolean = false
    private var activePackage: String = ""

    private val promptedTextHashes = HashSet<Int>()
    private val ignoredStreakByApp = HashMap<String, Int>()
    private val mutedAppUntilMs = HashMap<String, Long>()

    fun onWindowShown(packageName: String, nowMs: Long): WallClingState {
        activePackage = packageName
        sessionEdited = false
        lastKeystrokeAtMs = nowMs
        return transitionTo(WallClingState.CLING_ENTER, nowMs)
    }

    fun onEnterClipFinished(nowMs: Long): WallClingState {
        if (state == WallClingState.CLING_ENTER) {
            return transitionTo(WallClingState.CLING_LISTENING, nowMs)
        }
        return state
    }

    fun onWindowHidden(nowMs: Long): WallClingState {
        sessionEdited = false
        return transitionTo(WallClingState.HIDDEN, nowMs)
    }

    /**
     * Triggered on every user key tap inside Sena IME:
     * - Immediately dismisses `CLING_SUGGEST_READY` in 0ms;
     * - Auto-mutes suggestions for the current app for 30 minutes after 3 consecutive ignores.
     */
    fun onKeystroke(nowMs: Long): WallClingState {
        if (state == WallClingState.HIDDEN || state == WallClingState.CLING_CASTING) {
            return state
        }
        lastKeystrokeAtMs = nowMs
        sessionEdited = true

        if (state == WallClingState.CLING_SUGGEST_READY) {
            recordIgnoredSuggestion(nowMs)
        }
        return transitionTo(WallClingState.CLING_TYPING, nowMs)
    }

    fun onStartCasting(nowMs: Long): WallClingState {
        if (state == WallClingState.HIDDEN) return state
        if (activePackage.isNotEmpty()) {
            ignoredStreakByApp.remove(activePackage)
        }
        sessionEdited = false
        return transitionTo(WallClingState.CLING_CASTING, nowMs)
    }

    fun onCastSucceeded(optimizedText: String, nowMs: Long): WallClingState {
        if (state == WallClingState.HIDDEN) return state
        val trimmed = optimizedText.trim()
        if (trimmed.isNotEmpty()) {
            rememberPromptedText(trimmed)
        }
        sessionEdited = false
        lastKeystrokeAtMs = nowMs
        return transitionTo(WallClingState.CLING_FEEDBACK, nowMs)
    }

    fun onCastAbortedOrFailed(nowMs: Long): WallClingState {
        if (state == WallClingState.HIDDEN) return state
        lastKeystrokeAtMs = nowMs
        return transitionTo(WallClingState.CLING_LISTENING, nowMs)
    }

    fun onAvatarTapped(nowMs: Long): WallClingState {
        if (state == WallClingState.HIDDEN || state == WallClingState.CLING_CASTING) {
            return state
        }
        return transitionTo(WallClingState.CLING_FEEDBACK, nowMs)
    }

    fun isAppCurrentlyMuted(packageName: String, nowMs: Long): Boolean {
        val until = mutedAppUntilMs[packageName] ?: return false
        if (nowMs < until) return true
        mutedAppUntilMs.remove(packageName)
        return false
    }

    fun idleElapsedMs(nowMs: Long): Long = (nowMs - lastKeystrokeAtMs).coerceAtLeast(0L)

    /**
     * Zero-IPC pre-gate for `idleWatchdogRunnable`: returns `true` ONLY when the 10-second idle
     * AI-Rewrite suggestion window has actually been reached and is eligible to inspect the draft,
     * avoiding 500ms background `InputConnection.getExtractedText` Binder IPC polling during normal typing/idle.
     */
    fun needsDraftInspectionForSuggest(
        nowMs: Long,
        isComposingPinyin: Boolean,
        isSensitiveOrProtected: Boolean,
        suggestFeatureEnabled: Boolean,
    ): Boolean {
        if (!suggestFeatureEnabled || isComposingPinyin || isSensitiveOrProtected || !sessionEdited) {
            return false
        }
        if (state == WallClingState.HIDDEN ||
            state == WallClingState.CLING_CASTING ||
            state == WallClingState.CLING_SUGGEST_READY
        ) {
            return false
        }
        if (isAppCurrentlyMuted(activePackage, nowMs)) return false
        return idleElapsedMs(nowMs) >= SUGGEST_IDLE_MS
    }

    /**
     * Periodic tick (~500ms while keyboard is visible) advancing idle states & 10s suggestion gate.
     */
    fun onIdleTick(
        nowMs: Long,
        currentDraftText: String,
        isComposingPinyin: Boolean,
        isSensitiveOrProtected: Boolean,
        suggestFeatureEnabled: Boolean,
        containsSecret: Boolean,
    ): WallClingState {
        when (state) {
            WallClingState.HIDDEN,
            WallClingState.CLING_CASTING -> return state

            WallClingState.CLING_ENTER -> {
                if (nowMs - stateEnteredAtMs >= 400L) {
                    return transitionTo(WallClingState.CLING_LISTENING, nowMs)
                }
                return state
            }

            WallClingState.CLING_FEEDBACK -> {
                if (nowMs - stateEnteredAtMs >= FEEDBACK_DURATION_MS) {
                    return transitionTo(WallClingState.CLING_LISTENING, nowMs)
                }
                return state
            }

            WallClingState.CLING_SUGGEST_READY -> {
                if (isSensitiveOrProtected || !suggestFeatureEnabled ||
                    nowMs - stateEnteredAtMs >= SUGGEST_EXPIRE_MS
                ) {
                    if (nowMs - stateEnteredAtMs >= SUGGEST_EXPIRE_MS) {
                        recordIgnoredSuggestion(nowMs)
                    }
                    return transitionTo(WallClingState.CLING_RESTING, nowMs)
                }
                return state
            }

            WallClingState.CLING_TYPING,
            WallClingState.CLING_LISTENING,
            WallClingState.CLING_RESTING,
            WallClingState.CLING_DORMANT_STILL -> {
                if (isComposingPinyin) {
                    lastKeystrokeAtMs = nowMs
                    return state
                }
                val idleMs = (nowMs - lastKeystrokeAtMs).coerceAtLeast(0L)

                // Check 5-gate 10-second idle optimization suggestion
                val trimmed = currentDraftText.trim()
                val textHash = (activePackage + "|" + trimmed).hashCode()
                val canSuggest = suggestFeatureEnabled &&
                    !isSensitiveOrProtected &&
                    !containsSecret &&
                    sessionEdited &&
                    trimmed.length >= MIN_SUGGEST_CHARS &&
                    !promptedTextHashes.contains(textHash) &&
                    !isAppCurrentlyMuted(activePackage, nowMs)

                if (canSuggest && idleMs >= SUGGEST_IDLE_MS) {
                    rememberPromptedText(trimmed)
                    sessionEdited = false
                    return transitionTo(WallClingState.CLING_SUGGEST_READY, nowMs)
                }

                return when {
                    idleMs >= DORMANT_STILL_IDLE_MS ->
                        transitionTo(WallClingState.CLING_DORMANT_STILL, nowMs)
                    idleMs >= REST_IDLE_MS ->
                        transitionTo(WallClingState.CLING_RESTING, nowMs)
                    idleMs >= LISTEN_IDLE_MS ->
                        transitionTo(WallClingState.CLING_LISTENING, nowMs)
                    else -> state
                }
            }
        }
    }

    private fun rememberPromptedText(trimmed: String) {
        if (promptedTextHashes.size >= 128) {
            promptedTextHashes.clear()
        }
        promptedTextHashes.add((activePackage + "|" + trimmed).hashCode())
    }

    private fun recordIgnoredSuggestion(nowMs: Long) {
        if (activePackage.isEmpty()) return
        val nextCount = (ignoredStreakByApp[activePackage] ?: 0) + 1
        if (nextCount >= MAX_IGNORES_BEFORE_MUTE) {
            ignoredStreakByApp.remove(activePackage)
            mutedAppUntilMs[activePackage] = nowMs + APP_MUTE_COOLDOWN_MS
        } else {
            ignoredStreakByApp[activePackage] = nextCount
        }
    }

    private fun transitionTo(next: WallClingState, nowMs: Long): WallClingState {
        if (state != next) {
            state = next
            stateEnteredAtMs = nowMs
        }
        return state
    }
}
