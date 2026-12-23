'use strict';
/* Draait de echte app in Chromium, met een nagebootste Firebase. Starten: node --test */
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const { chromium } = require('playwright');

const MAP = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const lees = f => fs.readFileSync(path.join(MAP, f), 'utf8');

let browser, server, url, contexten, cloud;

before(async () => {
  server = http.createServer((q, r) => {
    const f = path.join(MAP, new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html'));
    if (!f.startsWith(MAP) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'text/plain' });
    r.end(fs.readFileSync(f));
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
beforeEach(() => { contexten = []; cloud = { doc: null, versie: 0, kapot: false }; });
afterEach(() => Promise.all(contexten.map(c => c.close())));

/* Firebase met één account en één document, met dezelfde voorwaarden als Firestore. */
async function firebase(route) {
  const q = route.request(), u = new URL(q.url());
  const geef = (status, j) => route.fulfill({ status, json: j, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
  if (cloud.kapot) return route.abort('internetdisconnected');
  if (q.method() === 'OPTIONS') return geef(200, {});
  if (u.hostname.startsWith('identitytoolkit')) return geef(200, { idToken: 'id', refreshToken: 'ververs', localId: 'ik', email: 'a@b.be', expiresIn: '3600' });
  if (q.method() === 'GET') return cloud.doc ? geef(200, { fields: { data: { stringValue: cloud.doc } }, updateTime: String(cloud.versie) }) : geef(404, { error: { status: 'NOT_FOUND', message: 'x' } });
  await cloud.wacht;
  const verwacht = u.searchParams.get('currentDocument.updateTime');
  if (cloud.doc ? verwacht !== String(cloud.versie) : verwacht) return geef(400, { error: { status: 'FAILED_PRECONDITION', message: 'x' } });
  cloud.doc = q.postDataJSON().fields.data.stringValue; cloud.versie++;
  return geef(200, { updateTime: String(cloud.versie) });
}
/* Een nieuw toestel met lege opslag. */
async function toestel({ data, opties = {}, voor } = {}) {
  const c = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 390, height: 800 }, ...opties });
  contexten.push(c);
  await c.route(/googleapis\.com/, firebase);
  const p = await c.newPage();
  p.setDefaultTimeout(5000);
  p.fouten = [];
  p.on('pageerror', e => p.fouten.push(e.message));
  if (voor) await voor(p);
  if (data) { await p.goto(url + 'manifest.webmanifest'); await p.evaluate(d => localStorage.setItem('mijn-budget-v1', JSON.stringify(d)), data); }
  await p.goto(url);
  return p;
}
const uitgave = (id, naam, bedrag = 1000, datum = '2026-12-05') => ({ id, naam, bedrag, datum, cat: 'eten' });
const gegevens = (...uitgaven) => ({ versie: 2, uitgaven, inkomsten: [], mensen: [], schulden: [] });
const namen = p => p.evaluate(() => data.uitgaven.map(u => u.naam).sort());
const online = () => JSON.parse(cloud.doc).uitgaven.map(u => u.naam).sort();
async function login(p, soort = 'Log in') {
  await p.click('[aria-label=Settings]');
  await p.click('#accountKnop');
  await p.click(`#frmAccount .keuze >> text=${soort}`);
  await p.fill('[name=email]', 'a@b.be');
  await p.fill('[name=wachtwoord]', 'geheim123');
  await p.click('#accountHoofd');
  await p.waitForFunction(() => !document.querySelector('dialog[open]'));
}
async function logUit(p) {
  await p.click('[aria-label=Settings]');
  await p.click('#accountKnop');
  await p.click('text=Log out');
}
const nuSync = p => p.evaluate(() => sync());

/* ---------- Alles hangt aan elkaar ---------- */
test('elk script wordt geladen en offline bewaard', () => {
  const html = lees('index.html'), sw = lees('sw.js');
  for (const f of fs.readdirSync(MAP).filter(f => f.endsWith('.js') && f !== 'sw.js')) {
    assert.ok(html.includes(`<script src="${f}">`), `${f} ontbreekt in index.html`);
    assert.ok(sw.includes(`'${f}'`), `${f} ontbreekt in sw.js`);
  }
});
test('elke knop in de vensters heeft een actie, en elk scherm opent zonder fouten', async () => {
  const p = await toestel({ data: gegevens(uitgave('a', 'Pizza')) });
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-action]')].map(b => b.dataset.action).filter(a => !acties[a])), []);
  for (const t of ['Transactions', 'Debts', 'Overview']) { await p.click(`.nav >> text=${t}`); assert.ok((await p.textContent('#main')).length > 50); }
  assert.deepEqual(p.fouten, []);
});
test('de app opent zonder internet', async () => {
  const p = await toestel({ opties: { serviceWorkers: 'allow' } });
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload();
  await p.context().setOffline(true);
  await p.reload();
  await p.click('[aria-label=Settings]');
  assert.match(await p.textContent('#dlgApp'), /Not logged in/);
});

/* ---------- Account en sync ---------- */
test('een account maken en op een tweede toestel inloggen geeft dezelfde gegevens', async () => {
  const gsm = await toestel({ data: gegevens(uitgave('a', 'Pizza')) });
  await login(gsm, 'Create account');
  const pc = await toestel({ data: gegevens(uitgave('b', 'Trein')) });
  await login(pc);
  assert.deepEqual(await namen(pc), ['Pizza', 'Trein']);
  await nuSync(gsm);
  assert.deepEqual(await namen(gsm), ['Pizza', 'Trein']);
});
test('uitloggen zonder internet gooit niets weg dat nog niet online staat', async () => {
  const p = await toestel();
  await login(p);
  cloud.kapot = true;
  await p.evaluate(u => { data.uitgaven.push(u); bewaar(); }, uitgave('a', 'Pizza'));
  await logUit(p);
  await p.waitForFunction(() => !sessie);
  assert.deepEqual(await namen(p), ['Pizza']);
  assert.match(await p.textContent('#toast'), /stays on this device/);
});
test('uitloggen met internet maakt het toestel leeg en bewaart alles online', async () => {
  const p = await toestel();
  await login(p);
  await p.evaluate(u => { data.uitgaven.push(u); bewaar(); }, uitgave('a', 'Pizza'));
  await logUit(p);
  await p.waitForFunction(() => !sessie);
  assert.deepEqual(await namen(p), []);
  assert.deepEqual(online(), ['Pizza']);
});
test('uitloggen tijdens een lopende sync neemt de laatste wijziging nog mee', async () => {
  const p = await toestel();
  await login(p);
  let ga;
  cloud.wacht = new Promise(ok => { ga = ok; });
  const onderweg = p.waitForRequest(q => q.method() === 'PATCH');
  await p.evaluate(u => { data.uitgaven.push(u); bewaar(); }, uitgave('a', 'Pizza'));
  await onderweg;
  const uit = p.evaluate(u => { data.uitgaven.push(u); bewaar(); return logUit(); }, uitgave('b', 'Trein'));
  ga();
  await uit;
  assert.deepEqual(online(), ['Pizza', 'Trein']);
});
test('Undo laat staan wat intussen van een ander toestel kwam', async () => {
  const pc = await toestel({ data: gegevens(uitgave('a', 'Pizza')) });
  await login(pc);
  const gsm = await toestel();
  await login(gsm);
  await pc.evaluate(() => metTerug('weg', () => { data.uitgaven = []; }));
  await gsm.evaluate(u => { data.uitgaven.push(u); bewaar(); }, uitgave('b', 'Trein'));
  await nuSync(gsm); await nuSync(pc);
  await pc.click('#toast button');
  assert.deepEqual(await namen(pc), ['Pizza', 'Trein']);
});
test('een schuld blijft bestaan als de persoon op een ander toestel verwijderd werd', async () => {
  const p = await toestel();
  const r = await p.evaluate(() => {
    const jan = { id: 'jan', naam: 'Jan' }, basis = { ...leegData(), mensen: [jan] };
    const schuld = { id: 's', kant: 'geven', persoon: 'jan', bedrag: 500, betaald: 0, nota: '', tegen: '', klaar: false };
    return samenvoegen(basis, { ...basis, schulden: [schuld] }, leegData());
  });
  assert.equal(r.schulden.length, 1);
  assert.equal(r.mensen[0].naam, 'Jan');
});
test('verloren opslag op dit toestel wist de gegevens online niet', async () => {
  const p = await toestel({ data: gegevens(uitgave('a', 'Pizza')) });
  await login(p);
  await p.evaluate(() => localStorage.removeItem('mijn-budget-v1'));
  await p.reload();
  await nuSync(p);
  assert.deepEqual(online(), ['Pizza']);
  assert.deepEqual(await namen(p), ['Pizza']);
});
test('uitloggen geldt ook voor andere open tabbladen', async () => {
  const een = await toestel();
  await login(een);
  const twee = await een.context().newPage();
  await twee.goto(url);
  await logUit(een);
  await twee.waitForFunction(() => !sessie, null, { timeout: 3000 });
});
test('een geblokkeerde sync is zichtbaar in het menu', async () => {
  const p = await toestel();
  await login(p);
  await p.evaluate(() => { syncStatus = 'opnieuw'; toonSync(); });
  assert.equal(await p.locator('.top .let-op').count(), 1);
});
test('wachtwoord vergeten toont het antwoord in het venster zelf', async () => {
  const p = await toestel();
  await p.click('[aria-label=Settings]');
  await p.click('#accountKnop');
  await p.fill('[name=email]', 'a@b.be');
  await p.click('text=Forgot password?');
  await p.locator('#dlgAccount >> text=you will get an email').waitFor({ timeout: 3000 });
});

/* ---------- Gewone bediening ---------- */
test('dubbel op Save tikken voegt maar één uitgave toe', async () => {
  const p = await toestel({ opties: { reducedMotion: 'no-preference' } });
  await p.click('[data-action=nieuwe-uitgave]');
  await p.fill('#frmUitgave [name=bedrag]', '12,50');
  await p.locator('#frmUitgave .hoofd').dblclick();
  assert.equal(await p.evaluate(() => data.uitgaven.length), 1);
  await p.waitForFunction(() => !document.querySelector('dialog[open]'));
  await p.click('[data-action=nieuwe-uitgave]');
  await p.fill('#frmUitgave [name=bedrag]', '3');
  await p.click('#frmUitgave .hoofd');
  assert.equal(await p.evaluate(() => data.uitgaven.length), 2);
});
test('na middernacht springt de app mee naar de nieuwe maand', async () => {
  const p = await toestel({ voor: p => p.clock.install({ time: new Date('2026-12-31T23:50:00') }) });
  assert.equal(await p.textContent('h1'), 'December 2026');
  await p.clock.setFixedTime(new Date('2027-01-01T08:00:00'));
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await p.textContent('h1'), 'January 2027');
});
test('een maand die je zelf koos blijft staan na middernacht', async () => {
  const p = await toestel({ voor: p => p.clock.install({ time: new Date('2026-12-31T23:50:00') }) });
  await p.click('[aria-label="Previous month"]');
  await p.clock.setFixedTime(new Date('2027-01-01T08:00:00'));
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await p.textContent('h1'), 'November 2026');
});
test('de herinnering aan een back-up verdwijnt met een account', async () => {
  const p = await toestel({ data: gegevens(uitgave('a', 'Pizza')) });
  assert.match(await p.textContent('#main'), /Time for a backup/);
  await login(p);
  assert.doesNotMatch(await p.textContent('#main'), /Time for a backup/);
});
test('een back-up terugzetten kan vanuit de instellingen', async () => {
  const p = await toestel();
  await p.click('[aria-label=Settings]');
  await p.setInputFiles('#backupBestand', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"nee":1}') });
  await p.locator('#dlgApp >> text=not a backup').waitFor({ timeout: 3000 });
  await p.setInputFiles('#backupBestand', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(gegevens(uitgave('a', 'Pizza')))) });
  await p.waitForFunction(() => data.uitgaven.length === 1);
  assert.equal(await p.locator('dialog[open]').count(), 0);
});
test('een mislukte opslag wordt gemeld, ook bij een wijziging met Undo', async () => {
  const p = await toestel({ data: gegevens(uitgave('a', 'Pizza')) });
  await p.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('vol'); }; metTerug('Transaction deleted.', () => { data.uitgaven = []; }); });
  assert.match(await p.textContent('#toast'), /Could not save/);
});
test('de keuzelijst met soorten houdt de focus', async () => {
  const p = await toestel({ data: gegevens(uitgave('a', 'Pizza')) });
  await p.click('.nav >> text=Transactions');
  await p.focus('#filter');
  await p.selectOption('#filter', '_uit');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'filter');
});

