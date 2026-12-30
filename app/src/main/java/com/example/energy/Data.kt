package com.example.energy

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.Data as WorkData
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.time.LocalDate
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

const val SLOTS = 48                       // получасы в сутках
const val TYPE_GPV = 3                     // справочник ГПВ
const val TYPE_GAV = 1                     // справочник ГАВ (20 позиций)
const val CATCHUP_WORK = "energy_catchup"
const val KEY_WORK_CATCHUP = "catchup"
const val KEY_WORK_MANUAL = "manual"
private const val API_SCHEDULE = "https://off.energy.mk.ua/api/v2/schedule/active"
private const val KEY_BASELINE_DATE = "baseline_date"
private const val KEY_BASELINE_SCHEDULE = "baseline_schedule"
private const val KEY_BASELINE_GPV_MAP = "baseline_gpv_by_profile"
private val scheduleLock = Any()
private val scheduleReqSeq = AtomicLong(0L)
private var lastScheduleSuccessSeq = 0L
@Volatile private var lastRefreshStartedMs = 0L
private val inFlightRefreshes = AtomicInteger(0)

enum class PowerStatus {
    POWER_ON,
    POSSIBLE_ON,
    POSSIBLE,
    OUTAGE,
    EXTRA_OUTAGE;

    fun isLightSide(): Boolean = this == POWER_ON || this == POSSIBLE_ON
    fun isHardOutage(): Boolean = this == OUTAGE || this == EXTRA_OUTAGE
    fun isOutageSide(): Boolean = this == POSSIBLE || this == OUTAGE || this == EXTRA_OUTAGE
}

class Day(
    val date: LocalDate,
    val fromMs: Long,
    val toMs: Long,
    private val byQueue: Map<Int, Array<PowerStatus>>
) {
    fun statusAt(queueId: Int, slot: Int): PowerStatus =
        byQueue[queueId]?.get(slot) ?: PowerStatus.POWER_ON   // нет записи = свет есть

    fun slotAt(nowMs: Long): Int {
        val z = Instant.ofEpochMilli(nowMs).atZone(KYIV)
        return (z.hour * 2 + z.minute / 30).coerceIn(0, SLOTS - 1)
    }
}

fun formatShortDate(date: LocalDate): String = "%02d.%02d".format(date.dayOfMonth, date.monthValue)

fun prefs(ctx: Context) = ctx.getSharedPreferences("energy", Context.MODE_PRIVATE)

private fun httpGet(url: String): String {
    val c = URL(url).openConnection() as HttpURLConnection
    c.connectTimeout = 5_000
    c.readTimeout = 5_000
    try {
        return c.inputStream.bufferedReader().use { it.readText() }
    } finally {
        c.disconnect()
    }
}

fun parseDays(json: String): List<Day> {
    val days = JSONArray(json)
    class DayAcc(var fromMs: Long, var toMs: Long, val byQueue: HashMap<Int, Array<PowerStatus>>)
    val grouped = LinkedHashMap<LocalDate, DayAcc>()
    for (i in 0 until days.length()) {
        val d = days.getJSONObject(i)
        val fromInstant = Instant.parse(d.getString("from"))
        val fromMs = fromInstant.toEpochMilli()
        val toMs = Instant.parse(d.getString("to")).toEpochMilli()
        val date = fromInstant.atZone(KYIV).toLocalDate()
        val acc = grouped.getOrPut(date) { DayAcc(fromMs, toMs, HashMap()) }
        if (fromMs < acc.fromMs) acc.fromMs = fromMs
        if (toMs > acc.toMs) acc.toMs = toMs
        val series = d.getJSONArray("series")
        for (j in 0 until series.length()) {
            val s = series.getJSONObject(j)
            val st = when (s.getString("type")) {
                "SURE_OFF" -> PowerStatus.EXTRA_OUTAGE
                "OFF" -> PowerStatus.OUTAGE
                "PROBABLY_OFF" -> PowerStatus.POSSIBLE
                "POSSIBLE_OUTAGE" -> PowerStatus.POSSIBLE_ON
                else -> continue
            }
            val slot = s.getInt("time_series_id") - 1
            if (slot !in 0 until SLOTS) continue
            val arr = acc.byQueue.getOrPut(s.getInt("outage_queue_id")) {
                Array(SLOTS) { PowerStatus.POWER_ON }
            }
            if (st.ordinal > arr[slot].ordinal) arr[slot] = st
        }
    }
    return grouped.entries
        .sortedBy { it.key }
        .map { (date, acc) -> Day(date, acc.fromMs, acc.toMs, acc.byQueue) }
}

// Есть ли сейчас сеть с выходом в интернет (VALIDATED не требуем)
fun isOnline(ctx: Context): Boolean {
    val cm = ctx.getSystemService(ConnectivityManager::class.java) ?: return false
    val caps = cm.getNetworkCapabilities(cm.activeNetwork ?: return false) ?: return false
    return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
}

