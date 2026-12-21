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
