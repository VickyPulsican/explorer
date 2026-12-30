#!/usr/bin/env python3
"""Substrate indexer + read-only API for the Vicky_Pulsican explorer (first: Humanode).

The local node is a pruned validator, so this indexes FORWARD only (from the block where it starts)
and reads the live validator set / bioauth every minute. Needs `substrate-interface` (use a venv).

  index   follow finalized blocks; store blocks, signed extrinsics, transfers, account index,
          and a validator snapshot (session validators, bioauth expiry, blocks authored, heartbeats)
  serve   JSON API on 127.0.0.1 (Apache with TLS in front)
  rich    walk all accounts once (cron, every 6 h): top holders + supply split -> RICH_FILE

Load: one block (+ its events) every ~6 s and a few storage reads a minute. Run with nice/ionice
and a CPU quota (substrate-indexer@.service). The node is never restarted or reconfigured.
"""
import argparse, json, os, re, signal, sqlite3, sys, threading, time
from collections import defaultdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS blocks(n INTEGER PRIMARY KEY, hash TEXT, ts INTEGER, author TEXT, xc INTEGER, ec INTEGER, signed INTEGER);
CREATE INDEX IF NOT EXISTS blocks_author ON blocks(author, n DESC);
CREATE TABLE IF NOT EXISTS xts(hash TEXT, n INTEGER, i INTEGER, ts INTEGER, signer TEXT, module TEXT, call TEXT,
  ok INTEGER, fee TEXT, args TEXT, PRIMARY KEY(n, i));
