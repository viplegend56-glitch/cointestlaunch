# Launch & rename test

One page that launches a coin on Meteora's bonding curve with its info left editable, then changes that coin's name, ticker and picture. The coin's address and everyone's balances stay the same.

- **Launch:** a Meteora DBC config plus a pool, in one transaction. Your wallet pays, collects the 1% trading fee and is the creator. Costs about 0.03 SOL.
- **Change:** a Metaplex metadata update signed by the wallet that holds the edit rights. Costs a network fee only.
- **Picture and info files** are stored in this repo on a branch called `meta`, and linked through jsDelivr, pinned to the commit.

## Setup (once)

1. Make a new **public** GitHub repo and upload everything in this zip. Keep the `api` folder as a folder.
2. Make a GitHub token: GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token. Give it only this repo, with **Contents: Read and write**.
3. In Vercel, use **Add New → Project** and import the repo. Before deploying, add these Environment Variables:
   - `GITHUB_TOKEN`: the token from step 2
   - `ALLOWED_WALLETS`: the wallet address you'll test with. Separate more than one with commas. Only these wallets can upload pictures.
   - `RPC_URL` (optional): your own Solana RPC link, for example from Helius. Without it, the page uses the free publicnode RPC.
4. Deploy, then open the `.vercel.app` link in Chrome with Phantom.

If you change an environment variable later, redeploy so it takes effect.

## Testing

1. Use a fresh Phantom wallet with about 0.1 SOL in it.
2. **Launch a coin:** fill in the name, ticker and picture, then click Launch. Phantom asks twice: first to sign the upload message, then for the launch.
3. **Change a coin:** the new coin loads by itself. Change the name, ticker or picture, then click Save. Phantom asks twice again.
4. Use the links to check Solscan, DexScreener, Jupiter and GMGN, and paste the coin address into Axiom. Note which apps show the new name, ticker and picture, and how fast.

"Who can change it later" sets the coin's edit rights. **The creator** gives them to your wallet. **The launchpad's fee wallet** gives them to the fee wallet, which in this test is also your wallet.

## Files

- `index.html`, `app.js`: the page
- `lib.js`: the Solana part (launch, rename, reading coin info, upload signing)
- `api/meta.js`: stores the picture and info file. It checks the wallet's signature and `ALLOWED_WALLETS` first.
- `api/rpc.js`: passes the page's Solana requests to the RPC, so an RPC key stays in Vercel
- `vercel.json`: stops Vercel from deploying the `meta` branch every time a file is stored

The Solana libraries load in the browser from esm.sh: `@solana/web3.js` 1.99.0 and `@meteora-ag/dynamic-bonding-curve-sdk` 2.0.1.
