package com.sena.promptpet.core

import kotlin.math.pow

data class SkinKeyboardPalette(
    val skinId: String,
    val chassisHex: String,
    val keyPrimaryHex: String,
    val keyPrimaryRimHex: String,
    val keyFuncHex: String,
    val keyFuncRimHex: String,
    val accentHex: String,
    val accentRimHex: String,
    val accentSoftHex: String,
    val textPrimaryHex: String,
    val textSecondaryHex: String,
    val dividerHex: String,
    val railWellHex: String,
)

/**
 * Semantic 5-layer keyboard theme system synced with Sena's 5 wall-cling skins.
 *
 * Enforces WCAG AAA (>= 7.0:1) contrast on primary keycaps and WCAG AA (>= 4.5:1)
 * contrast on accent buttons, primary candidates, and secondary labels.
 */
object SenaSkinTheme {

    val PALETTES: Map<String, SkinKeyboardPalette> = mapOf(
        // 1. 星月学院 — Classic Sogou crisp cool-gray & cobalt blue
        "classic" to SkinKeyboardPalette(
            skinId = "classic",
            chassisHex = "#ECEEF2",
            keyPrimaryHex = "#FFFFFF",
            keyPrimaryRimHex = "#CFD4DC",
            keyFuncHex = "#DCE0E8",
            keyFuncRimHex = "#C3C8D2",
            accentHex = "#1565D8",
            accentRimHex = "#0E4EB0",
            accentSoftHex = "#EBF3FF",
            textPrimaryHex = "#111827",
            textSecondaryHex = "#4B5563",
            dividerHex = "#DFE2E8",
            railWellHex = "#E2E5EC",
        ),
        // 2. 青瓷云鹤 — Celadon glaze mist & deep jade teal
        "qingci" to SkinKeyboardPalette(
            skinId = "qingci",
            chassisHex = "#E6F0EE",
            keyPrimaryHex = "#FCFEFD",
            keyPrimaryRimHex = "#C3D5D1",
            keyFuncHex = "#D4E3DF",
            keyFuncRimHex = "#B7CBC6",
            accentHex = "#0F766E",
            accentRimHex = "#0B5C56",
            accentSoftHex = "#CCFBF1",
            textPrimaryHex = "#132A28",
            textSecondaryHex = "#3E5C59",
            dividerHex = "#CFE0DC",
            railWellHex = "#DAE8E4",
        ),
        // 3. 锦鲤灯会 — Warm lantern ivory & persimmon koi vermilion
        "jinli" to SkinKeyboardPalette(
            skinId = "jinli",
            chassisHex = "#F3ECE7",
            keyPrimaryHex = "#FFFDFB",
            keyPrimaryRimHex = "#DCCFC7",
            keyFuncHex = "#E6DAD2",
            keyFuncRimHex = "#CEBFB6",
            accentHex = "#BD3D0A",
            accentRimHex = "#9A3412",
            accentSoftHex = "#FFEDD5",
            textPrimaryHex = "#271712",
            textSecondaryHex = "#63483E",
            dividerHex = "#E4D6CE",
            railWellHex = "#EAE0D9",
        ),
        // 4. 山海星图 — Starlit twilight mist & deep astral indigo
        "shanhai" to SkinKeyboardPalette(
            skinId = "shanhai",
            chassisHex = "#EAEAF3",
            keyPrimaryHex = "#FDFDFF",
            keyPrimaryRimHex = "#CBCDE0",
            keyFuncHex = "#DADBE9",
            keyFuncRimHex = "#C0C2D6",
            accentHex = "#4338CA",
            accentRimHex = "#3730A3",
            accentSoftHex = "#E0E7FF",
            textPrimaryHex = "#18182B",
            textSecondaryHex = "#4D4E68",
            dividerHex = "#D8D9E8",
            railWellHex = "#DFE0EC",
        ),
        // 5. 草莓甜心 — Soft berry cream & patisserie rose
        "patissier" to SkinKeyboardPalette(
            skinId = "patissier",
            chassisHex = "#F4EAEF",
            keyPrimaryHex = "#FFFDFF",
            keyPrimaryRimHex = "#DFC9D4",
            keyFuncHex = "#E8D8E0",
            keyFuncRimHex = "#D1BBC6",
            accentHex = "#BE185D",
            accentRimHex = "#9D174D",
            accentSoftHex = "#FCE7F3",
            textPrimaryHex = "#29151E",
            textSecondaryHex = "#664353",
            dividerHex = "#E5D4DC",
            railWellHex = "#ECDCE4",
        ),
    )

    fun forSkin(skinId: String?): SkinKeyboardPalette {
        val clean = skinId?.trim()?.lowercase().orEmpty()
        return PALETTES[clean] ?: PALETTES.getValue("classic")
    }

    fun relativeLuminance(hex: String): Double {
        val clean = hex.trim().removePrefix("#")
        val rgb = when (clean.length) {
            6 -> clean
            8 -> clean.substring(2)
            else -> "FFFFFF"
        }
        val r = rgb.substring(0, 2).toInt(16) / 255.0
        val g = rgb.substring(2, 4).toInt(16) / 255.0
        val b = rgb.substring(4, 6).toInt(16) / 255.0
        fun lin(c: Double): Double = if (c <= 0.03928) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
        return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    }

    fun contrastRatio(fgHex: String, bgHex: String): Double {
        val l1 = relativeLuminance(fgHex)
        val l2 = relativeLuminance(bgHex)
        val lighter = maxOf(l1, l2)
        val darker = minOf(l1, l2)
        return (lighter + 0.05) / (darker + 0.05)
    }
}
