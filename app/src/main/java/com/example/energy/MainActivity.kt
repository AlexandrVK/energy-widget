package com.example.energy

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.time.Instant
import kotlin.math.atan2
import kotlin.math.sqrt

// Полноэкранный циферблат: тап по зоне графика показывает отрезок статуса, тап по полосатой зоне аварии — данные аварии
class DialView(ctx: Context) : View(ctx) {
    var day: Day? = null
    var baselineDay: Day? = null
    var baselineGpvId = -1
    var mode12 = false
    var dark = false
    var gpvId = -1
    var badges: List<String> = emptyList()
    var warning: String? = null
    var emergencies: List<Emergency> = emptyList()
    var info: List<String> = emptyList()
    var showHand = true
    var banner: String? = null
    var onSlot: ((Int) -> Unit)? = null
    var onEmergency: ((List<Emergency>) -> Unit)? = null

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val density = resources.displayMetrics.density
        val minDial = (240f * density).toInt()
        val w = if (MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.UNSPECIFIED) {
            minDial
        } else {
            MeasureSpec.getSize(widthMeasureSpec)
        }
        val preferred = if (w > 0) minOf(w, minDial) else minDial
        val h = when (MeasureSpec.getMode(heightMeasureSpec)) {
            MeasureSpec.EXACTLY -> MeasureSpec.getSize(heightMeasureSpec)
            MeasureSpec.AT_MOST -> minOf(preferred, MeasureSpec.getSize(heightMeasureSpec))
            else -> preferred
        }
        setMeasuredDimension(w, h)
    }

    override fun onDraw(c: Canvas) {
        val s = minOf(width, height).toFloat()
        c.translate((width - s) / 2f, (height - s) / 2f)
        drawDial(
            c, s, day, gpvId, System.currentTimeMillis(),
            badges = badges,
            warning = warning,
            emergencies = emergencies,
            info = info,
            mode12 = mode12,
            dark = dark,
            showHand = showHand,
            banner = banner,
            baselineDay = baselineDay,
            baselineGpvId = baselineGpvId
        )
    }

    private fun hitEmergenciesAt(minute: Float): List<Emergency> {
        if (emergencies.isEmpty()) return emptyList()
        val dayDate = day?.date ?: Instant.ofEpochMilli(System.currentTimeMillis()).atZone(KYIV).toLocalDate()
        return emergencies.filter { em ->
            val range = emergencyMinuteRange(em, dayDate)
            range != null && minute >= range.first && minute <= range.second
        }
    }

    override fun onTouchEvent(e: MotionEvent): Boolean {
        if (e.action == MotionEvent.ACTION_UP) {
            val s = minOf(width, height).toFloat()
            val dx = e.x - width / 2f
            val dy = e.y - height / 2f
            val dist = sqrt(dx * dx + dy * dy)
            val rr = s / 2f * DIAL_RADIUS_RATIO
            var deg = Math.toDegrees(atan2(dx.toDouble(), -dy.toDouble())).toFloat()
            if (deg < 0f) deg += 360f
            if (mode12) {
                // 12 часов: внешнее кольцо 12–24, внутреннее 0–12
                val outerIn = DIAL_RING_OUTER_IN * rr
                val outerOut = DIAL_RING_OUTER_OUT * rr
                val innerIn = DIAL_RING_INNER_IN * rr
                val innerOut = DIAL_RING_INNER_OUT * rr
                when {
                    dist >= outerIn && dist <= 0.80f * rr -> {
                        val outerEmOut = ringEmergencyOuterRadius(outerIn, outerOut)
                        val hit = if (dist <= outerEmOut) hitEmergenciesAt(720f + deg * 2f) else emptyList()
                        if (hit.isNotEmpty()) {
                            onEmergency?.invoke(hit)
                        } else {
                            val k = (deg / 15f).toInt().coerceIn(0, 23)
                            onSlot?.invoke(24 + k)
                        }
                    }
                    dist >= innerIn && dist < outerIn -> {
                        val innerEmOut = ringEmergencyOuterRadius(innerIn, innerOut)
                        val hit = if (dist <= innerEmOut) hitEmergenciesAt(deg * 2f) else emptyList()
                        if (hit.isNotEmpty()) {
                            onEmergency?.invoke(hit)
                        } else {
                            val k = (deg / 15f).toInt().coerceIn(0, 23)
                            onSlot?.invoke(k)
                        }
                    }
                }
            } else if (dist <= s / 2f) {
                val hit = if (dist <= DIAL_EMERGENCY_24_RATIO * rr) hitEmergenciesAt(deg * 4f) else emptyList()
                if (hit.isNotEmpty()) {
                    onEmergency?.invoke(hit)
                } else {
                    onSlot?.invoke((deg / 7.5f).toInt().coerceIn(0, SLOTS - 1))
                }
            }
            performClick()
        }
        return true
    }
}

