package com.sena.promptpet.ui

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.util.TypedValue
import android.view.View
import android.view.animation.DecelerateInterpolator

/**
 * Custom vector-drawn top-bar arrow/collapse button (`40×42dp` / `44×52dp` touch target,
 * `16×16dp` rounded `2dp`-stroke vector icon, quiet press-only pill option to eliminate heavy idle visual clutter).
 */
class SenaTopArrowView(context: Context) : View(context) {

    enum class IconMode {
        /** Idle keyboard collapse emblem (downward chevron + subtle floor bar). */
        COLLAPSE_KEYBOARD,
        /** Composing candidate bar expand/fold chevron (rotates 0° ↔ 180° in 180ms). */
        CANDIDATE_CHEVRON,
        /** Dismiss / close panel or association strip ('✕'). */
        CLOSE_CROSS,
    }

    var iconMode: IconMode = IconMode.COLLAPSE_KEYBOARD
        private set
    var quietBackground: Boolean = true
        set(value) {
            if (field != value) {
                field = value
                invalidate()
            }
        }
    private var isExpanded: Boolean = false
    private var chevronRotationDeg: Float = 0f
    private var rotateAnimator: ValueAnimator? = null

    private var strokeColor: Int = Color.parseColor("#4B5563")
    private var pillFillColor: Int = Color.parseColor("#14000000")

    private val pillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val iconPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val pillRect = RectF()
    private val iconPath = Path()

    private fun dp(v: Float): Float =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics)

    init {
        isClickable = true
        isFocusable = true
        minimumWidth = dp(40f).toInt()
        minimumHeight = dp(42f).toInt()
        iconPaint.strokeWidth = dp(2f)
    }

    override fun setPressed(pressed: Boolean) {
        val changed = isPressed != pressed
        super.setPressed(pressed)
        if (changed) invalidate()
    }

    fun applyColors(strokeHex: String, pillBgHex: String) {
        strokeColor = runCatching { Color.parseColor(strokeHex) }.getOrDefault(strokeColor)
        pillFillColor = runCatching {
            val base = Color.parseColor(pillBgHex)
            Color.argb(128, Color.red(base), Color.green(base), Color.blue(base))
        }.getOrDefault(pillFillColor)
        invalidate()
    }

    fun setState(mode: IconMode, expanded: Boolean = false, animate: Boolean = true) {
        val modeChanged = iconMode != mode
        val expandedChanged = isExpanded != expanded
        iconMode = mode
        isExpanded = expanded

        val targetDeg = if (mode == IconMode.CANDIDATE_CHEVRON && expanded) 180f else 0f
        if (!animate || modeChanged) {
            rotateAnimator?.cancel()
            chevronRotationDeg = targetDeg
            invalidate()
            return
        }
        if (expandedChanged || chevronRotationDeg != targetDeg) {
            rotateAnimator?.cancel()
            rotateAnimator = ValueAnimator.ofFloat(chevronRotationDeg, targetDeg).apply {
                duration = 180L
                interpolator = DecelerateInterpolator()
                addUpdateListener {
                    chevronRotationDeg = it.animatedValue as Float
                    invalidate()
                }
                start()
            }
        }
    }

    override fun onDetachedFromWindow() {
        rotateAnimator?.cancel()
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val cx = width * 0.5f
        val cy = height * 0.5f

        if (!quietBackground || isPressed) {
            val pillHalf = dp(14f)
            pillRect.set(cx - pillHalf, cy - pillHalf, cx + pillHalf, cy + pillHalf)
            pillPaint.color = pillFillColor
            canvas.drawRoundRect(pillRect, dp(9f), dp(9f), pillPaint)
        }

        iconPaint.color = strokeColor
        iconPaint.strokeWidth = dp(1.9f)
        val half = dp(4.8f)

        when (iconMode) {
            IconMode.COLLAPSE_KEYBOARD -> {
                iconPath.reset()
                iconPath.moveTo(cx - half, cy - dp(2.8f))
                iconPath.lineTo(cx, cy + dp(2.0f))
                iconPath.lineTo(cx + half, cy - dp(2.8f))
                canvas.drawPath(iconPath, iconPaint)
                canvas.drawLine(cx - dp(4.4f), cy + dp(4.8f), cx + dp(4.4f), cy + dp(4.8f), iconPaint)
            }
            IconMode.CANDIDATE_CHEVRON -> {
                canvas.save()
                canvas.rotate(chevronRotationDeg, cx, cy)
                iconPath.reset()
                iconPath.moveTo(cx - half, cy - dp(2.0f))
                iconPath.lineTo(cx, cy + dp(3.0f))
                iconPath.lineTo(cx + half, cy - dp(2.0f))
                canvas.drawPath(iconPath, iconPaint)
                canvas.restore()
            }
            IconMode.CLOSE_CROSS -> {
                val r = dp(4.2f)
                canvas.drawLine(cx - r, cy - r, cx + r, cy + r, iconPaint)
                canvas.drawLine(cx + r, cy - r, cx - r, cy + r, iconPaint)
            }
        }
    }
}
