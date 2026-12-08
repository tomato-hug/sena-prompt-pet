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
)

enum class LexiconSource {
    UNLOADED,
    EMERGENCY_SEED,
    FULL_ASSET_GZ,
}

/**
 * Offline Chinese & English IME Decoder (`SenaPinyinImeEngine` v4).
 *
 * Architecture & real-device guarantees across 9-Key T9, 26-Key Full Pinyin, Shuangpin, and English:
 * 1. AAPT2-proof dual-path + magic-byte lexicon loader: handles BOTH `.tsv.gz` (raw GZIP stream) AND
 *    `.tsv` (plain UTF-8 when Android AAPT2 decompresses & strips `.gz` during APK packaging).
 * 2. Strict Keystroke-to-Letter Conservation Law in 9-Key T9: pressing N physical keys (`2..9`) NEVER
 *    produces > N Latin letters in `displayComposing` or left-sidebar prefixes (eliminating `42 -> ge'a`).
 * 3. Single-Syllable Integrity Rule across 9-Key T9 and 26-Key Full Pinyin: complete single syllables
 *    (`42 -> ha/ga`, `33 -> de`, `7464 -> qing`, `xie`, `jie`, `tian`, `xian`, `bian`, `yue`, `guan`)
 *    never get hijacked by zero-initial noise splits (`xi'e` "喜恶", `e'e` "哦哦", `si'ni` "死你").
 * 4. Corpus-weighted syllable ranking + 410-syllable curated character head + Frecency 2.5s rollback.
 */
