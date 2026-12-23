'use strict';

/* ---------- Gegevens ---------- */
const SLEUTEL = 'mijn-budget-v1';
const STANDAARD_CATS = [
  { id: 'eten', naam: T('Food'), kleur: 1 },
  { id: 'uitgaan', naam: T('Going out'), kleur: 2 },
  { id: 'boodschappen', naam: T('Groceries'), kleur: 3 },
  { id: 'vervoer', naam: T('Transport'), kleur: 4 },
  { id: 'shoppen', naam: T('Shopping'), kleur: 5 },
  { id: 'gezondheid', naam: T('Health'), kleur: 6 },
  { id: 'wonen', naam: T('Home and bills'), kleur: 7 },
  { id: 'overig', naam: T('Other'), kleur: 0 },
];
/* Alle munten hier hebben honderdsten, want bedragen zijn hele centen. */
const MUNTEN = [['EUR', T('Euro')], ['USD', T('US dollar')], ['GBP', T('British pound')], ['CHF', T('Swiss franc')], ['CAD', T('Canadian dollar')], ['AUD', T('Australian dollar')]];
/* bank = { bedrag, op }: beginbedrag, met alles vanaf dag 'op' erbij, zie bankNu(). null = nog niet ingevuld. spaar = saldo van de spaarrekening. */
/* cash = beginbedrag; wat je nu hebt is dat plus alle cashtransacties, zie cashNu(). herhaal = elke maand opnieuw (met jaar: true elk jaar), tot = laatste maand die al gemaakt is. */
/* delen = grens in procent van het budget, vast = grens in centen. Een soort heeft er hoogstens een van de twee. */
/* Verhoog versie bij elk nieuw veld: een toestel met een oudere app stopt dan met synchroniseren in plaats van het te wissen. */
const leegData = () => ({ versie: 5, munt: 'EUR', cash: 0, bank: null, spaar: 0, budgets: {}, delen: {}, vast: {}, cats: structuredClone(STANDAARD_CATS), uitgaven: [], inkomsten: [], mensen: [], schulden: [], herhaal: [] });

const isDatum = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isCent = n => Number.isSafeInteger(n) && n >= 0;
const nieuwId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const goedId = id => typeof id === 'string' && /^[a-z0-9-]+$/.test(id) ? id : nieuwId();

/* Controleert opgeslagen gegevens en back-ups, en zet de vorige versie om. */
function schoon(r) {
  if (!r || typeof r !== 'object' || !Array.isArray(r.uitgaven) || !Array.isArray(r.schulden)) return null;
  const d = leegData();
  if (MUNTEN.some(([m]) => m === r.munt)) d.munt = r.munt;
  if (Number.isSafeInteger(r.cash)) d.cash = r.cash;
  if (Number.isSafeInteger(r.spaar)) d.spaar = r.spaar;
  if (r.bank && Number.isSafeInteger(r.bank.bedrag) && isDatum(r.bank.op)) d.bank = { bedrag: r.bank.bedrag, op: r.bank.op };
  for (const [m, v] of Object.entries(r.budgets || {})) if (/^\d{4}-\d{2}$/.test(m) && isCent(v)) d.budgets[m] = v;
  for (const c of Array.isArray(r.cats) ? r.cats : []) {
    if (c && /^[a-z0-9-]+$/.test(c.id) && c.naam && !d.cats.some(x => x.id === c.id))
      d.cats.splice(-1, 0, { id: c.id, naam: String(c.naam).slice(0, 24), kleur: c.kleur === 8 ? 8 : 0 });
  }
  for (const c of d.cats) {
    const v = r.vast?.[c.id], p = r.delen?.[c.id];
    if (isCent(v) && v) d.vast[c.id] = v;
    else if (p > 0 && p <= 100) d.delen[c.id] = p;
  }
  const post = u => ({ id: goedId(u.id), bedrag: u.bedrag, datum: u.datum, naam: String(u.naam || '').slice(0, 80), ...(u.cash && { cash: true }) });
  const ok = u => u && isCent(u.bedrag) && isDatum(u.datum);
  d.uitgaven = r.uitgaven.filter(ok).map(u => ({ ...post(u), cat: d.cats.some(c => c.id === u.cat) ? u.cat : 'overig' }));
  d.inkomsten = (Array.isArray(r.inkomsten) ? r.inkomsten : []).filter(ok).map(post);
  for (const h of Array.isArray(r.herhaal) ? r.herhaal : [])
    if (h && isCent(h.bedrag) && h.dag >= 1 && h.dag <= 31 && /^20\d{2}-(0[1-9]|1[0-2])$/.test(h.tot))
      d.herhaal.push({ id: goedId(h.id), in: !!h.in, bedrag: h.bedrag, naam: String(h.naam || '').slice(0, 80), cat: d.cats.some(c => c.id === h.cat) ? h.cat : 'overig', dag: Math.floor(h.dag), tot: h.tot, ...(h.jaar && { jaar: true }) });
  for (const p of Array.isArray(r.mensen) ? r.mensen : []) if (p?.naam) d.mensen.push({ id: goedId(p.id), naam: String(p.naam).slice(0, 60) });
  for (const s of r.schulden) {
    if (!s || !isCent(s.bedrag)) continue;
    let p = d.mensen.find(x => x.id === s.persoon);
    if (!p && s.wie) p = maakPersoon(String(s.wie).slice(0, 60), d);   /* vorige versie bewaarde enkel een naam */
    if (!p) continue;
    d.schulden.push({ id: goedId(s.id), kant: s.kant === 'krijgen' ? 'krijgen' : 'geven', persoon: p.id,
      bedrag: s.bedrag, betaald: isCent(s.betaald) ? Math.min(s.betaald, s.bedrag) : 0,
      nota: String(s.nota || '').slice(0, 80), tegen: isDatum(s.tegen) ? s.tegen : '', klaar: !!s.klaar });
  }
  return d;
}
/* Geeft de bestaande persoon terug als de naam al bestaat. */
function maakPersoon(naam, d = data) {
  naam = naam.trim();
  let p = d.mensen.find(x => x.naam.toLowerCase() === naam.toLowerCase());
  if (!p) d.mensen.push(p = { id: nieuwId(), naam });
  return p;
}
/* Een oudere app laat velden weg die ze niet kent. Dat is geen wissen: neem ze over uit basis, het laatste wat deze versie zelf zag. */
function vulAan(r, basis) {
  const nu = leegData(), uit = { ...r };
  /* Voor versie 3 kon een leeg saldo ook betekenen dat een nog ouder toestel het had weggelaten. */
  if (r?.versie < 3) for (const k of ['bank', 'spaar']) if (!r[k]) delete uit[k];
  if (!r || !basis) return r && uit;
  for (const k of Object.keys(nu)) {
    if (!(k in uit)) { if (k in basis) uit[k] = basis[k]; }
    else if (r.versie !== nu.versie && Array.isArray(r[k]) && Array.isArray(basis[k])) uit[k] = r[k].map(x => ({ ...basis[k].find(y => y.id === x.id), ...x }));
  }
  return uit;
}
/* Een oude app die nog openstaat in dezelfde browser schrijft in dezelfde opslag. Daarom staat alles ook in een kopie die ze niet kent. */
const KOPIE = 'mijn-budget-kopie';
const leesJson = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
function laad() {
  const r = leesJson(SLEUTEL);
  return schoon(r?.versie < leegData().versie ? vulAan(r, leesJson(KOPIE)) : r) || leegData();
}
let data = laad();
function schrijf() {
  localStorage.setItem(SLEUTEL, JSON.stringify(data));
  try { if (!(leesJson(KOPIE)?.versie > data.versie)) localStorage.setItem(KOPIE, JSON.stringify(data)); } catch { /* vol: de gegevens zelf staan er wel */ }
}
try { if (localStorage.getItem(SLEUTEL)) schrijf(); else localStorage.removeItem(KOPIE); } catch { /* geen opslag */ }
function bewaar() {
  $('#toast').textContent = '';
  let gelukt = true;
  try { schrijf(); }
  catch { gelukt = false; toast(T('Could not save. Your browser storage is full or blocked.')); }
  teken();
  return gelukt;
}
const uitOpslag = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
/* Voert een wijziging uit die je meteen ongedaan kunt maken. Undo draait enkel die wijziging terug,
   zodat wat intussen van een ander toestel binnenkwam blijft staan. */
function metTerug(tekst, doe) {
  const oud = JSON.stringify(data);
  doe();
  const nieuw = JSON.stringify(data);
  if (bewaar()) toast(tekst, () => { data = samenvoegen(JSON.parse(nieuw), JSON.parse(oud), data); bewaar(); });
}

/* ---------- Hulpjes ---------- */
function $(s) { return document.querySelector(s); }
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const geldFmt = Object.fromEntries(MUNTEN.map(([m]) => [m, new Intl.NumberFormat(LOCALE, { style: 'currency', currency: m, currencyDisplay: 'narrowSymbol' })]));
const geld = c => geldFmt[data.munt].format(c / 100).replace('-', '−');
const muntTeken = (m = data.munt) => geldFmt[m].formatToParts(0).find(d => d.type === 'currency').value;
const invoer = c => c ? (c / 100).toFixed(2).replace('.', TAAL === 'en' ? '.' : ',') : '';
const hoofdletter = s => s[0].toUpperCase() + s.slice(1);
const vet = s => `<strong>${s}</strong>`;
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const vandaag = () => iso(new Date());
const alsDatum = s => { const [j, m, d] = s.split('-').map(Number); return new Date(j, m - 1, d || 1); };
const datumTekst = (s, o) => alsDatum(s).toLocaleDateString(LOCALE, o);
const som = l => l.reduce((t, x) => t + x.bedrag, 0);
const open = s => s.klaar ? 0 : s.bedrag - s.betaald;
const cashNu = () => data.cash + som(data.inkomsten.filter(u => u.cash)) - som(data.uitgaven.filter(u => u.cash));
/* Wat er al was voor je het saldo invulde telt niet meer mee, wat nog moet komen nog niet. */
const opBank = op => { const l = l => som(l.filter(u => !u.cash && u.datum >= op && u.datum <= vandaag())); return l(data.inkomsten) - l(data.uitgaven); };
const bankNu = () => data.bank ? data.bank.bedrag + opBank(data.bank.op) : null;
const REKENING = {
  bank: { naam: T('Personal account'), nu: bankNu, zet: c => { data.bank = { bedrag: c - opBank(vandaag()), op: vandaag() }; }, uitleg: T('Look it up in your bank app. After this, what you add from today on is counted by itself, except what you pay in cash.') },
  spaar: { naam: T('Savings account'), nu: () => data.spaar, zet: c => { data.spaar = c; }, uitleg: T('Use “Move money” when you save something or take it out.') },
  cash: { naam: T('Cash'), nu: cashNu, zet: c => { data.cash += c - cashNu(); }, uitleg: T('Tick “Paid in cash” on a transaction and this changes by itself.') },
};
const catVan = id => data.cats.find(c => c.id === id) || data.cats.at(-1);
const naamVan = id => data.mensen.find(p => p.id === id)?.naam || '';
const kleur = c => `background:var(--s${c.kleur})`;
const pct = (a, b) => { const p = a / b * 100; return p > 0 && p < 1 ? '<1%' : Math.round(p) + '%'; };
const openSom = (k, p) => data.schulden.filter(s => s.kant === k && (!p || s.persoon === p)).reduce((t, s) => t + open(s), 0);

