package com.example.energy

import android.app.AlarmManager
import android.app.Application
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.ContextCompat
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.Worker
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

const val ACTION_REFRESH = "com.example.energy.REFRESH"
const val ACTION_REDRAW = "com.example.energy.REDRAW"
const val ACTION_TOGGLE_FORECAST = "com.example.energy.TOGGLE_FORECAST"
private const val WORK_NAME = "energy_refresh"
private const val MANUAL_WORK = "energy_manual"
private const val MAX_CATCHUP_ATTEMPTS = 4
private const val KEY_WIDGET_FORECAST_UNTIL = "widget_forecast_until_ms"
private const val KEY_WIDGET_REFRESHING_UNTIL = "widget_refreshing_until_ms"
private const val FORECAST_PREVIEW_MS = 10_000L
private const val REFRESH_INDICATOR_TIMEOUT_MS = 25_000L
private const val MIN_REFRESH_VISUAL_MS = 350L
private const val GO_ASYNC_MAX_MS = 8_000L
private const val UNLOCK_REFRESH_COOLDOWN_MS = 60_000L
private val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
private val forecastLock = Any()
private val refreshLock = Any()
private val unlockLock = Any()
private val forecastHandler by lazy { Handler(Looper.getMainLooper()) }
private var forecastRevertRunnable: Runnable? = null
private var screenReceiver: BroadcastReceiver? = null
private var timeTickReceiver: BroadcastReceiver? = null

class EnergyApp : Application() {
    override fun onCreate() {
        super.onCreate()
        if (hasWidgets(this)) {
            registerScreenReceivers(this)
        }
    }
}

private fun registerTimeTickReceiver(ctx: Context) {
    val appCtx = ctx.applicationContext
    synchronized(unlockLock) {
        if (timeTickReceiver != null) return
        val tick = object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) {
                if (intent.action != Intent.ACTION_TIME_TICK) return
                if (!hasWidgets(appCtx)) {
                    unregisterScreenReceivers(appCtx)
                    return
                }
                // Локальная перерисовка раз в минуту при включённом экране: точная стрелка и счётчики без сети
                updateAll(appCtx)
            }
        }
        try {
            ContextCompat.registerReceiver(
                appCtx,
                tick,
                IntentFilter(Intent.ACTION_TIME_TICK),
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
            timeTickReceiver = tick
        } catch (_: Exception) {
        }
    }
}

private fun unregisterTimeTickReceiver(ctx: Context) {
    val appCtx = ctx.applicationContext
    val tick = synchronized(unlockLock) {
        val prev = timeTickReceiver
        timeTickReceiver = null
        prev
    }
    if (tick != null) {
        try {
            appCtx.unregisterReceiver(tick)
        } catch (_: Exception) {
        }
    }
}

