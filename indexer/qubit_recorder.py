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
  sender TEXT, recipient TEXT, amount TEXT, nonce INTEGER, fee_cap TEXT, tip TEXT);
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
        db.execute(
            "INSERT OR IGNORE INTO txs VALUES(?,?,?,?,?,?,?,?,?,?)",
            (t.get("hash"), b["height"], i, t.get("type"), t.get("from"), t.get("to"),
             t.get("amount"), t.get("nonce"), t.get("fee_cap"), t.get("tip")))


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


if __name__ == "__main__":
    while True:
        try:
            run()
        except KeyboardInterrupt:
            sys.exit(0)
        except Exception as e:
            log("error:", repr(e), "- retry in 15s")
            time.sleep(15)
