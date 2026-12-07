package com.sena.promptpet.ime

import com.sena.promptpet.core.ImeKeyboardLayout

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
 * Multi-mode offline Chinese & English decoder for Sena Input Method (Apache-2.0 clean).
 *
 * Draws architectural ergonomics from YuyanIme (BSD-3-Clause) and rime-pinyin-simp (Apache-2.0):
 * - 26-Key Full Pinyin (`QWERTY_PINYIN`): continuous multi-syllable segmentation, prefix & Jianpin (`bwxg` -> `帮我写个`)
 * - 9-Key T9 Pinyin (`T9_PINYIN`): digit sequence (`2..9`) disambiguation + left sidebar syllable filter
 * - Double Pinyin (`SHUANGPIN_XIAOHE` / `SHUANGPIN_ZIRANMA`): 2-key-per-syllable expansion to standard Pinyin
 * - Smart English (`ENGLISH_QWERTY`): case-preserving word & developer/AI vocabulary suggestions
 */
class SenaPinyinImeEngine {

    private val rawInput = StringBuilder()
    private var lockedT9FirstSyllable: String? = null
    private val userBoostMap = HashMap<String, Int>()

    val isComposing: Boolean
        get() = rawInput.isNotEmpty()

    fun currentRawBuffer(): String = rawInput.toString()

    fun clear() {
        rawInput.clear()
        lockedT9FirstSyllable = null
    }

    fun appendKey(ch: Char, layout: ImeKeyboardLayout): DecodeSnapshot {
        rawInput.append(ch)
        lockedT9FirstSyllable = null
        return decodeCurrent(layout)
    }

    fun backspace(layout: ImeKeyboardLayout): Boolean {
        if (rawInput.isEmpty()) return false
        if (lockedT9FirstSyllable != null) {
            lockedT9FirstSyllable = null
            return true
        }
        rawInput.deleteCharAt(rawInput.length - 1)
        return true
    }

    fun lockT9SyllableFilter(syllable: String, layout: ImeKeyboardLayout): DecodeSnapshot {
        lockedT9FirstSyllable = syllable
        return decodeCurrent(layout)
    }