private fun registerScreenReceivers(ctx: Context) {
    val appCtx = ctx.applicationContext
    synchronized(unlockLock) {
        if (screenReceiver == null) {
            val r = object : BroadcastReceiver() {
                override fun onReceive(c: Context, intent: Intent) {
                    when (intent.action) {
                        Intent.ACTION_SCREEN_OFF -> {
                            unregisterTimeTickReceiver(appCtx)
                        }
                        Intent.ACTION_SCREEN_ON -> {
                            if (!hasWidgets(appCtx)) {
                                unregisterScreenReceivers(appCtx)
                                return
                            }
                            registerTimeTickReceiver(appCtx)
                            updateAll(appCtx)
                        }
                        Intent.ACTION_USER_PRESENT -> {
                            if (!hasWidgets(appCtx)) {
                                unregisterScreenReceivers(appCtx)
                                return
                            }
                            registerTimeTickReceiver(appCtx)
                            // Сразу корректируем положение стрелки и счётчики на виджете
                            updateAll(appCtx)

                            val now = System.currentTimeMillis()
                            val lastPoll = maxOf(fetchedAt(appCtx), lastRefreshStartedAtMs())
                            if (isRefreshInFlight() || (now - lastPoll) < UNLOCK_REFRESH_COOLDOWN_MS) {
                                return
                            }
                            if (!isOnline(appCtx)) return

                            markRefreshStarted()
                            val pending = goAsync()
                            val finished = AtomicBoolean(false)
                            val finishOnce = Runnable {
                                if (finished.compareAndSet(false, true)) {
                                    try {
                                        pending.finish()
                                    } catch (_: Exception) {
                                    }
                                }
                            }
                            forecastHandler.postDelayed(finishOnce, GO_ASYNC_MAX_MS)
                            Thread {
                                try {
                                    val ok = refreshSchedule(appCtx)
                                    if (ok) cancelCatchup(appCtx) else refreshWhenOnline(appCtx)
                                } finally {
                                    if (hasWidgets(appCtx)) {
                                        updateAll(appCtx)
                                    }
                                    forecastHandler.removeCallbacks(finishOnce)
                                    finishOnce.run()
                                }
                            }.start()
                        }
                    }
                }
            }
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_USER_PRESENT)
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_SCREEN_OFF)
            }
            try {
                ContextCompat.registerReceiver(
                    appCtx,
                    r,
                    filter,
                    ContextCompat.RECEIVER_NOT_EXPORTED
                )
                screenReceiver = r
            } catch (_: Exception) {
            }
        }
    }
    val pm = appCtx.getSystemService(PowerManager::class.java)
    if (pm == null || pm.isInteractive) {
        registerTimeTickReceiver(appCtx)
    }
}

private fun unregisterScreenReceivers(ctx: Context) {
    val appCtx = ctx.applicationContext
    unregisterTimeTickReceiver(appCtx)
    val r = synchronized(unlockLock) {
        val prev = screenReceiver
        screenReceiver = null
        prev
    }
    if (r != null) {
        try {
            appCtx.unregisterReceiver(r)
        } catch (_: Exception) {
        }
    }
}

fun forecastBannerText(day: Day, hasConnectionWarning: Boolean = false): String {
    val base = "Прогноз на завтра · ${formatShortDate(day.date)}"
    return if (hasConnectionWarning) "$base · нет связи" else base
}

private fun widgetForecastUntilMs(ctx: Context): Long =
    prefs(ctx).getLong(KEY_WIDGET_FORECAST_UNTIL, 0L)

private fun setWidgetForecastUntilMs(ctx: Context, untilMs: Long) {
    prefs(ctx).edit().putLong(KEY_WIDGET_FORECAST_UNTIL, untilMs).commit()
}

private fun clearWidgetForecast(ctx: Context) {
    synchronized(forecastLock) {
        forecastRevertRunnable?.let { forecastHandler.removeCallbacks(it) }
        forecastRevertRunnable = null
    }
    if (prefs(ctx).contains(KEY_WIDGET_FORECAST_UNTIL)) {
        prefs(ctx).edit().remove(KEY_WIDGET_FORECAST_UNTIL).commit()
    }
}

private fun widgetRefreshingUntilMs(ctx: Context): Long =
    prefs(ctx).getLong(KEY_WIDGET_REFRESHING_UNTIL, 0L)

private fun isWidgetRefreshing(ctx: Context, nowMs: Long = System.currentTimeMillis()): Boolean =
    nowMs < widgetRefreshingUntilMs(ctx)

private fun setWidgetRefreshingUntilMs(ctx: Context, untilMs: Long) {
    prefs(ctx).edit().putLong(KEY_WIDGET_REFRESHING_UNTIL, untilMs).commit()
}

private fun clearWidgetRefreshing(ctx: Context) {
    if (prefs(ctx).contains(KEY_WIDGET_REFRESHING_UNTIL)) {
        prefs(ctx).edit().remove(KEY_WIDGET_REFRESHING_UNTIL).commit()
    }
}

private fun scheduleForecastRevert(ctx: Context, delayMs: Long) {
    val appCtx = ctx.applicationContext
    val r = Runnable {
        clearWidgetForecast(appCtx)
        if (hasWidgets(appCtx)) {
            updateAll(appCtx)
        }
    }
    synchronized(forecastLock) {
        forecastRevertRunnable?.let { forecastHandler.removeCallbacks(it) }
        forecastRevertRunnable = r
        forecastHandler.postDelayed(r, delayMs.coerceAtLeast(100L))
    }
}

class EnergyWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
        ids.forEach { renderWidget(ctx, mgr, it) }
        schedule(ctx)
    }

    override fun onAppWidgetOptionsChanged(ctx: Context, mgr: AppWidgetManager, id: Int, newOptions: Bundle) {
        renderWidget(ctx, mgr, id)
    }

    override fun onDisabled(ctx: Context) {
        cancelBackgroundWork(ctx)
    }

    override fun onReceive(ctx: Context, intent: Intent) {
        super.onReceive(ctx, intent)
        // Загрузку делаем в WorkManager: у broadcast-обработчика короткое время работы
        when (intent.action) {
            ACTION_REFRESH -> {
                val appCtx = ctx.applicationContext
                val startedAt = System.currentTimeMillis()
                val started = synchronized(refreshLock) {
                    if (isWidgetRefreshing(appCtx, startedAt)) {
                        false
                    } else {
                        setWidgetRefreshingUntilMs(appCtx, startedAt + REFRESH_INDICATOR_TIMEOUT_MS)
                        true
                    }
                }
                if (!started) return
                // Сразу рисуем нажатое состояние кнопки обновления на виджете
                updateAll(appCtx)

                // Прямой фоновый поток + goAsync: работает мгновенно без задержек JobScheduler/WorkManager
                val pending = goAsync()
                val finished = AtomicBoolean(false)
                val finishOnce = Runnable {
                    if (finished.compareAndSet(false, true)) {
                        try {
                            pending.finish()
                        } catch (_: Exception) {
                        }
                    }
                }
                forecastHandler.postDelayed(finishOnce, GO_ASYNC_MAX_MS)
                Thread {
                    try {
                        val ok = refreshSchedule(appCtx)
                        if (ok) cancelCatchup(appCtx) else refreshWhenOnline(appCtx)
                        val elapsed = System.currentTimeMillis() - startedAt
                        if (elapsed < MIN_REFRESH_VISUAL_MS) {
                            try {
                                Thread.sleep(MIN_REFRESH_VISUAL_MS - elapsed)
                            } catch (_: InterruptedException) {
                                Thread.currentThread().interrupt()
                            }
                        }
                    } finally {
                        synchronized(refreshLock) {
                            clearWidgetRefreshing(appCtx)
                        }
                        updateAll(appCtx)
                        forecastHandler.removeCallbacks(finishOnce)
                        finishOnce.run()
                    }
                }.start()
            }
            ACTION_TOGGLE_FORECAST -> {
                val now = System.currentTimeMillis()
                val tomorrow = tomorrowDay(loadDays(ctx), now)
                if (tomorrow == null || now < widgetForecastUntilMs(ctx)) {
                    clearWidgetForecast(ctx)
                    updateAll(ctx)
                } else {
                    setWidgetForecastUntilMs(ctx, now + FORECAST_PREVIEW_MS)
                    updateAll(ctx)
                    scheduleForecastRevert(ctx, FORECAST_PREVIEW_MS)
                }
            }
            ACTION_REDRAW,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            Intent.ACTION_DATE_CHANGED -> {
                if (hasWidgets(ctx)) {
                    updateAll(ctx)
                } else {
                    cancelRedraw(ctx)
                }
            }
            Intent.ACTION_MY_PACKAGE_REPLACED -> {
                if (hasWidgets(ctx)) {
                    updateAll(ctx)
                    schedule(ctx)
                } else {
                    cancelBackgroundWork(ctx)
                }
            }
        }
    }
}

fun hasWidgets(ctx: Context): Boolean {
    val mgr = AppWidgetManager.getInstance(ctx)
    return mgr.getAppWidgetIds(ComponentName(ctx, EnergyWidget::class.java)).isNotEmpty()
}

