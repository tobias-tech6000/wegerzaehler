// Wegerzähler – erzählt beim Fahren über Orte in der Nähe (Quelle: Wikipedia).
'use strict';
{
const WIKI = 'https://de.wikipedia.org/w/api.php';
const $ = id => document.getElementById(id);

// ---------- Einstellungen ----------
const FREQ = {
  // minViews: Mindest-Aufrufe pro Tag (Bekanntheit), gap: Mindestabstand zwischen Erzählungen (Sek.)
  high: { minViews: 60, gap: 420 },
  mid:  { minViews: 20, gap: 180 },
  low:  { minViews: 5,  gap: 60 },
};
const settings = Object.assign({ freq: 'high', len: '5', voice: '', rate: '1' }, load('settings', {}));
function load(k, d) { try { return JSON.parse(localStorage.getItem('wz.' + k)) ?? d; } catch { return d; } }
function save(k, v) { try { localStorage.setItem('wz.' + k, JSON.stringify(v)); } catch {} }

// Bereits erzählte Orte (Seiten-ID -> Zeitpunkt), 30 Tage nicht wiederholen
let told = load('told', {});
const MONTH = 30 * 864e5;
for (const k in told) if (Date.now() - told[k] > MONTH) delete told[k];

// ---------- Geometrie ----------
const R = 6371e3, rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
function dist(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function bearing(a, b) {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}
function project(p, brg, d) {
  const δ = d / R, θ = rad(brg), φ1 = rad(p.lat), λ1 = rad(p.lon);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: deg(φ2), lon: deg(λ2) };
}
const relAngle = (h, b) => ((b - h + 540) % 360) - 180; // -180..180, negativ = links

// ---------- Zustand ----------
let pos = null, heading = null, speed = 0, lastFix = null;
let lastFetchPos = null, lastFetchTime = 0, fetching = false;
const places = new Map(); // pageid -> Ort
let lastStoryEnd = 0, speaking = false, paused = false, current = null;
let watchId = null, simTimer = null, simFactor = 1, wakeLock = null, tickTimer = null;
const now = () => Date.now();

// ---------- Wikipedia ----------
async function wiki(params) {
  const u = new URL(WIKI);
  for (const [k, v] of Object.entries({ action: 'query', format: 'json', formatversion: 2, origin: '*', ...params }))
    u.searchParams.set(k, v);
  const r = await fetch(u);
  if (!r.ok) throw new Error('Wikipedia ' + r.status);
  return r.json();
}

// Typen aus den Wikipedia-Koordinaten: was lohnt sich, wie weit "reicht" es
const TYPE = {
  landmark: { w: 1.6, reach: 3000 },
  city:     { w: 1.2, reach: 4000 },
  mountain: { w: 1.4, reach: 8000 },
  waterbody:{ w: 1.2, reach: 3000 },
  river:    { w: 1.0, reach: 1500 },
  isle:     { w: 1.3, reach: 4000 },
  glacier:  { w: 1.3, reach: 8000 },
  forest:   { w: 1.0, reach: 3000 },
  airport:  { w: 0.6, reach: 3000 },
  railwaystation: { w: 0.2, reach: 800 },
  edu:      { w: 0.3, reach: 800 },
  adm1st:   { w: 0.1, reach: 0 }, adm2nd: { w: 0.4, reach: 3000 }, adm3rd: { w: 0.8, reach: 3000 },
  country:  { w: 0, reach: 0 }, event: { w: 0.5, reach: 1500 }, pass: { w: 1.2, reach: 3000 },
};
const typeInfo = t => TYPE[t] || { w: 0.9, reach: 2000 };

async function fetchAround(p) {
  fetching = true;
  try {
    const data = await wiki({
      generator: 'geosearch', ggscoord: `${p.lat.toFixed(5)}|${p.lon.toFixed(5)}`,
      ggsradius: 10000, ggslimit: 50,
      prop: 'coordinates|pageviews|description', coprop: 'type|dim', colimit: 'max', pvipdays: 30,
    });
    for (const pg of data.query?.pages || []) {
      if (places.has(pg.pageid) || !pg.coordinates?.length) continue;
      const c = pg.coordinates[0];
      const views = Object.values(pg.pageviews || {}).filter(v => v != null);
      const avg = views.length ? views.reduce((a, b) => a + b, 0) / views.length : 0;
      places.set(pg.pageid, { id: pg.pageid, title: pg.title, desc: pg.description || '', lat: c.lat, lon: c.lon, type: c.type || '', views: avg });
    }
    lastFetchPos = p; lastFetchTime = now();
  } catch (e) {
    console.warn(e); lastFetchTime = now() - 60e3; // in 30 s erneut versuchen
  } finally { fetching = false; }
}

async function fetchExtract(place) {
  const data = await wiki({ prop: 'extracts', exintro: 1, explaintext: 1, exsentences: settings.len, redirects: 1, pageids: place.id });
  return clean(data.query?.pages?.[0]?.extract || '');
}
function clean(t) {
  let s = t, prev;
  do { prev = s; s = s.replace(/\s*\([^()]*\)/g, ''); } while (s !== prev); // Klammern (Aussprache, Lebensdaten…) entfernen
  return s.replace(/\[[^\]]*\]/g, '').replace(/\s+([,.;:])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

// ---------- Auswahl: was wird als Nächstes erzählt? ----------
function pick() {
  if (!pos) return null;
  const f = FREQ[settings.freq];
  let best = null;
  for (const pl of places.values()) {
    if (told[pl.id] || pl.views < f.minViews) continue;
    const ti = typeInfo(pl.type);
    if (!ti.reach) continue;
    const d = dist(pos, pl);
    const reach = ti.reach * (speed > 25 ? 1.3 : 1); // Autobahn: etwas früher
    if (d > reach) continue;
    let rel = 0;
    if (heading != null && d > 300) {
      rel = relAngle(heading, bearing(pos, pl));
      if (Math.abs(rel) > 110) continue; // liegt hinter uns
    }
    const score = Math.log10(pl.views + 1) * ti.w * (1 - d / (reach * 1.5));
    if (!best || score > best.score) best = { pl, d, rel, score };
  }
  return best;
}

function whereText(d, rel) {
  const km = d < 900 ? 'ganz in der Nähe' : `etwa ${Math.round(d / 1000)} Kilometer entfernt`;
  if (heading == null || d < 300) return `Hier, ${km === 'ganz in der Nähe' ? 'direkt bei dir' : km}`;
  if (Math.abs(rel) < 25) return `Vor dir, ${km}`;
  return `${rel > 0 ? 'Rechts' : 'Links'} von dir, ${km}`;
}

// ---------- Sprechen ----------
let voices = [], endSpeech = null;
function loadVoices() {
  voices = speechSynthesis.getVoices().filter(v => v.lang?.toLowerCase().startsWith('de'));
  const rank = v => (/premium/i.test(v.name) ? 3 : /verbessert|enhanced/i.test(v.name) ? 2 : 0) + (v.localService ? 0.5 : 0);
  voices.sort((a, b) => rank(b) - rank(a));
  const sel = $('setVoice');
  sel.innerHTML = '';
  for (const v of voices) {
    const o = document.createElement('option'); o.value = v.voiceURI; o.textContent = v.name; sel.append(o);
  }
  if (!voices.length) { const o = document.createElement('option'); o.textContent = 'Standardstimme'; o.value = ''; sel.append(o); }
  sel.value = settings.voice && voices.some(v => v.voiceURI === settings.voice) ? settings.voice : (voices[0]?.voiceURI || '');
}
speechSynthesis.addEventListener?.('voiceschanged', loadVoices);

function speak(text) {
  // In Sätze teilen: lange Texte brechen auf manchen Geräten sonst ab.
  // Nur nach echten Satzenden trennen (nicht nach "St." oder "Jh."), dann zu Stücken von ca. 200 Zeichen bündeln.
  const parts = [];
  for (const sent of text.split(/(?<=[a-zäöüß0-9]{3}[.!?])\s+(?=[A-ZÄÖÜ„"])/)) {
    if (parts.length && parts[parts.length - 1].length + sent.length < 200) parts[parts.length - 1] += ' ' + sent;
    else parts.push(sent);
  }
  return new Promise(res => {
    speechSynthesis.cancel(); endSpeech?.();
    endSpeech = () => { endSpeech = null; res(); };
    const done = () => endSpeech?.();
    const v = voices.find(x => x.voiceURI === settings.voice) || voices[0];
    parts.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(p.trim());
      u.lang = 'de-DE'; if (v) u.voice = v; u.rate = +settings.rate;
      if (i === parts.length - 1) { u.onend = done; u.onerror = done; }
      speechSynthesis.speak(u);
    });
  });
}

async function tell(c) {
  speaking = true;
  told[c.pl.id] = now(); save('told', told);
  const where = whereText(c.d, c.rel);
  try {
    const text = await fetchExtract(c.pl);
    if (!text) { speaking = false; return; }
    current = { where, title: c.pl.title, text };
    show(current);
    addLog(c.pl, where);
    await speak(`${where}: ${c.pl.title}. ${text}`);
  } catch (e) { console.warn(e); }
  speaking = false;
  lastStoryEnd = now();
}

// ---------- Schleife ----------
function tick() {
  if (!pos) return;
  const ahead = heading != null ? project(pos, heading, Math.min(4000, Math.max(1000, speed * 90))) : pos;
  if (!fetching && (!lastFetchPos || dist(ahead, lastFetchPos) > 2500 || now() - lastFetchTime > 5 * 60e3)) fetchAround(ahead);
  { const n = countNear(); $('stNear').textContent = `${n} ${n === 1 ? 'Highlight' : 'Highlights'} in der Nähe`; }
  if (speaking || paused) return;
  if ((now() - lastStoryEnd) / 1000 * simFactor < FREQ[settings.freq].gap) return;
  const c = pick();
  if (c) tell(c);
}
function countNear() {
  const f = FREQ[settings.freq];
  let n = 0;
  for (const pl of places.values()) if (!told[pl.id] && pl.views >= f.minViews && dist(pos, pl) < 10000) n++;
  return n;
}

function onPosition(p) {
  const np = { lat: p.coords.latitude, lon: p.coords.longitude };
  const t = p.timestamp || now();
  if (p.coords.speed != null && p.coords.speed >= 0) speed = p.coords.speed;
  else if (lastFix) speed = dist(lastFix.p, np) / Math.max(1, (t - lastFix.t) / 1000);
  if (p.coords.heading != null && !isNaN(p.coords.heading) && speed > 2) heading = p.coords.heading;
  else if (lastFix && dist(lastFix.p, np) > 30) heading = bearing(lastFix.p, np);
  if (!lastFix || dist(lastFix.p, np) > 30) lastFix = { p: np, t };
  pos = np;
  setPill('stGps', simTimer ? 'Testfahrt' : `GPS ±${Math.round(p.coords.accuracy || 0)} m`, true);
  $('stSpeed').textContent = `${Math.round(speed * 3.6)} km/h`;
}
function onPosError(e) {
  setPill('stGps', e.code === 1 ? 'Standort nicht erlaubt' : 'GPS sucht …', false);
  if (e.code === 1) {
    $('nowWhere').textContent = 'Bitte Standortzugriff erlauben: iPhone-Einstellungen → Datenschutz → Ortungsdienste → Safari-Websites → „Beim Verwenden“.';
  }
}
function setPill(id, txt, ok) { const el = $(id); el.textContent = txt; el.className = 'pill ' + (ok ? 'ok' : 'bad'); }

// ---------- Start/Stopp ----------
async function start(demo) {
  // Sprachausgabe auf iOS freischalten (muss im Klick passieren)
  loadVoices();
  const hello = new SpeechSynthesisUtterance(demo ? 'Testfahrt durchs Rheintal. Los geht’s.' : 'Gute Fahrt. Ich melde mich, wenn wir an etwas Spannendem vorbeikommen.');
  hello.lang = 'de-DE'; const v = voices.find(x => x.voiceURI === settings.voice) || voices[0]; if (v) hello.voice = v;
  hello.rate = +settings.rate;
  speechSynthesis.speak(hello);
  lastStoryEnd = 0; // erste Geschichte darf sofort kommen
  $('start').hidden = true; $('drive').hidden = false;
  keepAwake();
  if (demo) startSim();
  else if ('geolocation' in navigator) {
    watchId = navigator.geolocation.watchPosition(onPosition, onPosError, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  } else onPosError({ code: 0 });
  tickTimer = setInterval(tick, 3000);
}
function stop() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  clearInterval(simTimer); clearInterval(tickTimer); watchId = simTimer = tickTimer = null; simFactor = 1;
  speechSynthesis.cancel(); speaking = false; paused = false; $('btnPause').textContent = 'Pause';
  wakeLock?.release?.(); wakeLock = null;
  pos = heading = lastFix = lastFetchPos = null; speed = 0; places.clear();
  $('drive').hidden = true; $('start').hidden = false;
}

async function keepAwake() {
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && tickTimer) keepAwake();
});

// ---------- Testfahrt: Koblenz → Bingen entlang des Rheins ----------
const DEMO = [[50.3569,7.5890],[50.3090,7.5910],[50.2700,7.6170],[50.2316,7.5897],[50.1950,7.6390],[50.1525,7.7120],[50.1066,7.7262],[50.0590,7.7680],[50.0180,7.8550],[49.9669,7.8996]]
  .map(([lat, lon]) => ({ lat, lon }));
function startSim() {
  simFactor = 6; // läuft 6× schneller als echt
  const kmh = 80, stepS = 1;
  let seg = 0, along = 0;
  setPill('stGps', 'Testfahrt', true);
  simTimer = setInterval(() => {
    along += kmh / 3.6 * stepS * simFactor;
    while (seg < DEMO.length - 1 && along > dist(DEMO[seg], DEMO[seg + 1])) { along -= dist(DEMO[seg], DEMO[seg + 1]); seg++; }
    if (seg >= DEMO.length - 1) { clearInterval(simTimer); $('nowWhere').textContent = 'Testfahrt beendet.'; return; }
    const b = bearing(DEMO[seg], DEMO[seg + 1]);
    const p = project(DEMO[seg], b, along);
    onPosition({ coords: { latitude: p.lat, longitude: p.lon, speed: kmh / 3.6, heading: b, accuracy: 5 }, timestamp: now() });
  }, stepS * 1000);
}

// ---------- Anzeige ----------
function show(c) { $('nowWhere').textContent = c.where; $('nowTitle').textContent = c.title; $('nowText').textContent = c.text; }
function addLog(pl, where) {
  $('logWrap').hidden = false;
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = 'https://de.wikipedia.org/?curid=' + pl.id; a.target = '_blank'; a.rel = 'noopener'; a.textContent = pl.title;
  const s = document.createElement('small');
  s.textContent = ' · ' + new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + (pl.desc ? ' · ' + pl.desc : '');
  li.append(a, s);
  $('log').prepend(li);
}

// ---------- Bedienung ----------
$('btnStart').onclick = () => start(false);
$('btnDemo').onclick = () => start(true);
$('btnStop').onclick = stop;
$('btnPause').onclick = () => {
  paused = !paused;
  if (paused) speechSynthesis.pause(); else speechSynthesis.resume();
  $('btnPause').textContent = paused ? 'Weiter' : 'Pause';
};
$('btnSkip').onclick = () => { speechSynthesis.cancel(); endSpeech?.(); if (paused) $('btnPause').click(); };
$('btnRepeat').onclick = () => {
  if (!current || speaking) return;
  speaking = true;
  speak(`${current.title}. ${current.text}`).then(() => { speaking = false; lastStoryEnd = now(); });
};

$('btnSettings').onclick = () => {
  loadVoices();
  $('setFreq').value = settings.freq; $('setLen').value = settings.len; $('setRate').value = settings.rate;
  $('settings').showModal();
};
for (const [id, key] of [['setFreq', 'freq'], ['setLen', 'len'], ['setVoice', 'voice'], ['setRate', 'rate']])
  $(id).addEventListener('change', e => { settings[key] = e.target.value; save('settings', settings); });
$('btnTestVoice').onclick = () => speak('So klinge ich. Gleich rechts liegt die Burg Rheinfels.');
$('btnClearHist').onclick = () => { told = {}; save('told', told); $('btnClearHist').textContent = 'Erledigt'; };

// Für Tests
window.__wz = { places, pick, clean, get state() { return { pos, heading, speed, speaking }; } };
}
