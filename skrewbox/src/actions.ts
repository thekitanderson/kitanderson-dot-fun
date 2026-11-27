// THE action layer. UI widgets, keyboard shortcuts and (Phase 2) the Web MIDI
// adapter call only these functions. Continuous controls take normalized
// values (0..1 or -1..1) so a MIDI fader or jog can drive them unchanged.

import type { Engine } from './audio/engine';
import { state, normToRate, rateToNorm, toast, masterGain } from './state';
import type { Track } from './audio/analysis';

export type DeckId = 0 | 1;
let E: Engine;

export function bindEngine(engine: Engine) {
  E = engine;
  applyMixer();
  applyFx();
}

const deck = (d: DeckId) => E.decks[d];
const flash = () => (state.flash = performance.now());

// ---------- loading ----------
async function readTrack(file: File): Promise<Track> {
  const data = await file.arrayBuffer();
  return E.decode(data, file.name.replace(/\.[^.]+$/, ''));
}

export async function loadFile(d: DeckId, file: File) {
  try {
    const t = await readTrack(file);
    loadTrack(d, t);
  } catch {
    toast(`Couldn't decode "${file.name}". Try WAV, MP3, FLAC or M4A.`);
  }
}

export function loadTrack(d: DeckId, t: Track) {
  deck(d).load(t);
  state.decks[d].name = t.name;
  state.decks[d].inPoint = state.decks[d].outPoint = null;
  setSpeed(d, state.decks[d].speedNorm);
}

/** Default chop setup: same file on both decks, B one beat behind, speeds linked. */
export async function loadBoth(file: File) {
  try {
    const t = await readTrack(file);
    loadTrackBoth(t);
  } catch {
    toast(`Couldn't decode "${file.name}". Try WAV, MP3, FLAC or M4A.`);
  }
}

export function loadTrackBoth(t: Track) {
  loadTrack(0, t);
  loadTrack(1, t);
  state.link = true;
  state.decks[1].offsetBeats = 1;
  state.decks[1].speedNorm = state.decks[0].speedNorm;
  setSpeed(0, state.decks[0].speedNorm);
  setCrossfader(0);
}

export async function loadPad(n: number, file: File) {
  try {
    const data = await file.arrayBuffer();
    const buffer = await E.ctx.decodeAudioData(data);
    const name = file.name.replace(/\.[^.]+$/, '');
    E.pads[n].track = { buffer, name };
    state.pads[n].name = name;
  } catch {
    toast(`Couldn't decode "${file.name}".`);
  }
}

export function clearPad(n: number) {
  E.pads[n].track = null;
  state.pads[n].name = '';
}

// ---------- transport ----------
export function play(d: DeckId) {
  E.resume();
  const dk = deck(d);
  if (!dk.track) return;
  const wasPlaying = dk.playing && dk.mode !== 'brake';
  if (!wasPlaying && d === 1 && deck(0).playing && dk.track === deck(0).track && state.decks[1].offsetBeats > 0) {
    // starting B against a running A on the same track: honour the offset
    setOffset(1, state.decks[1].offsetBeats);
    return;
  }
  dk.toggle();
  warnIfMuted(d);
}

/** Playing a deck the crossfader has cut is the classic "why is it silent" trap. */
function warnIfMuted(d: DeckId) {
  const dk = deck(d);
  if (!dk.playing) return;
  const x = state.crossfader;
  const muted = d === 0 ? x > 0.97 : x < 0.03;
  if (muted) toast(`Deck ${d ? 'B' : 'A'} is playing but the crossfader is on ${d ? 'A' : 'B'}. Slide it ${d ? 'right' : 'left'} or hold ${d ? 'C' : 'Z'}.`);
}

/** Start/stop both decks together, keeping B's offset behind A. */
export function playBoth() {
  E.resume();
  const [a, b] = E.decks;
  if (a.playing || b.playing) {
    a.pause();
    b.pause();
    return;
  }
  if (!a.track) return;
  const when = E.ctx.currentTime + 0.03;
  a.play(when);
  if (b.track) {
    if (b.track === a.track) startOffset(when, state.decks[1].offsetBeats);
    else b.play(when);
  }
}

export function cue(d: DeckId) {
  deck(d).cue();
}

export function seek(d: DeckId, norm: number) {
  const dk = deck(d);
  dk.seek(Math.min(1, Math.max(0, norm)) * dk.duration);
}