    /**
     * Commits a chosen candidate: if the candidate only consumed a prefix of a multi-syllable
     * buffer (partial step selection), keeps the remaining syllables in composing state!
     * Returns `Pair(committedText, remainingSnapshot)`.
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
            if (rawInput.startsWith("'")) {
                rawInput.deleteCharAt(0)
            }
            lockedT9FirstSyllable = null
        }
        return picked.text to decodeCurrent(layout)
    }

    fun recordUserSelection(word: String) {
        if (word.isNotBlank() && word.length <= 16) {
            userBoostMap[word] = (userBoostMap[word] ?: 0) + 1
        }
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

        val matches = ArrayList<ImeCandidate>(10)
        matches.add(ImeCandidate(raw, raw.length, true))

        for (word in ENGLISH_TECH_VOCAB) {
            if (word.lowercase().startsWith(lower) && !word.equals(raw, ignoreCase = true)) {
                val cased = when {
                    isAllCaps -> word.uppercase()
                    isCapitalized -> word.replaceFirstChar { it.uppercaseChar() }
                    else -> word
                }
                matches.add(ImeCandidate(cased, raw.length, true))
                if (matches.size >= 10) break
            }
        }
        return DecodeSnapshot(raw, raw, matches)
    }

    private fun decodeFullPinyin(raw: String): DecodeSnapshot {
        val cleanLower = raw.lowercase()
        val segments = segmentPinyinTokens(cleanLower)
        val display = segments.joinToString("'")
        val candidates = buildChineseCandidates(
            rawLen = raw.length,
            rawClean = cleanLower.replace("'", ""),
            syllables = segments,
            rawPerSyllable = computeConsumedLengths(cleanLower, segments),
        )
        return DecodeSnapshot(raw, display, candidates)
    }

    private fun decodeShuangpin(raw: String, isXiaohe: Boolean): DecodeSnapshot {
        val clean = raw.lowercase().replace("'", "")
        val syllables = ArrayList<String>()
        val rawLengths = ArrayList<Int>()
        var idx = 0
        while (idx < clean.length) {
            if (idx + 1 < clean.length) {
                val pair = clean.substring(idx, idx + 2)
                val expanded = expandShuangpinPair(pair[0], pair[1], isXiaohe)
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
            rawLen = raw.length,
            rawClean = syllables.joinToString(""),
            syllables = syllables,
            rawPerSyllable = accLengths,
        )
        return DecodeSnapshot(raw, syllables.joinToString("'"), candidates)
    }

    private fun decodeT9Pinyin(rawDigits: String): DecodeSnapshot {
        val digits = rawDigits.filter { it in '2'..'9' || it == '\'' }
        if (digits.isEmpty()) {
            return DecodeSnapshot(rawDigits, rawDigits, listOf(ImeCandidate(rawDigits, rawDigits.length)))
        }
        val cleanDigits = digits.replace("'", "")

        // Enumerate all valid first-syllable options for the YuyanIme-style left syllable filter
        val sidebar = ArrayList<String>()
        for (len in minOf(6, cleanDigits.length) downTo 1) {
            val prefixDigits = cleanDigits.substring(0, len)
            val exactSyls = T9_EXACT_SYLLABLE_INDEX[prefixDigits]
            if (exactSyls != null) {
                for (s in exactSyls) {
                    if (!sidebar.contains(s)) sidebar.add(s)
                }
            }
        }
        if (sidebar.isEmpty()) {
            val prefixHits = T9_PREFIX_SYLLABLE_INDEX[cleanDigits.take(minOf(4, cleanDigits.length))]
            if (prefixHits != null) sidebar.addAll(prefixHits.take(6))
        }

        // Segment entire T9 digit stream into best-scoring Pinyin syllable sequence
        val locked = lockedT9FirstSyllable
        val bestSyllables = ArrayList<String>()
        val accLengths = ArrayList<Int>()
        var pos = 0
        var consumed = 0

        if (locked != null && cleanDigits.startsWith(pinyinToT9Digits(locked))) {
            bestSyllables.add(locked)
            consumed += locked.length.coerceAtMost(cleanDigits.length)
            accLengths.add(consumed)
            pos = consumed
        }

        while (pos < cleanDigits.length) {
            var matchedSyl: String? = null
            var matchedLen = 0
            for (len in minOf(6, cleanDigits.length - pos) downTo 1) {
                val sub = cleanDigits.substring(pos, pos + len)
                val exact = T9_EXACT_SYLLABLE_INDEX[sub]
                if (!exact.isNullOrEmpty()) {
                    matchedSyl = exact.first()
                    matchedLen = len
                    break
                }
            }
            if (matchedSyl == null) {
                val remSub = cleanDigits.substring(pos, minOf(pos + 3, cleanDigits.length))
                val pref = T9_PREFIX_SYLLABLE_INDEX[remSub]?.firstOrNull()
                if (pref != null) {
                    matchedSyl = pref
                    matchedLen = remSub.length
                } else {
                    matchedSyl = T9_DIGIT_LETTERS[cleanDigits[pos]]?.firstOrNull()?.toString() ?: cleanDigits[pos].toString()
                    matchedLen = 1
                }
            }
            bestSyllables.add(matchedSyl)
            consumed += matchedLen
            accLengths.add(consumed)
            pos += matchedLen
        }

        val directT9Phrases = ArrayList<Pair<PhraseEntry, Int>>()
        for (p in PHRASE_TABLE) {
            if (locked != null && !p.pinyinSpaced.startsWith("$locked'") && p.pinyinSpaced != locked) {
                continue
            }
            val boost = (userBoostMap[p.word] ?: 0) * 500
            when {
                p.t9Digits == cleanDigits ->
                    directT9Phrases.add(p to (p.weight + 2500 + boost))
                cleanDigits.length >= 2 && p.t9Initials == cleanDigits ->
                    directT9Phrases.add(p to (p.weight + 900 + boost))
                cleanDigits.length >= 3 && p.t9Digits.startsWith(cleanDigits) ->
                    directT9Phrases.add(p to (p.weight + 400 + boost))
            }
        }
        directT9Phrases.sortByDescending { it.second }
        val topExactT9Phrase = if (locked == null) {
            directT9Phrases.firstOrNull { it.first.t9Digits == cleanDigits }?.first
        } else {
            null
        }
        val effectiveComposing = topExactT9Phrase?.pinyinSpaced ?: bestSyllables.joinToString("'")

        val candidates = ArrayList<ImeCandidate>()
        for ((p, _) in directT9Phrases.take(8)) {
            if (candidates.none { it.text == p.word }) {
                candidates.add(ImeCandidate(p.word, rawDigits.length, true))
            }
        }
        for (c in buildChineseCandidates(
            rawLen = rawDigits.length,
            rawClean = bestSyllables.joinToString(""),
            syllables = bestSyllables,
            rawPerSyllable = accLengths.toIntArray(),
        )) {
            if (candidates.none { it.text == c.text }) {
                candidates.add(c)
            }
        }

        // Also surface single-character top picks from alternative T9 syllables on the same digits
        if (locked == null && cleanDigits.length <= 6) {
            for (altSyl in sidebar.take(5)) {
                val altLen = pinyinToT9Digits(altSyl).length.coerceAtMost(rawDigits.length)
                val chars = SYLLABLE_CHARS[altSyl].orEmpty()
                for (ch in chars.take(3)) {
                    val s = ch.toString()
                    if (candidates.none { it.text == s }) {
                        candidates.add(ImeCandidate(s, altLen, altLen == rawDigits.length))
                    }
                }
            }
        }

        return DecodeSnapshot(
            rawBuffer = rawDigits,
            displayComposing = effectiveComposing,
            candidates = candidates.take(28),
            t9SidebarSyllables = sidebar.take(10),
        )
    }

    private fun buildChineseCandidates(
        rawLen: Int,
        rawClean: String,
        syllables: List<String>,
        rawPerSyllable: IntArray,
    ): List<ImeCandidate> {
        val result = ArrayList<ImeCandidate>(28)
        val seen = HashSet<String>()

        fun addUnique(text: String, consumedLen: Int) {
            if (text.isNotEmpty() && seen.add(text)) {
                result.add(ImeCandidate(text, consumedLen.coerceIn(1, rawLen), consumedLen >= rawLen))
            }
        }

        val joinedExact = syllables.joinToString("'")
        val initials = syllables.mapNotNull { it.firstOrNull() }.joinToString("")

        // 1. Exact full-phrase matches & prefix phrase matches (sorted with user frequency boost)
        val phraseMatches = ArrayList<Pair<PhraseEntry, Int>>()
        for (p in PHRASE_TABLE) {
            val boost = (userBoostMap[p.word] ?: 0) * 500
            when {
                p.pinyinSpaced == joinedExact || p.pinyinCompact == rawClean ->
                    phraseMatches.add(p to (p.weight + 2000 + boost))
                rawClean.length >= 2 && p.initials == rawClean ->
                    phraseMatches.add(p to (p.weight + 900 + boost))
                syllables.size >= 2 && p.initials == initials ->
                    phraseMatches.add(p to (p.weight + 850 + boost))
                rawClean.length >= 3 && p.pinyinCompact.startsWith(rawClean) ->
                    phraseMatches.add(p to (p.weight + 300 + boost))
            }
        }
        phraseMatches.sortByDescending { it.second }
        for ((p, _) in phraseMatches.take(8)) {
            addUnique(p.word, rawLen)
        }

        // 2. Greedy multi-word sentence assembly across all syllables (e.g. "bang'wo'xie'ge'deng'lu'gong'neng" -> "帮我写个登录功能")
        if (syllables.size >= 2) {
            val assembled = assembleGreedySentence(syllables)
            if (assembled.length >= 2) {
                // Place smart assembled sentence right at #1 if no exact full-phrase match existed
                if (result.isEmpty() || phraseMatches.none { it.first.pinyinSpaced == joinedExact }) {
                    seen.add(assembled)
                    result.add(0, ImeCandidate(assembled, rawLen, true))
                } else {
                    addUnique(assembled, rawLen)
                }
            }
        }

        // 3. Partial prefix phrase matches (consuming first K syllables, leaving remainder in buffer)
        if (syllables.size >= 2) {
            for (span in minOf(4, syllables.size - 1) downTo 2) {
                val subKey = syllables.subList(0, span).joinToString("'")
                val consumed = rawPerSyllable.getOrElse(span - 1) { rawLen }
                val subPhrases = PHRASE_BY_EXACT_SYLLABLES[subKey]
                if (subPhrases != null) {
                    for (sp in subPhrases.take(3)) {
                        addUnique(sp.word, consumed)
                    }
                }
            }
        }

        // 4. First-syllable character candidates (exact + prefix syllable expansion)
        val firstSyl = syllables.firstOrNull().orEmpty()
        val firstConsumed = rawPerSyllable.getOrElse(0) { rawLen }
        val exactChars = SYLLABLE_CHARS[firstSyl].orEmpty()
        val boostedChars = exactChars.toList().sortedByDescending { ch ->
            userBoostMap[ch.toString()] ?: 0
        }
        for (ch in boostedChars) {
            addUnique(ch.toString(), firstConsumed)
        }

        if (syllables.size == 1 && firstSyl.isNotEmpty()) {
            for ((syl, chars) in SYLLABLE_CHARS) {
                if (syl.startsWith(firstSyl) && syl != firstSyl) {
                    for (ch in chars.take(3)) {
                        addUnique(ch.toString(), rawLen)
                    }
                    if (result.size >= 26) break
                }
            }
        }

        // 5. Always append raw ASCII input as final candidate for mixed code/English typing
        addUnique(rawInput.toString(), rawLen)
        return result.take(30)
    }

    private fun assembleGreedySentence(syllables: List<String>): String {
        val sb = StringBuilder()
        var i = 0
        while (i < syllables.size) {
            var matchedWord: String? = null
            var matchedSpan = 0
            for (span in minOf(4, syllables.size - i) downTo 2) {
                val key = syllables.subList(i, i + span).joinToString("'")
                val hit = PHRASE_BY_EXACT_SYLLABLES[key]?.firstOrNull()
                if (hit != null) {
                    matchedWord = hit.word
                    matchedSpan = span
                    break
                }
            }
            if (matchedWord != null) {
                sb.append(matchedWord)
                i += matchedSpan
            } else {
                val syl = syllables[i]
                val topChar = exactOrPrefixTopChar(syl)
                if (topChar != null) sb.append(topChar) else sb.append(syl)
                i += 1
            }
        }
        return sb.toString()
    }

    private fun exactOrPrefixTopChar(syl: String): Char? {
        SYLLABLE_CHARS[syl]?.firstOrNull()?.let { return it }
        for ((k, v) in SYLLABLE_CHARS) {
            if (k.startsWith(syl) && v.isNotEmpty()) return v.first()
        }
        return null
    }

    private fun segmentPinyinTokens(lowerRaw: String): List<String> {
        val parts = lowerRaw.split("'").filter { it.isNotEmpty() }
        if (parts.isEmpty()) return listOf(lowerRaw)
        val out = ArrayList<String>()
        for (chunk in parts) {
            var pos = 0
            while (pos < chunk.length) {
                var chosenLen = 0
                for (len in minOf(6, chunk.length - pos) downTo 1) {
                    val sub = chunk.substring(pos, pos + len)
                    if (SYLLABLE_CHARS.containsKey(sub)) {
                        // Ambiguity lookahead (e.g. "fangan" -> "fang'an" rather than "fan'gan" check)
                        if (len > 1 && pos + len < chunk.length) {
                            val nextRem = chunk.substring(pos + len)
                            val nextHasValid = (1..minOf(6, nextRem.length)).any { nl ->
                                SYLLABLE_CHARS.containsKey(nextRem.substring(0, nl)) ||
                                    VALID_SYLLABLE_PREFIXES.contains(nextRem.substring(0, nl))
                            }
                            if (!nextHasValid && SYLLABLE_CHARS.containsKey(chunk.substring(pos, pos + len - 1))) {
                                val altRem = chunk.substring(pos + len - 1)
                                val altValid = (1..minOf(6, altRem.length)).any { nl ->
                                    SYLLABLE_CHARS.containsKey(altRem.substring(0, nl))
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
                    // Unfinished trailing syllable prefix (e.g. "zh", "ch", "sh", "x")
                    for (len in minOf(5, chunk.length - pos) downTo 1) {
                        val sub = chunk.substring(pos, pos + len)
                        if (VALID_SYLLABLE_PREFIXES.contains(sub)) {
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
        private data class PhraseEntry(
            val word: String,
            val pinyinSpaced: String,
            val pinyinCompact: String,
            val initials: String,
            val t9Digits: String,
            val t9Initials: String,
            val weight: Int,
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

        private fun expandShuangpinPair(c1: Char, c2: Char, isXiaohe: Boolean): String {
            // Zero-initial two-letter syllables in Xiaohe / Ziranma
            if (c1 == 'o' || c1 == 'a' || c1 == 'e') {
                val direct = "$c1$c2"
                if (SYLLABLE_CHARS.containsKey(direct)) return direct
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
                if (SYLLABLE_CHARS.containsKey(combined)) return combined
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

        // Clean frequency-ordered Mandarin Pinyin syllable -> common simplified Chinese characters
        private val SYLLABLE_CHARS: Map<String, String> = mapOf(
            "a" to "啊阿呵吖嗄", "ai" to "爱挨唉哎碍癌艾矮哀埃", "an" to "按安暗岸案俺胺氨鞍", "ang" to "昂肮盎", "ao" to "奥傲熬凹袄懊敖翱",
            "ba" to "把吧八爸拔罢巴扒坝霸疤", "bai" to "白百败摆拜柏掰佰", "ban" to "版办半班般板搬伴扮斑绊", "bang" to "帮绑棒膀傍榜邦磅", "bao" to "保包报抱宝暴薄爆剥饱堡",
            "bei" to "被北背备杯倍悲碑卑贝辈", "ben" to "本奔笨苯夯", "beng" to "崩蹦绷泵甭", "bi" to "比必笔闭避币壁臂碧鼻逼彼", "bian" to "边变便编遍辨辩扁鞭贬",
            "biao" to "表标彪秒婊飙裱", "bie" to "别憋瘪鳖", "bin" to "宾滨斌濒彬鬓", "bing" to "并病兵冰饼柄秉屏", "bo" to "播波博伯薄脖玻璃驳剥泊",
            "bu" to "不步部补布捕怖簿哺堡", "ca" to "擦拆嚓", "cai" to "才采彩材猜财裁菜踩睬", "can" to "参残餐灿惨惭蚕", "cang" to "藏仓苍舱沧",
            "cao" to "草操槽糙曹嘈", "ce" to "侧测策册厕恻", "cen" to "参岑涔", "ceng" to "层曾蹭噌", "cha" to "查差插茶察叉茬楂刹诧",
            "chai" to "拆柴豺钗", "chan" to "产单缠掺阐颤馋蝉铲", "chang" to "长场常唱厂尝畅肠敞倡偿", "chao" to "超朝潮吵抄炒巢嘲钞", "che" to "车撤彻扯澈掣",
            "chen" to "沉趁陈晨尘臣衬称辰忱", "cheng" to "成程称城承乘盛呈诚撑惩橙", "chi" to "吃持尺迟池驰耻齿赤翅斥痴", "chong" to "重冲充虫宠崇涌", "chou" to "抽愁臭仇丑稠筹酬畴瞅",
            "chu" to "出初处除楚础储触厨畜锄", "chua" to "欻", "chuai" to "揣踹啜", "chuan" to "传穿船串川喘椽", "chuang" to "创窗床闯疮幢",
            "chui" to "吹垂锤炊捶椎", "chun" to "春纯唇蠢醇淳椿", "chuo" to "戳绰辍啜", "ci" to "词次此刺辞磁赐慈瓷雌疵", "cong" to "从聪丛匆葱囱",
            "cou" to "凑楱辏", "cu" to "促粗醋簇猝蹙", "cuan" to "窜篡蹿攒", "cui" to "脆催粹翠摧衰崔淬", "cun" to "存村寸忖皴",
            "cuo" to "错措搓挫撮磋", "da" to "大打达答搭沓瘩哒", "dai" to "带代待袋戴呆贷逮歹怠", "dan" to "但单担弹淡蛋胆旦氮诞耽", "dang" to "当党档挡荡铛宕",
            "dao" to "到道导倒刀岛盗稻祷悼蹈", "de" to "的得地德底", "dei" to "得", "den" to "扽", "deng" to "等登灯瞪凳蹬邓澄",
            "di" to "地第底低滴敌抵递帝弟堤笛", "dia" to "嗲", "dian" to "点电店典垫颠淀甸碘惦奠", "diao" to "调掉吊雕钓刁凋叼", "die" to "叠跌爹碟蝶谍牒",
            "ding" to "定顶订钉盯丁叮鼎锭", "diu" to "丢铥", "dong" to "动懂东冬洞冻栋董咚", "dou" to "都斗豆逗抖陡兜痘", "du" to "度读独毒渡堵赌肚杜督镀",
            "duan" to "段断短端锻缎椴", "dui" to "对队堆兑敦怼", "dun" to "顿盾蹲吨钝炖囤遁", "duo" to "多朵夺躲舵剁堕踱咄", "e" to "额恶饿鹅俄扼蛾厄鄂讹",
            "ei" to "诶", "en" to "恩摁嗯", "eng" to "鞥", "er" to "而二耳儿尔饵贰迩", "fa" to "发法罚乏伐阀筏珐",
            "fan" to "反翻范犯饭繁烦番凡返泛帆", "fang" to "方放防房访仿纺芳妨坊肪", "fei" to "非飞费废肥肺沸匪吠菲诽", "fen" to "分份粉奋纷愤粪氛酚焚", "feng" to "风封峰丰逢锋蜂疯奉缝凤",
            "fo" to "佛", "fou" to "否缶", "fu" to "复服副府父负富付附幅腐肤浮符抚辅赋腹覆", "ga" to "嘎咖尬噶", "gai" to "改该盖概钙溉丐",
            "gan" to "感干敢赶甘肝杆秆柑竿赣", "gang" to "刚港钢岗纲缸扛杠冈肛", "gao" to "高搞告稿膏糕篙镐睾", "ge" to "个各格歌哥割隔阁革葛鸽搁", "gei" to "给",
            "gen" to "跟根亘艮哏", "geng" to "更耕颈梗耿庚羹埂", "gong" to "工公功共供攻宫弓恭拱贡巩汞", "gou" to "够构沟狗钩购苟垢勾", "gu" to "古故固股骨谷姑鼓孤估雇辜菇",
            "gua" to "挂刮瓜寡卦褂呱", "guai" to "怪乖拐掴", "guan" to "关管观官馆惯贯冠灌罐棺", "guang" to "光广逛胱", "gui" to "规归贵鬼轨柜桂硅瑰跪龟闺",
            "gun" to "滚棍辊衮", "guo" to "过国果锅裹郭涡聒", "ha" to "哈蛤虾呵", "hai" to "还海害孩嗨亥骇骸", "han" to "含汉喊寒汗旱涵韩罕悍焊酣",
            "hang" to "行航巷杭夯吭", "hao" to "好号毫豪耗浩嚎濠郝蒿", "he" to "和合河喝核何荷盒贺褐赫鹤禾", "hei" to "黑嘿嗨", "hen" to "很恨狠痕",
            "heng" to "横衡恒哼亨", "hong" to "红宏洪哄虹鸿轰烘弘", "hou" to "后候厚喉猴吼侯逅", "hu" to "户护互呼忽湖糊狐壶虎胡核弧", "hua" to "话化花画滑划华哗猾桦",
            "huai" to "怀坏淮槐踝", "huan" to "换还环欢缓幻唤患焕痪宦", "huang" to "黄慌皇荒晃谎凰磺簧恍幌", "hui" to "会回灰挥辉汇毁慧绘惠悔贿晦", "hun" to "混婚魂昏浑荤棍",
            "huo" to "或活火获货伙惑祸霍豁", "ji" to "机级计及集基记几己即际技激极急击继既寄挤积吉迹籍", "jia" to "加家架价假甲佳夹驾嫁嘉稼", "jian" to "见间件建简坚检减键渐肩尖剑鉴浅荐箭剪", "jiang" to "将讲强江降奖蒋疆酱匠僵姜",
            "jiao" to "叫教交角较脚觉焦胶骄浇椒嚼蕉", "jie" to "接解结节界街借介阶截姐洁捷杰竭戒", "jin" to "进金今近紧尽仅劲禁斤津筋锦谨晋", "jing" to "经精境静警景镜净竞惊径敬晶颈睛井", "jiong" to "窘炯迥",
            "jiu" to "就九酒久旧救究纠舅揪灸疚", "ju" to "据局举具句聚巨剧拒距居俱惧菊矩橘", "juan" to "卷捐圈倦绢眷鹃", "jue" to "决觉绝角掘嚼脚倔爵诀", "jun" to "军均君俊菌峻骏竣",
            "ka" to "卡咖喀咔咯", "kai" to "开凯慨楷揩铠", "kan" to "看砍堪刊坎槛勘侃", "kang" to "抗康扛慷糠亢炕", "kao" to "考靠烤拷铐",
            "ke" to "可科克客刻课颗渴壳咳苛磕棵", "kei" to "剋", "ken" to "肯啃恳垦", "keng" to "坑吭铿", "kong" to "空控孔恐抠腔",
            "kou" to "口扣寇抠叩", "ku" to "苦库哭酷裤枯窟骷", "kua" to "跨夸垮挎胯", "kuai" to "快块会筷脍蒯", "kuan" to "宽款髋",
            "kuang" to "况框狂矿旷眶筐诳", "kui" to "亏窥溃愧魁葵盔馈匮", "kun" to "困昆捆坤鲲", "kuo" to "扩括阔廓", "la" to "拉啦辣蜡喇垃圾落蓝",
            "lai" to "来赖莱睐籁癞", "lan" to "蓝栏拦懒览烂兰滥篮缆岚", "lang" to "浪狼朗廊郎琅榔", "lao" to "老劳牢捞姥涝烙酪佬", "le" to "了乐勒肋鳓",
            "lei" to "类累雷泪垒勒蕾儡肋", "leng" to "冷愣棱楞", "li" to "里理力立离例利历礼粒丽厘梨璃励黎狸", "lia" to "俩", "lian" to "连联练脸链恋怜廉莲敛镰",
            "liang" to "两量亮良辆凉粮梁晾谅", "liao" to "了料聊疗辽僚寥撩缭镣", "lie" to "列裂烈猎劣咧冽", "lin" to "林临邻淋磷鳞凛吝赁", "ling" to "另令领零灵铃岭龄凌陵菱",
            "liu" to "流六留刘柳溜硫瘤榴浏", "lo" to "咯", "long" to "龙弄拢聋笼隆垄窿", "lou" to "楼露漏陋搂篓喽", "lu" to "路录陆露炉鹿绿卢鲁颅禄赂芦",
            "lv" to "率律旅绿虑履缕侣滤驴铝", "luan" to "乱卵峦孪鸾銮", "lue" to "略掠", "lve" to "略掠", "lun" to "论轮伦沦抡仑",
            "luo" to "落罗络逻螺裸萝锣骡摞", "ma" to "吗妈马嘛麻骂码抹蚂玛", "mai" to "买卖麦迈脉埋霾", "man" to "满慢漫曼瞒馒蛮蔓", "mang" to "忙盲茫芒氓蟒",
            "mao" to "毛猫冒帽貌矛贸易锚卯茂茅", "me" to "么麽", "mei" to "没每美煤媒妹眉梅枚霉昧魅", "men" to "们门闷扪焖", "meng" to "梦猛蒙盟萌朦氓锰",
            "mi" to "米密迷秘蜜谜弥觅泌眯靡", "mian" to "面免棉眠绵勉缅腼冕", "miao" to "秒描妙苗庙瞄渺藐喵", "mie" to "灭蔑咩篾", "min" to "民敏悯皿闽抿泯",
            "ming" to "名明命鸣铭冥茗溟", "miu" to "谬", "mo" to "模么末摸默磨墨莫漠膜魔沫陌抹", "mou" to "某谋眸牟", "mu" to "目木母幕亩墓牧慕暮穆姆拇",
            "na" to "那拿哪纳娜呐钠捺", "nai" to "乃奶耐奈氖", "nan" to "难男南楠喃囡", "nang" to "囊囔馕", "nao" to "脑闹恼挠瑙淖",
            "ne" to "呢哪呐讷", "nei" to "内馁", "nen" to "嫩恁", "neng" to "能", "ni" to "你呢泥拟逆匿腻妮霓溺",
            "nian" to "年念粘捻碾廿黏辇", "niang" to "娘酿", "niao" to "鸟尿袅脲", "nie" to "捏孽聂啮镊镍涅", "nin" to "您",
            "ning" to "宁凝拧泞柠狞", "niu" to "牛扭纽钮拗", "nong" to "弄农浓脓侬", "nou" to "耨", "nu" to "怒努奴弩驽",
            "nv" to "女恧衄", "nuan" to "暖", "nue" to "虐疟", "nve" to "虐疟", "nuo" to "诺挪懦糯喏",
            "o" to "哦噢喔", "ou" to "偶欧呕殴藕鸥沤", "pa" to "怕爬趴啪帕耙琶", "pai" to "派排拍牌迫徘湃", "pan" to "判盘盼攀畔潘叛磐",
            "pang" to "旁胖耪庞螃彷", "pao" to "跑泡抛炮袍刨咆疱", "pei" to "配陪培赔佩沛坯佩戴", "pen" to "喷盆湓", "peng" to "碰朋棚捧蓬膨烹鹏砰",
            "pi" to "批皮披匹脾疲劈屁譬啤僻", "pian" to "片篇偏骗便扁翩", "piao" to "票飘漂瓢朴瞟嫖", "pie" to "撇瞥苤", "pin" to "品拼贫频聘牝",
            "ping" to "平评瓶凭屏乒苹坪萍", "po" to "破坡迫颇婆泼泊魄珀", "pou" to "剖裒", "pu" to "普铺扑葡谱朴仆瀑曝圃", "qi" to "起其期气七器齐奇企旗弃妻骑欺漆启岂祈",
            "qia" to "恰卡掐洽髂", "qian" to "前钱千签浅迁牵潜欠铅谦谴嵌茜", "qiang" to "强枪墙抢腔强化呛蔷", "qiao" to "桥瞧巧敲悄壳翘锹侨鞘", "qie" to "切且窃茄怯锲惬",
            "qin" to "亲琴侵勤擒寝钦芹沁", "qing" to "请情清轻青倾庆晴氢顷卿擎", "qiong" to "穷琼穹茕", "qiu" to "求球秋丘囚趋鳅蚯裘", "qu" to "去取区曲趋趣驱屈渠娶躯戌",
            "quan" to "全权圈劝泉拳犬券颧诠", "que" to "却确缺雀瘸鹊榷", "qun" to "群裙逡", "ran" to "然染燃冉髯", "rang" to "让嚷壤攘瓤",
            "rao" to "绕扰饶娆桡", "re" to "热惹喏", "ren" to "人认任忍仁刃韧妊纫", "reng" to "仍扔", "ri" to "日",
            "rong" to "容融荣绒溶熔戎冗茸", "rou" to "肉柔揉蹂糅", "ru" to "如入辱儒乳汝蠕褥茹", "ruan" to "软阮朊", "rui" to "瑞锐蕊睿蚋",
            "run" to "润闰", "ruo" to "若弱偌箬", "sa" to "撒洒萨飒卅", "sai" to "赛塞腮鳃思", "san" to "三散伞叁馓",
            "sang" to "桑丧嗓颡", "sao" to "扫嫂骚臊梢", "se" to "色涩瑟塞啬铯", "sen" to "森", "seng" to "僧",
            "sha" to "杀沙啥纱傻砂刹厦煞鲨", "shai" to "晒筛色", "shan" to "山闪善扇删衫珊擅膳赡汕", "shang" to "上商伤尚赏裳晌熵", "shao" to "少烧稍绍哨梢勺韶芍",
            "she" to "设社射舍涉蛇舌摄奢赦慑", "shei" to "谁", "shen" to "什身深神审甚伸慎渗沈肾绅", "sheng" to "生声省升胜盛剩绳圣牲笙", "shi" to "是时实事十使世式识示市石师始史视试室食失适湿诗释拾氏",
            "shou" to "手受收首守授瘦售兽寿", "shu" to "数书树属输术熟束舒鼠叔署殊蔬疏赎竖", "shua" to "刷耍唰", "shuai" to "摔甩帅衰蟀", "shuan" to "栓拴涮闩",
            "shuang" to "双爽霜孀", "shui" to "水谁睡税说", "shun" to "顺瞬吮舜", "shuo" to "说数硕烁朔铄", "si" to "四思死似司丝私撕寺斯饲肆祀",
            "song" to "送松耸宋颂诵怂嵩", "sou" to "搜艘擞嗽馊飕", "su" to "速素苏诉俗塑肃宿粟溯酥", "suan" to "算酸蒜狻", "sui" to "随岁碎虽穗遂髓祟绥",
            "sun" to "损孙笋榫荪", "suo" to "所缩锁索琐梭唆唢", "ta" to "他她它踏塔塌拓獭挞", "tai" to "太台态抬胎泰汰苔肽", "tan" to "谈弹探叹摊贪滩坦炭瘫坛痰",
            "tang" to "堂躺汤糖趟塘倘烫淌膛唐", "tao" to "套讨逃桃陶淘萄涛滔韬", "te" to "特忑慝铽", "teng" to "疼腾藤誊滕", "ti" to "提题体替踢梯惕剔啼屉剃涕",
            "tian" to "天田填甜添舔恬腆钿", "tiao" to "条调跳挑迢窕笤", "tie" to "铁贴帖餮萜", "ting" to "听停挺厅亭艇廷婷汀", "tong" to "同通统痛铜桶筒童彤瞳捅",
            "tou" to "头投透偷愉骰", "tu" to "图土突途徒涂吐兔屠凸秃", "tuan" to "团湍疃抟", "tui" to "推退腿蜕颓褪", "tun" to "吞屯臀豚囤褪",
            "tuo" to "托脱拖妥陀驼拓唾椭鸵", "wa" to "挖哇蛙娃瓦袜洼娲", "wai" to "外歪崴", "wan" to "完万晚弯碗玩湾挽顽丸腕宛", "wang" to "往王望网忘亡汪妄枉旺",
            "wei" to "为位未围维委微味卫危违唯伟尾伪慰胃喂威蔚", "wen" to "问文温稳闻纹吻蚊瘟紊", "weng" to "翁嗡瓮蕹", "wo" to "我握窝卧沃涡斡蜗倭", "wu" to "无五物务武误屋舞污悟雾恶乌巫侮捂勿",
            "xi" to "西系息希席习细喜戏洗吸析悉惜稀袭溪锡膝隙熙", "xia" to "下夏吓狭霞瞎虾匣辖暇峡侠", "xian" to "现先线限显险县鲜献纤陷闲贤仙弦掀嫌咸", "xiang" to "想向相象响项箱乡香详享降巷祥厢橡", "xiao" to "小笑效消校销晓肖削孝宵啸潇箫",
            "xie" to "写些解谢协鞋斜血携泄卸屑邪歇胁", "xin" to "新心信辛欣薪锌衅馨忻", "xing" to "行性形星兴醒型姓幸刑杏腥猩", "xiong" to "兄胸雄凶熊汹匈", "xiu" to "修秀休袖羞朽嗅绣锈宿",
            "xu" to "需许续序须虚徐蓄叙绪絮吁旭恤", "xuan" to "选宣旋悬轩喧玄绚眩癣", "xue" to "学血雪削穴靴薛谑", "xun" to "寻讯训迅循旬巡询勋熏殉驯", "ya" to "压亚呀牙押鸦鸭崖哑雅讶芽",
            "yan" to "眼言研严演验延烟盐岩沿掩宴炎燕颜阎谚艳", "yang" to "样阳养洋央扬羊氧痒仰秧漾疡", "yao" to "要药摇咬腰邀遥耀谣窑舀妖钥", "ye" to "也业夜叶页野液爷冶耶咽拽腋", "yi" to "一以已意议义益易医艺依移衣异亿仪疑役抑翼译椅遗亦谊",
            "yin" to "因引音印银隐阴饮姻吟瘾殷茵", "ying" to "应影营硬迎映赢鹰英颖盈莹萤蝇樱", "yo" to "哟唷", "yong" to "用永拥勇涌泳庸佣踊咏臃", "you" to "有又由友右油游优幼忧邮诱幽犹佑釉",
            "yu" to "与于育语遇域雨余鱼玉愈预欲宇狱誉愚愉裕浴寓豫", "yuan" to "员元原远院愿源圆缘援园怨冤渊猿苑", "yue" to "月越约阅跃乐岳悦曰粤钥", "yun" to "运云允孕晕匀蕴酝耘陨韵", "za" to "杂砸咋匝扎",
            "zai" to "在再载灾栽宰哉崽", "zan" to "咱赞暂攒簪瓒", "zang" to "脏藏葬赃奘", "zao" to "早造遭糟燥皂澡躁藻灶", "ze" to "则责择泽仄啧笮",
            "zei" to "贼", "zen" to "怎谮", "zeng" to "增曾赠憎综锃", "zha" to "扎查炸眨渣闸榨乍诈栅楂", "zhai" to "摘窄债斋寨宅翟",
            "zhan" to "站展战占粘斩辗栈暂瞻毡盏", "zhang" to "长张章涨掌丈帐障胀杖樟彰", "zhao" to "找着照招朝爪罩兆沼嘲肇", "zhe" to "这着者折哲遮浙蔗辙褶", "zhei" to "这",
            "zhen" to "真针阵镇振震珍枕诊侦斟贞", "zheng" to "正整证争政征挣睁郑症蒸拯铮", "zhi" to "之只知制指直支治质致织值职志止纸智置执枝汁脂殖秩", "zhong" to "中种重众钟终忠肿仲衷冢", "zhou" to "周州洲粥骤轴肘宙咒皱昼舟",
            "zhu" to "主住注助属著猪煮筑柱珠祝驻竹烛嘱贮蛛", "zhua" to "抓爪挝", "zhuai" to "拽转嘬", "zhuan" to "转专传赚砖撰篆啭", "zhuang" to "装状撞庄壮桩妆幢",
            "zhui" to "追坠缀锥赘椎", "zhun" to "准谆屯准则", "zhuo" to "着桌捉啄拙浊灼茁琢镯", "zi" to "子自字资紫仔姿滋咨询姊兹籽渍", "zong" to "总纵宗踪棕鬃综",
            "zou" to "走奏揍邹诹", "zu" to "组足族祖阻租卒诅镞", "zuan" to "钻纂攥缵", "zui" to "最嘴醉罪堆咀", "zun" to "尊遵樽鳟",
            "zuo" to "做作坐左座昨佐琢撮柞",
        )

        private val RAW_PHRASES: List<Triple<String, String, Int>> = listOf(
            // High-frequency prompt engineering, coding, product & daily phrases
            Triple("提示词", "ti'shi'ci", 1200),
            Triple("一键优化", "yi'jian'you'hua", 1200),
            Triple("星奈", "xing'nai", 1200),
            Triple("双拼", "shuang'pin", 1160),
            Triple("帮我", "bang'wo", 1150),
            Triple("帮我写个", "bang'wo'xie'ge", 1180),
            Triple("帮我写一份", "bang'wo'xie'yi'fen", 1180),
            Triple("帮我设计", "bang'wo'she'ji", 1160),
            Triple("帮我排查", "bang'wo'pai'cha", 1160),
            Triple("帮我优化", "bang'wo'you'hua", 1160),
            Triple("登录功能", "deng'lu'gong'neng", 1150),
            Triple("登录", "deng'lu", 1100),
            Triple("功能", "gong'neng", 1120),
            Triple("架构", "jia'gou", 1120),
            Triple("架构师", "jia'gou'shi", 1100),
            Triple("架构设计", "jia'gou'she'ji", 1140),
            Triple("技术方案", "ji'shu'fang'an", 1140),
            Triple("可执行", "ke'zhi'xing", 1080),
            Triple("模块化", "mo'kuai'hua", 1060),
            Triple("接口", "jie'kou", 1100),
            Triple("数据库", "shu'ju'ku", 1100),
            Triple("高并发", "gao'bing'fa", 1080),
            Triple("内存泄漏", "nei'cun'xie'lou", 1080),
            Triple("异常处理", "yi'chang'chu'li", 1100),
            Triple("单元测试", "dan'yuan'ce'shi", 1080),
            Triple("代码", "dai'ma", 1120),
            Triple("重构", "chong'gou", 1100),
            Triple("性能", "xing'neng", 1090),
            Triple("性能优化", "xing'neng'you'hua", 1110),
            Triple("安全", "an'quan", 1110),
            Triple("报错", "bao'cuo", 1090),
            Triple("输入法", "shu'ru'fa", 1180),
            Triple("移动端", "yi'dong'duan", 1130),
            Triple("客户端", "ke'hu'duan", 1080),
            Triple("服务端", "fu'wu'duan", 1080),
            Triple("产品需求", "chan'pin'xu'qiu", 1130),
            Triple("需求文档", "xu'qiu'wen'dang", 1110),
            Triple("用户体验", "yong'hu'ti'yan", 1100),
            Triple("验收标准", "yan'shou'biao'zhun", 1090),
            Triple("小红书", "xiao'hong'shu", 1140),
            Triple("爆款文案", "bao'kuan'wen'an", 1140),
            Triple("公众号", "gong'zhong'hao", 1100),
            Triple("朋友圈", "peng'you'quan", 1080),
            Triple("公文", "gong'wen", 1080),
            Triple("会议纪要", "hui'yi'ji'yao", 1100),
            Triple("工作总结", "gong'zuo'zong'jie", 1100),
            Triple("实施方案", "shi'shi'fang'an", 1090),
            Triple("深度调研", "shen'du'diao'yan", 1100),
            Triple("可行性分析", "ke'xing'xing'fen'xi", 1100),
            Triple("竞品分析", "jing'pin'fen'xi", 1090),
            Triple("生图", "sheng'tu", 1120),
            Triple("文生图", "wen'sheng'tu", 1120),
            Triple("生视频", "sheng'shi'pin", 1120),
            Triple("文生视频", "wen'sheng'shi'pin", 1120),
            Triple("赛博朋克", "sai'bo'peng'ke", 1090),
            Triple("半身像", "ban'shen'xiang", 1070),
            Triple("特写", "te'xie", 1070),
            Triple("逆光", "ni'guang", 1060),
            Triple("景深", "jing'shen", 1060),
            Triple("镜头推进", "jing'tou'tui'jin", 1080),
            Triple("慢动作", "man'dong'zuo", 1070),
            Triple("一镜到底", "yi'jing'dao'di", 1070),
            Triple("视觉设计", "shi'jue'she'ji", 1090),
            Triple("海报", "hai'bao", 1060),
            Triple("排版", "pai'ban", 1060),
            // Everyday core conversational vocabulary
            Triple("我们", "wo'men", 1150), Triple("你们", "ni'men", 1120), Triple("他们", "ta'men", 1120),
            Triple("什么", "shen'me", 1150), Triple("怎么", "zen'me", 1140), Triple("怎么样", "zen'me'yang", 1120),
            Triple("为什么", "wei'shen'me", 1130), Triple("可以", "ke'yi", 1150), Triple("需要", "xu'yao", 1130),
            Triple("已经", "yi'jing", 1110), Triple("现在", "xian'zai", 1130), Triple("今天", "jin'tian", 1120),
            Triple("明天", "ming'tian", 1100), Triple("昨天", "zuo'tian", 1080), Triple("时间", "shi'jian", 1110),
            Triple("问题", "wen'ti", 1140), Triple("没有", "mei'you", 1140), Triple("不是", "bu'shi", 1120),
            Triple("就是", "jiu'shi", 1110), Triple("还是", "hai'shi", 1110), Triple("或者", "huo'zhe", 1090),
            Triple("如果", "ru'guo", 1110), Triple("因为", "yin'wei", 1100), Triple("所以", "suo'yi", 1100),
            Triple("但是", "dan'shi", 1110), Triple("而且", "er'qie", 1080), Triple("顺便", "shun'bian", 1090),
            Triple("一下", "yi'xia", 1120), Triple("一点", "yi'dian", 1110), Triple("一个", "yi'ge", 1130),
            Triple("这个", "zhe'ge", 1140), Triple("那个", "na'ge", 1110), Triple("这些", "zhe'xie", 1090),
            Triple("知道", "zhi'dao", 1110), Triple("觉得", "jue'de", 1100), Triple("希望", "xi'wang", 1090),
            Triple("处理", "chu'li", 1100), Triple("支持", "zhi'chi", 1100), Triple("使用", "shi'yong", 1100),
            Triple("系统", "xi'tong", 1110), Triple("数据", "shu'ju", 1110), Triple("模型", "mo'xing", 1110),
            Triple("方案", "fang'an", 1120), Triple("分析", "fen'xi", 1100), Triple("生成", "sheng'cheng", 1100),
            Triple("详细", "xiang'xi", 1090), Triple("清晰", "qing'xi", 1080), Triple("完整", "wan'zheng", 1090),
            Triple("直接", "zhi'jie", 1090), Triple("自动", "zi'dong", 1090), Triple("你好", "ni'hao", 1100),
            Triple("谢谢", "xie'xie", 1100), Triple("麻烦", "ma'fan", 1070), Triple("总结", "zong'jie", 1090),
            Triple("对比", "dui'bi", 1080), Triple("步骤", "bu'zhou", 1090), Triple("输出", "shu'chu", 1090),
            Triple("效果", "xiao'guo", 1080), Triple("风格", "feng'ge", 1090), Triple("画面", "hua'mian", 1080),
        )

        private val VALID_SYLLABLE_PREFIXES: Set<String> by lazy {
            val set = HashSet<String>(512)
            for (syl in SYLLABLE_CHARS.keys) {
                for (i in 1..syl.length) {
                    set.add(syl.substring(0, i))
                }
            }
            set
        }

        private val PHRASE_TABLE: List<PhraseEntry> by lazy {
            RAW_PHRASES.map { (word, spaced, weight) ->
                val parts = spaced.split("'")
                val compact = parts.joinToString("")
                val inits = parts.mapNotNull { it.firstOrNull() }.joinToString("")
                PhraseEntry(
                    word = word,
                    pinyinSpaced = spaced,
                    pinyinCompact = compact,
                    initials = inits,
                    t9Digits = pinyinToT9Digits(compact),
                    t9Initials = pinyinToT9Digits(inits),
                    weight = weight,
                )
            }
        }

        private val PHRASE_BY_EXACT_SYLLABLES: Map<String, List<PhraseEntry>> by lazy {
            PHRASE_TABLE.groupBy { it.pinyinSpaced }
                .mapValues { (_, list) -> list.sortedByDescending { it.weight } }
        }

        private val T9_EXACT_SYLLABLE_INDEX: Map<String, List<String>> by lazy {
            val map = HashMap<String, MutableList<String>>()
            for (syl in SYLLABLE_CHARS.keys) {
                val digits = pinyinToT9Digits(syl)
                map.getOrPut(digits) { ArrayList() }.add(syl)
            }
            // Sort syllables on identical T9 digits by character pool richness
            for (list in map.values) {
                list.sortByDescending { SYLLABLE_CHARS[it]?.length ?: 0 }
            }
            map
        }

        private val T9_PREFIX_SYLLABLE_INDEX: Map<String, List<String>> by lazy {
            val map = HashMap<String, MutableList<String>>()
            for (syl in SYLLABLE_CHARS.keys) {
                val digits = pinyinToT9Digits(syl)
                for (len in 1..minOf(4, digits.length)) {
                    val p = digits.substring(0, len)
                    val list = map.getOrPut(p) { ArrayList() }
                    if (!list.contains(syl)) list.add(syl)
                }
            }
            map
        }
    }
}
