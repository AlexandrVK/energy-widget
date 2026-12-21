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
