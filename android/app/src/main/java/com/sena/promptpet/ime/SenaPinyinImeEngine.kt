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

/**
 * Offline Chinese & English IME Decoder (`SenaPinyinImeEngine` v2).
 *
 * Upgrades:
 * - Full 8,105 《通用规范汉字表》 character coverage + 146k+ modern simplified Chinese phrase lexicon
 *   loaded from compact `assets/ime_dict/zh_lexicon.tsv.gz` (Apache-2.0 AOSP/rime-pinyin-simp + MIT
 *   mozillazg pinyin-data/phrase-pinyin-data) into flat O(1) primitive array indexes (~4 MB heap).
 * - Multi-path Viterbi Dynamic Programming T9 lattice segmentation: resolves multi-syllable digit
 *   ambiguities (such as `8448` -> `ti'hu` "鹈鹕" instead of greedy `ti'gu` "提古").
 * - Multi-step T9 left syllable sidebar filter (exposes 2nd-syllable alternatives like `hu`/`gu`
 *   when the 1st syllable `ti` is unambiguous) + Bigram next-word association (`"鹈"` -> `"鹕"`).
 */
class SenaPinyinImeEngine(
    context: Context? = null,
) {

    private val rawInput = StringBuilder()
    private var lockedT9Syllable: String? = null
    private val userBoostMap = HashMap<String, Int>()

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
        rawInput.append(ch)
        lockedT9Syllable = null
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
        lockedT9Syllable = syllable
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

    fun recordUserSelection(word: String) {
        if (word.isNotBlank() && word.length <= 16) {
            userBoostMap[word] = (userBoostMap[word] ?: 0) + 1
        }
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
        val segments = segmentPinyinTokens(cleanLower, lex)
        val display = segments.joinToString("'")
        val candidates = buildChineseCandidates(
            lex = lex,
            rawLen = raw.length,
            rawClean = cleanLower.replace("'", ""),
            syllables = segments,
            rawPerSyllable = computeConsumedLengths(cleanLower, segments),
        )
        return DecodeSnapshot(raw, display, candidates)
    }

    private fun decodeShuangpin(raw: String, isXiaohe: Boolean): DecodeSnapshot {
        val lex = activeLexicon()
        val clean = raw.lowercase().replace("'", "")
        val syllables = ArrayList<String>()
        val rawLengths = ArrayList<Int>()
        var idx = 0
        while (idx < clean.length) {
            if (idx + 1 < clean.length) {
                val pair = clean.substring(idx, idx + 2)
                val expanded = expandShuangpinPair(pair[0], pair[1], isXiaohe, lex)
                syllables.add(expanded)
                rawLengths.add(2)
                idx += 2
            } else {
                val single = expandShuangpinInitial(clean[idx])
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
            rawClean = syllables.joinToString(""),
            syllables = syllables,
            rawPerSyllable = accLengths,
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

        // 1. Viterbi Dynamic Programming multi-path segmentation across the T9 lattice
        val locked = lockedT9Syllable
        val (bestSyllables, accLengths, lockedSecondPos) = segmentT9DigitsViterbi(cleanDigits, locked, lex)

        // 2. Build multi-step left sidebar syllables:
        //    First-syllable options + (if 1st syllable is unique or locked and digits remain) 2nd-syllable options!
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

        // 3. Direct T9 whole-word & T9 Jianpin lookup across all 146k phrases
        val scoredIds = ArrayList<Pair<Int, Int>>(32)
        fun collectT9Ids(ids: IntArray?, bonus: Int) {
            if (ids == null) return
            for (id in ids) {
                val sp = lex.phrasePinyins[id]
                if (locked != null) {
                    val matchesFirst = sp == locked || sp.startsWith("$locked'")
                    val matchesSecond = lockedSecondPos && sp.split("'").getOrNull(1) == locked
                    if (!matchesFirst && !matchesSecond) continue
                }
                val word = lex.phraseWords[id]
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

        for (c in buildChineseCandidates(
            lex = lex,
            rawLen = rawDigits.length,
            rawClean = bestSyllables.joinToString(""),
            syllables = bestSyllables,
            rawPerSyllable = accLengths,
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
                // Check if `locked` is a 2nd-syllable filter right after an unambiguous 1st syllable!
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

            // 1. Multi-syllable phrase transition (up to 16 T9 digits)
            val maxPhraseSpan = minOf(16, m - i)
            for (len in 2..maxPhraseSpan) {
                val sub = rem.substring(i, i + len)
                val phraseIds = lex.byT9Digits[sub]
                if (phraseIds != null && phraseIds.isNotEmpty()) {
                    val topId = phraseIds[0]
                    val phraseScore = dp[i] + 5000 + lex.phraseWeights[topId] * 2
                    if (phraseScore > dp[i + len]) {
                        dp[i + len] = phraseScore
                        backPos[i + len] = i
                        backSyls[i + len] = lex.phrasePinyins[topId].split("'")
                    }
                }
            }

            // 2. Single-syllable transition (1..6 digits)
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

            // 3. Unfinished trailing prefix or single fallback digit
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
        rawClean: String,
        syllables: List<String>,
        rawPerSyllable: IntArray,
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

        // 1. Indexed exact & Jianpin & prefix phrase matches
        val phraseHits = ArrayList<Pair<Int, Int>>(40)
        fun collectIds(ids: IntArray?, bonus: Int) {
            if (ids == null) return
            for (id in ids) {
                val w = lex.phraseWords[id]
                val boost = (userBoostMap[w] ?: 0) * 600
                phraseHits.add(id to (lex.phraseWeights[id] + bonus + boost))
            }
        }
        collectIds(lex.byExactSpaced[joinedExact], bonus = 4000)
        if (joinedExact.replace("'", "") != rawClean) {
            collectIds(lex.byCompact[rawClean], bonus = 3800)
        }
        if (rawClean.length in 2..6) {
            collectIds(lex.byInitials[rawClean], bonus = 1100)
        }
        if (syllables.size in 2..6 && initials != rawClean) {
            collectIds(lex.byInitials[initials], bonus = 1000)
        }
        if (rawClean.length in 3..6) {
            collectIds(lex.byCompactPrefix[rawClean], bonus = 400)
        }

        phraseHits.sortByDescending { it.second }
        val hasExactDictionaryPhrase = lex.byExactSpaced.containsKey(joinedExact) || lex.byCompact.containsKey(rawClean)

        for ((id, _) in phraseHits) {
            addUnique(lex.phraseWords[id], rawLen)
            if (result.size >= 18) break
        }

        // 2. Greedy multi-word sentence assembly across all syllables (e.g. "bang'wo'xie'ge'deng'lu'gong'neng")
        if (syllables.size >= 2) {
            val assembled = assembleGreedySentence(syllables, lex)
            if (assembled.length >= 2) {
                if (!hasExactDictionaryPhrase) {
                    if (seen.add(assembled)) {
                        result.add(0, ImeCandidate(assembled, rawLen, true))
                    }
                } else {
                    addUnique(assembled, rawLen)
                }
            }
        }

        // 3. Partial prefix phrase matches (consuming first K syllables, leaving remainder composing)
        if (syllables.size >= 2) {
            for (span in minOf(4, syllables.size - 1) downTo 2) {
                val subKey = syllables.subList(0, span).joinToString("'")
                val consumed = rawPerSyllable.getOrElse(span - 1) { rawLen }
                val subIds = lex.byExactSpaced[subKey]
                if (subIds != null) {
                    for (i in 0 until minOf(4, subIds.size)) {
                        addUnique(lex.phraseWords[subIds[i]], consumed)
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
            for ((syl, chars) in lex.syllableChars) {
                if (syl.startsWith(firstSyl) && syl != firstSyl) {
                    for (i in 0 until minOf(4, chars.length)) {
                        addUnique(chars[i].toString(), rawLen)
                    }
                    if (result.size >= 64) break
                }
            }
        }

        addUnique(rawInput.toString(), rawLen)
        return result
    }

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
                val topChar = exactOrPrefixTopChar(syl, lex)
                if (topChar != null) sb.append(topChar) else sb.append(syl)
                i += 1
            }
        }
        return sb.toString()
    }

    private fun exactOrPrefixTopChar(syl: String, lex: LexiconData): Char? {
        lex.syllableChars[syl]?.firstOrNull()?.let { return it }
        for ((k, v) in lex.syllableChars) {
            if (k.startsWith(syl) && v.isNotEmpty()) return v[0]
        }
        return null
    }

    private fun segmentPinyinTokens(lowerRaw: String, lex: LexiconData): List<String> {
        val parts = lowerRaw.split("'").filter { it.isNotEmpty() }
        if (parts.isEmpty()) return listOf(lowerRaw)
        val out = ArrayList<String>()
        for (chunk in parts) {
            var pos = 0
            while (pos < chunk.length) {
                var chosenLen = 0
                for (len in minOf(6, chunk.length - pos) downTo 1) {
                    val sub = chunk.substring(pos, pos + len)
                    if (lex.syllableChars.containsKey(sub)) {
                        if (len > 1 && pos + len < chunk.length) {
                            val nextRem = chunk.substring(pos + len)
                            val nextHasValid = (1..minOf(6, nextRem.length)).any { nl ->
                                val cand = nextRem.substring(0, nl)
                                lex.syllableChars.containsKey(cand) || lex.validPrefixes.contains(cand)
                            }
                            if (!nextHasValid && lex.syllableChars.containsKey(chunk.substring(pos, pos + len - 1))) {
                                val altRem = chunk.substring(pos + len - 1)
                                val altValid = (1..minOf(6, altRem.length)).any { nl ->
                                    lex.syllableChars.containsKey(altRem.substring(0, nl))
                                }
                                if (altValid) {
                                    chosenLen = len - 1
                                    break
                                }
                            }
                        }
                        chosenLen = len
                        break
                    }
                }
                if (chosenLen == 0) {
                    for (len in minOf(5, chunk.length - pos) downTo 1) {
                        val sub = chunk.substring(pos, pos + len)
                        if (lex.validPrefixes.contains(sub)) {
                            chosenLen = len
                            break
                        }
                    }
                }
                if (chosenLen == 0) chosenLen = 1
                out.add(chunk.substring(pos, pos + chosenLen))
                pos += chosenLen
            }
        }
        return out
    }

    private fun computeConsumedLengths(lowerRaw: String, segments: List<String>): IntArray {
        val out = IntArray(segments.size)
        var cursor = 0
        for (i in segments.indices) {
            while (cursor < lowerRaw.length && lowerRaw[cursor] == '\'') cursor++
            cursor = (cursor + segments[i].length).coerceAtMost(lowerRaw.length)
            while (cursor < lowerRaw.length && lowerRaw[cursor] == '\'') cursor++
            out[i] = cursor
        }
        return out
    }

    companion object {
        private const val ASSET_LEXICON_PATH = "ime_dict/zh_lexicon.tsv.gz"
        private const val MAX_CANDIDATE_POOL = 160
        private const val BUCKET_CAP = 24

        private class LexiconData(
            val syllableChars: Map<String, String>,
            val validPrefixes: Set<String>,
            val phraseWords: Array<String>,
            val phrasePinyins: Array<String>,
            val phraseWeights: IntArray,
            val byExactSpaced: Map<String, IntArray>,
            val byCompact: Map<String, IntArray>,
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
        private val loadLock = Any()

        val loadedSyllableCount: Int
            get() = activeLexicon().syllableChars.size

        val loadedPhraseCount: Int
            get() = activeLexicon().phraseWords.size

        fun ensureLexiconLoaded(context: Context? = null) {
            if (cachedLexicon != null) return
            synchronized(loadLock) {
                if (cachedLexicon != null) return
                val stream = openLexiconStream(context)
                cachedLexicon = if (stream != null) {
                    stream.use { parseGzLexiconStream(it) }
                } else {
                    buildSeedFallbackLexicon()
                }
            }
        }

        private fun activeLexicon(): LexiconData {
            val cur = cachedLexicon
            if (cur != null) return cur
            ensureLexiconLoaded(null)
            return cachedLexicon ?: buildSeedFallbackLexicon()
        }

        private fun openLexiconStream(context: Context?): InputStream? {
            if (context != null) {
                runCatching {
                    return context.assets.open(ASSET_LEXICON_PATH)
                }
            }
            // JVM unit-test fallback paths (Gradle runs unit tests from `android/app` or `android`)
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

        private fun parseGzLexiconStream(rawStream: InputStream): LexiconData {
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
                                    sylMap[syl] = chars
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

            if (sylMap.isEmpty()) {
                return buildSeedFallbackLexicon()
            }
            return indexLexicon(sylMap, wordsList, pyList, wtList)
        }

        private fun buildSeedFallbackLexicon(): LexiconData {
            val sylMap = mapOf(
                "ti" to "提题体替踢梯惕剔啼屉剃涕鹈醍",
                "hu" to "户护互呼忽湖糊狐壶虎胡核弧鹕醐",
                "gu" to "古故固股骨谷姑鼓孤估雇辜菇",
                "bang" to "帮绑棒膀傍榜邦磅",
                "wo" to "我握窝卧沃涡",
                "xie" to "写些解谢协鞋",
                "ge" to "个各格歌哥割",
                "deng" to "等登灯瞪凳",
                "lu" to "路录陆露炉鹿",
                "gong" to "工公功共供攻",
                "neng" to "能",
                "shi" to "是时实事十使世式识示",
                "ci" to "词次此刺辞磁",
                "shuang" to "双爽霜",
                "pin" to "品拼贫频聘",
                "xing" to "行性形星兴醒型",
                "nai" to "乃奶耐奈",
            )
            val seeds = listOf(
                Triple("星奈", "xing'nai", 5900),
                Triple("提示词", "ti'shi'ci", 5800),
                Triple("帮我写个", "bang'wo'xie'ge", 5600),
                Triple("登录功能", "deng'lu'gong'neng", 5200),
                Triple("双拼", "shuang'pin", 5200),
                Triple("鹈鹕", "ti'hu", 3200),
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

            // Phrases in zh_lexicon.tsv.gz are already sorted descending by weight!
            val exactBuf = HashMap<String, ArrayList<Int>>(count)
            val compactBuf = HashMap<String, ArrayList<Int>>(count)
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
                for (k in sp.indices) {
                    val c = sp[k]
                    if (c == '\'') {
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

                // Bigram next-word association table (1-char prefix -> suffix, 2-char prefix -> suffix)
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
