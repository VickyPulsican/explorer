# Vicky_Pulsican Explorer

Multi-chain explorer at **[explorer.vickypulsican.com](https://explorer.vickypulsican.com)**. Cosmos chains first (LUXA, GenesisL1), more to follow.

- Static site: plain HTML, CSS and JavaScript modules, no build step and no backend.
- Your browser reads chain data straight from public RPC/REST endpoints. Our own endpoints are used first; if one is down or behind, the explorer switches to the next healthy one (see the **Endpoints** page).
- Chains and endpoints live in [`assets/chains.js`](assets/chains.js).

## Status

| Phase | What | State |
|---|---|---|
| 0 | Screen designs | done |
| 1 | App shell, chain picker, endpoint failover, live overview, deploy | **live** |
| 2 | Validators list + validator page (uptime, health, last 50 blocks) | **live** |
| 2 | Blocks list + block detail (signatures, tx hashes), go to height | **live** |
| 2 | Transactions list + tx detail (decoded messages, raw JSON), search by hash | **live** |
| 2 | Account page (balances, delegations, rewards, recent txs), governance (live tally, countdown, our vote), proposal page | **live** |
| 3 | Choose the endpoint by hand (Use this / Back to Auto) | **live** |
| 4 | Upgrade board (countdown, PKT/UTC, checksum steps, history), Delegate with Keplr | **live** |
| 5 | More Cosmos chains: MuCoin (mainnet), Atlas DePIN and Worrell (testnets) | **live** |
| 6 | Launch: website menu, posts, chain-registry | next |
| 4 | Upgrade board, validator health, Keplr delegate | planned |

## Run locally

```bash
python3 -m http.server 8080   # then open http://localhost:8080
```

## Deploy

The server pulls `main` every 5 minutes with [`scripts/deploy.sh`](scripts/deploy.sh) and copies the files to the web folder.
