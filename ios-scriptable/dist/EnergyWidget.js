// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-green; icon-glyph: bolt;

// Энергия — виджет графика отключений для Николаева (iOS / Scriptable)
// Версия 1.2.0 (сборка 5)
// Собрано автоматически из ios-scriptable/src/. Не редактируйте вручную, если используете сборку.

(function () {
  'use strict';

  const __modules = {
  './constants': function(require, module, exports) {
'use strict';

const SCRIPT_VERSION = '1.2.0';
const SCRIPT_BUILD = 5;

const SLOTS = 48; // получасы в сутках
const TYPE_GPV = 3; // справочник ГПВ
const TYPE_GAV = 1; // справочник ГАВ
const SGAV_IDS = [11, 12, 13]; // общие очереди СГАВ
const BRANCH_ID = 15; // Миколаївський РЕМ

const API_SCHEDULE = 'https://off.energy.mk.ua/api/v2/schedule/active';
const API_ADDR_QUEUES_PREFIX = 'https://off.energy.mk.ua/api/addr/dom/';
const API_EMERGENCY_BASE = 'https://www.energy.mk.ua/outage/api/v1';
const UPDATE_RAW_URL =
  'https://raw.githubusercontent.com/AlexandrVK/energy-widget/main/ios-scriptable/dist/EnergyWidget.js';

const EMERGENCY_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const PowerStatus = {
  POWER_ON: 0,
  POSSIBLE_ON: 1,
  POSSIBLE: 2,
  OUTAGE: 3,
  EXTRA_OUTAGE: 4,
};

const ThemeMode = {
  SYSTEM: 'system',
  LIGHT: 'light',
  DARK: 'dark',
};

const THEME_OPTIONS = [
  { key: ThemeMode.SYSTEM, label: 'Системная' },
  { key: ThemeMode.LIGHT, label: 'Светлая' },
  { key: ThemeMode.DARK, label: 'Тёмная' },
];

const INTERVAL_OPTIONS = [15, 30, 60];

// Встроенные звуки уведомлений Scriptable
const SOUND_OPTIONS = [
  { key: 'default', label: 'По умолчанию' },
  { key: 'alert', label: 'Сигнал (Alert)' },
  { key: 'event', label: 'Событие (Event)' },
  { key: 'popup', label: 'Всплывающий (Popup)' },
  { key: 'complete', label: 'Завершение (Complete)' },
  { key: 'accept', label: 'Подтверждение (Accept)' },
  { key: 'piano_success', label: 'Пианино 1 (Success)' },
  { key: 'piano_error', label: 'Пианино 2 (Error)' },
  { key: 'failure', label: 'Тревога (Failure)' },
];

const COLORS = {
  POWER_ON: '#2E7D32',
  POSSIBLE_ON: '#9E9E9E',
  POSSIBLE: '#F9A825',
  OUTAGE: '#D85A78',
  EXTRA_OUTAGE: '#D50000',
  UNKNOWN_LIGHT: '#9E9E9E',
  UNKNOWN_DARK: '#555555',
  DIAL_BG_LIGHT: '#FFFFFF',
  DIAL_BG_DARK: '#1E1E1E',
  TICK_LIGHT: '#424242',
  TICK_DARK: '#B0B0B0',
  TEXT_LIGHT: '#212121',
  TEXT_DARK: '#EEEEEE',
  HAND_LIGHT: '#1A1A1A',
  HAND_DARK: '#F5F5F5',
  HAND_TIP_LIGHT: '#1565C0',
  HAND_TIP_DARK: '#2979FF',
  HAND_HALO_LIGHT: '#FFFFFF',
  HAND_HALO_DARK: '#121212',
  PLATE_BG_LIGHT: '#FFFFFF',
  PLATE_BG_DARK: '#2B2B2B',
  PLATE_STROKE_DARK: '#4A4A4A',
  PLATE_TEXT_LIGHT: '#212121',
  PLATE_TEXT_DARK: '#F5F5F5',
  BADGE_BG: '#C62828',
  EMERGENCY_BG: '#E02B2B',
  WARNING_BG: '#C62828',
  ACCENT: '#1565C0',
};

if (typeof module !== 'undefined') {
  module.exports = {
    SCRIPT_VERSION,
    SCRIPT_BUILD,
    SLOTS,
    TYPE_GPV,
    TYPE_GAV,
    SGAV_IDS,
    BRANCH_ID,
    API_SCHEDULE,
    API_ADDR_QUEUES_PREFIX,
    API_EMERGENCY_BASE,
    UPDATE_RAW_URL,
    EMERGENCY_UA,
    PowerStatus,
    ThemeMode,
    THEME_OPTIONS,
    INTERVAL_OPTIONS,
    SOUND_OPTIONS,
    COLORS,
  };
}

  },

  './logic': function(require, module, exports) {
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

  },

  './storage': function(require, module, exports) {
'use strict';

const { ThemeMode } = require('./constants');
const { normalizeTheme, parseDays, activeEmergency, currentDay, kyivDateKey } = require('./logic');

const DATA_DIR_NAME = 'energy-widget-data';
const STATE_FILE_NAME = 'state.json';

function generateId() {
  return (
    'p_' +
    Date.now().toString(36) +
    '_' +
    Math.random().toString(36).slice(2, 8)
  );
}

function createEmptyProfile(template) {
  return {
    id: generateId(),
    name: '',
    cityId: -1,
    streetId: -1,
    houseId: -1,
    houseLabel: '',
    gpvId: -1,
    gpvName: '',
    gavId: -1,
    gavName: '',
    intervalMin: Math.max(15, Number((template && template.intervalMin) || 15)),
    mode12: Boolean(template && template.mode12),
    theme: normalizeTheme(template && template.theme),
  };
}

function sanitizeProfile(p) {
  const src = p && typeof p === 'object' ? p : {};
  return {
    id: String(src.id || '').trim() || generateId(),
    name: String(src.name || ''),
    cityId: Number.isFinite(Number(src.cityId)) ? Number(src.cityId) : -1,
    streetId: Number.isFinite(Number(src.streetId)) ? Number(src.streetId) : -1,
    houseId: Number.isFinite(Number(src.houseId)) ? Number(src.houseId) : -1,
    houseLabel: String(src.houseLabel || ''),
    gpvId: Number.isFinite(Number(src.gpvId)) ? Number(src.gpvId) : -1,
    gpvName: String(src.gpvName || ''),
    gavId: Number.isFinite(Number(src.gavId)) ? Number(src.gavId) : -1,
    gavName: String(src.gavName || ''),
    intervalMin: Math.max(15, Number(src.intervalMin) || 15),
    mode12: Boolean(src.mode12),
    theme: normalizeTheme(src.theme),
  };
}

function createDefaultState() {
  const first = createEmptyProfile();
  first.name = 'Дом';
  return {
    profiles: [first],
    activeProfileId: first.id,
    scheduleJson: '[]',
    baselineDate: '',
    baselineScheduleJson: '[]',
    fetchedAt: 0,
    failed: false,
    emergencyFailed: false,
    emergenciesByHouse: {},
    soundEnabled: true,
    soundName: 'default',
  };
}

function getFileManager() {
  try {
    return FileManager.iCloud();
  } catch (_) {
    return FileManager.local();
  }
}

function getStatePath(fm) {
  const dir = fm.joinPath(fm.documentsDirectory(), DATA_DIR_NAME);
  if (!fm.fileExists(dir)) {
    fm.createDirectory(dir, true);
  }
  return fm.joinPath(dir, STATE_FILE_NAME);
}

async function loadState() {
  const fm = getFileManager();
  const path = getStatePath(fm);
  if (!fm.fileExists(path)) {
    const def = createDefaultState();
    saveState(def);
    return def;
  }
  try {
    if (fm.isFileStoredIniCloud(path) && !fm.isFileDownloaded(path)) {
      await fm.downloadFileFromiCloud(path);
    }
    const raw = fm.readString(path);
    const parsed = JSON.parse(raw);
    const profiles =
      Array.isArray(parsed.profiles) && parsed.profiles.length > 0
        ? parsed.profiles.map(sanitizeProfile)
        : [Object.assign(createEmptyProfile(), { name: 'Дом' })];
    const activeProfileId = profiles.some((p) => p.id === parsed.activeProfileId)
      ? parsed.activeProfileId
      : profiles[0].id;
    return {
      profiles,
      activeProfileId,
      scheduleJson: typeof parsed.scheduleJson === 'string' ? parsed.scheduleJson : '[]',
      baselineDate: typeof parsed.baselineDate === 'string' ? parsed.baselineDate : '',
      baselineScheduleJson:
        typeof parsed.baselineScheduleJson === 'string' ? parsed.baselineScheduleJson : '[]',
      fetchedAt: Number(parsed.fetchedAt) || 0,
      failed: Boolean(parsed.failed),
      emergencyFailed: Boolean(parsed.emergencyFailed),
      emergenciesByHouse:
        parsed.emergenciesByHouse && typeof parsed.emergenciesByHouse === 'object'
          ? parsed.emergenciesByHouse
          : {},
      soundEnabled: parsed.soundEnabled !== undefined ? Boolean(parsed.soundEnabled) : true,
      soundName: typeof parsed.soundName === 'string' && parsed.soundName ? parsed.soundName : 'default',
    };
  } catch (_) {
    const def = createDefaultState();
    saveState(def);
    return def;
  }
}

function saveState(state) {
  const fm = getFileManager();
  const path = getStatePath(fm);
  fm.writeString(path, JSON.stringify(state));
}

function getActiveProfile(state) {
  return state.profiles.find((p) => p.id === state.activeProfileId) || state.profiles[0];
}

function setActiveProfile(state, profileId) {
  const found = state.profiles.find((p) => p.id === profileId) || state.profiles[0];
  state.activeProfileId = found.id;
  saveState(state);
  return found;
}

function upsertProfile(state, profile, makeActive) {
  const clean = sanitizeProfile(profile);
  const idx = state.profiles.findIndex((p) => p.id === clean.id);
  if (idx >= 0) {
    state.profiles[idx] = clean;
  } else {
    state.profiles.push(clean);
  }
  if (makeActive !== false) {
    state.activeProfileId = clean.id;
  }
  saveState(state);
  return clean;
}

function deleteProfile(state, profileId) {
  const remaining = state.profiles.filter((p) => p.id !== profileId);
  if (remaining.length === 0) {
    const fallback = createEmptyProfile();
    fallback.name = 'Дом';
    remaining.push(fallback);
  }
  state.profiles = remaining;
  if (!remaining.some((p) => p.id === state.activeProfileId)) {
    state.activeProfileId = remaining[0].id;
  }
  saveState(state);
  return getActiveProfile(state);
}

function loadDaysFromState(state) {
  try {
    return parseDays(state.scheduleJson || '[]');
  } catch (_) {
    return [];
  }
}

// Исходное расписание наступивших суток (после 00:00) для отображения линии изменений
function loadBaselineDayFromState(state, nowMs) {
  if (!state || !state.baselineDate || state.baselineDate !== kyivDateKey(nowMs)) return null;
  try {
    return currentDay(parseDays(state.baselineScheduleJson || '[]'), nowMs);
  } catch (_) {
    return null;
  }
}

function getHouseEmergencies(state, houseId) {
  if (houseId < 0) return [];
  const raw = state.emergenciesByHouse && state.emergenciesByHouse[String(houseId)];
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : [raw];
  const out = [];
  for (const entry of arr) {
    if (!entry || typeof entry !== 'object') continue;
    const startMs = Number(entry.startMs) || 0;
    const finishMs = Number(entry.finishMs) || 0;
    if (finishMs > startMs && finishMs > 0) {
      out.push({
        startMs,
        finishMs,
        reason: String(entry.reason || ''),
      });
    }
  }
  return out;
}

function getCurrentEmergency(state, nowMs, houseId) {
  return activeEmergency(getHouseEmergencies(state, houseId), nowMs);
}

function getNextEmergencyBoundaryMs(state, nowMs, houseId) {
  const list = getHouseEmergencies(state, houseId);
  let earliest = null;
  for (const e of list) {
    if (e.startMs > nowMs && (earliest === null || e.startMs < earliest)) earliest = e.startMs;
    if (e.finishMs > nowMs && (earliest === null || e.finishMs < earliest)) earliest = e.finishMs;
  }
  return earliest;
}

function setHouseEmergencies(state, houseId, emergencies) {
  const validHouses = new Set(
    state.profiles.filter((p) => p.houseId >= 0).map((p) => String(p.houseId))
  );
  const cleaned = {};
  const prev = state.emergenciesByHouse || {};
  for (const k of Object.keys(prev)) {
    if (validHouses.has(k) && k !== String(houseId)) {
      cleaned[k] = prev[k];
    }
  }
  const list = Array.isArray(emergencies)
    ? emergencies
    : emergencies
      ? [emergencies]
      : [];
  if (houseId >= 0 && validHouses.has(String(houseId)) && list.length > 0) {
    cleaned[String(houseId)] = list.map((e) => ({
      startMs: e.startMs,
      finishMs: e.finishMs,
      reason: e.reason,
    }));
  }
  state.emergenciesByHouse = cleaned;
  saveState(state);
}

const setHouseEmergency = setHouseEmergencies;

function isDarkAppearance(themeKey) {
  if (themeKey === ThemeMode.LIGHT) return false;
  if (themeKey === ThemeMode.DARK) return true;
  try {
    return Device.isUsingDarkAppearance();
  } catch (_) {
    return false;
  }
}

module.exports = {
  createEmptyProfile,
  sanitizeProfile,
  createDefaultState,
  getFileManager,
  loadState,
  saveState,
  getActiveProfile,
  setActiveProfile,
  upsertProfile,
  deleteProfile,
  loadDaysFromState,
  loadBaselineDayFromState,
  getHouseEmergencies,
  getCurrentEmergency,
  getNextEmergencyBoundaryMs,
  setHouseEmergencies,
  setHouseEmergency,
  isDarkAppearance,
};

  },

  './api': function(require, module, exports) {
'use strict';

const {
  API_SCHEDULE,
  API_ADDR_QUEUES_PREFIX,
  API_EMERGENCY_BASE,
  BRANCH_ID,
  EMERGENCY_UA,
  UPDATE_RAW_URL,
} = require('./constants');
const {
  kyivDateKey,
  kyivRangeSeconds,
  parseDays,
  currentDay,
  parseNamed,
  parseAddressQueues,
  parseEmergencyItems,
  activeEmergency,
  hasScheduleChanged,
  parseScriptBuild,
  parseScriptVersion,
} = require('./logic');
const {
  getActiveProfile,
  loadDaysFromState,
  saveState,
  setHouseEmergencies,
} = require('./storage');

async function httpGetString(url, headers, timeoutSec) {
  const req = new Request(url);
  req.method = 'GET';
  req.timeoutInterval = timeoutSec || 10;
  if (headers) req.headers = headers;
  const text = await req.loadString();
  const status = req.response && req.response.statusCode;
  if (status && (status < 200 || status >= 300)) {
    throw new Error(`HTTP ${status} for ${url}`);
  }
  return text;
}

async function httpPostJson(url, bodyObj, headers, timeoutSec) {
  const req = new Request(url);
  req.method = 'POST';
  req.timeoutInterval = timeoutSec || 10;
  req.headers = Object.assign(
    {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    headers || {}
  );
  req.body = JSON.stringify(bodyObj);
  const text = await req.loadString();
  const status = req.response && req.response.statusCode;
  if (status && (status < 200 || status >= 300)) {
    throw new Error(`HTTP ${status} for ${url}`);
  }
  return text;
}

function emergencyGetHeaders() {
  return {
    Accept: 'application/json',
    'User-Agent': EMERGENCY_UA,
  };
}

function emergencyPostHeaders() {
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Origin: 'https://www.energy.mk.ua',
    Referer: 'https://www.energy.mk.ua/vidklyuchennya/',
    'User-Agent': EMERGENCY_UA,
  };
}

async function fetchCities() {
  const text = await httpGetString(
    `${API_EMERGENCY_BASE}/address/branch/${BRANCH_ID}/city`,
    emergencyGetHeaders(),
    10
  );
  return parseNamed(text);
}

async function fetchStreets(cityId) {
  const text = await httpGetString(
    `${API_EMERGENCY_BASE}/address/city/${cityId}/street`,
    emergencyGetHeaders(),
    10
  );
  return parseNamed(text);
}

async function fetchHouses(streetId) {
  const text = await httpGetString(
    `${API_EMERGENCY_BASE}/address/street/${streetId}/house`,
    emergencyGetHeaders(),
    10
  );
  return parseNamed(text);
}

async function fetchAddressQueues(houseId) {
  const text = await httpGetString(
    `${API_ADDR_QUEUES_PREFIX}${houseId}/outage-queue`,
    {
      Accept: 'application/json',
      'User-Agent': 'energy-widget-ios',
    },
    10
  );
  return parseAddressQueues(text);
}

async function fetchAvariaForHouse(houseId, nowMs) {
  const { from, to } = kyivRangeSeconds(nowMs || Date.now());
  const perPage = 100;
  const result = [];
  for (let page = 1; page <= 20; page++) {
    const raw = await httpPostJson(
      `${API_EMERGENCY_BASE}/outage`,
      {
        page,
        perPage,
        from,
        to,
        branch: BRANCH_ID,
        type: 'AVARIYA',
        house_id: houseId,
      },
      emergencyPostHeaders(),
      10
    );
    const parsed = JSON.parse(raw);
    const data = Array.isArray(parsed && parsed.data) ? parsed.data : [];
    const items = parseEmergencyItems(data);
    for (const e of items) result.push(e);
    if (data.length < perPage) break;
  }
  return result;
}

async function refreshEmergency(state, houseId) {
  const targetHouse = houseId !== undefined ? houseId : getActiveProfile(state).houseId;
  if (targetHouse < 0) {
    if (state.emergencyFailed) {
      state.emergencyFailed = false;
      saveState(state);
    }
    return true;
  }
  try {
    const nowMs = Date.now();
    const list = await fetchAvariaForHouse(targetHouse, nowMs);
    const relevant = list.filter((e) => e.finishMs > nowMs);
    state.emergencyFailed = false;
    setHouseEmergencies(state, targetHouse, relevant);
    return true;
  } catch (_) {
    // Сайт не ответил — оставляем прежние сохранённые данные для этого дома, но помечаем ошибку
    state.emergencyFailed = true;
    saveState(state);
    return false;
  }
}

async function sleepMs(ms) {
  return new Promise((resolve) => {
    Timer.schedule(ms, false, () => resolve());
  });
}

// Обновляет график и аварии; возвращает { ok, changed, newDays }
async function refreshSchedule(state, opts) {
  const attempts = (opts && opts.attempts) || 2;
  const profile = (opts && opts.profile) || getActiveProfile(state);

  // Аварии обновляем в том же цикле (не блокируя ошибку графика)
  await refreshEmergency(state, profile.houseId);

  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const json = await httpGetString(
        API_SCHEDULE,
        {
          Accept: 'application/json',
          'User-Agent': 'energy-widget-ios',
        },
        8
      );
      const newDays = parseDays(json);
      const nowMs = Date.now();
      const prevFetchedAt = state.fetchedAt || 0;
      const oldDays = prevFetchedAt > 0 ? loadDaysFromState(state) : [];
      const changed = hasScheduleChanged(oldDays, newDays, prevFetchedAt, nowMs, profile);

      // Фиксируем базовый снимок суток: первое официальное расписание уже после 00:00 наступивших суток
      const todayKey = kyivDateKey(nowMs);
      if (state.baselineDate !== todayKey && currentDay(newDays, nowMs)) {
        const prevFetchedToday = prevFetchedAt > 0 && kyivDateKey(prevFetchedAt) === todayKey;
        state.baselineScheduleJson =
          prevFetchedToday && state.scheduleJson && currentDay(oldDays, nowMs)
            ? state.scheduleJson
            : json;
        state.baselineDate = todayKey;
      }

      state.scheduleJson = json;
      state.fetchedAt = nowMs;
      state.failed = false;
      saveState(state);

      return { ok: true, changed, newDays, nowMs };
    } catch (_) {
      if (attempt < attempts - 1) {
        await sleepMs(1000 * (attempt + 1));
      }
    }
  }

  state.failed = true;
  saveState(state);
  return { ok: false, changed: false, newDays: loadDaysFromState(state), nowMs: Date.now() };
}

async function fetchRemoteScriptUpdate() {
  const code = await httpGetString(
    `${UPDATE_RAW_URL}?t=${Date.now()}`,
    { 'User-Agent': 'energy-widget-ios' },
    15
  );
  const build = parseScriptBuild(code);
  const version = parseScriptVersion(code);
  if (!build || !code.includes('Variables used by Scriptable')) {
    throw new Error('Некорректный файл обновления');
  }
  return { build, version: version || '?', code };
}

module.exports = {
  fetchCities,
  fetchStreets,
  fetchHouses,
  fetchAddressQueues,
  fetchAvariaForHouse,
  refreshEmergency,
  refreshSchedule,
  fetchRemoteScriptUpdate,
};

  },

  './render': function(require, module, exports) {
'use strict';

const { SLOTS, PowerStatus, COLORS } = require('./constants');
const { kyivParts, kyivTime, statusAt, isOutageSide } = require('./logic');

function colorOf(status) {
  if (status === PowerStatus.EXTRA_OUTAGE) return COLORS.EXTRA_OUTAGE;
  if (status === PowerStatus.OUTAGE) return COLORS.OUTAGE;
  if (status === PowerStatus.POSSIBLE) return COLORS.POSSIBLE;
  if (status === PowerStatus.POSSIBLE_ON) return COLORS.POSSIBLE_ON;
  return COLORS.POWER_ON;
}

function statusHex(day, gpvId, slot, dark) {
  if (day && gpvId >= 0) return colorOf(statusAt(day, gpvId, slot));
  return dark ? COLORS.UNKNOWN_DARK : COLORS.UNKNOWN_LIGHT;
}

function degToRad(deg) {
  return (deg * Math.PI) / 180;
}

// Примерная ширина текста в пикселях (у Scriptable DrawContext нет measureText)
function estimateTextWidth(text, fontSize, isBold) {
  let units = 0;
  for (const ch of String(text || '')) {
    if (ch === ' ') units += 0.30;
    else if ('.,:;|!iIl1\'·'.includes(ch)) units += 0.32;
    else if ('-–()[]/'.includes(ch)) units += 0.38;
    else if ('MWЖШЩЮФЫmwжшщюфы'.includes(ch)) units += 0.84;
    else if (ch >= 'А' && ch <= 'Я') units += 0.68;
    else if (ch >= 'A' && ch <= 'Z') units += 0.66;
    else if (ch >= '0' && ch <= '9') units += 0.58;
    else units += 0.56;
  }
  return units * fontSize * (isBold ? 1.05 : 1.0);
}

function wrapText(text, fontSize, maxW, maxLines) {
  const words = String(text || '')
    .split(/\s+/)
    .filter(Boolean);
  const lines = [];
  let cur = '';
  for (const word of words) {
    const cand = cur ? `${cur} ${word}` : word;
    if (estimateTextWidth(cand, fontSize, false) <= maxW) {
      cur = cand;
    } else {
      if (cur) lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    const last = kept[maxLines - 1];
    kept[maxLines - 1] = last.length > 1 ? `${last.slice(0, -1)}…` : '…';
    return kept;
  }
  return lines;
}

function drawCenteredText(dc, text, cx, cy, fontSize, bold, colorHex) {
  dc.setFont(bold ? Font.boldSystemFont(fontSize) : Font.systemFont(fontSize));
  dc.setTextColor(new Color(colorHex));
  dc.setTextAlignedCenter();
  const estW = Math.max(estimateTextWidth(text, fontSize, bold) * 1.35 + fontSize * 2, fontSize * 4);
  const rectH = fontSize * 1.4;
  // CoreText рисует текст от верхнего края rect; сдвиг 0.62*fontSize центрирует по визуальной высоте
  dc.drawTextInRect(text, new Rect(cx - estW / 2, cy - fontSize * 0.62, estW, rectH));
}

function drawHaloText(dc, text, cx, cy, fontSize, bold, fillHex, haloHex) {
  const d = Math.max(1, fontSize * 0.10);
  const offsets = [
    [-d, 0],
    [d, 0],
    [0, -d],
    [0, d],
    [-d * 0.7, -d * 0.7],
    [d * 0.7, -d * 0.7],
    [-d * 0.7, d * 0.7],
    [d * 0.7, d * 0.7],
  ];
  for (const [ox, oy] of offsets) {
    drawCenteredText(dc, text, cx + ox, cy + oy, fontSize, bold, haloHex);
  }
  drawCenteredText(dc, text, cx, cy, fontSize, bold, fillHex);
}

// Сектор круга от startDeg до endDeg (полигональная аппроксимация дуги, шаг ~1.25°)
function fillSector(dc, cx, cy, radius, startDeg, endDeg, colorHex) {
  const steps = Math.max(6, Math.ceil(Math.abs(endDeg - startDeg) / 1.25));
  const path = new Path();
  path.move(new Point(cx, cy));
  for (let s = 0; s <= steps; s++) {
    const a = degToRad(startDeg + ((endDeg - startDeg) * s) / steps);
    path.addLine(new Point(cx + radius * Math.cos(a), cy + radius * Math.sin(a)));
  }
  path.closeSubpath();
  dc.setFillColor(new Color(colorHex));
  dc.addPath(path);
  dc.fillPath();
}

function fillRoundedRect(dc, x, y, w, h, radius, colorHex) {
  const path = new Path();
  path.addRoundedRect(new Rect(x, y, w, h), radius, radius);
  dc.setFillColor(new Color(colorHex));
  dc.addPath(path);
  dc.fillPath();
}

function strokeRoundedRect(dc, x, y, w, h, radius, colorHex, lineWidth) {
  const path = new Path();
  path.addRoundedRect(new Rect(x, y, w, h), radius, radius);
  dc.setStrokeColor(new Color(colorHex));
  dc.setLineWidth(lineWidth);
  dc.addPath(path);
  dc.strokePath();
}

function strokeArcBand(dc, cx, cy, radius, startDeg, endDeg, lineWidth, colorHex) {
  const steps = Math.max(4, Math.ceil(Math.abs(endDeg - startDeg) / 1.5));
  const path = new Path();
  for (let s = 0; s <= steps; s++) {
    const a = degToRad(startDeg + ((endDeg - startDeg) * s) / steps);
    const pt = new Point(cx + radius * Math.cos(a), cy + radius * Math.sin(a));
    if (s === 0) path.move(pt);
    else path.addLine(pt);
  }
  dc.setStrokeColor(new Color(colorHex));
  dc.setLineWidth(lineWidth);
  dc.addPath(path);
  dc.strokePath();
}

function drawPie24(dc, cx, cy, r, day, baselineDay, gpvId, dark) {
  const rPie = r * 0.74;
  for (let i = 0; i < SLOTS; i++) {
    const start = -90 + i * 7.5;
    const end = start + 7.5 + (i < SLOTS - 1 ? 0.25 : 0);
    fillSector(dc, cx, cy, rPie, start, end, statusHex(day, gpvId, i, dark));
  }
  if (baselineDay && day && gpvId >= 0) {
    const dialBg = dark ? COLORS.DIAL_BG_DARK : COLORS.DIAL_BG_LIGHT;
    const lineW = Math.max(2.5, r * 0.032);
    const sepW = Math.max(1, r * 0.006);
    const rLine = rPie - lineW / 2;
    const rSep = rPie - lineW - sepW / 2;
    for (let i = 0; i < SLOTS; i++) {
      const oldSt = statusAt(baselineDay, gpvId, i);
      const curSt = statusAt(day, gpvId, i);
      if (!isOutageSide(oldSt) || oldSt === curSt) continue;
      const nextSame =
        i + 1 < SLOTS &&
        statusAt(baselineDay, gpvId, i + 1) === oldSt &&
        statusAt(day, gpvId, i + 1) !== oldSt;
      const start = -90 + i * 7.5;
      const end = start + (nextSame ? 7.7 : 7.5);
      strokeArcBand(dc, cx, cy, rSep, start, end, sepW, dialBg);
      strokeArcBand(dc, cx, cy, rLine, start, end, lineW, colorOf(oldSt));
    }
  }
}

function drawRing(dc, cx, cy, rDial, rOut, rIn, offset, day, baselineDay, gpvId, label, textSize, dark) {
  for (let k = 0; k < 24; k++) {
    const start = -90 + k * 15;
    const end = start + 15 + (k < 23 ? 0.25 : 0);
    fillSector(dc, cx, cy, rOut, start, end, statusHex(day, gpvId, offset + k, dark));
  }
  const innerBg = dark ? COLORS.DIAL_BG_DARK : COLORS.DIAL_BG_LIGHT;
  dc.setFillColor(new Color(innerBg));
  dc.fillEllipse(new Rect(cx - rIn, cy - rIn, rIn * 2, rIn * 2));

  if (baselineDay && day && gpvId >= 0) {
    const lineW = Math.max(2, rDial * 0.026);
    const sepW = Math.max(1, rDial * 0.005);
    const rLine = rOut - lineW / 2;
    const rSep = rOut - lineW - sepW / 2;
    for (let k = 0; k < 24; k++) {
      const slot = offset + k;
      const oldSt = statusAt(baselineDay, gpvId, slot);
      const curSt = statusAt(day, gpvId, slot);
      if (!isOutageSide(oldSt) || oldSt === curSt) continue;
      const nextSame =
        k + 1 < 24 &&
        statusAt(baselineDay, gpvId, slot + 1) === oldSt &&
        statusAt(day, gpvId, slot + 1) !== oldSt;
      const start = -90 + k * 15;
      const end = start + (nextSame ? 15.2 : 15);
      strokeArcBand(dc, cx, cy, rSep, start, end, sepW, innerBg);
      strokeArcBand(dc, cx, cy, rLine, start, end, lineW, colorOf(oldSt));
    }
  }

  const rMid = (rOut + rIn) / 2;
  const textColor = dark ? COLORS.TEXT_DARK : COLORS.TEXT_LIGHT;
  drawHaloText(dc, label, cx, cy - rMid, textSize, true, textColor, innerBg);
}

function drawRings12(dc, cx, cy, r, day, baselineDay, gpvId, dark) {
  const textSize = r * 0.072;
  drawRing(dc, cx, cy, r, r * 0.74, r * 0.52, 24, day, baselineDay, gpvId, '12:00–24:00', textSize, dark);
  drawRing(dc, cx, cy, r, r * 0.49, r * 0.27, 0, day, baselineDay, gpvId, '00:00–12:00', textSize, dark);
}

function drawScale(dc, cx, cy, r, mode12, dark) {
  const hours = mode12 ? 12 : 24;
  const steps = hours * 2;
  const tickColor = new Color(dark ? COLORS.TICK_DARK : COLORS.TICK_LIGHT);
  const labelHex = dark ? COLORS.TEXT_DARK : COLORS.TEXT_LIGHT;
  const labelSize = r * 0.10;

  dc.setStrokeColor(tickColor);
  for (let i = 0; i < steps; i++) {
    const isHour = i % 2 === 0;
    const a = degToRad(-90 + (i * 360) / steps);
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);
    const rOut = r * 0.86;
    const rIn = isHour ? r * 0.80 : r * 0.83;

    const p = new Path();
    p.move(new Point(cx + rOut * cosA, cy + rOut * sinA));
    p.addLine(new Point(cx + rIn * cosA, cy + rIn * sinA));
    dc.setLineWidth(isHour ? r * 0.03 : r * 0.012);
    dc.addPath(p);
    dc.strokePath();
  }

  const rt = r * 0.93;
  for (let h = 0; h < hours; h++) {
    const a = degToRad(-90 + (h * 360) / hours);
    const text = mode12 ? (h === 0 ? '12' : String(h)) : String(h).padStart(2, '0');
    drawCenteredText(
      dc,
      text,
      cx + rt * Math.cos(a),
      cy + rt * Math.sin(a),
      labelSize,
      true,
      labelHex
    );
  }
}

function drawHand(dc, cx, cy, r, angleDeg, dark) {
  const a = degToRad(angleDeg);
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  const px = -dy;
  const py = dx;

  const tipLen = r * 0.72;
  const splitLen = r * 0.46;
  const tail = r * 0.11;
  const half = r * 0.028;
  const splitHalf = r * 0.017;

  const fullPath = new Path();
  fullPath.move(new Point(cx + dx * tipLen, cy + dy * tipLen));
  fullPath.addLine(new Point(cx + dx * splitLen + px * splitHalf, cy + dy * splitLen + py * splitHalf));
  fullPath.addLine(new Point(cx + px * half, cy + py * half));
  fullPath.addLine(new Point(cx - dx * tail, cy - dy * tail));
  fullPath.addLine(new Point(cx - px * half, cy - py * half));
  fullPath.addLine(new Point(cx + dx * splitLen - px * splitHalf, cy + dy * splitLen - py * splitHalf));
  fullPath.closeSubpath();

  const tipPath = new Path();
  tipPath.move(new Point(cx + dx * tipLen, cy + dy * tipLen));
  tipPath.addLine(new Point(cx + dx * splitLen + px * splitHalf, cy + dy * splitLen + py * splitHalf));
  tipPath.addLine(new Point(cx + dx * splitLen - px * splitHalf, cy + dy * splitLen - py * splitHalf));
  tipPath.closeSubpath();

  const haloColor = new Color(dark ? COLORS.HAND_HALO_DARK : COLORS.HAND_HALO_LIGHT);
  const bodyColor = new Color(dark ? COLORS.HAND_DARK : COLORS.HAND_LIGHT);
  const tipColor = new Color(dark ? COLORS.HAND_TIP_DARK : COLORS.HAND_TIP_LIGHT);
  const haloWidth = r * (dark ? 0.028 : 0.024);

  dc.setStrokeColor(haloColor);
  dc.setLineWidth(haloWidth);
  dc.addPath(fullPath);
  dc.strokePath();

  dc.setFillColor(bodyColor);
  dc.addPath(fullPath);
  dc.fillPath();

  dc.setFillColor(tipColor);
  dc.addPath(tipPath);
  dc.fillPath();

  const hubR = r * 0.044;
  const hubRect = new Rect(cx - hubR, cy - hubR, hubR * 2, hubR * 2);
  dc.setStrokeColor(haloColor);
  dc.setLineWidth(haloWidth);
  dc.strokeEllipse(hubRect);
  dc.setFillColor(bodyColor);
  dc.fillEllipse(hubRect);

  const dotR = r * 0.017;
  dc.setFillColor(tipColor);
  dc.fillEllipse(new Rect(cx - dotR, cy - dotR, dotR * 2, dotR * 2));
}

// Рисует циферблат size x size в Scriptable DrawContext и возвращает Image
function renderDialImage(opts) {
  const size = opts.size || 600;
  const day = opts.day || null;
  const baselineDay = opts.baselineDay || null;
  const gpvId = opts.gpvId !== undefined ? opts.gpvId : -1;
  const nowMs = opts.nowMs || Date.now();
  const badges = opts.badges || [];
  const warning = opts.warning || null;
  const emergency = opts.emergency || null;
  const info = opts.info || [];
  const mode12 = Boolean(opts.mode12);
  const dark = Boolean(opts.dark);
  const cornerTime = opts.cornerTime || null;

  const dc = new DrawContext();
  dc.size = new Size(size, size);
  dc.opaque = false;
  dc.respectScreenScale = false;

  const cx = size / 2;
  const cy = size / 2;
  const r = (size / 2) * 0.96;
  const dialBg = dark ? COLORS.DIAL_BG_DARK : COLORS.DIAL_BG_LIGHT;

  // Фон циферблата
  dc.setFillColor(new Color(dialBg));
  dc.fillEllipse(new Rect(cx - r, cy - r, r * 2, r * 2));

  // Сектора и шкала
  if (mode12) {
    drawRings12(dc, cx, cy, r, day, baselineDay, gpvId, dark);
  } else {
    drawPie24(dc, cx, cy, r, day, baselineDay, gpvId, dark);
  }
  drawScale(dc, cx, cy, r, mode12, dark);

  // Стрелка текущего времени по Киеву
  if (day) {
    const z = kyivParts(nowMs);
    const dayMinutes = z.hour * 60 + z.minute + z.second / 60;
    const angle = mode12
      ? -90 + ((dayMinutes % 720) / 720) * 360
      : -90 + (dayMinutes / 1440) * 360;
    drawHand(dc, cx, cy, r, angle, dark);
  }

  // Центральная плашка ГПВ / ГАВ (+ имя профиля при нескольких профилях)
  if (info.length > 0) {
    let fontSize = r * (info.length > 2 ? 0.072 : 0.08);
    const maxTextW = r * 0.78;
    const rawMaxW = Math.max(...info.map((line) => estimateTextWidth(line, fontSize, true)));
    if (rawMaxW > maxTextW) {
      fontSize *= maxTextW / rawMaxW;
    }
    const lineH = fontSize * 1.2;
    const measuredW = Math.max(...info.map((line) => estimateTextWidth(line, fontSize, true)));
    const boxW = Math.min(r * 0.88, measuredW + r * 0.14);
    const boxH = info.length * lineH + r * 0.08;
    const bx = cx - boxW / 2;
    const by = cy - boxH / 2;

    fillRoundedRect(
      dc,
      bx,
      by,
      boxW,
      boxH,
      r * 0.05,
      dark ? COLORS.PLATE_BG_DARK : COLORS.PLATE_BG_LIGHT
    );
    if (dark) {
      strokeRoundedRect(dc, bx, by, boxW, boxH, r * 0.05, COLORS.PLATE_STROKE_DARK, r * 0.008);
    }

    const textHex = dark ? COLORS.PLATE_TEXT_DARK : COLORS.PLATE_TEXT_LIGHT;
    const firstCenterY = cy - ((info.length - 1) * lineH) / 2;
    info.forEach((line, idx) => {
      drawCenteredText(dc, line, cx, firstCenterY + idx * lineH, fontSize, true, textHex);
    });
  }

  // Красные плашки ГАВ / СГАВ
  if (badges.length > 0) {
    const gap = r * 0.04;
    const bw = r * 0.70;
    const bh = r * 0.26;
    const totalH = badges.length * bh + (badges.length - 1) * gap;
    const badgeFont = r * 0.16;
    badges.forEach((text, idx) => {
      const top = cy - totalH / 2 + idx * (bh + gap);
      fillRoundedRect(dc, cx - bw / 2, top, bw, bh, bh * 0.25, COLORS.BADGE_BG);
      drawCenteredText(dc, text, cx, top + bh / 2, badgeFont, true, '#FFFFFF');
    });
  }

  // Аварийный алый квадрат в центре
  if (emergency) {
    const side = r * 0.68;
    const sqX = cx - side / 2;
    const sqY = cy - side / 2;
    fillRoundedRect(dc, sqX, sqY, side, side, side * 0.08, COLORS.EMERGENCY_BG);

    const titleSize = side * 0.125;
    const bodySize = side * 0.095;
    const lines = [
      'АВАРИЯ',
      `до ${kyivTime(emergency.finishMs)}`,
      ...wrapText(emergency.reason, bodySize, side * 0.86, 4),
    ];
    const lineH = side * 0.13;
    const firstCenterY = cy - ((lines.length - 1) * lineH) / 2;
    lines.forEach((line, idx) => {
      const isHeader = idx < 2;
      drawCenteredText(
        dc,
        line,
        cx,
        firstCenterY + idx * lineH,
        isHeader ? titleSize : bodySize,
        isHeader,
        '#FFFFFF'
      );
    });
  }

  // Время последнего обновления в левом верхнем углу (для малого виджета)
  if (cornerTime) {
    const tsSize = size * 0.056;
    const text = `↻ ${cornerTime}`;
    const pillW = estimateTextWidth(text, tsSize, true) + tsSize * 0.9;
    const pillH = tsSize * 1.55;
    const pad = size * 0.02;
    const pillBg = dark ? '#000000' : '#FFFFFF';
    const pillFg = dark ? '#FFFFFF' : '#212121';
    const path = new Path();
    path.addRoundedRect(new Rect(pad, pad, pillW, pillH), pillH / 2, pillH / 2);
    dc.setFillColor(new Color(pillBg, 0.72));
    dc.addPath(path);
    dc.fillPath();
    drawCenteredText(dc, text, pad + pillW / 2, pad + pillH / 2, tsSize, true, pillFg);
  }

  // Красная полоса предупреждения внизу при ошибке сети
  if (warning) {
    const h = size * 0.085;
    dc.setFillColor(new Color(COLORS.WARNING_BG));
    dc.fillRect(new Rect(0, size - h, size, h));
    let warnSize = size * 0.048;
    const maxW = size * 0.92;
    const estW = estimateTextWidth(warning, warnSize, true);
    if (estW > maxW) warnSize *= maxW / estW;
    drawCenteredText(dc, warning, cx, size - h / 2, warnSize, true, '#FFFFFF');
  }

  return dc.getImage();
}

module.exports = {
  colorOf,
  statusHex,
  estimateTextWidth,
  wrapText,
  renderDialImage,
};

  },

  './notifications': function(require, module, exports) {
'use strict';

const { PowerStatus } = require('./constants');
const { currentDay, daySegments, profileDisplayName } = require('./logic');

// Отправляет локальное уведомление iOS со звуком при изменении графика на текущие сутки
async function notifyScheduleChanged(state, profile, newDays, nowMs) {
  if (!state.soundEnabled) return false;
  const n = new Notification();
  const titleName = profileDisplayName(profile);
  const gpvPart = profile.gpvName ? `ГПВ ${profile.gpvName}` : '';
  n.title = 'Изменился график отключений';
  n.subtitle = [titleName, gpvPart].filter(Boolean).join(' · ');

  const today = currentDay(newDays, nowMs);
  const outages = daySegments(today, profile.gpvId)
    .filter((s) => s.status === PowerStatus.OUTAGE)
    .map((s) => `${s.startText}–${s.endText}`);
  n.body =
    outages.length > 0
      ? `Отключения сегодня: ${outages.join(', ')}`
      : 'На сегодня отключений по ГПВ не запланировано';

  n.sound = state.soundName || 'default';
  try {
    n.openURL = `scriptable:///run/${encodeURIComponent(Script.name())}`;
  } catch (_) {
    // игнорируем вне Scriptable
  }
  await n.schedule();
  return true;
}

// Тестовое уведомление из экрана настроек
async function sendTestNotification(soundName) {
  const n = new Notification();
  n.title = 'Энергия · Проверка звука';
  n.body = 'Так будет звучать сигнал при изменении графика отключений.';
  n.sound = soundName || 'default';
  await n.schedule();
}

module.exports = {
  notifyScheduleChanged,
  sendTestNotification,
};

  },

  './widget': function(require, module, exports) {
'use strict';

const { COLORS, PowerStatus } = require('./constants');
const {
  currentDay,
  slotAt,
  isHardOutage,
  isOutageSide,
  slotSegment,
  daySegments,
  badgesFor,
  infoLines,
  warningText,
  nextWidgetRefreshMs,
  updatedText,
  profileDisplayName,
  statusTitleRu,
  kyivTime,
} = require('./logic');
const {
  loadBaselineDayFromState,
  getCurrentEmergency,
  getNextEmergencyBoundaryMs,
  isDarkAppearance,
} = require('./storage');
const { renderDialImage, colorOf } = require('./render');

function buildScriptOpenUrl(profileId) {
  const name = encodeURIComponent(Script.name());
  if (profileId) {
    return `scriptable:///run/${name}?profile=${encodeURIComponent(profileId)}`;
  }
  return `scriptable:///run/${name}`;
}

function widgetBgColor(dark) {
  return new Color(dark ? '#141414' : '#F7F7F7');
}

function primaryTextColor(dark) {
  return new Color(dark ? '#F5F5F5' : '#1A1A1A');
}

function secondaryTextColor(dark) {
  return new Color(dark ? '#B0B0B0' : '#5F6368');
}

function buildAccessoryInline(profile, day, nowMs, emergency) {
  const w = new ListWidget();
  w.url = buildScriptOpenUrl(profile.id);
  let text;
  if (emergency) {
    text = `Авария до ${kyivTime(emergency.finishMs)}`;
  } else if (!day || profile.gpvId < 0) {
    text = 'Энергия: нет данных';
  } else {
    const seg = slotSegment(day, profile.gpvId, slotAt(nowMs));
    const icon =
      seg.status === PowerStatus.EXTRA_OUTAGE
        ? '🔴'
        : seg.status === PowerStatus.OUTAGE
          ? '🩷'
          : seg.status === PowerStatus.POSSIBLE
            ? '🟡'
            : seg.status === PowerStatus.POSSIBLE_ON
              ? '⚪'
              : '🟢';
    text = `${icon} ${statusTitleRu(seg.status)} до ${seg.endText}`;
  }
  w.addText(text);
  return w;
}

function buildAccessoryCircular(profile, day, nowMs, emergency) {
  const w = new ListWidget();
  w.url = buildScriptOpenUrl(profile.id);
  const stack = w.addStack();
  stack.layoutVertically();
  stack.centerAlignContent();

  let top = '⚡';
  let sub = '--:--';
  if (emergency) {
    top = 'АВАР';
    sub = kyivTime(emergency.finishMs);
  } else if (day && profile.gpvId >= 0) {
    const seg = slotSegment(day, profile.gpvId, slotAt(nowMs));
    top =
      isHardOutage(seg.status)
        ? 'НЕТ'
        : seg.status === PowerStatus.POSSIBLE
          ? 'ВОЗМ'
          : seg.status === PowerStatus.POSSIBLE_ON
            ? 'СВЕТ?'
            : 'СВЕТ';
    sub = seg.endText;
  }

  const t1 = stack.addText(top);
  t1.font = Font.boldSystemFont(12);
  t1.centerAlignText();

  const t2 = stack.addText(sub);
  t2.font = Font.mediumSystemFont(11);
  t2.centerAlignText();

  return w;
}

function buildAccessoryRectangular(profile, day, nowMs, emergency) {
  const w = new ListWidget();
  w.url = buildScriptOpenUrl(profile.id);
  w.setPadding(2, 4, 2, 4);

  const header = w.addText(
    [profileDisplayName(profile), profile.gpvName ? `ГПВ ${profile.gpvName}` : '']
      .filter(Boolean)
      .join(' · ')
  );
  header.font = Font.boldSystemFont(12);
  header.lineLimit = 1;

  if (emergency) {
    const l1 = w.addText(`АВАРИЯ до ${kyivTime(emergency.finishMs)}`);
    l1.font = Font.boldSystemFont(12);
    const l2 = w.addText(emergency.reason);
    l2.font = Font.systemFont(11);
    l2.lineLimit = 1;
    return w;
  }

  if (!day || profile.gpvId < 0) {
    const l = w.addText('Нет данных · нажмите для обновления');
    l.font = Font.systemFont(11);
    return w;
  }

  const slot = slotAt(nowMs);
  const seg = slotSegment(day, profile.gpvId, slot);
  const curLine = w.addText(`${statusTitleRu(seg.status)} до ${seg.endText}`);
  curLine.font = Font.semiboldSystemFont(12);
  curLine.lineLimit = 1;

  if (seg.last + 1 < 48) {
    const nextSeg = slotSegment(day, profile.gpvId, seg.last + 1);
    const nextLine = w.addText(`Далее: ${nextSeg.startText}–${nextSeg.endText} ${nextSeg.statusText}`);
    nextLine.font = Font.systemFont(11);
    nextLine.lineLimit = 1;
  }
  return w;
}

function buildWidget(state, profile, days, nowMs, opts) {
  const family = (opts && opts.family) || config.widgetFamily || 'small';
  const pinnedByParam = Boolean(opts && opts.pinnedByParam);
  const day = currentDay(days, nowMs);
  const baselineDay = loadBaselineDayFromState(state, nowMs);
  const emergency = getCurrentEmergency(state, nowMs, profile.houseId);
  const nextEmBoundary = getNextEmergencyBoundaryMs(state, nowMs, profile.houseId);
  const refreshAfterDate = new Date(
    nextWidgetRefreshMs(nowMs, profile.intervalMin, nextEmBoundary)
  );
  const badges = badgesFor(day, nowMs, profile);
  const warning = warningText(
    state.failed,
    state.fetchedAt,
    state.emergencyFailed,
    profile.houseId >= 0
  );
  const updated = updatedText(state.fetchedAt);
  const dark = isDarkAppearance(profile.theme);
  const info = infoLines(state.profiles, profile, pinnedByParam);

  if (family === 'accessoryInline') {
    const w = buildAccessoryInline(profile, day, nowMs, emergency);
    w.refreshAfterDate = refreshAfterDate;
    return w;
  }
  if (family === 'accessoryCircular') {
    const w = buildAccessoryCircular(profile, day, nowMs, emergency);
    w.refreshAfterDate = refreshAfterDate;
    return w;
  }
  if (family === 'accessoryRectangular') {
    const w = buildAccessoryRectangular(profile, day, nowMs, emergency);
    w.refreshAfterDate = refreshAfterDate;
    return w;
  }

  const w = new ListWidget();
  w.backgroundColor = widgetBgColor(dark);
  w.url = buildScriptOpenUrl(profile.id);
  w.refreshAfterDate = refreshAfterDate;

  if (family === 'small') {
    w.setPadding(4, 4, 4, 4);
    const dialImg = renderDialImage({
      size: 540,
      day,
      baselineDay,
      gpvId: profile.gpvId,
      nowMs,
      badges,
      warning,
      emergency,
      info,
      mode12: profile.mode12,
      dark,
      cornerTime: updated,
    });
    const imgEl = w.addImage(dialImg);
    imgEl.centerAlignImage();
    imgEl.applyFittingContentMode();
    return w;
  }

  if (family === 'medium') {
    w.setPadding(8, 10, 8, 10);
    const row = w.addStack();
    row.layoutHorizontally();
    row.centerAlignContent();

    const dialImg = renderDialImage({
      size: 500,
      day,
      baselineDay,
      gpvId: profile.gpvId,
      nowMs,
      badges,
      warning: null,
      emergency,
      info,
      mode12: profile.mode12,
      dark,
    });
    const left = row.addStack();
    left.size = new Size(124, 124);
    const imgEl = left.addImage(dialImg);
    imgEl.applyFittingContentMode();

    row.addSpacer(10);

    const right = row.addStack();
    right.layoutVertically();

    // Заголовок профиля
    const titleText = right.addText(profileDisplayName(profile));
    titleText.font = Font.boldSystemFont(14);
    titleText.textColor = primaryTextColor(dark);
    titleText.lineLimit = 1;

    const queueLine =
      profile.houseId >= 0
        ? `ГПВ ${profile.gpvName || '—'} · ГАВ ${profile.gavName || '—'}`
        : 'Адрес не выбран';
    const qEl = right.addText(queueLine);
    qEl.font = Font.mediumSystemFont(11);
    qEl.textColor = secondaryTextColor(dark);
    qEl.lineLimit = 1;

    right.addSpacer(6);

    if (emergency) {
      const emHeader = right.addText(`АВАРИЯ до ${kyivTime(emergency.finishMs)}`);
      emHeader.font = Font.boldSystemFont(13);
      emHeader.textColor = new Color(COLORS.EMERGENCY_BG);
      emHeader.lineLimit = 1;

      const emBody = right.addText(emergency.reason);
      emBody.font = Font.systemFont(11);
      emBody.textColor = primaryTextColor(dark);
      emBody.lineLimit = 2;
    } else if (day && profile.gpvId >= 0) {
      const slot = slotAt(nowMs);
      const seg = slotSegment(day, profile.gpvId, slot);

      const statusRow = right.addStack();
      statusRow.layoutHorizontally();
      statusRow.centerAlignContent();
      const dot = statusRow.addText('● ');
      dot.font = Font.boldSystemFont(12);
      dot.textColor = new Color(colorOf(seg.status));

      const stEl = statusRow.addText(`${statusTitleRu(seg.status)} до ${seg.endText}`);
      stEl.font = Font.semiboldSystemFont(12);
      stEl.textColor = primaryTextColor(dark);
      stEl.lineLimit = 1;

      if (badges.length > 0) {
        right.addSpacer(3);
        const bEl = right.addText(`Активно: ${badges.join(', ')}`);
        bEl.font = Font.boldSystemFont(11);
        bEl.textColor = new Color(COLORS.BADGE_BG);
        bEl.lineLimit = 1;
      }

      // Ближайшие отключения сегодня после текущего слота (серая зона считается подвидом зелёной)
      const upcoming = daySegments(day, profile.gpvId).filter(
        (s) => s.first > seg.last && isOutageSide(s.status)
      );
      right.addSpacer(4);
      if (upcoming.length > 0) {
        const nextStr = upcoming
          .slice(0, 2)
          .map((s) => `${s.startText}–${s.endText}`)
          .join(', ');
        const upEl = right.addText(`Откл.: ${nextStr}`);
        upEl.font = Font.systemFont(11);
        upEl.textColor = secondaryTextColor(dark);
        upEl.lineLimit = 2;
      } else {
        const upEl = right.addText('Далее до 24:00 свет есть');
        upEl.font = Font.systemFont(11);
        upEl.textColor = secondaryTextColor(dark);
        upEl.lineLimit = 1;
      }
    } else {
      const emptyEl = right.addText(
        profile.gpvId < 0 ? 'Нажмите, чтобы выбрать адрес' : 'Нет данных на сегодня'
      );
      emptyEl.font = Font.systemFont(12);
      emptyEl.textColor = secondaryTextColor(dark);
      emptyEl.lineLimit = 2;
    }

    right.addSpacer();

    const footerText = warning
      ? `⚠ Нет связи (${updated})`
      : `↻ Обновлено: ${updated}`;
    const fEl = right.addText(footerText);
    fEl.font = Font.mediumSystemFont(10);
    fEl.textColor = warning ? new Color(COLORS.WARNING_BG) : secondaryTextColor(dark);
    fEl.lineLimit = 1;

    return w;
  }

  // Large / ExtraLarge
  w.setPadding(8, 10, 8, 10);
  const topBar = w.addStack();
  topBar.layoutHorizontally();
  topBar.centerAlignContent();

  const headerTitle = topBar.addText(profileDisplayName(profile));
  headerTitle.font = Font.boldSystemFont(13);
  headerTitle.textColor = primaryTextColor(dark);
  headerTitle.lineLimit = 1;

  topBar.addSpacer();

  const updEl = topBar.addText(`↻ ${updated}`);
  updEl.font = Font.semiboldSystemFont(12);
  updEl.textColor = warning ? new Color(COLORS.WARNING_BG) : secondaryTextColor(dark);

  w.addSpacer(4);

  const dialImg = renderDialImage({
    size: 760,
    day,
    baselineDay,
    gpvId: profile.gpvId,
    nowMs,
    badges,
    warning,
    emergency,
    info,
    mode12: profile.mode12,
    dark,
  });
  const imgEl = w.addImage(dialImg);
  imgEl.centerAlignImage();
  imgEl.applyFittingContentMode();

  return w;
}

module.exports = {
  buildWidget,
};

  },

  './interactiveDial': function(require, module, exports) {
'use strict';

const { COLORS, PowerStatus } = require('./constants');
const {
  currentDay,
  daySegments,
  badgesFor,
  infoLines,
  warningText,
  updatedText,
  profileDisplayName,
  kyivParts,
  kyivTime,
  statusAt,
} = require('./logic');
const {
  loadBaselineDayFromState,
  getCurrentEmergency,
  isDarkAppearance,
} = require('./storage');

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildInteractiveDialHtml(state, profile, days, nowMs) {
  const dark = isDarkAppearance(profile.theme);
  const day = currentDay(days, nowMs);
  const baselineDay = loadBaselineDayFromState(state, nowMs);
  const emergency = getCurrentEmergency(state, nowMs, profile.houseId);
  const badges = badgesFor(day, nowMs, profile);
  const warning = warningText(
    state.failed,
    state.fetchedAt,
    state.emergencyFailed,
    profile.houseId >= 0
  );
  const info = infoLines(state.profiles, profile, false);
  const updated = updatedText(state.fetchedAt);
  const segments = daySegments(day, profile.gpvId);
  const slots = [];
  const baselineSlots = [];
  for (let i = 0; i < 48; i++) {
    slots.push(day && profile.gpvId >= 0 ? statusAt(day, profile.gpvId, i) : -1);
    baselineSlots.push(baselineDay && profile.gpvId >= 0 ? statusAt(baselineDay, profile.gpvId, i) : -1);
  }
  const kp = kyivParts(nowMs);
  const dayMinutes = kp.hour * 60 + kp.minute + kp.second / 60;

  const payload = {
    dark,
    mode12: Boolean(profile.mode12),
    hasDay: Boolean(day),
    gpvId: profile.gpvId,
    gpvName: profile.gpvName || 'ГПВ',
    slots,
    baselineSlots,
    dayMinutes,
    badges,
    warning,
    emergency: emergency
      ? { finishText: kyivTime(emergency.finishMs), reason: emergency.reason }
      : null,
    info,
    colors: COLORS,
    status: PowerStatus,
  };

  const segmentsHtml =
    segments.length > 0
      ? segments
          .map((seg) => {
            const dotColor =
              seg.status === PowerStatus.EXTRA_OUTAGE
                ? COLORS.EXTRA_OUTAGE
                : seg.status === PowerStatus.OUTAGE
                  ? COLORS.OUTAGE
                  : seg.status === PowerStatus.POSSIBLE
                    ? COLORS.POSSIBLE
                    : seg.status === PowerStatus.POSSIBLE_ON
                      ? COLORS.POSSIBLE_ON
                      : COLORS.POWER_ON;
            return `<div class="seg-row" data-slot="${seg.first}">
              <span class="dot" style="background:${dotColor}"></span>
              <span class="seg-time">${escapeHtml(seg.startText)} – ${escapeHtml(seg.endText)}</span>
              <span class="seg-status">${escapeHtml(seg.statusText)}</span>
            </div>`;
          })
          .join('')
      : `<div class="empty">${
          profile.gpvId < 0
            ? 'Выберите адрес в настройках.'
            : 'Нет данных на сегодня. Обновите график на главном экране.'
        }</div>`;

  const bg = dark ? '#121212' : '#F4F5F7';
  const cardBg = dark ? '#1E1E1E' : '#FFFFFF';
  const textCol = dark ? '#F5F5F5' : '#1A1A1A';
  const subCol = dark ? '#A8A8A8' : '#5F6368';
  const borderCol = dark ? '#2E2E2E' : '#E2E4E8';

  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>${escapeHtml(profileDisplayName(profile))}</title>
<style>
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  body {
    margin: 0; padding: 14px 14px 28px;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
    background: ${bg}; color: ${textCol};
  }
  .header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 8px; }
  .title { font-size: 19px; font-weight: 700; }
  .upd { font-size: 13px; color: ${subCol}; }
  .hint { font-size: 13px; color: ${subCol}; margin-bottom: 10px; }
  .dial-wrap { display: flex; justify-content: center; margin: 4px 0 12px; }
  canvas { width: min(92vw, 390px); height: min(92vw, 390px); touch-action: manipulation; }
  .selected-box {
    background: ${cardBg}; border: 1px solid ${borderCol}; border-radius: 12px;
    padding: 12px 14px; margin-bottom: 14px; min-height: 52px;
    display: flex; align-items: center; gap: 10px;
  }
  .selected-title { font-size: 16px; font-weight: 700; }
  .selected-sub { font-size: 13px; color: ${subCol}; margin-top: 2px; }
  .section-title { font-size: 14px; font-weight: 700; color: ${subCol}; margin: 10px 2px 8px; text-transform: uppercase; letter-spacing: 0.4px; }
  .list { background: ${cardBg}; border: 1px solid ${borderCol}; border-radius: 12px; overflow: hidden; }
  .seg-row {
    display: flex; align-items: center; gap: 10px; padding: 11px 14px;
    border-bottom: 1px solid ${borderCol};
  }
  .seg-row:last-child { border-bottom: none; }
  .dot { width: 11px; height: 11px; border-radius: 50%; flex-shrink: 0; }
  .seg-time { font-size: 15px; font-weight: 600; min-width: 112px; font-variant-numeric: tabular-nums; }
  .seg-status { font-size: 14px; color: ${subCol}; }
  .empty { padding: 16px; font-size: 14px; color: ${subCol}; text-align: center; }
  .legend-wrap { display: flex; justify-content: flex-end; margin: 0 0 12px; }
  .legend-card {
    background: ${cardBg}; border: 1px solid ${borderCol}; border-radius: 10px;
    padding: 7px 10px; display: flex; flex-direction: column; gap: 4px;
  }
  .legend-row { display: flex; align-items: center; gap: 7px; font-size: 12px; color: ${textCol}; }
  .swatch { width: 11px; height: 11px; border-radius: 3px; flex-shrink: 0; }
  .swatch-rim {
    width: 11px; height: 11px; border-radius: 3px; flex-shrink: 0;
    background: linear-gradient(to bottom, ${COLORS.OUTAGE} 0 36%, ${COLORS.POWER_ON} 36% 100%);
  }
</style>
</head>
<body>
  <div class="header">
    <div class="title">${escapeHtml(profileDisplayName(profile))}</div>
    <div class="upd">Обновлено: ${escapeHtml(updated)}</div>
  </div>
  <div class="hint">Нажмите на любую зону циферблата, чтобы увидеть интервал и статус.</div>
  <div class="dial-wrap"><canvas id="dial"></canvas></div>
  <div class="legend-wrap">
    <div class="legend-card">
      <div class="legend-row"><span class="swatch" style="background:${COLORS.POWER_ON}"></span>Свет есть</div>
      <div class="legend-row"><span class="swatch" style="background:${COLORS.POSSIBLE_ON}"></span>Возможно со светом</div>
      <div class="legend-row"><span class="swatch" style="background:${COLORS.POSSIBLE}"></span>Возможно без света</div>
      <div class="legend-row"><span class="swatch" style="background:${COLORS.OUTAGE}"></span>Прогнозируемое отключение</div>
      <div class="legend-row"><span class="swatch" style="background:${COLORS.EXTRA_OUTAGE}"></span>Дополнительное отключение</div>
      <div class="legend-row"><span class="swatch-rim"></span>Было в начале суток</div>
    </div>
  </div>
  <div id="sel" class="selected-box">
    <span id="selDot" class="dot" style="background:${subCol}"></span>
    <div>
      <div id="selTitle" class="selected-title">Нажмите на сектор</div>
      <div id="selSub" class="selected-sub">Покажет непрерывный интервал времени и статус</div>
    </div>
  </div>
  <div class="section-title">Интервалы на сегодня</div>
  <div class="list">${segmentsHtml}</div>
<script>
const D = ${JSON.stringify(payload)};
const canvas = document.getElementById('dial');
const ctx = canvas.getContext('2d');
let activeRange = null;

function colorOf(st) {
  if (st === D.status.EXTRA_OUTAGE) return D.colors.EXTRA_OUTAGE;
  if (st === D.status.OUTAGE) return D.colors.OUTAGE;
  if (st === D.status.POSSIBLE) return D.colors.POSSIBLE;
  if (st === D.status.POSSIBLE_ON) return D.colors.POSSIBLE_ON;
  if (st === D.status.POWER_ON) return D.colors.POWER_ON;
  return D.dark ? D.colors.UNKNOWN_DARK : D.colors.UNKNOWN_LIGHT;
}

function isOutageSide(st) {
  return st === D.status.POSSIBLE || st === D.status.OUTAGE || st === D.status.EXTRA_OUTAGE;
}

function isHardOutage(st) {
  return st === D.status.OUTAGE || st === D.status.EXTRA_OUTAGE;
}

function statusRu(st) {
  if (st === D.status.EXTRA_OUTAGE) return 'дополнительное отключение';
  if (st === D.status.OUTAGE) return 'прогнозируемое отключение';
  if (st === D.status.POSSIBLE) return 'возможно без света';
  if (st === D.status.POSSIBLE_ON) return 'возможно со светом';
  return 'свет есть';
}

function formatDurationRu(slotsCount) {
  const mins = Math.max(0, slotsCount * 30);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return h + ' ч ' + m + ' мин';
  if (h > 0) return h + ' ч';
  return m + ' мин';
}

function slotTime(s) {
  if (s >= 48) return '24:00';
  return String(Math.floor(s / 2) % 24).padStart(2, '0') + ':' + String((s % 2) * 30).padStart(2, '0');
}

function roundRect(x, y, w, h, rad) {
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawArcText(text, cx, cy, radius, textSize) {
  ctx.font = 'bold ' + textSize + 'px -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const total = ctx.measureText(text).width;
  let pos = -total / 2;
  for (const ch of text) {
    const w = ctx.measureText(ch).width;
    const mid = pos + w / 2;
    const theta = -Math.PI / 2 + mid / radius;
    const x = cx + radius * Math.cos(theta);
    const y = cy + radius * Math.sin(theta);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(theta + Math.PI / 2);
    ctx.lineWidth = textSize * 0.25;
    ctx.strokeStyle = D.dark ? D.colors.DIAL_BG_DARK : D.colors.DIAL_BG_LIGHT;
    ctx.strokeText(ch, 0, 0);
    ctx.fillStyle = D.dark ? D.colors.TEXT_DARK : D.colors.TEXT_LIGHT;
    ctx.fillText(ch, 0, 0);
    ctx.restore();
    pos += w;
  }
}

function wrap(text, maxW, maxLines) {
  const words = String(text || '').split(/\\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const cand = cur ? cur + ' ' + w : w;
    if (ctx.measureText(cand).width <= maxW) cur = cand;
    else { if (cur) lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].slice(0, -1) + '…';
    return kept;
  }
  return lines;
}

function render() {
  const dpr = Math.min(window.devicePixelRatio || 2, 3);
  const cssSize = canvas.clientWidth || 340;
  const size = Math.round(cssSize * dpr);
  canvas.width = size;
  canvas.height = size;
  const cx = size / 2, cy = size / 2, r = size / 2 * 0.96;
  const dialBg = D.dark ? D.colors.DIAL_BG_DARK : D.colors.DIAL_BG_LIGHT;

  ctx.clearRect(0, 0, size, size);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = dialBg;
  ctx.fill();

  if (D.mode12) {
    const rings = [
      { rOut: r * 0.74, rIn: r * 0.52, off: 24, label: '12:00–24:00' },
      { rOut: r * 0.49, rIn: r * 0.27, off: 0, label: '00:00–12:00' },
    ];
    for (const rg of rings) {
      for (let k = 0; k < 24; k++) {
        const slot = rg.off + k;
        const a1 = (-90 + k * 15) * Math.PI / 180;
        const a2 = (-90 + (k + 1) * 15 + 0.2) * Math.PI / 180;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, rg.rOut, a1, a2);
        ctx.closePath();
        ctx.fillStyle = colorOf(D.slots[slot]);
        ctx.fill();
        if (activeRange && slot >= activeRange.first && slot <= activeRange.last) {
          ctx.fillStyle = 'rgba(255,255,255,0.28)';
          ctx.fill();
        }
      }
      ctx.beginPath();
      ctx.arc(cx, cy, rg.rIn, 0, Math.PI * 2);
      ctx.fillStyle = dialBg;
      ctx.fill();
      if (D.baselineSlots) {
        const lineW = Math.max(2, r * 0.026);
        const sepW = Math.max(1, r * 0.005);
        const rLine = rg.rOut - lineW / 2;
        const rSep = rg.rOut - lineW - sepW / 2;
        ctx.lineCap = 'butt';
        for (let k = 0; k < 24; k++) {
          const slot = rg.off + k;
          const oldSt = D.baselineSlots[slot];
          const curSt = D.slots[slot];
          if (oldSt < 0 || !isOutageSide(oldSt) || oldSt === curSt) continue;
          const nextSame = k + 1 < 24 && D.baselineSlots[slot + 1] === oldSt && D.slots[slot + 1] !== oldSt;
          const a1 = (-90 + k * 15) * Math.PI / 180;
          const a2 = (-90 + (k + 1) * 15 + (nextSame ? 0.2 : 0)) * Math.PI / 180;
          ctx.beginPath();
          ctx.arc(cx, cy, rSep, a1, a2);
          ctx.lineWidth = sepW;
          ctx.strokeStyle = dialBg;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cx, cy, rLine, a1, a2);
          ctx.lineWidth = lineW;
          ctx.strokeStyle = colorOf(oldSt);
          ctx.stroke();
        }
      }
      drawArcText(rg.label, cx, cy, (rg.rOut + rg.rIn) / 2, r * 0.085);
    }
  } else {
    const rPie = r * 0.74;
    for (let i = 0; i < 48; i++) {
      const a1 = (-90 + i * 7.5) * Math.PI / 180;
      const a2 = (-90 + (i + 1) * 7.5 + 0.15) * Math.PI / 180;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, rPie, a1, a2);
      ctx.closePath();
      ctx.fillStyle = colorOf(D.slots[i]);
      ctx.fill();
      if (activeRange && i >= activeRange.first && i <= activeRange.last) {
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.fill();
      }
    }
    if (D.baselineSlots) {
      const lineW = Math.max(2.5, r * 0.032);
      const sepW = Math.max(1, r * 0.006);
      const rLine = rPie - lineW / 2;
      const rSep = rPie - lineW - sepW / 2;
      ctx.lineCap = 'butt';
      for (let i = 0; i < 48; i++) {
        const oldSt = D.baselineSlots[i];
        const curSt = D.slots[i];
        if (oldSt < 0 || !isOutageSide(oldSt) || oldSt === curSt) continue;
        const nextSame = i + 1 < 48 && D.baselineSlots[i + 1] === oldSt && D.slots[i + 1] !== oldSt;
        const a1 = (-90 + i * 7.5) * Math.PI / 180;
        const a2 = (-90 + (i + 1) * 7.5 + (nextSame ? 0.2 : 0)) * Math.PI / 180;
        ctx.beginPath();
        ctx.arc(cx, cy, rSep, a1, a2);
        ctx.lineWidth = sepW;
        ctx.strokeStyle = dialBg;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, rLine, a1, a2);
        ctx.lineWidth = lineW;
        ctx.strokeStyle = colorOf(oldSt);
        ctx.stroke();
      }
    }
  }

  // Шкала
  const hours = D.mode12 ? 12 : 24;
  const steps = hours * 2;
  ctx.strokeStyle = D.dark ? D.colors.TICK_DARK : D.colors.TICK_LIGHT;
  for (let i = 0; i < steps; i++) {
    const isH = i % 2 === 0;
    const a = (-90 + i * 360 / steps) * Math.PI / 180;
    ctx.lineWidth = isH ? r * 0.03 : r * 0.012;
    const rOut = r * 0.86, rIn = isH ? r * 0.80 : r * 0.83;
    ctx.beginPath();
    ctx.moveTo(cx + rOut * Math.cos(a), cy + rOut * Math.sin(a));
    ctx.lineTo(cx + rIn * Math.cos(a), cy + rIn * Math.sin(a));
    ctx.stroke();
  }
  ctx.font = 'bold ' + (r * 0.10) + 'px -apple-system, sans-serif';
  ctx.fillStyle = D.dark ? D.colors.TEXT_DARK : D.colors.TEXT_LIGHT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let h = 0; h < hours; h++) {
    const a = (-90 + h * 360 / hours) * Math.PI / 180;
    const txt = D.mode12 ? (h === 0 ? '12' : String(h)) : String(h).padStart(2, '0');
    ctx.fillText(txt, cx + r * 0.93 * Math.cos(a), cy + r * 0.93 * Math.sin(a));
  }

  // Стрелка
  if (D.hasDay) {
    const angle = D.mode12
      ? (-90 + (D.dayMinutes % 720) / 720 * 360) * Math.PI / 180
      : (-90 + D.dayMinutes / 1440 * 360) * Math.PI / 180;
    const dx = Math.cos(angle), dy = Math.sin(angle), px = -dy, py = dx;
    const tipLen = r * 0.72, splitLen = r * 0.46, tail = r * 0.11;
    const half = r * 0.028, splitHalf = r * 0.017;
    const haloCol = D.dark ? D.colors.HAND_HALO_DARK : D.colors.HAND_HALO_LIGHT;
    const bodyCol = D.dark ? D.colors.HAND_DARK : D.colors.HAND_LIGHT;
    const tipCol = D.dark ? D.colors.HAND_TIP_DARK : D.colors.HAND_TIP_LIGHT;
    const haloW = r * (D.dark ? 0.028 : 0.024);

    ctx.beginPath();
    ctx.moveTo(cx + dx * tipLen, cy + dy * tipLen);
    ctx.lineTo(cx + dx * splitLen + px * splitHalf, cy + dy * splitLen + py * splitHalf);
    ctx.lineTo(cx + px * half, cy + py * half);
    ctx.lineTo(cx - dx * tail, cy - dy * tail);
    ctx.lineTo(cx - px * half, cy - py * half);
    ctx.lineTo(cx + dx * splitLen - px * splitHalf, cy + dy * splitLen - py * splitHalf);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = haloW;
    ctx.strokeStyle = haloCol;
    ctx.stroke();
    ctx.fillStyle = bodyCol;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(cx + dx * tipLen, cy + dy * tipLen);
    ctx.lineTo(cx + dx * splitLen + px * splitHalf, cy + dy * splitLen + py * splitHalf);
    ctx.lineTo(cx + dx * splitLen - px * splitHalf, cy + dy * splitLen - py * splitHalf);
    ctx.closePath();
    ctx.fillStyle = tipCol;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.044, 0, Math.PI * 2);
    ctx.lineWidth = haloW;
    ctx.strokeStyle = haloCol;
    ctx.stroke();
    ctx.fillStyle = bodyCol;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.017, 0, Math.PI * 2);
    ctx.fillStyle = tipCol;
    ctx.fill();
  }

  // Плашка инфо
  if (D.info.length > 0) {
    let fs = r * (D.info.length > 2 ? 0.072 : 0.08);
    ctx.font = 'bold ' + fs + 'px -apple-system, sans-serif';
    const maxW = r * 0.78;
    const rawW = Math.max(...D.info.map((t) => ctx.measureText(t).width));
    if (rawW > maxW) {
      fs *= maxW / rawW;
      ctx.font = 'bold ' + fs + 'px -apple-system, sans-serif';
    }
    const lineH = fs * 1.18;
    const boxW = Math.max(...D.info.map((t) => ctx.measureText(t).width)) + r * 0.12;
    const boxH = D.info.length * lineH + r * 0.08;
    roundRect(cx - boxW / 2, cy - boxH / 2, boxW, boxH, r * 0.05);
    ctx.fillStyle = D.dark ? D.colors.PLATE_BG_DARK : D.colors.PLATE_BG_LIGHT;
    ctx.fill();
    if (D.dark) {
      ctx.strokeStyle = D.colors.PLATE_STROKE_DARK;
      ctx.lineWidth = r * 0.008;
      ctx.stroke();
    }
    ctx.fillStyle = D.dark ? D.colors.PLATE_TEXT_DARK : D.colors.PLATE_TEXT_LIGHT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const firstY = cy - (D.info.length - 1) * lineH / 2;
    D.info.forEach((line, idx) => ctx.fillText(line, cx, firstY + idx * lineH));
  }

  // Плашки ГАВ/СГАВ
  if (D.badges.length > 0) {
    const gap = r * 0.04, bw = r * 0.70, bh = r * 0.26;
    const total = D.badges.length * bh + (D.badges.length - 1) * gap;
    ctx.font = 'bold ' + (r * 0.16) + 'px -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    D.badges.forEach((txt, idx) => {
      const top = cy - total / 2 + idx * (bh + gap);
      roundRect(cx - bw / 2, top, bw, bh, bh * 0.25);
      ctx.fillStyle = D.colors.BADGE_BG;
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(txt, cx, top + bh / 2);
    });
  }

  // Авария
  if (D.emergency) {
    const side = r * 0.66;
    roundRect(cx - side / 2, cy - side / 2, side, side, side * 0.08);
    ctx.fillStyle = D.colors.EMERGENCY_BG;
    ctx.fill();
    ctx.font = (side * 0.10) + 'px -apple-system, sans-serif';
    const lines = ['АВАРИЯ', 'до ' + D.emergency.finishText, ...wrap(D.emergency.reason, side * 0.86, 4)];
    const lineH = side * 0.13;
    const firstY = cy - (lines.length - 1) * lineH / 2;
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lines.forEach((line, idx) => {
      ctx.font = (idx < 2 ? 'bold ' + (side * 0.125) : (side * 0.098)) + 'px -apple-system, sans-serif';
      ctx.fillText(line, cx, firstY + idx * lineH);
    });
  }

  // Ошибка связи
  if (D.warning) {
    const h = size * 0.08;
    ctx.fillStyle = D.colors.WARNING_BG;
    ctx.fillRect(0, size - h, size, h);
    let fs = size * 0.048;
    ctx.font = 'bold ' + fs + 'px -apple-system, sans-serif';
    const w = ctx.measureText(D.warning).width;
    if (w > size * 0.94) {
      fs *= (size * 0.94) / w;
      ctx.font = 'bold ' + fs + 'px -apple-system, sans-serif';
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(D.warning, cx, size - h / 2);
  }
}