class SenaPinyinImeEngine(
    context: Context? = null,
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

    private val rawInput = StringBuilder()
    private var lockedT9Syllable: String? = null
    private val userBoostMap = HashMap<String, Int>()
    private var lastCommittedWord: String? = null
    private var lastCommitTimestampMs: Long = 0L

    var spatialErrorCorrectionEnabled: Boolean = true
    var fuzzyPinyinEnabled: Boolean = false

    fun configureTypingAssists(spatialCorrection: Boolean, fuzzyPinyin: Boolean) {
        spatialErrorCorrectionEnabled = spatialCorrection
        fuzzyPinyinEnabled = fuzzyPinyin
    }

    init {
        ensureLexiconLoaded(context)
    }

    val isComposing: Boolean
        get() = rawInput.isNotEmpty()

    fun currentRawBuffer(): String = rawInput.toString()

    fun clear() {
        rawInput.clear()
        lockedT9Syllable = null
    }

    fun appendKey(ch: Char, layout: ImeKeyboardLayout): DecodeSnapshot {
        if (rawInput.length < MAX_COMPOSING_LEN) {
            rawInput.append(ch)
            lockedT9Syllable = null
        }
        return decodeCurrent(layout)
    }

    fun backspace(layout: ImeKeyboardLayout): Boolean {
        if (rawInput.isEmpty()) return false
        if (lockedT9Syllable != null) {
            lockedT9Syllable = null
            return true
        }
        rawInput.deleteCharAt(rawInput.length - 1)
        return true
    }

    fun lockT9SyllableFilter(syllable: String, layout: ImeKeyboardLayout): DecodeSnapshot {
        lockedT9Syllable = syllable.ifBlank { null }
        return decodeCurrent(layout)
    }

    /**
     * Commits chosen candidate; if partial prefix of multi-syllable buffer, keeps remainder composing.
     */
    fun chooseCandidate(index: Int, layout: ImeKeyboardLayout): Pair<String, DecodeSnapshot> {
        val snap = decodeCurrent(layout)
        val picked = snap.candidates.getOrNull(index)
        if (picked == null) {
            val raw = rawInput.toString()
            clear()
            return raw to decodeCurrent(layout)
        }
        recordUserSelection(picked.text)
        val consume = picked.consumedInputLen.coerceIn(1, rawInput.length.coerceAtLeast(1))
        if (consume >= rawInput.length) {
            clear()
        } else {
            rawInput.delete(0, consume)
            while (rawInput.startsWith("'")) {
                rawInput.deleteCharAt(0)
            }
            lockedT9Syllable = null
        }
        return picked.text to decodeCurrent(layout)
    }

    fun recordUserSelection(word: String, nowMs: Long = System.currentTimeMillis()) {
        if (word.isEmpty() || word.length > 8) return
        if (!word.all { isCjkChar(it) }) return
        userBoostMap[word] = ((userBoostMap[word] ?: 0) + 1).coerceAtMost(20)
        lastCommittedWord = word
        lastCommitTimestampMs = nowMs
    }

    /**
     * Negative feedback rollback: if user immediately backspaces within 2.5s after committing a word,
     * decay/undo its Frecency boost so accidental picks never stick permanently.
     */
    fun onImmediateBackspaceAfterCommit(nowMs: Long = System.currentTimeMillis()) {
        val last = lastCommittedWord ?: return
        if (nowMs - lastCommitTimestampMs <= 2_500L) {
            val cur = userBoostMap[last] ?: 0
            if (cur <= 1) {
                userBoostMap.remove(last)
            } else {
                userBoostMap[last] = cur - 1
            }
        }
        lastCommittedWord = null
        lastCommitTimestampMs = 0L
    }

    /**
     * Bigram next-word association after committing a single character or short prefix (e.g. "鹈" -> ["鹕"]).
     */
    fun predictNextWords(committedWord: String, limit: Int = 12): List<String> {
        val clean = committedWord.trim()
        if (clean.isEmpty()) return emptyList()
        val lex = activeLexicon()
        val out = ArrayList<String>(limit)
        val seen = HashSet<String>()

        lex.bigramNext[clean]?.forEach { s ->
            if (s.isNotEmpty() && seen.add(s) && out.size < limit) out.add(s)
        }
        if (clean.length >= 2 && out.size < limit) {
            val tail = clean.takeLast(1)
            lex.bigramNext[tail]?.forEach { s ->
                if (s.isNotEmpty() && seen.add(s) && out.size < limit) out.add(s)
            }
        }
        return out
    }

    fun decodeCurrent(layout: ImeKeyboardLayout): DecodeSnapshot {
        val raw = rawInput.toString()
        if (raw.isEmpty()) {
            return DecodeSnapshot("", "", emptyList(), emptyList())
        }
        return when (layout) {
            ImeKeyboardLayout.ENGLISH_QWERTY -> decodeEnglish(raw)
            ImeKeyboardLayout.T9_PINYIN -> decodeT9Pinyin(raw)
            ImeKeyboardLayout.SHUANGPIN_XIAOHE -> decodeShuangpin(raw, isXiaohe = true)
            ImeKeyboardLayout.SHUANGPIN_ZIRANMA -> decodeShuangpin(raw, isXiaohe = false)
            ImeKeyboardLayout.QWERTY_PINYIN -> decodeFullPinyin(raw)
        }
    }

    private fun decodeEnglish(raw: String): DecodeSnapshot {
        val lower = raw.lowercase()
        val isCapitalized = raw.first().isUpperCase()
        val isAllCaps = raw.length >= 2 && raw.all { !it.isLetter() || it.isUpperCase() }

        val matches = ArrayList<ImeCandidate>(12)
        matches.add(ImeCandidate(raw, raw.length, true))

        for (word in ENGLISH_TECH_VOCAB) {
            if (word.lowercase().startsWith(lower) && !word.equals(raw, ignoreCase = true)) {
                val cased = when {
                    isAllCaps -> word.uppercase()
                    isCapitalized -> word.replaceFirstChar { it.uppercaseChar() }
                    else -> word
                }
                matches.add(ImeCandidate(cased, raw.length, true))
                if (matches.size >= 12) break
            }
        }
        return DecodeSnapshot(raw, raw, matches)
    }

    /**
     * Returns a 26-bit mask (bit 0 = 'a' .. bit 25 = 'z') indicating linguistically valid
     * next letters for dynamic ±3.5dp seam hit-box biasing during 26-Key Full Pinyin composition.
     * Returns `0` (no bias) when idle or in English/Shuangpin/T9 layouts.
     */
    fun getValidNextLettersMask(layout: ImeKeyboardLayout): Int {
        if (layout != ImeKeyboardLayout.QWERTY_PINYIN || rawInput.isEmpty()) return 0
        val lower = rawInput.toString().lowercase()
        if (lower.endsWith("'")) return VALID_SYLLABLE_INITIAL_MASK
        val lex = activeLexicon()
        val tailSeg = segmentFullPinyinDag(lower, lex).lastOrNull() ?: return 0
        val tail = tailSeg.text
        if (tail.isEmpty() || tailSeg.kind == SegKind.INVALID_ASCII) return 0

        var mask = 0
        val isCompleteSyl = lex.syllableChars.containsKey(tail)
        for (c in 'a'..'z') {
            if (lex.validPrefixes.contains(tail + c)) {
                mask = mask or (1 shl (c - 'a'))
            }
        }
        // If `tail` is already a complete syllable (e.g. "da"), any valid new-syllable initial can also follow
        if (isCompleteSyl) {
            mask = mask or VALID_SYLLABLE_INITIAL_MASK
        }
        return mask
    }

    private fun decodeFullPinyin(raw: String): DecodeSnapshot {
        val lex = activeLexicon()
        val cleanLower = raw.lowercase()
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

        val baseCandidates = buildChineseCandidates(
            lex = lex,
            rawLen = raw.length,
            physicalKeyCount = physicalKeyCount,
            rawClean = rawClean,
            syllables = syllables,
            rawPerSyllable = accLengths,
            allExactSyllables = allExact,
            hasInvalidAscii = hasInvalidAscii,
            hasManualApostrophe = hasManualApostrophe,
        )

        if (!spatialErrorCorrectionEnabled && !fuzzyPinyinEnabled) {
            return DecodeSnapshot(raw, display, baseCandidates)
        }

        val isSingleExactSyllable = !hasManualApostrophe &&
            syllables.size == 1 &&
            lex.syllableChars.containsKey(syllables[0])

        val enhanced = ArrayList<ImeCandidate>(baseCandidates.size + 12)
        val seenWords = HashSet<String>(baseCandidates.size * 2)

        // 1. Optional Fuzzy Pinyin expansion (z/zh, c/ch, s/sh, n/l, in/ing, en/eng, an/ang)
        val fuzzyPhrases = ArrayList<Pair<String, Int>>(8)
        val fuzzySingleChars = ArrayList<Char>(12)
        if (fuzzyPinyinEnabled && !hasInvalidAscii) {
            if (syllables.size == 1) {
                for (fSyl in expandFuzzySyllableVariants(syllables[0], lex.syllableChars)) {
                    for (ch in rankSyllableChars(fSyl, lex).take(4)) {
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
                                    if (passesKeyLengthGate(w, physicalKeyCount)) {
                                        fuzzyPhrases.add(w to (lex.phraseWeights[id] + (userBoostMap[w] ?: 0) * 600))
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
            val joinedExact = syllables.joinToString("'")
            val exactPhraseWeight = maxOf(
                lex.byExactSpaced[joinedExact]?.firstOrNull()?.let { lex.phraseWeights[it] } ?: 0,
                lex.byCompact[rawClean]?.firstOrNull()?.let { lex.phraseWeights[it] } ?: 0,
                if (syllables.size == 2 && syllables[1].length == 1) {
                    lex.bySylPlusInitial["${syllables[0]}'${syllables[1]}"]?.firstOrNull()?.let { lex.phraseWeights[it] } ?: 0
                } else 0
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
                            if (w.length >= 2 && passesKeyLengthGate(w, physicalKeyCount)) {
                                val wt = lex.phraseWeights[id] + (userBoostMap[w] ?: 0) * 600
                                neighborHits.add(SpatialHit(w, lex.phrasePinyins[id], wt))
                            }
                        }
                    }
                    if (alt.length in 3..5) {
                        val spiKey = alt.substring(0, alt.length - 1) + "'" + alt.last()
                        lex.bySylPlusInitial[spiKey]?.let { ids ->
                            val id = ids[0]
                            val w = lex.phraseWords[id]
                            if (w.length >= 2 && passesKeyLengthGate(w, physicalKeyCount)) {
                                val wt = lex.phraseWeights[id] + (userBoostMap[w] ?: 0) * 600 - 200
                                neighborHits.add(SpatialHit(w, spiKey, wt))
                            }
                        }
                    }
                }
                buf[pos] = orig
            }

            // Long-sentence 1-edit repair when exact input has broken/invalid segmentation (e.g. bangwoxirgedenglu)
            if (neighborHits.isEmpty() && exactPhraseWeight == 0 && rawClean.length >= 6 && (hasInvalidAscii || !allExact)) {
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

        for (leadWord in spatialLeads) {
            pushUnique(ImeCandidate(leadWord, raw.length, true))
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

        return DecodeSnapshot(raw, display, enhanced)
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
            if (seen.add(s)) {
                candidates.add(ImeCandidate(s, raw.length, true))
            }
        }

        val curated = INITIAL_TOP_CHARS[ch].orEmpty()
        for (c in curated) {
            addChar(c)
        }

        val exactSelf = lex.syllableChars[ch.toString()].orEmpty()
        for (c in exactSelf) {
            addChar(c)
        }

        val matchingSyls = lex.syllableChars.keys
            .filter { it.startsWith(ch) && it.length > 1 }
            .sortedByDescending { lex.syllableScores[it] ?: 0 }
        for (syl in matchingSyls) {
            val chars = lex.syllableChars[syl].orEmpty()
            for (i in 0 until minOf(4, chars.length)) {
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
        val clean = raw.lowercase().replace("'", "")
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
        val candidates = buildChineseCandidates(
            lex = lex,
            rawLen = raw.length,
            physicalKeyCount = physicalKeyCount,
            rawClean = syllables.joinToString(""),
            syllables = syllables,
            rawPerSyllable = accLengths,
            allExactSyllables = allExact,
            hasInvalidAscii = false,
            hasManualApostrophe = raw.contains('\''),
        )
        return DecodeSnapshot(raw, syllables.joinToString("'"), candidates)
    }

    private fun decodeT9Pinyin(rawDigits: String): DecodeSnapshot {
        val lex = activeLexicon()
        val digits = rawDigits.filter { it in '2'..'9' || it == '\'' }
        if (digits.isEmpty()) {
            return DecodeSnapshot(rawDigits, rawDigits, listOf(ImeCandidate(rawDigits, rawDigits.length)))
        }
        val cleanDigits = digits.replace("'", "")
        val physicalKeyCount = cleanDigits.length
        val locked = lockedT9Syllable

        // Dedicated single-key T9 channel: 1 key == 1 letter in display & sidebar, 0% multi-char phrases
        if (physicalKeyCount == 1) {
            return buildSingleKeyT9Snapshot(rawDigits, cleanDigits[0], locked, lex)
        }

        // 1. Viterbi Dynamic Programming segmentation across T9 digit lattice (strictly conserving letter count == physicalKeyCount)
        val (bestSyllables, accLengths, lockedSecondPos) = segmentT9DigitsViterbi(cleanDigits, locked, lex)

        // 2. Build left sidebar syllable filters (strictly bounded by `pinyinToT9Digits(s).length <= cleanDigits.length`)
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
            // Only offer 1-letter valid Pinyin initials for the first pressed key (never > cleanDigits.length letters)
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

        // 3. Collect T9 phrase matches (`byT9Digits`, `byT9Initials`, `byT9Prefix`) with Single-Syllable Integrity
        fun matchesLock(sp: String): Boolean {
            if (locked == null) return true
            if (locked.length == 1 && !lex.syllableChars.containsKey(locked)) {
                return sp.startsWith(locked)
            }
            val matchesFirst = sp == locked || sp.startsWith("$locked'")
            val matchesSecond = lockedSecondPos && sp.split("'").getOrNull(1) == locked
            return matchesFirst || matchesSecond
        }

        val dominantExactPhrases = ArrayList<Pair<Int, Int>>(16)
        val secondaryPhrases = ArrayList<Pair<Int, Int>>(32)

        lex.byT9Digits[cleanDigits]?.let { ids ->
            for (id in ids) {
                val word = lex.phraseWords[id]
                if (!passesKeyLengthGate(word, physicalKeyCount)) continue
                val sp = lex.phrasePinyins[id]
                if (!matchesLock(sp)) continue
                val wt = lex.phraseWeights[id]
                val boost = (userBoostMap[word] ?: 0) * 600
                val isDominantOverSingle = !hasCompleteSingleT9Syllable ||
                    (cleanDigits.length >= 4 && wt >= T9_SINGLE_SYLLABLE_OVERRIDE_WEIGHT)
                if (isDominantOverSingle) {
                    dominantExactPhrases.add(id to (wt + 4500 + boost))
                } else if (cleanDigits.length >= 3 && wt >= 500) {
                    secondaryPhrases.add(id to (wt + 1200 + boost))
                }
            }
        }

        if (cleanDigits.length in 2..5) {
            lex.byT9Initials[cleanDigits]?.let { ids ->
                for (id in ids) {
                    val word = lex.phraseWords[id]
                    if (!passesKeyLengthGate(word, physicalKeyCount)) continue
                    val sp = lex.phrasePinyins[id]
                    if (!matchesLock(sp)) continue
                    val boost = (userBoostMap[word] ?: 0) * 600
                    val score = lex.phraseWeights[id] + 1400 + boost
                    if (!hasCompleteSingleT9Syllable) {
                        dominantExactPhrases.add(id to score)
                    } else {
                        secondaryPhrases.add(id to score)
                    }
                }
            }
        }

        if (cleanDigits.length in 3..6) {
            lex.byT9Prefix[cleanDigits]?.let { ids ->
                for (id in ids) {
                    val word = lex.phraseWords[id]
                    if (!passesKeyLengthGate(word, physicalKeyCount)) continue
                    val sp = lex.phrasePinyins[id]
                    if (!matchesLock(sp)) continue
                    val boost = (userBoostMap[word] ?: 0) * 600
                    val score = lex.phraseWeights[id] + 500 + boost
                    if (!hasCompleteSingleT9Syllable) {
                        dominantExactPhrases.add(id to score)
                    } else {
                        secondaryPhrases.add(id to score)
                    }
                }
            }
        }

        dominantExactPhrases.sortByDescending { it.second }
        secondaryPhrases.sortByDescending { it.second }

        // 4. Determine `effectiveComposing` with STRICT keystroke-to-letter conservation (`letterCount <= physicalKeyCount`)
        val topExactFullId = dominantExactPhrases.firstOrNull { (id, _) ->
            lex.byT9Digits[cleanDigits]?.contains(id) == true
        }?.first
        val allViterbiExact = bestSyllables.isNotEmpty() && bestSyllables.all { lex.syllableChars.containsKey(it) }

        val effectiveComposing: String = when {
            topExactFullId != null -> lex.phrasePinyins[topExactFullId]
            hasCompleteSingleT9Syllable -> {
                if (locked != null && fullSingleSyllables.contains(locked)) {
                    locked
                } else if (locked != null && locked.length == 1) {
                    fullSingleSyllables.firstOrNull { it.startsWith(locked) } ?: fullSingleSyllables.first()
                } else {
                    fullSingleSyllables.first()
                }
            }
            allViterbiExact -> bestSyllables.joinToString("'")
            else -> {
                val topPhraseId = dominantExactPhrases.firstOrNull()?.first
                if (topPhraseId != null) {
                    val sp = lex.phrasePinyins[topPhraseId]
                    val isJianpin = lex.byT9Initials[cleanDigits]?.contains(topPhraseId) == true
                    if (isJianpin) {
                        extractInitialsComposing(sp, physicalKeyCount)
                    } else {
                        truncateSpacedPinyinToLetterBudget(sp, physicalKeyCount)
                    }
                } else {
                    truncateSpacedPinyinToLetterBudget(bestSyllables.joinToString("'"), physicalKeyCount)
                }
            }
        }

        // 5. Assemble candidates in natural priority order
        val candidates = ArrayList<ImeCandidate>(MAX_CANDIDATE_POOL)
        val seen = HashSet<String>(MAX_CANDIDATE_POOL * 2)

        fun addCand(text: String, consumed: Int) {
            if (text.isNotEmpty() && seen.add(text) && candidates.size < MAX_CANDIDATE_POOL) {
                candidates.add(ImeCandidate(text, consumed.coerceIn(1, rawDigits.length), consumed >= rawDigits.length))
            }
        }

        // 5a. Dominant whole-word / non-colliding Jianpin / prefix phrases
        for ((id, _) in dominantExactPhrases) {
            addCand(lex.phraseWords[id], rawDigits.length)
            if (candidates.size >= 20) break
        }

        // 5b. When `cleanDigits` is a complete single T9 syllable (e.g. 42 -> ha/ga, 33 -> de, 7464 -> qing),
        //     surface the top high-frequency characters of matching exact syllables BEFORE Jianpin noise!
        if (hasCompleteSingleT9Syllable) {
            val activeFullSyls = when {
                locked != null && fullSingleSyllables.contains(locked) -> listOf(locked)
                locked != null && locked.length == 1 -> fullSingleSyllables.filter { it.startsWith(locked) }
                else -> fullSingleSyllables
            }
            // Lead with top 3 chars of the primary syllable, then top 2 chars of each sibling exact syllable
            activeFullSyls.firstOrNull()?.let { primarySyl ->
                for (ch in rankSyllableChars(primarySyl, lex).take(4)) {
                    addCand(ch.toString(), rawDigits.length)
                }
            }
            for (sibSyl in activeFullSyls.drop(1)) {
                for (ch in rankSyllableChars(sibSyl, lex).take(2)) {
                    addCand(ch.toString(), rawDigits.length)
                }
            }
            // Next surface secondary Jianpin / prefix phrases (up to 12) so T9 Jianpin on 2-3 keys remains handy
            var secAdded = 0
            for ((id, _) in secondaryPhrases) {
                addCand(lex.phraseWords[id], rawDigits.length)
                secAdded++
                if (secAdded >= 12) break
            }
            // Then surface all remaining single characters of the matching exact syllables
            for (syl in activeFullSyls) {
                for (ch in rankSyllableChars(syl, lex)) {
                    addCand(ch.toString(), rawDigits.length)
                }
            }
        }

        // 5c. Viterbi path multi-syllable / partial prefix / 1st-syllable character candidates
        for (c in buildChineseCandidates(
            lex = lex,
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

        // 5d. Surface single-character candidates from alternative 1st-syllable T9 readings (e.g. prefix partial pick)
        if (locked == null && cleanDigits.length <= 6) {
            for (altSyl in firstOpts.take(6)) {
                val altLen = pinyinToT9Digits(altSyl).length.coerceAtMost(rawDigits.length)
                val chars = rankSyllableChars(altSyl, lex)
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
            if (tok.isNotEmpty() && seen.add(tok)) {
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
                for (i in 0 until minOf(4, chars.length)) {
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
            for (syl in exactSyls) {
                for (ch in rankSyllableChars(syl, lex).take(8)) {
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

        // Left sidebar on 1-key T9 strictly contains 1-letter valid initials/syllables (`length == 1`)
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

    /**
     * Viterbi DP segmentation over T9 digit lattice with STRICT keystroke-to-letter conservation:
     * Every transition consuming `len` digits emits token(s) whose total letter count equals `len`.
     */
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
                    // 1-letter initial lock (e.g. 'g' or 'h'): try matching a full syllable starting with `locked`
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

            // 1. Dictionary phrase transition across [i .. i+len) (exact letter count == len)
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
                    val phraseScore = dp[i] + 5000 + wt * 2
                    if (phraseScore > dp[i + len]) {
                        dp[i + len] = phraseScore
                        backPos[i + len] = i
                        backSyls[i + len] = lex.phrasePinyins[topId].split("'")
                    }
                }
            }

            // 2. Complete single-syllable transition (exact letter count == len)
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

            // 3. Trailing valid syllable prefix ONLY at the end of input (`i + len == m`),
            //    emitting `pref.take(len)` so letter count is strictly equal to `len`!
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

            // 4. Single-digit 1-letter initial fallback (`len == 1`, strictly 1 letter for 1 key)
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

    private fun rankSyllableChars(syl: String, lex: LexiconData): List<Char> {
        val rawChars = lex.syllableChars[syl].orEmpty()
        if (rawChars.isEmpty()) return emptyList()
        if (userBoostMap.isEmpty()) return rawChars.toList()
        return rawChars.toList().sortedByDescending { ch -> userBoostMap[ch.toString()] ?: 0 }
    }

    private fun buildChineseCandidates(
        lex: LexiconData,
        rawLen: Int,
        physicalKeyCount: Int,
        rawClean: String,
        syllables: List<String>,
        rawPerSyllable: IntArray,
        allExactSyllables: Boolean,
        hasInvalidAscii: Boolean,
        hasManualApostrophe: Boolean = false,
        includeRawFallback: Boolean = true,
    ): List<ImeCandidate> {
        val result = ArrayList<ImeCandidate>(MAX_CANDIDATE_POOL)
        val seen = HashSet<String>(MAX_CANDIDATE_POOL * 2)

        fun addUnique(text: String, consumedLen: Int) {
            if (text.isNotEmpty() && seen.add(text) && result.size < MAX_CANDIDATE_POOL) {
                result.add(ImeCandidate(text, consumedLen.coerceIn(1, rawLen), consumedLen >= rawLen))
            }
        }

        val joinedExact = syllables.joinToString("'")
        val initials = syllables.mapNotNull { it.firstOrNull() }.joinToString("")
        val isSingleExactSyllable = !hasManualApostrophe &&
            syllables.size == 1 &&
            lex.syllableChars.containsKey(syllables[0])

        // Single-Syllable Integrity Path (e.g., 26-Key `da`, `xie`, `jie`, `tian`, `xian`, `bian`, `yue`, `guan`):
        // Top single characters ALWAYS lead #1, followed by high-frequency apostrophe-omitted 2-char words (`西安`, `提案`),
        // then remaining homophone characters!
        if (isSingleExactSyllable) {
            val singleSyl = syllables[0]
            val rankedChars = rankSyllableChars(singleSyl, lex)
            for (ch in rankedChars.take(4)) {
                addUnique(ch.toString(), rawLen)
            }
            if (rawClean.length >= 3) {
                val compactHits = ArrayList<Pair<Int, Int>>(8)
                lex.byCompact[rawClean]?.let { ids ->
                    for (id in ids) {
                        val w = lex.phraseWords[id]
                        val wt = lex.phraseWeights[id]
                        if (w.length >= 2 && passesKeyLengthGate(w, physicalKeyCount) && wt >= 1000) {
                            val boost = (userBoostMap[w] ?: 0) * 600
                            compactHits.add(id to (wt + boost))
                        }
                    }
                }
                compactHits.sortByDescending { it.second }
                for ((id, _) in compactHits.take(4)) {
                    addUnique(lex.phraseWords[id], rawLen)
                }
            }
            for (ch in rankedChars.drop(4)) {
                addUnique(ch.toString(), rawLen)
            }
            if (result.size < 48) {
                val matching = lex.syllableChars.keys
                    .filter { it.startsWith(singleSyl) && it != singleSyl }
                    .sortedByDescending { lex.syllableScores[it] ?: 0 }
                for (syl in matching) {
                    val chars = lex.syllableChars[syl].orEmpty()
                    for (i in 0 until minOf(4, chars.length)) {
                        addUnique(chars[i].toString(), rawLen)
                    }
                    if (result.size >= 64) break
                }
            }
            if (includeRawFallback) {
                addUnique(rawInput.toString(), rawLen)
            }
            return result
        }

        // 1. Indexed exact, Syl+Initial (`da'j` -> `大家`), Jianpin, and prefix phrase matches
        val phraseHits = ArrayList<Pair<Int, Int>>(48)
        fun collectIds(ids: IntArray?, bonus: Int) {
            if (ids == null) return
            for (id in ids) {
                val w = lex.phraseWords[id]
                if (!passesKeyLengthGate(w, physicalKeyCount)) continue
                val boost = (userBoostMap[w] ?: 0) * 600
                phraseHits.add(id to (lex.phraseWeights[id] + bonus + boost))
            }
        }

        val pureJianpin = rawClean.length in 2..6 &&
            physicalKeyCount <= 6 &&
            rawClean.all { lex.validPrefixes.contains(it.toString()) }

        if (!hasInvalidAscii) {
            collectIds(lex.byExactSpaced[joinedExact], bonus = 4000)
            if (joinedExact.replace("'", "") != rawClean) {
                collectIds(lex.byCompact[rawClean], bonus = 3800)
            }
            if (syllables.size == 2 && syllables[1].length == 1) {
                collectIds(lex.bySylPlusInitial["${syllables[0]}'${syllables[1]}"], bonus = 3200)
            }
            if (rawClean.length in 3..6) {
                collectIds(lex.byCompactPrefix[rawClean], bonus = 400)
            }
        }
        if (pureJianpin) {
            collectIds(lex.byInitials[rawClean], bonus = 1100)
        }
        if (!hasInvalidAscii && syllables.size in 2..6 && initials != rawClean && physicalKeyCount <= 6) {
            collectIds(lex.byInitials[initials], bonus = 1000)
        }

        phraseHits.sortByDescending { it.second }
        val hasExactDictionaryPhrase = !hasInvalidAscii &&
            (lex.byExactSpaced.containsKey(joinedExact) || lex.byCompact.containsKey(rawClean))

        for ((id, _) in phraseHits) {
            addUnique(lex.phraseWords[id], rawLen)
            if (result.size >= 18) break
        }

        // 2. Greedy multi-word sentence assembly ONLY when all syllables are valid Chinese pinyin tokens
        if (!hasInvalidAscii && allExactSyllables && syllables.size >= 2) {
            val assembled = assembleGreedySentence(syllables, lex)
            if (assembled.length >= 2 && assembled.all { isCjkChar(it) }) {
                if (!hasExactDictionaryPhrase) {
                    if (seen.add(assembled)) {
                        result.add(0, ImeCandidate(assembled, rawLen, true))
                    }
                } else {
                    addUnique(assembled, rawLen)
                }
            }
        }

        // 3. Partial prefix phrase matches (consuming valid leading syllables, leaving invalid suffix composing)
        if (syllables.size >= 2) {
            for (span in minOf(4, syllables.size - 1) downTo 2) {
                val subKey = syllables.subList(0, span).joinToString("'")
                val consumed = rawPerSyllable.getOrElse(span - 1) { rawLen }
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

        // 4. All single-character candidates for the 1st syllable (supports full 8,105 char browsing)
        val firstSyl = syllables.firstOrNull().orEmpty()
        val firstConsumed = rawPerSyllable.getOrElse(0) { rawLen }
        for (ch in rankSyllableChars(firstSyl, lex)) {
            addUnique(ch.toString(), firstConsumed)
        }

        if (syllables.size == 1 && firstSyl.isNotEmpty() && result.size < 48) {
            val matching = lex.syllableChars.keys
                .filter { it.startsWith(firstSyl) && it != firstSyl }
                .sortedByDescending { lex.syllableScores[it] ?: 0 }
            for (syl in matching) {
                val chars = lex.syllableChars[syl].orEmpty()
                for (i in 0 until minOf(4, chars.length)) {
                    addUnique(chars[i].toString(), rawLen)
                }
                if (result.size >= 64) break
            }
        }

        if (includeRawFallback) {
            addUnique(rawInput.toString(), rawLen)
        }
        return result
    }

    /**
     * Strict sentence assembly: refuses to stitch non-Chinese ASCII letters into Chinese output.
     */
    private fun assembleGreedySentence(syllables: List<String>, lex: LexiconData): String {
        val sb = StringBuilder()
        var i = 0
        while (i < syllables.size) {
            var matchedWord: String? = null
            var matchedSpan = 0
            for (span in minOf(4, syllables.size - i) downTo 2) {
                val key = syllables.subList(i, i + span).joinToString("'")
                val hitIds = lex.byExactSpaced[key]
                if (hitIds != null && hitIds.isNotEmpty()) {
                    matchedWord = lex.phraseWords[hitIds[0]]
                    matchedSpan = span
                    break
                }
            }
            if (matchedWord != null) {
                sb.append(matchedWord)
                i += matchedSpan
            } else {
                val syl = syllables[i]
                val topChar = lex.syllableChars[syl]?.firstOrNull() ?: return ""
                sb.append(topChar)
                i += 1
            }
        }
        return sb.toString()
    }

    /**
     * Global Dynamic Programming Syllable DAG segmentation for 26-Key Full Pinyin.
     * Preserves complete single syllables (`xie`, `jie`, `tian`, `xian`, `bian`, `yue`, `guan`)
     * when un-apostrophed, segments `dajia -> da'jia` ("大家") and `fangan -> fang'an` ("方案"),
     * and marks unsegmentable suffixes as `INVALID_ASCII`.
     */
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

        // Single-Syllable Integrity Rule: an un-apostrophed complete single Pinyin syllable
        // (e.g. "xie", "jie", "tian", "xian", "bian", "yue", "guan") always stays intact as 1 syllable.
        if (m <= 6 && lex.syllableChars.containsKey(chunk)) {
            return listOf(PinyinSegment(chunk, SegKind.EXACT_SYLLABLE, baseOffset + m))
        }

        val dp = IntArray(m + 1) { Int.MIN_VALUE / 4 }
        val backPos = IntArray(m + 1) { 0 }
        val backSegs = arrayOfNulls<List<PinyinSegment>>(m + 1)
        dp[0] = 0
        backSegs[0] = emptyList()

        for (i in 0 until m) {
            if (dp[i] <= Int.MIN_VALUE / 8) continue
            val prevTailSyl = if (i > 0) backSegs[i]?.lastOrNull()?.text else null

            // 1. Dictionary phrase transition across [i .. i+len) (up to 16 letters)
            val maxPhraseLen = minOf(16, m - i)
            for (len in 2..maxPhraseLen) {
                val sub = chunk.substring(i, i + len)
                val ids = lex.byCompact[sub]
                if (ids != null && ids.isNotEmpty()) {
                    val topId = ids[0]
                    val w = lex.phraseWords[topId]
                    if (!passesKeyLengthGate(w, len)) continue
                    val wt = lex.phraseWeights[topId]
                    // Prevent low-weight zero-initial splits ("喜恶" xi'e, "固安" gu'an) from hijacking single syllables inside sentences
                    if (len <= 5 && lex.syllableChars.containsKey(sub) && wt < 2500) continue
                    val syls = lex.phrasePinyins[topId].split("'")
                    val firstSyl = syls.firstOrNull().orEmpty()
                    val zeroInitMergePenalty = if (
                        prevTailSyl != null &&
                        firstSyl.isNotEmpty() &&
                        (firstSyl[0] == 'a' || firstSyl[0] == 'o' || firstSyl[0] == 'e') &&
                        lex.syllableChars.containsKey(prevTailSyl + firstSyl)
                    ) {
                        -8000
                    } else {
                        0
                    }
                    val score = dp[i] + 2600 + len * 400 + wt * 2 + zeroInitMergePenalty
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

            // 2. Single exact syllable transition (1..6 letters)
            val maxSylLen = minOf(6, m - i)
            for (len in maxSylLen downTo 1) {
                val sub = chunk.substring(i, i + len)
                // Rare 1-letter colloquial nasal interjections ("m"="呒", "n"="嗯") never stand alone inside un-apostrophed multi-letter chunks
                if (len == 1 && m > 1 && (sub == "m" || sub == "n")) continue
                if (lex.syllableChars.containsKey(sub)) {
                    val freqBonus = ((lex.syllableScores[sub] ?: 100) / 4000).coerceIn(1, 140)
                    val zeroInitMergePenalty = if (
                        prevTailSyl != null &&
                        (sub[0] == 'a' || sub[0] == 'o' || sub[0] == 'e') &&
                        lex.syllableChars.containsKey(prevTailSyl + sub)
                    ) {
                        -8000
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

            // 3. Trailing valid prefix (only at end of chunk or before apostrophe, e.g. `daj` -> `da'j`)
            if (i + 1 <= m) {
                for (len in minOf(5, m - i) downTo 1) {
                    if (i + len == m) {
                        val sub = chunk.substring(i, i + len)
                        if (lex.validPrefixes.contains(sub)) {
                            val zeroInitMergePenalty = if (
                                prevTailSyl != null &&
                                (sub[0] == 'a' || sub[0] == 'o' || sub[0] == 'e') &&
                                lex.validPrefixes.contains(prevTailSyl + sub)
                            ) {
                                -8000
                            } else {
                                0
                            }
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

                // 4. Fallback single unsegmentable character (heavily penalized -> INVALID_ASCII)
                val single = chunk.substring(i, i + 1)
                val mergesIntoPrev = prevTailSyl != null &&
                    (single[0] == 'a' || single[0] == 'o' || single[0] == 'e') &&
                    lex.validPrefixes.contains(prevTailSyl + single)
                val kind = if (!mergesIntoPrev && i + 1 == m && lex.validPrefixes.contains(single)) {
                    SegKind.VALID_PREFIX
                } else {
                    SegKind.INVALID_ASCII
                }
                val penalty = when {
                    mergesIntoPrev -> -8000
                    kind == SegKind.VALID_PREFIX -> 100
                    else -> -1400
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

    companion object {
        private val ASSET_LEXICON_CANDIDATES = listOf(
            "ime_dict/zh_lexicon.tsv.gz",
            "ime_dict/zh_lexicon.tsv",
        )
        private const val MAX_CANDIDATE_POOL = 160
        private const val MAX_COMPOSING_LEN = 32
        private const val BUCKET_CAP = 24
        private const val T9_SINGLE_SYLLABLE_OVERRIDE_WEIGHT = 2200

        private class LexiconData(
            val syllableChars: Map<String, String>,
            val syllableScores: Map<String, Int>,
            val validPrefixes: Set<String>,
            val phraseWords: Array<String>,
            val phrasePinyins: Array<String>,
            val phraseWeights: IntArray,
            val byExactSpaced: Map<String, IntArray>,
            val byCompact: Map<String, IntArray>,
            val bySylPlusInitial: Map<String, IntArray>,
            val byInitials: Map<String, IntArray>,
            val byCompactPrefix: Map<String, IntArray>,
            val byT9Digits: Map<String, IntArray>,
            val byT9Initials: Map<String, IntArray>,
            val byT9Prefix: Map<String, IntArray>,
            val t9ExactSyllables: Map<String, List<String>>,
            val t9ExactLetterPrefixes: Map<String, String>,
            val bigramNext: Map<String, Array<String>>,
        )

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

        /**
         * Opens lexicon stream across both Android `AssetManager` (supporting BOTH `.tsv.gz` AND
         * AAPT2-decompressed `.tsv`) and JVM unit-test relative asset paths.
         */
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

        /**
         * Auto-detects GZIP magic header (`0x1F 0x8B`) vs plain UTF-8 TSV stream so AAPT2 asset
         * decompression/renaming on real Android devices never fails or falls back to emergency seed.
         */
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
                            val chars = line.substring(t1 + 1)
                            if (syl.isNotEmpty() && chars.isNotEmpty()) {
                                sylMap[syl] = reorderCuratedSyllableChars(syl, chars)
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
            return indexLexicon(sylMap, wordsList, pyList, wtList)
        }

        private fun reorderCuratedSyllableChars(syl: String, rawChars: String): String {
            val head = CURATED_SYLLABLE_HEAD[syl] ?: return rawChars
            val sb = StringBuilder(rawChars.length + head.length)
            for (c in head) {
                if (rawChars.indexOf(c) >= 0 && sb.indexOf(c.toString()) < 0) {
                    sb.append(c)
                }
            }
            for (c in rawChars) {
                if (sb.indexOf(c.toString()) < 0) {
                    sb.append(c)
                }
            }
            return sb.toString()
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
            val prefBuf = HashMap<String, ArrayList<Int>>(32_768)
            val t9Buf = HashMap<String, ArrayList<Int>>(count)
            val t9InitBuf = HashMap<String, ArrayList<Int>>(8_192)
            val t9PrefBuf = HashMap<String, ArrayList<Int>>(16_384)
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
                if (compact.length >= 4 && wt >= 220) {
                    for (plen in 3..minOf(5, compact.length - 1)) {
                        appendCapped(prefBuf, compact.substring(0, plen), id, 12)
                    }
                }

                val t9 = pinyinToT9Digits(compact)
                if (t9.isNotEmpty()) {
                    appendCapped(t9Buf, t9, id, 28)
                    if (t9.length >= 4 && wt >= 220) {
                        for (plen in 3..minOf(5, t9.length - 1)) {
                            appendCapped(t9PrefBuf, t9.substring(0, plen), id, 12)
                        }
                    }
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
                    out[k] = v.toIntArray()
                }
                return out
            }

            val bigramOut = HashMap<String, Array<String>>(bigramBuf.size)
            for ((k, v) in bigramBuf) {
                bigramOut[k] = v.toTypedArray()
            }

            // Rank colliding T9 syllables by real corpus syllable usage score (e.g. `42 -> ["ha", "ga"]`)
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
                syllableScores = sylScores,
                validPrefixes = prefixes,
                phraseWords = words,
                phrasePinyins = pinyins,
                phraseWeights = weights,
                byExactSpaced = freezeIntMap(exactBuf),
                byCompact = freezeIntMap(compactBuf),
                bySylPlusInitial = freezeIntMap(sylPlusInitBuf),
                byInitials = freezeIntMap(initBuf),
                byCompactPrefix = freezeIntMap(prefBuf),
                byT9Digits = freezeIntMap(t9Buf),
                byT9Initials = freezeIntMap(t9InitBuf),
                byT9Prefix = freezeIntMap(t9PrefBuf),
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
            "ruan" to "软阮朊", "rui" to "瑞锐蕊睿蚋", "run" to "润闰", "ruo" to "若弱偌箬",
            "sa" to "撒萨飒洒卅", "sai" to "赛塞腮鳃噻", "san" to "三散伞叁", "sang" to "桑丧嗓搡", "sao" to "扫嫂骚搔臊",
            "se" to "色瑟涩塞啬", "sen" to "森", "seng" to "僧", "sha" to "杀沙啥傻纱刹厦鲨", "shai" to "晒筛色骰",
            "shan" to "山闪善扇衫删擅珊", "shang" to "上商伤尚赏裳晌", "shao" to "少烧稍绍哨勺梢", "she" to "设社射舍涉蛇舌摄",
            "shei" to "谁", "shen" to "什身深神审甚参伸慎", "sheng" to "生省声升胜盛剩绳圣", "shi" to "是时事十使世式识示实石师试市室",
            "shou" to "手受收首守售授瘦兽", "shu" to "书数属树输术熟束舒鼠", "shua" to "刷耍唰", "shuai" to "帅摔甩衰率",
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
            for (ch in pinyin.lowercase()) {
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
                    "ah" to "ang", "eh" to "eng", "an" to "an", "en" to "en",
                    "ai" to "ai", "ei" to "ei", "ao" to "ao", "ou" to "ou", "er" to "er",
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
            "frontend", "function", "gateway", "GitHub", "Golang", "implementation", "interface",
            "JSON", "JWT", "keyboard", "Kotlin", "Kubernetes", "latency", "Markdown", "memory",
            "microservice", "Midjourney", "mobile", "model", "module", "optimization", "parameter",
            "performance", "pipeline", "PostgreSQL", "production", "prompt", "Python", "React",
            "Redis", "refactor", "repository", "request", "response", "Rust", "schema", "security",
            "service", "Sora", "SQL", "streaming", "Swift", "SwiftUI", "system", "template",
            "testing", "thread", "timeout", "token", "TypeScript", "validation", "video", "workflow",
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
