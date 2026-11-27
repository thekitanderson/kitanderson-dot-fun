import './style.css';
import { Engine } from './audio/engine';
import { analyzeTrack } from './audio/analysis';
import { renderDemo, DEMO_NAME } from './audio/demo';
import * as A from './actions';
import { state } from './state';
import { buildApp } from './ui/app';
import { syncAll } from './ui/widgets';
import { bindKeyboard } from './input/keyboard';
import { startLiquid } from './visual/liquid';

const E = new Engine();
A.bindEngine(E);

const app = document.getElementById('app')!;
buildApp(E, app);
bindKeyboard();

// unlock audio on first gesture (autoplay policy)
const unlock = () => E.resume();
window.addEventListener('pointerdown', unlock, { capture: true });
window.addEventListener('keydown', unlock, { capture: true });

// ---- audio analysis for visuals ----
const freq = new Uint8Array(E.analyser.frequencyBinCount);
const binHz = E.ctx.sampleRate / E.analyser.fftSize;
function band(lo: number, hi: number) {
  const a = Math.floor(lo / binHz);
  const b = Math.ceil(hi / binHz);
  let s = 0;
  for (let i = a; i <= b; i++) s += freq[i];
  return s / ((b - a + 1) * 255);
}

let strobeAt = -1e9;
let lastFlashSeen = 0;
function flashAmount(now: number) {
  if (state.flash !== lastFlashSeen) {
    lastFlashSeen = state.flash;
    if (state.strobe && now - strobeAt > 333) strobeAt = now; // max 3 flashes/sec
  }
  if (!state.strobe) return 0;
  return Math.max(0, 1 - (now - strobeAt) / 110);
}

const bg = document.getElementById('liquid') as HTMLCanvasElement;
const strobeEl = document.getElementById('strobe')!;
const vis = startLiquid(bg, () => {
  E.analyser.getByteFrequencyData(freq);
  const audible = E.decks
    .map((d, i) => ({ d, w: E.ch[i].gain.value }))
    .filter(({ d, w }) => d.playing && w > 0.05);
  let rate = 0;
  if (audible.length) {
    const tw = audible.reduce((s, x) => s + x.w, 0);
    rate = audible.reduce((s, x) => s + x.d.rate * (x.d.mode === 'brake' ? 0.3 : 1) * x.w, 0) / tw;
  }
  const f = flashAmount(performance.now());
  strobeEl.style.opacity = String(f * 0.85);
  return { bass: Math.min(1, band(30, 140) * 1.5), mid: band(400, 2500) * 1.6, rate, flash: f * 0.6 };
});

// title melt follows the liquid clock (slows when screwed)
const turb = document.getElementById('melt-turb');
let titleFrame = 0;

function loop() {
  syncAll();
  document.body.classList.toggle('film', state.film);
  if (turb && titleFrame++ % 2 === 0) {
    const t = vis.clock();
    turb.setAttribute('baseFrequency', `${(0.010 + 0.004 * Math.sin(t * 0.7)).toFixed(4)} ${(0.03 + 0.012 * Math.sin(t * 0.43 + 1)).toFixed(4)}`);
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---- demo loop on both decks ----
renderDemo(E.ctx.sampleRate).then((buf) => {
  const t = analyzeTrack(E.ctx, buf, DEMO_NAME);
  A.loadTrackBoth(t);
  (window as unknown as { __skrew: unknown }).__skrew = { E, A, state, vis };
});