function selectSlot(slot) {
  if (!D.hasDay || D.gpvId < 0 || slot < 0 || slot >= 48) return;
  const st = D.slots[slot];
  let first = slot, last = slot;
  while (first > 0 && D.slots[first - 1] === st) first--;
  while (last < 47 && D.slots[last + 1] === st) last++;
  activeRange = { first, last };
  const shortDur = formatDurationRu(last - first + 1);
  let sub = D.gpvName + ': ' + statusRu(st) + ' (' + shortDur + ')';
  if (isHardOutage(st)) {
    let hardFirst = first, hardLast = last;
    while (hardFirst > 0 && isHardOutage(D.slots[hardFirst - 1])) hardFirst--;
    while (hardLast < 47 && isHardOutage(D.slots[hardLast + 1])) hardLast++;
    let fullFirst = hardFirst, fullLast = hardLast;
    while (fullFirst > 0 && isOutageSide(D.slots[fullFirst - 1])) fullFirst--;
    while (fullLast < 47 && isOutageSide(D.slots[fullLast + 1])) fullLast++;
    if (hardFirst !== first || hardLast !== last) {
      const hardDur = formatDurationRu(hardLast - hardFirst + 1);
      const hardLabel = st === D.status.EXTRA_OUTAGE ? 'С прогнозируемым' : 'С дополнительным';
      sub += ' · ' + hardLabel + ': с ' + slotTime(hardFirst) + ' по ' + slotTime(hardLast + 1) + ' (' + hardDur + ')';
    }
    if (fullFirst !== hardFirst || fullLast !== hardLast) {
      const fullDur = formatDurationRu(fullLast - fullFirst + 1);
      sub += ' · Всего возможно без света: с ' + slotTime(fullFirst) + ' по ' + slotTime(fullLast + 1) + ' (' + fullDur + ')';
    }
  } else if (st === D.status.POSSIBLE || st === D.status.POSSIBLE_ON || st === D.status.POWER_ON) {
    const sameSide = (v) =>
      st === D.status.POSSIBLE
        ? isOutageSide(v)
        : (v === D.status.POWER_ON || v === D.status.POSSIBLE_ON);
    let fullFirst = first, fullLast = last;
    while (fullFirst > 0 && sameSide(D.slots[fullFirst - 1])) fullFirst--;
    while (fullLast < 47 && sameSide(D.slots[fullLast + 1])) fullLast++;
    if (fullFirst !== first || fullLast !== last) {
      const fullDur = formatDurationRu(fullLast - fullFirst + 1);
      const label = st === D.status.POSSIBLE ? 'Возможно отключение' : 'Свет возможно есть';
      sub += ' · ' + label + ' с ' + slotTime(fullFirst) + ' по ' + slotTime(fullLast + 1) + ' (' + fullDur + ')';
    }
  }
  document.getElementById('selDot').style.background = colorOf(st);
  document.getElementById('selTitle').textContent = slotTime(first) + ' – ' + slotTime(last + 1) + ' (' + shortDur + ')';
  document.getElementById('selSub').textContent = sub;
  render();
}

