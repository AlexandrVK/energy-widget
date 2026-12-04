package com.example.energy

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant

const val SLOTS = 48                       // получасы в сутках
const val TYPE_GPV = 3                     // справочник ГПВ
const val TYPE_GAV = 1                     // справочник ГАВ (20 позиций)
const val CATCHUP_WORK = "energy_catchup"
private const val API_SCHEDULE = "https://off.energy.mk.ua/api/v2/schedule/active"
private val scheduleLock = Any()

enum class PowerStatus { POWER_ON, POSSIBLE, OUTAGE }

class Day(val fromMs: Long, val toMs: Long, private val byQueue: Map<Int, Array<PowerStatus>>) {
    fun statusAt(queueId: Int, slot: Int): PowerStatus =
        byQueue[queueId]?.get(slot) ?: PowerStatus.POWER_ON   // нет записи = свет есть

    fun slotAt(nowMs: Long): Int {
        val z = Instant.ofEpochMilli(nowMs).atZone(KYIV)
        return (z.hour * 2 + z.minute / 30).coerceIn(0, SLOTS - 1)
    }
}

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
    return (0 until days.length()).map { i ->
        val d = days.getJSONObject(i)
        val byQueue = HashMap<Int, Array<PowerStatus>>()
        val series = d.getJSONArray("series")
        for (j in 0 until series.length()) {
            val s = series.getJSONObject(j)
            val st = when (s.getString("type")) {
                "OFF", "SURE_OFF" -> PowerStatus.OUTAGE
                "PROBABLY_OFF" -> PowerStatus.POSSIBLE
                else -> continue
            }
            val slot = s.getInt("time_series_id") - 1
            if (slot !in 0 until SLOTS) continue
            val arr = byQueue.getOrPut(s.getInt("outage_queue_id")) {
                Array(SLOTS) { PowerStatus.POWER_ON }
            }
            if (st.ordinal > arr[slot].ordinal) arr[slot] = st
        }
        Day(
            Instant.parse(d.getString("from")).toEpochMilli(),
            Instant.parse(d.getString("to")).toEpochMilli(),
            byQueue
        )
    }
}

// Есть ли сейчас сеть с выходом в интернет (VALIDATED не требуем)
fun isOnline(ctx: Context): Boolean {
    val cm = ctx.getSystemService(ConnectivityManager::class.java) ?: return false
    val caps = cm.getNetworkCapabilities(cm.activeNetwork ?: return false) ?: return false
    return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
}

// Разовое обновление, которое система запустит сама, как только появится сеть
fun refreshWhenOnline(ctx: Context) {
    val req = OneTimeWorkRequestBuilder<RefreshWorker>()
        .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
        .build()
    WorkManager.getInstance(ctx)
        .enqueueUniqueWork(CATCHUP_WORK, ExistingWorkPolicy.KEEP, req)
}

// Несколько попыток подряд. Возвращает true, если данные получены.
// Аварии обновляются в том же цикле (refreshEmergency).
// Если график на текущие сутки изменился (кроме смены суток), подаётся звуковой сигнал.
fun refreshSchedule(ctx: Context, attempts: Int = 3): Boolean {
    if (!isOnline(ctx)) {
        refreshWhenOnline(ctx)
        return false
    }
    refreshEmergency(ctx)
    repeat(attempts) { attempt ->
        try {
            val json = httpGet(API_SCHEDULE)
            val newDays = parseDays(json)
            val nowMs = System.currentTimeMillis()
            val changed = synchronized(scheduleLock) {
                val prevFetchedAt = fetchedAt(ctx)
                val oldDays = if (prevFetchedAt > 0L) loadDays(ctx) else emptyList()
                val diff = hasScheduleChanged(oldDays, newDays, prevFetchedAt, nowMs, activeProfile(ctx))
                prefs(ctx).edit()
                    .putString("schedule", json)
                    .putLong("fetched_at", nowMs)
                    .putBoolean("failed", false)
                    .apply()
                diff
            }
            if (changed) {
                playScheduleChangedSound(ctx)
            }
            return true
        } catch (e: Exception) {
            if (attempt < attempts - 1) Thread.sleep(1_000L * (attempt + 1))
        }
    }
    prefs(ctx).edit().putBoolean("failed", true).apply()
    return false
}

fun connectionFailed(ctx: Context): Boolean = prefs(ctx).getBoolean("failed", false)

// 0, если данных ещё не было
fun fetchedAt(ctx: Context): Long = prefs(ctx).getLong("fetched_at", 0L)

fun loadDays(ctx: Context): List<Day> = try {
    parseDays(prefs(ctx).getString("schedule", "[]") ?: "[]")
} catch (e: Exception) {
    emptyList()
}

fun currentDay(days: List<Day>, nowMs: Long): Day? =
    days.firstOrNull { nowMs >= it.fromMs && nowMs < it.toMs }
