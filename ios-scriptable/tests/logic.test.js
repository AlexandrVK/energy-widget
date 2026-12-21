'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { PowerStatus, SLOTS, SGAV_IDS, SCRIPT_BUILD } = require('../src/constants');
const logic = require('../src/logic');
const render = require('../src/render');
const { buildInteractiveDialHtml } = require('../src/interactiveDial');

test('Kyiv timezone formatting and DST-safe wall clock conversion', () => {
  // Зима: 2026-01-15 10:05 UTC == 12:05 Kyiv (UTC+2)
  const winterMs = Date.UTC(2026, 0, 15, 10, 5, 0);
  assert.equal(logic.kyivTime(winterMs), '12:05');
  assert.equal(logic.kyivDateKey(winterMs), '2026-01-15');
  assert.equal(logic.slotAt(winterMs), 24); // 12:00..12:30

  // Лето: 2026-07-15 10:05 UTC == 13:05 Kyiv (UTC+3)
  const summerMs = Date.UTC(2026, 6, 15, 10, 5, 0);
  assert.equal(logic.kyivTime(summerMs), '13:05');
  assert.equal(logic.slotAt(summerMs), 26); // 13:00..13:30

  // Проверка диапазона суток (вчера 00:00 — сегодня 23:59:59) в зимнее время
  const rangeW = logic.kyivRangeSeconds(winterMs);
  assert.equal(rangeW.from, Math.floor(Date.UTC(2026, 0, 13, 22, 0, 0) / 1000));
  assert.equal(rangeW.to, Math.floor(Date.UTC(2026, 0, 15, 22, 0, 0) / 1000) - 1);

  // Проверка диапазона суток в летнее время (UTC+3)
  const rangeS = logic.kyivRangeSeconds(summerMs);
  assert.equal(rangeS.from, Math.floor(Date.UTC(2026, 6, 13, 21, 0, 0) / 1000));
  assert.equal(rangeS.to, Math.floor(Date.UTC(2026, 6, 15, 21, 0, 0) / 1000) - 1);
});

test('parseDays parses slots and respects EXTRA_OUTAGE > OUTAGE > POSSIBLE > POSSIBLE_ON > POWER_ON precedence', () => {
  const sample = JSON.stringify([
    {
      from: '2026-01-14T22:00:00Z',
      to: '2026-01-15T22:00:00Z',
      series: [
        { outage_queue_id: 21, time_series_id: 1, type: 'POSSIBLE_OUTAGE' },
        { outage_queue_id: 21, time_series_id: 1, type: 'PROBABLY_OFF' },
        { outage_queue_id: 21, time_series_id: 1, type: 'OFF' },
        { outage_queue_id: 21, time_series_id: 2, type: 'PROBABLY_OFF' },
        { outage_queue_id: 21, time_series_id: 2, type: 'POSSIBLE_OUTAGE' },
        { outage_queue_id: 21, time_series_id: 3, type: 'OFF' },
        { outage_queue_id: 21, time_series_id: 3, type: 'SURE_OFF' },
        { outage_queue_id: 21, time_series_id: 4, type: 'POSSIBLE_OUTAGE' },
        { outage_queue_id: 21, time_series_id: 5, type: 'UNKNOWN_TYPE' },
        { outage_queue_id: 21, time_series_id: 99, type: 'OFF' },
      ],
    },
  ]);

  const days = logic.parseDays(sample);
  assert.equal(days.length, 1);
  const day = logic.currentDay(days, Date.UTC(2026, 0, 15, 10, 0, 0));
  assert.ok(day);

  assert.equal(logic.statusAt(day, 21, 0), PowerStatus.OUTAGE);
  assert.equal(logic.statusAt(day, 21, 1), PowerStatus.POSSIBLE);
  assert.equal(logic.statusAt(day, 21, 2), PowerStatus.EXTRA_OUTAGE);
  assert.equal(logic.statusAt(day, 21, 3), PowerStatus.POSSIBLE_ON);
  assert.equal(logic.statusAt(day, 21, 4), PowerStatus.POWER_ON);
  assert.equal(logic.statusAt(day, 999, 0), PowerStatus.POWER_ON);
});