/* "12,50", "1.234,50", "1,234.50" en "€ 12" naar centen; null als het geen bedrag is. */
function leesBedrag(t) {
  t = String(t).replace(/[€$£\s]|CHF/gi, '');
  if (!t) return 0;
  if (/^\d{1,3}([.,]\d{3})+([.,]\d{1,2})?$/.test(t)) {
    const m = t.match(/^(.*?)(?:[.,](\d{1,2}))?$/);
    t = m[1].replace(/[.,]/g, '') + '.' + (m[2] || '0');
  } else t = t.replace(',', '.');
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return null;
  const c = Math.round(parseFloat(t) * 100);
  return c <= 1e11 ? c : null;
}
function budgetVoor(m) {
  const k = Object.keys(data.budgets).filter(x => x <= m).sort().at(-1);
  return k ? data.budgets[k] : 0;
}
const grensVoor = (id, budget) => data.vast[id] || Math.round(budget * (data.delen[id] || 0) / 100);
function dagNaam(s) {
  if (s === vandaag()) return T('Today');
  const g = new Date(); g.setDate(g.getDate() - 1);
  if (s === iso(g)) return T('Yesterday');
  return hoofdletter(datumTekst(s, { weekday: 'long', day: 'numeric', month: 'long', ...(s.slice(0, 4) !== vandaag().slice(0, 4) && { year: 'numeric' }) }));
}
/* ---------- Elke maand of elk jaar herhalen ---------- */
const andereMaand = (m, n) => { const d = alsDatum(m + '-01'); d.setMonth(d.getMonth() + n); return iso(d).slice(0, 7); };
/* Dag 31 wordt in een korte maand de laatste dag. */
const dagIn = (m, dag) => { const [j, mm] = m.split('-').map(Number); return `${m}-${String(Math.min(dag, new Date(j, mm, 0).getDate())).padStart(2, '0')}`; };
const volgende = h => andereMaand(h.tot, h.jaar ? 12 : 1);
/* Een gemaakte transactie heet <id>-<maand>, zodat twee toestellen samen dezelfde maken. */
const herhaalVan = id => data.herhaal.find(h => h.id === id || h.id === id.replace(/-\d{4}-\d{2}$/, ''));
/* Zet alles klaar wat intussen aan de beurt was. Geeft true terug als er iets veranderde. */
function vulHerhaal() {
  let anders = false;
  for (const h of data.herhaal) for (let m; dagIn(m = volgende(h), h.dag) <= vandaag();) {
    const lijst = h.in ? data.inkomsten : data.uitgaven, u = { id: `${h.id}-${m}`, bedrag: h.bedrag, naam: h.naam, datum: dagIn(m, h.dag) };
    /* Kwam ze al binnen via een screenshot, dan niet nog eens. */
    if (!lijst.some(x => x.id === u.id || (x.datum.startsWith(m) && x.bedrag === h.bedrag && lijktOp(x.naam, h.naam)))) lijst.push(h.in ? u : { ...u, cat: catVan(h.cat).id });
    h.tot = m; anders = true;
  }
  return anders;
}
/* Wat je vast betaalt per maand; een jaarlijkse kost telt voor een twaalfde. */
const vastPerMaand = () => Math.round(som(data.herhaal.filter(h => !h.in && !h.jaar)) + som(data.herhaal.filter(h => !h.in && h.jaar)) / 12);
function tekenHerhaal() {
  $('#herhaalLijst').innerHTML = data.herhaal.length ? `<p class="uitleg">${T`You pay ${vet(geld(vastPerMaand()))} a month. Yearly costs count for one twelfth.`}</p><ul class="rijen">${data.herhaal.map(h => {
    const naam = esc(h.naam || (h.in ? T('Income') : catVan(h.cat).naam));
    const laatste = [...data.uitgaven, ...data.inkomsten].filter(u => herhaalVan(u.id) === h).sort((a, b) => b.datum.localeCompare(a.datum))[0];
    const tag = laatste ? 'button' : 'span';
    return `<li class="schuld"><${tag} class="rij" ${laatste ? `type="button" data-action="open-uitgave" data-id="${laatste.id}"` : ''}><span class="midden"><span class="naam">${naam}</span><small>${h.jaar ? T('Every year') : T('Every month')} · ${T`next on ${datumTekst(dagIn(volgende(h), h.dag), { day: 'numeric', month: 'long', ...(h.jaar && { year: 'numeric' }) })}`}</small></span>
      <span class="num ${h.in ? 'plus' : ''}">${h.in ? '+' : ''}${geld(h.bedrag)}</span></${tag}><button type="button" class="kruis" data-action="stop-herhaal" data-id="${h.id}" aria-label="${T`Stop ${naam}`}">×</button></li>`;
  }).join('')}</ul>` : `<p class="uitleg">${T('Add your rent, salary, subscriptions or insurance once. The app then puts them in your list by itself, every month or every year.')}</p>`;
}
let toastTimer;
function toast(tekst, terug) {
  const t = $('#toast');
  t.textContent = tekst;
  if (terug) {
    const b = document.createElement('button');
    b.textContent = T('Undo');
    b.onclick = () => { t.textContent = ''; terug(); };
    t.append(b);
  } else t.append(Object.assign(document.createElement('span'), { style: 'width:10px' }));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.textContent = '', terug ? 7000 : 3500);
}