CREATE INDEX IF NOT EXISTS xts_hash ON xts(hash);
CREATE TABLE IF NOT EXISTS xfers(n INTEGER, i INTEGER, ei INTEGER, ts INTEGER, frm TEXT, too TEXT, amount TEXT, PRIMARY KEY(n, ei));
CREATE TABLE IF NOT EXISTS acct(a TEXT, n INTEGER, i INTEGER, kind TEXT, PRIMARY KEY(a, n, i, kind)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS names(a TEXT PRIMARY KEY, name TEXT, n INTEGER);
CREATE TABLE IF NOT EXISTS tnames(a TEXT PRIMARY KEY, name TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS daily(day TEXT PRIMARY KEY, blocks INTEGER, signed INTEGER, transfers INTEGER);
CREATE TABLE IF NOT EXISTS gaps(lo INTEGER, hi INTEGER, at INTEGER, why TEXT, PRIMARY KEY(lo, hi));
CREATE TABLE IF NOT EXISTS sessvals(sess INTEGER, a TEXT, PRIMARY KEY(sess, a)) WITHOUT ROWID;
"""


def attrs(ev):
    """Event attributes as a dict whatever the library version returns."""
    a = ev.get("attributes")
    if isinstance(a, dict):
        return a
    if isinstance(a, (list, tuple)):
        out = {}
        for k, x in enumerate(a):
            if isinstance(x, dict) and "value" in x:
                out[x.get("name") or k] = x["value"]
            else:
                out[k] = x
        return out
    return {}


def pick(d, *keys):
    for k in keys:
        if k in d:
            return d[k]
    return None


def babe_index(header):
    """Authority index of the block author from the BABE pre-runtime digest (works on pruned nodes)."""
    for log in (header.get("digest") or {}).get("logs") or []:
        v = getattr(log, "value", log)
        pre = v.get("PreRuntime") if isinstance(v, dict) else None
        if not pre:
            continue
        eng, data = (pre[0], pre[1]) if isinstance(pre, (list, tuple)) else (pre.get("engine") or pre.get("ConsensusEngineId"), pre.get("data"))
        if str(eng).lower() not in ("0x42414245", "babe"):
            continue
        b = bytes.fromhex(str(data).replace("0x", ""))
        if len(b) >= 5:
            return int.from_bytes(b[1:5], "little")
    return None


NAME_TAG = "vp-explorer:name="
RESERVED = {"vicky_pulsican", "vickypulsican", "vicky pulsican"}


def name_claim(call):
    """Name a validator sets for itself with system.remark("vp-explorer:name=<Name>")."""
    if call.get("call_module") != "System" or call.get("call_function") not in ("remark", "remark_with_event"):
        return None
    v = (call.get("call_args") or [{}])[0].get("value")
    if isinstance(v, str) and v.startswith("0x"):
        try:
            v = bytes.fromhex(v[2:]).decode("utf-8")
        except Exception:
            return None
    if not isinstance(v, str) or not v.startswith(NAME_TAG):
        return None
    name = v[len(NAME_TAG):].strip()
    ok = 1 <= len(name) <= 32 and all(ch.isalnum() or ch in " _-.|" for ch in name)
    return name if ok else None


DEFAULT_NAME = re.compile(r"^([a-z]+-[a-z]+-\d{3,5}|HND-[a-z]+-[0-9a-f]{6}|HND-[a-z0-9-]+)$")


def telemetry_names(feed, genesis, secs=8):
    """Node names that validators set in their node (shown on the chain's telemetry), keyed by validator address."""
    import websocket  # comes with substrate-interface
    ws = websocket.create_connection(feed, timeout=10)
    ws.send("subscribe:" + genesis)
    out, end = {}, time.time() + secs
    try:
        while time.time() < end:
            try:
                raw = ws.recv()
            except websocket.WebSocketTimeoutException:
                break
            try:
                a = json.loads(raw if isinstance(raw, str) else raw.decode())
            except Exception:
                continue
            for k in range(0, len(a) - 1, 2):
                if a[k] == 3:  # AddedNode: [id, [name, impl, version, validator, network_id, ...], ...]
                    d = a[k + 1][1]
                    name, val = (d[0] or "").strip(), d[3] if len(d) > 3 else None
                    if val and name and not DEFAULT_NAME.match(name) and len(name) <= 40:
                        out[val] = name
    finally:
        ws.close()
    return out


def compact(b, i):
    """SCALE compact integer at b[i]; returns (value, next index)."""
    m = b[i] & 3
    if m == 0:
        return b[i] >> 2, i + 1
    if m == 1:
        return int.from_bytes(b[i:i + 2], "little") >> 2, i + 2
    if m == 2:
        return int.from_bytes(b[i:i + 4], "little") >> 2, i + 4
    n = (b[i] >> 2) + 4
    return int.from_bytes(b[i + 1:i + 1 + n], "little"), i + 1 + n


def raw_timestamp(ext_hex):
    """Milliseconds from a raw timestamp.set inherent: len, version 0x04, pallet, call, compact u64."""
    b = bytes.fromhex(ext_hex[2:])
    _, i = compact(b, 0)
    return compact(b, i + 3)[0]


def raw_babe_index(logs):
    """Authority index from raw digest logs (PreRuntime 0x06, engine BABE)."""
    for lg in logs or []:
        b = bytes.fromhex(lg[2:])
        if len(b) > 10 and b[0] == 6 and b[1:5] == b"BABE":
            _, i = compact(b, 5)
            return int.from_bytes(b[i + 1:i + 5], "little")
    return None


def short_args(call):
    """Keep call arguments small (no huge blobs)."""
    out = []
    for a in (call.get("call_args") or [])[:6]:
        v = a.get("value")
        t = json.dumps(v, default=str)
        out.append({"name": a.get("name"), "value": v if len(t) <= 200 else t[:200] + "…"})
    return json.dumps(out, default=str)


def migrate(db):
    """Columns added after the first release."""
    for sql in ("ALTER TABLE blocks ADD COLUMN sess INTEGER", "ALTER TABLE daily ADD COLUMN humans INTEGER",
                "CREATE INDEX IF NOT EXISTS blocks_sess ON blocks(sess, author)"):
        try:
            db.execute(sql)
        except sqlite3.OperationalError:
            pass


def arc_batch(url, calls):
    """JSON-RPC batch over HTTP (falls back to one by one if the server refuses batches)."""
    import urllib.request
    def post(payload):
        req = urllib.request.Request(url, json.dumps(payload).encode(), {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read())
    out = post([{"jsonrpc": "2.0", "id": k, "method": m, "params": p} for k, (m, p) in enumerate(calls)])
    if isinstance(out, dict):
        return [post({"jsonrpc": "2.0", "id": 0, "method": m, "params": p})["result"] for m, p in calls]
    res = {o["id"]: o for o in out}
    vals = []
    for k, (m, _) in enumerate(calls):
        o = res.get(k, {})
        if "result" not in o or o["result"] is None:
            raise RuntimeError(f"{m}: {o.get('error')}")
        vals.append(o["result"])
    return vals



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

class Indexer:
    def __init__(self, a):
        from substrateinterface import SubstrateInterface
        self.a = a
        self.S = lambda: SubstrateInterface(url=a.ws)
        self.s = self.S()
        self.db = sqlite3.connect(a.db, isolation_level=None, timeout=30)
        self.db.executescript(SCHEMA)
        migrate(self.db)
        self._sv_done = set()
        self.stop = False

    def meta(self, k, v=None):
        if v is None:
            r = self.db.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
            return r[0] if r else None
        self.db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (k, str(v)))
        if k == "back":
            _back_log(self.meta, lambda a, b: self.db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (a, str(b))), v)

    def block(self, n, s=None, vals=None, h=None):
        s = s or self.s
        h = h or s.get_block_hash(n)
        b = s.get_block(block_hash=h)
        evs = [e.value for e in s.get_events(block_hash=h)]
        ts, rows, signed, claims = None, [], 0, []
        status, fees = {}, {}
        for e in evs:
            ph = e.get("extrinsic_idx")
            mod, eid = e.get("module_id"), e.get("event_id")
            if mod == "System" and eid in ("ExtrinsicSuccess", "ExtrinsicFailed"):
                status[ph] = 1 if eid == "ExtrinsicSuccess" else 0
            elif mod == "TransactionPayment" and eid == "TransactionFeePaid":
                at = attrs(e)
                fees[ph] = str(pick(at, "actual_fee", 1) or 0)
        for i, x in enumerate(b["extrinsics"]):
            v = x.value
            call = v.get("call") or {}
            if call.get("call_module") == "Timestamp" and call.get("call_function") == "set":
                ts = int(call["call_args"][0]["value"]) // 1000
            signer = v.get("address")
            if isinstance(signer, dict):
                signer = pick(signer, "Id", "id") or json.dumps(signer)
            if signer:
                signed += 1
                nm = name_claim(call)
                if nm and status.get(i) != 0:
                    claims.append((signer, nm))
                rows.append((v.get("extrinsic_hash") and ("0x" + v["extrinsic_hash"].replace("0x", "")), n, i, signer,
                             call.get("call_module"), call.get("call_function"), status.get(i), fees.get(i), short_args(call)))
        xfers = []
        for ei, e in enumerate(evs):
            if e.get("module_id") == "Balances" and e.get("event_id") == "Transfer":
                at = attrs(e)
                xfers.append((n, e.get("extrinsic_idx"), ei, pick(at, "from", 0), pick(at, "to", 1), str(pick(at, "amount", 2))))
        ai = babe_index(b["header"])
        try:
            sess_i = s.query("Session", "CurrentIndex", block_hash=h).value
        except Exception:
            sess_i = None
        vals = vals if vals is not None else self.validators()
        author = vals[ai] if ai is not None and ai < len(vals) else None
        return dict(n=n, hash=h, ts=ts, author=author, sess=sess_i, vals=vals, xc=len(b["extrinsics"]), ec=len(evs),
                    signed=signed, rows=rows, xfers=xfers, claims=claims)

    def validators(self):
        """Session validators, re-read when the session changes (BABE authority index -> account)."""
        now = time.time()
        if not getattr(self, "_vals", None) or now - self._vals_at > 60:
            self._vals = self.s.query("Session", "Validators").value or []
            self._vals_at = now
        return self._vals

    def store(self, d):
        db, ts = self.db, d["ts"] or int(time.time())
        db.execute("BEGIN")
        try:
            db.execute("INSERT OR IGNORE INTO blocks(n, hash, ts, author, xc, ec, signed, sess) VALUES(?,?,?,?,?,?,?,?)",
                       (d["n"], d["hash"], ts, d["author"], d["xc"], d["ec"], d["signed"], d.get("sess")))
            if d.get("sess") is not None and d.get("vals") and d["sess"] not in self._sv_done:
                self._sv_done.add(d["sess"])
                db.executemany("INSERT OR IGNORE INTO sessvals VALUES(?,?)", [(d["sess"], v) for v in d["vals"]])
            if d.get("humans") is not None:
                day0 = time.strftime("%Y-%m-%d", time.gmtime(ts))
                db.execute("INSERT INTO daily(day, blocks, signed, transfers, humans) VALUES(?,0,0,0,?) "
                           "ON CONFLICT(day) DO UPDATE SET humans=MAX(COALESCE(humans,0), excluded.humans)", (day0, d["humans"]))
            if db.execute("SELECT changes()").fetchone()[0]:
                for r in d["rows"]:
                    db.execute("INSERT OR IGNORE INTO xts VALUES(?,?,?,?,?,?,?,?,?,?)",
                               (r[0], r[1], r[2], ts, r[3], r[4], r[5], r[6], r[7], r[8]))
                    db.execute("INSERT OR IGNORE INTO acct VALUES(?,?,?,'x')", (r[3], r[1], r[2]))
                for (n, i, ei, f, t, amt) in d["xfers"]:
                    db.execute("INSERT OR IGNORE INTO xfers VALUES(?,?,?,?,?,?,?)", (n, i, ei, ts, f, t, amt))
                    for a in (f, t):
                        if a:
                            db.execute("INSERT OR IGNORE INTO acct VALUES(?,?,?,'t')", (a, n, ei + 100000))
                for a, nm in d.get("claims") or []:
                    if (nm.lower() in RESERVED and a not in self.a.own) or a in self.a.hide:
                        continue
                    db.execute("INSERT OR REPLACE INTO names VALUES(?,?,?)", (a, nm, d["n"]))
                day = time.strftime("%Y-%m-%d", time.gmtime(ts))
                db.execute("INSERT INTO daily(day, blocks, signed, transfers) VALUES(?,1,?,?) ON CONFLICT(day) DO UPDATE SET blocks=blocks+1, "
                           "signed=signed+excluded.signed, transfers=transfers+excluded.transfers",
                           (day, d["signed"], len(d["xfers"])))
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise

    def snapshot(self):
        s = self.s
        vals = s.query("Session", "Validators").value or []
        auth = {x["public_key"]: x["expires_at"] for x in (s.query("Bioauth", "ActiveAuthentications").value or [])}
        sess = s.query("Session", "CurrentIndex").value
        disabled = set(s.query("Session", "DisabledValidators").value or [])
        beats = {}
        try:
            for k, v in s.query_map("ImOnline", "ReceivedHeartbeats", [sess], max_results=500):
                kv = k.value[-1] if isinstance(k.value, (list, tuple)) else k.value
                beats[int(kv)] = v.value is not None and v.value is not False
        except Exception as e:
            print(f"heartbeats: {e}", file=sys.stderr, flush=True)
        snap = {"at": int(time.time()), "session": sess, "epoch": s.query("Babe", "EpochIndex").value,
                "issuance": str(s.query("Balances", "TotalIssuance").value),
                "validators": [{"address": a, "bioauth_expires": auth.get(a), "disabled": i in disabled,
                                "heartbeat": beats.get(i)} for i, a in enumerate(vals)],
                "bioauthed": len(auth)}
        self.meta("snapshot", json.dumps(snap))
        day = time.strftime("%Y-%m-%d", time.gmtime())
        self.db.execute("INSERT INTO daily(day, blocks, signed, transfers, humans) VALUES(?,0,0,0,?) "
                        "ON CONFLICT(day) DO UPDATE SET humans=MAX(COALESCE(humans,0), excluded.humans)", (day, len(auth)))
        self.db.executemany("INSERT OR IGNORE INTO sessvals VALUES(?,?)", [(sess, v) for v in vals])

    def history(self, budget):
        """Fill blocks below `back` from the archive node: empty blocks from raw data in batches,
        blocks with signed extrinsics fully decoded. Returns how many blocks were stored."""
        a, arc = self.a, self.arc
        back = int(self.meta("back"))
        lo = max(a.floor, back - budget)
        if lo >= back:
            return 0
        heights = list(range(back - 1, lo - 1, -1))
        hashes = arc_batch(a.archive_http, [("chain_getBlockHash", [n]) for n in heights])
        blocks = arc_batch(a.archive_http, [("chain_getBlock", [h]) for h in hashes])
        def vals_at(h):
            si = arc.query("Session", "CurrentIndex", block_hash=h).value
            if si not in self._hvals:
                self._hvals[si] = arc.query("Session", "Validators", block_hash=h).value or []
                if len(self._hvals) > 50:
                    self._hvals.pop(next(iter(self._hvals)))
            return si, self._hvals[si]
        top, bot = vals_at(hashes[0]), vals_at(hashes[-1])
        same = top[0] == bot[0]
        days = set(r[0] for r in self.db.execute("SELECT day FROM daily WHERE humans IS NOT NULL"))
        for n, h, blk in zip(heights, hashes, blocks):
            exts = blk["block"]["extrinsics"]
            si, vals = top if same else vals_at(h)
            if len(exts) > 1:  # something besides the timestamp: decode fully
                d = self.block(n, s=arc, vals=vals, h=h)
            else:
                ai = raw_babe_index(blk["block"]["header"]["digest"]["logs"])
                ts = raw_timestamp(exts[0]) // 1000 if exts else None
                d = dict(n=n, hash=h, ts=ts, author=vals[ai] if ai is not None and ai < len(vals) else None,
                         xc=len(exts), ec=None, signed=0, rows=[], xfers=[], claims=[])
            d["sess"], d["vals"] = si, vals
            if d.get("ts"):  # verified humans: one reading per UTC day
                day = time.strftime("%Y-%m-%d", time.gmtime(d["ts"]))
                if day not in days:
                    try:
                        d["humans"] = len(arc.query("Bioauth", "ActiveAuthentications", block_hash=h).value or [])
                    except Exception:
                        pass
                    days.add(day)
            self.store(d)
        self.meta("back", lo)
        return len(heights)

    def fix_sess(self, sub):
        """Fill the session index of blocks stored before it was recorded (bisects on session changes)."""
        rows = self.db.execute("SELECT n, hash FROM blocks WHERE sess IS NULL ORDER BY n").fetchall()
        if not rows:
            return
        hs = dict(rows)
        si = lambda n: sub.query("Session", "CurrentIndex", block_hash=hs[n]).value
        ns = [r[0] for r in rows]
        def fill(i, j, a, b):  # ns[i..j] inclusive, a=sess at ns[i], b=sess at ns[j]
            if a == b:
                self.db.execute("UPDATE blocks SET sess=? WHERE n BETWEEN ? AND ? AND sess IS NULL", (a, ns[i], ns[j]))
                return
            if j - i <= 1:
                self.db.execute("UPDATE blocks SET sess=? WHERE n=?", (a, ns[i]))
                self.db.execute("UPDATE blocks SET sess=? WHERE n=?", (b, ns[j]))
                return
            m = (i + j) // 2
            c = si(ns[m])
            fill(i, m, a, c); fill(m, j, c, b)
        step = 2000
        for i in range(0, len(ns), step):
            j = min(i + step, len(ns)) - 1
            fill(i, j, si(ns[i]), si(ns[j]))
        for (se,) in self.db.execute("SELECT DISTINCT sess FROM blocks WHERE sess IS NOT NULL AND sess NOT IN (SELECT DISTINCT sess FROM sessvals)").fetchall():
            n = self.db.execute("SELECT MAX(n) FROM blocks WHERE sess=?", (se,)).fetchone()[0]
            h = self.db.execute("SELECT hash FROM blocks WHERE n=?", (n,)).fetchone()[0]
            vals = sub.query("Session", "Validators", block_hash=h).value or []
            self.db.executemany("INSERT OR IGNORE INTO sessvals VALUES(?,?)", [(se, v) for v in vals])
        print(f"session index filled for {len(ns)} blocks", flush=True)

    def run(self):
        a = self.a
        self.meta("chain", self.s.chain)
        self.meta("token", f"{self.s.token_symbol}:{self.s.token_decimals}:{self.s.ss58_format}")
        fin = self.s.get_block_number(self.s.get_chain_finalised_head())
        tip = int(self.meta("tip") or fin - 1)
        if self.meta("from") is None:
            self.meta("from", tip + 1)
        if self.meta("back") is None:
            self.meta("back", int(self.meta("from")))
        self.arc, self._hvals = None, {}
        if a.archive_ws:
            from substrateinterface import SubstrateInterface
            self.arc = SubstrateInterface(url=a.archive_ws)
        try:
            self.fix_sess(self.arc or self.s)
        except Exception as e:
            print(f"fix_sess: {e}", file=sys.stderr, flush=True)
        last_snap, last_log = 0, 0
        self.meta("started", int(time.time()))  # block counts for the first hour after a start are not trusted
        print(f"start: finalized {fin}, indexing from {tip + 1}", flush=True)
        while not self.stop:
            t0 = time.time()
            try:
                fin = self.s.get_block_number(self.s.get_chain_finalised_head())
                self.meta("head", fin); self.meta("head_seen", int(time.time()))
                while tip < fin and not self.stop:
                    n = tip + 1
                    try:
                        d = self.block(n)
                    except Exception as e:
                        if "discarded" in str(e) or "unknown Block" in str(e):  # fell behind the node's pruning window
                            d = None
                            if self.arc:  # read the same block from the archive node instead: no gap at all
                                try:
                                    d = self.block(n, s=self.arc)
                                except Exception as e2:
                                    print(f"block {n} not on the archive either: {e2}", file=sys.stderr, flush=True)
                            if d is None:
                                to = fin - 50
                                print(f"block {n} state pruned, skipping to {to} (gap {n}..{to} recorded)", file=sys.stderr, flush=True)
                                self.db.execute("INSERT OR REPLACE INTO gaps VALUES(?,?,?,?)", (n, to, int(time.time()), "state pruned"))
                                tip = to; self.meta("tip", tip); self.meta("gap_to", tip)
                                continue
                        else:
                            raise
                    self.store(d); tip = n; self.meta("tip", tip)
                    if fin - tip > 1:
                        time.sleep(a.pace)
                if a.telemetry and time.time() - getattr(self, "_tel_at", 0) > 600:
                    self._tel_at = time.time()
                    try:
                        g = self.s.get_block_hash(0)
                        names = telemetry_names(a.telemetry, g)
                        # telemetry reports the node's GRANDPA session key: map it to the validator account
                        from scalecodec.utils.ss58 import ss58_decode, ss58_encode
                        owner = {}
                        for k, v in self.s.query_map("Session", "NextKeys", max_results=50000):
                            for key in (v.value or {}).values():
                                owner[str(key).lower().replace("0x", "")] = k.value
                        mapped = {}
                        for key, nm in names.items():
                            try:
                                acct = owner.get(ss58_decode(key).lower())
                            except Exception:
                                continue
                            if acct:
                                mapped[acct] = nm
                        names = mapped
                        self.db.execute("BEGIN")
                        self.db.execute("DELETE FROM tnames")
                        for addr, nm in names.items():
                            if addr not in a.hide:
                                self.db.execute("INSERT INTO tnames VALUES(?,?,?)", (addr, nm, int(time.time())))
                        self.db.execute("COMMIT")
                    except Exception as e:
                        print(f"telemetry: {e}", file=sys.stderr, flush=True)
                        try:
                            self.db.execute("ROLLBACK")
                        except Exception:
                            pass
                if self.arc and a.archive_http and fin - tip <= 1 and int(self.meta("back")) > a.floor:
                    t1 = time.time()
                    try:
                        done = self.history(a.hist_chunk)
                        time.sleep(max(0, done / max(a.hist_rate, 0.1) - (time.time() - t1)))
                    except Exception as e:
                        print(f"history: {e}", file=sys.stderr, flush=True)
                        time.sleep(30)
                        try:
                            from substrateinterface import SubstrateInterface
                            self.arc = SubstrateInterface(url=a.archive_ws)
                        except Exception:
                            pass
                if time.time() - last_snap > 60:
                    self.snapshot(); last_snap = time.time()
                if time.time() - last_log > 600:
                    print(f"finalized {fin} tip {tip}", flush=True); last_log = time.time()
            except Exception as e:
                print(f"error: {e}", file=sys.stderr, flush=True)
                time.sleep(15)
                try:
                    self.s = self.S()
                except Exception:
                    pass
            if not (self.arc and int(self.meta("back") or 0) > a.floor):
                time.sleep(max(0, a.interval - (time.time() - t0)))


# ---------------------------------------------------------------- API
def lim(q, d=25, m=100):
    return max(1, min(int(q.get("limit", d)), m))


def rows(cur):
    return [dict(r) for r in cur.fetchall()]


def cursor(q):
    b = q.get("before", "")
    return tuple(map(int, b.split(":"))) if ":" in b else (int(b) if b else 1 << 62, 0)


def evm_balance(S, h):
    """free balance of an EVM (H160) account on Humanode's separate EVM ledger, if the runtime has one"""
    def get():
        r = S.sub().query("EvmSystem", "Account", [h]).value
        return str((r or {}).get("data", {}).get("free", 0))
    return S.cached(("evmbal", h), 30, get)


def evm_link(S, a):
    """native account -> the EVM address it claimed (EvmAccountsMapping), plus that address's EVM balance"""
    h = S.cached(("nat2evm", a), 300, lambda: S.sub().query("EvmAccountsMapping", "EthereumAddresses", [a]).value)
    if not h:
        return None
    h = h.lower() if isinstance(h, str) else "0x" + bytes(h).hex()
    return {"address": h, "balance": evm_balance(S, h)}


CRX = "https://validator.crxanode.com/api/cycle/{}"  # community rewards tracker for Humanode cycles (credited on the page)


def crx_cycle(S, n):
    """one Humanode reward cycle from crxanode, trimmed; finished cycles are cached for a day"""
    import urllib.request
    def get():
        req = urllib.request.Request(CRX.format(n), headers={"User-Agent": "vp-explorer"})
        with urllib.request.urlopen(req, timeout=25) as r:
            return json.load(r)
    d = S.cached(("crx", n), 600, get)
    if not d:
        return None
    vs = [{"address": v.get("address"), "eligible": bool(v.get("eligible")), "pass": v.get("passCount"), "fail": v.get("failCount"),
           "reward": v.get("rewardHmnd"), "estimate": v.get("estimatedRewardHmnd")} for v in d.get("validators", [])]
    cyc = [{"n": c.get("phraseNumber"), "ongoing": bool(c.get("isOngoing")), "paid": bool(c.get("paid")), "pending": bool(c.get("pending")),
            "approvals": c.get("pendingApprovalsCount"), "threshold": c.get("pendingThreshold"), "per_validator": c.get("pendingRewardHmnd"),
            "start": c.get("startTime") or c.get("start"), "end": c.get("endTime") or c.get("end")} for c in d.get("allCycles", [])]
    return {"cycle": n, "price_usd": d.get("hmndPriceUsd"), "validators": vs, "cycles": cyc}


RICH = os.environ.get("RICH_FILE", "/data/evm-indexer/humanode-rich.json")


def richlist(ws, out, top=200):
    """walk System.Account once (run from cron every few hours): top holders + supply split"""
    from substrateinterface import SubstrateInterface
    s = SubstrateInterface(url=ws)
    tot = {"free": 0, "reserved": 0, "frozen": 0}
    acc = []
    holders = 0
    for k, v in s.query_map("System", "Account", page_size=500, max_results=10 ** 7):
        d = (v.value or {}).get("data", {})
        free, res = int(d.get("free", 0)), int(d.get("reserved", 0))
        fr = int(d.get("frozen", max(int(d.get("misc_frozen", 0)), int(d.get("fee_frozen", 0)))))
        tot["free"] += free; tot["reserved"] += res; tot["frozen"] += min(fr, free)
        if free + res > 0:
            holders += 1
        acc.append((free + res, k.value, free, res, min(fr, free)))
        if len(acc) > top * 4:
            acc.sort(reverse=True); del acc[top:]
        time.sleep(0.002)
    acc.sort(reverse=True)
    issuance = int(s.query("Balances", "TotalIssuance").value)
    res = {"at": int(time.time()), "issuance": str(issuance), "holders": holders,
           "free": str(tot["free"]), "reserved": str(tot["reserved"]), "frozen": str(tot["frozen"]),
           "transferable": str(tot["free"] - tot["frozen"]),
           "top": [{"address": a, "total": str(t), "free": str(f), "reserved": str(r), "frozen": str(z)} for t, a, f, r, z in acc[:top]]}
    tmp = out + ".tmp"
    with open(tmp, "w") as fh:
        json.dump(res, fh)
    os.replace(tmp, out)
    print(f"richlist: {holders} holders, top {len(res['top'])}", flush=True)


def route(S, db, p, q):
    meta = dict(db.execute("SELECT k, v FROM meta").fetchall())
    snap = json.loads(meta.get("snapshot") or "{}")
    sym, dec, ss58 = (meta.get("token") or "HMND:18:5234").split(":")
    if p == ["status"]:
        last = db.execute("SELECT n, ts FROM blocks ORDER BY n DESC LIMIT 100").fetchall()
        bt = (last[0][1] - last[-1][1]) / (last[0][0] - last[-1][0]) if len(last) > 1 else None
        return 200, {"chain": meta.get("chain"), "symbol": sym, "decimals": int(dec), "ss58": int(ss58),
                     "head": int(meta.get("head", 0)), "tip": int(meta.get("tip", 0)), "indexed_from": int(meta.get("back") or meta.get("from") or 0),
                     "live_from": int(meta.get("from", 0)), "history_done": int(meta.get("back") or 0) <= 1, "history_progress": back_progress(meta),
                     "block_time": bt, "session": snap.get("session"), "epoch": snap.get("epoch"),
                     "validators": len(snap.get("validators", [])), "bioauthed": snap.get("bioauthed"),
                     "issuance": snap.get("issuance"),
                     "signed_indexed": db.execute("SELECT COALESCE(SUM(signed),0) FROM daily").fetchone()[0],
                     "transfers_indexed": db.execute("SELECT COALESCE(SUM(transfers),0) FROM daily").fetchone()[0],
                     "node_seen": int(meta.get("head_seen", 0)), "now": int(time.time())}, 3
    if p == ["names"]:
        return 200, {"tag": NAME_TAG, "names": dict(db.execute("SELECT a, name FROM names").fetchall()),
                     "telemetry": dict(db.execute("SELECT a, name FROM tnames").fetchall())}, 60
    if p == ["validators"]:
        tip, head = int(meta.get("tip", 0)), int(meta.get("head", 0))
        sess_from = tip - 600  # ~1 hour of blocks
        cnt = dict(db.execute("SELECT author, COUNT(*) FROM blocks NOT INDEXED WHERE n>? GROUP BY author", (sess_from,)).fetchall())  # 600 rows by rowid, not the whole author index
        # last block per validator: one index seek each (blocks_author), never a scan of the whole table on the SAN
        last = {}
        for v in snap.get("validators", []):
            r = db.execute("SELECT n FROM blocks WHERE author=? ORDER BY n DESC LIMIT 1", (v.get("address"),)).fetchone()
            last[v.get("address")] = r[0] if r else None
        # Is the last hour fully indexed? If not, "0 blocks" means "we don't know", never "the node made none".
        have = db.execute("SELECT COUNT(*) FROM blocks WHERE n>? AND n<=?", (sess_from, tip)).fetchone()[0]
        try:
            gap = db.execute("SELECT lo, hi FROM gaps WHERE hi>? AND lo<=? LIMIT 1", (sess_from, tip)).fetchone()
        except sqlite3.OperationalError:  # older database without the gaps table
            gap = None
        why = ("indexer started less than an hour ago" if time.time() - int(meta.get("started", 0)) < 3600 else
               f"blocks {gap[0]}..{gap[1]} were not indexed" if gap else
               f"indexer is {head - tip} blocks behind" if head - tip > 20 else
               f"only {have} of 600 blocks indexed" if have < 590 else
               "node not seen for 5 min" if time.time() - int(meta.get("head_seen") or 0) > 300 else None)
        vs = snap.get("validators", [])
        for v in vs:
            v["blocks_1h"] = cnt.get(v["address"], 0) if not why else None
            v["last_block"] = last.get(v["address"])
        return 200, {"at": snap.get("at"), "session": snap.get("session"), "epoch": snap.get("epoch"), "validators": vs,
                     "blocks_1h_complete": not why, "blocks_1h_note": why}, 20
    if p == ["blocks"]:
        before = int(q.get("before", 1 << 62))
        extra = "AND signed>0" if q.get("nonempty") else ""
        r = db.execute(f"SELECT * FROM blocks WHERE n<? {extra} ORDER BY n DESC LIMIT ?", (before, lim(q)))
        return 200, {"blocks": rows(r)}, 3
    if p[:1] == ["block"] and len(p) == 2:
        b = db.execute("SELECT * FROM blocks WHERE n=?", (int(p[1]),)).fetchone()
        if not b:
            return 404, {"error": "block not indexed", "indexed_from": int(meta.get("back") or meta.get("from", 0))}, 5
        x = rows(db.execute("SELECT * FROM xts WHERE n=? ORDER BY i", (b["n"],)))
        t = rows(db.execute("SELECT * FROM xfers WHERE n=? ORDER BY ei", (b["n"],)))
        return 200, {"block": dict(b), "extrinsics": x, "transfers": t}, 60
    if p == ["extrinsics"]:
        bn, bi = cursor(q)
        r = db.execute("SELECT * FROM xts WHERE n<? OR (n=? AND i<?) ORDER BY n DESC, i DESC LIMIT ?", (bn, bn, bi, lim(q)))
        return 200, {"extrinsics": rows(r)}, 3
    if p[:1] == ["extrinsic"] and len(p) == 2:
        key = p[1]
        if "-" in key:
            n, i = map(int, key.split("-"))
            x = db.execute("SELECT * FROM xts WHERE n=? AND i=?", (n, i)).fetchone()
        else:
            x = db.execute("SELECT * FROM xts WHERE hash=?", (key.lower(),)).fetchone()
        if not x:
            return 404, {"error": "extrinsic not indexed"}, 10
        t = rows(db.execute("SELECT * FROM xfers WHERE n=? AND i=?", (x["n"], x["i"])))
        return 200, {"extrinsic": dict(x), "transfers": t}, 60
    if p == ["transfers"]:
        bn, bi = cursor(q)
        r = db.execute("SELECT * FROM xfers WHERE n<? OR (n=? AND ei<?) ORDER BY n DESC, ei DESC LIMIT ?", (bn, bn, bi, lim(q)))
        return 200, {"transfers": rows(r)}, 3
    if p[:1] == ["account"] and len(p) == 2:
        a = p[1]
        if not (40 <= len(a) <= 60 and a.isalnum()):
            raise ValueError("bad address")
        info = S.cached(("acct", a), 15, lambda: S.sub().query("System", "Account", [a]).value)
        x = rows(db.execute("SELECT * FROM xts WHERE signer=? ORDER BY n DESC, i DESC LIMIT 50", (a,)))
        t = rows(db.execute("SELECT * FROM xfers WHERE frm=? OR too=? ORDER BY n DESC, ei DESC LIMIT 50", (a, a)))
        authored = db.execute("SELECT COUNT(*), MAX(n) FROM blocks WHERE author=?", (a,)).fetchone()
        v = next((v for v in snap.get("validators", []) if v["address"] == a), None)
        d = (info or {}).get("data", {}) if isinstance(info, dict) else {}
        evm = evm_link(S, a)
        return 200, {"address": a, "free": str(d.get("free")) if d else None, "reserved": str(d.get("reserved")) if d else None,
                     "frozen": str(d.get("frozen", d.get("misc_frozen"))) if d else None,
                     "nonce": (info or {}).get("nonce") if isinstance(info, dict) else None,
                     "validator": v, "blocks_authored": authored[0], "last_block": authored[1],
                     "extrinsics": x, "transfers": t, "indexed_from": int(meta.get("back") or meta.get("from", 0)),
                     "evm": evm}, 10
    if p[:1] == ["evm"] and len(p) == 2:
        h = p[1].lower()
        if not (len(h) == 42 and h.startswith("0x") and all(c in "0123456789abcdef" for c in h[2:])):
            raise ValueError("bad evm address")
        nat = S.cached(("evm2nat", h), 300, lambda: S.sub().query("EvmAccountsMapping", "Accounts", [h]).value)
        return 200, {"evm": h, "native": nat or None, "balance": evm_balance(S, h)}, 60
    if p == ["uptime"]:
        cur = db.execute("SELECT MAX(sess) FROM blocks").fetchone()[0]
        if cur is None:
            return 200, {"epochs": [], "validators": []}, 60
        n_ep = lim(q, 42, 84)
        lo = cur - n_ep + 1
        eps = [dict(r) for r in db.execute("SELECT sess, MIN(n) AS first, MAX(n) AS last, MIN(ts) AS start, COUNT(*) AS blocks "
                                           "FROM blocks WHERE sess>=? GROUP BY sess ORDER BY sess", (lo,))]
        cnt = defaultdict(dict)
        for se, au, c in db.execute("SELECT sess, author, COUNT(*) FROM blocks WHERE sess>=? AND author IS NOT NULL GROUP BY sess, author", (lo,)):
            cnt[au][se] = c
        sets = defaultdict(set)
        for se, a in db.execute("SELECT sess, a FROM sessvals WHERE sess>=?", (lo,)):
            sets[se].add(a)
        size = {se: len(v) for se, v in sets.items()}
        current = [v["address"] for v in snap.get("validators", [])]
        others = sorted(set(cnt) - set(current))
        vrows = []
        for a in current + others:
            cells = []
            for e in eps:
                se = e["sess"]
                inset = a in sets.get(se, ()) if sets.get(se) else a in cnt and se in cnt[a]
                cells.append(cnt[a].get(se, 0) if inset else None)
            vrows.append({"address": a, "cells": cells, "current": a in current})
        for e in eps:
            e["set_size"] = size.get(e["sess"])
            e["complete"] = e["sess"] < cur
        return 200, {"epochs": eps, "validators": vrows}, 60
    if p == ["rewards"]:
        n = q.get("cycle")
        if n is None:
            first = crx_cycle(S, 145)
            if not first:
                return 502, {"error": "rewards tracker not reachable"}, 30
            live = [c for c in first["cycles"] if c["n"] is not None]
            n = max((c["n"] for c in live if not c["ongoing"]), default=145)
            if n != 145:
                first = crx_cycle(S, n)
            return 200, first, 300
        d = crx_cycle(S, int(n))
        return (200, d, 300) if d else (502, {"error": "rewards tracker not reachable"}, 30)
    if p == ["sethistory"]:
        cur = db.execute("SELECT MAX(sess) FROM sessvals").fetchone()[0]
        if cur is None:
            return 200, {"events": []}, 60
        lo = cur - lim(q, 42, 200)
        sets = defaultdict(set)
        for se, a in db.execute("SELECT sess, a FROM sessvals WHERE sess>=?", (lo,)):
            sets[se].add(a)
        start = dict(db.execute("SELECT sess, MIN(ts) FROM blocks WHERE sess>=? GROUP BY sess", (lo,)).fetchall())
        ses = sorted(sets)
        ev = []
        for prev, se in zip(ses, ses[1:]):
            j, l = sorted(sets[se] - sets[prev]), sorted(sets[prev] - sets[se])
            ev.append({"sess": se, "ts": start.get(se), "size": len(sets[se]), "joined": j, "left": l})
        return 200, {"events": ev[::-1], "sessions": len(ses)}, 120
    if p == ["rich"]:
        try:
            with open(RICH) as fh:
                d = json.load(fh)
        except Exception:
            return 503, {"error": "rich list not built yet"}, 60
        d["top"] = d["top"][:lim(q, 100, 200)]
        return 200, d, 600
    if p == ["daily"]:
        r = db.execute("SELECT * FROM daily ORDER BY day DESC LIMIT ?", (lim(q, 30, 365),))
        return 200, {"days": rows(r)[::-1]}, 300
    return 404, {"error": "unknown path"}, 60


class Api(BaseHTTPRequestHandler):
    server_version = "sub-api"
    sys_version = ""

    def log_message(self, *a):
        pass

    def send(self, code, obj, cache=5):
        body = json.dumps(obj, separators=(",", ":"), default=str).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", f"public, max-age={cache}")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        S = self.server
        ip = self.headers.get("X-Forwarded-For", self.client_address[0]).split(",")[-1].strip()  # last hop = Apache's view
        if not S.allow(ip):
            return self.send(429, {"error": "slow down"}, 0)
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        parts = [x for x in u.path.split("/") if x]
        if parts[:1] == ["v1"]:
            parts = parts[1:]
        # Same question within a few seconds -> same answer from memory, and only one request computes it
        # (the bot, the dashboard and every open explorer tab ask the same things).
        key = u.path + "?" + u.query
        hit = S.resp.get(key)
        if hit and time.time() < hit[0]:
            return self.send(*hit[1])
        with S.key_lock(key):
            hit = S.resp.get(key)
            if hit and time.time() < hit[0]:
                return self.send(*hit[1])
            if not S.busy.acquire(timeout=8):  # the database is on the SAN: never let requests pile up
                return self.send(503, {"error": "busy, try again"}, 0)
            try:
                db = sqlite3.connect(f"file:{S.dbpath}?mode=ro", uri=True, timeout=5)
                db.row_factory = sqlite3.Row
                try:
                    code, obj, cache = route(S, db, parts, q)
                finally:
                    db.close()
                if code == 200:
                    S.resp[key] = (time.time() + max(5, min(int(cache or 0), 30)), (code, obj, cache))
                    if len(S.resp) > 3000:
                        S.resp.clear()
                self.send(code, obj, cache)
            except ValueError as e:
                self.send(400, {"error": str(e)}, 0)
            except Exception as e:
                self.send(500, {"error": "internal"}, 0)
                print(f"api error {self.path}: {e}", file=sys.stderr, flush=True)
            finally:
                S.busy.release()


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, addr, dbpath, ws, rps):
        super().__init__(addr, Api)
        self.dbpath, self.ws, self.rps = dbpath, ws, rps
        self.hits, self.cache, self.lock, self._sub = defaultdict(list), {}, threading.Lock(), None
        self.busy = threading.BoundedSemaphore(6)  # at most 6 requests read the database at once
        self.resp, self._klocks = {}, {}

    def key_lock(self, key):
        with self.lock:
            if len(self._klocks) > 3000:
                self._klocks.clear()
            return self._klocks.setdefault(key, threading.Lock())

    def sub(self):
        from substrateinterface import SubstrateInterface
        if self._sub is None:
            self._sub = SubstrateInterface(url=self.ws)
        return self._sub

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
                val = fn()  # one at a time: the websocket client is not thread-safe
            except Exception:
                self._sub = None
                return None
            if len(self.cache) > 5000:
                self.cache.clear()
            self.cache[key] = (now, val)
            return val


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["index", "serve", "once", "rich"])
    ap.add_argument("--ws", default="ws://127.0.0.1:9944")
    ap.add_argument("--db", default="/data/evm-indexer/humanode.db")
    ap.add_argument("--interval", type=float, default=6)
    ap.add_argument("--pace", type=float, default=0.2, help="pause between blocks when catching up")
    ap.add_argument("--listen", default="127.0.0.1:8791")
    ap.add_argument("--rps", type=float, default=8)
    ap.add_argument("--archive-ws", default="", help="archive node websocket for history (e.g. wss://explorer-rpc-ws.mainnet.stages.humanode.io)")
    ap.add_argument("--archive-http", default="", help="same archive over HTTP, for batched raw blocks")
    ap.add_argument("--hist-rate", type=float, default=40, help="history blocks per second")
    ap.add_argument("--hist-chunk", type=int, default=50)
    ap.add_argument("--floor", type=int, default=1)
    ap.add_argument("--telemetry", default="", help="telemetry feed URL (node names by validator address), e.g. wss://data.telemetry.humanode.io/feed/")
    ap.add_argument("--hide", default=os.environ.get("HIDE", ""), help="comma-separated addresses never to name (or env HIDE)")
    ap.add_argument("--own", default="hmsgiSFsdVZmJm3Jrbhq85tUvZP4rfH8zioVQ9rKjvc59q6QR", help="comma-separated addresses allowed to use reserved names")
    a = ap.parse_args()
    a.own = set(x for x in a.own.split(",") if x)
    a.hide = set(x.strip() for x in a.hide.split(",") if x.strip())
    os.makedirs(os.path.dirname(os.path.abspath(a.db)), exist_ok=True)
    if a.cmd == "once":  # dry run: decode the latest finalized block and the validator snapshot, store nothing
        ix = Indexer.__new__(Indexer); ix.a = a
        from substrateinterface import SubstrateInterface
        ix.s = SubstrateInterface(url=a.ws)
        n = ix.s.get_block_number(ix.s.get_chain_finalised_head())
        for k in range(n - 30, n + 1):
            d = ix.block(k)
            if d["rows"] or d["xfers"] or k == n:
                print(json.dumps({x: d[x] for x in ("n", "ts", "author", "xc", "ec", "signed", "rows", "xfers")}, default=str)[:1500])
        ix.db = sqlite3.connect(":memory:"); ix.db.executescript(SCHEMA); migrate(ix.db); ix.snapshot()
        sn = json.loads(ix.meta("snapshot"))
        vs = sn["validators"]
        print("validators", len(vs), "| bioauth set", sum(1 for v in vs if v["bioauth_expires"]),
              "| heartbeat true", sum(1 for v in vs if v["heartbeat"]), "| disabled", sum(1 for v in vs if v["disabled"]))
        print("digest logs of latest block:", str(ix.s.get_block(block_hash=ix.s.get_block_hash(n))["header"].get("digest"))[:300])
        return
    if a.cmd == "rich":
        return richlist(a.ws, RICH)
    if a.cmd == "index":
        ix = Indexer(a)
        signal.signal(signal.SIGTERM, lambda *_: setattr(ix, "stop", True))
        ix.run()
    else:
        con = sqlite3.connect(a.db, timeout=30); con.executescript(SCHEMA); migrate(con); con.close()
        host, port = a.listen.rsplit(":", 1)
        srv = Server((host, int(port)), a.db, a.ws, a.rps)
        print(f"API on http://{a.listen}", flush=True)
        srv.serve_forever()


if __name__ == "__main__":
    main()
