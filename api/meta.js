/* Stores a coin's picture and info file in this GitHub repo (on a branch called "meta", which Vercel is told not to
   deploy) and returns a permanent link to each through jsDelivr, pinned to the commit.
   Only wallets listed in ALLOWED_WALLETS can upload: the page has the wallet sign the exact upload first.
   Environment variables (set in Vercel, never in the page):
     GITHUB_TOKEN     a GitHub token with Contents: Read and write on this repo
     ALLOWED_WALLETS  wallet addresses allowed to upload, separated by commas
     GITHUB_REPO      optional, "owner/name"; Vercel fills this in by itself when the repo is linked */
const crypto = require('crypto');

const BRANCH = 'meta';
const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function b58decode(s) {
  let n = 0n;
  for (const ch of s) { const i = B58.indexOf(ch); if (i < 0) throw new HttpError(400, 'That wallet address isn’t valid.'); n = n * 58n + BigInt(i); }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 255n)); n >>= 8n; }
  for (const ch of s) { if (ch === '1') bytes.unshift(0); else break; }
  return Buffer.from(bytes);
}

function verifyWallet(wallet, message, sigB64) {
  const raw = b58decode(wallet);
  if (raw.length !== 32) throw new HttpError(400, 'That wallet address isn’t valid.');
  const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]), format: 'der', type: 'spki' });
  const sig = Buffer.from(String(sigB64 || ''), 'base64');
  if (sig.length !== 64 || !crypto.verify(null, Buffer.from(message, 'utf8'), key, sig)) throw new HttpError(401, 'The wallet signature didn’t check out. Try again.');
}

function repo() {
  const r = process.env.GITHUB_REPO || (process.env.VERCEL_GIT_REPO_OWNER && process.env.VERCEL_GIT_REPO_SLUG ? `${process.env.VERCEL_GIT_REPO_OWNER}/${process.env.VERCEL_GIT_REPO_SLUG}` : '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(r)) throw new HttpError(503, 'Couldn’t tell which GitHub repo to use. Add GITHUB_REPO (owner/name) in Vercel, then redeploy.');
  return r;
}

async function gh(path, opts = {}) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new HttpError(503, 'Storage isn’t set up yet. Add GITHUB_TOKEN in Vercel (Contents: Read and write on this repo), then redeploy.');
  const r = await fetch('https://api.github.com' + path, {
    ...opts,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'coin-launch-test', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, j };
}

async function ensureBranch(r) {
  const has = await gh(`/repos/${r}/git/ref/heads/${BRANCH}`);
  if (has.ok) return;
  const info = await gh(`/repos/${r}`);
  if (!info.ok) throw new HttpError(503, info.status === 404 || info.status === 401 ? 'GitHub didn’t accept the token for this repo. Check GITHUB_TOKEN and GITHUB_REPO.' : `GitHub error (${info.status}).`);
  if (info.j.private) throw new HttpError(503, 'Make this GitHub repo public. Coin pictures are served from it, and private repos can’t be.');
  const head = await gh(`/repos/${r}/git/ref/heads/${info.j.default_branch}`);
  if (!head.ok) throw new HttpError(503, `Couldn’t read the repo’s main branch (${head.status}).`);
  const made = await gh(`/repos/${r}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${BRANCH}`, sha: head.j.object.sha }) });
  if (!made.ok && made.status !== 422) throw new HttpError(503, `Couldn’t create the "${BRANCH}" branch (${made.status}).`);
}

async function putFile(r, path, base64, message) {
  const res = await gh(`/repos/${r}/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message, content: base64, branch: BRANCH }) });
  if (!res.ok) throw new HttpError(503, res.status === 403 || res.status === 404 ? 'GitHub refused the upload. The token needs Contents: Read and write on this repo.' : `GitHub upload failed (${res.status}).`);
  return `https://cdn.jsdelivr.net/gh/${r}@${res.j.commit.sha}/${path}`;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

module.exports = async (req, res) => {
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'Use POST.');
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const payloadStr = String(body.payload || '');
    if (!payloadStr || payloadStr.length > 4_200_000) throw new HttpError(413, 'That upload is too big. Use a smaller picture.');
    let p;
    try { p = JSON.parse(payloadStr); } catch { throw new HttpError(400, 'The upload wasn’t readable.'); }

    // who is uploading
    const allowed = String(process.env.ALLOWED_WALLETS || '').split(/[\s,]+/).filter(Boolean);
    if (!allowed.length) throw new HttpError(503, 'Uploads are off until you add ALLOWED_WALLETS in Vercel (your wallet address), then redeploy.');
    const wallet = String(p.wallet || '');
    if (Math.abs(Date.now() - Number(p.ts || 0)) > 10 * 60 * 1000) throw new HttpError(401, 'That signed upload is too old. Try again.');
    const hash = crypto.createHash('sha256').update(payloadStr, 'utf8').digest('hex');
    verifyWallet(wallet, 'Upload coin info\n' + hash, body.signature);
    if (!allowed.includes(wallet)) throw new HttpError(403, `This wallet isn’t allowed to upload. Add ${wallet} to ALLOWED_WALLETS in Vercel, then redeploy.`);

    // what is being uploaded
    const name = String(p.name || '').trim(), symbol = String(p.symbol || '').trim(), description = String(p.description || '').slice(0, 1000);
    if (!name || Buffer.byteLength(name) > 32) throw new HttpError(400, 'The name needs 1 to 32 characters.');
    if (!symbol || Buffer.byteLength(symbol) > 10) throw new HttpError(400, 'The ticker needs 1 to 10 characters.');

    const r = repo();
    await ensureBranch(r);
    const id = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    let image;
    if (p.image) {
      const ext = TYPES[p.imageType];
      if (!ext) throw new HttpError(400, 'Use a PNG, JPG, WebP or GIF picture.');
      const bytes = Buffer.from(String(p.image), 'base64');
      if (!bytes.length || bytes.length > 3_000_000) throw new HttpError(413, 'The picture has to be under 3 MB.');
      image = await putFile(r, `coins/${id}.${ext}`, bytes.toString('base64'), `Picture for ${symbol}`);
    } else {
      image = String(p.imageUrl || '');
      if (!/^https:\/\/\S{8,300}$/.test(image)) throw new HttpError(400, 'Choose a picture.');
    }
    const info = { name, symbol, description, image };
    const uri = await putFile(r, `coins/${id}.json`, Buffer.from(JSON.stringify(info, null, 2)).toString('base64'), `Info for ${symbol}`);
    if (Buffer.byteLength(uri) > 200) throw new HttpError(500, 'The info link came out longer than 200 characters. Use a shorter repo name.');
    send(res, 200, { uri, image });
  } catch (e) {
    send(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong on the server.' });
    if (!e.status) console.error(e);
  }
};