// ---------- tempo ----------
export function setSpeed(d: DeckId, v: number) {
  v = Math.min(1, Math.max(0, v));
  const targets: DeckId[] = state.link ? [0, 1] : [d];
  for (const t of targets) {
    state.decks[t].speedNorm = v;
    deck(t).setSpeed(normToRate(v));
  }
}

export function setRate(d: DeckId, rate: number) {
  setSpeed(d, rateToNorm(rate));
}

/** Screw preset: set rate; if the deck is stopped, start it. */
export function screwPreset(d: DeckId, rate: number) {
  setRate(d, rate);
  if (!deck(d).playing) {
    if (state.link && deck(1).track && deck(1).track === deck(0).track) {
      if (!deck(0).playing) playBoth();
    } else play(d);
  }
}

export function targetBpm(d: DeckId, bpm: number) {
  const src = deck(d).bpm;
  if (!src) {
    toast('No tempo yet: tap along to set it.');
    return;
  }
  screwPreset(d, bpm / src);
}

export function nudge(d: DeckId, amount: number) {
  deck(d).nudge(amount);
}

export function tap(d: DeckId) {
  const dk = deck(d);
  const taps = state.decks[d].taps;
  const now = performance.now();
  if (taps.length && now - taps[taps.length - 1] > 2000) taps.length = 0;
  taps.push(now);
  if (taps.length > 8) taps.shift();
  if (taps.length >= 4) {
    const iv = (taps[taps.length - 1] - taps[0]) / (taps.length - 1) / 1000;
    const heard = 60 / iv;
    dk.bpm = Math.round((heard / dk.speed) * 10) / 10;
    // tap also sets the beat phase: the last tap lands on a beat
    if (dk.track) dk.anchor = dk.position() % (60 / dk.bpm);
  }
}

/** Fix an octave error in tempo detection. */
export function scaleBpm(d: DeckId, factor: 2 | 0.5) {
  const dk = deck(d);
  if (!dk.bpm) return;
  dk.bpm = Math.round(dk.bpm * factor * 10) / 10;
}

export function toggleLink() {
  state.link = !state.link;
  if (state.link) setSpeed(0, state.decks[0].speedNorm);
}

// ---------- chop / FX performance ----------
export function chop(d: DeckId, beats: number | null) {
  deck(d).chop(beats);
  if (beats !== null) flash();
}

export function backspin(d: DeckId) {
  deck(d).backspin();
  flash();
}

export function brake(d: DeckId) {
  deck(d).brake();
}

function startOffset(when: number, beats: number) {
  const [a, b] = E.decks;
  const off = beats * a.beatLen;
  const aPos = a.slipPosition(when);
  let bPos = aPos - off;
  let bWhen = when;
  if (bPos < 0 && a.duration > 0) {
    // too early in the track: start B later instead of wrapping to the end
    bWhen = when + -bPos / a.rate;
    bPos = 0;
  }
  b.pause();
  b.play(bWhen, bPos);
}

/** Put deck d `beats` behind the other deck (the chop offset). */
export function setOffset(d: DeckId, beats: number) {
  state.decks[d].offsetBeats = beats;
  const other = deck(d === 1 ? 0 : 1);
  const me = deck(d);
  if (!me.track || !other.track) return;
  me.setSpeed(other.speed);
  state.decks[d].speedNorm = rateToNorm(other.speed);
  if (!other.playing) {
    me.pause();
    me.pausedPos = Math.max(0, other.position() - beats * other.beatLen);
    return;
  }
  E.resume();
  const when = E.ctx.currentTime + 0.01;
  if (d === 1) startOffset(when, beats);
  else {
    const pos = Math.max(0, other.slipPosition(when) - beats * other.beatLen);
    me.pause();
    me.play(when, pos);
  }
}

// ---------- mixer ----------
let cutHold: number | null = null;

function applyMixer() {
  const x = state.crossfader;
  let a: number;
  let b: number;
  if (state.curve === 'cut') {
    a = Math.min(1, Math.max(0, (1 - x) / 0.04));
    b = Math.min(1, Math.max(0, x / 0.04));
  } else {
    a = Math.cos((x * Math.PI) / 2);
    b = Math.sin((x * Math.PI) / 2);
  }
  E.setParam(E.ch[0].gain, a * state.decks[0].volume, 0.003);
  E.setParam(E.ch[1].gain, b * state.decks[1].volume, 0.003);
}

export function setCrossfader(v: number) {
  state.crossfader = Math.min(1, Math.max(0, v));
  applyMixer();
}

