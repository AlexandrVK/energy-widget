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
