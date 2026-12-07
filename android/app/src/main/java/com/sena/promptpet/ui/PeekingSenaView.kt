package com.sena.promptpet.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapRegionDecoder
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.os.Build
import android.view.Choreographer
import android.view.View
import com.sena.promptpet.ime.WallClingState

/**
 * Ultra-low-memory Wall-Cling Sena sprite renderer (`160x160` per cell across all 5 v2.2.0 skins:
 * `classic`, `qingci`, `jinli`, `shanhai`, `patissier`).
 *
 * Uses `BitmapRegionDecoder` + dual ping-pong `inBitmap` buffers (`2 x 160 x 160 x 4B ≈ 205 KB` total
 * heap residency instead of `20.2 MB` full-strip decoding!) driven by `Choreographer` with dynamic
 * FPS (`0 / 6 / 8 / 10 / 12 / 18 / 24 fps`) and instant zero-CPU sleep when hidden.
 */
class PeekingSenaView(
    context: Context,
) : View(context), Choreographer.FrameCallback {

    companion object {
        private const val CELL_PX = 160
    }

    private var currentSkinId: String = "classic"
    private var currentState: WallClingState = WallClingState.CLING_LISTENING
    private var activeAssetPath: String = ""

    private var regionDecoder: BitmapRegionDecoder? = null
    private var frameCount: Int = 1
    private var currentFrame: Int = 0
    private var targetFps: Int = 8
    private var loopClip: Boolean = true
    private var lastFrameNs: Long = 0L
    private var running: Boolean = false

    private val frontBitmap: Bitmap = Bitmap.createBitmap(CELL_PX, CELL_PX, Bitmap.Config.ARGB_8888)
    private val backBitmap: Bitmap = Bitmap.createBitmap(CELL_PX, CELL_PX, Bitmap.Config.ARGB_8888)
    private var showingFront: Boolean = true
    private var hasDecodedFrame: Boolean = false

    private val decodeRect = Rect()
    private val srcRect = Rect(0, 0, CELL_PX, CELL_PX)
    private val dstRect = RectF()
    private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)

    private val starPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFFBBF24.toInt()
        style = Paint.Style.FILL
    }
    private val earPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFFB923C.toInt()
        style = Paint.Style.FILL
    }

    var onOneShotFinished: (() -> Unit)? = null

    init {
        applySkinAndState("classic", WallClingState.CLING_LISTENING)
    }

    fun loadSkinSprite(skinId: String) {
        val clean = skinId.trim().ifEmpty { "classic" }
        applySkinAndState(clean, currentState)
    }

    fun setCastingPulse(active: Boolean) {
        val target = if (active) WallClingState.CLING_CASTING else WallClingState.CLING_LISTENING
        applySkinAndState(currentSkinId, target)
    }

    fun applyWallClingState(state: WallClingState) {
        applySkinAndState(currentSkinId, state)
    }

    fun applySkinAndState(skinId: String, state: WallClingState) {
        currentSkinId = skinId.trim().ifEmpty { "classic" }
        currentState = state

        if (state == WallClingState.HIDDEN || state.clipFileName.isEmpty()) {
            stopChoreographer()
            return
        }

        val assetPath = "sprites_cling/$currentSkinId/${state.clipFileName}"
        if (assetPath != activeAssetPath) {
            openRegionDecoder(assetPath)
        }

        targetFps = state.fps
        loopClip = state.loop
        invalidate()

        if (targetFps > 0 && isAttachedToWindow && windowVisibility == VISIBLE) {
            startChoreographer()
        } else {
            stopChoreographer()
        }
    }

    private fun openRegionDecoder(assetPath: String) {
        closeDecoder()
        try {
            context.assets.open(assetPath).use { stream ->
                regionDecoder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    BitmapRegionDecoder.newInstance(stream)
                } else {
                    @Suppress("DEPRECATION")
                    BitmapRegionDecoder.newInstance(stream, false)
                }
            }
            val dec = regionDecoder
            if (dec != null && dec.width >= CELL_PX && dec.height >= CELL_PX) {
                activeAssetPath = assetPath
                frameCount = (dec.width / CELL_PX).coerceAtLeast(1)
                currentFrame = 0
                decodeFrame(0)
            }
        } catch (_: Throwable) {
            hasDecodedFrame = false
        }
    }

    private fun decodeFrame(index: Int) {
        val dec = regionDecoder ?: return
        val safeIdx = index.coerceIn(0, frameCount - 1)
        decodeRect.set(safeIdx * CELL_PX, 0, (safeIdx + 1) * CELL_PX, CELL_PX)
        val targetBuf = if (showingFront) backBitmap else frontBitmap
        val opts = BitmapFactory.Options().apply {
            inPreferredConfig = Bitmap.Config.ARGB_8888
            inMutable = true
            inBitmap = targetBuf
        }
        try {
            val out = dec.decodeRegion(decodeRect, opts)
            if (out != null) {
                showingFront = !showingFront
                hasDecodedFrame = true
            }
        } catch (_: Throwable) {
            // Fallback decode without inBitmap on older quirky OEM decoders
            try {
                val fallback = dec.decodeRegion(decodeRect, null)
                if (fallback != null) {
                    val canvas = Canvas(targetBuf)
                    canvas.drawColor(0, android.graphics.PorterDuff.Mode.CLEAR)
                    canvas.drawBitmap(fallback, 0f, 0f, null)
                    fallback.recycle()
                    showingFront = !showingFront
                    hasDecodedFrame = true
                }
            } catch (_: Throwable) {
            }
        }
    }

    override fun doFrame(frameTimeNanos: Long) {
        if (!running || targetFps <= 0 || !isAttachedToWindow) return
        val intervalNs = 1_000_000_000L / targetFps
        if (lastFrameNs == 0L || frameTimeNanos - lastFrameNs >= intervalNs) {
            lastFrameNs = frameTimeNanos
            val next = currentFrame + 1
            if (next >= frameCount) {
                if (loopClip) {
                    currentFrame = 0
                    decodeFrame(0)
                    invalidate()
                } else {
                    stopChoreographer()
                    onOneShotFinished?.invoke()
                    return
                }
            } else {
                currentFrame = next
                decodeFrame(currentFrame)
                invalidate()
            }
        }
        Choreographer.getInstance().postFrameCallback(this)
    }

    private fun startChoreographer() {
        if (running) return
        running = true
        lastFrameNs = 0L
        Choreographer.getInstance().postFrameCallback(this)
    }

    fun stopChoreographer() {
        if (!running) return
        running = false
        Choreographer.getInstance().removeFrameCallback(this)
    }

    fun releaseMemoryOnTrim() {
        stopChoreographer()
        closeDecoder()
    }

    private fun closeDecoder() {
        activeAssetPath = ""
        runCatching { regionDecoder?.recycle() }
        regionDecoder = null
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (targetFps > 0 && windowVisibility == VISIBLE) {
            if (regionDecoder == null && currentState != WallClingState.HIDDEN) {
                applySkinAndState(currentSkinId, currentState)
            } else {
                startChoreographer()
            }
        }
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (visibility == VISIBLE && targetFps > 0) {
            startChoreographer()
        } else {
            stopChoreographer()
        }
    }

    override fun onDetachedFromWindow() {
        stopChoreographer()
        closeDecoder()
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 1f || h <= 1f) return

        if (hasDecodedFrame) {
            val bmp = if (showingFront) frontBitmap else backBitmap
            val size = minOf(w, h)
            val left = (w - size) * 0.5f
            val top = h - size
            dstRect.set(left, top, left + size, h)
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
