package com.example.energy

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import java.time.Instant
import java.time.LocalDate
import kotlin.math.cos
import kotlin.math.sin

internal const val DIAL_RADIUS_RATIO = 0.96f
internal const val DIAL_PIE_24_RATIO = 0.74f
internal const val DIAL_EMERGENCY_24_RATIO = 0.64f
internal const val DIAL_RING_OUTER_OUT = 0.74f
internal const val DIAL_RING_OUTER_IN = 0.52f
internal const val DIAL_RING_INNER_OUT = 0.49f
internal const val DIAL_RING_INNER_IN = 0.27f
internal const val DIAL_RING_EMERGENCY_INSET = 0.22f

internal fun ringEmergencyOuterRadius(rIn: Float, rOut: Float): Float =
    rOut - (rOut - rIn) * DIAL_RING_EMERGENCY_INSET

internal fun colorOf(s: PowerStatus): Int = when (s) {
    PowerStatus.POWER_ON -> 0xFF2E7D32.toInt()
    PowerStatus.POSSIBLE_ON -> 0xFF9E9E9E.toInt()
    PowerStatus.POSSIBLE -> 0xFFF9A825.toInt()
    PowerStatus.OUTAGE -> 0xFFD85A78.toInt()
    PowerStatus.EXTRA_OUTAGE -> 0xFFD50000.toInt()
}

private fun statusColor(day: Day?, gpvId: Int, slot: Int, dark: Boolean): Int =
    if (day != null && gpvId >= 0) colorOf(day.statusAt(gpvId, slot))
    else if (dark) 0xFF555555.toInt() else 0xFF9E9E9E.toInt()

// Градусы: 0 — 12:00 сверху, по часовой стрелке (в экранных координатах)
private fun rad(deg: Float): Double = Math.toRadians(deg.toDouble())

