// Natürliche Stimme "Thorsten" (Piper), läuft komplett auf dem iPhone.
// Teile: espeak-ng (Aussprache, vendor/piper), ONNX Runtime (Rechenkern, vendor/ort), Stimmmodell (voices/).
const BASE = new URL('./', import.meta.url).href;
const VOICE = 'voices/de_DE-thorsten-medium.onnx';
const CACHE = 'wz-voice-v1';

let ready = null;     // Promise -> { ort, session, cfg, phonemize }
let progress = { loaded: 0, total: 1, state: 'idle' };
const listeners = new Set();
export const onProgress = fn => { listeners.add(fn); fn(progress); return () => listeners.delete(fn); };
const emit = () => listeners.forEach(fn => fn(progress));

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Laden fehlgeschlagen: ' + src));
    document.head.append(s);
  });
}

// Große Dateien einmal laden und im Gerät speichern (Cache Storage)
async function fetchCached(path, weight) {
  const url = BASE + path;
  let cache = null;
  try { cache = await caches.open(CACHE); } catch {}
  const hit = await cache?.match(url);
  if (hit) { progress.loaded += weight; emit(); return hit.arrayBuffer(); }
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  const total = +r.headers.get('Content-Length') || weight;
  const reader = r.body.getReader(), chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length;
    progress.loaded += value.length * weight / total; emit();
  }
  const blob = new Blob(chunks);
  try { await cache?.put(url, new Response(blob)); } catch {}
  return blob.arrayBuffer();
}

export function isCachedOrLoading() { return !!ready; }
export function state() { return progress.state; }

export function load() {
  if (ready) return ready;
  ready = (async () => {
    progress = { loaded: 0, total: 63.2e6 + 18.1e6 + 11.2e6, state: 'loading' }; emit();
    await loadScript(BASE + 'vendor/ort/ort.wasm.min.js');
    const ort = window.ort;
    ort.env.wasm.numThreads = 1; // GitHub Pages erlaubt kein Multithreading im Browser
    // Rechenkern (wasm) selbst laden, damit der Fortschritt stimmt und er gespeichert wird
    const [ortWasm, model, espeakData, phonWasm, cfgText] = await Promise.all([
      fetchCached('vendor/ort/ort-wasm-simd-threaded.wasm', 11.2e6),
      fetchCached(VOICE, 63.2e6),
      fetchCached('vendor/piper/piper_phonemize.data', 18.1e6),
      fetch(BASE + 'vendor/piper/piper_phonemize.wasm').then(r => r.arrayBuffer()),
      fetch(BASE + VOICE + '.json').then(r => r.text()),
    ]);
    ort.env.wasm.wasmPaths = { mjs: BASE + 'vendor/ort/ort-wasm-simd-threaded.mjs', wasm: URL.createObjectURL(new Blob([ortWasm], { type: 'application/wasm' })) };
    const cfg = JSON.parse(cfgText);
    const session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });

    const { createPiperPhonemize } = await import(BASE + 'vendor/piper/piper_phonemize.js');
    const espeakBlobUrl = URL.createObjectURL(new Blob([espeakData]));
    const phonWasmUrl = URL.createObjectURL(new Blob([phonWasm], { type: 'application/wasm' }));
    // Für jeden Satz ein frisches Modul (das Programm ist für einen Aufruf gebaut); Dateien kommen aus dem Speicher.
    const phonemize = text => new Promise((res, rej) => {
      let out = null;
      createPiperPhonemize({
        print: l => { try { out = JSON.parse(l).phoneme_ids; } catch {} },
        printErr: l => console.debug('phonemize:', l),
        locateFile: f => f.endsWith('.wasm') ? phonWasmUrl : f.endsWith('.data') ? espeakBlobUrl : f,
      }).then(m => {
        try { m.callMain(['-l', cfg.espeak.voice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']); }
        catch (e) { if (!out) return rej(e); }
        out ? res(out) : rej(new Error('Keine Phoneme'));
      }, rej);
    });

    progress.loaded = progress.total; progress.state = 'ready'; emit();
    return { ort, session, cfg, phonemize };
  })().catch(e => { progress.state = 'error'; progress.error = String(e.message || e); emit(); ready = null; throw e; });
  return ready;
}

// Text -> { samples: Float32Array, sampleRate }
export async function synth(text, rate = 1) {
  const { ort, session, cfg, phonemize } = await load();
  const ids = await phonemize(text);
  const inf = cfg.inference;
  const feeds = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor('float32', Float32Array.from([inf.noise_scale, inf.length_scale / rate, inf.noise_w]), [3]),
  };
  if (Object.keys(cfg.speaker_id_map || {}).length) feeds.sid = new ort.Tensor('int64', BigInt64Array.from([0n]), [1]);
  const { output } = await session.run(feeds);
  return { samples: output.data, sampleRate: cfg.audio.sample_rate };
}
