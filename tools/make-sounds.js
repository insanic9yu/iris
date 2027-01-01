// Creates Iris' own sounds in src/sounds/ (boot.wav, boot-reactor.wav, move.wav, menu.wav,
// menu-reactor.wav) by plain synthesis: sine tones, simple
// FM bells and a small reverb, no samples. The results belong to the project (GPL-3.0 like the rest of Iris).
// Deterministic: running it again gives the same files.
//   node tools/make-sounds.js
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'src', 'sounds');
const TAU = Math.PI * 2;
const hz = n => 440 * Math.pow(2, (n - 69) / 12); // MIDI note → frequency

// Small seeded random generator (mulberry32), so the files are the same on every run
function rng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Soft pad voice: a few harmonics with falling strength, slow attack and release, a little vibrato
function pad(buf, sr, start, len, freq, amp, attack, release) {
  const a = Math.floor(start * sr),
    n = Math.floor((len + release) * sr);
  for (let i = 0; i < n && a + i < buf.length; i++) {
    const t = i / sr;
    const env = t < attack ? Math.sin((t / attack) * Math.PI * 0.5) ** 2 : t < len ? 1 : Math.exp(-(t - len) / (release / 4));
    const vib = 1 + 0.0025 * Math.sin(TAU * 4.8 * t);
    let s = 0;
    for (let h = 1; h <= 5; h++) s += Math.sin(TAU * freq * h * vib * t + h) / (h * h);
    buf[a + i] += s * env * amp;
  }
}

// FM bell: carrier with a modulator whose depth decays, gives a soft glassy tone
function bell(buf, sr, start, freq, amp, decay, ratio = 3.5, index = 2.2) {
  const a = Math.floor(start * sr),
    n = Math.floor(decay * 5 * sr);
  for (let i = 0; i < n && a + i < buf.length; i++) {
    const t = i / sr;
    const env = Math.min(1, t / 0.004) * Math.exp(-t / decay);
    const mod = index * Math.exp(-t / (decay * 0.4)) * Math.sin(TAU * freq * ratio * t);
    buf[a + i] += Math.sin(TAU * freq * t + mod) * env * amp;
  }
}

// Reverb in the style of Freeverb: four combs with damping, two allpasses. Returns a new buffer (dry + wet).
function reverb(dry, sr, mix, room = 0.84, damp = 0.25) {
  const k = sr / 44100;
  const combs = [1116, 1188, 1277, 1356].map(d => ({ b: new Float32Array(Math.floor(d * k)), i: 0, f: 0 }));
  const alls = [556, 441].map(d => ({ b: new Float32Array(Math.floor(d * k)), i: 0 }));
  const out = new Float32Array(dry.length);
  for (let n = 0; n < dry.length; n++) {
    const x = dry[n] * 0.25;
    let y = 0;
    for (const c of combs) {
      const o = c.b[c.i];
      c.f = o * (1 - damp) + c.f * damp;
      c.b[c.i] = x + c.f * room;
      c.i = (c.i + 1) % c.b.length;
      y += o;
    }
    for (const a of alls) {
      const o = a.b[a.i];
      a.b[a.i] = y + o * 0.5;
      a.i = (a.i + 1) % a.b.length;
      y = o - y * 0.5;
    }
    out[n] = dry[n] * (1 - mix) + y * mix;
  }
  return out;
}

function normalize(buf, peak) {
  let m = 0;
  for (const v of buf) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < buf.length; i++) buf[i] *= peak / m;
  return buf;
}

// Short fade at both ends, against clicks
function edges(buf, sr, inS, outS) {
  const a = Math.floor(inS * sr),
    b = Math.floor(outS * sr);
  for (let i = 0; i < a && i < buf.length; i++) buf[i] *= i / a;
  for (let i = 0; i < b && i < buf.length; i++) buf[buf.length - 1 - i] *= i / b;
  return buf;
}

function writeWav(file, buf, sr) {
  const data = Buffer.alloc(buf.length * 2);
  for (let i = 0; i < buf.length; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf[i])) * 32767), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
  console.log(path.relative(process.cwd(), file), (buf.length / sr).toFixed(2) + ' s', Math.round((44 + data.length) / 1024) + ' KB');
}

