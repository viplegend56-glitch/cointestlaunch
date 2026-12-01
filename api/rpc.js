/* Passes the page's Solana requests to an RPC server, so an RPC key (if you use one) stays in Vercel.
   RPC_URL is optional; without it this uses the free publicnode endpoint. Only the calls the page needs are allowed. */
const ALLOWED = new Set([
  'getAccountInfo', 'getMultipleAccounts', 'getLatestBlockhash', 'getBalance', 'getMinimumBalanceForRentExemption',
  'sendTransaction', 'simulateTransaction', 'getSignatureStatuses', 'getSlot', 'getBlockHeight', 'getFeeForMessage',
  'getTokenSupply', 'getTokenAccountBalance', 'getEpochInfo', 'getVersion', 'getGenesisHash', 'isBlockhashValid',
  'getRecentPrioritizationFees',
]);

module.exports = async (req, res) => {
  const reply = (status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  if (req.method !== 'POST') return reply(405, { error: 'Use POST.' });
  let body = req.body;
  try { if (typeof body === 'string') body = JSON.parse(body); } catch { return reply(400, { error: 'Bad request.' }); }
  const calls = Array.isArray(body) ? body : [body];
  if (!calls.length || calls.length > 20 || calls.some(c => !c || !ALLOWED.has(c.method))) return reply(400, { jsonrpc: '2.0', id: null, error: { code: -32601, message: 'That call isn’t allowed here.' } });
  try {
    const r = await fetch(process.env.RPC_URL || 'https://solana-rpc.publicnode.com', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    reply(r.status, await r.text());
  } catch {
    reply(502, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Couldn’t reach the Solana RPC. Try again in a moment.' } });
  }
};