// Разовое обновление, которое система запустит сама, как только появится сеть (только пока установлен виджет)
fun refreshWhenOnline(ctx: Context) {
    if (!hasWidgets(ctx)) return
    val req = OneTimeWorkRequestBuilder<RefreshWorker>()
        .setInputData(WorkData.Builder().putBoolean(KEY_WORK_CATCHUP, true).build())
        .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
        .build()
    WorkManager.getInstance(ctx)
        .enqueueUniqueWork(CATCHUP_WORK, ExistingWorkPolicy.KEEP, req)
}

fun cancelCatchup(ctx: Context) {
    WorkManager.getInstance(ctx).cancelUniqueWork(CATCHUP_WORK)
}

// Нужно ли обновить график (нет данных, прошлый запрос упал или кэш устарел на другие сутки)
fun needsScheduleRefresh(ctx: Context, nowMs: Long = System.currentTimeMillis()): Boolean {
    if (fetchedAt(ctx) == 0L) return true
    if (connectionFailed(ctx)) return true
    if (emergencyFailed(ctx) && activeProfile(ctx).houseId >= 0) return true
    return currentDay(loadDays(ctx), nowMs) == null
}

fun markRefreshStarted() {
    lastRefreshStartedMs = System.currentTimeMillis()
}

fun lastRefreshStartedAtMs(): Long = lastRefreshStartedMs

fun isRefreshInFlight(): Boolean = inFlightRefreshes.get() > 0

fun recentlyRefreshed(withinMs: Long = 10_000L): Boolean =
    inFlightRefreshes.get() > 0 || (System.currentTimeMillis() - lastRefreshStartedMs) < withinMs

