package com.sena.promptpet.core

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

data class PromptHistoryEntry(
    val id: String,
    val rawDraft: String,
    val optimizedPrompt: String,
    val roleId: String,
    val roleTitle: String,
    val sourceChannel: String,
    val starred: Boolean,
    val createdAtMs: Long,
)

/**
 * Zero-telemetry local prompt vault (`sena_mobile_prompt_history_v1`).
 *
 * Captures optimized prompts across all 4 Android channels (Workbench, `PROCESS_TEXT`,
 * 44dp Floating Star Badge, and 48dp Peeking Companion Keyboard) so clipboard overwrites
 * on mobile never lose a crafted prompt. Starred entries are immune to FIFO eviction.
 */
object PromptHistoryStore {

    private const val PREF_FILE = "sena_mobile_prompt_history_v1"
    private const val KEY_ENTRIES_JSON = "history_entries_json"
    const val MAX_HISTORY_ITEMS = 30

    fun recordOptimization(
        context: Context,
        rawDraft: String,
        optimizedPrompt: String,
        roleId: String,
        roleTitle: String,
        sourceChannel: String,
        nowMs: Long = System.currentTimeMillis(),
    ) {
        val cleanOpt = optimizedPrompt.trim()
        val cleanDraft = rawDraft.trim()
        if (cleanOpt.isEmpty() || PromptCompilerEngine.containsSensitiveSecret(cleanDraft)) {
            return
        }
        val current = loadEntries(context)
        val updated = upsertEntryInList(
            existing = current,
            newEntry = PromptHistoryEntry(
                id = UUID.randomUUID().toString(),
                rawDraft = cleanDraft.take(2000),
                optimizedPrompt = cleanOpt.take(12000),
                roleId = roleId.ifBlank { "general_structurer" },
                roleTitle = roleTitle.ifBlank { "通用专家" },
                sourceChannel = sourceChannel.ifBlank { "workbench" },
                starred = false,
                createdAtMs = nowMs,
            )
        )
        saveEntries(context, updated)
    }

    fun loadEntries(context: Context): List<PromptHistoryEntry> {
        val raw = context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .getString(KEY_ENTRIES_JSON, null)
        return deserializeEntries(raw)
    }

    fun toggleStar(context: Context, entryId: String): List<PromptHistoryEntry> {
        val next = toggleStarInList(loadEntries(context), entryId)
        saveEntries(context, next)
        return next
    }

    fun deleteEntry(context: Context, entryId: String): List<PromptHistoryEntry> {
        val next = loadEntries(context).filter { it.id != entryId }
        saveEntries(context, next)
        return next
    }

    fun clearUnstarred(context: Context): List<PromptHistoryEntry> {
        val next = loadEntries(context).filter { it.starred }
        saveEntries(context, next)
        return next
    }

    private fun saveEntries(context: Context, entries: List<PromptHistoryEntry>) {
        context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_ENTRIES_JSON, serializeEntries(entries))
            .apply()
    }

    fun upsertEntryInList(
        existing: List<PromptHistoryEntry>,
        newEntry: PromptHistoryEntry,
        maxCap: Int = MAX_HISTORY_ITEMS,
    ): List<PromptHistoryEntry> {
        val deduped = existing.toMutableList()
        val dupIdx = deduped.indexOfFirst { it.optimizedPrompt == newEntry.optimizedPrompt }
        val mergedHead = if (dupIdx >= 0) {
            val prev = deduped.removeAt(dupIdx)
            newEntry.copy(id = prev.id, starred = prev.starred)
        } else {
            newEntry
        }
        deduped.add(0, mergedHead)

        if (deduped.size <= maxCap) return deduped

        // Preserve starred entries first when trimming to maxCap
        val starred = deduped.filter { it.starred }
        val unstarred = deduped.filter { !it.starred }
        val allowedUnstarred = (maxCap - starred.size).coerceAtLeast(0)
        val keptIds = (starred.take(maxCap).map { it.id } +
            unstarred.take(allowedUnstarred).map { it.id }).toSet()
        return deduped.filter { keptIds.contains(it.id) }
    }

    fun toggleStarInList(
        existing: List<PromptHistoryEntry>,
        entryId: String,
    ): List<PromptHistoryEntry> =
        existing.map { if (it.id == entryId) it.copy(starred = !it.starred) else it }

    fun serializeEntries(entries: List<PromptHistoryEntry>): String {
        val arr = JSONArray()
        for (e in entries) {
            arr.put(
                JSONObject()
                    .put("id", e.id)
                    .put("rawDraft", e.rawDraft)
                    .put("optimizedPrompt", e.optimizedPrompt)
                    .put("roleId", e.roleId)
                    .put("roleTitle", e.roleTitle)
                    .put("sourceChannel", e.sourceChannel)
                    .put("starred", e.starred)
                    .put("createdAtMs", e.createdAtMs)
            )
        }
        return arr.toString()
    }

    fun deserializeEntries(rawJson: String?): List<PromptHistoryEntry> {
        if (rawJson.isNullOrBlank()) return emptyList()
        return try {
            val arr = JSONArray(rawJson)
            val list = mutableListOf<PromptHistoryEntry>()
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val id = obj.optString("id").trim()
                val opt = obj.optString("optimizedPrompt").trim()
                if (id.isEmpty() || opt.isEmpty()) continue
                list.add(
                    PromptHistoryEntry(
                        id = id,
                        rawDraft = obj.optString("rawDraft"),
                        optimizedPrompt = opt,
                        roleId = obj.optString("roleId", "general_structurer"),
                        roleTitle = obj.optString("roleTitle", "通用专家"),
                        sourceChannel = obj.optString("sourceChannel", "workbench"),
                        starred = obj.optBoolean("starred", false),
                        createdAtMs = obj.optLong("createdAtMs", 0L),
                    )
                )
            }
            list
        } catch (_: Exception) {
            emptyList()
        }
    }
}
