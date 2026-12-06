package com.sena.promptpet

import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.SenaNativePrefs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PromptCompilerEngineTest {

    @Test
    fun secretScannerBlocksApiKeysAndPrivateKeysWithoutFalsePositives() {
        assertTrue(
            PromptCompilerEngine.containsSensitiveSecret(
                "请帮我检查 sk-proj1234567890abcdefghijklmnop 是否报错"
            )
        )
        assertTrue(
            PromptCompilerEngine.containsSensitiveSecret(
                "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----"
            )
        )
        assertFalse(
            PromptCompilerEngine.containsSensitiveSecret(
                "帮我写一份手机端高并发秒杀系统接口防超卖架构方案"
            )
        )
    }

    @Test
    fun builtinRoleCatalogIncludesAutoAndAllNineDomainSpecialists() {
        val roles = SenaNativePrefs.BUILTIN_ROLES
        assertEquals(10, roles.size)
        assertEquals("auto", roles.first().id)
        assertTrue(roles.any { it.id == "image_generator" })
        assertTrue(roles.any { it.id == "video_generator" })
        assertTrue(roles.any { it.id == "visual_director" })
        assertTrue(roles.any { it.id == "official_document" })
    }
}