/* ---------- Screenshots en bedragen ---------- */
test('overlappende screenshots geven geen dubbele uitgaven', async () => {
  const p = await toestel();
  await p.evaluate(() => {
    const paginas = [['5 december', 'Colruyt -20,00', 'Bus -2,50', 'Bus -2,50'], ['5 december', 'Bus -2,50', 'Bus -2,50', 'Zara -30,00']];
    leesAfbeelding = async () => paginas.shift();
    return startScan([1, 2].map(n => new File(['x'], n + '.png', { type: 'image/png' })));
  });
  assert.deepEqual(await p.$$eval('.vondst', l => l.map(v => v.querySelector('[data-v=naam]').value + ' ' + v.querySelector('[data-v=aan]').checked)),
    ['Colruyt true', 'Bus true', 'Bus true', 'Bus false', 'Bus false', 'Zara true']);
});
test('bedragen lezen', async () => {
  const p = await toestel();
  const vb = { '12,50': 1250, '12.5': 1250, '€ 12': 1200, '$12.50': 1250, '£ 3': 300, 'CHF 40': 4000, '1.234,50': 123450, '1,234.50': 123450, '1.234': 123400, '': 0, 'abc': null, '-5': null, '1.234.567,89': 123456789 };
  assert.deepEqual(await p.evaluate(k => k.map(leesBedrag), Object.keys(vb)), Object.values(vb));
});
test('regels van een bank-app en een kasticket', async () => {
  const p = await toestel();
  const lees = regels => p.evaluate(r => vindUitgaven(r, '2027-01-02').map(({ naam, bedrag, datum, inkomst }) => [naam, bedrag, datum, !!inkomst]), regels);
  assert.deepEqual(await lees(['Saldo € 500,00', '31 december', 'Colruyt -1.020,00', 'Salaris +1.800,00']),
    [['Colruyt', 102000, '2026-12-31', false], ['Salaris', 180000, '2026-12-31', true]]);
  assert.deepEqual(await lees(['Delhaize Gent', 'Melk 1,20', 'Brood 2,30', 'Subtotaal 3,50', 'Totaal 3,50', '01/01/2027']), [['Delhaize Gent', 350, '2027-01-01', false]]);
  assert.deepEqual((await lees(['Bakker − 5 euro', 'Zara − 30 euro', 'Jan 20 euro'])).map(x => x[3]), [false, false, true]);
});

