// Stats tab (port of StatsScreen.kt): stats for the current exam, or for one subject in subject mode.
// Period tabs, six tiles, the insights bar chart, hourly heatmap, breakdown donut and the Streaks year calendar.
// Charts are plain DOM / inline SVG coloured with CSS variables, so they follow the light and dark themes.

import { App, html, raw, icon, segmented, subjectHeader, shareText } from '../ui/app.js';
import { examHeader } from '../ui/shared.js';
import { Time, HOUR, MIN, DAY, Periods, computeStats } from '../core/time.js';
import { SUBJECT_PALETTE, subjectColor } from '../core/model.js';

export const name = 'stats';

// TrackIt opens on Week.
const st = () => App.st('stats', { periodIx: 1, offset: 0, streaks: false, picked: null, year: null, showTime: false });

const pad2 = n => String(n).padStart(2, '0');
/** Long totals read as days, like TrackIt ("46d 08h"); shorter ones as hours and minutes. */
const big = ms => (ms >= 100 * HOUR ? Time.dh(ms) : tile(ms));
/** Tile format: always hours and minutes ("0h 54m"), like TrackIt. */
const tile = ms => `${Math.floor(ms / HOUR)}h ${pad2(Math.floor(ms / MIN) % 60)}m`;
const ADJ = { Day: 'Daily', Week: 'Weekly', Month: 'Monthly', Year: 'Yearly', All: 'All Time' };

/** Pale tint of c (Theme.kt soft(): Compose lerps colours in Oklab). */
const soft = (c, base = 'var(--card)') => `color-mix(in oklab, ${c} 12%, ${base})`;

// ---- data ----

let memo = {};
/** Sessions of the exam (or subject) and the period stats; recomputed only when the inputs change. */
function derive(ctx) {
  const s = st();
  const exam = ctx.exam, subject = ctx.subject, d = ctx.d;
  const period = Periods[s.periodIx];
  const subjectId = subject?.id ?? null;
  if (memo.ref !== d.sessions || memo.examId !== exam.id || memo.subjectId !== subjectId) {
    memo = {
      ref: d.sessions, examId: exam.id, subjectId, key: null,
      sessions: d.sessions.filter(x => x.examId === exam.id && (subject == null || x.subjectId === subject.id)),
    };
  }
  const key = `${period}|${s.offset}|${Time.dayStart(ctx.now)}`;
  if (memo.key !== key) {
    // Exam view breaks time down by subject; subject view by the chapter studied.
    memo.key = key;
    memo.stats = computeStats(memo.sessions, period, s.offset, ctx.now, subject == null ? x => x.subjectId : x => x.chapterId);
  }
  const names = new Map(subject == null ? exam.subjects.map(x => [x.id, x.name]) : subject.chapters.map(c => [c.id, c.name]));
  const colors = new Map(subject == null ? exam.subjects.map(x => [x.id, subjectColor(x.color)]) : []);
  return { period, sessions: memo.sessions, stats: memo.stats, names, colors, label: subject?.name ?? exam.name };
}

function shareStats(ctx, what) {
  const { stats: S, names, label } = derive(ctx);
  const lines = [`${label} · ${what}`, S.title, `Total ${Time.hm(S.total)} in ${S.sessionCount} sessions`];
  for (const [id, ms] of S.parts) if (id != null) lines.push(`• ${names.get(id) ?? 'Other'}: ${Time.hm(ms)}`);
  lines.push('Tracked with StudyTrack');
  shareText(lines.join('\n'));
}

// ---- screen ----