fun cancelBackgroundWork(ctx: Context) {
    val wm = WorkManager.getInstance(ctx)
    wm.cancelUniqueWork(WORK_NAME)
    wm.cancelUniqueWork(MANUAL_WORK)
    wm.cancelUniqueWork(UPDATE_WORK)
    wm.cancelUniqueWork(CATCHUP_WORK)
    clearWidgetForecast(ctx)
    clearWidgetRefreshing(ctx)
    unregisterScreenReceivers(ctx)
    cancelRedraw(ctx)
}

fun updateAll(ctx: Context) {
    val mgr = AppWidgetManager.getInstance(ctx)
    val ids = mgr.getAppWidgetIds(ComponentName(ctx, EnergyWidget::class.java))
    if (ids.isEmpty()) {
        cancelRedraw(ctx)
        return
    }
    ids.forEach { renderWidget(ctx, mgr, it) }
    scheduleNextRedraw(ctx)
}

// Плашка ГАВ — по выбранной очереди дома. СГАВ — если сейчас отключена любая очередь СГАВ.
fun badgesFor(day: Day?, nowMs: Long, p: AddressProfile): List<String> {
    if (day == null) return emptyList()
    val slot = day.slotAt(nowMs)
    return buildList {
        if (p.gavId >= 0 && day.statusAt(p.gavId, slot).isHardOutage()) add("ГАВ")
        if (SGAV_IDS.any { day.statusAt(it, slot).isHardOutage() }) add("СГАВ")
    }
}

// Строки в центре циферблата: название профиля (если их несколько), ГПВ и ГАВ
fun infoLines(ctx: Context, p: AddressProfile = activeProfile(ctx)): List<String> {
    val multi = loadProfiles(ctx).size > 1
    if (p.houseId < 0) {
        return if (multi) listOf(p.displayName(), "Адрес не выбран") else listOf("Адрес", "не выбран")
    }
    val gpv = p.gpvName.ifEmpty { "—" }
    val gav = p.gavName.ifEmpty { "—" }
    return buildList {
        if (multi) add(p.displayName())
        add("ГПВ $gpv")
        add("ГАВ $gav")
    }
}

// Текст предупреждения, если последняя попытка загрузки графика или аварий не удалась
fun warningText(ctx: Context): String? {
    val schedFail = connectionFailed(ctx)
    val emFail = emergencyFailed(ctx) && activeProfile(ctx).houseId >= 0
    if (!schedFail && !emFail) return null
    val at = fetchedAt(ctx)
    return when {
        schedFail && at == 0L -> "Нет связи с сайтом · данных нет"
        schedFail -> "Нет связи · данные на ${kyivTime(at)}, могут быть неактуальны"
        else -> "Нет связи с сайтом аварий · аварии могут быть неактуальны"
    }
}

// Время последней успешной загрузки для верхней строки виджета (по Киеву)
fun updatedText(ctx: Context): String {
    val at = fetchedAt(ctx)
    return if (at == 0L) "--:--" else kyivTime(at)
}