/* ---------- Schermen ---------- */
let maand = vandaag().slice(0, 7);
let pagina = ['uitgaven', 'schulden'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overzicht';
let filter = '';          /* '', '_uit', '_in' of een soort */
let alles = false;        /* transacties van alle maanden in één lijst */
let zoek = '';
let kant = 'geven';
let persoon = null;       /* geopende persoon op de schuldenpagina */

const svg = p => `<svg class="icoon" viewBox="0 0 24 24" aria-hidden="true"><path d="${p}"/></svg>`;
const ICOON = {
  plus: svg('M12 5v14M5 12h14'),
  foto: svg('M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 10h8M8 14h5'),
  links: svg('m15 5-7 7 7 7'), rechts: svg('m9 5 7 7-7 7'), vink: svg('m5 13 4 4L19 7'),
};
const maandKop = () => `<header class="kop">
  <button class="pijl" data-action="maand" data-stap="-1" aria-label="${T('Previous month')}">${ICOON.links}</button>
  <h1>${hoofdletter(datumTekst(maand + '-01', { month: 'long', year: 'numeric' }))}</h1>
  <button class="pijl" data-action="maand" data-stap="1" aria-label="${T('Next month')}">${ICOON.rechts}</button></header>`;
const actieBalk = (actie, tekst) => `<div class="acties">
  <button class="knop" data-action="scan">${ICOON.foto}${T('Screenshot')}</button>
  <button class="knop hoofd" data-action="${actie}">${ICOON.plus}${tekst}</button></div>`;

function teken() {
  /* Voor het teken in de invoervelden. */
  const m = muntTeken(), stijl = document.documentElement.style;
  stijl.setProperty('--munt', `"${m}"`); stijl.setProperty('--munt-lengte', m.length);
  if (persoon && !data.mensen.some(p => p.id === persoon)) persoon = null;
  document.querySelectorAll('.nav [data-page]').forEach(b =>
    b.dataset.page === pagina ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  $('#main').innerHTML = { overzicht: tekenOverzicht, uitgaven: tekenTransacties, schulden: persoon ? tekenPersoon : tekenSchulden }[pagina]();
}

function tekenOverzicht() {
  const lijst = data.uitgaven.filter(u => u.datum.startsWith(maand));
  const totaal = som(lijst), inkomen = som(data.inkomsten.filter(u => u.datum.startsWith(maand)));
  const budget = budgetVoor(maand), rest = budget - totaal;
  let held;
  if (!budget) {
    held = `<section class="kaart held"><p class="zacht">${T('Spent')}</p><p class="groot">${geld(totaal)}</p>
      <p class="zacht">${T('Set a monthly budget to see how much you have left.')}</p>
      <p style="margin-top:14px"><button class="knop hoofd" data-action="instellingen">${T('Set budget')}</button></p></section>`;
  } else {
    let tip = '';
    /* Vaste kosten die deze maand nog komen, gaan eerst van het dagbedrag af. */
    const komt = som(data.herhaal.filter(h => !h.in && volgende(h) === maand)), vrij = rest - komt;
    if (maand === vandaag().slice(0, 7) && rest > 0) {
      const nu = new Date(), dagen = new Date(nu.getFullYear(), nu.getMonth() + 1, 0).getDate() - nu.getDate() + 1;
      tip = `<p class="tip">${komt ? T`${vet(geld(komt))} of fixed costs still to come.` + ' ' : ''}${vrij <= 0 ? T`That is ${geld(-vrij)} more than you have left.` : dagen === 1 ? T`That leaves ${vet(geld(vrij))} for today.` : komt ? T`That leaves ${vet(geld(Math.floor(vrij / dagen)))} a day for ${dagen} more days.` : T`That is ${vet(geld(Math.floor(vrij / dagen)))} a day for ${dagen} more days.`}</p>`;
    }
    held = `<section class="kaart held"><p class="zacht">${rest < 0 ? T('Over budget') : T('Left to spend')}</p>
      <p class="groot ${rest < 0 ? 'rood' : ''}">${geld(Math.abs(rest))}</p>
      <div class="meter ${rest < 0 ? 'over' : ''}" role="img" aria-label="${T`${pct(totaal, budget)} of your budget used`}"><i style="width:${Math.min(100, totaal / budget * 100)}%"></i></div>
      <div class="onder"><span>${T`${geld(totaal)} of ${geld(budget)}`}</span><strong>${T`${pct(totaal, budget)} used`}</strong></div>${tip}</section>`;
  }

  const groepen = data.cats.map(c => ({ c, t: som(lijst.filter(u => u.cat === c.id)) })).filter(g => g.t > 0);
  const verdeling = groepen.length ? `<section class="kaart"><h2>${T('Where does your money go?')}</h2>
    <div class="stapel">${groepen.map(g => `<button style="${kleur(g.c)};flex:${g.t} 1 0" data-licht="${g.c.id}" data-action="filter" data-cat="${g.c.id}" aria-label="${esc(g.c.naam)}: ${pct(g.t, totaal)}" title="${esc(g.c.naam)}: ${pct(g.t, totaal)}, ${geld(g.t)}"></button>`).join('')}</div>
    <ul class="rijen">${[...groepen].sort((a, b) => b.t - a.t).map(g => {
      const grens = grensVoor(g.c.id, budget), over = grens && g.t > grens;
      const onder = grens ? `<small class="${over ? 'rood' : ''}">${over ? T`${geld(g.t - grens)} over your ${geld(grens)} limit` : T`${geld(grens - g.t)} left of ${geld(grens)}`}</small>` : '';
      return `<li data-rij="${g.c.id}"><button class="rij" data-action="filter" data-cat="${g.c.id}"><span class="stip" style="${kleur(g.c)}"></span>
        <span class="midden"><span class="naam">${esc(g.c.naam)}</span>${onder}</span><span class="num zacht">${geld(g.t)}</span><span class="pct num">${pct(g.t, totaal)}</span></button></li>`;
    }).join('')}</ul></section>`
    : `<section class="kaart leeg"><h2>${T('No spending this month yet')}</h2><p>${T('Add an expense yourself, or pick a screenshot of your banking app or a photo of a receipt.')}</p></section>`;

  const tegels = `<div class="saldi">
    <button data-action="filter" data-cat="_in"><span class="zacht">${T('Income')}</span><b>${geld(inkomen)}</b></button>
    <button data-action="filter" data-cat=""><span class="zacht">${T('Income − spending')}</span><b class="${inkomen < totaal ? 'rood' : ''}">${geld(inkomen - totaal)}</b></button>
    <button data-action="naar-schuld" data-kant="geven"><span class="zacht">${T('I owe')}</span><b>${geld(openSom('geven'))}</b></button>
    <button data-action="naar-schuld" data-kant="krijgen"><span class="zacht">${T('Owed to me')}</span><b>${geld(openSom('krijgen'))}</b></button>
    <button data-action="vaste-kosten" class="breed"><span class="zacht">${T('Fixed costs a month')}</span><b>${geld(vastPerMaand())}</b></button></div>`;
  /* Zonder account staan de gegevens enkel op dit toestel: herinner na 30 dagen aan een back-up. */
  const vorige = uitOpslag(BACKUP_SLEUTEL), heeftData = !uitOpslag('mijn-budget-sessie') && data.uitgaven.length + data.inkomsten.length + data.schulden.length > 0;
  const herinner = heeftData && (!vorige || Date.now() - alsDatum(vorige) > 30 * 864e5) ? `<section class="kaart"><h2>${T('Time for a backup')}</h2>
    <p class="zacht">${vorige ? T`Your last backup was on ${datumTekst(vorige, { day: 'numeric', month: 'long', year: 'numeric' })}.` : T('You have no backup yet.')} ${T('Your data is only on this device.')}</p>
    <p style="margin-top:12px"><button class="knop" data-action="backup">${T('Save backup')}</button></p></section>` : '';
  return maandKop() + `<div class="raster"><div class="kolom">${held}${tekenRekeningen()}${tegels}${herinner}</div><div class="kolom">${verdeling}${tekenMaanden()}</div></div>` + actieBalk('nieuwe-uitgave', T('Add'));
}

function tekenRekeningen() {
  const alles = Object.entries(REKENING), samen = alles.reduce((t, [, r]) => t + (r.nu() || 0), 0);
  return `<section class="kaart"><div class="kop"><h2>${T('My money')}</h2><strong class="num" id="samen">${geld(samen)}</strong></div>
    <ul class="rijen">${alles.map(([id, r]) => `<li><button class="rij" data-action="${id}"><span class="midden naam">${r.naam}</span><b class="num ${r.nu() < 0 ? 'rood' : ''}">${r.nu() === null ? T('Set balance') : geld(r.nu())}</b></button></li>`).join('')}</ul>
    <p><button class="knop" data-action="schuif">${T('Move money')}</button></p></section>`;
}
/* Zes maanden naast elkaar: open balk = inkomsten, volle balk = uitgaven. */
function tekenMaanden() {
  const per = [-5, -4, -3, -2, -1, 0].map(n => {
    const m = andereMaand(maand, n), t = l => som(l.filter(u => u.datum.startsWith(m)));
    return { m, uit: t(data.uitgaven), inn: t(data.inkomsten) };
  });
  if (per.filter(p => p.uit || p.inn).length < 2) return '';
  const max = Math.max(...per.flatMap(p => [p.uit, p.inn])), nu = vandaag();
  const vorige = andereMaand(maand, -1), tot = dagIn(vorige, Number(nu.slice(8)));
  const toen = som(data.uitgaven.filter(u => u.datum.startsWith(vorige) && u.datum <= tot));
  return `<section class="kaart"><h2>${T('Month by month')}</h2>
    <p class="legende zacht"><span><i class="in"></i>${T('Income')}</span><span><i></i>${T('Spending')}</span></p>
    <div class="maanden">${per.map(p => {
      const t = T`${datumTekst(p.m + '-01', { month: 'long', year: 'numeric' })}: ${geld(p.inn)} income, ${geld(p.uit)} spent`;
      return `<button data-action="naar-maand" data-maand="${p.m}" aria-label="${t}" title="${t}" ${p.m === maand ? 'aria-current="true"' : ''}><span class="balken"><i class="in" style="height:${p.inn / max * 100}%"></i><i style="height:${p.uit / max * 100}%"></i></span>${datumTekst(p.m + '-01', { month: 'short' })}<small class="num">${p.uit ? muntTeken() + Math.round(p.uit / 100).toLocaleString(LOCALE) : '–'}</small></button>`;
    }).join('')}</div>
    ${maand === nu.slice(0, 7) && toen ? `<p class="uitleg">${T`By this day last month you had spent ${geld(toen)}.`}</p>` : ''}</section>`;
}

function tekenTransacties() {
  const z = zoek.trim().toLowerCase(), soort = u => u.cat ? catVan(u.cat).naam : T('Income');
  const past = u => (!z || `${u.naam} ${soort(u)} ${(u.bedrag / 100).toFixed(2)}`.toLowerCase().includes(z.replace(/(\d),(\d)/, '$1.$2'))) && (filter !== '_vast' || herhaalVan(u.id));
  const inMaand = l => l.filter(u => (alles || u.datum.startsWith(maand)) && past(u));
  const uit = filter === '_in' ? [] : inMaand(data.uitgaven).filter(u => !filter || filter === '_uit' || filter === '_vast' || u.cat === filter);
  const inn = !filter || filter === '_in' || filter === '_vast' ? inMaand(data.inkomsten).map(u => ({ ...u, in: true })) : [];
  const lijst = [...uit, ...inn].sort((a, b) => b.datum.localeCompare(a.datum) || b.id.localeCompare(a.id));
  const dagen = new Map();
  for (const u of lijst) dagen.set(u.datum, [...(dagen.get(u.datum) || []), u]);
  const rij = u => {
    const c = u.in ? null : catVan(u.cat);
    return `<li><button class="rij" data-action="open-uitgave" data-id="${u.id}"><span class="stip ${u.in ? 'in' : ''}" ${c ? `style="${kleur(c)}"` : ''}></span>
      <span class="midden"><span class="naam">${esc(u.naam || (c ? c.naam : T('Income')))}</span><small>${[esc(soort(u)), herhaalVan(u.id) && (herhaalVan(u.id).jaar ? T('every year') : T('every month')), u.cash && T('cash')].filter(Boolean).join(' · ')}</small></span>
      <span class="num ${u.in ? 'plus' : ''}">${u.in ? '+' : ''}${geld(u.bedrag)}</span></button></li>`;
  };
  const inhoud = lijst.length ? [...dagen].map(([d, l]) => {
    const s = som(l.filter(u => !u.in));
    return `<div class="dag"><span>${dagNaam(d)}</span><span class="num">${s ? T`${geld(s)} spent` : ''}</span></div><ul class="rijen">${l.map(rij).join('')}</ul>`;
  }).join('') : `<div class="leeg"><h2>${T('Nothing here yet')}</h2><p>${z ? T('No transactions match your search.') : filter ? alles ? T('No transactions of this kind.') : T('No transactions of this kind this month.') : alles ? T('Add your first expense or income.') : T('Add your first expense or income of this month.')}</p></div>`;
  const optie = (w, t) => `<option value="${w}" ${w === filter ? 'selected' : ''}>${esc(t)}</option>`;
  const totalen = [filter !== '_in' && T`${geld(som(uit))} spent`, inn.length && `<span class="plus">+${geld(som(inn))}</span>`].filter(Boolean).join('<br>');
  return (alles ? `<header class="kop"><h1>${T('All transactions')}</h1></header>` : maandKop())
    + `<button class="knop" data-action="alle-maanden">${alles ? T('Show one month') : T('Show all months')}</button><input type="search" id="zoek" value="${esc(zoek)}" placeholder="${T('Search name, category or amount')}" aria-label="${T('Search transactions')}" autocomplete="off"><div class="kop"><select id="filter" aria-label="${T('Show')}" style="max-width:200px">${optie('', T('Everything'))}${optie('_uit', T('All expenses'))}${optie('_in', T('Income'))}${optie('_vast', T('Fixed costs and income'))}
    <optgroup label="${T('Category')}">${data.cats.map(c => optie(c.id, c.naam)).join('')}</optgroup></select>
    <strong class="num totalen">${totalen}</strong></div><section class="kaart" id="lijst">${inhoud}</section>` + actieBalk('nieuwe-uitgave', T('Add'));
}

function schuldRij(s, bijPersoon) {
  const laat = s.tegen && !s.klaar && s.tegen < vandaag();
  const richting = s.kant === 'geven' ? T('You owe') : T('Owes you');
  const info = [bijPersoon ? s.nota && richting : s.nota && esc(s.nota), s.betaald && !s.klaar && T`${geld(s.betaald)} of ${geld(s.bedrag)} paid back`,
    s.tegen && !s.klaar && (laat ? T`overdue since ${datumTekst(s.tegen, { day: 'numeric', month: 'long' })}` : T`due ${datumTekst(s.tegen, { day: 'numeric', month: 'long' })}`)].filter(Boolean).join(' · ');
  const titel = bijPersoon ? esc(s.nota || richting) : esc(naamVan(s.persoon));
  return `<li class="schuld ${s.klaar ? 'klaar' : ''}"><button class="vink" data-action="vink" data-id="${s.id}" aria-pressed="${s.klaar}" aria-label="${T`${titel}: settled`}"><span>${ICOON.vink}</span></button>
    <button class="rij" data-action="open-schuld" data-id="${s.id}"><span class="midden"><span class="naam">${titel}</span>${info ? `<small class="${laat ? 'rood' : ''}">${info}</small>` : ''}</span>
    <strong class="num">${geld(s.klaar ? s.bedrag : open(s))}</strong></button></li>`;
}
function schuldLijst(lijst, leeg, bijPersoon) {
  const nog = lijst.filter(s => !s.klaar).sort((a, b) => (a.tegen || '9').localeCompare(b.tegen || '9')), klaar = lijst.filter(s => s.klaar);
  return `<section class="kaart">${nog.length ? `<ul class="rijen">${nog.map(s => schuldRij(s, bijPersoon)).join('')}</ul>` : leeg}</section>
    ${klaar.length ? `<section class="kaart"><details><summary>${T`Settled (${klaar.length})`}</summary><ul class="rijen">${klaar.map(s => schuldRij(s, bijPersoon)).join('')}</ul></details></section>` : ''}`;
}

function tekenSchulden() {
  const leeg = `<div class="leeg"><h2>${kant === 'geven' ? T('You owe nobody') : T('Nobody owes you')}</h2><p>${T('Add who, how much and what for. Tap the circle once it is paid.')}</p></div>`;
  const mensen = [...data.mensen].sort((a, b) => a.naam.localeCompare(b.naam)).map(p => {
    const net = openSom('krijgen', p.id) - openSom('geven', p.id);
    return `<li><button class="rij" data-action="persoon" data-id="${p.id}"><span class="midden"><span class="naam">${esc(p.naam)}</span>
      <small>${net > 0 ? T('owes you') : net < 0 ? T('you owe') : T('all settled')}</small></span>${net ? `<strong class="num">${geld(Math.abs(net))}</strong>` : ''}<span class="zacht pijltje">${ICOON.rechts}</span></button></li>`;
  }).join('');
  return `<header class="kop"><h1>${T('Debts')}</h1></header>
    <div class="saldi">
      <button data-action="kant" data-kant="geven" aria-pressed="${kant === 'geven'}"><span class="zacht">${T('I owe')}</span><b>${geld(openSom('geven'))}</b></button>
      <button data-action="kant" data-kant="krijgen" aria-pressed="${kant === 'krijgen'}"><span class="zacht">${T('Owed to me')}</span><b>${geld(openSom('krijgen'))}</b></button></div>
    <div class="raster"><div class="kolom">${schuldLijst(data.schulden.filter(s => s.kant === kant), leeg)}</div>
    <div class="kolom"><section class="kaart"><div class="kop"><h2>${T('People')}</h2><button class="knop" data-action="nieuwe-persoon">${ICOON.plus}${T('Person')}</button></div>
      ${mensen ? `<ul class="rijen">${mensen}</ul>` : `<p class="uitleg">${T('Add the people you share costs with. You then see per person who owes what.')}</p>`}</section></div></div>` + actieBalk('nieuwe-schuld', T('Debt'));
}

function tekenPersoon() {
  const naam = esc(naamVan(persoon)), geven = openSom('geven', persoon), krijgen = openSom('krijgen', persoon), net = krijgen - geven;
  return `<header class="kop"><button class="pijl" data-action="persoon-dicht" aria-label="${T('Back to debts')}">${ICOON.links}</button><h1 class="lang">${naam}</h1>
      <button class="knop" data-action="open-persoon">${T('Edit')}</button></header>
    <section class="kaart held"><p class="zacht">${net > 0 ? T`${naam} owes you` : net < 0 ? T`You owe ${naam}` : T('All settled')}</p><p class="groot">${geld(Math.abs(net))}</p>
      ${geven && krijgen ? `<p class="zacht">${T`You owe ${geld(geven)} and get ${geld(krijgen)} back.`}</p>` : ''}
      ${geven || krijgen ? `<p style="margin-top:12px"><button class="knop" data-action="alles-klaar">${T('Settle everything')}</button></p>` : ''}</section>
    ${schuldLijst(data.schulden.filter(s => s.persoon === persoon), `<div class="leeg"><h2>${T('No open debts')}</h2><p>${T('Add one with the button below.')}</p></div>`, true)}` + actieBalk('nieuwe-schuld', T('Debt'));
}

/* ---------- Animaties ---------- */
const rustig = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/* Wisselt van scherm met een korte overgang. richting: 'vooruit', 'terug' of niets (vervagen). */
function glad(doe, richting = '') {
  doe();
  const m = $('#main');
  m.classList.remove('nieuw'); void m.offsetWidth;
  m.style.setProperty('--van', { vooruit: '18px', terug: '-18px' }[richting] || '0px');
  m.classList.add('nieuw');
  clearTimeout(glad.t); glad.t = setTimeout(() => m.classList.remove('nieuw'), 300);
}
/* Vensters schuiven weg in plaats van in één keer te verdwijnen. Intussen reageren ze niet meer, anders bewaart dubbel tikken twee keer. */
{
  const sluit = HTMLDialogElement.prototype.close, toon = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.close = function (v) {
    if (!this.open || rustig() || this.classList.contains('dicht')) return sluit.call(this, v);
    const id = this.sluitId = (this.sluitId || 0) + 1;
    this.classList.add('dicht');
    this.inert = true;
    const af = () => { if (this.sluitId !== id) return; this.sluitId++; this.inert = false; this.classList.remove('dicht'); if (this.open) sluit.call(this, v); };
    this.addEventListener('animationend', e => e.target === this && af(), { once: true });
    setTimeout(af, 260);
  };
  HTMLDialogElement.prototype.showModal = function () {
    if (this.classList.contains('dicht')) { this.sluitId++; this.inert = false; this.classList.remove('dicht'); sluit.call(this); }
    return toon.call(this);
  };
}

/* Het toetsenbord van een gsm schuift over de pagina heen. Geef door hoeveel plaats er overblijft, zodat vensters erboven blijven. */
if (window.visualViewport) {
  const meet = () => {
    const v = visualViewport, h = document.documentElement;
    if (v.scale > 1.01) return;   /* ingezoomd is geen toetsenbord */
    h.style.setProperty('--zicht', v.height + 'px');
    h.style.setProperty('--toets', Math.max(0, innerHeight - v.height - v.offsetTop) + 'px');
  };
  visualViewport.addEventListener('resize', () => { meet(); const a = document.activeElement; if (a?.matches('dialog input')) a.scrollIntoView({ block: 'nearest' }); });
  visualViewport.addEventListener('scroll', meet);
}
/* Op een gsm opent het toetsenbord pas als je het veld aantikt, anders botst het met het binnenschuiven. */
const kiesVeld = el => { if (!matchMedia('(pointer: coarse)').matches) el.select(); };

/* Elk venster krijgt een kruisje, en op een gsm sluit het ook door het naar beneden te trekken. Allebei werken als Cancel. */
for (const d of document.querySelectorAll('dialog')) {
  const titel = d.querySelector('h2'), kop = document.createElement('div');
  kop.className = 'vensterkop';
  titel.replaceWith(kop);
  kop.append(titel);
  kop.insertAdjacentHTML('beforeend', `<button type="button" class="pijl" data-action="sluit" aria-label="${T('Close')}"><svg class="icoon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`);
  let start = null, trekt = false;
  const terug = () => { if (trekt) { d.style.transition = 'transform .2s'; d.style.transform = ''; } start = null; trekt = false; };
  d.addEventListener('touchstart', e => {
    start = e.touches.length === 1 && d.scrollTop <= 0 && innerWidth < 760 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp } : null;
  }, { passive: true });
  d.addEventListener('touchmove', e => {
    if (!start) return;
    const dx = e.touches[0].clientX - start.x, dy = e.touches[0].clientY - start.y;
    if (!trekt) {
      if (Math.hypot(dx, dy) < 8) return;
      if (dy < Math.abs(dx)) { start = null; return; }   /* omhoog of opzij: gewoon scrollen */
      trekt = true;
    }
    e.preventDefault();
    d.style.transition = 'none';
    d.style.transform = `translateY(${Math.max(0, dy)}px)`;
  }, { passive: false });
  d.addEventListener('touchend', e => {
    const dy = trekt ? e.changedTouches[0].clientY - start.y : 0;
    if (dy > 120 || dy > 40 && dy / (e.timeStamp - start.t) > .5) { start = null; trekt = false; d.close(); } else terug();
  });
  d.addEventListener('touchcancel', terug);
  d.addEventListener('close', () => { d.style.transform = d.style.transition = ''; });
}

function naar(p) {
  const volgorde = ['overzicht', 'uitgaven', 'schulden'], van = volgorde.indexOf(pagina), na = volgorde.indexOf(p);
  if (p === pagina && !persoon) return teken();
  glad(() => { pagina = p; persoon = null; history.replaceState(null, '', '#' + p); teken(); scrollTo(0, 0); }, na > van ? 'vooruit' : na < van ? 'terug' : '');
}

/* ---------- Vensters ---------- */
let bezigId = null;
const catOpties = gekozen => data.cats.map(c => `<option value="${c.id}" ${c.id === gekozen ? 'selected' : ''}>${esc(c.naam)}</option>`).join('');
const fout = (f, t) => { f.querySelector('.fout').textContent = t; };

/* Keuzelijst met mensen, met een tekstveld dat verschijnt bij "New person". */
function persoonVeld(gekozen, nieuweNaam = '') {
  const nieuw = !gekozen && (!!nieuweNaam || !data.mensen.length);
  return `<select data-persoon aria-label="${T('Person')}"><option value="">${T('Choose a person')}</option>
    ${[...data.mensen].sort((a, b) => a.naam.localeCompare(b.naam)).map(p => `<option value="${p.id}" ${p.id === gekozen ? 'selected' : ''}>${esc(p.naam)}</option>`).join('')}
    <option value="_nieuw" ${nieuw ? 'selected' : ''}>+ ${T('New person')}</option></select>
    <input data-persoon-naam aria-label="${T('Name of the new person')}" placeholder="${T('Name')}" autocomplete="off" maxlength="60" value="${esc(nieuweNaam)}" ${nieuw ? '' : 'hidden'}>`;
}
/* Geeft { id } of { naam } terug, of null als er niets gekozen is. Maakt nog niemand aan. */
function leesPersoon(vak) {
  const w = vak.querySelector('[data-persoon]').value, n = vak.querySelector('[data-persoon-naam]').value.trim();
  return w === '_nieuw' ? (n ? { naam: n } : null) : w ? { id: w } : null;
}
const persoonId = k => k.id || maakPersoon(k.naam).id;

function toonType() {
  const f = $('#frmUitgave'), inn = f.elements.type.value === 'in';
  $('#catVeld').hidden = inn;
  $('#cashLabel').textContent = inn ? T('Received in cash') : T('Paid in cash');
  $('#naamLabel').textContent = inn ? T('Where from?') : T('What for?');
  f.elements.naam.placeholder = inn ? T('For example: salary') : T('For example: pizza with friends');
}
function openUitgave(u, inn) {
  const f = $('#frmUitgave'), v = f.elements;
  bezigId = u?.id || null;
  $('#titelUitgave').textContent = u ? T('Edit transaction') : T('New transaction');
  f.querySelector('.weg').hidden = !u;
  v.type.value = inn ? 'in' : 'uit';
  v.cat.innerHTML = catOpties(u?.cat || (data.cats.some(c => c.id === filter) ? filter : 'eten'));
  v.cat.dataset.zelf = u && !inn ? '1' : '';
  v.bedrag.value = invoer(u?.bedrag);
  v.naam.value = u?.naam || '';
  v.datum.value = u?.datum || (maand === vandaag().slice(0, 7) ? vandaag() : maand + '-01');
  v.cash.checked = !!u?.cash;
  const h = u && herhaalVan(u.id);
  v.herhaal.value = h ? h.jaar ? 'jaar' : 'maand' : '';
  toonType();
  fout(f, '');
  $('#dlgUitgave').showModal();
  if (!u) v.bedrag.focus();
}
$('#frmUitgave').onchange = e => {
  if (e.target.name === 'cat') e.target.dataset.zelf = '1';
  if (e.target.name === 'type') toonType();
};
$('#frmUitgave').elements.naam.oninput = e => {
  const s = $('#frmUitgave').elements.cat;
  if (s.dataset.zelf) return;
  const c = raadSoort(e.target.value, data.uitgaven);
  if (c && data.cats.some(x => x.id === c)) s.value = c;
};
$('#frmUitgave').onsubmit = e => {
  e.preventDefault();
  const f = e.target, v = f.elements, bedrag = leesBedrag(v.bedrag.value);
  if (!bedrag) return fout(f, T('Enter an amount, for example 12.50.'));
  if (!isDatum(v.datum.value)) return fout(f, T('Choose a date.'));
  const u = { id: bezigId || nieuwId(), bedrag, naam: v.naam.value.trim(), datum: v.datum.value, ...(v.cash.checked && { cash: true }) };
  /* Stond een nieuwe vaste kost deze maand al in de lijst, dan gaat die herhalen in plaats van dubbel te tellen. */
  const al = !bezigId && v.herhaal.value && u.naam && (v.type.value === 'in' ? data.inkomsten : data.uitgaven).find(x => x.datum.startsWith(u.datum.slice(0, 7)) && x.bedrag === bedrag && lijktOp(x.naam, u.naam) && !herhaalVan(x.id));
  if (al) u.id = al.id;
  const h = herhaalVan(u.id), oud = [...data.uitgaven, ...data.inkomsten].find(x => x.id === u.id), m = u.datum.slice(0, 7);
  data.herhaal = data.herhaal.filter(x => x !== h);
  const jaar = v.herhaal.value === 'jaar';
  if (v.herhaal.value) data.herhaal.push({ id: h?.id || u.id, in: v.type.value === 'in', bedrag, naam: u.naam, cat: v.cat.value,
    dag: h && oud?.datum === u.datum ? h.dag : Number(u.datum.slice(8)), /* Een jaarlijkse kost volgt de datum die je bij de laatste keer invult. */
    tot: h?.tot > m && !(jaar && (!h.jaar || oud?.datum.startsWith(h.tot))) ? h.tot : m, ...(jaar && { jaar: true }) });
  data.uitgaven = data.uitgaven.filter(x => x.id !== u.id);
  data.inkomsten = data.inkomsten.filter(x => x.id !== u.id);
  if (v.type.value === 'in') data.inkomsten.push(u);
  else data.uitgaven.push({ ...u, cat: v.cat.value });
  vulHerhaal();
  maand = m;
  $('#dlgUitgave').close();
  bewaar();
};

function openSchuld(s) {
  const f = $('#frmSchuld'), v = f.elements;
  bezigId = s?.id || null;
  $('#titelSchuld').textContent = s ? T('Edit debt') : T('New debt');
  f.querySelector('.weg').hidden = !s;
  v.kant.value = s?.kant || kant;
  $('#schuldPersoon').innerHTML = persoonVeld(s?.persoon || persoon);
  v.bedrag.value = invoer(s?.bedrag);
  v.betaald.value = invoer(s?.betaald);
  v.nota.value = s?.nota || '';
  v.tegen.value = s?.tegen || '';
  fout(f, '');
  $('#dlgSchuld').showModal();
}
$('#frmSchuld').onsubmit = e => {
  e.preventDefault();
  const f = e.target, v = f.elements, bedrag = leesBedrag(v.bedrag.value), betaald = leesBedrag(v.betaald.value), wie = leesPersoon($('#schuldPersoon'));
  if (!wie) return fout(f, T('Choose a person, or add a new one.'));
  if (!bedrag) return fout(f, T('Enter an amount, for example 12.50.'));
  if (betaald === null || betaald > bedrag) return fout(f, T('“Already paid back” cannot be more than the amount.'));
  const oud = data.schulden.find(x => x.id === bezigId);
  const klaar = betaald === bedrag || !!(oud?.klaar && oud.bedrag === bedrag && oud.betaald === betaald);
  const s = { id: bezigId || nieuwId(), kant: v.kant.value, persoon: persoonId(wie), bedrag, betaald, nota: v.nota.value.trim(), tegen: v.tegen.value, klaar };
  data.schulden = oud ? data.schulden.map(x => x.id === bezigId ? s : x) : [...data.schulden, s];
  kant = s.kant;
  $('#dlgSchuld').close();
  bewaar();
};

function openPersoon(p) {
  const f = $('#frmPersoon');
  bezigId = p?.id || null;
  $('#titelPersoon').textContent = p ? T('Edit person') : T('New person');
  f.querySelector('.weg').hidden = !p;
  f.elements.naam.value = p?.naam || '';
  fout(f, '');
  $('#dlgPersoon').showModal();
  f.elements.naam.focus();
}
$('#frmPersoon').onsubmit = e => {
  e.preventDefault();
  const f = e.target, naam = f.elements.naam.value.trim();
  if (!naam) return fout(f, T('Enter a name.'));
  if (data.mensen.some(p => p.id !== bezigId && p.naam.toLowerCase() === naam.toLowerCase())) return fout(f, T('You already have someone with that name.'));
  const p = data.mensen.find(x => x.id === bezigId);
  if (p) p.naam = naam;
  else maakPersoon(naam);
  $('#dlgPersoon').close();
  bewaar();
};

$('#frmCash').onsubmit = e => {
  e.preventDefault();
  const f = e.target, t = f.elements.cash.value.trim(), min = rekening === 'bank' && /^[-−]/.test(t), b = leesBedrag(min ? t.slice(1) : t), c = min && b ? -b : b;
  if (c === null) return fout(f, T('Enter an amount, for example 45.50.'));
  $('#dlgCash').close();
  metTerug(T`${REKENING[rekening].naam} updated.`, () => REKENING[rekening].zet(c));
};
let rekening = 'cash';
function openSaldo(id) {
  const f = $('#frmCash'), r = REKENING[rekening = id];
  $('#titelCash span').textContent = r.naam;
  $('#uitlegCash').textContent = r.uitleg;
  f.elements.cash.value = invoer(id === 'bank' ? r.nu() : Math.max(0, r.nu()));
  fout(f, '');
  $('#dlgCash').showModal();
  kiesVeld(f.elements.cash);
}
$('#frmSchuif').onsubmit = e => {
  e.preventDefault();
  const f = e.target, v = f.elements, bedrag = leesBedrag(v.bedrag.value), van = REKENING[v.van.value], naar = REKENING[v.naar.value];
  if (!bedrag) return fout(f, T('Enter an amount, for example 50.'));
  if (van === naar) return fout(f, T('Choose two different places.'));
  if (van.nu() === null || naar.nu() === null) return fout(f, T('First set the balance of your personal account.'));
  if (van !== REKENING.bank && bedrag > van.nu()) return fout(f, T`${van.naam} has only ${geld(van.nu())}.`);
  $('#dlgSchuif').close();
  metTerug(T`${geld(bedrag)} moved.`, () => { van.zet(van.nu() - bedrag); naar.zet(naar.nu() + bedrag); });
};

let conceptCats = [];
function openInst() {
  const f = $('#frmInst');
  /* '€' staat hier voor een bedrag, in welke munt ook. */
  conceptCats = data.cats.map(c => ({ ...c, eenheid: data.delen[c.id] ? '%' : '€', deel: data.delen[c.id] || invoer(data.vast[c.id]) }));
  f.elements.budget.value = invoer(budgetVoor(maand));
  $('#budgetLabel').textContent = T`Budget per month, from ${datumTekst(maand + '-01', { month: 'long', year: 'numeric' })}`;
  $('#nieuweCat').value = '';
  fout(f, '');
  tekenDelen();
  $('#dlgInst').showModal();
}
function tekenDelen() {
  $('#verdeling').innerHTML = conceptCats.map(c => `<div class="deel"><span class="stip" style="${kleur(c)}"></span><span>${esc(c.naam)}<output class="num"></output></span>
    <input inputmode="decimal" data-deel="${c.id}" value="${esc(c.deel)}" aria-label="${T`Limit for ${esc(c.naam)}`}">
    <select data-eenheid="${c.id}" aria-label="${T`Unit for ${esc(c.naam)}`}">${['€', '%'].map(x => `<option value="${x}" ${x === c.eenheid ? 'selected' : ''}>${x === '€' ? muntTeken() : x}</option>`).join('')}</select>
    ${STANDAARD_CATS.some(s => s.id === c.id) ? '<span></span>' : `<button type="button" class="kruis" data-action="cat-weg" data-id="${c.id}" aria-label="${T`Delete ${esc(c.naam)}`}">×</button>`}</div>`).join('');
  rekenDelen();
}
const leesPct = t => Number(String(t).replace(',', '.').replace('%', '').trim() || 0);
function rekenDelen() {
  const b = leesBedrag($('#frmInst').elements.budget.value) || 0;
  let t = 0;
  for (const c of conceptCats) {
    const cent = c.eenheid === '€' ? leesBedrag(c.deel) || 0 : Math.round(b * (leesPct(c.deel) || 0) / 100);
    t += cent;
    $(`[data-deel="${c.id}"]`).closest('.deel').querySelector('output').textContent = !cent || !b ? '' : c.eenheid === '€' ? T`${pct(cent, b)} of budget` : geld(cent);
  }
  const over = b && t > b;
  $('#verdeeld').textContent = !t ? '' : !b ? T`Your limits add up to ${geld(t)}.` : over ? T`Your limits add up to ${geld(t)}, ${geld(t - b)} more than your budget.` : T`${geld(t)} of ${geld(b)} divided, ${geld(b - t)} free.`;
  $('#verdeeld').classList.toggle('rood', !!over);
}
$('#frmInst').oninput = e => {
  const { deel, eenheid } = e.target.dataset;
  if (deel) conceptCats.find(c => c.id === deel).deel = e.target.value;
  if (eenheid) {
    /* Reken de ingevulde grens mee om, zodat ze evenveel waard blijft. */
    const c = conceptCats.find(x => x.id === eenheid), b = leesBedrag($('#frmInst').elements.budget.value), naarPct = e.target.value === '%';
    if (c.eenheid === e.target.value) return;
    const w = naarPct ? leesBedrag(c.deel) : leesPct(c.deel);
    if (b && w) c.deel = naarPct ? String(Math.round(w / b * 1000) / 10) : invoer(Math.round(b * w / 100));
    c.eenheid = e.target.value;
    $(`[data-deel="${c.id}"]`).value = c.deel;
  }
  rekenDelen();
};
$('#nieuweCat').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); catErbij(); } };
function catErbij() {
  const n = $('#nieuweCat').value.trim();
  if (!n) return;
  if (conceptCats.some(c => c.naam.toLowerCase() === n.toLowerCase())) return fout($('#frmInst'), T('That category already exists.'));
  /* Er zijn acht goed te onderscheiden kleuren; daarna wordt een soort grijs. */
  conceptCats.splice(-1, 0, { id: 'c-' + nieuwId(), naam: n, kleur: conceptCats.some(c => c.kleur === 8) ? 0 : 8, deel: '', eenheid: '€' });
  $('#nieuweCat').value = '';
  fout($('#frmInst'), '');
  tekenDelen();
}
$('#frmInst').onsubmit = e => {
  e.preventDefault();
  const f = e.target, b = leesBedrag(f.elements.budget.value), delen = {}, vast = {};
  if (b === null) return fout(f, T('Enter a valid budget, for example 1200.'));
  for (const c of conceptCats) {
    if (c.eenheid === '€') {
      const w = leesBedrag(c.deel);
      if (w === null) return fout(f, T`Enter a valid amount for ${c.naam}, for example 150.`);
      if (w) vast[c.id] = w;
    } else {
      const p = leesPct(c.deel);
      if (!(p >= 0 && p <= 100)) return fout(f, T`The percentage for ${c.naam} must be between 0 and 100.`);
      if (p) delen[c.id] = p;
    }
  }
  $('#dlgInst').close();
  /* Met Undo: een verwijderde soort zet zijn uitgaven op "Other". */
  metTerug(T('Budget saved.'), () => {
    if (b !== budgetVoor(maand)) data.budgets[maand] = b;
    data.delen = delen;
    data.vast = vast;
    data.cats = conceptCats.map(({ id, naam, kleur }) => ({ id, naam, kleur }));
    data.uitgaven.forEach(u => { if (!data.cats.some(c => c.id === u.cat)) u.cat = 'overig'; });
    if (filter && !filter.startsWith('_') && !data.cats.some(c => c.id === filter)) filter = '';
  });
};

