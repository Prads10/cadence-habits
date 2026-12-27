// Pure SVG Interactive Chart Library (zero external dependencies)
import { esc, fmtShortDate } from './ui.js';

export function scoreRingSVG(score, size = 132, stroke = 11, color = 'var(--accent)') {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, Number(score || 0)));
  const offset = c * (1 - pct / 100);
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--border)" stroke-width="${stroke}" />
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}"
        stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${offset}"
        transform="rotate(-90 ${size / 2} ${size / 2})" style="transition: stroke-dashoffset 0.5s ease;" />
    </svg>`;
}

export function sparklineSVG(values, color = 'var(--accent)', width = 92, height = 26) {
  if (!values || !values.length) return '';
  const max = Math.max(...values, 1);
  const step = values.length > 1 ? (width - 4) / (values.length - 1) : 0;
  const pts = values.map((v, i) => {
    const x = 2 + i * step;
    const y = height - 3 - (v / max) * (height - 7);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
    <polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>
  </svg>`;
}

export function trendChartSVG(dates, values, ma7 = [], ma30 = [], opts = {}) {
  const W = opts.width || 760;
  const H = opts.height || 235;
  const pad = { top: 16, right: 16, bottom: 28, left: 40 };
  const pw = W - pad.left - pad.right;
  const ph = H - pad.top - pad.bottom;
  const unit = opts.unit ?? '%';
  const maxVal = Math.max(opts.maxY || 0, ...values, ...(ma7 || []), ...(ma30 || []), opts.target || 0, 1);
  const yScale = (v) => pad.top + ph - (v / maxVal) * ph;
  const n = dates.length || 1;
  const barW = Math.max(2, (pw / n) * 0.68);
  const xCenter = (i) => pad.left + (i + 0.5) * (pw / n);

  // Horizontal grid lines
  const gridTicks = [0, 0.25, 0.5, 0.75, 1];
  const grid = gridTicks.map((t) => {
    const v = maxVal * t;
    const y = yScale(v);
    const label = maxVal >= 100 ? Math.round(v) : Number(v.toFixed(1));
    return `
      <line x1="${pad.left}" x2="${W - pad.right}" y1="${y}" y2="${y}" stroke="var(--border)" stroke-dasharray="${t === 0 ? '' : '3 3'}"/>
      <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="var(--ink-muted)" font-size="10.5">${label}${unit === '%' ? '%' : ''}</text>`;
  }).join('');

  const bars = values.map((v, i) => {
    const x = xCenter(i) - barW / 2;
    const h = Math.max(0, (v / maxVal) * ph);
    const y = pad.top + ph - h;
    const tip = `<strong>${esc(fmtShortDate(dates[i]))}</strong><br>${v}${esc(unit)}${ma7[i] != null ? `<br>7d avg: ${ma7[i]}${esc(unit)}` : ''}`;
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${opts.barColor || 'var(--heat-2)'}" opacity="0.72" data-tip="${esc(tip)}" class="heatmap-cell" stroke="none"/>`;
  }).join('');

  const linePath = (arr) =>
    arr.map((v, i) => `${i === 0 ? 'M' : 'L'}${xCenter(i).toFixed(1)},${yScale(v).toFixed(1)}`).join(' ');

  const ma7Svg = ma7 && ma7.length ? `<path d="${linePath(ma7)}" fill="none" stroke="${opts.ma7Color || 'var(--accent)'}" stroke-width="2.3" stroke-linecap="round"/>` : '';
  const ma30Svg = ma30 && ma30.length && dates.length >= 14 ? `<path d="${linePath(ma30)}" fill="none" stroke="var(--terra)" stroke-width="1.8" stroke-dasharray="5 3" stroke-linecap="round"/>` : '';
  const targetSvg = opts.target ? `<line x1="${pad.left}" x2="${W - pad.right}" y1="${yScale(opts.target)}" y2="${yScale(opts.target)}" stroke="var(--indigo)" stroke-width="1.4" stroke-dasharray="4 4"/>` : '';

  // X axis labels (~6 evenly spaced)
  const labelEvery = Math.max(1, Math.ceil(n / 7));
  const xLabels = dates.map((d, i) => {
    if (i % labelEvery !== 0 && i !== n - 1) return '';
    return `<text x="${xCenter(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="var(--ink-muted)" font-size="10.5">${esc(fmtShortDate(d))}</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${grid}${targetSvg}${bars}${ma30Svg}${ma7Svg}${xLabels}</svg>`;
}

export function heatmapSVG(daysArr) {
  // 53 columns x 7 rows
  const cell = 12;
  const gap = 3;
  const step = cell + gap;
  const padL = 28;
  const padT = 20;
  const W = padL + 53 * step + 8;
  const H = padT + 7 * step + 8;

  const firstDt = daysArr.length ? new Date(`${daysArr[0].date}T12:00:00`) : new Date();
  const leadEmpty = (firstDt.getDay() + 6) % 7; // Mon=0

  const dayLabels = ['M', '', 'W', '', 'F', '', 'S'].map((lbl, i) =>
    lbl ? `<text x="${padL - 8}" y="${padT + i * step + 9.5}" text-anchor="end" fill="var(--ink-muted)" font-size="9.5">${lbl}</text>` : ''
  ).join('');

  let lastMonth = -1;
  const monthLabels = [];
  const cells = daysArr.map((d, idx) => {
    const pos = idx + leadEmpty;
    const col = Math.floor(pos / 7);
    const row = pos % 7;
    const x = padL + col * step;
    const y = padT + row * step;
    const dt = new Date(`${d.date}T12:00:00`);
    const m = dt.getMonth();
    if (m !== lastMonth && row <= 1) {
      lastMonth = m;
      monthLabels.push(`<text x="${x}" y="${padT - 7}" fill="var(--ink-muted)" font-size="9.5">${dt.toLocaleDateString(undefined, { month: 'short' })}</text>`);
    }
    const fill = `var(--heat-${Math.min(4, Math.max(0, d.level || 0))})`;
    const tip = `<strong>${esc(fmtShortDate(d.date))}</strong><br>${d.habits_done} habits · ${d.count} logs (${d.pct}%)<br><em>Click to inspect day</em>`;
    return `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.5" fill="${fill}" class="heatmap-cell" data-date="${esc(d.date)}" data-tip="${esc(tip)}"/>`;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}">${monthLabels.join('')}${dayLabels}${cells}</svg>`;
}

export function barChartSVG(items, opts = {}) {
  const W = opts.width || 420;
  const H = opts.height || 175;
  const pad = { top: 18, right: 10, bottom: 26, left: 32 };
  const pw = W - pad.left - pad.right;
  const ph = H - pad.top - pad.bottom;
  const maxV = Math.max(opts.maxY || 0, ...items.map((d) => d.value), 1);
  const bw = Math.max(12, (pw / Math.max(1, items.length)) * 0.62);
  const bestIdx = items.reduce((bi, cur, i) => (cur.value > items[bi].value ? i : bi), 0);

  const bars = items.map((d, i) => {
    const cx = pad.left + (i + 0.5) * (pw / items.length);
    const h = (d.value / maxV) * ph;
    const y = pad.top + ph - h;
    const fill = i === bestIdx ? (opts.highlightColor || 'var(--accent)') : (opts.color || 'var(--heat-2)');
    const tip = `<strong>${esc(d.label)}</strong><br>${d.value}${esc(opts.unit || '')}`;
    return `
      <rect x="${(cx - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="${fill}" class="heatmap-cell" stroke="none" data-tip="${esc(tip)}"/>
      <text x="${cx.toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" fill="var(--ink-secondary)" font-size="10">${Math.round(d.value)}${esc(opts.suffix || '')}</text>
      <text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="var(--ink-muted)" font-size="10.5">${esc(d.label)}</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}">
    <line x1="${pad.left}" x2="${W - pad.right}" y1="${pad.top + ph}" y2="${pad.top + ph}" stroke="var(--border)"/>
    ${bars}
  </svg>`;
}

export function rhythmMatrixSVG(rhythm) {
  const { days, buckets, matrix } = rhythm;
  const maxV = Math.max(1, ...matrix.flat());
  const cw = 46;
  const ch = 26;
  const gap = 4;
  const padL = 38;
  const padT = 22;
  const W = padL + buckets.length * (cw + gap) + 8;
  const H = padT + days.length * (ch + gap) + 8;

  const colHdrs = buckets.map((b, j) =>
    `<text x="${padL + j * (cw + gap) + cw / 2}" y="${padT - 7}" text-anchor="middle" fill="var(--ink-muted)" font-size="9.5">${esc(b)}</text>`
  ).join('');

  const rows = days.map((d, i) => {
    const lbl = `<text x="${padL - 8}" y="${padT + i * (ch + gap) + ch / 2 + 4}" text-anchor="end" fill="var(--ink-muted)" font-size="10.5">${esc(d)}</text>`;
    const cells = matrix[i].map((v, j) => {
      const ratio = v / maxV;
      const lvl = v === 0 ? 0 : (ratio < 0.25 ? 1 : (ratio < 0.55 ? 2 : (ratio < 0.8 ? 3 : 4)));
      const tip = `<strong>${esc(d)} · ${esc(buckets[j])}:00</strong><br>${v} logged activities`;
      return `<rect x="${padL + j * (cw + gap)}" y="${padT + i * (ch + gap)}" width="${cw}" height="${ch}" rx="5" fill="var(--heat-${lvl})" class="heatmap-cell" stroke="none" data-tip="${esc(tip)}"/>`;
    }).join('');
    return lbl + cells;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}">${colHdrs}${rows}</svg>`;
}

export function corrColor(r) {
  if (r === null || r === undefined) return 'var(--surface-alt)';
  const a = Math.min(1, Math.abs(r));
  if (r >= 0) {
    // emerald positive
    return `rgba(31, 122, 92, ${(0.08 + a * 0.78).toFixed(2)})`;
  }
  // terracotta negative
  return `rgba(200, 90, 50, ${(0.08 + a * 0.78).toFixed(2)})`;
}

export function correlationMatrixSVG(data) {
  const { metrics, matrix, samples, lag } = data;
  const n = metrics.length;
  const cell = 38;
  const gap = 3;
  const padL = 118;
  const padT = 82;
  const W = padL + n * (cell + gap) + 12;
  const H = padT + n * (cell + gap) + 12;

  const shortLabel = (s) => (s.length > 13 ? s.slice(0, 12) + '…' : s);

  const colHdrs = metrics.map((m, j) => {
    const x = padL + j * (cell + gap) + cell / 2;
    const y = padT - 8;
    return `<text transform="translate(${x},${y}) rotate(-42)" text-anchor="start" fill="var(--ink-secondary)" font-size="10.5">${esc(shortLabel(m.label))}</text>`;
  }).join('');

  const body = metrics.map((m, i) => {
    const rowLbl = `<text x="${padL - 8}" y="${padT + i * (cell + gap) + cell / 2 + 4}" text-anchor="end" fill="var(--ink-secondary)" font-size="10.5">${esc(shortLabel(m.label))}</text>`;
    const cells = metrics.map((m2, j) => {
      const r = matrix[i][j];
      const samp = samples[i][j];
      const fill = i === j && lag === 0 ? 'var(--border)' : corrColor(r);
      const textFill = r !== null && Math.abs(r) > 0.45 ? '#FFFFFF' : 'var(--ink)';
      const rTxt = r === null ? '—' : (r === 1 && i === j && lag === 0 ? '1' : r.toFixed(2).replace('0.', '.'));
      const tip = `<strong>${esc(m.label)} → ${lag ? 'next-day ' : ''}${esc(m2.label)}</strong><br>r = ${r === null ? 'n/a' : (r >= 0 ? '+' : '') + r.toFixed(2)} (n=${samp} days)<br><em>Click to view scatter</em>`;
      return `
        <g class="corr-cell" data-a="${esc(m.key)}" data-b="${esc(m2.key)}" data-tip="${esc(tip)}">
          <rect x="${padL + j * (cell + gap)}" y="${padT + i * (cell + gap)}" width="${cell}" height="${cell}" rx="5" fill="${fill}" stroke="none"/>
          <text x="${padL + j * (cell + gap) + cell / 2}" y="${padT + i * (cell + gap) + cell / 2 + 3.5}" text-anchor="middle" fill="${textFill}" font-size="9.5" font-weight="600">${rTxt}</text>
        </g>`;
    }).join('');
    return rowLbl + cells;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}">${colHdrs}${body}</svg>`;
}

export function scatterPlotSVG(scatter) {
  const { a, b, points, r, lag } = scatter;
  const W = 440;
  const H = 260;
  const pad = { top: 20, right: 20, bottom: 38, left: 48 };
  const pw = W - pad.left - pad.right;
  const ph = H - pad.top - pad.bottom;

  if (!points || points.length < 3) {
    return `<div class="empty-state">Not enough overlapping days to plot ${esc(a.label)} vs ${esc(b.label)}.</div>`;
  }

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const spanX = Math.max(1e-6, maxX - minX);
  const spanY = Math.max(1e-6, maxY - minY);
  const sx = (v) => pad.left + ((v - minX) / spanX) * pw;
  const sy = (v) => pad.top + ph - ((v - minY) / spanY) * ph;

  // OLS trendline
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const my = ys.reduce((s, v) => s + v, 0) / ys.length;
  const num = points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0);
  const den = points.reduce((s, p) => s + (p.x - mx) ** 2, 0) || 1;
  const slope = num / den;
  const intercept = my - slope * mx;
  const ly1 = intercept + slope * minX;
  const ly2 = intercept + slope * maxX;

  const lineColor = (r || 0) >= 0 ? 'var(--accent)' : 'var(--terra)';
  const dots = points.map((p) => {
    const tip = `<strong>${esc(fmtShortDate(p.date))}</strong><br>${esc(a.label)}: ${p.x} ${esc(a.unit)}<br>${lag ? 'Next-day ' : ''}${esc(b.label)}: ${p.y} ${esc(b.unit)}`;
    return `<circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="4.2" fill="${lineColor}" opacity="0.62" class="heatmap-cell" stroke="var(--surface)" stroke-width="0.8" data-tip="${esc(tip)}"/>`;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}">
    <line x1="${pad.left}" x2="${W - pad.right}" y1="${pad.top + ph}" y2="${pad.top + ph}" stroke="var(--border-strong)"/>
    <line x1="${pad.left}" x2="${pad.left}" y1="${pad.top}" y2="${pad.top + ph}" stroke="var(--border-strong)"/>
    <line x1="${sx(minX).toFixed(1)}" y1="${sy(ly1).toFixed(1)}" x2="${sx(maxX).toFixed(1)}" y2="${sy(ly2).toFixed(1)}" stroke="${lineColor}" stroke-width="2" stroke-dasharray="5 3"/>
    ${dots}
    <text x="${pad.left + pw / 2}" y="${H - 8}" text-anchor="middle" fill="var(--ink-secondary)" font-size="11">${esc(a.label)} (${esc(a.unit)})</text>
    <text transform="translate(14,${pad.top + ph / 2}) rotate(-90)" text-anchor="middle" fill="var(--ink-secondary)" font-size="11">${lag ? 'Next-day ' : ''}${esc(b.label)} (${esc(b.unit)})</text>
  </svg>`;
}
