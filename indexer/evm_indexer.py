#!/usr/bin/env python3
"""EVM indexer + read-only API for the Vicky_Pulsican explorer (first used for Redbelly).

Reads blocks from a LOCAL node (never a public one), stores what an explorer needs in SQLite,
and serves it as a small JSON API. Python 3.8+ standard library only.

  index   follow the chain head and fill history backwards to block 1, gently
  serve   JSON API (bind to 127.0.0.1 and put Apache/nginx with TLS in front)

Load on the node is kept low on purpose (the node may be a governor/validator):
  - new blocks are indexed first; history only with what is left of --rate (blocks per second)
  - if the node answers slowly (> --slow seconds) history filling pauses for a minute
  - run it with nice / a CPU quota (see evm-indexer.service)
"""
import argparse, json, os, signal, sqlite3, ssl, sys, threading, time, urllib.request
from collections import defaultdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS blocks(n INTEGER PRIMARY KEY, hash TEXT, ts INTEGER, miner TEXT, txc INTEGER,
  gas_used INTEGER, gas_limit INTEGER, base_fee TEXT);
CREATE TABLE IF NOT EXISTS txs(hash TEXT PRIMARY KEY, n INTEGER, i INTEGER, ts INTEGER, frm TEXT, too TEXT,
  value TEXT, fee TEXT, gas_used INTEGER, status INTEGER, method TEXT, created TEXT);
