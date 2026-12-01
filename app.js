/* Page wiring for the launch + rename test. The Solana work is in lib.js. */
import * as L from './lib.js';

const T = window.COINLAB_TEST || {};                    // only used by automated tests
const $ = s => document.querySelector(s);
const RPC = T.rpcUrl || new URL('/api/rpc', location.href).href;
const API = T.metaApi || '/api/meta';
const S = { w3: null, d: null, conn: null, provider: null, wallet: null, busy: false, cur: null, curImage: '', curDesc: '' };
const KEY = 'coinlab.coins';
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';   // clear 1×1, so an empty slot never shows a broken-image icon

/* ---------- activity log ---------- */
const txLink = sig => ['Transaction', `https://solscan.io/tx/${sig}`];
const coinLinks = mint => [['Solscan', `https://solscan.io/token/${mint}`], ['DexScreener', `https://dexscreener.com/solana/${mint}`], ['Jupiter', `https://jup.ag/tokens/${mint}`], ['GMGN', `https://gmgn.ai/sol/token/${mint}`]];
function log(text, kind = '', links = []) {
  const ol = $('#log'), empty = ol.querySelector('.empty');
  if (empty) empty.remove();
  const li = document.createElement('li');
  if (kind) li.className = kind;
  const t = document.createElement('time');
  t.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const sp = document.createElement('span');
  sp.textContent = text;
  li.append(t, sp);
  for (const [label, href] of links) { const a = document.createElement('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = label; li.append(a); }
  ol.prepend(li);
}
function friendly(e) {
  const m = String(e && (e.message || e) || '');
  if (e && (e.code === 4001 || /reject|cancel|declin/i.test(m))) return 'You cancelled it in Phantom. Nothing was sent.';
  if (/insufficient (funds|lamports)|0x1\b|debit an account/i.test(m)) return 'Not enough SOL in this wallet for that.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Couldn’t reach the server. Check your connection and try again.';
  return m.length > 400 ? m.slice(0, 400) + '…' : m || 'Something went wrong.';
}

/* ---------- form helpers ---------- */
function counter(input, out, max) {
  const upd = () => { const n = L.byteLen(input.value.trim()); out.textContent = `${n}/${max}`; out.style.color = n > max ? 'var(--bad)' : ''; };
  input.addEventListener('input', upd); upd();
}
function picker(input, img, note, emptyNote) {
  input.addEventListener('change', () => {
    const f = input.files[0];
    if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
    if (!f) { img.src = BLANK; delete img.dataset.url; note.textContent = emptyNote; return; }
    img.dataset.url = URL.createObjectURL(f); img.src = img.dataset.url;
    note.textContent = `${f.name} · ${(f.size / 1024).toFixed(0)} KB`;
  });
}
function checkNameTicker(name, symbol) {
  if (!name) return 'Add a name.';
  if (L.byteLen(name) > L.LIMITS.name) return 'The name is too long (32 characters max, emoji count as more).';
  if (!symbol) return 'Add a ticker.';
  if (L.byteLen(symbol) > L.LIMITS.symbol) return 'The ticker is too long (10 characters max).';
  return '';
}
function setBusy(on) {
  S.busy = on;
  for (const id of ['#launchBtn', '#saveBtn', '#loadBtn', '#connect']) $(id).disabled = on || !S.w3;
  $('#launchBtn').textContent = on ? 'Working…' : 'Launch coin';
  $('#saveBtn').textContent = on ? 'Working…' : 'Save changes';
}
function needWallet() {
  if (S.wallet) return true;
  log('Connect Phantom first.', 'bad');
  return false;
}

/* ---------- wallet ---------- */
function provider() {
  if (T.provider) return T.provider;
  const w = window;
  return (w.phantom && w.phantom.solana) || (w.solana && w.solana.isPhantom ? w.solana : null);
}
async function refreshBalance() {
  if (!S.wallet) return;
  try {
    const lamports = await S.conn.getBalance(S.wallet);
    $('#connect').textContent = `${L.short(S.wallet)} · ${(lamports / 1e9).toFixed(3)} SOL`;
  } catch { $('#connect').textContent = L.short(S.wallet); }
}
async function connect() {
  const p = provider();
  if (!p) { log('Phantom isn’t installed in this browser.', 'bad', [['Get Phantom', 'https://phantom.app/download']]); return; }
  try {
    const r = await p.connect();
    S.provider = p;
    S.wallet = new S.w3.PublicKey(String((r && r.publicKey) || p.publicKey));
    $('#connect').classList.add('on');
    log(`Connected ${S.wallet.toBase58()}.`, 'ok');
    refreshBalance();
    if (p.on && !p.__coinlab) {
      p.__coinlab = true;
      p.on('accountChanged', pk => {
        if (!pk) { S.wallet = null; $('#connect').textContent = 'Connect Phantom'; $('#connect').classList.remove('on'); return; }
        S.wallet = new S.w3.PublicKey(String(pk)); log(`Switched to ${S.wallet.toBase58()}.`); refreshBalance(); renderCurrent();
      });
    }
    renderCurrent();
  } catch (e) { log(friendly(e), 'bad'); }
}

/* ---------- your coins (kept in this browser) ---------- */
const coins = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
function saveCoin(c) {
  const list = [c, ...coins().filter(x => x.mint !== c.mint)].slice(0, 30);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* private mode */ }
  fillMine();
}
function fillMine() {
  const sel = $('#mine'), list = coins();
  sel.length = 1;
  for (const c of list) { const o = document.createElement('option'); o.value = c.mint; o.textContent = `${c.symbol} · ${c.name} · ${L.short(c.mint)}`; sel.append(o); }
  sel.hidden = !list.length;
}

/* ---------- 1. launch ---------- */
async function launch() {
  if (S.busy || !needWallet()) return;
  const name = $('#lName').value.trim(), symbol = $('#lSym').value.trim(), description = $('#lDesc').value.trim();
  const file = $('#lImg').files[0];
  const bad = checkNameTicker(name, symbol) || (file ? '' : 'Choose a picture.');
  if (bad) return log(bad, 'bad');
  const mc0 = Number($('#lMc0').value), mc1 = Number($('#lMc1').value);
  if (!(mc0 > 0) || !(mc1 > mc0 * 1.5)) return log('Graduation market cap has to be well above the starting one (at least 1.5×).', 'bad');
  const authorityOption = Number(document.querySelector('input[name=auth]:checked').value);
  setBusy(true);
  try {
    log('Preparing the picture…');
    const image = await L.prepImage(file);
    log('Sign the upload message in Phantom to store the picture and info…');
    const up = await L.uploadInfo({ provider: S.provider, wallet: S.wallet, api: API, name, symbol, description, image, fetchImpl: T.fetch || fetch });
    log('Picture and info stored.', 'ok', [['Info file', up.uri], ['Picture', up.image]]);
    const b = await L.buildLaunch({ w3: S.w3, d: S.d, conn: S.conn, wallet: S.wallet, name, symbol, uri: up.uri, authorityOption, initialMcap: mc0, migrationMcap: mc1 });
    const onStatus = (s, sg) => log(s, '', sg ? [txLink(sg)] : []);
    let sig;
    try {
      sig = await L.signAndSend({ w3: S.w3, conn: S.conn, provider: S.provider, wallet: S.wallet, tx: b.tx, signers: b.signers, units: 300_000, onStatus });
    } catch (e) {
      if (!L.tooBig(e)) throw e;
      log('That came back too big for one transaction, so it goes out as two instead. Nothing was sent yet.');
      sig = (await L.sendInParts({ w3: S.w3, conn: S.conn, provider: S.provider, wallet: S.wallet, parts: b.parts, onStatus })).pop();
    }
    const mint = b.mint.toBase58();
    log(`Launched $${symbol}. Coin address: ${mint}`, 'ok', [txLink(sig), ...coinLinks(mint)]);
    saveCoin({ mint, name, symbol, t: Date.now() });
    $('#eMint').value = mint;
    await loadCoin();
  } catch (e) { log(friendly(e), 'bad'); console.error(e); }
  finally { setBusy(false); refreshBalance(); }
}

/* ---------- 2. change ---------- */
function renderCurrent() {
  const c = S.cur, box = $('#current');
  if (!c) { box.hidden = true; return; }
  box.hidden = false;
  $('#cName').textContent = c.name || '(no name)';
  $('#cSym').textContent = c.symbol ? '$' + c.symbol : '';
  $('#cImg').src = S.curImage || BLANK;
  const p = $('#cAuth');
  p.textContent = '';
  const add = (text, cls) => { const s = document.createElement('span'); s.textContent = text; if (cls) s.className = cls; p.append(s); };
  if (!c.isMutable) add('Locked for good. Nobody can change this coin.', 'no');
  else if (S.wallet && c.updateAuthority.equals(S.wallet)) add('Your wallet can change this coin.', 'yes');
  else add(`Only ${L.short(c.updateAuthority)} can change this coin${S.wallet ? '. That isn’t your connected wallet.' : '.'}`, 'no');
}
async function loadCoin() {
  let mint;
  try { mint = new S.w3.PublicKey($('#eMint').value.trim()); } catch { return log('That isn’t a valid coin address.', 'bad'); }
  const wasBusy = S.busy;
  if (!wasBusy) setBusy(true);
  try {
    const c = await L.readCoin(S.w3, S.conn, mint);
    if (!c) { S.cur = null; renderCurrent(); return log('No coin info found at that address. Check it’s the coin’s mint address.', 'bad'); }
    S.cur = { ...c, mintKey: mint }; S.curImage = ''; S.curDesc = '';
    $('#eName').value = c.name; $('#eSym').value = c.symbol;
    $('#eName').dispatchEvent(new Event('input')); $('#eSym').dispatchEvent(new Event('input'));
    renderCurrent();
    try {
      const j = await (T.fetch || fetch)(c.uri, { cache: 'no-store' }).then(r => r.json());
      S.curImage = typeof j.image === 'string' ? j.image : '';
      S.curDesc = typeof j.description === 'string' ? j.description : '';
      $('#eDesc').value = S.curDesc;
      renderCurrent();
    } catch { log('Loaded the coin, but couldn’t read its info file, so choose a picture when you save.'); }
    log(`Loaded $${c.symbol} (${c.name}).`, 'ok', coinLinks(mint.toBase58()));
  } catch (e) { log(friendly(e), 'bad'); }
  finally { if (!wasBusy) setBusy(false); }
}
async function save() {
  if (S.busy || !needWallet()) return;
  const c = S.cur;
  if (!c) return log('Load a coin first.', 'bad');
  if (!c.isMutable) return log('This coin is locked for good. Nobody can change it.', 'bad');
  if (!c.updateAuthority.equals(S.wallet)) return log(`Only ${c.updateAuthority.toBase58()} can change this coin. Connect that wallet.`, 'bad');
  const name = $('#eName').value.trim(), symbol = $('#eSym').value.trim(), description = $('#eDesc').value.trim();
  const file = $('#eImg').files[0];
  const bad = checkNameTicker(name, symbol);
  if (bad) return log(bad, 'bad');
  if (!file && !S.curImage) return log('Choose a picture: the current one couldn’t be read.', 'bad');
  if (!file && name === c.name && symbol === c.symbol && description === S.curDesc) return log('Nothing changed yet.', 'bad');
  setBusy(true);
  try {
    const image = file ? await L.prepImage(file) : null;
    log('Sign the upload message in Phantom to store the new info…');
    const up = await L.uploadInfo({ provider: S.provider, wallet: S.wallet, api: API, name, symbol, description, image, imageUrl: S.curImage, fetchImpl: T.fetch || fetch });
    log('New info stored.', 'ok', [['Info file', up.uri]]);
    const { tx } = await L.buildRename({ w3: S.w3, conn: S.conn, wallet: S.wallet, mint: c.mintKey, name, symbol, uri: up.uri });
    const sig = await L.signAndSend({ w3: S.w3, conn: S.conn, provider: S.provider, wallet: S.wallet, tx, units: 60_000, onStatus: (s, sg) => log(s, '', sg ? [txLink(sg)] : []) });
    const mint = c.mintKey.toBase58();
    log(`Changed to $${symbol} (${name}). Same coin address.`, 'ok', [txLink(sig), ...coinLinks(mint)]);
    saveCoin({ mint, name, symbol, t: Date.now() });
    const links = $('#checkLinks');
    links.textContent = 'Check it on: ';
    for (const [label, href] of coinLinks(mint)) { const a = document.createElement('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = label; links.append(a); }
    links.hidden = false;
    $('#eImg').value = ''; $('#eImg').dispatchEvent(new Event('change'));
    await loadCoin();
  } catch (e) { log(friendly(e), 'bad'); console.error(e); }
  finally { setBusy(false); refreshBalance(); }
}

/* ---------- start ---------- */
counter($('#lName'), $('#lNameN'), 32); counter($('#lSym'), $('#lSymN'), 10);
counter($('#eName'), $('#eNameN'), 32); counter($('#eSym'), $('#eSymN'), 10);
picker($('#lImg'), $('#lPrev'), $('#lPicN'), 'PNG, JPG, WebP or GIF');
picker($('#eImg'), $('#ePrev'), $('#ePicN'), 'Optional. Leave it to keep the current one');
$('#connect').addEventListener('click', () => { if (!S.busy) connect(); });
$('#launchBtn').addEventListener('click', launch);
$('#saveBtn').addEventListener('click', save);
$('#loadBtn').addEventListener('click', () => { if (!S.busy) loadCoin(); });
$('#eMint').addEventListener('keydown', e => { if (e.key === 'Enter' && !S.busy) loadCoin(); });
$('#mine').addEventListener('change', e => { if (e.target.value && !S.busy) { $('#eMint').value = e.target.value; loadCoin(); } });
fillMine();

L.loadLibs().then(({ w3, dbc }) => {
  S.w3 = w3; S.d = dbc;
  S.conn = new w3.Connection(RPC, { commitment: 'confirmed' });
  if (T.onConn) T.onConn(S.conn);
  $('#connect').textContent = 'Connect Phantom';
  setBusy(false);
  const p = provider();
  if (p && p.isConnected && p.publicKey) connect();
}).catch(e => {
  console.error(e);
  $('#connect').textContent = 'Couldn’t load';
  log('Couldn’t load the Solana tools from esm.sh. Check your connection and reload the page.', 'bad');
});
