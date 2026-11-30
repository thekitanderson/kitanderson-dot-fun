// SPLIT feasibility test page. Standalone: not wired into SKREWBOX.
import { Separator, ModelLoadError, MODEL_ARTIFACTS, clearModelCache, type ModelPrecision } from 'unblend';
import { encodeWav } from './audio/wav';

const MODEL = 'bs_roformer_sw' as const;
const LIMIT_MS = 5 * 60 * 1000;
const WASM_PATHS = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.26.0/dist/';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const fmtMs = (ms: number) => (ms >= 60000 ? `${Math.floor(ms / 60000)}m ${((ms % 60000) / 1000).toFixed(1)}s` : `${(ms / 1000).toFixed(1)}s`);
const fmtSec = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const mb = (b: number) => `${(b / 1e6).toFixed(0)} MB`;

function kv(dl: HTMLElement, rows: [string, string, string?][]) {
  dl.innerHTML = '';
  for (const [k, v, cls] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    if (cls) dd.className = cls;
    dl.append(dt, dd);
  }
}

const report: Record<string, string> = {};
function setReport(key: string, val: string) {
  report[key] = val;
  $<HTMLTextAreaElement>('report').value = Object.entries(report)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

// ---------- 1. environment ----------
interface GpuInfo {
  webgpu: boolean;
  f16: boolean;
  adapter: string;
}
type NavGpu = { gpu?: { requestAdapter: () => Promise<{ features: Set<string>; info?: Record<string, string> } | null> } };

async function probeGpu(): Promise<GpuInfo> {
  const gpu = (navigator as unknown as NavGpu).gpu;
  if (!gpu) return { webgpu: false, f16: false, adapter: 'none' };
  try {
    const a = await gpu.requestAdapter();
    if (!a) return { webgpu: false, f16: false, adapter: 'no adapter' };
    const info = a.info ?? {};
    const adapter = [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' / ') || 'unknown';
    return { webgpu: true, f16: a.features.has('shader-f16'), adapter };
  } catch (e) {
    return { webgpu: false, f16: false, adapter: `error: ${(e as Error).message}` };
  }
}

const deviceMemory = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
let gpuInfo: GpuInfo;

async function initEnv() {
  gpuInfo = await probeGpu();
  const ua = navigator.userAgent;
  const chrome = ua.match(/Chrome\/([\d.]+)/)?.[1] ?? 'not Chrome';
  kv($('env'), [
    ['WebGPU', gpuInfo.webgpu ? 'yes' : 'NO (required, test cannot run)', gpuInfo.webgpu ? 'ok' : 'bad'],
    ['shader-f16', gpuInfo.f16 ? 'yes (fp16 model, 351 MB)' : 'no (will use fp32, 700 MB)', gpuInfo.f16 ? 'ok' : 'warn'],
    ['GPU adapter', gpuInfo.adapter],
    ['Chrome', chrome],
    ['CPU threads', String(navigator.hardwareConcurrency ?? '?')],
    ['RAM (browser-reported)', deviceMemory ? `about ${deviceMemory} GB (rounded by the browser)` : 'not reported'],
  ]);
  setReport('webgpu', String(gpuInfo.webgpu));
  setReport('shader-f16', String(gpuInfo.f16));
  setReport('gpu', gpuInfo.adapter);
  setReport('chrome', chrome);
  setReport('cpu threads', String(navigator.hardwareConcurrency ?? '?'));
  if (gpuInfo.webgpu) {
    $('loadstatus').textContent = gpuInfo.f16
      ? 'Not loaded. First load downloads about 351 MB (fp16), then it is cached in this browser.'
      : 'Not loaded. This GPU lacks shader-f16, so first load downloads about 700 MB (fp32), then it is cached in this browser.';
  }
  if (!gpuInfo.webgpu) {
    $<HTMLButtonElement>('load').disabled = true;
    $('loadstatus').textContent = 'FAIL: this browser has no WebGPU. The bs_roformer_sw model requires it.';
    $('loadstatus').className = 'status bad';
    setReport('verdict', 'FAIL (no WebGPU)');
  }
}

// ---------- 2. model ----------
let separator: Separator | null = null;

async function loadOnce(precision: ModelPrecision) {
  const t0 = performance.now();
  let tDownloadEnd = 0;
  let source = '';
  const total = MODEL_ARTIFACTS[MODEL][precision].sizeBytes;
  const sep = await Separator.load(MODEL, {
    backend: 'webgpu',
    precision,
    wasmPaths: WASM_PATHS,
    onProgress: (phase, loaded, tot, src) => {
      if (phase === 'download') {
        source = src ?? source;
        const frac = tot ? loaded / tot : 0;
        $('loadbar').style.width = `${(frac * 100).toFixed(1)}%`;
        $('loadstatus').textContent = `${precision}: ${source === 'cache' ? 'reading from browser cache' : 'downloading'} ${mb(loaded)} / ${mb(tot || total)}`;
      } else {
        tDownloadEnd = performance.now();
        $('loadbar').style.width = '100%';
        $('loadstatus').textContent = `${precision}: compiling model on the GPU (no progress signal for this step)…`;
      }
    },
  });
  const tEnd = performance.now();
  if (!tDownloadEnd) tDownloadEnd = tEnd;
  return { sep, downloadMs: tDownloadEnd - t0, compileMs: tEnd - tDownloadEnd, source, sizeBytes: total };
}

async function loadModel() {
  const btn = $<HTMLButtonElement>('load');
  btn.disabled = true;
  $('loadstatus').className = 'status';
  const attempts: ModelPrecision[] = gpuInfo.f16 ? ['fp16', 'fp32'] : ['fp32'];
  let lastErr: unknown = null;
  for (const precision of attempts) {
    try {
      const r = await loadOnce(precision);
      separator = r.sep;
      kv($('modelinfo'), [
        ['precision', r.sep.precision],
        ['backend', r.sep.backend],
        ['weights from', r.source === 'cache' ? 'browser cache' : 'network'],
        ['size', mb(r.sizeBytes)],
        ['download time', fmtMs(r.downloadMs)],
        ['compile time', fmtMs(r.compileMs)],
        ['stems', r.sep.sources.join(', ')],
        ['weights license', r.sep.license],
      ]);
      $('loadstatus').textContent = 'Model ready.';
      $('loadstatus').className = 'status ok';
      setReport('precision', r.sep.precision);
      setReport('weights from', r.source === 'cache' ? 'cache' : 'network');
      setReport('download', fmtMs(r.downloadMs));
      setReport('compile', fmtMs(r.compileMs));
      setReport('weights license', r.sep.license);
      updateSplitBtn();
      return;
    } catch (e) {
      lastErr = e;
      const retry = e instanceof ModelLoadError && e.stage === 'session' && precision === 'fp16';
      setReport(`load ${precision} error`, `${e instanceof ModelLoadError ? e.stage + ': ' : ''}${(e as Error).message}`);
      if (retry) {
        $('loadstatus').textContent = 'fp16 failed to start on this GPU; retrying with fp32 (700 MB)…';
        continue;
      }
      break;
    }
  }
  $('loadstatus').textContent = `Model failed to load: ${(lastErr as Error)?.message ?? lastErr}`;
  $('loadstatus').className = 'status bad';
  setReport('verdict', 'FAIL (model did not load)');
  btn.disabled = false;
}

// ---------- 3. split ----------
let file: File | null = null;
let busy = false;

function updateSplitBtn() {
  $<HTMLButtonElement>('split').disabled = !(separator && file) || busy;
}

async function decode44k(f: File): Promise<AudioBuffer> {
  const ctx = new AudioContext({ sampleRate: 44100 });
  try {
    const buf = await ctx.decodeAudioData(await f.arrayBuffer());
    if (buf.sampleRate === 44100) return buf;
    // safety net: resample if the browser ignored the requested rate
    const off = new OfflineAudioContext(2, Math.ceil(buf.duration * 44100), 44100);
    const src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination);
    src.start();
    return await off.startRendering();
  } finally {
    await ctx.close();
  }
}

