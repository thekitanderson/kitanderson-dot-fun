import { RateClock, type RatePoint } from './clock';
import type { Track } from './analysis';

// A deck plays a Track through short-lived "voices" (AudioBufferSourceNodes).
// Every jump (seek, chop, backspin, offset) spawns a new voice and crossfades,
// so there are no clicks. Varispeed = playbackRate: pitch drops with speed.

const XF = 0.008; // voice crossfade seconds

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  dir: 1 | -1;
  startPos: number;
  t0: number;
  clock: RateClock;
  loop?: { start: number; len: number };
}

export type DeckMode = 'idle' | 'brake' | 'spin';

export const SPEED_MIN = 0.5;
export const SPEED_MAX = 1.1;
const NUDGE_DEPTH = 0.06;

function ramp(param: AudioParam, v: number, t: number, dur: number) {
  const p = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
  if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t);
  else {
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
  }
  param.linearRampToValueAtTime(v, t + dur);
}

export class Deck {
  ctx: AudioContext;
  out: GainNode;
  track: Track | null = null;
  speed = 1;
  nudgeAmt = 0;
  playing = false;
  mode: DeckMode = 'idle';
  pausedPos = 0;
  cuePoint = 0;
  bpm = 0;
  anchor = 0;
  chopBeats: number | null = null;