/** Momentary hard cut to a side (0=A, 1=B); null returns to where it was. */
export function cutTo(side: 0 | 1 | null) {
  if (side === null) {
    if (cutHold !== null) setCrossfader(cutHold);
    cutHold = null;
    return;
  }
  if (cutHold === null) cutHold = state.crossfader;
  setCrossfader(side);
}

export function setCurve(c: 'smooth' | 'cut') {
  state.curve = c;
  applyMixer();
}

export function setVolume(d: DeckId, v: number) {
  state.decks[d].volume = Math.min(1, Math.max(0, v));
  applyMixer();
}

// ---------- master FX ----------
type FxKey = keyof typeof state.fx;

function applyFx() {
  const f = state.fx;
  const cutoff = 20000 * Math.pow(140 / 20000, 1 - f.filter);
  E.setParam(E.filter.frequency, cutoff, 0.01);
  E.setParam(E.filter.Q, 0.7 + (1 - f.filter) * 5, 0.01);
  E.setParam(E.revSend.gain, f.reverb * 0.9, 0.01);
  E.setParam(E.echoSend.gain, f.echoMix * 0.85, 0.01);
  E.setParam(E.delay.delayTime, 0.06 + f.echoTime * 1.14, 0.08); // tape-style pitch smear on change
  E.setParam(E.echoFb.gain, f.echoFb * 0.9, 0.01);
  E.setParam(E.master.gain, masterGain(f.master), 0.01);
}

export function setFx(key: FxKey, v: number) {
  state.fx[key] = Math.min(1, Math.max(0, v));
  applyFx();
}

// ---------- drop pads ----------
export function firePad(n: number) {
  E.resume();
  if (E.firePad(n)) {
    state.pads[n].lastFire = performance.now();
    flash();
  }
}

export function setPadParam(n: number, key: 'vol' | 'rev' | 'echo', v: number) {
  v = Math.min(1, Math.max(0, v));
  state.pads[n][key] = v;
  const p = E.pads[n];
  const param = key === 'vol' ? p.gain.gain : key === 'rev' ? p.rev.gain : p.echo.gain;
  E.setParam(param, key === 'vol' ? v : v * 0.9, 0.01);
}

export function markIn(d: DeckId) {
  state.decks[d].inPoint = deck(d).position();
  state.decks[d].outPoint = null;
}

export function markOut(d: DeckId) {
  state.decks[d].outPoint = deck(d).position();
}

/** Send the marked IN..OUT region of a deck to the first empty drop pad. */
export function regionToPad(d: DeckId) {
  const ds = state.decks[d];
  const dk = deck(d);
  if (!dk.track || ds.inPoint === null || ds.outPoint === null) {
    toast('Mark IN and OUT on the deck first.');
    return;
  }
  let a = Math.min(ds.inPoint, ds.outPoint);
  let b = Math.max(ds.inPoint, ds.outPoint);
  if (b - a < 0.05) {
    toast('Region too short.');
    return;
  }
  b = Math.min(b, a + 30);
  const n = state.pads.findIndex((p) => !p.name);
  if (n < 0) {
    toast('All 8 pads are full. Right-click a pad to clear it.');
    return;
  }
  const src = dk.track.buffer;
  const sr = src.sampleRate;
  const s0 = Math.floor(a * sr);
  const len = Math.floor((b - a) * sr);
  const out = E.ctx.createBuffer(src.numberOfChannels, len, sr);
  const fade = Math.min(Math.floor(sr * 0.004), len >> 2);
  for (let c = 0; c < src.numberOfChannels; c++) {
    const from = src.getChannelData(c).subarray(s0, s0 + len);
    const to = out.getChannelData(c);
    to.set(from);
    for (let i = 0; i < fade; i++) {
      to[i] *= i / fade;
      to[len - 1 - i] *= i / fade;
    }
  }
  const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
  const name = `${d === 0 ? 'A' : 'B'} ${fmt(a)}–${fmt(b)}`;
  E.pads[n].track = { buffer: out, name };
  state.pads[n].name = name;
  ds.inPoint = ds.outPoint = null;
}

// ---------- recording ----------
export async function toggleRecord() {
  await E.resume();
  if (!E.recording) {
    await E.startRecording();
    return;
  }
  const blob = await E.stopRecording();
  if (!blob) return;
  const a = document.createElement('a');
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
  a.href = URL.createObjectURL(blob);
  a.download = `skrewbox-${stamp}.wav`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// ---------- display ----------
export function setStrobe(on: boolean) {
  state.strobe = on;
}
export function setFilm(on: boolean) {
  state.film = on;
}
export function setHelp(on: boolean) {
  state.help = on;
}