class MainActivity : Activity() {
    private lateinit var dial: DialView
    private lateinit var hint: TextView
    private lateinit var profileBar: LinearLayout
    private lateinit var leftCol: LinearLayout
    private lateinit var countdownCard: LinearLayout
    private lateinit var widgetLegendCard: LinearLayout
    private lateinit var legendCard: LinearLayout
    private lateinit var forecastBtn: Button
    private var appliedDark = false
    private var showingForecast = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private val minuteTickRunnable = Runnable {
        if (!isFinishing && !isDestroyed) {
            reload()
            scheduleMinuteTick()
        }
    }

    override fun onCreate(b: Bundle?) {
        appliedDark = applyAppTheme(this)
        super.onCreate(b)

        profileBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(10), dp(12), dp(4))
        }
        val profileScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            addView(profileBar)
        }

        dial = DialView(this).apply {
            onSlot = { showSlot(it) }
            onEmergency = { showEmergencies(it) }
        }
        hint = TextView(this).apply {
            textSize = 14f
            setPadding(dp(14), dp(6), dp(14), dp(8))
        }

        forecastBtn = button("Завтра") {
            showingForecast = !showingForecast
            reload()
        }.apply {
            visibility = View.GONE
        }

        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        row.addView(
            button("Настройки") { startActivity(Intent(this, SettingsActivity::class.java)) },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )
        row.addView(
            forecastBtn,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )
        row.addView(
            button("Обновить") { refreshNow() },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )

        countdownCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(10), dp(6), dp(10), dp(6))
            visibility = View.GONE
        }
        widgetLegendCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(10), dp(6), dp(10), dp(6))
            isClickable = true
            isFocusable = true
            setOnClickListener { showWidgetColorsDialog() }
            visibility = View.GONE
        }
        leftCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.BOTTOM
            addView(
                countdownCard,
                LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
            )
            addView(
                widgetLegendCard,
                LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { setMargins(0, dp(6), 0, 0) }
            )
        }
        legendCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(10), dp(6), dp(10), dp(6))
        }
        val bottomRow = AdaptiveBottomLayout(this, leftCol, legendCard).apply {
            setPadding(dp(12), dp(0), dp(12), dp(6))
        }

        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(
                profileScroll,
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            )
            addView(
                hint,
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            )
            addView(
                dial,
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            )
            addView(
                bottomRow,
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            )
        }
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            addView(
                content,
                ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            )
        }

        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(
            scroll,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        )
        root.addView(
            row,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        )
        setContentView(root)
    }

    override fun onStart() {
        super.onStart()
        // Состояние просмотра прогноза не запоминается: при открытии окна всегда показываем текущий день
        showingForecast = false
    }

    override fun onResume() {
        super.onResume()
        if (isDarkTheme(this) != appliedDark) {
            recreate()
            return
        }
        reload()
        scheduleMinuteTick()
        if (!hasWidgets(this)) {
            cancelBackgroundWork(this)
            if (!recentlyRefreshed()) {
                refreshNow()
            }
        } else {
            schedule(this)
            if (needsScheduleRefresh(this) && !recentlyRefreshed()) {
                refreshNow()
            }
        }
    }

    override fun onPause() {
        super.onPause()
        mainHandler.removeCallbacks(minuteTickRunnable)
    }

    private fun scheduleMinuteTick() {
        mainHandler.removeCallbacks(minuteTickRunnable)
        val delayMs = 60_000L - (System.currentTimeMillis() % 60_000L) + 150L
        mainHandler.postDelayed(minuteTickRunnable, delayMs)
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun button(label: String, action: () -> Unit) = Button(this).apply {
        text = label
        setOnClickListener { action() }
    }

    private fun pill(label: String, active: Boolean, dark: Boolean, onClick: () -> Unit): TextView {
        val bg = GradientDrawable().apply {
            cornerRadius = dp(18).toFloat()
            when {
                active -> setColor(0xFF1565C0.toInt())
                dark -> {
                    setColor(0xFF2C2C2C.toInt())
                    setStroke(dp(1).coerceAtLeast(1), 0xFF555555.toInt())
                }
                else -> {
                    setColor(0xFFE8E8E8.toInt())
                    setStroke(dp(1).coerceAtLeast(1), 0xFFBDBDBD.toInt())
                }
            }
        }
        return TextView(this).apply {
            text = label
            textSize = 14f
            gravity = Gravity.CENTER
            minHeight = dp(36)
            setPadding(dp(14), dp(6), dp(14), dp(6))
            setTextColor(
                when {
                    active -> Color.WHITE
                    dark -> 0xFFEEEEEE.toInt()
                    else -> 0xFF212121.toInt()
                }
            )
            setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            background = bg
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }
    }

    private fun renderProfileBar(profiles: List<AddressProfile>, active: AddressProfile, dark: Boolean) {
        profileBar.removeAllViews()
        val gap = dp(8)
        profiles.forEach { prof ->
            val isActive = prof.id == active.id
            val view = pill(prof.displayName(), isActive, dark) {
                if (!isActive) switchProfile(prof)
            }
            val lp = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { setMargins(0, 0, gap, 0) }
            profileBar.addView(view, lp)
        }
        val addBtn = pill("+", active = false, dark = dark) {
            startActivity(
                Intent(this, SettingsActivity::class.java)
                    .putExtra(EXTRA_NEW_PROFILE, true)
            )
        }.apply { contentDescription = "Добавить профиль" }
        profileBar.addView(
            addBtn,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        )
    }

    // Адаптивный нижний блок: ставит левую колонку и легенду рядом, если хватает ширины,
    // иначе переносит их друг под друга на всю ширину (для узких экранов и крупного шрифта).
    private inner class AdaptiveBottomLayout(
        ctx: Context,
        private val leftView: View,
        private val rightView: View
    ) : ViewGroup(ctx) {
        private val hGap = dp(8)
        private val vGap = dp(6)
        private var stacked = false

        init {
            addView(leftView)
            addView(rightView)
        }

        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val totalW = MeasureSpec.getSize(widthMeasureSpec)
            val availW = (totalW - paddingLeft - paddingRight).coerceAtLeast(0)
            val leftVisible = leftView.visibility != View.GONE
            val rightVisible = rightView.visibility != View.GONE

            if (!leftVisible && !rightVisible) {
                stacked = false
                setMeasuredDimension(totalW, paddingTop + paddingBottom)
                return
            }

            if (!leftVisible) {
                stacked = false
                rightView.measure(
                    MeasureSpec.makeMeasureSpec(availW, MeasureSpec.AT_MOST),
                    MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
                )
                setMeasuredDimension(totalW, rightView.measuredHeight + paddingTop + paddingBottom)
                return
            }

            if (!rightVisible) {
                stacked = false
                leftView.measure(
                    MeasureSpec.makeMeasureSpec(availW, MeasureSpec.EXACTLY),
                    MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
                )
                setMeasuredDimension(totalW, leftView.measuredHeight + paddingTop + paddingBottom)
                return
            }

            rightView.measure(
                MeasureSpec.makeMeasureSpec(availW, MeasureSpec.AT_MOST),
                MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
            )
            val rightNaturalW = rightView.measuredWidth
            val remW = availW - rightNaturalW - hGap
            val dm = context.resources.displayMetrics
            val fontScale = context.resources.configuration.fontScale.coerceAtLeast(1f)
            val minLeftW = (132f * dm.density * fontScale).toInt()

            if (remW >= minLeftW) {
                stacked = false
                leftView.measure(
                    MeasureSpec.makeMeasureSpec(remW, MeasureSpec.EXACTLY),
                    MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
                )
                val h = maxOf(leftView.measuredHeight, rightView.measuredHeight)
                setMeasuredDimension(totalW, h + paddingTop + paddingBottom)
            } else {
                stacked = true
                val exactW = MeasureSpec.makeMeasureSpec(availW, MeasureSpec.EXACTLY)
                val unspecH = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
                leftView.measure(exactW, unspecH)
                rightView.measure(exactW, unspecH)
                val h = leftView.measuredHeight + vGap + rightView.measuredHeight
                setMeasuredDimension(totalW, h + paddingTop + paddingBottom)
            }
        }

        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            val leftVisible = leftView.visibility != View.GONE
            val rightVisible = rightView.visibility != View.GONE
            val contentLeft = paddingLeft
            val contentRight = (r - l) - paddingRight
            val contentTop = paddingTop
            val contentBottom = (b - t) - paddingBottom

            when {
                !leftVisible && !rightVisible -> return
                !leftVisible -> {
                    val rw = rightView.measuredWidth
                    val rh = rightView.measuredHeight
                    rightView.layout(contentRight - rw, contentBottom - rh, contentRight, contentBottom)
                }
                !rightVisible -> {
                    leftView.layout(contentLeft, contentTop, contentLeft + leftView.measuredWidth, contentTop + leftView.measuredHeight)
                }
                stacked -> {
                    val lh = leftView.measuredHeight
                    leftView.layout(contentLeft, contentTop, contentLeft + leftView.measuredWidth, contentTop + lh)
                    val ry = contentTop + lh + vGap
                    rightView.layout(contentLeft, ry, contentLeft + rightView.measuredWidth, ry + rightView.measuredHeight)
                }
                else -> {
                    val lh = leftView.measuredHeight
                    val rh = rightView.measuredHeight
                    leftView.layout(contentLeft, contentBottom - lh, contentLeft + leftView.measuredWidth, contentBottom)
                    rightView.layout(contentRight - rightView.measuredWidth, contentBottom - rh, contentRight, contentBottom)
                }
            }
        }
    }

    private enum class SwatchKind { SOLID, EMERGENCY, CHANGED_RIM }

    private inner class LegendSwatchView(
        ctx: Context,
        private val kind: SwatchKind,
        private val color: Int = 0
    ) : View(ctx) {
        private val rPx = dp(3).toFloat()
        private val rect = RectF()
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val border = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }

        override fun onDraw(c: Canvas) {
            val w = width.toFloat()
            val h = height.toFloat()
            rect.set(0.5f, 0.5f, w - 0.5f, h - 0.5f)
            when (kind) {
                SwatchKind.SOLID -> {
                    paint.shader = null
                    paint.style = Paint.Style.FILL
                    paint.color = color
                    c.drawRoundRect(rect, rPx, rPx, paint)
                }
                SwatchKind.EMERGENCY -> {
                    val stripe = (w * 0.45f).coerceAtLeast(4f)
                    paint.style = Paint.Style.FILL
                    paint.shader = LinearGradient(
                        0f, 0f, stripe, stripe,
                        intArrayOf(0xFFD32F2F.toInt(), 0xFFD32F2F.toInt(), 0xFFFFC107.toInt(), 0xFFFFC107.toInt()),
                        floatArrayOf(0f, 0.5f, 0.5f, 1f),
                        Shader.TileMode.REPEAT
                    )
                    c.drawRoundRect(rect, rPx, rPx, paint)
                    border.strokeWidth = dp(1).coerceAtLeast(1).toFloat()
                    border.color = 0xFF8E0000.toInt()
                    c.drawRoundRect(rect, rPx, rPx, border)
                }
                SwatchKind.CHANGED_RIM -> {
                    paint.shader = null
                    paint.style = Paint.Style.FILL
                    paint.color = colorOf(PowerStatus.POWER_ON)
                    c.drawRoundRect(rect, rPx, rPx, paint)
                    val bandH = (h * 0.34f).coerceAtLeast(3f)
                    paint.color = colorOf(PowerStatus.OUTAGE)
                    c.drawRect(0.5f, 0.5f, w - 0.5f, bandH, paint)
                }
            }
        }
    }

    private fun cardBackground(dark: Boolean): GradientDrawable = GradientDrawable().apply {
        cornerRadius = dp(10).toFloat()
        if (dark) {
            setColor(0xFF222222.toInt())
            setStroke(dp(1).coerceAtLeast(1), 0xFF3E3E3E.toInt())
        } else {
            setColor(0xFFF5F5F5.toInt())
            setStroke(dp(1).coerceAtLeast(1), 0xFFDCDCDC.toInt())
        }
    }

    private fun createOvalPreview(
        text: String,
        style: CountdownPillStyle,
        textSp: Float,
        padH: Int,
        padV: Int
    ): TextView {
        val bg = GradientDrawable().apply {
            cornerRadius = dp(999).toFloat()
            setColor(style.bgColor)
            setStroke((1.5f * resources.displayMetrics.density).toInt().coerceAtLeast(1), style.strokeColor)
        }
        return TextView(this).apply {
            this.text = text
            textSize = textSp
            maxLines = 1
            gravity = Gravity.CENTER
            setTextColor(style.textColor)
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(padH), dp(padV), dp(padH), dp(padV))
            background = bg
        }
    }

    private fun updateLeftColVisibility() {
        val hasCountdown = countdownCard.visibility == View.VISIBLE
        val hasWidgetLegend = widgetLegendCard.visibility == View.VISIBLE
        leftCol.visibility = if (hasCountdown || hasWidgetLegend) View.VISIBLE else View.GONE
        val lp = widgetLegendCard.layoutParams as? LinearLayout.LayoutParams ?: return
        val topMargin = if (hasCountdown) dp(6) else 0
        if (lp.topMargin != topMargin) {
            lp.topMargin = topMargin
            widgetLegendCard.layoutParams = lp
        }
    }

    private fun renderCountdown(countdown: CountdownState?, dark: Boolean) {
        countdownCard.removeAllViews()
        if (countdown == null || countdown.lines.isEmpty()) {
            countdownCard.visibility = View.GONE
            updateLeftColVisibility()
            return
        }
        countdownCard.visibility = View.VISIBLE
        countdownCard.background = cardBackground(dark)
        val labelColor = if (dark) 0xFFBBBBBB.toInt() else 0xFF555555.toInt()
        countdown.lines.forEachIndexed { idx, item ->
            val block = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                if (idx > 0) setPadding(0, dp(4), 0, 0)
            }
            block.addView(TextView(this).apply {
                text = item.label
                textSize = 11f
                setTextColor(labelColor)
            })
            block.addView(TextView(this).apply {
                text = formatCountdownLong(item.minutes)
                textSize = 14f
                setTypeface(null, Typeface.BOLD)
                setTextColor(countdownAccentColor(item.accent, dark))
            })
            countdownCard.addView(block)
        }
        updateLeftColVisibility()
    }

    private fun renderWidgetLegend(visible: Boolean, dark: Boolean) {
        widgetLegendCard.removeAllViews()
        if (!visible) {
            widgetLegendCard.visibility = View.GONE
            updateLeftColVisibility()
            return
        }
        widgetLegendCard.visibility = View.VISIBLE
        widgetLegendCard.background = cardBackground(dark)
        val titleColor = if (dark) 0xFF90CAF9.toInt() else 0xFF1565C0.toInt()
        val subColor = if (dark) 0xFFCCCCCC.toInt() else 0xFF444444.toInt()

        widgetLegendCard.addView(TextView(this).apply {
            text = "Овалы виджета ⓘ"
            textSize = 11.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(titleColor)
        })
        widgetLegendCard.addView(TextView(this).apply {
            text = "Фон — сейчас · цифры — цель"
            textSize = 10.5f
            setTextColor(subColor)
            setPadding(0, dp(1), 0, dp(4))
        })
        val previewRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val samples = listOf(
            Pair("25", CountdownPillStyle.YELLOW_ON_GREEN),
            Pair("01:25", CountdownPillStyle.RED_ON_GREEN),
            Pair("02:10", CountdownPillStyle.GREEN_ON_RED)
        )
        samples.forEachIndexed { idx, (txt, style) ->
            val chip = createOvalPreview(txt, style, textSp = 9.5f, padH = 5, padV = 1)
            val lp = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { if (idx > 0) setMargins(dp(4), 0, 0, 0) }
            previewRow.addView(chip, lp)
        }
        widgetLegendCard.addView(previewRow)
        updateLeftColVisibility()
    }

    private fun showWidgetColorsDialog() {
        val dark = isDarkTheme(this)
        val textColor = if (dark) 0xFFEEEEEE.toInt() else 0xFF212121.toInt()
        val subColor = if (dark) 0xFFBBBBBB.toInt() else 0xFF555555.toInt()

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(12), dp(18), dp(12))
        }
        container.addView(TextView(this).apply {
            text = "На виджете цвет фона овала означает текущий статус, а цвет цифр — ближайший переход. Если часов нет, показаны только минуты."
            textSize = 13f
            setTextColor(subColor)
            setPadding(0, 0, 0, dp(10))
        })

        val sampleTexts = mapOf(
            CountdownPillStyle.YELLOW_ON_GREEN to "25",
            CountdownPillStyle.RED_ON_GREEN to "01:25",
            CountdownPillStyle.GREEN_ON_YELLOW to "20",
            CountdownPillStyle.RED_ON_YELLOW to "15",
            CountdownPillStyle.YELLOW_ON_RED to "02:30",
            CountdownPillStyle.GREEN_ON_RED to "03:00"
        )
        CountdownPillStyle.values().forEach { style ->
            val rowView = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, dp(5), 0, dp(5))
            }
            val chip = createOvalPreview(
                sampleTexts[style] ?: "01:25",
                style,
                textSp = 12f,
                padH = 8,
                padV = 3
            ).apply { minWidth = dp(52) }
            rowView.addView(
                chip,
                LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { setMargins(0, 0, dp(10), 0) }
            )
            val descCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            descCol.addView(TextView(this).apply {
                text = style.position
                textSize = 11.5f
                setTypeface(null, Typeface.BOLD)
                setTextColor(subColor)
            })
            descCol.addView(TextView(this).apply {
                text = style.meaning
                textSize = 13f
                setTextColor(textColor)
            })
            rowView.addView(
                descCol,
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            )
            container.addView(rowView)
        }

        val scroll = ScrollView(this).apply { addView(container) }
        AlertDialog.Builder(this)
            .setTitle("Цветовая маркировка виджета")
            .setView(scroll)
            .setPositiveButton("OK", null)
            .show()
    }

    private fun renderLegend(dark: Boolean) {
        legendCard.removeAllViews()
        legendCard.background = cardBackground(dark)
        val textColor = if (dark) 0xFFDDDDDD.toInt() else 0xFF333333.toInt()
        val items = listOf(
            Triple(SwatchKind.SOLID, colorOf(PowerStatus.POWER_ON), "Свет есть"),
            Triple(SwatchKind.SOLID, colorOf(PowerStatus.POSSIBLE_ON), "Возможно со светом"),
            Triple(SwatchKind.SOLID, colorOf(PowerStatus.POSSIBLE), "Возможно без света"),
            Triple(SwatchKind.SOLID, colorOf(PowerStatus.OUTAGE), "Прогнозируемое отключение"),
            Triple(SwatchKind.SOLID, colorOf(PowerStatus.EXTRA_OUTAGE), "Дополнительное отключение"),
            Triple(SwatchKind.EMERGENCY, 0, "Авария"),
            Triple(SwatchKind.CHANGED_RIM, 0, "Было в начале суток")
        )
        val swatchSize = dp(11)
        val gap = dp(6)
        val rowPad = dp(1)
        items.forEach { (kind, color, label) ->
            val rowView = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, rowPad, 0, rowPad)
            }
            val swatch = LegendSwatchView(this, kind, color)
            rowView.addView(
                swatch,
                LinearLayout.LayoutParams(swatchSize, swatchSize).apply { setMargins(0, 0, gap, 0) }
            )
            val tv = TextView(this).apply {
                text = label
                textSize = 11.5f
                setTextColor(textColor)
            }
            rowView.addView(
                tv,
                LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    1f
                )
            )
            legendCard.addView(rowView)
        }
    }

    private fun switchProfile(selected: AddressProfile) {
        val chosen = setActiveProfile(this, selected.id)
        schedule(this)
        val needRecreate = isDarkTheme(this, chosen.theme) != appliedDark
        val appCtx = applicationContext
        markRefreshStarted()
        Thread {
            val ok = if (needsScheduleRefresh(appCtx)) {
                refreshSchedule(appCtx)
            } else {
                refreshProfileQueues(appCtx, chosen.id)
                refreshEmergency(appCtx, chosen.houseId)
            }
            if (ok) cancelCatchup(appCtx) else refreshWhenOnline(appCtx)
            updateAll(appCtx)
            runOnUiThread {
                if (!isFinishing && !isDestroyed) reload()
            }
        }.start()
        if (needRecreate) {
            recreate()
        } else {
            reload()
            updateAll(this)
        }
    }

    private fun reload() {
        val profiles = loadProfiles(this)
        val p = activeProfile(this)
        val dark = isDarkTheme(this, p.theme)
        renderProfileBar(profiles, p, dark)
        renderLegend(dark)

        val now = System.currentTimeMillis()
        val days = loadDays(this)
        val today = currentDay(days, now)
        val tomorrow = tomorrowDay(days, now)
        if (tomorrow == null) {
            showingForecast = false
        }
        forecastBtn.visibility = if (tomorrow != null) View.VISIBLE else View.GONE
        forecastBtn.text = if (showingForecast) "Сегодня" else "Завтра"

        val warn = warningText(this)
        val countdownEnabled = isCountdownEnabled(this)
        if (showingForecast && tomorrow != null) {
            dial.day = tomorrow
            dial.baselineDay = null
            dial.baselineGpvId = -1
            dial.gpvId = p.gpvId
            dial.badges = emptyList()
            dial.warning = null
            dial.emergencies = emptyList()
            dial.info = infoLines(this, p)
            dial.mode12 = p.mode12
            dial.dark = dark
            dial.showHand = false
            dial.banner = forecastBannerText(tomorrow, hasConnectionWarning = warn != null)
            dial.invalidate()
            renderCountdown(null, dark)
            renderWidgetLegend(false, dark)
            hint.text = when {
                p.gpvId < 0 -> "Выберите адрес в настройках."
                else -> "Прогноз на завтра (${formatShortDate(tomorrow.date)}). Нажмите на зону, чтобы увидеть время и статус."
            }
        } else {
            val emergencies = activeEmergencies(this, now, p.houseId)
            val countdown = if (countdownEnabled) {
                computeCountdown(today, p.gpvId, now, activeEmergency(emergencies, now) != null)
            } else {
                null
            }
            dial.day = today
            dial.baselineDay = today?.let { loadBaselineDay(this, it.date) }
            dial.baselineGpvId = today?.let { loadBaselineGpvId(this, it.date, p) } ?: p.gpvId
            dial.gpvId = p.gpvId
            dial.badges = badgesFor(today, now, p)
            dial.warning = warn
            dial.emergencies = emergencies
            dial.info = infoLines(this, p)
            dial.mode12 = p.mode12
            dial.dark = dark
            dial.showHand = true
            dial.banner = null
            dial.invalidate()
            renderCountdown(countdown, dark)
            renderWidgetLegend(countdownEnabled, dark)
            hint.text = when {
                today == null -> "Нет данных на сегодня. Нажмите «Обновить»."
                p.gpvId < 0 -> "Выберите адрес в настройках."
                else -> "Нажмите на зону, чтобы увидеть время и статус."
            }
        }
    }

    private fun refreshNow() {
        val appCtx = applicationContext
        markRefreshStarted()
        Thread {
            val ok = refreshSchedule(appCtx)
            if (ok) cancelCatchup(appCtx) else refreshWhenOnline(appCtx)
            updateAll(appCtx)
            runOnUiThread {
                if (!isFinishing && !isDestroyed) reload()
            }
        }.start()
    }

    // Показывает непрерывный отрезок планового статуса и его длительность (независимо от аварий)
    private fun showSlot(i: Int) {
        val day = dial.day ?: return
        val p = activeProfile(this)
        if (p.gpvId < 0) {
            AlertDialog.Builder(this)
                .setMessage("Группа не выбрана")
                .setPositiveButton("OK", null)
                .show()
            return
        }

        val groupTitle = p.gpvName.ifEmpty { "ГПВ" }
        val status = day.statusAt(p.gpvId, i)
        var first = i
        var last = i
        while (first > 0 && day.statusAt(p.gpvId, first - 1) == status) first--
        while (last < SLOTS - 1 && day.statusAt(p.gpvId, last + 1) == status) last++

        val shortDuration = slotDuration(first, last)
        val dateSuffix = if (showingForecast) " · завтра (${formatShortDate(day.date)})" else ""
        val dialogTitle = "${slotTime(first)} – ${slotTime(last + 1)} ($shortDuration)$dateSuffix"

        val message = when (status) {
            PowerStatus.POWER_ON, PowerStatus.POSSIBLE_ON -> {
                var fullFirst = first
                var fullLast = last
                while (fullFirst > 0 && day.statusAt(p.gpvId, fullFirst - 1).isLightSide()) fullFirst--
                while (fullLast < SLOTS - 1 && day.statusAt(p.gpvId, fullLast + 1).isLightSide()) fullLast++
                val shortLine = if (status == PowerStatus.POWER_ON) {
                    "$groupTitle: свет есть ($shortDuration)"
                } else {
                    "$groupTitle: возможно со светом ($shortDuration)"
                }
                if (fullFirst != first || fullLast != last) {
                    val fullDuration = slotDuration(fullFirst, fullLast)
                    "$shortLine\n\nСвет возможно есть с ${slotTime(fullFirst)} по ${slotTime(fullLast + 1)} ($fullDuration)"
                } else {
                    shortLine
                }
            }
            PowerStatus.OUTAGE, PowerStatus.EXTRA_OUTAGE -> {
                var hardFirst = first
                var hardLast = last
                while (hardFirst > 0 && day.statusAt(p.gpvId, hardFirst - 1).isHardOutage()) hardFirst--
                while (hardLast < SLOTS - 1 && day.statusAt(p.gpvId, hardLast + 1).isHardOutage()) hardLast++

                var fullFirst = hardFirst
                var fullLast = hardLast
                while (fullFirst > 0 && day.statusAt(p.gpvId, fullFirst - 1).isOutageSide()) fullFirst--
                while (fullLast < SLOTS - 1 && day.statusAt(p.gpvId, fullLast + 1).isOutageSide()) fullLast++

                val lines = mutableListOf(
                    if (status == PowerStatus.EXTRA_OUTAGE) {
                        "$groupTitle: дополнительное отключение ($shortDuration)"
                    } else {
                        "$groupTitle: прогнозируемое отключение ($shortDuration)"
                    }
                )
                if (hardFirst != first || hardLast != last) {
                    val hardDuration = slotDuration(hardFirst, hardLast)
                    val hardLabel = if (status == PowerStatus.EXTRA_OUTAGE) {
                        "С прогнозируемым отключением"
                    } else {
                        "С дополнительным отключением"
                    }
                    lines.add("$hardLabel: с ${slotTime(hardFirst)} по ${slotTime(hardLast + 1)} ($hardDuration)")
                }
                if (fullFirst != hardFirst || fullLast != hardLast) {
                    val fullDuration = slotDuration(fullFirst, fullLast)
                    lines.add("Всего возможно без света: с ${slotTime(fullFirst)} по ${slotTime(fullLast + 1)} ($fullDuration)")
                }
                lines.joinToString("\n\n")
            }
            PowerStatus.POSSIBLE -> {
                var fullFirst = first
                var fullLast = last
                while (fullFirst > 0 && day.statusAt(p.gpvId, fullFirst - 1).isOutageSide()) fullFirst--
                while (fullLast < SLOTS - 1 && day.statusAt(p.gpvId, fullLast + 1).isOutageSide()) fullLast++
                val shortLine = "$groupTitle: возможно без света ($shortDuration)"
                if (fullFirst != first || fullLast != last) {
                    val fullDuration = slotDuration(fullFirst, fullLast)
                    "$shortLine\n\nВозможно отключение с ${slotTime(fullFirst)} по ${slotTime(fullLast + 1)} ($fullDuration)"
                } else {
                    shortLine
                }
            }
        }

        AlertDialog.Builder(this)
            .setTitle(dialogTitle)
            .setMessage(message)
            .setPositiveButton("OK", null)
            .show()
    }

    // Показывает только данные аварий, попавших под точку нажатия, с их длительностью
    private fun showEmergencies(hitEmergencies: List<Emergency>) {
        if (hitEmergencies.isEmpty()) return
        val dayDate = dial.day?.date ?: Instant.ofEpochMilli(System.currentTimeMillis()).atZone(KYIV).toLocalDate()
        val parts = hitEmergencies.map { em ->
            val fromStr = formatEmergencyBound(em.startMs, dayDate)
            val toStr = formatEmergencyBound(em.finishMs, dayDate)
            val durationMin = (em.finishMs / 60_000L - em.startMs / 60_000L).coerceAtLeast(1L)
            val durationStr = formatDuration(durationMin)
            val reasonPart = if (em.reason.isNotBlank()) "\nПричина: ${em.reason}" else ""
            "С $fromStr по $toStr ($durationStr)$reasonPart"
        }
        AlertDialog.Builder(this)
            .setTitle(if (hitEmergencies.size > 1) "Аварии" else "Авария")
            .setMessage(parts.joinToString("\n\n"))
            .setPositiveButton("OK", null)
            .show()
    }

    private fun slotDuration(first: Int, last: Int): String =
        formatDuration((last - first + 1) * 30L)

    private fun formatDuration(totalMinutes: Long): String {
        val mins = totalMinutes.coerceAtLeast(0L)
        val h = mins / 60L
        val m = mins % 60L
        return when {
            h > 0L && m > 0L -> "$h ч $m мин"
            h > 0L -> "$h ч"
            else -> "$m мин"
        }
    }

    private fun slotTime(slot: Int) =
        if (slot == SLOTS) "24:00" else "%02d:%02d".format((slot / 2) % 24, (slot % 2) * 30)
}
