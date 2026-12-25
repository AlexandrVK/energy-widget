package com.example.energy

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.Worker
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException

private const val RELEASE_API = "https://api.github.com/repos/AlexandrVK/energy-widget/releases/latest"
private const val RELEASE_PAGE = "https://github.com/AlexandrVK/energy-widget/releases/tag/latest"
private const val LATEST_APK_URL = "https://github.com/AlexandrVK/energy-widget/releases/download/latest/energy-widget.apk"
const val UPDATE_WORK = "energy_update"

class ReleaseInfo(val build: Int, val apkUrl: String)

class UpdateCheckResult(val info: ReleaseInfo?, val error: String? = null)

private class HttpStatusException(val code: Int) : IOException("HTTP $code")

fun installedBuild(ctx: Context): Int =
    ctx.packageManager.getPackageInfo(ctx.packageName, 0).longVersionCode.toInt()

fun installedVersionName(ctx: Context): String =
    ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: "?"

fun describeUpdateError(e: Exception): String = when (e) {
    is HttpStatusException -> "HTTP ${e.code}"
    is UnknownHostException -> "нет сети или DNS"
    is SocketTimeoutException -> "таймаут"
    is SSLException -> "ошибка TLS"
    is IOException -> "ошибка сети"
    else -> e.message?.take(48) ?: e.javaClass.simpleName
}

private fun parseBuildNumber(name: String): Int? =
    (Regex("(?i)build\\s*(\\d+)").find(name)?.groupValues?.get(1)
        ?: Regex("\\d+").findAll(name).lastOrNull()?.value)?.toIntOrNull()

private fun parseBuildFromHtml(html: String): Int? {
    val title = Regex("(?is)<title>(.*?)</title>").find(html)?.groupValues?.get(1)
    if (title != null) {
        Regex("(?i)build\\s*(\\d+)").find(title)?.groupValues?.get(1)?.toIntOrNull()?.let { return it }
    }
    val ogTitle = Regex("(?is)property=[\"']og:title[\"'][^>]*content=[\"']([^\"']+)[\"']")
        .find(html)?.groupValues?.get(1)
    if (ogTitle != null) {
        Regex("(?i)build\\s*(\\d+)").find(ogTitle)?.groupValues?.get(1)?.toIntOrNull()?.let { return it }
    }
    return Regex("(?is)<h1[^>]*>\\s*build\\s*(\\d+)\\s*</h1>")
        .find(html)?.groupValues?.get(1)?.toIntOrNull()
}

// Основной способ: GitHub REST API (отдаёт точный URL APK-ассета).
private fun fetchReleaseFromApi(): ReleaseInfo {
    val c = URL(RELEASE_API).openConnection() as HttpURLConnection
    c.setRequestProperty("User-Agent", "energy-widget")
    c.setRequestProperty("Accept", "application/vnd.github+json")
    c.connectTimeout = 10_000
    c.readTimeout = 10_000
    try {
        val code = c.responseCode
        if (code !in 200..299) throw HttpStatusException(code)
        val json = JSONObject(c.inputStream.bufferedReader().use { it.readText() })
        val build = parseBuildNumber(json.getString("name"))
            ?: throw IllegalStateException("номер сборки не найден")
        val assets = json.getJSONArray("assets")
        for (i in 0 until assets.length()) {
            val a = assets.getJSONObject(i)
            if (a.getString("name").endsWith(".apk")) {
                return ReleaseInfo(build, a.getString("browser_download_url"))
            }
        }
        throw IllegalStateException("APK не найден в релизе")
    } finally {
        c.disconnect()
    }
}

// Резервный способ: обычная веб-страница релиза (без лимита 60 req/час api.github.com).
private fun fetchReleaseFromPage(): ReleaseInfo {
    val c = URL(RELEASE_PAGE).openConnection() as HttpURLConnection
    c.setRequestProperty("User-Agent", "energy-widget")
    c.setRequestProperty("Accept", "text/html")
    c.instanceFollowRedirects = true
    c.connectTimeout = 10_000
    c.readTimeout = 10_000
    try {
        val code = c.responseCode
        if (code !in 200..299) throw HttpStatusException(code)
        val html = c.inputStream.bufferedReader().use { it.readText() }
        val build = parseBuildFromHtml(html)
            ?: throw IllegalStateException("номер сборки не найден")
        return ReleaseInfo(build, LATEST_APK_URL)
    } finally {
        c.disconnect()
    }
}

// Последний релиз с GitHub: сначала API, при ошибке (напр. HTTP 403 rate limit) — веб-страница релиза.
fun fetchLatestRelease(): ReleaseInfo? = checkReleaseWithReason().info

private fun checkReleaseWithReason(): UpdateCheckResult {
    val apiError = try {
        return UpdateCheckResult(fetchReleaseFromApi())
    } catch (e: Exception) {
        describeUpdateError(e)
    }
    return try {
        UpdateCheckResult(fetchReleaseFromPage())
    } catch (e: Exception) {
        val pageError = describeUpdateError(e)
        val combined = if (apiError == pageError) apiError else "$apiError / $pageError"
        UpdateCheckResult(null, combined)
    }
}

// Проверяет релиз, сохраняет результат и возвращает детальную причину при ошибке.
fun checkForUpdateDetailed(ctx: Context): UpdateCheckResult {
    val res = checkReleaseWithReason()
    val info = res.info
    if (info != null) {
        prefs(ctx).edit()
            .putInt("remote_build", info.build)
            .putString("remote_url", info.apkUrl)
            .putLong("update_checked_at", System.currentTimeMillis())
            .apply()
    }
    return res
}

// Проверяет релиз и сохраняет результат. null — GitHub не ответил или APK не найден.
fun checkForUpdate(ctx: Context): ReleaseInfo? = checkForUpdateDetailed(ctx).info

// Скачивает APK в кэш приложения и возвращает адрес для установщика
fun downloadApk(ctx: Context, url: String): Uri {
    val file = File(ctx.cacheDir, "update.apk")
    val c = URL(url).openConnection() as HttpURLConnection
    c.setRequestProperty("User-Agent", "energy-widget")
    c.instanceFollowRedirects = true
    c.connectTimeout = 10_000
    c.readTimeout = 30_000
    try {
        val code = c.responseCode
        if (code !in 200..299) throw HttpStatusException(code)
        c.inputStream.use { input -> file.outputStream().use { input.copyTo(it) } }
    } finally {
        c.disconnect()
    }
    return FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", file)
}

fun installIntent(uri: Uri): Intent =
    Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, "application/vnd.android.package-archive")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)

class UpdateCheckWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        checkForUpdate(applicationContext)
        return Result.success()
    }
}

// Проверка раз в сутки в фоне
fun scheduleUpdateCheck(ctx: Context) {
    val req = PeriodicWorkRequestBuilder<UpdateCheckWorker>(24, TimeUnit.HOURS)
        .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
        .build()
    WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(
        UPDATE_WORK, ExistingPeriodicWorkPolicy.KEEP, req
    )
}
