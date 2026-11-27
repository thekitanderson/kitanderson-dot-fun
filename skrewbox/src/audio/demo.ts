// Original demo loop, synthesized in the browser at load time.
// 92 BPM, 8 bars, E minor. No samples, nothing copyrighted.

export const DEMO_BPM = 92;
export const DEMO_NAME = 'SKREWBOX demo loop (original, 92 BPM)';

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

export async function renderDemo(sampleRate = 44100): Promise<AudioBuffer> {
  const beat = 60 / DEMO_BPM;
  const step = beat / 4;
  const bars = 8;
  const len = bars * 4 * beat;
  const ctx = new OfflineAudioContext(2, Math.ceil(len * sampleRate), sampleRate);

  const bus = ctx.createGain();
  bus.gain.value = 0.8;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  comp.attack.value = 0.005;
  comp.release.value = 0.15;
  bus.connect(comp).connect(ctx.destination);

  const noise = ctx.createBuffer(1, sampleRate, sampleRate);
  {
    const d = noise.getChannelData(0);
    let seed = 1337;
    for (let i = 0; i < d.length; i++) {
      seed = (seed * 16807) % 2147483647;
      d[i] = (seed / 2147483647) * 2 - 1;
    }
  }

  const swing = (s: number) => (s % 2 === 1 ? step * 0.12 : 0);
  const at = (bar: number, s: number) => bar * 4 * beat + s * step + swing(s);

  const kick = (t: number, v = 1) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.13);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1.1 * v, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + 0.6);
  };
  const snare = (t: number, v = 1) => {
    const n = ctx.createBufferSource();
    n.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2000;
    bp.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.7 * v, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    n.connect(bp).connect(g).connect(bus);
    n.start(t, 0.1);
    n.stop(t + 0.3);
    const o = ctx.createOscillator();
    const og = ctx.createGain();
    o.frequency.setValueAtTime(210, t);
    o.frequency.exponentialRampToValueAtTime(160, t + 0.08);
    og.gain.setValueAtTime(0.45 * v, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    o.connect(og).connect(bus);
    o.start(t);
    o.stop(t + 0.15);
  };
  const hat = (t: number, open = false, v = 1) => {
    const n = ctx.createBufferSource();
    n.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7500;
    const g = ctx.createGain();
    const d = open ? 0.28 : 0.045;
    g.gain.setValueAtTime(0.22 * v, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + d);
    const p = ctx.createStereoPanner();
    p.pan.value = 0.25;
    n.connect(hp).connect(g).connect(p).connect(bus);
    n.start(t, Math.random() * 0.5);
    n.stop(t + d + 0.02);
  };
  const bass = (t: number, midi: number, d: number) => {
    const o = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o.type = 'sine';
    o2.type = 'sawtooth';
    o.frequency.value = hz(midi);
    o2.frequency.value = hz(midi);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    const g = ctx.createGain();
    const g2 = ctx.createGain();
    g2.gain.value = 0.18;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.55, t + 0.01);
    g.gain.setTargetAtTime(0.35, t + 0.05, 0.2);
    g.gain.setTargetAtTime(0, t + d - 0.03, 0.02);
    o.connect(g);
    o2.connect(g2).connect(lp).connect(g);
    g.connect(bus);
    o.start(t);
    o2.start(t);
    o.stop(t + d + 0.2);
    o2.stop(t + d + 0.2);
  };
  const keys = (t: number, notes: number[], d: number, v = 1) => {
    notes.forEach((m, i) => {
      const p = ctx.createStereoPanner();
      p.pan.value = (i / (notes.length - 1 || 1)) * 0.8 - 0.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.09 * v, t + 0.006);
      g.gain.setTargetAtTime(0.04 * v, t + 0.02, 0.35);
      g.gain.setTargetAtTime(0, t + d, 0.12);
      [1, 2, 3.01].forEach((mult, k) => {
        const o = ctx.createOscillator();
        o.frequency.value = hz(m) * mult;
        o.detune.value = (k - 1) * 4;
        const pg = ctx.createGain();
        pg.gain.value = [1, 0.35, 0.08][k];
        o.connect(pg).connect(g);
        o.start(t);
        o.stop(t + d + 0.8);
      });
      g.connect(p).connect(bus);
    });
  };
  const bell = (t: number, midi: number, d: number) => {
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = hz(midi);
    const vib = ctx.createOscillator();
    vib.frequency.value = 5.2;
    const vg = ctx.createGain();
    vg.gain.value = 3;
    vib.connect(vg).connect(o.detune);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.14, t + 0.01);
    g.gain.setTargetAtTime(0, t + d * 0.6, 0.15);
    const p = ctx.createStereoPanner();
    p.pan.value = -0.2;
    o.connect(g).connect(p).connect(bus);
    o.start(t);
    vib.start(t);
    o.stop(t + d + 0.8);
    vib.stop(t + d + 0.8);
  };

  // Em9 | Em9 | Cmaj9 | Cmaj9 | Am9 | Am9 | Bm7 | B7sus
  const chords = [
    { root: 28, v: [55, 59, 62, 66] },
    { root: 28, v: [55, 59, 62, 66] },
    { root: 36, v: [52, 55, 59, 62] },
    { root: 36, v: [52, 55, 59, 62] },
    { root: 33, v: [55, 60, 64, 67] },
    { root: 33, v: [55, 60, 64, 67] },
    { root: 35, v: [54, 57, 62, 66] },
    { root: 35, v: [52, 57, 61, 66] },
  ];
  const kicksA = [0, 6, 10];
  const kicksB = [0, 3, 8, 10, 15];
  const melody: [number, number, number][] = [
    // [bar, step, midi]
    [4, 0, 76], [4, 6, 79], [4, 10, 78], [5, 0, 74], [5, 8, 71],
    [6, 0, 76], [6, 4, 74], [6, 10, 71], [7, 0, 69], [7, 6, 71], [7, 12, 66],
  ];

  for (let bar = 0; bar < bars; bar++) {
    const ks = bar % 2 === 0 ? kicksA : kicksB;
    for (const s of ks) kick(at(bar, s), s === 0 ? 1 : 0.85);
    snare(at(bar, 4));
    snare(at(bar, 12));
    if (bar % 4 === 3) snare(at(bar, 15), 0.35);
    for (let s = 0; s < 16; s += 2) hat(at(bar, s), s === 14 && bar % 2 === 1, s % 4 === 0 ? 1 : 0.7);
    for (let s = 1; s < 16; s += 4) hat(at(bar, s + 2), false, 0.35);
    const c = chords[bar];
    bass(at(bar, 0), c.root, beat * 1.6);
    bass(at(bar, 10), c.root + (bar % 2 ? 7 : 12), beat * 1.2);
    keys(at(bar, 0), c.v, beat * 1.5);
    keys(at(bar, 7), c.v, beat * 0.5, 0.6);
    keys(at(bar, 11), c.v, beat * 1.0, 0.75);
  }
  for (const [bar, s, m] of melody) bell(at(bar, s), m, beat);

  return ctx.startRendering();
}