let playCtx: AudioContext | null = null;
let playing: { src: AudioBufferSourceNode; btn: HTMLButtonElement } | null = null;

function stopPlaying() {
  if (!playing) return;
  try {
    playing.src.stop();
  } catch {
    /* already stopped */
  }
  playing.btn.textContent = 'PLAY';
  playing = null;
}

function renderStems(stems: Record<string, Float32Array>, baseName: string) {
  const wrap = $('stems');
  wrap.innerHTML = '';
  for (const [name, inter] of Object.entries(stems)) {
    const n = inter.length / 2;
    const card = document.createElement('div');
    card.className = 'stem';
    const title = document.createElement('b');
    title.textContent = name;
    const row = document.createElement('div');
    row.className = 'row';
    const play = document.createElement('button');
    play.textContent = 'PLAY';
    play.onclick = async () => {
      if (playing?.btn === play) {
        stopPlaying();
        return;
      }
      stopPlaying();
      playCtx ??= new AudioContext({ sampleRate: 44100 });
      await playCtx.resume();
      const ab = playCtx.createBuffer(2, n, 44100);
      const L = ab.getChannelData(0);
      const R = ab.getChannelData(1);
      for (let i = 0; i < n; i++) {
        L[i] = inter[2 * i];
        R[i] = inter[2 * i + 1];
      }
      const src = playCtx.createBufferSource();
      src.buffer = ab;
      src.connect(playCtx.destination);
      src.onended = () => {
        if (playing?.src === src) stopPlaying();
      };
      src.start();
      playing = { src, btn: play };
      play.textContent = 'STOP';
    };
    const dl = document.createElement('button');
    dl.textContent = 'DOWNLOAD WAV';
    dl.onclick = () => {
      const L = new Float32Array(n);
      const R = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        L[i] = inter[2 * i];
        R[i] = inter[2 * i + 1];
      }
      const blob = encodeWav([L, R], 44100);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${baseName} - ${name}.wav`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    };
    row.append(play, dl);
    card.append(title, row);
    wrap.append(card);
  }
  $('stemsec').hidden = false;
}

async function split() {
  if (!separator || !file || busy) return;
  busy = true;
  updateSplitBtn();
  stopPlaying();
  $('stemsec').hidden = true;
  $('resultsec').hidden = true;
  $('splitstatus').className = 'status';
  const baseName = file.name.replace(/\.[^.]+$/, '');
  try {
    $('splitstatus').textContent = 'Decoding at 44.1 kHz…';
    const tDec = performance.now();
    let buf: AudioBuffer | null = await decode44k(file);
    const decodeMs = performance.now() - tDec;
    const songSec = buf.duration;
    const t0 = performance.now();
    let lastFrac = 0;
    let segs = '';
    const tick = window.setInterval(() => {
      const el = performance.now() - t0;
      const eta = lastFrac > 0.02 ? (el / lastFrac) * (1 - lastFrac) : NaN;
      $('splitstatus').textContent = `Separating ${segs} · ${(lastFrac * 100).toFixed(0)}% · elapsed ${fmtMs(el)}${isFinite(eta) ? ` · ETA ~${fmtMs(eta)} (estimate)` : ''}`;
    }, 500);
    let res;
    try {
      res = await separator.separate(buf, {
        onProgress: (p) => {
          lastFrac = p.fraction;
          segs = `segment ${p.segIdx}/${p.totalSegs}`;
          $('splitbar').style.width = `${(p.fraction * 100).toFixed(1)}%`;
        },
      });
    } finally {
      clearInterval(tick);
    }
    buf = null; // release the decoded input early (memory)
    const pass = res.wallMs <= LIMIT_MS;
    const v = $('verdict');
    v.textContent = pass ? 'PASS' : 'FAIL';
    v.className = `verdict ${pass ? 'pass' : 'fail'}`;
    const speed = songSec / (res.wallMs / 1000);
    kv($('result'), [
      ['song', file.name],
      ['song length', fmtSec(songSec)],
      ['separation time', `${fmtMs(res.wallMs)} (limit ${fmtMs(LIMIT_MS)})`, pass ? 'ok' : 'bad'],
      ['speed', `${speed.toFixed(2)}× realtime (song seconds per second)`],
      ['GPU inference total', fmtMs(res.inferenceMs)],
      ['segments', String(res.numSegments)],
      ['decode time', fmtMs(decodeMs)],
      ['precision', separator.precision],
    ]);
    $('resultsec').hidden = false;
    $('splitbar').style.width = '100%';
    $('splitstatus').textContent = 'Done.';
    $('splitstatus').className = 'status ok';
    const runs = Object.keys(report).filter((k) => k.startsWith('run ')).length + 1;
    setReport(
      `run ${runs}`,
      `${pass ? 'PASS' : 'FAIL'} · ${file.name} · ${fmtSec(songSec)} long · separation ${fmtMs(res.wallMs)} · ${speed.toFixed(2)}x realtime · inference ${fmtMs(res.inferenceMs)} · ${res.numSegments} segments · ${separator.precision}`,
    );
    renderStems(res.stems, baseName);
  } catch (e) {
    const msg = (e as Error)?.message ?? String(e);
    $('splitstatus').textContent = `Split failed: ${msg}. Reload the page and load the model again to retry.`;
    $('splitstatus').className = 'status bad';
    setReport('split error', msg);
    // per unblend docs a failure mid-separation invalidates the instance
    separator = null;
    $<HTMLButtonElement>('load').disabled = false;
    $('loadstatus').textContent = 'Model was unloaded by the error. Load it again (it is cached now).';
  } finally {
    busy = false;
    updateSplitBtn();
  }
}

// ---------- wiring ----------
$('load').addEventListener('click', loadModel);
$('clear').addEventListener('click', async () => {
  const had = await clearModelCache();
  $('loadstatus').textContent = had ? 'Model cache cleared. Next load downloads again.' : 'Nothing cached.';
});
$<HTMLInputElement>('file').addEventListener('change', (e) => {
  file = (e.target as HTMLInputElement).files?.[0] ?? null;
  $('filename').textContent = file ? `${file.name} (${mb(file.size)})` : 'No song chosen.';
  updateSplitBtn();
});
$('split').addEventListener('click', split);
$('copy').addEventListener('click', async () => {
  const t = $<HTMLTextAreaElement>('report');
  try {
    await navigator.clipboard.writeText(t.value);
    $('copy').textContent = 'COPIED';
  } catch {
    t.select();
  }
  setTimeout(() => ($('copy').textContent = 'COPY REPORT'), 1500);
});

setReport('page', 'SKREWBOX split-test');
initEnv();
