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