test('munt: bedragen in dollar, pond en frank op een screenshot', async () => {
  const p = await toestel();
  const lees = r => p.evaluate(r => vindUitgaven(r, '2027-01-02').map(({ naam, bedrag, inkomst }) => [naam, bedrag, !!inkomst]), r);
  assert.deepEqual(await lees(['Target -$1,020.50', 'Tesco -£12.30', 'Migros -CHF 8.40', 'Uber - US$ 5.00', 'Salary +$1,800.00']),
    [['Target', 102050, false], ['Tesco', 1230, false], ['Migros', 840, false], ['Uber', 500, false], ['Salary', 180000, true]]);
  assert.deepEqual(await lees(['Target -$20', 'Tesco -£30']), [['Target', 2000, false], ['Tesco', 3000, false]]);
});
test('munt: kiezen verandert overal het teken, niet de bedragen, en blijft bewaard', async () => {
  const p = await toestel({ voor: p => p.clock.install({ time: new Date('2026-12-21T12:00:00') }), data: { ...gegevens(uitgave('a', 'Pizza', 1250)), budgets: { '2026-12': 50000 }, vast: { eten: 10000 }, cash: 1000 } });
  const veld = () => p.evaluate(() => getComputedStyle(document.querySelector('#frmInst .euro'), '::before').content);
  assert.equal(await p.evaluate(() => data.munt), 'EUR');
  for (const [m, t] of [['USD', '$'], ['GBP', '£'], ['CHF', 'CHF'], ['CAD', '$'], ['AUD', '$'], ['EUR', '€'], ['USD', '$']]) {
    await p.click('[aria-label=Settings]'); await p.selectOption('#munt', m); await p.click('#dlgApp .hoofd');
    assert.equal((await p.textContent('[data-action=cash] b')).replace(/\s/g, ''), t + '10.00');
    if (m !== 'EUR') assert.doesNotMatch(await p.textContent('#main'), /€/);
    await p.click('.nav >> text=Budget');
    assert.equal(await veld(), `"${t}"`);
    assert.equal(await p.locator('[data-eenheid=eten] option:checked').textContent(), t);
    await p.click('#frmInst .hoofd');
  }
  await p.reload();
  assert.deepEqual(await p.evaluate(() => [data.munt, data.uitgaven[0].bedrag, data.vast.eten]), ['USD', 1250, 10000]);
  await p.click('[aria-label=Settings]');
  assert.equal(await p.inputValue('#munt'), 'USD');
  assert.equal(await p.evaluate(() => schoon({ ...data, munt: 'XXX' }).munt), 'EUR');
});
test('munt: komt mee naar een ander toestel, ook na een sync vanaf een oude versie', async () => {
  const een = await toestel(), twee = await toestel();
  await login(een);
  await een.evaluate(() => { data.munt = 'GBP'; bewaar(); return sync(); });
  await login(twee);
  assert.equal(await twee.evaluate(() => data.munt), 'GBP');
  const oud = JSON.parse(cloud.doc); delete oud.munt; oud.versie = 3;
  cloud.doc = JSON.stringify(oud); cloud.versie++;
  await nuSync(een);
  assert.equal(await een.evaluate(() => data.munt), 'GBP');
  assert.equal(JSON.parse(cloud.doc).munt, 'GBP');
});

/* ---------- Talen ---------- */
/* Haalt elke T('...') en T`...${x}...` uit een bestand, met {0}, {1} op de plaats van de waarden. */
function sleutels(js) {
  const uit = [...js.matchAll(/\bT\('([^']+)'\)/g)].map(m => m[1]);
  for (const m of js.matchAll(/\bT`/g)) {
    let k = '', n = 0;
    for (let i = m.index + 2; js[i] !== '`'; i++) {
      if (js[i] !== '$' || js[i + 1] !== '{') { k += js[i]; continue; }
      k += `{${n++}}`;
      for (let diep = 1, j = i += 2; diep; j++) { if (js[j] === '{') diep++; if (js[j] === '}') diep--; i = j; }
    }
    uit.push(k);
  }
  return uit;
}
test('taal: elke tekst is in elke taal vertaald, met dezelfde waarden erin', async () => {
  const p = await toestel();
  const { V, vast } = await p.evaluate(() => {
    const d = new DOMParser().parseFromString('<body>', 'text/html');
    return fetch('index.html').then(r => r.text()).then(h => {
      d.documentElement.innerHTML = h;
      const w = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT), vast = [];
      while (w.nextNode()) if (w.currentNode.data.trim()) vast.push(w.currentNode.data.trim());
      for (const a of ['placeholder', 'aria-label']) for (const e of d.querySelectorAll(`[${a}]`)) vast.push(e.getAttribute(a));
      return { V: VERTALING, vast };
    });
  });
  const nodig = [...vast.filter(t => t !== 'Dodo Budget'), ...['app.js', 'sync.js', 'herkenning.js'].flatMap(f => sleutels(lees(f)))];
  assert.ok(nodig.length > 250);
  assert.deepEqual([...new Set(nodig)].filter(k => !V[k]), [], 'niet vertaald');
  assert.deepEqual(Object.keys(V).filter(k => !nodig.includes(k)), [], 'nergens gebruikt');
  const gaten = s => (s.match(/\{\d\}/g) || []).sort().join();
  for (const [k, l] of Object.entries(V)) {
    assert.equal(l.length, 6, k);
    for (const t of l) { assert.ok(t && !t.includes('"'), k); assert.equal(gaten(t), gaten(k), k); }
  }
});
test('taal: kiezen vertaalt alles, en bedragen en eigen gegevens blijven gelijk', async () => {
  const p = await toestel({ voor: p => p.clock.install({ time: new Date('2026-12-21T12:00:00') }), data: { ...gegevens(uitgave('a', 'Food', 123450)), budgets: { '2026-12': 200000 }, vast: { eten: 150050 }, cats: [{ id: 'c-x', naam: 'Income', kleur: 8 }] } });
  for (const [t, menu, maand] of [['nl', 'Transacties', 'December 2026'], ['fr', 'Opérations', 'Décembre 2026'], ['de', 'Buchungen', 'Dezember 2026'], ['es', 'Movimientos', 'Diciembre de 2026'], ['pt', 'Movimentos', 'Dezembro de 2026'], ['it', 'Movimenti', 'Dicembre 2026']]) {
    await p.click('.top [data-action=app-instellingen]');
    await Promise.all([p.waitForEvent('load'), p.selectOption('#taal', t)]);
    assert.equal(await p.evaluate(() => document.documentElement.lang), t);
    assert.equal(await p.textContent('.nav [data-page=uitgaven]'), menu);
    assert.equal(await p.textContent('h1'), maand);
    await p.click('.nav [data-action=instellingen]');
    assert.equal(await p.inputValue('[data-deel=eten]'), '1500,50');
    await p.click('#frmInst .hoofd');
    assert.deepEqual(await p.evaluate(() => [data.vast.eten, data.budgets['2026-12'], data.uitgaven[0].naam, data.cats.find(c => c.id === 'c-x').naam]), [150050, 200000, 'Food', 'Income']);
    await p.click('.nav [data-page=uitgaven]'); await p.fill('#zoek', '1234,50');
    assert.equal(await p.locator('#main .rij').count(), 1);
    await p.click('.nav [data-page=overzicht]');
  }
  assert.deepEqual(p.fouten, []);
});
test('taal: twee toestellen in een andere taal blijven niet over en weer synchroniseren', async () => {
  const nl = await toestel({ voor: p => p.addInitScript(() => localStorage.setItem('mijn-budget-taal', 'nl')), data: gegevens(uitgave('a', 'Pizza')) }), en = await toestel();
  await nl.click('.top [data-action=app-instellingen]'); await nl.click('#accountKnop');
  await nl.fill('[name=email]', 'a@b.be'); await nl.fill('[name=wachtwoord]', 'geheim123'); await nl.click('#accountHoofd');
  await nl.waitForFunction(() => !document.querySelector('dialog[open]'));
  await login(en); await nuSync(nl); await nuSync(en);
  const v = cloud.versie;
  await nuSync(nl); await nuSync(en); await nuSync(nl);
  assert.equal(cloud.versie, v);
  assert.deepEqual([await nl.evaluate(() => data.cats[0].naam), await en.evaluate(() => data.cats[0].naam)], ['Eten', 'Food']);
});

