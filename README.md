# Vicky_Pulsican Explorer

Multi-chain explorer at **[explorer.vickypulsican.com](https://explorer.vickypulsican.com)**. Cosmos chains first (LUXA, GenesisL1), more to follow.

- Static site: plain HTML, CSS and JavaScript modules, no build step and no backend.
- Your browser reads chain data straight from public RPC/REST endpoints. Our own endpoints are used first; if one is down or behind, the explorer switches to the next healthy one (see the **Endpoints** page).
- Chains and endpoints live in [`assets/chains.js`](assets/chains.js).

## Status: v1.0 (locked 19 Dec 2026)

| Area | What is live |
|---|---|
| Chains | LUXA, GenesisL1, MuCoin (mainnets) · Atlas DePIN, Worrell (testnets) |
| Pages | Home (all chains), overview (market price, missed blocks, parameters, node info), blocks, transactions, accounts, validators + validator page, governance + proposal page, upgrade board, endpoints |
| Endpoints | Ours first, official and community fallbacks, automatic failover, manual choice per chain |
| Delegation | Delegate with Keplr (LUXA) |
| Look | Same design and crimson brand colour as vickypulsican.com |

Next: launch posts (X, Discord), listing in the cosmos chain-registry, more chains.

## Run locally

```bash
python3 -m http.server 8080   # then open http://localhost:8080
```

## Deploy

The server pulls `main` every 5 minutes with [`scripts/deploy.sh`](scripts/deploy.sh) and copies the files to the web folder.
