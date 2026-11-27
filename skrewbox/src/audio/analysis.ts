// Offline track analysis: waveform peaks, tempo and beat-phase.

export interface Track {
  name: string;
  buffer: AudioBuffer;
  rev: AudioBuffer;
  peaks: Float32Array; // full-band abs max per bin
  low: Float32Array; // low-band abs max per bin
  binsPerSec: number;
  bpm: number; // detected source tempo (0 if unknown)
  anchor: number; // time (s) of a beat in the source
  gain: number; // auto-gain applied on the deck (>= 1)
}

const TARGET_DB = -14; // gated RMS target, pre-limiter
const MAX_BOOST_DB = 12;

/** Gated RMS loudness (dBFS): ignores near-silent 400 ms blocks. */
export function loudnessDb(m: Float32Array, sr: number): number {
  const blk = Math.floor(sr * 0.4);
  let sum = 0;
  let n = 0;
  for (let s = 0; s + blk <= m.length; s += blk) {
    let e = 0;
    for (let i = s; i < s + blk; i++) e += m[i] * m[i];
    e /= blk;
    if (e > 1e-5) {
      sum += e;
      n++;
    }
  }
  return n ? 10 * Math.log10(sum / n) : -100;
}

export const BINS_PER_SEC = 150;

function mono(buf: AudioBuffer): Float32Array {
  const n = buf.length;
  const out = new Float32Array(n);
  const ch = buf.numberOfChannels;
  for (let c = 0; c < ch; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += d[i] / ch;
  }
  return out;
}

function reverse(ctx: BaseAudioContext, buf: AudioBuffer): AudioBuffer {
  const r = ctx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const src = buf.getChannelData(c);
    const dst = r.getChannelData(c);
    const n = src.length;
    for (let i = 0; i < n; i++) dst[i] = src[n - 1 - i];
  }
  return r;
}

export function detectTempo(m: Float32Array, sr: number): { bpm: number; anchor: number } {
  const dur = m.length / sr;
  const start = dur > 60 ? Math.min(30, dur * 0.15) : 0;
  const len = Math.min(120, dur - start);
  if (len < 4) return { bpm: 0, anchor: 0 };
  const hop = Math.round(sr / 200);
  const fps = sr / hop; // exact frame rate (hop is rounded)
  const s0 = Math.floor(start * sr);
  const frames = Math.floor((len * sr) / hop);
  const a = 1 - Math.exp((-2 * Math.PI * 180) / sr);
  let lp = 0;
  const onset = new Float32Array(frames);
  let prevL = 0;
  let prevF = 0;
  for (let f = 0; f < frames; f++) {
    let eL = 0;
    let eF = 0;
    const base = s0 + f * hop;
    for (let i = 0; i < hop; i++) {
      const x = m[base + i] || 0;
      lp += a * (x - lp);
      eL += lp * lp;
      eF += x * x;
    }
    const l = Math.log(1 + eL * 1000);
    const fl = Math.log(1 + eF * 1000);
    onset[f] = Math.max(0, l - prevL) + 0.6 * Math.max(0, fl - prevF);
    prevL = l;
    prevF = fl;
  }
  // smooth onsets (~25 ms) so swing / loose timing still lands on the grid
  const sm = new Float32Array(frames);
  const K = [0.25, 0.5, 1, 0.5, 0.25];
  for (let f = 0; f < frames; f++) {
    let s = 0;
    for (let j = -2; j <= 2; j++) s += (onset[f + j] || 0) * K[j + 2];
    sm[f] = s;
  }
  let mean = 0;
  for (let f = 0; f < frames; f++) mean += sm[f];
  mean /= frames;

  // comb search: for each tempo, the best phase of mean onset on beat positions.
  // Octave ambiguity (x2 / /2) is settled by a prior centred on 95 BPM;
  // the UI has x2 and /2 buttons for when it guesses wrong.
  const evalTempo = (bpm: number) => {
    const P = (60 / bpm) * fps;
    let best = -Infinity;
    let bestPh = 0;
    for (let ph = 0; ph < P; ph += 1) {
      let on = 0;
      let n = 0;
      for (let x = ph; x < frames - 1; x += P) {
        on += sm[Math.round(x)];
        n++;
      }
      if (!n) continue;
      const s = on / n;
      if (s > best) {
        best = s;
        bestPh = ph;
      }
    }
    return { s: best, ph: bestPh };
  };
  const prior = (bpm: number) => Math.exp(-0.5 * Math.pow(Math.log2(bpm / 95) / 0.5, 2));
  let bestBpm = 0;
  let bestScore = -Infinity;
  for (let b = 60; b <= 180; b += 0.5) {
    const sc = evalTempo(b).s * prior(b);
    if (sc > bestScore) {
      bestScore = sc;
      bestBpm = b;
    }
  }
  if (!bestBpm || bestScore <= mean * 0.05) return { bpm: 0, anchor: 0 };
  // refine to 0.1 BPM
  let fine = bestBpm;
  let fineScore = -Infinity;
  let fineRes = { s: 0, ph: 0 };
  for (let b = bestBpm - 0.6; b <= bestBpm + 0.6; b += 0.1) {
    const r = evalTempo(b);
    if (r.s > fineScore) {
      fineScore = r.s;
      fine = b;
      fineRes = r;
    }
  }
  const bpm = Math.round(fine * 10) / 10;
  const beatLen = 60 / bpm;
  let anchor = start + fineRes.ph / fps;
  anchor = ((anchor % beatLen) + beatLen) % beatLen;
  return { bpm, anchor };
}

export function analyzeTrack(ctx: BaseAudioContext, buffer: AudioBuffer, name: string): Track {
  const m = mono(buffer);
  const sr = buffer.sampleRate;
  const bins = Math.ceil(buffer.duration * BINS_PER_SEC);
  const per = sr / BINS_PER_SEC;
  const peaks = new Float32Array(bins);
  const low = new Float32Array(bins);
  const a = 1 - Math.exp((-2 * Math.PI * 200) / sr);
  let lp = 0;
  for (let b = 0; b < bins; b++) {
    let mx = 0;
    let ml = 0;
    const s = Math.floor(b * per);
    const e = Math.min(m.length, Math.floor((b + 1) * per));
    for (let i = s; i < e; i++) {
      const x = m[i];
      lp += a * (x - lp);
      const ax = x < 0 ? -x : x;
      const al = lp < 0 ? -lp : lp;
      if (ax > mx) mx = ax;
      if (al > ml) ml = al;
    }
    peaks[b] = mx;
    low[b] = ml;
  }
  const { bpm, anchor } = detectTempo(m, sr);
  const boostDb = Math.min(MAX_BOOST_DB, Math.max(0, TARGET_DB - loudnessDb(m, sr)));
  const gain = Math.pow(10, boostDb / 20);
  return { name, buffer, rev: reverse(ctx, buffer), peaks, low, binsPerSec: BINS_PER_SEC, bpm, anchor, gain };
}
