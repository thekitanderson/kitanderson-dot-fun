// Keyboard adapter: maps keys to the action layer only.
// The Phase 2 Web MIDI adapter will sit next to this file and do the same.
import * as A from '../actions';
import { state } from '../state';

type Binding = { down: () => void; up?: () => void };
const SPEED_STEP = 0.01 / 0.6; // 0.01x in normalized units

function deckKeys(d: A.DeckId, k: Record<string, string>): Record<string, Binding> {
  return {
    [k.play]: { down: () => A.play(d) },
    [k.cue]: { down: () => A.cue(d) },
    [k.spin]: { down: () => A.backspin(d) },
    [k.brake]: { down: () => A.brake(d) },
    [k.nm]: { down: () => A.nudge(d, -1), up: () => A.nudge(d, 0) },
    [k.np]: { down: () => A.nudge(d, 1), up: () => A.nudge(d, 0) },
    [k.sm]: { down: () => A.setSpeed(d, state.decks[d].speedNorm - SPEED_STEP) },
    [k.sp]: { down: () => A.setSpeed(d, state.decks[d].speedNorm + SPEED_STEP) },
    [k.c1]: { down: () => A.chop(d, 0.25), up: () => A.chop(d, null) },
    [k.c2]: { down: () => A.chop(d, 0.5), up: () => A.chop(d, null) },
    [k.c3]: { down: () => A.chop(d, 1), up: () => A.chop(d, null) },
  };
}

const MAP: Record<string, Binding> = {
  ...deckKeys(0, { play: 'KeyQ', cue: 'KeyW', spin: 'KeyE', brake: 'KeyR', nm: 'KeyA', np: 'KeyS', sm: 'KeyD', sp: 'KeyF', c1: 'KeyT', c2: 'KeyG', c3: 'KeyB' }),
  ...deckKeys(1, { play: 'KeyU', cue: 'KeyI', spin: 'KeyO', brake: 'KeyP', nm: 'KeyJ', np: 'KeyK', sm: 'KeyL', sp: 'Semicolon', c1: 'KeyY', c2: 'KeyH', c3: 'KeyN' }),
  Space: { down: () => A.playBoth() },
  KeyZ: { down: () => A.cutTo(0), up: () => A.cutTo(null) },
  KeyC: { down: () => A.cutTo(1), up: () => A.cutTo(null) },
  KeyX: { down: () => A.setCrossfader(0.5) },
  ArrowLeft: { down: () => A.setCrossfader(state.crossfader - 0.1) },
  ArrowRight: { down: () => A.setCrossfader(state.crossfader + 0.1) },
  BracketLeft: { down: () => A.setFx('filter', state.fx.filter - 0.05) },
  BracketRight: { down: () => A.setFx('filter', state.fx.filter + 0.05) },
  KeyM: { down: () => A.toggleRecord() },
  Escape: { down: () => A.setHelp(false) },
};
for (let i = 0; i < 8; i++) MAP[`Digit${i + 1}`] = { down: () => A.firePad(i) };

export const KEYMAP_HELP: [string, [string, string][]][] = [
  ['Deck A', [['Q', 'play / pause'], ['W', 'cue'], ['A / S', 'nudge slower / faster (hold)'], ['D / F', 'speed −/+ 0.01x'], ['T / G / B', 'chop ¼ / ½ / 1 beat (hold)'], ['E', 'backspin'], ['R', 'brake (press play to release)']]],
  ['Deck B', [['U', 'play / pause'], ['I', 'cue'], ['J / K', 'nudge slower / faster (hold)'], ['L / ;', 'speed −/+ 0.01x'], ['Y / H / N', 'chop ¼ / ½ / 1 beat (hold)'], ['O', 'backspin'], ['P', 'brake']]],
  ['Mixer', [['Space', 'play / stop both (keeps B offset)'], ['Z / C', 'hard cut to A / B (hold)'], ['X', 'crossfader to center'], ['← / →', 'move crossfader'], ['[ / ]', 'filter close / open'], ['1–8', 'fire drop pad'], ['M', 'record start / stop + download WAV'], ['?', 'this overlay']]],
];

export function bindKeyboard() {
  const held = new Set<string>();
  window.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '?') {
      A.setHelp(!state.help);
      e.preventDefault();
      return;
    }
    const b = MAP[e.code];
    if (!b) return;
    e.preventDefault();
    if (e.repeat || held.has(e.code)) return;
    held.add(e.code);
    b.down();
  });
  window.addEventListener('keyup', (e) => {
    if (!held.has(e.code)) return;
    held.delete(e.code);
    MAP[e.code]?.up?.();
  });
  window.addEventListener('blur', () => {
    for (const c of held) MAP[c]?.up?.();
    held.clear();
  });
}
