package com.sena.promptpet

import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.PromptHistoryEntry
import com.sena.promptpet.core.PromptHistoryStore
import com.sena.promptpet.core.RoleShelfEngine
import com.sena.promptpet.core.RoleShelfState
import com.sena.promptpet.core.SenaNativePrefs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RoleShelfAndHistoryTest {

    @Test
    fun frecencyDecaysOver14DaysAndRespectsThreePinCapAndTransientSlot() {
        val allRoles = SenaNativePrefs.BUILTIN_ROLES
        val baseTime = 1_700_000_000_000L

        // 1. Cold start defaults to software_architect + general_structurer
        val coldSlots = RoleShelfEngine.computeSessionFrozenSlotIds(
            allDomainRoles = allRoles,
            shelf = RoleShelfState(),
            slotCount = 2,
            nowMs = baseTime,
        )
        assertEquals(listOf("software_architect", "general_structurer"), coldSlots)

        // 2. Auto role usage is ignored to avoid Matthew-effect lock-in
        val afterAuto = RoleShelfEngine.recordExplicitRoleUsage(RoleShelfState(), "auto", baseTime)
        assertTrue(afterAuto.frecency.isEmpty())

        // 3. Explicit usage promotes image_generator, and decays by 50% after 14 days
        var shelf = RoleShelfEngine.recordExplicitRoleUsage(RoleShelfState(), "image_generator", baseTime)
        shelf = RoleShelfEngine.recordExplicitRoleUsage(shelf, "image_generator", baseTime + 1000L)
        val scoreAtStart = RoleShelfEngine.computeDecayedScore(shelf.frecency["image_generator"], baseTime + 1000L)
        val scoreAfter14d = RoleShelfEngine.computeDecayedScore(
            shelf.frecency["image_generator"],
            baseTime + 1000L + RoleShelfEngine.ROLE_FRECENCY_HALF_LIFE_MS
        )
        assertEquals(scoreAtStart * 0.5, scoreAfter14d, 0.01)

        // 4. Pin cap enforces maximum 3 pins (FIFO eviction)
        var pinned = RoleShelfState()
        pinned = RoleShelfEngine.toggleRolePin(pinned, "product_manager")
        pinned = RoleShelfEngine.toggleRolePin(pinned, "copywriting_strategist")
        pinned = RoleShelfEngine.toggleRolePin(pinned, "official_document")
        pinned = RoleShelfEngine.toggleRolePin(pinned, "video_generator")
        assertEquals(
            listOf("copywriting_strategist", "official_document", "video_generator"),
            pinned.pinnedIds
        )

        // 5. Transient Active Slot swaps last visible slot without adding extra pills
        val resolved = RoleShelfEngine.resolveVisibleRoleRow(
            allDomainRoles = allRoles,
            frozenSlotIds = coldSlots,
            selectedRoleId = "official_document",
            slotCount = 2,
        )
        assertEquals(2, resolved.visibleRoles.size)
        assertEquals("official_document", resolved.transientRoleId)
        assertEquals("official_document", resolved.visibleRoles.last().id)
    }

    @Test
    fun fidelityAuditDetectsAndRestoresOmittedHardTokens() {
        val missing = PromptCompilerEngine.auditMissingHardTokens(
            optimizedPrompt = "雨夜霓虹灯下的小狐狸特写肖像，电影级景深与丁达尔光束",
            mustKeepTokens = listOf("--ar 9:16", "85mm")
        )
        assertEquals(listOf("--ar 9:16", "85mm"), missing)

        val restoredMedia = PromptCompilerEngine.appendMissingHardConstraints(
            optimizedPrompt = "雨夜霓虹灯下的小狐狸特写肖像",
            missingTokens = missing,
            isGenerativeMedia = true,
            isEn = false
        )
        assertTrue(restoredMedia.endsWith("--ar 9:16 85mm"))

        val restoredConv = PromptCompilerEngine.appendMissingHardConstraints(
            optimizedPrompt = "# 角色设定\n资深后端架构师",
            missingTokens = listOf("Redis 7.2"),
            isGenerativeMedia = false,
            isEn = false
        )
        assertTrue(restoredConv.contains("# 补充硬约束要求"))
        assertTrue(restoredConv.contains("`Redis 7.2`"))
    }

    @Test
    fun historyVaultDeduplicatesAndProtectsStarredItemsFromEviction() {
        var entries = emptyList<PromptHistoryEntry>()
        entries = PromptHistoryStore.upsertEntryInList(
            entries,
            PromptHistoryEntry(
                id = "star-1",
                rawDraft = "收藏草稿",
                optimizedPrompt = "收藏的优化结果",
                roleId = "software_architect",
                roleTitle = "架构编程",
                sourceChannel = "workbench",
                starred = true,
                createdAtMs = 100L,
            ),
            maxCap = 3
        )
        for (i in 1..4) {
            entries = PromptHistoryStore.upsertEntryInList(
                entries,
                PromptHistoryEntry(
                    id = "item-$i",
                    rawDraft = "草稿 $i",
                    optimizedPrompt = "普通结果 $i",
                    roleId = "general_structurer",
                    roleTitle = "通用专家",
                    sourceChannel = "ime_keyboard",
                    starred = false,
                    createdAtMs = 100L + i,
                ),
                maxCap = 3
            )
        }
        assertEquals(3, entries.size)
        assertTrue(entries.any { it.id == "star-1" && it.starred })
        assertFalse(entries.any { it.id == "item-1" })

        // Round-trip JSON serialization
        val raw = PromptHistoryStore.serializeEntries(entries)
        val parsed = PromptHistoryStore.deserializeEntries(raw)
        assertEquals(3, parsed.size)
        assertTrue(parsed.any { it.id == "star-1" && it.starred })
    }
}
