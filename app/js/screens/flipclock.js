// TrackIt's full-screen timer (port of FlipClock.kt): six split-flap tiles (HH:MM:SS) on a card under
// the subject name. Each digit change folds the old top half down around the hinge.
// Measurements (dp, 933 x 420 landscape): card 789 x 176, tiles 108 x 148, 5 dp pair gap, 45 dp colon gap.
//
// Web: a full-screen page layer (covers the tabs). Android hides the system bars and turns to landscape;
// here we ask for element fullscreen / a landscape lock where the browser allows it and ignore refusals.
// The screen is kept awake with a Wake Lock where available. Tap anywhere or press Escape to close.

import { App, html } from '../ui/app.js';

const pad2 = n => String(n).padStart(2, '0');

/**
 * Opens the flip clock. Call from a tap (fullscreen needs a user gesture).
 * title(ctx) / elapsed(ctx) are read on every tick, so the clock follows the live timer; strings and
 * numbers are accepted too. accent: CSS colour.
 */
export function openFlipClock({ title, elapsed, accent = 'var(--primary)' }) {
  const val = (v, ctx) => (typeof v === 'function' ? v(ctx) : v);
  let closed = false, lock = null, wasFull = false;

  // System bars hidden (Android) → element fullscreen where supported.
  const root = document.documentElement;
  try {
    const req = root.requestFullscreen || root.webkitRequestFullscreen;
    const r = req?.call(root);
    const landscape = () => { try { screen.orientation?.lock?.('landscape')?.catch?.(() => {}); } catch {} };
    if (r && r.then) r.then(landscape, () => {}); else landscape();
  } catch {}

  // view.keepScreenOn = true
  const wake = async () => {
    try {
      if (closed || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
      lock = await navigator.wakeLock.request('screen');
      if (closed) { lock.release().catch(() => {}); lock = null; }
    } catch {}
  };
  const onVisible = () => { if (document.visibilityState === 'visible') wake(); };
  const onResize = () => App.render();
  // Leaving fullscreen with the browser's own Escape closes the clock, like Back on Android.
  const onFs = () => {
    const full = !!(document.fullscreenElement || document.webkitFullscreenElement);
    if (full) wasFull = true;
    else if (wasFull && !closed) App.pop(id);
  };
  wake();
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('resize', onResize);
  document.addEventListener('fullscreenchange', onFs);
  document.addEventListener('webkitfullscreenchange', onFs);

  const id = App.push({
    kind: 'page', cls: 'flip-layer', flipClock: true,
    actions: { fcClose: () => App.pop(id) },
    onClose() {
      closed = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('webkitfullscreenchange', onFs);
      try { lock?.release?.().catch?.(() => {}); } catch {}
      lock = null;
      try { screen.orientation?.unlock?.(); } catch {}
      try {
        if (document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {});
        else if (document.webkitFullscreenElement) document.webkitExitFullscreen?.();
      } catch {}
    },
    render: ctx => {
      const s = Math.max(0, Math.floor((val(elapsed, ctx) || 0) / 1000));
      const digits = pad2(Math.min(99, Math.floor(s / 3600))) + pad2(Math.floor(s / 60) % 60) + pad2(s % 60);
      // Scale the 789 dp design to the screen (Android: down only, 0.4–1; the iPad may also grow it a little,
      // as long as the card still fits the height).
      const W = window.innerWidth, H = window.innerHeight;
      const k = Math.max(0.4, Math.min((W - 40) / 789, (H - 120) / 176, 1.4));
      const tiles = [];
      for (let pair = 0; pair < 3; pair++) {
        if (pair > 0) tiles.push(html`<div class="fc-colon"><i></i><i></i></div>`);
        tiles.push(tile(digits[pair * 2]));
        tiles.push(html`<div class="fc-gap"></div>`);
        tiles.push(tile(digits[pair * 2 + 1]));
      }
      return html`<div class="fc" data-act="fcClose" style="--accent:${val(accent, ctx)};--k:${k.toFixed(4)}" aria-label="Close full screen timer">
        <div class="fc-col">
          <div class="fc-title">${val(title, ctx)}</div>
          <div class="fc-card">${tiles}</div>
        </div></div>`;
    },
    afterRender: el => { if (el) flip(el); },
  });
  return id;
}

/** One split-flap tile. Its insides belong to flip() (data-keep), the renderer only updates data-d. */
const tile = d => html`<div class="fc-tile" data-d="${d}" data-keep><div class="fc-anim">
  <div class="fc-half fc-top"><span>${d}</span></div>
  <div class="fc-half fc-bot"><span>${d}</span></div>
  <div class="fc-flap fc-flap-top"><span>${d}</span></div>
  <div class="fc-flap fc-flap-bot"><span>${d}</span></div>
  <div class="fc-hinge"></div></div></div>`;

const FALL = 220, RISE = 260; // ms: old top half falls to 90°, then the new bottom half comes down flat

/** Starts the fold on every tile whose digit changed. */
function flip(root) {
  for (const t of root.querySelectorAll('.fc-tile')) {
    const a = t.firstElementChild;
    if (!a) continue;
    const d = t.dataset.d;
    if (a._shown === undefined) { a._shown = d; continue; }
    if (a._shown === d) continue;
    const prev = a._shown;
    a._shown = d;
    const [top, bot, flapTop, flapBot] = [...a.children].map(c => c.firstElementChild);
    // Static halves: new digit on top, old digit on the bottom until the flap lands.
    top.textContent = d;
    bot.textContent = prev;
    flapTop.textContent = prev; // falling flap: old top half
    flapBot.textContent = d;    // rising flap: new bottom half
    a.classList.remove('flip');
    void a.offsetWidth; // restart the CSS animations
    a.classList.add('flip');
    clearTimeout(a._t);
    a._t = setTimeout(() => { bot.textContent = a._shown; a.classList.remove('flip'); }, FALL + RISE);
  }
}