// Циферблат size x size.
// mode12 = false: 24 часа, одно кольцо секторов от центра.
// mode12 = true: 12 часов, два кольца: внешнее 12:00–24:00, внутреннее 00:00–12:00.
fun drawDial(
    c: Canvas, size: Float, day: Day?, gpvId: Int, nowMs: Long,
    badges: List<String>, warning: String? = null, emergencies: List<Emergency> = emptyList(),
    info: List<String> = emptyList(), mode12: Boolean = false, dark: Boolean = false,
    showHand: Boolean = true, banner: String? = null, bannerColor: Int = 0xFF1565C0.toInt(),
    baselineDay: Day? = null, baselineGpvId: Int = gpvId
) {
    val cx = size / 2f
    val cy = size / 2f
    val r = size / 2f * DIAL_RADIUS_RATIO
    val dialBg = if (dark) 0xFF1E1E1E.toInt() else Color.WHITE
    val dayDate = day?.date ?: Instant.ofEpochMilli(nowMs).atZone(KYIV).toLocalDate()
    val emRanges = emergencyMinuteRanges(emergencies, dayDate)

    c.drawCircle(cx, cy, r, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = dialBg })

    if (mode12) {
        drawRings12(c, cx, cy, r, day, baselineDay, gpvId, baselineGpvId, emRanges, dark)
    } else {
        drawPie24(c, cx, cy, r, day, gpvId, dark)
        if (baselineDay != null && day != null && gpvId >= 0 && baselineGpvId >= 0) {
            drawChangedRim24(c, cx, cy, r, day, baselineDay, gpvId, baselineGpvId, dialBg)
        }
        if (emRanges.isNotEmpty()) {
            drawEmergencies24(c, cx, cy, r, emRanges)
        }
    }
    drawScale(c, cx, cy, r, mode12, dark)

    // Стрелка текущего времени по киевскому локальному времени (устойчиво к переводу часов)
    if (day != null && showHand) {
        val z = Instant.ofEpochMilli(nowMs).atZone(KYIV)
        val dayMinutes = z.hour * 60f + z.minute + z.second / 60f
        val angle = if (mode12) {
            -90f + (dayMinutes % 720f) / 720f * 360f
        } else {
            -90f + dayMinutes / 1440f * 360f
        }
        drawHand(c, cx, cy, r, angle, dark)
    }

    // ГПВ и ГАВ (и название профиля при нескольких профилях): плашка в центре
    if (info.isNotEmpty()) {
        val inf = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = if (dark) 0xFFF5F5F5.toInt() else 0xFF212121.toInt()
            textAlign = Paint.Align.CENTER
            textSize = r * if (info.size > 2) 0.072f else 0.08f
            isFakeBoldText = true
        }
        val maxTextW = r * 0.78f
        val rawMaxW = info.maxOf { inf.measureText(it) }
        if (rawMaxW > maxTextW) inf.textSize *= maxTextW / rawMaxW
        val lineH = inf.textSize * 1.15f
        val boxW = info.maxOf { inf.measureText(it) } + r * 0.10f
        val boxH = info.size * lineH + r * 0.06f
        val plate = RectF(cx - boxW / 2f, cy - boxH / 2f, cx + boxW / 2f, cy + boxH / 2f)
        c.drawRoundRect(plate, r * 0.05f, r * 0.05f,
            Paint(Paint.ANTI_ALIAS_FLAG).apply { color = if (dark) 0xFF2B2B2B.toInt() else Color.WHITE })
        if (dark) {
            c.drawRoundRect(plate, r * 0.05f, r * 0.05f,
                Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = 0xFF4A4A4A.toInt()
                    style = Paint.Style.STROKE
                    strokeWidth = r * 0.008f
                })
        }
        var y = cy - (info.size * lineH) / 2f + lineH * 0.8f
        info.forEach { line ->
            c.drawText(line, cx, y, inf)
            y += lineH
        }
    }

    // Плашки ГАВ / СГАВ поверх циферблата
    val bg = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFC62828.toInt() }
    val fg = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textAlign = Paint.Align.CENTER
        textSize = r * 0.17f
        isFakeBoldText = true
    }
    val gap = r * 0.04f
    val bw = r * 0.7f
    val bh = r * 0.26f
    val total = badges.size * bh + (badges.size - 1) * gap
    badges.forEachIndexed { k, text ->
        val top = cy - total / 2f + k * (bh + gap)
        val rect = RectF(cx - bw / 2f, top, cx + bw / 2f, top + bh)
        c.drawRoundRect(rect, bh * 0.25f, bh * 0.25f, bg)
        c.drawText(text, cx, rect.centerY() - (fg.descent() + fg.ascent()) / 2f, fg)
    }

    // Нижняя полоса: баннер прогноза на завтра или предупреждение о потере связи
    val bottomText = banner ?: warning
    if (bottomText != null) {
        val bottomColor = if (banner != null) bannerColor else 0xFFC62828.toInt()
        val h = size * if (banner != null) 0.088f else 0.08f
        c.drawRect(0f, size - h, size, size, Paint().apply { color = bottomColor })
        val t = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            textAlign = Paint.Align.CENTER
            textSize = size * if (banner != null) 0.054f else 0.05f
            isFakeBoldText = true
        }
        val maxW = size * 0.94f
        val w = t.measureText(bottomText)
        if (w > maxW) t.textSize *= maxW / w
        c.drawText(bottomText, cx, size - h / 2f - (t.descent() + t.ascent()) / 2f, t)
    }
}

// 24 часа: сектора от центра до 0.74r, каждый 7.5° (получас)
private fun drawPie24(c: Canvas, cx: Float, cy: Float, r: Float, day: Day?, gpvId: Int, dark: Boolean) {
    val pie = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    val rPie = r * DIAL_PIE_24_RATIO
    val box = RectF(cx - rPie, cy - rPie, cx + rPie, cy + rPie)
    for (i in 0 until SLOTS) {
        pie.color = statusColor(day, gpvId, i, dark)
        c.drawArc(box, -90f + i * 7.5f, 7.5f, true, pie)
    }
}

