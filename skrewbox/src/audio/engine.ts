import { Deck } from './deck';
import { analyzeTrack, type Track } from './analysis';
import { encodeWav } from './wav';

const RECORDER_SRC = `
class SkrewRec extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false;
    this.size = 4096;
    this.l = new Float32Array(this.size);
    this.r = new Float32Array(this.size);
    this.n = 0;
    this.port.onmessage = (e) => {
      if (e.data === 'start') { this.on = true; this.n = 0; }
      if (e.data === 'stop') { this.flush(); this.on = false; this.port.postMessage('done'); }
    };
  }
  flush() {
    if (this.n > 0) {
      this.port.postMessage([this.l.slice(0, this.n), this.r.slice(0, this.n)]);
      this.n = 0;
    }
  }
  process(inputs) {
    const inp = inputs[0];
    if (this.on && inp && inp.length) {
      const L = inp[0], R = inp[1] || inp[0];
      for (let i = 0; i < L.length; i++) {
        this.l[this.n] = L[i]; this.r[this.n] = R[i]; this.n++;
        if (this.n === this.size) this.flush();
      }
    }
    return true;
  }
}
registerProcessor('skrew-rec', SkrewRec);
`;

export interface Pad {
  track: { buffer: AudioBuffer; name: string } | null;
  gain: GainNode;
  rev: GainNode;
  echo: GainNode;
  voice: { src: AudioBufferSourceNode; g: GainNode } | null;
}

function makeIR(ctx: BaseAudioContext, seconds: number, decay: number) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      lp += 0.35 * (Math.random() * 2 - 1 - lp); // darken
      d[i] = lp * Math.pow(1 - t, decay) * (i < 200 ? i / 200 : 1);
    }
  }
  return ir;
}

function tapeCurve() {
  const n = 1024;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(1.6 * x) / Math.tanh(1.6);
  }
  return c;
}

function softClipCurve() {
  const n = 4096;
  const c = new Float32Array(n);
  const k = 0.85; // linear up to about -1.4 dBFS, ceiling 0.95
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 4 - 2; // input range -2..2
    const a = Math.abs(x);
    const y = a <= k ? a : k + (0.95 - k) * Math.tanh((a - k) / (0.95 - k));
    c[i] = Math.sign(x) * y;
  }
  return c;
}

export class Engine {
  ctx: AudioContext;
  decks: [Deck, Deck];
  ch: [GainNode, GainNode];
  filter: BiquadFilterNode;
  revSend: GainNode;
  echoSend: GainNode;
  delay: DelayNode;
  echoFb: GainNode;
  sum: GainNode;
  master: GainNode;
  analyser: AnalyserNode;
  pads: Pad[] = [];
  private tap: GainNode;
  private recNode: AudioWorkletNode | null = null;
  private recChunks: [Float32Array, Float32Array][] = [];
  private recDone: (() => void) | null = null;
  recording = false;
  recStart = 0;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    const ctx = this.ctx;
    this.decks = [new Deck(ctx), new Deck(ctx)];
    this.ch = [ctx.createGain(), ctx.createGain()];
    const deckBus = ctx.createGain();
    this.decks.forEach((d, i) => d.out.connect(this.ch[i]).connect(deckBus));

    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 20000;
    this.filter.Q.value = 0.7;
    deckBus.connect(this.filter);

    this.sum = ctx.createGain();
    this.filter.connect(this.sum);

    // reverb bus
    const revIn = ctx.createGain();
    const conv = ctx.createConvolver();
    conv.buffer = makeIR(ctx, 3.8, 2.6);
    const revOut = ctx.createGain();
    revOut.gain.value = 0.9;
    revIn.connect(conv).connect(revOut).connect(this.sum);
    this.revSend = ctx.createGain();
    this.filter.connect(this.revSend).connect(revIn);

