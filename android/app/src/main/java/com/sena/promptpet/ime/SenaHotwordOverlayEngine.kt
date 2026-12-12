package com.sena.promptpet.ime

import java.io.File
import java.io.FileOutputStream
import java.nio.charset.Charset
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.concurrent.atomic.AtomicLong
import java.util.zip.CRC32
import kotlin.math.ln
import kotlin.math.pow
import kotlin.math.roundToInt

enum class HotwordTier(val wireCode: String) {
    EVERGREEN_COLLOQUIAL("evergreen"),
    TRENDING_BURST("burst");

    companion object {
        fun fromWire(raw: String): HotwordTier =
            if (raw.trim().equals("burst", ignoreCase = true)) TRENDING_BURST else EVERGREEN_COLLOQUIAL
    }
}

enum class HotwordAdmissionRejectReason {
    INVALID_WORD_LENGTH,
    NON_STANDARD_SIMPLIFIED_CJK,
    SENSITIVE_OR_PRIVACY_PATTERN,
    SPAM_REPETITION_NOISE,
    INVALID_PINYIN_SYLLABLES,
    LOW_COHESION_PMI,
    INSUFFICIENT_DEVICE_K_ANONYMITY,
}

data class HotwordAdmissionResult(
    val accepted: Boolean,
    val entry: HotwordEntry? = null,
    val rejectReason: HotwordAdmissionRejectReason? = null,
)

data class HotwordEntry(
    val word: String,
    val spacedPinyin: String,
    val compactPinyin: String,
    val initials: String,
    val t9Digits: String,
    val tier: HotwordTier,
    val longTermFreq: Int,
    val burstScore: Int,
    val pmiScore: Int,
    val supportDevices: Int,
    val publishedAtMs: Long,
    val primaryScene: ImeHostScene,
)

data class HotwordScoredHit(
    val entry: HotwordEntry,
    val dynamicWeight: Int,
    val sceneMultiplier: Double,
    val ctrMultiplier: Double,
    val isTrendingBurst: Boolean,
)

enum class HotwordPatchApplyStatus {
    APPLIED_OK,
    REJECTED_OVERSIZE,
    REJECTED_BAD_HEADER_OR_CRC,
    REJECTED_EMPTY_VALID_ENTRIES,
}

/**
 * Pure-JVM, lock-free-read Runtime Hotword Overlay, Anti-Pollution Gate & On-Device CTR/Decay Engine (v8).
 *
 * Product & Architecture Decisions Implemented:
 * 1. **Zero Base-Lexicon Rebuild**: Mounts over the 146k read-only v3 lexicon via atomic `@Volatile` snapshot swap.
 * 2. **Four Hard Anti-Pollution Gates**:
 *    - Length & Script Gate: `2..6` simplified CJK chars only (never pollutes 3-tier single-char table with Traditional/vulgar chars).
 *    - Cohesion & K-Anonymity Gate: `pmiScore >= 55` (blocks stop-word junk like `的了`) and `supportDevices >= 500` on OTA packs.
 *    - Dual-Track Exponential Decay: `tau_long = 180d` (evergreen) + `tau_short = 7d` (trending burst auto-fades in 2~4 weeks).
 *    - Core Homophone `Slot-1` Lock ("热词不夺魁"): Unconfirmed `TRENDING_BURST` words colliding with core base words
 *      (`baseLexWeight >= 5200`) are capped at `Slot 2/3` so blind Spacebar commits never regress.
 * 3. **100% On-Device Privacy-Preserving CTR & 3s Rollback**: Zero keystroke cloud upload; local Bayesian CTR + 3s Backspace
 *    penalty automatically hibernates ignored/annoying hotwords, strictly frozen during incognito/password sessions.
 * 4. **CRC32 Dual-File Atomic OTA Patch (`<= 256 KB` / `<= 2,000` entries) + Instant Poison-Pack Rollback**.
 */