/* ---------- Screenshot ---------- */
let scanNr = 0, vondsten = [], scanTekst = '', fotoUrls = [];
const scanDoel = () => $('#frmScan').elements.doel.value;
const dagenTussen = (a, b) => Math.abs(alsDatum(a) - alsDatum(b)) / 864e5;
/* Aantal letters verschil tussen twee woorden (Levenshtein). */
function verschil(a, b) {
  let rij = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const n = [i];
    for (let j = 1; j <= b.length; j++) n[j] = Math.min(rij[j] + 1, n[j - 1] + 1, rij[j - 1] + (a[i - 1] !== b[j - 1]));
    rij = n;
  }
  return rij[b.length];
}
/* De lezer mist soms een letter en een bank schrijft een winkel soms langer: dat blijft dezelfde naam. */
function lijktOp(a, b) {
  a = kern(a); b = kern(b);
  if (!a || !b) return false;
  return a === b || (Math.min(a.length, b.length) > 2 && (a.includes(b) || b.includes(a))) || verschil(a, b) <= Math.max(a.length, b.length) / 5;
}
/* Zoekt per vondst een gelijke in lijst, van zeker naar minder zeker. Elke gelijke telt maar één keer mee,
   zodat twee echte betalingen van hetzelfde bedrag allebei blijven staan. */
