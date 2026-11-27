import * as A from '../actions';
import type { DeckId } from '../actions';
import type { Engine } from '../audio/engine';
import { state, normToRate, masterDb, MASTER_UNITY } from '../state';
import { h, knob, fader, btn, lit, text, onSync } from './widgets';
import { drawScroll, drawOverview } from './waveform';
import { KEYMAP_HELP } from '../input/keyboard';

const ACCENT = ['rgba(255,42,157,0.85)', 'rgba(0,224,198,0.85)'];

function pickFile(accept: string, cb: (f: File) => void) {
  const i = h('input', '', { type: 'file', accept });
  i.addEventListener('change', () => i.files?.[0] && cb(i.files[0]));
  i.click();
}
const AUDIO_ACCEPT = 'audio/*,.wav,.mp3,.flac,.m4a,.aac,.ogg';

function screws(el: HTMLElement) {
  for (const p of ['tl', 'tr', 'bl', 'br']) el.append(h('span', `screw screw-${p}`));
  return el;
}

function dropTarget(el: HTMLElement, onFile: (f: File) => void) {
  el.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.stopPropagation();
    el.classList.add('drag');
  });
  el.addEventListener('dragleave', () => el.classList.remove('drag'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove('drag');
    const f = e.dataTransfer?.files?.[0];
    if (f) onFile(f);
  });
}

const KEYS: Record<DeckId, { play: string; cue: string; spin: string; brake: string; nm: string; np: string; chops: string[] }> = {
  0: { play: 'Q', cue: 'W', spin: 'E', brake: 'R', nm: 'A', np: 'S', chops: ['T', 'G', 'B'] },
  1: { play: 'U', cue: 'I', spin: 'O', brake: 'P', nm: 'J', np: 'K', chops: ['Y', 'H', 'N'] },
};

