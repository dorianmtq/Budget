'use strict';

/* Leest tekst uit een afbeelding op het toestel zelf (Tesseract) en haalt er uitgaven uit.
   De afbeelding wordt nergens naartoe gestuurd; alleen de lezer zelf wordt gedownload. */

const TESSERACT = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
let lezer = null, opVoortgang = () => {};

function maakLezer() {
  return lezer ??= (async () => {
    if (!window.Tesseract) await new Promise((ok, mis) => {
      const s = Object.assign(document.createElement('script'), { src: TESSERACT, crossOrigin: 'anonymous', onload: ok });
      s.onerror = () => { s.remove(); mis(new Error('Lezer niet geladen')); };
      document.head.append(s);
    });
    const w = await Tesseract.createWorker('nld', 1, { logger: m => m.status === 'recognizing text' && opVoortgang(m.progress) });
    await w.setParameters({ tessedit_pageseg_mode: '11', user_defined_dpi: '200' });
    return w;
  })().catch(e => { lezer = null; throw e; });
}

/* Vergroten, grijs maken en donkere schermen omkeren: dat leest veel beter. */
async function maakKlaar(bestand) {
  const b = await createImageBitmap(bestand);
  let s = Math.min(3, Math.max(1, 1600 / b.width));
  s = Math.min(s, Math.sqrt(12e6 / (b.width * b.height)));
  const c = document.createElement('canvas');
  c.width = Math.round(b.width * s); c.height = Math.round(b.height * s);
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(b, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height), p = d.data;
  c.kleur = new Uint8ClampedArray(p);
  let t = 0;
  for (let i = 0; i < p.length; i += 4) { const g = p[i] * .3 + p[i + 1] * .59 + p[i + 2] * .11; p[i] = g; t += g; }
  const donker = t / (p.length / 4) < 115;
  for (let i = 0; i < p.length; i += 4) { const g = donker ? 255 - p[i] : p[i]; p[i] = p[i + 1] = p[i + 2] = g; p[i + 3] = 255; }
  x.putImageData(d, 0, 0);
  return c;
}

async function leesAfbeelding(bestand, voortgang) {
  const doek = await maakKlaar(bestand);
  const w = await maakLezer();
  opVoortgang = voortgang;
  const { data } = await w.recognize(doek);
  const woorden = data.words.filter(x => x.confidence > 20);
  for (const x of woorden) if (/\d/.test(x.text)) x.kleur = kleurVan(doek, x.bbox);
  return maakRijen(woorden);
}

/* Veel bank-apps tonen inkomsten in het groen en uitgaven in het rood.
   De lezer ziet alleen grijs, dus de kleur halen we uit de originele afbeelding. */
function kleurVan(doek, b) {
  const p = doek.kleur, br = doek.width;
  let n = 0, gekleurd = 0, rs = 0, gs = 0, bs = 0;
  for (let y = Math.max(0, b.y0); y < Math.min(doek.height, b.y1); y++)
    for (let x = Math.max(0, b.x0); x < Math.min(br, b.x1); x++) {
      const i = (y * br + x) * 4, r = p[i], g = p[i + 1], bl = p[i + 2];
      n++;
      if (Math.max(r, g, bl) - Math.min(r, g, bl) > 45) { gekleurd++; rs += r; gs += g; bs += bl; }
    }
  if (!n || gekleurd < n * .04) return null;
  const r = rs / gekleurd, g = gs / gekleurd, bl = bs / gekleurd;
  if (g > r * 1.15 && g >= bl * .9) return 'groen';
  if (r > g * 1.4 && r > bl * 1.3) return 'rood';
  return null;
}