function zoekGelijken(vondsten, lijst, regels) {
  const vrij = new Set(lijst), paren = new Map();
  for (const regel of regels) for (const v of vondsten) {
    const g = !paren.has(v) && [...vrij].find(u => u.bedrag === v.bedrag && !u.inkomst === !v.inkomst && regel(u, v));
    if (g) { vrij.delete(g); paren.set(v, g); }
  }
  return paren;
}
/* Zet v.dubbel (de uitleg voor de gebruiker) bij alles wat waarschijnlijk al bestaat. fotos = vondsten per screenshot. */
function merkDubbels(fotos) {
  const zelfdeDag = (u, v) => u.datum === v.datum, naam = (u, v) => lijktOp(u.naam, v.naam);
  let uniek = [];
  for (const foto of fotos) {
    /* Een detailscherm toont het bedrag groot bovenaan en nog eens bij "Bedrag". */
    for (const v of foto) if (/^(bedrag|amount|montant)$/.test(kern(v.naam)) && foto.some(x => x !== v && x.bedrag === v.bedrag)) v.dubbel = T('Same amount as another line in this screenshot.');
    const rest = foto.filter(v => !v.dubbel);
    const paren = zoekGelijken(rest, uniek, [(u, v) => zelfdeDag(u, v) && naam(u, v), (u, v) => (u.zonderDatum || v.zonderDatum) && naam(u, v)]);
    for (const v of paren.keys()) v.dubbel = T('Also in an earlier screenshot.');
    uniek = [...uniek, ...rest.filter(v => !v.dubbel)];
  }
  const bestaand = [...data.uitgaven, ...data.inkomsten.map(u => ({ ...u, inkomst: true }))];
  /* Een bank boekt vaak een paar dagen na de aankoop. */
  const paren = zoekGelijken(uniek, bestaand, [(u, v) => zelfdeDag(u, v) && naam(u, v),
    (u, v) => dagenTussen(u.datum, v.datum) <= (v.zonderDatum ? 7 : 3) && naam(u, v), zelfdeDag]);
  for (const [v, u] of paren) v.bestaat = true, v.dubbel = T`You already have “${u.naam || T('no description')}” on ${datumTekst(u.datum, { day: 'numeric', month: 'long' })}. Tick this if it is a different payment.`;
}