// ---------- Boot: a rising bell arpeggio over a warm chord that swells and fades (about 7.5 s) ----------
function boot() {
  const sr = 44100,
    buf = new Float32Array(Math.floor(7.5 * sr));
  pad(buf, sr, 0, 1.2, hz(36), 0.35, 1.0, 2.5); // low C swell
  [72, 76, 79, 83, 86, 91].forEach((n, i) => bell(buf, sr, 0.35 + i * 0.2, hz(n), 0.22 - i * 0.015, 0.9));
  [48, 55, 64, 71, 74].forEach(n => pad(buf, sr, 1.5, 1.6, hz(n), 0.11, 0.9, 3.8)); // Cmaj9
  // no high bell on top at the end: a lone C7 there sounded like a handheld console's start beep
  return edges(normalize(reverb(buf, sr, 0.38), 0.85), sr, 0.005, 0.6);
}

// ---------- Boot "Reactor": a low hum that powers up, a pulse per ring of the sphere, a deep open chord (about 7.5 s).
// Everything stays below about 900 Hz: no beeps ----------
function bootReactor() {
  const sr = 44100,
    buf = new Float32Array(Math.floor(7.5 * sr));
  let ph = 0;
  // audible from the first moment (a switch-on thump, then the hum): a slow swell from silence sounded like it came late
  kick(buf, sr, 0.02, 0.5);
  for (let i = 0; i < 1.6 * sr; i++) {
    const t = i / sr;
    ph += (TAU * (70 + 55 * (t / 1.4) ** 2)) / sr;
    const env = Math.min(1, t / 0.04) * (0.5 + 0.5 * Math.min(1, t / 1.3) ** 2) * (t < 1.4 ? 1 : Math.exp(-(t - 1.4) / 0.06));
    buf[i] += (Math.sin(ph) + 0.35 * Math.sin(2 * ph) + 0.15 * Math.sin(3 * ph)) * env * 0.3;
  }
  [38, 45, 50, 57].forEach((n, i) => bass(buf, sr, 0.35 + i * 0.28, hz(n), 0.16 + i * 0.03, 0.2));
  kick(buf, sr, 1.45, 0.9);
  [38, 45, 52, 57, 64].forEach(n => pad(buf, sr, 1.45, 1.8, hz(n), 0.14, 0.15, 3.8)); // Dsus2
  bell(buf, sr, 1.5, hz(62), 0.12, 1.4, 1.5, 1.4);
  return edges(normalize(reverb(lowpass(buf, sr, 3000), sr, 0.42, 0.88), 0.85), sr, 0.005, 0.8);
}

// ---------- Move: a short, soft blip (about 0.25 s with its reverb tail) ----------
function move() {
  const sr = 44100,
    buf = new Float32Array(Math.floor(0.25 * sr));
  for (let i = 0; i < buf.length; i++) {
    const t = i / sr;
    const f = 980 + 420 * Math.min(1, t / 0.03);
    buf[i] = Math.sin(TAU * f * t) * Math.min(1, t / 0.002) * Math.exp(-t / 0.035) * 0.5;
  }
  return edges(normalize(reverb(buf, sr, 0.18, 0.6), 0.7), sr, 0.001, 0.05);
}

