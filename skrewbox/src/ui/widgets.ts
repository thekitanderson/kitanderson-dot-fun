// Hardware-style controls. Each widget reads its value through `get()` every
// frame (sync) and writes only through an action callback.

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', attrs: Record<string, string> = {}, ...kids: (Node | string)[]) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const k of kids) el.append(k);
  return el;
}

const syncers: (() => void)[] = [];
export function onSync(fn: () => void) {
  syncers.push(fn);
}
export function syncAll() {
  for (const s of syncers) s();
}

interface ContOpts {
  label: string;
  get: () => number;
  set: (v: number) => void;
  def?: number;
  fmt?: (v: number) => string;
  size?: 'sm' | 'md';
}

export function knob(o: ContOpts) {
  const svgNS = 'http://www.w3.org/2000/svg';
  const wrap = h('div', `knob knob-${o.size ?? 'md'}`);
  const dial = h('div', 'knob-dial', { role: 'slider', tabindex: '0', 'aria-label': o.label, 'aria-valuemin': '0', 'aria-valuemax': '100' });
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 40 40');
  const track = document.createElementNS(svgNS, 'path');
  const arc = document.createElementNS(svgNS, 'path');
  track.setAttribute('class', 'knob-track');
  arc.setAttribute('class', 'knob-arc');
  svg.append(track, arc);
  const cap = h('div', 'knob-cap');
  cap.append(h('div', 'knob-ptr'));
  dial.append(svg, cap);
  const lab = h('div', 'ctl-label', {}, o.label);
  const val = h('div', 'ctl-value');
  wrap.append(dial, lab, val);

  const A0 = -135;
  const A1 = 135;
  const pt = (a: number) => {
    const r = ((a - 90) * Math.PI) / 180;
    return `${20 + 17 * Math.cos(r)} ${20 + 17 * Math.sin(r)}`;
  };
  const arcPath = (a0: number, a1: number) => `M ${pt(a0)} A 17 17 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${pt(a1)}`;
  track.setAttribute('d', arcPath(A0, A1));

  let last = -1;
  onSync(() => {
    const v = o.get();
    if (v === last) return;
    last = v;
    const a = A0 + v * (A1 - A0);
    cap.style.transform = `rotate(${a}deg)`;
    arc.setAttribute('d', v > 0.002 ? arcPath(A0, a) : '');
    dial.setAttribute('aria-valuenow', String(Math.round(v * 100)));
    val.textContent = o.fmt ? o.fmt(v) : String(Math.round(v * 100));
  });

  let startY = 0;
  let startV = 0;
  dial.addEventListener('pointerdown', (e) => {
    dial.setPointerCapture(e.pointerId);
    startY = e.clientY;
    startV = o.get();
    e.preventDefault();
  });
  dial.addEventListener('pointermove', (e) => {
    if (!dial.hasPointerCapture(e.pointerId)) return;
    const k = e.shiftKey ? 800 : 180;
    o.set(Math.min(1, Math.max(0, startV + (startY - e.clientY) / k)));
  });
  dial.addEventListener('dblclick', () => o.set(o.def ?? 0.5));
  dial.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      o.set(Math.min(1, Math.max(0, o.get() - Math.sign(e.deltaY) * 0.02)));
    },
    { passive: false },
  );
  dial.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 0.01 : 0.05;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') o.set(Math.min(1, o.get() + step));
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') o.set(Math.max(0, o.get() - step));
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  return wrap;
}

