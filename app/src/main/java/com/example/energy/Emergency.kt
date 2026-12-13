package com.example.energy

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.atomic.AtomicLong

private const val API_BASE = "https://www.energy.mk.ua/outage/api/v1"
private const val UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36"
private const val KEY_EMERGENCIES = "emergencies_by_house"
private const val KEY_EMERGENCY_FAILED = "emergency_failed"
private val emLock = Any()
private val emReqSeq = AtomicLong(0L)
private val lastEmSuccessByHouse = HashMap<Int, Long>()
const val BRANCH_ID = 15                   // Миколаївський РЕМ
val KYIV: ZoneId = ZoneId.of("Europe/Kyiv")

class Named(val id: Int, val name: String)

class Emergency(val startMs: Long, val finishMs: Long, val reason: String)

private fun getText(url: String): String {
    val c = URL(url).openConnection() as HttpURLConnection
    c.setRequestProperty("Accept", "application/json")
    c.setRequestProperty("User-Agent", UA)
    c.connectTimeout = 5_000
    c.readTimeout = 10_000
    try {
        return c.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
    } finally {
        c.disconnect()
    }
}

private fun postJson(url: String, body: String): String {
    val c = URL(url).openConnection() as HttpURLConnection
    c.requestMethod = "POST"
    c.doOutput = true
    c.setRequestProperty("Content-Type", "application/json")
    c.setRequestProperty("Accept", "application/json")
    c.setRequestProperty("Origin", "https://www.energy.mk.ua")
    c.setRequestProperty("Referer", "https://www.energy.mk.ua/vidklyuchennya/")
    c.setRequestProperty("User-Agent", UA)
    c.connectTimeout = 5_000
    c.readTimeout = 10_000
    try {
        c.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        return c.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
    } finally {
        c.disconnect()
    }
}

// Список может быть массивом или объектом с числовыми ключами: разбираем оба варианта
fun parseNamed(text: String): List<Named> {
    val out = ArrayList<Named>()
    val t = text.trim()
    if (t.startsWith("[")) {
        val a = JSONArray(t)
        for (i in 0 until a.length()) {
            val o = a.getJSONObject(i)
            out += Named(o.getInt("id"), o.getString("name"))
        }
    } else {
        val o = JSONObject(t)
        o.keys().forEach { k ->
            val x = o.getJSONObject(k)
            out += Named(x.getInt("id"), x.getString("name"))
        }
    }
    return out.sortedBy { it.name }
}

fun fetchCities(): List<Named> = parseNamed(getText("$API_BASE/address/branch/$BRANCH_ID/city"))
fun fetchStreets(cityId: Int): List<Named> = parseNamed(getText("$API_BASE/address/city/$cityId/street"))
fun fetchHouses(streetId: Int): List<Named> = parseNamed(getText("$API_BASE/address/street/$streetId/house"))

// Сутки по Киеву: вчера и сегодня, чтобы поймать аварию, начавшуюся вчера (с учётом DST)
private fun rangeSeconds(): Pair<Long, Long> {
    val today = LocalDate.now(KYIV)
    val from = today.minusDays(1).atStartOfDay(KYIV).toEpochSecond()
    val to = today.plusDays(1).atStartOfDay(KYIV).toEpochSecond() - 1
    return Pair(from, to)
}

// Все аварии по дому, со всех страниц. Лимит страниц защищает от зацикливания.
fun fetchAvariaForHouse(houseId: Int): List<Emergency> {
    val (from, to) = rangeSeconds()
    val perPage = 100
    val result = ArrayList<Emergency>()
    for (page in 1..20) {
        val body = JSONObject().apply {
            put("page", page)
            put("perPage", perPage)
            put("from", from)
            put("to", to)
            put("branch", BRANCH_ID)
            put("type", "AVARIYA")
            put("house_id", houseId)
        }.toString()
        val arr = JSONObject(postJson("$API_BASE/outage", body)).getJSONArray("data")
        for (i in 0 until arr.length()) {
            try {
                val o = arr.getJSONObject(i)
                val reason = o.optString("reason", "").trim()
                val start = Instant.parse(o.getString("start_at")).toEpochMilli()
                val finish = Instant.parse(o.getString("finish_at")).toEpochMilli()
                if (finish <= start) continue                                  // нулевая длительность
                if (reason.isEmpty() || reason.startsWith("Відновлення")) continue  // не авария
                result += Emergency(start, finish, reason)
            } catch (_: Exception) {
                // Пропускаем некорректную запись, не срывая загрузку остальных аварий
            }
        }
        if (arr.length() < perPage) break
    }
    return result
}

// Выбирает аварию, действующую сейчас; если их несколько — с самым поздним окончанием
fun activeEmergency(list: List<Emergency>, nowMs: Long): Emergency? =
    list.filter { nowMs >= it.startMs && nowMs < it.finishMs }.maxByOrNull { it.finishMs }

private fun readEmergencyMap(ctx: Context): JSONObject {
    val raw = prefs(ctx).getString(KEY_EMERGENCIES, null) ?: return JSONObject()
    return try {
        JSONObject(raw)
    } catch (_: Exception) {
        JSONObject()
    }
}

