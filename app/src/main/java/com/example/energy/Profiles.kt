package com.example.energy

import android.app.Activity
import android.content.Context
import android.content.res.Configuration
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

enum class ThemeMode(val key: String, val label: String) {
    SYSTEM("system", "Системная"),
    LIGHT("light", "Светлая"),
    DARK("dark", "Тёмная");

    companion object {
        fun fromKey(key: String?): ThemeMode =
            values().firstOrNull { it.key == key } ?: SYSTEM
    }
}

data class AddressProfile(
    val id: String,
    val name: String,
    val cityId: Int = -1,
    val streetId: Int = -1,
    val houseId: Int = -1,
    val houseLabel: String = "",
    val gpvId: Int = -1,
    val gpvName: String = "",
    val preferredGpvId: Int = -1,
    val preferredGpvName: String = "",
    val gavId: Int = -1,
    val gavName: String = "",
    val intervalMin: Int = 15,
    val mode12: Boolean = false,
    val theme: ThemeMode = ThemeMode.SYSTEM
) {
    fun displayName(): String = name.trim().ifEmpty {
        houseLabel.trim().ifEmpty { "Без названия" }
    }
}

private const val KEY_PROFILES = "profiles_json"
private const val KEY_ACTIVE_PROFILE = "active_profile_id"
private val profileLock = Any()

private fun AddressProfile.toJson(): JSONObject = JSONObject().apply {
    put("id", id)
    put("name", name)
    put("city_id", cityId)
    put("street_id", streetId)
    put("house_id", houseId)
    put("house_label", houseLabel)
    put("gpv_id", gpvId)
    put("gpv_name", gpvName)
    put("preferred_gpv_id", preferredGpvId)
    put("preferred_gpv_name", preferredGpvName)
    put("gav_id", gavId)
    put("gav_name", gavName)
    put("interval", intervalMin.coerceAtLeast(15))
    put("mode12", mode12)
    put("theme", theme.key)
}

private fun parseProfile(o: JSONObject): AddressProfile = AddressProfile(
    id = o.optString("id", "").ifEmpty { UUID.randomUUID().toString() },
    name = o.optString("name", ""),
    cityId = o.optInt("city_id", -1),
    streetId = o.optInt("street_id", -1),
    houseId = o.optInt("house_id", -1),
    houseLabel = o.optString("house_label", ""),
    gpvId = o.optInt("gpv_id", -1),
    gpvName = o.optString("gpv_name", ""),
    preferredGpvId = o.optInt("preferred_gpv_id", -1),
    preferredGpvName = o.optString("preferred_gpv_name", ""),
    gavId = o.optInt("gav_id", -1),
    gavName = o.optString("gav_name", ""),
    intervalMin = o.optInt("interval", 15).coerceAtLeast(15),
    mode12 = o.optBoolean("mode12", false),
    theme = ThemeMode.fromKey(o.optString("theme", ThemeMode.SYSTEM.key))
)

fun newEmptyProfile(template: AddressProfile? = null): AddressProfile = AddressProfile(
    id = UUID.randomUUID().toString(),
    name = "",
    intervalMin = template?.intervalMin?.coerceAtLeast(15) ?: 15,
    mode12 = template?.mode12 ?: false,
    theme = template?.theme ?: ThemeMode.SYSTEM
)

private fun migrateLegacyProfile(ctx: Context): AddressProfile {
    val p = prefs(ctx)
    val houseId = p.getInt("house_id", -1)
    return AddressProfile(
        id = UUID.randomUUID().toString(),
        name = if (houseId >= 0) "Основной" else "Дом",
        cityId = p.getInt("city_id", -1),
        streetId = p.getInt("street_id", -1),
        houseId = houseId,
        houseLabel = p.getString("house_label", "") ?: "",
        gpvId = p.getInt("gpv", -1),
        gpvName = p.getString("gpv_name", "") ?: "",
        gavId = p.getInt("gav", -1),
        gavName = p.getString("gav_name", "") ?: "",
        intervalMin = p.getInt("interval", 15).coerceAtLeast(15),
        mode12 = p.getBoolean("mode12", false),
        theme = ThemeMode.SYSTEM
    )
}