test('parseNamed handles both JSON array and numeric-keyed object', () => {
  const fromArr = logic.parseNamed('[{"id":2,"name":"Б"},{"id":1,"name":"А"}]');
  assert.deepEqual(fromArr, [
    { id: 1, name: 'А' },
    { id: 2, name: 'Б' },
  ]);

  const fromObj = logic.parseNamed('{"10":{"id":10,"name":"Вул. Соборна"},"3":{"id":3,"name":"Вул. Адміральська"}}');
  assert.equal(fromObj.length, 2);
  assert.equal(fromObj[0].id, 3);
  assert.equal(fromObj[1].id, 10);
});

test('parseAddressQueues extracts GPV (type 3) and GAV (type 1)', () => {
  const raw = JSON.stringify([
    { outage: { id: 21, name: '4.1', type_id: 3 } },
    { outage: { id: 5, name: '5', type_id: 1 } },
    { outage: { id: 11, name: '1', type_id: 2 } },
  ]);
  assert.deepEqual(logic.parseAddressQueues(raw), {
    gpvId: 21,
    gpvName: '4.1',
    gavId: 5,
    gavName: '5',
  });
});

test('parseEmergencyItems and activeEmergency filter restoration notices and pick latest finish', () => {
  const items = logic.parseEmergencyItems([
    {
      start_at: '2026-01-15T08:00:00Z',
      finish_at: '2026-01-15T12:00:00Z',
      reason: 'Відновлення електропостачання',
    },
    {
      start_at: '2026-01-15T08:00:00Z',
      finish_at: '2026-01-15T08:00:00Z',
      reason: 'Пошкодження кабелю',
    },
    {
      start_at: '2026-01-15T08:00:00Z',
      finish_at: '2026-01-15T11:00:00Z',
      reason: 'Пошкодження ЛЕП',
    },
    {
      start_at: '2026-01-15T09:00:00Z',
      finish_at: '2026-01-15T14:00:00Z',
      reason: 'Аварійний ремонт ТП',
    },
  ]);

  assert.equal(items.length, 2);
  const now = Date.UTC(2026, 0, 15, 10, 0, 0);
  const active = logic.activeEmergency(items, now);
  assert.ok(active);
  assert.equal(active.reason, 'Аварійний ремонт ТП');
  assert.equal(logic.activeEmergency(items, Date.UTC(2026, 0, 15, 14, 0, 0)), null);
});

test('badgesFor detects GAV and any SGAV queue', () => {
  const now = Date.UTC(2026, 0, 15, 10, 15, 0); // slot 24 (12:15 Kyiv)
  const days = logic.parseDays([
    {
      from: '2026-01-14T22:00:00Z',
      to: '2026-01-15T22:00:00Z',
      series: [
        { outage_queue_id: 5, time_series_id: 25, type: 'OFF' },
        { outage_queue_id: SGAV_IDS[1], time_series_id: 25, type: 'SURE_OFF' },
      ],
    },
  ]);
  const badges = logic.badgesFor(days[0], now, { gavId: 5 });
  assert.deepEqual(badges, ['ГАВ', 'СГАВ']);
});

