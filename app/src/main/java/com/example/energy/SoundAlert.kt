package com.example.energy

import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.time.Instant

private const val KEY_SOUND_ENABLED = "sound_enabled"
private const val KEY_SOUND_URI = "sound_uri"
const val KEY_LAST_FORECAST_DATE = "last_forecast_notified_date"
private const val MAX_SOUND_DURATION_MS = 10_000L
private const val REPEAT_POLL_MS = 50L
private const val MIN_REPEAT_STEP_MS = 200L
private const val MAX_REPEAT_SINGLE_MS = 550L
private const val REPEAT_GAP_MS = 60L

enum class ScheduleAlertKind { NONE, CHANGED, FORECAST_APPEARED }

private val playLock = Any()
private var activeRingtone: Ringtone? = null
private var playbackSeq = 0L
private val stopHandler by lazy { Handler(Looper.getMainLooper()) }
private var scheduledRunnable: Runnable? = null

fun lastNotifiedForecastDate(ctx: Context): String? =
    prefs(ctx).getString(KEY_LAST_FORECAST_DATE, null)

fun isSoundEnabled(ctx: Context): Boolean =
    prefs(ctx).getBoolean(KEY_SOUND_ENABLED, true)

// Пустая строка означает системный звук уведомлений по умолчанию
fun soundUriString(ctx: Context): String =
    prefs(ctx).getString(KEY_SOUND_URI, "") ?: ""

fun saveSoundSettings(ctx: Context, enabled: Boolean, uriStr: String) {
    prefs(ctx).edit()
        .putBoolean(KEY_SOUND_ENABLED, enabled)
        .putString(KEY_SOUND_URI, normalizeSoundUri(uriStr))
        .apply()
}

fun defaultNotificationSoundUri(): Uri? =
    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

fun normalizeSoundUri(uriStr: String?): String {
    val trimmed = uriStr?.trim().orEmpty()
    if (trimmed.isEmpty()) return ""
    val def = defaultNotificationSoundUri()?.toString()
    return if (def != null && trimmed == def) "" else trimmed
}

fun resolveSoundUri(uriStr: String): Uri? {
    val normalized = normalizeSoundUri(uriStr)
    return if (normalized.isEmpty()) defaultNotificationSoundUri() else Uri.parse(normalized)
}

fun soundTitle(ctx: Context, uriStr: String): String {
    val normalized = normalizeSoundUri(uriStr)
    if (normalized.isEmpty()) return "По умолчанию"
    return try {
        val uri = Uri.parse(normalized)
        RingtoneManager.getRingtone(ctx, uri)?.getTitle(ctx)?.takeIf { it.isNotBlank() }
            ?: "Выбранный звук"
    } catch (_: Exception) {
        "По умолчанию"
    }
}

// Серая зона считается подвидом зелёной, поэтому переход «зелёный ↔ серый» не вызывает звук
private fun alertStatus(status: PowerStatus): PowerStatus =
    if (status == PowerStatus.POSSIBLE_ON) PowerStatus.POWER_ON else status

private fun queueSeriesDiffers(oldDay: Day, oldQueueId: Int, newDay: Day, newQueueId: Int): Boolean {
    if (oldQueueId < 0 && newQueueId < 0) return false
    return (0 until SLOTS).any { slot ->
        val oldSt = if (oldQueueId >= 0) oldDay.statusAt(oldQueueId, slot) else PowerStatus.POWER_ON
        val newSt = if (newQueueId >= 0) newDay.statusAt(newQueueId, slot) else PowerStatus.POWER_ON
        alertStatus(oldSt) != alertStatus(newSt)
    }
}

private fun dayDiffersForProfile(
    oldDay: Day,
    newDay: Day,
    oldProfile: AddressProfile,
    newProfile: AddressProfile
): Boolean =
    queueSeriesDiffers(oldDay, oldProfile.gpvId, newDay, newProfile.gpvId) ||
        queueSeriesDiffers(oldDay, oldProfile.gavId, newDay, newProfile.gavId)