    // tape echo bus: delay -> saturate -> tone -> feedback, with wow LFO
    const echoIn = ctx.createGain();
    this.delay = ctx.createDelay(2.5);
    this.delay.delayTime.value = 0.4;
    const sat = ctx.createWaveShaper();
    sat.curve = tapeCurve();
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 3200;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 160;
    this.echoFb = ctx.createGain();
    this.echoFb.gain.value = 0.45;
    echoIn.connect(this.delay);
    this.delay.connect(sat).connect(tone).connect(hp);
    hp.connect(this.echoFb).connect(this.delay);
    const echoOut = ctx.createGain();
    hp.connect(echoOut).connect(this.sum);
    echoOut.connect(revIn);
    const wow = ctx.createOscillator();
    wow.frequency.value = 0.55;
    const wowDepth = ctx.createGain();
    wowDepth.gain.value = 0.0018;
    wow.connect(wowDepth).connect(this.delay.delayTime);
    wow.start();
    this.echoSend = ctx.createGain();
    this.echoSend.gain.value = 0;
    this.filter.connect(this.echoSend).connect(echoIn);

    // drop pads
    for (let i = 0; i < 8; i++) {
      const gain = ctx.createGain();
      const rev = ctx.createGain();
      const echo = ctx.createGain();
      gain.gain.value = 0.8;
      rev.gain.value = 0.3;
      echo.gain.value = 0;
      gain.connect(this.sum);
      gain.connect(rev).connect(revIn);
      gain.connect(echo).connect(echoIn);
      this.pads.push({ track: null, gain, rev, echo, voice: null });
    }

    this.master = ctx.createGain();
    this.master.gain.value = 1;
    const limiter = ctx.createDynamicsCompressor();
    // near-brickwall: lets MASTER push past unity without clipping
    limiter.threshold.value = -1.5;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.08;
    this.tap = ctx.createGain();
    // the compressor overshoots on fast transients: soft-clip the last dB so nothing passes 0 dBFS
    const clip = ctx.createWaveShaper();
    clip.curve = softClipCurve();
    clip.oversample = '4x';
    this.sum.connect(this.master).connect(limiter).connect(clip).connect(this.tap);
    this.tap.connect(ctx.destination);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.6;
    this.tap.connect(this.analyser);
  }

  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  async decode(data: ArrayBuffer, name: string): Promise<Track> {
    const buf = await this.ctx.decodeAudioData(data);
    return analyzeTrack(this.ctx, buf, name);
  }

  setParam(p: AudioParam, v: number, tc = 0.004) {
    p.setTargetAtTime(v, this.ctx.currentTime, tc);
  }

  firePad(i: number) {
    const pad = this.pads[i];
    if (!pad?.track) return false;
    const t = this.ctx.currentTime + 0.002;
    if (pad.voice) {
      const { src, g } = pad.voice;
      g.gain.setTargetAtTime(0, t, 0.003);
      try {
        src.stop(t + 0.03);
      } catch {
        /* noop */
      }
    }
    const src = this.ctx.createBufferSource();
    src.buffer = pad.track.buffer;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + 0.003);
    src.connect(g).connect(pad.gain);
    src.start(t);
    pad.voice = { src, g };
    src.onended = () => {
      if (pad.voice?.src === src) pad.voice = null;
      g.disconnect();
    };
    return true;
  }

  private async ensureRecorder() {
    if (this.recNode) return this.recNode;
    const url = URL.createObjectURL(new Blob([RECORDER_SRC], { type: 'application/javascript' }));
    await this.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const node = new AudioWorkletNode(this.ctx, 'skrew-rec', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
    });
    node.port.onmessage = (e) => {
      if (e.data === 'done') {
        this.recDone?.();
        return;
      }
      this.recChunks.push(e.data);
    };
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.tap.connect(node).connect(mute).connect(this.ctx.destination);
    this.recNode = node;
    return node;
  }

  async startRecording() {
    const node = await this.ensureRecorder();
    this.recChunks = [];
    node.port.postMessage('start');
    this.recording = true;
    this.recStart = performance.now();
  }

  async stopRecording(): Promise<Blob | null> {
    if (!this.recNode || !this.recording) return null;
    this.recording = false;
    await new Promise<void>((res) => {
      this.recDone = res;
      this.recNode!.port.postMessage('stop');
    });
    const total = this.recChunks.reduce((n, c) => n + c[0].length, 0);
    const L = new Float32Array(total);
    const R = new Float32Array(total);
    let o = 0;
    for (const [l, r] of this.recChunks) {
      L.set(l, o);
      R.set(r, o);
      o += l.length;
    }
    this.recChunks = [];
    return encodeWav([L, R], this.ctx.sampleRate);
  }
}
