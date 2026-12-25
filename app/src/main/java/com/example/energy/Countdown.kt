package com.example.energy

import android.content.Context
import java.time.Instant

private const val KEY_COUNTDOWN_ENABLED = "countdown_enabled"

fun isCountdownEnabled(ctx: Context): Boolean =
    prefs(ctx).getBoolean(KEY_COUNTDOWN_ENABLED, true)

fun saveCountdownEnabled(ctx: Context, enabled: Boolean) {
    prefs(ctx).edit().putBoolean(KEY_COUNTDOWN_ENABLED, enabled).apply()
}

// 3 логических блока для расчёта обратного отсчёта:
// LIGHT = зелёный + серый, YELLOW = жёлтый, RED = розовый + алый
enum class BlockKind { LIGHT, YELLOW, RED }

fun PowerStatus.blockKind(): BlockKind = when (this) {
    PowerStatus.POWER_ON, PowerStatus.POSSIBLE_ON -> BlockKind.LIGHT
    PowerStatus.POSSIBLE -> BlockKind.YELLOW
    PowerStatus.OUTAGE, PowerStatus.EXTRA_OUTAGE -> BlockKind.RED
}

enum class CountdownAccent { GREEN, YELLOW, RED }

enum class CountdownPillStyle(
    val drawableRes: Int,
    val bgColor: Int,
    val strokeColor: Int,
    val textColor: Int,
    val position: String,
    val meaning: String
) {
    YELLOW_ON_GREEN(
        drawableRes = R.drawable.bg_pill_yellow_on_green,
        bgColor = 0xFF1B5E20.toInt(),
        strokeColor = 0xFF4CAF50.toInt(),
        textColor = 0xFFFFEB3B.toInt(),
        position = "Слева",
        meaning = "Сейчас свет есть → до возможного отключения"
    ),
    RED_ON_GREEN(
        drawableRes = R.drawable.bg_pill_red_on_green,
        bgColor = 0xFFC8E6C9.toInt(),
        strokeColor = 0xFF2E7D32.toInt(),
        textColor = 0xFFB71C1C.toInt(),
        position = "Справа",
        meaning = "Сейчас свет есть → до запланированного отключения"
    ),
    GREEN_ON_YELLOW(
        drawableRes = R.drawable.bg_pill_green_on_yellow,
        bgColor = 0xFFFFD54F.toInt(),
        strokeColor = 0xFFF9A825.toInt(),
        textColor = 0xFF1B5E20.toInt(),
        position = "Слева",
        meaning = "Сейчас жёлтая зона → до включения света"
    ),
    RED_ON_YELLOW(
        drawableRes = R.drawable.bg_pill_red_on_yellow,
        bgColor = 0xFFFFD54F.toInt(),
        strokeColor = 0xFFF9A825.toInt(),
        textColor = 0xFFB71C1C.toInt(),
        position = "Справа",
        meaning = "Сейчас жёлтая зона → до запланированного отключения"
    ),
    YELLOW_ON_RED(
        drawableRes = R.drawable.bg_pill_yellow_on_red,
        bgColor = 0xFFB71C1C.toInt(),
        strokeColor = 0xFFEF5350.toInt(),
        textColor = 0xFFFFEB3B.toInt(),
        position = "Слева",
        meaning = "Сейчас отключение → свет возможно появится"
    ),
    GREEN_ON_RED(
        drawableRes = R.drawable.bg_pill_green_on_red,
        bgColor = 0xFFFFCDD2.toInt(),
        strokeColor = 0xFFC62828.toInt(),
        textColor = 0xFF1B5E20.toInt(),
        position = "Справа",
        meaning = "Сейчас отключение → запланированное включение"
    )
}

data class CountdownLine(
    val label: String,
    val minutes: Int,
    val accent: CountdownAccent
)

data class CountdownPill(
    val minutes: Int,
    val style: CountdownPillStyle
)

data class CountdownState(
    val lines: List<CountdownLine>,
    val leftPill: CountdownPill?,
    val rightPill: CountdownPill?
)

fun countdownAccentColor(accent: CountdownAccent, dark: Boolean): Int = when (accent) {
    CountdownAccent.GREEN -> if (dark) 0xFF81C784.toInt() else 0xFF1B5E20.toInt()
    CountdownAccent.YELLOW -> if (dark) 0xFFFFD54F.toInt() else 0xFF9A5700.toInt()
    CountdownAccent.RED -> if (dark) 0xFFFF8A80.toInt() else 0xFFC62828.toInt()
}

// Формат для основного экрана: «1 ч 25 мин», «2 ч», «25 мин» (при 0 часов — только минуты)
fun formatCountdownLong(totalMinutes: Int): String {
    val mins = totalMinutes.coerceAtLeast(1)
    val h = mins / 60
    val m = mins % 60
    return when {
        h > 0 && m > 0 -> "$h ч $m мин"
        h > 0 -> "$h ч"
        else -> "$m мин"
    }
}

// Формат для виджета: «01:25» при часах > 0; при 0 часов — только цифры минут без «0:»
fun formatCountdownWidget(totalMinutes: Int): String {
    val mins = totalMinutes.coerceAtLeast(1)
    val h = mins / 60
    val m = mins % 60
    return if (h > 0) "%02d:%02d".format(h, m) else m.toString()
}