class SenaHotwordOverlayEngine(
    private val primaryPatchFile: File? = null,
    private val backupPatchFile: File? = primaryPatchFile?.let { File(it.parentFile, it.name + ".bak") },
    defaultAnchorNowMs: Long = System.currentTimeMillis(),
) {
    private data class LocalCtrStat(
        var impressions: Int = 0,
        var commits: Int = 0,
        var rollback3s: Int = 0,
    )

    data class PackSnapshot(
        val packVersion: String,
        val source: String,
        val publishedAtMs: Long,
        val entries: List<HotwordEntry>,
        val byExactSpaced: Map<String, List<HotwordEntry>>,
        val byCompact: Map<String, List<HotwordEntry>>,
        val byInitialsOrPrefix: Map<String, List<HotwordEntry>>,
        val byT9Digits: Map<String, List<HotwordEntry>>,
        val byT9Initials: Map<String, List<HotwordEntry>>,
        val byWord: Map<String, HotwordEntry>,
    )

    @Volatile
    private var activePack: PackSnapshot = buildSnapshotFromEntries(
        packVersion = BUILTIN_PACK_VERSION,
        source = "BUILTIN_BASELINE",
        publishedAtMs = defaultAnchorNowMs,
        rawEntries = buildBuiltinEntries(defaultAnchorNowMs),
    )

    private val ctrLock = Any()
    private val localCtrMap = HashMap<String, LocalCtrStat>(128)
    private val revCounter = AtomicLong(1L)

    @Volatile
    private var lastCommittedHotword: String? = null

    @Volatile
    private var lastCommittedAtMs: Long = 0L

    val mutationVersion: Long
        get() = revCounter.get()

    val packVersion: String
        get() = activePack.packVersion

    val packSource: String
        get() = activePack.source

    val activeEntryCount: Int
        get() = activePack.entries.size

    fun snapshot(): PackSnapshot = activePack

    /**
     * Evaluates effective dynamic hotword weight `W_dyn(w, t) * lambda_scene(w, s) * Q_ctr(w)` at [nowMs].
     * Returns `null` if the hotword has decayed below active threshold or hibernated due to poor local CTR / rollbacks.
     */
    fun evaluateEntry(
        entry: HotwordEntry,
        activeScene: ImeHostScene,
        nowMs: Long,
    ): HotwordScoredHit? {
        val elapsedMs = (nowMs - entry.publishedAtMs).coerceAtLeast(0L)
        val elapsedDays = elapsedMs.toDouble() / MILLIS_PER_DAY

        val longDecay = 2.0.pow(-elapsedDays / TAU_LONG_DAYS)
        val shortDecay = 2.0.pow(-elapsedDays / TAU_SHORT_DAYS)

        val longPart = if (entry.longTermFreq > 0) ALPHA_LONG * ln(1.0 + entry.longTermFreq.toDouble()) * longDecay else 0.0
        val shortPart = if (entry.burstScore > 0) BETA_SHORT * ln(1.0 + entry.burstScore.toDouble()) * shortDecay else 0.0
        val rawDyn = longPart + shortPart

        // Expired trending burst words automatically fade out once their burst energy decays away
        val minGate = if (entry.tier == HotwordTier.TRENDING_BURST) MIN_ACTIVE_BURST_RAW_WEIGHT else MIN_ACTIVE_EVERGREEN_RAW_WEIGHT
        if (rawDyn < minGate) return null

        val sceneMult = computeSceneMultiplier(entry, activeScene)
        val ctrMult = computeLocalCtrMultiplier(entry.word)
        if (ctrMult <= 0.05) return null

        val effectiveWeight = (rawDyn * sceneMult * ctrMult).roundToInt().coerceIn(400, MAX_HOTWORD_EFFECTIVE_WEIGHT)
        if (effectiveWeight < MIN_EFFECTIVE_WEIGHT_AFTER_SCENE) return null

        return HotwordScoredHit(
            entry = entry,
            dynamicWeight = effectiveWeight,
            sceneMultiplier = sceneMult,
            ctrMultiplier = ctrMult,
            isTrendingBurst = entry.tier == HotwordTier.TRENDING_BURST,
        )
    }

    fun matchExactSpaced(
        spacedPinyin: String,
        activeScene: ImeHostScene,
        nowMs: Long,
    ): List<HotwordScoredHit> {
        val list = activePack.byExactSpaced[spacedPinyin] ?: return emptyList()
        return scoreAndSort(list, activeScene, nowMs)
    }

    fun matchCompact(
        compactPinyin: String,
        activeScene: ImeHostScene,
        nowMs: Long,
    ): List<HotwordScoredHit> {
        val list = activePack.byCompact[compactPinyin] ?: return emptyList()
        return scoreAndSort(list, activeScene, nowMs)
    }

    fun matchJianpinOrPrefix(
        initialsQuery: String,
        activeScene: ImeHostScene,
        nowMs: Long,
    ): List<HotwordScoredHit> {
        val list = activePack.byInitialsOrPrefix[initialsQuery] ?: return emptyList()
        return scoreAndSort(list, activeScene, nowMs)
    }

    fun matchStrictCompactPrefixes(
        queryCompact: String,
        expectedWordLen: Int,
        activeScene: ImeHostScene,
        nowMs: Long,
        maxMissingChars: Int = 8,
    ): List<Pair<HotwordScoredHit, Int>> {
        val qLen = queryCompact.length
        if (qLen < 3) return emptyList()
        val snap = activePack
        val out = ArrayList<Pair<HotwordScoredHit, Int>>(6)
        for (entry in snap.entries) {
            val missing = entry.compactPinyin.length - qLen
            if (missing !in 1..maxMissingChars || !entry.compactPinyin.startsWith(queryCompact)) continue
            val scored = evaluateEntry(entry, activeScene, nowMs) ?: continue
            val extraChars = (entry.word.length - expectedWordLen).coerceAtLeast(0)
            val prefixScore = scored.dynamicWeight + 950 - missing * 350 - extraChars * 280
            if (prefixScore > 400) {
                out.add(scored to prefixScore)
            }
        }
        if (out.size > 1) {
            out.sortByDescending { it.second }
        }
        return out
    }

    fun matchT9Digits(
        cleanDigits: String,
        activeScene: ImeHostScene,
        nowMs: Long,
    ): List<HotwordScoredHit> {
        val list = activePack.byT9Digits[cleanDigits] ?: return emptyList()
        return scoreAndSort(list, activeScene, nowMs)
    }

    fun matchT9Initials(
        cleanDigits: String,
        activeScene: ImeHostScene,
        nowMs: Long,
    ): List<HotwordScoredHit> {
        val list = activePack.byT9Initials[cleanDigits] ?: return emptyList()
        return scoreAndSort(list, activeScene, nowMs)
    }

    fun matchStrictT9Prefixes(
        cleanDigits: String,
        activeScene: ImeHostScene,
        nowMs: Long,
        maxMissingDigits: Int = 8,
    ): List<Pair<HotwordScoredHit, Int>> {
        val dLen = cleanDigits.length
        if (dLen < 3) return emptyList()
        val snap = activePack
        val out = ArrayList<Pair<HotwordScoredHit, Int>>(6)
        for (entry in snap.entries) {
            val missing = entry.t9Digits.length - dLen
            if (missing !in 1..maxMissingDigits || !entry.t9Digits.startsWith(cleanDigits)) continue
            val scored = evaluateEntry(entry, activeScene, nowMs) ?: continue
            val prefixScore = scored.dynamicWeight + 600 - missing * 260
            if (prefixScore > 400) {
                out.add(scored to prefixScore)
            }
        }
        if (out.size > 1) {
            out.sortByDescending { it.second }
        }
        return out
    }

    /**
     * Core Homophone `Slot-1` Lock ("热词不夺魁"):
     * Returns `true` when [word] is an unconfirmed `TRENDING_BURST` hotword colliding with a high-frequency
     * core vocabulary word (`maxBaseLexExactWeight >= CORE_HOMOPHONE_PROTECT_WEIGHT`), requiring it to yield `Slot-1`
     * and take `Slot-2` instead.
     */
    fun shouldYieldSlot1ToCoreHomophone(
        word: String,
        maxBaseLexExactWeight: Int,
        userPersonalBoost: Int,
    ): Boolean {
        if (maxBaseLexExactWeight < CORE_HOMOPHONE_PROTECT_WEIGHT) return false
        if (userPersonalBoost > 0 || hasUserConfirmedHotword(word)) return false
        val entry = activePack.byWord[word] ?: return false
        return entry.tier == HotwordTier.TRENDING_BURST
    }

    fun hasUserConfirmedHotword(word: String): Boolean = synchronized(ctrLock) {
        val st = localCtrMap[word] ?: return false
        st.commits > 0 && st.commits > st.rollback3s
    }

    /**
     * Records on-device first-screen impressions & selection commit (strictly skipped when [incognitoReadOnly] is true).
     * Tracks ONLY registered hotword entries — never logs arbitrary user text!
     */
    fun recordFirstScreenFeedback(
        firstScreenWords: List<String>,
        chosenWord: String,
        incognitoReadOnly: Boolean,
        nowMs: Long,
    ) {
        if (incognitoReadOnly) return
        val snap = activePack
        var committedHotword: String? = null
        var mutated = false
        synchronized(ctrLock) {
            for (w in firstScreenWords) {
                if (snap.byWord.containsKey(w)) {
                    val st = localCtrMap.getOrPut(w) { LocalCtrStat() }
                    st.impressions = (st.impressions + 1).coerceAtMost(10_000)
                    mutated = true
                }
            }
            if (snap.byWord.containsKey(chosenWord)) {
                val st = localCtrMap.getOrPut(chosenWord) { LocalCtrStat() }
                st.commits = (st.commits + 1).coerceAtMost(10_000)
                committedHotword = chosenWord
                mutated = true
            }
        }
        if (mutated) revCounter.incrementAndGet()
        if (committedHotword != null) {
            lastCommittedHotword = committedHotword
            lastCommittedAtMs = nowMs
        } else {
            lastCommittedHotword = null
        }
    }

    /**
     * Records 3-second Backspace negative feedback on a just-committed hotword.
     */
    fun recordImmediateBackspaceRollback(incognitoReadOnly: Boolean, nowMs: Long): Boolean {
        if (incognitoReadOnly) return false
        val prevWord = lastCommittedHotword ?: return false
        val dt = nowMs - lastCommittedAtMs
        lastCommittedHotword = null
        if (dt !in 0L..ROLLBACK_WINDOW_MS) return false
        synchronized(ctrLock) {
            val st = localCtrMap.getOrPut(prevWord) { LocalCtrStat() }
            if (st.commits > 0) st.commits--
            st.rollback3s = (st.rollback3s + 1).coerceAtMost(1_000)
        }
        revCounter.incrementAndGet()
        return true
    }

    /**
     * Atomically validates, persists (optional dual-file CRC32), and hot-swaps an OTA hotword TSV patch
     * (`<= 256 KB`, `<= 2,000` entries) without touching the 146k base lexicon.
     *
     * Format:
     * Header: `SENA_HOTWORD_V1|<version>|<publishedAtMs>|<crc32Hex>|<lineCount>`
     * Rows:   `H\t<word>\t<spacedPinyin>\t<tier:evergreen|burst>\t<longFreq>\t<burstScore>\t<pmi>\t<devices>\t<scene>`
     */
    fun applyHotPatchPayload(
        rawPayload: String,
        minKAnonymity: Int = DEFAULT_OTA_MIN_K_ANONYMITY,
        persistToDisk: Boolean = true,
    ): HotwordPatchApplyStatus {
        val bytes = rawPayload.toByteArray(StandardCharsets.UTF_8)
        if (bytes.size > MAX_OTA_PATCH_BYTES) {
            return HotwordPatchApplyStatus.REJECTED_OVERSIZE
        }
        val nlIdx = rawPayload.indexOf('\n')
        if (nlIdx <= 0) return HotwordPatchApplyStatus.REJECTED_BAD_HEADER_OR_CRC
        val header = rawPayload.substring(0, nlIdx).trim()
        val body = rawPayload.substring(nlIdx + 1)

        val hParts = header.split('|')
        if (hParts.size != 5 || hParts[0] != PATCH_MAGIC_HEADER) {
            return HotwordPatchApplyStatus.REJECTED_BAD_HEADER_OR_CRC
        }
        val version = hParts[1].trim().ifEmpty { return HotwordPatchApplyStatus.REJECTED_BAD_HEADER_OR_CRC }
        val pubMs = hParts[2].trim().toLongOrNull() ?: return HotwordPatchApplyStatus.REJECTED_BAD_HEADER_OR_CRC
        val expectedCrcHex = hParts[3].trim().lowercase(Locale.ROOT)
        val declaredCount = hParts[4].trim().toIntOrNull() ?: return HotwordPatchApplyStatus.REJECTED_BAD_HEADER_OR_CRC
        if (declaredCount !in 1..MAX_OTA_ENTRIES) {
            return HotwordPatchApplyStatus.REJECTED_OVERSIZE
        }

        val actualCrcHex = computeCrc32Hex(body)
        if (actualCrcHex != expectedCrcHex) {
            return HotwordPatchApplyStatus.REJECTED_BAD_HEADER_OR_CRC
        }

        val accepted = ArrayList<HotwordEntry>(minOf(declaredCount + 80, MAX_OTA_ENTRIES + 80))
        val seenWords = HashSet<String>(declaredCount + 80)

        for (rawLine in body.lineSequence()) {
            val line = rawLine.trim()
            if (line.isEmpty() || line.startsWith("#")) continue
            if (!line.startsWith("H\t")) continue
            val cols = line.split('\t')
            if (cols.size < 9) continue
            val adm = validateAdmission(
                word = cols[1],
                spacedPinyin = cols[2],
                tier = HotwordTier.fromWire(cols[3]),
                longTermFreq = cols[4].toIntOrNull() ?: 0,
                burstScore = cols[5].toIntOrNull() ?: 0,
                pmiScore = cols[6].toIntOrNull() ?: 0,
                supportDevices = cols[7].toIntOrNull() ?: 0,
                publishedAtMs = pubMs,
                primaryScene = parseSceneWire(cols[8]),
                minKAnonymity = minKAnonymity,
            )
            if (adm.accepted && adm.entry != null && seenWords.add(adm.entry.word)) {
                accepted.add(adm.entry)
                if (accepted.size >= MAX_OTA_ENTRIES) break
            }
        }

        if (accepted.isEmpty()) {
            return HotwordPatchApplyStatus.REJECTED_EMPTY_VALID_ENTRIES
        }

        // Merge non-conflicting built-in baseline evergreen entries underneath the OTA entries
        for (base in buildBuiltinEntries(pubMs)) {
            if (seenWords.add(base.word)) {
                accepted.add(base)
            }
        }

        if (persistToDisk && primaryPatchFile != null) {
            writePatchFileAtomically(primaryPatchFile, backupPatchFile, rawPayload)
        }

        activePack = buildSnapshotFromEntries(
            packVersion = version,
            source = "OTA_ATOMIC_PATCH",
            publishedAtMs = pubMs,
            rawEntries = accepted,
        )
        revCounter.incrementAndGet()
        return HotwordPatchApplyStatus.APPLIED_OK
    }

    /**
     * Loads persisted OTA hotword patch from disk with automatic `.bak` self-healing;
     * falls back to built-in baseline on corruption.
     */
    fun loadFromDiskWithSelfHealing(fallbackAnchorNowMs: Long = DEFAULT_BUILTIN_PUBLISHED_AT_MS): String {
        val pFile = primaryPatchFile
        val bFile = backupPatchFile
        if (pFile != null && pFile.isFile) {
            val payload = runCatching { pFile.readText(StandardCharsets.UTF_8) }.getOrNull()
            if (payload != null && applyHotPatchPayload(payload, persistToDisk = false) == HotwordPatchApplyStatus.APPLIED_OK) {
                return "PRIMARY_OTA_OK"
            }
            runCatching { pFile.delete() }
        }
        if (bFile != null && bFile.isFile) {
            val bakPayload = runCatching { bFile.readText(StandardCharsets.UTF_8) }.getOrNull()
            if (bakPayload != null && applyHotPatchPayload(bakPayload, persistToDisk = true) == HotwordPatchApplyStatus.APPLIED_OK) {
                return "RECOVERED_FROM_BACKUP"
            }
            runCatching { bFile.delete() }
        }
        rollbackToBuiltinPack(fallbackAnchorNowMs)
        return "BUILTIN_BASELINE"
    }

    /**
     * Instant 1-call poison-pack rollback to verified built-in baseline.
     */
    fun rollbackToBuiltinPack(anchorNowMs: Long = DEFAULT_BUILTIN_PUBLISHED_AT_MS) {
        runCatching { primaryPatchFile?.delete() }
        runCatching { backupPatchFile?.delete() }
        activePack = buildSnapshotFromEntries(
            packVersion = BUILTIN_PACK_VERSION,
            source = "FALLBACK_ROLLBACK",
            publishedAtMs = anchorNowMs,
            rawEntries = buildBuiltinEntries(anchorNowMs),
        )
        revCounter.incrementAndGet()
    }

    fun healthSummary(): String {
        val snap = activePack
        val trackedCtr = synchronized(ctrLock) { localCtrMap.size }
        return "hotwordPack=${snap.packVersion} (${snap.source}), entries=${snap.entries.size}, localCtrTracked=$trackedCtr"
    }

    private fun scoreAndSort(
        entries: List<HotwordEntry>,
        activeScene: ImeHostScene,
        nowMs: Long,
    ): List<HotwordScoredHit> {
        if (entries.isEmpty()) return emptyList()
        val out = ArrayList<HotwordScoredHit>(entries.size)
        for (e in entries) {
            val hit = evaluateEntry(e, activeScene, nowMs)
            if (hit != null) out.add(hit)
        }
        if (out.size > 1) {
            out.sortByDescending { it.dynamicWeight }
        }
        return out
    }

    private fun computeSceneMultiplier(entry: HotwordEntry, activeScene: ImeHostScene): Double {
        if (entry.tier == HotwordTier.TRENDING_BURST && entry.primaryScene == ImeHostScene.IM_SOCIAL) {
            return when (activeScene) {
                ImeHostScene.IM_SOCIAL -> 1.18
                ImeHostScene.GENERAL, ImeHostScene.SEARCH_ECOMMERCE -> 0.86
                // Suppress internet memes/slang strongly in formal workplace, AI prompt, code, & address forms!
                ImeHostScene.WORK_OFFICE, ImeHostScene.CODE_NOTES, ImeHostScene.AI_PROMPT, ImeHostScene.ADDRESS_FORM -> 0.22
            }
        }
        if (entry.primaryScene == ImeHostScene.GENERAL) return 1.00
        if (activeScene == entry.primaryScene) return 1.28
        val crossCompatible = (entry.primaryScene == ImeHostScene.AI_PROMPT &&
            (activeScene == ImeHostScene.CODE_NOTES || activeScene == ImeHostScene.WORK_OFFICE)) ||
            (entry.primaryScene == ImeHostScene.WORK_OFFICE && activeScene == ImeHostScene.AI_PROMPT) ||
            (entry.primaryScene == ImeHostScene.CODE_NOTES && activeScene == ImeHostScene.AI_PROMPT)
        if (crossCompatible) return 1.08
        return if (activeScene == ImeHostScene.GENERAL) 0.94 else 0.78
    }

    private fun computeLocalCtrMultiplier(word: String): Double = synchronized(ctrLock) {
        val st = localCtrMap[word] ?: return 1.00
        // Repeated 3s backspace rollbacks or >= 10 ignored first-screen impressions -> hibernate locally!
        if (st.rollback3s >= 2 && st.rollback3s > st.commits) return 0.0
        if (st.impressions >= 10 && st.commits == 0) return 0.0

        val smoothedCtr = (st.commits.toDouble() + BAYESIAN_KAPPA * BAYESIAN_PRIOR_P0) /
            (st.impressions.coerceAtLeast(st.commits).toDouble() + BAYESIAN_KAPPA)
        val rollbackPen = ROLLBACK_GAMMA * (st.rollback3s.toDouble() / (st.commits.toDouble() + 1.0))
        val quality = (smoothedCtr - rollbackPen).coerceAtLeast(0.0)
        // Normalize around prior p0=0.25 -> 1.00, bounded to [0.35, 1.35] when not hibernated
        val ratio = quality / BAYESIAN_PRIOR_P0
        if (ratio <= 0.12 && (st.impressions >= 6 || st.rollback3s >= 1)) 0.0 else ratio.coerceIn(0.45, 1.35)
    }

    companion object {
        const val PATCH_MAGIC_HEADER = "SENA_HOTWORD_V1"
        const val BUILTIN_PACK_VERSION = "builtin-2026.12-v8"
        const val DEFAULT_BUILTIN_PUBLISHED_AT_MS = 1_796_947_200_000L // 2026-12-11T00:00:00Z baseline anchor
        const val MAX_OTA_PATCH_BYTES = 256 * 1024
        const val MAX_OTA_ENTRIES = 2_000
        const val DEFAULT_OTA_MIN_K_ANONYMITY = 500
        const val MIN_ADMISSION_PMI = 55
        const val CORE_HOMOPHONE_PROTECT_WEIGHT = 5_200
        const val ROLLBACK_WINDOW_MS = 3_000L

        private const val MILLIS_PER_DAY = 86_400_000.0
        private const val TAU_LONG_DAYS = 180.0
        private const val TAU_SHORT_DAYS = 7.0
        private const val ALPHA_LONG = 620.0
        private const val BETA_SHORT = 340.0
        private const val MIN_ACTIVE_BURST_RAW_WEIGHT = 2_100.0
        private const val MIN_ACTIVE_EVERGREEN_RAW_WEIGHT = 1_800.0
        private const val MIN_EFFECTIVE_WEIGHT_AFTER_SCENE = 1_150
        private const val MAX_HOTWORD_EFFECTIVE_WEIGHT = 6_850

        private const val BAYESIAN_KAPPA = 6.0
        private const val BAYESIAN_PRIOR_P0 = 0.25
        private const val ROLLBACK_GAMMA = 0.32

        private val STOP_PARTICLE_CHARS = setOf('的', '了', '呢', '吗', '吧', '啊', '哦', '嘛', '呀', '啦', '呗')

        private val GB2312_CHARSET: Charset? = runCatching { Charset.forName("GB2312") }.getOrNull()

        private const val FORBIDDEN_TRADITIONAL_OR_NOISE_CHARS =
            "屄屌肏尻婊嫖娼淫秽赌博毒品枪支弹药扌氵艹宀辶钅纟讠阝饣忄牜犭礻衤顯愛幫繃敗擺體題護戶滬國會發電開關見長車東馬門書學語認讓議訊記討許設訪證評識訴診詞詔譯試詩話詣誇誌語誠誤說課調談請諸諾讀變龍龜鬱憂響臟麵點黨齊"

        private fun isStandardSimplifiedHotwordChar(ch: Char): Boolean {
            if (ch !in '\u4E00'..'\u9FFF') return false
            if (FORBIDDEN_TRADITIONAL_OR_NOISE_CHARS.indexOf(ch) >= 0) return false
            val cs = GB2312_CHARSET ?: return true
            return runCatching { cs.newEncoder().canEncode(ch) }.getOrDefault(true)
        }

        private val BLACKLIST_SUBSTRINGS = listOf(
            "博彩", "裸聊", "代孕", "外挂", "刷单", "跑分", "洗钱", "约炮", "威信同号", "加微",
        )

        private val VALID_MANDARIN_SYLLABLES: Set<String> = setOf(
            "a", "ai", "an", "ang", "ao",
            "ba", "bai", "ban", "bang", "bao", "bei", "ben", "beng", "bi", "bian", "biao", "bie", "bin", "bing", "bo", "bu",
            "ca", "cai", "can", "cang", "cao", "ce", "cen", "ceng", "cha", "chai", "chan", "chang", "chao", "che", "chen", "cheng", "chi", "chong", "chou", "chu", "chua", "chuai", "chuan", "chuang", "chui", "chun", "chuo", "ci", "cong", "cou", "cu", "cuan", "cui", "cun", "cuo",
            "da", "dai", "dan", "dang", "dao", "de", "dei", "den", "deng", "di", "dia", "dian", "diao", "die", "ding", "diu", "dong", "dou", "du", "duan", "dui", "dun", "duo",
            "e", "ei", "en", "eng", "er",
            "fa", "fan", "fang", "fei", "fen", "feng", "fiao", "fo", "fou", "fu",
            "ga", "gai", "gan", "gang", "gao", "ge", "gei", "gen", "geng", "gong", "gou", "gu", "gua", "guai", "guan", "guang", "gui", "gun", "guo",
            "ha", "hai", "han", "hang", "hao", "he", "hei", "hen", "heng", "hong", "hou", "hu", "hua", "huai", "huan", "huang", "hui", "hun", "huo",
            "ji", "jia", "jian", "jiang", "jiao", "jie", "jin", "jing", "jiong", "jiu", "ju", "juan", "jue", "jun",
            "ka", "kai", "kan", "kang", "kao", "ke", "kei", "ken", "keng", "kong", "kou", "ku", "kua", "kuai", "kuan", "kuang", "kui", "kun", "kuo",
            "la", "lai", "lan", "lang", "lao", "le", "lei", "leng", "li", "lia", "lian", "liang", "liao", "lie", "lin", "ling", "liu", "lo", "long", "lou", "lu", "luan", "lue", "lun", "luo", "lv", "lve",
            "ma", "mai", "man", "mang", "mao", "me", "mei", "men", "meng", "mi", "mian", "miao", "mie", "min", "ming", "miu", "mo", "mou", "mu",
            "na", "nai", "nan", "nang", "nao", "ne", "nei", "nen", "neng", "ni", "nian", "niang", "niao", "nie", "nin", "ning", "niu", "nong", "nou", "nu", "nuan", "nue", "nuo", "nv", "nve",
            "o", "ou",
            "pa", "pai", "pan", "pang", "pao", "pei", "pen", "peng", "pi", "pian", "piao", "pie", "pin", "ping", "po", "pou", "pu",
            "qi", "qia", "qian", "qiang", "qiao", "qie", "qin", "qing", "qiong", "qiu", "qu", "quan", "que", "qun",
            "ran", "rang", "rao", "re", "ren", "reng", "ri", "rong", "rou", "ru", "rua", "ruan", "rui", "run", "ruo",
            "sa", "sai", "san", "sang", "sao", "se", "sen", "seng", "sha", "shai", "shan", "shang", "shao", "she", "shei", "shen", "sheng", "shi", "shou", "shu", "shua", "shuai", "shuan", "shuang", "shui", "shun", "shuo", "si", "song", "sou", "su", "suan", "sui", "sun", "suo",
            "ta", "tai", "tan", "tang", "tao", "te", "tei", "teng", "ti", "tian", "tiao", "tie", "ting", "tong", "tou", "tu", "tuan", "tui", "tun", "tuo",
            "wa", "wai", "wan", "wang", "wei", "wen", "weng", "wo", "wu",
            "xi", "xia", "xian", "xiang", "xiao", "xie", "xin", "xing", "xiong", "xiu", "xu", "xuan", "xue", "xun",
            "ya", "yan", "yang", "yao", "ye", "yi", "yin", "ying", "yo", "yong", "you", "yu", "yuan", "yue", "yun",
            "za", "zai", "zan", "zang", "zao", "ze", "zei", "zen", "zeng", "zha", "zhai", "zhan", "zhang", "zhao", "zhe", "zhei", "zhen", "zheng", "zhi", "zhong", "zhou", "zhu", "zhua", "zhuai", "zhuan", "zhuang", "zhui", "zhun", "zhuo", "zi", "zong", "zou", "zu", "zuan", "zui", "zun", "zuo",
        )

        /**
         * Deterministic 4-Gate Hotword Admission Validator.
         */
        fun validateAdmission(
            word: String,
            spacedPinyin: String,
            tier: HotwordTier,
            longTermFreq: Int,
            burstScore: Int,
            pmiScore: Int,
            supportDevices: Int,
            publishedAtMs: Long,
            primaryScene: ImeHostScene,
            minKAnonymity: Int = DEFAULT_OTA_MIN_K_ANONYMITY,
        ): HotwordAdmissionResult {
            val w = word.trim()
            if (ImePrivacyAndSceneGuard.containsSensitivePattern(w) || BLACKLIST_SUBSTRINGS.any { w.contains(it) }) {
                return HotwordAdmissionResult(false, rejectReason = HotwordAdmissionRejectReason.SENSITIVE_OR_PRIVACY_PATTERN)
            }
            if (w.length !in 2..6) {
                return HotwordAdmissionResult(false, rejectReason = HotwordAdmissionRejectReason.INVALID_WORD_LENGTH)
            }
            for (ch in w) {
                if (!isStandardSimplifiedHotwordChar(ch)) {
                    return HotwordAdmissionResult(false, rejectReason = HotwordAdmissionRejectReason.NON_STANDARD_SIMPLIFIED_CJK)
                }
            }
            // Reject >= 4 identical consecutive characters or pure stop-particle combinations
            var streak = 1
            for (i in 1 until w.length) {
                if (w[i] == w[i - 1]) {
                    streak++
                    if (streak >= 4) {
                        return HotwordAdmissionResult(false, rejectReason = HotwordAdmissionRejectReason.SPAM_REPETITION_NOISE)
                    }
                } else {
                    streak = 1
                }
            }
            if (w.all { it in STOP_PARTICLE_CHARS } || pmiScore < MIN_ADMISSION_PMI) {
                return HotwordAdmissionResult(false, rejectReason = HotwordAdmissionRejectReason.LOW_COHESION_PMI)
            }
            if (supportDevices < minKAnonymity) {
                return HotwordAdmissionResult(false, rejectReason = HotwordAdmissionRejectReason.INSUFFICIENT_DEVICE_K_ANONYMITY)
            }

            val normPy = spacedPinyin.trim().lowercase(Locale.ROOT)
            val syls = normPy.split("'")
            if (syls.size != w.length || syls.any { it !in VALID_MANDARIN_SYLLABLES }) {
                return HotwordAdmissionResult(false, rejectReason = HotwordAdmissionRejectReason.INVALID_PINYIN_SYLLABLES)
            }

            val compact = syls.joinToString("")
            val inits = syls.map { it[0] }.joinToString("")
            val t9 = SenaPinyinImeEngine.pinyinToT9Digits(compact)
            return HotwordAdmissionResult(
                accepted = true,
                entry = HotwordEntry(
                    word = w,
                    spacedPinyin = normPy,
                    compactPinyin = compact,
                    initials = inits,
                    t9Digits = t9,
                    tier = tier,
                    longTermFreq = longTermFreq.coerceAtLeast(0),
                    burstScore = burstScore.coerceAtLeast(0),
                    pmiScore = pmiScore.coerceIn(0, 100),
                    supportDevices = supportDevices,
                    publishedAtMs = publishedAtMs,
                    primaryScene = primaryScene,
                ),
            )
        }

        fun buildSignedPatchPayload(
            version: String,
            publishedAtMs: Long,
            tsvBodyLines: List<String>,
        ): String {
            val cleanLines = tsvBodyLines.map { it.trim() }.filter { it.isNotEmpty() }
            val body = cleanLines.joinToString("\n") + "\n"
            val crcHex = computeCrc32Hex(body)
            val header = "$PATCH_MAGIC_HEADER|$version|$publishedAtMs|$crcHex|${cleanLines.size}"
            return "$header\n$body"
        }

        internal fun computeCrc32Hex(text: String): String {
            val crc = CRC32()
            val bytes = text.toByteArray(StandardCharsets.UTF_8)
            crc.update(bytes, 0, bytes.size)
            return java.lang.Long.toHexString(crc.value).lowercase(Locale.ROOT)
        }

        private fun parseSceneWire(raw: String): ImeHostScene = when (raw.trim().uppercase(Locale.ROOT)) {
            "AI_PROMPT", "AI" -> ImeHostScene.AI_PROMPT
            "IM_SOCIAL", "IM" -> ImeHostScene.IM_SOCIAL
            "WORK_OFFICE", "WORK" -> ImeHostScene.WORK_OFFICE
            "SEARCH_ECOMMERCE", "SEARCH" -> ImeHostScene.SEARCH_ECOMMERCE
            "ADDRESS_FORM", "ADDRESS" -> ImeHostScene.ADDRESS_FORM
            "CODE_NOTES", "CODE" -> ImeHostScene.CODE_NOTES
            else -> ImeHostScene.GENERAL
        }

        private fun writePatchFileAtomically(primary: File, backup: File?, content: String) {
            runCatching {
                primary.parentFile?.mkdirs()
                val tmp = File(primary.parentFile, primary.name + ".tmp")
                FileOutputStream(tmp).use { fos ->
                    fos.write(content.toByteArray(StandardCharsets.UTF_8))
                    fos.fd.sync()
                }
                if (primary.isFile && backup != null) {
                    primary.copyTo(backup, overwrite = true)
                }
                if (!tmp.renameTo(primary)) {
                    tmp.copyTo(primary, overwrite = true)
                    tmp.delete()
                }
            }
        }

        private fun buildSnapshotFromEntries(
            packVersion: String,
            source: String,
            publishedAtMs: Long,
            rawEntries: List<HotwordEntry>,
        ): PackSnapshot {
            val byExact = HashMap<String, MutableList<HotwordEntry>>(rawEntries.size * 2)
            val byComp = HashMap<String, MutableList<HotwordEntry>>(rawEntries.size * 2)
            val byInit = HashMap<String, MutableList<HotwordEntry>>(rawEntries.size * 2)
            val byT9 = HashMap<String, MutableList<HotwordEntry>>(rawEntries.size * 2)
            val byT9Init = HashMap<String, MutableList<HotwordEntry>>(rawEntries.size)
            val byWord = HashMap<String, HotwordEntry>(rawEntries.size * 2)

            for (e in rawEntries) {
                byWord[e.word] = e
                byExact.getOrPut(e.spacedPinyin) { ArrayList(2) }.add(e)
                byComp.getOrPut(e.compactPinyin) { ArrayList(2) }.add(e)
                if (e.initials.length >= 2) {
                    byInit.getOrPut(e.initials) { ArrayList(2) }.add(e)
                    if (e.initials.length >= 4) {
                        val pref3 = e.initials.substring(0, 3)
                        val b = byInit.getOrPut(pref3) { ArrayList(2) }
                        if (!b.contains(e)) b.add(e)
                    }
                }
                if (e.t9Digits.isNotEmpty()) {
                    byT9.getOrPut(e.t9Digits) { ArrayList(2) }.add(e)
                }
                val dInit = SenaPinyinImeEngine.pinyinToT9Digits(e.initials)
                if (dInit.length in 3..5) {
                    byT9Init.getOrPut(dInit) { ArrayList(2) }.add(e)
                }
            }

            return PackSnapshot(
                packVersion = packVersion,
                source = source,
                publishedAtMs = publishedAtMs,
                entries = rawEntries,
                byExactSpaced = byExact,
                byCompact = byComp,
                byInitialsOrPrefix = byInit,
                byT9Digits = byT9,
                byT9Initials = byT9Init,
                byWord = byWord,
            )
        }

        private data class RawHotSeed(
            val word: String,
            val py: String,
            val tier: HotwordTier,
            val longFreq: Int,
            val burst: Int,
            val scene: ImeHostScene,
        )

        private fun buildBuiltinEntries(anchorNowMs: Long): List<HotwordEntry> {
            val seeds = listOf(
                // 1. AI Prompt & LLM Productivity (Evergreen + AI_PROMPT)
                RawHotSeed("智能体", "zhi'neng'ti", HotwordTier.EVERGREEN_COLLOQUIAL, 2600, 1200, ImeHostScene.AI_PROMPT),
                RawHotSeed("思维链", "si'wei'lian", HotwordTier.EVERGREEN_COLLOQUIAL, 2300, 1100, ImeHostScene.AI_PROMPT),
                RawHotSeed("深度思考", "shen'du'si'kao", HotwordTier.EVERGREEN_COLLOQUIAL, 2500, 1300, ImeHostScene.AI_PROMPT),
                RawHotSeed("推理模型", "tui'li'mo'xing", HotwordTier.EVERGREEN_COLLOQUIAL, 2200, 1100, ImeHostScene.AI_PROMPT),
                RawHotSeed("知识库", "zhi'shi'ku", HotwordTier.EVERGREEN_COLLOQUIAL, 2400, 900, ImeHostScene.AI_PROMPT),
                RawHotSeed("工作流", "gong'zuo'liu", HotwordTier.EVERGREEN_COLLOQUIAL, 2400, 950, ImeHostScene.AI_PROMPT),
                RawHotSeed("多模态", "duo'mo'tai", HotwordTier.EVERGREEN_COLLOQUIAL, 2200, 1000, ImeHostScene.AI_PROMPT),
                RawHotSeed("结构化", "jie'gou'hua", HotwordTier.EVERGREEN_COLLOQUIAL, 2100, 800, ImeHostScene.AI_PROMPT),
                RawHotSeed("少样本", "shao'yang'ben", HotwordTier.EVERGREEN_COLLOQUIAL, 1600, 700, ImeHostScene.AI_PROMPT),
                RawHotSeed("系统提示词", "xi'tong'ti'shi'ci", HotwordTier.EVERGREEN_COLLOQUIAL, 2300, 1000, ImeHostScene.AI_PROMPT),
                RawHotSeed("联网搜索", "lian'wang'sou'suo", HotwordTier.EVERGREEN_COLLOQUIAL, 2200, 950, ImeHostScene.AI_PROMPT),
                RawHotSeed("代码审查", "dai'ma'shen'cha", HotwordTier.EVERGREEN_COLLOQUIAL, 2000, 800, ImeHostScene.CODE_NOTES),
                RawHotSeed("向量数据库", "xiang'liang'shu'ju'ku", HotwordTier.EVERGREEN_COLLOQUIAL, 1900, 850, ImeHostScene.CODE_NOTES),
                RawHotSeed("微调模型", "wei'tiao'mo'xing", HotwordTier.EVERGREEN_COLLOQUIAL, 1850, 800, ImeHostScene.AI_PROMPT),

                // 2. Modern Digital Life Evergreen Colloquial Core
                RawHotSeed("收款码", "shou'kuan'ma", HotwordTier.EVERGREEN_COLLOQUIAL, 2500, 600, ImeHostScene.GENERAL),
                RawHotSeed("付款码", "fu'kuan'ma", HotwordTier.EVERGREEN_COLLOQUIAL, 2500, 600, ImeHostScene.GENERAL),
                RawHotSeed("取件码", "qu'jian'ma", HotwordTier.EVERGREEN_COLLOQUIAL, 2600, 700, ImeHostScene.IM_SOCIAL),
                RawHotSeed("截图发你", "jie'tu'fa'ni", HotwordTier.EVERGREEN_COLLOQUIAL, 2100, 650, ImeHostScene.IM_SOCIAL),
                RawHotSeed("共享屏幕", "gong'xiang'ping'mu", HotwordTier.EVERGREEN_COLLOQUIAL, 2200, 600, ImeHostScene.WORK_OFFICE),
                RawHotSeed("云文档", "yun'wen'dang", HotwordTier.EVERGREEN_COLLOQUIAL, 2100, 600, ImeHostScene.WORK_OFFICE),
                RawHotSeed("免打扰", "mian'da'rao", HotwordTier.EVERGREEN_COLLOQUIAL, 2000, 500, ImeHostScene.GENERAL),
                RawHotSeed("深色模式", "shen'se'mo'shi", HotwordTier.EVERGREEN_COLLOQUIAL, 1950, 500, ImeHostScene.GENERAL),
                RawHotSeed("折叠屏", "zhe'die'ping", HotwordTier.EVERGREEN_COLLOQUIAL, 1900, 550, ImeHostScene.SEARCH_ECOMMERCE),
                RawHotSeed("充电宝", "chong'dian'bao", HotwordTier.EVERGREEN_COLLOQUIAL, 2400, 500, ImeHostScene.GENERAL),

                // 3. Modern Workplace & E-Commerce High-Cohesion Terms
                RawHotSeed("兜底方案", "dou'di'fang'an", HotwordTier.EVERGREEN_COLLOQUIAL, 2000, 700, ImeHostScene.WORK_OFFICE),
                RawHotSeed("降本增效", "jiang'ben'zeng'xiao", HotwordTier.EVERGREEN_COLLOQUIAL, 1950, 650, ImeHostScene.WORK_OFFICE),
                RawHotSeed("会议纪要", "hui'yi'ji'yao", HotwordTier.EVERGREEN_COLLOQUIAL, 2300, 600, ImeHostScene.WORK_OFFICE),
                RawHotSeed("待办事项", "dai'ban'shi'xiang", HotwordTier.EVERGREEN_COLLOQUIAL, 2150, 550, ImeHostScene.WORK_OFFICE),
                RawHotSeed("联调测试", "lian'tiao'ce'shi", HotwordTier.EVERGREEN_COLLOQUIAL, 2050, 600, ImeHostScene.CODE_NOTES),
                RawHotSeed("回归测试", "hui'gui'ce'shi", HotwordTier.EVERGREEN_COLLOQUIAL, 2100, 600, ImeHostScene.CODE_NOTES),
                RawHotSeed("团购券", "tuan'gou'quan", HotwordTier.EVERGREEN_COLLOQUIAL, 2200, 650, ImeHostScene.SEARCH_ECOMMERCE),
                RawHotSeed("次日达", "ci'ri'da", HotwordTier.EVERGREEN_COLLOQUIAL, 2050, 600, ImeHostScene.SEARCH_ECOMMERCE),
                RawHotSeed("小时达", "xiao'shi'da", HotwordTier.EVERGREEN_COLLOQUIAL, 2000, 600, ImeHostScene.SEARCH_ECOMMERCE),
                RawHotSeed("自提点", "zi'ti'dian", HotwordTier.EVERGREEN_COLLOQUIAL, 2000, 550, ImeHostScene.ADDRESS_FORM),
                RawHotSeed("平替", "ping'ti", HotwordTier.EVERGREEN_COLLOQUIAL, 1900, 750, ImeHostScene.SEARCH_ECOMMERCE),

                // 4. Healthy Social Trending Burst Words (Boosted in IM_SOCIAL, auto-suppressed 0.22x in WORK_OFFICE/AI_PROMPT!)
                RawHotSeed("松弛感", "song'chi'gan", HotwordTier.TRENDING_BURST, 35, 2800, ImeHostScene.IM_SOCIAL),
                RawHotSeed("显眼包", "xian'yan'bao", HotwordTier.TRENDING_BURST, 35, 2900, ImeHostScene.IM_SOCIAL),
                RawHotSeed("班味", "ban'wei", HotwordTier.TRENDING_BURST, 30, 2700, ImeHostScene.IM_SOCIAL),
                RawHotSeed("饭搭子", "fan'da'zi", HotwordTier.TRENDING_BURST, 40, 2600, ImeHostScene.IM_SOCIAL),
                RawHotSeed("情绪价值", "qing'xu'jia'zhi", HotwordTier.TRENDING_BURST, 45, 3100, ImeHostScene.IM_SOCIAL),
                RawHotSeed("硬控", "ying'kong", HotwordTier.TRENDING_BURST, 25, 2500, ImeHostScene.IM_SOCIAL),
                RawHotSeed("已老实", "yi'lao'shi", HotwordTier.TRENDING_BURST, 25, 2550, ImeHostScene.IM_SOCIAL),
                RawHotSeed("水灵灵", "shui'ling'ling", HotwordTier.TRENDING_BURST, 30, 2450, ImeHostScene.IM_SOCIAL),
                RawHotSeed("偷感", "tou'gan", HotwordTier.TRENDING_BURST, 25, 2400, ImeHostScene.IM_SOCIAL),
            )

            val out = ArrayList<HotwordEntry>(seeds.size)
            for (s in seeds) {
                val adm = validateAdmission(
                    word = s.word,
                    spacedPinyin = s.py,
                    tier = s.tier,
                    longTermFreq = s.longFreq,
                    burstScore = s.burst,
                    pmiScore = 82,
                    supportDevices = 5_000,
                    publishedAtMs = anchorNowMs,
                    primaryScene = s.scene,
                    minKAnonymity = 100,
                )
                if (adm.accepted && adm.entry != null) {
                    out.add(adm.entry)
                }
            }
            return out
        }
    }
}
