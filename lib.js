/* The Solana side of the launch + rename test page. Nothing secret lives here: every transaction is signed by the
   connected wallet, and the picture/info upload is signed by that wallet too.
   Launch: Meteora Dynamic Bonding Curve (DBC), config + pool in one transaction, with the coin's info left editable.
   Rename: Metaplex Token Metadata "Update Metadata Accounts v2", sent by the wallet that holds the update authority. */

export const W3_URL = 'https://esm.sh/@solana/web3.js@1.99.0';
export const DBC_URL = 'https://esm.sh/@meteora-ag/dynamic-bonding-curve-sdk@2.0.1?deps=@solana/web3.js@1.99.0';
export const WSOL = 'So11111111111111111111111111111111111111112';
export const MPL_ID = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';
export const LIMITS = { name: 32, symbol: 10, uri: 200 };

let libsP = null;
export function loadLibs() {
  if (!libsP) libsP = Promise.all([import(W3_URL), import(DBC_URL)]).then(([w3, dbc]) => ({ w3, dbc }));
  return libsP;
}

/* ---------- small byte helpers ---------- */
const te = new TextEncoder();
export const byteLen = s => te.encode(s).length;
function cat(...parts) { const n = parts.reduce((a, p) => a + p.length, 0); const o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; }
function bstr(s) { const b = te.encode(s); const o = new Uint8Array(4 + b.length); new DataView(o.buffer).setUint32(0, b.length, true); o.set(b, 4); return o; }
function u16(n) { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n, true); return b; }
function u32(n) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; }
function u64(n) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); return b; }
export function b64(bytes) { let s = ''; const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }
export async function sha256hex(str) {
  if (!globalThis.crypto || !crypto.subtle) throw new Error('Open this page over https (your vercel.app link), not a plain http address.');
  const h = await crypto.subtle.digest('SHA-256', te.encode(str)); return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join(''); }
export const short = pk => { const s = String(pk); return s.slice(0, 4) + '…' + s.slice(-4); };

/* ---------- coin info (Metaplex metadata) ---------- */
export function metadataPda(w3, mint) {
  const id = new w3.PublicKey(MPL_ID);
  return w3.PublicKey.findProgramAddressSync([te.encode('metadata'), id.toBytes(), new w3.PublicKey(mint).toBytes()], id)[0];
}

export function decodeMetadata(w3, data) {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 0;
  const u8 = () => b[o++];
  const pk = () => { const p = new w3.PublicKey(b.slice(o, o + 32)); o += 32; return p; };
  const str = () => { const n = dv.getUint32(o, true); o += 4; const s = new TextDecoder().decode(b.slice(o, o + n)).replace(/\0+$/, ''); o += n; return s; };
  const key = u8(), updateAuthority = pk(), mint = pk();
  const name = str(), symbol = str(), uri = str();
  const sellerFeeBps = dv.getUint16(o, true); o += 2;
  let creators = null;
  if (u8()) { const n = dv.getUint32(o, true); o += 4; creators = []; for (let i = 0; i < n; i++) creators.push({ address: pk(), verified: u8() === 1, share: u8() }); }
  const primarySale = u8() === 1, isMutable = u8() === 1;
  let collection = null, uses = null;
  try {
    if (u8()) o += 1;                                   // edition nonce
    if (u8()) o += 1;                                   // token standard
    if (u8()) collection = { verified: u8() === 1, key: pk() };
    if (u8()) { uses = { useMethod: u8(), remaining: dv.getBigUint64(o, true), total: dv.getBigUint64(o + 8, true) }; o += 16; }
  } catch { /* older accounts can end early */ }
  return { key, updateAuthority, mint, name, symbol, uri, sellerFeeBps, creators, primarySale, isMutable, collection, uses };
}

export async function readCoin(w3, conn, mint) {
  const pda = metadataPda(w3, mint);
  const info = await conn.getAccountInfo(pda);
  if (!info) return null;
  return { pda, ...decodeMetadata(w3, info.data) };
}

/* Update Metadata Accounts v2 (instruction 15). Keeps the royalty, creators, collection and uses exactly as they are,
   and leaves the update authority, primary-sale flag and mutability unchanged. */
export function renameIx(w3, { metadata, authority, current, name, symbol, uri }) {
  const parts = [Uint8Array.of(15), Uint8Array.of(1), bstr(name), bstr(symbol), bstr(uri), u16(current.sellerFeeBps || 0)];
  if (current.creators && current.creators.length) {
    parts.push(Uint8Array.of(1), u32(current.creators.length));
    for (const c of current.creators) parts.push(c.address.toBytes(), Uint8Array.of(c.verified ? 1 : 0, c.share));
  } else parts.push(Uint8Array.of(0));
  if (current.collection) parts.push(Uint8Array.of(1, current.collection.verified ? 1 : 0), current.collection.key.toBytes());
  else parts.push(Uint8Array.of(0));
  if (current.uses) parts.push(Uint8Array.of(1, current.uses.useMethod), u64(current.uses.remaining), u64(current.uses.total));
  else parts.push(Uint8Array.of(0));
  parts.push(Uint8Array.of(0), Uint8Array.of(0), Uint8Array.of(0));
  return new w3.TransactionInstruction({
    programId: new w3.PublicKey(MPL_ID),
    keys: [{ pubkey: metadata, isSigner: false, isWritable: true }, { pubkey: authority, isSigner: true, isWritable: false }],
    data: cat(...parts),
  });
}

