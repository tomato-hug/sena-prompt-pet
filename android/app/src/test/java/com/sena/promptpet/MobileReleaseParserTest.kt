package com.sena.promptpet

import com.sena.promptpet.core.MobileReleaseParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MobileReleaseParserTest {

    @Test
    fun parsesMobileLatestTagPayloadAndComparesVersionCodes() {
        val sampleJson = """
            {
              "tag_name": "mobile-latest",
              "html_url": "https://sena.local/channel/mobile-latest",
              "body": "当前最新指向版本：**[`v2.1.10-mobile.3`](https://sena.local/tag/v2.1.10-mobile.3)** (`versionCode=2011009`)\n\n- 新增顶栏与设置卡片一键检查新版本 (`6535560`)",
              "assets": [
                {
                  "name": "SenaPromptPet_QR.png",
                  "size": 4096,
                  "browser_download_url": "https://sena.local/qr.png"
                },
                {
                  "name": "SenaPromptPet-Android-latest-bundle",
                  "size": 6501171,
                  "browser_download_url": "https://sena.local/SenaPromptPet-Android-latest-bundle"
                }
              ]
            }
        """.trimIndent()

        val summary = MobileReleaseParser.parseGitHubTagJson(
            sampleJson,
            "https://sena.local/channel"
        )
        assertNotNull(summary)
        assertEquals("v2.1.10-mobile.3", summary!!.tagName)
        assertEquals("2.1.10-mobile.3", summary.versionName)
        assertEquals(2011009, summary.versionCode)
        assertEquals("6.2 MB", summary.apkSizeHuman)
        assertEquals(
            "https://sena.local/SenaPromptPet-Android-latest-bundle",
            summary.targetBrowserUrl
        )
        assertTrue(summary.notesPreview.contains("新增顶栏与设置卡片一键检查新版本"))

        assertTrue(MobileReleaseParser.isNewerRelease(2011001, summary))
        assertFalse(MobileReleaseParser.isNewerRelease(2011009, summary))
        assertFalse(MobileReleaseParser.isNewerRelease(2011015, summary))
        assertNull(MobileReleaseParser.parseGitHubTagJson("{}", "https://sena.local/channel"))
    }

    @Test
    fun parsesFallbackManifestJsonCleanly() {
        val manifestJson = """
            {
              "tagName": "v2.1.10-mobile.4",
              "versionName": "2.1.10-mobile.4",
              "versionCode": 2011012,
              "apkDownloadUrl": "https://sena.local/signed-v4",
              "rollingApkUrl": "https://sena.local/rolling",
              "releasePageUrl": "https://sena.local/tag-v4",
              "apkSizeHuman": "6.1M",
              "changelog": "- 优化悬浮球半隐动画"
            }
        """.trimIndent()

        val summary = MobileReleaseParser.parseManifestJson(manifestJson, "https://sena.local/channel")
        assertNotNull(summary)
        assertEquals(2011012, summary!!.versionCode)
        assertEquals("https://sena.local/signed-v4", summary.targetBrowserUrl)
        assertEquals("6.1M", summary.apkSizeHuman)
        assertNull(MobileReleaseParser.parseManifestJson("{}", "https://sena.local/channel"))
    }
}