async function startScan(bestanden) {
  bestanden = [...bestanden].filter(b => b.type.startsWith('image/'));
  if (!bestanden.length) return toast(T('Choose an image.'));
  const nr = ++scanNr, status = $('#scanStatus'), f = $('#frmScan');
  vondsten = []; scanTekst = '';
  fout(f, '');
  $('#scanLijst').innerHTML = '';
  $('#scanOpslaan').hidden = true;
  f.elements.doel.value = pagina === 'schulden' ? 'schuld' : 'geld';
  fotoUrls.forEach(u => URL.revokeObjectURL(u));
  fotoUrls = bestanden.map(b => URL.createObjectURL(b));
  $('#scanFotos').innerHTML = fotoUrls.map(u => `<img src="${u}" alt="${T('Chosen screenshot')}">`).join('');
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  scanNr = nr;
  $('#dlgScan').showModal();
  status.innerHTML = '<span></span><div class="meter"><i style="width:0"></i></div>';
  const meld = (t, p) => { if (nr === scanNr && status.querySelector('i')) { status.firstChild.textContent = t; status.querySelector('i').style.width = p * 100 + '%'; } };
  meld(T('Getting the reader ready. The first time takes a little longer.'), 0);
  const gevonden = [];
  try {
    for (const [i, b] of bestanden.entries()) {
      const rijen = await leesAfbeelding(b, p => meld(bestanden.length > 1 ? T`Reading screenshot ${i + 1} of ${bestanden.length}` : T('Reading screenshot'), (i + p) / bestanden.length));
      if (nr !== scanNr) return;
      scanTekst += rijen.join('\n') + '\n';
      const nieuw = vindUitgaven(rijen, vandaag());
      gevonden.push(nieuw);
    }
  } catch (err) {
    if (nr !== scanNr) return;
    console.error(err);
    status.textContent = '';
    return fout(f, navigator.onLine ? T('This image could not be read. Try another screenshot.') : T('The first time, you need internet to download the reader. Try again when you are online.'));
  }
  merkDubbels(gevonden);
  vondsten = gevonden.flat();
  if (!vondsten.length) {
    status.textContent = T('No amounts found. Try a sharper screenshot, or add it yourself.');
    return;
  }
  tekenScan();
}

