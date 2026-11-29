// Dates, durations, period statistics and schedule expansion.
// A direct port of Time.kt / Stats / Schedule.kt from the Android app; all times are epoch milliseconds
// interpreted in the device's local time zone, exactly like java.util.Calendar there.

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

const pad = (n, w = 2) => String(n).padStart(w, '0');

export const Time = {
  dayStart(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); },
  addDays(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); },
  addMonths(t, n) { const d = new Date(t); d.setMonth(d.getMonth() + n); return d.getTime(); },
  addYears(t, n) { const d = new Date(t); d.setFullYear(d.getFullYear() + n); return d.getTime(); },
  /** Monday of the week containing t. */
  weekStart(t) { const d = new Date(Time.dayStart(t)); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.getTime(); },
  monthStart(t) { const d = new Date(Time.dayStart(t)); d.setDate(1); return d.getTime(); },
  yearStart(t) { const d = new Date(Time.monthStart(t)); d.setMonth(0); return d.getTime(); },
  hourOf(t) { return new Date(t).getHours(); },
  minuteOfDay(t) { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); },
  dayOfMonth(t) { return new Date(t).getDate(); },
  month(t) { return new Date(t).getMonth(); },
  year(t) { return new Date(t).getFullYear(); },

  /** SimpleDateFormat subset used by the app: yyyy MMMM MMM MM M dd d EEEEE EEEE EEE HH H hh h mm ss a. */
  fmt(pattern, t) {
    const d = new Date(t);
    const loc = undefined; // device locale, like Locale.getDefault()
    return pattern.replace(/yyyy|MMMM|MMM|MM|M|dd|d|EEEEE|EEEE|EEE|HH|H|hh|h|mm|ss|a|'[^']*'/g, tok => {
      switch (tok) {
        case 'yyyy': return String(d.getFullYear());
        case 'MMMM': return d.toLocaleString(loc, { month: 'long' });
        case 'MMM': return d.toLocaleString(loc, { month: 'short' });
        case 'MM': return pad(d.getMonth() + 1);
        case 'M': return String(d.getMonth() + 1);
        case 'dd': return pad(d.getDate());
        case 'd': return String(d.getDate());
        case 'EEEEE': return d.toLocaleString(loc, { weekday: 'narrow' });
        case 'EEEE': return d.toLocaleString(loc, { weekday: 'long' });
        case 'EEE': return d.toLocaleString(loc, { weekday: 'short' });
        case 'HH': return pad(d.getHours());
        case 'H': return String(d.getHours());
        case 'hh': return pad((d.getHours() + 11) % 12 + 1);
        case 'h': return String((d.getHours() + 11) % 12 + 1);
        case 'mm': return pad(d.getMinutes());
        case 'ss': return pad(d.getSeconds());
        case 'a': return d.getHours() < 12 ? 'AM' : 'PM';
        default: return tok.slice(1, -1);
      }
    });
  },

  /** "46d 08h" once past a day, otherwise "4h 18m" / "0h 00m" (TrackIt's format). */
  dh(ms) {
    const h = Math.floor(ms / HOUR);
    return h >= 24 ? `${Math.floor(h / 24)}d ${pad(h % 24)}h` : `${h}h ${pad(Math.floor(ms / MIN) % 60)}m`;
  },
  /** "4h 18m", "18m", "0m". */
  hm(ms) {
    const m = Math.floor(ms / MIN);
    return m >= 60 ? `${Math.floor(m / 60)}h ${pad(m % 60)}m` : `${m}m`;
  },
  /** "4:18" */
  clock(ms) { const m = Math.floor(ms / MIN); return `${Math.floor(m / 60)}:${pad(m % 60)}`; },
  /** "01:02:03" */
  stopwatch(ms) {
    const s = Math.floor(Math.max(0, ms) / 1000);
    return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  },
  /** Part of session s that falls inside [from, to). */
  overlap(s, from, to) { return Math.max(0, Math.min(s.end, to) - Math.max(s.start, from)); },
};

// ---- period statistics ----

export const Periods = ['Day', 'Week', 'Month', 'Year', 'All'];

/**
 * Everything the Stats screen shows for one period window (port of PeriodStats.compute).
 * groupBy(session) -> key; default groups by subject.
 */