// Определяет, какой звуковой сигнал нужен после обновления расписания:
// - FORECAST_APPEARED (3 раза): впервые появился прогноз на завтра (для новой даты)
// - CHANGED (1 раз): изменился уже имевшийся прогноз на завтра или график на текущие сутки (в т.ч. при переброске группы дома)
// - NONE: первая загрузка, смена суток без нового прогноза, адрес не выбран или изменений нет
fun detectScheduleAlert(
    oldDays: List<Day>,
    newDays: List<Day>,
    prevFetchedAt: Long,
    nowMs: Long,
    oldProfile: AddressProfile,
    newProfile: AddressProfile = oldProfile,
    lastNotifiedForecastDate: String? = null
): ScheduleAlertKind {
    if (prevFetchedAt <= 0L) return ScheduleAlertKind.NONE
    val hasAnyQueue = oldProfile.gpvId >= 0 || oldProfile.gavId >= 0 ||
        newProfile.gpvId >= 0 || newProfile.gavId >= 0
    if (!hasAnyQueue) return ScheduleAlertKind.NONE

    val oldTomorrow = tomorrowDay(oldDays, nowMs)
    val newTomorrow = tomorrowDay(newDays, nowMs)

    if (newTomorrow != null && oldTomorrow == null &&
        lastNotifiedForecastDate != newTomorrow.date.toString()
    ) {
        return ScheduleAlertKind.FORECAST_APPEARED
    }

    if (oldTomorrow != null && newTomorrow != null &&
        dayDiffersForProfile(oldTomorrow, newTomorrow, oldProfile, newProfile)
    ) {
        return ScheduleAlertKind.CHANGED
    }

    val prevDate = Instant.ofEpochMilli(prevFetchedAt).atZone(KYIV).toLocalDate()
    val nowDate = Instant.ofEpochMilli(nowMs).atZone(KYIV).toLocalDate()
    if (prevDate != nowDate) return ScheduleAlertKind.NONE

    val oldToday = currentDay(oldDays, nowMs) ?: return ScheduleAlertKind.NONE
    val newToday = currentDay(newDays, nowMs) ?: return ScheduleAlertKind.NONE

    return if (dayDiffersForProfile(oldToday, newToday, oldProfile, newProfile)) {
        ScheduleAlertKind.CHANGED
    } else {
        ScheduleAlertKind.NONE
    }
}

fun isSilentMode(ctx: Context): Boolean {
    val am = ctx.applicationContext.getSystemService(AudioManager::class.java)
    return am != null && am.ringerMode != AudioManager.RINGER_MODE_NORMAL
}

fun stopSoundAlert() {
    synchronized(playLock) {
        playbackSeq++
        scheduledRunnable?.let { stopHandler.removeCallbacks(it) }
        scheduledRunnable = null
        try {
            activeRingtone?.stop()
        } catch (_: Exception) {
        }
        activeRingtone = null
    }
}

// Проигрывает выбранный пользователем (или системный по умолчанию) звук уведомления,
// учитывая переключатель звука, беззвучный режим и режим «Не беспокоить».
fun playScheduleChangedSound(ctx: Context, repeatCount: Int = 1) {
    if (!isSoundEnabled(ctx)) return
    val appCtx = ctx.applicationContext
    if (isSilentMode(appCtx)) return

    val nm = appCtx.getSystemService(NotificationManager::class.java)
    if (nm != null &&
        nm.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL &&
        nm.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_UNKNOWN
    ) {
        return
    }

    playSoundUri(appCtx, soundUriString(appCtx), repeatCount.coerceAtLeast(1))
}

// Тестовое воспроизведение выбранной в настройках мелодии (даже до нажатия «Сохранить»).
fun playSoundPreview(ctx: Context, uriStr: String): Boolean =
    playSoundUri(ctx.applicationContext, uriStr, repeatCount = 1)

