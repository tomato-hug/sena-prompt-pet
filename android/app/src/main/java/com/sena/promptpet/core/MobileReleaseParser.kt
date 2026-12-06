package com.sena.promptpet.core

import org.json.JSONObject

data class MobileReleaseSummary(
    val tagName: String,
    val versionName: String,
    val versionCode: Int,
    val targetBrowserUrl: String,
    val releaseWebUrl: String,
    val apkSizeHuman: String,
    val notesPreview: String,
)

/**
 * Pure JSON parser and `versionCode` comparator for GitHub Releases `mobile-latest` tag response
 * and `mobile-latest.json` fallback manifest.
 */
object MobileReleaseParser {

    private val VERSION_CODE_REGEX = Regex("""versionCode\s*=\s*(\d+)""")
    private val TAG_NAME_REGEX = Regex("""`(v[0-9]+\.[0-9]+\.[0-9]+-mobile\.[0-9A-Za-z.\-]+)`""")

    fun isNewerRelease(localVersionCode: Int, remote: MobileReleaseSummary): Boolean =
        remote.versionCode > localVersionCode

    fun parseGitHubTagJson(rawJson: String, fallbackWebUrl: String): MobileReleaseSummary? {
        return try {
            val root = JSONObject(rawJson)
            val body = root.optString("body", "")
            val htmlUrl = root.optString("html_url", fallbackWebUrl).ifBlank { fallbackWebUrl }

            val remoteCode = VERSION_CODE_REGEX.find(body)
                ?.groupValues
                ?.getOrNull(1)
                ?.toIntOrNull()
                ?: return null

            val resolvedTag = TAG_NAME_REGEX.find(body)
                ?.groupValues
                ?.getOrNull(1)
                ?: root.optString("tag_name", "mobile-latest")

            var chosenUrl = ""
            var sizeBytes = 0L
            val assets = root.optJSONArray("assets")
            if (assets != null) {
                for (i in 0 until assets.length()) {
                    val item = assets.optJSONObject(i) ?: continue
                    val name = item.optString("name", "")
                    val browserUrl = item.optString("browser_download_url", "")
                    if (browserUrl.isBlank()) continue
                    if (name.endsWith(".png") || name.endsWith(".txt") || name.endsWith(".json")) {
                        continue
                    }
                    chosenUrl = browserUrl
                    sizeBytes = item.optLong("size", 0L)
                    if (name.contains("release-signed") || name.contains("latest")) {
                        break
                    }
                }
            }

            val sizeHuman = if (sizeBytes > 0L) {
                String.format("%.1f MB", sizeBytes.toDouble() / (1024.0 * 1024.0))
            } else {
                ""
            }

            val bullets = body.lines()
                .map { it.trim() }
                .filter {
                    it.startsWith("- ") &&
                        !it.contains("SHA-256") &&
                        !it.contains("签名状态") &&
                        !it.contains("支持架构")
                }
                .take(5)
                .joinToString("\n")

            MobileReleaseSummary(
                tagName = resolvedTag,
                versionName = resolvedTag.removePrefix("v"),
                versionCode = remoteCode,
                targetBrowserUrl = chosenUrl.ifBlank { htmlUrl },
                releaseWebUrl = htmlUrl,
                apkSizeHuman = sizeHuman,
                notesPreview = bullets,
            )
        } catch (_: Exception) {
            null
        }
    }

    fun parseManifestJson(rawJson: String, fallbackWebUrl: String): MobileReleaseSummary? {
        return try {
            val obj = JSONObject(rawJson)
            val remoteCode = obj.optInt("versionCode", -1)
            if (remoteCode <= 0) return null
            val tag = obj.optString("tagName", "mobile-latest").ifBlank { "mobile-latest" }
            val verName = obj.optString("versionName", tag.removePrefix("v")).ifBlank {
                tag.removePrefix("v")
            }
            val webUrl = obj.optString("releasePageUrl", fallbackWebUrl).ifBlank { fallbackWebUrl }
            val directUrl = obj.optString("apkDownloadUrl", "")
                .ifBlank { obj.optString("rollingApkUrl", webUrl) }
            MobileReleaseSummary(
                tagName = tag,
                versionName = verName,
                versionCode = remoteCode,
                targetBrowserUrl = directUrl,
                releaseWebUrl = webUrl,
                apkSizeHuman = obj.optString("apkSizeHuman", ""),
                notesPreview = obj.optString("changelog", "").trim(),
            )
        } catch (_: Exception) {
            null
        }
    }
}
