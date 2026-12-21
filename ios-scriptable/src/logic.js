'use strict';

const {
  SLOTS,
  TYPE_GPV,
  TYPE_GAV,
  SGAV_IDS,
  PowerStatus,
  ThemeMode,
  THEME_OPTIONS,
  SOUND_OPTIONS,
} = require('./constants');

// Определяем поддерживаемое имя таймзоны Киева (iOS 15 и старше использовали Europe/Kiev)
const KYIV_TZ = (() => {
  for (const tz of ['Europe/Kyiv', 'Europe/Kiev']) {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: tz }).format(new Date(0));
      return tz;
    } catch (_) {
      // пробуем следующий вариант
    }
  }
  return 'UTC';
})();

const kyivFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: KYIV_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function pad2(n) {
  return String(Math.floor(n)).padStart(2, '0');
}

function kyivParts(ms) {
  const parts = kyivFormatter.formatToParts(new Date(ms));
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = parseInt(p.value, 10);
  }
  // В некоторых старых версиях ICU полночь может приходить как 24
  const hour = map.hour === 24 ? 0 : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second,
  };
}

function kyivTime(ms) {
  const p = kyivParts(ms);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

function kyivDateKey(ms) {
  const p = kyivParts(ms);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

// Переводит локальную дату/время Киева в epoch ms (устойчиво к переходу на летнее/зимнее время)
function kyivWallToEpochMs(year, month, day, hour, minute, second) {
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  let guess = targetUtc - 2 * 3600 * 1000; // базовое приближение UTC+2
  for (let i = 0; i < 3; i++) {
    const p = kyivParts(guess);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = targetUtc - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

// Сутки по Киеву: вчера 00:00 — сегодня 23:59:59 (в секундах epoch)
function kyivRangeSeconds(nowMs) {
  const p = kyivParts(nowMs);
  const todayUtc = new Date(Date.UTC(p.year, p.month - 1, p.day));
  const yesterdayUtc = new Date(todayUtc.getTime() - 24 * 3600 * 1000);
  const tomorrowUtc = new Date(todayUtc.getTime() + 24 * 3600 * 1000);

  const fromMs = kyivWallToEpochMs(
    yesterdayUtc.getUTCFullYear(),
    yesterdayUtc.getUTCMonth() + 1,
    yesterdayUtc.getUTCDate(),
    0,
    0,
    0
  );
  const toNextMs = kyivWallToEpochMs(
    tomorrowUtc.getUTCFullYear(),
    tomorrowUtc.getUTCMonth() + 1,
    tomorrowUtc.getUTCDate(),
    0,
    0,
    0
  );
  return {
    from: Math.floor(fromMs / 1000),
    to: Math.floor(toNextMs / 1000) - 1,
  };
}

function slotAt(nowMs) {
  const p = kyivParts(nowMs);
  const slot = p.hour * 2 + Math.floor(p.minute / 30);
  return Math.max(0, Math.min(SLOTS - 1, slot));
}

function slotTime(slot) {
  if (slot >= SLOTS) return '24:00';
  const h = Math.floor(slot / 2) % 24;
  const m = (slot % 2) * 30;
  return `${pad2(h)}:${pad2(m)}`;
}

function isLightSide(status) {
  return status === PowerStatus.POWER_ON || status === PowerStatus.POSSIBLE_ON;
}

function isHardOutage(status) {
  return status === PowerStatus.OUTAGE || status === PowerStatus.EXTRA_OUTAGE;
}

function isOutageSide(status) {
  return (
    status === PowerStatus.POSSIBLE ||
    status === PowerStatus.OUTAGE ||
    status === PowerStatus.EXTRA_OUTAGE
  );
}

// Серая зона считается подвидом зелёной, поэтому «зелёный ↔ серый» не вызывает уведомление
function alertStatus(status) {
  return status === PowerStatus.POSSIBLE_ON ? PowerStatus.POWER_ON : status;
}

// Разбор ответа /api/v2/schedule/active
function parseDays(jsonOrArr) {
  const days = typeof jsonOrArr === 'string' ? JSON.parse(jsonOrArr) : jsonOrArr;
  if (!Array.isArray(days)) return [];
  return days.map((d) => {
    const byQueue = {};
    const series = Array.isArray(d.series) ? d.series : [];
    for (const s of series) {
      let st;
      if (s.type === 'SURE_OFF') {
        st = PowerStatus.EXTRA_OUTAGE;
      } else if (s.type === 'OFF') {
        st = PowerStatus.OUTAGE;
      } else if (s.type === 'PROBABLY_OFF') {
        st = PowerStatus.POSSIBLE;
      } else if (s.type === 'POSSIBLE_OUTAGE') {
        st = PowerStatus.POSSIBLE_ON;
      } else {
        continue;
      }
      const slot = Number(s.time_series_id) - 1;
      if (!Number.isInteger(slot) || slot < 0 || slot >= SLOTS) continue;
      const qId = String(Number(s.outage_queue_id));
      if (!byQueue[qId]) {
        byQueue[qId] = new Array(SLOTS).fill(PowerStatus.POWER_ON);
      }
      if (st > byQueue[qId][slot]) {
        byQueue[qId][slot] = st;
      }
    }
    return {
      fromMs: Date.parse(d.from),
      toMs: Date.parse(d.to),
      byQueue,
    };
  });
}

function statusAt(day, queueId, slot) {
  if (!day || queueId < 0 || slot < 0 || slot >= SLOTS) return PowerStatus.POWER_ON;
  const arr = day.byQueue[String(queueId)];
  if (!arr) return PowerStatus.POWER_ON;
  return arr[slot] !== undefined ? arr[slot] : PowerStatus.POWER_ON;
}

function currentDay(days, nowMs) {
  if (!Array.isArray(days)) return null;
  return days.find((d) => nowMs >= d.fromMs && nowMs < d.toMs) || null;
}

// Разбор справочника городов / улиц / домов (массив или объект с числовыми ключами)
function parseNamed(textOrObj) {
  const parsed = typeof textOrObj === 'string' ? JSON.parse(textOrObj.trim()) : textOrObj;
  const out = [];
  if (Array.isArray(parsed)) {
    for (const o of parsed) {
      if (o && o.id !== undefined && o.name !== undefined) {
        out.push({ id: Number(o.id), name: String(o.name) });
      }
    }
  } else if (parsed && typeof parsed === 'object') {
    for (const k of Object.keys(parsed)) {
      const o = parsed[k];
      if (o && o.id !== undefined && o.name !== undefined) {
        out.push({ id: Number(o.id), name: String(o.name) });
      }
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'uk'));
  return out;
}

// Разбор ответа /api/addr/dom/{houseId}/outage-queue
function parseAddressQueues(textOrArr) {
  const arr = typeof textOrArr === 'string' ? JSON.parse(textOrArr) : textOrArr;
  let gpvId = -1;
  let gpvName = '';
  let gavId = -1;
  let gavName = '';
  if (Array.isArray(arr)) {
    for (const item of arr) {
      const o = item && item.outage;
      if (!o) continue;
      const typeId = Number(o.type_id);
      if (typeId === TYPE_GPV) {
        gpvId = Number(o.id);
        gpvName = String(o.name || '');
      } else if (typeId === TYPE_GAV) {
        gavId = Number(o.id);
        gavName = String(o.name || '');
      }
    }
  }
  return { gpvId, gpvName, gavId, gavName };
}

function parseEmergencyItems(items) {
  const result = [];
  if (!Array.isArray(items)) return result;
  for (const o of items) {
    if (!o) continue;
    const reason = String(o.reason || '').trim();
    const startMs = Date.parse(o.start_at);
    const finishMs = Date.parse(o.finish_at);
    if (!Number.isFinite(startMs) || !Number.isFinite(finishMs) || finishMs <= startMs) continue;
    if (!reason || reason.startsWith('Відновлення')) continue;
    result.push({ startMs, finishMs, reason });
  }
  return result;
}

function activeEmergency(list, nowMs) {
  if (!Array.isArray(list)) return null;
  let best = null;
  for (const e of list) {
    if (nowMs >= e.startMs && nowMs < e.finishMs) {
      if (!best || e.finishMs > best.finishMs) {
        best = e;
      }
    }
  }
  return best;
}

function profileDisplayName(p) {
  const n = String((p && p.name) || '').trim();
  if (n) return n;
  const h = String((p && p.houseLabel) || '').trim();
  if (h) return h;
  return 'Без названия';
}

function themeLabel(key) {
  const found = THEME_OPTIONS.find((t) => t.key === key);
  return found ? found.label : 'Системная';
}

function soundLabel(key) {
  const found = SOUND_OPTIONS.find((s) => s.key === key);
  return found ? found.label : 'По умолчанию';
}

function normalizeTheme(key) {
  return THEME_OPTIONS.some((t) => t.key === key) ? key : ThemeMode.SYSTEM;
}

function badgesFor(day, nowMs, profile) {
  if (!day || !profile) return [];
  const slot = slotAt(nowMs);
  const out = [];
  if (profile.gavId >= 0 && isHardOutage(statusAt(day, profile.gavId, slot))) {
    out.push('ГАВ');
  }
  if (SGAV_IDS.some((id) => isHardOutage(statusAt(day, id, slot)))) {
    out.push('СГАВ');
  }
  return out;
}

function infoLines(profiles, profile, forceShowName) {
  const multi = Boolean(forceShowName) || (Array.isArray(profiles) && profiles.length > 1);
  if (!profile || profile.houseId < 0) {
    return multi ? [profileDisplayName(profile), 'Адрес не выбран'] : ['Адрес', 'не выбран'];
  }
  const gpv = profile.gpvName || '—';
  const gav = profile.gavName || '—';
  const lines = [];
  if (multi) lines.push(profileDisplayName(profile));
  lines.push(`ГПВ ${gpv}`);
  lines.push(`ГАВ ${gav}`);
  return lines;
}

function warningText(failed, fetchedAtMs, emergencyFailed, hasHouse) {
  const emFail = Boolean(emergencyFailed) && (hasHouse === undefined ? true : Boolean(hasHouse));
  if (!failed && !emFail) return null;
  if (failed) {
    if (!fetchedAtMs || fetchedAtMs <= 0) {
      return 'Нет связи с сайтом · данных нет';
    }
    return `Нет связи · данные на ${kyivTime(fetchedAtMs)}, могут быть неактуальны`;
  }
  return 'Нет связи с сайтом аварий · аварии могут быть неактуальны';
}

// Ближайшая граница, когда виджет стоит обновить: интервал профиля, граница слота (:00/:30, включая полночь)
// или начало/окончание аварии активного дома.
function nextWidgetRefreshMs(nowMs, intervalMin, nextEmergencyBoundaryMs) {
  const byInterval = nowMs + Math.max(15, Number(intervalMin) || 15) * 60 * 1000;
  const p = kyivParts(nowMs);
  let nextSlotMs;
  if (p.minute < 30) {
    nextSlotMs = kyivWallToEpochMs(p.year, p.month, p.day, p.hour, 30, 0) + 1000;
  } else if (p.hour < 23) {
    nextSlotMs = kyivWallToEpochMs(p.year, p.month, p.day, p.hour + 1, 0, 0) + 1000;
  } else {
    const tomorrowUtc = new Date(Date.UTC(p.year, p.month - 1, p.day) + 24 * 3600 * 1000);
    nextSlotMs =
      kyivWallToEpochMs(
        tomorrowUtc.getUTCFullYear(),
        tomorrowUtc.getUTCMonth() + 1,
        tomorrowUtc.getUTCDate(),
        0,
        0,
        0
      ) + 1000;
  }
  let target = Math.min(byInterval, nextSlotMs);
  if (Number.isFinite(nextEmergencyBoundaryMs) && nextEmergencyBoundaryMs > nowMs) {
    target = Math.min(target, nextEmergencyBoundaryMs + 1000);
  }
  return Math.max(target, nowMs + 60 * 1000);
}

function needsScheduleRefresh(state, days, nowMs, profile) {
  if (!state || !state.fetchedAt || state.fetchedAt <= 0) return true;
  if (state.failed) return true;
  if (state.emergencyFailed && profile && profile.houseId >= 0) return true;
  return !currentDay(days, nowMs);
}

function updatedText(fetchedAtMs) {
  if (!fetchedAtMs || fetchedAtMs <= 0) return '--:--';
  return kyivTime(fetchedAtMs);
}

// Проверяет, изменился ли график отключений на текущие сутки для активного профиля.
// Не срабатывает при первой загрузке, при смене суток и при невыбранном адресе.
function hasScheduleChanged(oldDays, newDays, prevFetchedAtMs, nowMs, profile) {
  if (!prevFetchedAtMs || prevFetchedAtMs <= 0 || !profile) return false;
  const queues = [];
  if (profile.gpvId >= 0) queues.push(profile.gpvId);
  if (profile.gavId >= 0) queues.push(profile.gavId);
  if (queues.length === 0) return false;

  if (kyivDateKey(prevFetchedAtMs) !== kyivDateKey(nowMs)) return false;

  const oldToday = currentDay(oldDays, nowMs);
  const newToday = currentDay(newDays, nowMs);
  if (!oldToday || !newToday) return false;

  for (const q of queues) {
    for (let slot = 0; slot < SLOTS; slot++) {
      if (alertStatus(statusAt(oldToday, q, slot)) !== alertStatus(statusAt(newToday, q, slot))) {
        return true;
      }
    }
  }
  return false;
}

function statusNameRu(status) {
  if (status === PowerStatus.EXTRA_OUTAGE) return 'дополнительное отключение';
  if (status === PowerStatus.OUTAGE) return 'прогнозируемое отключение';
  if (status === PowerStatus.POSSIBLE) return 'возможно без света';
  if (status === PowerStatus.POSSIBLE_ON) return 'возможно со светом';
  return 'свет есть';
}

function statusTitleRu(status) {
  if (status === PowerStatus.EXTRA_OUTAGE) return 'Доп. отключение';
  if (status === PowerStatus.OUTAGE) return 'Прогн. отключение';
  if (status === PowerStatus.POSSIBLE) return 'Возможно отключение';
  if (status === PowerStatus.POSSIBLE_ON) return 'Возможно со светом';
  return 'Свет есть';
}

// Непрерывный отрезок одного статуса, в который попадает слот
function slotSegment(day, gpvId, slot) {
  if (!day || gpvId < 0 || slot < 0 || slot >= SLOTS) return null;
  const status = statusAt(day, gpvId, slot);
  let first = slot;
  while (first > 0 && statusAt(day, gpvId, first - 1) === status) first--;
  let last = slot;
  while (last < SLOTS - 1 && statusAt(day, gpvId, last + 1) === status) last++;
  return {
    first,
    last,
    startText: slotTime(first),
    endText: slotTime(last + 1),
    status,
    statusText: statusNameRu(status),
  };
}

// Все непрерывные интервалы суток для очереди
function daySegments(day, gpvId) {
  if (!day || gpvId < 0) return [];
  const segments = [];
  let i = 0;
  while (i < SLOTS) {
    const seg = slotSegment(day, gpvId, i);
    segments.push(seg);
    i = seg.last + 1;
  }
  return segments;
}

// Подбор профиля по параметру виджета (название или ID профиля), иначе активный профиль
function resolveProfile(profiles, activeId, paramText) {
  const list = Array.isArray(profiles) ? profiles : [];
  if (list.length === 0) return null;
  const q = String(paramText || '').trim().toLowerCase();
  if (q) {
    const byId = list.find((p) => String(p.id).toLowerCase() === q);
    if (byId) return byId;
    const byExactName = list.find((p) => profileDisplayName(p).toLowerCase() === q);
    if (byExactName) return byExactName;
    const byPrefix = list.find((p) => profileDisplayName(p).toLowerCase().startsWith(q));
    if (byPrefix) return byPrefix;
  }
  return list.find((p) => p.id === activeId) || list[0];
}

// Сравнение версий/сборок из комментария или константы SCRIPT_BUILD при самообновлении
function parseScriptBuild(sourceText) {
  const m = String(sourceText || '').match(/const\s+SCRIPT_BUILD\s*=\s*(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

function parseScriptVersion(sourceText) {
  const m = String(sourceText || '').match(/const\s+SCRIPT_VERSION\s*=\s*['"]([^'"]+)['"]/);
  return m ? m[1] : null;
}

module.exports = {
  KYIV_TZ,
  kyivParts,
  kyivTime,
  kyivDateKey,
  kyivWallToEpochMs,
  kyivRangeSeconds,
  slotAt,
  slotTime,
  isLightSide,
  isHardOutage,
  isOutageSide,
  alertStatus,
  parseDays,
  statusAt,
  currentDay,
  parseNamed,
  parseAddressQueues,
  parseEmergencyItems,
  activeEmergency,
  profileDisplayName,
  themeLabel,
  soundLabel,
  normalizeTheme,
  badgesFor,
  infoLines,
  warningText,
  nextWidgetRefreshMs,
  needsScheduleRefresh,
  updatedText,
  hasScheduleChanged,
  statusNameRu,
  statusTitleRu,
  slotSegment,
  daySegments,
  resolveProfile,
  parseScriptBuild,
  parseScriptVersion,
};
