#!/usr/bin/env python3
"""Qubit chain recorder: keeps our own copy of every block for the explorer.

The node's JSON API (docs/API.md in qubit-chain) has no clock time, names the
proposer only for the current and previous epoch, and has no address or
transaction search. This recorder reads the local API, one request at a time,
and saves into SQLite:

  blocks      height, hash, proposer, signatures, tx count, first-seen time
  txs         every transaction, indexed by hash, from and to
  validators  a snapshot of the validator set at each epoch and every 10 min

Read-only towards the node. Standard library only.
If the chain id changes (testnet reset) it starts a new database file.
"""
import json, os, sqlite3, sys, time, urllib.request, urllib.error

API = os.environ.get("QUBIT_API", "http://127.0.0.1:12400").rstrip("/")
DATA = os.environ.get("STATE_DIRECTORY", os.environ.get("QUBIT_INDEX_DIR", "/var/lib/qubit-index"))
POLL = float(os.environ.get("POLL", "2"))           # seconds between head checks
BACKFILL_RATE = float(os.environ.get("RATE", "8"))  # requests per second while catching up
SNAP_EVERY = 600


def log(*a):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), *a, flush=True)


def get(path, timeout=10):
    req = urllib.request.Request(API + path, headers={"User-Agent": "qubit-recorder"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


SCHEMA = """
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS blocks(
  height INTEGER PRIMARY KEY, hash TEXT, parent_hash TEXT, state_root TEXT,
  proposer TEXT, proposer_id TEXT, proposer_seat INTEGER, signatures INTEGER,
  tx_count INTEGER, seen_at INTEGER, backfilled INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS blocks_prop ON blocks(proposer_id, height);
CREATE TABLE IF NOT EXISTS txs(
  hash TEXT PRIMARY KEY, height INTEGER, idx INTEGER, type TEXT,
  sender TEXT, recipient TEXT, amount TEXT, nonce INTEGER, fee_cap TEXT, tip TEXT, upgrade TEXT);
CREATE INDEX IF NOT EXISTS txs_height ON txs(height);
CREATE INDEX IF NOT EXISTS txs_from ON txs(sender, height);
CREATE INDEX IF NOT EXISTS txs_to ON txs(recipient, height);
CREATE TABLE IF NOT EXISTS validators(
  taken_at INTEGER, height INTEGER, id TEXT, address TEXT, status TEXT, seat INTEGER,
  voting_power TEXT, bonded TEXT, unbonding TEXT, missed_blocks INTEGER,
  PRIMARY KEY(height, id));
CREATE TABLE IF NOT EXISTS validator_keys(id TEXT PRIMARY KEY, address TEXT, public_key TEXT, first_height INTEGER);
"""


def open_db(chain_id):
    os.makedirs(DATA, exist_ok=True)
    path = os.path.join(DATA, "qubit-%s.db" % chain_id[:16])
    db = sqlite3.connect(path, timeout=30)
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA synchronous=NORMAL")
    db.executescript(SCHEMA)
    try:  # databases made before protocol v3 have no upgrade column
        db.execute("ALTER TABLE txs ADD COLUMN upgrade TEXT")
    except sqlite3.OperationalError:
        pass
    db.execute("INSERT OR IGNORE INTO meta VALUES('chain_id', ?)", (chain_id,))
    db.commit()
    # small pointer file so other tools can find the current database
    tmp = os.path.join(DATA, "current.tmp")
    with open(tmp, "w") as f:
        f.write(path + "\n")
    os.replace(tmp, os.path.join(DATA, "current"))
    log("database", path)
    return db


def save_block(db, b, seen_at, backfilled):
    txs = b.get("transactions") or []
    db.execute(
        "INSERT OR IGNORE INTO blocks VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        (b["height"], b.get("hash"), b.get("parent_hash"), b.get("state_root"),
         b.get("proposer"), b.get("proposer_id"), b.get("proposer_seat"),
         b.get("signatures"), len(txs), seen_at, 1 if backfilled else 0))
    for i, t in enumerate(txs):
        up = t.get("upgrade")  # v3: propose_upgrade / upgrade_ready / withdraw_readiness
        db.execute(
            "INSERT OR IGNORE INTO txs(hash,height,idx,type,sender,recipient,amount,nonce,fee_cap,tip,upgrade) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (t.get("hash"), b["height"], i, t.get("type"), t.get("from"), t.get("to"),
             t.get("amount"), t.get("nonce"), t.get("fee_cap"), t.get("tip"),
             json.dumps(up, separators=(",", ":")) if up else None))


