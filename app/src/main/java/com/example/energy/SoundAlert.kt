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
private const val MAX_SOUND_DURATION_MS = 10_000L

private val playLock = Any()
private var activeRingtone: Ringtone? = null
private val stopHandler by lazy { Handler(Looper.getMainLooper()) }
private var stopRunnable: Runnable? = null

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

// Проверяет, изменился ли график отключений на текущие сутки для активного профиля.
// Не срабатывает при первой загрузке, при смене суток и при невыбранном адресе.
fun hasScheduleChanged(
    oldDays: List<Day>,
    newDays: List<Day>,
    prevFetchedAt: Long,
    nowMs: Long,
    profile: AddressProfile
): Boolean {
    if (prevFetchedAt <= 0L) return false
    val queues = buildList {
        if (profile.gpvId >= 0) add(profile.gpvId)
        if (profile.gavId >= 0) add(profile.gavId)
    }
    if (queues.isEmpty()) return false

    val prevDate = Instant.ofEpochMilli(prevFetchedAt).atZone(KYIV).toLocalDate()
    val nowDate = Instant.ofEpochMilli(nowMs).atZone(KYIV).toLocalDate()
    if (prevDate != nowDate) return false

    val oldToday = currentDay(oldDays, nowMs) ?: return false
    val newToday = currentDay(newDays, nowMs) ?: return false

    return queues.any { q ->
        (0 until SLOTS).any { slot -> oldToday.statusAt(q, slot) != newToday.statusAt(q, slot) }
    }
}

fun isSilentMode(ctx: Context): Boolean {
    val am = ctx.applicationContext.getSystemService(AudioManager::class.java)
    return am != null && am.ringerMode != AudioManager.RINGER_MODE_NORMAL
}

fun stopSoundAlert() {
    synchronized(playLock) {
        stopRunnable?.let { stopHandler.removeCallbacks(it) }
        stopRunnable = null
        try {
            activeRingtone?.stop()
        } catch (_: Exception) {
        }
        activeRingtone = null
    }
}

// Проигрывает выбранный пользователем (или системный по умолчанию) звук уведомления,
// учитывая переключатель звука, беззвучный режим и режим «Не беспокоить».
fun playScheduleChangedSound(ctx: Context) {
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

    playSoundUri(appCtx, soundUriString(appCtx))
}

// Тестовое воспроизведение выбранной в настройках мелодии (даже до нажатия «Сохранить»).
fun playSoundPreview(ctx: Context, uriStr: String): Boolean =
    playSoundUri(ctx.applicationContext, uriStr)

private fun playSoundUri(appCtx: Context, uriStr: String): Boolean {
    val primary = resolveSoundUri(uriStr)
    val fallback = defaultNotificationSoundUri()
    val ringtone = obtainRingtone(appCtx, primary)
        ?: (if (fallback != null && fallback != primary) obtainRingtone(appCtx, fallback) else null)
        ?: return false

    synchronized(playLock) {
        stopRunnable?.let { stopHandler.removeCallbacks(it) }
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
            val stop = Runnable {
                synchronized(playLock) {
                    if (activeRingtone === ringtone) {
                        try {
                            ringtone.stop()
                        } catch (_: Exception) {
                        }
                        activeRingtone = null
                    }
                }
            }
            stopRunnable = stop
            stopHandler.postDelayed(stop, MAX_SOUND_DURATION_MS)
            return true
        } catch (_: Exception) {
            activeRingtone = null
            return false
        }
    }
}

private fun obtainRingtone(ctx: Context, uri: Uri?): Ringtone? {
    if (uri == null) return null
    return try {
        RingtoneManager.getRingtone(ctx, uri)
    } catch (_: Exception) {
        null
    }
}
