package com.example.energy

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import java.time.Instant
import kotlin.math.atan2
import kotlin.math.sqrt

// Полноэкранный циферблат: тап по зоне показывает отрезок того же статуса
class DialView(ctx: Context) : View(ctx) {
    var day: Day? = null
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
            banner = banner
        )
    }

    override fun onTouchEvent(e: MotionEvent): Boolean {
        if (e.action == MotionEvent.ACTION_UP) {
            val s = minOf(width, height).toFloat()
            val dx = e.x - width / 2f
            val dy = e.y - height / 2f
            val dist = sqrt(dx * dx + dy * dy)
            val rr = s / 2f * 0.96f
            var deg = Math.toDegrees(atan2(dx.toDouble(), -dy.toDouble())).toFloat()
            if (deg < 0f) deg += 360f
            if (mode12) {
                // 12 часов: внешнее кольцо 12–24, внутреннее 0–12
                if (dist >= 0.27f * rr && dist <= 0.74f * rr) {
                    val k = (deg / 15f).toInt().coerceIn(0, 23)
                    onSlot?.invoke(if (dist >= 0.52f * rr) 24 + k else k)
                }
            } else if (dist <= s / 2f) {
                onSlot?.invoke((deg / 7.5f).toInt().coerceIn(0, SLOTS - 1))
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
    private lateinit var forecastBtn: Button
    private var appliedDark = false
    private var showingForecast = false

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

        dial = DialView(this).apply { onSlot = { showSlot(it) } }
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

        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(
            profileScroll,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        )
        root.addView(hint)
        root.addView(dial, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addView(row)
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
        if (showingForecast && tomorrow != null) {
            dial.day = tomorrow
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
            hint.text = when {
                p.gpvId < 0 -> "Выберите адрес в настройках."
                else -> "Прогноз на завтра (${formatShortDate(tomorrow.date)}). Нажмите на зону, чтобы увидеть время и статус."
            }
        } else {
            dial.day = today
            dial.gpvId = p.gpvId
            dial.badges = badgesFor(today, now, p)
            dial.warning = warn
            dial.emergencies = activeEmergencies(this, now, p.houseId)
            dial.info = infoLines(this, p)
            dial.mode12 = p.mode12
            dial.dark = dark
            dial.showHand = true
            dial.banner = null
            dial.invalidate()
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

    // Показывает непрерывный отрезок планового статуса и попадающие на этот сектор аварии
    private fun showSlot(i: Int) {
        val day = dial.day
        val dayDate = day?.date ?: Instant.ofEpochMilli(System.currentTimeMillis()).atZone(KYIV).toLocalDate()
        val slotStartMs = dayDate.atTime(i / 2, (i % 2) * 30).atZone(KYIV).toInstant().toEpochMilli()
        val slotEndMs = if (i + 1 < SLOTS) {
            dayDate.atTime((i + 1) / 2, ((i + 1) % 2) * 30).atZone(KYIV).toInstant().toEpochMilli()
        } else {
            dayDate.plusDays(1).atStartOfDay(KYIV).toInstant().toEpochMilli()
        }
        val hitEmergencies = dial.emergencies.filter { it.startMs < slotEndMs && it.finishMs > slotStartMs }

        if (day == null && hitEmergencies.isEmpty()) return
        val p = activeProfile(this)
        if (p.gpvId < 0 && hitEmergencies.isEmpty()) {
            AlertDialog.Builder(this)
                .setMessage("Группа не выбрана")
                .setPositiveButton("OK", null)
                .show()
            return
        }

        val title = p.gpvName.ifEmpty { "ГПВ" }
        val status = if (day != null && p.gpvId >= 0) day.statusAt(p.gpvId, i) else null
        var first = i
        var last = i
        if (day != null && status != null) {
            while (first > 0 && day.statusAt(p.gpvId, first - 1) == status) first--
            while (last < SLOTS - 1 && day.statusAt(p.gpvId, last + 1) == status) last++
        }

        if (hitEmergencies.isEmpty()) {
            val text = when (status) {
                PowerStatus.POWER_ON -> "свет есть"
                PowerStatus.POSSIBLE -> "возможно отключение"
                PowerStatus.OUTAGE -> "отключение"
                null -> return
            }
            val dateSuffix = if (showingForecast && day != null) " · завтра (${formatShortDate(day.date)})" else ""
            AlertDialog.Builder(this)
                .setTitle("${slotTime(first)} – ${slotTime(last + 1)}$dateSuffix")
                .setMessage("$title: $text")
                .setPositiveButton("OK", null)
                .show()
            return
        }

        val dialogTitle = when (status) {
            PowerStatus.OUTAGE -> "Плановое отключение и авария"
            PowerStatus.POSSIBLE -> "Возможно отключение и авария"
            else -> "Авария"
        }
        val parts = ArrayList<String>()
        if (status != null) {
            val planLine = when (status) {
                PowerStatus.OUTAGE -> "Плановое отключение ($title): с ${slotTime(first)} по ${slotTime(last + 1)}"
                PowerStatus.POSSIBLE -> "Возможно отключение ($title): с ${slotTime(first)} по ${slotTime(last + 1)}"
                PowerStatus.POWER_ON -> "По графику ($title): свет есть с ${slotTime(first)} по ${slotTime(last + 1)}"
            }
            parts += planLine
        }
        for (em in hitEmergencies) {
            val fromStr = formatEmergencyBound(em.startMs, dayDate)
            val toStr = formatEmergencyBound(em.finishMs, dayDate)
            val reasonPart = if (em.reason.isNotBlank()) "\nПричина: ${em.reason}" else ""
            parts += "Авария: с $fromStr по $toStr$reasonPart"
        }
        AlertDialog.Builder(this)
            .setTitle(dialogTitle)
            .setMessage(parts.joinToString("\n\n"))
            .setPositiveButton("OK", null)
            .show()
    }

    private fun slotTime(slot: Int) =
        if (slot == SLOTS) "24:00" else "%02d:%02d".format((slot / 2) % 24, (slot % 2) * 30)
}
