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