export function fader(o: ContOpts & { orient: 'v' | 'h'; invert?: boolean; cls?: string }) {
  const wrap = h('div', `fader fader-${o.orient} ${o.cls ?? ''}`);
  const slot = h('div', 'fader-slot', { role: 'slider', tabindex: '0', 'aria-label': o.label, 'aria-orientation': o.orient === 'v' ? 'vertical' : 'horizontal' });
  const capEl = h('div', 'fader-cap');
  slot.append(h('div', 'fader-groove'), capEl);
  const lab = h('div', 'ctl-label', {}, o.label);
  const val = h('div', 'ctl-value');
  wrap.append(slot, lab, val);
  // display value: for vertical, top = 1 unless invert
  const toDisp = (v: number) => (o.invert ? 1 - v : v);
  let last = -1;
  onSync(() => {
    const v = o.get();
    if (v === last) return;
    last = v;
    const d = toDisp(v);
    if (o.orient === 'v') capEl.style.top = `${(1 - d) * 100}%`;
    else capEl.style.left = `${d * 100}%`;
    val.textContent = o.fmt ? o.fmt(v) : String(Math.round(v * 100));
    slot.setAttribute('aria-valuenow', String(Math.round(v * 100)));
  });
  const fromEvent = (e: PointerEvent) => {
    const r = slot.getBoundingClientRect();
    const d = o.orient === 'v' ? 1 - (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
    const c = Math.min(1, Math.max(0, d));
    return o.invert ? 1 - c : c;
  };
  let grabOff = 0;
  slot.addEventListener('pointerdown', (e) => {
    slot.setPointerCapture(e.pointerId);
    const onCap = e.target === capEl;
    grabOff = onCap ? fromEvent(e) - o.get() : 0;
    if (!onCap) o.set(fromEvent(e));
    e.preventDefault();
  });
  slot.addEventListener('pointermove', (e) => {
    if (!slot.hasPointerCapture(e.pointerId)) return;
    o.set(Math.min(1, Math.max(0, fromEvent(e) - grabOff)));
  });
  slot.addEventListener('dblclick', () => o.def !== undefined && o.set(o.def));
  slot.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 0.005 : 0.02;
    const up = e.key === 'ArrowUp' || e.key === 'ArrowRight';
    const dn = e.key === 'ArrowDown' || e.key === 'ArrowLeft';
    if (!up && !dn) return;
    o.set(Math.min(1, Math.max(0, o.get() + (up ? step : -step) * (o.invert ? -1 : 1))));
    e.preventDefault();
    e.stopPropagation();
  });
  return wrap;
}

/** Button. `down` fires on press; `up` (momentary) on release. */
export function btn(label: string, cls: string, down: () => void, up?: () => void, key?: string) {
  const b = h('button', `hw ${cls}`, { type: 'button' });
  b.append(h('span', 'hw-label', {}, label));
  if (key) b.append(h('span', 'hw-key', {}, key));
  // Touch: one-shot buttons fire on lift, so a swipe that starts on one scrolls
  // instead of triggering it. Momentary (hold) buttons fire on touch-down.
  let pendingTap = false;
  b.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    b.classList.add('down');
    if (e.pointerType === 'touch' && !up) {
      pendingTap = true;
      return;
    }
    b.setPointerCapture(e.pointerId);
    down();
  });
  const release = () => {
    if (!b.classList.contains('down')) return;
    b.classList.remove('down');
    up?.();
  };
  b.addEventListener('pointerup', (e) => {
    if (pendingTap) {
      pendingTap = false;
      b.classList.remove('down');
      if (e.pointerType === 'touch') down();
      return;
    }
    release();
  });
  b.addEventListener('pointercancel', () => {
    pendingTap = false; // the browser took the touch for scrolling
    release();
  });
  b.addEventListener('pointerleave', (e) => {
    if (pendingTap && e.pointerType === 'touch') {
      pendingTap = false;
      b.classList.remove('down');
    }
  });
  b.addEventListener('lostpointercapture', release);
  b.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
      e.preventDefault();
      e.stopPropagation();
      b.classList.add('down');
      down();
    }
  });
  b.addEventListener('keyup', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      release();
    }
  });
  return b;
}

export function lit(el: HTMLElement, on: () => boolean) {
  let last: boolean | null = null;
  onSync(() => {
    const v = on();
    if (v !== last) {
      el.classList.toggle('lit', v);
      last = v;
    }
  });
  return el;
}

export function text(el: HTMLElement, fn: () => string) {
  let last = '';
  onSync(() => {
    const v = fn();
    if (v !== last) {
      el.textContent = v;
      last = v;
    }
  });
  return el;
}
