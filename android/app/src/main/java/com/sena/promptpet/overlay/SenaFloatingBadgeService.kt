package com.sena.promptpet.overlay

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat
import com.sena.promptpet.MainActivity
import com.sena.promptpet.R
import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.PromptHistoryStore
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.core.SenaTactileAudioEngine
import com.sena.promptpet.ui.PeekingSenaView
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

/**
 * Milestone 1B — 44dp Magnetic Edge-Tucked Floating Star Badge (`SYSTEM_ALERT_WINDOW`).
 *
 * - Collapsed mode uses `FLAG_NOT_FOCUSABLE | FLAG_LAYOUT_NO_LIMITS` so it NEVER steals keyboard
 *   focus or interferes with external apps.
 * - Tucks half-way into the nearest screen edge (`24dp` visible, `0.68` alpha) after 3 seconds idle.
 * - Tapping expands an instant mini quick-optimize card over the current app, then collapses back
 *   to `FLAG_NOT_FOCUSABLE` once copied or dismissed.
 */
class SenaFloatingBadgeService : Service() {

    companion object {
        private const val CHANNEL_ID = "sena_floating_badge_channel"
        private const val NOTIFICATION_ID = 27431
        private const val IDLE_TUCK_DELAY_MS = 3000L

        @Volatile
        var isRunning: Boolean = false
            private set
    }

    private lateinit var windowManager: WindowManager
    private val mainHandler = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private var activeCancel: AtomicBoolean? = null

    private var badgeView: PeekingSenaView? = null
    private var badgeParams: WindowManager.LayoutParams? = null
    private var panelView: View? = null

    private var dockedRight: Boolean = true
    private var isTucked: Boolean = false