fun loadProfiles(ctx: Context): List<AddressProfile> = synchronized(profileLock) {
    val p = prefs(ctx)
    val raw = p.getString(KEY_PROFILES, null)
    if (raw != null) {
        try {
            val arr = JSONArray(raw)
            val list = (0 until arr.length()).map { parseProfile(arr.getJSONObject(it)) }
            if (list.isNotEmpty()) return list
        } catch (_: Exception) {
            // Повреждённый JSON — восстанавливаем из старых ключей или дефолта
        }
    }
    val initial = migrateLegacyProfile(ctx)
    saveProfilesLocked(ctx, listOf(initial), initial.id)
    listOf(initial)
}

private fun saveProfilesLocked(ctx: Context, list: List<AddressProfile>, activeId: String) {
    val arr = JSONArray()
    list.forEach { arr.put(it.toJson()) }
    val validActive = if (list.any { it.id == activeId }) activeId else list.first().id
    prefs(ctx).edit()
        .putString(KEY_PROFILES, arr.toString())
        .putString(KEY_ACTIVE_PROFILE, validActive)
        .apply()
}

fun activeProfile(ctx: Context): AddressProfile = synchronized(profileLock) {
    val list = loadProfiles(ctx)
    val activeId = prefs(ctx).getString(KEY_ACTIVE_PROFILE, null)
    list.firstOrNull { it.id == activeId } ?: list.first()
}

fun setActiveProfile(ctx: Context, profileId: String): AddressProfile = synchronized(profileLock) {
    val list = loadProfiles(ctx)
    val chosen = list.firstOrNull { it.id == profileId } ?: list.first()
    prefs(ctx).edit().putString(KEY_ACTIVE_PROFILE, chosen.id).apply()
    chosen
}

fun upsertProfile(ctx: Context, profile: AddressProfile, makeActive: Boolean = true): AddressProfile =
    synchronized(profileLock) {
        val current = loadProfiles(ctx).toMutableList()
        val idx = current.indexOfFirst { it.id == profile.id }
        if (idx >= 0) current[idx] = profile else current.add(profile)
        val activeId = if (makeActive) profile.id else activeProfile(ctx).id
        saveProfilesLocked(ctx, current, activeId)
        profile
    }

// Атомарно обновляет профиль по id, только если его houseId не изменился (защита от гонки с экраном настроек)
fun updateProfileIfHouseMatches(
    ctx: Context,
    profileId: String,
    expectedHouseId: Int,
    transform: (AddressProfile) -> AddressProfile
): AddressProfile? = synchronized(profileLock) {
    val current = loadProfiles(ctx).toMutableList()
    val idx = current.indexOfFirst { it.id == profileId }
    if (idx < 0) return null
    val existing = current[idx]
    if (existing.houseId != expectedHouseId) return null
    val updated = transform(existing)
    if (updated != existing) {
        current[idx] = updated
        val activeId = prefs(ctx).getString(KEY_ACTIVE_PROFILE, null) ?: current.first().id
        saveProfilesLocked(ctx, current, activeId)
    }
    updated
}

fun deleteProfile(ctx: Context, profileId: String): AddressProfile = synchronized(profileLock) {
    val current = loadProfiles(ctx).filterNot { it.id == profileId }.toMutableList()
    if (current.isEmpty()) {
        current.add(newEmptyProfile().copy(name = "Дом"))
    }
    val prevActive = prefs(ctx).getString(KEY_ACTIVE_PROFILE, null)
    val nextActive = current.firstOrNull { it.id == prevActive } ?: current.first()
    saveProfilesLocked(ctx, current, nextActive.id)
    nextActive
}

fun isDarkTheme(ctx: Context, mode: ThemeMode = activeProfile(ctx).theme): Boolean = when (mode) {
    ThemeMode.LIGHT -> false
    ThemeMode.DARK -> true
    ThemeMode.SYSTEM ->
        (ctx.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
}

fun applyAppTheme(activity: Activity): Boolean {
    val dark = isDarkTheme(activity)
    activity.setTheme(
        if (dark) android.R.style.Theme_Material else android.R.style.Theme_Material_Light
    )
    return dark
}
