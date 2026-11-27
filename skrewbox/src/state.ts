// UI-facing settings. The action layer is the only writer.
// Widgets read from here every frame, so any input source (mouse, keys,
// MIDI later) shows up in the UI without extra wiring.

export interface DeckState {
  name: string;
  speedNorm: number; // 0..1 -> 0.50x..1.10x
  volume: number; // 0..1
  offsetBeats: number; // only meaningful on deck B
  inPoint: number | null;
  outPoint: number | null;
  taps: number[];
}

export interface PadState {
  name: string;
  vol: number;
  rev: number;
  echo: number;
  lastFire: number;
}

export const state = {
  decks: [mkDeck(), mkDeck()] as [DeckState, DeckState],
  crossfader: 0, // 0 = A, 1 = B
  curve: 'smooth' as 'smooth' | 'cut',
  link: true,
  fx: { filter: 1, reverb: 0.12, echoMix: 0, echoTime: 0.45, echoFb: 0.45, master: 30 / 38 },
  pads: Array.from({ length: 8 }, () => ({ name: '', vol: 0.8, rev: 0.3, echo: 0, lastFire: 0 })) as PadState[],
  strobe: false,
  film: true,
  help: false,
  flash: 0, // timestamp of last strobe-worthy event
  toast: { text: '', at: 0 },
};

function mkDeck(): DeckState {
  return { name: '', speedNorm: rateToNorm(1), volume: 0.9, offsetBeats: 0, inPoint: null, outPoint: null, taps: [] };
}

/** MASTER knob: 0..1 -> -30..+8 dB into the limiter. */
export const MASTER_UNITY = 30 / 38;
export function masterDb(v: number) {
  return -30 + v * 38;
}
export function masterGain(v: number) {
  return v < 0.01 ? 0 : Math.pow(10, masterDb(v) / 20);
}

export function normToRate(v: number) {
  return 0.5 + Math.min(1, Math.max(0, v)) * 0.6;
}
export function rateToNorm(r: number) {
  return (r - 0.5) / 0.6;
}

export function toast(text: string) {
  state.toast = { text, at: performance.now() };
}