// ---------- Menu music: instruments ----------
// Electric piano in the style of a Rhodes: FM with a decaying index, plus a short metallic "tine" at the attack
function ep(buf, sr, start, freq, amp, dur) {
  const a = Math.floor(start * sr),
    n = Math.floor((dur + 0.4) * sr);
  for (let i = 0; i < n && a + i < buf.length; i++) {
    const t = i / sr;
    const env = Math.min(1, t / 0.003) * Math.exp(-t / (0.5 + dur * 0.6)) * (t < dur ? 1 : Math.exp(-(t - dur) / 0.08));
    const idx = 1.6 * Math.exp(-t / 0.22) + 0.25;
    const s = Math.sin(TAU * freq * t + idx * Math.sin(TAU * freq * t)) + 0.12 * Math.sin(TAU * freq * 14 * t) * Math.exp(-t / 0.04);
    buf[a + i] += s * env * amp;
  }
}
// Kalimba: a sine with a fast-fading inharmonic overtone
function kalimba(buf, sr, start, freq, amp) {
  const a = Math.floor(start * sr),
    n = Math.floor(2.5 * sr);
  for (let i = 0; i < n && a + i < buf.length; i++) {
    const t = i / sr;
    const s = Math.sin(TAU * freq * t) * Math.exp(-t / 0.7) + 0.35 * Math.sin(TAU * freq * 5.4 * t) * Math.exp(-t / 0.06);
    buf[a + i] += s * Math.min(1, t / 0.002) * amp;
  }
}
// Round bass: sine plus a little second harmonic, soft attack
function bass(buf, sr, start, freq, amp, dur) {
  const a = Math.floor(start * sr),
    n = Math.floor((dur + 0.2) * sr);
  for (let i = 0; i < n && a + i < buf.length; i++) {
    const t = i / sr;
    const env = Math.min(1, t / 0.015) * Math.exp(-t / 1.2) * (t < dur ? 1 : Math.exp(-(t - dur) / 0.05));
    buf[a + i] += (Math.sin(TAU * freq * t) + 0.25 * Math.sin(TAU * freq * 2 * t)) * env * amp;
  }
}
// Quiet, warm chord bed without vibrato (only two harmonics)
function bed(buf, sr, start, dur, freq, amp) {
  const a = Math.floor(start * sr),
    n = Math.floor((dur + 1.5) * sr);
  for (let i = 0; i < n && a + i < buf.length; i++) {
    const t = i / sr;
    const env = Math.min(1, t / 0.8) * (t < dur ? 1 : Math.exp(-(t - dur) / 0.4));
    buf[a + i] += (Math.sin(TAU * freq * t) + 0.2 * Math.sin(TAU * freq * 2 * t)) * env * amp;
  }
}
function kick(buf, sr, start, amp) {
  const a = Math.floor(start * sr),
    n = Math.floor(0.35 * sr);
  let ph = 0;
  for (let i = 0; i < n && a + i < buf.length; i++) {
    const t = i / sr;
    ph += (TAU * (48 + 70 * Math.exp(-t / 0.035))) / sr;
    buf[a + i] += Math.sin(ph) * Math.exp(-t / 0.12) * amp;
  }
}
function hat(buf, sr, start, amp, r) {
  const a = Math.floor(start * sr),
    n = Math.floor(0.08 * sr);
  let last = 0;
  for (let i = 0; i < n && a + i < buf.length; i++) {
    const w = r() * 2 - 1,
      hp = w - last; // crude high-pass: difference of white noise
    last = w;
    buf[a + i] += hp * Math.exp(-i / sr / 0.018) * amp;
  }
}
// Gentle one-pole low-pass for warmth
function lowpass(buf, sr, f) {
  const k = 1 - Math.exp((-TAU * f) / sr);
  let y = 0;
  for (let i = 0; i < buf.length; i++) buf[i] = y += k * (buf[i] - y);
  return buf;
}
// Render into loop + tail, add reverb, fold the tail onto the start: loops without a seam
function finish(buf, sr, L, mix, lp) {
  const wet = reverb(lowpass(buf, sr, lp), sr, mix);
  const n = Math.floor(L * sr),
    loop = new Float32Array(n);
  for (let i = 0; i < n; i++) loop[i] = wet[i];
  for (let i = n; i < wet.length; i++) loop[i - n] += wet[i];
  return normalize(loop, 0.8);
}

// Four chords, two bars each: F – G – Em – Am (bass note, then the chord tones)
const PROG = [
  [41, 53, 57, 60, 64], // Fmaj7
  [43, 55, 59, 62, 64], // G6
  [40, 52, 55, 59, 62], // Em7
  [45, 57, 60, 64, 67] // Am7
];

// A "E-piano": flowing eighth-note arpeggios on an electric piano, round bass, a quiet bed (84 bpm, 8 bars)
function menuA() {
  const sr = 32000,
    beat = 60 / 84,
    L = 32 * beat,
    buf = new Float32Array(Math.ceil((L + 5) * sr)),
    r = rng(11);
  const pattern = [0, 2, 3, 1, 2, 3, 2, 1]; // indices into the upper chord tones, one bar of eighths
  PROG.forEach((c, k) => {
    const t0 = k * 8 * beat,
      up = c.slice(1).map(n => n + 12);
    bed(buf, sr, t0, 8 * beat, hz(c[1]), 0.03);
    bed(buf, sr, t0, 8 * beat, hz(c[3]), 0.025);
    for (let bar = 0; bar < 2; bar++)
      pattern.forEach((p, j) => {
        const t = t0 + bar * 4 * beat + j * beat * 0.5;
        ep(buf, sr, t + (r() - 0.5) * 0.008, hz(up[p] + (bar === 1 && j === 7 ? 12 : 0)), 0.11 + r() * 0.03, beat * 0.45);
      });
    [0, 2.5, 4, 6, 7.5].forEach((b, j) => bass(buf, sr, t0 + b * beat, hz(c[0] + (j === 4 ? 7 : 0)), 0.32, beat * (j === 4 ? 0.4 : 1.3)));
  });
  return finish(buf, sr, L, 0.3, 6000);
}

