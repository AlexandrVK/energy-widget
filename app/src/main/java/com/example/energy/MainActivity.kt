package com.example.energy

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.os.Bundle
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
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
    var emergency: Emergency? = null
    var info: List<String> = emptyList()
    var onSlot: ((Int) -> Unit)? = null

    override fun onDraw(c: Canvas) {
        val s = minOf(width, height).toFloat()
        c.translate((width - s) / 2f, (height - s) / 2f)
        drawDial(
            c, s, day, gpvId, System.currentTimeMillis(),
            badges = badges,
            warning = warning,
            emergency = emergency,
            info = info,
            mode12 = mode12,
            dark = dark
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
    private lateinit var profileRow: LinearLayout
    private lateinit var profileSp: Spinner
    private var profiles: List<AddressProfile> = emptyList()
    private var suppressProfileEvent = false
    private var appliedDark = false

    override fun onCreate(b: Bundle?) {
        appliedDark = applyAppTheme(this)
        super.onCreate(b)

        profileRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(32, 16, 32, 0)
        }
        profileRow.addView(TextView(this).apply {
            text = "Профиль:"
            textSize = 14f
            setPadding(0, 0, 16, 0)
        })
        profileSp = Spinner(this)
        profileSp.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, pos: Int, id: Long) {
                if (suppressProfileEvent) return
                val selected = profiles.getOrNull(pos) ?: return
                if (selected.id == activeProfile(this@MainActivity).id) return
                switchProfile(selected)
            }

            override fun onNothingSelected(parent: AdapterView<*>?) {}
        }
        profileRow.addView(profileSp, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        dial = DialView(this).apply { onSlot = { showSlot(it) } }
        hint = TextView(this).apply {
            textSize = 14f
            setPadding(32, 16, 32, 12)
        }

        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        row.addView(
            button("Настройки") { startActivity(Intent(this, SettingsActivity::class.java)) },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )
        row.addView(
            button("Обновить") { refreshNow() },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )

        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(profileRow)
        root.addView(hint)
        root.addView(dial, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addView(row)
        setContentView(root)
    }

    override fun onResume() {
        super.onResume()
        if (isDarkTheme(this) != appliedDark) {
            recreate()
            return
        }
        reload()
    }

    private fun button(label: String, action: () -> Unit) = Button(this).apply {
        text = label
        setOnClickListener { action() }
    }

    private fun switchProfile(selected: AddressProfile) {
        val chosen = setActiveProfile(this, selected.id)
        schedule(this)
        val needRecreate = isDarkTheme(this, chosen.theme) != appliedDark
        Thread {
            if (fetchedAt(applicationContext) == 0L) {
                refreshSchedule(applicationContext)
            } else {
                refreshEmergency(applicationContext, chosen.houseId)
            }
            updateAll(applicationContext)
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
        profiles = loadProfiles(this)
        val p = activeProfile(this)
        if (profiles.size > 1) {
            profileRow.visibility = View.VISIBLE
            suppressProfileEvent = true
            profileSp.adapter = ArrayAdapter(
                this,
                android.R.layout.simple_spinner_dropdown_item,
                profiles.map { it.displayName() }
            )
            val idx = profiles.indexOfFirst { it.id == p.id }.coerceAtLeast(0)
            profileSp.setSelection(idx, false)
            suppressProfileEvent = false
        } else {
            profileRow.visibility = View.GONE
        }

        val now = System.currentTimeMillis()
        val day = currentDay(loadDays(this), now)
        dial.day = day
        dial.gpvId = p.gpvId
        dial.badges = badgesFor(day, now, p)
        dial.warning = warningText(this)
        dial.emergency = currentEmergency(this, now, p.houseId)
        dial.info = infoLines(this, p)
        dial.mode12 = p.mode12
        dial.dark = isDarkTheme(this, p.theme)
        dial.invalidate()
        hint.text = when {
            day == null -> "Нет данных на сегодня. Нажмите «Обновить»."
            p.gpvId < 0 -> "Выберите адрес в настройках."
            else -> "Нажмите на зону, чтобы увидеть время и статус."
        }
    }

    private fun refreshNow() {
        Thread {
            refreshSchedule(applicationContext)
            updateAll(applicationContext)
            runOnUiThread {
                if (!isFinishing && !isDestroyed) reload()
            }
        }.start()
    }

    // Показывает весь непрерывный отрезок того же статуса, в который попал тап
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
        val status = day.statusAt(p.gpvId, i)
        var first = i
        while (first > 0 && day.statusAt(p.gpvId, first - 1) == status) first--
        var last = i
        while (last < SLOTS - 1 && day.statusAt(p.gpvId, last + 1) == status) last++
        val text = when (status) {
            PowerStatus.POWER_ON -> "свет есть"
            PowerStatus.POSSIBLE -> "возможно отключение"
            PowerStatus.OUTAGE -> "отключение"
        }
        val title = p.gpvName.ifEmpty { "ГПВ" }
        AlertDialog.Builder(this)
            .setTitle("${slotTime(first)} – ${slotTime(last + 1)}")
            .setMessage("$title: $text")
            .setPositiveButton("OK", null)
            .show()
    }

    private fun slotTime(slot: Int) =
        if (slot == SLOTS) "24:00" else "%02d:%02d".format((slot / 2) % 24, (slot % 2) * 30)
}