/* Woorden op dezelfde hoogte horen samen: winkelnaam links, bedrag rechts. */
function maakRijen(woorden) {
  const rijen = [];
  const w = woorden.map(x => ({ t: x.text, k: x.kleur, x: x.bbox.x0, m: (x.bbox.y0 + x.bbox.y1) / 2, h: x.bbox.y1 - x.bbox.y0 })).sort((a, b) => a.m - b.m);
  for (const k of w) {
    const r = rijen.at(-1);
    if (r && Math.abs(k.m - r.m) < Math.max(k.h, r.h) * .5) { r.w.push(k); r.m = r.w.reduce((s, a) => s + a.m, 0) / r.w.length; r.h = Math.max(r.h, k.h); }
    else rijen.push({ m: k.m, h: k.h, w: [k] });
  }
  const uit = rijen.map(r => r.w.sort((a, b) => a.x - b.x).map(a => a.t).join(' '));
  uit.kleuren = rijen.map(r => r.w.findLast(a => a.k)?.k || null);
  return uit;
}

/* ---------- Datums ---------- */
const MAANDEN = [/^jan/, /^(feb|fév|fev)/, /^(maa|mrt|mar)/, /^(apr|avr)/, /^(mei|mai|may)/, /^(jun|juin)/, /^(jul|juil)/, /^(aug|aoû|aou)/, /^sep/, /^(okt|oct)/, /^nov/, /^(dec|déc)/];
const RE_WOORD = /\b(\d{1,2})\s*(januari|februari|maart|april|juni|juli|augustus|september|oktober|november|december|janvier|février|mars|avril|juin|juillet|août|octobre|novembre|décembre|january|february|march|may|june|july|august|october|jan|feb|fév|mrt|mar|apr|avr|mei|mai|jun|jul|juil|aug|sept|sep|okt|oct|nov|dec|déc)(?![a-zà-ÿ])\.?(?:\s+(20\d{2})\b)?/i;
const RE_JMD = /\b(20\d{2})-(\d{2})-(\d{2})\b/;
const RE_DMJ = /\b(\d{1,2})([\/.-])(\d{1,2})\2(20\d{2}|\d{2})\b/;
const RE_DM = /\b(\d{1,2})\/(\d{1,2})\b/;