// Тонкая линия по внутреннему краю внешнего радиуса секторов для изменившихся слотов (след любого исходного цвета начала суток)
private fun drawChangedRim24(
    c: Canvas, cx: Float, cy: Float, r: Float, day: Day, baselineDay: Day, gpvId: Int, baselineGpvId: Int, dialBg: Int
) {
    val rPie = r * DIAL_PIE_24_RATIO
    val lineW = (r * 0.032f).coerceAtLeast(2.5f)
    val sepW = (r * 0.006f).coerceAtLeast(1f)
    val rLine = rPie - lineW / 2f
    val rSep = rPie - lineW - sepW / 2f
    val lineBox = RectF(cx - rLine, cy - rLine, cx + rLine, cy + rLine)
    val sepBox = RectF(cx - rSep, cy - rSep, cx + rSep, cy + rSep)
    val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = lineW
        strokeCap = Paint.Cap.BUTT
    }
    val sepPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = sepW
        strokeCap = Paint.Cap.BUTT
        color = dialBg
    }
    for (i in 0 until SLOTS) {
        val oldSt = baselineDay.statusAt(baselineGpvId, i)
        val curSt = day.statusAt(gpvId, i)
        if (oldSt == curSt) continue
        val nextSame = i + 1 < SLOTS &&
            baselineDay.statusAt(baselineGpvId, i + 1) == oldSt &&
            day.statusAt(gpvId, i + 1) != oldSt
        val start = -90f + i * 7.5f
        val sweep = if (nextSame) 7.7f else 7.5f
        c.drawArc(sepBox, start, sweep, false, sepPaint)
        linePaint.color = colorOf(oldSt)
        c.drawArc(lineBox, start, sweep, false, linePaint)
    }
}

// Интервал одной аварии в минутах [0..1440] в пределах суток dayDate по Киеву
internal fun emergencyMinuteRange(e: Emergency, dayDate: LocalDate): Pair<Float, Float>? {
    val dayStartMs = dayDate.atStartOfDay(KYIV).toInstant().toEpochMilli()
    val dayEndMs = dayDate.plusDays(1).atStartOfDay(KYIV).toInstant().toEpochMilli()
    val sMs = maxOf(e.startMs, dayStartMs)
    val eMs = minOf(e.finishMs, dayEndMs)
    if (eMs <= sMs) return null
    val startMin = if (sMs == dayStartMs) 0f else {
        val z = Instant.ofEpochMilli(sMs).atZone(KYIV)
        z.hour * 60f + z.minute + z.second / 60f
    }
    val endMin = if (eMs == dayEndMs) 1440f else {
        val z = Instant.ofEpochMilli(eMs).atZone(KYIV)
        z.hour * 60f + z.minute + z.second / 60f
    }
    return if (endMin > startMin) Pair(startMin.coerceIn(0f, 1440f), endMin.coerceIn(0f, 1440f)) else null
}

// Интервалы аварий в минутах [0..1440] в пределах суток dayDate по Киеву
private fun emergencyMinuteRanges(emergencies: List<Emergency>, dayDate: LocalDate): List<Pair<Float, Float>> {
    if (emergencies.isEmpty()) return emptyList()
    return emergencies.mapNotNull { emergencyMinuteRange(it, dayDate) }
}

// Красно-жёлтая диагональная штриховка для секторов аварий
private fun emergencyStripePaint(r: Float): Paint {
    val stripe = (r * 0.085f).coerceAtLeast(8f)
    return Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        shader = LinearGradient(
            0f, 0f, stripe, stripe,
            intArrayOf(
                0xFFD32F2F.toInt(), 0xFFD32F2F.toInt(),
                0xFFFFC107.toInt(), 0xFFFFC107.toInt()
            ),
            floatArrayOf(0f, 0.5f, 0.5f, 1f),
            Shader.TileMode.REPEAT
        )
    }
}