// B "Kalimba": a playful, sparse melody on a kalimba over bass and bed (76 bpm, 8 bars)
function menuB() {
  const sr = 32000,
    beat = 60 / 76,
    L = 32 * beat,
    buf = new Float32Array(Math.ceil((L + 5) * sr));
  // Melody in beats (start, MIDI note), written for the four chords; rests are left out
  const mel = [
    [0, 72],
    [1, 76],
    [1.5, 77],
    [2, 76],
    [3, 72],
    [4.5, 69],
    [5, 72],
    [6, 74],
    [8, 74],
    [9, 79],
    [10, 76],
    [11.5, 74],
    [12, 71],
    [13, 74],
    [14, 76],
    [16, 76],
    [17, 79],
    [17.5, 81],
    [18, 79],
    [19, 76],
    [20.5, 74],
    [21, 71],
    [22, 74],
    [24, 72],
    [25, 76],
    [26, 81],
    [27, 79],
    [28, 76],
    [29.5, 72],
    [30, 74],
    [31, 76]
  ];
  mel.forEach(([b, n]) => kalimba(buf, sr, b * beat, hz(n), 0.2));
  PROG.forEach((c, k) => {
    const t0 = k * 8 * beat;
    c.slice(1).forEach(n => bed(buf, sr, t0, 8 * beat, hz(n), 0.018));
    [0, 3, 4, 7].forEach(b => bass(buf, sr, t0 + b * beat, hz(c[0]), 0.3, beat * 0.9));
  });
  return finish(buf, sr, L, 0.35, 7000);
}

// C "Lo-fi": electric piano chords, relaxed beat (kick, soft hats), bass (80 bpm, 8 bars)
function menuC() {
  const sr = 32000,
    beat = 60 / 80,
    L = 32 * beat,
    buf = new Float32Array(Math.ceil((L + 5) * sr)),
    r = rng(5);
  PROG.forEach((c, k) => {
    const t0 = k * 8 * beat,
      up = c.slice(1).map(n => n + 12);
    for (let bar = 0; bar < 2; bar++) {
      const b0 = t0 + bar * 4 * beat;
      [0, 1.5, 3].forEach((b, j) =>
        up.forEach((n, i) => ep(buf, sr, b0 + b * beat + i * 0.012, hz(n), j === 0 ? 0.07 : 0.05, beat * (j === 0 ? 1.3 : 0.9)))
      );
      [0, 2.5].forEach(b => kick(buf, sr, b0 + b * beat, 0.5));
      for (let h = 0; h < 8; h++) hat(buf, sr, b0 + h * beat * 0.5 + (h % 2 ? beat * 0.06 : 0), h % 2 ? 0.05 : 0.08, r);
      [0, 2.5, 3.5].forEach((b, j) => bass(buf, sr, b0 + b * beat, hz(c[0] + (j === 2 ? 12 : 0)), 0.3, beat * (j === 0 ? 2 : 0.6)));
    }
  });
  return finish(buf, sr, L, 0.22, 5000);
}