fun renderWidget(ctx: Context, mgr: AppWidgetManager, id: Int) {
    val opts = mgr.getAppWidgetOptions(id)
    val dp = minOf(
        opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH),
        opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)
    ).coerceAtLeast(80)
    val px = (dp * ctx.resources.displayMetrics.density).toInt().coerceIn(240, 1024)

    val now = System.currentTimeMillis()
    val p = activeProfile(ctx)
    val days = loadDays(ctx)
    val today = currentDay(days, now)
    val tomorrow = tomorrowDay(days, now)
    val hasTomorrow = tomorrow != null
    val until = widgetForecastUntilMs(ctx)
    val showingForecast = hasTomorrow && now < until
    if (until > 0L && !showingForecast) {
        clearWidgetForecast(ctx)
    }

    val refreshUntil = widgetRefreshingUntilMs(ctx)
    val refreshing = now < refreshUntil
    if (refreshUntil > 0L && !refreshing) {
        clearWidgetRefreshing(ctx)
    }

    val warn = warningText(ctx)
    val emergencies = activeEmergencies(ctx, now, p.houseId)
    val countdown = if (!showingForecast && isCountdownEnabled(ctx)) {
        computeCountdown(today, p.gpvId, now, activeEmergency(emergencies, now) != null)
    } else {
        null
    }
    val bmp = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888)
    if (showingForecast && tomorrow != null) {
        drawDial(
            Canvas(bmp), px.toFloat(), tomorrow, p.gpvId, now,
            badges = emptyList(),
            warning = null,
            emergencies = emptyList(),
            info = infoLines(ctx, p),
            mode12 = p.mode12,
            dark = isDarkTheme(ctx, p.theme),
            showHand = false,
            banner = forecastBannerText(tomorrow, hasConnectionWarning = warn != null)
        )
    } else {
        drawDial(
            Canvas(bmp), px.toFloat(), today, p.gpvId, now,
            badgesFor(today, now, p),
            warning = warn,
            emergencies = emergencies,
            info = infoLines(ctx, p),
            mode12 = p.mode12,
            dark = isDarkTheme(ctx, p.theme),
            baselineDay = today?.let { loadBaselineDay(ctx, it.date) },
            baselineGpvId = today?.let { loadBaselineGpvId(ctx, it.date, p) } ?: p.gpvId
        )
    }

    val views = RemoteViews(ctx.packageName, R.layout.widget_energy)
    views.setImageViewBitmap(R.id.dial, bmp)
    val shownUpdated = if (refreshing) "Обновляю" else updatedText(ctx)
    views.setTextViewText(R.id.updated, shownUpdated)
    views.setInt(
        R.id.refresh_box,
        "setBackgroundResource",
        if (refreshing) R.drawable.bg_refresh_pressed else android.R.color.transparent
    )
    views.setImageViewResource(
        R.id.refresh,
        if (refreshing) R.drawable.ic_refresh_pressed else R.drawable.ic_refresh_outlined
    )
    views.setViewVisibility(R.id.forecast, if (hasTomorrow) View.VISIBLE else View.GONE)
    views.setInt(
        R.id.forecast,
        "setBackgroundResource",
        if (showingForecast) R.drawable.bg_refresh_pressed else android.R.color.transparent
    )
    val openApp = pendingActivity(ctx, MainActivity::class.java, 10)
    views.setOnClickPendingIntent(R.id.dial, openApp)
    views.setOnClickPendingIntent(R.id.refresh_box, pendingRefresh(ctx))
    views.setOnClickPendingIntent(R.id.forecast, pendingToggleForecast(ctx))
    applyCountdownPill(views, R.id.countdown_left, countdown?.leftPill, openApp)
    applyCountdownPill(views, R.id.countdown_right, countdown?.rightPill, openApp)
    mgr.updateAppWidget(id, views)
}

private fun applyCountdownPill(
    views: RemoteViews,
    viewId: Int,
    pill: CountdownPill?,
    clickIntent: PendingIntent
) {
    if (pill == null) {
        views.setViewVisibility(viewId, View.GONE)
        return
    }
    views.setViewVisibility(viewId, View.VISIBLE)
    views.setTextViewText(viewId, formatCountdownWidget(pill.minutes))
    views.setTextColor(viewId, pill.style.textColor)
    views.setInt(viewId, "setBackgroundResource", pill.style.drawableRes)
    views.setOnClickPendingIntent(viewId, clickIntent)
}

private fun pendingActivity(ctx: Context, cls: Class<*>, req: Int): PendingIntent =
    PendingIntent.getActivity(ctx, req, Intent(ctx, cls), FLAGS)

private fun pendingRefresh(ctx: Context): PendingIntent =
    PendingIntent.getBroadcast(
        ctx, 12,
        Intent(ctx, EnergyWidget::class.java)
            .setAction(ACTION_REFRESH)
            .addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
        FLAGS
    )

private fun pendingRedraw(ctx: Context): PendingIntent =
    PendingIntent.getBroadcast(
        ctx, 13,
        Intent(ctx, EnergyWidget::class.java).setAction(ACTION_REDRAW),
        FLAGS
    )

