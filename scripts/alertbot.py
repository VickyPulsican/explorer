#!/usr/bin/env python3
"""Vicky_Pulsican Explorer alerts: a public Telegram bot anyone can use to watch their own node.

  Redbelly   role changes (governor / candidate / jailed / tombstoned), new jailings and faulty downgrades
  Humanode   bioauth: 1 day left, 2 hours left, expired, renewed
  GenesisL1  validator jailed / unjailed, left or joined the active set

Reads only our own public data (the explorer's indexer APIs and a GL1 REST endpoint). Standard library only.
Users subscribe with /watch or straight from the explorer through a t.me/<bot>?start=<chain>_<address> link.

Environment:
  TOKEN_FILE  file holding the BotFather token (default /etc/vp-alertbot/token); never printed
  DB          sqlite file (default /var/lib/vp-alertbot/bot.db)
  RBN_API     default http://127.0.0.1:8790     (Redbelly indexer API)
  HMND_API    default http://127.0.0.1:8791     (Humanode indexer API)
  GL1_REST    default https://api.gl1infra.online
  CHECK_SEC   default 300
"""
import html, json, os, re, sqlite3, time, urllib.parse, urllib.request

TOKEN = open(os.environ.get("TOKEN_FILE", "/etc/vp-alertbot/token")).read().strip()
DB = os.environ.get("DB", "/var/lib/vp-alertbot/bot.db")
RBN = os.environ.get("RBN_API", "http://127.0.0.1:8790").rstrip("/")
HMND = os.environ.get("HMND_API", "http://127.0.0.1:8791").rstrip("/")
GL1 = os.environ.get("GL1_REST", "https://api.gl1infra.online").rstrip("/")
CHECK = int(os.environ.get("CHECK_SEC", "300"))
EXPLORER = "https://explorer.vickypulsican.com/#"
MAX_WATCH = 10
TG = "https://api.telegram.org/bot" + TOKEN + "/"
CHAINS = {"redbelly": "Redbelly", "humanode": "Humanode", "genesisl1": "GenesisL1"}
ALIAS = {"rb": "redbelly", "rbn": "redbelly", "redbelly": "redbelly", "hm": "humanode", "hmnd": "humanode", "humanode": "humanode",
         "gl1": "genesisl1", "genesis": "genesisl1", "genesisl1": "genesisl1"}
e = html.escape


def log(*a):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), *a, flush=True)


def get(url, timeout=20):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "vp-alertbot"}), timeout=timeout) as r:
        return json.load(r)


def tg(method, **params):
    data = urllib.parse.urlencode(params).encode()
    with urllib.request.urlopen(TG + method, data=data, timeout=40) as r:
        return json.load(r)


def say(chat, text):
    try:
        tg("sendMessage", chat_id=chat, text=text, parse_mode="HTML", disable_web_page_preview="true")
    except Exception as x:
        log("send failed", chat, type(x).__name__)  # message text and token never logged


def db():
    os.makedirs(os.path.dirname(DB), exist_ok=True)
    c = sqlite3.connect(DB)
    c.execute("CREATE TABLE IF NOT EXISTS watch(id INTEGER PRIMARY KEY, chat INTEGER, chain TEXT, addr TEXT, label TEXT, state TEXT, added INTEGER, UNIQUE(chat, chain, addr))")
    c.execute("CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT)")
    return c


# ---------- reading each chain ----------
def rb_lookup(q):
    q = q.lower()
    if re.fullmatch(r"0x[0-9a-f]{40}", q):
        return q, None
    g = get(RBN + "/v1/nodes", 60)
    for n in g.get("nodes", []) + g.get("jailed", []) + g.get("tombstoned", []):
        if n.get("host", "").lower() == q:
            return n["address"].lower(), n["host"]
    return None, None


def rb_state(a):
    n = get(f"{RBN}/v1/node/{a}", 60)
    return {"role": n.get("role"), "jailings": n.get("jailings"), "faulty": n.get("faulty_downgrades"), "host": n.get("host")}


def hm_state(a, cache):
    if "hm" not in cache:
        cache["hm"] = {v["address"]: v for v in get(HMND + "/v1/validators").get("validators", [])}
    v = cache["hm"].get(a)
    return {"in_set": bool(v), "exp": (v or {}).get("bioauth_expires")}


def gl1_state(a):
    v = get(f"{GL1}/cosmos/staking/v1beta1/validators/{a}")["validator"]
    return {"jailed": bool(v.get("jailed")), "status": v.get("status"), "moniker": v.get("description", {}).get("moniker")}


def link(chain, a):
    return {"redbelly": f"{EXPLORER}/redbelly/node/{a}", "humanode": f"{EXPLORER}/humanode/account/{a}", "genesisl1": f"{EXPLORER}/genesisl1/validator/{a}"}[chain]


def left(ms):
    s = ms / 1000 - time.time()
    if s <= 0:
        return "expired"
    return f"{int(s // 86400)} d {int(s % 86400 // 3600)} h" if s >= 86400 else f"{int(s // 3600)} h {int(s % 3600 // 60)} m"


