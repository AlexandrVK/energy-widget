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