def snapshot_validators(db, height):
    vals = get("/v1/validators")
    if isinstance(vals, dict):
        vals = vals.get("validators", [])
    now = int(time.time())
    for v in vals:
        db.execute(
            "INSERT OR REPLACE INTO validators VALUES(?,?,?,?,?,?,?,?,?,?)",
            (now, height, v.get("id"), v.get("address"), v.get("status"), v.get("seat"),
             v.get("voting_power"), v.get("bonded"), v.get("unbonding"), v.get("missed_blocks")))
        db.execute("INSERT OR IGNORE INTO validator_keys VALUES(?,?,?,?)",
                   (v.get("id"), v.get("address"), v.get("public_key"), height))
    db.commit()
    return len(vals)


def last_saved(db):
    r = db.execute("SELECT MAX(height) FROM blocks").fetchone()
    return r[0] or 0


def run():
    st = get("/v1/status")
    chain = st["chain_id"]
    db = open_db(chain)
    epoch = st.get("epoch_blocks") or 1000
    have = last_saved(db)
    start = max(have + 1, st.get("oldest_block") or 1)
    if have == 0:
        log("first run: backfill from", start, "to", st["height"],
            "(older blocks are no longer on the node)")
    last_snap, last_epoch = 0, None
    gap_from = None
    while True:
        try:
            st = get("/v1/status")
        except Exception as e:
            log("status failed:", e)
            time.sleep(10)
            continue
        if st.get("chain_id") != chain:
            log("chain id changed (testnet reset?) -> restarting with a new database")
            db.close()
            return
        head = st["height"]
        h = max(last_saved(db) + 1, start)
        catching_up = head - h > 3
        while h <= head:
            try:
                b = get("/v1/blocks/%d" % h)
            except urllib.error.HTTPError as e:
                if e.code == 404:  # pruned before we got here
                    if gap_from is None:
                        gap_from = h
                    h += 1
                    continue
                raise
            if gap_from is not None:
                log("blocks %d-%d were no longer on the node" % (gap_from, h - 1))
                db.execute("INSERT OR REPLACE INTO meta VALUES('gap_%d', ?)" % gap_from, (str(h - 1),))
                gap_from = None
            # a block seen while catching up has no reliable time of its own
            save_block(db, b, None if catching_up else int(time.time() * 1000), catching_up)
            h += 1
            if catching_up:
                if h % 200 == 0:
                    db.commit()
                    log("catching up", h, "/", head)
                time.sleep(1.0 / BACKFILL_RATE)
        db.commit()
        cur_epoch = head // epoch
        if cur_epoch != last_epoch or time.time() - last_snap > SNAP_EVERY:
            try:
                n = snapshot_validators(db, head)
                if cur_epoch != last_epoch:
                    log("validators snapshot at", head, "-", n, "validators")
                last_epoch, last_snap = cur_epoch, time.time()
            except Exception as e:
                log("validators failed:", e)
        time.sleep(POLL)


# ---------------------------------------------------------------- explorer API
# Read-only JSON for the explorer, served from the recorded database plus the
# node's own API (balances, live validator set). Listens on 127.0.0.1 only;
# the public site reaches it through its own proxy.
import threading
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