/* ---------- Dubbels in screenshots ---------- */
/* Leest nagemaakte screenshots en geeft per vondst "naam aangevinkt". */
async function scan(p, ...fotos) {
  await p.clock.setFixedTime(new Date('2026-12-21T12:00:00'));
  await p.evaluate(f => { leesAfbeelding = async () => f.shift(); return startScan(f.map((_, n) => new File(['x'], n + '.png', { type: 'image/png' }))); }, fotos);
  return p.$$eval('.vondst', l => l.map(v => v.querySelector('[data-v=naam]').value + ' ' + v.querySelector('[data-v=aan]').checked));
}
test('dubbel: een verkeerd gelezen letter of langere naam', async () => {
  const p = await toestel({ data: gegevens(uitgave('a', 'Colruyt Gent', 6420, '2026-12-19'), uitgave('b', 'Zara', 3000, '2026-12-19')) });
  assert.deepEqual(await scan(p, ['19 december', 'Colruvt Gent -64,20', 'Zara Belgium -30,00', 'Kinepolis -28,00']), ['Colruvt Gent false', 'Zara Belgium false', 'Kinepolis true']);
});
test('dubbel: de bank boekt een paar dagen later', async () => {
  const p = await toestel({ data: gegevens(uitgave('a', 'Colruyt', 6420, '2026-12-17')) });
  assert.deepEqual(await scan(p, ['19 december', 'Colruyt -64,20', 'Zara -64,20']), ['Colruyt false', 'Zara true']);
});
test('dubbel: zelf ingegeven onder een andere naam op dezelfde dag', async () => {
  const p = await toestel({ data: gegevens(uitgave('a', 'pizza met vrienden', 1850, '2026-12-19')) });
  assert.deepEqual(await scan(p, ['19 december', 'Dominos -18,50']), ['Dominos false']);
  assert.match(await p.textContent('.vondst .merk'), /pizza met vrienden/);
});
test('dubbel: een screenshot zonder datum', async () => {
  const p = await toestel({ data: gegevens(uitgave('a', 'Colruyt', 6420, '2026-12-15')) });
  assert.deepEqual(await scan(p, ['Colruyt -64,20']), ['Colruyt false']);
});
test('dubbel: twee echte gelijke betalingen, waarvan er al een in staat', async () => {
  const p = await toestel({ data: gegevens(uitgave('a', 'Bus', 250, '2026-12-19')) });
  assert.deepEqual(await scan(p, ['19 december', 'Bus -2,50', 'Bus -2,50']), ['Bus false', 'Bus true']);
});
test('dubbel: verkeerd gelezen in een tweede en derde overlappende screenshot', async () => {
  const p = await toestel();
  assert.deepEqual(await scan(p, ['19 december', 'Colruyt -64,20'], ['19 december', 'Colruvt -64,20', 'Bus -2,50'], ['19 december', 'Colruyt -64,20', 'Bus -2,50', 'Koffie -2,50']),
    ['Colruyt true', 'Colruvt false', 'Bus true', 'Colruyt false', 'Bus false', 'Koffie true']);
});
test('dubbel: dezelfde rit op verschillende dagen telt gewoon mee', async () => {
  const p = await toestel();
  assert.deepEqual(await scan(p, ['19 december', 'Bus -2,50'], ['18 december', 'Bus -2,50']), ['Bus true', 'Bus true']);
});
test('dubbel: een detailscherm toont het bedrag twee keer', async () => {
  const p = await toestel();
  assert.deepEqual(await scan(p, ['Colruyt Gent -64,20', '19/12/2026', 'Bedrag 64,20']), ['Colruyt Gent true', 'Bedrag false']);
});
test('dubbel: een schuld die al open staat', async () => {
  const s = { id: 's', kant: 'geven', persoon: 'jan', bedrag: 2000, betaald: 0, nota: '', tegen: '', klaar: false };
  const p = await toestel({ data: { ...gegevens(), mensen: [{ id: 'jan', naam: 'Jan' }], schulden: [s] } });
  await p.click('.nav >> text=Debts');
  assert.deepEqual(await scan(p, ['Jan -20,00', 'Jan -5,00']), [' false', ' true']);
});

test('alle maanden toont de hele geschiedenis, met het jaar erbij en met filter', async () => {
  const p = await toestel({ voor: p => p.clock.install({ time: new Date('2026-12-21T12:00:00') }), data: gegevens(uitgave('a', 'Pizza'), uitgave('b', 'Oud', 500, '2025-03-02'), { ...uitgave('c', 'Trein', 700, '2026-11-02'), cat: 'vervoer' }) });
  const rijen = () => p.$$eval('#main .rij .naam', l => l.map(x => x.textContent));
  await p.click('.nav >> text=Transactions');
  assert.deepEqual(await rijen(), ['Pizza']);
  await p.click('text=Show all months');
  assert.deepEqual(await rijen(), ['Pizza', 'Trein', 'Oud']);
  assert.match(await p.textContent('#main'), /2 March 2025/);
  assert.match(await p.textContent('.totalen'), /22\.00 spent/);
  await p.selectOption('#filter', 'vervoer');
  assert.deepEqual(await rijen(), ['Trein']);
  await p.click('text=Show one month');
  assert.equal(await p.textContent('h1'), 'December 2026');
});

