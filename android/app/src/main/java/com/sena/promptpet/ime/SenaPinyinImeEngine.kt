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
 * Offline Chinese & English IME Decoder (`SenaPinyinImeEngine` v3).
 *
 * Key architecture guarantees across 9-Key T9, 26-Key Full Pinyin, Shuangpin, and English:
 * - Upgradeable singleton lexicon lifecycle (`UNLOADED -> EMERGENCY_SEED -> FULL_ASSET_GZ`):
 *   an early null-Context seed load can NEVER poison or block subsequent full `zh_lexicon.tsv.gz` loading.
 * - Universal physical key-count gate (`word.length <= physicalKeyCount`) + dedicated single-key
 *   curated single-character channel across BOTH 9-Key T9 and 26-Key Full Pinyin.
 * - Global Dynamic Programming Syllable DAG segmentation (`segmentFullPinyinDag`) with dictionary
 *   phrase scoring, `bySylPlusInitial` predictive lookup (`daj` -> `大家`), and strict ASCII
 *   circuit breaker (never concatenates unresolved letters into Chinese candidates like `等ajia`).
 * - Pure-CJK Frecency self-learning with 2.5s immediate-backspace rollback and 32-char buffer bound.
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

        val segments = segmentFullPinyinDag(cleanLower, lex)
        val display = segments.joinToString("'") { it.text }
        val allExact = segments.isNotEmpty() && segments.all { it.kind == SegKind.EXACT_SYLLABLE }
        val hasInvalidAscii = segments.any { it.kind == SegKind.INVALID_ASCII }
        val syllables = segments.map { it.text }
        val accLengths = IntArray(segments.size) { i -> segments[i].consumedLen }

        val candidates = buildChineseCandidates(
            lex = lex,
            rawLen = raw.length,
            physicalKeyCount = physicalKeyCount,
            rawClean = cleanLower.replace("'", ""),
            syllables = syllables,
            rawPerSyllable = accLengths,
            allExactSyllables = allExact,
            hasInvalidAscii = hasInvalidAscii,
        )
        return DecodeSnapshot(raw, display, candidates)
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
            .sortedByDescending { lex.syllableChars[it]?.length ?: 0 }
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

        // Dedicated single-key T9 channel: strictly single-char candidates + key letters (0% multi-char phrases!)
        if (physicalKeyCount == 1) {
            return buildSingleKeyT9Snapshot(rawDigits, cleanDigits[0], lex)
        }

        // 1. Viterbi Dynamic Programming multi-path segmentation across the T9 lattice
        val locked = lockedT9Syllable
        val (bestSyllables, accLengths, lockedSecondPos) = segmentT9DigitsViterbi(cleanDigits, locked, lex)

        // 2. Build multi-step left sidebar syllables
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
            val prefHits = lex.t9PrefixSyllables[cleanDigits.take(minOf(4, cleanDigits.length))]
            if (prefHits != null) sidebar.addAll(prefHits.take(6))
        }

        // 3. Direct T9 whole-word & T9 Jianpin lookup across all 146k phrases with physicalKeyCount gate
        val scoredIds = ArrayList<Pair<Int, Int>>(32)
        fun collectT9Ids(ids: IntArray?, bonus: Int) {
            if (ids == null) return
            for (id in ids) {
                val word = lex.phraseWords[id]
                if (!passesKeyLengthGate(word, physicalKeyCount)) continue
                val sp = lex.phrasePinyins[id]
                if (locked != null) {
                    val matchesFirst = sp == locked || sp.startsWith("$locked'")
                    val matchesSecond = lockedSecondPos && sp.split("'").getOrNull(1) == locked
                    if (!matchesFirst && !matchesSecond) continue
                }
                val boost = (userBoostMap[word] ?: 0) * 600
                scoredIds.add(id to (lex.phraseWeights[id] + bonus + boost))
            }
        }

        collectT9Ids(lex.byT9Digits[cleanDigits], bonus = 4000)
        if (cleanDigits.length in 2..5) {
            collectT9Ids(lex.byT9Initials[cleanDigits], bonus = 1100)
        }
        if (cleanDigits.length in 3..6) {
            collectT9Ids(lex.byT9Prefix[cleanDigits], bonus = 450)
        }
        scoredIds.sortByDescending { it.second }

        val topExactId = scoredIds.firstOrNull { (id, _) ->
            lex.byT9Digits[cleanDigits]?.contains(id) == true
        }?.first
        val effectiveComposing = if (topExactId != null) {
            lex.phrasePinyins[topExactId]
        } else {
            bestSyllables.joinToString("'")
        }

        val candidates = ArrayList<ImeCandidate>(96)
        val seen = HashSet<String>(128)
        for ((id, _) in scoredIds) {
            val w = lex.phraseWords[id]
            if (seen.add(w)) {
                candidates.add(ImeCandidate(w, rawDigits.length, true))
                if (candidates.size >= 20) break
            }
        }

        val allExact = bestSyllables.isNotEmpty() && bestSyllables.all { lex.syllableChars.containsKey(it) }
        for (c in buildChineseCandidates(
            lex = lex,
            rawLen = rawDigits.length,
            physicalKeyCount = physicalKeyCount,
            rawClean = bestSyllables.joinToString(""),
            syllables = bestSyllables,
            rawPerSyllable = accLengths,
            allExactSyllables = allExact,
            hasInvalidAscii = false,
        )) {
            if (seen.add(c.text)) {
                candidates.add(c)
            }
        }

        // Surface single-character candidates from alternative 1st-syllable T9 readings
        if (locked == null && cleanDigits.length <= 6) {
            for (altSyl in firstOpts.take(6)) {
                val altLen = pinyinToT9Digits(altSyl).length.coerceAtMost(rawDigits.length)
                val chars = lex.syllableChars[altSyl].orEmpty()
                for (i in 0 until minOf(12, chars.length)) {
                    val s = chars[i].toString()
                    if (seen.add(s)) {
                        candidates.add(ImeCandidate(s, altLen, altLen == rawDigits.length))
                    }
                }
            }
        }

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
        lex: LexiconData,
    ): DecodeSnapshot {
        val candidates = ArrayList<ImeCandidate>(32)
        val seen = HashSet<String>(40)

        fun addToken(tok: String) {
            if (tok.isNotEmpty() && seen.add(tok)) {
                candidates.add(ImeCandidate(tok, rawDigits.length, true))
            }
        }

        val curated = T9_DIGIT_TOP_CHARS[digit].orEmpty()
        for (c in curated) {
            addToken(c.toString())
        }

        val exactSyls = lex.t9ExactSyllables[digit.toString()].orEmpty()
        for (syl in exactSyls) {
            val chars = lex.syllableChars[syl].orEmpty()
            for (i in 0 until minOf(8, chars.length)) {
                addToken(chars[i].toString())
            }
        }

        val prefSyls = lex.t9PrefixSyllables[digit.toString()].orEmpty()
        for (syl in prefSyls) {
            val chars = lex.syllableChars[syl].orEmpty()
            for (i in 0 until minOf(3, chars.length)) {
                addToken(chars[i].toString())
            }
        }

        val letters = T9_DIGIT_LETTERS[digit].orEmpty()
        for (l in letters) {
            addToken(l.toString())
        }
        addToken(digit.toString())

        val sidebar = ArrayList<String>(10)
        for (s in exactSyls) {
            if (!sidebar.contains(s)) sidebar.add(s)
        }
        for (s in prefSyls) {
            if (!sidebar.contains(s) && sidebar.size < 8) sidebar.add(s)
        }
        val display = exactSyls.firstOrNull()
            ?: letters.firstOrNull()?.toString()
            ?: digit.toString()

        return DecodeSnapshot(
            rawBuffer = rawDigits,
            displayComposing = display,
            candidates = candidates.take(MAX_CANDIDATE_POOL),
            t9SidebarSyllables = sidebar.take(8),
        )
    }

    /**
     * Viterbi DP segmentation over T9 digit lattice: scores dictionary multi-syllable phrases
     * above disconnected single syllables so `8448` decodes to `ti'hu` ("鹈鹕") rather than `ti'gu`.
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
            if (lockDigits.isNotEmpty() && cleanDigits.startsWith(lockDigits)) {
                prefixSyllables.add(locked)
                prefixAcc.add(lockDigits.length)
                startPos = lockDigits.length
            } else {
                for (len1 in minOf(6, n) downTo 1) {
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
                    if (!passesKeyLengthGate(lex.phraseWords[topId], len)) continue
                    val phraseScore = dp[i] + 5000 + lex.phraseWeights[topId] * 2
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
                    val sylBonus = (lex.syllableChars[bestSyl]?.length ?: 1).coerceAtMost(80)
                    val score = dp[i] + 650 + len * 90 + sylBonus
                    if (score > dp[i + len]) {
                        dp[i + len] = score
                        backPos[i + len] = i
                        backSyls[i + len] = listOf(bestSyl)
                    }
                }
            }

            if (i + 1 <= m) {
                for (len in minOf(4, m - i) downTo 1) {
                    val sub = rem.substring(i, i + len)
                    val pref = lex.t9PrefixSyllables[sub]?.firstOrNull()
                    if (pref != null) {
                        val score = dp[i] + 220 + len * 30
                        if (score > dp[i + len]) {
                            dp[i + len] = score
                            backPos[i + len] = i
                            backSyls[i + len] = listOf(pref)
                        }
                    }
                }
                val fallbackLetter = T9_DIGIT_LETTERS[rem[i]]?.firstOrNull()?.toString() ?: rem[i].toString()
                val fbScore = dp[i] + 50
                if (fbScore > dp[i + 1]) {
                    dp[i + 1] = fbScore
                    backPos[i + 1] = i
                    backSyls[i + 1] = listOf(fallbackLetter)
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

    private fun buildChineseCandidates(
        lex: LexiconData,
        rawLen: Int,
        physicalKeyCount: Int,
        rawClean: String,
        syllables: List<String>,
        rawPerSyllable: IntArray,
        allExactSyllables: Boolean,
        hasInvalidAscii: Boolean,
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

        val isSingleExactSyllable = syllables.size == 1 && lex.syllableChars.containsKey(syllables[0])
        val pureJianpin = !isSingleExactSyllable &&
            rawClean.length in 2..6 &&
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

        // 4. All single-character candidates for the 1st syllable (supports full 8,105 char browsing!)
        val firstSyl = syllables.firstOrNull().orEmpty()
        val firstConsumed = rawPerSyllable.getOrElse(0) { rawLen }
        val exactChars = lex.syllableChars[firstSyl].orEmpty()
        if (exactChars.isNotEmpty()) {
            if (userBoostMap.isNotEmpty()) {
                val boosted = exactChars.toList().sortedByDescending { ch ->
                    userBoostMap[ch.toString()] ?: 0
                }
                for (ch in boosted) {
                    addUnique(ch.toString(), firstConsumed)
                }
            } else {
                for (i in exactChars.indices) {
                    addUnique(exactChars[i].toString(), firstConsumed)
                }
            }
        }

        if (syllables.size == 1 && firstSyl.isNotEmpty() && result.size < 48) {
            val matching = lex.syllableChars.keys
                .filter { it.startsWith(firstSyl) && it != firstSyl }
                .sortedByDescending { lex.syllableChars[it]?.length ?: 0 }
            for (syl in matching) {
                val chars = lex.syllableChars[syl].orEmpty()
                for (i in 0 until minOf(4, chars.length)) {
                    addUnique(chars[i].toString(), rawLen)
                }
                if (result.size >= 64) break
            }
        }

        addUnique(rawInput.toString(), rawLen)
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
     * Ensures `dajia` -> `da'jia` ("大家") and `fangan` -> `fang'an` ("方案"), while marking
     * unsegmentable suffixes as `INVALID_ASCII` so they never corrupt Chinese sentence assembly.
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

        val dp = IntArray(m + 1) { Int.MIN_VALUE / 4 }
        val backPos = IntArray(m + 1) { 0 }
        val backSegs = arrayOfNulls<List<PinyinSegment>>(m + 1)
        dp[0] = 0
        backSegs[0] = emptyList()

        for (i in 0 until m) {
            if (dp[i] <= Int.MIN_VALUE / 8) continue

            // 1. Dictionary phrase transition across [i .. i+len) (up to 16 letters)
            val maxPhraseLen = minOf(16, m - i)
            for (len in 2..maxPhraseLen) {
                val sub = chunk.substring(i, i + len)
                val ids = lex.byCompact[sub]
                if (ids != null && ids.isNotEmpty()) {
                    val topId = ids[0]
                    val w = lex.phraseWords[topId]
                    if (!passesKeyLengthGate(w, len)) continue
                    val syls = lex.phrasePinyins[topId].split("'")
                    val score = dp[i] + 5000 + lex.phraseWeights[topId] * 2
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
                val chars = lex.syllableChars[sub]
                if (chars != null) {
                    val charBonus = chars.length.coerceAtMost(80)
                    val score = dp[i] + 650 + len * 90 + charBonus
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
                            val score = dp[i] + 220 + len * 30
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
                val kind = if (i + 1 == m && lex.validPrefixes.contains(single)) {
                    SegKind.VALID_PREFIX
                } else {
                    SegKind.INVALID_ASCII
                }
                val penalty = if (kind == SegKind.VALID_PREFIX) 120 else -1200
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
        private const val ASSET_LEXICON_PATH = "ime_dict/zh_lexicon.tsv.gz"
        private const val MAX_CANDIDATE_POOL = 160
        private const val MAX_COMPOSING_LEN = 32
        private const val BUCKET_CAP = 24

        private class LexiconData(
            val syllableChars: Map<String, String>,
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
            val t9PrefixSyllables: Map<String, List<String>>,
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
                        val parsed = stream.use { parseGzLexiconStream(it) }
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

        private fun isCjkChar(c: Char): Boolean = c in '\u4E00'..'\u9FFF'

        private fun passesKeyLengthGate(word: String, physicalKeyCount: Int): Boolean {
            if (physicalKeyCount <= 0) return true
            return word.length <= physicalKeyCount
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
                runCatching {
                    return context.assets.open(ASSET_LEXICON_PATH)
                }
            }
            val candidates = listOf(
                "src/main/assets/$ASSET_LEXICON_PATH",
                "app/src/main/assets/$ASSET_LEXICON_PATH",
                "android/app/src/main/assets/$ASSET_LEXICON_PATH",
                "../app/src/main/assets/$ASSET_LEXICON_PATH",
            )
            for (rel in candidates) {
                val f = File(rel)
                if (f.isFile && f.length() > 1024L) {
                    return runCatching { FileInputStream(f) }.getOrNull()
                }
            }
            return null
        }

        private fun parseGzLexiconStream(rawStream: InputStream): LexiconData? {
            val sylMap = HashMap<String, String>(512)
            val wordsList = ArrayList<String>(150_000)
            val pyList = ArrayList<String>(150_000)
            val wtList = ArrayList<Int>(150_000)

            GZIPInputStream(BufferedInputStream(rawStream, 32 * 1024)).use { gz ->
                BufferedReader(InputStreamReader(gz, StandardCharsets.UTF_8), 32 * 1024).use { reader ->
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
            }

            if (sylMap.isEmpty()) return null
            return indexLexicon(sylMap, wordsList, pyList, wtList)
        }

        private fun reorderCuratedSyllableChars(syl: String, rawChars: String): String {
            val head = CURATED_SYLLABLE_HEAD[syl] ?: return rawChars
            val sb = StringBuilder(rawChars.length)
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
            val sylMap = mapOf(
                "a" to "啊阿呵腌",
                "ai" to "爱艾矮挨碍癌",
                "an" to "安按案暗岸",
                "ba" to "把吧八巴爸罢拔",
                "bang" to "帮绑棒膀傍榜邦磅",
                "bu" to "不步部布补捕",
                "cai" to "才采彩菜财猜",
                "da" to "大打达答搭",
                "dao" to "到道倒岛导刀",
                "de" to "的得地德",
                "deng" to "等登灯瞪凳",
                "di" to "的地第低底帝",
                "fa" to "发法罚乏伐",
                "fang" to "方放防房访仿",
                "ge" to "个各格歌哥割",
                "gong" to "工公功共供攻",
                "gu" to "古故固股骨谷姑鼓孤估雇辜菇",
                "hao" to "好号豪毫耗浩",
                "he" to "和合河何核喝",
                "hu" to "户护互呼忽湖糊狐壶虎胡核弧鹕醐",
                "jia" to "家加假价架甲佳",
                "jiu" to "就九久旧酒救究",
                "ke" to "可科客克课刻",
                "la" to "啦拉辣蜡落",
                "le" to "了乐勒",
                "ma" to "吗妈马码骂麻",
                "me" to "么",
                "men" to "们门闷",
                "nai" to "乃奶耐奈",
                "neng" to "能",
                "ni" to "你拟尼泥逆",
                "shi" to "是时实事十使世式识示",
                "shuang" to "双爽霜",
                "ta" to "他她它踏塔",
                "ti" to "提题体替踢梯惕剔啼屉剃涕鹈醍",
                "wo" to "我握窝卧沃涡",
                "xie" to "写些解谢协鞋",
                "xing" to "行性形星兴醒型",
                "you" to "有又由游右友油",
                "zai" to "在再载栽灾",
                "zhe" to "这着者浙",
                "zhong" to "中重种众终钟",
            )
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
            for (syl in sylMap.keys) {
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

            for (id in 0 until count) {
                val sp = pinyins[id]
                val w = words[id]
                appendCapped(exactBuf, sp, id, BUCKET_CAP)

                compactBuilder.setLength(0)
                initBuilder.setLength(0)
                var segStart = true
                var firstQuote = -1
                var secondQuote = -1
                for (k in sp.indices) {
                    val c = sp[k]
                    if (c == '\'') {
                        if (firstQuote < 0) firstQuote = k else if (secondQuote < 0) secondQuote = k
                        segStart = true
                    } else {
                        compactBuilder.append(c)
                        if (segStart) {
                            initBuilder.append(c)
                            segStart = false
                        }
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
                if (compact.length >= 4 && weights[id] >= 220) {
                    for (plen in 3..minOf(5, compact.length - 1)) {
                        appendCapped(prefBuf, compact.substring(0, plen), id, 12)
                    }
                }

                val t9 = pinyinToT9Digits(compact)
                if (t9.isNotEmpty()) {
                    appendCapped(t9Buf, t9, id, 28)
                    if (t9.length >= 4 && weights[id] >= 220) {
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

            val t9ExactSyl = HashMap<String, MutableList<String>>(512)
            for (syl in sylMap.keys) {
                val d = pinyinToT9Digits(syl)
                if (d.isNotEmpty()) {
                    t9ExactSyl.getOrPut(d) { ArrayList(4) }.add(syl)
                }
            }
            for (list in t9ExactSyl.values) {
                list.sortByDescending { sylMap[it]?.length ?: 0 }
            }

            val t9PrefSyl = HashMap<String, MutableList<String>>(1024)
            for (syl in sylMap.keys) {
                val d = pinyinToT9Digits(syl)
                for (len in 1..minOf(4, d.length)) {
                    val p = d.substring(0, len)
                    val list = t9PrefSyl.getOrPut(p) { ArrayList(6) }
                    if (list.size < 10 && !list.contains(syl)) list.add(syl)
                }
            }

            return LexiconData(
                syllableChars = sylMap,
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
                t9PrefixSyllables = t9PrefSyl,
                bigramNext = bigramOut,
            )
        }

        private val CURATED_SYLLABLE_HEAD: Map<String, String> = mapOf(
            "a" to "啊阿呵",
            "da" to "大打达答搭",
            "de" to "的得地德",
            "di" to "的地第低底",
            "bu" to "不步部布补",
            "shi" to "是时事十使",
            "wo" to "我握窝卧",
            "ni" to "你拟尼泥",
            "ta" to "他她它踏",
            "zai" to "在再载栽",
            "zhe" to "这着者",
            "you" to "有又由右友",
            "he" to "和合河何",
            "le" to "了乐",
            "ma" to "吗妈马码",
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
            '3' to "的到地大对得多得但当等点",
            '4' to "个和好会过工高很还行国给",
            '5' to "了来就进将家见经里老理力",
            '6' to "没们吗么那年能内面明民南",
            '7' to "是上人去起其时说生如日事",
            '8' to "他她它天同体通头太特",
            '9' to "一我在有以也这中为无主之",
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
    }
}