function vindDatum(t, nu) {
  const dag = (s, n) => { const [j, m, d] = s.split('-').map(Number); const x = new Date(Date.UTC(j, m - 1, d + n)); return x.toISOString().slice(0, 10); };
  const maak = (j, m, d, hit) => {
    const vast = !!j;
    j = Number(j) || Number(nu.slice(0, 4)); if (j < 100) j += 2000;
    const f = y => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const x = new Date(Date.UTC(j, m - 1, d));
    if (x.getUTCMonth() !== m - 1 || x.getUTCDate() !== Number(d)) return null;
    return { datum: !vast && f(j) > nu ? f(j - 1) : f(j), hit };
  };
  let m;
  if ((m = t.match(RE_JMD))) return maak(m[1], +m[2], m[3], m[0]);
  if ((m = t.match(RE_DMJ))) return maak(m[4], +m[3], m[1], m[0]);
  if ((m = t.match(RE_WOORD))) return maak(m[3], MAANDEN.findIndex(r => r.test(m[2].toLowerCase())) + 1, m[1], m[0]);
  if ((m = t.match(RE_DM))) return maak(null, +m[2], m[1], m[0]);
  if ((m = t.match(/\b(vandaag|today|aujourd'hui)\b/i))) return { datum: nu, hit: m[0] };
  if ((m = t.match(/\b(eergisteren)\b/i))) return { datum: dag(nu, -2), hit: m[0] };
  if ((m = t.match(/\b(gisteren|yesterday|hier)\b/i))) return { datum: dag(nu, -1), hit: m[0] };
  return null;
}

/* ---------- Bedragen ---------- */
const RE_BEDRAG = /([-+–—−]?)\s*(?:€|EUR|(?:US|CA|A)?\$|USD|£|GBP|CHF|CAD|AUD)?\s*([-+–—−]?)\s*(\d{1,3}(?:[.,]\d{3})+|\d{1,6})\s?[.,]\s?(\d{2})(?![\d:%]|[.,]\d)\s*(?:€|EUR|(?:US|CA|A)?\$|USD|£|GBP|CHF|CAD|AUD)?/gi;
const RE_ROND = /([-+–—−]?)\s*(?:€|EUR|(?:US|CA|A)?\$|USD|£|GBP|CHF|CAD|AUD)\s*([-+–—−]?)\s*(\d{1,6})(?![\d.,:%])()/gi;

const RE_ROND_NA = /([-+–—−]?)()\s*(\d{1,6})()\s*(?:[€$£]|(?:euro?|USD|GBP|CHF|CAD|AUD)\b)/gi;

function vindBedragen(t) {
  /* Niet midden in een langer getal beginnen. Geen lookbehind: iPhones van voor iOS 16.4 kennen dat niet. */
  const zoek = re => [...t.matchAll(re)].filter(m => !/^\d/.test(m[0]) || !/[\d.,:]/.test(t[m.index - 1] || ''));
  let l = zoek(RE_BEDRAG);
  if (!l.length) l = zoek(RE_ROND);
  if (!l.length) l = zoek(RE_ROND_NA);
  return l.map(m => ({ bedrag: Number(m[3].replace(/[.,]/g, '')) * 100 + Number(m[4] || 0), teken: /\+/.test(m[1] + m[2]) ? '+' : m[1] + m[2] ? '-' : '', hit: m[0] })).filter(b => b.bedrag > 0);
}

/* ---------- Uitgaven ---------- */
const RE_SALDO = /\b(saldo|balance|solde|beschikbaar|available|disponible|spaar\w*|limiet|rekeningnummer)\b/i;
const RE_TOTAAL = /\b(totaal|total|te betalen|à payer|amount due|totaalbedrag)\b/i;
const RE_GEEN_TOTAAL = /\b(sub\s?-?tot\w*|btw|tva|vat|korting|excl\w*|aantal)\b/i;
const RE_WEEKDAG = /\b(maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|ma|di|wo|do|vr|za|zo)\b\.?/gi;
const letters = t => (t.match(/[a-zà-ÿ]/gi) || []).length;
const RE_INKOMST = /(?:^|[^a-zà-ÿ])(salaris|salary|loon|wedde|vakantiegeld|eindejaarspremie|uitkering|werkloosheid|ziekte-?uitkering|kinderbijslag|groeipakket|studietoelage|terugbetaling|terugbetaald|refund|teruggave|restitutie|belastingteruggave|rente|interest|cashback|ontvangen|received|storting|gestort|deposit|bijschrijving|overschrijving van|overboeking van|instant overschrijving van|van rekening|van:|from:|virement reçu|remboursement|salaire)(?![a-zà-ÿ])/i;
const RE_UITGAVE = /(?:^|[^a-zà-ÿ])(betaling|kaartbetaling|bancontact|maestro|visa|mastercard|debit ?card|domicili[eë]ring|aankoop|geldopname|opname|withdrawal|payment to|aan:|to:|overschrijving naar|overboeking naar|naar rekening|betaald|paid|achat|paiement)(?![a-zà-ÿ])/i;

function netjes(t) {
  return t.replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, ' ').replace(/[€$£|_~«»<>=*©®°\\]/g, ' ')
    .replace(/^[^a-zà-ÿ0-9]+|[^a-zà-ÿ0-9).]+$/gi, '').replace(/\s+/g, ' ')
    .replace(/^([a-z0-9]{1,2} )(?=[A-ZÀ-Ý])/, '').trim().slice(0, 80);
}

function vindUitgaven(regels, nu) {
  const kleuren = regels.kleuren || [];
  const r = regels.map((t, n) => {
    const d = vindDatum(t, nu), zonder = d ? t.replace(d.hit, ' ') : t;
    const b = vindBedragen(zonder);
    const rest = netjes(b.reduce((s, x) => s.replace(x.hit, ' '), zonder));
    return { t, datum: d?.datum, b, rest, kleur: kleuren[n], kopDatum: !!d && !b.length && letters(rest.replace(RE_WEEKDAG, '')) < 3 };
  });

  /* Kassaticket of betaalbevestiging: één totaal. */
  const totalen = r.filter(x => x.b.length && RE_TOTAAL.test(x.t) && !RE_GEEN_TOTAAL.test(x.t) && !RE_SALDO.test(x.t));
  let i = r.findIndex(x => RE_TOTAAL.test(x.t) && !RE_GEEN_TOTAAL.test(x.t) && !x.b.length);
  if (!totalen.length && i >= 0 && r[i + 1]?.b.length) totalen.push(r[i + 1]);
  const metBedrag = r.filter(x => x.b.length), metMin = metBedrag.filter(x => x.b[0].teken === '-');
  if (totalen.length && (metMin.length < 2 || metMin.length < metBedrag.length / 2)) {
    const naam = r.find(x => !x.b.length && !x.kopDatum && letters(x.rest) >= 3 && !RE_TOTAAL.test(x.t));
    return [{ naam: naam?.rest || '', bedrag: Math.max(...totalen.flatMap(x => x.b.map(b => b.bedrag))), datum: r.find(x => x.datum)?.datum || nu, zonderDatum: !r.some(x => x.datum), aan: true, bon: true, merk: T('Total of a receipt.') }];
  }

  /* Lijst uit een bank-app. Staat er een datum boven de eerste betaling, dan zijn datums koppen. */
  const geenUitgave = n => RE_SALDO.test(r[n].t) || totalen.includes(r[n])
    || (n > 0 && RE_SALDO.test(r[n - 1].t) && !r[n - 1].b.length && letters(r[n].rest) < 3);
  const eerste = r.findIndex((x, n) => x.b.length && !geenUitgave(n));
  if (eerste < 0) return [];
  const koppen = r.slice(0, eerste).some(x => x.kopDatum);
  const uit = [];
  let datum = null, gebruikt = -1;
  r.forEach((x, n) => {
    if (x.kopDatum && koppen) datum = x.datum;
    if (!x.b.length || n < eerste || geenUitgave(n)) return;
    let naam = x.rest;
    if (letters(naam) < 3) {
      const boven = r[n - 1], onder = r[n + 1];
      if (boven && n - 1 > gebruikt && !boven.b.length && !boven.kopDatum && letters(boven.rest) >= 3) naam = boven.rest;
      else if (onder && !onder.b.length && !onder.kopDatum && letters(onder.rest) >= 3) { naam = onder.rest; gebruikt = n + 1; }
      else naam = '';
    }
    let eigen = x.datum;
    for (let k = n + 1; !eigen && k < r.length && k <= n + 2 && !r[k].b.length && !(koppen && r[k].kopDatum); k++) eigen = r[k].datum;
    if (!eigen && !koppen && n - 1 > gebruikt && r[n - 1] && !r[n - 1].b.length) eigen = r[n - 1].datum;
    const b = x.b[0];
    const omgeving = [r[n - 1], x, r[n + 1]].filter(y => y && (y === x || !y.b.length)).map(y => y.t).join(' ');
    uit.push({ naam, bedrag: b.bedrag, datum: eigen || datum || nu, zonderDatum: !(eigen || datum), teken: b.teken, kleur: x.kleur, woordIn: RE_INKOMST.test(omgeving), woordUit: RE_UITGAVE.test(omgeving), aan: true });
  });
  /* Inkomst of uitgave? Eerst het teken, dan de kleur, dan woorden zoals "salaris" of "betaling". */
  const min = uit.filter(u => u.teken === '-').length, plus = uit.filter(u => u.teken === '+').length;
  for (const u of uit) {
    if (u.teken === '+') { u.inkomst = true; u.merk = T('Has a plus sign: money you received.'); }
    else if (u.teken === '-') { /* uitgave */ }
    else if (u.kleur === 'groen') { u.inkomst = true; u.merk = T('Amount is green: money you received.'); }
    else if (u.kleur === 'rood') { /* uitgave */ }
    else if (u.woordIn && !u.woordUit) { u.inkomst = true; u.merk = T('Looks like money you received (salary, refund, transfer in…).'); }
    else if (u.woordUit) { /* uitgave */ }
    else if (min && min >= uit.length / 2) { u.inkomst = true; u.merk = T('No minus sign, unlike the others: probably money you received.'); }
    else if (plus && plus >= uit.length / 2) { /* zonder plus tussen plussen: uitgave */ }
    delete u.teken; delete u.kleur; delete u.woordIn; delete u.woordUit;
  }
  return uit;
}

/* ---------- Soort raden ---------- */
const WOORDEN = {
  boodschappen: 'colruyt|delhaize|aldi|lidl|carrefour|albert heijn|\\bah\\b|jumbo|okay\\b|spar\\b|bio-?planet|intermarch|cora\\b|match\\b|bakker|slager|supermarkt|boodschap|proxy|makro|picnic',
  uitgaan: 'caf[eé]|\\bbar\\b|\\bpub\\b|club|disco|cinema|kinepolis|bioscoop|ugc|path[eé]|concert|festival|ticketmaster|bowling|uitgaan|feest|party|cocktail|pint|biertje|brouwerij|theater',
  eten: 'mcdonald|burger|quick|pizza|domino|kfc|subway|frituur|friet|kebab|sushi|restaurant|resto|brasserie|bistro|eetcafe|uber ?eats|deliveroo|takeaway|thuisbezorgd|starbucks|panos|exki|lunch|broodje|snack|koffie|coffee|wok|pita|\\beten\\b|diner|ontbijt|ijsjes|hawaiian poke|pasta',
  vervoer: 'nmbs|sncb|de lijn|delijn|stib|mivb|\\btec\\b|\\bns\\b|uber|bolt|taxi|total ?energies|shell|esso|\\bq8\\b|texaco|lukoil|benzine|diesel|tank|parking|parkeer|q-?park|indigo|trein|\\bbus\\b|tram|ryanair|brussels airlines|villo|poppy|cambio|garage|4411',
  shoppen: 'zara|h&m|h ?& ?m|primark|bol\\.?com|\\bbol\\b|amazon|zalando|ikea|action\\b|hema\\b|mediamarkt|media markt|coolblue|krefel|vanden borre|decathlon|nike|adidas|jd sports|foot ?locker|c&a|jbc|bershka|pull ?& ?bear|shein|temu|vinted|fnac|ici paris|rituals|sephora|kruidvat|\\bdi\\b|shop|kleren|schoenen|standaard boekhandel|apple|steam|playstation',
  gezondheid: 'apotheek|pharma|dokter|\\bdr\\b|tandarts|ziekenhuis|kine|mutualiteit|\\bcm\\b|helan|basic-?fit|fitness|\\bgym\\b|jims|kapper|barber|optiek|opticien',
  wonen: 'huur|engie|luminus|eneco|fluvius|farys|pidpa|de watergroep|vivaqua|telenet|proximus|orange|\\bbase\\b|mobile vikings|scarlet|verzeker|ethias|\\bag insurance|netflix|spotify|disney|elektriciteit|internet|hypothe|lening|domiciliëring',
};
const SOORTEN = Object.entries(WOORDEN).map(([k, v]) => [k, new RegExp(`(?:^|[^a-zà-ÿ])(?:${v})`, 'i')]);
const kern = t => String(t).toLowerCase().replace(/[^a-zà-ÿ]/g, '');

/* Kijkt eerst wat je zelf eerder koos voor dezelfde naam, daarna naar bekende winkels. */
function raadSoort(naam, eerder) {
  const k = kern(naam);
  if (k.length < 2) return null;
  const zelfde = eerder.findLast?.(u => kern(u.naam) === k);
  return zelfde?.cat || SOORTEN.find(([, r]) => r.test(naam))?.[0] || null;
}