function deckView(E: Engine, d: DeckId) {
  const dk = E.decks[d];
  const ds = state.decks[d];
  const k = KEYS[d];
  const root = screws(h('section', `panel deck deck-${d ? 'b' : 'a'}`, { 'aria-label': `Deck ${d ? 'B' : 'A'}` }));

  // header
  const title = h('div', 'deck-id', {}, d ? 'B' : 'A');
  const name = text(h('div', 'deck-name'), () => ds.name || 'Empty: drop a file here');
  const bpmBig = text(h('div', 'bpm-big'), () => (dk.bpm ? (dk.bpm * dk.speed).toFixed(1) : '--.-'));
  const bpmSub = text(h('div', 'bpm-sub'), () => (dk.bpm ? `BPM · source ${dk.bpm.toFixed(1)}` : 'BPM · tap to set') + (dk.track && dk.track.gain > 1.05 ? ` · +${(20 * Math.log10(dk.track.gain)).toFixed(1)}dB auto` : ''));
  const rateTxt = text(h('div', 'rate-big'), () => `${dk.speed.toFixed(2)}x`);
  const load = btn('LOAD', 'sm', () => pickFile(AUDIO_ACCEPT, (f) => A.loadFile(d, f)));
  const tapB = btn('TAP', 'sm', () => A.tap(d));
  const x2 = btn('×2', 'sm', () => A.scaleBpm(d, 2));
  const d2 = btn('÷2', 'sm', () => A.scaleBpm(d, 0.5));
  const head = h('div', 'deck-head', {}, title, h('div', 'deck-meta', {}, name, h('div', 'deck-readout', {}, h('div', '', {}, bpmBig, bpmSub), rateTxt)), h('div', 'deck-head-btns', {}, load, tapB, h('div', 'row', {}, d2, x2)));

  // waveform
  const scroll = h('canvas', 'wave-scroll');
  const over = h('canvas', 'wave-over');
  over.addEventListener('pointerdown', (e) => {
    const r = over.getBoundingClientRect();
    A.seek(d, (e.clientX - r.left) / r.width);
  });
  onSync(() => {
    drawScroll(scroll, dk, ds, ACCENT[d]);
    drawOverview(over, dk);
  });

  // transport
  const playB = lit(btn('PLAY', 'big play', () => A.play(d), undefined, k.play), () => dk.playing && dk.mode !== 'brake');
  const cueB = btn('CUE', 'big', () => A.cue(d), undefined, k.cue);
  const nm = btn('◀ NUDGE', 'sm', () => A.nudge(d, -1), () => A.nudge(d, 0), k.nm);
  const np = btn('NUDGE ▶', 'sm', () => A.nudge(d, 1), () => A.nudge(d, 0), k.np);
  const transport = h('div', 'row transport', {}, playB, cueB, nm, np);

  // varispeed
  const speed = fader({
    orient: 'v',
    label: 'VARISPEED',
    get: () => ds.speedNorm,
    set: (v) => A.setSpeed(d, v),
    def: (1 - 0.5) / 0.6,
    fmt: (v) => `${normToRate(v).toFixed(3)}x`,
    cls: 'speed',
  });
  const preset = (label: string, r: number) => lit(btn(label, 'preset', () => A.screwPreset(d, r)), () => Math.abs(dk.speed - r) < 0.004);
  const bpmPreset = (b: number) => lit(btn(`${b} BPM`, 'preset', () => A.targetBpm(d, b)), () => dk.bpm > 0 && Math.abs(dk.bpm * dk.speed - b) < 0.3);
  const presets = h(
    'div',
    'presets',
    {},
    preset('NORMAL 1.0', 1),
    preset('LIGHT .85', 0.85),
    preset('SCREWED .75', 0.75),
    preset('MOLASSES .65', 0.65),
    bpmPreset(70),
    bpmPreset(60),
  );

  // chops & tape FX
  const chopLabels: [string, number][] = [['¼', 0.25], ['½', 0.5], ['1', 1]];
  const chopPads = chopLabels.map(([l, b], i) =>
    lit(btn(`CHOP ${l}`, 'pad chop', () => A.chop(d, b), () => A.chop(d, null), k.chops[i]), () => dk.chopBeats === b),
  );
  const spin = lit(btn('BACKSPIN', 'pad fx', () => A.backspin(d), undefined, k.spin), () => dk.mode === 'spin');
  const brake = lit(btn('BRAKE', 'pad fx', () => A.brake(d), undefined, k.brake), () => dk.mode === 'brake');
  const perf = h('div', 'perf', {}, ...chopPads, spin, brake);

  // region -> pad
  const inB = lit(btn('IN', 'sm', () => A.markIn(d)), () => ds.inPoint !== null);
  const outB = lit(btn('OUT', 'sm', () => A.markOut(d)), () => ds.outPoint !== null);
  const toPad = btn('→ PAD', 'sm', () => A.regionToPad(d));
  const region = h('div', 'row region', {}, h('div', 'row-label', {}, 'REGION'), inB, outB, toPad);

  const vol = knob({ label: 'LEVEL', get: () => ds.volume, set: (v) => A.setVolume(d, v), def: 0.9 });

  const body = h('div', 'deck-body', {}, h('div', 'deck-speed', {}, speed, vol), h('div', 'deck-controls', {}, presets, perf, transport, region));

  root.append(head, scroll, over, body);

  if (d === 1) {
    const offs: [string, number][] = [['0', 0], ['¼', 0.25], ['½', 0.5], ['1 BEAT', 1], ['1 BAR', 4]];
    const offRow = h(
      'div',
      'row offset',
      {},
      h('div', 'row-label', {}, 'OFFSET B'),
      ...offs.map(([l, b]) => lit(btn(l, 'sm', () => A.setOffset(1, b)), () => ds.offsetBeats === b)),
    );
    root.append(offRow);
  }

  dropTarget(root, (f) => A.loadFile(d, f));
  return root;
}