private fun pendingToggleForecast(ctx: Context): PendingIntent =
    PendingIntent.getBroadcast(
        ctx, 14,
        Intent(ctx, EnergyWidget::class.java)
            .setAction(ACTION_TOGGLE_FORECAST)
            .addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
        FLAGS
    )

// Ближайшее событие, когда нужно локально перерисовать виджет (без сетевых запросов):
// четверть часа (:00/:15/:30/:45), полночь по Киеву, завершение показа прогноза или начало/окончание аварии.
fun nextRedrawAtMs(ctx: Context, nowMs: Long = System.currentTimeMillis()): Long {
    val z = Instant.ofEpochMilli(nowMs).atZone(KYIV)
    val nextQuarterMin = ((z.minute / 15) + 1) * 15
    val nextQuarter = if (nextQuarterMin >= 60) {
        z.truncatedTo(ChronoUnit.HOURS).plusHours(1)
    } else {
        z.truncatedTo(ChronoUnit.HOURS).withMinute(nextQuarterMin)
    }
    val nextQuarterMs = nextQuarter.toInstant().toEpochMilli() + 1_000L
    val nextMidnightMs = z.toLocalDate().plusDays(1).atStartOfDay(KYIV).toInstant().toEpochMilli() + 1_000L
    var target = minOf(nextQuarterMs, nextMidnightMs)
    val emBoundary = nextEmergencyBoundaryMs(ctx, nowMs, activeProfile(ctx).houseId)
    if (emBoundary != null) {
        target = minOf(target, emBoundary + 1_000L)
    }
    val forecastUntil = widgetForecastUntilMs(ctx)
    val refreshUntil = widgetRefreshingUntilMs(ctx)
    var hasShortTimer = false
    if (forecastUntil > nowMs) {
        target = minOf(target, forecastUntil + 200L)
        hasShortTimer = true
    }
    if (refreshUntil > nowMs) {
        target = minOf(target, refreshUntil + 200L)
        hasShortTimer = true
    }
    if (hasShortTimer) {
        return target.coerceAtLeast(nowMs + 1_000L)
    }
    return target.coerceAtLeast(nowMs + 5_000L)
}

fun scheduleNextRedraw(ctx: Context) {
    if (!hasWidgets(ctx)) {
        cancelRedraw(ctx)
        return
    }
    registerScreenReceivers(ctx)
    val am = ctx.getSystemService(AlarmManager::class.java) ?: return
    am.setAndAllowWhileIdle(AlarmManager.RTC, nextRedrawAtMs(ctx), pendingRedraw(ctx))
}

fun cancelRedraw(ctx: Context) {
    val am = ctx.getSystemService(AlarmManager::class.java) ?: return
    am.cancel(pendingRedraw(ctx))
}

// Фоновый опрос и локальная перерисовка работают только пока на экране установлен виджет
fun schedule(ctx: Context) {
    if (!hasWidgets(ctx)) {
        cancelBackgroundWork(ctx)
        return
    }
    val minutes = activeProfile(ctx).intervalMin.toLong().coerceAtLeast(15)
    val req = PeriodicWorkRequestBuilder<RefreshWorker>(minutes, TimeUnit.MINUTES).build()
    WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(
        WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, req
    )
    scheduleUpdateCheck(ctx)
    scheduleNextRedraw(ctx)
}

class RefreshWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        val isCatchup = inputData.getBoolean(KEY_WORK_CATCHUP, false)
        val isManual = inputData.getBoolean(KEY_WORK_MANUAL, false)
        if (!isManual && !hasWidgets(applicationContext)) {
            cancelBackgroundWork(applicationContext)
            return Result.success()
        }

        val ok = refreshSchedule(applicationContext, shouldStop = { isStopped })
        if (isStopped) return Result.success()

        updateAll(applicationContext)
        if (ok) {
            if (!isCatchup) cancelCatchup(applicationContext)
            return Result.success()
        }
        if (isCatchup) {
            return if (runAttemptCount < MAX_CATCHUP_ATTEMPTS) Result.retry() else Result.failure()
        }
        refreshWhenOnline(applicationContext)
        return Result.success()
    }
}
