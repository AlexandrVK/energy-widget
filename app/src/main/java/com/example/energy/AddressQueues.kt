package com.example.energy

import android.content.Context
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL

// Очереди дома с сайта off.energy.mk.ua. ID совпадают со справочниками очередей.
class AddressQueues(
    val gpvQueues: List<Named>,
    val gavQueues: List<Named>
) {
    val gpvId: Int? get() = gpvQueues.firstOrNull()?.id
    val gpvName: String? get() = gpvQueues.firstOrNull()?.name
    val gavId: Int? get() = gavQueues.firstOrNull()?.id
    val gavName: String? get() = gavQueues.firstOrNull()?.name
}

// СГАВ открывается для всех сразу, поэтому не выбирается. ID трёх очередей СГАВ.
val SGAV_IDS = listOf(11, 12, 13)

private fun getText(url: String): String {
    val c = URL(url).openConnection() as HttpURLConnection
    c.setRequestProperty("Accept", "application/json")
    c.setRequestProperty("User-Agent", "energy-widget")
    c.connectTimeout = 5_000
    c.readTimeout = 10_000
    try {
        return c.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
    } finally {
        c.disconnect()
    }
}

// Ответ: [{"outage":{"id":21,"name":"4.1","type_id":3,...},"outageType":{...}}, ...]
// type_id 3 — ГПВ, type_id 1 — ГАВ. У одного дома может быть несколько очередей одного типа.
fun fetchAddressQueues(houseId: Int): AddressQueues {
    val arr = JSONArray(getText("https://off.energy.mk.ua/api/addr/dom/$houseId/outage-queue"))
    val gpv = ArrayList<Named>()
    val gav = ArrayList<Named>()
    val seenGpv = HashSet<Int>()
    val seenGav = HashSet<Int>()
    for (i in 0 until arr.length()) {
        val o = arr.getJSONObject(i).getJSONObject("outage")
        val id = o.getInt("id")
        val name = o.getString("name")
        when (o.getInt("type_id")) {
            TYPE_GPV -> if (seenGpv.add(id)) gpv.add(Named(id, name))
            TYPE_GAV -> if (seenGav.add(id)) gav.add(Named(id, name))
        }
    }
    return AddressQueues(gpv, gav)
}

// Выбор активной группы ГПВ для дома:
// 1) если задана предпочтительная группа и она присутствует в списке дома — выбираем её;
// 2) иначе, если текущая группа всё ещё в списке дома — сохраняем её как исходную;
// 3) иначе — берём первую актуальную группу дома (дом перебросили).
fun resolveGpvQueue(
    available: List<Named>,
    currentGpvId: Int,
    preferredGpvId: Int
): Named? {
    if (available.isEmpty()) return null
    if (preferredGpvId >= 0) {
        available.firstOrNull { it.id == preferredGpvId }?.let { return it }
    }
    if (currentGpvId >= 0) {
        available.firstOrNull { it.id == currentGpvId }?.let { return it }
    }
    return available.first()
}

// Выбор активной группы ГАВ для дома: сохраняем текущую, если она ещё в списке, иначе первую актуальную.
fun resolveGavQueue(
    available: List<Named>,
    currentGavId: Int
): Named? {
    if (available.isEmpty()) return null
    if (currentGavId >= 0) {
        available.firstOrNull { it.id == currentGavId }?.let { return it }
    }
    return available.first()
}

// Применяет свежие очереди дома к профилю, не затирая предпочтительную группу (даже если её временно убрали).
fun applyAddressQueues(profile: AddressProfile, queues: AddressQueues): AddressProfile {
    val chosenGpv = resolveGpvQueue(queues.gpvQueues, profile.gpvId, profile.preferredGpvId)
    val chosenGav = resolveGavQueue(queues.gavQueues, profile.gavId)
    val updatedPreferredName = if (profile.preferredGpvId >= 0) {
        queues.gpvQueues.firstOrNull { it.id == profile.preferredGpvId }?.name ?: profile.preferredGpvName
    } else {
        ""
    }
    return profile.copy(
        gpvId = chosenGpv?.id ?: -1,
        gpvName = chosenGpv?.name ?: "",
        gavId = chosenGav?.id ?: -1,
        gavName = chosenGav?.name ?: "",
        preferredGpvName = updatedPreferredName
    )
}

// Проверяет актуальную привязку дома к группам ГПВ/ГАВ и обновляет профиль при переброске.
// При сетевой ошибке прежняя привязка профиля сохраняется.
fun refreshProfileQueues(
    ctx: Context,
    profileId: String = activeProfile(ctx).id,
    attempts: Int = 2,
    shouldStop: () -> Boolean = { false }
): Boolean {
    val initial = loadProfiles(ctx).firstOrNull { it.id == profileId } ?: return true
    val houseId = initial.houseId
    if (houseId < 0) return true

    for (attempt in 0 until attempts) {
        if (shouldStop()) return false
        try {
            val queues = fetchAddressQueues(houseId)
            updateProfileIfHouseMatches(ctx, profileId, houseId) { current ->
                applyAddressQueues(current, queues)
            }
            return true
        } catch (_: Exception) {
            if (attempt < attempts - 1 && !shouldStop()) {
                try {
                    Thread.sleep(700L * (attempt + 1))
                } catch (_: InterruptedException) {
                    Thread.currentThread().interrupt()
                    return false
                }
            }
        }
    }
    return false
}