NAMES = {"40f18cd550f1b7e8": "Vicky_Pulsican"}  # names we know; set more with QUBIT_NAMES=id:name,id:name
for pair in filter(None, os.environ.get("QUBIT_NAMES", "").split(",")):
    k, _, v = pair.partition(":")
    if k and v:
        NAMES[k.strip()] = v.strip()
SLOTS = threading.BoundedSemaphore(6)
_cache, _cache_lock = {}, threading.Lock()


from contextlib import contextmanager


@contextmanager
def ro_db():
    path = open(os.path.join(DATA, "current")).read().strip()
    db = sqlite3.connect("file:%s?mode=ro" % path, uri=True, timeout=10)
    db.row_factory = sqlite3.Row
    try:
        yield db
    finally:
        db.close()


def cached(key, ttl, fn):
    now = time.time()
    with _cache_lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < ttl:
            return hit[1]
    val = fn()
    with _cache_lock:
        _cache[key] = (now, val)
        if len(_cache) > 500:
            for k in sorted(_cache, key=lambda k: _cache[k][0])[:250]:
                _cache.pop(k, None)
    return val


def name_of(vid):
    return NAMES.get(vid or "")


def block_row(r):
    return {"height": r["height"], "hash": r["hash"], "proposer": r["proposer"], "proposer_id": r["proposer_id"],
            "proposer_name": name_of(r["proposer_id"]), "signatures": r["signatures"], "txs": r["tx_count"],
            "seen_at": r["seen_at"]}


def tx_row(r):
    return {"hash": r["hash"], "height": r["height"], "idx": r["idx"], "type": r["type"], "from": r["sender"],
            "to": r["recipient"], "amount": r["amount"], "nonce": r["nonce"], "fee_cap": r["fee_cap"], "tip": r["tip"],
            "seen_at": r["seen_at"] if "seen_at" in r.keys() else None,
            "upgrade": json.loads(r["upgrade"]) if "upgrade" in r.keys() and r["upgrade"] else None}


def est_time(db, height):
    """first-seen time, or an estimate from the nearest recorded block (5.3 s a block)"""
    r = db.execute("SELECT height, seen_at FROM blocks WHERE seen_at IS NOT NULL ORDER BY ABS(height-?) LIMIT 1",
                   (height,)).fetchone()
    return None if not r else int(r["seen_at"] + (height - r["height"]) * 5300)


def api_status():
    node = get("/v1/status")
    with ro_db() as db:
        first = db.execute("SELECT MIN(height) a, MAX(height) b, COUNT(*) n FROM blocks").fetchone()
        live = db.execute("SELECT MIN(height) FROM blocks WHERE seen_at IS NOT NULL").fetchone()[0]
        t = db.execute("SELECT height, seen_at FROM blocks WHERE seen_at IS NOT NULL ORDER BY height DESC LIMIT 200").fetchall()
        ntx = db.execute("SELECT COUNT(*) FROM txs").fetchone()[0]
    avg = None
    if len(t) > 10:
        avg = round((t[0]["seen_at"] - t[-1]["seen_at"]) / 1000 / max(1, t[0]["height"] - t[-1]["height"]), 2)
    vals = cached("vals", 20, lambda: get("/v1/validators"))
    vals = vals.get("validators", vals) if isinstance(vals, dict) else vals
    return dict(node, tip=node["height"], recorded_from=first["a"], recorded_to=first["b"], recorded_blocks=first["n"],
                timed_from=live, transactions=ntx, avg_block_s=avg,
                validators_active=sum(1 for v in vals if v.get("status") == "active"), validators_total=len(vals))