test('hasScheduleChanged matches Android SoundAlert rules', () => {
  const dayStart = '2026-01-14T22:00:00Z';
  const dayEnd = '2026-01-15T22:00:00Z';
  const base = logic.parseDays([
    {
      from: dayStart,
      to: dayEnd,
      series: [{ outage_queue_id: 21, time_series_id: 10, type: 'OFF' }],
    },
  ]);
  const modified = logic.parseDays([
    {
      from: dayStart,
      to: dayEnd,
      series: [
        { outage_queue_id: 21, time_series_id: 10, type: 'OFF' },
        { outage_queue_id: 21, time_series_id: 11, type: 'OFF' },
      ],
    },
  ]);
  const profile = { gpvId: 21, gavId: 5 };
  const prevSameDay = Date.UTC(2026, 0, 15, 8, 0, 0);
  const nowSameDay = Date.UTC(2026, 0, 15, 9, 0, 0);
  const prevYesterday = Date.UTC(2026, 0, 14, 21, 55, 0); // 23:55 Kyiv yesterday

  // Первая загрузка — не срабатывает
  assert.equal(logic.hasScheduleChanged([], modified, 0, nowSameDay, profile), false);
  // Смена суток — не срабатывает
  assert.equal(logic.hasScheduleChanged(base, modified, prevYesterday, nowSameDay, profile), false);
  // Без изменений — не срабатывает
  assert.equal(logic.hasScheduleChanged(base, base, prevSameDay, nowSameDay, profile), false);
  // Изменение в течение тех же суток — срабатывает!
  assert.equal(logic.hasScheduleChanged(base, modified, prevSameDay, nowSameDay, profile), true);
  // Переход «зелёный ↔ серый» (POSSIBLE_OUTAGE) не должен вызывать сигнал
  const withGrey = logic.parseDays([
    {
      from: dayStart,
      to: dayEnd,
      series: [
        { outage_queue_id: 21, time_series_id: 10, type: 'OFF' },
        { outage_queue_id: 21, time_series_id: 15, type: 'POSSIBLE_OUTAGE' },
      ],
    },
  ]);
  assert.equal(logic.hasScheduleChanged(base, withGrey, prevSameDay, nowSameDay, profile), false);
  // Переход «прогнозируемое (OFF) ↔ дополнительное (SURE_OFF)» должен вызывать сигнал
  const withExtra = logic.parseDays([
    {
      from: dayStart,
      to: dayEnd,
      series: [{ outage_queue_id: 21, time_series_id: 10, type: 'SURE_OFF' }],
    },
  ]);
  assert.equal(logic.hasScheduleChanged(base, withExtra, prevSameDay, nowSameDay, profile), true);
  // Адрес не выбран — не срабатывает
  assert.equal(
    logic.hasScheduleChanged(base, modified, prevSameDay, nowSameDay, { gpvId: -1, gavId: -1 }),
    false
  );
});

test('slotSegment and daySegments compute continuous intervals covering all 48 slots', () => {
  const days = logic.parseDays([
    {
      from: '2026-01-14T22:00:00Z',
      to: '2026-01-15T22:00:00Z',
      series: [
        { outage_queue_id: 21, time_series_id: 1, type: 'OFF' },
        { outage_queue_id: 21, time_series_id: 2, type: 'OFF' },
        { outage_queue_id: 21, time_series_id: 3, type: 'PROBABLY_OFF' },
        { outage_queue_id: 21, time_series_id: 4, type: 'POSSIBLE_OUTAGE' },
      ],
    },
  ]);
  const segs = logic.daySegments(days[0], 21);
  assert.equal(segs.length, 4);
  assert.equal(segs[0].startText, '00:00');
  assert.equal(segs[0].endText, '01:00');
  assert.equal(segs[0].status, PowerStatus.OUTAGE);
  assert.equal(segs[1].startText, '01:00');
  assert.equal(segs[1].endText, '01:30');
  assert.equal(segs[1].status, PowerStatus.POSSIBLE);
  assert.equal(segs[2].startText, '01:30');
  assert.equal(segs[2].endText, '02:00');
  assert.equal(segs[2].status, PowerStatus.POSSIBLE_ON);
  assert.equal(segs[3].startText, '02:00');
  assert.equal(segs[3].endText, '24:00');
  assert.equal(segs[3].status, PowerStatus.POWER_ON);
  assert.equal(segs[3].last, SLOTS - 1);
});

test('resolveProfile matches widgetParameter by id, exact name, or prefix', () => {
  const profiles = [
    { id: 'p1', name: 'Дом', houseLabel: 'Соборна, 1' },
    { id: 'p2', name: 'Работа', houseLabel: 'Центральний, 5' },
  ];
  assert.equal(logic.resolveProfile(profiles, 'p1', '').id, 'p1');
  assert.equal(logic.resolveProfile(profiles, 'p1', 'Работа').id, 'p2');
  assert.equal(logic.resolveProfile(profiles, 'p1', 'раб').id, 'p2');
  assert.equal(logic.resolveProfile(profiles, 'p1', 'p2').id, 'p2');
  assert.equal(logic.resolveProfile(profiles, 'p1', 'Несуществующий').id, 'p1');
});

test('warningText reports emergency API failure when schedule is fresh', () => {
  const now = Date.UTC(2026, 0, 15, 10, 5, 0);
  assert.equal(logic.warningText(false, now, false, true), null);
  assert.equal(logic.warningText(false, now, true, false), null);
  assert.match(logic.warningText(false, now, true, true), /аварий/i);
  assert.match(logic.warningText(true, now, true, true), /12:05/);
});

