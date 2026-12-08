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