export function render(ctx) {
  if (!ctx.exam) return '';
  const s = st();
  const D = derive(ctx);
  if (s.streaks) return streaks(D.sessions, ctx.now);
  const S = D.stats, subject = ctx.subject, accent = ctx.accent;
  const adj = ADJ[D.period];
  const nav = D.period !== 'All';
  const parts = S.parts.filter(([id]) => id != null && D.names.has(id))
    .map(([id, ms]) => ({ name: D.names.get(id), ms, color: D.colors.get(id) ?? null }));

  return html`<div class="st-root" data-key="st-main">
    ${subject == null ? examHeader(ctx, 'shareSummary') : subjectHeader(subject.name, accent, 'shareSummary')}
    <div class="st-scroll"><div class="st-col">
      ${segmented(Periods, s.periodIx, 'period', { accent, cls: 'st-seg' })}
      <div class="st-tiles-gap"></div>
      ${tileRow([tile(S.avgSession), 'Avg. Per Session'], [tile(S.bestSession), 'Best Per Session'])}
      ${tileRow([tile(S.avgDay), 'Avg. Per Day'], [tile(S.bestDay), 'Best Per Day'])}
      ${tileRow([big(S.total), 'Total Time Spent'], [String(S.sessionCount), 'Total Sessions'])}
      <div style="height:12px;flex:none"></div>
      ${chartPanel(`${adj} Insights`, S.title, nav, `${adj} insights`, html`
        <div class="st-ins">
          <div><span>Total</span><b>${big(S.total)}</b></div>
          <div><span>Average</span><b>${tile(S.avgElapsed)}</b></div>
        </div>
        <div style="height:16px"></div>
        ${barChart(S)}`)}
      ${chartPanel('Hourly Heatmap', S.title, nav, 'Hourly heatmap', heatmap(S.hourly, s.picked))}
      ${chartPanel(`${adj} Breakdown`, S.title, nav, `${adj} breakdown`, donut(parts))}
      <div style="height:90px;flex:none"></div>
    </div></div>
    <button class="st-fab" data-act="openStreaks" aria-label="Streaks">${raw(icon('Apps', 24))}</button>
  </div>`;
}

// TrackIt tiles: 189 x 81 dp, 10 dp apart, 22 sp value over a 12 sp label.
const tileRow = (a, b) => html`<div class="st-tiles">${[a, b].map(([v, l]) =>
  html`<div class="panel st-tile"><b>${v}</b><span>${l}</span></div>`)}</div>`;

function chartPanel(title, range, nav, what, content) {
  return html`<section class="panel st-chart">
    <div class="st-ch-head">
      <h3>${title}</h3>
      <button class="st-share" data-act="shareChart" data-what="${what}"><span>Share</span>${raw(icon('Share', 14))}</button>
    </div>
    <div class="st-range">
      ${nav ? html`<button class="icon-btn" data-act="prev" aria-label="Previous">${raw(icon('KeyboardArrowLeft', 34))}</button>` : ''}
      <span>${range}</span>
      ${nav ? html`<button class="icon-btn" data-act="next" aria-label="Next">${raw(icon('KeyboardArrowRight', 34))}</button>` : ''}
    </div>
    ${content}
  </section>`;
}

// ---- bar chart ----

const CH_H = 338, CH_TOP = 40, CH_BOTTOM = 26; // TrackIt leaves more room above the tallest bar
const CH_PLOT = CH_H - CH_TOP - CH_BOTTOM;

function gridStep(maxH) {
  if (maxH >= 1.5) return Math.max(1, Math.round(maxH / 3));
  return maxH >= 0.5 ? 0.5 : 0.25;
}
const fmtHours = h => (h % 1 === 0 ? `${h}h` : `${Math.trunc(h * 60)}m`);

/** Bars, grid and labels; x positions are fractions of the plot width (chart width minus the 44 dp axis). */
function barChart(S) {
  const maxH = S.buckets.reduce((m, b) => Math.max(m, b.ms), 0) / HOUR;
  // TrackIt: gridlines every third of the tallest bar, rounded to whole hours (2h, 4h / 83h, 166h …),
  // and the plot tops out at the tallest bar itself.
  const step = gridStep(maxH);
  const top = maxH > 0 ? maxH : step * 2;
  const y = h => CH_TOP + CH_PLOT * (1 - h / top);
  const out = [];
  for (let h = 0; h <= top + 1e-6; h += step) {
    if (h > 0 && top - h < top * 0.04) break; // too close to the top line
    out.push(`<div class="st-gl" style="top:${y(h)}px"></div><span class="st-gt" style="top:${y(h)}px">${fmtHours(h)}</span>`);
  }
  // TrackIt also rules a line at the tallest bar.
  if (maxH > 0) out.push(`<div class="st-gl" style="top:${y(maxH)}px"></div>`);
  const n = S.buckets.length;
  const thin = n > 40;
  const width = thin ? `max(1px, calc(var(--pw) / ${n} * 0.7))` : `calc(var(--pw) / ${n} * 0.55)`;
  S.buckets.forEach((b, i) => {
    const x = `calc(var(--pw) * ${(i + 0.5) / n})`;
    const bh = b.ms / HOUR / top * CH_PLOT;
    if (bh > 0) out.push(`<div class="st-bar${thin ? ' thin' : ''}" style="left:${x};width:${width};height:${bh}px"></div>`);
    if (b.top) out.push(`<span class="st-bt" style="left:${x};bottom:${CH_BOTTOM + bh + 2}px">${b.top}</span>`);
    if (b.label) out.push(`<span class="st-bl" style="left:${x};top:${CH_H - CH_BOTTOM + 6}px">${html`${b.label}`}</span>`);
  });
  return html`<div class="st-bars" style="height:${CH_H}px">${raw(out.join(''))}</div>`;
}

