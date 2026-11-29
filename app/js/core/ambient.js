// Focus sounds, synthesised on the fly (no audio files): the same twelve choices as TrackIt's
// Ambient Sound sheet. Port of system/Ambient.kt — each is a small mix of shaped noise and simple
// synthesised events, generated with the same algorithms at the same 22 050 Hz rate.
//
// Android streams samples from a thread forever; a web page cannot, so each kind is rendered once into a
// ~20 s AudioBuffer whose end is cross-faded into its start (no click at the seam) and played as a loop.
// iOS only lets audio start from a tap: call Ambient.unlock() inside the tap handler that starts the timer.

const RATE = 22050;
const VOLUME = 0.45;

const kinds = [
  ['none', 'None'], ['crowd', 'Crowd'], ['bird', 'Bird'], ['fan', 'Fan'],
  ['forest', 'Forest'], ['ocean', 'Ocean'], ['rain', 'Rain'], ['cafe', 'Cafe'],
  ['river', 'River'], ['thunder', 'Thunder'], ['filler', 'Filler'], ['chime', 'Chime'],
];
const KNOWN = new Set(kinds.map(k => k[0]));

let ac = null;          // AudioContext
let playing = 'none';
let node = null;        // { src, gain }
const cache = new Map(); // kind -> AudioBuffer

export const Ambient = {
  /** [key, label] pairs in sheet order. */
  kinds,
  get playing() { return playing; },

  /** Creates / resumes the audio context; call from a user tap (iOS). */
  unlock() {
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') ac.resume().catch(() => {});
    } catch {}
  },

  play(kind) {
    if (kind === playing) return;
    Ambient.stop();
    if (kind === 'none' || !KNOWN.has(kind)) return;
    playing = kind;
    try {
      Ambient.unlock();
      if (!ac) return;
      let buf = cache.get(kind);
      if (!buf) { buf = toBuffer(render(kind)); cache.set(kind, buf); }
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = ac.createGain();
      const t0 = ac.currentTime;
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(VOLUME, t0 + 0.4);
      src.connect(gain).connect(ac.destination);
      src.start();
      node = { src, gain };
      // Started without a tap (e.g. the app reopened on a running timer): begin on the next one.
      if (ac.state === 'suspended') resumeOnNextTap();
    } catch (e) { console.warn('ambient', e); }
  },

  stop() {
    playing = 'none';
    if (!node) return;
    const { src, gain } = node;
    node = null;
    try {
      const t0 = ac.currentTime;
      gain.gain.cancelScheduledValues(t0);
      gain.gain.setValueAtTime(gain.gain.value, t0);
      gain.gain.linearRampToValueAtTime(0, t0 + 0.15);
      src.stop(t0 + 0.2);
    } catch { try { src.stop(); } catch {} }
  },
};

function resumeOnNextTap() {
  const go = () => {
    for (const e of ['pointerdown', 'touchend', 'keydown']) document.removeEventListener(e, go, true);
    if (ac && ac.state === 'suspended') ac.resume().catch(() => {});
  };
  for (const e of ['pointerdown', 'touchend', 'keydown']) document.addEventListener(e, go, true);
}

/** Float32 samples at RATE → AudioBuffer (resampled if this browser refuses 22 050 Hz buffers). */
function toBuffer(data) {
  try {
    const b = ac.createBuffer(1, data.length, RATE);
    b.getChannelData(0).set(data);
    return b;
  } catch {
    const sr = ac.sampleRate, n = Math.floor(data.length * sr / RATE);
    const b = ac.createBuffer(1, n, sr), out = b.getChannelData(0);
    for (let i = 0; i < n; i++) {
      const x = i * RATE / sr, j = Math.floor(x), f = x - j;
      out[i] = data[j % data.length] * (1 - f) + data[(j + 1) % data.length] * f;
    }
    return b;
  }
}

// ---- synthesis (same algorithms as Ambient.kt) ----

const rnd = (a, b) => a + Math.random() * (b - a);
const rndInt = (a, b) => a + Math.floor(Math.random() * (b - a)); // [a, b)
const oneIn = n => Math.random() * n < 1;                          // Random.nextInt(n) == 0
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const TAU = 2 * Math.PI;

/** One-pole low-pass. */
class Lp { constructor(a) { this.a = a; this.y = 0; } f(x) { this.y += this.a * (x - this.y); return this.y; } }

/** Short decaying sine "events" (bird chirps, chimes, cup clinks). */
class Voice {
  constructor(freq, sweep, len, decay, amp) { Object.assign(this, { freq, sweep, len, decay, amp, t: 0, phase: 0 }); }
  next() {
    const k = this.t / RATE;
    this.phase += TAU * (this.freq + this.sweep * k) / RATE;
    const env = Math.exp(-this.decay * k) * Math.min(1, this.t / 60);
    this.t++;
    return this.amp * env * (Math.sin(this.phase) + 0.3 * Math.sin(2 * this.phase));
  }
  get done() { return this.t >= this.len; }
}