private fun parseStoredEmergencies(raw: Any?): List<Emergency> {
    val list = ArrayList<Emergency>()
    fun addObj(o: JSONObject?) {
        if (o == null) return
        val start = o.optLong("start", 0L)
        val finish = o.optLong("finish", 0L)
        if (finish > start && finish > 0L) {
            list += Emergency(start, finish, o.optString("reason", ""))
        }
    }
    when (raw) {
        is JSONArray -> {
            for (i in 0 until raw.length()) addObj(raw.optJSONObject(i))
        }
        is JSONObject -> addObj(raw) // совместимость со старым форматом одного объекта
    }
    return list
}

fun emergencyFailed(ctx: Context): Boolean = prefs(ctx).getBoolean(KEY_EMERGENCY_FAILED, false)

// Вызывается из refreshSchedule и при смене профиля. При ошибке прежние данные дома остаются.
// Возвращает true при успехе (или если дом не выбран).
fun refreshEmergency(
    ctx: Context,
    houseId: Int = activeProfile(ctx).houseId,
    attempts: Int = 2,
    shouldStop: () -> Boolean = { false }
): Boolean {
    if (houseId < 0) {
        synchronized(emLock) {
            if (activeProfile(ctx).houseId < 0) {
                prefs(ctx).edit().putBoolean(KEY_EMERGENCY_FAILED, false).apply()
            }
        }
        return true
    }
    val reqId = emReqSeq.incrementAndGet()
    for (attempt in 0 until attempts) {
        if (shouldStop()) return false
        try {
            val fetched = fetchAvariaForHouse(houseId)
            val nowMs = System.currentTimeMillis()
            val relevant = fetched.filter { it.finishMs > nowMs }
            synchronized(emLock) {
                val lastOk = lastEmSuccessByHouse[houseId] ?: 0L
                if (reqId < lastOk) return true
                lastEmSuccessByHouse[houseId] = reqId

                val validHouses = loadProfiles(ctx)
                    .mapNotNull { if (it.houseId >= 0) it.houseId.toString() else null }
                    .toSet()
                val map = readEmergencyMap(ctx)
                val cleaned = JSONObject()
                map.keys().forEach { k ->
                    if (k in validHouses && k != houseId.toString()) {
                        cleaned.put(k, map.get(k))
                    }
                }
                if (houseId.toString() in validHouses && relevant.isNotEmpty()) {
                    val arr = JSONArray()
                    relevant.forEach { e ->
                        arr.put(JSONObject().apply {
                            put("start", e.startMs)
                            put("finish", e.finishMs)
                            put("reason", e.reason)
                        })
                    }
                    cleaned.put(houseId.toString(), arr)
                }
                val editor = prefs(ctx).edit().putString(KEY_EMERGENCIES, cleaned.toString())
                if (activeProfile(ctx).houseId == houseId) {
                    editor.putBoolean(KEY_EMERGENCY_FAILED, false)
                }
                editor.apply()
            }
            return true
        } catch (_: Exception) {
            if (attempt < attempts - 1 && !shouldStop()) {
                try {
                    Thread.sleep(1_000L * (attempt + 1))
                } catch (_: InterruptedException) {
                    Thread.currentThread().interrupt()
                    return false
                }
            }
        }
    }
    synchronized(emLock) {
        val lastOk = lastEmSuccessByHouse[houseId] ?: 0L
        if (reqId > lastOk && activeProfile(ctx).houseId == houseId) {
            prefs(ctx).edit().putBoolean(KEY_EMERGENCY_FAILED, true).apply()
        }
    }
    return false
}

fun storedEmergencies(
    ctx: Context,
    houseId: Int = activeProfile(ctx).houseId
): List<Emergency> {
    if (houseId < 0) return emptyList()
    val raw = synchronized(emLock) {
        readEmergencyMap(ctx).opt(houseId.toString())
    }
    return parseStoredEmergencies(raw)
}

// Все актуальные (текущие и предстоящие) аварии активного дома
fun activeEmergencies(
    ctx: Context,
    nowMs: Long,
    houseId: Int = activeProfile(ctx).houseId
): List<Emergency> =
    storedEmergencies(ctx, houseId)
        .filter { it.finishMs > nowMs }
        .sortedBy { it.startMs }

// Ближайшая граница начала или окончания аварии после nowMs (для локальной перерисовки виджета)
fun nextEmergencyBoundaryMs(
    ctx: Context,
    nowMs: Long,
    houseId: Int = activeProfile(ctx).houseId
): Long? {
    var earliest: Long? = null
    for (e in storedEmergencies(ctx, houseId)) {
        if (e.startMs > nowMs && (earliest == null || e.startMs < earliest)) earliest = e.startMs
        if (e.finishMs > nowMs && (earliest == null || e.finishMs < earliest)) earliest = e.finishMs
    }
    return earliest
}

fun kyivTime(ms: Long): String {
    val z = Instant.ofEpochMilli(ms).atZone(KYIV)
    return "%02d:%02d".format(z.hour, z.minute)
}

fun formatEmergencyBound(ms: Long, baseDate: LocalDate): String {
    val z = Instant.ofEpochMilli(ms).atZone(KYIV)
    val time = "%02d:%02d".format(z.hour, z.minute)
    return if (z.toLocalDate() == baseDate) time else "${formatShortDate(z.toLocalDate())} $time"
}