// Расчёт обратного отсчёта строго в пределах текущих суток (00:00..24:00 по Киеву).
// При активной аварии возвращает null (скрывает все счётчики).
fun computeCountdown(
    day: Day?,
    gpvId: Int,
    nowMs: Long,
    hasActiveEmergency: Boolean
): CountdownState? {
    if (day == null || gpvId < 0 || hasActiveEmergency) return null
    val z = Instant.ofEpochMilli(nowMs).atZone(KYIV)
    if (z.toLocalDate() != day.date) return null

    val slot = (z.hour * 2 + z.minute / 30).coerceIn(0, SLOTS - 1)
    val nowMin = z.hour * 60 + z.minute

    fun blockAt(s: Int): BlockKind = day.statusAt(gpvId, s).blockKind()
    fun minsTo(targetSlot: Int): Int? =
        if (targetSlot in (slot + 1) until SLOTS) (targetSlot * 30 - nowMin).coerceAtLeast(1) else null

    fun firstSlotWhere(from: Int, predicate: (BlockKind) -> Boolean): Int? {
        for (s in from until SLOTS) {
            if (predicate(blockAt(s))) return s
        }
        return null
    }

    return when (blockAt(slot)) {
        BlockKind.LIGHT -> {
            val firstNonLight = firstSlotWhere(slot + 1) { it != BlockKind.LIGHT } ?: return null
            if (blockAt(firstNonLight) == BlockKind.YELLOW) {
                val toYellow = minsTo(firstNonLight) ?: return null
                // Ищем красную зону в пределах этого же ближайшего блока отключения (до возврата в LIGHT)
                var firstRed: Int? = null
                for (s in firstNonLight until SLOTS) {
                    val b = blockAt(s)
                    if (b == BlockKind.LIGHT) break
                    if (b == BlockKind.RED) {
                        firstRed = s
                        break
                    }
                }
                val toRed = firstRed?.let { minsTo(it) }
                val lines = buildList {
                    add(CountdownLine("До возможного отключения", toYellow, CountdownAccent.YELLOW))
                    if (toRed != null) {
                        add(CountdownLine("До запланированного отключения", toRed, CountdownAccent.RED))
                    }
                }
                CountdownState(
                    lines = lines,
                    leftPill = CountdownPill(toYellow, CountdownPillStyle.YELLOW_ON_GREEN),
                    rightPill = toRed?.let { CountdownPill(it, CountdownPillStyle.RED_ON_GREEN) }
                )
            } else {
                // Красная зона начинается сразу без жёлтой перед ней
                val toRed = minsTo(firstNonLight) ?: return null
                CountdownState(
                    lines = listOf(
                        CountdownLine("До запланированного отключения", toRed, CountdownAccent.RED)
                    ),
                    leftPill = null,
                    rightPill = CountdownPill(toRed, CountdownPillStyle.RED_ON_GREEN)
                )
            }
        }

        BlockKind.YELLOW -> {
            val nextChange = firstSlotWhere(slot + 1) { it != BlockKind.YELLOW } ?: return null
            if (blockAt(nextChange) == BlockKind.RED) {
                // Жёлтая зона перед красной: до 3 счётчиков на основном экране и до 2 овалов на виджете
                val toRed = minsTo(nextChange) ?: return null
                val afterRed = firstSlotWhere(nextChange + 1) { it != BlockKind.RED }
                val toPossibleOn = if (afterRed != null && blockAt(afterRed) == BlockKind.YELLOW) {
                    minsTo(afterRed)
                } else {
                    null
                }
                val nextLight = firstSlotWhere(nextChange + 1) { it == BlockKind.LIGHT }
                val toLight = nextLight?.let { minsTo(it) }

                val lines = buildList {
                    add(CountdownLine("До запланированного отключения", toRed, CountdownAccent.RED))
                    if (toPossibleOn != null) {
                        add(CountdownLine("Свет возможно появится", toPossibleOn, CountdownAccent.YELLOW))
                    }
                    if (toLight != null) {
                        add(CountdownLine("Запланированное включение", toLight, CountdownAccent.GREEN))
                    }
                }
                CountdownState(
                    lines = lines,
                    leftPill = toLight?.let { CountdownPill(it, CountdownPillStyle.GREEN_ON_YELLOW) },
                    rightPill = CountdownPill(toRed, CountdownPillStyle.RED_ON_YELLOW)
                )
            } else {
                // Жёлтая зона переходит в зелёный/серый: после красной или одиночная жёлтая зона
                val toLight = minsTo(nextChange) ?: return null
                var prevBlock: BlockKind? = null
                for (s in slot - 1 downTo 0) {
                    val b = blockAt(s)
                    if (b != BlockKind.YELLOW) {
                        prevBlock = b
                        break
                    }
                }
                val label = if (prevBlock == BlockKind.RED) {
                    "Запланированное включение"
                } else {
                    "До возможного включения"
                }
                CountdownState(
                    lines = listOf(CountdownLine(label, toLight, CountdownAccent.GREEN)),
                    leftPill = CountdownPill(toLight, CountdownPillStyle.GREEN_ON_YELLOW),
                    rightPill = null
                )
            }
        }

        BlockKind.RED -> {
            val afterRed = firstSlotWhere(slot + 1) { it != BlockKind.RED } ?: return null
            val toPossibleOn = if (blockAt(afterRed) == BlockKind.YELLOW) minsTo(afterRed) else null
            val nextLight = firstSlotWhere(afterRed) { it == BlockKind.LIGHT }
            val toLight = nextLight?.let { minsTo(it) }

            val lines = buildList {
                if (toPossibleOn != null) {
                    add(CountdownLine("Свет возможно появится", toPossibleOn, CountdownAccent.YELLOW))
                }
                if (toLight != null) {
                    add(CountdownLine("Запланированное включение", toLight, CountdownAccent.GREEN))
                }
            }
            if (lines.isEmpty()) return null
            CountdownState(
                lines = lines,
                leftPill = toPossibleOn?.let { CountdownPill(it, CountdownPillStyle.YELLOW_ON_RED) },
                rightPill = toLight?.let { CountdownPill(it, CountdownPillStyle.GREEN_ON_RED) }
            )
        }
    }
}