/** Renders one seamless loop of a kind. */
function render(kind) {
  const seconds = kind === 'thunder' ? 30 : 20;   // thunder rolls are rare: give the loop room for one
  const N = seconds * RATE, F = Math.floor(1.5 * RATE); // loop length, cross-fade length
  const raw = new Float32Array(N + F);

  let brown = 0;
  const pink = new Float64Array(7);
  const white = () => rnd(-1, 1);
  const pinkN = () => {
    const w = white();
    pink[0] = 0.99886 * pink[0] + w * 0.0555179; pink[1] = 0.99332 * pink[1] + w * 0.0750759;
    pink[2] = 0.96900 * pink[2] + w * 0.1538520; pink[3] = 0.86650 * pink[3] + w * 0.3104856;
    pink[4] = 0.55000 * pink[4] + w * 0.5329522; pink[5] = -0.7616 * pink[5] - w * 0.0168980;
    const out = pink[0] + pink[1] + pink[2] + pink[3] + pink[4] + pink[5] + pink[6] + w * 0.5362; pink[6] = w * 0.115926;
    return out * 0.11;
  };
  const brownN = () => { brown = clamp(brown + 0.02 * white(), -1, 1); return brown * 3.0; };

  let voices = [];
  const lp1 = new Lp(0.05), lp2 = new Lp(0.12), lp3 = new Lp(0.02), rumbleLp = new Lp(0.004);
  const babble = Array.from({ length: 4 }, () => Math.random());
  let rumble = 0, rumbles = 0;
  const pentatonic = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.7];

  for (let n = 0; n < raw.length; n++) {
    const t = n / RATE;
    // Random events
    switch (kind) {
      case 'bird': case 'forest':
        if (oneIn(RATE * (kind === 'bird' ? 1 : 3))) {
          const f = rnd(2200, 4200);
          const count = rndInt(2, 6);
          for (let k = 0; k < count; k++) {
            const v = new Voice(f, rnd(-6000, 6000), Math.floor(RATE / 12), 30.0, 0.16);
            v.t = -k * Math.floor(RATE / 9);
            voices.push(v);
          }
        }
        break;
      case 'chime': if (oneIn(RATE * 2)) voices.push(new Voice(pentatonic[rndInt(0, pentatonic.length)], 0, RATE * 4, 1.2, 0.18)); break;
      case 'cafe': if (oneIn(RATE * 4)) voices.push(new Voice(rnd(2500, 4000), 0, Math.floor(RATE / 3), 18.0, 0.08)); break;
      case 'thunder':
        // Web: a loop must contain at least one roll, so force one if chance gave none by 40 %.
        if (oneIn(RATE * 14) || (rumbles === 0 && n === Math.floor(N * 0.4))) { rumble = 1; rumbles++; }
        break;
    }
    let v;
    switch (kind) {
      case 'crowd': case 'cafe': {
        // Babble: band-limited noise, amplitude moving at syllable rate.
        let b = 0;
        for (let k = 0; k < 4; k++) b += (0.5 + 0.5 * Math.sin(TAU * (3 + k) * t + babble[k] * 6)) * pinkN();
        v = lp2.f(b) * (kind === 'cafe' ? 0.6 : 0.9) + (kind === 'cafe' ? pinkN() * 0.25 : 0);
        break;
      }
      case 'bird': v = pinkN() * 0.08; break;
      case 'fan': v = lp2.f(brownN()) * 0.8 + 0.04 * Math.sin(TAU * 50 * t); break;
      case 'forest': v = lp1.f(pinkN()) * (0.8 + 0.4 * Math.sin(TAU * 0.07 * t)); break;
      case 'ocean': v = lp1.f(brownN()) * (0.25 + 0.75 * (0.5 + 0.5 * Math.sin(TAU * t / 8.0))); break;
      case 'rain': v = pinkN() * 0.6 + white() * 0.12 + (oneIn(900) ? white() * 0.6 : 0); break;
      case 'river': v = lp2.f(pinkN()) * (0.75 + 0.25 * Math.sin(TAU * 0.6 * t)); break;
      case 'thunder':
        rumble *= 0.99997;
        v = pinkN() * 0.35 + rumbleLp.f(brownN()) * rumble * 6.0;
        break;
      case 'filler': v = white() * 0.35; break;
      case 'chime': v = lp3.f(pinkN()) * 0.3; break;
      default: v = 0;
    }
    if (voices.length) {
      for (const vo of voices) { if (vo.t >= 0) v += vo.next(); else vo.t++; }
      if (voices.some(vo => vo.done)) voices = voices.filter(vo => !vo.done);
    }
    raw[n] = clamp(v, -1, 1);
  }

  // Seamless loop: the tail after N fades into the head (equal power, the parts are uncorrelated).
  const out = raw.subarray(0, N);
  for (let i = 0; i < F; i++) {
    const a = i / F;
    out[i] = clamp(raw[i] * Math.sqrt(a) + raw[N + i] * Math.sqrt(1 - a), -1, 1);
  }
  return out;
}
