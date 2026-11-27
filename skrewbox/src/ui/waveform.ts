import type { Deck } from '../audio/deck';
import type { DeckState } from '../state';

const WINDOW = 6; // seconds visible in scrolling view

function fit(c: HTMLCanvasElement) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(c.clientWidth * dpr));
  const hgt = Math.max(1, Math.round(c.clientHeight * dpr));
  if (c.width !== w || c.height !== hgt) {
    c.width = w;
    c.height = hgt;
  }
  return { w, h: hgt, dpr };
}

export function drawScroll(c: HTMLCanvasElement, deck: Deck, ds: DeckState, accent: string) {
  const g = c.getContext('2d')!;
  const { w, h } = fit(c);
  g.clearRect(0, 0, w, h);
  const tr = deck.track;
  if (!tr) return;
  const pos = deck.position();
  const pps = w / WINDOW;
  const t0 = pos - WINDOW / 2;
  const mid = h / 2;
  const bps = tr.binsPerSec;

  // marked region
  if (ds.inPoint !== null) {
    const a = ds.inPoint;
    const b = ds.outPoint ?? pos;
    const x0 = (Math.min(a, b) - t0) * pps;
    const x1 = (Math.max(a, b) - t0) * pps;
    g.fillStyle = 'rgba(0,224,198,0.16)';
    g.fillRect(x0, 0, x1 - x0, h);
  }

  // beat grid
  if (deck.bpm > 0) {
    const bl = 60 / deck.bpm;
    let k = Math.ceil((t0 - deck.anchor) / bl);
    for (;;) {
      const t = deck.anchor + k * bl;
      if (t > t0 + WINDOW) break;
      const x = (t - t0) * pps;
      const bar = ((k % 4) + 4) % 4 === 0;
      g.fillStyle = bar ? 'rgba(255,240,220,0.35)' : 'rgba(255,240,220,0.12)';
      g.fillRect(Math.round(x), 0, bar ? 2 : 1, h);
      k++;
    }
  }

  const dur = tr.buffer.duration;
  for (let x = 0; x < w; x++) {
    const ta = t0 + x / pps;
    const tb = t0 + (x + 1) / pps;
    if (tb < 0 || ta > dur) continue;
    let mx = 0;
    let ml = 0;
    const ba = Math.max(0, Math.floor(ta * bps));
    const bb = Math.min(tr.peaks.length - 1, Math.max(ba, Math.floor(tb * bps)));
    for (let i = ba; i <= bb; i++) {
      if (tr.peaks[i] > mx) mx = tr.peaks[i];
      if (tr.low[i] > ml) ml = tr.low[i];
    }
    const hp = mx * mid * 0.95;
    const hl = Math.min(1, ml) * mid * 0.85;
    g.fillStyle = x < w / 2 ? 'rgba(170,90,255,0.55)' : accent;
    g.fillRect(x, mid - hp, 1, hp * 2);
    g.fillStyle = 'rgba(255,122,0,0.75)';
    g.fillRect(x, mid - hl, 1, hl * 2);
  }

  // chop loop region
  if (deck.chopBeats) {
    g.strokeStyle = '#00e0c6';
    g.lineWidth = 2;
    const L = deck.chopBeats * deck.beatLen;
    const s = deck.anchor + Math.floor((pos - deck.anchor) / L) * L;
    g.strokeRect((s - t0) * pps, 1, L * pps, h - 2);
  }

  g.fillStyle = '#fff4e0';
  g.fillRect(Math.floor(w / 2) - 1, 0, 2, h);
}

export function drawOverview(c: HTMLCanvasElement, deck: Deck) {
  const g = c.getContext('2d')!;
  const { w, h } = fit(c);
  g.clearRect(0, 0, w, h);
  const tr = deck.track;
  if (!tr) return;
  const n = tr.peaks.length;
  const per = n / w;
  for (let x = 0; x < w; x++) {
    let mx = 0;
    const a = Math.floor(x * per);
    const b = Math.floor((x + 1) * per);
    for (let i = a; i < b; i++) if (tr.peaks[i] > mx) mx = tr.peaks[i];
    const hp = mx * h * 0.9;
    g.fillStyle = 'rgba(255,42,157,0.55)';
    g.fillRect(x, h - hp, 1, hp);
  }
  const dur = tr.buffer.duration;
  g.fillStyle = '#00e0c6';
  g.fillRect(Math.round((deck.cuePoint / dur) * w), 0, 2, h);
  g.fillStyle = '#fff4e0';
  g.fillRect(Math.round((deck.position() / dur) * w), 0, 2, h);
}