canvas.addEventListener('click', (ev) => {
  const rect = canvas.getBoundingClientRect();
  const s = Math.min(rect.width, rect.height);
  const dx = ev.clientX - (rect.left + rect.width / 2);
  const dy = ev.clientY - (rect.top + rect.height / 2);
  const dist = Math.hypot(dx, dy);
  const rr = s / 2 * 0.96;
  let deg = Math.atan2(dx, -dy) * 180 / Math.PI;
  if (deg < 0) deg += 360;
  if (D.mode12) {
    if (dist >= 0.27 * rr && dist <= 0.74 * rr) {
      const k = Math.min(23, Math.max(0, Math.floor(deg / 15)));
      selectSlot(dist >= 0.52 * rr ? 24 + k : k);
    }
  } else if (dist <= s / 2) {
    selectSlot(Math.min(47, Math.max(0, Math.floor(deg / 7.5))));
  }
});

document.querySelectorAll('.seg-row').forEach((el) => {
  el.addEventListener('click', () => selectSlot(Number(el.dataset.slot)));
});

render();
window.addEventListener('resize', render);
</script>
</body>
</html>`;
}

async function presentInteractiveDial(state, profile, days, nowMs) {
  const html = buildInteractiveDialHtml(state, profile, days, nowMs);
  const wv = new WebView();
  await wv.loadHTML(html);
  await wv.present(false);
}

module.exports = {
  buildInteractiveDialHtml,
  presentInteractiveDial,
};

  },

  './ui': function(require, module, exports) {
'use strict';

const {
  SCRIPT_VERSION,
  SCRIPT_BUILD,
  THEME_OPTIONS,
  INTERVAL_OPTIONS,
  SOUND_OPTIONS,
  COLORS,
  PowerStatus,
} = require('./constants');
const {
  currentDay,
  slotAt,
  slotSegment,
  badgesFor,
  infoLines,
  warningText,
  needsScheduleRefresh,
  updatedText,
  profileDisplayName,
  themeLabel,
  soundLabel,
  statusTitleRu,
  kyivTime,
} = require('./logic');
const {
  createEmptyProfile,
  getFileManager,
  saveState,
  getActiveProfile,
  setActiveProfile,
  upsertProfile,
  deleteProfile,
  loadDaysFromState,
  loadBaselineDayFromState,
  getCurrentEmergency,
  isDarkAppearance,
} = require('./storage');
const {
  fetchCities,
  fetchStreets,
  fetchHouses,
  fetchAddressQueues,
  refreshEmergency,
  refreshSchedule,
  fetchRemoteScriptUpdate,
} = require('./api');
const { renderDialImage } = require('./render');
const { notifyScheduleChanged, sendTestNotification } = require('./notifications');
const { buildWidget } = require('./widget');
const { presentInteractiveDial } = require('./interactiveDial');

async function showMessage(title, message) {
  const a = new Alert();
  a.title = title;
  if (message) a.message = message;
  a.addAction('OK');
  await a.presentAlert();
}

async function promptText(title, message, initialValue, placeholder) {
  const a = new Alert();
  a.title = title;
  if (message) a.message = message;
  a.addTextField(placeholder || '', initialValue || '');
  a.addAction('OK');
  a.addCancelAction('Отмена');
  const idx = await a.presentAlert();
  if (idx === -1) return null;
  return a.textFieldValue(0);
}

async function pickFromOptions(title, options, currentKey) {
  const a = new Alert();
  a.title = title;
  for (const opt of options) {
    const mark = opt.key === currentKey ? '✓ ' : '';
    a.addAction(`${mark}${opt.label}`);
  }
  a.addCancelAction('Отмена');
  const idx = await a.presentSheet();
  if (idx < 0 || idx >= options.length) return null;
  return options[idx];
}

// Поиск по большому списку (города / улицы / дома) через нативный UITable
async function pickNamedItem(title, items, selectedId) {
  let query = '';
  let picked = null;
  const MAX_VISIBLE = 150;

  const table = new UITable();
  table.showSeparators = true;

  function filteredItems() {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    const prefix = [];
    const contains = [];
    for (const it of items) {
      const lower = it.name.toLowerCase();
      if (lower.startsWith(q)) prefix.push(it);
      else if (lower.includes(q)) contains.push(it);
    }
    return prefix.concat(contains);
  }

  function rebuild() {
    table.removeAllRows();

    const searchRow = new UITableRow();
    searchRow.height = 50;
    searchRow.dismissOnSelect = false;
    const label = query.trim()
      ? `🔍 Поиск: «${query.trim()}» (изменить)`
      : `🔍 Поиск по списку «${title}»…`;
    const cell = searchRow.addText(label);
    cell.titleFont = Font.semiboldSystemFont(15);
    cell.titleColor = new Color(COLORS.ACCENT);
    searchRow.onSelect = async () => {
      const val = await promptText(title, 'Введите начало или часть названия', query, 'Поиск…');
      if (val !== null) {
        query = val;
        rebuild();
        table.reload();
      }
    };
    table.addRow(searchRow);

    if (query.trim()) {
      const clearRow = new UITableRow();
      clearRow.height = 42;
      clearRow.dismissOnSelect = false;
      const c = clearRow.addText('✕ Сбросить поиск');
      c.titleFont = Font.systemFont(14);
      c.titleColor = new Color(COLORS.OUTAGE);
      clearRow.onSelect = () => {
        query = '';
        rebuild();
        table.reload();
      };
      table.addRow(clearRow);
    }

    const list = filteredItems();
    if (list.length === 0) {
      const emptyRow = new UITableRow();
      emptyRow.height = 48;
      emptyRow.addText('Ничего не найдено');
      table.addRow(emptyRow);
      return;
    }

    const slice = list.slice(0, MAX_VISIBLE);
    for (const item of slice) {
      const row = new UITableRow();
      row.height = 46;
      row.dismissOnSelect = true;
      const prefix = item.id === selectedId ? '✓ ' : '';
      const t = row.addText(`${prefix}${item.name}`);
      t.titleFont =
        item.id === selectedId ? Font.boldSystemFont(15) : Font.systemFont(15);
      row.onSelect = () => {
        picked = item;
      };
      table.addRow(row);
    }

    if (list.length > MAX_VISIBLE) {
      const moreRow = new UITableRow();
      moreRow.height = 44;
      const m = moreRow.addText(
        `Показано ${MAX_VISIBLE} из ${list.length} — введите текст в поиск`
      );
      m.titleFont = Font.systemFont(12);
      m.titleColor = Color.gray();
      table.addRow(moreRow);
    }
  }

  rebuild();
  await table.present(false);
  return picked;
}

async function checkAndInstallUpdate() {
  try {
    const remote = await fetchRemoteScriptUpdate();
    if (remote.build <= SCRIPT_BUILD) {
      await showMessage(
        'Обновление скрипта',
        `Установлена последняя версия ${SCRIPT_VERSION} (сборка ${SCRIPT_BUILD}).`
      );
      return;
    }
    const confirm = new Alert();
    confirm.title = `Доступна версия ${remote.version} (сборка ${remote.build})`;
    confirm.message = `Текущая версия: ${SCRIPT_VERSION} (сборка ${SCRIPT_BUILD}). Обновить скрипт сейчас?`;
    confirm.addAction('Обновить');
    confirm.addCancelAction('Отмена');
    const choice = await confirm.presentAlert();
    if (choice !== 0) return;

    let fm = getFileManager();
    let scriptFile = fm.joinPath(fm.documentsDirectory(), `${Script.name()}.js`);
    if (!fm.fileExists(scriptFile)) {
      const localFm = FileManager.local();
      const localPath = localFm.joinPath(localFm.documentsDirectory(), `${Script.name()}.js`);
      if (localFm.fileExists(localPath)) {
        fm = localFm;
        scriptFile = localPath;
      }
    }
    fm.writeString(scriptFile, remote.code);
    await showMessage(
      'Скрипт обновлён',
      `Версия ${remote.version} (сборка ${remote.build}) установлена. Перезапустите скрипт.`
    );
  } catch (e) {
    await showMessage('Ошибка проверки обновлений', String(e && e.message ? e.message : e));
  }
}

async function previewWidgetMenu(state, profile) {
  const opt = await pickFromOptions(
    'Предпросмотр виджета',
    [
      { key: 'small', label: 'Малый (2×2)' },
      { key: 'medium', label: 'Средний (4×2 · циферблат + статус)' },
      { key: 'large', label: 'Большой (4×4)' },
    ],
    null
  );
  if (!opt) return;
  const days = loadDaysFromState(state);
  const w = buildWidget(state, profile, days, Date.now(), { family: opt.key });
  if (opt.key === 'small') await w.presentSmall();
  else if (opt.key === 'medium') await w.presentMedium();
  else await w.presentLarge();
}

// Экран настроек профиля, адреса, темы, интервала, звука и обновлений
async function runSettingsFlow(state, startAsNew) {
  let editing = startAsNew
    ? createEmptyProfile(getActiveProfile(state))
    : Object.assign({}, getActiveProfile(state));
  let isNew = Boolean(startAsNew);
  let cachedCities = null;

  let nextAction = 'stay';
  while (nextAction === 'stay') {
    let pendingModal = null;
    const table = new UITable();
    table.showSeparators = true;

    function addSection(text) {
      const r = new UITableRow();
      r.isHeader = true;
      r.height = 34;
      const c = r.addText(text);
      c.titleFont = Font.boldSystemFont(13);
      c.titleColor = Color.gray();
      table.addRow(r);
    }

    function addItem(title, subtitle, onSelect, opts) {
      const r = new UITableRow();
      r.height = subtitle ? 56 : 46;
      r.dismissOnSelect = Boolean(opts && opts.dismiss);
      const cell = r.addText(title, subtitle || '');
      cell.titleFont = (opts && opts.bold) ? Font.boldSystemFont(15) : Font.systemFont(15);
      if (opts && opts.color) cell.titleColor = new Color(opts.color);
      if (subtitle) {
        cell.subtitleFont = Font.systemFont(12);
        cell.subtitleColor = Color.gray();
      }
      if (onSelect) r.onSelect = onSelect;
      table.addRow(r);
    }

    // --- Профили ---
    addSection('ПРОФИЛЬ АДРЕСА');
    addItem(
      isNew ? 'Редактируется: Новый профиль' : `Профиль: ${profileDisplayName(editing)}`,
      state.profiles.length > 1 ? 'Нажмите, чтобы переключить редактируемый профиль' : 'Единственный профиль',
      () => {
        pendingModal = 'switchProfile';
      },
      { dismiss: true, bold: true }
    );
    addItem(
      'Название профиля',
      editing.name ? editing.name : 'Не задано (напр. Дом, Работа)',
      () => {
        pendingModal = 'editName';
      },
      { dismiss: true }
    );
    addItem(
      '+ Новый профиль',
      null,
      () => {
        pendingModal = 'newProfile';
      },
      { dismiss: true, color: COLORS.ACCENT }
    );
    if (isNew || state.profiles.length > 1) {
      addItem(
        isNew ? 'Отменить создание профиля' : 'Удалить текущий профиль',
        null,
        () => {
          pendingModal = 'deleteProfile';
        },
        { dismiss: true, color: COLORS.OUTAGE }
      );
    }

    // --- Адрес ---
    addSection('АДРЕС (НИКОЛАЕВ · МИКОЛАЇВОБЛЕНЕРГО)');
    const addrSubtitle =
      editing.houseId >= 0
        ? `ГПВ ${editing.gpvName || '—'} · ГАВ ${editing.gavName || '—'}`
        : 'ГПВ и ГАВ определяются автоматически по дому';
    addItem(
      editing.houseLabel ? `Адрес: ${editing.houseLabel}` : 'Выбрать адрес (город → улица → дом)',
      addrSubtitle,
      () => {
        pendingModal = 'pickAddress';
      },
      { dismiss: true, bold: true, color: COLORS.ACCENT }
    );
    if (editing.houseId >= 0) {
      addItem(
        'Сбросить адрес',
        null,
        () => {
          pendingModal = 'clearAddress';
        },
        { dismiss: true, color: COLORS.OUTAGE }
      );
    }

    // --- Отображение и обновление ---
    addSection('ОТОБРАЖЕНИЕ И ОБНОВЛЕНИЕ');
    addItem(
      'Шкала циферблата',
      editing.mode12 ? '12 часов (два кольца: 00–12 и 12–24)' : '24 часа (одно кольцо)',
      () => {
        pendingModal = 'pickMode';
      },
      { dismiss: true }
    );
    addItem(
      'Тема оформления',
      themeLabel(editing.theme),
      () => {
        pendingModal = 'pickTheme';
      },
      { dismiss: true }
    );
    addItem(
      'Интервал обновления виджета',
      `Каждые ${editing.intervalMin} мин (по расписанию iOS)`,
      () => {
        pendingModal = 'pickInterval';
      },
      { dismiss: true }
    );

    // --- Звук уведомлений ---
    addSection('ЗВУК ПРИ ИЗМЕНЕНИИ ГРАФИКА');
    addItem(
      'Уведомление со звуком',
      state.soundEnabled ? 'Включено (при смене графика в течение суток)' : 'Выключено',
      () => {
        pendingModal = 'toggleSound';
      },
      { dismiss: true }
    );
    if (state.soundEnabled) {
      addItem(
        'Мелодия уведомления',
        soundLabel(state.soundName),
        () => {
          pendingModal = 'pickSound';
        },
        { dismiss: true }
      );
      addItem(
        '🔊 Тест уведомления',
        'Отправить проверочное уведомление с выбранной мелодией',
        () => {
          pendingModal = 'testSound';
        },
        { dismiss: true, color: COLORS.ACCENT }
      );
    }

    // --- Обновление и сохранение ---
    addSection('СКРИПТ');
    addItem(
      `Версия ${SCRIPT_VERSION} (сборка ${SCRIPT_BUILD})`,
      'Нажмите, чтобы проверить обновления на GitHub',
      () => {
        pendingModal = 'checkUpdate';
      },
      { dismiss: true }
    );
    addItem(
      '💾 Сохранить и вернуться',
      null,
      () => {
        pendingModal = 'saveAndExit';
      },
      { dismiss: true, bold: true, color: COLORS.POWER_ON }
    );

    await table.present(false);

    // Пользователь нажал «Готово» — сохраняем текущие правки если профиль не пустой новый
    if (!pendingModal) {
      if (!isNew || editing.houseId >= 0 || editing.name.trim()) {
        upsertProfile(state, editing, true);
      }
      return;
    }

    if (pendingModal === 'saveAndExit') {
      const saved = upsertProfile(state, editing, true);
      if (needsScheduleRefresh(state, loadDaysFromState(state), Date.now(), saved)) {
        await refreshSchedule(state, { attempts: 2, profile: saved });
      } else {
        await refreshEmergency(state, saved.houseId);
      }
      return;
    }

    if (pendingModal === 'switchProfile') {
      const options = state.profiles.map((p) => ({
        key: p.id,
        label: profileDisplayName(p),
      }));
      const picked = await pickFromOptions('Выберите профиль', options, isNew ? '' : editing.id);
      if (picked) {
        const found = state.profiles.find((p) => p.id === picked.key);
        if (found) {
          editing = Object.assign({}, found);
          isNew = false;
        }
      }
    } else if (pendingModal === 'editName') {
      const val = await promptText(
        'Название профиля',
        'Например: Дом, Работа, Родители',
        editing.name,
        'Название профиля'
      );
      if (val !== null) {
        editing.name = val.trim();
        if (!isNew) upsertProfile(state, editing, true);
      }
    } else if (pendingModal === 'newProfile') {
      editing = createEmptyProfile(editing);
      isNew = true;
    } else if (pendingModal === 'deleteProfile') {
      if (isNew) {
        editing = Object.assign({}, getActiveProfile(state));
        isNew = false;
      } else if (state.profiles.length > 1) {
        const a = new Alert();
        a.title = 'Удалить профиль?';
        a.message = `Профиль «${profileDisplayName(editing)}» будет удалён.`;
        a.addDestructiveAction('Удалить');
        a.addCancelAction('Отмена');
        if ((await a.presentAlert()) === 0) {
          const next = deleteProfile(state, editing.id);
          editing = Object.assign({}, next);
          isNew = false;
        }
      }
    } else if (pendingModal === 'pickAddress') {
      try {
        if (!cachedCities) cachedCities = await fetchCities();
        const city = await pickNamedItem('Населённый пункт', cachedCities, editing.cityId);
        if (!city) continue;
        const streets = await fetchStreets(city.id);
        const street = await pickNamedItem('Улица', streets, editing.streetId);
        if (!street) continue;
        const houses = await fetchHouses(street.id);
        const house = await pickNamedItem('Дом', houses, editing.houseId);
        if (!house) continue;

        const queues = await fetchAddressQueues(house.id);
        editing.cityId = city.id;
        editing.streetId = street.id;
        editing.houseId = house.id;
        editing.houseLabel = `${street.name}, ${house.name}`;
        editing.gpvId = queues.gpvId;
        editing.gpvName = queues.gpvName;
        editing.gavId = queues.gavId;
        editing.gavName = queues.gavName;
        const saved = upsertProfile(state, editing, true);
        isNew = false;
        await refreshEmergency(state, saved.houseId);
        await showMessage(
          'Адрес сохранён',
          `${editing.houseLabel}\nГПВ ${editing.gpvName || '—'} · ГАВ ${editing.gavName || '—'}`
        );
      } catch (e) {
        await showMessage(
          'Не удалось загрузить адрес',
          'Проверьте подключение к интернету и попробуйте ещё раз.\n' +
            String(e && e.message ? e.message : e)
        );
      }
    } else if (pendingModal === 'clearAddress') {
      editing.cityId = -1;
      editing.streetId = -1;
      editing.houseId = -1;
      editing.houseLabel = '';
      editing.gpvId = -1;
      editing.gpvName = '';
      editing.gavId = -1;
      editing.gavName = '';
      if (!isNew) upsertProfile(state, editing, true);
    } else if (pendingModal === 'pickMode') {
      const picked = await pickFromOptions(
        'Шкала циферблата',
        [
          { key: '24', label: '24 часа (одно кольцо)' },
          { key: '12', label: '12 часов (два кольца: 00–12 и 12–24)' },
        ],
        editing.mode12 ? '12' : '24'
      );
      if (picked) {
        editing.mode12 = picked.key === '12';
        if (!isNew) upsertProfile(state, editing, true);
      }
    } else if (pendingModal === 'pickTheme') {
      const picked = await pickFromOptions('Тема оформления', THEME_OPTIONS, editing.theme);
      if (picked) {
        editing.theme = picked.key;
        if (!isNew) upsertProfile(state, editing, true);
      }
    } else if (pendingModal === 'pickInterval') {
      const picked = await pickFromOptions(
        'Интервал обновления виджета',
        INTERVAL_OPTIONS.map((m) => ({ key: String(m), label: `${m} минут` })),
        String(editing.intervalMin)
      );
      if (picked) {
        editing.intervalMin = Number(picked.key);
        if (!isNew) upsertProfile(state, editing, true);
      }
    } else if (pendingModal === 'toggleSound') {
      state.soundEnabled = !state.soundEnabled;
      saveState(state);
    } else if (pendingModal === 'pickSound') {
      const picked = await pickFromOptions(
        'Мелодия уведомления',
        SOUND_OPTIONS,
        state.soundName || 'default'
      );
      if (picked) {
        state.soundName = picked.key;
        saveState(state);
      }
    } else if (pendingModal === 'testSound') {
      await sendTestNotification(state.soundName);
      await showMessage(
        'Уведомление отправлено',
        'Если уведомление не пришло, проверьте разрешения Scriptable в Настройках iOS → Уведомления.'
      );
    } else if (pendingModal === 'checkUpdate') {
      await checkAndInstallUpdate();
    }
  }
}

// Главный интерактивный цикл приложения при запуске скрипта вручную / по тапу на виджет
async function runApp(state, initialProfileId) {
  if (initialProfileId) {
    const exists = state.profiles.some((p) => p.id === initialProfileId);
    if (exists) setActiveProfile(state, initialProfileId);
  }

  // При открытии приложения обновляем, если данных нет, прошлый запрос упал или кэш устарел
  const initialProfile = getActiveProfile(state);
  if (needsScheduleRefresh(state, loadDaysFromState(state), Date.now(), initialProfile)) {
    await refreshSchedule(state, { attempts: 1, profile: initialProfile });
  }

  while (true) {
    const profile = getActiveProfile(state);
    const nowMs = Date.now();
    const days = loadDaysFromState(state);
    const day = currentDay(days, nowMs);
    const emergency = getCurrentEmergency(state, nowMs, profile.houseId);
    const badges = badgesFor(day, nowMs, profile);
    const warning = warningText(
      state.failed,
      state.fetchedAt,
      state.emergencyFailed,
      profile.houseId >= 0
    );
    const updated = updatedText(state.fetchedAt);
    const dark = isDarkAppearance(profile.theme);
    const info = infoLines(state.profiles, profile, false);

    const dialImg = renderDialImage({
      size: 680,
      day,
      baselineDay: loadBaselineDayFromState(state, nowMs),
      gpvId: profile.gpvId,
      nowMs,
      badges,
      warning,
      emergency,
      info,
      mode12: profile.mode12,
      dark,
    });

    let action = null;
    const table = new UITable();
    table.showSeparators = true;

    // 1. Панель профилей (если их > 1, можно быстро переключаться или добавить)
    const profRow = new UITableRow();
    profRow.height = 50;
    profRow.dismissOnSelect = true;
    const profSub =
      profile.houseLabel
        ? `${profile.houseLabel} · ГПВ ${profile.gpvName || '—'} · ГАВ ${profile.gavName || '—'}`
        : 'Адрес не выбран — откройте настройки';
    const pCell = profRow.addText(
      state.profiles.length > 1
        ? `📍 ${profileDisplayName(profile)} ▾`
        : `📍 ${profileDisplayName(profile)}`,
      profSub
    );
    pCell.titleFont = Font.boldSystemFont(16);
    pCell.subtitleFont = Font.systemFont(12);
    pCell.subtitleColor = Color.gray();
    profRow.onSelect = () => {
      action = state.profiles.length > 1 ? 'switchProfile' : 'settings';
    };
    table.addRow(profRow);

    // 2. Циферблат (тап открывает полноэкранный интерактивный циферблат с тапом по секторам)
    const dialRow = new UITableRow();
    dialRow.height = 330;
    dialRow.dismissOnSelect = true;
    const imgCell = dialRow.addImage(dialImg);
    imgCell.centerAligned();
    dialRow.onSelect = () => {
      action = 'interactiveDial';
    };
    table.addRow(dialRow);

    // 3. Строка текущего статуса
    const statusRow = new UITableRow();
    statusRow.height = 54;
    statusRow.dismissOnSelect = true;
    let stTitle = 'Нажмите на циферблат для просмотра интервалов';
    let stColor = null;
    if (emergency) {
      stTitle = `🚨 АВАРИЯ до ${kyivTime(emergency.finishMs)} · ${emergency.reason}`;
      stColor = COLORS.EMERGENCY_BG;
    } else if (day && profile.gpvId >= 0) {
      const seg = slotSegment(day, profile.gpvId, slotAt(nowMs));
      const dot =
        seg.status === PowerStatus.EXTRA_OUTAGE
          ? '🔴'
          : seg.status === PowerStatus.OUTAGE
            ? '🩷'
            : seg.status === PowerStatus.POSSIBLE
              ? '🟡'
              : seg.status === PowerStatus.POSSIBLE_ON
                ? '⚪'
                : '🟢';
      stTitle = `${dot} Сейчас: ${statusTitleRu(seg.status)} (${seg.startText} – ${seg.endText})`;
    } else if (profile.gpvId < 0) {
      stTitle = 'Выберите адрес в настройках';
    } else {
      stTitle = 'Нет данных на сегодня — нажмите «Обновить»';
    }
    const stSub = warning
      ? warning
      : `Обновлено: ${updated} · Нажмите для интерактивного циферблата`;
    const stCell = statusRow.addText(stTitle, stSub);
    stCell.titleFont = Font.semiboldSystemFont(14);
    if (stColor) stCell.titleColor = new Color(stColor);
    stCell.subtitleFont = Font.systemFont(12);
    stCell.subtitleColor = warning ? new Color(COLORS.WARNING_BG) : Color.gray();
    statusRow.onSelect = () => {
      action = 'interactiveDial';
    };
    table.addRow(statusRow);

    // 4. Основные действия
    const actions = [
      { key: 'refresh', title: '↻ Обновить сейчас', sub: null, color: COLORS.ACCENT },
      { key: 'interactiveDial', title: '🕒 Интерактивный циферблат и интервалы', sub: null },
      { key: 'settings', title: '⚙️ Настройки профиля и звука', sub: null },
      { key: 'newProfile', title: '+ Добавить профиль адреса', sub: null },
      { key: 'preview', title: '📱 Предпросмотр виджетов (S / M / L)', sub: null },
    ];
    for (const item of actions) {
      const r = new UITableRow();
      r.height = 46;
      r.dismissOnSelect = true;
      const c = r.addText(item.title, item.sub || '');
      c.titleFont = Font.systemFont(15);
      if (item.color) c.titleColor = new Color(item.color);
      r.onSelect = () => {
        action = item.key;
      };
      table.addRow(r);
    }

    await table.present(false);
    if (!action) break;

    if (action === 'refresh') {
      const res = await refreshSchedule(state, { attempts: 2, profile });
      if (res.ok && res.changed) {
        await notifyScheduleChanged(state, profile, res.newDays, res.nowMs);
      } else if (!res.ok) {
        await showMessage('Нет связи с сайтом', 'Не удалось загрузить актуальный график.');
      }
    } else if (action === 'interactiveDial') {
      await presentInteractiveDial(state, profile, loadDaysFromState(state), Date.now());
    } else if (action === 'settings') {
      await runSettingsFlow(state, false);
    } else if (action === 'newProfile') {
      await runSettingsFlow(state, true);
    } else if (action === 'preview') {
      await previewWidgetMenu(state, profile);
    } else if (action === 'switchProfile') {
      const options = state.profiles.map((p) => ({
        key: p.id,
        label: profileDisplayName(p),
      }));
      const picked = await pickFromOptions('Переключить профиль', options, profile.id);
      if (picked && picked.key !== profile.id) {
        const chosen = setActiveProfile(state, picked.key);
        if (needsScheduleRefresh(state, loadDaysFromState(state), Date.now(), chosen)) {
          await refreshSchedule(state, { attempts: 1, profile: chosen });
        } else {
          await refreshEmergency(state, chosen.houseId);
        }
      }
    }
  }
}

module.exports = {
  runApp,
  runSettingsFlow,
};

  },

  './main': function(require, module, exports) {
'use strict';

const { resolveProfile } = require('./logic');
const { loadState, loadDaysFromState } = require('./storage');
const { refreshSchedule } = require('./api');
const { notifyScheduleChanged } = require('./notifications');
const { buildWidget } = require('./widget');
const { runApp } = require('./ui');

async function main() {
  const state = await loadState();

  if (config.runsInWidget) {
    const param = String(args.widgetParameter || '').trim();
    const profile = resolveProfile(state.profiles, state.activeProfileId, param);
    const pinnedByParam = Boolean(param);

    // Обновляем график и аварии (быстрая 1 попытка, чтобы уложиться в таймаут WidgetKit)
    const res = await refreshSchedule(state, { attempts: 1, profile });
    if (res.ok && res.changed) {
      await notifyScheduleChanged(state, profile, res.newDays, res.nowMs);
    }

    const days = res.ok ? res.newDays : loadDaysFromState(state);
    const widget = buildWidget(state, profile, days, Date.now(), {
      family: config.widgetFamily || 'small',
      pinnedByParam,
    });
    Script.setWidget(widget);
    Script.complete();
    return;
  }

  // Запуск в приложении Scriptable (вручную, по тапу на виджет или из Быстрых команд)
  const queryProfile =
    args && args.queryParameters && args.queryParameters.profile
      ? String(args.queryParameters.profile)
      : null;

  // Если запущено из Shortcuts с параметром ?action=refresh или текстом "refresh" — тихо обновляем
  const queryAction =
    args && args.queryParameters && args.queryParameters.action
      ? String(args.queryParameters.action).trim().toLowerCase()
      : null;
  const shortcutParam =
    args && args.shortcutParameter
      ? String(args.shortcutParameter).trim().toLowerCase()
      : '';
  if (queryAction === 'refresh' || shortcutParam === 'refresh') {
    const profile = resolveProfile(state.profiles, state.activeProfileId, queryProfile);
    const res = await refreshSchedule(state, { attempts: 2, profile });
    if (res.ok && res.changed) {
      await notifyScheduleChanged(state, profile, res.newDays, res.nowMs);
    }
    Script.complete();
    return;
  }

  await runApp(state, queryProfile);
  Script.complete();
}

main().catch(async (err) => {
  try {
    if (config.runsInWidget) {
      const w = new ListWidget();
      const t = w.addText('Ошибка виджета Энергия');
      t.font = Font.boldSystemFont(12);
      const sub = w.addText(String(err && err.message ? err.message : err));
      sub.font = Font.systemFont(10);
      Script.setWidget(w);
    } else {
      const a = new Alert();
      a.title = 'Ошибка';
      a.message = String(err && err.stack ? err.stack : err);
      a.addAction('OK');
      await a.presentAlert();
    }
  } catch (_) {
    // ничего
  }
  Script.complete();
});

  }
  };

  const __cache = {};
  function __require(id) {
    const key = id.replace(/\.js$/, '');
    if (__cache[key]) return __cache[key].exports;
    const factory = __modules[key];
    if (!factory) throw new Error('Module not found: ' + id);
    const mod = { exports: {} };
    __cache[key] = mod;
    factory(__require, mod, mod.exports);
    return mod.exports;
  }

  __require('./main');
})();
