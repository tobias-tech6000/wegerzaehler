// Wegerzähler – erzählt beim Fahren über Orte in der Nähe (Quelle: Wikipedia, für Kinder: Klexikon / MiniKlexikon).
'use strict';
{
const WIKI = 'https://de.wikipedia.org/w/api.php';
const KIDS_WIKI = { klexikon: 'https://klexikon.zum.de/api.php', mini: 'https://miniklexikon.zum.de/api.php' };
const $ = id => document.getElementById(id);

// ---------- Diagnose-Protokoll (Einstellungen → Diagnose → Kopieren) ----------
const diag = [];
function dlog(msg) {
  const t = new Date().toLocaleTimeString('de-DE');
  diag.push(`${t} ${msg}`); if (diag.length > 150) diag.shift();
  const el = document.getElementById('diag'); if (el) el.textContent = diag.slice(-40).join('\n');
}
addEventListener('error', e => dlog('FEHLER ' + (e.message || e.error) + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno));
addEventListener('unhandledrejection', e => dlog('FEHLER (async) ' + (e.reason?.message || e.reason)));
dlog('App geladen · ' + navigator.userAgent.replace(/^Mozilla\/5.0 /, '').slice(0, 90) + ' · audioSession: ' + ('audioSession' in navigator));

// ---------- Einstellungen ----------
const FREQ = {
  // minLen: Mindestlänge des Wikipedia-Artikels in Bytes (Maß für Bedeutung), gap: Mindestabstand zwischen Erzählungen (Sek.)
  high: { minLen: 25000, gap: 420 },
  mid:  { minLen: 12000, gap: 180 },
  low:  { minLen: 5000,  gap: 60 },
};
const TOPICS = [
  { id: 'orte',   label: 'Städte & Dörfer' },
  { id: 'gesch',  label: 'Geschichte (Burgen, Klöster, Römer …)' },
  { id: 'natur',  label: 'Natur & Landschaft' },
  { id: 'technik',label: 'Technik & Bauwerke' },
  { id: 'kultur', label: 'Kultur, Kirchen & Museen' },
  { id: 'sonst',  label: 'Sonstiges & Kurioses' },
];
// Kinder: Alter -> Satzanzahl, Tempo, Quelle
const KIDS = {
  '0':    null,
  '4-6':  { sentences: 2, rate: 0.9, src: ['mini', 'klexikon'], intro: true },
  '7-9':  { sentences: 3, rate: 0.95, src: ['klexikon', 'mini'], intro: true },
  '10-13':{ sentences: 4, rate: 1, src: ['klexikon'], intro: false },
};
const DEFAULTS = {
  freq: 'high', len: '5', voice: 'piper:thorsten', rate: '1',
  topics: TOPICS.map(t => t.id), kids: '0',
  music: 'duck', silent: true, chime: true, volume: '1', direction: true, effect: 'none',
};
const settings = Object.assign({}, DEFAULTS, load('settings', {}));
if (settings.voiceV !== 2) { settings.voice = 'piper:thorsten'; settings.voiceV = 2; save('settings', settings); } // neue Stimme als Standard
if (settings.voice === 'piper') { settings.voice = 'piper:thorsten'; save('settings', settings); }
const PIPER_VOICES = [ // Name, Anzeige, ungefähre Größe beim ersten Laden
  ['thorsten', 'Thorsten – männlich, beste Qualität (empfohlen)'],
  ['kerstin', 'Kerstin – weiblich'],
  ['ramona', 'Ramona – weiblich'],
  ['eva', 'Eva – weiblich, klein und schnell'],
  ['emotional:amused', 'Thorsten amüsiert – lustig für Kinder'],
  ['emotional:surprised', 'Thorsten überrascht – staunend'],
  ['emotional:whisper', 'Thorsten flüstert – geheimnisvoll'],
];
const isPiper = v => v.startsWith('piper');
const piperName = () => settings.voice.split(':')[1] || 'thorsten';
const piperSpeaker = () => settings.voice.split(':')[2] || null;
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
let lastFetchPos = null, lastFetchTime = 0, fetching = false, fetchFails = 0, fetchError = '';
const places = new Map(); // pageid -> Ort
let lastStoryEnd = 0, speaking = false, paused = false, current = null;
let watchId = null, simTimer = null, simFactor = 1, wakeLock = null, tickTimer = null;
const now = () => Date.now();

// ---------- Wikipedia ----------
async function wiki(params, base = WIKI) {
  const u = new URL(base);
  for (const [k, v] of Object.entries({ action: 'query', format: 'json', formatversion: 2, origin: '*', ...params }))
    u.searchParams.set(k, v);
  const r = await fetch(u);
  if (!r.ok) throw new Error('Wiki ' + r.status);
  const data = await r.json();
  if (data.error) throw new Error('Wiki: ' + (data.error.info || data.error.code));
  return data;
}

// Typen aus den Wikipedia-Koordinaten: Gewicht und wie weit ein Ort "reicht"
const TYPE = {
  landmark: { w: 1.6, reach: 3000 },
  building: { w: 1.4, reach: 2500 },
  landscape:{ w: 1.0, reach: 6000 },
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

// Themen erkennen: aus Koordinaten-Typ, Kurzbeschreibung und Kategorien des Artikels
const RX = {
  orte:    /\b(stadt|gemeinde|ortsteil|ortschaft|dorf|stadtteil|ort im|ort in|kreisstadt|hansestadt|großstadt|kleinstadt|marktgemeinde)\b/i,
  gesch:   /burg|schloss|ruine|festung|kastell|limes|römisch|römer|kelt|mittelalter|kloster|abtei|schlacht|denkmal|gedenk|historisch|ausgrabung|wüstung|stadtmauer|archäolog|hügelgrab|welterbe|zollburg|pfalz\b|stift\b/i,
  natur:   /\bberg\b|gebirge|fluss|\bsee\b|talsperre|stausee|\bwald\b|naturschutz|naturdenkmal|\btal\b|felsen|wasserfall|insel|höhle|schlucht|gipfel|moor|heide|nationalpark|naturpark|vulkan|\bmaar\b|quelle|aussichtspunkt|geotop|nebenfluss|mittelgebirge/i,
  technik: /brücke|tunnel|kraftwerk|staumauer|\bturm\b|fernmeldeturm|sendeturm|windpark|viadukt|bahnstrecke|eisenbahn|bergwerk|zeche|hafen|schleuse|kanal|flughafen|industrie|fabrik|autobahn|seilbahn|leuchtturm|mühle|werft/i,
  kultur:  /kirche|kapelle|dom\b|münster|kathedrale|synagoge|moschee|museum|theater|kunst|wallfahrt|basilika|festspiel|bibliothek/i,
};
const KID_RX = /burg|schloss|ritter|zoo|tierpark|wildpark|freizeitpark|erlebnis|\bberg\b|\bsee\b|höhle|wasserfall|turm|brücke|dinosaur|märchen|sage|bergwerk|museum|leuchtturm|vulkan|insel|seilbahn|römer|kastell|piraten|bauernhof|spielplatz|\bburgruine\b/i;
function topicsOf(pl) {
  const txt = `${pl.title} ${pl.desc} ${pl.cats}`;
  const t = new Set();
  for (const k in RX) if (RX[k].test(txt)) t.add(k);
  if (pl.type === 'city' || pl.type === 'adm3rd') t.add('orte');
  if (['mountain', 'waterbody', 'river', 'isle', 'glacier', 'forest'].includes(pl.type)) t.add('natur');
  if (!t.size) t.add('sonst');
  return t;
}

// Organisationen, Behörden u. Ä. sind keine Sehenswürdigkeiten
const ORG_RX = /organisation|stiftung|unternehmen|verein\b|behörde|hochschule|universität|schule\b|gymnasium|kaserne|bundeswehr|krankenhaus|klinik|feuerwehr|verlag|partei|verband|gericht|justizvollzug|polizei|sportverein|fußballverein|brauerei|firma|gesellschaft|institut|amt\b/i;

async function fetchAround(p) {
  fetching = true;
  try {
    // Bis zu 500 Artikel im Umkreis von 10 km; die Artikellänge zeigt, wie bedeutend ein Ort ist.
    const data = await wiki({
      generator: 'geosearch', ggscoord: `${p.lat.toFixed(5)}|${p.lon.toFixed(5)}`,
      ggsradius: 10000, ggslimit: 500,
      prop: 'coordinates|info|description', coprop: 'type|dim', colimit: 'max',
    });
    const fresh = [];
    for (const pg of data.query?.pages || []) {
      if (places.has(pg.pageid) || !pg.coordinates?.length) continue;
      const c = pg.coordinates[0];
      const pl = {
        id: pg.pageid, title: pg.title, desc: pg.description || '', lat: c.lat, lon: c.lon, type: c.type || '',
        len: pg.length || 0, cats: '',
      };
      pl.org = ORG_RX.test(pl.desc);
      pl.topics = topicsOf(pl);
      pl.kid = KID_RX.test(`${pl.title} ${pl.desc}`);
      places.set(pg.pageid, pl); fresh.push(pl);
    }
    // Kategorien (für die Themen) nur für die bedeutendsten neuen Orte nachladen – im Hintergrund
    const top = fresh.filter(pl => pl.len >= FREQ.low.minLen).sort((a, b) => b.len - a.len).slice(0, 40);
    if (top.length) wiki({ pageids: top.map(pl => pl.id).join('|'), prop: 'categories', clshow: '!hidden', cllimit: 'max' })
      .then(d => {
        for (const pg of d.query?.pages || []) {
          const pl = places.get(pg.pageid); if (!pl || !pg.categories) continue;
          pl.cats = pg.categories.map(x => x.title.replace(/^Kategorie:/, '')).join(' | ');
          pl.topics = topicsOf(pl); pl.kid = KID_RX.test(`${pl.title} ${pl.desc} ${pl.cats}`);
        }
      }).catch(e => dlog('Kategorien nicht geladen: ' + (e.message || e)));
    lastFetchPos = p; lastFetchTime = now(); fetchFails = 0; fetchError = '';
    dlog(`Wikipedia: ${data.query?.pages?.length || 0} Orte, gesamt ${places.size}`);
    setTimeout(tick, 0); // sofort prüfen, nicht auf den nächsten Takt warten
  } catch (e) {
    // Nicht erreichbar oder gebremst: mit wachsender Pause erneut versuchen (30 s, 60 s, … max. 5 Min.)
    console.warn(e); fetchFails++; dlog('Wikipedia-Fehler: ' + (e.message || e));
    fetchError = navigator.onLine === false ? 'Kein Internet' : 'Wikipedia antwortet gerade nicht';
    lastFetchTime = now() - 5 * 60e3 + Math.min(5 * 60e3, 30e3 * 2 ** (fetchFails - 1));
  } finally { fetching = false; }
}

async function fetchExtract(place, sentences) {
  const data = await wiki({ prop: 'extracts', exintro: 1, explaintext: 1, exsentences: sentences, redirects: 1, pageids: place.id });
  return clean(data.query?.pages?.[0]?.extract || '');
}
// Kinderlexikon: gleicher Titel (ohne Klammerzusatz) im Klexikon / MiniKlexikon?
async function fetchKidsText(place, src, sentences) {
  const title = place.title.replace(/\s*\(.*\)$/, '');
  for (const s of src) {
    try {
      const d = await wiki({ action: 'parse', page: title, prop: 'text', section: 0, redirects: 1, disabletoc: 1 }, KIDS_WIKI[s]);
      const html = d.parse?.text;
      if (!html) continue;
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('table, figure, .thumb, sup, style, .mw-editsection').forEach(e => e.remove());
      const text = [...doc.querySelectorAll('p')].map(p => p.textContent).join(' ');
      const out = firstSentences(clean(text), sentences);
      if (out.length > 40) return out;
    } catch (e) { /* nicht vorhanden oder nicht erreichbar: weiter */ }
  }
  return '';
}
function firstSentences(t, n) { return splitSentences(t).slice(0, n).join(' '); }
function splitSentences(t) { return t.split(/(?<=[a-zäöüß0-9]{3}[.!?])\s+(?=[A-ZÄÖÜ„"])/).filter(Boolean); }
function clean(t) {
  let s = t, prev;
  do { prev = s; s = s.replace(/\s*\([^()]*\)/g, ''); } while (s !== prev); // Klammern (Aussprache, Lebensdaten…) entfernen
  return s.replace(/\[[^\]]*\]/g, '').replace(/\s+([,.;:])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

// ---------- Auswahl: was wird als Nächstes erzählt? ----------
function eligible(pl) {
  const f = FREQ[settings.freq];
  const minLen = simTimer ? Math.min(f.minLen, FREQ.mid.minLen) : f.minLen; // Testfahrt: mindestens "Ausgewogen", damit es flott geht
  if (told[pl.id] || pl.len < minLen || !typeInfo(pl.type).reach) return false;
  if (pl.org && settings.freq !== 'low') return false;
  return [...pl.topics].some(t => settings.topics.includes(t));
}
function pick() {
  if (!pos) return null;
  const kids = KIDS[settings.kids];
  let best = null;
  for (const pl of places.values()) {
    if (!eligible(pl)) continue;
    const ti = typeInfo(pl.type);
    const d = dist(pos, pl);
    const reach = ti.reach * (speed > 25 ? 1.3 : 1); // Autobahn: etwas früher
    if (d > reach) continue;
    let rel = 0;
    if (heading != null && d > 300) {
      rel = relAngle(heading, bearing(pos, pl));
      if (Math.abs(rel) > 110) continue; // liegt hinter uns
    }
    let score = Math.log10(pl.len / 1000 + 1) * ti.w * (1 - d / (reach * 1.5));
    if (kids && pl.kid) score *= 1.6;
    if (!best || score > best.score) best = { pl, d, rel, score };
  }
  return best;
}

function whereText(d, rel) {
  const kids = KIDS[settings.kids];
  const km = d < 900 ? 'ganz in der Nähe' : `etwa ${Math.round(d / 1000)} Kilometer entfernt`;
  if (heading == null || d < 300) return kids?.intro ? 'Schau mal, hier ganz nah' : 'Ganz in der Nähe';
  if (kids?.intro) {
    if (Math.abs(rel) < 25) return 'Schau mal nach vorne';
    return `Schau mal nach ${rel > 0 ? 'rechts' : 'links'}`;
  }
  if (Math.abs(rel) < 25) return `Vor dir, ${km}`;
  return `${rel > 0 ? 'Rechts' : 'Links'} von dir, ${km}`;
}

// ---------- Ton & Musik ----------
// Safari (iOS 17+) kennt navigator.audioSession: damit sagt die Seite dem iPhone,
// wie andere Audio-Apps (Spotify …) reagieren sollen.
// Wichtig: "transient" und "ambient" werden von iOS im Lautlos-Modus stummgeschaltet.
// Nur "playback" ist auch dann hörbar – hält dafür andere Musik an.
const SESSION = { duck: 'transient', pause: 'playback', mix: 'ambient' };
function storySession() { return settings.silent ? 'playback' : SESSION[settings.music]; }
function setAudioSession(mode) {
  // mode: true = Erzählung läuft, false = Fahrt läuft (andere Musik ungestört), 'off' = App beendet
  try {
    if (navigator.audioSession) {
      const type = mode === 'off' ? 'auto' : mode ? storySession() : 'ambient';
      if (navigator.audioSession.type !== type) { navigator.audioSession.type = type; dlog('Audio-Modus: ' + type); }
    }
  } catch (e) { dlog('Audio-Modus nicht setzbar: ' + e.message); }
}
// ---------- Abspielen über ein normales Audio-Element ----------
// (Auf dem iPhone zuverlässiger als Web Audio, das "laufen" und trotzdem stumm sein kann.)
const player = new Audio();
player.preload = 'auto'; player.playsInline = true; player.setAttribute('playsinline', '');
let playerUrl = null;
function wavBlob(samples, sr) {
  const n = samples.length, v = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return new Blob([v.buffer], { type: 'audio/wav' });
}
// Im Klick aufrufen: schaltet das Audio-Element für spätere Wiedergaben frei
function unlockPlayer() {
  try {
    player.src = URL.createObjectURL(wavBlob(new Float32Array(2205), 22050));
    player.play().then(() => dlog('Audio freigeschaltet'), e => dlog('Audio-Freischalten: ' + e.name));
  } catch (e) { dlog('Audio-Freischalten fehlgeschlagen: ' + e.message); }
}
// Spielt Samples ab; Ergebnis: 'ended', 'stopped' oder 'blocked'
let stopPlayer = null;
function playSamples(samples, sr) {
  return new Promise(res => {
    if (playerUrl) URL.revokeObjectURL(playerUrl);
    playerUrl = URL.createObjectURL(wavBlob(samples, sr));
    const done = r => { stopPlayer = null; player.onended = player.onerror = null; res(r); };
    stopPlayer = () => { player.pause(); done('stopped'); };
    player.onended = () => done('ended');
    player.onerror = () => { dlog('Audio-Fehler: ' + (player.error?.message || player.error?.code)); done('blocked'); };
    player.volume = Math.min(1, +settings.volume);
    player.src = playerUrl;
    player.play().catch(e => { dlog('Abspielen blockiert: ' + e.name + ' ' + e.message); done('blocked'); });
  });
}
// Hinweiston "Ding-Dong" als Samples
function chimeSamples(sr) {
  const n = Math.round(sr * 0.85), out = new Float32Array(n);
  for (const [f, dt] of [[880, 0], [1318.5, 0.18]]) {
    const s0 = Math.round(dt * sr);
    for (let i = 0; i < sr * 0.65 && s0 + i < n; i++) {
      const t = i / sr, env = Math.min(1, t / 0.02) * Math.exp(-t * 7);
      out[s0 + i] += 0.25 * env * Math.sin(2 * Math.PI * f * t);
    }
  }
  return out;
}
function concat(a, b) { const o = new Float32Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; }
async function chime() {
  if (!settings.chime) return;
  await playSamples(chimeSamples(22050), 22050);
}

// ---------- Sprechen ----------
let voices = [], endSpeech = null;
// iOS nennt die einfache und die verbesserte Version gleich ("Anna", "Anna") –
// erkennbar ist die Qualität nur an der internen Kennung (voiceURI).
function voiceQuality(v) {
  const id = `${v.voiceURI} ${v.name}`.toLowerCase();
  if (id.includes('premium')) return { rank: 5, label: 'Premium' };
  if (id.includes('enhanced') || id.includes('verbessert')) return { rank: 4, label: 'Verbessert' };
  if (id.includes('siri')) return { rank: 4, label: 'Siri' };
  if (id.includes('eloquence')) return { rank: 0, label: 'Roboter' };
  if (id.includes('speech.synthesis') || /grandma|grandpa|oma|opa|bubbles|bells|boing|jester|organ|trinoids|whisper|wobble|zarvox|cellos|bad news|good news|superstar|albert|fred|junior|ralph|kathy/i.test(v.name))
    return { rank: -1, label: 'Spaßstimme' };
  if (id.includes('compact')) return { rank: 2, label: 'Einfach' };
  return { rank: 1, label: '' };
}
function loadVoices() {
  const seen = new Set();
  voices = speechSynthesis.getVoices()
    .filter(v => v.lang?.toLowerCase().startsWith('de') && !seen.has(v.voiceURI) && seen.add(v.voiceURI))
    .map(v => Object.assign(v, { q: voiceQuality(v) }));
  voices.sort((a, b) => b.q.rank - a.q.rank || a.name.localeCompare(b.name));
  const sel = $('setVoice');
  sel.innerHTML = '<optgroup label="Natürliche Stimmen (kostenlos, laufen auf dem iPhone)">' +
    PIPER_VOICES.map(([id, l]) => `<option value="piper:${id}">${l}</option>`).join('') + '</optgroup><optgroup label="Einfache iPhone-Stimmen" id="appleVoices"></optgroup>';
  const grp = sel.querySelector('#appleVoices');
  for (const v of voices) {
    const o = document.createElement('option'); o.value = v.voiceURI;
    o.textContent = v.name + (v.q.label ? ` (${v.q.label})` : '') + (v.lang !== 'de-DE' ? ` – ${v.lang}` : '');
    grp.append(o);
  }
  sel.value = isPiper(settings.voice) || voices.some(v => v.voiceURI === settings.voice) ? settings.voice : 'piper:thorsten';
}
speechSynthesis.addEventListener?.('voiceschanged', loadVoices);

function utter(text) {
  const u = new SpeechSynthesisUtterance(text);
  const v = voices.find(x => x.voiceURI === settings.voice) || voices[0];
  u.lang = 'de-DE'; if (v) u.voice = v;
  u.rate = +settings.rate * (KIDS[settings.kids]?.rate || 1);
  u.volume = +settings.volume;
  return u;
}
const say = t => (window.toSpeech ? window.toSpeech(t) : t); // Einheiten & Abkürzungen ausschreiben
function chunks(text, max) {
  const parts = [];
  for (const s of splitSentences(text)) {
    if (parts.length && parts[parts.length - 1].length + s.length < max) parts[parts.length - 1] += ' ' + s;
    else parts.push(s);
  }
  return parts.map(p => p.trim()).filter(Boolean);
}
const usingPiper = () => isPiper(settings.voice) && piperReady[piperName()] && !!fx.connect;
const speechRate = () => +settings.rate * (KIDS[settings.kids]?.rate || 1);
function speak(text) {
  stopSpeech();
  if (isPiper(settings.voice)) {
    if (piperReady[piperName()] && fx.connect) return speakPiper(text);
    dlog('Natürliche Stimme noch nicht bereit → iPhone-Stimme');
    loadPiper(); // läuft noch: diesmal mit iPhone-Stimme
  }
  return speakApple(text);
}
function stopSpeech() { speechSynthesis.cancel(); endSpeech?.(); }

function speakApple(text) {
  text = text.replace(/\n/g, ' ');
  // In Stücke von ca. 200 Zeichen an Satzgrenzen teilen: lange Texte brechen auf manchen Geräten sonst ab.
  const parts = chunks(text, 200);
  return new Promise(res => {
    endSpeech = () => { endSpeech = null; res(); };
    const done = () => endSpeech?.();
    parts.forEach((p, i) => {
      const u = utter(p);
      if (i === parts.length - 1) { u.onend = done; u.onerror = done; }
      speechSynthesis.speak(u);
    });
  });
}

// Natürliche Stimme: Satz für Satz berechnen; der nächste wird berechnet, während der vorige läuft.
async function applyEffect(a) {
  if (!settings.effect || settings.effect === 'none' || !fx.connect) return a.samples;
  const sr = a.sampleRate, ab = new AudioBuffer({ length: a.samples.length, sampleRate: sr, numberOfChannels: 1 });
  ab.copyToChannel(a.samples, 0);
  const oc = new OfflineAudioContext(1, Math.ceil(fx.playDuration(ab, settings.effect) * sr) + 1, sr);
  fx.connect(oc, ab, settings.effect, oc.destination).start();
  const r = await oc.startRendering();
  const d = r.getChannelData(0); let peak = 0; for (const x of d) peak = Math.max(peak, Math.abs(x));
  if (peak > 0.95) for (let i = 0; i < d.length; i++) d[i] *= 0.95 / peak;
  return d;
}
async function speakPiper(text) {
  // Erster Teil nur die Ansage (z. B. "Rechts von dir …: Burg X."), damit es schnell losgeht
  const [head, ...rest] = text.split('\n');
  const parts = rest.length ? [head.trim(), ...chunks(rest.join(' '), 160)] : chunks(text, 160);
  let cancelled = false;
  endSpeech = () => { endSpeech = null; cancelled = true; stopPlayer?.(); };
  const pitch = fx.EFFECTS[settings.effect]?.pitch || 1;
  const synth = async p => {
    const t0 = performance.now();
    try {
      const a = await piper.synth(p, speechRate() / pitch, piperName(), piperSpeaker());
      const samples = await applyEffect(a);
      dlog(`Satz berechnet: ${(samples.length / a.sampleRate).toFixed(1)} s Ton in ${Math.round(performance.now() - t0)} ms`);
      return { samples, sr: a.sampleRate };
    } catch (e) { dlog('Sprachberechnung fehlgeschlagen: ' + (e.message || e)); return null; }
  };
  let next = synth(parts[0]), played = 0;
  for (let i = 0; i < parts.length; i++) {
    const cur = await next;
    if (cancelled) return;
    next = i + 1 < parts.length ? synth(parts[i + 1]) : null; // schon mal weiterrechnen
    if (!cur) continue;
    let samples = cur.samples;
    if (i === 0 && settings.chime) samples = concat(chimeSamples(cur.sr), samples); // Hinweiston direkt davor
    samples = concat(samples, new Float32Array(Math.round(cur.sr * 0.2))); // kleine Pause
    const r = await playSamples(samples, cur.sr);
    if (r === 'stopped' || cancelled) return;
    if (r === 'blocked') {
      dlog('Natürliche Stimme blockiert → iPhone-Stimme für den Rest');
      endSpeech = null;
      return speakApple(parts.slice(i).join(' '));
    }
    played++;
  }
  if (!played && !cancelled) { dlog('Kein Satz konnte berechnet werden → iPhone-Stimme'); endSpeech = null; return speakApple(text); }
  endSpeech = null;
}

// Stimme im Hintergrund laden (einmalig ca. 90 MB, danach auf dem Gerät gespeichert)
let piper = null, piperModule = null, fx = { EFFECTS: { none: { pitch: 1 } }, connect: null, playDuration: b => b.duration };
import('./effects.js').then(m => { fx = m; }).catch(() => {});
const piperReady = {};
let lastVoiceState = '';
function loadPiper() {
  const name = piperName();
  const label = name[0].toUpperCase() + name.slice(1);
  piperModule = piperModule || import('./piper.js').then(m => {
    piper = m;
    m.onProgress(p => {
      const el = $('stVoice'), st = $('voiceStatus');
      const n = p.voice === 'emotional' ? 'Thorsten emotional' : p.voice ? p.voice[0].toUpperCase() + p.voice.slice(1) : label;
      let txt = '', ok = true;
      if (p.state !== lastVoiceState) { dlog(`Stimme ${n}: ${p.state}${p.error ? ' – ' + p.error : ''}`); lastVoiceState = p.state; }
      if (p.state === 'loading') txt = `Stimme ${n} lädt ${Math.min(99, Math.round(100 * p.loaded / p.total))} %`;
      else if (p.state === 'ready') txt = `Stimme ${n} bereit`;
      else if (p.state === 'error') { txt = `Stimme ${n} konnte nicht laden – iPhone-Stimme aktiv`; ok = false; }
      el.hidden = !txt || p.state === 'ready'; setPill('stVoice', txt, ok);
      st.textContent = txt;
    });
    return m;
  });
  for (const k in piperReady) if (k !== name) delete piperReady[k]; // andere Stimmen werden freigegeben
  return piperModule.then(m => m.load(name)).then(() => { piperReady[name] = true; }).catch(e => { console.warn(e); dlog('Stimme laden fehlgeschlagen: ' + (e.message || e)); });
}
if (isPiper(settings.voice)) loadPiper();

async function tell(c) {
  speaking = true;
  dlog(`Erzähle: ${c.pl.title} (${Math.round(c.d)} m, Stimme ${settings.voice}, Effekt ${settings.effect})`);
  told[c.pl.id] = now(); save('told', told);
  const kids = KIDS[settings.kids];
  const where = settings.direction ? whereText(c.d, c.rel) : '';
  try {
    let text = '', source = 'Wikipedia';
    if (kids) {
      text = await fetchKidsText(c.pl, kids.src, kids.sentences);
      if (text) source = 'Klexikon';
    }
    if (!text) text = await fetchExtract(c.pl, kids ? kids.sentences : settings.len);
    if (!text) { speaking = false; dlog('Kein Text gefunden'); return; }
    current = { where, title: c.pl.title, text, source };
    show(current);
    addLog(c.pl, source);
    setAudioSession(true);
    if (!usingPiper()) await chime(); // natürliche Stimme: Ton wird direkt vor die Ansage gesetzt
    await speak(say(`${where ? where + ': ' : ''}${c.pl.title}.`) + '\n' + say(text)); // Ansage zuerst, separat berechnet
  } catch (e) { console.warn(e); dlog('Fehler beim Erzählen: ' + (e.message || e)); }
  setAudioSession(false);
  speaking = false;
  dlog('Erzählung beendet');
  lastStoryEnd = now();
}

// ---------- Schleife ----------
function tick() {
  if (!pos) return;
  const ahead = heading != null ? project(pos, heading, Math.min(4000, Math.max(1000, speed * 90))) : pos;
  if (!fetching && (!lastFetchPos || dist(ahead, lastFetchPos) > 2500 || now() - lastFetchTime > 5 * 60e3)) fetchAround(ahead);
  if (fetchError && !places.size) setPill('stNear', fetchError + ' – neuer Versuch gleich', false);
  else { const n = countNear(); setPill('stNear', `${n} ${n === 1 ? 'Highlight' : 'Highlights'} in der Nähe`, true); }
  if (speaking || paused) return;
  const gap = simTimer ? DEMO_GAP : FREQ[settings.freq].gap; // Testfahrt: kurze Pause zwischen Geschichten
  if ((now() - lastStoryEnd) / 1000 < gap) return;
  const c = pick();
  if (c) tell(c);
}
function countNear() {
  let n = 0;
  for (const pl of places.values()) if (eligible(pl) && dist(pos, pl) < 10000) n++;
  return n;
}

function onPosition(p) {
  const first = !pos;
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
  if (first && tickTimer) setTimeout(tick, 0);
}
function onPosError(e) {
  setPill('stGps', e.code === 1 ? 'Standort nicht erlaubt' : 'GPS sucht …', false);
  if (e.code === 1) {
    $('nowWhere').textContent = 'Bitte Standortzugriff erlauben: iPhone-Einstellungen → Datenschutz → Ortungsdienste → Safari-Websites → „Beim Verwenden“.';
  }
}
function setPill(id, txt, ok) { const el = $(id); el.textContent = txt; el.className = 'pill ' + (ok ? 'ok' : 'bad'); }

// ---------- Start/Stopp ----------
function start(demo) {
  dlog(demo ? 'Testfahrt gestartet' : 'Fahrt gestartet');
  // Sprachausgabe und Ton auf iOS freischalten (muss im Klick passieren)
  loadVoices();
  // Wichtig: zuerst "ambient", damit laufende Musik beim Start NICHT beendet wird.
  setAudioSession(false);
  const unlock = utter(' '); unlock.volume = 0; speechSynthesis.speak(unlock); // stumm freischalten
  unlockPlayer();
  $('nowWhere').textContent = demo ? 'Testfahrt durchs Rheintal läuft …' : 'Gute Fahrt! Ich melde mich bei etwas Spannendem.';
  lastStoryEnd = 0; // erste Geschichte darf sofort kommen
  $('start').hidden = true; $('drive').hidden = false;
  keepAwake();
  if (demo) startSim();
  else if ('geolocation' in navigator) {
    watchId = navigator.geolocation.watchPosition(onPosition, onPosError, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  } else onPosError({ code: 0 });
  tickTimer = setInterval(tick, 1000);
}
function stop() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  clearInterval(simTimer); clearInterval(tickTimer); watchId = simTimer = tickTimer = null; simFactor = 1;
  stopSpeech(); speaking = false; paused = false; $('btnPause').textContent = 'Pause';
  setAudioSession('off');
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
const DEMO_GAP = 4; // Sekunden Pause zwischen Geschichten in der Testfahrt
function startSim() {
  simFactor = 6; // läuft 6× schneller als echt
  const kmh = 80, stepS = 1;
  let seg = 0, along = 0;
  const step = () => {
    along += kmh / 3.6 * stepS * simFactor;
    while (seg < DEMO.length - 1 && along > dist(DEMO[seg], DEMO[seg + 1])) { along -= dist(DEMO[seg], DEMO[seg + 1]); seg++; }
    if (seg >= DEMO.length - 1) { clearInterval(simTimer); $('nowWhere').textContent = 'Testfahrt beendet.'; return; }
    const b = bearing(DEMO[seg], DEMO[seg + 1]);
    const p = project(DEMO[seg], b, along);
    onPosition({ coords: { latitude: p.lat, longitude: p.lon, speed: kmh / 3.6, heading: b, accuracy: 5 }, timestamp: now() });
  };
  simTimer = setInterval(step, stepS * 1000);
  step(); // sofort losfahren
}

// ---------- Anzeige ----------
function show(c) { $('nowWhere').textContent = c.where; $('nowTitle').textContent = c.title; $('nowText').textContent = c.text; }
function addLog(pl, source) {
  $('logWrap').hidden = false;
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = 'https://de.wikipedia.org/?curid=' + pl.id; a.target = '_blank'; a.rel = 'noopener'; a.textContent = pl.title;
  const s = document.createElement('small');
  s.textContent = ' · ' + new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + (pl.desc ? ' · ' + pl.desc : '') + (source !== 'Wikipedia' ? ' · aus dem ' + source : '');
  li.append(a, s);
  $('log').prepend(li);
}

// ---------- Bedienung ----------
$('btnStart').onclick = () => start(false);
$('btnDemo').onclick = () => start(true);
$('btnStop').onclick = stop;
$('btnPause').onclick = () => {
  paused = !paused;
  if (paused) { speechSynthesis.pause(); player.pause(); } else { speechSynthesis.resume(); if (stopPlayer) player.play().catch(() => {}); }
  $('btnPause').textContent = paused ? 'Weiter' : 'Pause';
};
$('btnSkip').onclick = () => { stopSpeech(); if (paused) $('btnPause').click(); };
$('btnRepeat').onclick = () => {
  if (!current || speaking) return;
  speaking = true; setAudioSession(true);
  speak(say(`${current.title}. ${current.text}`)).then(() => { speaking = false; setAudioSession(false); lastStoryEnd = now(); });
};

// Einstellungen
$('setTopics').innerHTML = TOPICS.map(t => `<label class="check"><input type="checkbox" value="${t.id}"> ${t.label}</label>`).join('');
const FIELDS = [['setFreq', 'freq'], ['setLen', 'len'], ['setVoice', 'voice'], ['setRate', 'rate'], ['setKids', 'kids'],
  ['setMusic', 'music'], ['setSilent', 'silent'], ['setVolume', 'volume'], ['setChime', 'chime'], ['setDirection', 'direction'], ['setEffect', 'effect']];
function fillSettings() {
  for (const [id, key] of FIELDS) { const el = $(id); if (el.type === 'checkbox') el.checked = !!settings[key]; else el.value = settings[key]; }
  for (const cb of $('setTopics').querySelectorAll('input')) cb.checked = settings.topics.includes(cb.value);
  $('setLen').disabled = settings.kids !== '0';
  $('setEffect').disabled = !isPiper(settings.voice);
  $('setMusic').disabled = !!settings.silent;
  $('lenHint').hidden = settings.kids === '0';
}
$('btnSettings').onclick = () => { loadVoices(); fillSettings(); $('settings').showModal(); };
for (const [id, key] of FIELDS)
  $(id).addEventListener('change', e => {
    settings[key] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    save('settings', settings); fillSettings();
    if (key === 'voice' && isPiper(settings.voice)) loadPiper();
  });
$('setTopics').addEventListener('change', () => {
  const sel = [...$('setTopics').querySelectorAll('input:checked')].map(c => c.value);
  settings.topics = sel.length ? sel : DEFAULTS.topics; // nichts gewählt = alles
  save('settings', settings);
});
$('btnTestVoice').onclick = async () => {
  setAudioSession(true); await chime();
  await speak(KIDS[settings.kids] ? 'Schau mal nach rechts! Da oben auf dem Berg steht eine echte Ritterburg.' : 'So klinge ich. Rechts von dir, etwa 2 Kilometer entfernt: die Burg Rheinfels.');
  setAudioSession(false);
};
$('btnDiagOpen').onclick = () => { $('btnSettings').click(); setTimeout(() => $('btnDiag').scrollIntoView({ block: 'center' }), 50); };
$('btnDiag').onclick = async () => {
  const txt = ['Wegerzähler-Diagnose', 'Einstellungen: ' + JSON.stringify(settings), ...diag].join('\n');
  try { await navigator.clipboard.writeText(txt); $('btnDiag').textContent = 'Kopiert – jetzt im Chat einfügen'; }
  catch { $('diag').textContent = txt; $('btnDiag').textContent = 'Bitte Text unten markieren und kopieren'; }
};
$('btnClearHist').onclick = () => { told = {}; save('told', told); $('btnClearHist').textContent = 'Erledigt'; };
$('btnReset').onclick = () => { Object.assign(settings, DEFAULTS, { topics: [...DEFAULTS.topics] }); save('settings', settings); loadVoices(); fillSettings(); };

// Für Tests
window.__wz = { places, pick, clean, topicsOf, settings, get state() { return { pos, heading, speed, speaking }; } };
}