private fun emergencyBorderPaint(r: Float): Paint =
    Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = (r * 0.012f).coerceAtLeast(1.5f)
        color = 0xFF8E0000.toInt()
    }

// 24 часа: сектора аварий диаметром чуть меньше основной диаграммы (0.64r вместо 0.74r)
private fun drawEmergencies24(c: Canvas, cx: Float, cy: Float, r: Float, ranges: List<Pair<Float, Float>>) {
    val rEm = r * DIAL_EMERGENCY_24_RATIO
    val box = RectF(cx - rEm, cy - rEm, cx + rEm, cy + rEm)
    val fill = emergencyStripePaint(r)
    val border = emergencyBorderPaint(r)
    for ((startMin, endMin) in ranges) {
        val startAngle = -90f + startMin / 1440f * 360f
        val sweep = (endMin - startMin) / 1440f * 360f
        if (sweep >= 359.9f) {
            c.drawCircle(cx, cy, rEm, fill)
            c.drawCircle(cx, cy, rEm, border)
        } else {
            c.drawArc(box, startAngle, sweep, true, fill)
            c.drawArc(box, startAngle, sweep, true, border)
        }
    }
}

// Кольцевой сектор для аварии в 12-часовом режиме
private fun drawRingArc(
    c: Canvas, cx: Float, cy: Float, rOut: Float, rIn: Float,
    startAngle: Float, sweep: Float, fill: Paint, border: Paint
) {
    if (sweep >= 359.9f) {
        val path = Path().apply {
            fillType = Path.FillType.EVEN_ODD
            addCircle(cx, cy, rOut, Path.Direction.CW)
            addCircle(cx, cy, rIn, Path.Direction.CW)
        }
        c.drawPath(path, fill)
        c.drawCircle(cx, cy, rOut, border)
        c.drawCircle(cx, cy, rIn, border)
        return
    }
    val outerBox = RectF(cx - rOut, cy - rOut, cx + rOut, cy + rOut)
    val innerBox = RectF(cx - rIn, cy - rIn, cx + rIn, cy + rIn)
    val path = Path().apply {
        arcTo(outerBox, startAngle, sweep, true)
        arcTo(innerBox, startAngle + sweep, -sweep, false)
        close()
    }
    c.drawPath(path, fill)
    c.drawPath(path, border)
}

// 12 часов: два кольца по 24 получаса (каждый 15°); сектора аварий чуть меньше по внешнему радиусу кольца
private fun drawRings12(
    c: Canvas, cx: Float, cy: Float, r: Float, day: Day?, baselineDay: Day?, gpvId: Int, baselineGpvId: Int,
    emRanges: List<Pair<Float, Float>>, dark: Boolean
) {
    val textSize = r * 0.085f
    ring(c, cx, cy, r, r * DIAL_RING_OUTER_OUT, r * DIAL_RING_OUTER_IN, 24, day, baselineDay, gpvId, baselineGpvId, "12:00–24:00", textSize, emRanges, 720f, 1440f, dark)
    ring(c, cx, cy, r, r * DIAL_RING_INNER_OUT, r * DIAL_RING_INNER_IN, 0, day, baselineDay, gpvId, baselineGpvId, "00:00–12:00", textSize, emRanges, 0f, 720f, dark)
}

