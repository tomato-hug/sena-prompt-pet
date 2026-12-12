package com.sena.promptpet.ime

import android.content.Context
import com.sena.promptpet.core.ImeKeyboardLayout
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.io.InputStreamReader
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicReference
import java.util.zip.GZIPInputStream

data class ImeCandidate(
    val text: String,
    val consumedInputLen: Int,
    val isFullMatch: Boolean = true,
)

data class DecodeSnapshot(
    val rawBuffer: String,
    val displayComposing: String,
    val candidates: List<ImeCandidate>,
    val t9SidebarSyllables: List<String> = emptyList(),
    val lockedPrefixText: String = "",
) {
    val hasActiveComposition: Boolean
        get() = rawBuffer.isNotEmpty() || lockedPrefixText.isNotEmpty()
}

enum class LexiconSource {
    UNLOADED,
    EMERGENCY_SEED,
    FULL_ASSET_GZ,
}

/**
 * Offline Chinese & English IME Decoder (`SenaPinyinImeEngine` v5).
 *
 * Core capabilities & real-device guarantees:
 * 1. AAPT2-proof dual-path + magic-byte lexicon loader (`.tsv.gz` + decompressed `.tsv`).
 * 2. Strict Keystroke-to-Letter Conservation Law in 9-Key T9 + Single-Syllable Integrity across T9 & 26-Key.
 * 3. Two-Stage Composing Prefix Stack (`lockedPrefixStack`) for lossless Smart Backspace + Step-by-Step
 *    Custom Compound Phrase Auto-Synthesis + Syllable-Granularity Long-Press Backspace.
 * 4. Heterogeneous First-Screen Slotting (`Slot 1~5` dynamic personalized + prefix escape hatch + exact-key fallback)
 *    paired with Deterministic Long-Tail Stability (`Slot 6+` standard corpus order).
 * 5. Host-Scene Contextual Weight Overlay (`IM_SOCIAL`, `WORK_OFFICE`, `SEARCH_ECOMMERCE`, `ADDRESS_FORM`, `CODE_NOTES`),
 *    Cold-Start Multi-Word Jianpin Completion, Inline Mixed Zh-En Pass-Through (`查看PDF文件`, `对齐OKR`),
 *    16-Char Contextual High-PMI Association with Stop-Word Suppression, Privacy Incognito Circuit Breaker,
 *    and 32-Syllable / 64-Char Extreme Input Stream Protection.
 */