// ---- hourly heatmap ----

const hourShort = h => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`);
const hourLong = h => (h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`);

function heatmap(hourly, picked) {
  const max = Math.max(1, ...hourly);
  const rows = [0, 1, 2, 3].map(r => html`<div class="st-hrow">${[0, 1, 2, 3, 4, 5].map(c => {
    const h = r * 6 + c;
    const ms = hourly[h];
    const k = ms / max;
    const bg = ms === 0 ? soft('var(--accent)') : `color-mix(in srgb, var(--accent) ${(25 + 75 * k).toFixed(1)}%, transparent)`;
    const fg = k > 0.45 ? '#fff' : 'var(--accent)';
    return html`<button class="st-hc ${picked === h ? 'picked' : ''}" style="background:${bg};color:${fg}" data-act="pickHour" data-h="${h}">
      <span>${hourShort(h)}</span>${ms > 0 ? html`<small>${Time.hm(ms).replace(/ 00m$/, '')}</small>` : ''}</button>`;
  })}</div>`);
  let detail = '';
  if (picked != null) {
    const ms = hourly[picked];
    detail = html`<div class="st-hdetail" style="background:${soft('var(--accent)')}">
      <div class="grow"><span>${hourLong(picked)}</span><b>${ms === 0 ? 'No activity' : Time.hm(ms)}</b></div>
      ${ms > 0 ? html`<div class="st-hpeak"><b>${Math.floor(ms * 100 / max)}%</b><small>of peak</small></div>` : ''}
    </div>`;
  }
  return html`<div class="st-heat">${rows}${detail}</div>`;
}

// ---- breakdown donut ----

/** TrackIt-style donut: hour labels on the ring, legend in each part's colour, total underneath. */
function donut(parts) {
  const total = parts.reduce((a, p) => a + p.ms, 0);
  if (total === 0) return html`<div class="st-nodata">No Data</div>`;
  const color = i => parts[i].color ?? SUBJECT_PALETTE[(((15 - i * 3) % 20) + 20) % 20];
  // Geometry in a 100 x 100 box: ring 17 % of the size wide, centred on radius r.
  const w = 17, r = (100 - w) / 2, C = 2 * Math.PI * r;
  let a = -90, run = 0;
  const arcs = [], labels = [];
  parts.forEach((p, i) => {
    const sweep = 360 * p.ms / total;
    const len = C * p.ms / total;
    arcs.push(`<circle cx="50" cy="50" r="${r}" fill="none" stroke="${color(i)}" stroke-width="${w}" stroke-dasharray="${len} ${C}" stroke-dashoffset="${-run}" transform="rotate(-90 50 50)"/>`);
    if (sweep > 18) {
      const mid = (a + sweep / 2) * Math.PI / 180;
      labels.push(html`<span class="st-dl" style="left:${50 + r * Math.cos(mid)}%;top:${50 + r * Math.sin(mid)}%">${Math.floor(p.ms / HOUR)}h</span>`);
    }
    a += sweep; run += len;
  });
  return html`<div class="st-donut"><div class="st-donut-in">
      <svg viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true">${raw(arcs.join(''))}</svg>${labels}
    </div></div>
    ${parts.map((p, i) => html`<div class="st-leg" style="color:${color(i)}"><i style="background:${color(i)}"></i><span class="grow">${p.name}</span><span>${Time.hm(p.ms)}</span></div>`)}
    <div class="st-div"></div>
    <div class="st-total">${Time.hm(total)}</div>`;
}

// ---- streaks ----

/** Lerp from soft(accent) to the accent (Oklab, like Compose's lerp). */
const heat = k => `color-mix(in oklab, var(--accent) ${(Math.max(0, Math.min(1, k)) * 100).toFixed(1)}%, ${soft('var(--accent)', '#fff')})`;