// Кольцо: сектора от rIn до rOut, внутри фон циферблата. offset — первый получас кольца.
private fun ring(
    c: Canvas, cx: Float, cy: Float, rDial: Float, rOut: Float, rIn: Float, offset: Int,
    day: Day?, baselineDay: Day?, gpvId: Int, baselineGpvId: Int, label: String, textSize: Float,
    emRanges: List<Pair<Float, Float>>, minStart: Float, minEnd: Float, dark: Boolean
) {
    val box = RectF(cx - rOut, cy - rOut, cx + rOut, cy + rOut)
    val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    for (k in 0 until 24) {
        p.color = statusColor(day, gpvId, offset + k, dark)
        c.drawArc(box, -90f + k * 15f, 15f, true, p)
    }
    val innerBg = if (dark) 0xFF1E1E1E.toInt() else Color.WHITE
    c.drawCircle(cx, cy, rIn, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = innerBg })

    if (baselineDay != null && day != null && gpvId >= 0 && baselineGpvId >= 0) {
        val lineW = (rDial * 0.026f).coerceAtLeast(2f)
        val sepW = (rDial * 0.005f).coerceAtLeast(1f)
        val rLine = rOut - lineW / 2f
        val rSep = rOut - lineW - sepW / 2f
        val lineBox = RectF(cx - rLine, cy - rLine, cx + rLine, cy + rLine)
        val sepBox = RectF(cx - rSep, cy - rSep, cx + rSep, cy + rSep)
        val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = lineW
            strokeCap = Paint.Cap.BUTT
        }
        val sepPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = sepW
            strokeCap = Paint.Cap.BUTT
            color = innerBg
        }
        for (k in 0 until 24) {
            val slot = offset + k
            val oldSt = baselineDay.statusAt(baselineGpvId, slot)
            val curSt = day.statusAt(gpvId, slot)
            if (oldSt == curSt) continue
            val nextSame = k + 1 < 24 &&
                baselineDay.statusAt(baselineGpvId, slot + 1) == oldSt &&
                day.statusAt(gpvId, slot + 1) != oldSt
            val start = -90f + k * 15f
            val sweep = if (nextSame) 15.2f else 15f
            c.drawArc(sepBox, start, sweep, false, sepPaint)
            linePaint.color = colorOf(oldSt)
            c.drawArc(lineBox, start, sweep, false, linePaint)
        }
    }

    if (emRanges.isNotEmpty()) {
        val rEmOut = ringEmergencyOuterRadius(rIn, rOut)
        val fill = emergencyStripePaint(rDial)
        val border = emergencyBorderPaint(rDial)
        for ((s, e) in emRanges) {
            val a = maxOf(s, minStart)
            val b = minOf(e, minEnd)
            if (b <= a) continue
            val startAngle = -90f + (a - minStart) / 720f * 360f
            val sweep = (b - a) / 720f * 360f
            drawRingArc(c, cx, cy, rEmOut, rIn, startAngle, sweep, fill, border)
        }
    }

    drawArcText(c, label, cx, cy, (rOut + rIn) / 2f, textSize, dark)
}

// Подпись по дуге, вверху кольца. Буквы повёрнуты по касательной.
private fun drawArcText(
    c: Canvas, text: String, cx: Float, cy: Float, radius: Float, textSize: Float, dark: Boolean
) {
    val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = if (dark) 0xFFEEEEEE.toInt() else 0xFF212121.toInt()
        this.textSize = textSize
        textAlign = Paint.Align.CENTER
        isFakeBoldText = true
    }
    val halo = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = if (dark) 0xFF1E1E1E.toInt() else Color.WHITE
        this.textSize = textSize
        textAlign = Paint.Align.CENTER
        isFakeBoldText = true
        style = Paint.Style.STROKE
        strokeWidth = textSize * 0.25f
    }
    val total = fill.measureText(text)
    var pos = -total / 2f
    for (ch in text) {
        val s = ch.toString()
        val w = fill.measureText(s)
        val mid = pos + w / 2f
        val theta = -90f + Math.toDegrees(mid.toDouble() / radius).toFloat()
        val a = rad(theta)
        val x = cx + radius * cos(a).toFloat()
        val y = cy + radius * sin(a).toFloat()
        for (p in listOf(halo, fill)) {
            c.save()
            c.translate(x, y)
            c.rotate(theta + 90f)
            c.drawText(s, 0f, textSize * 0.35f, p)
            c.restore()
        }
        pos += w
    }
}