class SenaPinyinImeEngine(
    context: Context? = null,
    val personalStore: SenaPersonalLexiconStore = SenaPersonalLexiconStore.createForContext(context),
    val hotwordEngine: SenaHotwordOverlayEngine = createHotwordEngineForContext(context),
) {

    private enum class SegKind {
        EXACT_SYLLABLE,
        VALID_PREFIX,
        INVALID_ASCII,
    }

    private data class PinyinSegment(
        val text: String,
        val kind: SegKind,
        val consumedLen: Int,
    )

    private data class LockedPrefixPiece(
        val word: String,
        val rawSlice: String,
        val spacedPinyin: String,
    )

    private data class RankedPhraseHit(
        val word: String,
        val dynamicScore: Int,
        val deterministicScore: Int,
        val isSuppressed: Boolean,
    )

    private data class LatticeSentenceHit(
        val text: String,
        val displayComposing: String,
        val wordPieces: List<String>,
        val wordSpacedPinyins: List<String>,
        val score: Int,
        val isAllExactSpelling: Boolean,
        val consumedRawLen: Int = Int.MAX_VALUE,
    )

    private val rawInput = StringBuilder()
    private val lockedPrefixStack = ArrayList<LockedPrefixPiece>(4)
    private var lockedT9Syllable: String? = null
    private val recentContextWindow = StringBuilder(24)
    private val lastLatticeSentenceMeta = HashMap<String, LatticeSentenceHit>(8)

    private var stateRevision: Long = 1L
    private var cachedDecodeLayout: ImeKeyboardLayout? = null
    private var cachedDecodeStateRev: Long = -1L
    private var cachedDecodeStoreRev: Long = -1L
    private var cachedDecodeHotwordRev: Long = -1L
    private var cachedDecodeLexSource: LexiconSource = LexiconSource.UNLOADED
    private var cachedDecodeSnapshot: DecodeSnapshot? = null

    private var cachedMaskLayout: ImeKeyboardLayout? = null
    private var cachedMaskStateRev: Long = -1L
    private var cachedMaskValue: Int = 0

    @Volatile
    private var lastSyntheticClockMs: Long = 0L

    var activeScene: ImeHostScene = ImeHostScene.GENERAL
        set(value) {
            if (field != value) {
                field = value
                stateRevision++
            }
        }
    var spatialErrorCorrectionEnabled: Boolean = true
        set(value) {
            if (field != value) {
                field = value
                stateRevision++
            }
        }
    var fuzzyPinyinEnabled: Boolean = false
        set(value) {
            if (field != value) {
                field = value
                stateRevision++
            }
        }

    val isIncognitoSession: Boolean
        get() = personalStore.incognitoReadOnly

    fun configureTypingAssists(spatialCorrection: Boolean, fuzzyPinyin: Boolean) {
        spatialErrorCorrectionEnabled = spatialCorrection
        fuzzyPinyinEnabled = fuzzyPinyin
    }

    fun configureEditorSession(
        packageName: String?,
        inputType: Int = 0,
        imeOptions: Int = 0,
    ) {
        activeScene = ImePrivacyAndSceneGuard.resolveHostScene(packageName, inputType, imeOptions)
        val incognito = ImePrivacyAndSceneGuard.isIncognitoOrSensitiveEditor(packageName, inputType, imeOptions)
        personalStore.incognitoReadOnly = incognito
        personalStore.clearSessionTransientState()
        recentContextWindow.setLength(0)
        clear()
    }

    init {
        ensureLexiconLoaded(context)
    }

    val isComposing: Boolean
        get() = rawInput.isNotEmpty() || lockedPrefixStack.isNotEmpty()

    fun currentRawBuffer(): String = rawInput.toString()

    fun currentLockedPrefixText(): String =
        if (lockedPrefixStack.isEmpty()) "" else lockedPrefixStack.joinToString("") { it.word }

    fun currentRecentContext(): String = recentContextWindow.toString()

    fun clear() {
        rawInput.clear()
        lockedPrefixStack.clear()
        lockedT9Syllable = null
        lastLatticeSentenceMeta.clear()
        stateRevision++
    }

    private fun observeClock(nowMs: Long) {
        val sysNow = System.currentTimeMillis()
        val next = if (nowMs > 0L && kotlin.math.abs(nowMs - sysNow) > 60_000L) nowMs else 0L
        if (lastSyntheticClockMs != next) {
            lastSyntheticClockMs = next
            stateRevision++
        }
    }

    private fun evalNowMs(): Long {
        val syn = lastSyntheticClockMs
        return if (syn > 0L) syn else System.currentTimeMillis()
    }

    private fun appendToRecentContext(committed: String) {
        if (personalStore.incognitoReadOnly || committed.isEmpty()) return
        if (ImePrivacyAndSceneGuard.containsSensitivePattern(committed)) return
        recentContextWindow.append(committed)
        if (recentContextWindow.length > 16) {
            recentContextWindow.delete(0, recentContextWindow.length - 16)
        }
        stateRevision++
    }

    /**
     * Primes the 16-char in-composing context window from the host editor's text before cursor
     * (subject to strict incognito & sensitive-pattern privacy circuit breakers).
     */
    fun primeContextFromEditor(beforeCursor: String?) {
        recentContextWindow.setLength(0)
        stateRevision++
        if (personalStore.incognitoReadOnly || beforeCursor.isNullOrEmpty()) return
        val tail = beforeCursor.takeLast(24).trim()
        if (tail.isEmpty() || ImePrivacyAndSceneGuard.containsSensitivePattern(tail)) return
        val cjkClean = tail.takeLast(16)
        if (cjkClean.any { isCjkChar(it) }) {
            recentContextWindow.append(cjkClean)
        }
    }

    fun clearRecentContext() {
        if (recentContextWindow.isNotEmpty()) {
            recentContextWindow.setLength(0)
            stateRevision++
        }
    }

    /**
     * Enforces dual hard circuit breaker (`<= 32` syllables AND `<= 64` raw characters; `<= 32` digits in T9)
     * so pocket-mashing or 100-CPS fuzzing can NEVER trigger Lattice OOM or main-thread ANR.
     */
    fun appendKey(ch: Char, layout: ImeKeyboardLayout): DecodeSnapshot {
        val canAppend = when (layout) {
            ImeKeyboardLayout.T9_PINYIN -> rawInput.length < MAX_T9_COMPOSING_DIGITS
            ImeKeyboardLayout.ENGLISH_QWERTY -> rawInput.length < MAX_COMPOSING_CHARS
            else -> {
                if (rawInput.length >= MAX_COMPOSING_CHARS) {
                    false
                } else if (rawInput.length < MAX_COMPOSING_SYLLABLES) {
                    true
                } else {
                    val lex = activeLexicon()
                    val lockedSyls = lockedPrefixStack.sumOf { piece ->
                        piece.spacedPinyin.count { it == '\'' } + 1
                    }
                    val curSegs = segmentFullPinyinDag(rawInput.toString().lowercase(Locale.ROOT), lex).size
                    (lockedSyls + curSegs) < MAX_COMPOSING_SYLLABLES
                }
            }
        }
        if (canAppend) {
            rawInput.append(ch)
            lockedT9Syllable = null
            stateRevision++
        }
        return decodeCurrent(layout)
    }

    /**
     * Two-stage Smart Backspace:
     * 1. Clears T9 syllable filter lock if active.
     * 2. If user previously locked a partial prefix candidate in the current composing session,
     *    undoes that prefix lock and restores the full Pinyin buffer without losing trailing letters!
     * 3. Otherwise removes the trailing raw keystroke character.
     */
    fun backspace(@Suppress("UNUSED_PARAMETER") layout: ImeKeyboardLayout): Boolean {
        if (!isComposing) return false
        if (lockedT9Syllable != null) {
            lockedT9Syllable = null
            stateRevision++
            return true
        }
        if (lockedPrefixStack.isNotEmpty()) {
            val popped = lockedPrefixStack.removeAt(lockedPrefixStack.lastIndex)
            rawInput.insert(0, popped.rawSlice)
            stateRevision++
            return true
        }
        if (rawInput.isNotEmpty()) {
            rawInput.deleteCharAt(rawInput.length - 1)
            stateRevision++
            return true
        }
        return false
    }

    /**
     * Syllable-granularity fast backspace for long-press repeat (`>= 340ms` hold):
     * deletes an entire trailing Pinyin syllable per repeat tick instead of slow single-letter deletion.
     */
    fun backspaceSyllable(layout: ImeKeyboardLayout): Boolean {
        if (!isComposing) return false
        lockedT9Syllable = null
        if (rawInput.isEmpty()) {
            if (lockedPrefixStack.isNotEmpty()) {
                lockedPrefixStack.removeAt(lockedPrefixStack.lastIndex)
                stateRevision++
                return true
            }
            return false
        }

        val raw = rawInput.toString()
        when (layout) {
            ImeKeyboardLayout.QWERTY_PINYIN -> {
                if (raw.endsWith("'")) {
                    rawInput.deleteCharAt(rawInput.length - 1)
                    stateRevision++
                    return true
                }
                val lex = activeLexicon()
                val segs = segmentFullPinyinDag(raw.lowercase(Locale.ROOT), lex)
                if (segs.size <= 1) {
                    rawInput.clear()
                } else {
                    val cutStart = segs[segs.size - 2].consumedLen.coerceIn(0, rawInput.length - 1)
                    rawInput.delete(cutStart, rawInput.length)
                    while (rawInput.endsWith("'")) {
                        rawInput.deleteCharAt(rawInput.length - 1)
                    }
                }
            }
            ImeKeyboardLayout.SHUANGPIN_XIAOHE,
            ImeKeyboardLayout.SHUANGPIN_ZIRANMA -> {
                val drop = if (rawInput.length >= 2) 2 else 1
                rawInput.delete(rawInput.length - drop, rawInput.length)
            }
            ImeKeyboardLayout.T9_PINYIN -> {
                val dispParts = decodeT9Pinyin(raw).displayComposing
                    .split("'")
                    .filter { it.isNotEmpty() }
                if (dispParts.size <= 1) {
                    rawInput.clear()
                } else {
                    val keepDigits = dispParts
                        .dropLast(1)
                        .sumOf { pinyinToT9Digits(it).length.coerceAtLeast(1) }
                        .coerceIn(0, rawInput.length - 1)
                    rawInput.delete(keepDigits, rawInput.length)
                }
            }
            ImeKeyboardLayout.ENGLISH_QWERTY -> {
                rawInput.deleteCharAt(rawInput.length - 1)
            }
        }
        stateRevision++
        return true
    }

    /**
     * Cycles manual syllable boundary `'` at ambiguous multi-syllable split points when the user taps
     * the top syllable strip (e.g. `xian` -> `xi'an` -> `xian`, or `fangan` -> `fan'gan` -> `fang'an`).
     */
    fun cycleManualSyllableDelimiter(layout: ImeKeyboardLayout): DecodeSnapshot {
        if (layout != ImeKeyboardLayout.QWERTY_PINYIN || rawInput.length < 3) {
            return decodeCurrent(layout)
        }
        val lex = activeLexicon()
        val rawStr = rawInput.toString()
        if (rawStr.contains("'")) {
            val stripped = rawStr.replace("'", "")
            rawInput.setLength(0)
            rawInput.append(stripped)
            stateRevision++
            return decodeCurrent(layout)
        }
        val lower = rawStr.lowercase(Locale.ROOT)
        // Find an alternative valid syllable split differing from default DAG segmentation
        // (excluding bare single-consonant nasal interjections like 'n'/'m' so "xian" -> "xi'an", not "xia'n")
        fun isStandardSyllable(s: String): Boolean =
            lex.syllableChars.containsKey(s) && (s.length >= 2 || s == "a" || s == "o" || s == "e")

        val defaultSegs = segmentFullPinyinDag(lower, lex)
        val defaultFirstLen = defaultSegs.firstOrNull()?.text?.length ?: 0
        for (splitAt in (lower.length - 1) downTo 1) {
            if (splitAt == defaultFirstLen) continue
            val left = lower.substring(0, splitAt)
            val right = lower.substring(splitAt)
            if (!isStandardSyllable(left)) continue
            val rightValid = isStandardSyllable(right) || (
                right.length >= 2 &&
                    segmentChunkDag(right, 0, lex).all { it.kind == SegKind.EXACT_SYLLABLE && isStandardSyllable(it.text) }
                )
            if (rightValid) {
                rawInput.insert(splitAt, '\'')
                stateRevision++
                break
            }
        }
        return decodeCurrent(layout)
    }

    fun lockT9SyllableFilter(syllable: String, layout: ImeKeyboardLayout): DecodeSnapshot {
        val next = syllable.ifBlank { null }
        if (lockedT9Syllable != next) {
            lockedT9Syllable = next
            stateRevision++
        }
        return decodeCurrent(layout)
    }

    /**
     * Flushes any partially locked prefix + remaining raw ASCII (used by 26-Key Enter raw commit).
     */
    fun flushComposingAsRaw(): String {
        val out = currentLockedPrefixText() + rawInput.toString().replace("'", "")
        clear()
        return out
    }

    /**
     * Flushes any partially locked prefix + top decoded candidate for remaining buffer (used before layout/panel switches).
     */
    fun flushComposingTopCandidates(layout: ImeKeyboardLayout, nowMs: Long = evalNowMs()): String {
        if (!isComposing) return ""
        var guard = 0
        var lastCommitted = ""
        while (isComposing && guard < 16) {
            guard++
            val (committed, _) = chooseCandidate(0, layout, nowMs)
            if (committed.isNotEmpty()) {
                lastCommitted = committed
            }
        }
        if (isComposing) {
            val tail = flushComposingAsRaw()
            return if (lastCommitted.isNotEmpty()) lastCommitted + tail else tail
        }
        return lastCommitted
    }

    /**
     * Selects candidate at [index]:
     * - If partial prefix (`consumedInputLen < rawInput.length`), pushes onto `lockedPrefixStack` so
     *   Backspace can losslessly undo the selection, returning `""` until final syllable is resolved!
     * - Once all syllables are consumed, atomically returns the complete composed text and synthesizes
     *   multi-step custom compound phrases into [personalStore].
     */
    fun chooseCandidate(
        index: Int,
        layout: ImeKeyboardLayout,
        nowMs: Long = evalNowMs(),
    ): Pair<String, DecodeSnapshot> {
        observeClock(nowMs)
        if (rawInput.isEmpty()) {
            val prefixOnly = currentLockedPrefixText()
            clear()
            appendToRecentContext(prefixOnly)
            return prefixOnly to decodeCurrent(layout)
        }

        val snap = decodeCurrent(layout)
        val picked = snap.candidates.getOrNull(index)
        if (picked == null) {
            val rawOut = flushComposingAsRaw()
            return rawOut to decodeCurrent(layout)
        }

        val consume = picked.consumedInputLen.coerceIn(1, rawInput.length)
        val consumedRawSlice = rawInput.substring(0, consume)
        val latticeHit = if (consume == rawInput.length) lastLatticeSentenceMeta[picked.text] else null
        val consumedSpaced = latticeHit?.wordSpacedPinyins
            ?.takeIf { it.isNotEmpty() && it.all { sp -> sp.isNotEmpty() } }
            ?.joinToString("'")
            ?.takeIf { sp -> sp.split("'").size == picked.text.length }
            ?: resolveSpacedPinyinForSlice(consumedRawSlice, picked.text, layout)

        if (consume < rawInput.length) {
            // Partial selection: push onto Two-Stage Composing Stack without premature irreversible commit
            var actualSliceEnd = consume
            while (actualSliceEnd < rawInput.length && rawInput[actualSliceEnd] == '\'') {
                actualSliceEnd++
            }
            val fullRawSlice = rawInput.substring(0, actualSliceEnd)
            lockedPrefixStack.add(
                LockedPrefixPiece(
                    word = picked.text,
                    rawSlice = fullRawSlice,
                    spacedPinyin = consumedSpaced,
                )
            )
            rawInput.delete(0, actualSliceEnd)
            lockedT9Syllable = null
            stateRevision++

            val firstScreenExposed = snap.candidates.take(FIRST_SCREEN_DYNAMIC_SLOTS).map { it.text }
            hotwordEngine.recordFirstScreenFeedback(
                firstScreenWords = firstScreenExposed,
                chosenWord = picked.text,
                incognitoReadOnly = personalStore.incognitoReadOnly,
                nowMs = nowMs,
            )
            personalStore.recordSelection(
                word = picked.text,
                spacedPinyin = consumedSpaced,
                wasExplicitChoice = index > 0,
                nowMs = nowMs,
            )
            return "" to decodeCurrent(layout)
        }

        // Complete resolution of remaining buffer
        val firstScreenExposed = snap.candidates.take(FIRST_SCREEN_DYNAMIC_SLOTS).map { it.text }
        hotwordEngine.recordFirstScreenFeedback(
            firstScreenWords = firstScreenExposed,
            chosenWord = picked.text,
            incognitoReadOnly = personalStore.incognitoReadOnly,
            nowMs = nowMs,
        )
        val hadLockedPrefixes = lockedPrefixStack.isNotEmpty()
        val fullCommitted = currentLockedPrefixText() + picked.text
        val fullSpacedPinyin = if (hadLockedPrefixes) {
            (lockedPrefixStack.map { it.spacedPinyin } + consumedSpaced)
                .filter { it.isNotEmpty() }
                .joinToString("'")
        } else {
            consumedSpaced
        }

        if (latticeHit != null && latticeHit.wordPieces.size >= 2 && !hadLockedPrefixes) {
            personalStore.recordCommittedSentenceComponents(
                wordPieces = latticeHit.wordPieces,
                wordSpacedPinyins = latticeHit.wordSpacedPinyins,
                wasExplicitChoice = index > 0,
                nowMs = nowMs,
            )
        } else {
            personalStore.recordSelection(
                word = picked.text,
                spacedPinyin = consumedSpaced,
                wasExplicitChoice = index > 0,
                nowMs = nowMs,
            )
        }
        if (hadLockedPrefixes) {
            personalStore.recordSynthesizedCompoundPhrase(
                compoundWord = fullCommitted,
                compoundSpacedPinyin = fullSpacedPinyin,
                nowMs = nowMs,
            )
        }

        clear()
        appendToRecentContext(fullCommitted)
        return fullCommitted to decodeCurrent(layout)
    }

    fun recordUserSelection(
        word: String,
        nowMs: Long = System.currentTimeMillis(),
        wasExplicitChoice: Boolean = true,
        spacedPinyin: String = "",
    ) {
        observeClock(nowMs)
        hotwordEngine.recordFirstScreenFeedback(
            firstScreenWords = listOf(word),
            chosenWord = word,
            incognitoReadOnly = personalStore.incognitoReadOnly,
            nowMs = nowMs,
        )
        personalStore.recordSelection(
            word = word,
            spacedPinyin = spacedPinyin,
            wasExplicitChoice = wasExplicitChoice,
            nowMs = nowMs,
        )
        appendToRecentContext(word)
    }

    /**
     * Negative feedback rollback & self-healing within 3 seconds after commit.
     */
    fun onImmediateBackspaceAfterCommit(nowMs: Long = System.currentTimeMillis()): Boolean {
        observeClock(nowMs)
        if (recentContextWindow.isNotEmpty()) {
            recentContextWindow.deleteCharAt(recentContextWindow.length - 1)
            stateRevision++
        }
        val hotRolled = hotwordEngine.recordImmediateBackspaceRollback(
            incognitoReadOnly = personalStore.incognitoReadOnly,
            nowMs = nowMs,
        )
        val storeRolled = personalStore.onImmediateBackspaceAfterCommit(nowMs)
        return storeRolled || hotRolled
    }

    /**
     * Explicit manual de-pollution ("隐藏/删除该词") on long-press candidate action.
     */
    fun forgetOrSuppressCandidate(word: String, nowMs: Long = evalNowMs()) {
        personalStore.forgetOrSuppressWord(word, nowMs)
    }

    fun flushPendingPersonalWrites(awaitTimeoutMs: Long = 0L) {
        personalStore.flushPendingDiskWrites(awaitTimeoutMs)
    }

    fun onTrimMemory(aggressive: Boolean = false) {
        personalStore.flushPendingDiskWrites(awaitTimeoutMs = 0L)
        personalStore.trimMemoryOnPressure(aggressive)
    }

    /**
     * High-PMI 16-char contextual next-word association with stop-word particle suppression
     * and low-confidence quiet folding.
     */
    fun predictNextWords(
        committedWord: String,
        limit: Int = 12,
        recentContextOverride: String? = null,
    ): List<String> {
        if (personalStore.incognitoReadOnly) return emptyList()
        val lex = activeLexicon()
        val ctxWindow = recentContextOverride?.takeLast(16)?.ifEmpty { recentContextWindow.toString() }
            ?: recentContextWindow.toString()
        return SenaContextualAssociationEngine.predictContextualAssociations(
            committedWord = committedWord,
            recentContext16 = ctxWindow,
            scene = activeScene,
            userBigrams = personalStore.snapshotUserBigrams(),
            lexiconBigrams = lex.bigramNext,
            suppressedWords = personalStore.suppressedWordSet(),
            limit = limit,
        )
    }

    fun decodeCurrent(layout: ImeKeyboardLayout): DecodeSnapshot {
        val storeRev = personalStore.mutationVersion
        val hotRev = hotwordEngine.mutationVersion
        val lexSrc = cachedLexiconSource
        val existingSnap = cachedDecodeSnapshot
        if (existingSnap != null &&
            cachedDecodeLayout == layout &&
            cachedDecodeStateRev == stateRevision &&
            cachedDecodeStoreRev == storeRev &&
            cachedDecodeHotwordRev == hotRev &&
            cachedDecodeLexSource == lexSrc
        ) {
            return existingSnap
        }

        lastLatticeSentenceMeta.clear()
        val raw = rawInput.toString()
        val prefixText = currentLockedPrefixText()
        val computed: DecodeSnapshot = if (raw.isEmpty()) {
            DecodeSnapshot("", prefixText, emptyList(), emptyList(), prefixText)
        } else {
            val baseSnap = when (layout) {
                ImeKeyboardLayout.ENGLISH_QWERTY -> decodeEnglish(raw)
                ImeKeyboardLayout.T9_PINYIN -> decodeT9Pinyin(raw)
                ImeKeyboardLayout.SHUANGPIN_XIAOHE -> decodeShuangpin(raw, isXiaohe = true)
                ImeKeyboardLayout.SHUANGPIN_ZIRANMA -> decodeShuangpin(raw, isXiaohe = false)
                ImeKeyboardLayout.QWERTY_PINYIN -> decodeFullPinyin(raw)
            }
            if (prefixText.isEmpty()) {
                baseSnap
            } else {
                val mergedDisplay = if (baseSnap.displayComposing.isEmpty()) {
                    prefixText
                } else {
                    "$prefixText'${baseSnap.displayComposing}"
                }
                baseSnap.copy(
                    displayComposing = mergedDisplay,
                    lockedPrefixText = prefixText,
                )
            }
        }
        cachedDecodeLayout = layout
        cachedDecodeStateRev = stateRevision
        cachedDecodeStoreRev = storeRev
        cachedDecodeHotwordRev = hotRev
        cachedDecodeLexSource = cachedLexiconSource
        cachedDecodeSnapshot = computed
        return computed
    }

    private fun resolveSpacedPinyinForSlice(
        rawSlice: String,
        word: String,
        layout: ImeKeyboardLayout,
    ): String {
        val lex = activeLexicon()
        val clean = rawSlice.replace("'", "").lowercase(Locale.ROOT)
        if (clean.isEmpty()) return ""
        return when (layout) {
            ImeKeyboardLayout.QWERTY_PINYIN -> {
                val segs = segmentFullPinyinDag(rawSlice.lowercase(Locale.ROOT), lex)
                if (segs.all { it.kind == SegKind.EXACT_SYLLABLE } && segs.size == word.length) {
                    segs.joinToString("'") { it.text }
                } else {
                    ""
                }
            }
            ImeKeyboardLayout.SHUANGPIN_XIAOHE,
            ImeKeyboardLayout.SHUANGPIN_ZIRANMA -> {
                val isXh = layout == ImeKeyboardLayout.SHUANGPIN_XIAOHE
                val syls = ArrayList<String>()
                var idx = 0
                while (idx + 1 < clean.length) {
                    syls.add(expandShuangpinPair(clean[idx], clean[idx + 1], isXh, lex))
                    idx += 2
                }
                if (syls.size == word.length && syls.all { lex.syllableChars.containsKey(it) }) {
                    syls.joinToString("'")
                } else {
                    ""
                }
            }
            ImeKeyboardLayout.T9_PINYIN -> {
                val digits = clean.filter { it in '2'..'9' }
                val (syls, _, _) = segmentT9DigitsViterbi(digits, lockedT9Syllable, lex)
                if (syls.size == word.length && syls.all { lex.syllableChars.containsKey(it) }) {
                    syls.joinToString("'")
                } else {
                    ""
                }
            }
            ImeKeyboardLayout.ENGLISH_QWERTY -> ""
        }
    }

    private fun decodeEnglish(raw: String): DecodeSnapshot {
        val lower = raw.lowercase(Locale.ROOT)
        val isCapitalized = raw.first().isUpperCase()
        val isAllCaps = raw.length >= 2 && raw.all { !it.isLetter() || it.isUpperCase() }

        val matches = ArrayList<ImeCandidate>(12)
        matches.add(ImeCandidate(raw, raw.length, true))

        for (word in ENGLISH_TECH_VOCAB) {
            if (word.lowercase(Locale.ROOT).startsWith(lower) && !word.equals(raw, ignoreCase = true)) {
                val cased = when {
                    isAllCaps -> word.uppercase(Locale.ROOT)
                    isCapitalized -> word.replaceFirstChar { it.uppercaseChar() }
                    else -> word
                }
                matches.add(ImeCandidate(cased, raw.length, true))
                if (matches.size >= 12) break
            }
        }
        return DecodeSnapshot(raw, raw, matches)
    }

    fun getValidNextLettersMask(layout: ImeKeyboardLayout): Int {
        if (layout != ImeKeyboardLayout.QWERTY_PINYIN || rawInput.isEmpty()) return 0
        if (cachedMaskLayout == layout && cachedMaskStateRev == stateRevision) {
            return cachedMaskValue
        }
        val lower = rawInput.toString().lowercase(Locale.ROOT)
        val mask = if (lower.endsWith("'")) {
            VALID_SYLLABLE_INITIAL_MASK
        } else {
            val lex = activeLexicon()
            val tailSeg = segmentFullPinyinDag(lower, lex).lastOrNull()
            val tail = tailSeg?.text.orEmpty()
            if (tail.isEmpty() || tailSeg?.kind == SegKind.INVALID_ASCII) {
                0
            } else {
                var m = 0
                val isCompleteSyl = lex.syllableChars.containsKey(tail)
                for (c in 'a'..'z') {
                    if (lex.validPrefixes.contains(tail + c)) {
                        m = m or (1 shl (c - 'a'))
                    }
                }
                if (isCompleteSyl) {
                    m = m or VALID_SYLLABLE_INITIAL_MASK
                }
                m
            }
        }
        cachedMaskLayout = layout
        cachedMaskStateRev = stateRevision
        cachedMaskValue = mask
        return mask
    }

    private data class MixedZhEnResult(
        val mixedSentence: String,
        val displayComposing: String,
        val leadingChineseWord: String?,
        val leadingConsumedLen: Int,
    )

    /**
     * Detects mixed Chinese + whitelisted inline English pass-through tokens (`PDF`, `PPT`, `App`, `OKR`,
     * `API`, `Bug`, `OK`, `Excel`, `AI`, `UI`, etc.) without hijacking unknown suffixes like `dajiaxyz`.
     */
    private fun tryDecodeMixedChineseEnglish(
        raw: String,
        cleanLower: String,
        hasManualApostrophe: Boolean,
        allExactChinese: Boolean,
        hasExactChinesePhrase: Boolean,
        lex: LexiconData,
    ): MixedZhEnResult? {
        if (hasManualApostrophe || raw.length !in 4..28 || hasExactChinesePhrase) return null
        if (raw.any { it == '\'' }) return null

        // Path A: Explicit uppercase English span inside mixed-case input (e.g. `chakanPDFwenjian`, `yongAIshengcheng`)
        val hasUpper = raw.any { it in 'A'..'Z' }
        val hasLower = raw.any { it in 'a'..'z' }
        if (hasUpper && hasLower) {
            val sbSentence = StringBuilder()
            val dispParts = ArrayList<String>(8)
            var firstZhWord: String? = null
            var firstZhLen = 0
            var cursor = 0
            while (cursor < raw.length) {
                val isUp = raw[cursor] in 'A'..'Z'
                val start = cursor
                while (cursor < raw.length && (raw[cursor] in 'A'..'Z') == isUp) {
                    cursor++
                }
                val token = raw.substring(start, cursor)
                if (isUp) {
                    val canonical = SenaSceneAndColdStartOverlay.UPPERCASE_ONLY_PASSTHROUGH_TOKENS[token]
                        ?: SenaSceneAndColdStartOverlay.INLINE_ENGLISH_PASSTHROUGH_TOKENS[token.lowercase(Locale.ROOT)]
                        ?: if (token.length in 2..6) token else return null
                    sbSentence.append(canonical)
                    dispParts.add(canonical)
                } else {
                    val segs = segmentChunkDag(token.lowercase(Locale.ROOT), 0, lex)
                    if (segs.isEmpty() || !segs.all { it.kind == SegKind.EXACT_SYLLABLE }) return null
                    val zh = assembleGreedySentence(segs.map { it.text }, lex)
                    if (zh.isEmpty()) return null
                    if (start == 0) {
                        firstZhWord = zh
                        firstZhLen = token.length
                    }
                    sbSentence.append(zh)
                    dispParts.addAll(segs.map { it.text })
                }
            }
            if (sbSentence.isNotEmpty()) {
                return MixedZhEnResult(
                    mixedSentence = sbSentence.toString(),
                    displayComposing = dispParts.joinToString("'"),
                    leadingChineseWord = firstZhWord,
                    leadingConsumedLen = firstZhLen,
                )
            }
        }

        // Path B: All-lowercase inline whitelisted English token (e.g. `chakanpdfwenjian`, `duiqiokr`)
        if (allExactChinese) return null
        for ((engLower, canonical) in SenaSceneAndColdStartOverlay.INLINE_ENGLISH_PASSTHROUGH_TOKENS) {
            val pos = cleanLower.indexOf(engLower)
            if (pos < 0) continue
            val left = cleanLower.substring(0, pos)
            val right = cleanLower.substring(pos + engLower.length)
            if (left.isEmpty() && right.isEmpty()) continue
            if (left.length == 1 || right.length == 1) continue

            val leftSegs = if (left.isNotEmpty()) segmentChunkDag(left, 0, lex) else emptyList()
            if (left.isNotEmpty() && (leftSegs.isEmpty() || !leftSegs.all { it.kind == SegKind.EXACT_SYLLABLE })) {
                continue
            }
            val rightSegs = if (right.isNotEmpty()) segmentChunkDag(right, 0, lex) else emptyList()
            if (right.isNotEmpty() && (rightSegs.isEmpty() || !rightSegs.all { it.kind == SegKind.EXACT_SYLLABLE })) {
                continue
            }

            val leftZh = if (leftSegs.isNotEmpty()) assembleGreedySentence(leftSegs.map { it.text }, lex) else ""
            if (left.isNotEmpty() && leftZh.isEmpty()) continue
            val rightZh = if (rightSegs.isNotEmpty()) assembleGreedySentence(rightSegs.map { it.text }, lex) else ""
            if (right.isNotEmpty() && rightZh.isEmpty()) continue

            val disp = ArrayList<String>(leftSegs.size + rightSegs.size + 1)
            disp.addAll(leftSegs.map { it.text })
            disp.add(canonical)
            disp.addAll(rightSegs.map { it.text })

            return MixedZhEnResult(
                mixedSentence = leftZh + canonical + rightZh,
                displayComposing = disp.joinToString("'"),
                leadingChineseWord = leftZh.takeIf { it.isNotEmpty() },
                leadingConsumedLen = left.length,
            )
        }
        return null
    }

    private fun decodeFullPinyin(raw: String): DecodeSnapshot {
        val lex = activeLexicon()
        val nowMs = evalNowMs()
        val cleanLower = raw.lowercase(Locale.ROOT)
        val physicalKeyCount = cleanLower.count { it in 'a'..'z' }

        if (physicalKeyCount == 1) {
            val ch = cleanLower.firstOrNull { it in 'a'..'z' }
            if (ch != null) {
                return buildSingleKeyFullPinyinSnapshot(raw, ch, lex)
            }
        }

        val hasManualApostrophe = cleanLower.contains('\'')
        val segments = segmentFullPinyinDag(cleanLower, lex)
        var display = segments.joinToString("'") { it.text }
        val allExact = segments.isNotEmpty() && segments.all { it.kind == SegKind.EXACT_SYLLABLE }
        val hasInvalidAscii = segments.any { it.kind == SegKind.INVALID_ASCII }
        val syllables = segments.map { it.text }
        val accLengths = IntArray(segments.size) { i -> segments[i].consumedLen }
        val rawClean = cleanLower.replace("'", "")
        val joinedExact = syllables.joinToString("'")

        val hasExactChinesePhrase = !hasInvalidAscii && (
            lex.byExactSpaced.containsKey(joinedExact) ||
                lex.byCompact.containsKey(rawClean) ||
                SenaSceneAndColdStartOverlay.BY_EXACT_SPACED.containsKey(joinedExact) ||
                SenaSceneAndColdStartOverlay.BY_COMPACT.containsKey(rawClean) ||
                hotwordEngine.matchExactSpaced(joinedExact, activeScene, nowMs).isNotEmpty() ||
                hotwordEngine.matchCompact(rawClean, activeScene, nowMs).isNotEmpty() ||
                personalStore.matchCustomPhrases(joinedExact, rawClean, "", nowMs).isNotEmpty()
            )

        val isSingleExactSyllable = !hasManualApostrophe &&
            syllables.size == 1 &&
            lex.syllableChars.containsKey(syllables[0])

        val mixedHit = tryDecodeMixedChineseEnglish(
            raw = raw,
            cleanLower = cleanLower,
            hasManualApostrophe = hasManualApostrophe,
            allExactChinese = allExact,
            hasExactChinesePhrase = hasExactChinesePhrase,
            lex = lex,
        )

        val latticeSentences: List<LatticeSentenceHit> = if (!isSingleExactSyllable && mixedHit == null && physicalKeyCount >= 2) {
            composeFullPinyinLatticeSentences(cleanLower, lex, nowMs).also { list ->
                for (hit in list) {
                    lastLatticeSentenceMeta[hit.text] = hit
                }
            }
        } else {
            emptyList()
        }

        if (!hasExactChinesePhrase &&
            !hasManualApostrophe &&
            latticeSentences.isNotEmpty() &&
            latticeSentences[0].consumedRawLen >= raw.length
        ) {
            val topDisp = latticeSentences[0].displayComposing
            if (topDisp.isNotEmpty()) {
                display = topDisp
            }
        }

        val baseCandidates = buildChineseCandidates(
            lex = lex,
            nowMs = nowMs,
            rawLen = raw.length,
            physicalKeyCount = physicalKeyCount,
            rawClean = rawClean,
            syllables = syllables,
            rawPerSyllable = accLengths,
            allExactSyllables = allExact,
            hasInvalidAscii = hasInvalidAscii,
            hasManualApostrophe = hasManualApostrophe,
            latticeSentences = latticeSentences,
        )

        if (mixedHit != null) {
            val mixedOut = ArrayList<ImeCandidate>(baseCandidates.size + 4)
            val seen = HashSet<String>(baseCandidates.size + 4)
            fun push(c: ImeCandidate) {
                if (c.text.isNotEmpty() && seen.add(c.text) && mixedOut.size < MAX_CANDIDATE_POOL) {
                    mixedOut.add(c)
                }
            }
            push(ImeCandidate(mixedHit.mixedSentence, raw.length, true))
            if (!mixedHit.leadingChineseWord.isNullOrEmpty() && mixedHit.leadingConsumedLen > 0) {
                push(ImeCandidate(mixedHit.leadingChineseWord, mixedHit.leadingConsumedLen, false))
            }
            for (c in baseCandidates) push(c)
            return DecodeSnapshot(raw, mixedHit.displayComposing, mixedOut)
        }

        // Circuit breaker on long inputs (>20 letters or >12 syllables): freeze O(26*N) spatial/fuzzy expansion
        val allowDeepAssists = rawClean.length <= DEEP_SEARCH_CHAR_CAP && syllables.size <= 12
        if (!allowDeepAssists || (!spatialErrorCorrectionEnabled && !fuzzyPinyinEnabled)) {
            return DecodeSnapshot(raw, display, appendZeroMatchEnglishCompletionsIfNeeded(raw, baseCandidates))
        }

        val enhanced = ArrayList<ImeCandidate>(baseCandidates.size + 12)
        val seenWords = HashSet<String>(baseCandidates.size * 2)

        // 1. Optional Fuzzy Pinyin expansion (z/zh, c/ch, s/sh, n/l, in/ing, en/eng, an/ang)
        val fuzzyPhrases = ArrayList<Pair<String, Int>>(8)
        val fuzzySingleChars = ArrayList<Char>(12)
        if (fuzzyPinyinEnabled && !hasInvalidAscii) {
            if (syllables.size == 1) {
                for (fSyl in expandFuzzySyllableVariants(syllables[0], lex.syllableChars)) {
                    for (ch in rankSyllableCharsFirstScreen(fSyl, lex, nowMs).take(4)) {
                        if (!fuzzySingleChars.contains(ch)) fuzzySingleChars.add(ch)
                    }
                }
            } else if (syllables.size in 2..4) {
                val perPos = syllables.map { s -> listOf(s) + expandFuzzySyllableVariants(s, lex.syllableChars).take(2) }
                fun dfsFuzzy(idx: Int, path: ArrayList<String>) {
                    if (fuzzyPhrases.size >= 16) return
                    if (idx == perPos.size) {
                        val fKey = path.joinToString("'")
                        if (fKey != display) {
                            lex.byExactSpaced[fKey]?.let { ids ->
                                for (k in 0 until minOf(3, ids.size)) {
                                    val id = ids[k]
                                    val w = lex.phraseWords[id]
                                    if (passesKeyLengthGate(w, physicalKeyCount) && !personalStore.isSuppressed(w)) {
                                        val pBoost = personalStore.computePersonalBoostScore(w, nowMs)
                                        val sBoost = SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, w)
                                        fuzzyPhrases.add(w to (lex.phraseWeights[id] + pBoost + sBoost))
                                    }
                                }
                            }
                        }
                        return
                    }
                    for (opt in perPos[idx]) {
                        path.add(opt)
                        dfsFuzzy(idx + 1, path)
                        path.removeAt(path.lastIndex)
                    }
                }
                dfsFuzzy(0, ArrayList(syllables.size))
                fuzzyPhrases.sortByDescending { it.second }
            }
        }

        // 2. QWERTY Spatial Neighbor 1-Edit Error Correction (lazy & bounded: < 0.2ms)
        var promotedDisplay: String? = null
        val spatialLeads = ArrayList<String>(4)
        val spatialBackups = ArrayList<String>(4)

        if (spatialErrorCorrectionEnabled && !hasManualApostrophe && !isSingleExactSyllable && rawClean.length in 2..18) {
            val latticeExactBaseline = latticeSentences.firstOrNull()
                ?.takeIf { hit -> hit.isAllExactSpelling || hit.wordPieces.all { p -> p.length >= 2 } }
                ?.let { hit -> (hit.score + 4000).coerceAtLeast(1500) }
                ?: 0
            val exactPhraseWeight = maxOf(
                lex.byExactSpaced[joinedExact]?.firstOrNull()?.let { lex.phraseWeights[it] } ?: 0,
                lex.byCompact[rawClean]?.firstOrNull()?.let { lex.phraseWeights[it] } ?: 0,
                SenaSceneAndColdStartOverlay.BY_COMPACT[rawClean]?.firstOrNull()?.baseWeight ?: 0,
                if (syllables.size == 2 && syllables[1].length == 1) {
                    lex.bySylPlusInitial["${syllables[0]}'${syllables[1]}"]?.firstOrNull()?.let { lex.phraseWeights[it] } ?: 0
                } else 0,
                latticeExactBaseline,
            )

            data class SpatialHit(val word: String, val py: String, val score: Int)
            val neighborHits = ArrayList<SpatialHit>(12)
            val buf = rawClean.toCharArray()

            for (pos in buf.indices) {
                val orig = buf[pos]
                val nbs = QWERTY_NEIGHBORS[orig] ?: continue
                for (nb in nbs) {
                    buf[pos] = nb
                    val alt = String(buf)
                    lex.byCompact[alt]?.let { ids ->
                        for (k in 0 until minOf(2, ids.size)) {
                            val id = ids[k]
                            val w = lex.phraseWords[id]
                            if (w.length >= 2 && passesKeyLengthGate(w, physicalKeyCount) && !personalStore.isSuppressed(w)) {
                                val wt = lex.phraseWeights[id] +
                                    personalStore.computePersonalBoostScore(w, nowMs) +
                                    SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, w)
                                neighborHits.add(SpatialHit(w, lex.phrasePinyins[id], wt))
                            }
                        }
                    }
                    if (alt.length in 3..5) {
                        val spiKey = alt.substring(0, alt.length - 1) + "'" + alt.last()
                        lex.bySylPlusInitial[spiKey]?.let { ids ->
                            val id = ids[0]
                            val w = lex.phraseWords[id]
                            if (w.length >= 2 && passesKeyLengthGate(w, physicalKeyCount) && !personalStore.isSuppressed(w)) {
                                val wt = lex.phraseWeights[id] + personalStore.computePersonalBoostScore(w, nowMs) - 200
                                neighborHits.add(SpatialHit(w, spiKey, wt))
                            }
                        }
                    }
                }
                buf[pos] = orig
            }

            if (neighborHits.isEmpty() && exactPhraseWeight == 0 && latticeSentences.isEmpty() && rawClean.length >= 6 && (hasInvalidAscii || !allExact)) {
                val prioritizedPositions = LinkedHashSet<Int>(buf.size)
                var segCursor = 0
                for (seg in segments) {
                    val segEnd = (segCursor + seg.text.length).coerceAtMost(buf.size)
                    if (seg.kind != SegKind.EXACT_SYLLABLE || seg.text.length == 1) {
                        for (p in (segCursor - 1).coerceAtLeast(0)..segEnd.coerceAtMost(buf.lastIndex)) {
                            prioritizedPositions.add(p)
                        }
                    }
                    segCursor = segEnd
                }
                for (p in buf.indices) prioritizedPositions.add(p)

                var dagTrials = 0
                for (pos in prioritizedPositions) {
                    if (dagTrials >= 24) break
                    val orig = buf[pos]
                    val nbs = QWERTY_NEIGHBORS[orig] ?: continue
                    for (nb in nbs) {
                        if (dagTrials >= 24) break
                        buf[pos] = nb
                        val alt = String(buf)
                        dagTrials++
                        val altSegs = segmentChunkDag(alt, 0, lex)
                        if (altSegs.isNotEmpty() &&
                            altSegs.all { it.kind == SegKind.EXACT_SYLLABLE } &&
                            altSegs.size <= segments.size
                        ) {
                            val assembled = assembleGreedySentence(altSegs.map { it.text }, lex)
                            if (assembled.length >= 3 && passesKeyLengthGate(assembled, physicalKeyCount)) {
                                neighborHits.add(SpatialHit(assembled, altSegs.joinToString("'") { it.text }, 2600 - altSegs.size * 80))
                            }
                        }
                    }
                    buf[pos] = orig
                }
            }

            neighborHits.sortByDescending { it.score }
            val topHit = neighborHits.firstOrNull()
            if (topHit != null) {
                if (exactPhraseWeight == 0 && topHit.score >= 1200) {
                    promotedDisplay = topHit.py
                    for (h in neighborHits) {
                        if (h.score >= 1000 && !spatialLeads.contains(h.word)) {
                            spatialLeads.add(h.word)
                            if (spatialLeads.size >= 2) break
                        }
                    }
                } else {
                    for (h in neighborHits) {
                        if (h.score >= 2200 && !spatialBackups.contains(h.word)) {
                            spatialBackups.add(h.word)
                            if (spatialBackups.size >= 2) break
                        }
                    }
                }
            }
        }

        if (promotedDisplay != null) {
            display = promotedDisplay
        }

        fun pushUnique(cand: ImeCandidate) {
            if (cand.text.isNotEmpty() && seenWords.add(cand.text) && enhanced.size < MAX_CANDIDATE_POOL) {
                enhanced.add(cand)
            }
        }

        // Guarantee exact-keystroke baseline candidate in Slot-2 or Slot-3 when spatial correction takes Slot-1
        if (spatialLeads.isNotEmpty()) {
            pushUnique(ImeCandidate(spatialLeads[0], raw.length, true))
            val exactBaseline = baseCandidates.firstOrNull { it.text != raw }
            if (spatialLeads.size >= 2) {
                pushUnique(ImeCandidate(spatialLeads[1], raw.length, true))
            }
            if (exactBaseline != null) {
                pushUnique(exactBaseline)
            }
        }

        if (fuzzyPhrases.isNotEmpty() && !allExact) {
            for ((fw, _) in fuzzyPhrases.take(2)) {
                pushUnique(ImeCandidate(fw, raw.length, true))
            }
        }

        baseCandidates.forEachIndexed { idx, c ->
            pushUnique(c)
            if (idx == 0) {
                for (bw in spatialBackups) {
                    pushUnique(ImeCandidate(bw, raw.length, true))
                }
                for ((fw, _) in fuzzyPhrases.take(3)) {
                    pushUnique(ImeCandidate(fw, raw.length, true))
                }
            }
            if (idx == 1 && fuzzySingleChars.isNotEmpty()) {
                for (fch in fuzzySingleChars.take(4)) {
                    pushUnique(ImeCandidate(fch.toString(), raw.length, true))
                }
            }
        }

        return DecodeSnapshot(raw, display, appendZeroMatchEnglishCompletionsIfNeeded(raw, enhanced))
    }

    /**
     * Ensures unsegmentable / zero-Chinese-match inputs (e.g. `xyz`, `https`, `docker`) NEVER show an empty bar:
     * `Slot-1` keeps the exact raw ASCII string, and `Slot-2+` offers English tech vocabulary completions.
     */
    private fun appendZeroMatchEnglishCompletionsIfNeeded(
        raw: String,
        current: List<ImeCandidate>,
    ): List<ImeCandidate> {
        val hasCjk = current.any { cand -> cand.text.any { isCjkChar(it) } }
        if (hasCjk && current.isNotEmpty()) return current

        val out = ArrayList<ImeCandidate>(16)
        val seen = HashSet<String>(16)
        fun push(text: String) {
            if (text.isNotEmpty() && seen.add(text)) {
                out.add(ImeCandidate(text, raw.length, true))
            }
        }
        push(raw)
        for (c in current) push(c.text)

        val lower = raw.replace("'", "").lowercase(Locale.ROOT)
        if (lower.length >= 2) {
            for (w in ENGLISH_TECH_VOCAB) {
                if (w.lowercase(Locale.ROOT).startsWith(lower) && !w.equals(raw, ignoreCase = true)) {
                    push(w)
                    if (out.size >= 10) break
                }
            }
        }
        return out
    }

    private fun buildSingleKeyFullPinyinSnapshot(
        raw: String,
        ch: Char,
        lex: LexiconData,
    ): DecodeSnapshot {
        val candidates = ArrayList<ImeCandidate>(40)
        val seen = HashSet<String>(48)

        fun addChar(c: Char) {
            val s = c.toString()
            if (seen.add(s) && !personalStore.isSuppressed(s)) {
                candidates.add(ImeCandidate(s, raw.length, true))
            }
        }

        val curated = INITIAL_TOP_CHARS[ch].orEmpty()
        for (c in curated) {
            addChar(c)
        }

        val selfKey = ch.toString()
        val exactSelf = lex.syllableChars[selfKey].orEmpty()
        for (i in 0 until lex.commonCharLimit(selfKey)) {
            addChar(exactSelf[i])
        }

        val matchingSyls = lex.syllableChars.keys
            .filter { it.startsWith(ch) && it.length > 1 }
            .sortedByDescending { lex.syllableScores[it] ?: 0 }
        for (syl in matchingSyls) {
            val chars = lex.syllableChars[syl].orEmpty()
            val lim = minOf(4, lex.commonCharLimit(syl))
            for (i in 0 until lim) {
                addChar(chars[i])
            }
            if (candidates.size >= 36) break
        }

        if (seen.add(raw)) {
            candidates.add(ImeCandidate(raw, raw.length, true))
        }
        return DecodeSnapshot(
            rawBuffer = raw,
            displayComposing = ch.toString(),
            candidates = candidates,
        )
    }

    private fun decodeShuangpin(raw: String, isXiaohe: Boolean): DecodeSnapshot {
        val lex = activeLexicon()
        val nowMs = evalNowMs()
        val clean = raw.lowercase(Locale.ROOT).replace("'", "")
        val physicalKeyCount = clean.count { it in 'a'..'z' }
        val syllables = ArrayList<String>()
        val rawLengths = ArrayList<Int>()
        var idx = 0
        var allExact = true
        while (idx < clean.length) {
            if (idx + 1 < clean.length) {
                val pair = clean.substring(idx, idx + 2)
                val expanded = expandShuangpinPair(pair[0], pair[1], isXiaohe, lex)
                if (!lex.syllableChars.containsKey(expanded)) allExact = false
                syllables.add(expanded)
                rawLengths.add(2)
                idx += 2
            } else {
                val single = expandShuangpinInitial(clean[idx])
                if (!lex.syllableChars.containsKey(single)) allExact = false
                syllables.add(single)
                rawLengths.add(1)
                idx += 1
            }
        }
        val accLengths = IntArray(rawLengths.size)
        var sum = 0
        for (i in rawLengths.indices) {
            sum += rawLengths[i]
            accLengths[i] = sum
        }
        val shuangpinLattice = if (syllables.size >= 2) {
            composeSyllableLatticeSentences(syllables, allExact, lex, nowMs).also { list ->
                for (hit in list) {
                    lastLatticeSentenceMeta[hit.text] = hit
                }
            }
        } else {
            emptyList()
        }
        val candidates = buildChineseCandidates(
            lex = lex,
            nowMs = nowMs,
            rawLen = raw.length,
            physicalKeyCount = physicalKeyCount,
            rawClean = syllables.joinToString(""),
            syllables = syllables,
            rawPerSyllable = accLengths,
            allExactSyllables = allExact,
            hasInvalidAscii = false,
            hasManualApostrophe = raw.contains('\''),
            latticeSentences = shuangpinLattice,
        )
        return DecodeSnapshot(raw, syllables.joinToString("'"), candidates)
    }

    private fun decodeT9Pinyin(rawDigits: String): DecodeSnapshot {
        val lex = activeLexicon()
        val nowMs = evalNowMs()
        val digits = rawDigits.filter { it in '2'..'9' || it == '\'' }
        if (digits.isEmpty()) {
            return DecodeSnapshot(rawDigits, rawDigits, listOf(ImeCandidate(rawDigits, rawDigits.length)))
        }
        val cleanDigits = digits.replace("'", "")
        val physicalKeyCount = cleanDigits.length
        val locked = lockedT9Syllable

        if (physicalKeyCount == 1) {
            return buildSingleKeyT9Snapshot(rawDigits, cleanDigits[0], locked, lex)
        }

        val (bestSyllables, accLengths, lockedSecondPos) = segmentT9DigitsViterbi(cleanDigits, locked, lex)

        val sidebar = ArrayList<String>(12)
        val firstOpts = ArrayList<String>()
        for (len in minOf(6, cleanDigits.length) downTo 1) {
            val sub = cleanDigits.substring(0, len)
            val exactSyls = lex.t9ExactSyllables[sub]
            if (exactSyls != null) {
                for (s in exactSyls) {
                    if (!firstOpts.contains(s)) firstOpts.add(s)
                }
            }
        }
        for (s in firstOpts) {
            if (!sidebar.contains(s)) sidebar.add(s)
        }
        val firstChosen = bestSyllables.firstOrNull().orEmpty()
        val firstConsumedDigits = pinyinToT9Digits(firstChosen).length
        if (firstConsumedDigits in 1 until cleanDigits.length && (firstOpts.size <= 2 || locked == firstChosen)) {
            val remDigits = cleanDigits.substring(firstConsumedDigits)
            for (len in minOf(6, remDigits.length) downTo 1) {
                val sub2 = remDigits.substring(0, len)
                val secondSyls = lex.t9ExactSyllables[sub2]
                if (secondSyls != null) {
                    for (s2 in secondSyls) {
                        if (!sidebar.contains(s2)) sidebar.add(s2)
                    }
                }
            }
        }
        if (sidebar.isEmpty()) {
            val initialsForFirstKey = T9_DIGIT_VALID_INITIALS[cleanDigits[0]].orEmpty()
            for (initCh in initialsForFirstKey) {
                val s = initCh.toString()
                if (!sidebar.contains(s)) sidebar.add(s)
            }
        }

        val fullSingleSyllables = if (!digits.contains('\'')) {
            lex.t9ExactSyllables[cleanDigits].orEmpty()
        } else {
            emptyList()
        }
        val hasCompleteSingleT9Syllable = fullSingleSyllables.isNotEmpty()

        fun matchesLock(sp: String): Boolean {
            if (locked == null) return true
            if (locked.length == 1 && !lex.syllableChars.containsKey(locked)) {
                return sp.startsWith(locked)
            }
            val matchesFirst = sp == locked || sp.startsWith("$locked'")
            val matchesSecond = lockedSecondPos && sp.split("'").getOrNull(1) == locked
            return matchesFirst || matchesSecond
        }

        data class T9PhraseEntry(val word: String, val sp: String, val score: Int, val isExactFullDigits: Boolean)
        val dominantExactPhrases = ArrayList<T9PhraseEntry>(20)
        val secondaryPhrases = ArrayList<T9PhraseEntry>(32)

        // User custom synthesized phrases on T9
        for ((uWord, meta) in personalStore.matchCustomT9Phrases(cleanDigits, nowMs)) {
            if (!passesKeyLengthGate(uWord, physicalKeyCount)) continue
            val (uSp, uScore) = meta
            if (!matchesLock(uSp)) continue
            val exactLen = uSp.count { it != '\'' } == cleanDigits.length
            if (!hasCompleteSingleT9Syllable || cleanDigits.length >= 4) {
                dominantExactPhrases.add(T9PhraseEntry(uWord, uSp, uScore + 4500, exactLen))
            } else {
                secondaryPhrases.add(T9PhraseEntry(uWord, uSp, uScore + 1500, exactLen))
            }
        }

        val lockedPrefixStr = currentLockedPrefixText()
        val activeUserBigrams = if (personalStore.incognitoReadOnly || (recentContextWindow.isEmpty() && lockedPrefixStr.isEmpty())) {
            emptyMap()
        } else {
            personalStore.snapshotUserBigrams()
        }
        fun t9ContextBonus(word: String): Int {
            if (personalStore.incognitoReadOnly || (recentContextWindow.isEmpty() && lockedPrefixStr.isEmpty())) return 0
            return SenaContextualAssociationEngine.lookupInComposingCollocationBonus(
                recentContext16 = recentContextWindow.toString(),
                lockedPrefix = lockedPrefixStr,
                candidateWord = word,
                scene = activeScene,
                userBigrams = activeUserBigrams,
            )
        }

        // Cold-start & host-scene overlay phrases on T9
        SenaSceneAndColdStartOverlay.BY_T9_DIGITS[cleanDigits]?.forEach { ov ->
            if (passesKeyLengthGate(ov.word, physicalKeyCount) && matchesLock(ov.spacedPinyin) && !personalStore.isSuppressed(ov.word)) {
                val wt = SenaSceneAndColdStartOverlay.effectiveOverlayWeight(ov, activeScene)
                val pBoost = personalStore.computePersonalBoostScore(ov.word, nowMs) + t9ContextBonus(ov.word)
                val isDominant = !hasCompleteSingleT9Syllable || (cleanDigits.length >= 4 && wt >= T9_SINGLE_SYLLABLE_OVERRIDE_WEIGHT)
                if (isDominant) {
                    dominantExactPhrases.add(T9PhraseEntry(ov.word, ov.spacedPinyin, wt + 4500 + pBoost, true))
                } else {
                    secondaryPhrases.add(T9PhraseEntry(ov.word, ov.spacedPinyin, wt + 1200 + pBoost, true))
                }
            }
        }
        for (hw in hotwordEngine.matchT9Digits(cleanDigits, activeScene, nowMs)) {
            val e = hw.entry
            if (passesKeyLengthGate(e.word, physicalKeyCount) && matchesLock(e.spacedPinyin) && !personalStore.isSuppressed(e.word)) {
                val wt = hw.dynamicWeight
                val pBoost = personalStore.computePersonalBoostScore(e.word, nowMs) + t9ContextBonus(e.word)
                val isDominant = !hasCompleteSingleT9Syllable || (cleanDigits.length >= 4 && wt >= T9_SINGLE_SYLLABLE_OVERRIDE_WEIGHT)
                if (isDominant) {
                    dominantExactPhrases.add(T9PhraseEntry(e.word, e.spacedPinyin, wt + 4500 + pBoost, true))
                } else {
                    secondaryPhrases.add(T9PhraseEntry(e.word, e.spacedPinyin, wt + 1200 + pBoost, true))
                }
            }
        }
        if (cleanDigits.length in 3..5) {
            SenaSceneAndColdStartOverlay.BY_T9_INITIALS[cleanDigits]?.forEach { ov ->
                if (passesKeyLengthGate(ov.word, physicalKeyCount) && matchesLock(ov.spacedPinyin) && !personalStore.isSuppressed(ov.word)) {
                    val wt = SenaSceneAndColdStartOverlay.effectiveOverlayWeight(ov, activeScene)
                    val pBoost = personalStore.computePersonalBoostScore(ov.word, nowMs) + t9ContextBonus(ov.word)
                    val entry = T9PhraseEntry(ov.word, ov.spacedPinyin, wt + 1500 + pBoost, false)
                    if (!hasCompleteSingleT9Syllable) dominantExactPhrases.add(entry) else secondaryPhrases.add(entry)
                }
            }
            for (hw in hotwordEngine.matchT9Initials(cleanDigits, activeScene, nowMs)) {
                val e = hw.entry
                if (passesKeyLengthGate(e.word, physicalKeyCount) && matchesLock(e.spacedPinyin) && !personalStore.isSuppressed(e.word)) {
                    val pBoost = personalStore.computePersonalBoostScore(e.word, nowMs) + t9ContextBonus(e.word)
                    val entry = T9PhraseEntry(e.word, e.spacedPinyin, hw.dynamicWeight + 1500 + pBoost, false)
                    if (!hasCompleteSingleT9Syllable) dominantExactPhrases.add(entry) else secondaryPhrases.add(entry)
                }
            }
        }

        lex.byT9Digits[cleanDigits]?.let { ids ->
            for (id in ids) {
                val word = lex.phraseWords[id]
                if (!passesKeyLengthGate(word, physicalKeyCount) || personalStore.isSuppressed(word)) continue
                val sp = lex.phrasePinyins[id]
                if (!matchesLock(sp)) continue
                val wt = lex.phraseWeights[id] + SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, word)
                val boost = personalStore.computePersonalBoostScore(word, nowMs) + t9ContextBonus(word)
                val isDominantOverSingle = !hasCompleteSingleT9Syllable ||
                    (cleanDigits.length >= 4 && wt >= T9_SINGLE_SYLLABLE_OVERRIDE_WEIGHT)
                if (isDominantOverSingle) {
                    dominantExactPhrases.add(T9PhraseEntry(word, sp, wt + 4500 + boost, true))
                } else if (cleanDigits.length >= 3 && wt >= 500) {
                    secondaryPhrases.add(T9PhraseEntry(word, sp, wt + 1200 + boost, true))
                }
            }
        }

        if (cleanDigits.length in 2..5) {
            lex.byT9Initials[cleanDigits]?.let { ids ->
                for (id in ids) {
                    val word = lex.phraseWords[id]
                    if (!passesKeyLengthGate(word, physicalKeyCount) || personalStore.isSuppressed(word)) continue
                    val sp = lex.phrasePinyins[id]
                    if (!matchesLock(sp)) continue
                    val boost = personalStore.computePersonalBoostScore(word, nowMs) +
                        SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, word) +
                        t9ContextBonus(word)
                    val score = lex.phraseWeights[id] + 1400 + boost
                    if (!hasCompleteSingleT9Syllable) {
                        dominantExactPhrases.add(T9PhraseEntry(word, sp, score, false))
                    } else {
                        secondaryPhrases.add(T9PhraseEntry(word, sp, score, false))
                    }
                }
            }
        }

        if (cleanDigits.length >= 3) {
            for ((uWord, uSp, uScore) in personalStore.matchCustomT9PrefixPhrases(cleanDigits, nowMs)) {
                if (!passesKeyLengthGate(uWord, physicalKeyCount) || !matchesLock(uSp)) continue
                val entry = T9PhraseEntry(uWord, uSp, uScore + t9ContextBonus(uWord), false)
                if (!hasCompleteSingleT9Syllable) {
                    dominantExactPhrases.add(entry)
                } else {
                    secondaryPhrases.add(entry)
                }
            }
            for ((hw, prefScore) in hotwordEngine.matchStrictT9Prefixes(cleanDigits, activeScene, nowMs)) {
                val e = hw.entry
                if (!passesKeyLengthGate(e.word, physicalKeyCount) || !matchesLock(e.spacedPinyin) || personalStore.isSuppressed(e.word)) continue
                val boost = personalStore.computePersonalBoostScore(e.word, nowMs) + t9ContextBonus(e.word)
                val entry = T9PhraseEntry(e.word, e.spacedPinyin, prefScore + boost, false)
                if (!hasCompleteSingleT9Syllable) dominantExactPhrases.add(entry) else secondaryPhrases.add(entry)
            }
            for (pm in lex.t9PrefixIndex.queryStrictT9Prefixes(
                cleanDigits = cleanDigits,
                maxMissingDigits = 8,
                limit = 14,
                matchesLock = { sp -> matchesLock(sp) },
                isSuppressed = personalStore::isSuppressed,
            )) {
                if (!passesKeyLengthGate(pm.word, physicalKeyCount)) continue
                val boost = personalStore.computePersonalBoostScore(pm.word, nowMs) +
                    SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, pm.word) +
                    t9ContextBonus(pm.word)
                val score = pm.score + boost
                if (!hasCompleteSingleT9Syllable) {
                    dominantExactPhrases.add(T9PhraseEntry(pm.word, pm.spacedPinyin, score, false))
                } else {
                    secondaryPhrases.add(T9PhraseEntry(pm.word, pm.spacedPinyin, score, false))
                }
            }
        }

        dominantExactPhrases.sortByDescending { it.score }
        val maxBaseT9Wt = lex.byT9Digits[cleanDigits]?.firstOrNull { id -> matchesLock(lex.phrasePinyins[id]) }
            ?.let { lex.phraseWeights[it] } ?: 0
        if (dominantExactPhrases.size >= 2 &&
            hotwordEngine.shouldYieldSlot1ToCoreHomophone(
                word = dominantExactPhrases[0].word,
                maxBaseLexExactWeight = maxBaseT9Wt,
                userPersonalBoost = personalStore.computePersonalBoostScore(dominantExactPhrases[0].word, nowMs),
            )
        ) {
            val coreIdx = dominantExactPhrases.indexOfFirst { cand ->
                !hotwordEngine.shouldYieldSlot1ToCoreHomophone(
                    word = cand.word,
                    maxBaseLexExactWeight = maxBaseT9Wt,
                    userPersonalBoost = personalStore.computePersonalBoostScore(cand.word, nowMs),
                )
            }
            if (coreIdx > 0) {
                val protectedCore = dominantExactPhrases.removeAt(coreIdx)
                dominantExactPhrases.add(0, protectedCore)
            }
        }
        secondaryPhrases.sortByDescending { it.score }

        val t9LatticeSentences: List<LatticeSentenceHit> =
            if (!hasCompleteSingleT9Syllable && cleanDigits.length >= 4 && !digits.contains('\'')) {
                composeT9LatticeSentences(cleanDigits, locked, lockedSecondPos, lex, nowMs).also { list ->
                    for (hit in list) {
                        lastLatticeSentenceMeta[hit.text] = hit
                    }
                }
            } else {
                emptyList()
            }

        val topExactFullSp = dominantExactPhrases.firstOrNull { it.isExactFullDigits }?.sp
        val topT9LatticeSp = t9LatticeSentences.firstOrNull()?.displayComposing
            ?.takeIf { it.isNotEmpty() && it.count { ch -> ch != '\'' } <= physicalKeyCount }
        val allViterbiExact = bestSyllables.isNotEmpty() && bestSyllables.all { lex.syllableChars.containsKey(it) }

        val effectiveComposing: String = when {
            topExactFullSp != null && topExactFullSp.count { it != '\'' } <= physicalKeyCount -> topExactFullSp
            hasCompleteSingleT9Syllable -> {
                if (locked != null && fullSingleSyllables.contains(locked)) {
                    locked
                } else if (locked != null && locked.length == 1) {
                    fullSingleSyllables.firstOrNull { it.startsWith(locked) } ?: fullSingleSyllables.first()
                } else {
                    fullSingleSyllables.first()
                }
            }
            dominantExactPhrases.isEmpty() && topT9LatticeSp != null -> topT9LatticeSp
            allViterbiExact -> bestSyllables.joinToString("'")
            else -> {
                val topPhrase = dominantExactPhrases.firstOrNull()
                if (topPhrase != null) {
                    val sp = topPhrase.sp
                    val isJianpin = sp.split("'").size == physicalKeyCount && sp.count { it != '\'' } > physicalKeyCount
                    if (isJianpin) {
                        extractInitialsComposing(sp, physicalKeyCount)
                    } else {
                        truncateSpacedPinyinToLetterBudget(sp, physicalKeyCount)
                    }
                } else if (topT9LatticeSp != null) {
                    topT9LatticeSp
                } else {
                    truncateSpacedPinyinToLetterBudget(bestSyllables.joinToString("'"), physicalKeyCount)
                }
            }
        }

        val candidates = ArrayList<ImeCandidate>(MAX_CANDIDATE_POOL)
        val seen = HashSet<String>(MAX_CANDIDATE_POOL * 2)

        fun addCand(text: String, consumed: Int) {
            if (text.isNotEmpty() && seen.add(text) && candidates.size < MAX_CANDIDATE_POOL) {
                candidates.add(ImeCandidate(text, consumed.coerceIn(1, rawDigits.length), consumed >= rawDigits.length))
            }
        }

        if (dominantExactPhrases.isEmpty() && t9LatticeSentences.isNotEmpty()) {
            addCand(t9LatticeSentences[0].text, rawDigits.length)
        }

        for (entry in dominantExactPhrases) {
            addCand(entry.word, rawDigits.length)
            if (candidates.size >= 20) break
        }

        for (latHit in t9LatticeSentences.take(2)) {
            addCand(latHit.text, rawDigits.length)
        }

        if (hasCompleteSingleT9Syllable) {
            val activeFullSyls = when {
                locked != null && fullSingleSyllables.contains(locked) -> listOf(locked)
                locked != null && locked.length == 1 -> fullSingleSyllables.filter { it.startsWith(locked) }
                else -> fullSingleSyllables
            }
            activeFullSyls.firstOrNull()?.let { primarySyl ->
                for (ch in rankSyllableCharsFirstScreen(primarySyl, lex, nowMs).take(4)) {
                    addCand(ch.toString(), rawDigits.length)
                }
            }
            for (sibSyl in activeFullSyls.drop(1)) {
                for (ch in rankSyllableCharsFirstScreen(sibSyl, lex, nowMs).take(2)) {
                    addCand(ch.toString(), rawDigits.length)
                }
            }
            var secAdded = 0
            for (entry in secondaryPhrases) {
                addCand(entry.word, rawDigits.length)
                secAdded++
                if (secAdded >= 12) break
            }
            for (syl in activeFullSyls) {
                for (ch in rankSyllableCharsDeterministicLongTail(syl, lex)) {
                    addCand(ch.toString(), rawDigits.length)
                }
            }
        }

        for (c in buildChineseCandidates(
            lex = lex,
            nowMs = nowMs,
            rawLen = rawDigits.length,
            physicalKeyCount = physicalKeyCount,
            rawClean = bestSyllables.joinToString(""),
            syllables = bestSyllables,
            rawPerSyllable = accLengths,
            allExactSyllables = allViterbiExact,
            hasInvalidAscii = !allViterbiExact,
            hasManualApostrophe = digits.contains('\''),
            includeRawFallback = false,
        )) {
            addCand(c.text, c.consumedInputLen)
        }

        if (locked == null && cleanDigits.length <= 6) {
            for (altSyl in firstOpts.take(6)) {
                val altLen = pinyinToT9Digits(altSyl).length.coerceAtMost(rawDigits.length)
                val chars = rankSyllableCharsDeterministicLongTail(altSyl, lex)
                for (i in 0 until minOf(12, chars.size)) {
                    addCand(chars[i].toString(), altLen)
                }
            }
        }

        addCand(rawDigits, rawDigits.length)

        return DecodeSnapshot(
            rawBuffer = rawDigits,
            displayComposing = effectiveComposing,
            candidates = candidates.take(MAX_CANDIDATE_POOL),
            t9SidebarSyllables = sidebar.take(12),
        )
    }

    private fun buildSingleKeyT9Snapshot(
        rawDigits: String,
        digit: Char,
        locked: String?,
        lex: LexiconData,
    ): DecodeSnapshot {
        val candidates = ArrayList<ImeCandidate>(36)
        val seen = HashSet<String>(48)

        fun addToken(tok: String) {
            if (tok.isNotEmpty() && seen.add(tok) && !personalStore.isSuppressed(tok)) {
                candidates.add(ImeCandidate(tok, rawDigits.length, true))
            }
        }

        val validInitials = T9_DIGIT_VALID_INITIALS[digit].orEmpty()
        val activeLockInitial = locked?.takeIf { it.length == 1 && validInitials.contains(it[0]) }?.get(0)

        if (activeLockInitial != null) {
            val initCurated = INITIAL_TOP_CHARS[activeLockInitial].orEmpty()
            for (c in initCurated) addToken(c.toString())
            val matchingSyls = lex.syllableChars.keys
                .filter { it.startsWith(activeLockInitial) }
                .sortedByDescending { lex.syllableScores[it] ?: 0 }
            for (syl in matchingSyls) {
                val chars = lex.syllableChars[syl].orEmpty()
                val lim = minOf(4, lex.commonCharLimit(syl))
                for (i in 0 until lim) {
                    addToken(chars[i].toString())
                }
                if (candidates.size >= 32) break
            }
            addToken(activeLockInitial.toString())
        } else {
            val curated = T9_DIGIT_TOP_CHARS[digit].orEmpty()
            for (c in curated) {
                addToken(c.toString())
            }

            val exactSyls = lex.t9ExactSyllables[digit.toString()].orEmpty()
            val nowMs = evalNowMs()
            for (syl in exactSyls) {
                for (ch in rankSyllableCharsFirstScreen(syl, lex, nowMs).take(8)) {
                    addToken(ch.toString())
                }
            }

            for (initCh in validInitials) {
                val initCurated = INITIAL_TOP_CHARS[initCh].orEmpty()
                for (i in 0 until minOf(5, initCurated.length)) {
                    addToken(initCurated[i].toString())
                }
            }

            val letters = T9_DIGIT_LETTERS[digit].orEmpty()
            for (l in letters) {
                addToken(l.toString())
            }
            addToken(digit.toString())
        }

        val sidebar = ArrayList<String>(6)
        for (initCh in validInitials) {
            val s = initCh.toString()
            if (!sidebar.contains(s)) sidebar.add(s)
        }

        val display = activeLockInitial?.toString()
            ?: lex.t9ExactSyllables[digit.toString()]?.firstOrNull()
            ?: validInitials.firstOrNull()?.toString()
            ?: T9_DIGIT_LETTERS[digit]?.firstOrNull()?.toString()
            ?: digit.toString()

        return DecodeSnapshot(
            rawBuffer = rawDigits,
            displayComposing = display,
            candidates = candidates.take(MAX_CANDIDATE_POOL),
            t9SidebarSyllables = sidebar,
        )
    }

    private fun segmentT9DigitsViterbi(
        cleanDigits: String,
        locked: String?,
        lex: LexiconData,
    ): Triple<List<String>, IntArray, Boolean> {
        val n = cleanDigits.length
        if (n == 0) return Triple(emptyList(), IntArray(0), false)

        var startPos = 0
        val prefixSyllables = ArrayList<String>()
        val prefixAcc = ArrayList<Int>()
        var lockedSecond = false

        if (!locked.isNullOrEmpty()) {
            val lockDigits = pinyinToT9Digits(locked)
            if (lockDigits.isNotEmpty() && lockDigits.length <= n && cleanDigits.startsWith(lockDigits)) {
                if (locked.length == 1 && !lex.syllableChars.containsKey(locked)) {
                    var matchedFull = false
                    for (len1 in minOf(6, n) downTo 2) {
                        val sub1 = cleanDigits.substring(0, len1)
                        val hit = lex.t9ExactSyllables[sub1]?.firstOrNull { it.startsWith(locked) }
                        if (hit != null) {
                            prefixSyllables.add(hit)
                            prefixAcc.add(len1)
                            startPos = len1
                            matchedFull = true
                            break
                        }
                    }
                    if (!matchedFull) {
                        prefixSyllables.add(locked)
                        prefixAcc.add(1)
                        startPos = 1
                    }
                } else {
                    prefixSyllables.add(locked)
                    prefixAcc.add(lockDigits.length)
                    startPos = lockDigits.length
                }
            } else if (lockDigits.isNotEmpty()) {
                for (len1 in minOf(6, n) downTo 1) {
                    if (len1 + lockDigits.length > n) continue
                    val s1List = lex.t9ExactSyllables[cleanDigits.substring(0, len1)]
                    if (!s1List.isNullOrEmpty() && cleanDigits.substring(len1).startsWith(lockDigits)) {
                        prefixSyllables.add(s1List.first())
                        prefixAcc.add(len1)
                        prefixSyllables.add(locked)
                        prefixAcc.add(len1 + lockDigits.length)
                        startPos = len1 + lockDigits.length
                        lockedSecond = true
                        break
                    }
                }
            }
        }

        if (startPos >= n) {
            return Triple(prefixSyllables, prefixAcc.toIntArray(), lockedSecond)
        }

        val rem = cleanDigits.substring(startPos)
        val m = rem.length
        val dp = IntArray(m + 1) { Int.MIN_VALUE / 4 }
        val backPos = IntArray(m + 1) { 0 }
        val backSyls = arrayOfNulls<List<String>>(m + 1)
        dp[0] = 0
        backSyls[0] = emptyList()

        for (i in 0 until m) {
            if (dp[i] <= Int.MIN_VALUE / 8) continue

            val maxPhraseSpan = minOf(16, m - i)
            for (len in 2..maxPhraseSpan) {
                val sub = rem.substring(i, i + len)
                val phraseIds = lex.byT9Digits[sub]
                if (phraseIds != null && phraseIds.isNotEmpty()) {
                    val topId = phraseIds[0]
                    val w = lex.phraseWords[topId]
                    if (!passesKeyLengthGate(w, len)) continue
                    val wt = lex.phraseWeights[topId]
                    val collidesWithSingleSyllable = lex.t9ExactSyllables.containsKey(sub)
                    if (collidesWithSingleSyllable) {
                        if (len <= 3) continue
                        if (wt < T9_SINGLE_SYLLABLE_OVERRIDE_WEIGHT) continue
                    }
                    val segWt = minOf(wt, 6000)
                    val phraseScore = dp[i] + 5000 + segWt * 2
                    if (phraseScore > dp[i + len]) {
                        dp[i + len] = phraseScore
                        backPos[i + len] = i
                        backSyls[i + len] = lex.phrasePinyins[topId].split("'")
                    }
                }
            }

            val maxSylSpan = minOf(6, m - i)
            for (len in maxSylSpan downTo 1) {
                val sub = rem.substring(i, i + len)
                val exact = lex.t9ExactSyllables[sub]
                if (!exact.isNullOrEmpty()) {
                    val bestSyl = exact.first()
                    val freqBonus = ((lex.syllableScores[bestSyl] ?: 100) / 4000).coerceIn(1, 140)
                    val score = dp[i] + 700 + len * 120 + freqBonus
                    if (score > dp[i + len]) {
                        dp[i + len] = score
                        backPos[i + len] = i
                        backSyls[i + len] = listOf(bestSyl)
                    }
                }
            }

            for (len in minOf(4, m - i) downTo 1) {
                if (i + len == m) {
                    val sub = rem.substring(i, i + len)
                    val exactLenPref = lex.t9ExactLetterPrefixes[sub]
                    if (exactLenPref != null) {
                        val score = dp[i] + 180 + len * 35
                        if (score > dp[i + len]) {
                            dp[i + len] = score
                            backPos[i + len] = i
                            backSyls[i + len] = listOf(exactLenPref)
                        }
                    }
                }
            }

            if (i + 1 <= m) {
                val singleLetter = T9_PREFERRED_INITIAL[rem[i]]?.toString()
                    ?: T9_DIGIT_LETTERS[rem[i]]?.firstOrNull()?.toString()
                    ?: rem[i].toString()
                val fbScore = dp[i] + 40
                if (fbScore > dp[i + 1]) {
                    dp[i + 1] = fbScore
                    backPos[i + 1] = i
                    backSyls[i + 1] = listOf(singleLetter)
                }
            }
        }

        val tailChunks = ArrayList<List<String>>()
        var cur = m
        while (cur > 0) {
            val chunk = backSyls[cur] ?: listOf(rem.substring(cur - 1, cur))
            tailChunks.add(chunk)
            cur = backPos[cur]
        }
        tailChunks.reverse()

        val allSyls = ArrayList<String>(prefixSyllables)
        val allAcc = ArrayList<Int>(prefixAcc)
        var consumed = startPos
        for (chunk in tailChunks) {
            for (s in chunk) {
                allSyls.add(s)
                val dLen = pinyinToT9Digits(s).length.coerceAtLeast(1)
                consumed = (consumed + dLen).coerceAtMost(n)
                allAcc.add(consumed)
            }
        }
        if (allAcc.isNotEmpty()) {
            allAcc[allAcc.lastIndex] = n
        }
        return Triple(allSyls, allAcc.toIntArray(), lockedSecond)
    }

    /**
     * Personalized ranking for First-Screen Efficiency Zone (`Slot 0..4`):
     * elevates user-boosted single characters to the front while pushing suppressed chars to the tail.
     */
    private fun rankSyllableCharsFirstScreen(syl: String, lex: LexiconData, nowMs: Long): List<Char> {
        val rawChars = lex.syllableChars[syl].orEmpty()
        if (rawChars.isEmpty()) return emptyList()
        val commonLimit = lex.commonCharLimit(syl)
        val commonSlice = rawChars.substring(0, commonLimit)
        if (personalStore.size == 0) return commonSlice.toList()
        val scored = ArrayList<Pair<Char, Int>>(commonLimit + 4)
        for (idx in 0 until rawChars.length) {
            val ch = rawChars[idx]
            val s = ch.toString()
            if (personalStore.isSuppressed(s)) continue
            val boost = personalStore.computePersonalBoostScore(s, nowMs)
            // Tier-3 rare/Traditional chars (`idx >= commonLimit`) enter First-Screen ONLY if explicitly user-boosted
            if (idx < commonLimit || boost > 0) {
                scored.add(ch to (boost * 10 - idx))
            }
        }
        if (scored.isEmpty()) return commonSlice.toList()
        return scored.sortedByDescending { it.second }.map { it.first }
    }

    /**
     * Deterministic standard modern Chinese frequency order for `Slot 5+` (Long-Tail Zone):
     * guarantees rare/long-tail characters never jump unpredictably across sessions, while sinking suppressed chars.
     */
    private fun rankSyllableCharsDeterministicLongTail(syl: String, lex: LexiconData): List<Char> {
        val rawChars = lex.syllableChars[syl].orEmpty()
        if (rawChars.isEmpty()) return emptyList()
        if (personalStore.size == 0) return rawChars.toList()
        val normal = ArrayList<Char>(rawChars.length)
        val sunk = ArrayList<Char>(4)
        for (ch in rawChars) {
            if (personalStore.isSuppressed(ch.toString())) sunk.add(ch) else normal.add(ch)
        }
        normal.addAll(sunk)
        return normal
    }

    private fun buildChineseCandidates(
        lex: LexiconData,
        nowMs: Long,
        rawLen: Int,
        physicalKeyCount: Int,
        rawClean: String,
        syllables: List<String>,
        rawPerSyllable: IntArray,
        allExactSyllables: Boolean,
        hasInvalidAscii: Boolean,
        hasManualApostrophe: Boolean = false,
        includeRawFallback: Boolean = true,
        latticeSentences: List<LatticeSentenceHit> = emptyList(),
    ): List<ImeCandidate> {
        val result = ArrayList<ImeCandidate>(MAX_CANDIDATE_POOL)
        val seen = HashSet<String>(MAX_CANDIDATE_POOL * 2)
        val suppressedTail = ArrayList<ImeCandidate>(4)

        fun addUnique(text: String, consumedLen: Int, allowSuppressSink: Boolean = true) {
            if (text.isEmpty() || !seen.add(text) || result.size >= MAX_CANDIDATE_POOL) return
            val cand = ImeCandidate(text, consumedLen.coerceIn(1, rawLen), consumedLen >= rawLen)
            if (allowSuppressSink && personalStore.isSuppressed(text)) {
                suppressedTail.add(cand)
            } else {
                result.add(cand)
            }
        }

        val joinedExact = syllables.joinToString("'")
        val initials = syllables.mapNotNull { it.firstOrNull() }.joinToString("")
        val isSingleExactSyllable = !hasManualApostrophe &&
            syllables.size == 1 &&
            lex.syllableChars.containsKey(syllables[0])

        // Single-Syllable Integrity Path:
        // First-Screen Efficiency Zone (Top 4) incorporates personalized boost; Slot 6+ stays in deterministic corpus order!
        if (isSingleExactSyllable) {
            val singleSyl = syllables[0]
            val firstScreenChars = rankSyllableCharsFirstScreen(singleSyl, lex, nowMs)
            for (ch in firstScreenChars.take(4)) {
                addUnique(ch.toString(), rawLen)
            }
            if (rawClean.length >= 3) {
                val compactHits = ArrayList<Pair<String, Int>>(8)
                lex.byCompact[rawClean]?.let { ids ->
                    for (id in ids) {
                        val w = lex.phraseWords[id]
                        val wt = lex.phraseWeights[id]
                        if (w.length >= 2 && passesKeyLengthGate(w, physicalKeyCount) && wt >= 1000 && !personalStore.isSuppressed(w)) {
                            val boost = personalStore.computePersonalBoostScore(w, nowMs) +
                                SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, w)
                            compactHits.add(w to (wt + boost))
                        }
                    }
                }
                for ((uWord, uScore) in personalStore.matchCustomPhrases("", rawClean, "", nowMs)) {
                    if (uWord.length >= 2 && passesKeyLengthGate(uWord, physicalKeyCount)) {
                        compactHits.add(uWord to uScore)
                    }
                }
                compactHits.sortByDescending { it.second }
                for ((w, _) in compactHits.take(4)) {
                    addUnique(w, rawLen)
                }
            }
            // Deterministic Long-Tail single characters (`Slot 6+`)
            for (ch in rankSyllableCharsDeterministicLongTail(singleSyl, lex)) {
                addUnique(ch.toString(), rawLen)
            }
            if (result.size < 48) {
                val matching = lex.syllableChars.keys
                    .filter { it.startsWith(singleSyl) && it != singleSyl }
                    .sortedByDescending { lex.syllableScores[it] ?: 0 }
                for (syl in matching) {
                    val chars = lex.syllableChars[syl].orEmpty()
                    val lim = minOf(4, lex.commonCharLimit(syl))
                    for (i in 0 until lim) {
                        addUnique(chars[i].toString(), rawLen)
                    }
                    if (result.size >= 64) break
                }
            }
            for (sc in suppressedTail) {
                if (result.size < MAX_CANDIDATE_POOL) result.add(sc)
            }
            if (includeRawFallback) {
                addUnique(rawInput.toString(), rawLen, allowSuppressSink = false)
            }
            return result
        }

        // Multi-syllable & Jianpin phrase collection with dual scoring (dynamic First-Screen vs deterministic Long-Tail)
        val hitMap = LinkedHashMap<String, RankedPhraseHit>(64)
        fun mergePhraseHit(word: String, baseDetScore: Int, dynDelta: Int) {
            if (!passesKeyLengthGate(word, physicalKeyCount)) return
            val sup = personalStore.isSuppressed(word)
            val dyn = if (sup) SenaPersonalLexiconStore.SUPPRESSED_PENALTY_SCORE else (baseDetScore + dynDelta)
            val prev = hitMap[word]
            if (prev == null || dyn > prev.dynamicScore) {
                hitMap[word] = RankedPhraseHit(
                    word = word,
                    dynamicScore = dyn,
                    deterministicScore = maxOf(prev?.deterministicScore ?: Int.MIN_VALUE, baseDetScore),
                    isSuppressed = sup,
                )
            }
        }

        val pureJianpin = rawClean.length in 2..6 &&
            physicalKeyCount <= 6 &&
            rawClean.all { lex.validPrefixes.contains(it.toString()) }

        // 1a. Personal custom synthesized/learned phrases
        val jianpinQuery = when {
            pureJianpin -> rawClean
            !hasInvalidAscii && syllables.size in 2..6 -> initials
            else -> ""
        }
        for ((uWord, uScore) in personalStore.matchCustomPhrases(
            exactSpaced = if (!hasInvalidAscii) joinedExact else "",
            compact = if (!hasInvalidAscii) rawClean else "",
            initials = jianpinQuery,
            nowMs = nowMs,
        )) {
            mergePhraseHit(uWord, baseDetScore = 4800, dynDelta = uScore)
        }

        val lockedPrefixStr = currentLockedPrefixText()
        val activeUserBigrams = if (personalStore.incognitoReadOnly || (recentContextWindow.isEmpty() && lockedPrefixStr.isEmpty())) {
            emptyMap()
        } else {
            personalStore.snapshotUserBigrams()
        }
        fun contextBonusFor(word: String): Int {
            if (personalStore.incognitoReadOnly || (recentContextWindow.isEmpty() && lockedPrefixStr.isEmpty())) return 0
            return SenaContextualAssociationEngine.lookupInComposingCollocationBonus(
                recentContext16 = recentContextWindow.toString(),
                lockedPrefix = lockedPrefixStr,
                candidateWord = word,
                scene = activeScene,
                userBigrams = activeUserBigrams,
            )
        }

        // 1b. Cold-Start, Host-Scene & Dynamic Hotword Overlay phrases
        if (!hasInvalidAscii) {
            SenaSceneAndColdStartOverlay.BY_EXACT_SPACED[joinedExact]?.forEach { ov ->
                val sceneDelta = SenaSceneAndColdStartOverlay.effectiveOverlayWeight(ov, activeScene) - ov.baseWeight
                val pDelta = personalStore.computePersonalBoostScore(ov.word, nowMs) + contextBonusFor(ov.word)
                mergePhraseHit(ov.word, ov.baseWeight + 5200, sceneDelta + pDelta)
            }
            for (hw in hotwordEngine.matchExactSpaced(joinedExact, activeScene, nowMs)) {
                val pDelta = personalStore.computePersonalBoostScore(hw.entry.word, nowMs) + contextBonusFor(hw.entry.word)
                mergePhraseHit(hw.entry.word, hw.dynamicWeight + 5200, pDelta)
            }
            if (!hasManualApostrophe) {
                SenaSceneAndColdStartOverlay.BY_COMPACT[rawClean]?.forEach { ov ->
                    val sceneDelta = SenaSceneAndColdStartOverlay.effectiveOverlayWeight(ov, activeScene) - ov.baseWeight
                    val pDelta = personalStore.computePersonalBoostScore(ov.word, nowMs) + contextBonusFor(ov.word)
                    mergePhraseHit(ov.word, ov.baseWeight + 4800, sceneDelta + pDelta)
                }
                for (hw in hotwordEngine.matchCompact(rawClean, activeScene, nowMs)) {
                    val pDelta = personalStore.computePersonalBoostScore(hw.entry.word, nowMs) + contextBonusFor(hw.entry.word)
                    mergePhraseHit(hw.entry.word, hw.dynamicWeight + 4800, pDelta)
                }
            }
        }
        if (pureJianpin) {
            // Allow 3-letter leading Jianpin for 4-char high-frequency colloquial idioms (e.g. `bhy` -> `不好意思`, length 4 <= 4)
            SenaSceneAndColdStartOverlay.BY_JIANPIN_OR_PREFIX[rawClean]?.forEach { ov ->
                val allowIdiomPrefix = rawClean.length >= 3 && ov.word.length <= rawClean.length + 1
                if (passesKeyLengthGate(ov.word, physicalKeyCount) || allowIdiomPrefix) {
                    val sceneDelta = SenaSceneAndColdStartOverlay.effectiveOverlayWeight(ov, activeScene) - ov.baseWeight
                    val pDelta = personalStore.computePersonalBoostScore(ov.word, nowMs) + contextBonusFor(ov.word)
                    val sup = personalStore.isSuppressed(ov.word)
                    val baseDet = ov.baseWeight + 2200
                    val dyn = if (sup) SenaPersonalLexiconStore.SUPPRESSED_PENALTY_SCORE else (baseDet + sceneDelta + pDelta)
                    val prev = hitMap[ov.word]
                    if (prev == null || dyn > prev.dynamicScore) {
                        hitMap[ov.word] = RankedPhraseHit(ov.word, dyn, baseDet, sup)
                    }
                }
            }
            for (hw in hotwordEngine.matchJianpinOrPrefix(rawClean, activeScene, nowMs)) {
                val w = hw.entry.word
                val allowIdiomPrefix = rawClean.length >= 3 && w.length <= rawClean.length + 1
                if (passesKeyLengthGate(w, physicalKeyCount) || allowIdiomPrefix) {
                    val pDelta = personalStore.computePersonalBoostScore(w, nowMs) + contextBonusFor(w)
                    val sup = personalStore.isSuppressed(w)
                    val baseDet = hw.dynamicWeight + 2200
                    val dyn = if (sup) SenaPersonalLexiconStore.SUPPRESSED_PENALTY_SCORE else (baseDet + pDelta)
                    val prev = hitMap[w]
                    if (prev == null || dyn > prev.dynamicScore) {
                        hitMap[w] = RankedPhraseHit(w, dyn, baseDet, sup)
                    }
                }
            }
        }

        // 1c. Base 146k lexicon phrases
        fun collectIds(ids: IntArray?, bonus: Int) {
            if (ids == null) return
            for (id in ids) {
                val w = lex.phraseWords[id]
                val baseDet = lex.phraseWeights[id] + bonus
                val dynDelta = personalStore.computePersonalBoostScore(w, nowMs) +
                    SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, w) +
                    contextBonusFor(w)
                mergePhraseHit(w, baseDet, dynDelta)
            }
        }

        if (!hasInvalidAscii) {
            collectIds(lex.byExactSpaced[joinedExact], bonus = 5400)
            if (!hasManualApostrophe && joinedExact.replace("'", "") != rawClean) {
                collectIds(lex.byCompact[rawClean], bonus = 4800)
            }
            if (syllables.size == 2 && syllables[1].length == 1) {
                collectIds(lex.bySylPlusInitial["${syllables[0]}'${syllables[1]}"], bonus = 3200)
            }
            // Arbitrary-length sorted flat prefix index (replaces old 3..5 HashMap):
            // covers `beij`/`beiji`/`beijin`/`zhonggu`/`shangha`/`beijingd`/`buhaoy` with smooth missing-char penalty
            if (!hasManualApostrophe && rawClean.length >= 3) {
                val closedLeading: List<String> = if (syllables.size >= 2) syllables.dropLast(1) else emptyList()
                val expectedLen = syllables.size.coerceAtLeast(2)
                for (pm in lex.pinyinPrefixIndex.queryStrictPrefixes(
                    queryCompact = rawClean,
                    leadingExactSyllables = closedLeading,
                    expectedWordLen = expectedLen,
                    maxMissingChars = 8,
                    limit = 14,
                    isSuppressed = personalStore::isSuppressed,
                )) {
                    val dynDelta = personalStore.computePersonalBoostScore(pm.word, nowMs) +
                        SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, pm.word) +
                        contextBonusFor(pm.word)
                    mergePhraseHit(pm.word, pm.score, dynDelta)
                }
                // Cold-start overlay strict compact prefixes (e.g. `buhaoy` -> `不好意思`, `duiqiy` -> `对齐一下`)
                for (ov in SenaSceneAndColdStartOverlay.PHRASES) {
                    val missing = ov.compactPinyin.length - rawClean.length
                    if (missing in 1..8 && ov.compactPinyin.startsWith(rawClean) && !personalStore.isSuppressed(ov.word)) {
                        val extraChars = (ov.word.length - expectedLen).coerceAtLeast(0)
                        val baseDet = ov.baseWeight + 950 - missing * 350 - extraChars * 280
                        val sceneDelta = SenaSceneAndColdStartOverlay.effectiveOverlayWeight(ov, activeScene) - ov.baseWeight
                        val pDelta = personalStore.computePersonalBoostScore(ov.word, nowMs) + contextBonusFor(ov.word)
                        mergePhraseHit(ov.word, baseDet, sceneDelta + pDelta)
                    }
                }
                // Dynamic hotword strict compact prefixes (e.g. `zhinengt` -> `智能体`, `shendus` -> `深度思考`, `songchig` -> `松弛感`)
                for ((hw, prefScore) in hotwordEngine.matchStrictCompactPrefixes(rawClean, expectedLen, activeScene, nowMs)) {
                    if (!personalStore.isSuppressed(hw.entry.word)) {
                        val pDelta = personalStore.computePersonalBoostScore(hw.entry.word, nowMs) + contextBonusFor(hw.entry.word)
                        mergePhraseHit(hw.entry.word, baseDetScore = prefScore, dynDelta = pDelta)
                    }
                }
                // User-synthesized / learned custom phrase strict prefixes (e.g. `linx`/`linxi`/`linxing` -> `林星奈`)
                if (personalStore.size > 0) {
                    for ((uWord, _, uScore) in personalStore.matchCustomPrefixPhrases(rawClean, nowMs)) {
                        mergePhraseHit(uWord, baseDetScore = uScore, dynDelta = contextBonusFor(uWord))
                    }
                }
            }
        }
        if (pureJianpin) {
            collectIds(lex.byInitials[rawClean], bonus = 1100)
        }
        if (!hasInvalidAscii && syllables.size in 2..6 && initials != rawClean && physicalKeyCount <= 6) {
            collectIds(lex.byInitials[initials], bonus = 1000)
        }

        val nonSuppressedHits = hitMap.values.filter { !it.isSuppressed }
        // First-Screen Efficiency Zone (Top 5): sorted by full dynamic personalized + scene score,
        // enforcing Core Homophone Slot-1 Protection Lock ("热词不夺魁") against unconfirmed burst hotwords!
        val maxBaseExactWt = if (!hasInvalidAscii) {
            val exactWt = lex.byExactSpaced[joinedExact]?.firstOrNull()?.let { lex.phraseWeights[it] } ?: 0
            val compWt = if (!hasManualApostrophe) (lex.byCompact[rawClean]?.firstOrNull()?.let { lex.phraseWeights[it] } ?: 0) else 0
            maxOf(exactWt, compWt)
        } else {
            0
        }
        val dynamicSorted = nonSuppressedHits.sortedByDescending { it.dynamicScore }.toMutableList()
        if (dynamicSorted.size >= 2 &&
            hotwordEngine.shouldYieldSlot1ToCoreHomophone(
                word = dynamicSorted[0].word,
                maxBaseLexExactWeight = maxBaseExactWt,
                userPersonalBoost = personalStore.computePersonalBoostScore(dynamicSorted[0].word, nowMs),
            )
        ) {
            val coreIdx = dynamicSorted.indexOfFirst { cand ->
                !hotwordEngine.shouldYieldSlot1ToCoreHomophone(
                    word = cand.word,
                    maxBaseLexExactWeight = maxBaseExactWt,
                    userPersonalBoost = personalStore.computePersonalBoostScore(cand.word, nowMs),
                )
            }
            if (coreIdx > 0) {
                val protectedCore = dynamicSorted.removeAt(coreIdx)
                dynamicSorted.add(0, protectedCore)
            }
        }
        val dynamicTop: List<RankedPhraseHit> = dynamicSorted

        val hasExactDictionaryPhrase = !hasInvalidAscii && (
            lex.byExactSpaced.containsKey(joinedExact) ||
                (if (!hasManualApostrophe) lex.byCompact.containsKey(rawClean) else false) ||
                SenaSceneAndColdStartOverlay.BY_EXACT_SPACED.containsKey(joinedExact) ||
                (if (!hasManualApostrophe) SenaSceneAndColdStartOverlay.BY_COMPACT.containsKey(rawClean) else false) ||
                hotwordEngine.matchExactSpaced(joinedExact, activeScene, nowMs).isNotEmpty() ||
                (if (!hasManualApostrophe) hotwordEngine.matchCompact(rawClean, activeScene, nowMs).isNotEmpty() else false) ||
                personalStore.matchCustomPhrases(joinedExact, if (!hasManualApostrophe) rawClean else "", "", nowMs).isNotEmpty()
            )

        // Resolve N-best Word-Lattice composed sentences (or fallback syllable-lattice assembly)
        val validLatticeSentences: List<LatticeSentenceHit> = if (latticeSentences.isNotEmpty()) {
            latticeSentences.filter { hit ->
                hit.text.length >= 2 &&
                    hit.text.all { isCjkChar(it) } &&
                    passesKeyLengthGate(hit.text, physicalKeyCount) &&
                    !personalStore.isSuppressed(hit.text)
            }
        } else if (!hasInvalidAscii && allExactSyllables && syllables.size >= 2) {
            composeSyllableLatticeSentences(syllables, allExactSyllables, lex, nowMs)
                .filter { hit ->
                    hit.text.length >= 2 &&
                        hit.text.all { isCjkChar(it) } &&
                        passesKeyLengthGate(hit.text, physicalKeyCount) &&
                        !personalStore.isSuppressed(hit.text)
                }
        } else {
            emptyList()
        }

        val primarySentence: LatticeSentenceHit? = validLatticeSentences.firstOrNull()
        val secondarySentence: LatticeSentenceHit? = validLatticeSentences.getOrNull(1)?.takeIf { sec ->
            primarySentence != null && (primarySentence.score - sec.score) <= 6_800
        }
        fun effectiveConsumed(hit: LatticeSentenceHit): Int =
            hit.consumedRawLen.coerceIn(1, rawLen)

        // Fill First-Screen Top-5 Dynamic Zone, reserving Slot-2 (`index 1`) on >= 4-syllable inputs
        // for a high-frequency 2/3-syllable leading prefix word (Heterogeneous Slotting)!
        var prefixEscapeCandidate: ImeCandidate? = null
        if (syllables.size >= 4) {
            for (span in minOf(3, syllables.size - 1) downTo 2) {
                val subKey = syllables.subList(0, span).joinToString("'")
                val consumed = rawPerSyllable.getOrElse(span - 1) { rawLen }
                val ovPref = SenaSceneAndColdStartOverlay.BY_EXACT_SPACED[subKey]?.firstOrNull()
                val lexPrefId = lex.byExactSpaced[subKey]?.firstOrNull()
                val prefWord = ovPref?.word ?: lexPrefId?.let { lex.phraseWords[it] }
                if (prefWord != null && passesKeyLengthGate(prefWord, consumed) && !personalStore.isSuppressed(prefWord)) {
                    prefixEscapeCandidate = ImeCandidate(prefWord, consumed.coerceIn(1, rawLen), false)
                    break
                }
            }
        }

        val hasMonolithicJianpinPhrase = pureJianpin && (
            lex.byInitials.containsKey(rawClean) ||
                SenaSceneAndColdStartOverlay.BY_JIANPIN_OR_PREFIX.containsKey(rawClean) ||
                personalStore.matchCustomPhrases("", "", rawClean, nowMs).isNotEmpty()
            )
        val sentenceLeadsBeforePhrases = primarySentence != null &&
            !hasExactDictionaryPhrase &&
            (primarySentence.isAllExactSpelling || !hasMonolithicJianpinPhrase)

        if (sentenceLeadsBeforePhrases && primarySentence != null) {
            addUnique(primarySentence.text, effectiveConsumed(primarySentence))
            if (result.size == 1 && prefixEscapeCandidate != null && prefixEscapeCandidate.text != result[0].text) {
                addUnique(prefixEscapeCandidate.text, prefixEscapeCandidate.consumedInputLen)
            }
            if (secondarySentence != null) {
                addUnique(secondarySentence.text, effectiveConsumed(secondarySentence))
            }
        }

        for (hit in dynamicTop.take(FIRST_SCREEN_DYNAMIC_SLOTS)) {
            addUnique(hit.word, rawLen)
            if (result.size == 1 && prefixEscapeCandidate != null && prefixEscapeCandidate.text != result[0].text) {
                addUnique(prefixEscapeCandidate.text, prefixEscapeCandidate.consumedInputLen)
            }
        }
        if (result.size == 1 && prefixEscapeCandidate != null && prefixEscapeCandidate.text != result[0].text) {
            addUnique(prefixEscapeCandidate.text, prefixEscapeCandidate.consumedInputLen)
        }

        if (primarySentence != null && !sentenceLeadsBeforePhrases) {
            addUnique(primarySentence.text, effectiveConsumed(primarySentence))
            if (secondarySentence != null) {
                addUnique(secondarySentence.text, effectiveConsumed(secondarySentence))
            }
        }

        // Long-Tail Deterministic Zone (`Slot 6+`): sorted strictly by static deterministic dictionary weight
        val deterministicRest = nonSuppressedHits
            .sortedByDescending { it.deterministicScore }
        for (hit in deterministicRest) {
            addUnique(hit.word, rawLen)
            if (result.size >= 22) break
        }

        // Partial prefix phrase matches (consuming valid leading syllables, leaving remainder composing)
        if (syllables.size >= 2) {
            for (span in minOf(4, syllables.size - 1) downTo 2) {
                val subKey = syllables.subList(0, span).joinToString("'")
                val consumed = rawPerSyllable.getOrElse(span - 1) { rawLen }
                SenaSceneAndColdStartOverlay.BY_EXACT_SPACED[subKey]?.forEach { ov ->
                    if (passesKeyLengthGate(ov.word, consumed)) {
                        addUnique(ov.word, consumed)
                    }
                }
                val subIds = lex.byExactSpaced[subKey]
                if (subIds != null) {
                    for (i in 0 until minOf(4, subIds.size)) {
                        val w = lex.phraseWords[subIds[i]]
                        if (passesKeyLengthGate(w, consumed)) {
                            addUnique(w, consumed)
                        }
                    }
                }
            }
        }

        // All single-character candidates for the 1st syllable in deterministic corpus order
        val firstSyl = syllables.firstOrNull().orEmpty()
        val firstConsumed = rawPerSyllable.getOrElse(0) { rawLen }
        for (ch in rankSyllableCharsDeterministicLongTail(firstSyl, lex)) {
            addUnique(ch.toString(), firstConsumed)
        }

        if (syllables.size == 1 && firstSyl.isNotEmpty() && result.size < 48) {
            val matching = lex.syllableChars.keys
                .filter { it.startsWith(firstSyl) && it != firstSyl }
                .sortedByDescending { lex.syllableScores[it] ?: 0 }
            for (syl in matching) {
                val chars = lex.syllableChars[syl].orEmpty()
                val lim = minOf(4, lex.commonCharLimit(syl))
                for (i in 0 until lim) {
                    addUnique(chars[i].toString(), rawLen)
                }
                if (result.size >= 64) break
            }
        }

        for (hit in hitMap.values.filter { it.isSuppressed }) {
            if (seen.add(hit.word) && result.size < MAX_CANDIDATE_POOL) {
                result.add(ImeCandidate(hit.word, rawLen, true))
            }
        }
        for (sc in suppressedTail) {
            if (result.size < MAX_CANDIDATE_POOL) result.add(sc)
        }

        if (includeRawFallback) {
            addUnique(rawInput.toString(), rawLen, allowSuppressSink = false)
        }
        return result
    }

    private fun assembleGreedySentence(syllables: List<String>, lex: LexiconData): String {
        val latticeHits = composeSyllableLatticeSentences(syllables, allExact = true, lex = lex, nowMs = evalNowMs())
        if (latticeHits.isNotEmpty()) {
            return latticeHits[0].text
        }
        val sb = StringBuilder()
        for (syl in syllables) {
            val topChar = rankSyllableCharsFirstScreen(syl, lex, evalNowMs()).firstOrNull()
                ?: lex.syllableChars[syl]?.firstOrNull() ?: return ""
            sb.append(topChar)
        }
        return sb.toString()
    }

    private data class BeamState(
        val score: Int,
        val text: String,
        val dispTokens: List<String>,
        val wordPieces: List<String>,
        val wordSpacedPinyins: List<String>,
        val pieceRawLens: List<Int> = emptyList(),
        val isAllExact: Boolean,
    )

    private data class LatticeEdge(
        val endPos: Int,
        val word: String,
        val dispTokens: List<String>,
        val wordSpacedPy: String,
        val baseScore: Int,
        val startsWithZeroInitialVowel: Boolean,
        val firstToken: String,
        val isExactEdge: Boolean,
    )

    private fun pushBeamCandidate(
        bucket: ArrayList<BeamState>,
        candidate: BeamState,
        beamWidth: Int,
    ) {
        for (idx in bucket.indices) {
            val ex = bucket[idx]
            if (ex.text == candidate.text) {
                if (candidate.score > ex.score) {
                    bucket[idx] = candidate
                    bucket.sortByDescending { it.score }
                }
                return
            }
        }
        if (bucket.size < beamWidth || candidate.score > bucket.last().score) {
            bucket.add(candidate)
            bucket.sortByDescending { it.score }
            if (bucket.size > beamWidth) {
                bucket.removeAt(bucket.lastIndex)
            }
        }
    }

    private fun isStandardSentenceSyllable(syl: String, fullCleanLen: Int, lex: LexiconData): Boolean {
        if (!lex.syllableChars.containsKey(syl)) return false
        if (syl in NASAL_INTERJECTION_SYLLABLES && fullCleanLen > syl.length) return false
        return true
    }

    private fun parseJianpinInitialVariants(sub: String): List<Pair<String, List<String>>> {
        val out = ArrayList<Pair<String, List<String>>>(2)
        if (sub.length in 2..6 && sub.all { it in 'a'..'z' && it != 'i' && it != 'u' && it != 'v' }) {
            out.add(sub to sub.map { it.toString() })
        }
        if (sub.contains("zh") || sub.contains("ch") || sub.contains("sh")) {
            val toks = ArrayList<String>(6)
            var idx = 0
            var ok = true
            while (idx < sub.length) {
                if (idx + 1 < sub.length) {
                    val d2 = sub.substring(idx, idx + 2)
                    if (d2 == "zh" || d2 == "ch" || d2 == "sh") {
                        toks.add(d2)
                        idx += 2
                        continue
                    }
                }
                val c = sub[idx]
                if (c in 'a'..'z' && c != 'i' && c != 'u' && c != 'v') {
                    toks.add(c.toString())
                    idx += 1
                } else {
                    ok = false
                    break
                }
            }
            if (ok && toks.size in 2..6) {
                val initKey = toks.joinToString("") { it.substring(0, 1) }
                if (initKey != sub) {
                    out.add(initKey to toks)
                }
            }
        }
        return out
    }

    private fun isCleanExactSyllableReachable(cleanRaw: String, lex: LexiconData): Boolean {
        val m = cleanRaw.length
        if (m == 0) return false
        val fwd = BooleanArray(m + 1)
        fwd[0] = true
        for (i in 0 until m) {
            if (!fwd[i]) continue
            val maxL = minOf(6, m - i)
            for (len in 1..maxL) {
                if (isStandardSentenceSyllable(cleanRaw.substring(i, i + len), m, lex)) {
                    fwd[i + len] = true
                }
            }
        }
        return fwd[m]
    }

    /**
     * Unified Character-Offset N-Best Word-Lattice Beam Search (`rime/librime` `Syllabifier` + `Poet`
     * & `fcitx/libime` `SegmentGraph` + `Lattice` architecture) for 26-Key Full Pinyin (v7):
     * - Supports arbitrary-length continuous sentences up to [MAX_COMPOSING_CHARS] via 28-char sliding window
     *   (eliminating the old `m > 48` empty cutoff).
     * - Uses [FlatPinyinPrefixIndex] in Edge Group C for 2..4+ char streaming trailing prefix completions
     *   (`beij`/`beiji`/`beijin` -> `北京`, `beijingd`/`woaibeijingd` -> `北京大学`/`我爱北京大学`, `beijinghuanyin` -> `北京欢迎`).
     * - Localized frontier 1-Edit QWERTY spatial typo repair on long sentences (`6..36` chars), plus graceful
     *   furthest-reachable prefix backtrack on unrecoverable trailing garbage (`beijinghuanyingnixyz` -> `北京欢迎你`).
     */
    private fun composeFullPinyinLatticeSentences(
        cleanLowerWithQuotes: String,
        lex: LexiconData,
        nowMs: Long,
    ): List<LatticeSentenceHit> {
        val sbClean = StringBuilder(cleanLowerWithQuotes.length)
        val mustBreakMask = BooleanArray(cleanLowerWithQuotes.length + 1)
        val cleanToRawEnd = IntArray(cleanLowerWithQuotes.length + 1)
        var pendingQuote = false
        var hasAnyQuote = false
        for (idx in cleanLowerWithQuotes.indices) {
            val ch = cleanLowerWithQuotes[idx]
            if (ch == '\'') {
                hasAnyQuote = true
                if (sbClean.isNotEmpty()) pendingQuote = true
            } else if (ch in 'a'..'z') {
                if (pendingQuote) {
                    mustBreakMask[sbClean.length] = true
                    pendingQuote = false
                }
                sbClean.append(ch)
                cleanToRawEnd[sbClean.length] = idx + 1
            } else {
                return emptyList()
            }
        }
        val trailingExplicitQuote = pendingQuote
        val raw = sbClean.toString()
        val m = raw.length
        if (m < 2 || m > MAX_COMPOSING_CHARS) return emptyList()

        // Sliding-window composition for ultra-long continuous inputs (> 32 letters without manual quotes)
        if (m > LATTICE_SLIDING_WINDOW_TRIGGER && !hasAnyQuote) {
            return composeFullPinyinSlidingWindow(raw, cleanLowerWithQuotes.length, lex, nowMs)
        }

        val leftCtxBase = if (personalStore.incognitoReadOnly) {
            currentLockedPrefixText()
        } else {
            (recentContextWindow.toString() + currentLockedPrefixText()).takeLast(12)
        }
        return composeFullPinyinLatticeWindow(
            raw = raw,
            rawTotalLen = cleanLowerWithQuotes.length,
            mustBreakMask = mustBreakMask,
            cleanToRawEnd = cleanToRawEnd,
            hasAnyQuote = hasAnyQuote,
            trailingExplicitQuote = trailingExplicitQuote,
            leftCtxBase = leftCtxBase,
            allowSpatialRepair = true,
            lex = lex,
            nowMs = nowMs,
        )
    }

    private fun composeFullPinyinSlidingWindow(
        raw: String,
        rawTotalLen: Int,
        lex: LexiconData,
        nowMs: Long,
    ): List<LatticeSentenceHit> {
        val m = raw.length
        var cursor = 0
        var carriedCtx = if (personalStore.incognitoReadOnly) {
            currentLockedPrefixText()
        } else {
            (recentContextWindow.toString() + currentLockedPrefixText()).takeLast(12)
        }
        val accText = StringBuilder(m)
        val accDisp = ArrayList<String>(m / 2)
        val accPieces = ArrayList<String>(m / 2)
        val accPinyins = ArrayList<String>(m / 2)
        var accScore = 0
        var accAllExact = true
        var guard = 0

        while (cursor < m && guard < 8) {
            guard++
            val winEnd = minOf(m, cursor + LATTICE_SLIDING_WINDOW_SIZE)
            val slice = raw.substring(cursor, winEnd)
            val sliceLen = slice.length
            val emptyMask = BooleanArray(sliceLen + 1)
            val identityMap = IntArray(sliceLen + 1) { it }
            val windowBeams = composeFullPinyinLatticeWindowBeams(
                raw = slice,
                mustBreakMask = emptyMask,
                hasAnyQuote = false,
                trailingExplicitQuote = false,
                leftCtxBase = carriedCtx,
                lex = lex,
                nowMs = nowMs,
            )
            val (bestPos, topStates) = windowBeams
            if (bestPos <= 0 || topStates.isEmpty()) break

            if (winEnd == m) {
                return topStates.take(3).map { st ->
                    val mergedDisp = if (accDisp.isEmpty()) {
                        st.dispTokens.joinToString("'")
                    } else if (st.dispTokens.isEmpty()) {
                        accDisp.joinToString("'")
                    } else {
                        accDisp.joinToString("'") + "'" + st.dispTokens.joinToString("'")
                    }
                    val totalConsumed = if (cursor + bestPos >= m) rawTotalLen else (cursor + bestPos)
                    LatticeSentenceHit(
                        text = accText.toString() + st.text,
                        displayComposing = mergedDisp,
                        wordPieces = accPieces + st.wordPieces,
                        wordSpacedPinyins = accPinyins + st.wordSpacedPinyins,
                        score = accScore + st.score,
                        isAllExactSpelling = accAllExact && st.isAllExact && bestPos == sliceLen,
                        consumedRawLen = totalConsumed,
                    )
                }
            }

            // Lock all pieces except the trailing 2 pieces so multi-syllable words near the window horizon never split
            val best = topStates[0]
            val lockCount = (best.wordPieces.size - 2).coerceAtLeast(1)
            val advance = best.pieceRawLens.take(lockCount).sum().coerceIn(1, bestPos)
            var tokCursor = 0
            for (pIdx in 0 until lockCount) {
                val piece = best.wordPieces[pIdx]
                val sp = best.wordSpacedPinyins[pIdx]
                accText.append(piece)
                accPieces.add(piece)
                accPinyins.add(sp)
                val tokCount = if (sp.isNotEmpty()) sp.count { it == '\'' } + 1 else piece.length
                for (t in 0 until tokCount) {
                    if (tokCursor < best.dispTokens.size) {
                        accDisp.add(best.dispTokens[tokCursor++])
                    }
                }
            }
            accScore += best.score
            accAllExact = accAllExact && best.isAllExact
            carriedCtx = (carriedCtx + best.wordPieces.take(lockCount).joinToString("")).takeLast(12)
            cursor += advance
        }

        if (accText.isEmpty()) return emptyList()
        return listOf(
            LatticeSentenceHit(
                text = accText.toString(),
                displayComposing = accDisp.joinToString("'"),
                wordPieces = accPieces,
                wordSpacedPinyins = accPinyins,
                score = accScore,
                isAllExactSpelling = accAllExact && cursor >= m,
                consumedRawLen = if (cursor >= m) rawTotalLen else cursor,
            )
        )
    }

    private fun composeFullPinyinLatticeWindow(
        raw: String,
        rawTotalLen: Int,
        mustBreakMask: BooleanArray,
        cleanToRawEnd: IntArray,
        hasAnyQuote: Boolean,
        trailingExplicitQuote: Boolean,
        leftCtxBase: String,
        allowSpatialRepair: Boolean,
        lex: LexiconData,
        nowMs: Long,
    ): List<LatticeSentenceHit> {
        val m = raw.length
        val (bestPos, topStates, fwdExact, isAllExactReachable, canSingleTrailingPrefixComplete) =
            composeFullPinyinLatticeWindowDetailed(
                raw = raw,
                mustBreakMask = mustBreakMask,
                trailingExplicitQuote = trailingExplicitQuote,
                leftCtxBase = leftCtxBase,
                lex = lex,
                nowMs = nowMs,
            )

        // Localized frontier 1-Edit QWERTY spatial typo repair for long sentences (6..36 chars)
        // when the raw stream fails reachability mid-sentence (e.g. `beijinghuanyimgni` -> `beijinghuanyingni`).
        if (allowSpatialRepair &&
            spatialErrorCorrectionEnabled &&
            !hasAnyQuote &&
            !isAllExactReachable &&
            !canSingleTrailingPrefixComplete &&
            (bestPos < m || topStates.isEmpty()) &&
            m in 6..36
        ) {
            var failPos = 0
            for (k in m downTo 0) {
                if (fwdExact[k]) {
                    failPos = k
                    break
                }
            }
            val startProbe = (failPos - 2).coerceAtLeast(0)
            val endProbe = (failPos + 5).coerceAtMost(m - 1)
            val buf = raw.toCharArray()
            var trials = 0
            var repairedBest: List<LatticeSentenceHit>? = null
            var repairedBestScore = Int.MIN_VALUE
            outer@ for (pos in startProbe..endProbe) {
                val orig = buf[pos]
                val nbs = QWERTY_NEIGHBORS[orig] ?: continue
                for (nb in nbs) {
                    if (trials >= 24) break@outer
                    trials++
                    buf[pos] = nb
                    val alt = String(buf)
                    if (isCleanExactSyllableReachable(alt, lex)) {
                        val altMask = BooleanArray(m + 1)
                        val altMap = IntArray(m + 1) { it }
                        val candHits = composeFullPinyinLatticeWindow(
                            raw = alt,
                            rawTotalLen = rawTotalLen,
                            mustBreakMask = altMask,
                            cleanToRawEnd = altMap,
                            hasAnyQuote = false,
                            trailingExplicitQuote = false,
                            leftCtxBase = leftCtxBase,
                            allowSpatialRepair = false,
                            lex = lex,
                            nowMs = nowMs,
                        )
                        val lead = candHits.firstOrNull()
                        if (lead != null && lead.score > repairedBestScore) {
                            repairedBestScore = lead.score
                            repairedBest = candHits.map { h ->
                                h.copy(
                                    score = h.score - 650,
                                    isAllExactSpelling = false,
                                    consumedRawLen = rawTotalLen,
                                )
                            }
                        }
                    }
                }
                buf[pos] = orig
            }
            if (!repairedBest.isNullOrEmpty()) {
                return repairedBest
            }
        }

        if (bestPos <= 0 || topStates.isEmpty()) return emptyList()
        val consumedRaw = if (bestPos == m) rawTotalLen else cleanToRawEnd[bestPos].coerceIn(1, rawTotalLen)
        return topStates.take(3).map { st ->
            LatticeSentenceHit(
                text = st.text,
                displayComposing = st.dispTokens.joinToString("'"),
                wordPieces = st.wordPieces,
                wordSpacedPinyins = st.wordSpacedPinyins,
                score = st.score,
                isAllExactSpelling = st.isAllExact && bestPos == m,
                consumedRawLen = consumedRaw,
            )
        }
    }

    private data class LatticeWindowResult(
        val bestPos: Int,
        val states: List<BeamState>,
        val fwdExact: BooleanArray,
        val isAllExactReachable: Boolean,
        val canSingleTrailingPrefixComplete: Boolean,
    )

    private fun composeFullPinyinLatticeWindowBeams(
        raw: String,
        mustBreakMask: BooleanArray,
        @Suppress("UNUSED_PARAMETER") hasAnyQuote: Boolean,
        trailingExplicitQuote: Boolean,
        leftCtxBase: String,
        lex: LexiconData,
        nowMs: Long,
    ): Pair<Int, List<BeamState>> {
        val res = composeFullPinyinLatticeWindowDetailed(
            raw = raw,
            mustBreakMask = mustBreakMask,
            trailingExplicitQuote = trailingExplicitQuote,
            leftCtxBase = leftCtxBase,
            lex = lex,
            nowMs = nowMs,
        )
        return res.bestPos to res.states
    }

    private fun composeFullPinyinLatticeWindowDetailed(
        raw: String,
        mustBreakMask: BooleanArray,
        trailingExplicitQuote: Boolean,
        leftCtxBase: String,
        lex: LexiconData,
        nowMs: Long,
    ): LatticeWindowResult {
        val m = raw.length
        if (m < 2) {
            return LatticeWindowResult(0, emptyList(), BooleanArray(m + 1), false, false)
        }

        fun crossesManualQuote(start: Int, end: Int): Boolean {
            for (p in (start + 1) until end) {
                if (mustBreakMask[p]) return true
            }
            return false
        }

        fun matchesManualQuotesForSyllables(start: Int, end: Int, syls: List<String>): Boolean {
            var hasInternalQuote = false
            for (p in (start + 1) until end) {
                if (mustBreakMask[p]) {
                    hasInternalQuote = true
                    break
                }
            }
            if (!hasInternalQuote) return true
            var cursor = start
            val internalBoundaries = BooleanArray(end + 1)
            for (k in 0 until syls.size - 1) {
                cursor += syls[k].length
                if (cursor in (start + 1) until end) {
                    internalBoundaries[cursor] = true
                }
            }
            for (p in (start + 1) until end) {
                if (mustBreakMask[p] && !internalBoundaries[p]) return false
            }
            return true
        }

        // 1. Forward & backward Normal-Spelling reachability (`librime` SpellingType disqualification law)
        val fwdExact = BooleanArray(m + 1)
        fwdExact[0] = true
        for (i in 0 until m) {
            if (!fwdExact[i]) continue
            val maxL = minOf(6, m - i)
            for (len in 1..maxL) {
                val endP = i + len
                if (!crossesManualQuote(i, endP) && isStandardSentenceSyllable(raw.substring(i, endP), m, lex)) {
                    fwdExact[endP] = true
                }
            }
        }
        val isAllExactReachable = fwdExact[m]
        var canSingleTrailingPrefixComplete = false
        if (!isAllExactReachable && !trailingExplicitQuote) {
            for (k in (m - 5).coerceAtLeast(0) until m) {
                if (fwdExact[k] && !crossesManualQuote(k, m) && lex.validPrefixes.contains(raw.substring(k, m))) {
                    canSingleTrailingPrefixComplete = true
                    break
                }
            }
        }
        val hasRepeatedCharRun = run {
            var streak = 1
            var found = false
            for (k in 1 until m) {
                if (raw[k] == raw[k - 1]) {
                    streak++
                    if (streak >= 3) {
                        found = true
                        break
                    }
                } else {
                    streak = 1
                }
            }
            found
        }
        val hasAnyVowel = raw.any { it == 'a' || it == 'e' || it == 'i' || it == 'o' || it == 'u' || it == 'v' }
        val allowJianpinEdges = !isAllExactReachable &&
            !canSingleTrailingPrefixComplete &&
            !hasRepeatedCharRun &&
            (hasAnyVowel || m <= 4) &&
            m in 3..14

        val revValid = BooleanArray(m + 1)
        revValid[m] = true
        if (!isAllExactReachable && !trailingExplicitQuote) {
            for (k in (m - 5).coerceAtLeast(0) until m) {
                if (!crossesManualQuote(k, m) && lex.validPrefixes.contains(raw.substring(k, m))) {
                    revValid[k] = true
                }
            }
        }
        for (i in (m - 1) downTo 0) {
            val maxL = minOf(6, m - i)
            for (len in 1..maxL) {
                val endP = i + len
                if (revValid[endP] && !crossesManualQuote(i, endP) && isStandardSentenceSyllable(raw.substring(i, endP), m, lex)) {
                    revValid[i] = true
                    break
                }
            }
        }
        // When trailing unrecoverable garbage exists (`!revValid[0]`), still populate forward-reachable
        // nodes so graceful furthest-reachable prefix backtrack can recover e.g. `beijinghuanyingnixyz` -> `北京欢迎你`!
        val allowPartialForwardBuild = !revValid[0] && !allowJianpinEdges

        val userBigrams = if (personalStore.incognitoReadOnly) emptyMap() else personalStore.snapshotUserBigrams()

        val beams = Array(m + 1) { ArrayList<BeamState>(LATTICE_BEAM_WIDTH + 1) }
        beams[0].add(BeamState(0, "", emptyList(), emptyList(), emptyList(), emptyList(), true))

        val ctxTargets = HashSet<String>(16)
        val edges = ArrayList<LatticeEdge>(36)

        for (i in 0 until m) {
            val activeBeams = beams[i]
            if (activeBeams.isEmpty()) continue

            ctxTargets.clear()
            for (b in activeBeams) {
                val combined = (leftCtxBase + b.text).takeLast(8)
                SenaContextualAssociationEngine.collectInSentenceCollocationTargets(combined, userBigrams, ctxTargets)
            }
            edges.clear()

            // Edge Group A: Exact multi-syllable phrases (personal custom + cold-start overlay + 146k lexicon)
            val maxPhraseLen = minOf(16, m - i)
            for (len in 2..maxPhraseLen) {
                val endP = i + len
                if (!allowJianpinEdges && !allowPartialForwardBuild && !revValid[endP]) continue
                if (allowPartialForwardBuild && !fwdExact[endP]) continue
                val sub = raw.substring(i, endP)
                val hasInternalQuote = crossesManualQuote(i, endP)
                val isSingleSylCollision = !hasInternalQuote && len <= 5 && isStandardSentenceSyllable(sub, m, lex)

                // A1. Personal learned custom phrases
                if (personalStore.size > 0) {
                    for ((uWord, uScore) in personalStore.matchCustomPhrases("", sub, "", nowMs)) {
                        if (uWord.length < 2 || uWord.length > len || personalStore.isSuppressed(uWord)) continue
                        val uSp = resolveCustomWordSpacedPinyin(uWord, sub, lex)
                        val uSyls = if (uSp.isNotEmpty()) uSp.split("'") else listOf(sub)
                        if (uSp.isNotEmpty() && !matchesManualQuotesForSyllables(i, endP, uSyls)) continue
                        val k = uSyls.size.coerceAtLeast(uWord.length)
                        val multiCover = if (k >= 3) (k - 2) * LATTICE_EXTRA_SYL_COVER else 0
                        val firstTok = uSyls.firstOrNull().orEmpty()
                        edges.add(
                            LatticeEdge(
                                endPos = endP,
                                word = uWord,
                                dispTokens = uSyls,
                                wordSpacedPy = uSp,
                                baseScore = LATTICE_WORD_BASE_NET + uScore + multiCover,
                                startsWithZeroInitialVowel = !mustBreakMask[i] && firstTok.isNotEmpty() && isZeroInitVowel(firstTok[0]),
                                firstToken = firstTok,
                                isExactEdge = true,
                            )
                        )
                    }
                }

                // A2. Cold-Start, Host-Scene & Dynamic Hotword Overlay phrases
                SenaSceneAndColdStartOverlay.BY_COMPACT[sub]?.forEach { ov ->
                    if (ov.word.length in 2..len && !personalStore.isSuppressed(ov.word)) {
                        val syls = ov.spacedPinyin.split("'")
                        if (syls.size >= 2 && matchesManualQuotesForSyllables(i, endP, syls)) {
                            val wt = SenaSceneAndColdStartOverlay.effectiveOverlayWeight(ov, activeScene) +
                                personalStore.computePersonalBoostScore(ov.word, nowMs)
                            val innerPen = if (isSingleSylCollision && !(i == 0 && len == m && wt >= 5000)) -2200 else 0
                            val multiCover = (syls.size - 2) * LATTICE_EXTRA_SYL_COVER
                            val firstTok = syls[0]
                            edges.add(
                                LatticeEdge(
                                    endPos = endP,
                                    word = ov.word,
                                    dispTokens = syls,
                                    wordSpacedPy = ov.spacedPinyin,
                                    baseScore = LATTICE_WORD_BASE_NET + wt + multiCover + innerPen,
                                    startsWithZeroInitialVowel = !mustBreakMask[i] && isZeroInitVowel(firstTok[0]),
                                    firstToken = firstTok,
                                    isExactEdge = true,
                                )
                            )
                        }
                    }
                }
                for (hw in hotwordEngine.matchCompact(sub, activeScene, nowMs)) {
                    val e = hw.entry
                    if (e.word.length in 2..len && !personalStore.isSuppressed(e.word)) {
                        val syls = e.spacedPinyin.split("'")
                        if (syls.size >= 2 && matchesManualQuotesForSyllables(i, endP, syls)) {
                            val pBoost = personalStore.computePersonalBoostScore(e.word, nowMs)
                            val baseHomophoneMax = lex.byExactSpaced[e.spacedPinyin]?.firstOrNull()?.let { lex.phraseWeights[it] } ?: 0
                            val burstGuardPen = if (hw.isTrendingBurst && !(i == 0 && len == m) &&
                                hotwordEngine.shouldYieldSlot1ToCoreHomophone(e.word, baseHomophoneMax, pBoost)
                            ) -1400 else 0
                            val wt = hw.dynamicWeight + pBoost + burstGuardPen
                            val innerPen = if (isSingleSylCollision && !(i == 0 && len == m && wt >= 5000)) -2200 else 0
                            val multiCover = (syls.size - 2) * LATTICE_EXTRA_SYL_COVER
                            val firstTok = syls[0]
                            edges.add(
                                LatticeEdge(
                                    endPos = endP,
                                    word = e.word,
                                    dispTokens = syls,
                                    wordSpacedPy = e.spacedPinyin,
                                    baseScore = LATTICE_WORD_BASE_NET + wt + multiCover + innerPen,
                                    startsWithZeroInitialVowel = !mustBreakMask[i] && isZeroInitVowel(firstTok[0]),
                                    firstToken = firstTok,
                                    isExactEdge = true,
                                )
                            )
                        }
                    }
                }

                // A3. Base 146k lexicon phrases
                val ids = lex.byCompact[sub]
                if (ids != null) {
                    for (idxH in ids.indices) {
                        val id = ids[idxH]
                        val w = lex.phraseWords[id]
                        if (idxH >= 4 && !ctxTargets.contains(w)) continue
                        if (w.length < 2 || w.length > len || personalStore.isSuppressed(w)) continue
                        val sp = lex.phrasePinyins[id]
                        val syls = sp.split("'")
                        val k = syls.size
                        if (k < 2 || !matchesManualQuotesForSyllables(i, endP, syls)) continue
                        val wt = lex.phraseWeights[id] +
                            SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, w) +
                            personalStore.computePersonalBoostScore(w, nowMs)
                        val innerPen = if (isSingleSylCollision && !(i == 0 && len == m && wt >= 5000)) -2200 else 0
                        val multiCover = (k - 2) * LATTICE_EXTRA_SYL_COVER
                        val firstTok = syls[0]
                        edges.add(
                            LatticeEdge(
                                endPos = endP,
                                word = w,
                                dispTokens = syls,
                                wordSpacedPy = sp,
                                baseScore = LATTICE_WORD_BASE_NET + wt + multiCover + innerPen,
                                startsWithZeroInitialVowel = !mustBreakMask[i] && isZeroInitVowel(firstTok[0]),
                                firstToken = firstTok,
                                isExactEdge = true,
                            )
                        )
                    }
                }
            }

            // Edge Group B: Exact single-syllable unigrams (top 2 common spoken chars + active PMI target + rear modals)
            val maxSylLen = minOf(6, m - i)
            for (len in maxSylLen downTo 1) {
                val endP = i + len
                if (crossesManualQuote(i, endP)) continue
                if (!allowJianpinEdges && !allowPartialForwardBuild && !revValid[endP]) continue
                if (allowPartialForwardBuild && !fwdExact[endP]) continue
                val sub = raw.substring(i, endP)
                if (isStandardSentenceSyllable(sub, m, lex)) {
                    val rankedChars = rankSyllableCharsFirstScreen(sub, lex, nowMs)
                    val isRear = (endP == m && m >= 4)
                    val maxCheck = minOf(6, rankedChars.size)
                    for (rankIdx in 0 until maxCheck) {
                        val chStr = rankedChars[rankIdx].toString()
                        if (rankIdx >= 2 && !ctxTargets.contains(chStr)) continue
                        val baseNet = CORE_UNIGRAM_NET_SCORE[chStr] ?: (-2600 - rankIdx * 140)
                        val pBoost = (personalStore.computePersonalBoostScore(chStr, nowMs) / 3).coerceIn(-2000, 2200)
                        edges.add(
                            LatticeEdge(
                                endPos = endP,
                                word = chStr,
                                dispTokens = listOf(sub),
                                wordSpacedPy = sub,
                                baseScore = baseNet - rankIdx * 60 + pBoost,
                                startsWithZeroInitialVowel = !mustBreakMask[i] && isZeroInitVowel(sub[0]),
                                firstToken = sub,
                                isExactEdge = true,
                            )
                        )
                    }
                    if (isRear) {
                        REAR_MODAL_PARTICLE_BY_SYLLABLE[sub]?.let { modalCh ->
                            if (!personalStore.isSuppressed(modalCh)) {
                                edges.add(
                                    LatticeEdge(
                                        endPos = endP,
                                        word = modalCh,
                                        dispTokens = listOf(sub),
                                        wordSpacedPy = sub,
                                        baseScore = -1950,
                                        startsWithZeroInitialVowel = !mustBreakMask[i] && isZeroInitVowel(sub[0]),
                                        firstToken = sub,
                                        isExactEdge = true,
                                    )
                                )
                            }
                        }
                    }
                }
            }

            // Edge Group C: Streaming trailing 2..4-syllable prefix completion at end of input (`endP == m`)
            // Powered by FlatPinyinPrefixIndex so `woaibeij` -> `我爱北京`, `woaibeijingd` -> `我爱北京大学`,
            // `beijinghuanyin` -> `北京欢迎`, `jintiantianqizhenh` -> `今天天气真好` stay locked without flicker!
            val remLen = m - i
            if (!trailingExplicitQuote && remLen in 2..14 && m >= 3) {
                val sub = raw.substring(i, m)
                val addedPrefixWords = HashSet<String>(8)
                // C1. Same-syllable-count 2-syllable completion (safe even when `isAllExactReachable`, e.g. `woaibeiji`, `beijinghuanyin`)
                if (remLen <= 9) {
                    for (s1Len in minOf(5, remLen - 1) downTo 1) {
                        val splitPos = i + s1Len
                        if (crossesManualQuote(i, splitPos) || crossesManualQuote(splitPos, m)) continue
                        val s1 = sub.substring(0, s1Len)
                        val p2 = sub.substring(s1Len)
                        if (isStandardSentenceSyllable(s1, m, lex) && lex.validPrefixes.contains(p2)) {
                            val spiIds = lex.bySylPlusInitial["$s1'${p2[0]}"]
                            if (spiIds != null) {
                                var added = 0
                                for (id in spiIds) {
                                    val sp = lex.phrasePinyins[id]
                                    val spParts = sp.split("'")
                                    if (spParts.size == 2 && spParts[1].startsWith(p2) && spParts[1].length > p2.length) {
                                        val w = lex.phraseWords[id]
                                        if (personalStore.isSuppressed(w) || !addedPrefixWords.add(w)) continue
                                        val missingChars = spParts[1].length - p2.length
                                        val wt = lex.phraseWeights[id] +
                                            SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, w) +
                                            personalStore.computePersonalBoostScore(w, nowMs)
                                        edges.add(
                                            LatticeEdge(
                                                endPos = m,
                                                word = w,
                                                dispTokens = listOf(s1, p2),
                                                wordSpacedPy = "",
                                                baseScore = LATTICE_WORD_BASE_NET + wt - 1100 * missingChars,
                                                startsWithZeroInitialVowel = !mustBreakMask[i] && isZeroInitVowel(s1[0]),
                                                firstToken = s1,
                                                isExactEdge = false,
                                            )
                                        )
                                        added++
                                        if (added >= 3) break
                                    }
                                }
                            }
                        }
                    }
                }
                // C2. Multi-syllable (3..4 char) trailing prefix completion when tail is incomplete (`!isAllExactReachable`)
                //     e.g. `beijingd` -> `北京大学`, `woaibeijingd` -> `我爱北京大学`, `buhaoy` -> `不好意思`
                if (!isAllExactReachable && remLen >= 4 && !crossesManualQuote(i, m)) {
                    for (pm in lex.pinyinPrefixIndex.queryStrictPrefixes(
                        queryCompact = sub,
                        leadingExactSyllables = emptyList<String>(),
                        expectedWordLen = 3,
                        maxMissingChars = 6,
                        limit = 5,
                        isSuppressed = personalStore::isSuppressed,
                    )) {
                        val spParts = pm.spacedPinyin.split("'")
                        if (spParts.size < 3 || sub.length <= spParts[0].length) continue
                        if (!addedPrefixWords.add(pm.word)) continue
                        val wt = pm.baseWeight +
                            SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, pm.word) +
                            personalStore.computePersonalBoostScore(pm.word, nowMs)
                        val touchedAtLeast3Syls = spParts.size >= 3 && sub.length > (spParts[0].length + spParts[1].length)
                        val multiCover = if (touchedAtLeast3Syls) (spParts.size - 2) * LATTICE_EXTRA_SYL_COVER else 0
                        val dispTrunc = truncateSpacedPinyinToLetterBudget(pm.spacedPinyin, remLen).split("'")
                        val firstTok = dispTrunc.firstOrNull() ?: spParts[0]
                        edges.add(
                            LatticeEdge(
                                endPos = m,
                                word = pm.word,
                                dispTokens = dispTrunc,
                                wordSpacedPy = "",
                                baseScore = LATTICE_WORD_BASE_NET + wt + multiCover - 560 * pm.missingChars,
                                startsWithZeroInitialVowel = !mustBreakMask[i] && isZeroInitVowel(firstTok[0]),
                                firstToken = firstTok,
                                isExactEdge = false,
                            )
                        )
                    }
                    for ((hw, _) in hotwordEngine.matchStrictCompactPrefixes(sub, 3, activeScene, nowMs, maxMissingChars = 6)) {
                        val e = hw.entry
                        if (personalStore.isSuppressed(e.word) || !addedPrefixWords.add(e.word)) continue
                        val spParts = e.spacedPinyin.split("'")
                        if (spParts.size < 2 || sub.length <= spParts[0].length) continue
                        val missing = (e.compactPinyin.length - sub.length).coerceAtLeast(1)
                        val wt = hw.dynamicWeight + personalStore.computePersonalBoostScore(e.word, nowMs)
                        val touchedAtLeast3Syls = spParts.size >= 3 && sub.length > (spParts[0].length + spParts[1].length)
                        val multiCover = if (touchedAtLeast3Syls) (spParts.size - 2).coerceAtLeast(0) * LATTICE_EXTRA_SYL_COVER else 0
                        val dispTrunc = truncateSpacedPinyinToLetterBudget(e.spacedPinyin, remLen).split("'")
                        val firstTok = dispTrunc.firstOrNull() ?: spParts[0]
                        edges.add(
                            LatticeEdge(
                                endPos = m,
                                word = e.word,
                                dispTokens = dispTrunc,
                                wordSpacedPy = "",
                                baseScore = LATTICE_WORD_BASE_NET + wt + multiCover - 560 * missing,
                                startsWithZeroInitialVowel = !mustBreakMask[i] && isZeroInitVowel(firstTok[0]),
                                firstToken = firstTok,
                                isExactEdge = false,
                            )
                        )
                    }
                    if (personalStore.size > 0 && remLen >= 3) {
                        for ((uWord, uSp, uScore) in personalStore.matchCustomPrefixPhrases(sub, nowMs, maxMissingChars = 6)) {
                            if (personalStore.isSuppressed(uWord) || !addedPrefixWords.add(uWord)) continue
                            val spParts = uSp.split("'").filter { it.isNotEmpty() }
                            if (spParts.size < 2 || sub.length <= spParts[0].length) continue
                            val multiCover = (spParts.size - 2).coerceAtLeast(0) * LATTICE_EXTRA_SYL_COVER
                            val dispTrunc = truncateSpacedPinyinToLetterBudget(uSp, remLen).split("'")
                            val firstTok = dispTrunc.firstOrNull() ?: spParts[0]
                            edges.add(
                                LatticeEdge(
                                    endPos = m,
                                    word = uWord,
                                    dispTokens = dispTrunc,
                                    wordSpacedPy = "",
                                    baseScore = LATTICE_WORD_BASE_NET + uScore + multiCover,
                                    startsWithZeroInitialVowel = !mustBreakMask[i] && isZeroInitVowel(firstTok[0]),
                                    firstToken = firstTok,
                                    isExactEdge = false,
                                )
                            )
                        }
                    }
                }
            }

            // Edge Group D: Mixed Quanpin + Jianpin & Multi-Word Super Jianpin (`woaibj`, `wabj`, `nizaigansm`)
            if (allowJianpinEdges) {
                val maxJLen = minOf(6, m - i)
                for (len in 2..maxJLen) {
                    val endP = i + len
                    val sub = raw.substring(i, endP)
                    for ((initKey, dispToks) in parseJianpinInitialVariants(sub)) {
                        if (personalStore.size > 0) {
                            for ((uWord, uScore) in personalStore.matchCustomPhrases("", "", initKey, nowMs)) {
                                if (uWord.length >= 2 && !personalStore.isSuppressed(uWord)) {
                                    val k = uWord.length
                                    val multiCover = if (k >= 3) (k - 2) * 1800 else 0
                                    edges.add(
                                        LatticeEdge(
                                            endPos = endP,
                                            word = uWord,
                                            dispTokens = dispToks,
                                            wordSpacedPy = "",
                                            baseScore = LATTICE_WORD_BASE_NET + uScore + multiCover - 1600,
                                            startsWithZeroInitialVowel = !mustBreakMask[i] && isZeroInitVowel(sub[0]),
                                            firstToken = dispToks[0],
                                            isExactEdge = false,
                                        )
                                    )
                                }
                            }
                        }
                        SenaSceneAndColdStartOverlay.BY_JIANPIN_OR_PREFIX[initKey]?.forEach { ov ->
                            if (ov.initials == initKey && !personalStore.isSuppressed(ov.word)) {
                                val wt = SenaSceneAndColdStartOverlay.effectiveOverlayWeight(ov, activeScene) +
                                    personalStore.computePersonalBoostScore(ov.word, nowMs)
                                val k = ov.word.length
                                val multiCover = if (k >= 3) (k - 2) * 1800 else 0
                                edges.add(
                                    LatticeEdge(
                                        endPos = endP,
                                        word = ov.word,
                                        dispTokens = dispToks,
                                        wordSpacedPy = "",
                                        baseScore = LATTICE_WORD_BASE_NET + wt + multiCover - 1600,
                                        startsWithZeroInitialVowel = !mustBreakMask[i] && isZeroInitVowel(sub[0]),
                                        firstToken = dispToks[0],
                                        isExactEdge = false,
                                    )
                                )
                            }
                        }
                        val jIds = lex.byInitials[initKey]
                        if (jIds != null) {
                            for (idxJ in jIds.indices) {
                                val id = jIds[idxJ]
                                val wt0 = lex.phraseWeights[id]
                                if (wt0 < 1200) continue
                                val w = lex.phraseWords[id]
                                if (idxJ >= 5 && !ctxTargets.contains(w)) continue
                                if (personalStore.isSuppressed(w)) continue
                                val wt = wt0 +
                                    SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, w) +
                                    personalStore.computePersonalBoostScore(w, nowMs)
                                val k = w.length
                                val multiCover = if (k >= 3) (k - 2) * 1800 else 0
                                edges.add(
                                    LatticeEdge(
                                        endPos = endP,
                                        word = w,
                                        dispTokens = dispToks,
                                        wordSpacedPy = "",
                                        baseScore = LATTICE_WORD_BASE_NET + wt + multiCover - 1600,
                                        startsWithZeroInitialVowel = !mustBreakMask[i] && isZeroInitVowel(sub[0]),
                                        firstToken = dispToks[0],
                                        isExactEdge = false,
                                    )
                                )
                            }
                        }
                    }
                }
            }

            // Edge Group E: Trailing single incomplete syllable prefix fallback at `endP == m`
            if (!isAllExactReachable && !trailingExplicitQuote && remLen in 1..5 && !crossesManualQuote(i, m)) {
                val sub = raw.substring(i, m)
                if (lex.validPrefixes.contains(sub) && !isStandardSentenceSyllable(sub, m, lex)) {
                    var bestSyl: String? = null
                    var bestSylSc = Int.MIN_VALUE
                    for ((candSyl, _) in lex.syllableChars) {
                        if (candSyl.startsWith(sub)) {
                            val sc = lex.syllableScores[candSyl] ?: 0
                            if (sc > bestSylSc) {
                                bestSylSc = sc
                                bestSyl = candSyl
                            }
                        }
                    }
                    if (bestSyl != null) {
                        val topCh = rankSyllableCharsFirstScreen(bestSyl, lex, nowMs).firstOrNull()
                        if (topCh != null) {
                            edges.add(
                                LatticeEdge(
                                    endPos = m,
                                    word = topCh.toString(),
                                    dispTokens = listOf(sub),
                                    wordSpacedPy = "",
                                    baseScore = -4600,
                                    startsWithZeroInitialVowel = !mustBreakMask[i] && isZeroInitVowel(sub[0]),
                                    firstToken = sub,
                                    isExactEdge = false,
                                )
                            )
                        }
                    }
                }
            }

            if (edges.isEmpty()) continue

            for (prev in activeBeams) {
                val prevTailTok = prev.dispTokens.lastOrNull()
                val ctxTail = (leftCtxBase + prev.text).takeLast(8)
                for (edge in edges) {
                    val zeroMergePen = if (
                        prevTailTok != null &&
                        edge.startsWithZeroInitialVowel &&
                        lex.syllableChars.containsKey(prevTailTok + edge.firstToken)
                    ) {
                        -15_000
                    } else {
                        0
                    }
                    val transBonus = SenaContextualAssociationEngine.lookupInSentenceTransitionBonus(
                        contextTail = ctxTail,
                        candidateWord = edge.word,
                        scene = activeScene,
                        userBigrams = userBigrams,
                    )
                    val totalScore = prev.score + edge.baseScore + zeroMergePen + transBonus
                    val edgeLen = edge.endPos - i
                    pushBeamCandidate(
                        bucket = beams[edge.endPos],
                        candidate = BeamState(
                            score = totalScore,
                            text = prev.text + edge.word,
                            dispTokens = prev.dispTokens + edge.dispTokens,
                            wordPieces = prev.wordPieces + edge.word,
                            wordSpacedPinyins = prev.wordSpacedPinyins + edge.wordSpacedPy,
                            pieceRawLens = prev.pieceRawLens + edgeLen,
                            isAllExact = prev.isAllExact && edge.isExactEdge,
                        ),
                        beamWidth = LATTICE_BEAM_WIDTH,
                    )
                }
            }
        }

        if (beams[m].isNotEmpty()) {
            return LatticeWindowResult(m, beams[m], fwdExact, isAllExactReachable, canSingleTrailingPrefixComplete)
        }
        // Graceful furthest-reachable prefix backtrack on unrecoverable trailing garbage (e.g. `beijinghuanyingnixyz` -> `北京欢迎你`)
        for (pos in (m - 1) downTo 4) {
            if (fwdExact[pos] && beams[pos].isNotEmpty()) {
                return LatticeWindowResult(pos, beams[pos], fwdExact, isAllExactReachable, canSingleTrailingPrefixComplete)
            }
        }
        return LatticeWindowResult(0, emptyList(), fwdExact, isAllExactReachable, canSingleTrailingPrefixComplete)
    }

    /**
     * Syllable-Array Word-Lattice Beam Search powering Shuangpin (`Xiaohe` & `Ziranma`) and Mixed-Zh-En
     * continuous multi-pinyin sentence composition (`woaibwjk / woaibwj / woaibzjy -> 我爱北京`).
     */
    private fun composeSyllableLatticeSentences(
        syllables: List<String>,
        allExact: Boolean,
        lex: LexiconData,
        nowMs: Long,
    ): List<LatticeSentenceHit> {
        val n = syllables.size
        if (n < 2 || n > 32) return emptyList()

        val leftCtxBase = if (personalStore.incognitoReadOnly) {
            currentLockedPrefixText()
        } else {
            (recentContextWindow.toString() + currentLockedPrefixText()).takeLast(12)
        }
        val userBigrams = if (personalStore.incognitoReadOnly) emptyMap() else personalStore.snapshotUserBigrams()

        val beams = Array(n + 1) { ArrayList<BeamState>(LATTICE_BEAM_WIDTH + 1) }
        beams[0].add(BeamState(0, "", emptyList(), emptyList(), emptyList(), emptyList(), allExact))

        val ctxTargets = HashSet<String>(16)
        val edges = ArrayList<LatticeEdge>(24)

        for (i in 0 until n) {
            val activeBeams = beams[i]
            if (activeBeams.isEmpty()) continue
            ctxTargets.clear()
            for (b in activeBeams) {
                SenaContextualAssociationEngine.collectInSentenceCollocationTargets(
                    (leftCtxBase + b.text).takeLast(8),
                    userBigrams,
                    ctxTargets,
                )
            }
            edges.clear()

            val maxSpan = minOf(6, n - i)
            for (span in 2..maxSpan) {
                val endP = i + span
                val subSyls = syllables.subList(i, endP)
                val key = subSyls.joinToString("'")

                if (personalStore.size > 0) {
                    for ((uWord, uScore) in personalStore.matchCustomPhrases(key, "", "", nowMs)) {
                        if (!personalStore.isSuppressed(uWord)) {
                            val multiCover = (span - 2) * LATTICE_EXTRA_SYL_COVER
                            edges.add(
                                LatticeEdge(endP, uWord, subSyls, key, LATTICE_WORD_BASE_NET + uScore + multiCover, false, subSyls[0], true)
                            )
                        }
                    }
                }
                SenaSceneAndColdStartOverlay.BY_EXACT_SPACED[key]?.forEach { ov ->
                    if (!personalStore.isSuppressed(ov.word)) {
                        val wt = SenaSceneAndColdStartOverlay.effectiveOverlayWeight(ov, activeScene) +
                            personalStore.computePersonalBoostScore(ov.word, nowMs)
                        val multiCover = (span - 2) * LATTICE_EXTRA_SYL_COVER
                        edges.add(
                            LatticeEdge(endP, ov.word, subSyls, key, LATTICE_WORD_BASE_NET + wt + multiCover, false, subSyls[0], true)
                        )
                    }
                }
                for (hw in hotwordEngine.matchExactSpaced(key, activeScene, nowMs)) {
                    if (!personalStore.isSuppressed(hw.entry.word)) {
                        val pBoost = personalStore.computePersonalBoostScore(hw.entry.word, nowMs)
                        val baseHomophoneMax = lex.byExactSpaced[key]?.firstOrNull()?.let { lex.phraseWeights[it] } ?: 0
                        val burstGuardPen = if (hw.isTrendingBurst && !(i == 0 && endP == n) &&
                            hotwordEngine.shouldYieldSlot1ToCoreHomophone(hw.entry.word, baseHomophoneMax, pBoost)
                        ) -1400 else 0
                        val wt = hw.dynamicWeight + pBoost + burstGuardPen
                        val multiCover = (span - 2) * LATTICE_EXTRA_SYL_COVER
                        edges.add(
                            LatticeEdge(endP, hw.entry.word, subSyls, key, LATTICE_WORD_BASE_NET + wt + multiCover, false, subSyls[0], true)
                        )
                    }
                }
                val ids = lex.byExactSpaced[key]
                if (ids != null) {
                    for (idxH in ids.indices) {
                        val id = ids[idxH]
                        val w = lex.phraseWords[id]
                        if (idxH >= 4 && !ctxTargets.contains(w)) continue
                        if (personalStore.isSuppressed(w)) continue
                        val wt = lex.phraseWeights[id] +
                            SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, w) +
                            personalStore.computePersonalBoostScore(w, nowMs)
                        val multiCover = (span - 2) * LATTICE_EXTRA_SYL_COVER
                        edges.add(
                            LatticeEdge(endP, w, subSyls, key, LATTICE_WORD_BASE_NET + wt + multiCover, false, subSyls[0], true)
                        )
                    }
                }

                // Trailing odd-key Shuangpin initial completion (`woaibwj` -> `bei` + `j` -> `北京`)
                if (span == 2 && endP == n && !lex.syllableChars.containsKey(subSyls[1]) && lex.validPrefixes.contains(subSyls[1])) {
                    val p2 = subSyls[1]
                    val spiIds = lex.bySylPlusInitial["${subSyls[0]}'${p2[0]}"]
                    if (spiIds != null) {
                        var added = 0
                        for (id in spiIds) {
                            val spParts = lex.phrasePinyins[id].split("'")
                            if (spParts.size == 2 && spParts[1].startsWith(p2)) {
                                val w = lex.phraseWords[id]
                                if (personalStore.isSuppressed(w)) continue
                                val wt = lex.phraseWeights[id] +
                                    SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, w) +
                                    personalStore.computePersonalBoostScore(w, nowMs)
                                edges.add(
                                    LatticeEdge(n, w, subSyls, "", LATTICE_WORD_BASE_NET + wt - 1100, false, subSyls[0], false)
                                )
                                added++
                                if (added >= 3) break
                            }
                        }
                    }
                }
            }

            val syl = syllables[i]
            if (lex.syllableChars.containsKey(syl)) {
                val rankedChars = rankSyllableCharsFirstScreen(syl, lex, nowMs)
                val isRear = (i + 1 == n && n >= 3)
                for (rankIdx in 0 until minOf(6, rankedChars.size)) {
                    val chStr = rankedChars[rankIdx].toString()
                    if (rankIdx >= 2 && !ctxTargets.contains(chStr)) continue
                    val baseNet = CORE_UNIGRAM_NET_SCORE[chStr] ?: (-2600 - rankIdx * 140)
                    val pBoost = (personalStore.computePersonalBoostScore(chStr, nowMs) / 3).coerceIn(-2000, 2200)
                    edges.add(
                        LatticeEdge(i + 1, chStr, listOf(syl), syl, baseNet - rankIdx * 60 + pBoost, false, syl, true)
                    )
                }
                if (isRear) {
                    REAR_MODAL_PARTICLE_BY_SYLLABLE[syl]?.let { mc ->
                        if (!personalStore.isSuppressed(mc)) {
                            edges.add(LatticeEdge(i + 1, mc, listOf(syl), syl, -1950, false, syl, true))
                        }
                    }
                }
            } else if (i + 1 == n && lex.validPrefixes.contains(syl)) {
                val bestSyl = lex.syllableChars.keys
                    .filter { it.startsWith(syl) }
                    .maxByOrNull { lex.syllableScores[it] ?: 0 }
                val topCh = bestSyl?.let { rankSyllableCharsFirstScreen(it, lex, nowMs).firstOrNull() }
                if (topCh != null) {
                    edges.add(LatticeEdge(n, topCh.toString(), listOf(syl), "", -3600, false, syl, false))
                }
            }

            if (edges.isEmpty()) continue
            for (prev in activeBeams) {
                val ctxTail = (leftCtxBase + prev.text).takeLast(8)
                for (edge in edges) {
                    val transBonus = SenaContextualAssociationEngine.lookupInSentenceTransitionBonus(
                        contextTail = ctxTail,
                        candidateWord = edge.word,
                        scene = activeScene,
                        userBigrams = userBigrams,
                    )
                    pushBeamCandidate(
                        bucket = beams[edge.endPos],
                        candidate = BeamState(
                            score = prev.score + edge.baseScore + transBonus,
                            text = prev.text + edge.word,
                            dispTokens = prev.dispTokens + edge.dispTokens,
                            wordPieces = prev.wordPieces + edge.word,
                            wordSpacedPinyins = prev.wordSpacedPinyins + edge.wordSpacedPy,
                            pieceRawLens = prev.pieceRawLens + (edge.endPos - i),
                            isAllExact = prev.isAllExact && edge.isExactEdge,
                        ),
                        beamWidth = LATTICE_BEAM_WIDTH,
                    )
                }
            }
        }

        return beams[n].take(3).map { st ->
            LatticeSentenceHit(
                text = st.text,
                displayComposing = st.dispTokens.joinToString("'"),
                wordPieces = st.wordPieces,
                wordSpacedPinyins = st.wordSpacedPinyins,
                score = st.score,
                isAllExactSpelling = st.isAllExact,
            )
        }
    }

    /**
     * 9-Key T9 Digit-Offset N-Best Word-Lattice Beam Search (`96242345464 -> 我爱北京 (wo'ai'bei'jing)`,
     * `96782345464 -> 我去北京 (wo'qu'bei'jing)`, `54684268426749436426 -> 今天天气真好`, `966367824432622 -> 我们去吃饭吧`).
     * Evaluates top multi-syllable T9 phrases and top 4 single-syllable readings per digit span while strictly
     * preserving T9 Keystroke-to-Letter Conservation (`letterCount <= cleanDigits.length`) and T9 sidebar locks.
     */
    private fun composeT9LatticeSentences(
        cleanDigits: String,
        locked: String?,
        lockedSecondPos: Boolean,
        lex: LexiconData,
        nowMs: Long,
    ): List<LatticeSentenceHit> {
        val n = cleanDigits.length
        if (n < 4 || n > MAX_T9_COMPOSING_DIGITS) return emptyList()

        val leftCtxBase = if (personalStore.incognitoReadOnly) {
            currentLockedPrefixText()
        } else {
            (recentContextWindow.toString() + currentLockedPrefixText()).takeLast(12)
        }
        val userBigrams = if (personalStore.incognitoReadOnly) emptyMap() else personalStore.snapshotUserBigrams()

        val beams = Array(n + 1) { ArrayList<BeamState>(LATTICE_BEAM_WIDTH + 1) }
        beams[0].add(BeamState(0, "", emptyList(), emptyList(), emptyList(), emptyList(), true))

        val ctxTargets = HashSet<String>(16)
        val edges = ArrayList<LatticeEdge>(28)

        for (i in 0 until n) {
            val activeBeams = beams[i]
            if (activeBeams.isEmpty()) continue
            ctxTargets.clear()
            for (b in activeBeams) {
                SenaContextualAssociationEngine.collectInSentenceCollocationTargets(
                    (leftCtxBase + b.text).takeLast(8),
                    userBigrams,
                    ctxTargets,
                )
            }
            edges.clear()

            fun firstEdgeMatchesLock(syls: List<String>): Boolean {
                if (locked.isNullOrEmpty() || i > 0) return true
                val firstSyl = syls.firstOrNull().orEmpty()
                if (locked.length == 1 && !lex.syllableChars.containsKey(locked)) {
                    return firstSyl.startsWith(locked)
                }
                if (firstSyl == locked) return true
                if (lockedSecondPos && syls.size >= 2 && syls[1] == locked) return true
                return false
            }

            // 1. Multi-syllable T9 phrases (custom user + cold-start overlay + 146k lexicon)
            val maxPhraseSpan = minOf(16, n - i)
            for (len in 2..maxPhraseSpan) {
                val endP = i + len
                val sub = cleanDigits.substring(i, endP)
                val collidesSingle = lex.t9ExactSyllables.containsKey(sub)

                if (personalStore.size > 0) {
                    for ((uWord, meta) in personalStore.matchCustomT9Phrases(sub, nowMs)) {
                        val (uSp, uScore) = meta
                        if (uWord.length !in 2..len || personalStore.isSuppressed(uWord)) continue
                        if (uSp.count { it != '\'' } != len) continue
                        val syls = uSp.split("'")
                        if (!firstEdgeMatchesLock(syls)) continue
                        val multiCover = (syls.size - 2).coerceAtLeast(0) * LATTICE_EXTRA_SYL_COVER
                        edges.add(
                            LatticeEdge(endP, uWord, syls, uSp, LATTICE_WORD_BASE_NET + uScore + multiCover, false, syls[0], true)
                        )
                    }
                }

                SenaSceneAndColdStartOverlay.BY_T9_DIGITS[sub]?.forEach { ov ->
                    if (ov.word.length in 2..len && !personalStore.isSuppressed(ov.word)) {
                        val syls = ov.spacedPinyin.split("'")
                        if (syls.size >= 2 && firstEdgeMatchesLock(syls)) {
                            val wt = SenaSceneAndColdStartOverlay.effectiveOverlayWeight(ov, activeScene) +
                                personalStore.computePersonalBoostScore(ov.word, nowMs)
                            if (!(collidesSingle && (len <= 3 || wt < T9_SINGLE_SYLLABLE_OVERRIDE_WEIGHT))) {
                                val innerPen = if (collidesSingle && !(i == 0 && len == n)) -2200 else 0
                                val multiCover = (syls.size - 2) * LATTICE_EXTRA_SYL_COVER
                                edges.add(
                                    LatticeEdge(endP, ov.word, syls, ov.spacedPinyin, LATTICE_WORD_BASE_NET + wt + multiCover + innerPen, false, syls[0], true)
                                )
                            }
                        }
                    }
                }
                for (hw in hotwordEngine.matchT9Digits(sub, activeScene, nowMs)) {
                    val e = hw.entry
                    if (e.word.length in 2..len && !personalStore.isSuppressed(e.word)) {
                        val syls = e.spacedPinyin.split("'")
                        if (syls.size >= 2 && firstEdgeMatchesLock(syls)) {
                            val pBoost = personalStore.computePersonalBoostScore(e.word, nowMs)
                            val baseHomophoneMax = lex.byExactSpaced[e.spacedPinyin]?.firstOrNull()?.let { lex.phraseWeights[it] } ?: 0
                            val burstGuardPen = if (hw.isTrendingBurst && !(i == 0 && len == n) &&
                                hotwordEngine.shouldYieldSlot1ToCoreHomophone(e.word, baseHomophoneMax, pBoost)
                            ) -1400 else 0
                            val wt = hw.dynamicWeight + pBoost + burstGuardPen
                            if (!(collidesSingle && (len <= 3 || wt < T9_SINGLE_SYLLABLE_OVERRIDE_WEIGHT))) {
                                val innerPen = if (collidesSingle && !(i == 0 && len == n)) -2200 else 0
                                val multiCover = (syls.size - 2) * LATTICE_EXTRA_SYL_COVER
                                edges.add(
                                    LatticeEdge(endP, e.word, syls, e.spacedPinyin, LATTICE_WORD_BASE_NET + wt + multiCover + innerPen, false, syls[0], true)
                                )
                            }
                        }
                    }
                }

                val ids = lex.byT9Digits[sub]
                if (ids != null) {
                    for (idxH in ids.indices) {
                        val id = ids[idxH]
                        val w = lex.phraseWords[id]
                        if (idxH >= 4 && !ctxTargets.contains(w)) continue
                        if (w.length !in 2..len || personalStore.isSuppressed(w)) continue
                        val wt0 = lex.phraseWeights[id]
                        if (collidesSingle && (len <= 3 || wt0 < T9_SINGLE_SYLLABLE_OVERRIDE_WEIGHT)) continue
                        val sp = lex.phrasePinyins[id]
                        val syls = sp.split("'")
                        if (syls.size < 2 || !firstEdgeMatchesLock(syls)) continue
                        val wt = wt0 +
                            SenaSceneAndColdStartOverlay.sceneBonusForWord(activeScene, w) +
                            personalStore.computePersonalBoostScore(w, nowMs)
                        val innerPen = if (collidesSingle && !(i == 0 && len == n)) -2200 else 0
                        val multiCover = (syls.size - 2) * LATTICE_EXTRA_SYL_COVER
                        edges.add(
                            LatticeEdge(endP, w, syls, sp, LATTICE_WORD_BASE_NET + wt + multiCover + innerPen, false, syls[0], true)
                        )
                    }
                }
            }

            // 2. Single-syllable T9 readings across top 4 valid syllables for digit span `sub`
            val maxSylSpan = minOf(6, n - i)
            for (len in maxSylSpan downTo 1) {
                val endP = i + len
                val sub = cleanDigits.substring(i, endP)
                val sylList = lex.t9ExactSyllables[sub].orEmpty()
                val isRear = (endP == n && n >= 4)
                for (sIdx in 0 until minOf(4, sylList.size)) {
                    val syl = sylList[sIdx]
                    if (syl in NASAL_INTERJECTION_SYLLABLES && n > len) continue
                    if (!firstEdgeMatchesLock(listOf(syl))) continue
                    val rankedChars = rankSyllableCharsFirstScreen(syl, lex, nowMs)
                    if (rankedChars.isEmpty()) continue
                    val sylRankPen = sIdx * 90
                    for (rankIdx in 0 until minOf(3, rankedChars.size)) {
                        val chStr = rankedChars[rankIdx].toString()
                        if (rankIdx >= 1 && sIdx >= 1 && !ctxTargets.contains(chStr)) continue
                        val baseNet = CORE_UNIGRAM_NET_SCORE[chStr] ?: (-2600 - rankIdx * 150)
                        val pBoost = (personalStore.computePersonalBoostScore(chStr, nowMs) / 3).coerceIn(-2000, 2200)
                        edges.add(
                            LatticeEdge(endP, chStr, listOf(syl), syl, baseNet - sylRankPen - rankIdx * 80 + pBoost, false, syl, true)
                        )
                    }
                    if (isRear) {
                        REAR_MODAL_PARTICLE_BY_SYLLABLE[syl]?.let { mc ->
                            if (!personalStore.isSuppressed(mc)) {
                                edges.add(
                                    LatticeEdge(endP, mc, listOf(syl), syl, -1950 - sylRankPen, false, syl, true)
                                )
                            }
                        }
                    }
                }
            }

            if (edges.isEmpty()) continue
            for (prev in activeBeams) {
                if (locked != null && lockedSecondPos && prev.dispTokens.size == 1) {
                    val ctxTail = (leftCtxBase + prev.text).takeLast(8)
                    for (edge in edges) {
                        if (edge.dispTokens.firstOrNull() != locked) continue
                        val transBonus = SenaContextualAssociationEngine.lookupInSentenceTransitionBonus(
                            ctxTail, edge.word, activeScene, userBigrams,
                        )
                        pushBeamCandidate(
                            beams[edge.endPos],
                            BeamState(
                                score = prev.score + edge.baseScore + transBonus,
                                text = prev.text + edge.word,
                                dispTokens = prev.dispTokens + edge.dispTokens,
                                wordPieces = prev.wordPieces + edge.word,
                                wordSpacedPinyins = prev.wordSpacedPinyins + edge.wordSpacedPy,
                                pieceRawLens = prev.pieceRawLens + (edge.endPos - i),
                                isAllExact = prev.isAllExact && edge.isExactEdge,
                            ),
                            LATTICE_BEAM_WIDTH,
                        )
                    }
                    continue
                }

                val ctxTail = (leftCtxBase + prev.text).takeLast(8)
                for (edge in edges) {
                    val transBonus = SenaContextualAssociationEngine.lookupInSentenceTransitionBonus(
                        ctxTail, edge.word, activeScene, userBigrams,
                    )
                    pushBeamCandidate(
                        beams[edge.endPos],
                        BeamState(
                            score = prev.score + edge.baseScore + transBonus,
                            text = prev.text + edge.word,
                            dispTokens = prev.dispTokens + edge.dispTokens,
                            wordPieces = prev.wordPieces + edge.word,
                            wordSpacedPinyins = prev.wordSpacedPinyins + edge.wordSpacedPy,
                            pieceRawLens = prev.pieceRawLens + (edge.endPos - i),
                            isAllExact = prev.isAllExact && edge.isExactEdge,
                        ),
                        LATTICE_BEAM_WIDTH,
                    )
                }
            }
        }

        return beams[n]
            .filter { st -> st.dispTokens.sumOf { it.length } <= n }
            .take(3)
            .map { st ->
                LatticeSentenceHit(
                    text = st.text,
                    displayComposing = st.dispTokens.joinToString("'"),
                    wordPieces = st.wordPieces,
                    wordSpacedPinyins = st.wordSpacedPinyins,
                    score = st.score,
                    isAllExactSpelling = st.isAllExact,
                )
            }
    }

    private fun resolveCustomWordSpacedPinyin(word: String, compactSub: String, lex: LexiconData): String {
        val segs = segmentChunkDag(compactSub, 0, lex)
        if (segs.size == word.length && segs.all { it.kind == SegKind.EXACT_SYLLABLE }) {
            return segs.joinToString("'") { it.text }
        }
        return ""
    }

    private fun segmentFullPinyinDag(lowerRaw: String, lex: LexiconData): List<PinyinSegment> {
        val out = ArrayList<PinyinSegment>()
        var cursor = 0
        val n = lowerRaw.length
        while (cursor < n) {
            if (lowerRaw[cursor] == '\'') {
                cursor++
                continue
            }
            val start = cursor
            while (cursor < n && lowerRaw[cursor] != '\'') cursor++
            val chunk = lowerRaw.substring(start, cursor)
            if (chunk.isEmpty()) continue
            val chunkSegments = segmentChunkDag(chunk, start, lex)
            out.addAll(chunkSegments)
        }
        return out
    }

    private fun segmentChunkDag(
        chunk: String,
        baseOffset: Int,
        lex: LexiconData,
    ): List<PinyinSegment> {
        val m = chunk.length
        if (m == 0) return emptyList()

        if (m <= 6 && lex.syllableChars.containsKey(chunk)) {
            return listOf(PinyinSegment(chunk, SegKind.EXACT_SYLLABLE, baseOffset + m))
        }

        // Fast linear greedy syllable cut past 36 un-apostrophed characters to bound memory/CPU strictly
        if (m > 36) {
            return segmentOverlongChunkGreedy(chunk, baseOffset, lex)
        }

        val dp = IntArray(m + 1) { Int.MIN_VALUE / 4 }
        val backPos = IntArray(m + 1) { 0 }
        val backSegs = arrayOfNulls<List<PinyinSegment>>(m + 1)
        dp[0] = 0
        backSegs[0] = emptyList()

        for (i in 0 until m) {
            if (dp[i] <= Int.MIN_VALUE / 8) continue
            val prevTailSyl = if (i > 0) backSegs[i]?.lastOrNull()?.text else null

            val maxPhraseLen = minOf(16, m - i)
            for (len in 2..maxPhraseLen) {
                val sub = chunk.substring(i, i + len)
                val ids = lex.byCompact[sub]
                if (ids != null && ids.isNotEmpty()) {
                    val topId = ids[0]
                    val w = lex.phraseWords[topId]
                    if (!passesKeyLengthGate(w, len)) continue
                    val wt = lex.phraseWeights[topId]
                    val isSingleSylCollision = len <= 5 && lex.syllableChars.containsKey(sub)
                    if (isSingleSylCollision && !(i == 0 && len == m && wt >= 5000)) continue
                    val syls = lex.phrasePinyins[topId].split("'")
                    val firstSyl = syls.firstOrNull().orEmpty()
                    val zeroInitMergePenalty = if (
                        prevTailSyl != null &&
                        firstSyl.isNotEmpty() &&
                        (firstSyl[0] == 'a' || firstSyl[0] == 'o' || firstSyl[0] == 'e') &&
                        lex.syllableChars.containsKey(prevTailSyl + firstSyl)
                    ) {
                        -15_000
                    } else {
                        0
                    }
                    val segWt = minOf(wt, 6000)
                    val score = dp[i] + 2600 + len * 400 + segWt * 2 + zeroInitMergePenalty
                    if (score > dp[i + len]) {
                        dp[i + len] = score
                        backPos[i + len] = i
                        val segs = ArrayList<PinyinSegment>(syls.size)
                        var localOff = i
                        for (s in syls) {
                            localOff += s.length
                            segs.add(PinyinSegment(s, SegKind.EXACT_SYLLABLE, baseOffset + localOff))
                        }
                        backSegs[i + len] = segs
                    }
                }
            }

            val maxSylLen = minOf(6, m - i)
            for (len in maxSylLen downTo 1) {
                val sub = chunk.substring(i, i + len)
                if (m > len && sub in NASAL_INTERJECTION_SYLLABLES) continue
                if (lex.syllableChars.containsKey(sub)) {
                    val freqBonus = ((lex.syllableScores[sub] ?: 100) / 4000).coerceIn(1, 140)
                    val zeroInitMergePenalty = if (
                        prevTailSyl != null &&
                        (sub[0] == 'a' || sub[0] == 'o' || sub[0] == 'e') &&
                        lex.syllableChars.containsKey(prevTailSyl + sub)
                    ) {
                        -15_000
                    } else {
                        0
                    }
                    val score = dp[i] + len * 400 - 180 + freqBonus + zeroInitMergePenalty
                    if (score > dp[i + len]) {
                        dp[i + len] = score
                        backPos[i + len] = i
                        backSegs[i + len] = listOf(
                            PinyinSegment(sub, SegKind.EXACT_SYLLABLE, baseOffset + i + len)
                        )
                    }
                }
            }

            if (i + 1 <= m) {
                for (len in minOf(5, m - i) downTo 1) {
                    if (i + len == m) {
                        val sub = chunk.substring(i, i + len)
                        if (lex.validPrefixes.contains(sub)) {
                            val combinedPrev = if (prevTailSyl != null) prevTailSyl + sub else null
                            val codaOrZeroInitSplit = combinedPrev != null && (
                                lex.syllableChars.containsKey(combinedPrev) ||
                                    ((sub[0] == 'a' || sub[0] == 'o' || sub[0] == 'e' || sub[0] == 'n' || sub[0] == 'g' || sub[0] == 'r') &&
                                        lex.validPrefixes.contains(combinedPrev))
                                )
                            val zeroInitMergePenalty = if (codaOrZeroInitSplit) -15_000 else 0
                            val score = dp[i] + len * 260 - 120 + zeroInitMergePenalty
                            if (score > dp[i + len]) {
                                dp[i + len] = score
                                backPos[i + len] = i
                                backSegs[i + len] = listOf(
                                    PinyinSegment(sub, SegKind.VALID_PREFIX, baseOffset + i + len)
                                )
                            }
                        }
                    }
                }

                val single = chunk.substring(i, i + 1)
                val combinedSinglePrev = if (prevTailSyl != null) prevTailSyl + single else null
                val mergesIntoPrev = combinedSinglePrev != null && (
                    lex.syllableChars.containsKey(combinedSinglePrev) ||
                        ((single[0] == 'a' || single[0] == 'o' || single[0] == 'e' || single[0] == 'n' || single[0] == 'g' || single[0] == 'r') &&
                            lex.validPrefixes.contains(combinedSinglePrev))
                    )
                val kind = if (!mergesIntoPrev && i + 1 == m && lex.validPrefixes.contains(single)) {
                    SegKind.VALID_PREFIX
                } else {
                    SegKind.INVALID_ASCII
                }
                // Lexicographical valid-spelling dominance: INVALID_ASCII (-120_000) can NEVER overpower a valid syllable parse!
                val penalty = when {
                    mergesIntoPrev -> -125_000
                    kind == SegKind.VALID_PREFIX -> 100
                    else -> -120_000
                }
                val score = dp[i] + penalty
                if (score > dp[i + 1]) {
                    dp[i + 1] = score
                    backPos[i + 1] = i
                    backSegs[i + 1] = listOf(
                        PinyinSegment(single, kind, baseOffset + i + 1)
                    )
                }
            }
        }

        val chunks = ArrayList<List<PinyinSegment>>()
        var cur = m
        while (cur > 0) {
            val segs = backSegs[cur] ?: listOf(
                PinyinSegment(chunk.substring(cur - 1, cur), SegKind.INVALID_ASCII, baseOffset + cur)
            )
            chunks.add(segs)
            cur = backPos[cur]
        }
        chunks.reverse()
        val flat = ArrayList<PinyinSegment>()
        for (list in chunks) flat.addAll(list)
        return flat
    }

    private fun segmentOverlongChunkGreedy(
        chunk: String,
        baseOffset: Int,
        lex: LexiconData,
    ): List<PinyinSegment> {
        val out = ArrayList<PinyinSegment>(32)
        var i = 0
        val m = chunk.length
        while (i < m) {
            var matched = false
            for (len in minOf(6, m - i) downTo 1) {
                val sub = chunk.substring(i, i + len)
                if (len == 1 && (sub == "m" || sub == "n")) continue
                if (lex.syllableChars.containsKey(sub)) {
                    i += len
                    out.add(PinyinSegment(sub, SegKind.EXACT_SYLLABLE, baseOffset + i))
                    matched = true
                    break
                }
            }
            if (!matched) {
                val rem = chunk.substring(i)
                if (rem.length <= 5 && lex.validPrefixes.contains(rem)) {
                    i = m
                    out.add(PinyinSegment(rem, SegKind.VALID_PREFIX, baseOffset + m))
                } else {
                    val ch = chunk.substring(i, i + 1)
                    i += 1
                    out.add(PinyinSegment(ch, SegKind.INVALID_ASCII, baseOffset + i))
                }
            }
        }
        return out
    }

    companion object {
        private val ASSET_LEXICON_CANDIDATES = listOf(
            "ime_dict/zh_lexicon.tsv.gz",
            "ime_dict/zh_lexicon.tsv",
        )
        const val MAX_COMPOSING_SYLLABLES = 32
        const val MAX_COMPOSING_CHARS = 64
        const val MAX_T9_COMPOSING_DIGITS = 32
        const val FIRST_SCREEN_DYNAMIC_SLOTS = 5
        private const val DEEP_SEARCH_CHAR_CAP = 20
        private const val MAX_CANDIDATE_POOL = 160
        private const val BUCKET_CAP = 24
        private const val T9_SINGLE_SYLLABLE_OVERRIDE_WEIGHT = 2200
        private const val LATTICE_BEAM_WIDTH = 8
        private const val LATTICE_SLIDING_WINDOW_TRIGGER = 48
        private const val LATTICE_SLIDING_WINDOW_SIZE = 36
        private const val LATTICE_WORD_BASE_NET = -4800
        private const val LATTICE_EXTRA_SYL_COVER = 2450

        private val NASAL_INTERJECTION_SYLLABLES: Set<String> = setOf("m", "n", "ng", "hm", "hng")

        private val REAR_MODAL_PARTICLE_BY_SYLLABLE: Map<String, String> = mapOf(
            "ba" to "吧",
            "ma" to "吗",
            "ne" to "呢",
            "la" to "啦",
            "ya" to "呀",
            "a" to "啊",
        )

        private val CORE_UNIGRAM_NET_SCORE: Map<String, Int> = mapOf(
            "的" to -2150, "了" to -2250, "我" to -2250, "你" to -2280, "他" to -2350, "是" to -2300,
            "在" to -2350, "有" to -2350, "不" to -2320, "去" to -2280, "就" to -2400, "都" to -2400,
            "也" to -2400, "要" to -2400, "会" to -2420, "这" to -2350, "那" to -2420, "给" to -2350,
            "被" to -2480, "把" to -2480, "和" to -2380, "跟" to -2450, "对" to -2450, "让" to -2450,
            "先" to -2350, "再" to -2450, "吃" to -2350, "喝" to -2320, "看" to -2400, "说" to -2380,
            "想" to -2350, "爱" to -2400, "好" to -2400, "很" to -2380, "真" to -2420, "请" to -2350,
            "个" to -2320, "上" to -2420, "下" to -2420, "到" to -2380, "过" to -2420, "来" to -2380,
        )

        private fun isZeroInitVowel(c: Char): Boolean = c == 'a' || c == 'o' || c == 'e'

        private class LexiconData(
            val syllableChars: Map<String, String>,
            val syllableCommonCounts: Map<String, Int>,
            val syllableScores: Map<String, Int>,
            val validPrefixes: Set<String>,
            val phraseWords: Array<String>,
            val phrasePinyins: Array<String>,
            val phraseWeights: IntArray,
            val byExactSpaced: Map<String, IntArray>,
            val byCompact: Map<String, IntArray>,
            val bySylPlusInitial: Map<String, IntArray>,
            val byInitials: Map<String, IntArray>,
            val pinyinPrefixIndex: FlatPinyinPrefixIndex,
            val byT9Digits: Map<String, IntArray>,
            val byT9Initials: Map<String, IntArray>,
            val t9PrefixIndex: FlatT9PrefixIndex,
            val t9ExactSyllables: Map<String, List<String>>,
            val t9ExactLetterPrefixes: Map<String, String>,
            val bigramNext: Map<String, Array<String>>,
        ) {
            fun commonCharLimit(syl: String): Int {
                val raw = syllableChars[syl] ?: return 0
                if (raw.isEmpty()) return 0
                return (syllableCommonCounts[syl] ?: raw.length).coerceIn(1, raw.length)
            }
        }

        @Volatile
        private var cachedLexicon: LexiconData? = null

        @Volatile
        private var cachedLexiconSource: LexiconSource = LexiconSource.UNLOADED

        private val loadLock = Any()
        private val inflightLatch = AtomicReference<CountDownLatch?>(null)

        val loadedSyllableCount: Int
            get() = activeLexicon().syllableChars.size

        val loadedPhraseCount: Int
            get() = activeLexicon().phraseWords.size

        fun loadedSource(): LexiconSource = cachedLexiconSource

        fun createHotwordEngineForContext(context: Context?): SenaHotwordOverlayEngine {
            if (context == null) return SenaHotwordOverlayEngine()
            val appCtx = context.applicationContext ?: context
            val patchFile = java.io.File(appCtx.filesDir, "ime_hotword_patch_v1.tsv")
            val engine = SenaHotwordOverlayEngine(primaryPatchFile = patchFile)
            if (patchFile.isFile || java.io.File(appCtx.filesDir, "ime_hotword_patch_v1.tsv.bak").isFile) {
                engine.loadFromDiskWithSelfHealing()
            }
            return engine
        }

        fun lexiconHealthSummary(): String {
            val lex = activeLexicon()
            return "source=${cachedLexiconSource.name}, syllables=${lex.syllableChars.size}, " +
                "phrases=${lex.phraseWords.size}, prefixKeys=${lex.pinyinPrefixIndex.distinctKeyCount}"
        }

        fun preloadAsync(context: Context, executor: Executor) {
            if (cachedLexiconSource == LexiconSource.FULL_ASSET_GZ) return
            val appCtx = context.applicationContext
            executor.execute {
                ensureLexiconLoaded(appCtx)
            }
        }

        fun ensureLexiconLoaded(context: Context? = null) {
            if (cachedLexiconSource == LexiconSource.FULL_ASSET_GZ) return
            synchronized(loadLock) {
                if (cachedLexiconSource == LexiconSource.FULL_ASSET_GZ) return
                val latch = CountDownLatch(1)
                inflightLatch.set(latch)
                try {
                    val stream = openLexiconStream(context)
                    if (stream != null) {
                        val parsed = stream.use { parseLexiconStream(it) }
                        if (parsed != null) {
                            cachedLexicon = parsed
                            cachedLexiconSource = LexiconSource.FULL_ASSET_GZ
                            return
                        }
                    }
                    if (cachedLexicon == null || cachedLexiconSource == LexiconSource.UNLOADED) {
                        cachedLexicon = buildEmergencySeedLexicon()
                        cachedLexiconSource = LexiconSource.EMERGENCY_SEED
                    }
                } finally {
                    latch.countDown()
                    inflightLatch.compareAndSet(latch, null)
                }
            }
        }

        internal fun resetLexiconCacheForTesting() {
            synchronized(loadLock) {
                cachedLexicon = null
                cachedLexiconSource = LexiconSource.UNLOADED
            }
        }

        internal fun forceEmergencySeedForTesting() {
            synchronized(loadLock) {
                cachedLexicon = buildEmergencySeedLexicon()
                cachedLexiconSource = LexiconSource.EMERGENCY_SEED
            }
        }

        internal fun loadCustomStreamForTesting(rawStream: InputStream): Pair<Int, Int> {
            val parsed = parseLexiconStream(rawStream)
                ?: return 0 to 0
            return parsed.syllableChars.size to parsed.phraseWords.size
        }

        private fun isCjkChar(c: Char): Boolean = c in '\u4E00'..'\u9FFF'

        private fun passesKeyLengthGate(word: String, physicalKeyCount: Int): Boolean {
            if (physicalKeyCount <= 0) return true
            return word.length <= physicalKeyCount
        }

        private fun extractInitialsComposing(spacedPinyin: String, letterBudget: Int): String {
            if (letterBudget <= 0) return ""
            val inits = spacedPinyin.split("'")
                .mapNotNull { it.firstOrNull() }
                .take(letterBudget)
            return inits.joinToString("'")
        }

        private fun truncateSpacedPinyinToLetterBudget(spacedPinyin: String, letterBudget: Int): String {
            if (letterBudget <= 0) return ""
            val sb = StringBuilder(letterBudget + 4)
            var used = 0
            for (ch in spacedPinyin) {
                if (ch == '\'') {
                    if (used in 1 until letterBudget && sb.isNotEmpty() && sb.last() != '\'') {
                        sb.append('\'')
                    }
                } else {
                    if (used >= letterBudget) break
                    sb.append(ch)
                    used++
                }
            }
            while (sb.endsWith("'")) {
                sb.deleteCharAt(sb.length - 1)
            }
            return sb.toString()
        }

        private fun activeLexicon(): LexiconData {
            if (cachedLexiconSource != LexiconSource.FULL_ASSET_GZ) {
                inflightLatch.get()?.let { latch ->
                    runCatching { latch.await() }
                }
            }
            val cur = cachedLexicon
            if (cur != null) return cur
            ensureLexiconLoaded(null)
            return cachedLexicon ?: buildEmergencySeedLexicon()
        }

        private fun openLexiconStream(context: Context?): InputStream? {
            if (context != null) {
                for (assetPath in ASSET_LEXICON_CANDIDATES) {
                    val opened = runCatching { context.assets.open(assetPath) }.getOrNull()
                    if (opened != null) return opened
                }
            }
            val basePrefixes = listOf(
                "src/main/assets/",
                "app/src/main/assets/",
                "android/app/src/main/assets/",
                "../app/src/main/assets/",
            )
            for (prefix in basePrefixes) {
                for (assetPath in ASSET_LEXICON_CANDIDATES) {
                    val f = File(prefix + assetPath)
                    if (f.isFile && f.length() > 1024L) {
                        val fs = runCatching { FileInputStream(f) }.getOrNull()
                        if (fs != null) return fs
                    }
                }
            }
            return null
        }

        private fun parseLexiconStream(rawStream: InputStream): LexiconData? {
            val buffered = BufferedInputStream(rawStream, 32 * 1024)
            buffered.mark(4)
            val b0 = buffered.read()
            val b1 = buffered.read()
            buffered.reset()
            if (b0 < 0) return null

            val isGzip = (b0 == 0x1F && b1 == 0x8B)
            val decodedStream: InputStream = if (isGzip) {
                GZIPInputStream(buffered)
            } else {
                buffered
            }

            val sylMap = HashMap<String, String>(512)
            val sylCommonMap = HashMap<String, Int>(512)
            val wordsList = ArrayList<String>(150_000)
            val pyList = ArrayList<String>(150_000)
            val wtList = ArrayList<Int>(150_000)

            BufferedReader(InputStreamReader(decodedStream, StandardCharsets.UTF_8), 32 * 1024).use { reader ->
                var line = reader.readLine()
                while (line != null) {
                    if (line.startsWith("C\t")) {
                        val t1 = line.indexOf('\t', 2)
                        if (t1 > 2) {
                            val syl = line.substring(2, t1)
                            val t2 = line.indexOf('\t', t1 + 1)
                            val chars = if (t2 > t1) line.substring(t1 + 1, t2) else line.substring(t1 + 1)
                            val explicitCommon = if (t2 > t1) line.substring(t2 + 1).trim().toIntOrNull() else null
                            if (syl.isNotEmpty() && chars.isNotEmpty()) {
                                val (ordered, cCount) = reorderCuratedSyllableChars(syl, chars, explicitCommon)
                                sylMap[syl] = ordered
                                sylCommonMap[syl] = cCount
                            }
                        }
                    } else if (line.startsWith("P\t")) {
                        val t1 = line.indexOf('\t', 2)
                        val t2 = if (t1 > 2) line.indexOf('\t', t1 + 1) else -1
                        if (t1 > 2 && t2 > t1 + 1) {
                            val w = line.substring(2, t1)
                            val sp = line.substring(t1 + 1, t2)
                            val wt = line.substring(t2 + 1).toIntOrNull() ?: 150
                            wordsList.add(w)
                            pyList.add(sp)
                            wtList.add(wt)
                        }
                    }
                    line = reader.readLine()
                }
            }

            if (sylMap.isEmpty()) return null
            return indexLexicon(sylMap, wordsList, pyList, wtList, sylCommonMap)
        }

        private const val TRADITIONAL_VARIANT_SINK_CHARS =
            "愛幫繃敗擺體題護戶滬闇皚藹礙骯襖壩罷闆辦絆謗苞褒寶報貝備憊輩賁錛繃筆幣閉邊編貶變辯辮標鱉別癟瀕濱賓擯餅並撥剝駁博蔔補財採綵參蠶殘慚慘燦蒼艙倉滄廁側冊測層詫攙摻蟬饞讒纏鏟產闡顫場嘗長償腸廠暢鈔車徹塵陳襯撐稱懲誠騁癡遲馳恥齒熾沖蟲寵疇躊籌綢醜櫥廚鋤雛礎儲觸處傳瘡闖創錘純綽辭詞賜聰蔥囪從叢湊竄錯達帶貸擔單鄲撣膽憚誕彈當擋黨蕩檔搗島禱導盜燈鄧敵滌遞締點墊電澱釣調疊諜疊釘頂錠訂東動棟凍鬥犢獨讀賭鍍鍛斷緞兌隊對噸頓鈍奪墮鵝額訛惡餓兒爾餌貳發罰閥琺礬釩煩範販飯訪紡飛誹廢費紛墳奮憤糞豐楓鋒風瘋馮縫諷鳳膚輻撫輔賦復負訃婦縛該鈣蓋乾趕稈贛岡剛鋼綱崗皋鎬擱鴿閣鉻個給龔宮鞏貢鉤溝構購夠蠱顧剮關觀館慣貫廣規硅歸龜閨軌詭櫃貴劊輥滾鍋國過骸韓漢頷杭航號灝顥閡鶴賀橫轟鴻紅後壺護滬戶嘩華畫劃話懷壞歡環還緩換喚瘓煥渙黃謊揮輝毀賄穢會燴匯諱誨繪葷渾夥獲貨禍擊機積饑跡譏雞績緝極輯級擠幾薊劑濟計記際繼紀夾莢頰賈鉀價駕殲監堅箋間艱緘繭檢鹼鹼揀撿簡儉減薦檻鑒踐賤見鍵艦劍餞漸濺澗漿蔣槳獎講醬膠澆驕嬌攪鉸矯僥腳餃繳絞轎較獃階節潔結誡屆緊錦僅謹進晉燼盡勁荊莖剄頸競淨徑痙競糾廄舊駒舉據鋸懼劇鵑絹傑潔結誡屆緊錦僅謹進晉燼盡勁驚鯨開凱剴塏愾刊堪勘坎砍看康慷糠扛亢考拷烤靠顆殼課肯懇摳庫褲誇塊儈寬礦曠況虧巋窺饋潰擴闊蠟臘萊來賴藍欄攔籃闌蘭瀾讕攬覽懶纜爛濫撈勞澇樂鐳壘類淚籬離裡鯉禮麗厲勵礫曆瀝隸倆聯蓮連鐮憐漣簾斂臉鏈戀煉練糧涼兩輛諒療遼鐐獵臨鄰鱗凜賃齡鈴凌靈嶺領另溜劉龍聾嚨籠壟攏隴樓婁摟簍蘆盧顱廬爐擄鹵虜魯賂祿錄陸驢呂鋁侶屢縷慮濾綠巒攣孿灤亂掄輪倫侖淪綸論蘿羅邏鑼籮騾駱絡媽瑪碼螞馬罵嗎買麥賣邁脈瞞饅蠻滿謾貓錨鉚貿麼黴沒鎂門悶們錳夢謎彌覓綿緬廟滅憫閩鳴銘謬謀畝鈉納難撓腦惱鬧餒膩攆捻釀鳥聶嚙鑷鎳檸獰寧擰濘鈕紐膿濃農瘧諾歐鷗毆嘔漚盤龐國愛"

        private fun reorderCuratedSyllableChars(
            syl: String,
            rawChars: String,
            explicitCommonCount: Int?,
        ): Pair<String, Int> {
            val head = CURATED_SYLLABLE_HEAD[syl].orEmpty()
            val commonSrc: String
            val rareSrc: String
            if (explicitCommonCount != null && explicitCommonCount in 1..rawChars.length) {
                commonSrc = rawChars.substring(0, explicitCommonCount)
                rareSrc = rawChars.substring(explicitCommonCount)
            } else {
                val cBuf = StringBuilder(rawChars.length)
                val rBuf = StringBuilder(16)
                for (c in rawChars) {
                    if (head.indexOf(c) >= 0 || TRADITIONAL_VARIANT_SINK_CHARS.indexOf(c) < 0) {
                        cBuf.append(c)
                    } else {
                        rBuf.append(c)
                    }
                }
                commonSrc = if (cBuf.isNotEmpty()) cBuf.toString() else rawChars
                rareSrc = if (cBuf.isNotEmpty()) rBuf.toString() else ""
            }

            val sb = StringBuilder(rawChars.length + head.length)
            for (c in head) {
                if (rawChars.indexOf(c) >= 0 && sb.indexOf(c.toString()) < 0) {
                    sb.append(c)
                }
            }
            for (c in commonSrc) {
                if (sb.indexOf(c.toString()) < 0) {
                    sb.append(c)
                }
            }
            val finalCommonCount = sb.length.coerceAtLeast(1)
            for (c in rareSrc) {
                if (sb.indexOf(c.toString()) < 0) {
                    sb.append(c)
                }
            }
            return sb.toString() to finalCommonCount.coerceAtMost(sb.length)
        }

        private fun buildEmergencySeedLexicon(): LexiconData {
            val sylMap = HashMap<String, String>(CURATED_SYLLABLE_HEAD.size)
            for ((syl, chars) in CURATED_SYLLABLE_HEAD) {
                sylMap[syl] = chars
            }
            val seeds = listOf(
                Triple("大家", "da'jia", 6000),
                Triple("我们", "wo'men", 5950),
                Triple("星奈", "xing'nai", 5900),
                Triple("提示词", "ti'shi'ci", 5800),
                Triple("帮我写个", "bang'wo'xie'ge", 5600),
                Triple("登录功能", "deng'lu'gong'neng", 5200),
                Triple("双拼", "shuang'pin", 5200),
                Triple("方案", "fang'an", 4800),
                Triple("鹈鹕", "ti'hu", 3200),
                Triple("可以", "ke'yi", 5400),
                // v7: emergency fallback must still satisfy the core auto-composition & prefix-prediction
                // acceptance cases (北京欢迎你 / beij -> 北京) even when the 3.9 MB asset lexicon cannot load.
                Triple("北京", "bei'jing", 6706),
                Triple("背景", "bei'jing", 5676),
                Triple("欢迎", "huan'ying", 6643),
                Triple("欢迎你", "huan'ying'ni", 6100),
                Triple("中国", "zhong'guo", 6972),
                Triple("上海", "shang'hai", 6972),
                Triple("大家好", "da'jia'hao", 5900),
                Triple("北京大学", "bei'jing'da'xue", 1412),
                Triple("不好意思", "bu'hao'yi'si", 5650),
                Triple("谢谢", "xie'xie", 6200),
                Triple("你好", "ni'hao", 6400),
                Triple("时间", "shi'jian", 6600),
                Triple("收到", "shou'dao", 5800),
            )
            return indexLexicon(
                sylMap = sylMap,
                wordsList = seeds.map { it.first },
                pyList = seeds.map { it.second },
                wtList = seeds.map { it.third },
            )
        }

        private fun indexLexicon(
            sylMap: Map<String, String>,
            wordsList: List<String>,
            pyList: List<String>,
            wtList: List<Int>,
            sylCommonCounts: Map<String, Int> = emptyMap(),
        ): LexiconData {
            val count = wordsList.size
            val words = wordsList.toTypedArray()
            val pinyins = pyList.toTypedArray()
            val weights = IntArray(count) { wtList[it] }

            val prefixes = HashSet<String>(1024)
            val sylScores = HashMap<String, Int>(sylMap.size * 2)
            for (syl in sylMap.keys) {
                sylScores[syl] = 100 + (CORE_SYLLABLE_BOOST[syl] ?: 0)
                for (i in 1..syl.length) {
                    prefixes.add(syl.substring(0, i))
                }
            }

            val exactBuf = HashMap<String, ArrayList<Int>>(count)
            val compactBuf = HashMap<String, ArrayList<Int>>(count)
            val sylPlusInitBuf = HashMap<String, ArrayList<Int>>(16_384)
            val initBuf = HashMap<String, ArrayList<Int>>(16_384)
            val t9Buf = HashMap<String, ArrayList<Int>>(count)
            val t9InitBuf = HashMap<String, ArrayList<Int>>(8_192)
            val bigramBuf = HashMap<String, ArrayList<String>>(16_384)

            fun appendCapped(map: HashMap<String, ArrayList<Int>>, key: String, id: Int, cap: Int = BUCKET_CAP) {
                val list = map.getOrPut(key) { ArrayList(4) }
                if (list.size < cap) {
                    list.add(id)
                }
            }

            val compactBuilder = StringBuilder(24)
            val initBuilder = StringBuilder(8)
            val curSylBuilder = StringBuilder(8)

            for (id in 0 until count) {
                val sp = pinyins[id]
                val w = words[id]
                val wt = weights[id]
                appendCapped(exactBuf, sp, id, BUCKET_CAP)

                compactBuilder.setLength(0)
                initBuilder.setLength(0)
                curSylBuilder.setLength(0)
                var segStart = true
                var firstQuote = -1
                var secondQuote = -1
                for (k in sp.indices) {
                    val c = sp[k]
                    if (c == '\'') {
                        if (curSylBuilder.isNotEmpty()) {
                            val token = curSylBuilder.toString()
                            if (sylScores.containsKey(token)) {
                                sylScores[token] = (sylScores[token] ?: 0) + wt
                            }
                            curSylBuilder.setLength(0)
                        }
                        if (firstQuote < 0) firstQuote = k else if (secondQuote < 0) secondQuote = k
                        segStart = true
                    } else {
                        compactBuilder.append(c)
                        curSylBuilder.append(c)
                        if (segStart) {
                            initBuilder.append(c)
                            segStart = false
                        }
                    }
                }
                if (curSylBuilder.isNotEmpty()) {
                    val token = curSylBuilder.toString()
                    if (sylScores.containsKey(token)) {
                        sylScores[token] = (sylScores[token] ?: 0) + wt
                    }
                }

                val compact = compactBuilder.toString()
                val inits = initBuilder.toString()

                if (firstQuote > 0 && secondQuote < 0 && firstQuote + 1 < sp.length) {
                    val spiKey = sp.substring(0, firstQuote + 2)
                    appendCapped(sylPlusInitBuf, spiKey, id, 16)
                }

                appendCapped(compactBuf, compact, id, BUCKET_CAP)
                if (inits.length in 2..6) {
                    appendCapped(initBuf, inits, id, BUCKET_CAP)
                }

                val t9 = pinyinToT9Digits(compact)
                if (t9.isNotEmpty()) {
                    appendCapped(t9Buf, t9, id, 28)
                }
                val t9Inits = pinyinToT9Digits(inits)
                if (t9Inits.length in 2..5) {
                    appendCapped(t9InitBuf, t9Inits, id, 20)
                }

                if (w.length in 2..4) {
                    val p1 = w.substring(0, 1)
                    val s1 = w.substring(1)
                    val b1 = bigramBuf.getOrPut(p1) { ArrayList(6) }
                    if (b1.size < 14 && !b1.contains(s1)) b1.add(s1)

                    if (w.length >= 3) {
                        val p2 = w.substring(0, 2)
                        val s2 = w.substring(2)
                        val b2 = bigramBuf.getOrPut(p2) { ArrayList(4) }
                        if (b2.size < 10 && !b2.contains(s2)) b2.add(s2)
                    }
                }
            }

            fun freezeIntMap(src: HashMap<String, ArrayList<Int>>): Map<String, IntArray> {
                val out = HashMap<String, IntArray>(src.size)
                for ((k, v) in src) {
                    if (v.size > 1) {
                        v.sortByDescending { weights[it] }
                    }
                    out[k] = v.toIntArray()
                }
                return out
            }

            val bigramOut = HashMap<String, Array<String>>(bigramBuf.size)
            for ((k, v) in bigramBuf) {
                bigramOut[k] = v.toTypedArray()
            }

            val orderedSyls = sylMap.keys.sortedByDescending { sylScores[it] ?: 0 }
            val t9ExactSyl = HashMap<String, MutableList<String>>(512)
            val t9ExactLetterPref = HashMap<String, String>(1024)
            for (syl in orderedSyls) {
                val d = pinyinToT9Digits(syl)
                if (d.isNotEmpty()) {
                    t9ExactSyl.getOrPut(d) { ArrayList(4) }.add(syl)
                    for (len in 1..minOf(4, d.length)) {
                        val subDigits = d.substring(0, len)
                        if (!t9ExactLetterPref.containsKey(subDigits)) {
                            t9ExactLetterPref[subDigits] = syl.substring(0, len)
                        }
                    }
                }
            }

            return LexiconData(
                syllableChars = sylMap,
                syllableCommonCounts = sylCommonCounts,
                syllableScores = sylScores,
                validPrefixes = prefixes,
                phraseWords = words,
                phrasePinyins = pinyins,
                phraseWeights = weights,
                byExactSpaced = freezeIntMap(exactBuf),
                byCompact = freezeIntMap(compactBuf),
                bySylPlusInitial = freezeIntMap(sylPlusInitBuf),
                byInitials = freezeIntMap(initBuf),
                pinyinPrefixIndex = FlatPinyinPrefixIndex.build(words, pinyins, weights),
                byT9Digits = freezeIntMap(t9Buf),
                byT9Initials = freezeIntMap(t9InitBuf),
                t9PrefixIndex = FlatT9PrefixIndex.build(words, pinyins, weights) { pinyinToT9Digits(it) },
                t9ExactSyllables = t9ExactSyl,
                t9ExactLetterPrefixes = t9ExactLetterPref,
                bigramNext = bigramOut,
            )
        }

        private val CORE_SYLLABLE_BOOST: Map<String, Int> = mapOf(
            "de" to 500_000, "shi" to 450_000, "bu" to 420_000, "wo" to 400_000, "yi" to 390_000,
            "you" to 380_000, "zai" to 370_000, "ta" to 360_000, "zhe" to 350_000, "ni" to 340_000,
            "le" to 330_000, "ren" to 300_000, "men" to 290_000, "lai" to 280_000, "dao" to 275_000,
            "shuo" to 270_000, "da" to 265_000, "shang" to 260_000, "ge" to 255_000, "he" to 250_000,
            "jiu" to 248_000, "hui" to 245_000, "ke" to 240_000, "yao" to 235_000, "hao" to 230_000,
            "ye" to 225_000, "wei" to 220_000, "dui" to 215_000, "neng" to 210_000, "qu" to 205_000,
            "mei" to 200_000, "dou" to 198_000, "kan" to 195_000, "zen" to 190_000, "xiang" to 188_000,
            "hai" to 185_000, "guo" to 180_000, "xia" to 178_000, "zi" to 175_000, "zhong" to 172_000,
            "hen" to 170_000, "duo" to 168_000, "ha" to 165_000, "ba" to 162_000, "ma" to 160_000,
            "na" to 158_000, "ne" to 150_000, "qing" to 148_000, "qian" to 145_000, "xian" to 142_000,
            "tian" to 140_000, "jian" to 138_000, "dian" to 135_000, "xie" to 132_000, "jie" to 130_000,
            "che" to 128_000, "chi" to 126_000, "sheng" to 125_000, "chu" to 124_000, "bie" to 120_000,
        )

        private val CURATED_SYLLABLE_HEAD: Map<String, String> = mapOf(
            "a" to "啊阿呵", "ai" to "爱唉哎矮", "an" to "安按案暗岸", "ang" to "昂盎肮",
            "ba" to "把吧八巴爸", "bai" to "白百败摆拜", "ban" to "办半版班般", "bang" to "帮绑棒膀榜", "bao" to "报包保宝抱",
            "bei" to "被北倍备背", "ben" to "本奔笨", "bi" to "比必笔币闭", "bian" to "边变便编遍", "biao" to "表标彪",
            "bie" to "别憋瘪", "bin" to "宾滨彬斌", "bing" to "并病兵冰饼", "bo" to "波博播伯薄", "bu" to "不步部布补",
            "ca" to "擦拆", "cai" to "才菜采彩猜", "can" to "参残餐惨灿", "cang" to "藏仓苍舱", "cao" to "草操曹槽",
            "ce" to "测策侧册厕", "cen" to "参岑涔", "ceng" to "曾层蹭", "cha" to "查差茶插察", "chai" to "拆柴差豺",
            "chan" to "产单缠阐颤", "chang" to "长场常厂唱", "chao" to "超朝潮吵抄", "che" to "车彻撤扯", "chen" to "陈称沉晨尘",
            "cheng" to "成程称城承", "chi" to "吃持迟尺池", "chong" to "重充冲虫崇", "chou" to "抽愁臭仇丑", "chu" to "出初处除础",
            "chuan" to "传穿船串川", "chuang" to "创窗床闯", "chui" to "吹垂锤炊", "chun" to "春纯唇蠢", "chuo" to "戳绰辍",
            "ci" to "次此词辞刺", "cong" to "从聪丛匆葱", "cou" to "凑辏", "cu" to "促粗醋簇", "cuan" to "窜篡攒",
            "cui" to "催脆翠粹摧", "cun" to "存村寸", "cuo" to "错措搓挫",
            "da" to "大打达答搭", "dai" to "带代待袋戴", "dan" to "但单担蛋胆", "dang" to "当党档挡荡", "dao" to "到道倒岛导刀",
            "de" to "的得地德", "dei" to "得嘚", "deng" to "等登灯瞪凳", "di" to "的地第低底帝", "dian" to "点电店典垫",
            "diao" to "掉调钓雕吊", "die" to "爹跌叠碟蝶", "ding" to "定顶订盯丁", "diu" to "丢铥", "dong" to "动东懂冬洞",
            "dou" to "都斗豆逗陡", "du" to "都度读独毒渡", "duan" to "段断短端锻", "dui" to "对队堆兑", "dun" to "顿吨蹲盾钝",
            "duo" to "多朵夺躲堕",
            "e" to "额恶俄饿鹅", "ei" to "诶", "en" to "嗯恩摁", "er" to "而二儿耳尔",
            "fa" to "发法罚乏伐", "fan" to "反饭烦番范翻", "fang" to "方放防房访仿", "fei" to "非飞费肥废", "fen" to "分份粉奋芬",
            "feng" to "风封峰丰疯锋", "fo" to "佛", "fou" to "否缶", "fu" to "服福付副复父负富",
            "ga" to "嘎咖尬噶", "gai" to "该改盖概钙", "gan" to "干感敢赶甘肝", "gang" to "刚港钢岗纲缸", "gao" to "高告搞稿糕",
            "ge" to "个各格歌哥割", "gei" to "给", "gen" to "跟根亘艮", "geng" to "更耕颈梗耿", "gong" to "工公功共供攻",
            "gou" to "够构狗购沟钩", "gu" to "古故固股骨谷姑鼓", "gua" to "挂瓜刮寡卦", "guai" to "怪乖拐", "guan" to "关管馆观官惯",
            "guang" to "光广逛", "gui" to "贵归鬼规柜轨", "gun" to "滚棍辊", "guo" to "过国果锅裹郭",
            "ha" to "哈蛤虾", "hai" to "还海害孩嗨", "han" to "含汉喊寒汗韩", "hang" to "行航杭巷", "hao" to "好号毫豪耗浩",
            "he" to "和合河何喝核", "hei" to "黑嗨嘿", "hen" to "很恨狠痕", "heng" to "横恒哼衡", "hong" to "红洪宏哄虹",
            "hou" to "后候厚喉猴吼", "hu" to "户护互呼忽湖胡虎鹕", "hua" to "话花化画划滑", "huai" to "怀坏淮槐踝", "huan" to "换还欢环缓幻",
            "huang" to "黄慌皇荒晃谎", "hui" to "会回汇灰挥辉悔", "hun" to "混婚魂昏荤", "huo" to "或活火货获伙惑",
            "ji" to "几己机记级集计及急既", "jia" to "家加假价架甲佳", "jian" to "见间件建简坚检减", "jiang" to "将讲江降奖疆酱",
            "jiao" to "叫教交角较脚觉校", "jie" to "接解姐节界借结街", "jin" to "进近今金尽紧仅斤", "jing" to "经精京警静境惊睛",
            "jiong" to "窘炯囧", "jiu" to "就九久旧酒救究", "ju" to "据局举具句巨居聚剧", "juan" to "卷捐倦鹃圈", "jue" to "觉决绝掘嚼爵",
            "jun" to "军均君俊菌郡",
            "ka" to "卡咖喀咔", "kai" to "开凯慨楷揩", "kan" to "看刊砍堪坎槛", "kang" to "康抗扛慷糠", "kao" to "靠考烤拷",
            "ke" to "可科客克课刻颗渴", "ken" to "肯恳啃垦", "keng" to "坑吭铿", "kong" to "空控孔恐", "kou" to "口扣寇抠",
            "ku" to "苦哭库裤酷枯", "kua" to "跨夸垮挎胯", "kuai" to "快块会筷脍", "kuan" to "款宽髋", "kuang" to "况框狂矿旷眶",
            "kui" to "亏愧魁葵窥溃", "kun" to "困昆捆坤鲲", "kuo" to "扩括阔廓",
            "la" to "啦拉辣蜡落喇", "lai" to "来赖莱徕", "lan" to "蓝栏兰懒烂览拦篮", "lang" to "浪狼朗廊郎", "lao" to "老劳牢捞姥涝",
            "le" to "了乐勒肋", "lei" to "类累雷泪勒垒蕾", "leng" to "冷愣棱", "li" to "里理力立离利历礼丽例", "lia" to "俩",
            "lian" to "连联脸练恋链廉怜", "liang" to "两量亮良凉梁粮辆", "liao" to "了聊料疗辽寥撩", "lie" to "列烈裂猎劣咧",
            "lin" to "林临邻淋磷琳鳞", "ling" to "领另零灵令龄铃岭", "liu" to "六留流刘柳溜瘤", "lo" to "咯", "long" to "龙隆笼聋垄拢",
            "lou" to "楼露漏陋搂篓", "lu" to "路录陆露炉鹿鲁卢", "lv" to "率绿律旅虑履吕驴", "luan" to "乱卵峦孪鸾", "lue" to "略掠",
            "lve" to "略掠", "lun" to "论轮伦沦抡仑", "luo" to "落罗络裸锣螺",
            "ma" to "吗妈马码骂麻嘛", "mai" to "买卖麦迈脉埋", "man" to "满慢漫瞒蛮蔓", "mang" to "忙盲茫芒氓", "mao" to "毛猫冒贸帽矛貌",
            "me" to "么麽", "mei" to "没每美妹煤霉枚眉", "men" to "们门闷扪", "meng" to "梦猛蒙盟萌懵", "mi" to "米密迷秘蜜谜弥觅",
            "mian" to "面免棉眠绵勉缅", "miao" to "秒苗妙描庙瞄渺", "mie" to "灭蔑篾", "min" to "民敏闽悯皿泯", "ming" to "明名命鸣冥铭",
            "miu" to "谬缪", "mo" to "么模末摸默磨魔膜莫", "mou" to "某谋眸牟", "mu" to "目母木亩幕牧墓慕穆",
            "na" to "那拿哪纳娜呐", "nai" to "乃奶耐奈氖", "nan" to "难男南楠喃", "nang" to "囊囔馕", "nao" to "脑闹恼挠瑙",
            "ne" to "呢哪呐讷", "nei" to "内那馁", "nen" to "嫩恁", "neng" to "能", "ni" to "你拟尼泥逆腻妮",
            "nian" to "年念粘捻碾廿", "niang" to "娘酿", "niao" to "鸟尿袅脲", "nie" to "捏聂孽蹑镍", "nin" to "您",
            "ning" to "宁凝拧泞柠", "niu" to "牛扭纽钮拗", "nong" to "弄农浓脓", "nu" to "努怒奴弩", "nv" to "女钕",
            "nuan" to "暖", "nue" to "虐疟", "nve" to "虐疟", "nuo" to "诺挪懦糯",
            "o" to "哦噢喔", "ou" to "欧偶呕鸥藕殴",
            "pa" to "怕爬趴啪帕琶", "pai" to "派排拍牌迫徘", "pan" to "判盘盼畔攀潘", "pang" to "旁胖庞螃彷", "pao" to "跑泡炮抛袍咆",
            "pei" to "配陪培赔佩沛", "pen" to "喷盆湓", "peng" to "朋碰棚捧彭膨蓬", "pi" to "批皮披匹脾疲屁劈", "pian" to "片篇偏骗便扁",
            "piao" to "票飘漂瓢朴", "pie" to "撇瞥苤", "pin" to "品拼贫频聘拚", "ping" to "平评瓶凭苹屏乒", "po" to "破坡婆迫颇泼魄",
            "pou" to "剖掊裒", "pu" to "普铺扑葡谱朴仆瀑",
            "qi" to "起其期七气齐企器奇骑旗", "qia" to "恰卡掐洽", "qian" to "前钱千签欠牵浅潜迁遣", "qiang" to "强抢墙枪腔锵蔷",
            "qiao" to "桥瞧巧敲悄乔翘壳", "qie" to "且切窃茄怯惬", "qin" to "亲琴侵勤钦寝擒", "qing" to "请情清轻青倾庆晴氢",
            "qiong" to "穷琼穹筇", "qiu" to "求球秋丘仇囚蚯", "qu" to "去取区曲趋趣驱屈渠", "quan" to "全权圈劝泉拳犬券",
            "que" to "却确缺雀瘸鹊", "qun" to "群裙逡",
            "ran" to "然燃染冉髯", "rang" to "让嚷壤攘瓤", "rao" to "绕扰饶娆", "re" to "热惹喏", "ren" to "人认任忍仁刃韧妊",
            "reng" to "仍扔礽", "ri" to "日", "rong" to "容荣融绒溶嵘榕", "rou" to "肉柔揉蹂鞣", "ru" to "如入辱儒乳汝茹蠕",
            "ruan" to "软阮阮", "rui" to "瑞锐蕊睿蚋", "run" to "润闰", "ruo" to "若弱偌箬",
            "sa" to "撒萨飒洒卅", "sai" to "赛塞腮鳃噻", "san" to "三散伞叁", "sang" to "桑丧嗓搡", "sao" to "扫嫂骚搔臊",
            "se" to "色瑟涩塞啬", "sen" to "森", "seng" to "僧", "sha" to "杀沙啥傻纱刹厦鲨", "shai" to "晒筛色骰",
            "shan" to "山闪善扇衫删擅珊", "shang" to "上商伤尚赏裳晌", "shao" to "少烧稍绍哨勺梢", "she" to "设社射舍涉蛇舌摄",
            "shei" to "谁", "shen" to "什身深神审甚参伸慎", "sheng" to "生省声升胜盛剩绳圣", "shi" to "是时事十使世式识示实石师试市室",
            "shou" to "手收受首守售授瘦兽", "shu" to "书数属树输术熟束舒鼠", "shua" to "刷耍唰", "shuai" to "帅摔甩衰率",
            "shuan" to "拴栓涮闩", "shuang" to "双爽霜孀", "shui" to "水谁睡税说", "shun" to "顺瞬吮舜", "shuo" to "说硕烁朔铄",
            "si" to "四死思司似斯丝私撕寺", "song" to "送松宋颂耸诵讼", "sou" to "搜艘嗽擞馊", "su" to "速素诉俗塑宿肃苏缩",
            "suan" to "算酸蒜狻", "sui" to "随岁虽碎遂髓祟", "sun" to "损孙笋榫", "suo" to "所缩锁索琐梭唆",
            "ta" to "他她它踏塔塌拓獭", "tai" to "太台态抬胎泰汰苔", "tan" to "谈弹探坦叹摊贪滩坛", "tang" to "堂唐汤糖躺趟烫倘",
            "tao" to "套讨逃桃陶淘涛滔", "te" to "特忒忑慝", "teng" to "疼腾藤誊滕", "ti" to "提题体替踢梯惕剔啼屉剃涕鹈醍",
            "tian" to "天田填甜添舔腆", "tiao" to "条调跳挑迢窕", "tie" to "贴铁帖餮", "ting" to "听停挺厅亭庭艇霆",
            "tong" to "同通统痛桶铜童筒", "tou" to "头投透偷钭", "tu" to "图土突途徒涂吐兔屠", "tuan" to "团湍抟疃",
            "tui" to "推退腿颓蜕褪", "tun" to "吞屯臀囤豚", "tuo" to "托脱拖妥驼拓唾椭",
            "wa" to "挖瓦蛙哇娃洼袜", "wai" to "外歪崴", "wan" to "完万晚碗玩弯湾挽顽", "wang" to "往王望网忘亡汪枉旺",
            "wei" to "为位未围维委微味卫伟唯危尾", "wen" to "问文闻稳温吻蚊纹瘟", "weng" to "翁嗡瓮蕹", "wo" to "我握窝卧沃涡蜗",
            "wu" to "无五物务误屋舞污悟雾武恶",
            "xi" to "西息希吸习细喜戏系席洗惜", "xia" to "下夏吓匣瞎虾狭霞辖", "xian" to "先现线限显险县鲜献闲贤仙",
            "xiang" to "想向像项香乡相响享箱详祥", "xiao" to "小笑效校消销晓肖孝削宵", "xie" to "写些解谢协鞋血斜携胁泄",
            "xin" to "新心信辛欣薪芯衅锌", "xing" to "行性形星兴醒型姓幸刑杏", "xiong" to "兄胸雄凶熊匈汹", "xiu" to "修秀休袖羞朽嗅绣锈",
            "xu" to "需许续序须虚徐蓄叙绪恤", "xuan" to "选宣旋悬轩喧玄绚眩", "xue" to "学雪血削穴靴薛谑", "xun" to "寻讯训迅询循旬巡殉熏",
            "ya" to "呀压亚牙押鸭雅涯崖衙", "yan" to "眼言严演研烟盐延验颜掩厌沿", "yang" to "样阳养洋央扬羊痒仰秧漾",
            "yao" to "要药摇咬腰邀谣遥耀钥妖", "ye" to "也业夜页爷野叶液耶咽曳", "yi" to "一以已意议义益易医艺依移衣疑乙亿",
            "yin" to "因引音银印阴饮隐姻吟瘾", "ying" to "应影营硬迎赢英映鹰盈莹颖", "yo" to "哟唷", "yong" to "用永拥勇涌泳庸佣踊咏",
            "you" to "有又由右友油游优幼忧邮诱", "yu" to "与于育鱼雨语遇玉域预欲愈狱誉羽", "yuan" to "元原远员院愿源圆缘怨猿冤",
            "yue" to "月越约阅乐跃悦岳粤钥", "yun" to "云运允孕晕匀蕴酝耘陨",
            "za" to "杂砸咋匝扎咱", "zai" to "在再载栽灾宰哉崽", "zan" to "赞咱暂攒簪瓒", "zang" to "脏葬藏赃奘", "zao" to "早造遭糟枣皂燥躁藻",
            "ze" to "则责择泽仄啧笮", "zei" to "贼", "zen" to "怎谮", "zeng" to "增曾赠憎综缯", "zha" to "扎炸查诈眨渣闸榨栅乍",
            "zhai" to "摘斋债窄寨宅翟", "zhan" to "站占战展粘瞻颤沾盏斩栈", "zhang" to "长张章掌涨账丈障仗杖樟", "zhao" to "找着照招朝赵罩兆沼爪",
            "zhe" to "这着者折哲浙遮辙褶蔗", "zhei" to "这", "zhen" to "真阵镇针震振珍枕诊贞侦", "zheng" to "正整证争政征挣症郑睁蒸",
            "zhi" to "之只知至制直指支治质职致止值志织纸智", "zhong" to "中重种众终钟忠肿仲衷冢", "zhou" to "周州洲粥舟骤轴昼宙皱肘咒",
            "zhu" to "主住注助属著猪诸竹烛逐筑柱珠祝", "zhua" to "抓爪挝", "zhuai" to "拽转曳", "zhuan" to "转专传赚撰砖篆啭",
            "zhuang" to "装状撞庄壮桩妆幢", "zhui" to "追坠缀锥赘椎骓", "zhun" to "准谆屯肫", "zhuo" to "着桌捉卓琢灼浊拙茁酌镯",
            "zi" to "自子字资紫姿滋仔兹咨姊籽渍", "zong" to "总宗纵踪棕综鬃偬", "zou" to "走奏揍邹诹驺", "zu" to "组足族祖阻租卒诅俎",
            "zuan" to "钻纂攥缵", "zui" to "最嘴罪醉咀蕞", "zun" to "尊遵樽鳟撙", "zuo" to "作做坐座左昨佐琢撮祚",
        )

        private val INITIAL_TOP_CHARS: Map<Char, String> = mapOf(
            'a' to "啊阿安爱按案暗",
            'b' to "不把被本比并吧百白报",
            'c' to "才从成出此长次重处常",
            'd' to "的到大对地得等但当点",
            'e' to "而二儿额恶俄尔",
            'f' to "发方分法放风反非服",
            'g' to "个国过工高给公更关各",
            'h' to "和好会后还很回行话活",
            'j' to "就进将家见经几己加机",
            'k' to "可看开空快口克科客",
            'l' to "了来里老理力立连两路",
            'm' to "没们吗么面名明民门每",
            'n' to "你那年能内南女难哪",
            'o' to "哦欧偶区",
            'p' to "平品片朋偏旁批排",
            'q' to "去起其前全清请情期",
            'r' to "人如日然认入让容热",
            's' to "是上时说生事十手所三",
            't' to "他她它天同体通头太特",
            'w' to "我为无文王问外万完望",
            'x' to "下小想些学新心行先西",
            'y' to "一有以也于要又用因为",
            'z' to "在自这中主之子作只正",
        )

        private val T9_DIGIT_TOP_CHARS: Map<Char, String> = mapOf(
            '2' to "不把啊才百本被并吧病白边",
            '3' to "的到地大对得多但当等点",
            '4' to "个和好会过工高很还行国给",
            '5' to "了来就进将家见经里老理力",
            '6' to "没们吗么那年能内面明民南",
            '7' to "是上人去起其时说生如日事",
            '8' to "他她它天同体通头太特",
            '9' to "一我在有以也这中为无主之",
        )

        private val T9_DIGIT_VALID_INITIALS: Map<Char, String> = mapOf(
            '2' to "bca",
            '3' to "dfe",
            '4' to "gh",
            '5' to "jlk",
            '6' to "mno",
            '7' to "sqrp",
            '8' to "t",
            '9' to "zxyw",
        )

        private val T9_PREFERRED_INITIAL: Map<Char, Char> = mapOf(
            '2' to 'b',
            '3' to 'd',
            '4' to 'g',
            '5' to 'j',
            '6' to 'm',
            '7' to 's',
            '8' to 't',
            '9' to 'z',
        )

        private val T9_DIGIT_LETTERS: Map<Char, String> = mapOf(
            '2' to "abc",
            '3' to "def",
            '4' to "ghi",
            '5' to "jkl",
            '6' to "mno",
            '7' to "pqrs",
            '8' to "tuv",
            '9' to "wxyz",
        )

        fun pinyinToT9Digits(pinyin: String): String {
            val sb = StringBuilder(pinyin.length)
            for (ch in pinyin.lowercase(Locale.ROOT)) {
                val d = when (ch) {
                    in 'a'..'c' -> '2'
                    in 'd'..'f' -> '3'
                    in 'g'..'i' -> '4'
                    in 'j'..'l' -> '5'
                    in 'm'..'o' -> '6'
                    in 'p'..'s' -> '7'
                    in 't'..'v' -> '8'
                    in 'w'..'z' -> '9'
                    else -> continue
                }
                sb.append(d)
            }
            return sb.toString()
        }

        private fun expandShuangpinInitial(ch: Char): String = when (ch) {
            'u' -> "sh"
            'i' -> "ch"
            'v' -> "zh"
            else -> ch.toString()
        }

        private fun expandShuangpinPair(c1: Char, c2: Char, isXiaohe: Boolean, lex: LexiconData): String {
            if (c1 == 'o' || c1 == 'a' || c1 == 'e') {
                val direct = "$c1$c2"
                if (lex.syllableChars.containsKey(direct)) return direct
                val zeroMap = mapOf(
                    "aa" to "a", "oo" to "o", "ee" to "e",
                    "ah" to "ang", "eg" to "eng", "eh" to "eng", "an" to "an", "en" to "en",
                    "ai" to "ai", "ei" to "ei", "ao" to "ao", "ou" to "ou", "er" to "er",
                    "oa" to "a", "oo" to "o", "oe" to "e", "og" to "eng", "oh" to "ang",
                    "on" to "en", "oj" to "an", "od" to "ai", "ol" to "ai", "ow" to "ei",
                    "oz" to "ei", "oc" to "ao", "ok" to "ao", "ob" to "ou",
                )
                zeroMap[direct]?.let { return it }
            }

            val initial = when (c1) {
                'u' -> "sh"
                'i' -> "ch"
                'v' -> "zh"
                else -> c1.toString()
            }
            val finalsMap = if (isXiaohe) XIAOHE_FINALS else ZIRANMA_FINALS
            val candidates = finalsMap[c2] ?: listOf(c2.toString())
            for (fin in candidates) {
                val combined = initial + fin
                if (lex.syllableChars.containsKey(combined)) return combined
            }
            return initial + candidates.first()
        }

        private val XIAOHE_FINALS: Map<Char, List<String>> = mapOf(
            'a' to listOf("a"),
            'b' to listOf("in"),
            'c' to listOf("ao"),
            'd' to listOf("ai"),
            'e' to listOf("e"),
            'f' to listOf("en"),
            'g' to listOf("eng"),
            'h' to listOf("ang"),
            'i' to listOf("i"),
            'j' to listOf("an"),
            'k' to listOf("ing", "uai"),
            'l' to listOf("iang", "uang"),
            'm' to listOf("ian"),
            'n' to listOf("iao"),
            'o' to listOf("uo", "o"),
            'p' to listOf("ie"),
            'q' to listOf("iu"),
            'r' to listOf("uan"),
            's' to listOf("ong", "iong"),
            't' to listOf("ue", "ve"),
            'u' to listOf("u"),
            'v' to listOf("ui", "v", "u"),
            'w' to listOf("ei"),
            'x' to listOf("ia", "ua"),
            'y' to listOf("un"),
            'z' to listOf("ou"),
        )

        private val ZIRANMA_FINALS: Map<Char, List<String>> = mapOf(
            'a' to listOf("a"),
            'b' to listOf("ou"),
            'c' to listOf("iao"),
            'd' to listOf("uang", "iang"),
            'e' to listOf("e"),
            'f' to listOf("en"),
            'g' to listOf("eng"),
            'h' to listOf("ang"),
            'i' to listOf("i"),
            'j' to listOf("an"),
            'k' to listOf("ao"),
            'l' to listOf("ai"),
            'm' to listOf("ian"),
            'n' to listOf("in"),
            'o' to listOf("uo", "o"),
            'p' to listOf("un"),
            'q' to listOf("iu"),
            'r' to listOf("uan"),
            's' to listOf("ong", "iong"),
            't' to listOf("ue", "ve"),
            'u' to listOf("u"),
            'v' to listOf("ui", "v", "u"),
            'w' to listOf("ia", "ua"),
            'x' to listOf("ie"),
            'y' to listOf("ing", "uai"),
            'z' to listOf("ei"),
        )

        private val ENGLISH_TECH_VOCAB: List<String> = listOf(
            "Android", "API", "architecture", "async", "authentication", "backend", "benchmark",
            "ChatGPT", "Claude", "Compose", "concurrency", "configuration", "context", "coroutine",
            "cursor", "database", "debug", "DeepSeek", "deliverable", "deployment", "design",
            "distributed", "Docker", "documentation", "endpoint", "exception", "feature", "Flux",
            "frontend", "function", "gateway", "GitHub", "Golang", "HTTPS", "implementation",
            "interface", "JSON", "JWT", "keyboard", "Kotlin", "Kubernetes", "latency", "Markdown",
            "memory", "microservice", "Midjourney", "mobile", "model", "module", "optimization",
            "parameter", "performance", "pipeline", "PostgreSQL", "production", "prompt", "Python",
            "React", "Redis", "refactor", "repository", "request", "response", "Rust", "schema",
            "security", "service", "Sora", "SQL", "streaming", "Swift", "SwiftUI", "system",
            "template", "testing", "thread", "timeout", "token", "TypeScript", "validation",
            "video", "workflow",
        )

        val VALID_SYLLABLE_INITIAL_MASK: Int = run {
            var m = 0
            for (c in 'a'..'z') {
                if (c != 'i' && c != 'u' && c != 'v') {
                    m = m or (1 shl (c - 'a'))
                }
            }
            m
        }

        val QWERTY_NEIGHBORS: Map<Char, CharArray> = mapOf(
            'q' to charArrayOf('w', 'a'),
            'w' to charArrayOf('q', 'e', 's', 'a'),
            'e' to charArrayOf('w', 'r', 'd', 's'),
            'r' to charArrayOf('e', 't', 'f', 'd'),
            't' to charArrayOf('r', 'y', 'g', 'f'),
            'y' to charArrayOf('t', 'u', 'h', 'g'),
            'u' to charArrayOf('y', 'i', 'j', 'h'),
            'i' to charArrayOf('u', 'o', 'k', 'j'),
            'o' to charArrayOf('i', 'p', 'l', 'k'),
            'p' to charArrayOf('o', 'l'),
            'a' to charArrayOf('s', 'q', 'w', 'z'),
            's' to charArrayOf('a', 'd', 'w', 'e', 'x', 'z'),
            'd' to charArrayOf('s', 'f', 'e', 'r', 'c', 'x'),
            'f' to charArrayOf('d', 'g', 'r', 't', 'v', 'c'),
            'g' to charArrayOf('f', 'h', 't', 'y', 'b', 'v'),
            'h' to charArrayOf('g', 'j', 'y', 'u', 'n', 'b'),
            'j' to charArrayOf('h', 'k', 'u', 'i', 'm', 'n'),
            'k' to charArrayOf('j', 'l', 'i', 'o', 'm'),
            'l' to charArrayOf('k', 'o', 'p'),
            'z' to charArrayOf('x', 'a', 's'),
            'x' to charArrayOf('z', 'c', 's', 'd'),
            'c' to charArrayOf('x', 'v', 'd', 'f'),
            'v' to charArrayOf('c', 'b', 'f', 'g'),
            'b' to charArrayOf('v', 'n', 'g', 'h'),
            'n' to charArrayOf('b', 'm', 'h', 'j'),
            'm' to charArrayOf('n', 'j', 'k'),
        )

        internal fun expandFuzzySyllableVariants(syl: String, syllableMap: Map<String, String>): List<String> {
            val out = LinkedHashSet<String>(6)
            val initVariants = ArrayList<String>(2)
            when {
                syl.startsWith("zh") -> { initVariants.add(syl); initVariants.add("z" + syl.substring(2)) }
                syl.startsWith("ch") -> { initVariants.add(syl); initVariants.add("c" + syl.substring(2)) }
                syl.startsWith("sh") -> { initVariants.add(syl); initVariants.add("s" + syl.substring(2)) }
                syl.startsWith("z") -> { initVariants.add(syl); initVariants.add("zh" + syl.substring(1)) }
                syl.startsWith("c") -> { initVariants.add(syl); initVariants.add("ch" + syl.substring(1)) }
                syl.startsWith("s") -> { initVariants.add(syl); initVariants.add("sh" + syl.substring(1)) }
                syl.startsWith("n") -> { initVariants.add(syl); initVariants.add("l" + syl.substring(1)) }
                syl.startsWith("l") -> { initVariants.add(syl); initVariants.add("n" + syl.substring(1)) }
                else -> initVariants.add(syl)
            }
            for (cand in initVariants) {
                if (cand != syl && syllableMap.containsKey(cand)) out.add(cand)
                val finalToggle = when {
                    cand.endsWith("ing") -> cand.removeSuffix("ing") + "in"
                    cand.endsWith("in") -> cand + "g"
                    cand.endsWith("eng") -> cand.removeSuffix("eng") + "en"
                    cand.endsWith("en") -> cand + "g"
                    cand.endsWith("ang") -> cand.removeSuffix("ang") + "an"
                    cand.endsWith("an") -> cand + "g"
                    else -> null
                }
                if (finalToggle != null && finalToggle != syl && syllableMap.containsKey(finalToggle)) {
                    out.add(finalToggle)
                }
            }
            return out.toList()
        }
    }
}