def api_blocks(q):
    limit = max(1, min(100, int(q.get("limit", ["25"])[0])))
    before = q.get("before", [None])[0]
    with ro_db() as db:
        if before:
            rows = db.execute("SELECT * FROM blocks WHERE height < ? ORDER BY height DESC LIMIT ?", (int(before), limit)).fetchall()
        else:
            rows = db.execute("SELECT * FROM blocks ORDER BY height DESC LIMIT ?", (limit,)).fetchall()
        out = [block_row(r) for r in rows]
        for b in out:
            if b["seen_at"] is None:
                b["est_at"] = est_time(db, b["height"])
    return {"blocks": out}


def api_block(h):
    with ro_db() as db:
        r = db.execute("SELECT * FROM blocks WHERE height=?", (h,)).fetchone()
        if not r:
            return None
        b = block_row(r)
        b.update(parent_hash=r["parent_hash"], state_root=r["state_root"], proposer_seat=r["proposer_seat"])
        if b["seen_at"] is None:
            b["est_at"] = est_time(db, h)
        b["transactions"] = [tx_row(x) for x in db.execute("SELECT * FROM txs WHERE height=? ORDER BY idx", (h,))]
    return b


TX_SEL = "SELECT t.*, b.seen_at FROM txs t JOIN blocks b ON b.height=t.height "


def api_txs(q):
    limit = max(1, min(100, int(q.get("limit", ["25"])[0])))
    before = q.get("before", [None])[0]
    kind = q.get("type", [None])[0]
    where, args = [], []
    if before:
        where.append("t.height < ?"); args.append(int(before))
    if kind:
        where.append("t.type = ?"); args.append(kind)
    sql = TX_SEL + ("WHERE " + " AND ".join(where) if where else "") + " ORDER BY t.height DESC, t.idx DESC LIMIT ?"
    with ro_db() as db:
        return {"txs": [tx_row(r) for r in db.execute(sql, args + [limit])]}


def api_tx(h):
    with ro_db() as db:
        r = db.execute(TX_SEL + "WHERE t.hash=?", (h,)).fetchone()
        return tx_row(r) if r else None


def api_account(addr, q):
    limit = max(1, min(100, int(q.get("limit", ["25"])[0])))
    before = q.get("before", [None])[0]
    try:
        acct = get("/v1/accounts/%s" % addr)
    except urllib.error.HTTPError as e:
        if e.code in (400, 404):
            return None
        raise
    sql = TX_SEL + "WHERE (t.sender=? OR t.recipient=?)" + (" AND t.height < ?" if before else "") + " ORDER BY t.height DESC, t.idx DESC LIMIT ?"
    args = [addr, addr] + ([int(before)] if before else []) + [limit]
    with ro_db() as db:
        txs = [tx_row(r) for r in db.execute(sql, args)]
        vk = db.execute("SELECT id FROM validator_keys WHERE address=?", (addr,)).fetchone()
    acct = dict(acct, address=addr, txs=txs, validator_id=vk["id"] if vk else None, name=name_of(vk["id"]) if vk else None)
    return acct


def api_validators():
    vals = get("/v1/validators")
    vals = vals.get("validators", vals) if isinstance(vals, dict) else vals
    with ro_db() as db:
        tip = db.execute("SELECT MAX(height) FROM blocks").fetchone()[0] or 0
        stats = {}
        for span, key in ((700, "blocks_1h"), (16300, "blocks_24h")):
            for r in db.execute("SELECT proposer_id, COUNT(*) n FROM blocks WHERE height > ? AND proposer_id IS NOT NULL GROUP BY proposer_id", (tip - span,)):
                stats.setdefault(r["proposer_id"], {})[key] = r["n"]
        for r in db.execute("SELECT proposer_id, MAX(height) h, COUNT(*) n FROM blocks WHERE proposer_id IS NOT NULL GROUP BY proposer_id"):
            s = stats.setdefault(r["proposer_id"], {})
            s["last_block"], s["blocks_total"] = r["h"], r["n"]
    out = []
    for v in vals:
        s = stats.get(v.get("id"), {})
        out.append(dict({k: v.get(k) for k in ("id", "address", "status", "seat", "voting_power", "bonded", "unbonding", "missed_blocks")},
                        name=name_of(v.get("id")), blocks_1h=s.get("blocks_1h", 0), blocks_24h=s.get("blocks_24h", 0),
                        blocks_total=s.get("blocks_total", 0), last_block=s.get("last_block")))
    out.sort(key=lambda v: (v["status"] != "active", -int(v["bonded"] or 0)))
    return {"tip": tip, "validators": out}