// Риски и цифры. Риски по внутреннему краю шкалы, цифры снаружи над ними.
// 24 часа: 24 цифры, 48 рисок. 12 часов: 12 цифр, 24 риски.
private fun drawScale(c: Canvas, cx: Float, cy: Float, r: Float, mode12: Boolean, dark: Boolean) {
    val hours = if (mode12) 12 else 24
    val steps = hours * 2
    val tick = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = if (dark) 0xFFB0B0B0.toInt() else 0xFF424242.toInt()
    }
    val label = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = if (dark) 0xFFEEEEEE.toInt() else 0xFF212121.toInt()
        textAlign = Paint.Align.CENTER
        textSize = r * 0.10f
        isFakeBoldText = true
    }
    for (i in 0 until steps) {
        val hour = i % 2 == 0
        val a = rad(-90f + i * 360f / steps)
        val cosA = cos(a).toFloat()
        val sinA = sin(a).toFloat()
        tick.strokeWidth = if (hour) r * 0.03f else r * 0.012f
        val rOut = r * 0.86f
        val rIn = if (hour) r * 0.80f else r * 0.83f
        c.drawLine(cx + rOut * cosA, cy + rOut * sinA, cx + rIn * cosA, cy + rIn * sinA, tick)
    }
    for (h in 0 until hours) {
        val a = rad(-90f + h * 360f / hours)
        val text = if (mode12) (if (h == 0) "12" else h.toString()) else "%02d".format(h)
        val rt = r * 0.93f
        val y = cy + rt * sin(a).toFloat() - (label.descent() + label.ascent()) / 2f
        c.drawText(text, cx + rt * cos(a).toFloat(), y, label)
    }
}

// Стрелка: стройный клин с контрастным ореолом и ярким синим наконечником
private fun drawHand(c: Canvas, cx: Float, cy: Float, r: Float, angleDeg: Float, dark: Boolean) {
    val a = rad(angleDeg)
    val dx = cos(a).toFloat()
    val dy = sin(a).toFloat()
    val px = -dy
    val py = dx
    val tipLen = r * 0.72f
    val splitLen = r * 0.46f
    val tail = r * 0.11f
    val half = r * 0.028f
    val splitHalf = r * 0.017f
    val fullPath = Path().apply {
        moveTo(cx + dx * tipLen, cy + dy * tipLen)
        lineTo(cx + dx * splitLen + px * splitHalf, cy + dy * splitLen + py * splitHalf)
        lineTo(cx + px * half, cy + py * half)
        lineTo(cx - dx * tail, cy - dy * tail)
        lineTo(cx - px * half, cy - py * half)
        lineTo(cx + dx * splitLen - px * splitHalf, cy + dy * splitLen - py * splitHalf)
        close()
    }
    val tipPath = Path().apply {
        moveTo(cx + dx * tipLen, cy + dy * tipLen)
        lineTo(cx + dx * splitLen + px * splitHalf, cy + dy * splitLen + py * splitHalf)
        lineTo(cx + dx * splitLen - px * splitHalf, cy + dy * splitLen - py * splitHalf)
        close()
    }
    val halo = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = if (dark) 0xFF121212.toInt() else Color.WHITE
        style = Paint.Style.STROKE
        strokeWidth = r * if (dark) 0.028f else 0.024f
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
    }
    val bodyFill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = if (dark) 0xFFF5F5F5.toInt() else 0xFF1A1A1A.toInt()
        style = Paint.Style.FILL
    }
    val tipFill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = if (dark) 0xFF2979FF.toInt() else 0xFF1565C0.toInt()
        style = Paint.Style.FILL
    }
    c.drawPath(fullPath, halo)
    c.drawPath(fullPath, bodyFill)
    c.drawPath(tipPath, tipFill)
    val hubR = r * 0.044f
    c.drawCircle(cx, cy, hubR, halo)
    c.drawCircle(cx, cy, hubR, bodyFill)
    c.drawCircle(cx, cy, r * 0.017f, tipFill)
}