# ---------- what changed ----------
def diff(chain, label, old, new):
    """returns (messages, state to keep)"""
    msgs, name = [], f"<b>{e(label)}</b>"
    if chain == "redbelly":
        if old and old.get("role") != new.get("role"):
            icon = {"governor": "👑", "candidate": "🟢", "jailed": "🚨", "tombstoned": "⛔"}.get(new.get("role"), "ℹ️")
            msgs.append(f"{icon} Redbelly node {name} is now <b>{e(str(new.get('role')))}</b> (was {e(str(old.get('role')))}).")
        if old and (new.get("jailings") or 0) > (old.get("jailings") or 0):
            msgs.append(f"🚨 Redbelly node {name} was jailed. Jailings: {new['jailings']}/5.")
        if old and (new.get("faulty") or 0) > (old.get("faulty") or 0):
            msgs.append(f"⚠️ Redbelly node {name} got a faulty downgrade: {new['faulty']}/5.")
    elif chain == "humanode":
        exp, keep = new.get("exp"), dict(new)
        keep["w24"], keep["w2"] = (old or {}).get("w24"), (old or {}).get("w2")
        if old and old.get("exp") and exp and exp > old["exp"] + 3600000:
            msgs.append(f"✅ Humanode {name}: bioauth renewed, {left(exp)} left.")
            keep["w24"] = keep["w2"] = None
        if exp:
            ms = exp - time.time() * 1000
            if 0 < ms <= 2 * 3600000 and keep.get("w2") != exp:
                msgs.append(f"🚨 Humanode {name}: bioauth expires in <b>{left(exp)}</b>. Scan your face in the Humanode app now.")
                keep["w2"] = keep["w24"] = exp
            elif 2 * 3600000 < ms <= 86400000 and keep.get("w24") != exp:
                msgs.append(f"⏰ Humanode {name}: bioauth expires in <b>{left(exp)}</b>. Plan your next scan.")
                keep["w24"] = exp
        if old and old.get("in_set") and not new.get("in_set"):
            msgs.append(f"⛔ Humanode {name} left the validator set (bioauth expired or not bonded). Scan again in the Humanode app.")
        if old and not old.get("in_set") and new.get("in_set"):
            msgs.append(f"✅ Humanode {name} is back in the validator set.")
        return msgs, keep
    elif chain == "genesisl1":
        if old and not old.get("jailed") and new.get("jailed"):
            msgs.append(f"🚨 GenesisL1 validator {name} was <b>jailed</b>.")
        if old and old.get("jailed") and not new.get("jailed"):
            msgs.append(f"✅ GenesisL1 validator {name} is unjailed.")
        if old and old.get("status") != new.get("status") and not (new.get("jailed") and not old.get("jailed")):
            st = {"BOND_STATUS_BONDED": "in the active set", "BOND_STATUS_UNBONDING": "out of the active set (unbonding)", "BOND_STATUS_UNBONDED": "unbonded"}
            msgs.append(f"ℹ️ GenesisL1 validator {name} is now {st.get(new.get('status'), e(str(new.get('status'))))}.")
    return msgs, new


def check_all(c):
    cache = {}
    for wid, chat, chain, addr, label, state in c.execute("SELECT id, chat, chain, addr, label, state FROM watch").fetchall():
        try:
            new = rb_state(addr) if chain == "redbelly" else hm_state(addr, cache) if chain == "humanode" else gl1_state(addr)
        except Exception as x:
            log("check failed", chain, addr[:10], type(x).__name__)
            continue
        old = json.loads(state) if state else None
        msgs, keep = diff(chain, label, old, new)
        for m in msgs:
            say(chat, m + f'\n<a href="{link(chain, addr)}">Open in the explorer</a>')
        c.execute("UPDATE watch SET state=? WHERE id=?", (json.dumps(keep), wid))
    c.commit()


# ---------- commands ----------
HELP = ("<b>Vicky_Pulsican Explorer alerts</b>\n"
        "Get a message when something changes on your node.\n\n"
        "/watch redbelly &lt;node address or hostname&gt;\n"
        "/watch humanode &lt;validator address&gt;\n"
        "/watch genesisl1 &lt;genesisvaloper…&gt;\n"
        "/list — what you watch\n/unwatch &lt;number&gt; — stop one\n/stop — stop everything\n\n"
        "Redbelly: role changes, jailings, faulty downgrades. Humanode: bioauth 1 day and 2 hours before it expires. "
        "GenesisL1: jailed, unjailed, active set changes. Checks run every few minutes. Up to 10 watches per chat.")