private fun resolvePlayableUri(appCtx: Context, uriStr: String): Uri? {
    val primary = resolveSoundUri(uriStr)
    val fallback = defaultNotificationSoundUri()
    if (obtainRingtone(appCtx, primary) != null) return primary
    if (fallback != null && fallback != primary && obtainRingtone(appCtx, fallback) != null) return fallback
    return null
}

private fun playSoundUri(appCtx: Context, uriStr: String, repeatCount: Int = 1): Boolean {
    val targetUri = resolvePlayableUri(appCtx, uriStr) ?: return false
    val seq = synchronized(playLock) {
        playbackSeq++
        scheduledRunnable?.let { stopHandler.removeCallbacks(it) }
        scheduledRunnable = null
        try {
            activeRingtone?.stop()
        } catch (_: Exception) {
        }
        activeRingtone = null
        playbackSeq
    }
    return playStep(appCtx, targetUri, step = 0, total = repeatCount, seq = seq)
}

private fun playStep(
    appCtx: Context,
    uri: Uri,
    step: Int,
    total: Int,
    seq: Long
): Boolean {
    val ringtone = obtainRingtone(appCtx, uri) ?: return false
    val startedAt = System.currentTimeMillis()
    synchronized(playLock) {
        if (seq != playbackSeq) return false
        scheduledRunnable?.let { stopHandler.removeCallbacks(it) }
        scheduledRunnable = null
        try {
            activeRingtone?.stop()
        } catch (_: Exception) {
        }
        activeRingtone = ringtone
        try {
            ringtone.audioAttributes = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                ringtone.isLooping = false
            }
            ringtone.play()
        } catch (_: Exception) {
            activeRingtone = null
            return false
        }

        if (step + 1 >= total) {
            val stop = Runnable {
                synchronized(playLock) {
                    if (seq == playbackSeq && activeRingtone === ringtone) {
                        try {
                            ringtone.stop()
                        } catch (_: Exception) {
                        }
                        activeRingtone = null
                        scheduledRunnable = null
                    }
                }
            }
            scheduledRunnable = stop
            stopHandler.postDelayed(stop, MAX_SOUND_DURATION_MS)
        } else {
            scheduleWaitForNextStep(appCtx, uri, ringtone, startedAt, step, total, seq)
        }
        return true
    }
}

private fun scheduleWaitForNextStep(
    appCtx: Context,
    uri: Uri,
    ringtone: Ringtone,
    startedAt: Long,
    step: Int,
    total: Int,
    seq: Long
) {
    val poll = object : Runnable {
        override fun run() {
            synchronized(playLock) {
                if (seq != playbackSeq || activeRingtone !== ringtone) return
                val elapsed = System.currentTimeMillis() - startedAt
                val stillPlaying = try {
                    ringtone.isPlaying
                } catch (_: Exception) {
                    false
                }
                if (elapsed < MIN_REPEAT_STEP_MS || (stillPlaying && elapsed < MAX_REPEAT_SINGLE_MS)) {
                    scheduledRunnable = this
                    stopHandler.postDelayed(this, REPEAT_POLL_MS)
                    return
                }
                try {
                    ringtone.stop()
                } catch (_: Exception) {
                }
                activeRingtone = null
                val next = Runnable {
                    playStep(appCtx, uri, step + 1, total, seq)
                }
                scheduledRunnable = next
                stopHandler.postDelayed(next, REPEAT_GAP_MS)
            }
        }
    }
    scheduledRunnable = poll
    stopHandler.postDelayed(poll, MIN_REPEAT_STEP_MS)
}

private fun obtainRingtone(ctx: Context, uri: Uri?): Ringtone? {
    if (uri == null) return null
    return try {
        RingtoneManager.getRingtone(ctx, uri)
    } catch (_: Exception) {
        null
    }
}
