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
