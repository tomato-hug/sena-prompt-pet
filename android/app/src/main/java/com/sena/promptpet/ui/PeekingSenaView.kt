package com.sena.promptpet.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.view.View

/**
 * Renders Sena's mobile-proportioned sprite (`peeking_loop.webp` 360×440 per frame):
 * - `Mode.IME_PEEKING_BAR` (`x = f*360 + 48, y = 76, w = 264, h = 280`): upper body + fox ears + paws on bottom rim for the 48dp companion keyboard bar.
 * - `Mode.ROUND_STAR_BADGE` (`x = f*360 + 76, y = 84, w = 224, h = 224`): circular avatar badge for the 44dp magnetic edge overlay.
 * Automatically falls back to a crisp vector kawaii star-fox emblem if sprite assets are absent.
 */
class PeekingSenaView(
    context: Context,
    private val mode: Mode = Mode.IME_PEEKING_BAR,
) : View(context) {

    enum class Mode {
        IME_PEEKING_BAR,
        ROUND_STAR_BADGE,
    }

    private var atlasBitmap: Bitmap? = null
    private var frameCount: Int = 1
    private var currentFrame: Int = 0
    private var animating: Boolean = false

    private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFFCFAF6.toInt()
        style = Paint.Style.FILL
    }
    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFF59E0B.toInt()
        style = Paint.Style.STROKE
        strokeWidth = context.resources.displayMetrics.density * 1.6f
    }
    private val starPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFFBBF24.toInt()
        style = Paint.Style.FILL
    }
    private val earPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFFB923C.toInt()
        style = Paint.Style.FILL
    }

    private val srcRect = Rect()
    private val dstRect = RectF()
    private val clipPath = Path()

    private val tickRunnable = object : Runnable {
        override fun run() {
            if (!animating || !isAttachedToWindow) return
            currentFrame = (currentFrame + 1) % frameCount.coerceAtLeast(1)
            invalidate()
            postDelayed(this, 90L) // ~11 fps gentle peeking breath, ultra-low battery cost
        }
    }

    init {
        loadSkinSprite("classic")
    }

    fun loadSkinSprite(skinId: String) {
        val cleanSkin = skinId.ifBlank { "classic" }
        val assetPath = "www/sprites/$cleanSkin/peeking_loop.webp"
        try {
            context.assets.open(assetPath).use { stream ->
                val bmp = BitmapFactory.decodeStream(stream)
                if (bmp != null && bmp.width >= 360 && bmp.height >= 360) {
                    atlasBitmap = bmp
                    frameCount = (bmp.width / 360).coerceAtLeast(1)
                }
            }
        } catch (_: Exception) {
            // Fallback vector star-fox emblem will render cleanly
        }
        invalidate()
    }

    fun setCastingPulse(active: Boolean) {
        if (animating == active) return
        animating = active
        removeCallbacks(tickRunnable)
        if (active) {
            post(tickRunnable)
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (animating) {
            removeCallbacks(tickRunnable)
            post(tickRunnable)
        }
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(tickRunnable)
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 1f || h <= 1f) return

        if (mode == Mode.ROUND_STAR_BADGE) {
            val radius = minOf(w, h) * 0.5f - ringPaint.strokeWidth
            val cx = w * 0.5f
            val cy = h * 0.5f
            canvas.drawCircle(cx, cy, radius, bgPaint)

            val bmp = atlasBitmap
            if (bmp != null) {
                val fx = (currentFrame % frameCount) * 360
                srcRect.set(fx + 76, 84, fx + 300, 308)
                dstRect.set(cx - radius, cy - radius, cx + radius, cy + radius)
                canvas.save()
                clipPath.reset()
                clipPath.addCircle(cx, cy, radius - 1f, Path.Direction.CW)
                canvas.clipPath(clipPath)
                canvas.drawBitmap(bmp, srcRect, dstRect, bitmapPaint)
                canvas.restore()
            } else {
                drawFallbackEmblem(canvas, cx, cy, radius * 0.65f)
            }
            canvas.drawCircle(cx, cy, radius, ringPaint)
            return
        }

        // Mode.IME_PEEKING_BAR: upper body peeking & gripping bottom bar rim
        val bmp = atlasBitmap
        if (bmp != null) {
            val fx = (currentFrame % frameCount) * 360
            srcRect.set(fx + 48, 76, fx + 312, 356)
            val aspect = 264f / 280f
            val targetH = h
            val targetW = (targetH * aspect).coerceAtMost(w)
            val left = (w - targetW) * 0.5f
            dstRect.set(left, 0f, left + targetW, targetH)
            canvas.drawBitmap(bmp, srcRect, dstRect, bitmapPaint)
        } else {
            drawFallbackEmblem(canvas, w * 0.5f, h * 0.54f, minOf(w, h) * 0.36f)
        }
    }

    private fun drawFallbackEmblem(canvas: Canvas, cx: Float, cy: Float, r: Float) {
        val earPath = Path().apply {
            moveTo(cx - r * 0.85f, cy - r * 0.1f)
            lineTo(cx - r * 0.55f, cy - r * 0.95f)
            lineTo(cx - r * 0.12f, cy - r * 0.25f)
            close()
            moveTo(cx + r * 0.85f, cy - r * 0.1f)
            lineTo(cx + r * 0.55f, cy - r * 0.95f)
            lineTo(cx + r * 0.12f, cy - r * 0.25f)
            close()
        }
        canvas.drawPath(earPath, earPaint)

        val star = Path().apply {
            moveTo(cx, cy - r * 0.72f)
            quadTo(cx + r * 0.14f, cy - r * 0.04f, cx + r * 0.72f, cy + r * 0.08f)
            quadTo(cx + r * 0.14f, cy + r * 0.20f, cx, cy + r * 0.85f)
            quadTo(cx - r * 0.14f, cy + r * 0.20f, cx - r * 0.72f, cy + r * 0.08f)
            quadTo(cx - r * 0.14f, cy - r * 0.04f, cx, cy - r * 0.72f)
            close()
        }
        canvas.drawPath(star, starPaint)
    }
}