// ---------- Menu music of the theme "Reactor": calm and dark, in D like its startup sound. No drums, no catchy tune, little
// above 2 kHz, and a long loop (64 s), so it stays in the background ----------
// Slowly breathing pad: three slightly detuned voices of soft harmonics
function swell(buf, sr, start, len, freq, amp, fade) {
  const a = Math.floor(start * sr),
    n = Math.floor((len + fade) * sr);
  for (let i = 0; i < n && a + i < buf.length; i++) {
    const t = i / sr;
    // fades in and out with the same shape, so one chord melts into the next
    const env = t < fade ? Math.sin((t / fade) * Math.PI * 0.5) ** 2 : t < len ? 1 : Math.cos(((t - len) / fade) * Math.PI * 0.5) ** 2;
    const breath = 0.85 + 0.15 * Math.sin(TAU * 0.11 * (start + t) + freq);
    let s = 0;
    for (const d of [0.9975, 1, 1.0028])
      s += Math.sin(TAU * freq * d * t) + 0.22 * Math.sin(TAU * freq * 2 * d * t + 1) + 0.07 * Math.sin(TAU * freq * 3 * d * t + 2);
    buf[a + i] += (s / 3) * env * breath * amp;
  }
}
// Echo: a few quieter, duller repeats
function echo(buf, sr, time, feedback) {
  const d = Math.floor(time * sr);
  let y = 0;
  for (let i = d; i < buf.length; i++) {
    y += 0.35 * (buf[i - d] - y);
    buf[i] += y * feedback;
  }
  return buf;
}
// Four chords of 16 s: Dsus2 – B flat maj7 – G m9 – A sus4 (bass note, then the chord tones)
const NIGHT = [
  [38, 50, 57, 62, 64],
  [34, 50, 53, 57, 62],
  [31, 50, 55, 58, 69],
  [33, 52, 57, 62, 64]
];
function reactorMenu({ sparks, pulse, arp, seed }) {
  const sr = 22050,
    L = 64,
    r = rng(seed),
    pads = new Float32Array(Math.ceil((L + 9) * sr)),
    dots = new Float32Array(pads.length);
  NIGHT.forEach((c, k) => {
    const t0 = k * 16;
    c.slice(1).forEach((n, i) => swell(pads, sr, t0, 16, hz(n), 0.05 - i * 0.006, 5));
    swell(pads, sr, t0, 16, hz(c[0]), 0.1, 3); // deep floor
    // a few soft glass tones from the chord, never at the same places
    for (let j = 0; j < sparks; j++) {
      const n = c[1 + Math.floor(r() * 4)] + 12;
      bell(dots, sr, t0 + 2 + (j + r() * 0.6) * (12 / sparks), hz(n), 0.035 + r() * 0.015, 1.6, 2, 0.7);
    }
    // "heartbeat of the reactor": a muffled double thump
    if (pulse)
      for (let t = 0; t < 16; t += 4) {
        kick(pads, sr, t0 + t, pulse);
        kick(pads, sr, t0 + t + 0.34, pulse * 0.55);
      }
    // slow rising and falling figure, one tone per second
    if (arp) for (let j = 0; j < 16; j++) kalimba(dots, sr, t0 + j, hz(c[1 + [0, 1, 2, 3, 2, 1, 0, 2][j % 8]]), arp);
  });
  echo(dots, sr, 0.75, 0.55);
  for (let i = 0; i < pads.length; i++) pads[i] += dots[i];
  const loop = finish(pads, sr, L, 0.4, 2200);
  // sustained sound seems much louder than a beat: matched by its average level, not by its peak
  let sum = 0;
  for (const v of loop) sum += v * v;
  const k = 0.08 / Math.sqrt(sum / loop.length);
  for (let i = 0; i < loop.length; i++) loop[i] = Math.max(-0.8, Math.min(0.8, loop[i] * k));
  return loop;
}
const REACTOR = {
  standby: () => reactorMenu({ sparks: 3, pulse: 0, arp: 0, seed: 21 }), // pads and a few glass tones
  pulse: () => reactorMenu({ sparks: 2, pulse: 0.16, arp: 0, seed: 4 }), // with the heartbeat
  orbit: () => reactorMenu({ sparks: 0, pulse: 0, arp: 0.035, seed: 9 }) // with the slow figure
};
const reactorPick = 'standby'; // the variant that ships as src/sounds/menu-reactor.wav

const MENU = { a: menuA, b: menuB, c: menuC };
const pick = 'c'; // the variant that ships as src/sounds/menu.wav

if (process.argv.includes('--preview')) {
  // node tools/make-sounds.js --preview: all variants into backup/sound-previews/ (ignored by Git) to listen and choose
  const dir = path.join(__dirname, '..', 'backup', 'sound-previews');
  fs.mkdirSync(dir, { recursive: true });
  for (const k of Object.keys(MENU)) writeWav(path.join(dir, 'menu-' + k + '.wav'), MENU[k](), 32000);
  for (const k of Object.keys(REACTOR)) writeWav(path.join(dir, 'menu-reactor-' + k + '.wav'), REACTOR[k](), 22050);
} else {
  fs.mkdirSync(OUT, { recursive: true });
  writeWav(path.join(OUT, 'boot.wav'), boot(), 44100);
  writeWav(path.join(OUT, 'boot-reactor.wav'), bootReactor(), 44100);
  writeWav(path.join(OUT, 'move.wav'), move(), 44100);
  writeWav(path.join(OUT, 'menu.wav'), MENU[pick](), 32000);
  writeWav(path.join(OUT, 'menu-reactor.wav'), REACTOR[reactorPick](), 22050);
}