test('nextWidgetRefreshMs caps refresh at slot boundary, midnight, and emergency boundary', () => {
  // 12:25 Kyiv (UTC+2) = 10:25 UTC, интервал 60 мин -> должно ограничиться 12:30:01
  const t1 = Date.UTC(2026, 0, 15, 10, 25, 0);
  assert.equal(logic.nextWidgetRefreshMs(t1, 60, null), Date.UTC(2026, 0, 15, 10, 30, 1));

  // 12:25 Kyiv, авария заканчивается в 12:27 -> должно ограничиться 12:27:01
  const emEnd = Date.UTC(2026, 0, 15, 10, 27, 0);
  assert.equal(logic.nextWidgetRefreshMs(t1, 60, emEnd), emEnd + 1000);

  // 23:55 Kyiv = 21:55 UTC -> полночь 00:00:01 следующего дня (22:00:01 UTC)
  const beforeMidnight = Date.UTC(2026, 0, 15, 21, 55, 0);
  assert.equal(
    logic.nextWidgetRefreshMs(beforeMidnight, 60, null),
    Date.UTC(2026, 0, 15, 22, 0, 1)
  );
});

test('wrapText caps lines with ellipsis', () => {
  const lines = render.wrapText(
    'Пошкодження кабельної лінії середньої напруги на підстанції ПС-35кВ Миколаїв',
    18,
    180,
    3
  );
  assert.equal(lines.length, 3);
  assert.ok(lines[2].endsWith('…'));
});

test('bundled dist/EnergyWidget.js executes cleanly in mocked Scriptable widget runtime', async () => {
  const distPath = path.join(__dirname, '..', 'dist', 'EnergyWidget.js');
  const code = fs.readFileSync(distPath, 'utf8');
  assert.ok(code.startsWith('// Variables used by Scriptable.'));
  assert.equal(logic.parseScriptBuild(code), SCRIPT_BUILD);

  // Проверяем рендер всех размеров виджетов в имитации окружения Scriptable
  const families = ['small', 'medium', 'large', 'accessoryInline', 'accessoryCircular', 'accessoryRectangular'];
  for (const family of families) {
    let widgetSet = null;
    let completed = false;
    const files = {};

    class MockColor { constructor(hex, alpha) { this.hex = hex; this.alpha = alpha; } }
    class MockSize { constructor(w, h) { this.width = w; this.height = h; } }
    class MockPoint { constructor(x, y) { this.x = x; this.y = y; } }
    class MockRect { constructor(x, y, w, h) { this.x = x; this.y = y; this.width = w; this.height = h; } }
    class MockPath {
      move() {} addLine() {} addRoundedRect() {} closeSubpath() {}
    }
    class MockDrawContext {
      setFillColor() {} setStrokeColor() {} setLineWidth() {}
      fillEllipse() {} strokeEllipse() {} fillRect() {}
      addPath() {} fillPath() {} strokePath() {}
      setFont() {} setTextColor() {} setTextAlignedCenter() {}
      drawTextInRect() {} getImage() { return { __img: true }; }
    }
    class MockWidgetNode {
      addStack() { return new MockWidgetNode(); }
      addText() { return new MockWidgetNode(); }
      addImage() { return new MockWidgetNode(); }
      addSpacer() {}
      setPadding() {}
      layoutHorizontally() {}
      layoutVertically() {}
      centerAlignContent() {}
      centerAlignImage() {}
      centerAlignText() {}
      applyFittingContentMode() {}
    }
    class MockRequest {
      constructor(url) { this.url = url; this.response = { statusCode: 200 }; }
      async loadString() {
        if (this.url.includes('schedule/active')) {
          const now = Date.now();
          return JSON.stringify([
            {
              from: new Date(now - 3600_000).toISOString(),
              to: new Date(now + 20 * 3600_000).toISOString(),
              series: [{ outage_queue_id: 21, time_series_id: 20, type: 'OFF' }],
            },
          ]);
        }
        return JSON.stringify({ data: [] });
      }
    }

    const sandbox = {
      console,
      Date,
      Intl,
      Math,
      JSON,
      Number,
      String,
      Boolean,
      Array,
      Object,
      Set,
      Error,
      Promise,
      encodeURIComponent,
      config: { runsInWidget: true, widgetFamily: family },
      args: { widgetParameter: '', queryParameters: {} },
      Device: { isUsingDarkAppearance: () => family === 'large' },
      Font: {
        systemFont: () => ({}),
        boldSystemFont: () => ({}),
        semiboldSystemFont: () => ({}),
        mediumSystemFont: () => ({}),
      },
      Color: MockColor,
      Size: MockSize,
      Point: MockPoint,
      Rect: MockRect,
      Path: MockPath,
      DrawContext: MockDrawContext,
      ListWidget: MockWidgetNode,
      Request: MockRequest,
      Notification: class { async schedule() {} },
      Timer: { schedule: (ms, rep, cb) => cb() },
      FileManager: {
        iCloud: () => ({
          documentsDirectory: () => '/icloud',
          joinPath: (a, b) => `${a}/${b}`,
          fileExists: (p) => Boolean(files[p]),
          createDirectory: (p) => { files[p] = true; },
          isFileStoredIniCloud: () => false,
          isFileDownloaded: () => true,
          readString: (p) => files[p],
          writeString: (p, s) => { files[p] = s; },
        }),
      },
      Script: {
        name: () => 'EnergyWidget',
        setWidget: (w) => { widgetSet = w; },
        complete: () => { completed = true; },
      },
    };

    // Записываем профиль с адресом заранее
    files['/icloud/energy-widget-data'] = true;
    files['/icloud/energy-widget-data/state.json'] = JSON.stringify({
      profiles: [
        {
          id: 'p1',
          name: 'Дом',
          houseId: 100,
          houseLabel: 'Соборна, 1',
          gpvId: 21,
          gpvName: '4.1',
          gavId: 5,
          gavName: '5',
          intervalMin: 15,
          mode12: family === 'medium',
          theme: 'system',
        },
      ],
      activeProfileId: 'p1',
      scheduleJson: '[]',
      fetchedAt: 0,
      failed: false,
      emergenciesByHouse: {},
      soundEnabled: true,
      soundName: 'default',
    });

    vm.runInNewContext(code, sandbox);
    // Ждём завершения async main()
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(widgetSet, `Widget should be rendered for family=${family}`);
    assert.ok(
      widgetSet.refreshAfterDate instanceof Date,
      `refreshAfterDate should be set for family=${family}`
    );
    assert.equal(completed, true, `Script.complete() should be called for family=${family}`);
  }
});