// Несколько попыток подряд. Возвращает true, если и график, и аварии успешно обновлены.
// При появлении прогноза на завтра подаётся тройной сигнал; при изменении графика — одиночный.
fun refreshSchedule(
    ctx: Context,
    attempts: Int = 3,
    shouldStop: () -> Boolean = { false }
): Boolean {
    val reqId = scheduleReqSeq.incrementAndGet()
    lastRefreshStartedMs = System.currentTimeMillis()
    inFlightRefreshes.incrementAndGet()
    try {
        if (!isOnline(ctx)) {
            synchronized(scheduleLock) {
                if (lastScheduleSuccessSeq < reqId) {
                    prefs(ctx).edit().putBoolean("failed", true).apply()
                }
            }
            return false
        }
        val profileBefore = activeProfile(ctx)
        val emergencyOk = refreshEmergency(ctx, shouldStop = shouldStop)
        if (shouldStop()) return false
        if (profileBefore.houseId >= 0) {
            refreshProfileQueues(ctx, profileId = profileBefore.id, shouldStop = shouldStop)
            if (shouldStop()) return false
        }

        var scheduleOk = false
        for (attempt in 0 until attempts) {
            if (shouldStop()) return false
            try {
                val json = httpGet(API_SCHEDULE)
                val newDays = parseDays(json)
                val nowMs = System.currentTimeMillis()
                val alert = synchronized(scheduleLock) {
                    if (reqId < lastScheduleSuccessSeq) return@synchronized ScheduleAlertKind.NONE
                    val prevFetchedAt = fetchedAt(ctx)
                    val oldDays = if (prevFetchedAt > 0L) loadDays(ctx) else emptyList()
                    val lastForecastDate = lastNotifiedForecastDate(ctx)
                    val profileAfter = activeProfile(ctx)
                    val oldProfileForAlert = if (
                        profileAfter.id == profileBefore.id &&
                        profileAfter.houseId == profileBefore.houseId
                    ) {
                        profileBefore
                    } else {
                        profileAfter
                    }
                    val kind = detectScheduleAlert(
                        oldDays, newDays, prevFetchedAt, nowMs,
                        oldProfileForAlert, profileAfter, lastForecastDate
                    )
                    val editor = prefs(ctx).edit()
                        .putString("schedule", json)
                        .putLong("fetched_at", nowMs)
                        .putBoolean("failed", false)
                    // Фиксируем базовый снимок суток: первое официальное расписание уже после 00:00 наступивших суток
                    val todayDate = Instant.ofEpochMilli(nowMs).atZone(KYIV).toLocalDate()
                    val todayDateStr = todayDate.toString()
                    val savedBaselineDate = prefs(ctx).getString(KEY_BASELINE_DATE, null)
                    val allProfiles = loadProfiles(ctx)
                    if (savedBaselineDate != todayDateStr && newDays.any { it.date == todayDate }) {
                        val prevScheduleJson = prefs(ctx).getString("schedule", null)
                        val prevFetchedToday = prevFetchedAt > 0L &&
                            Instant.ofEpochMilli(prevFetchedAt).atZone(KYIV).toLocalDate() == todayDate
                        val baselineJson = if (prevFetchedToday && !prevScheduleJson.isNullOrEmpty() &&
                            oldDays.any { it.date == todayDate }
                        ) {
                            prevScheduleJson
                        } else {
                            json
                        }
                        val gpvMap = JSONObject()
                        allProfiles.forEach { prof ->
                            val baseGpv = if (prevFetchedToday && prof.id == oldProfileForAlert.id && oldProfileForAlert.gpvId >= 0) {
                                oldProfileForAlert.gpvId
                            } else {
                                prof.gpvId
                            }
                            if (baseGpv >= 0) gpvMap.put(prof.id, baseGpv)
                        }
                        editor.putString(KEY_BASELINE_DATE, todayDateStr)
                        editor.putString(KEY_BASELINE_SCHEDULE, baselineJson)
                        editor.putString(KEY_BASELINE_GPV_MAP, gpvMap.toString())
                    } else if (savedBaselineDate == todayDateStr) {
                        val gpvMap = readBaselineGpvMap(ctx)
                        var changedMap = false
                        allProfiles.forEach { prof ->
                            if (!gpvMap.has(prof.id) && prof.gpvId >= 0) {
                                val baseGpv = if (prof.id == oldProfileForAlert.id && oldProfileForAlert.gpvId >= 0) {
                                    oldProfileForAlert.gpvId
                                } else {
                                    prof.gpvId
                                }
                                gpvMap.put(prof.id, baseGpv)
                                changedMap = true
                            }
                        }
                        if (changedMap) {
                            editor.putString(KEY_BASELINE_GPV_MAP, gpvMap.toString())
                        }
                    }
                    val newTomorrow = tomorrowDay(newDays, nowMs)
                    if (newTomorrow != null) {
                        editor.putString(KEY_LAST_FORECAST_DATE, newTomorrow.date.toString())
                    }
                    editor.apply()
                    lastScheduleSuccessSeq = reqId
                    kind
                }
                when (alert) {
                    ScheduleAlertKind.FORECAST_APPEARED -> playScheduleChangedSound(ctx, repeatCount = 3)
                    ScheduleAlertKind.CHANGED -> playScheduleChangedSound(ctx, repeatCount = 1)
                    ScheduleAlertKind.NONE -> Unit
                }
                scheduleOk = true
                break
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
        if (!scheduleOk) {
            synchronized(scheduleLock) {
                if (lastScheduleSuccessSeq < reqId) {
                    prefs(ctx).edit().putBoolean("failed", true).apply()
                }
            }
        }
        return scheduleOk && emergencyOk
    } finally {
        inFlightRefreshes.decrementAndGet()
    }
}

fun connectionFailed(ctx: Context): Boolean = prefs(ctx).getBoolean("failed", false)

// 0, если данных ещё не было
fun fetchedAt(ctx: Context): Long = prefs(ctx).getLong("fetched_at", 0L)

fun loadDays(ctx: Context): List<Day> = try {
    parseDays(prefs(ctx).getString("schedule", "[]") ?: "[]")
} catch (e: Exception) {
    emptyList()
}

// Исходное расписание наступивших суток (зафиксированное после 00:00) для отображения следа изменений
fun loadBaselineDay(ctx: Context, date: LocalDate): Day? {
    val p = prefs(ctx)
    if (p.getString(KEY_BASELINE_DATE, null) != date.toString()) return null
    val raw = p.getString(KEY_BASELINE_SCHEDULE, null) ?: return null
    return try {
        parseDays(raw).firstOrNull { it.date == date }
    } catch (_: Exception) {
        null
    }
}

private fun readBaselineGpvMap(ctx: Context): JSONObject {
    val raw = prefs(ctx).getString(KEY_BASELINE_GPV_MAP, null) ?: return JSONObject()
    return try {
        JSONObject(raw)
    } catch (_: Exception) {
        JSONObject()
    }
}

// Группа ГПВ профиля на начало суток (чтобы при переброске дома посреди суток полоска показывала исходный график дома)
fun loadBaselineGpvId(ctx: Context, date: LocalDate, profile: AddressProfile): Int {
    val p = prefs(ctx)
    if (p.getString(KEY_BASELINE_DATE, null) != date.toString()) return profile.gpvId
    val map = readBaselineGpvMap(ctx)
    return if (map.has(profile.id)) map.optInt(profile.id, profile.gpvId) else profile.gpvId
}

fun clearBaselineGpvId(ctx: Context, profileId: String) {
    synchronized(scheduleLock) {
        val map = readBaselineGpvMap(ctx)
        if (map.has(profileId)) {
            map.remove(profileId)
            prefs(ctx).edit().putString(KEY_BASELINE_GPV_MAP, map.toString()).apply()
        }
    }
}

fun currentDay(days: List<Day>, nowMs: Long): Day? {
    val today = Instant.ofEpochMilli(nowMs).atZone(KYIV).toLocalDate()
    return days.firstOrNull { it.date == today }
}

fun tomorrowDay(days: List<Day>, nowMs: Long): Day? {
    val tomorrow = Instant.ofEpochMilli(nowMs).atZone(KYIV).toLocalDate().plusDays(1)
    return days.firstOrNull { it.date == tomorrow }
}
