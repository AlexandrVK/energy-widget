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