function mixerView(E: Engine) {
  const root = screws(h('section', 'panel mixer', { 'aria-label': 'Mixer' }));
  const f = state.fx;
  const xf = fader({ orient: 'h', label: 'CROSSFADER', get: () => state.crossfader, set: A.setCrossfader, def: 0.5, fmt: (v) => (v < 0.02 ? 'A' : v > 0.98 ? 'B' : `${Math.round((1 - v) * 100)}/${Math.round(v * 100)}`), cls: 'xfader' });
  const curve = h(
    'div',
    'row',
    {},
    h('div', 'row-label', {}, 'CURVE'),
    lit(btn('SMOOTH', 'sm', () => A.setCurve('smooth')), () => state.curve === 'smooth'),
    lit(btn('CUT', 'sm', () => A.setCurve('cut')), () => state.curve === 'cut'),
  );
  const cuts = h('div', 'row', {}, btn('◀ CUT A', 'sm', () => A.cutTo(0), () => A.cutTo(null), 'Z'), btn('CUT B ▶', 'sm', () => A.cutTo(1), () => A.cutTo(null), 'C'));
  const link = h('div', 'row', {}, lit(btn('LINK SPEED', 'sm', A.toggleLink), () => state.link), lit(btn('PLAY BOTH', 'sm', A.playBoth, undefined, 'SPACE'), () => E.decks[0].playing && E.decks[1].playing));

  const hz = (v: number) => {
    const c = 20000 * Math.pow(140 / 20000, 1 - v);
    return v > 0.995 ? 'OPEN' : c >= 1000 ? `${(c / 1000).toFixed(1)}k` : `${Math.round(c)}`;
  };
  const fx = h(
    'div',
    'fx-grid',
    {},
    knob({ label: 'FILTER', get: () => f.filter, set: (v) => A.setFx('filter', v), def: 1, fmt: hz }),
    knob({ label: 'REVERB', get: () => f.reverb, set: (v) => A.setFx('reverb', v), def: 0.12 }),
    knob({ label: 'ECHO', get: () => f.echoMix, set: (v) => A.setFx('echoMix', v), def: 0 }),
    knob({ label: 'TIME', get: () => f.echoTime, set: (v) => A.setFx('echoTime', v), def: 0.45, fmt: (v) => `${Math.round((0.06 + v * 1.14) * 1000)}ms` }),
    knob({ label: 'FEEDBACK', get: () => f.echoFb, set: (v) => A.setFx('echoFb', v), def: 0.45 }),
    knob({ label: 'MASTER', get: () => f.master, set: (v) => A.setFx('master', v), def: MASTER_UNITY, fmt: (v) => (v < 0.01 ? 'OFF' : `${masterDb(v) >= 0 ? '+' : ''}${masterDb(v).toFixed(1)}dB`) }),
  );

  const recB = lit(btn('● REC', 'big rec', () => A.toggleRecord(), undefined, 'M'), () => E.recording);
  const recT = text(h('div', 'rec-time'), () => {
    if (!E.recording) return 'Records master to WAV';
    const s = (performance.now() - E.recStart) / 1000;
    return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')} recording…`;
  });
  const meter = h('canvas', 'meter');
  const fd = new Float32Array(E.analyser.fftSize);
  onSync(() => {
    E.analyser.getFloatTimeDomainData(fd);
    let pk = 0;
    for (let i = 0; i < fd.length; i++) pk = Math.max(pk, Math.abs(fd[i]));
    const g = meter.getContext('2d')!;
    meter.width = meter.clientWidth;
    meter.height = meter.clientHeight;
    const segs = 24;
    const lv = Math.min(1, pk) * segs;
    for (let i = 0; i < segs; i++) {
      g.fillStyle = i < lv ? (i > 20 ? '#b3001b' : i > 15 ? '#ff7a00' : '#00e0c6') : 'rgba(255,255,255,0.06)';
      const w = meter.width / segs;
      g.fillRect(i * w + 1, 0, w - 2, meter.height);
    }
  });
  const loadBoth = btn('LOAD TO BOTH DECKS', 'sm wide', () => pickFile(AUDIO_ACCEPT, (fl) => A.loadBoth(fl)));

  root.append(
    h('div', 'panel-title', {}, 'MIXER'),
    loadBoth,
    xf,
    curve,
    cuts,
    link,
    h('div', 'panel-title', {}, 'MASTER FX'),
    fx,
    meter,
    h('div', 'row rec-row', {}, recB, recT),
  );
  return root;
}

function padsView(E: Engine) {
  const root = screws(h('section', 'panel pads', { 'aria-label': 'Drop pads' }));
  root.append(h('div', 'panel-title', {}, 'DROPS · click an empty pad to load, drag a file onto it, or send a deck region · right-click clears'));
  const grid = h('div', 'pad-grid');
  state.pads.forEach((ps, n) => {
    const cell = h('div', 'pad-cell');
    const pad = btn('', 'pad drop', () => {
      if (!ps.name) pickFile(AUDIO_ACCEPT, (f) => A.loadPad(n, f));
      else A.firePad(n);
    }, undefined, String(n + 1));
    pad.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      A.clearPad(n);
    });
    const label = pad.querySelector('.hw-label') as HTMLElement;
    text(label, () => ps.name || 'EMPTY');
    onSync(() => {
      pad.classList.toggle('empty', !ps.name);
      const age = performance.now() - ps.lastFire;
      pad.classList.toggle('lit', age < 160);
    });
    dropTarget(cell, (f) => A.loadPad(n, f));
    const knobs = h(
      'div',
      'pad-knobs',
      {},
      knob({ label: 'VOL', size: 'sm', get: () => ps.vol, set: (v) => A.setPadParam(n, 'vol', v), def: 0.8 }),
      knob({ label: 'VERB', size: 'sm', get: () => ps.rev, set: (v) => A.setPadParam(n, 'rev', v), def: 0.3 }),
      knob({ label: 'ECHO', size: 'sm', get: () => ps.echo, set: (v) => A.setPadParam(n, 'echo', v), def: 0 }),
    );
    cell.append(pad, knobs);
    grid.append(cell);
  });
  void E;
  root.append(grid);
  return root;
}