/* ---------- Cash ---------- */
test('cash: ingeven, terugdraaien en bewaren', async () => {
  const p = await toestel();
  const tegel = () => p.textContent('[data-action=cash] b');
  assert.equal(await tegel(), '€0.00');
  const zet = async t => { await p.click('[data-action=cash]'); await p.fill('#frmCash [name=cash]', t); await p.click('#frmCash .hoofd'); };
  await zet('abc');
  assert.match(await p.textContent('#frmCash .fout'), /Enter an amount/);
  await p.click('#frmCash [data-action=sluit]');
  await zet('45,50');
  assert.equal(await tegel(), '€45.50');
  await zet('');
  assert.equal(await tegel(), '€0.00');
  await p.click('#toast button');
  await p.reload();
  assert.equal(await tegel(), '€45.50');
});
test('cash: komt mee naar een toestel dat nog van de vorige versie komt', async () => {
  const pc = await toestel(); await login(pc);
  const gsm = await toestel(); await login(gsm);
  await gsm.evaluate(() => { data.cash = 4550; bewaar(); return sync(); });
  await pc.evaluate(() => { const b = JSON.parse(localStorage.getItem(BASIS)); delete b.cash; localStorage.setItem(BASIS, JSON.stringify(b)); return sync(); });
  assert.equal(await pc.evaluate(() => data.cash), 4550);
});

/* ---------- Vensters sluiten ---------- */
test('venster: elk venster heeft een kruisje rechtsboven dat het sluit', async () => {
  const p = await toestel();
  for (const id of await p.$$eval('dialog', l => l.map(d => d.id))) {
    await p.evaluate(i => document.getElementById(i).showModal(), id);
    await p.click(`#${id} [aria-label=Close]`);
    assert.equal(await p.locator('dialog[open]').count(), 0, id);
  }
});
test('venster: het kruisje blijft in beeld na scrollen en het toetsenbord springt niet open', async () => {
  const p = await toestel({ opties: { viewport: { width: 390, height: 600 } } });
  await p.click('.nav >> text=Budget');
  assert.equal(await p.evaluate(() => document.activeElement.matches('input')), false);
  await p.evaluate(() => { const d = document.querySelector('#dlgInst'); d.scrollTop = d.scrollHeight; });
  await p.click('#dlgInst [aria-label=Close]', { timeout: 2000 });
  assert.equal(await p.locator('dialog[open]').count(), 0);
});
test('venster: naar beneden trekken sluit, een klein stukje of midden in de lijst niet', async () => {
  const p = await toestel({ opties: { viewport: { width: 390, height: 600 }, hasTouch: true, reducedMotion: 'no-preference' } });
  const cdp = await p.context().newCDPSession(p);
  const trek = async (van, naar) => {
    const t = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: 150, y }] });
    await t('touchStart', van);
    for (let i = 1; i <= 8; i++) { await t('touchMove', van + (naar - van) * i / 8); await p.waitForTimeout(20); }
    await p.waitForTimeout(150);
    await t('touchEnd');
    await p.waitForTimeout(500);
  };
  const open = () => p.locator('dialog[open]').count();
  await p.click('.nav >> text=Budget');
  await p.waitForTimeout(400);
  await trek(90, 130);
  assert.equal(await open(), 1, 'klein stukje');
  await p.evaluate(() => { document.querySelector('#dlgInst').scrollTop = 200; });
  await trek(300, 450);
  assert.equal(await open(), 1, 'midden in de lijst');
  await p.evaluate(() => { document.querySelector('#dlgInst').scrollTop = 0; });
  await trek(90, 400);
  assert.equal(await open(), 0, 'ver genoeg');
  await p.click('.nav >> text=Budget');
  assert.equal(await p.evaluate(() => document.querySelector('#dlgInst').style.transform), '');
});

