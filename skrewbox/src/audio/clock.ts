// Piecewise-linear playback-rate schedule. Mirrors exactly what we schedule
// on AudioParams so playhead position = integral of rate over time.

export interface RatePoint {
  t: number;
  r: number;
}

export class RateClock {
  pts: RatePoint[];

  constructor(t: number, r: number) {
    this.pts = [{ t, r }];
  }

  rateAt(t: number): number {
    const p = this.pts;
    if (t <= p[0].t) return p[0].r;
    for (let i = 1; i < p.length; i++) {
      if (t <= p[i].t) {
        const a = p[i - 1];
        const b = p[i];
        const span = b.t - a.t;
        if (span <= 0) return b.r;
        return a.r + ((b.r - a.r) * (t - a.t)) / span;
      }
    }
    return p[p.length - 1].r;
  }

  /** Cut the schedule at t (hold the value there), dropping later points. */
  holdAt(t: number) {
    const r = this.rateAt(t);
    this.pts = this.pts.filter((p) => p.t < t);
    this.pts.push({ t, r });
  }

  /** Ramp linearly from the held value at `t` to `r` over `dur`. */
  rampTo(r: number, t: number, dur: number) {
    this.holdAt(t);
    this.pts.push({ t: t + Math.max(dur, 1e-4), r });
  }

  /** Append an arbitrary curve (absolute times, must be > last point). */
  curve(points: RatePoint[], t: number) {
    this.holdAt(t);
    for (const p of points) this.pts.push(p);
  }

  /** Integral of rate between t0 and t1 (seconds of buffer travelled). */
  distance(t0: number, t1: number): number {
    if (t1 <= t0) return 0;
    let d = 0;
    const p = this.pts;
    // before first point: constant
    if (t0 < p[0].t) {
      const e = Math.min(t1, p[0].t);
      d += p[0].r * (e - t0);
      t0 = e;
      if (t0 >= t1) return d;
    }
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1];
      const b = p[i];
      if (b.t <= t0) continue;
      if (a.t >= t1) break;
      const s = Math.max(a.t, t0);
      const e = Math.min(b.t, t1);
      if (e > s) {
        const rs = this.rateAt(s);
        const re = this.rateAt(e);
        d += ((rs + re) / 2) * (e - s);
      }
    }
    const last = p[p.length - 1];
    if (t1 > last.t) d += last.r * (t1 - Math.max(last.t, t0));
    return d;
  }

  /** Drop history before t (keeps one anchor point). */
  prune(t: number) {
    if (this.pts.length < 64) return;
    const r = this.rateAt(t);
    const later = this.pts.filter((p) => p.t > t);
    this.pts = [{ t, r }, ...later];
  }

  /** Copy schedule from time t onward onto an AudioParam. */
  applyTo(param: AudioParam, from: number) {
    param.cancelScheduledValues(0);
    param.setValueAtTime(Math.max(this.rateAt(from), 1e-4), from);
    for (const p of this.pts) {
      if (p.t > from) param.linearRampToValueAtTime(Math.max(p.r, 1e-4), p.t);
    }
  }
}