CREATE INDEX IF NOT EXISTS txs_n ON txs(n DESC, i DESC);
CREATE TABLE IF NOT EXISTS addr(a TEXT, n INTEGER, i INTEGER, hash TEXT, PRIMARY KEY(a, n, i, hash)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS xfers(hash TEXT, li INTEGER, n INTEGER, ts INTEGER, token TEXT, frm TEXT, too TEXT,
  value TEXT, PRIMARY KEY(hash, li));
CREATE INDEX IF NOT EXISTS xfers_token ON xfers(token, n DESC);
CREATE TABLE IF NOT EXISTS tokens(a TEXT PRIMARY KEY, name TEXT, symbol TEXT, decimals INTEGER, kind TEXT,
  first_n INTEGER, xfers INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS daily(day TEXT PRIMARY KEY, txs INTEGER, blocks INTEGER);
"""

# ---------------------------------------------------------------- node access

def _back_log(meta_get, meta_set, v):
    """keep a sample of the history start every 10 min for 50 h, to show how fast old history is filled"""
    try:
        log = json.loads(meta_get("back_log") or "[]")
    except Exception:
        log = []
    now = int(time.time())
    if log and now - log[-1][0] < 600:
        return
    log = [x for x in log if x[0] > now - 50 * 3600] + [[now, int(v)]]
    meta_set("back_log", json.dumps(log, separators=(",", ":")))


def back_progress(meta):
    """blocks of old history indexed in the last 24 h (or as far back as the samples go) and a finish estimate"""
    try:
        log = json.loads(meta.get("back_log") or "[]")
    except Exception:
        log = []
    back = int(meta.get("back") or 0)
    if not log:
        return {"gain": None, "gain_hours": 0, "eta_days": None}
    now = int(time.time())
    old = [x for x in log if x[0] <= now - 86400]
    ref = old[-1] if old else log[0]
    hours = (now - ref[0]) / 3600
    gain = max(0, ref[1] - back)
    rate = gain / hours if hours > 0 else 0
    return {"gain": gain, "gain_hours": round(hours, 1), "eta_days": round(back / rate / 24, 1) if rate > 0 and back > 1 else None}

class Node:
    def __init__(self, url, timeout=20):
        self.url, self.timeout, self.id = url, timeout, 0
        self.ctx = ssl._create_unverified_context() if urlparse(url).hostname in ("localhost", "127.0.0.1") else None
        self.has_block_receipts = None
        self.lock = threading.Lock()

    def _post(self, payload):
        req = urllib.request.Request(self.url, json.dumps(payload).encode(), {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=self.timeout, context=self.ctx) as r:
            return json.loads(r.read())

    def call(self, method, params=()):
        with self.lock:
            self.id += 1
            i = self.id
        out = self._post({"jsonrpc": "2.0", "id": i, "method": method, "params": list(params)})
        if "error" in out:
            raise RuntimeError(f"{method}: {out['error']}")
        return out["result"]

    def batch(self, calls):
        if not calls:
            return []
        payload = [{"jsonrpc": "2.0", "id": k, "method": m, "params": list(p)} for k, (m, p) in enumerate(calls)]
        out = self._post(payload)
        if isinstance(out, dict):  # some nodes refuse batches
            return [self.call(m, p) for m, p in calls]
        res = {o["id"]: o for o in out}
        vals = []
        for k, (m, _) in enumerate(calls):
            o = res.get(k, {})
            if "error" in o or "result" not in o:
                raise RuntimeError(f"{m}: {o.get('error')}")
            vals.append(o["result"])
        return vals

    def receipts(self, n, hashes):
        if not hashes:
            return []
        if self.has_block_receipts is not False:
            try:
                r = self.call("eth_getBlockReceipts", [hex(n)])
                if r is not None:
                    self.has_block_receipts = True
                    return r
            except Exception:
                if self.has_block_receipts is None:
                    self.has_block_receipts = False
                else:
                    raise
        return self.batch([("eth_getTransactionReceipt", [h]) for h in hashes])


H = lambda x: int(x, 16) if isinstance(x, str) and x.startswith("0x") else int(x or 0)
low = lambda a: (a or "").lower() or None


def abi_string(data):
    """Decode an ABI string or bytes32 return value."""
    try:
        b = bytes.fromhex(data[2:])
        if len(b) == 32:
            return b.rstrip(b"\0").decode("utf-8", "replace")
        off = int.from_bytes(b[:32], "big")
        ln = int.from_bytes(b[off:off + 32], "big")
        return b[off + 32:off + 32 + ln].decode("utf-8", "replace")[:64]
    except Exception:
        return None


def token_meta(node, a):
    calls = [("eth_call", [{"to": a, "data": sel}, "latest"]) for sel in ("0x06fdde03", "0x95d89b41", "0x313ce567")]
    out = []
    for m, p in calls:  # one by one: a failing call must not lose the others
        try:
            out.append(node.call(m, p))
        except Exception:
            out.append(None)
    name = abi_string(out[0]) if out[0] and out[0] != "0x" else None
    sym = abi_string(out[1]) if out[1] and out[1] != "0x" else None
    dec = H(out[2]) if out[2] and out[2] != "0x" and len(out[2]) <= 66 else None
    return name, sym, dec if dec is not None and dec <= 36 else None


# ---------------------------------------------------------------- indexer
class Indexer:
    def __init__(self, args):
        self.a = args
        self.node = guarded(Node(args.rpc))
        self.db = sqlite3.connect(args.db, isolation_level=None, timeout=30)
        self.db.executescript(SCHEMA)
        self.stop = False
        self.pause_until = 0

    def meta(self, k, v=None):
        if v is None:
            r = self.db.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
            return r[0] if r else None
        self.db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (k, str(v)))
        if k == "back":
            _back_log(self.meta, lambda a, b: self.db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (a, str(b))), v)

    def fetch(self, nums):
        """Blocks with full transactions, plus their receipts."""
        blocks = self.node.batch([("eth_getBlockByNumber", [hex(n), True]) for n in nums])
        out = []
        for b in blocks:
            if b is None:
                raise RuntimeError("node returned no block (pruned or not synced?)")
            hashes = [t["hash"] for t in b["transactions"]]
            out.append((b, self.node.receipts(H(b["number"]), hashes)))
        return out

    def store(self, items):
        db = self.db
        new_tokens = set()
        db.execute("BEGIN")
        try:
            for b, recs in items:
                n, ts = H(b["number"]), H(b["timestamp"])
                txs = b["transactions"]
                day = time.strftime("%Y-%m-%d", time.gmtime(ts))
                db.execute("INSERT OR IGNORE INTO blocks VALUES(?,?,?,?,?,?,?,?)",
                           (n, b["hash"], ts, low(b.get("miner")), len(txs), H(b.get("gasUsed")), H(b.get("gasLimit")),
                            str(H(b["baseFeePerGas"])) if b.get("baseFeePerGas") else None))
                fresh = db.execute("SELECT changes()").fetchone()[0]
                rmap = {r["transactionHash"]: r for r in recs if r}
                for t in txs:
                    r = rmap.get(t["hash"], {})
                    gu = H(r.get("gasUsed"))
                    price = H(r.get("effectiveGasPrice") or t.get("gasPrice"))
                    created = low(r.get("contractAddress"))
                    inp = t.get("input") or "0x"
                    method = inp[:10] if len(inp) >= 10 else None
                    db.execute("INSERT OR IGNORE INTO txs VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                               (t["hash"], n, H(t["transactionIndex"]), ts, low(t["from"]), low(t.get("to")),
                                str(H(t.get("value"))), str(gu * price), gu,
                                H(r["status"]) if r.get("status") is not None else None, method, created))
                    i = H(t["transactionIndex"])
                    for a in {low(t["from"]), low(t.get("to")), created} - {None}:
                        db.execute("INSERT OR IGNORE INTO addr VALUES(?,?,?,?)", (a, n, i, t["hash"]))
                    for lg in r.get("logs") or []:
                        tp = lg.get("topics") or []
                        if len(tp) < 3 or tp[0] != TRANSFER:
                            continue
                        tok = low(lg["address"])
                        frm, too = "0x" + tp[1][-40:], "0x" + tp[2][-40:]
                        if len(tp) == 4:
                            val, kind = str(H(tp[3])), "erc721"
                        else:
                            d = lg.get("data") or "0x"
                            val, kind = (str(int(d[2:66], 16)) if len(d) >= 66 else "0"), "erc20"
                        li = H(lg["logIndex"])
                        db.execute("INSERT OR IGNORE INTO xfers VALUES(?,?,?,?,?,?,?,?)",
                                   (t["hash"], li, n, ts, tok, frm, too, val))
                        if db.execute("SELECT changes()").fetchone()[0]:
                            db.execute("INSERT INTO tokens(a,kind,first_n,xfers) VALUES(?,?,?,1) "
                                       "ON CONFLICT(a) DO UPDATE SET xfers=xfers+1, first_n=MIN(first_n,excluded.first_n)",
                                       (tok, kind, n))
                            new_tokens.add(tok)
                        for a in (frm, too):
                            if a != "0x" + "0" * 40:
                                db.execute("INSERT OR IGNORE INTO addr VALUES(?,?,?,?)", (a, n, i, t["hash"]))
                if fresh:
                    db.execute("INSERT INTO daily VALUES(?,?,1) ON CONFLICT(day) DO UPDATE SET "
                               "txs=txs+excluded.txs, blocks=blocks+1", (day, len(txs)))
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise
        for tok in new_tokens:
            if self.db.execute("SELECT symbol IS NULL AND name IS NULL FROM tokens WHERE a=?", (tok,)).fetchone()[0]:
                name, sym, dec = token_meta(self.node, tok)
                self.db.execute("UPDATE tokens SET name=?, symbol=?, decimals=? WHERE a=?", (name, sym, dec, tok))

    def run(self):
        a = self.a
        head = H(self.node.call("eth_blockNumber"))
        if self.meta("chain_id") is None:
            self.meta("chain_id", H(self.node.call("eth_chainId")))
        tip = int(self.meta("tip") or (a.start - 1 if a.start else head - 1))
        back = int(self.meta("back") or tip + 1)  # lowest block indexed (history goes below it)
        self.meta("tip", tip); self.meta("back", back)
        print(f"start: head {head}, tip {tip}, history down to {back}", flush=True)
        last_log = 0
        while not self.stop:
            t0 = time.time()
            try:
                head = H(self.node.call("eth_blockNumber"))
                lat = time.time() - t0
                self.meta("head", head); self.meta("head_seen", int(time.time()))
                if lat > a.slow:
                    self.pause_until = time.time() + 60; self.slow_why = f"eth_blockNumber took {lat:.1f}s"
                # 1) new blocks first
                while tip < head and not self.stop:
                    nums = list(range(tip + 1, min(head, tip + a.chunk) + 1))
                    self.store(self.fetch(nums))
                    tip = nums[-1]; self.meta("tip", tip)
                # 2) history, within the rate budget
                # GovGuard: our validator is on duty and we read from it -> no history now (reading a public RPC: no pause)
                gov = getattr(self.node, "governor", False) is True and urlparse(self.node.local.url).hostname in ("localhost", "127.0.0.1")
                budget = 0 if time.time() < self.pause_until or gov else int(a.rate * a.interval)
                while budget > 0 and back > max(a.floor, 1) and not self.stop:
                    lo = max(back - min(a.chunk, budget), max(a.floor, 1))
                    nums = list(range(lo, back))
                    s = time.time()
                    got = self.fetch(nums)
                    took = time.time() - s  # only the node's answer counts here, not our own disk writes
                    self.store(got)
                    back = lo; self.meta("back", back); budget -= len(nums)
                    if took > a.slow * 2:  # node got slow under our reads: back off
                        self.pause_until = time.time() + 60; self.slow_why = f"history batch took {took:.1f}s"
                        break
                    time.sleep(len(nums) / max(a.rate, 0.1))
                if time.time() - last_log > 300:
                    total = self.db.execute("SELECT COUNT(*) FROM blocks").fetchone()[0]
                    print(f"head {head} tip {tip} history>={back} blocks {total}"
                          f"{' (paused: node slow, ' + getattr(self, 'slow_why', '') + ')' if time.time() < self.pause_until else ''}"
                          f"{' (history paused: our node is a governor)' if gov else ''}", flush=True)
                    last_log = time.time()
            except Exception as e:
                print(f"error: {e}", file=sys.stderr, flush=True)
                time.sleep(15)
            time.sleep(max(0, a.interval - (time.time() - t0)))


# ---------------------------------------------------------------- API
# ---- Redbelly extras: wallet permission, on-chain price, node metrics (all read-only) ----
REGISTRY = "0xdafea492d9c6733ae3d56b7ed1adb60692c98bc5"  # bootstrap registry (on-chain, chain 151)
METRICS_KEEP = ("governor_count", "super_block_index", "network_block", "network_block_time", "executed_txs_successful",
                "executed_txs_failure", "executed_txs_total", "permissions_allowed", "last_block_commit_timestamp")


def registry_addr(S, name):
    data = "0x04433bbc" + "%064x" % 32 + "%064x" % len(name) + name.encode().hex().ljust(64, "0")
    def get():
        r = S.node.call("eth_call", [{"to": REGISTRY, "data": data}, "latest"])
        a = "0x" + r[-40:] if r and len(r) >= 66 else None
        return a if a and int(a, 16) else None
    return S.cached(("reg", name), 3600, get)


def read_metrics(S):
    url = getattr(S, "metrics_url", None)
    if not url:
        return None
    def get():
        with urllib.request.urlopen(url, timeout=2) as f:
            out = {}
            for line in f.read(2_000_000).decode("utf-8", "replace").splitlines():
                if line.startswith("#") or "{" in line:
                    continue
                k, _, v = line.partition(" ")
                if k in METRICS_KEEP:
                    try:
                        out[k] = float(v)
                    except ValueError:
                        pass
            return out
    return S.cached(("metrics",), 15, get)


def day_bounds(db, t0, t1):
    """first and last indexed block with t0 <= ts < t1 (blocks.ts grows with n)"""
    lo_hi = db.execute("SELECT MIN(n), MAX(n) FROM blocks").fetchone()
    if not lo_hi or lo_hi[0] is None:
        return None
    def first_at(t):
        lo, hi = lo_hi
        while lo < hi:
            mid = (lo + hi) // 2
            r = db.execute("SELECT ts FROM blocks WHERE n>=? ORDER BY n LIMIT 1", (mid,)).fetchone()
            if r and r[0] < t:
                lo = mid + 1
            else:
                hi = mid
        return lo
    a, b = first_at(t0), first_at(t1) - 1
    return (a, b) if b >= a else None


# ---- Redbelly node registry (official mainnet contracts, all proxies; read-only eth_call) ----
RB_NETCFG = "0xbf2a2354024774d3184265ac2c8ae73eaba3f43d"   # NetworkConfiguration
RB_STAKING = "0x7b4727c68a6362db9630b13abb4da84e5d76afb7"  # StakingDeposit
RB_RWITHDRAW = "0x13358157f9405af7e0667f161b65485262796c1a"  # RedbellyWithdrawContract
RB_JAILED = "0xd9af5eaed22987e5abb1649996c89b899ce70a7f"   # JailedNodesUpgradeable
RB_TOMB = "0x9b2a8f1912de515364480483a4494ebd29b4944d"     # TombstonedNodesUpgradeable


def _w(h):
    b = h[2:] if h.startswith("0x") else h
    return [b[i:i + 64] for i in range(0, len(b), 64)]


def dec_addrs(h):
    w = _w(h)
    n = int(w[1], 16)
    return ["0x" + x[24:] for x in w[2:2 + n]]


def dec_nodecfg(h, w=None, t0=None):
    if w is None:
        w = _w(h)
        t0 = int(w[0], 16) // 32
    f = lambda i: w[t0 + i]
    def dyn(i):
        s = t0 + int(f(i), 16) // 32
        ln = int(w[s], 16)
        return "".join(w[s + 1:s + 1 + (ln + 31) // 32])[:ln * 2]
    host = bytes.fromhex(dyn(7)).decode("utf-8", "replace")
    return {"registered": int(f(0), 16), "id": int(f(1), 16), "address": "0x" + f(5)[24:], "signer": "0x" + f(6)[24:],
            "host": host, "rpc_port": int(f(2), 16), "consensus_port": int(f(3), 16), "exit": int(f(8), 16), "bls_set": len(dyn(9)) > 0, "identity_set": int(f(10), 16) != 0,
            "owner": "0x" + f(11)[24:], "last_governor": int(f(12), 16)}


def dec_nodecfg_list(h):
    w = _w(h)
    a = int(w[0], 16) // 32
    n = int(w[a], 16)
    return [dec_nodecfg(None, w, a + 1 + int(w[a + 1 + i], 16) // 32) for i in range(n)]


def pad_addr(a):
    return a.lower()[2:].rjust(64, "0")


def ecall(to, data):
    return ("eth_call", [{"to": to, "data": data}, "latest"])


class GovGuard:
    """Keeps a Redbelly validator safe from explorer load. GUARD_ADDR (env) = our node's address. Every 2 minutes the
    governor list is read from the public RPC; while our node is a governor every call goes to the public RPC
    (GUARD_RPC) instead of our node, and the indexer fills no history. If the check fails we assume governor."""
    def __init__(self, local, addr, public_url):
        self.local, self.addr = local, addr.lower()
        self.public = Node(public_url, timeout=20)
        self.governor, self.checked = True, 0
        self.refresh()
        threading.Thread(target=self.loop, daemon=True).start()

    def refresh(self):
        try:
            gov = dec_addrs(self.public.call("eth_call", [{"to": RB_NETCFG, "data": "0xf80b5352"}, "latest"]))
            was, self.governor = self.governor, self.addr in [g.lower() for g in gov]
            if was != self.governor or not self.checked:
                print(f"guard: our node is {'a GOVERNOR - explorer reads the public RPC, history paused' if self.governor else 'not a governor - explorer reads our node'}", flush=True)
        except Exception as e:
            if not self.governor:
                print(f"guard: governor check failed ({e}) - playing safe, using the public RPC", flush=True)
            self.governor = True
        self.checked = time.time()

    def loop(self):
        while True:
            time.sleep(120)
            self.refresh()

    def __getattr__(self, k):
        return getattr(self.public if self.governor else self.local, k)


def guarded(node):
    addr = os.environ.get("GUARD_ADDR", "").strip()
    return GovGuard(node, addr, os.environ.get("GUARD_RPC", "https://governors.mainnet.redbelly.network")) if addr else node


def chunked_batch(node, calls, size=8, pause=0.3):
    """Small batches with back-off: the node enforces an RPC rate limit, and the indexer shares it."""
    out = []
    for i in range(0, len(calls), size):
        for attempt in range(8):
            try:
                out += node.batch(calls[i:i + size])
                break
            except RuntimeError as e:
                if "rate limit" not in str(e) or attempt == 7:
                    raise
                time.sleep(0.5 * (attempt + 1))
        if i + size < len(calls):
            time.sleep(pause)
    return out


def rb_nodes(S):
    def build():
        gov, cand = chunked_batch(S.node, [ecall(RB_NETCFG, "0xf80b5352"), ecall(RB_NETCFG, "0x06a49fce")])
        gov, cand = dec_addrs(gov), dec_addrs(cand)
        allx = gov + [c for c in cand if c not in gov]
        cfg = chunked_batch(S.node, [ecall(RB_NETCFG, "0xa7c29b74" + pad_addr(a)) for a in allx])
        auth = chunked_batch(S.node, [ecall(RB_NETCFG, "0x77fd8b80" + pad_addr(a)) for a in allx])
        extra = chunked_batch(S.node, [ecall(RB_NETCFG, "0x86de71a0"), ecall(RB_NETCFG, "0x381a13c3"), ecall(RB_NETCFG, "0x76abda3c"),
                                       ecall(RB_NETCFG, "0x4af23531"), ecall(RB_JAILED, "0xd8fffd4d"), ecall(RB_TOMB, "0x86b1c2ae")])
        queue = {x: i + 1 for i, x in enumerate(dec_addrs(extra[3]))}
        jailed = dec_nodecfg_list(extra[4])
        tombstoned = dec_nodecfg_list(extra[5])
        ten = chunked_batch(S.node, [ecall(RB_JAILED, "0xd7ea0a75" + pad_addr(j["address"])) for j in jailed]) if jailed else []
        cnt = chunked_batch(S.node, [ecall(RB_JAILED, "0x154c1c64" + pad_addr(j["address"])) for j in jailed]) if jailed else []
        for j, t, k in zip(jailed, ten, cnt):
            tw = _w(t)
            j.update(role="jailed", jailed_at=int(tw[0], 16), days_to_serve=int(tw[1], 16), released_at=int(tw[2], 16),
                     jailings=int(k, 16), redbelly=j["host"].endswith(".mainnet.redbelly.network"), authorized=False)
        for t in tombstoned:
            t.update(role="tombstoned", redbelly=t["host"].endswith(".mainnet.redbelly.network"), authorized=False)
        nodes = []
        gs = set(gov)
        for a, c, au in zip(allx, cfg, auth):
            try:
                d = dec_nodecfg(c)
            except Exception:
                d = {"address": a, "host": "", "id": None}
            d["role"] = "governor" if a in gs else "candidate"
            d["authorized"] = bool(int(au, 16)) if au and au != "0x" else False
            d["redbelly"] = d.get("host", "").endswith(".mainnet.redbelly.network")
            if a in queue:
                d["queue"] = queue[a]
            nodes.append(d)
        return {"governors": len(gov), "candidates": len(allx) - len(gov), "nodes": nodes, "jailed": jailed, "tombstoned": tombstoned,
                "queue_size": len(queue),
                "pay_only_authorized": bool(int(extra[0], 16)), "paid_candidate_limit": int(extra[1], 16),
                "authorized_total": int(extra[2], 16), "at": int(time.time())}
    # stale-while-revalidate: the list takes ~15 s to read (node rate limit), so never make a visitor wait for it
    st = getattr(S, "_rbn", None)
    if st and time.time() - st[0] < 600:
        return st[1]
    if st:
        if not getattr(S, "_rbn_busy", False):
            S._rbn_busy = True
            def bg():
                try:
                    S._rbn = (time.time(), build())
                except Exception as e:
                    print(f"nodes refresh failed: {e}", file=sys.stderr, flush=True)
                finally:
                    S._rbn_busy = False
            threading.Thread(target=bg, daemon=True).start()
        return st[1]
    try:
        r = build()
    except Exception as e:
        print(f"nodes build failed: {e}", file=sys.stderr, flush=True)
        return None
    S._rbn = (time.time(), r)
    return r


def rb_node(S, a):
    def build():
        cfg, au, bal, pend, wa, mn, mx, bonus, split, owed, faulty, jails, allowed = chunked_batch(S.node, [
            ecall(RB_NETCFG, "0xa7c29b74" + pad_addr(a)), ecall(RB_NETCFG, "0x77fd8b80" + pad_addr(a)),
            ecall(RB_STAKING, "0x70a08231" + pad_addr(a)), ecall(RB_STAKING, "0xf3f43703" + pad_addr(a)),
            ecall(RB_STAKING, "0x7f69a534" + pad_addr(a)), ecall(RB_STAKING, "0x375b3c0a"), ecall(RB_STAKING, "0xea1b28e0"),
            ecall(RB_RWITHDRAW, "0xceb09448" + pad_addr(a)), ecall(RB_RWITHDRAW, "0x05692192" + pad_addr(a)),
            ecall(RB_RWITHDRAW, "0xdf18e047" + pad_addr(a)), ecall(RB_JAILED, "0xdb2bed23" + pad_addr(a)),
            ecall(RB_JAILED, "0x154c1c64" + pad_addr(a)), ecall("0xcb385cd90ca6b219798f57b4a7958897e91a9163", "0xbabcc539" + pad_addr(a))])
        d = dec_nodecfg(cfg)
        if not d["id"]:
            return None
        bw, sw, pw = _w(bonus), _w(split), _w(pend)
        d.update(authorized=bool(int(au, 16)), stake=str(int(bal, 16)), min_stake=str(int(mn, 16)), max_stake=str(int(mx, 16)),
                 withdraw_address="0x" + _w(wa)[0][24:], pending_withdrawal=str(int(pw[0], 16)), pending_unlock=int(pw[1], 16),
                 redbelly_bonus=str(int(bw[0], 16)), operator_principal=str(int(bw[1], 16)), sponsored_since=int(bw[2], 16),
                 withdrawable=str(max(0, int(bal, 16) - max(int(bw[0], 16), int(mn, 16)))), exit_to_node=str(int(sw[1], 16)), exit_to_treasury=str(int(sw[2], 16)),
                 owed=str(int(owed, 16)), faulty_downgrades=int(faulty, 16), jailings=int(jails, 16), allowed=bool(int(allowed, 16)))
        g = rb_nodes(S)
        if g:
            me = next((n for n in g["nodes"] if n["address"] == a), None)
            d["role"] = me["role"] if me else ("jailed" if any(j["address"] == a for j in g.get("jailed", [])) else "not in set")
            d["queue"] = me.get("queue") if me else None
            d["queue_size"] = g.get("queue_size")
            d["paid_candidate_limit"] = g.get("paid_candidate_limit")
            d["pay_only_authorized"] = g["pay_only_authorized"]
        return d
    return S.cached(("rbnode", a), 120, build)


# ---- Redbelly: what each node really earns. Every 30 min the stake of every node is recorded; since 15 Dec 2026
# rewards are added to the stake every few minutes, so the stake's growth IS the node's income (deposits and
# withdrawals are recognised and left out). Kept in <db>-stakes.db (30 days).
def stakes_path(dbpath):
    return (dbpath[:-3] if dbpath.endswith(".db") else dbpath) + "-stakes.db"


def stake_worker(S, dbpath, every=1800):
    db = sqlite3.connect(stakes_path(dbpath), timeout=30)
    db.execute("CREATE TABLE IF NOT EXISTS snap(t INTEGER, addr TEXT, role TEXT, stake REAL, bonus REAL, PRIMARY KEY(t, addr))")
    db.commit()
    time.sleep(60)  # let the node list load first
    while True:
        try:
            g = rb_nodes(S)
            if g and g.get("nodes"):
                ns = [n for n in g["nodes"] if n.get("address")]
                calls = []
                for n in ns:
                    calls += [ecall(RB_STAKING, "0x70a08231" + pad_addr(n["address"])), ecall(RB_RWITHDRAW, "0xceb09448" + pad_addr(n["address"]))]
                res = chunked_batch(S.node, calls, size=10, pause=0.5)
                t = int(time.time())
                rows = []
                for i, n in enumerate(ns):
                    bal, bon = res[2 * i], res[2 * i + 1]
                    if not bal:
                        continue
                    rows.append((t, n["address"], n.get("role"), int(bal, 16) / 1e18, (int(_w(bon)[0], 16) / 1e18) if bon else 0.0))
                db.executemany("INSERT OR REPLACE INTO snap VALUES(?,?,?,?,?)", rows)
                db.execute("DELETE FROM snap WHERE t < ?", (t - 30 * 86400,))
                db.commit()
                print(f"stakes: recorded {len(rows)} nodes", flush=True)
        except Exception as e:
            print(f"stake worker: {e}", file=sys.stderr, flush=True)
        time.sleep(every)


def earnings(S, dbpath):
    def build():
        try:
            db = sqlite3.connect(f"file:{stakes_path(dbpath)}?mode=ro", uri=True, timeout=10)
            rows = db.execute("SELECT t, addr, role, stake, bonus FROM snap WHERE t > ? ORDER BY addr, t", (int(time.time()) - 7 * 86400,)).fetchall()
            db.close()
        except Exception:
            rows = []
        g = rb_nodes(S) or {"nodes": []}
        info = {n["address"]: n for n in g["nodes"]}
        by = defaultdict(list)
        for r in rows:
            by[r[1]].append(r)
        now, out = time.time(), []
        first = min((r[0] for r in rows), default=None)
        for a, L in by.items():
            ups = [L[i + 1][3] - L[i][3] for i in range(len(L) - 1) if 0 < L[i + 1][3] - L[i][3]]
            med = sorted(ups)[len(ups) // 2] if ups else 0
            got = hrs = got24 = hrs24 = 0.0
            dep = wd = 0.0
            for x, y in zip(L, L[1:]):
                dt = (y[0] - x[0]) / 3600
                if dt <= 0 or dt > 2:
                    continue
                d = y[3] - x[3]
                if d < 0:
                    wd += -d; continue  # withdrawal: not income
                if med and d > max(50, med * 6):
                    dep += d; continue  # a deposit, not income
                got += d; hrs += dt
                if y[0] > now - 86400:
                    got24 += d; hrs24 += dt
            n, last = info.get(a, {}), L[-1]
            out.append({"address": a, "host": n.get("host", ""), "id": n.get("id"), "role": n.get("role") or last[2],
                        "queue": n.get("queue"), "authorized": n.get("authorized"), "stake": round(last[3], 2), "redbelly_bonus": round(last[4], 2),
                        "self_funded": last[4] == 0, "per_day": round(got / hrs * 24, 4) if hrs >= 2 else None,
                        "earned_24h": round(got24, 4) if hrs24 >= 20 else None, "hours": round(hrs, 1), "deposits": round(dep, 2), "withdrawals": round(wd, 2)})
        cands = sorted(x["per_day"] for x in out if x["role"] == "candidate" and x["per_day"] and x["stake"] < 110_000)
        govs = sorted(x["per_day"] for x in out if x["role"] == "governor" and x["per_day"] and x["stake"] < 110_000)
        mid = lambda v: v[len(v) // 2] if v else None
        return {"since": first, "hours": round((now - first) / 3600, 1) if first else 0, "nodes": out,
                "baseline": {"candidate_100k": mid(cands), "governor_100k": mid(govs)}, "max_counted": 1_000_000}
    return S.cached(("earnings",), 300, build)


class Api(BaseHTTPRequestHandler):
    server_version = "evm-api"
    sys_version = ""

    def log_message(self, *a):
        pass

    def send(self, code, obj, cache=5):
        body = json.dumps(obj, separators=(",", ":")).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", f"public, max-age={cache}")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET")
        self.end_headers()

    def do_GET(self):
        S = self.server
        ip = self.headers.get("X-Forwarded-For", self.client_address[0]).split(",")[0].strip()
        if not S.allow(ip):
            return self.send(429, {"error": "slow down"}, 0)
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        parts = [p for p in u.path.split("/") if p]
        if parts[:1] == ["v1"]:
            parts = parts[1:]
        if not S.busy.acquire(timeout=8):
            return self.send(503, {"error": "busy, try again"}, 0)
        try:
            db = sqlite3.connect(f"file:{S.dbpath}?mode=ro", uri=True, timeout=5)
            db.row_factory = sqlite3.Row
            try:
                code, obj, cache = route(S, db, parts, q)
            finally:
                db.close()
            self.send(code, obj, cache)
        except ValueError as e:
            self.send(400, {"error": str(e)}, 0)
        except Exception as e:
            self.send(500, {"error": "internal"}, 0)
            print(f"api error {self.path}: {e}", file=sys.stderr, flush=True)
        finally:
            S.busy.release()


def lim(q, d=25, m=100):
    return max(1, min(int(q.get("limit", d)), m))


def is_addr(s):
    return len(s) == 42 and s.startswith("0x") and all(c in "0123456789abcdefABCDEF" for c in s[2:])


def is_hash(s):
    return len(s) == 66 and s.startswith("0x") and all(c in "0123456789abcdefABCDEF" for c in s[2:])


def rows(cur):
    return [dict(r) for r in cur.fetchall()]


def route(S, db, p, q):
    meta = dict(db.execute("SELECT k, v FROM meta").fetchall())
    if p == ["status"]:
        tip, back, head = int(meta.get("tip", 0)), int(meta.get("back", 0)), int(meta.get("head", 0))
        last = db.execute("SELECT n, ts FROM blocks WHERE n<=? ORDER BY n DESC LIMIT 100", (tip,)).fetchall()
        bt = (last[0][1] - last[-1][1]) / (last[0][0] - last[-1][0]) if len(last) > 1 and last[0][0] != last[-1][0] else None
        txs = db.execute("SELECT COALESCE(SUM(txs),0) FROM daily").fetchone()[0]
        day = db.execute("SELECT txs FROM daily ORDER BY day DESC LIMIT 1 OFFSET 1").fetchone()
        return 200, {"chain_id": int(meta.get("chain_id", 0)), "head": head, "tip": tip, "history_from": back, "guard": (None if not hasattr(S.node, "addr") else ("governor" if S.node.governor else "normal")),
                     "history_pct": round(100 * (tip - back + 1) / max(tip, 1), 2), "block_time": bt, "history_progress": back_progress(meta),
                     "txs_indexed": txs, "txs_yesterday": day[0] if day else None,
                     "addresses": None, "tokens": db.execute("SELECT COUNT(*) FROM tokens").fetchone()[0],
                     "node_seen": int(meta.get("head_seen", 0)), "now": int(time.time())}, 3
    if p == ["blocks"]:
        before = int(q.get("before", 1 << 62))
        if q.get("nonempty"):
            r = db.execute("SELECT * FROM blocks WHERE n<? AND txc>0 ORDER BY n DESC LIMIT ?", (before, lim(q)))
        else:
            r = db.execute("SELECT * FROM blocks WHERE n<? ORDER BY n DESC LIMIT ?", (before, lim(q)))
        return 200, {"blocks": rows(r)}, 3
    if p[:1] == ["block"] and len(p) == 2:
        key = p[1]
        b = db.execute("SELECT * FROM blocks WHERE hash=?" if is_hash(key) else "SELECT * FROM blocks WHERE n=?",
                       (key.lower() if is_hash(key) else int(key),)).fetchone()
        if not b:
            return 404, {"error": "block not indexed"}, 5
        t = db.execute("SELECT * FROM txs WHERE n=? ORDER BY i", (b["n"],))
        return 200, {"block": dict(b), "txs": rows(t)}, 60
    if p == ["txs"]:
        bn, bi = map(int, q["before"].split(":")) if ":" in q.get("before", "") else (int(q.get("before", 1 << 62)), 0)
        r = db.execute("SELECT * FROM txs WHERE n<? OR (n=? AND i<?) ORDER BY n DESC, i DESC LIMIT ?", (bn, bn, bi, lim(q)))
        return 200, {"txs": rows(r)}, 3
    if p[:1] == ["tx"] and len(p) == 2 and is_hash(p[1]):
        h = p[1].lower()
        t = db.execute("SELECT * FROM txs WHERE hash=?", (h,)).fetchone()
        x = rows(db.execute("SELECT x.*, k.symbol, k.decimals, k.kind FROM xfers x LEFT JOIN tokens k ON k.a=x.token "
                            "WHERE x.hash=? ORDER BY li", (h,)))
        live = S.cached(("tx", h), 30, lambda: S.node.batch([("eth_getTransactionByHash", [h]),
                                                              ("eth_getTransactionReceipt", [h])]))
        if not t and not (live and live[0]):
            return 404, {"error": "transaction not found"}, 5
        tx, rc = live if live else (None, None)
        return 200, {"tx": dict(t) if t else None, "transfers": x,
                     "input": tx and tx.get("input"), "gas": tx and tx.get("gas"), "nonce": tx and tx.get("nonce"),
                     "gas_price": rc and rc.get("effectiveGasPrice"),
                     "logs": [{"address": l["address"], "topics": l["topics"], "data": l["data"]}
                              for l in (rc or {}).get("logs") or []][:100],
                     "pending": bool(tx and not tx.get("blockNumber"))}, 30
    if p[:1] == ["address"] and len(p) >= 2 and is_addr(p[1]):
        a = p[1].lower()
        if len(p) == 3 and p[2] == "transfers":
            before = int(q.get("before", 1 << 62))
            r = db.execute("SELECT x.*, k.symbol, k.decimals, k.kind FROM xfers x LEFT JOIN tokens k ON k.a=x.token "
                           "WHERE (x.frm=? OR x.too=?) AND x.n<? ORDER BY x.n DESC, x.li DESC LIMIT ?", (a, a, before, lim(q)))
            return 200, {"transfers": rows(r)}, 5
        if len(p) == 3 and p[2] == "tokens":
            toks = rows(db.execute("SELECT DISTINCT k.* FROM xfers x JOIN tokens k ON k.a=x.token "
                                   "WHERE (x.frm=? OR x.too=?) AND k.kind='erc20' LIMIT 30", (a, a)))
            data = "0x70a08231" + a[2:].rjust(64, "0")
            bals = S.cached(("bals", a), 30, lambda: S.node.batch([("eth_call", [{"to": k["a"], "data": data}, "latest"])
                                                                   for k in toks]) if toks else [])
            for k, v in zip(toks, bals or []):
                k["balance"] = str(H(v)) if v and v != "0x" else "0"
            return 200, {"tokens": [k for k in toks if k.get("balance", "0") != "0"]}, 30
        before = q.get("before")  # "n:i" cursor
        bn, bi = (map(int, before.split(":")) if before else (1 << 62, 0))
        r = db.execute("SELECT t.* FROM addr x JOIN txs t ON t.hash=x.hash WHERE x.a=? AND (x.n<? OR (x.n=? AND x.i<?)) "
                       "ORDER BY x.n DESC, x.i DESC LIMIT ?", (a, bn, bn, bi if before else 1 << 30, lim(q)))
        txs = rows(r)
        cnt = S.cached(("cnt", a), 600, lambda: db.execute("SELECT COUNT(*) FROM (SELECT 1 FROM addr WHERE a=? LIMIT 100000)", (a,)).fetchone()[0])
        first = S.cached(("first", a), 3600, lambda: db.execute("SELECT MIN(n) FROM addr WHERE a=?", (a,)).fetchone()[0])
        live = S.cached(("acct", a), 15, lambda: S.node.batch([("eth_getBalance", [a, "latest"]),
                                                              ("eth_getTransactionCount", [a, "latest"]),
                                                              ("eth_getCode", [a, "latest"])]))
        bal, nonce, code = live or (None, None, None)
        tok = db.execute("SELECT * FROM tokens WHERE a=?", (a,)).fetchone()
        return 200, {"address": a, "balance": str(H(bal)) if bal else None, "nonce": H(nonce) if nonce else 0,
                     "contract": bool(code and code != "0x"), "token": dict(tok) if tok else None,
                     "tx_count": cnt, "first_block": first, "txs": txs,
                     "history_from": int(meta.get("back", 0))}, 10
    if p == ["tokens"]:
        r = db.execute("SELECT * FROM tokens ORDER BY xfers DESC LIMIT ?", (lim(q, 50, 200),))
        return 200, {"tokens": rows(r)}, 60
    if p[:1] == ["token"] and len(p) == 2 and is_addr(p[1]):
        a = p[1].lower()
        k = db.execute("SELECT * FROM tokens WHERE a=?", (a,)).fetchone()
        if not k:
            return 404, {"error": "not a token we have seen"}, 30
        x = rows(db.execute("SELECT * FROM xfers WHERE token=? ORDER BY n DESC, li DESC LIMIT ?", (a, lim(q))))
        return 200, {"token": dict(k), "transfers": x}, 15
    if p == ["daily"]:
        r = db.execute("SELECT * FROM daily ORDER BY day DESC LIMIT ?", (lim(q, 30, 365),))
        return 200, {"days": rows(r)[::-1]}, 300
    if p[:1] == ["allowed"] and len(p) == 2 and is_addr(p[1]):
        a = p[1].lower()
        perm = registry_addr(S, "permission")
        if not perm:
            return 503, {"error": "permission contract not available"}, 10
        r = S.cached(("allowed", a), 60, lambda: S.node.call("eth_call", [{"to": perm, "data": "0xbabcc539" + a[2:].rjust(64, "0")}, "latest"]))
        if r is None:
            return 503, {"error": "node busy"}, 5
        return 200, {"address": a, "allowed": bool(int(r, 16)) if r and r != "0x" else False, "contract": perm}, 60
    if p == ["network"]:
        out = {"metrics": read_metrics(S)}
        feed = registry_addr(S, "pricefeed")
        if feed:
            pr = S.cached(("price",), 60, lambda: S.node.batch([("eth_call", [{"to": feed, "data": "0x8e15f473"}, "latest"]),
                                                               ("eth_call", [{"to": feed, "data": "0x313ce567"}, "latest"]),
                                                               ("eth_gasPrice", [])]))
            if pr and pr[0] and len(pr[0]) >= 130:
                dec = int(pr[1], 16) if pr[1] and pr[1] != "0x" else 6
                out["price_usd"] = int(pr[0][2:66], 16) / 10 ** dec
                out["price_ts"] = int(pr[0][66:130], 16)
                out["gas_price"] = str(int(pr[2], 16)) if pr[2] else None
                if pr[2]:
                    out["transfer_usd"] = int(pr[2], 16) * 21000 / 1e18 * out["price_usd"]
            out["pricefeed"] = feed
        rc = registry_addr(S, "reconfiguration")
        if rc:
            lr = S.cached(("reconf",), 600, lambda: S.node.call("eth_call", [{"to": rc, "data": "0x406e6992"}, "latest"]))
            out["last_rotation"] = int(lr, 16) if lr and lr != "0x" else None
        return 200, out, 15
    if p == ["activity"]:
        days = max(1, min(int(q.get("days", 30)), 31))
        res = activity_rows(S, days)  # built by the stats thread, never inside a request
        return (200, {"days": res}, 600) if res else (503, {"error": "activity is being computed"}, 30)
    if p == ["rhythm"]:
        last = rows(db.execute("SELECT n, ts, txc FROM blocks ORDER BY n DESC LIMIT 120"))[::-1]
        t = getattr(S, "today", None) or {}
        today = {"blocks": t.get("blocks", 0), "txs": t.get("txs", 0), "fees": t.get("fees", 0)}
        return 200, {"blocks": last, "today": today, "now": int(time.time())}, 3
    if p == ["nodes"]:
        r = rb_nodes(S)
        return (200, r, 60) if r else (503, {"error": "node registry not available"}, 10)
    if p == ["nodes", "earnings"]:
        return 200, earnings(S, S.dbpath), 300
    if p[:1] == ["node"] and len(p) == 2 and is_addr(p[1]):
        r = rb_node(S, p[1].lower())
        return (200, r, 30) if r else (404, {"error": "not a registered node address"}, 60)
    return 404, {"error": "unknown path"}, 60


# ---- daily activity, computed by ONE background thread (a request never scans a day of txs) ----
ACT_SQL = ("SELECT COUNT(*), COUNT(DISTINCT frm), COUNT(created), SUM(status=0), SUM(CAST(fee AS REAL)) "
           "FROM txs INDEXED BY txs_n WHERE n BETWEEN ? AND ?")


def activity_rows(S, days):
    st = getattr(S, "act", None)
    if not st:
        return None
    today = int(time.time()) // 86400 * 86400
    out = []
    for d in range(days - 1, -1, -1):
        key = time.strftime("%Y-%m-%d", time.gmtime(today - d * 86400))
        row = (S.today if d == 0 and getattr(S, "today", None) and S.today.get("day") == key else st.get(key)) or \
            {"day": key, "txs": 0, "active": 0, "contracts": 0, "failed": 0, "fees": 0}
        out.append({k: row.get(k, 0) for k in ("day", "txs", "active", "contracts", "failed", "fees")} | {"day": key})
    return out


def stats_worker(S, dbpath, pause=0.5):
    """Finished days are stored in <db>-stats.json and computed once (again only if history grows to cover
    more of that day). Today is counted incrementally: only blocks added since the last pass are read."""
    path = dbpath[:-3] + "-stats.json" if dbpath.endswith(".db") else dbpath + "-stats.json"
    try:
        S.act = json.load(open(path)).get("days", {})
    except Exception:
        S.act = {}
    S.today, senders = None, set()
    while True:
        try:
            db = sqlite3.connect(f"file:{dbpath}?mode=ro", uri=True, timeout=30)
            back = int((db.execute("SELECT v FROM meta WHERE k='back'").fetchone() or [0])[0] or 0)
            now = int(time.time()); t_today = now // 86400 * 86400
            changed = False
            for d in range(31, 0, -1):  # finished days, oldest first (the explorer shows 30)
                t0 = t_today - d * 86400
                key = time.strftime("%Y-%m-%d", time.gmtime(t0))
                old = S.act.get(key)
                if old and (old.get("full") or old.get("back") == back):
                    continue
                b = day_bounds(db, t0, t0 + 86400)
                row = {"day": key, "txs": 0, "active": 0, "contracts": 0, "failed": 0, "fees": 0, "back": back}
                if b:
                    r = db.execute(ACT_SQL, b).fetchone()
                    row.update(txs=r[0], active=r[1], contracts=r[2], failed=r[3] or 0, fees=round((r[4] or 0) / 1e18, 4))
                    row["full"] = back < b[0]
                S.act[key] = row; changed = True
                time.sleep(pause)
            if changed:
                keep = {k: v for k, v in S.act.items() if k >= time.strftime("%Y-%m-%d", time.gmtime(t_today - 95 * 86400))}
                tmp = path + ".tmp"
                json.dump({"days": keep}, open(tmp, "w")); os.replace(tmp, path); S.act = keep
            key = time.strftime("%Y-%m-%d", time.gmtime(t_today))
            t = S.today if S.today and S.today.get("day") == key else None
            if not t:
                b = day_bounds(db, t_today, t_today + 86400)
                t = {"day": key, "txs": 0, "active": 0, "contracts": 0, "failed": 0, "fees": 0, "fee_wei": 0.0,
                     "blocks": 0, "first": b[0] if b else None, "last": (b[0] - 1) if b else None}
                senders = set()
            top = (db.execute("SELECT MAX(n) FROM blocks").fetchone() or [None])[0]
            if top is not None:
                if t["first"] is None:
                    b = day_bounds(db, t_today, t_today + 86400)
                    if b:
                        t["first"], t["last"] = b[0], b[0] - 1
                if t["first"] is not None and top > t["last"]:
                    for frm, created, status, fee in db.execute(
                            "SELECT frm, created, status, fee FROM txs INDEXED BY txs_n WHERE n BETWEEN ? AND ?", (t["last"] + 1, top)):
                        t["txs"] += 1; senders.add(frm); t["contracts"] += created is not None
                        t["failed"] += status == 0; t["fee_wei"] += float(fee or 0)
                    t["last"] = top; t["blocks"] = top - t["first"] + 1
                    t["active"] = len(senders); t["fees"] = round(t["fee_wei"] / 1e18, 4)
            S.today = t
            db.close()
        except Exception as e:
            print(f"stats worker: {e}", file=sys.stderr, flush=True)
        time.sleep(120)


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, addr, dbpath, node, rps):
        super().__init__(addr, Api)
        self.dbpath, self.node, self.rps = dbpath, node, rps
        self.hits, self.cache, self.lock = defaultdict(list), {}, threading.Lock()
        self.busy = threading.BoundedSemaphore(6)  # at most 6 requests read the database at once

    def allow(self, ip):
        now = time.time()
        with self.lock:
            h = [t for t in self.hits[ip] if now - t < 10]
            h.append(now)
            self.hits[ip] = h
            if len(self.hits) > 5000:
                self.hits.clear()
            return len(h) <= self.rps * 10

    def cached(self, key, ttl, fn):
        now = time.time()
        with self.lock:
            hit = self.cache.get(key)
            if hit and now - hit[0] < ttl:
                return hit[1]
        try:
            val = fn()
        except Exception:
            return None
        if val is None:
            return None
        with self.lock:
            if len(self.cache) > 5000:
                self.cache.clear()
            self.cache[key] = (now, val)
        return val


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["index", "serve"])
    ap.add_argument("--rpc", default="https://localhost:8545", help="local node JSON-RPC")
    ap.add_argument("--db", default="/data/evm-indexer/redbelly.db")
    ap.add_argument("--rate", type=float, default=15, help="history blocks per second (new blocks are not limited)")
    ap.add_argument("--chunk", type=int, default=20, help="blocks per batch request")
    ap.add_argument("--interval", type=float, default=5, help="seconds between head checks")
    ap.add_argument("--slow", type=float, default=2.0, help="pause history for 60 s when the node answers slower than this")
    ap.add_argument("--start", type=int, default=0, help="first run only: start following from this block (default head)")
    ap.add_argument("--floor", type=int, default=1, help="lowest block to fill history down to")
    ap.add_argument("--listen", default="127.0.0.1:8790")
    ap.add_argument("--rps", type=float, default=8, help="API requests per second per client IP")
    ap.add_argument("--metrics", default=os.environ.get("METRICS", ""), help="node metrics URL to read a few public numbers from (e.g. http://127.0.0.1:8080/metrics)")
    a = ap.parse_args()
    os.makedirs(os.path.dirname(os.path.abspath(a.db)), exist_ok=True)
    if a.cmd == "index":
        ix = Indexer(a)
        signal.signal(signal.SIGTERM, lambda *_: setattr(ix, "stop", True))
        ix.run()
    else:
        sqlite3.connect(a.db, timeout=30).executescript(SCHEMA)
        host, port = a.listen.rsplit(":", 1)
        srv = Server((host, int(port)), a.db, guarded(Node(a.rpc, timeout=20)), a.rps)
        srv.metrics_url = a.metrics or None
        threading.Thread(target=lambda: rb_nodes(srv), daemon=True).start()  # warm the node list
        threading.Thread(target=stats_worker, args=(srv, a.db), daemon=True).start()
        if os.environ.get("GUARD_ADDR") or "redbelly" in a.db:  # Redbelly only: node stake history
            threading.Thread(target=stake_worker, args=(srv, a.db), daemon=True).start()
        print(f"API on http://{a.listen}", flush=True)
        srv.serve_forever()


if __name__ == "__main__":
    main()
