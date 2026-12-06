package com.sena.promptpet.core

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.pow

data class RoleFrecencyEntry(
    val score: Double,
    val updatedAtMs: Long,
)

data class RoleShelfState(
    val pinnedIds: List<String> = emptyList(),
    val frecency: Map<String, RoleFrecencyEntry> = emptyMap(),
)

data class ResolvedRoleShelfRow(
    val visibleRoles: List<RoleOption>,
    val overflowRoles: List<RoleOption>,
    val overflowCount: Int,
    val transientRoleId: String?,
)

/**
 * 1-to-1 Kotlin implementation of Desktop `v2.1.10` `src/shared/roleShelf.ts`:
 * - Cold-start defaults: `software_architect` + `general_structurer` (with `auto` permanently first)
 * - 14-day exponential half-life Frecency: S(t) = S0 * 2^(-dt / T_half)
 * - 1.5-point hysteresis margin to prevent boundary jitter
 * - Up to 3 manual Pinned roles (FIFO eviction when exceeding 3)
 * - Transient Active Slot when selecting an overflow role so single-row height never jumps
 */
object RoleShelfEngine {

    val COLD_START_DEFAULT_ROLES: List<String> = listOf(
        "software_architect",
        "general_structurer",
    )

    const val ROLE_FRECENCY_HALF_LIFE_MS: Long = 14L * 24L * 60L * 60L * 1000L
    const val MAX_PINNED_ROLES: Int = 3
    const val FRECENCY_HYSTERESIS_MARGIN: Double = 1.5

    fun sanitizeState(state: RoleShelfState): RoleShelfState {
        val cleanPins = mutableListOf<String>()
        for (raw in state.pinnedIds) {
            val id = raw.trim()
            if (id.isEmpty() || id == "auto" || cleanPins.contains(id)) continue
            cleanPins.add(id)
            if (cleanPins.size >= MAX_PINNED_ROLES) break
        }

        val cleanFrecency = linkedMapOf<String, RoleFrecencyEntry>()
        for ((k, v) in state.frecency) {
            val id = k.trim()
            if (id.isEmpty() || id == "auto") continue
            if (!v.score.isFinite() || v.score <= 0.0) continue
            cleanFrecency[id] = RoleFrecencyEntry(
                score = min(1000.0, v.score),
                updatedAtMs = if (v.updatedAtMs > 0L) v.updatedAtMs else 0L,
            )
            if (cleanFrecency.size >= 64) break
        }
        return RoleShelfState(pinnedIds = cleanPins, frecency = cleanFrecency)
    }

    fun toJsonString(state: RoleShelfState): String {
        val clean = sanitizeState(state)
        val pinsArr = JSONArray()
        clean.pinnedIds.forEach { pinsArr.put(it) }

        val frecObj = JSONObject()
        for ((id, entry) in clean.frecency) {
            frecObj.put(
                id,
                JSONObject()
                    .put("score", entry.score)
                    .put("updatedAtMs", entry.updatedAtMs)
            )
        }
        return JSONObject()
            .put("pinnedIds", pinsArr)
            .put("frecency", frecObj)
            .toString()
    }