test('buildInteractiveDialHtml produces valid HTML containing canvas, segments, and valid inline JS', () => {
  const now = Date.UTC(2026, 0, 15, 10, 0, 0);
  const days = logic.parseDays([
    {
      from: '2026-01-14T22:00:00Z',
      to: '2026-01-15T22:00:00Z',
      series: [
        { outage_queue_id: 21, time_series_id: 1, type: 'OFF' },
        { outage_queue_id: 21, time_series_id: 2, type: 'SURE_OFF' },
      ],
    },
  ]);
  const state = {
    profiles: [{ id: 'p1', name: 'Дом', houseId: 1, gpvId: 21, gpvName: '4.1', gavId: 5, gavName: '5', mode12: true, theme: 'dark' }],
    fetchedAt: now,
    failed: false,
    baselineDate: '2026-01-15',
    baselineScheduleJson: JSON.stringify([
      {
        from: '2026-01-14T22:00:00Z',
        to: '2026-01-15T22:00:00Z',
        series: [{ outage_queue_id: 21, time_series_id: 5, type: 'OFF' }],
      },
    ]),
    emergenciesByHouse: {},
  };
  const html = buildInteractiveDialHtml(state, state.profiles[0], days, now);
  assert.ok(html.includes('<canvas id="dial">'));
  assert.ok(html.includes('00:00 – 00:30'));
  assert.ok(html.includes('Дополнительное отключение'));
  assert.ok(html.includes('Было в начале суток'));
  assert.ok(html.includes('Дом'));

  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'Inline <script> should exist');
  assert.doesNotThrow(() => new vm.Script(scriptMatch[1]), 'Inline WebView JS must have valid syntax');

  const installerPath = path.join(__dirname, '..', 'dist', 'Installer.js');
  const installerCode = fs.readFileSync(installerPath, 'utf8');
  assert.doesNotThrow(() => new vm.Script(installerCode), 'dist/Installer.js must have valid syntax');
});