const heeftWoord = (tekst, woord) => (' ' + tekst.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ').includes(' ' + woord.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ');
const lijktNaam = t => /^\p{Lu}[\p{L}'’-]+( \p{Lu}[\p{L}'’.-]*){1,3}$/u.test(t) && !raadSoort(t, []);

/* Wie hoort bij dit bedrag? Eerst bekende mensen, dan iets wat op een naam lijkt. */
function raadPersoon(v) {
  const p = data.mensen.find(x => heeftWoord(v.naam, x.naam)) || (vondsten.length === 1 && data.mensen.find(x => heeftWoord(scanTekst, x.naam)));
  if (p) return { id: p.id, nota: v.naam.toLowerCase() === p.naam.toLowerCase() ? '' : v.naam };
  if (persoon) return { id: persoon, nota: v.naam };
  if (!v.bon && lijktNaam(v.naam)) return { naam: v.naam, nota: '' };
  return { nota: v.naam };
}
function tekenScan() {
  if (!vondsten.length) return;
  const schuld = scanDoel() === 'schuld';
  $('#scanStatus').textContent = schuld ? T('Check who each amount is for. Only ticked items are added.') : T('Check that everything is right. Only ticked items are added.');
  const datum = v => `<input type="date" data-v="datum" value="${v.datum}" aria-label="${T('Date')}">`;
  $('#scanLijst').innerHTML = vondsten.map(v => {
    let aan = v.aan, merk = v.merk, naam = v.naam, rest;
    if (schuld) {
      const w = raadPersoon(v);
      naam = w.nota;
      aan = vondsten.length === 1 || !!(w.id || w.naam);
      merk = '';
      const al = data.schulden.find(s => !s.klaar && s.persoon === w.id && s.bedrag === v.bedrag);
      if (v.dubbel && !v.bestaat) { aan = false; merk = v.dubbel; }
      if (al) { aan = false; merk = T('You already have an open debt of this amount with this person. Tick this if it is a different one.'); }
      rest = `<select data-v="kant" aria-label="${T('Direction')}"><option value="geven" ${kant === 'geven' ? 'selected' : ''}>${T('I owe them')}</option><option value="krijgen" ${kant === 'krijgen' ? 'selected' : ''}>${T('They owe me')}</option></select>
        <div class="persoonveld">${persoonVeld(w.id, w.naam)}</div>`;
    } else {
      const c = raadSoort(v.naam, data.uitgaven), cat = v.inkomst ? '_in' : data.cats.some(x => x.id === c) ? c : 'overig';
      if (v.dubbel) { aan = false; merk = v.dubbel; }
      rest = `<select data-v="cat" aria-label="${T('Category')}"><option value="_in" ${cat === '_in' ? 'selected' : ''}>${T('Income')}</option><optgroup label="${T('Expense')}">${catOpties(cat)}</optgroup></select>${datum(v)}`;
    }
    return `<div class="vondst"><input type="checkbox" data-v="aan" ${aan ? 'checked' : ''} aria-label="${T('Add this one')}">
      <input data-v="naam" value="${esc(naam)}" maxlength="80" placeholder="${T('What for?')}" aria-label="${T('What for')}">
      <span class="euro"><input data-v="bedrag" inputmode="decimal" value="${invoer(v.bedrag)}" aria-label="${T('Amount')}"></span>
      <div class="rest">${rest}</div>${merk ? `<p class="merk">${esc(merk)}</p>` : ''}</div>`;
  }).join('');
  telScan();
}
function telScan() {
  const vakken = [...document.querySelectorAll('.vondst')];
  vakken.forEach(v => v.classList.toggle('uit', !v.querySelector('[data-v=aan]').checked));
  const n = vakken.filter(v => !v.classList.contains('uit')).length, k = $('#scanOpslaan'), schuld = scanDoel() === 'schuld';
  k.hidden = !n;
  k.textContent = schuld ? (n === 1 ? T('Add 1 debt') : T`Add ${n} debts`) : (n === 1 ? T('Add 1 transaction') : T`Add ${n} transactions`);
}
$('#frmScan').onchange = e => { fout($('#frmScan'), ''); e.target.name === 'doel' ? tekenScan() : telScan(); };
$('#frmScan').onsubmit = e => {
  e.preventDefault();
  const f = e.target, schuld = scanDoel() === 'schuld', nieuw = [];
  for (const vak of document.querySelectorAll('.vondst:not(.uit)')) {
    const w = n => vak.querySelector(`[data-v=${n}]`).value, bedrag = leesBedrag(w('bedrag')), naam = w('naam').trim();
    const welke = naam ? `“${naam}”` : T('the item without a description');
    if (!bedrag) return fout(f, T`Check the amount of ${welke}.`);
    if (schuld) {
      const wie = leesPersoon(vak);
      if (!wie) return fout(f, T`Choose a person for ${welke}.`);
      nieuw.push({ wie, kant: w('kant'), bedrag, nota: naam });
    } else {
      if (!isDatum(w('datum'))) return fout(f, T`Check the date of ${welke}.`);
      nieuw.push({ bedrag, naam, cat: w('cat'), datum: w('datum') });
    }
  }
  if (!nieuw.length) return;
  $('#dlgScan').close();
  const n = nieuw.length, tekst = schuld ? (n === 1 ? T('Debt added.') : T`${n} debts added.`) : (n === 1 ? T('Transaction added.') : T`${n} transactions added.`);
  metTerug(tekst, () => {
    for (const { wie, cat, ...x } of nieuw) {
      if (schuld) data.schulden.push({ id: nieuwId(), persoon: persoonId(wie), betaald: 0, tegen: '', klaar: false, ...x });
      else if (cat === '_in') data.inkomsten.push({ id: nieuwId(), ...x });
      else data.uitgaven.push({ id: nieuwId(), cat, ...x });
    }
    if (schuld) { pagina = 'schulden'; kant = nieuw.at(-1).kant; }
    else maand = nieuw.map(u => u.datum).sort().at(-1).slice(0, 7);
  });
};
$('#dlgScan').onclose = () => { if (!$('#dlgScan').open) scanNr++; };
$('#bestand').onchange = e => { const b = [...e.target.files]; e.target.value = ''; if (b.length) startScan(b); };
addEventListener('paste', e => { const b = [...(e.clipboardData?.files || [])]; if (b.some(x => x.type.startsWith('image/'))) { e.preventDefault(); startScan(b); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) startScan(e.dataTransfer.files); });

/* ---------- Back-up ---------- */
const BACKUP_SLEUTEL = 'mijn-budget-backup';
function download(naam, inhoud, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([inhoud], { type }));
  a.download = naam;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
/* Puntkomma's, een komma in bedragen en de BOM: zo opent Excel in België het meteen goed. */
function csv() {
  const rijen = [...data.inkomsten.map(u => [u.datum, T('Income'), '', u, 1]), ...data.uitgaven.map(u => [u.datum, T('Expense'), catVan(u.cat).naam, u, -1])]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([d, t, c, u, s]) => [d, t, tekst(c), tekst(u.naam), (s * u.bedrag / 100).toFixed(2).replace('.', ','), u.cash ? T('yes') : '']);
  /* Een naam die met = of + begint, zou Excel als formule uitvoeren. */
  function tekst(x) { return /^[=+\-@\t]/.test(x) ? "'" + x : x; }
  download(`dodo-budget-${vandaag()}.csv`, '\ufeff' + [[T('Date'), T('Type'), T('Category'), T('Description'), T('Amount'), T('Cash')], ...rijen].map(r => r.map(x => `"${x.replace(/"/g, '""')}"`).join(';')).join('\r\n'), 'text/csv');
}
function backup() {
  download(`budget-backup-${vandaag()}.json`, JSON.stringify(data, null, 1), 'application/json');
  /* shortcut: telt als back-up ook als je het downloaden annuleert, de browser meldt dat niet */
  try { localStorage.setItem(BACKUP_SLEUTEL, vandaag()); } catch { /* geen opslag: herinnering blijft staan */ }
  teken();
}
$('#backupBestand').onchange = async e => {
  const b = e.target.files[0]; e.target.value = '';
  if (!b) return;
  let d = null;
  try { d = schoon(JSON.parse(await b.text())); } catch { /* hieronder gemeld */ }
  if (!d) return fout($('#frmApp'), T('This file is not a backup from this app.'));
  filter = '';
  $('#dlgApp').close();
  try { localStorage.setItem(BACKUP_SLEUTEL, vandaag()); } catch { /* geen opslag */ }
  metTerug(T('Backup restored.'), () => { data = d; });
};