  private clock: RateClock;
  private main: Voice | null = null;
  private chopVoice: Voice | null = null;
  private spinVoice: Voice | null = null;
  private timer = 0;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.clock = new RateClock(0, 1);
  }

  get duration() {
    return this.track ? this.track.buffer.duration : 0;
  }
  get beatLen() {
    return this.bpm > 0 ? 60 / this.bpm : 0.5;
  }
  get rate() {
    return this.speed * (1 + this.nudgeAmt * NUDGE_DEPTH);
  }
  now() {
    return this.ctx.currentTime;
  }

  load(track: Track) {
    this.stopAll(this.now());
    this.playing = false;
    this.mode = 'idle';
    this.track = track;
    this.out.gain.setValueAtTime(track.gain, this.now());
    this.bpm = track.bpm;
    this.anchor = track.anchor;
    this.pausedPos = 0;
    this.cuePoint = 0;
  }

  private wrap(p: number) {
    const d = this.duration;
    return d > 0 ? ((p % d) + d) % d : 0;
  }

  private voicePos(v: Voice, t: number) {
    const d = v.clock.distance(v.t0, t);
    if (v.dir < 0) return this.wrap(v.startPos - d);
    if (v.loop) {
      const x = v.startPos - v.loop.start + d;
      return v.loop.start + (((x % v.loop.len) + v.loop.len) % v.loop.len);
    }
    return this.wrap(v.startPos + d);
  }

  /** Position (seconds into the track) of what you hear at time t. */
  position(t = this.now()): number {
    if (!this.track) return 0;
    const v = this.spinVoice ?? this.chopVoice ?? (this.playing ? this.main : null);
    if (!v) return this.pausedPos;
    if (t < v.t0) return v.startPos;
    return this.voicePos(v, t);
  }

  /** Position the main (slip) voice is at, ignoring an active chop. */
  slipPosition(t = this.now()): number {
    if (this.main && this.playing && !this.spinVoice) return this.voicePos(this.main, Math.max(t, this.main.t0));
    return this.position(t);
  }

  private spawn(pos: number, when: number, opts: { dir?: 1 | -1; loop?: Voice['loop']; clock?: RateClock; fade?: number; level?: number } = {}): Voice {
    const tr = this.track!;
    const dir = opts.dir ?? 1;
    const clock = opts.clock ?? this.clock;
    const src = this.ctx.createBufferSource();
    src.buffer = dir > 0 ? tr.buffer : tr.rev;
    src.loop = true;
    const dur = tr.buffer.duration;
    let offset: number;
    if (opts.loop) {
      src.loopStart = opts.loop.start;
      src.loopEnd = Math.min(dur, opts.loop.start + opts.loop.len);
      offset = Math.min(Math.max(pos, opts.loop.start), src.loopEnd - 1e-3);
    } else {
      src.loopStart = 0;
      src.loopEnd = dur;
      offset = dir > 0 ? this.wrap(pos) : this.wrap(dur - pos);
    }
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(opts.level ?? 1, when + (opts.fade ?? XF));
    src.connect(gain).connect(this.out);
    clock.applyTo(src.playbackRate, when);
    src.start(when, offset);
    return { src, gain, dir, startPos: pos, t0: when, clock, loop: opts.loop };
  }

  private kill(v: Voice | null, t: number, fade = XF) {
    if (!v) return;
    ramp(v.gain.gain, 0, t, fade);
    try {
      v.src.stop(t + fade + 0.02);
    } catch {
      /* already stopped */
    }
    setTimeout(() => v.gain.disconnect(), (t - this.now() + fade + 0.2) * 1000);
  }

  private stopAll(t: number) {
    clearTimeout(this.timer);
    this.kill(this.main, t);
    this.kill(this.chopVoice, t);
    this.kill(this.spinVoice, t);
    this.main = this.chopVoice = this.spinVoice = null;
    this.chopBeats = null;
  }

  private forwardVoices() {
    return [this.main, this.chopVoice].filter(Boolean) as Voice[];
  }

  /** Start playback at time `when` from `pos` (defaults: now, paused position). */
  play(when = this.now() + 0.005, pos = this.pausedPos) {
    if (!this.track) return;
    if (this.mode === 'brake') {
      // release the platter: spin back up
      clearTimeout(this.timer);
      this.mode = 'idle';
      const t = this.now();
      this.clock.rampTo(this.rate, t, 0.25);
      for (const v of this.forwardVoices()) this.clock.applyTo(v.src.playbackRate, t);
      return;
    }
    if (this.playing || this.mode === 'spin') return;
    this.clock = new RateClock(when, this.rate);
    this.main = this.spawn(pos, when);
    this.playing = true;
  }

  pause() {
    if (!this.track) return;
    if (this.mode === 'spin') return;
    const t = this.now();
    this.pausedPos = this.slipPosition(t);
    this.stopAll(t);
    this.playing = false;
    this.mode = 'idle';
  }

  toggle() {
    if (this.playing && this.mode !== 'brake') this.pause();
    else this.play();
  }

  seek(pos: number, when = this.now() + 0.005) {
    if (!this.track) return;
    pos = this.wrap(pos);
    if (!this.playing || this.mode !== 'idle') {
      if (!this.playing) this.pausedPos = pos;
      return;
    }
    const old = this.main;
    this.kill(this.chopVoice, when);
    this.chopVoice = null;
    this.chopBeats = null;
    this.main = this.spawn(pos, when);
    this.kill(old, when);
  }

  cue() {
    if (!this.track) return;
    if (this.playing) {
      this.pause();
      this.pausedPos = this.cuePoint;
    } else {
      this.cuePoint = this.pausedPos;
    }
  }

  private applyRate(dur = 0.03) {
    if (!this.playing || this.mode !== 'idle') return;
    const t = this.now();
    this.clock.rampTo(this.rate, t, dur);
    for (const v of this.forwardVoices()) this.clock.applyTo(v.src.playbackRate, t);
    this.clock.prune(t - 1);
  }

  setSpeed(r: number) {
    this.speed = Math.min(SPEED_MAX, Math.max(SPEED_MIN, r));
    this.applyRate();
  }

  nudge(amount: number) {
    this.nudgeAmt = Math.max(-1, Math.min(1, amount));
    this.applyRate(0.02);
  }

  /** Momentary beat-repeat. beats = null releases (slip: resumes in place). */
  chop(beats: number | null) {
    if (!this.track || !this.playing || this.mode !== 'idle' || !this.main) return;
    const t = this.now() + 0.003;
    if (beats === null) {
      if (!this.chopVoice) return;
      this.kill(this.chopVoice, t);
      this.chopVoice = null;
      this.chopBeats = null;
      ramp(this.main.gain.gain, 1, t, XF);
      return;
    }
    const pos = this.position(t);
    const L = beats * this.beatLen;
    const start = this.anchor + Math.floor((pos - this.anchor) / L) * L;
    const s = Math.max(0, start);
    const loop = { start: s, len: Math.min(L, this.duration - s) };
    const old = this.chopVoice;
    this.chopVoice = this.spawn(pos, t, { loop });
    this.chopBeats = beats;
    this.kill(old, t);
    ramp(this.main.gain.gain, 0, t, XF); // keep running silently (slip)
  }

  brake(dur = 1.5) {
    if (!this.track || !this.playing || this.mode !== 'idle') return;
    this.chop(null);
    this.mode = 'brake';
    const t = this.now();
    // turntable motor off: roughly linear deceleration, slight ease at the end
    const r0 = this.clock.rateAt(t);
    const pts: RatePoint[] = [];
    const N = 10;
    for (let i = 1; i <= N; i++) {
      const u = i / N;
      pts.push({ t: t + u * dur, r: r0 * Math.pow(1 - u, 1.25) });
    }
    this.clock.curve(pts, t);
    for (const v of this.forwardVoices()) this.clock.applyTo(v.src.playbackRate, t);
    this.timer = window.setTimeout(() => {
      const te = this.now();
      this.pausedPos = this.position(te);
      this.stopAll(te);
      this.playing = false;
      this.mode = 'idle';
    }, dur * 1000 + 20);
  }

  backspin(dur = 1.3) {
    if (!this.track || this.mode !== 'idle') return;
    const wasPlaying = this.playing;
    const t = this.now() + 0.003;
    const pos = this.position(t);
    this.stopAll(t);
    this.playing = false;
    this.mode = 'spin';
    // hand throws the record backwards hard, friction slows it to a stop
    const peak = 3.2;
    const clk = new RateClock(t, 0.4);
    const pts: RatePoint[] = [{ t: t + 0.06, r: peak }];
    const N = 14;
    for (let i = 1; i <= N; i++) {
      const u = i / N;
      pts.push({ t: t + 0.06 + u * (dur - 0.06), r: peak * Math.exp(-u * 3.2) * (1 - u) });
    }
    clk.curve(pts, t + 0.0001);
    this.spinVoice = this.spawn(pos, t, { dir: -1, clock: clk, fade: 0.004 });
    const sv = this.spinVoice;
    this.timer = window.setTimeout(() => {
      const te = this.now();
      const landed = this.voicePos(sv, te);
      this.kill(sv, te, 0.01);
      this.spinVoice = null;
      this.mode = 'idle';
      this.pausedPos = landed;
      if (wasPlaying) this.play(te + 0.005, landed);
    }, dur * 1000);
  }
}