function titleSvg() {
  const wrap = h('div', 'title');
  wrap.innerHTML = `
  <svg viewBox="0 0 640 120" role="img" aria-label="SKREWBOX">
    <defs>
      <linearGradient id="tg" x1="0" x2="1" y1="0" y2="1">
        <stop offset="0" stop-color="#ff2a9d"/>
        <stop offset="0.45" stop-color="#ff7a00"/>
        <stop offset="1" stop-color="#b3001b"/>
      </linearGradient>
      <filter id="melt" x="-5%" y="-20%" width="110%" height="150%">
        <feTurbulence id="melt-turb" type="fractalNoise" baseFrequency="0.012 0.035" numOctaves="2" seed="7" result="n"/>
        <feDisplacementMap in="SourceGraphic" in2="n" scale="16" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
    </defs>
    <text x="6" y="92" font-family="Shrikhand, serif" font-size="96" fill="url(#tg)" stroke="#5b1fa8" stroke-width="3" paint-order="stroke" filter="url(#melt)" text-anchor="start">SKREWBOX</text>
  </svg>`;
  return wrap;
}

function strobeModal() {
  const m = h('div', 'modal', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'strobe-h' });
  const box = h('div', 'modal-box panel');
  box.append(
    h('h2', '', { id: 'strobe-h' }, 'Photosensitivity warning'),
    h('p', '', {}, 'Strobe mode flashes the whole screen on chops, backspins and drops. Flashing light can trigger seizures in people with photosensitive epilepsy. Flashes are capped at 3 per second, but if you or anyone watching is sensitive, leave it off.'),
    h(
      'div',
      'row',
      {},
      btn('ENABLE STROBE', 'sm danger', () => {
        A.setStrobe(true);
        m.remove();
      }),
      btn('KEEP IT OFF', 'sm', () => m.remove()),
    ),
  );
  m.append(box);
  m.addEventListener('pointerdown', (e) => e.target === m && m.remove());
  return m;
}

function helpOverlay() {
  const m = h('div', 'modal help', { role: 'dialog', 'aria-label': 'Keyboard shortcuts' });
  const box = h('div', 'modal-box panel');
  const table = h('div', 'keys');
  for (const [group, rows] of KEYMAP_HELP) {
    table.append(h('h3', '', {}, group));
    for (const [key, what] of rows) table.append(h('div', 'key-row', {}, h('kbd', '', {}, key), h('span', '', {}, what)));
  }
  box.append(h('h2', '', {}, 'Keyboard'), table, btn('CLOSE (ESC)', 'sm', () => A.setHelp(false)));
  m.append(box);
  m.addEventListener('pointerdown', (e) => e.target === m && A.setHelp(false));
  onSync(() => m.classList.toggle('open', state.help));
  return m;
}

export function buildApp(E: Engine, root: HTMLElement) {
  const strobeBtn = lit(
    btn('STROBE', 'sm', () => {
      if (state.strobe) A.setStrobe(false);
      else document.body.append(strobeModal());
    }),
    () => state.strobe,
  );
  const filmBtn = lit(btn('FILM GRAIN', 'sm', () => A.setFilm(!state.film)), () => state.film);
  const helpBtn = btn('? KEYS', 'sm', () => A.setHelp(!state.help));
  const header = h('header', 'top', {}, titleSvg(), h('div', 'top-right', {}, h('div', 'tagline', {}, 'Chop. Screw. Melt. Files stay in your browser.'), h('div', 'row', {}, strobeBtn, filmBtn, helpBtn)));

  const main = h('main', 'rack', {}, deckView(E, 0), mixerView(E), deckView(E, 1));
  const toastEl = h('div', 'toast', { role: 'status', 'aria-live': 'polite' });
  onSync(() => {
    const vis = state.toast.text && performance.now() - state.toast.at < 4000;
    toastEl.classList.toggle('show', !!vis);
    if (vis && toastEl.textContent !== state.toast.text) toastEl.textContent = state.toast.text;
  });

  const dropOverlay = h('div', 'drop-overlay', {}, h('div', '', {}, 'Drop audio to load it on both decks (the chop setup). Drop on a single deck or pad to load only that.'));
  root.append(header, main, padsView(E), toastEl, helpOverlay(), dropOverlay);

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (e.dataTransfer?.types.includes('Files')) {
      dragDepth++;
      dropOverlay.classList.add('show');
    }
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropOverlay.classList.remove('show');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.remove('show');
    const f = e.dataTransfer?.files?.[0];
    if (f) A.loadBoth(f);
  });
  // drops on decks/pads stopPropagation, so also clear the overlay there
  root.addEventListener('drop', () => {
    dragDepth = 0;
    dropOverlay.classList.remove('show');
  }, true);
}