export async function buildRename({ w3, conn, wallet, mint, name, symbol, uri }) {
  const cur = await readCoin(w3, conn, mint);
  if (!cur) throw new Error('No coin info found at that address. Check it’s the coin’s mint address.');
  if (!cur.isMutable) throw new Error('This coin’s info is locked for good (immutable), so nobody can change it.');
  if (!cur.updateAuthority.equals(wallet)) throw new Error(`Only ${short(cur.updateAuthority)} can change this coin. Connect that wallet.`);
  const tx = new w3.Transaction().add(renameIx(w3, { metadata: cur.pda, authority: wallet, current: cur, name, symbol, uri }));
  return { tx, current: cur };
}

/* ---------- launch on Meteora ---------- */
export function buildCurve(d, { authorityOption = 0, initialMcap = 30, migrationMcap = 540 }) {
  return d.buildCurveWithMarketCap({
    token: {
      tokenType: d.TokenType.SPLToken,                    // regular token: its info lives in Metaplex metadata
      tokenBaseDecimal: d.TokenDecimal.SIX,
      tokenQuoteDecimal: d.TokenDecimal.NINE,
      tokenAuthorityOption: authorityOption,              // 0 creator can edit, 2 launchpad (fee wallet) can edit
      totalTokenSupply: 1_000_000_000,
      leftover: 0,
    },
    fee: {
      baseFeeParams: { baseFeeMode: d.BaseFeeMode.FeeSchedulerLinear, feeSchedulerParam: { startingFeeBps: 100, endingFeeBps: 100, numberOfPeriod: 0, totalDuration: 0 } },
      dynamicFeeEnabled: false,
      collectFeeMode: d.CollectFeeMode.QuoteToken,
      creatorTradingFeePercentage: 0,
      poolCreationFee: 0,
      enableFirstSwapWithMinFee: false,
    },
    migration: {
      migrationOption: d.MigrationOption.MET_DAMM_V2,
      migrationFeeOption: d.MigrationFeeOption.FixedBps100,
      migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
    },
    liquidityDistribution: {
      partnerPermanentLockedLiquidityPercentage: 50, partnerLiquidityPercentage: 0,
      creatorPermanentLockedLiquidityPercentage: 50, creatorLiquidityPercentage: 0,
    },
    lockedVesting: { totalLockedVestingAmount: 0, numberOfVestingPeriod: 0, cliffUnlockAmount: 0, totalVestingDuration: 0, cliffDurationFromMigrationTime: 0 },
    activationType: d.ActivationType.Timestamp,
    initialMarketCap: initialMcap,
    migrationMarketCap: migrationMcap,
  });
}

/* One transaction: a fresh config (the curve settings, fees going to the wallet) plus the coin and its pool.
   The wallet is the payer, the fee wallet and the creator. */
export async function buildLaunch({ w3, d, conn, wallet, name, symbol, uri, authorityOption, initialMcap, migrationMcap }) {
  const curve = buildCurve(d, { authorityOption, initialMcap, migrationMcap });
  const client = new d.DynamicBondingCurveClient(conn, 'confirmed');
  const config = w3.Keypair.generate(), baseMint = w3.Keypair.generate();
  const quote = new w3.PublicKey(WSOL);
  const tx = await client.partner.createConfigAndPool({
    ...curve, config: config.publicKey, feeClaimer: wallet, leftoverReceiver: wallet, quoteMint: quote, payer: wallet,
    preCreatePoolParam: { name, symbol, uri, poolCreator: wallet, baseMint: baseMint.publicKey },
  });
  let pool = null;
  try { pool = d.deriveDbcPoolAddress(quote, baseMint.publicKey, config.publicKey); } catch { /* only used for the log */ }
  // keep the two instructions apart too, in case the pair has to go out as two transactions (see sendInParts)
  const all = [...tx.instructions], poolIx = all.pop();
  return { tx, signers: [config, baseMint], mint: baseMint.publicKey, config: config.publicKey, pool,
    parts: [{ ixs: all, signers: [config], units: 120_000 }, { ixs: [poolIx], signers: [baseMint], units: 250_000 }] };
}