    private val tuckRunnable = Runnable {
        applyIdleTuck(true)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return
        }
        isRunning = true
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                buildForegroundNotification(),
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, buildForegroundNotification())
        }
        mountFloatingBadge()
        scheduleIdleTuck()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        val cfg = SenaNativePrefs.loadConfig(this)
        badgeView?.loadSkinSprite(cfg.skin)
        return START_STICKY
    }

    private fun dp(v: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            v.toFloat(),
            resources.displayMetrics
        ).toInt()

    private fun buildForegroundNotification(): Notification {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.overlay_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                setShowBadge(false)
            }
            nm.createNotificationChannel(ch)
        }
        val openMain = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_sena_star)
            .setContentTitle(getString(R.string.overlay_notification_title))
            .setContentText(getString(R.string.overlay_notification_text))
            .setContentIntent(openMain)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun mountFloatingBadge() {
        val cfg = SenaNativePrefs.loadConfig(this)
        val sizePx = dp(44)
        val screenW = resources.displayMetrics.widthPixels
        val screenH = resources.displayMetrics.heightPixels

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val params = WindowManager.LayoutParams(
            sizePx,
            sizePx,
            overlayType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = screenW - sizePx - dp(6)
            y = (screenH * 0.36f).toInt()
        }
        badgeParams = params

        val view = PeekingSenaView(this, PeekingSenaView.Mode.ROUND_STAR_BADGE).apply {
            loadSkinSprite(cfg.skin)
            alpha = 0.96f
        }

        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        var downRawX = 0f
        var downRawY = 0f
        var startX = 0
        var startY = 0
        var dragged = false

        view.setOnTouchListener { _, ev ->
            val lp = badgeParams ?: return@setOnTouchListener false
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    mainHandler.removeCallbacks(tuckRunnable)
                    if (isTucked) applyIdleTuck(false)
                    downRawX = ev.rawX
                    downRawY = ev.rawY
                    startX = lp.x
                    startY = lp.y
                    dragged = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = ev.rawX - downRawX
                    val dy = ev.rawY - downRawY
                    if (!dragged && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
                        dragged = true
                    }
                    if (dragged) {
                        val sw = resources.displayMetrics.widthPixels
                        val sh = resources.displayMetrics.heightPixels
                        lp.x = (startX + dx.toInt()).coerceIn(0, sw - sizePx)
                        lp.y = (startY + dy.toInt()).coerceIn(dp(72), sh - sizePx - dp(72))
                        safeUpdateViewLayout(view, lp)
                    }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (!dragged) {
                        SenaTactileAudioEngine.onLightTap(this@SenaFloatingBadgeService, view)
                        toggleMiniQuickPanel()
                    } else {
                        snapBadgeToNearestEdge()
                        scheduleIdleTuck()
                    }
                    true
                }
                else -> false
            }
        }

        badgeView = view
        windowManager.addView(view, params)
    }

    private fun snapBadgeToNearestEdge() {
        val view = badgeView ?: return
        val lp = badgeParams ?: return
        val sw = resources.displayMetrics.widthPixels
        val sizePx = dp(44)
        dockedRight = (lp.x + sizePx / 2) > (sw / 2)
        val targetX = if (dockedRight) sw - sizePx - dp(6) else dp(6)

        ValueAnimator.ofInt(lp.x, targetX).apply {
            duration = 190L
            addUpdateListener { anim ->
                lp.x = anim.animatedValue as Int
                safeUpdateViewLayout(view, lp)
            }
            start()
        }
    }

    private fun applyIdleTuck(tuck: Boolean) {
        val view = badgeView ?: return
        val lp = badgeParams ?: return
        isTucked = tuck
        val sw = resources.displayMetrics.widthPixels
        val sizePx = dp(44)
        val visiblePx = dp(24)
        val hidePx = sizePx - visiblePx

        val targetX = if (dockedRight) {
            if (tuck) sw - visiblePx else sw - sizePx - dp(6)
        } else {
            if (tuck) -hidePx else dp(6)
        }
        view.animate().alpha(if (tuck) 0.68f else 0.96f).setDuration(180L).start()
        ValueAnimator.ofInt(lp.x, targetX).apply {
            duration = 180L
            addUpdateListener { anim ->
                lp.x = anim.animatedValue as Int
                safeUpdateViewLayout(view, lp)
            }
            start()
        }
    }

    private fun scheduleIdleTuck() {
        mainHandler.removeCallbacks(tuckRunnable)
        if (panelView == null) {
            mainHandler.postDelayed(tuckRunnable, IDLE_TUCK_DELAY_MS)
        }
    }

    private fun toggleMiniQuickPanel() {
        if (panelView != null) {
            dismissMiniQuickPanel()
        } else {
            showMiniQuickPanel()
        }
    }

    private fun showMiniQuickPanel() {
        if (panelView != null) return
        mainHandler.removeCallbacks(tuckRunnable)
        if (isTucked) applyIdleTuck(false)

        val cfg = SenaNativePrefs.loadConfig(this)
        val isEn = cfg.isEn
        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val lp = WindowManager.LayoutParams(
            (resources.displayMetrics.widthPixels * 0.90f).toInt().coerceAtMost(dp(380)),
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType,
            WindowManager.LayoutParams.FLAG_DIM_BEHIND,
            PixelFormat.TRANSLUCENT
        ).apply {
            dimAmount = 0.26f
            gravity = Gravity.CENTER
            softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(14))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FCFAF6"))
                cornerRadius = dp(18).toFloat()
                setStroke(dp(1), Color.parseColor("#26181B25"))
            }
        }

        val topRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val titleTv = TextView(this).apply {
            text = if (isEn) "✦ Sena Quick Optimize" else "✦ 星奈悬浮快改"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setTypeface(typeface, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        topRow.addView(titleTv)

        val openAppBtn = TextView(this).apply {
            text = if (isEn) "Full Panel ↗" else "完整面板 ↗"
            setTextColor(Color.parseColor("#0284C7"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setPadding(dp(8), dp(4), dp(8), dp(4))
            setOnClickListener {
                SenaTactileAudioEngine.onLightTap(this@SenaFloatingBadgeService, this)
                dismissMiniQuickPanel()
                startActivity(Intent(this@SenaFloatingBadgeService, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                })
            }
        }
        topRow.addView(openAppBtn)

        val closeTv = TextView(this).apply {
            text = "✕"
            setTextColor(Color.parseColor("#686E80"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(dp(8), dp(4), dp(4), dp(4))
            setOnClickListener { dismissMiniQuickPanel() }
        }
        topRow.addView(closeTv)
        card.addView(topRow)

        var panelRoleId = SenaNativePrefs.getSelectedQuickRole(this)
        val roleChips = mutableMapOf<String, TextView>()
        fun refreshMiniRoleChips() {
            for ((rid, tv) in roleChips) {
                val active = rid == panelRoleId
                tv.setTextColor(Color.parseColor(if (active) "#0369A1" else "#4A5060"))
                tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
                tv.background = GradientDrawable().apply {
                    setColor(Color.parseColor(if (active) "#1E0EA5E9" else "#F3F0EA"))
                    cornerRadius = dp(999).toFloat()
                    setStroke(dp(1), Color.parseColor(if (active) "#0EA5E9" else "#18181B25"))
                }
            }
        }
        val roleScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        val roleRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (role in SenaNativePrefs.orderedQuickRoleOptions(this, cfg)) {
            val chip = TextView(this).apply {
                text = role.displayShort(isEn)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setPadding(dp(9), dp(5), dp(9), dp(5))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(5) }
                setOnClickListener {
                    SenaTactileAudioEngine.onLightTap(this@SenaFloatingBadgeService, this)
                    panelRoleId = role.id
                    SenaNativePrefs.setSelectedQuickRole(this@SenaFloatingBadgeService, role.id)
                    refreshMiniRoleChips()
                }
            }
            roleChips[role.id] = chip
            roleRow.addView(chip)
        }
        refreshMiniRoleChips()
        roleScroll.addView(roleRow)
        card.addView(roleScroll)

        val clipInitial = readClipboardText().take(2000)
        val inputBox = EditText(this).apply {
            hint = if (isEn) "Type or paste draft here…" else "在此输入口语草稿（已自动带入剪贴板）…"
            setText(clipInitial)
            setTextColor(Color.parseColor("#181B25"))
            setHintTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            minLines = 2
            maxLines = 4
            setPadding(dp(10), dp(8), dp(10), dp(8))
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), Color.parseColor("#20181B25"))
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        card.addView(inputBox)

        val outScroll = ScrollView(this).apply {
            visibility = View.GONE
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#F3F0EA"))
                cornerRadius = dp(10).toFloat()
            }
            setPadding(dp(10), dp(8), dp(10), dp(8))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(140)
            ).apply { topMargin = dp(8) }
        }
        val outTv = TextView(this).apply {
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTextIsSelectable(true)
        }
        outScroll.addView(outTv)
        card.addView(outScroll)

        val runBtn = Button(this).apply {
            text = if (isEn) "✦ Optimize & Copy" else "✦ 一键优化并复制"
            isAllCaps = false
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0284C7"))
                cornerRadius = dp(10).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(40)
            ).apply { topMargin = dp(10) }
        }

        runBtn.setOnClickListener {
            SenaTactileAudioEngine.onActionClick(this@SenaFloatingBadgeService, runBtn)
            val draft = inputBox.text?.toString().orEmpty().trim()
            if (draft.isEmpty()) return@setOnClickListener
            activeCancel?.set(true)
            val cancel = AtomicBoolean(false)
            activeCancel = cancel
            outScroll.visibility = View.VISIBLE
            outTv.text = if (isEn) "Streaming…" else "星奈正在优化…"
            runBtn.isEnabled = false
            badgeView?.setCastingPulse(true)

            SenaNativePrefs.recordRoleUsageIfExplicit(this@SenaFloatingBadgeService, panelRoleId)
            worker.execute {
                val res = PromptCompilerEngine.streamOptimize(
                    rawInput = draft,
                    selectedRoleId = panelRoleId,
                    thinkingMode = cfg.defaultThinkingMode,
                    cfg = cfg,
                    cancelFlag = cancel,
                    autoAppendMissing = true,
                    onRoleMatched = { roleTitle ->
                        mainHandler.post { titleTv.text = "✦ $roleTitle" }
                    },
                    onPartialUpdate = { partial ->
                        mainHandler.post { outTv.text = partial }
                    }
                )
                mainHandler.post {
                    if (cancel.get()) return@post
                    badgeView?.setCastingPulse(false)
                    runBtn.isEnabled = true
                    if (res.ok) {
                        outTv.text = res.optimizedPrompt
                        writeClipboardText(res.optimizedPrompt)
                        SenaTactileAudioEngine.onOptimizationSuccess(this@SenaFloatingBadgeService, runBtn)
                        PromptHistoryStore.recordOptimization(
                            context = this@SenaFloatingBadgeService,
                            rawDraft = draft,
                            optimizedPrompt = res.optimizedPrompt,
                            roleId = res.matchedRoleId,
                            roleTitle = res.matchedRoleTitle,
                            sourceChannel = "floating_badge"
                        )
                        Toast.makeText(
                            this@SenaFloatingBadgeService,
                            if (isEn) "Optimized & copied! Paste anywhere ✦" else "已优化并写入剪贴板，回输入框直接粘贴 ✦",
                            Toast.LENGTH_SHORT
                        ).show()
                    } else {
                        outTv.text = res.error ?: "Error"
                    }
                }
            }
        }
        card.addView(runBtn)

        panelView = card
        windowManager.addView(card, lp)
    }

    private fun dismissMiniQuickPanel() {
        activeCancel?.set(true)
        badgeView?.setCastingPulse(false)
        panelView?.let { v ->
            try {
                windowManager.removeView(v)
            } catch (_: Exception) {
            }
        }
        panelView = null
        scheduleIdleTuck()
    }

    private fun readClipboardText(): String {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return ""
        val item = cm.primaryClip?.getItemAt(0) ?: return ""
        return item.coerceToText(this)?.toString().orEmpty().trim()
    }

    private fun writeClipboardText(text: String) {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        cm.setPrimaryClip(ClipData.newPlainText("Sena Prompt", text))
    }

    private fun safeUpdateViewLayout(v: View, lp: WindowManager.LayoutParams) {
        if (!v.isAttachedToWindow) return
        try {
            windowManager.updateViewLayout(v, lp)
        } catch (_: Exception) {
        }
    }

    override fun onDestroy() {
        isRunning = false
        mainHandler.removeCallbacksAndMessages(null)
        dismissMiniQuickPanel()
        badgeView?.let { v ->
            try {
                windowManager.removeView(v)
            } catch (_: Exception) {
            }
        }
        badgeView = null
        worker.shutdownNow()
        super.onDestroy()
    }
}
