'use strict';

/* ---------- Account en synchroniseren (Firebase) ----------
   Inloggen gaat via Firebase Authentication, de gegevens staan in Firestore in budgets/<jouw id>.
   Alleen jij kan dat document lezen of schrijven (zie de regels in Firestore).
   Elke wijziging wordt per item samengevoegd met wat er online staat, dus aanpassingen
   op je gsm en pc tegelijk gaan niet verloren. */

const CLOUD = {
  apiKey: 'AIzaSyAboK0r4oX-x0XGAZhTHx6YDD4uORI0diE',  /* Firebase → Project settings → General → Web API Key */
  projectId: 'dodo-budget-a4f6e',  /* Firebase → Project settings → General → Project ID */
};

const SESSIE = 'mijn-budget-sessie', BASIS = 'mijn-budget-basis';
const klaarVoorCloud = () => !!(CLOUD.apiKey && CLOUD.projectId);
const leesJson = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
let sessie = leesJson(SESSIE);
let syncStatus = sessie ? 'wacht' : 'uit', laatsteSync = 0, bezig = null, nogEens = false, syncTimer;

class CloudFout extends Error { constructor(code, status) { super(code); this.code = code; this.status = status; } }

async function vraag(url, opties = {}) {
  let r;
  try { r = await fetch(url, opties); }
  catch { throw new CloudFout('NETWORK'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new CloudFout(String(j.error?.message || j.error?.status || r.status).split(' ')[0], j.error?.status || r.status);
  return j;
}

/* ---------- Inloggen ---------- */
const AUTH = 'https://identitytoolkit.googleapis.com/v1/accounts:';
const postJson = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

function bewaarSessie(j, email) {
  sessie = { email: j.email || email, uid: j.localId || j.user_id, id: j.idToken || j.id_token, ververs: j.refreshToken || j.refresh_token,
    tot: Date.now() + (Number(j.expiresIn || j.expires_in) || 3600) * 1000 };
  localStorage.setItem(SESSIE, JSON.stringify(sessie));
}
async function meldAan(soort, email, wachtwoord) {
  const j = await vraag(`${AUTH}${soort === 'nieuw' ? 'signUp' : 'signInWithPassword'}?key=${CLOUD.apiKey}`,
    postJson({ email, password: wachtwoord, returnSecureToken: true }));
  localStorage.removeItem(BASIS);
  bewaarSessie(j, email);
  syncStatus = 'wacht';
  teken();
  return sync();
}
async function token() {
  if (sessie.tot - 60000 > Date.now()) return sessie.id;
  const j = await vraag(`https://securetoken.googleapis.com/v1/token?key=${CLOUD.apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: sessie.ververs }),
  });
  bewaarSessie(j, sessie.email);
  return sessie.id;
}
const wachtwoordVergeten = email => vraag(`${AUTH}sendOobCode?key=${CLOUD.apiKey}`, postJson({ requestType: 'PASSWORD_RESET', email }));

/* ---------- Firestore ---------- */
const docUrl = () => `https://firestore.googleapis.com/v1/projects/${CLOUD.projectId}/databases/(default)/documents/budgets/${sessie.uid}`;
/* Een toestel met een oudere app laat velden weg die het niet kent. Dat is geen wissen: neem ze over van wat hier het laatst online stond. */
function vulAan(r) {
  const nu = leegData(), basis = leesJson(BASIS);
  if (r?.versie > nu.versie) throw new CloudFout('VEROUDERD');
  if (!r || !basis) return r;
  const uit = { ...r };
  for (const k of Object.keys(nu)) {
    if (!(k in r)) uit[k] = basis[k];
    else if (r.versie !== nu.versie && Array.isArray(r[k]) && Array.isArray(basis[k])) uit[k] = r[k].map(x => ({ ...basis[k].find(y => y.id === x.id), ...x }));
  }
  return uit;
}
async function haalOnline() {
  try {
    const j = await vraag(docUrl(), { headers: { Authorization: 'Bearer ' + await token() } });
    const r = JSON.parse(j.fields?.data?.stringValue || 'null');
    /* Voor versie 3 kon een leeg saldo ook betekenen dat een nog ouder toestel het had weggelaten. */
    if (r?.versie < 3) for (const k of ['bank', 'spaar']) if (!r[k]) delete r[k];
    return { d: schoon(vulAan(r)), tijd: j.updateTime, oud: r?.versie !== leegData().versie, mist: r ? Object.keys(leegData()).filter(k => !(k in r)) : [] };
  } catch (e) {
    if (e.status === 'NOT_FOUND' || e.status === 404) return { d: null, tijd: null };
    throw e;
  }
}
async function zetOnline(d, tijd) {
  const voorwaarde = tijd ? `currentDocument.updateTime=${encodeURIComponent(tijd)}` : 'currentDocument.exists=false';
  const j = await vraag(`${docUrl()}?${voorwaarde}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await token() },
    body: JSON.stringify({ fields: { data: { stringValue: JSON.stringify(d) }, bijgewerkt: { timestampValue: new Date().toISOString() } } }),
  });
  return j.updateTime;
}

/* ---------- Samenvoegen ----------
   basis = wat dit toestel de vorige keer online zag. Is een item alleen hier of alleen online veranderd,
   dan wint die verandering. Is het op beide veranderd, dan wint dit toestel; een wijziging wint van verwijderen. */
const geordend = x => x && typeof x === 'object' ? (Array.isArray(x) ? x.map(geordend) : Object.fromEntries(Object.keys(x).sort().map(k => [k, geordend(x[k])]))) : x;
const zelfde = (a, b) => JSON.stringify(geordend(a)) === JSON.stringify(geordend(b));
function kies(b, l, r) {
  if (zelfde(l, r) || zelfde(r, b)) return l;
  if (zelfde(l, b)) return r;
  return l === undefined ? r : l;
}
function voegLijst(b = [], l = [], r = []) {
  const per = x => new Map(x.map(i => [i.id, i])), B = per(b), L = per(l), R = per(r);
  const ids = [...new Set([...L.keys(), ...R.keys()])];
  return ids.map(id => kies(B.get(id), L.get(id), R.get(id))).filter(Boolean);
}
function voegMap(b = {}, l = {}, r = {}) {
  const uit = {};
  for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) { const v = kies(b[k], l[k], r[k]); if (v !== undefined) uit[k] = v; }
  return uit;
}
function samenvoegen(b, l, r) {
  b ||= leegData();
  const d = { versie: leegData().versie, munt: kies(b.munt ?? 'EUR', l.munt, r.munt), cash: kies(b.cash ?? 0, l.cash, r.cash), bank: kies(b.bank ?? null, l.bank, r.bank), spaar: kies(b.spaar ?? 0, l.spaar, r.spaar) };
  for (const k of ['budgets', 'delen', 'vast']) d[k] = voegMap(b[k], l[k], r[k]);
  for (const k of ['cats', 'uitgaven', 'inkomsten', 'mensen', 'schulden', 'herhaal']) d[k] = voegLijst(b[k], l[k], r[k]);
  /* Ook hier wint een wijziging van verwijderen: een schuld houdt haar persoon. */
  for (const s of d.schulden) {
    const p = !d.mensen.some(x => x.id === s.persoon) && [...l.mensen, ...r.mensen].find(x => x.id === s.persoon);
    if (p) d.mensen.push(p);
  }
  /* Een soort heeft ofwel een vast bedrag ofwel een percentage. */
  for (const id of Object.keys(d.vast)) if (id in d.delen) zelfde(l.vast[id], d.vast[id]) ? delete d.delen[id] : delete d.vast[id];
  return schoon(d) || l;
}

/* ---------- Synchroniseren ---------- */
async function sync() {
  if (!sessie || !klaarVoorCloud()) return;
  if (bezig) { nogEens = true; return bezig; }
  bezig = (async () => {
    syncStatus = 'bezig'; toonSync();
    try {
      for (let poging = 0; ; poging++) {
        const online = await haalOnline(), basis = leesJson(BASIS);
        const voor = JSON.stringify(data);
        const nieuw = online.d ? samenvoegen(basis, data, online.d) : data;
        /* Ontbreekt een veld online en kennen we het hier ook niet, laat het dan weg. Als 0 online gezet zou het echte saldo op een ander toestel verdwijnen. */
        const mist = online.mist || [], leeg = leegData(), onbekend = mist.filter(k => zelfde(nieuw[k], leeg[k]));
        if (online.oud || onbekend.length < mist.length || !zelfde(nieuw, online.d)) {
          try { await zetOnline(Object.fromEntries(Object.entries(nieuw).filter(([k]) => !onbekend.includes(k))), online.tijd); }
          catch (e) { if (['FAILED_PRECONDITION', 'ALREADY_EXISTS', 'NOT_FOUND', 409].includes(e.status) && poging < 4) continue; throw e; }
        }
        if (!sessie) return;   /* intussen uitgelogd in een ander tabblad */
        /* Neem het samengevoegde resultaat over. Wat je intussen op dit toestel veranderde, blijft staan en gaat straks online. */
        let hier = nieuw;
        if (JSON.stringify(data) !== voor) { hier = samenvoegen(JSON.parse(voor), data, nieuw); nogEens = true; }
        const anders = !zelfde(hier, data);
        data = hier;
        if (anders) teken();
        /* Eerst de gegevens, dan pas de basis. Lukt het eerste niet, dan zou een nieuwere basis alles hier als verwijderd zien. */
        localStorage.setItem(SLEUTEL, JSON.stringify(data));
        localStorage.setItem(BASIS, JSON.stringify(nieuw));
        break;
      }
      syncStatus = 'ok'; laatsteSync = Date.now();
      sessionStorage.removeItem('herladen');
    } catch (e) {
      console.warn('Sync', e);
      const is = (...l) => l.includes(e.code) || l.includes(e.status);
      if (is('TOKEN_EXPIRED', 'USER_DISABLED', 'USER_NOT_FOUND', 'INVALID_REFRESH_TOKEN', 'UNAUTHENTICATED', 401)) syncStatus = 'opnieuw';
      else if (is('PERMISSION_DENIED', 403)) syncStatus = 'regels';
      else if (is('VEROUDERD')) {
        syncStatus = 'verouderd';
        /* Eén keer herladen haalt de nieuwste app op. */
        if (!document.querySelector('dialog[open]') && !sessionStorage.getItem('herladen')) { sessionStorage.setItem('herladen', '1'); location.reload(); }
      }
      else syncStatus = e.code === 'NETWORK' || !navigator.onLine ? 'offline' : 'fout';
    } finally {
      bezig = null; toonSync();
      if (sessie && vulHerhaal()) bewaar();
      if (nogEens) { nogEens = false; planSync(500); }
    }
  })();
  return bezig;
}
function planSync(ms = 1200) { clearTimeout(syncTimer); if (sessie) syncTimer = setTimeout(sync, ms); }

/* Elke keer dat de app iets bewaart, gaat het ook online. */
const bewaarLokaal = bewaar;
bewaar = function () { const gelukt = bewaarLokaal(); planSync(); return gelukt; };

addEventListener('online', () => planSync(200));
addEventListener('focus', () => planSync(200));
document.addEventListener('visibilitychange', () => { if (!document.hidden) planSync(200); });
setInterval(() => { if (!document.hidden) sync(); }, 30000);
/* In- of uitgelogd in een ander tabblad geldt ook hier. */
addEventListener('storage', e => { if (e.key === SESSIE) { sessie = leesJson(SESSIE); syncStatus = 'wacht'; teken(); } });

/* Geeft true terug als alles online staat. Zo niet, dan blijven de gegevens op dit toestel. */
async function logUit() {
  const online = () => syncStatus === 'ok' && zelfde(leesJson(BASIS), data);
  await sync();
  if (!online()) await sync();   /* liep er al een sync, dan miste die de laatste wijziging */
  clearTimeout(syncTimer);
  const veilig = online();
  sessie = null; syncStatus = 'uit';
  for (const k of veilig ? [SESSIE, BASIS, SLEUTEL] : [SESSIE, BASIS]) localStorage.removeItem(k);
  if (veilig) data = leegData();
  teken();
  return veilig;
}

/* ---------- Scherm ---------- */
function syncTekst() {
  if (!klaarVoorCloud()) return T('Accounts are not set up yet.');
  if (!sessie) return T('Not logged in. Your data is only on this device.');
  return {
    wacht: T('Syncing soon…'), bezig: T('Syncing…'),
    ok: laatsteSync ? T`Synced at ${new Date(laatsteSync).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}.` : T('Synced.'),
    offline: T('Offline. Your changes are saved here and will sync when you are online.'),
    opnieuw: T('Please log out and log in again to keep syncing.'),
    verouderd: T('This app is out of date. Close it fully and open it again to keep syncing.'),
    regels: T('Sync is blocked. Check the Firestore rules in Firebase.'),
    fout: T('Could not sync right now. It will try again.'),
  }[syncStatus] || '';
}
function toonSync() {
  for (const el of document.querySelectorAll('[data-sync]')) el.textContent = syncTekst();
  const k = $('#accountKnop');
  if (k) k.textContent = sessie ? T('Account') : T('Log in or create account');
  /* Deze twee lossen zichzelf niet op, dus toon het ook buiten de instellingen. */
  $('.top [data-action=app-instellingen]').classList.toggle('let-op', !!sessie && ['opnieuw', 'regels', 'verouderd'].includes(syncStatus));
}

const FOUTEN = {
  EMAIL_EXISTS: T('There is already an account with this email. Log in instead.'),
  EMAIL_NOT_FOUND: T('Wrong email or password.'), INVALID_PASSWORD: T('Wrong email or password.'), INVALID_LOGIN_CREDENTIALS: T('Wrong email or password.'),
  INVALID_EMAIL: T('This email address is not valid.'), MISSING_EMAIL: T('Enter your email address.'), MISSING_PASSWORD: T('Enter a password.'),
  WEAK_PASSWORD: T('Choose a password of at least 6 characters.'), TOO_MANY_ATTEMPTS_TRY_LATER: T('Too many tries. Wait a few minutes and try again.'),
  USER_DISABLED: T('This account has been switched off.'), OPERATION_NOT_ALLOWED: T('Email login is not switched on in Firebase yet.'),
  NETWORK: T('No internet connection. Try again when you are online.'),
};
const foutTekst = e => FOUTEN[e.code] || T`Something went wrong (${e.code}). Try again.`;

function openAccount() {
  const f = $('#frmAccount');
  fout(f, '');
  f.reset();
  f.elements.soort.value = 'in';
  tekenAccount();
  $('#dlgAccount').showModal();
}
function tekenAccount() {
  const f = $('#frmAccount'), ingelogd = !!sessie, nieuw = f.elements.soort.value === 'nieuw';
  $('#accountUit').hidden = ingelogd;
  $('#accountIn').hidden = !ingelogd;
  for (const el of $('#accountUit').querySelectorAll('input')) el.disabled = ingelogd;
  if (ingelogd) $('#accountEmail').textContent = sessie.email;
  f.elements.wachtwoord.autocomplete = nieuw ? 'new-password' : 'current-password';
  $('#accountHoofd').textContent = nieuw ? T('Create account') : T('Log in');
  $('#accountHoofd').hidden = ingelogd;
  $('#accountUitleg').textContent = nieuw
    ? T('Your account keeps your budget the same on your phone and PC. Anything already on this device is added to it.')
    : T('Log in with the same email and password on each device. Anything already on this device is added to your account.');
  $('#vergeten').hidden = nieuw;
  $('#wachtwoordInfo').textContent = '';
  toonSync();
}
$('#frmAccount').onchange = e => { if (e.target.name === 'soort') { fout($('#frmAccount'), ''); tekenAccount(); } };
$('#frmAccount').onsubmit = async e => {
  e.preventDefault();
  const f = e.target;
  if (sessie) return;
  if (!klaarVoorCloud()) return fout(f, T('Accounts are not set up yet.'));
  const email = f.elements.email.value.trim(), ww = f.elements.wachtwoord.value, k = $('#accountHoofd');
  if (!email) return fout(f, T('Enter your email address.'));
  if (ww.length < 6) return fout(f, T('Your password needs at least 6 characters.'));
  k.disabled = true; fout(f, '');
  try {
    await meldAan(f.elements.soort.value, email, ww);
    for (const d of document.querySelectorAll('dialog[open]')) d.close();
    toast(syncStatus !== 'ok' ? T('Logged in.') + ' ' + syncTekst() : f.elements.soort.value === 'nieuw' ? T('Account created. Log in with it on your other devices.') : T('Logged in. Your data is synced.'));
  } catch (err) { fout(f, foutTekst(err)); }
  finally { k.disabled = false; }
};
Object.assign(acties, {
  account: () => openAccount(),
  'sync-nu': () => sync(),
  vergeten: async () => {
    const f = $('#frmAccount'), email = f.elements.email.value.trim();
    if (!email) return fout(f, T('Enter your email address first, then tap “Forgot password?” again.'));
    try { await wachtwoordVergeten(email); fout(f, ''); $('#accountUitleg').textContent = T('If this email has an account, you will get an email to choose a new password.'); }
    catch (err) { fout(f, foutTekst(err)); }
  },
  wachtwoord: async () => {
    try { await wachtwoordVergeten(sessie.email); $('#wachtwoordInfo').textContent = T('You will get an email to choose a new password. After that, log in again on all your devices.'); }
    catch (err) { fout($('#frmAccount'), foutTekst(err)); }
  },
  uitloggen: async () => {
    for (const d of document.querySelectorAll('dialog[open]')) d.close();
    toast(await logUit() ? T('Logged out. Your data is safe in your account.') : T('Logged out. Your last changes are not online yet, so your data stays on this device.'));
  },
  'account-later': () => { localStorage.setItem('mijn-budget-geen-account', '1'); teken(); },
});

/* Uitnodiging op het overzicht zolang je niet ingelogd bent. */
const tekenZonderAccount = teken;
teken = function () {
  tekenZonderAccount();
  if (!sessie && klaarVoorCloud() && pagina === 'overzicht' && !uitOpslag('mijn-budget-geen-account')) {
    $('#main').insertAdjacentHTML('beforeend', `<section class="kaart uitnodiging"><h2>${T('Same budget on your phone and PC')}</h2>
      <p class="uitleg">${T('Create a free account and log in on each device. Everything stays in sync.')}</p>
      <div class="knoppen links"><button class="knop hoofd" data-action="account">${T('Create account or log in')}</button><button class="knop" data-action="account-later">${T('Not now')}</button></div></section>`);
  }
  toonSync();
};

/* Zonder geldige gegevens op dit toestel zou alles hier verwijderd lijken, en dan ook online verdwijnen. */
if (sessie && !schoon(leesJson(SLEUTEL))) localStorage.removeItem(BASIS);
if (!sessie && vulHerhaal()) bewaar();
teken();
if (sessie) sync();