    fun fromJsonString(rawJson: String?): RoleShelfState {
        if (rawJson.isNullOrBlank()) return RoleShelfState()
        return try {
            val obj = JSONObject(rawJson)
            val pins = mutableListOf<String>()
            val pinsArr = obj.optJSONArray("pinnedIds")
            if (pinsArr != null) {
                for (i in 0 until pinsArr.length()) {
                    val id = pinsArr.optString(i).trim()
                    if (id.isNotEmpty()) pins.add(id)
                }
            }
            val frecMap = linkedMapOf<String, RoleFrecencyEntry>()
            val frecObj = obj.optJSONObject("frecency")
            if (frecObj != null) {
                val keys = frecObj.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    val item = frecObj.optJSONObject(key) ?: continue
                    val score = item.optDouble("score", 0.0)
                    val updated = item.optLong("updatedAtMs", 0L)
                    if (score.isFinite() && score > 0.0) {
                        frecMap[key] = RoleFrecencyEntry(score, updated)
                    }
                }
            }
            sanitizeState(RoleShelfState(pinnedIds = pins, frecency = frecMap))
        } catch (_: Exception) {
            RoleShelfState()
        }
    }

    fun computeDecayedScore(entry: RoleFrecencyEntry?, nowMs: Long): Double {
        if (entry == null || !entry.score.isFinite() || entry.score <= 0.0) return 0.0
        if (entry.updatedAtMs <= 0L || nowMs <= entry.updatedAtMs) return entry.score
        val elapsedMs = (nowMs - entry.updatedAtMs).toDouble()
        val factor = 2.0.pow(-elapsedMs / ROLE_FRECENCY_HALF_LIFE_MS.toDouble())
        return entry.score * factor
    }

    fun recordExplicitRoleUsage(
        state: RoleShelfState,
        selectedRoleId: String,
        nowMs: Long = System.currentTimeMillis(),
    ): RoleShelfState {
        val clean = sanitizeState(state)
        val id = selectedRoleId.trim()
        if (id.isEmpty() || id == "auto") return clean
        val decayed = computeDecayedScore(clean.frecency[id], nowMs)
        val nextScore = min(500.0, ((decayed + 1.0) * 10000.0).toLong() / 10000.0)
        val nextMap = clean.frecency.toMutableMap()
        nextMap[id] = RoleFrecencyEntry(score = nextScore, updatedAtMs = nowMs)
        return clean.copy(frecency = nextMap)
    }

    fun toggleRolePin(state: RoleShelfState, roleId: String): RoleShelfState {
        val clean = sanitizeState(state)
        val id = roleId.trim()
        if (id.isEmpty() || id == "auto") return clean
        if (clean.pinnedIds.contains(id)) {
            return clean.copy(pinnedIds = clean.pinnedIds.filter { it != id })
        }
        val nextPins = clean.pinnedIds.toMutableList()
        nextPins.add(id)
        while (nextPins.size > MAX_PINNED_ROLES) {
            nextPins.removeAt(0)
        }
        return clean.copy(pinnedIds = nextPins)
    }

    fun computeSessionFrozenSlotIds(
        allDomainRoles: List<RoleOption>,
        shelf: RoleShelfState,
        slotCount: Int = 2,
        previousSlotIds: List<String> = emptyList(),
        nowMs: Long = System.currentTimeMillis(),
    ): List<String> {
        val safeSlots = slotCount.coerceIn(1, 4)
        val prevSet = previousSlotIds.toSet()
        val domainOnly = allDomainRoles.filter { it.id != "auto" }
        val validIds = domainOnly.map { it.id }.toSet()
        val chosen = mutableListOf<String>()

        // 1) User pinned roles in exact pin order
        for (pid in shelf.pinnedIds) {
            if (validIds.contains(pid) && !chosen.contains(pid)) {
                chosen.add(pid)
                if (chosen.size >= safeSlots) return chosen
            }
        }

        // 2) 14-day decayed Frecency with 1.5 hysteresis bonus for incumbent slots
        data class ScoredCandidate(
            val id: String,
            val baseScore: Double,
            val effectiveScore: Double,
            val index: Int,
        )

        val candidates = domainOnly
            .mapIndexedNotNull { idx, r ->
                if (chosen.contains(r.id)) return@mapIndexedNotNull null
                val base = computeDecayedScore(shelf.frecency[r.id], nowMs)
                if (base <= 0.05) return@mapIndexedNotNull null
                val eff = if (prevSet.contains(r.id)) base + FRECENCY_HYSTERESIS_MARGIN else base
                ScoredCandidate(r.id, base, eff, idx)
            }
            .sortedWith { a, b ->
                if (abs(b.effectiveScore - a.effectiveScore) > 1e-6) {
                    b.effectiveScore.compareTo(a.effectiveScore)
                } else {
                    a.index.compareTo(b.index)
                }
            }

        for (cand in candidates) {
            if (!chosen.contains(cand.id)) {
                chosen.add(cand.id)
                if (chosen.size >= safeSlots) return chosen
            }
        }

        // 3) Cold-start defaults: software_architect + general_structurer
        for (defId in COLD_START_DEFAULT_ROLES) {
            if (validIds.contains(defId) && !chosen.contains(defId)) {
                chosen.add(defId)
                if (chosen.size >= safeSlots) return chosen
            }
        }

        // 4) Fallback remaining roles
        for (role in domainOnly) {
            if (!chosen.contains(role.id)) {
                chosen.add(role.id)
                if (chosen.size >= safeSlots) return chosen
            }
        }
        return chosen
    }

    fun resolveVisibleRoleRow(
        allDomainRoles: List<RoleOption>,
        frozenSlotIds: List<String>,
        selectedRoleId: String,
        slotCount: Int = 2,
    ): ResolvedRoleShelfRow {
        val safeSlots = slotCount.coerceIn(1, 4)
        val domainOnly = allDomainRoles.filter { it.id != "auto" }
        val roleMap = domainOnly.associateBy { it.id }

        val baseIds = mutableListOf<String>()
        for (id in frozenSlotIds) {
            if (roleMap.containsKey(id) && !baseIds.contains(id)) {
                baseIds.add(id)
                if (baseIds.size >= safeSlots) break
            }
        }
        if (baseIds.size < safeSlots) {
            for (defId in COLD_START_DEFAULT_ROLES) {
                if (roleMap.containsKey(defId) && !baseIds.contains(defId)) {
                    baseIds.add(defId)
                    if (baseIds.size >= safeSlots) break
                }
            }
            for (r in domainOnly) {
                if (!baseIds.contains(r.id)) {
                    baseIds.add(r.id)
                    if (baseIds.size >= safeSlots) break
                }
            }
        }

        var transientId: String? = null
        if (selectedRoleId != "auto" &&
            roleMap.containsKey(selectedRoleId) &&
            !baseIds.contains(selectedRoleId) &&
            baseIds.isNotEmpty()
        ) {
            transientId = selectedRoleId
            baseIds[baseIds.lastIndex] = selectedRoleId
        }

        val visibleSet = baseIds.toSet()
        val visibleRoles = baseIds.mapNotNull { roleMap[it] }
        val overflowRoles = domainOnly.filter { !visibleSet.contains(it.id) }
        return ResolvedRoleShelfRow(
            visibleRoles = visibleRoles,
            overflowRoles = overflowRoles,
            overflowCount = overflowRoles.size,
            transientRoleId = transientId,
        )
    }

    /**
     * Orders all roles (`auto` first, then Pinned -> Frecency -> Cold-Start -> Others)
     * for compact horizontal strips in the 48dp Companion Keyboard and `PROCESS_TEXT` bottom sheet.
     */
    fun orderRolesForQuickStrip(
        allRolesWithAuto: List<RoleOption>,
        shelf: RoleShelfState,
        nowMs: Long = System.currentTimeMillis(),
    ): List<RoleOption> {
        val autoOpt = allRolesWithAuto.firstOrNull { it.id == "auto" }
        val domain = allRolesWithAuto.filter { it.id != "auto" }
        val domainMap = domain.associateBy { it.id }

        val orderedIds = mutableListOf<String>()
        for (pid in shelf.pinnedIds) {
            if (domainMap.containsKey(pid) && !orderedIds.contains(pid)) {
                orderedIds.add(pid)
            }
        }
        val frecencyRanked = domain
            .filter { !orderedIds.contains(it.id) }
            .mapIndexed { idx, r -> Triple(r.id, computeDecayedScore(shelf.frecency[r.id], nowMs), idx) }
            .filter { it.second > 0.05 }
            .sortedWith { a, b ->
                if (abs(b.second - a.second) > 1e-6) b.second.compareTo(a.second) else a.third.compareTo(b.third)
            }
        for (t in frecencyRanked) {
            orderedIds.add(t.first)
        }
        for (defId in COLD_START_DEFAULT_ROLES) {
            if (domainMap.containsKey(defId) && !orderedIds.contains(defId)) {
                orderedIds.add(defId)
            }
        }
        for (r in domain) {
            if (!orderedIds.contains(r.id)) {
                orderedIds.add(r.id)
            }
        }

        val result = mutableListOf<RoleOption>()
        if (autoOpt != null) result.add(autoOpt)
        for (id in orderedIds) {
            domainMap[id]?.let { result.add(it) }
        }
        return result
    }
}