def add(c, chat, chain, q):
    q = q.strip()
    if chain not in CHAINS:
        return say(chat, "Which chain? Use redbelly, humanode or genesisl1.")
    if c.execute("SELECT COUNT(*) FROM watch WHERE chat=?", (chat,)).fetchone()[0] >= MAX_WATCH:
        return say(chat, f"You already watch {MAX_WATCH} things. /unwatch one first.")
    try:
        if chain == "redbelly":
            a, host = rb_lookup(q)
            if not a:
                return say(chat, "No Redbelly node with that address or hostname.")
            st = rb_state(a)
            if not st.get("role") and not st.get("host"):
                return say(chat, "That address is not a registered Redbelly node.")
            label = st.get("host") or host or a[:10] + "…"
            info = f"role: {e(str(st.get('role')))}, jailings {st.get('jailings')}/5"
        elif chain == "humanode":
            if not re.fullmatch(r"hm[1-9A-HJ-NP-Za-km-z]{40,60}", q):
                return say(chat, "That does not look like a Humanode address (it starts with hm).")
            a, st = q, hm_state(q, {})
            label = a[:8] + "…" + a[-4:]
            info = f"bioauth {left(st['exp'])} left" if st.get("exp") else ("in the set" if st["in_set"] else "not in the validator set right now")
        else:
            if not re.fullmatch(r"genesisvaloper1[0-9a-z]{38}", q):
                return say(chat, "Send the validator's operator address (genesisvaloper1…).")
            a, st = q, gl1_state(q)
            label = st.get("moniker") or a[:16] + "…"
            info = ("jailed" if st["jailed"] else "active" if st["status"] == "BOND_STATUS_BONDED" else "not in the active set")
    except Exception as x:
        log("add failed", chain, type(x).__name__)
        return say(chat, "Could not read that right now. Try again in a minute.")
    _, keep = diff(chain, label, None, st)
    try:
        c.execute("INSERT INTO watch(chat, chain, addr, label, state, added) VALUES(?,?,?,?,?,?)", (chat, chain, a, label, json.dumps(keep), int(time.time())))
        c.commit()
    except sqlite3.IntegrityError:
        return say(chat, f"You already watch <b>{e(label)}</b>.")
    say(chat, f"👀 Watching {CHAINS[chain]} <b>{e(label)}</b> — {info}.\nI will message you when it changes.")


def handle(c, m):
    chat, text = m["chat"]["id"], (m.get("text") or "").strip()
    if not text.startswith("/"):
        return
    cmd, _, rest = text.partition(" ")
    cmd = cmd.split("@")[0].lower()
    if cmd == "/start":
        if rest:  # deep link from the explorer: <chain>_<address>
            ch, _, a = rest.strip().partition("_")
            return add(c, chat, ALIAS.get(ch.lower(), ""), a)
        return say(chat, HELP)
    if cmd == "/help":
        return say(chat, HELP)
    if cmd == "/watch":
        p = rest.split()
        if len(p) < 2:
            return say(chat, "Usage: /watch redbelly|humanode|genesisl1 &lt;address&gt;")
        return add(c, chat, ALIAS.get(p[0].lower(), ""), p[1])
    if cmd == "/list":
        L = c.execute("SELECT chain, label FROM watch WHERE chat=? ORDER BY id", (chat,)).fetchall()
        return say(chat, "\n".join(f"{i}. {CHAINS[ch]} — <b>{e(l)}</b>" for i, (ch, l) in enumerate(L, 1)) if L else "You are not watching anything yet. /help")
    if cmd == "/unwatch":
        L = c.execute("SELECT id, label FROM watch WHERE chat=? ORDER BY id", (chat,)).fetchall()
        try:
            wid, label = L[int(rest) - 1]
        except Exception:
            return say(chat, "Send /unwatch with the number from /list.")
        c.execute("DELETE FROM watch WHERE id=?", (wid,)); c.commit()
        return say(chat, f"Stopped watching <b>{e(label)}</b>.")
    if cmd == "/stop":
        c.execute("DELETE FROM watch WHERE chat=?", (chat,)); c.commit()
        return say(chat, "Stopped everything. Your chat is removed. /start to come back.")


def main():
    c = db()
    off = int((c.execute("SELECT v FROM kv WHERE k='offset'").fetchone() or [0])[0])
    last, seen = 0, {}
    log("alertbot up")
    while True:
        try:
            r = tg("getUpdates", offset=off, timeout=25, allowed_updates='["message"]')
            for u in r.get("result", []):
                off = u["update_id"] + 1
                m = u.get("message")
                if m and m.get("chat", {}).get("type") == "private":
                    chat = m["chat"]["id"]
                    seen[chat] = [t for t in seen.get(chat, []) if t > time.time() - 60] + [time.time()]
                    if len(seen[chat]) <= 20:  # simple flood guard
                        handle(c, m)
            c.execute("INSERT OR REPLACE INTO kv VALUES('offset', ?)", (str(off),)); c.commit()
        except Exception as x:
            log("poll error", type(x).__name__)
            time.sleep(5)
        if time.time() - last >= CHECK:
            last = time.time()
            try:
                check_all(c)
            except Exception as x:
                log("check error", type(x).__name__)


if __name__ == "__main__":
    main()
