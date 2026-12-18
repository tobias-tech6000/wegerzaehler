// Natürliche Stimme "Thorsten" (Piper), läuft komplett auf dem iPhone.
// Teile: espeak-ng (Aussprache, vendor/piper), ONNX Runtime (Rechenkern, vendor/ort), Stimmmodell (voices/).
const BASE = new URL('./', import.meta.url).href;
export const VOICES = {
  thorsten: { file: 'de_DE-thorsten-medium', label: 'Thorsten (männlich)', size: 63.2e6 },
  thorsten2:{ file: 'de_DE-thorsten-medium-v2', label: 'Thorsten neu', size: 63.2e6 },
  thorstenhigh:{ file: 'de_DE-thorsten-high', label: 'Thorsten hoch', size: 113.9e6 },
  kerstin:  { file: 'de_DE-kerstin-low',     label: 'Kerstin (weiblich)',  size: 63.1e6 },
  ramona:   { file: 'de_DE-ramona-low',      label: 'Ramona (weiblich)',   size: 63.1e6 },
  eva:      { file: 'de_DE-eva_k-x_low',     label: 'Eva (weiblich)',      size: 20.6e6 },
  emotional:{ file: 'de_DE-thorsten_emotional-medium', label: 'Thorsten emotional', size: 76.7e6 },
};
const CACHE = 'wz-voice-v1';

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

export function state() { return progress.state; }

let base = null;     // Promise -> { ort, phonemize } (gemeinsam für alle Stimmen)
const sessions = {}; // Stimme -> Promise<{ session, cfg }>
let currentVoice = 'thorsten';

function loadBase() {
  if (base) return base;
  base = (async () => {
    await loadScript(BASE + 'vendor/ort/ort.wasm.min.js');
    const ort = window.ort;
    ort.env.wasm.numThreads = 1; // GitHub Pages erlaubt kein Multithreading im Browser
    const [ortWasm, espeakData, phonWasm] = await Promise.all([
      fetchCached('vendor/ort/ort-wasm-simd-threaded.wasm', 11.2e6),
      fetchCached('vendor/piper/piper_phonemize.data', 18.1e6),
      fetch(BASE + 'vendor/piper/piper_phonemize.wasm').then(r => r.arrayBuffer()),
    ]);
    ort.env.wasm.wasmPaths = { mjs: BASE + 'vendor/ort/ort-wasm-simd-threaded.mjs', wasm: URL.createObjectURL(new Blob([ortWasm], { type: 'application/wasm' })) };
    const { createPiperPhonemize } = await import(BASE + 'vendor/piper/piper_phonemize.js');
    const espeakBlobUrl = URL.createObjectURL(new Blob([espeakData]));
    const phonWasmUrl = URL.createObjectURL(new Blob([phonWasm], { type: 'application/wasm' }));
    // Für jeden Satz ein frisches Modul (das Programm ist für einen Aufruf gebaut); Dateien kommen aus dem Speicher.
    // Ein Modul wiederverwenden (spart pro Satz das erneute Laden der Sprachdaten).
    // Klappt ein wiederholter Aufruf nicht, wird für den Satz ein frisches Modul gebaut.
    let sink = null;
    const makeModule = () => createPiperPhonemize({
      noInitialRun: true,
      print: l => { try { sink?.(JSON.parse(l)); } catch {} },
      printErr: l => console.debug('phonemize:', l),
      locateFile: f => f.endsWith('.wasm') ? phonWasmUrl : f.endsWith('.data') ? espeakBlobUrl : f,
    });
    let shared = makeModule();
    const run = (m, text, lang) => {
      let out = null; sink = o => { out = o; };
      try { m.callMain(['-l', lang, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']); }
      catch (e) { if (!out) throw e; }
      if (!out) throw new Error('Keine Phoneme');
      return out;
    };
    let queue = Promise.resolve();
    const phonemize = (text, lang) => (queue = queue.then(async () => {
      try { return run(await shared, text, lang); }
      catch (e) { shared = makeModule(); return run(await shared, text, lang); }
    }));
    return { ort, phonemize };
  })().catch(e => { base = null; throw e; });
  return base;
}

// Stimme laden (beim ersten Mal herunterladen, danach aus dem Gerätespeicher)
export function load(voice = currentVoice) {
  if (!VOICES[voice]) voice = 'thorsten';
  currentVoice = voice;
  if (sessions[voice]) return sessions[voice].then(v => ({ ...v, voice }));
  // Nur eine Stimme im Speicher halten (iPhone-Speicher ist knapp)
  for (const k of Object.keys(sessions)) {
    const old = sessions[k]; delete sessions[k];
    old.then(x => x.session.release?.()).catch(() => {});
  }
  const v = VOICES[voice];
  progress = { loaded: 0, total: v.size + (base ? 0 : 29.3e6), state: 'loading', voice }; emit();
  sessions[voice] = (async () => {
    const needBase = !base;
    const b = loadBase();
    const [model, cfgText] = await Promise.all([
      fetchCached(`voices/${v.file}.onnx`, v.size),
      fetch(`${BASE}voices/${v.file}.onnx.json`).then(r => r.text()),
      b,
    ]);
    const { ort } = await b;
    const session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
    return { session, cfg: JSON.parse(cfgText) };
  })();
  sessions[voice].then(() => { if (currentVoice === voice) { progress.loaded = progress.total; progress.state = 'ready'; emit(); } },
    e => { delete sessions[voice]; if (currentVoice === voice) { progress.state = 'error'; progress.error = String(e.message || e); emit(); } });
  return sessions[voice].then(x => ({ ...x, voice }));
}

// Text -> { samples: Float32Array, sampleRate }
let infOverride = null;
export const setInference = o => { infOverride = o; };
export async function synth(text, rate = 1, voice = currentVoice, speaker = null) {
  const { session, cfg } = await load(voice);
  const { ort, phonemize } = await loadBase();
  const ids = toIds((await phonemize(text, cfg.espeak.voice)).phonemes, cfg.phoneme_id_map);
  const inf = { ...cfg.inference, ...(infOverride || {}) };
  const feeds = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor('float32', Float32Array.from([inf.noise_scale, inf.length_scale / rate, inf.noise_w]), [3]),
  };
  const spk = cfg.speaker_id_map || {};
  if (Object.keys(spk).length) feeds.sid = new ort.Tensor('int64', BigInt64Array.from([BigInt(spk[speaker] ?? spk.neutral ?? 0)]), [1]);
  const { output } = await session.run(feeds);
  return { samples: output.data, sampleRate: cfg.audio.sample_rate };
}

// Laute -> Zahlen mit der Tabelle der jeweiligen Stimme (wie Piper: ^ _ Laut _ Laut _ … $)
function toIds(phonemes, map) {
  const pad = map['_'] || [0], ids = [...(map['^'] || [1]), ...pad];
  for (let i = 0; i < phonemes.length; i++) {
    // Neuere Stimmen kennen Doppellaute ("aɪ", "aʊ" …) als einen Laut
    const pair = phonemes[i] + (phonemes[i + 1] || '');
    if (phonemes[i + 1] && map[pair]) { ids.push(...map[pair], ...pad); i++; continue; }
    const ph = phonemes[i];
    if (map[ph]) ids.push(...map[ph], ...pad);
  }
  ids.push(...(map['$'] || [2]));
  return ids;
}