/* ---------- sign with the wallet, then any extra keys, then send ---------- */
export async function signAndSend({ w3, conn, provider, wallet, tx, signers = [], units = 200_000, microLamports = 200_000, onStatus = () => {} }) {
  tx.instructions.unshift(
    w3.ComputeBudgetProgram.setComputeUnitLimit({ units }),
    w3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports }),
  );
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
  tx.feePayer = wallet;
  tx.recentBlockhash = blockhash;
  onStatus('Approve it in Phantom…');
  const fromWallet = await provider.signTransaction(tx);
  // Re-read it with our own library (the wallet may hand back its own Transaction class), then add the extra signatures
  const signed = w3.Transaction.from(fromWallet.serialize({ requireAllSignatures: false, verifySignatures: false }));
  if (signers.length) signed.partialSign(...signers);
  const raw = signed.serialize();
  onStatus('Sending…');
  const sig = await conn.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 5 });
  onStatus('Waiting for the network to confirm…', sig);
  await waitFor(conn, sig, raw, lastValidBlockHeight);
  return sig;
}

/* Fallback for a launch that comes back from the wallet too big for one transaction (a wallet can add its own
   safety instructions): the same instructions as separate transactions, approved together in Phantom, sent in order. */
export const tooBig = e => /too large|overrun|exceeds|1232/i.test(String(e && (e.message || e)));
export async function sendInParts({ w3, conn, provider, wallet, parts, microLamports = 200_000, onStatus = () => {} }) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
  const txs = parts.map(p => {
    const t = new w3.Transaction().add(w3.ComputeBudgetProgram.setComputeUnitLimit({ units: p.units }), w3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports }), ...p.ixs);
    t.feePayer = wallet; t.recentBlockhash = blockhash;
    return t;
  });
  onStatus(`Approve the ${txs.length} transactions in Phantom…`);
  const fromWallet = provider.signAllTransactions ? await provider.signAllTransactions(txs) : await Promise.all(txs.map(t => provider.signTransaction(t)));
  const sigs = [];
  for (let i = 0; i < fromWallet.length; i++) {
    const signed = w3.Transaction.from(fromWallet[i].serialize({ requireAllSignatures: false, verifySignatures: false }));
    if (parts[i].signers.length) signed.partialSign(...parts[i].signers);
    const raw = signed.serialize();
    onStatus(`Sending ${i + 1} of ${fromWallet.length}…`);
    const sig = await conn.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 5 });
    onStatus('Waiting for the network to confirm…', sig);
    await waitFor(conn, sig, raw, lastValidBlockHeight);
    sigs.push(sig);
  }
  return sigs;
}

async function waitFor(conn, sig, raw, lastValidBlockHeight) {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < 60; i++) {
    await sleep(2000);
    const st = (await conn.getSignatureStatuses([sig])).value[0];
    if (st && st.err) throw new Error('The transaction failed on-chain: ' + JSON.stringify(st.err));
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return;
    if (i % 3 === 2) {
      const h = await conn.getBlockHeight('confirmed').catch(() => 0);
      if (h > lastValidBlockHeight) throw new Error('The transaction expired before it landed. Nothing was spent; try again.');
      conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
    }
  }
  throw new Error('Still not confirmed after 2 minutes. Check the transaction link before trying again.');
}

/* ---------- picture + info upload (stored by /api/meta in the GitHub repo, signed by the wallet) ---------- */
export async function prepImage(file) {
  const ok = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  if (!ok.includes(file.type)) throw new Error('Use a PNG, JPG, WebP or GIF picture.');
  const toB64 = async blob => b64(new Uint8Array(await blob.arrayBuffer()));
  if (file.type === 'image/gif') {                       // keep animation: upload as is
    if (file.size > 2_500_000) throw new Error('That GIF is over 2.5 MB. Use a smaller one.');
    return { mime: 'image/gif', base64: await toB64(file) };
  }
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, 1000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * s)); c.height = Math.max(1, Math.round(bmp.height * s));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  let mime = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  let blob = await new Promise(r => c.toBlob(r, mime, 0.9));
  if (blob.size > 2_500_000) { mime = 'image/jpeg'; blob = await new Promise(r => c.toBlob(r, mime, 0.85)); }
  return { mime, base64: await toB64(blob) };
}

export async function uploadInfo({ provider, wallet, api = '/api/meta', name, symbol, description, image, imageUrl, fetchImpl = fetch }) {
  const payload = JSON.stringify({
    wallet: wallet.toBase58(), ts: Date.now(), name, symbol, description: description || '',
    ...(image ? { image: image.base64, imageType: image.mime } : { imageUrl: imageUrl || '' }),
  });
  const message = 'Upload coin info\n' + await sha256hex(payload);
  const signedMsg = await provider.signMessage(te.encode(message), 'utf8');
  const sig = signedMsg && signedMsg.signature ? signedMsg.signature : signedMsg;
  const r = await fetchImpl(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payload, signature: b64(sig) }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Upload failed (${r.status}).`);
  if (!j.uri || byteLen(j.uri) > LIMITS.uri) throw new Error('The upload came back without a usable link.');
  return j;
}