/* ---------- Klikken ---------- */
const acties = {
  maand: b => glad(() => { const d = alsDatum(maand + '-01'); d.setMonth(d.getMonth() + Number(b.dataset.stap)); maand = iso(d).slice(0, 7); teken(); $(`[data-action=maand][data-stap="${b.dataset.stap}"]`).focus(); }, b.dataset.stap > 0 ? 'vooruit' : 'terug'),
  'naar-maand': b => glad(() => { maand = b.dataset.maand; teken(); scrollTo(0, 0); }),
  csv,
  'alle-maanden': () => glad(() => { alles = !alles; teken(); scrollTo(0, 0); $('[data-action=alle-maanden]').focus(); }),
  filter: b => { filter = b.dataset.cat; alles = false; zoek = ''; naar('uitgaven'); },
  kant: b => glad(() => { kant = b.dataset.kant; teken(); }),
  'naar-schuld': b => { kant = b.dataset.kant; naar('schulden'); },
  bank: () => openSaldo('bank'),
  spaar: () => openSaldo('spaar'),
  cash: () => openSaldo('cash'),
  schuif: () => { const f = $('#frmSchuif'); f.reset(); fout(f, ''); $('#dlgSchuif').showModal(); kiesVeld(f.elements.bedrag); },
  instellingen: () => { $('#dlgApp').close(); openInst(); },
  'app-instellingen': () => { $('#taal').innerHTML = Object.entries(TALEN).map(([t, [n]]) => `<option value="${t}" ${t === TAAL ? 'selected' : ''}>${n}</option>`).join(''); $('#munt').innerHTML = MUNTEN.map(([m, n]) => `<option value="${m}" ${m === data.munt ? 'selected' : ''}>${n} (${muntTeken(m)})</option>`).join(''); $('#thema').value = document.documentElement.dataset.thema || ''; fout($('#frmApp'), ''); $('#dlgApp').showModal(); },
  'vaste-kosten': () => { $('#dlgApp').close(); tekenHerhaal(); $('#dlgVast').showModal(); },
  'nieuw-vast': () => { $('#dlgVast').close(); openUitgave(null); $('#frmUitgave').elements.herhaal.value = 'maand'; },
  'stop-herhaal': b => {
    $('#dlgVast').close();
    metTerug(T('This no longer repeats.'), () => { data.herhaal = data.herhaal.filter(h => h.id !== b.dataset.id); });
  },
  'wis-alles': () => {
    if (!confirm(uitOpslag('mijn-budget-sessie') ? T('Delete everything, also on your other devices? Save a backup first if you are not sure.') : T('Delete everything on this device? Save a backup first if you are not sure.'))) return;
    $('#dlgApp').close();
    metTerug(T('All data deleted.'), () => { data = leegData(); });
  },
  scan: () => $('#bestand').click(),
  'nieuwe-uitgave': () => openUitgave(null, filter === '_in' && pagina === 'uitgaven'),
  'open-uitgave': b => { $('#dlgVast').close(); const u = data.uitgaven.find(x => x.id === b.dataset.id); openUitgave(u || data.inkomsten.find(x => x.id === b.dataset.id), !u); },
  'nieuwe-schuld': () => openSchuld(),
  'open-schuld': b => openSchuld(data.schulden.find(s => s.id === b.dataset.id)),
  'nieuwe-persoon': () => openPersoon(),
  'open-persoon': () => openPersoon(data.mensen.find(p => p.id === persoon)),
  persoon: b => glad(() => { persoon = b.dataset.id; teken(); scrollTo(0, 0); }, 'vooruit'),
  'persoon-dicht': () => glad(() => { persoon = null; teken(); }, 'terug'),
  'alles-klaar': () => metTerug(T`Everything with ${naamVan(persoon)} is settled.`, () => data.schulden.forEach(s => { if (s.persoon === persoon) s.klaar = true; })),
  vink: b => {
    const s = data.schulden.find(x => x.id === b.dataset.id);
    metTerug(s.klaar ? T`${naamVan(s.persoon)}: open again.` : T`${naamVan(s.persoon)}: settled.`, () => {
      s.klaar = !s.klaar;
      if (!s.klaar && s.betaald === s.bedrag) s.betaald = 0;
    });
  },
  'wis-uitgave': () => { $('#dlgUitgave').close(); metTerug(T('Transaction deleted.'), () => { for (const l of ['uitgaven', 'inkomsten']) data[l] = data[l].filter(x => x.id !== bezigId); }); },
  'wis-schuld': () => { $('#dlgSchuld').close(); metTerug(T('Debt deleted.'), () => { data.schulden = data.schulden.filter(x => x.id !== bezigId); }); },
  'wis-persoon': () => {
    const n = naamVan(bezigId), heeft = data.schulden.some(s => s.persoon === bezigId);
    $('#dlgPersoon').close();
    metTerug(heeft ? T`${n} and their debts deleted.` : T`${n} deleted.`, () => {
      data.mensen = data.mensen.filter(p => p.id !== bezigId);
      data.schulden = data.schulden.filter(s => s.persoon !== bezigId);
    });
  },
  'cat-erbij': catErbij,
  'cat-weg': b => { conceptCats = conceptCats.filter(c => c.id !== b.dataset.id); tekenDelen(); },
  backup,
  herstel: () => $('#backupBestand').click(),
  sluit: b => b.closest('dialog').close(),
};
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action], [data-page]');
  if (b?.dataset.page) { if (b.dataset.page === 'uitgaven') { filter = ''; alles = false; zoek = ''; } return naar(b.dataset.page); }
  if (b) return acties[b.dataset.action](b);
});
/* Thema geldt per toestel, dus apart van de gegevens en niet in de back-up. */
function zetThema(t) {
  const h = document.documentElement;
  if (t) h.dataset.thema = t; else delete h.dataset.thema;
  try { t ? localStorage.setItem('mijn-budget-thema', t) : localStorage.removeItem('mijn-budget-thema'); } catch { /* geen opslag: geldt tot je de app sluit */ }
  /* Balk bovenaan op de gsm: vaste kleur bij een gekozen thema, anders terug naar licht/donker van het toestel. */
  const vlak = getComputedStyle(h).getPropertyValue('--vlak').trim();
  document.querySelectorAll('meta[name=theme-color]').forEach(m => { m.dataset.std ??= m.content; m.content = t ? vlak : m.dataset.std; });
}
zetThema(document.documentElement.dataset.thema || '');
document.addEventListener('change', e => {
  if (e.target.id === 'thema') zetThema(e.target.value);
  /* Herladen vertaalt alles in één keer, ook de vaste tekst in index.html. */
  if (e.target.id === 'taal') try { localStorage.setItem('mijn-budget-taal', e.target.value); location.reload(); } catch { fout($('#frmApp'), T('Could not save. Your browser storage is full or blocked.')); }
  if (e.target.id === 'munt') { data.munt = e.target.value; bewaar(); }
  if (e.target.id === 'filter') { filter = e.target.value; teken(); $('#filter').focus(); }
  if (e.target.matches('[data-persoon]')) {
    const i = e.target.parentElement.querySelector('[data-persoon-naam]');
    i.hidden = e.target.value !== '_nieuw';
    if (!i.hidden) i.focus();
  }
});
/* Enkel de lijst opnieuw tekenen, zodat het zoekveld en het toetsenbord blijven staan. */
document.addEventListener('input', e => {
  if (e.target.id !== 'zoek') return;
  zoek = e.target.value;
  const t = document.createElement('template');
  t.innerHTML = tekenTransacties();
  for (const s of ['#lijst', '.totalen']) $(s).replaceWith(t.content.querySelector(s));
});
/* Een stuk van de balk aanwijzen licht de juiste rij uit. */
document.addEventListener('pointerover', e => {
  const id = e.target.dataset?.licht;
  document.querySelectorAll('[data-rij]').forEach(r => r.classList.toggle('dim', !!id && r.dataset.rij !== id));
});
addEventListener('storage', e => { if (e.key === SLEUTEL) { data = laad(); teken(); } });

/* Op een gsm blijft de app dagen open staan: ga op een nieuwe dag mee, ook naar de nieuwe maand. */
let dag = vandaag();
function nieuweDag() {
  if (document.hidden || dag === vandaag()) return;
  if (maand === dag.slice(0, 7)) maand = vandaag().slice(0, 7);
  dag = vandaag();
  /* Met een account gebeurt dit na de sync, zodat een elders gestopte herhaling niet terugkomt. */
  if (!uitOpslag('mijn-budget-sessie') && vulHerhaal()) bewaar();
  teken();
}
document.addEventListener('visibilitychange', nieuweDag);
setInterval(nieuweDag, 60000);

/* ---------- Start ---------- */
teken();
$('#main').classList.add('nieuw');
glad.t = setTimeout(() => $('#main').classList.remove('nieuw'), 300);
navigator.storage?.persist?.();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(console.error);

/* Screenshot die via de Android-knop "Delen" binnenkwam. */
if (new URLSearchParams(location.search).has('gedeeld')) {
  history.replaceState(null, '', location.pathname);
  caches.open('gedeeld').then(async c => {
    const bestanden = [];
    for (const k of await c.keys()) { bestanden.push(await (await c.match(k)).blob()); await c.delete(k); }
    if (bestanden.length) startScan(bestanden);
  }).catch(console.error);
}