/** Year calendar of daily study time: one row per week (newest first), Sun–Sat columns. */
function streaks(sessions, now) {
  const s = st();
  const thisYear = Time.year(now);
  const year = s.year ?? thisYear;
  const perDay = new Map();
  for (const x of sessions) { const k = Time.dayStart(x.start); perDay.set(k, (perDay.get(k) || 0) + (x.end - x.start)); }
  const yearStart = new Date(year, 0, 1).getTime();
  const yearEnd = Time.addYears(yearStart, 1);
  let total = 0, maxDay = 0;
  for (const [k, v] of perDay) if (k >= yearStart && k < yearEnd) { total += v; maxDay = Math.max(maxDay, v); }
  maxDay = Math.max(maxDay, HOUR);
  // Weeks start on Sunday; list from the week holding today (or year end) back to the year's first week.
  const today = Time.dayStart(now);
  const lastDay = Math.min(today, Time.addDays(yearEnd, -1));
  const weeks = [];
  for (let w = Time.addDays(lastDay, -new Date(lastDay).getDay()); w + 6 * DAY >= yearStart; w = Time.addDays(w, -7)) weeks.push(w);
  const legend = [[0, '0m'], [0.5, Time.hm(maxDay / 2).split(' ')[0]], [1, Time.hm(maxDay).split(' ')[0]]];

  const rows = weeks.map(w => {
    const days = [0, 1, 2, 3, 4, 5, 6].map(i => Time.addDays(w, i));
    // Month name on the week holding the 1st.
    const first = days.find(t => Time.dayOfMonth(t) === 1 && t >= yearStart && t < yearEnd);
    const month = first != null || w === weeks[0] ? Time.fmt('MMM', first ?? lastDay) : '';
    return html`<div class="sk-row" data-key="${w}"><span class="sk-m">${month}</span>${days.map(day => {
      const inRange = day >= yearStart && day < yearEnd && day <= today;
      const ms = perDay.get(day) || 0;
      const k = ms / maxDay;
      return html`<div class="sk-cell" style="background:${inRange ? heat(k) : 'transparent'};color:${k > 0.55 ? '#fff' : 'var(--on-bg)'}">${inRange && s.showTime && ms > 0 ? Time.clock(ms) : ''}</div>`;
    })}</div>`;
  });

  return html`<div class="sk-root" data-key="st-streaks">
    <div class="sk-bar"><button class="icon-btn" data-act="closeStreaks" aria-label="Back">${raw(icon('ArrowBack', 24))}</button><h1>Streaks</h1></div>
    <div class="sk-years">
      <button class="muted" data-act="yearPrev">${year - 1}</button>
      <b>${year}</b>
      <button class="muted" data-act="yearNext">${year + 1}</button>
    </div>
    <div class="sk-total"><span>TOTAL</span><b>${Time.dh(total)}</b></div>
    <div class="sk-opts">
      <span class="muted">Time</span>
      <label class="switch"><input type="checkbox" data-change="streakTime" ${s.showTime ? raw('checked') : ''}><span></span></label>
      <span class="grow"></span>
      ${legend.map(([k, l]) => html`<div class="sk-key"><i style="background:${heat(k)}"></i><small>${l}</small></div>`)}
    </div>
    <div class="sk-head">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(n => html`<span>${n}</span>`)}</div>
    <div class="sk-list">${rows}</div>
  </div>`;
}

// ---- actions ----

export const actions = {
  period(el) { const s = st(); s.periodIx = +el.dataset.i; s.offset = 0; },
  prev() { st().offset--; },
  next() { const s = st(); if (s.offset < 0) s.offset++; else return false; },
  shareSummary(el, ev, ctx) { shareStats(ctx, `${Periods[st().periodIx]} summary`); return false; },
  shareChart(el, ev, ctx) { shareStats(ctx, el.dataset.what); return false; },
  pickHour(el) { const s = st(), h = +el.dataset.h; s.picked = s.picked === h ? null : h; },
  openStreaks() { st().streaks = true; },
  closeStreaks() { const s = st(); s.streaks = false; s.year = null; s.showTime = false; },
  yearPrev(el, ev, ctx) { const s = st(); s.year = (s.year ?? Time.year(ctx.now)) - 1; },
  yearNext(el, ev, ctx) { const s = st(), cur = Time.year(ctx.now), y = s.year ?? cur; if (y < cur) s.year = y + 1; else return false; },
  streakTime(el) { st().showTime = el.checked; },
};