export function computeStats(all, period, offset, now = Date.now(), groupBy = s => s.subjectId) {
  const earliest = all.length ? Math.min(...all.map(s => s.start)) : now;
  let from, to;
  switch (period) {
    case 'Day': from = Time.addDays(Time.dayStart(now), offset); to = Time.addDays(from, 1); break;
    case 'Week': from = Time.addDays(Time.weekStart(now), 7 * offset); to = Time.addDays(from, 7); break;
    case 'Month': from = Time.addMonths(Time.monthStart(now), offset); to = Time.addMonths(from, 1); break;
    case 'Year': from = Time.addYears(Time.yearStart(now), offset); to = Time.addYears(from, 1); break;
    default: from = Time.dayStart(earliest); to = Time.addDays(Time.dayStart(now), 1);
  }
  const title = Time.fmt('MMM d, yyyy', from) + ' - ' + Time.fmt('MMM d, yyyy', to - 1);
  const inside = all.filter(s => s.end > from && s.start < to);
  const total = inside.reduce((a, s) => a + Time.overlap(s, from, to), 0);

  const byGroup = new Map();
  for (const s of inside) byGroup.set(s.group, (byGroup.get(s.group) || 0) + Time.overlap(s, from, to));
  const groups = [...byGroup.values()];

  const perDay = new Map();
  for (const s of inside) {
    let d = Time.dayStart(Math.max(s.start, from));
    while (d < Math.min(s.end, to)) {
      const next = Time.addDays(d, 1);
      perDay.set(d, (perDay.get(d) || 0) + Time.overlap(s, d, next));
      d = next;
    }
  }
  const hourly = new Array(24).fill(0);
  for (const s of inside) {
    let t = Math.max(s.start, from);
    const end = Math.min(s.end, to);
    while (t < end) {
      const hourEnd = Time.dayStart(t) + (Time.hourOf(t) + 1) * HOUR;
      const stop = Math.min(end, hourEnd);
      hourly[Time.hourOf(t)] += stop - t;
      t = stop;
    }
  }
  const buckets = buildBuckets(inside, period, from, to);
  const partMap = new Map();
  for (const s of inside) { const k = groupBy(s) ?? null; partMap.set(k, (partMap.get(k) || 0) + Time.overlap(s, from, to)); }
  const parts = [...partMap.entries()].sort((a, b) => b[1] - a[1]);
  const studiedDays = [...perDay.values()].filter(v => v > 0).length;
  const elapsedDays = Math.max(1, Math.floor((Math.min(to, Time.addDays(Time.dayStart(now), 1)) - from + DAY / 2) / DAY));
  return {
    from, to, title, total,
    sessionCount: groups.length,
    avgSession: groups.length ? Math.floor(total / groups.length) : 0,
    bestSession: groups.length ? Math.max(...groups) : 0,
    avgDay: studiedDays ? Math.floor(total / studiedDays) : 0,
    avgElapsed: Math.floor(total / elapsedDays),
    bestDay: perDay.size ? Math.max(...perDay.values()) : 0,
    buckets, hourly, parts,
  };
}

function buildBuckets(inside, period, from, to) {
  const sum = (a, b) => inside.reduce((x, s) => x + Time.overlap(s, a, b), 0);
  const edges = [], labels = [];
  if (period === 'Day') { edges.push(from); labels.push(String(Time.dayOfMonth(from))); }
  else if (period === 'Week') for (let i = 0; i < 7; i++) { const d = Time.addDays(from, i); edges.push(d); labels.push(Time.fmt('EEEEE', d)); }
  else if (period === 'Month') for (let d = from; d < to; d = Time.addDays(d, 1)) { edges.push(d); const n = Time.dayOfMonth(d); labels.push(n % 5 === 1 ? String(n) : ''); }
  else if (period === 'Year') for (let i = 0; i < 12; i++) { const m = Time.addMonths(from, i); edges.push(m); labels.push(i % 2 === 0 ? Time.fmt('MMM', m) : ''); }
  else for (let d = from; d < to; d = Time.addDays(d, 1)) { edges.push(d); labels.push(''); }
  edges.push(to);
  const showTop = period === 'Day' || period === 'Week';
  return labels.map((label, i) => { const ms = sum(edges[i], edges[i + 1]); return { label, top: showTop ? Time.clock(ms) : '', ms }; });
}

// ---- schedule ----

export const DAY_CODES = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const Schedule = {
  /** ISO weekday of t: 1 = Monday … 7 = Sunday. */
  weekday(t) { return (new Date(t).getDay() + 6) % 7 + 1; },

  occursOn(e, day) {
    const first = Time.dayStart(e.start);
    if (day < first || (e.until != null && day > Time.dayStart(e.until)) || (e.skipped || []).includes(day)) return false;
    switch (e.repeat) {
      case 'Daily': return true;
      case 'Weekly': return (e.days && e.days.length ? e.days : [Schedule.weekday(first)]).includes(Schedule.weekday(day));
      case 'Monthly': return Time.dayOfMonth(day) === Time.dayOfMonth(first);
      default: return day === first;
    }
  },

  /** [start, end] of the occurrence on day (same time of day as the first one). */
  on(e, day) {
    const s = day + Time.minuteOfDay(e.start) * MIN;
    return [s, s + Math.max(MIN, e.end - e.start)];
  },

  /** Occurrences touching [from, to) as {event, start, end}, in time order. */
  between(events, from, to) {
    const out = [];
    for (let day = Time.dayStart(from); day < to; day = Time.addDays(day, 1)) {
      for (const e of events) if (Schedule.occursOn(e, day)) {
        const [s, en] = Schedule.on(e, day);
        if (en > from && s < to) out.push({ event: e, start: s, end: en });
      }
    }
    return out.sort((a, b) => a.start - b.start);
  },

  nextReminder(events, now) {
    return Schedule.between(events.filter(e => e.notify), now, now + 14 * DAY).find(o => o.start > now) || null;
  },

  /** "Every week on Mon, Wed" */
  summary(e) {
    let s;
    switch (e.repeat) {
      case 'Daily': s = 'Every day'; break;
      case 'Weekly': s = 'Every week on ' + (e.days && e.days.length ? [...e.days] : [Schedule.weekday(e.start)]).sort((a, b) => a - b).map(d => DAY_NAMES[d - 1]).join(', '); break;
      case 'Monthly': s = 'Every month on day ' + Time.dayOfMonth(e.start); break;
      default: s = 'Once on ' + Time.fmt('EEE, d MMM', e.start);
    }
    return s + (e.until != null ? ' until ' + Time.fmt('d MMM yyyy', e.until) : '');
  },
};
