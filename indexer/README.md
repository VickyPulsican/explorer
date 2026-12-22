# EVM indexer + API

Small indexer for the explorer's EVM chains (first: Redbelly). Python standard library only.

- Reads a **local** node (`https://localhost:8545`), never a public one. The node itself stays private.
- New blocks first; history is filled backwards to block 1 at `--rate` blocks/s (default 15). If the node answers slower than `--slow` seconds, history pauses for a minute. The service runs with `Nice=15`, idle I/O and `CPUQuota=50%`.
- Stores blocks, transactions, address index, ERC-20/721 transfers, token names, daily counts in SQLite.
- `serve` gives a read-only JSON API (`/v1/status`, `/v1/blocks`, `/v1/block/N`, `/v1/txs`, `/v1/tx/HASH`, `/v1/address/ADDR` (+ `/tokens`, `/transfers`), `/v1/tokens`, `/v1/token/ADDR`, `/v1/daily`). Live balances come from the node through a fixed list of read calls, cached; there is no general RPC pass-through. Per-IP rate limit (`--rps`).

## Install (one chain)

```bash
useradd --system --no-create-home --shell /usr/sbin/nologin evmidx
install -d -o evmidx -g evmidx /data/evm-indexer
install -d /opt/evm-indexer /etc/evm-indexer
install -m 755 evm_indexer.py /opt/evm-indexer/
install -m 644 evm-indexer@.service evm-api@.service /etc/systemd/system/
printf 'RPC=https://localhost:8545\nRATE=15\nPORT=8790\n' > /etc/evm-indexer/redbelly.env
systemctl daemon-reload && systemctl enable --now evm-indexer@redbelly evm-api@redbelly
journalctl -u evm-indexer@redbelly -f
```

Then an Apache vhost with TLS that proxies `/v1/` to `127.0.0.1:8790`.
