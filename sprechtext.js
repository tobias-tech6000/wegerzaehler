// Macht Lexikon-Text vorlesbar: Einheiten, Abkürzungen, Ordnungszahlen und Zahlenbereiche ausschreiben.
// Wird nur für die Sprachausgabe benutzt; angezeigt wird der Originaltext.
'use strict';
(function () {
  const ONES = ['', 'ein', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf',
    'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn'];
  const TENS = ['', '', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig'];
  const ORD_SPECIAL = { 1: 'ers', 3: 'drit', 7: 'sieb', 8: 'ach' };
  function cardinal(n) { // 1–99
    if (n < 20) return ONES[n];
    const t = Math.floor(n / 10), o = n % 10;
    return (o ? ONES[o] + 'und' : '') + TENS[t];
  }
  // "19" -> "neunzehnten", "3" -> "dritten", "21" -> "einundzwanzigsten"
  function ordinal(n) {
    if (n < 1 || n > 99) return null;
    if (n < 20) return (ORD_SPECIAL[n] || ONES[n]) + 'ten';
    return cardinal(n) + 'sten';
  }

  // Jahre 1100–1999 sagt man "achtzehnhundertsieben", nicht "tausendachthundertsieben"
  function yearWords(n) {
    const h = Math.floor(n / 100), r = n % 100;
    return cardinal(h) + 'hundert' + (r === 1 ? 'eins' : r ? cardinal(r) : '');
  }
  const NOT_YEAR = /^\s*(Einwohner|Einw|Ew|Meter|Kilometer|Zentimeter|Millimeter|Euro|Hektar|Quadrat|Kubik|Tonnen|Kilogramm|Liter|Menschen|Personen|Mitglieder|Plätze|Sitzplätze|Zuschauer|Besucher|Schüler|Studenten|Stück|Grad|Prozent|Mark|Gulden|Taler|Dollar|Häuser|Gebäude|Seiten|Fahrzeuge|Soldaten|Mann|PS|Kilowatt|Megawatt|Stufen|Betten|Zimmer|Hektoliter)/;

  const MONTHS = 'Januar|Jänner|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember';
  const ORD_NOUNS = `${MONTHS}|Jahrhundert|Jahrhunderts|Jahrtausend|Jahrtausends|Platz|Stock|Stockwerk|Etage|Klasse|Liga|Bundesliga|Geburtstag|Jahrestag|Mal|Grades|Grad|Weltkrieg|Weltkriegs|Armee|Division|Kompanie|Regiment|Bataillon|Wahlperiode|Legislaturperiode|Kreuzzug|Kreuzzugs|Dynastie|Sinfonie|Symphonie`;

  // Einheiten: nur direkt nach einer Zahl (mit oder ohne Leerzeichen)
  const UNITS = [
    ['km/h', 'Kilometer pro Stunde'], ['m³/s', 'Kubikmeter pro Sekunde'], ['m3/s', 'Kubikmeter pro Sekunde'], ['l/s', 'Liter pro Sekunde'],
    ['EW/km²', 'Einwohner pro Quadratkilometer'], ['Ew./km²', 'Einwohner pro Quadratkilometer'], ['Einw./km²', 'Einwohner pro Quadratkilometer'],
    ['km²', 'Quadratkilometer'], ['km2', 'Quadratkilometer'], ['m²', 'Quadratmeter'], ['m2', 'Quadratmeter'], ['m³', 'Kubikmeter'], ['m3', 'Kubikmeter'],
    ['Mio. m³', 'Millionen Kubikmeter'], ['Mio.', 'Millionen'], ['Mrd.', 'Milliarden'], ['Tsd.', 'Tausend'],
    ['km', 'Kilometer'], ['cm', 'Zentimeter'], ['mm', 'Millimeter'], ['m', 'Meter'], ['ha', 'Hektar'],
    ['kg', 'Kilogramm'], ['t', 'Tonnen'], ['g', 'Gramm'], ['hl', 'Hektoliter'], ['l', 'Liter'],
    ['°C', 'Grad Celsius'], ['°', 'Grad'], ['‰', 'Promille'], ['%', 'Prozent'],
    ['GWh', 'Gigawattstunden'], ['MWh', 'Megawattstunden'], ['kWh', 'Kilowattstunden'], ['GW', 'Gigawatt'], ['MW', 'Megawatt'], ['kW', 'Kilowatt'],
    ['kV', 'Kilovolt'], ['PS', 'PS'], ['Ew.', 'Einwohner'], ['Einw.', 'Einwohner'], ['EW', 'Einwohner'],
    ['€', 'Euro'], ['Euro', 'Euro'], ['$', 'Dollar'],
  ];
  const esc = s => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const UNIT_RX = new RegExp(`(\\d)\\s?(${UNITS.map(u => esc(u[0])).join('|')})(?![\\p{L}\\d²³])`, 'gu');
  const UNIT_MAP = Object.fromEntries(UNITS);

  // Abkürzungen (überall)
  const ABBR = [
    [/\bz\.\s?B\./g, 'zum Beispiel'], [/\bu\.\s?a\./g, 'unter anderem'], [/\bd\.\s?h\./g, 'das heißt'], [/\bo\.\s?ä\./g, 'oder ähnlich'],
    [/\bu\.\s?ä\./g, 'und ähnlich'], [/\bs\.\s?o\./g, 'siehe oben'], [/\bs\.\s?u\./g, 'siehe unten'], [/\bi\.\s?d\.\s?R\./g, 'in der Regel'],
    [/\bv\.\s?Chr\./g, 'vor Christus'], [/\bn\.\s?Chr\./g, 'nach Christus'], [/\bv\.\s?u\.\s?Z\./g, 'vor unserer Zeitrechnung'], [/\bn\.\s?u\.\s?Z\./g, 'nach unserer Zeitrechnung'],
    [/\bm\s?ü\.\s?NHN\b/g, 'Meter über Normalhöhennull'], [/\bm\s?ü\.\s?NN\b/g, 'Meter über Normalnull'], [/\bm\s?ü\.\s?M\./g, 'Meter über dem Meer'], [/\bm\s?ü\.\s?A\./g, 'Meter über Adria'],
    [/\bü\.\s?NHN\b/g, 'über Normalhöhennull'], [/\bü\.\s?NN\b/g, 'über Normalnull'], [/\bü\.\s?M\./g, 'über dem Meer'],
    [/\bbzw\./g, 'beziehungsweise'], [/\bca\./g, 'circa'], [/\busw\./g, 'und so weiter'], [/\betc\./g, 'et cetera'], [/\bsog\./g, 'sogenannte'],
    [/\bevtl\./g, 'eventuell'], [/\bggf\./g, 'gegebenenfalls'], [/\binkl\./g, 'inklusive'], [/\bvgl\./g, 'vergleiche'], [/\brd\./g, 'rund'],
    [/\behem\./g, 'ehemalige'], [/\bgeb\./g, 'geboren'], [/\bgest\./g, 'gestorben'], [/\bmax\./g, 'maximal'], [/\bmind\./g, 'mindestens'],
    [/\bJh\.|\bJhd\.|\bJhdt\./g, 'Jahrhundert'], [/\bJhs\./g, 'Jahrhunderts'], [/\bNr\./g, 'Nummer'], [/\bStr\./g, 'Straße'], [/\bBhf\./g, 'Bahnhof'],
    [/\bLkr\./g, 'Landkreis'], [/\bKr\./g, 'Kreis'], [/\bGem\./g, 'Gemeinde'], [/\bDr\./g, 'Doktor'], [/\bProf\./g, 'Professor'], [/\bHl\./g, 'Heilige'],
    [/\bSt\.\s?(?=\p{Lu})/gu, 'Sankt '], [/\bBd\./g, 'Band'], [/\bJh\b/g, 'Jahrhundert'],
    [/\bBAB\b/g, 'Autobahn'], [/\bDB\b/g, 'Deutsche Bahn'], [/\bUNESCO\b/g, 'Unesco'], [/\bEU\b/g, 'E U'],
    [/\s&\s/g, ' und '],
  ];

  function toSpeech(text) {
    let s = ' ' + text + ' ';
    for (const [rx, rep] of ABBR) s = s.replace(rx, rep);
    // Ordnungszahl-Bereiche "1.–3. Jahrhundert" -> "ersten bis dritten Jahrhundert"
    s = s.replace(new RegExp(`(\\d{1,2})\\.\\s?(?:[–—-]|bis)\\s?(\\d{1,2})\\.\\s?(?=(${ORD_NOUNS})\\b)`, 'g'), (m, a, b) =>
      ordinal(+a) && ordinal(+b) ? `${ordinal(+a)} bis ${ordinal(+b)} ` : m);
    // Bereiche "1914–1918", "12–15 m" -> "bis"
    s = s.replace(/(\d)\s?[–—-]\s?(\d)/g, '$1 bis $2');
    // Ordnungszahlen vor typischen Wörtern: "19. Jahrhundert" -> "neunzehnten Jahrhundert"
    s = s.replace(new RegExp(`(^|[^\\d.,])(\\d{1,2})\\.\\s?(?=(${ORD_NOUNS})\\b)`, 'g'), (m, pre, n) => {
      const w = ordinal(+n); return w ? `${pre}${w} ` : m;
    });
    // "im 12./13. Jahrhundert" -> "im 12. bis 13."
    s = s.replace(/(\d)\.\/(\d)/g, '$1. bis $2');
    s = s.replace(UNIT_RX, (m, d, u) => `${d} ${UNIT_MAP[u]}`);
    // Jahreszahlen (nach den Einheiten, damit "1250 Meter" keine Jahreszahl wird)
    s = s.replace(/(^|[^\d.,])(1[1-9]\d\d)(?![\d.,]\d)/g, (m, pre, y, off, str) =>
      NOT_YEAR.test(str.slice(off + m.length)) ? m : pre + yearWords(+y));
    s = s.replace(/-km\b/g, 'kilometer').replace(/\bkm\b/g, 'Kilometer'); // "Rhein-km", lose "km"
    // Hoch- und Sonderzeichen
    s = s.replace(/²/g, ' Quadrat').replace(/³/g, ' Kubik').replace(/§/g, 'Paragraf ').replace(/[„“”"»«]/g, '');
    return s.replace(/\s{2,}/g, ' ').trim();
  }

  window.toSpeech = toSpeech;
})();
