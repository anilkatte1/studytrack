// Pomodoro, focus-length and schedule alerts (port of the alarm half of Background.kt).
// A web page cannot wake itself up, so these fire while StudyTrack is open (or the moment it is
// reopened); each alert plays a sound, vibrates where supported and shows a notification when allowed.

import { MIN, Schedule, Time } from './time.js';
import { timerElapsed } from './model.js';
import { Repo, Store } from './store.js';

const FIRED_KEY = 'studytrack.fired.v1';
let fired = loadFired();
let onAlert = () => {};

export const Alerts = {
  /** cb(title, text) shows the in-app banner. */
  init(cb) { onAlert = cb; },

  /** Asks for notification permission (must be called from a tap). */
  async enableNotifications() {
    if (!('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'granted') return 'granted';
    return Notification.requestPermission();
  },

  /** Called every clock tick by the shell. */
  check(now = Date.now()) {
    const d = Store.data, t = d.timer, s = d.settings;
    if (t && t.runStart !== 0 && (s.pomodoro || s.reminderAlarm)) {
      const key = `focus:${t.group}:${t.rounds}`;
      if (timerElapsed(t, now) >= s.focusMin * MIN && !fired.has(key)) {
        mark(key);
        if (s.pomodoro) {
          Repo.startBreak();
          const bu = Store.data.timer?.breakUntil || now;
          alert('Focus block complete', `Time for a ${Math.floor((bu - Date.now()) / MIN) + 1} min break`, true);
        } else {
          alert('Focus time reached', `${Time.hm(s.focusMin * MIN)} of study — take a short break?`, true);
        }
      }
    }
    if (t && t.breakUntil > 0 && now >= t.breakUntil) {
      const key = `break:${t.group}:${t.rounds}`;
      if (!fired.has(key)) { mark(key); alert('Break over', 'Tap Resume to start the next focus block', true); }
    }
    // Schedule reminders that started within the last 10 minutes.
    for (const o of Schedule.between(d.events.filter(e => e.notify), now - 10 * MIN, now + MIN)) {
      if (o.start > now) continue;
      const key = `remind:${o.event.id}:${o.start}`;
      if (fired.has(key)) continue;
      mark(key);
      alert('Study time', `${o.event.title} · ${Time.fmt('h:mm a', o.start)} – ${Time.fmt('h:mm a', o.end)}`, false);
    }
  },

  /** Short test chime (Settings). */
  test() { chime(Store.data.settings.subtleAlarm); },
};

function alert(title, text, timerAlert) {
  const s = Store.data.settings;
  if (!timerAlert || s.reminderAlarm || s.pomodoro) chime(s.subtleAlarm);
  try { navigator.vibrate?.([0, 250, 150, 250]); } catch {}
  onAlert(title, text);
  if ('Notification' in window && Notification.permission === 'granted') {
    navigator.serviceWorker?.getRegistration().then(reg => {
      if (reg) reg.showNotification(title, { body: text, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'studytrack-' + title });
      else new Notification(title, { body: text });
    }).catch(() => {});
  }
}

let ctx = null;
/** A soft two-note chime, or a 4 s alarm pattern when Subtle Alarm is off. */
export function chime(subtle = true) {
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    const t0 = ctx.currentTime + 0.02;
    const notes = subtle ? [[880, 0], [1318.5, 0.18]] : Array.from({ length: 16 }, (_, i) => [i % 2 ? 1046.5 : 784, i * 0.25]);
    for (const [f, at] of notes) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = subtle ? 'sine' : 'square';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + at);
      g.gain.linearRampToValueAtTime(subtle ? 0.25 : 0.12, t0 + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + at + (subtle ? 1.2 : 0.22));
      o.connect(g).connect(ctx.destination);
      o.start(t0 + at); o.stop(t0 + at + (subtle ? 1.3 : 0.24));
    }
  } catch (e) { console.warn('chime', e); }
}

/** iOS only lets audio start after a tap: unlock on the first one. */
export function unlockAudio() {
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch {}
}

function mark(key) {
  fired.add(key);
  const arr = [...fired].slice(-300);
  fired = new Set(arr);
  try { localStorage.setItem(FIRED_KEY, JSON.stringify(arr)); } catch {}
}
function loadFired() { try { return new Set(JSON.parse(localStorage.getItem(FIRED_KEY)) || []); } catch { return new Set(); } }