def api_daily():
    with ro_db() as db:
        rows = db.execute("SELECT strftime('%Y-%m-%d', seen_at/1000, 'unixepoch') d, COUNT(*) blocks, SUM(tx_count) txs "
                          "FROM blocks WHERE seen_at IS NOT NULL GROUP BY d ORDER BY d DESC LIMIT 90").fetchall()
    return {"days": [{"day": r["d"], "blocks": r["blocks"], "txs": r["txs"]} for r in rows]}


class Handler(BaseHTTPRequestHandler):
    server_version = "qubit-explorer"
    sys_version = ""

    def log_message(self, *a):
        pass

    def send(self, code, obj, ttl=0):
        body = json.dumps(obj, separators=(",", ":")).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "public, max-age=%d" % ttl if ttl else "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not SLOTS.acquire(timeout=5):
            return self.send(503, {"error": "busy"})
        try:
            u = urlparse(self.path)
            p, q = u.path.rstrip("/"), parse_qs(u.query)
            parts = p.split("/")[1:]
            if parts[:1] != ["v1"]:
                return self.send(404, {"error": "not found"})
            r = parts[1:]
            if r == ["status"]:
                return self.send(200, cached("status", 2, api_status))
            if r == ["blocks"]:
                return self.send(200, cached(u.query + "b", 2, lambda: api_blocks(q)))
            if len(r) == 2 and r[0] == "blocks" and r[1].isdigit():
                b = api_block(int(r[1]))
                return self.send(200, b, 3600) if b else self.send(404, {"error": "block not recorded"})
            if r == ["txs"]:
                return self.send(200, cached(u.query + "t", 3, lambda: api_txs(q)))
            if len(r) == 2 and r[0] == "txs":
                t = api_tx(r[1].lower())
                return self.send(200, t, 3600) if t else self.send(404, {"error": "transaction not found"})
            if len(r) == 2 and r[0] == "accounts" and len(r[1]) <= 130:
                a = api_account(r[1], q)
                return self.send(200, a) if a else self.send(404, {"error": "not an address"})
            if r == ["validators"]:
                return self.send(200, cached("vals_full", 10, api_validators))
            if r == ["upgrades"]:  # protocol v3+: proposals, readiness, next version (straight from the node)
                try:
                    return self.send(200, cached("upgrades", 10, lambda: get("/v1/upgrades")))
                except urllib.error.HTTPError as e:
                    return self.send(404, {"error": "not available on this node"})
            if r == ["daily"]:
                return self.send(200, cached("daily", 300, api_daily))
            return self.send(404, {"error": "not found"})
        except (ValueError, KeyError) as e:
            return self.send(400, {"error": "bad request"})
        except Exception as e:
            log("api error:", repr(e))
            return self.send(500, {"error": "temporarily unavailable"})
        finally:
            SLOTS.release()


def serve_api(addr):
    host, _, port = addr.rpartition(":")
    srv = ThreadingHTTPServer((host or "127.0.0.1", int(port)), Handler)
    srv.daemon_threads = True
    log("explorer API on", addr)
    srv.serve_forever()


if __name__ == "__main__":
    if os.environ.get("API_ADDR"):
        threading.Thread(target=serve_api, args=(os.environ["API_ADDR"],), daemon=True).start()
    while True:
        try:
            run()
        except KeyboardInterrupt:
            sys.exit(0)
        except Exception as e:
            log("error:", repr(e), "- retry in 15s")
            time.sleep(15)