/* ---------- Boekhouding ---------- */
const op = tijd => p => p.clock.install({ time: new Date(tijd) });
const ga = async (p, tijd) => { await p.clock.setFixedTime(new Date(tijd)); await p.reload(); };
const huur = { id: 'h', in: false, naam: 'Huur', bedrag: 45000, cat: 'wonen', dag: 31, tot: '2026-12' };
test('boek: een herhaalde uitgave komt elke maand vanzelf, ook op de 31ste', async () => {
  const p = await toestel({ voor: op('2026-12-31T12:00:00') });
  await p.click('[data-action=nieuwe-uitgave]');
  await p.fill('#frmUitgave [name=bedrag]', '450'); await p.fill('#frmUitgave [name=naam]', 'Huur');
  await p.selectOption('[name=herhaal]', 'maand'); await p.click('#frmUitgave .hoofd');
  await ga(p, '2027-02-27T12:00:00');
  assert.deepEqual(await p.evaluate(() => data.uitgaven.map(u => u.datum)), ['2026-12-31', '2027-01-31']);
  await ga(p, '2027-03-01T12:00:00');
  assert.deepEqual(await p.evaluate(() => data.uitgaven.map(u => u.datum)), ['2026-12-31', '2027-01-31', '2027-02-28']);
  await p.reload();
  assert.equal(await p.evaluate(() => data.uitgaven.length), 3);
  await p.evaluate(() => openUitgave(data.uitgaven[2]));
  assert.equal(await p.inputValue('[name=herhaal]'), 'maand');
  await p.click('#frmUitgave .hoofd');
  assert.equal(await p.evaluate(() => data.herhaal[0].dag), 31);
  await p.evaluate(() => openUitgave(data.uitgaven[2]));
  await p.selectOption('[name=herhaal]', ''); await p.click('#frmUitgave .hoofd');
  await ga(p, '2027-05-01T12:00:00');
  assert.equal(await p.evaluate(() => data.uitgaven.length), 3);
});
test('boek: een herhaling die al van een screenshot kwam wordt niet dubbel gezet', async () => {
  const p = await toestel({ voor: op('2027-01-31T12:00:00'), data: { ...gegevens(uitgave('x', 'Huur appartement', 45000, '2027-01-29')), herhaal: [huur] } });
  assert.deepEqual(await namen(p), ['Huur appartement']);
});
test('boek: twee toestellen maken samen maar één herhaling', async () => {
  const d = { ...gegevens(), herhaal: [huur] };
  const een = await toestel({ voor: op('2027-01-31T12:00:00'), data: d }), twee = await toestel({ voor: op('2027-01-31T12:00:00'), data: d });
  await login(een); await login(twee); await nuSync(een);
  assert.deepEqual(online(), ['Huur']);
  assert.deepEqual(await namen(een), ['Huur']);
});
test('boek: nog te komen vaste kosten tellen mee in het dagbedrag', async () => {
  const p = await toestel({ voor: op('2027-01-22T12:00:00'), data: { ...gegevens(), budgets: { '2027-01': 55000 }, herhaal: [huur] } });
  assert.match(await p.textContent('.tip'), /€450\.00.*€10\.00 a day/s);
});
test('boek: cash betalen en ontvangen past het cashbedrag aan', async () => {
  const p = await toestel({ data: { ...gegevens(), cash: 5000 } });
  await p.click('[data-action=nieuwe-uitgave]');
  await p.fill('#frmUitgave [name=bedrag]', '12,50'); await p.check('#frmUitgave [name=cash]'); await p.click('#frmUitgave .hoofd');
  const tegel = () => p.textContent('[data-action=cash] b');
  assert.equal(await tegel(), '€37.50');
  await p.click('[data-action=cash]'); await p.fill('#frmCash [name=cash]', '20'); await p.click('#frmCash .hoofd');
  await p.reload();
  assert.equal(await tegel(), '€20.00');
  await p.evaluate(() => { data.uitgaven = []; bewaar(); });
  assert.equal(await tegel(), '€32.50');
});
test('boek: zoeken houdt het toetsenbord open en vindt naam en bedrag', async () => {
  const p = await toestel({ voor: op('2026-12-21T12:00:00'), data: gegevens(uitgave('a', 'Pizza', 1250), uitgave('b', 'Trein', 700)) });
  await p.click('.nav >> text=Transactions');
  await p.click('#zoek'); await p.keyboard.type('piz');
  const rijen = () => p.$$eval('#main .rij .naam', l => l.map(x => x.textContent));
  assert.deepEqual(await rijen(), ['Pizza']);
  assert.equal(await p.evaluate(() => document.activeElement.id), 'zoek');
  await p.fill('#zoek', '7,00');
  assert.deepEqual(await rijen(), ['Trein']);
});
test('boek: het maandoverzicht springt naar een maand', async () => {
  const p = await toestel({ voor: op('2026-12-21T12:00:00'), data: gegevens(uitgave('a', 'Pizza'), uitgave('b', 'Trein', 700, '2026-11-02')) });
  assert.equal(await p.locator('.maanden button').count(), 6);
  await p.click('.maanden button >> nth=4');
  assert.equal(await p.textContent('h1'), 'November 2026');
});
test('boek: export voor Excel', async () => {
  const p = await toestel({ data: { ...gegevens({ ...uitgave('a', '=1+1;"x"', 1250), cash: true }), inkomsten: [{ id: 'i', naam: 'Loon', bedrag: 100000, datum: '2026-12-01' }] } });
  await p.click('[aria-label=Settings]');
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('text=Export for Excel')]);
  assert.equal(fs.readFileSync(await d.path(), 'utf8'), '\ufeff"Date";"Type";"Category";"Description";"Amount";"Cash"\r\n"2026-12-01";"Income";"";"Loon";"1000,00";""\r\n"2026-12-05";"Expense";"Food";"\'=1+1;""x""";"-12,50";"yes"');
});
test('instellingen: een herhaling stoppen, en terugdraaien', async () => {
  const p = await toestel({ voor: op('2026-12-31T12:00:00'), data: { ...gegevens(uitgave('h', 'Huur')), herhaal: [huur] } });
  await p.click('[aria-label=Settings]');
  await p.click('#dlgApp [data-action=vaste-kosten]'); await p.click('[aria-label="Stop Huur"]');
  assert.deepEqual(await p.evaluate(() => [data.herhaal.length, data.uitgaven.length]), [0, 1]);
  await p.click('#toast button');
  assert.equal(await p.evaluate(() => data.herhaal.length), 1);
});
test('instellingen: alles wissen vraagt eerst en kan terug', async () => {
  const p = await toestel({ data: gegevens(uitgave('a', 'Pizza')) });
  await p.click('[aria-label=Settings]');
  p.once('dialog', d => d.dismiss());
  await p.click('text=Delete all data');
  assert.equal(await p.evaluate(() => data.uitgaven.length), 1);
  p.once('dialog', d => d.accept());
  await p.click('text=Delete all data');
  assert.equal(await p.evaluate(() => data.uitgaven.length), 0);
  await p.click('#toast button');
  assert.equal(await p.evaluate(() => data.uitgaven.length), 1);
});
test('instellingen: wachtwoord wijzigen als je ingelogd bent', async () => {
  const p = await toestel();
  await login(p);
  await p.click('[aria-label=Settings]'); await p.click('#accountKnop');
  await p.click('text=Change password');
  await p.locator('#dlgAccount >> text=email to choose a new password').waitFor();
});
test('vast: een jaarlijkse kost komt elk jaar vanzelf en telt per maand mee', async () => {
  const p = await toestel({ voor: op('2026-12-21T12:00:00') });
  await p.click('[data-action=vaste-kosten]'); await p.click('text=Add fixed cost');
  assert.equal(await p.inputValue('[name=herhaal]'), 'maand');
  await p.fill('#frmUitgave [name=bedrag]', '120'); await p.fill('#frmUitgave [name=naam]', 'Verzekering');
  await p.selectOption('[name=herhaal]', 'jaar'); await p.click('#frmUitgave .hoofd');
  assert.equal(await p.textContent('[data-action=vaste-kosten] b'), '€10.00');
  await p.click('[data-action=vaste-kosten]');
  assert.match(await p.textContent('#herhaalLijst'), /Every year.*21 December 2027/s);
  const datums = () => p.evaluate(() => data.uitgaven.map(u => u.datum));
  await ga(p, '2027-12-20T12:00:00');
  assert.deepEqual(await datums(), ['2026-12-21']);
  await ga(p, '2028-12-22T12:00:00');
  assert.deepEqual(await datums(), ['2026-12-21', '2027-12-21', '2028-12-21']);
});
test('vast: wat deze maand al in de lijst staat komt er niet nog eens bij', async () => {
  const p = await toestel({ voor: op('2026-12-21T12:00:00'), data: gegevens(uitgave('a', 'Huur appartement', 45000)) });
  await p.click('[data-action=vaste-kosten]'); await p.click('text=Add fixed cost');
  await p.fill('#frmUitgave [name=bedrag]', '450'); await p.fill('#frmUitgave [name=naam]', 'Huur');
  await p.fill('#frmUitgave [name=datum]', '2026-12-01'); await p.click('#frmUitgave .hoofd');
  assert.deepEqual(await p.evaluate(() => [data.uitgaven.length, data.herhaal.length]), [1, 1]);
});
test('vast: van maand naar jaar wisselen, en openen vanuit de lijst', async () => {
  const p = await toestel({ voor: op('2026-12-21T12:00:00'), data: { ...gegevens(uitgave('h', 'Huur', 45000)), herhaal: [{ ...huur, dag: 5 }] } });
  await p.click('[data-action=vaste-kosten]'); await p.click('#herhaalLijst .rij');
  await p.selectOption('[name=herhaal]', 'jaar'); await p.click('#frmUitgave .hoofd');
  await ga(p, '2027-11-30T12:00:00');
  assert.equal(await p.evaluate(() => data.uitgaven.length), 1);
});
const saldo = (p, r) => p.textContent(`[data-action=${r}] b`);
const zetSaldo = async (p, r, t) => { await p.click(`[data-action=${r}]`); await p.fill('#frmCash [name=cash]', t); await p.click('#frmCash .hoofd'); };
test('rekening: het saldo volgt nieuwe transacties, niet wat er al was of nog moet komen', async () => {
  const p = await toestel({ voor: op('2026-12-21T12:00:00'), data: gegevens(uitgave('a', 'Pizza', 1000), uitgave('b', 'Brood', 300, '2026-12-21')) });
  assert.equal(await saldo(p, 'bank'), 'Set balance');
  await zetSaldo(p, 'bank', '500');
  assert.equal(await saldo(p, 'bank'), '€500.00');
  await p.evaluate(() => {
    const u = (id, bedrag, datum, meer) => ({ id, bedrag, datum, naam: id, cat: 'eten', ...meer });
    data.uitgaven.push(u('nu', 2000, '2026-12-21'), u('oud', 9900, '2026-12-10'), u('later', 700, '2026-12-28'), u('cash', 100, '2026-12-21', { cash: true }));
    data.inkomsten.push({ id: 'i', naam: 'Loon', bedrag: 5000, datum: '2026-12-21' });
    bewaar();
  });
  assert.equal(await saldo(p, 'bank'), '€530.00');
  await ga(p, '2026-12-28T12:00:00');
  assert.equal(await saldo(p, 'bank'), '€523.00');
  await zetSaldo(p, 'bank', '-20');
  await p.reload();
  assert.equal(await saldo(p, 'bank'), '−€20.00');
});
test('rekening: sparen verplaatst geld en is geen uitgave', async () => {
  const p = await toestel({ data: { ...gegevens(), cash: 1000 } });
  await zetSaldo(p, 'bank', '500'); await zetSaldo(p, 'spaar', '1000');
  assert.equal(await p.textContent('#samen'), '€1,510.00');
  const schuif = async (van, naar, t) => { await p.click('text=Move money'); await p.selectOption('[name=van]', van); await p.selectOption('[name=naar]', naar); await p.fill('#frmSchuif [name=bedrag]', t); await p.click('#frmSchuif .hoofd'); };
  await schuif('bank', 'spaar', '100');
  assert.deepEqual([await saldo(p, 'bank'), await saldo(p, 'spaar'), await p.textContent('#samen')], ['€400.00', '€1,100.00', '€1,510.00']);
  assert.equal(await p.evaluate(() => data.uitgaven.length), 0);
  await p.click('#toast button');
  assert.deepEqual([await saldo(p, 'bank'), await saldo(p, 'spaar')], ['€500.00', '€1,000.00']);
  await schuif('bank', 'cash', '50');
  assert.deepEqual([await saldo(p, 'bank'), await saldo(p, 'cash')], ['€450.00', '€60.00']);
  await schuif('spaar', 'bank', '5000');
  assert.match(await p.textContent('#frmSchuif .fout'), /only/);
  await p.selectOption('[name=naar]', 'spaar'); await p.click('#frmSchuif .hoofd');
  assert.match(await p.textContent('#frmSchuif .fout'), /two different/);
  assert.equal(await p.evaluate(() => data.spaar), 100000);
});
test('rekening: saldo komt mee naar een ander toestel', async () => {
  const een = await toestel(), twee = await toestel();
  await login(een); await login(twee);
  await zetSaldo(een, 'bank', '500'); await zetSaldo(een, 'spaar', '80');
  await nuSync(een); await nuSync(twee);
  assert.deepEqual([await saldo(twee, 'bank'), await saldo(twee, 'spaar')], ['€500.00', '€80.00']);
});
test('telefoon: geen code die iPhones van voor iOS 16.4 niet kunnen lezen', () => {
  for (const f of ['app.js', 'herkenning.js', 'sync.js', 'sw.js']) assert.doesNotMatch(lees(f), /\(\?<[!=]/, f);
});
test('telefoon: kan de app niet starten, dan staat er waarom', async () => {
  const p = await toestel({ voor: p => p.route('**/app.js', r => r.fulfill({ contentType: 'text/javascript', body: 'const = 1;' })) }).catch(() => null) || contexten.at(-1).pages()[0];
  assert.match(await p.textContent('#main'), /could not start.*SyntaxError/s);
});
test('balk: een ander scherm staat er meteen na het tikken', async () => {
  const p = await toestel({ opties: { reducedMotion: 'no-preference' } });
  assert.equal(await p.evaluate(() => { $('.nav [data-page=schulden]').click(); return $('h1').textContent + $('.nav [aria-current]').textContent; }), 'DebtsDebts');
});
/* Een toestel waar de app nog openstaat in een versie die saldo's en jaarlijkse kosten niet kent. */
const oudToestel = p => p.addInitScript(() => {
  Object.defineProperty(window, 'schoonOud', { value: d => { if (d) { delete d.bank; delete d.spaar; d.versie = 2; for (const h of d.herhaal) delete h.jaar; } return d; } });
});
const maakOud = p => p.evaluate(() => { const s = schoon; schoon = r => schoonOud(s(r)); data = schoon(data); });
test('saldo: blijft staan als de app twee weken dicht was', async () => {
  for (const account of [false, true]) {
    const p = await toestel({ voor: op('2026-12-21T12:00:00') });
    if (account) await login(p);
    await zetSaldo(p, 'bank', '500'); await zetSaldo(p, 'spaar', '80');
    if (account) await nuSync(p);
    await ga(p, '2027-01-04T12:00:00');
    if (account) await nuSync(p);
    assert.deepEqual([await saldo(p, 'bank'), await saldo(p, 'spaar')], ['€500.00', '€80.00']);
  }
});
test('saldo: een toestel met een oude versie wist saldo en jaarlijkse kosten niet', async () => {
  const nieuw = await toestel({ data: { ...gegevens(uitgave('h', 'Huur')), herhaal: [{ ...huur, jaar: true }] } }), oud = await toestel({ voor: oudToestel });
  await login(nieuw); await zetSaldo(nieuw, 'bank', '500'); await zetSaldo(nieuw, 'spaar', '80'); await nuSync(nieuw);
  await maakOud(oud); await login(oud);
  await oud.evaluate(() => { data.uitgaven.push({ id: 'oud', naam: 'Brood', bedrag: 300, datum: '2026-12-01', cat: 'eten' }); bewaar(); return sync(); });
  await nieuw.reload(); await nuSync(nieuw);
  assert.deepEqual([await saldo(nieuw, 'bank'), await saldo(nieuw, 'spaar'), await nieuw.evaluate(() => data.herhaal[0].jaar)], ['€500.00', '€80.00', true]);
  assert.deepEqual((await namen(nieuw)).sort(), ['Brood', 'Huur']);
  assert.equal(JSON.parse(cloud.doc).spaar, 8000);
});
test('saldo: een oud toestel dat zelf bijwerkt wist saldo en vaste kosten van de andere niet', async () => {
  const kaal = t => { const d = JSON.parse(t); for (const k of ['bank', 'spaar', 'herhaal', 'munt']) delete d[k]; return JSON.stringify({ ...d, versie: 2 }); };
  const a = await toestel({ voor: op('2026-12-21T12:00:00'), data: { ...gegevens(uitgave('a', 'Pizza')), herhaal: [huur] } }), b = await toestel({ voor: op('2026-12-21T12:00:00') });
  await login(a); await zetSaldo(a, 'bank', '500'); await zetSaldo(a, 'spaar', '80'); await nuSync(a); await login(b);
  /* Toestel b had nog een versie zonder saldo's open, en zette daarmee iets online. Nu opent het de nieuwe app. */
  await b.goto(url + 'manifest.webmanifest');
  const oud = kaal(cloud.doc); cloud.doc = oud; cloud.versie++;
  await b.evaluate(d => { for (const k of ['mijn-budget-v1', 'mijn-budget-basis']) localStorage.setItem(k, d); for (const k of ['mijn-budget-basis-v5', 'mijn-budget-kopie']) localStorage.removeItem(k); }, oud);
  await b.goto(url); await nuSync(b);
  await b.evaluate(u => { data.uitgaven.push(u); bewaar(); return sync(); }, uitgave('b', 'Brood'));
  await nuSync(a); await nuSync(b);
  for (const p of [a, b]) assert.deepEqual([await saldo(p, 'bank'), await saldo(p, 'spaar'), await p.evaluate(() => data.herhaal.length), await namen(p)], ['€500.00', '€80.00', 1, ['Brood', 'Pizza']]);
  const v = cloud.versie; await nuSync(a); await nuSync(b);
  assert.equal(cloud.versie, v);
  /* Zelf op nul zetten komt wel overal aan. */
  await zetSaldo(a, 'spaar', '0'); await nuSync(a); await nuSync(b);
  assert.equal(await saldo(b, 'spaar'), '€0.00');
});
test('saldo: een oude app die nog openstaat in dezelfde browser wist niets', async () => {
  for (const account of [false, true]) {
    cloud = { doc: null, versie: 0, kapot: false };
    const p = await toestel({ voor: op('2026-12-21T12:00:00'), data: { ...gegevens({ ...uitgave('a', 'Pizza'), cash: true }), cash: 5000, herhaal: [{ ...huur, jaar: true }] } });
    if (account) await login(p);
    await zetSaldo(p, 'bank', '500'); await zetSaldo(p, 'spaar', '80');
    if (account) await nuSync(p);
    /* De oude app kent geen saldo's en schrijft de gedeelde opslag zonder. */
    const oud = await p.context().newPage(); await oud.goto(url + 'manifest.webmanifest');
    const schrijf = naam => oud.evaluate(naam => {
      const d = JSON.parse(localStorage.getItem('mijn-budget-v1'));
      delete d.bank; delete d.spaar; delete d.munt; d.versie = 2; for (const h of d.herhaal) delete h.jaar;
      if (!d.uitgaven.some(u => u.id === naam)) d.uitgaven.push({ id: naam, naam, bedrag: 300, datum: '2026-12-01', cat: 'eten' });
      localStorage.setItem('mijn-budget-v1', JSON.stringify(d));
      if (localStorage.getItem('mijn-budget-basis')) localStorage.setItem('mijn-budget-basis', JSON.stringify(d));
    }, naam);
    const klopt = async (...n) => assert.deepEqual([await saldo(p, 'bank'), await saldo(p, 'spaar'), await saldo(p, 'cash'), await p.evaluate(() => data.herhaal[0].jaar), await namen(p)], ['€500.00', '€80.00', '€40.00', true, n], 'account ' + account);
    await schrijf('brood'); await p.waitForFunction(() => data.uitgaven.length === 2);
    await klopt('Pizza', 'brood');
    if (account) { await nuSync(p); await klopt('Pizza', 'brood'); assert.equal(JSON.parse(cloud.doc).spaar, 8000); }
    await p.goto(url + 'manifest.webmanifest'); await schrijf('melk'); await p.goto(url);
    if (account) await nuSync(p);
    await klopt('Pizza', 'brood', 'melk');
    if (!account) continue;
    /* Een nieuw saldo van een ander toestel wint nog altijd, en uitloggen laat niets achter. */
    const gsm = await toestel({ voor: op('2026-12-21T12:00:00') }); await login(gsm); await zetSaldo(gsm, 'spaar', '95'); await nuSync(gsm);
    await schrijf('melk'); await nuSync(p);
    assert.equal(await saldo(p, 'spaar'), '€95.00');
    await logUit(p); await p.waitForFunction(() => !sessie);
    assert.deepEqual(await p.evaluate(() => Object.keys(localStorage).filter(k => /v1|basis|kopie|sessie/.test(k))), []);
  }
});
test('saldo: een verouderde app overschrijft geen gegevens van een nieuwere', async () => {
  const p = await toestel({ data: gegevens(uitgave('a', 'Pizza')) });
  await login(p);
  const nieuwer = JSON.stringify({ ...JSON.parse(cloud.doc), versie: 99, later: 1 });
  cloud.doc = nieuwer; cloud.versie++;
  await p.evaluate(() => { data.uitgaven.push({ id: 'b', naam: 'Brood', bedrag: 300, datum: '2026-12-01', cat: 'eten' }); bewaar(); });
  await Promise.all([p.waitForEvent('load'), p.evaluate(() => { sync(); })]);   /* herlaadt één keer om bij te werken */
  await p.waitForFunction(() => syncStatus === 'verouderd');
  assert.equal(cloud.doc, nieuwer);
  assert.deepEqual((await namen(p)).sort(), ['Brood', 'Pizza']);
});
/* Op een gsm verkleint het toetsenbord alleen het zichtbare deel, niet de pagina. */
const toetsenbord = (p, hoog, top = 0) => p.evaluate(([h, t]) => {
  for (const [k, v] of [['height', innerHeight - h], ['offsetTop', t]]) Object.defineProperty(visualViewport, k, { configurable: true, get: () => v });
  visualViewport.dispatchEvent(new Event('resize'));
}, [hoog, top]);
test('toetsenbord: elk venster blijft er volledig boven', async () => {
  const p = await toestel({ opties: { viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true } });
  for (const id of await p.$$eval('dialog', l => l.map(d => d.id))) for (const top of [0, 120]) {
    await p.evaluate(i => document.getElementById(i).showModal(), id);
    await toetsenbord(p, 336, top);
    const r = await p.$eval('#' + id, d => { const r = d.getBoundingClientRect(); return [r.top, r.bottom]; });
    assert.ok(r[0] >= top && Math.abs(r[1] - (424 + top)) < 1, `${id} ${top}: ${r}`);
    await toetsenbord(p, 0);
    assert.equal(await p.$eval('#' + id, d => Math.round(d.getBoundingClientRect().bottom)), 760);
    await p.evaluate(i => document.getElementById(i).close(), id);
  }
});
test('toetsenbord: springt op een gsm niet open bij geld verplaatsen of een saldo', async () => {
  const p = await toestel({ opties: { hasTouch: true, isMobile: true } });
  for (const a of ['schuif', 'spaar']) {
    await p.click(`#main [data-action=${a}]`);
    assert.equal(await p.evaluate(() => document.activeElement.matches('input')), false);
    await p.click('dialog[open] [aria-label=Close]');
  }
});
