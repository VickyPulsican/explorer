#!/usr/bin/env python3
"""Vicky_Pulsican Node Alerts: a public Telegram bot anyone can use to watch their own node.

  Redbelly   role changes (governor / candidate / jailed / tombstoned), new jailings and faulty downgrades
  Humanode   bioauth: 1 day left, 2 hours left, expired, renewed; leaving / rejoining the set
  GenesisL1  validator jailed / unjailed, left or joined the active set

A button dashboard (inline keyboards, edited in place), add-a-node flow, per-node cards with live status,
network status, and alerts as cards with buttons. Reads only public data (the explorer's indexer APIs and a
GL1 REST endpoint). Standard library only. Deep link from the explorer: t.me/<bot>?start=<rb|hm|gl1>_<address>.

Environment:
  TOKEN_FILE  file holding the BotFather token (default /etc/vp-alertbot/token); never printed or logged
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
SITE = "https://vickypulsican.com"
EXPLORER = "https://explorer.vickypulsican.com/#"
MAX_WATCH = 10
TG = "https://api.telegram.org/bot" + TOKEN + "/"
CHAINS = {"redbelly": "Redbelly", "humanode": "Humanode", "genesisl1": "GenesisL1"}
ICON = {"redbelly": "🔴", "humanode": "🧬", "genesisl1": "🔷"}
ALIAS = {"rb": "redbelly", "rbn": "redbelly", "redbelly": "redbelly", "hm": "humanode", "hmnd": "humanode", "humanode": "humanode",
         "gl1": "genesisl1", "genesis": "genesisl1", "genesisl1": "genesisl1"}
ASK = {"redbelly": "Send your <b>Redbelly node address</b> (0x…) or its <b>hostname</b>.",
       "humanode": "Send your <b>Humanode validator address</b> (starts with <code>hm</code>).",
       "genesisl1": "Send your <b>GenesisL1 validator operator address</b> (<code>genesisvaloper1…</code>)."}
LINE = "━━━━━━━━━━━━━━━━━━"
e = html.escape


def log(*a):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), *a, flush=True)


def get(url, timeout=20):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "vp-alertbot"}), timeout=timeout) as r:
        return json.load(r)


def tg(method, **params):
    for k, v in list(params.items()):
        if isinstance(v, (dict, list)):
            params[k] = json.dumps(v)
    data = urllib.parse.urlencode(params).encode()
    with urllib.request.urlopen(TG + method, data=data, timeout=40) as r:
        return json.load(r)


def kb(*rows):
    """rows of (text, callback_data) or (text, 'url:https://…')"""
    return {"inline_keyboard": [[{"text": t, "url": d[4:]} if d.startswith("url:") else {"text": t, "callback_data": d} for t, d in row] for row in rows if row]}


def say(chat, text, markup=None):
    try:
        p = dict(chat_id=chat, text=text, parse_mode="HTML", disable_web_page_preview="true")
        if markup:
            p["reply_markup"] = markup
        tg("sendMessage", **p)
    except Exception as x:
        log("send failed", chat, type(x).__name__)  # message text and token never logged


def edit(chat, mid, text, markup=None):
    try:
        p = dict(chat_id=chat, message_id=mid, text=text, parse_mode="HTML", disable_web_page_preview="true")
        if markup:
            p["reply_markup"] = markup
        tg("editMessageText", **p)
    except Exception as x:
        if "400" not in str(type(x)) + str(getattr(x, "code", "")):
            log("edit failed", chat, type(x).__name__)


def db():
    os.makedirs(os.path.dirname(DB), exist_ok=True)
    c = sqlite3.connect(DB)
    c.execute("CREATE TABLE IF NOT EXISTS watch(id INTEGER PRIMARY KEY, chat INTEGER, chain TEXT, addr TEXT, label TEXT, state TEXT, added INTEGER, UNIQUE(chat, chain, addr))")
    c.execute("CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT)")
    c.execute("CREATE TABLE IF NOT EXISTS pending(chat INTEGER PRIMARY KEY, chain TEXT, at INTEGER)")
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
    return {"role": n.get("role"), "jailings": n.get("jailings"), "faulty": n.get("faulty_downgrades"), "host": n.get("host"), "queue": n.get("queue")}


def hm_state(a, cache):
    if "hm" not in cache:
        cache["hm"] = {v["address"]: v for v in get(HMND + "/v1/validators").get("validators", [])}
    v = cache["hm"].get(a)
    return {"in_set": bool(v), "exp": (v or {}).get("bioauth_expires")}


def gl1_state(a):
    v = get(f"{GL1}/cosmos/staking/v1beta1/validators/{a}")["validator"]
    return {"jailed": bool(v.get("jailed")), "status": v.get("status"), "moniker": v.get("description", {}).get("moniker")}


def state_of(chain, a, cache=None):
    return rb_state(a) if chain == "redbelly" else hm_state(a, cache if cache is not None else {}) if chain == "humanode" else gl1_state(a)


def link(chain, a):
    return {"redbelly": f"{EXPLORER}/redbelly/node/{a}", "humanode": f"{EXPLORER}/humanode/account/{a}", "genesisl1": f"{EXPLORER}/genesisl1/validator/{a}"}[chain]


def left(ms):
    s = ms / 1000 - time.time()
    if s <= 0:
        return "expired"
    return f"{int(s // 86400)}d {int(s % 86400 // 3600)}h" if s >= 86400 else f"{int(s // 3600)}h {int(s % 3600 // 60)}m"


def badge(chain, st):
    """one short status line for a node"""
    if not st:
        return "⚪ status unknown"
    if chain == "redbelly":
        r = st.get("role")
        icon = {"governor": "👑", "candidate": "🟢", "jailed": "🚨", "tombstoned": "⛔"}.get(r, "⚪")
        q = f" · queue #{st['queue']}" if r == "candidate" and st.get("queue") else ""
        return f"{icon} {e(str(r or 'registered')).capitalize()}{q} · jailings {st.get('jailings') or 0}/5"
    if chain == "humanode":
        if not st.get("in_set"):
            return "⛔ Not in the validator set"
        if not st.get("exp"):
            return "🟢 In the set (fixed set)"
        ms = st["exp"] - time.time() * 1000
        return f"{'🚨' if ms < 7200000 else '⏰' if ms < 86400000 else '🟢'} Bioauth {left(st['exp'])} left"
    if st.get("jailed"):
        return "🚨 Jailed"
    return "🟢 Active" if st.get("status") == "BOND_STATUS_BONDED" else "⚪ Not in the active set"


def bar(ms, total=7 * 86400000, n=10):
    f = max(0, min(n, round(ms / total * n)))
    return "▰" * f + "▱" * (n - f)


# ---------- what changed ----------
def diff(chain, label, old, new):
    """returns ([(title, body)], state to keep)"""
    out, name = [], f"<b>{e(label)}</b>"
    if chain == "redbelly":
        if old and old.get("role") != new.get("role"):
            icon = {"governor": "👑", "candidate": "🟢", "jailed": "🚨", "tombstoned": "⛔"}.get(new.get("role"), "ℹ️")
            out.append((f"{icon} Role changed", f"{name} is now <b>{e(str(new.get('role')))}</b>\n<i>was {e(str(old.get('role')))}</i>"))
        if old and (new.get("jailings") or 0) > (old.get("jailings") or 0):
            out.append(("🚨 Node jailed", f"{name} was jailed.\nJailings: <b>{new['jailings']}/5</b>"))
        if old and (new.get("faulty") or 0) > (old.get("faulty") or 0):
            out.append(("⚠️ Faulty downgrade", f"{name} got a faulty downgrade.\nCount: <b>{new['faulty']}/5</b>"))
    elif chain == "humanode":
        exp, keep = new.get("exp"), dict(new)
        keep["w24"], keep["w2"] = (old or {}).get("w24"), (old or {}).get("w2")
        if old and old.get("exp") and exp and exp > old["exp"] + 3600000:
            out.append(("✅ Bioauth renewed", f"{name}\n{bar(exp - time.time() * 1000)} <b>{left(exp)}</b> left"))
            keep["w24"] = keep["w2"] = None
        if exp:
            ms = exp - time.time() * 1000
            if 0 < ms <= 2 * 3600000 and keep.get("w2") != exp:
                out.append(("🚨 Bioauth expires soon", f"{name}\n{bar(ms)} <b>{left(exp)}</b> left\n\nScan your face in the Humanode app <b>now</b>."))
                keep["w2"] = keep["w24"] = exp
            elif 2 * 3600000 < ms <= 86400000 and keep.get("w24") != exp:
                out.append(("⏰ Bioauth reminder", f"{name}\n{bar(ms)} <b>{left(exp)}</b> left\n\nPlan your next scan."))
                keep["w24"] = exp
        if old and old.get("in_set") and not new.get("in_set"):
            out.append(("⛔ Left the validator set", f"{name} is no longer in the set (bioauth expired or not bonded).\nScan again in the Humanode app."))
        if old and not old.get("in_set") and new.get("in_set"):
            out.append(("✅ Back in the set", f"{name} is back in the validator set."))
        return out, keep
    elif chain == "genesisl1":
        if old and not old.get("jailed") and new.get("jailed"):
            out.append(("🚨 Validator jailed", f"{name} was <b>jailed</b>."))
        if old and old.get("jailed") and not new.get("jailed"):
            out.append(("✅ Unjailed", f"{name} is unjailed."))
        if old and old.get("status") != new.get("status") and not (new.get("jailed") and not old.get("jailed")):
            st = {"BOND_STATUS_BONDED": "in the active set", "BOND_STATUS_UNBONDING": "out of the active set (unbonding)", "BOND_STATUS_UNBONDED": "unbonded"}
            out.append(("ℹ️ Set status changed", f"{name} is now {st.get(new.get('status'), e(str(new.get('status'))))}."))
    return out, new


def alert_card(chain, wid, addr, title, body):
    text = f"<b>{title}</b>\n{LINE}\n{ICON[chain]} <b>{CHAINS[chain]}</b>\n{body}\n\n<i>{time.strftime('%d %b %Y · %H:%M UTC', time.gmtime())}</i>"
    return text, kb([("🔍 Open in explorer", "url:" + link(chain, addr))], [("📋 My nodes", "nodes"), ("🔕 Stop this alert", f"rm:{wid}")])


def check_all(c):
    cache = {}
    for wid, chat, chain, addr, label, state in c.execute("SELECT id, chat, chain, addr, label, state FROM watch").fetchall():
        try:
            new = state_of(chain, addr, cache)
        except Exception as x:
            log("check failed", chain, addr[:10], type(x).__name__)
            continue
        old = json.loads(state) if state else None
        msgs, keep = diff(chain, label, old, new)
        for title, body in msgs:
            say(chat, *alert_card(chain, wid, addr, title, body))
        c.execute("UPDATE watch SET state=? WHERE id=?", (json.dumps(keep), wid))
    c.commit()


# ---------- screens ----------
def home(c, chat, first=None):
    L = c.execute("SELECT chain, label, state FROM watch WHERE chat=? ORDER BY id", (chat,)).fetchall()
    hi = f"Hi {e(first)}! " if first else ""
    lines = "\n".join(f"{ICON[ch]} <b>{e(l)}</b>\n      {badge(ch, json.loads(s) if s else None)}" for ch, l, s in L) or "<i>No nodes yet. Tap ➕ to add one.</i>"
    text = (f"🛡 <b>Vicky_Pulsican · Node Alerts</b>\n{LINE}\n{hi}Get a message the moment something changes on your node.\n\n"
            f"📡 <b>Your watchlist</b> ({len(L)}/{MAX_WATCH})\n{lines}\n\n"
            f"⏱ Checked every {CHECK // 60} min · 🔒 public chain data only")
    return text, kb([("➕ Redbelly", "add:redbelly"), ("➕ Humanode", "add:humanode"), ("➕ GenesisL1", "add:genesisl1")],
                    [("📋 My nodes", "nodes"), ("📊 Network status", "net")],
                    [("🔔 What you get", "what"), ("❓ Help", "help")],
                    [("🔍 Explorer", "url:" + EXPLORER + "/"), ("🌐 Website", "url:" + SITE)],
                    [("🔄 Refresh", "home")])


def nodes_screen(c, chat):
    L = c.execute("SELECT id, chain, addr, label, state FROM watch WHERE chat=? ORDER BY id", (chat,)).fetchall()
    if not L:
        return f"📋 <b>My nodes</b>\n{LINE}\n<i>You are not watching anything yet.</i>", kb([("➕ Add a node", "addmenu")], [("⬅️ Back", "home")])
    body = "\n\n".join(f"{i}. {ICON[ch]} <b>{e(l)}</b> · {CHAINS[ch]}\n      {badge(ch, json.loads(s) if s else None)}" for i, (_, ch, a, l, s) in enumerate(L, 1))
    rows = [[(f"{i}. 🔍 {l[:18]}", f"node:{wid}"), ("🗑 Remove", f"rm:{wid}")] for i, (wid, ch, a, l, s) in enumerate(L, 1)]
    return f"📋 <b>My nodes</b> ({len(L)}/{MAX_WATCH})\n{LINE}\n{body}", kb(*rows, [("➕ Add", "addmenu"), ("⬅️ Back", "home")])


def node_screen(c, chat, wid):
    r = c.execute("SELECT chain, addr, label FROM watch WHERE id=? AND chat=?", (wid, chat)).fetchone()
    if not r:
        return nodes_screen(c, chat)
    ch, a, l = r
    try:
        st = state_of(ch, a)
    except Exception:
        st = None
    det = ""
    if st and ch == "redbelly":
        det = f"Role: <b>{e(str(st.get('role')))}</b>\nQueue: <b>{st.get('queue') or '—'}</b>\nJailings: <b>{st.get('jailings') or 0}/5</b> · Faulty: <b>{st.get('faulty') or 0}/5</b>"
    elif st and ch == "humanode" and st.get("exp"):
        ms = st["exp"] - time.time() * 1000
        det = f"Bioauth: {bar(ms)} <b>{left(st['exp'])}</b>\nExpires: <b>{time.strftime('%d %b · %H:%M UTC', time.gmtime(st['exp'] / 1000))}</b>"
    elif st and ch == "genesisl1":
        det = f"Moniker: <b>{e(st.get('moniker') or '—')}</b>\nJailed: <b>{'yes' if st.get('jailed') else 'no'}</b>"
    text = f"{ICON[ch]} <b>{e(l)}</b>\n{LINE}\n{CHAINS[ch]} · <code>{e(a)}</code>\n\n{badge(ch, st)}\n{det}\n\n<i>live · {time.strftime('%H:%M UTC', time.gmtime())}</i>"
    return text, kb([("🔍 Open in explorer", "url:" + link(ch, a))], [("🔄 Refresh", f"node:{wid}"), ("🗑 Remove", f"rm:{wid}")], [("⬅️ My nodes", "nodes")])


def net_screen():
    parts = []
    try:
        n = get(RBN + "/v1/network", 15)
        g = get(RBN + "/v1/nodes", 60)
        parts.append(f"🔴 <b>Redbelly</b>\n      👑 {g.get('governors')} governors · 🟢 {g.get('candidates')} candidates · 🚨 {len(g.get('jailed', []))} jailed"
                     + (f"\n      💲 RBNT ${n['price_usd']:.5f}" if n.get("price_usd") else ""))
    except Exception:
        parts.append("🔴 <b>Redbelly</b>\n      <i>not reachable right now</i>")
    try:
        s = get(HMND + "/v1/status", 15)
        parts.append(f"🧬 <b>Humanode</b>\n      🛡 {s.get('validators')} validators · 👤 {s.get('bioauthed')} verified humans\n      ⏱ epoch {s.get('epoch')}")
    except Exception:
        parts.append("🧬 <b>Humanode</b>\n      <i>not reachable right now</i>")
    try:
        p = get(GL1 + "/cosmos/staking/v1beta1/pool", 15)["pool"]
        v = get(GL1 + "/cosmos/staking/v1beta1/validators?status=BOND_STATUS_BONDED&pagination.limit=300", 20)
        parts.append(f"🔷 <b>GenesisL1</b>\n      🛡 {len(v.get('validators', []))} active validators\n      🔒 {int(p['bonded_tokens']) / 1e18:,.0f} L1 staked")
    except Exception:
        parts.append("🔷 <b>GenesisL1</b>\n      <i>not reachable right now</i>")
    return (f"📊 <b>Network status</b>\n{LINE}\n" + "\n\n".join(parts) + f"\n\n<i>{time.strftime('%d %b · %H:%M UTC', time.gmtime())}</i>",
            kb([("🔄 Refresh", "net"), ("🔍 Explorer", "url:" + EXPLORER + "/")], [("⬅️ Back", "home")]))


WHAT = (f"🔔 <b>What you get</b>\n{LINE}\n"
        "🔴 <b>Redbelly</b>\n      👑 became governor / back to candidate\n      🚨 jailed · ⛔ tombstoned\n      ⚠️ faulty downgrades\n\n"
        "🧬 <b>Humanode</b>\n      ⏰ bioauth 1 day before expiry\n      🚨 bioauth 2 hours before expiry\n      ✅ renewed · ⛔ left the set\n\n"
        "🔷 <b>GenesisL1</b>\n      🚨 jailed · ✅ unjailed\n      ℹ️ joined / left the active set\n\n"
        "<i>Every alert links to your node in the explorer.</i>")
HELP = (f"❓ <b>Help</b>\n{LINE}\n"
        "Tap <b>➕</b> on the home screen and send your node's address, or use commands:\n\n"
        "<code>/watch redbelly 0x…</code>  or a hostname\n<code>/watch humanode hm…</code>\n<code>/watch genesisl1 genesisvaloper1…</code>\n\n"
        "/nodes — your nodes\n/status — network status\n/stop — remove everything\n\n"
        "🔒 Only your Telegram chat ID and the addresses you add are stored. /stop deletes them.\n"
        "Made by <b>Vicky_Pulsican</b> · independent validator.")
BACK = kb([("⬅️ Back", "home")])


def add(c, chat, chain, q):
    q = q.strip()
    if chain not in CHAINS:
        return say(chat, "Which chain? Use redbelly, humanode or genesisl1.", BACK)
    if c.execute("SELECT COUNT(*) FROM watch WHERE chat=?", (chat,)).fetchone()[0] >= MAX_WATCH:
        return say(chat, f"You already watch {MAX_WATCH} nodes. Remove one first.", kb([("📋 My nodes", "nodes")]))
    bad = lambda m: say(chat, f"❌ {m}", kb([("🔁 Try again", f"add:{chain}"), ("⬅️ Home", "home")]))
    try:
        if chain == "redbelly":
            a, host = rb_lookup(q)
            if not a:
                return bad("No Redbelly node with that address or hostname.")
            st = rb_state(a)
            if not st.get("role") and not st.get("host"):
                return bad("That address is not a registered Redbelly node.")
            label = st.get("host") or host or a[:10] + "…"
        elif chain == "humanode":
            if not re.fullmatch(r"hm[1-9A-HJ-NP-Za-km-z]{40,60}", q):
                return bad("That does not look like a Humanode address (it starts with hm).")
            a, st = q, hm_state(q, {})
            label = a[:8] + "…" + a[-4:]
        else:
            if not re.fullmatch(r"genesisvaloper1[0-9a-z]{38}", q):
                return bad("Send the validator's operator address (genesisvaloper1…).")
            a, st = q, gl1_state(q)
            label = st.get("moniker") or a[:16] + "…"
    except Exception as x:
        log("add failed", chain, type(x).__name__)
        return bad("Could not read that right now. Try again in a minute.")
    _, keep = diff(chain, label, None, st)
    try:
        c.execute("INSERT INTO watch(chat, chain, addr, label, state, added) VALUES(?,?,?,?,?,?)", (chat, chain, a, label, json.dumps(keep), int(time.time())))
        c.commit()
    except sqlite3.IntegrityError:
        return say(chat, f"ℹ️ You already watch <b>{e(label)}</b>.", kb([("📋 My nodes", "nodes")]))
    wid = c.execute("SELECT id FROM watch WHERE chat=? AND chain=? AND addr=?", (chat, chain, a)).fetchone()[0]
    say(chat, f"✅ <b>Now watching</b>\n{LINE}\n{ICON[chain]} <b>{e(label)}</b> · {CHAINS[chain]}\n{badge(chain, st)}\n\n<i>I will message you the moment it changes.</i>",
        kb([("🔍 Open in explorer", "url:" + link(chain, a))], [("📋 My nodes", "nodes"), ("➕ Add another", "addmenu")], [("🏠 Home", "home")]))


def on_callback(c, q):
    chat, mid, d = q["message"]["chat"]["id"], q["message"]["message_id"], q.get("data", "")
    try:
        tg("answerCallbackQuery", callback_query_id=q["id"])
    except Exception:
        pass
    if d == "home":
        return edit(chat, mid, *home(c, chat, q.get("from", {}).get("first_name")))
    if d == "nodes":
        return edit(chat, mid, *nodes_screen(c, chat))
    if d.startswith("node:"):
        return edit(chat, mid, *node_screen(c, chat, int(d[5:])))
    if d == "net":
        return edit(chat, mid, *net_screen())
    if d == "what":
        return edit(chat, mid, WHAT, BACK)
    if d == "help":
        return edit(chat, mid, HELP, BACK)
    if d == "addmenu":
        return edit(chat, mid, f"➕ <b>Add a node</b>\n{LINE}\nWhich network?", kb([("🔴 Redbelly", "add:redbelly"), ("🧬 Humanode", "add:humanode"), ("🔷 GenesisL1", "add:genesisl1")], [("⬅️ Back", "home")]))
    if d.startswith("add:") and d[4:] in CHAINS:
        c.execute("INSERT OR REPLACE INTO pending VALUES(?,?,?)", (chat, d[4:], int(time.time()))); c.commit()
        return say(chat, f"{ICON[d[4:]]} {ASK[d[4:]]}", {"force_reply": True, "input_field_placeholder": "paste the address here"})
    if d.startswith("rm:"):
        r = c.execute("SELECT label FROM watch WHERE id=? AND chat=?", (int(d[3:]), chat)).fetchone()
        if r:
            c.execute("DELETE FROM watch WHERE id=? AND chat=?", (int(d[3:]), chat)); c.commit()
        return edit(chat, mid, *nodes_screen(c, chat))


def on_message(c, m):
    chat, text = m["chat"]["id"], (m.get("text") or "").strip()
    first = m.get("from", {}).get("first_name")
    if not text:
        return
    if not text.startswith("/"):
        p = c.execute("SELECT chain, at FROM pending WHERE chat=?", (chat,)).fetchone()
        if p and time.time() - p[1] < 900:
            c.execute("DELETE FROM pending WHERE chat=?", (chat,)); c.commit()
            return add(c, chat, p[0], text.split()[0])
        return say(chat, *home(c, chat, first))
    cmd, _, rest = text.partition(" ")
    cmd = cmd.split("@")[0].lower()
    if cmd == "/start":
        if rest.strip():  # deep link from the explorer: <chain>_<address>
            ch, _, a = rest.strip().partition("_")
            return add(c, chat, ALIAS.get(ch.lower(), ""), a)
        return say(chat, *home(c, chat, first))
    if cmd == "/watch":
        p = rest.split()
        if len(p) < 2:
            return say(chat, f"➕ <b>Add a node</b>\n{LINE}\nWhich network?", kb([("🔴 Redbelly", "add:redbelly"), ("🧬 Humanode", "add:humanode"), ("🔷 GenesisL1", "add:genesisl1")]))
        return add(c, chat, ALIAS.get(p[0].lower(), ""), p[1])
    if cmd in ("/nodes", "/list"):
        return say(chat, *nodes_screen(c, chat))
    if cmd == "/status":
        return say(chat, *net_screen())
    if cmd == "/help":
        return say(chat, HELP, BACK)
    if cmd == "/stop":
        c.execute("DELETE FROM watch WHERE chat=?", (chat,)); c.execute("DELETE FROM pending WHERE chat=?", (chat,)); c.commit()
        return say(chat, "🗑 <b>Everything removed.</b>\nYour chat and addresses are deleted. /start to come back.")
    say(chat, *home(c, chat, first))


def setup():
    try:
        tg("setMyCommands", commands=[{"command": "start", "description": "Home dashboard"}, {"command": "nodes", "description": "My nodes"},
                                      {"command": "watch", "description": "Add a node"}, {"command": "status", "description": "Network status"},
                                      {"command": "help", "description": "How it works"}, {"command": "stop", "description": "Remove everything"}])
        tg("setMyShortDescription", short_description="Alerts for your Redbelly, Humanode and GenesisL1 nodes. By Vicky_Pulsican.")
        tg("setMyDescription", description="Get a Telegram message the moment something changes on your validator: Redbelly governor/jail, Humanode bioauth expiry, GenesisL1 jail. Free, public chain data only. Made by Vicky_Pulsican.")
    except Exception as x:
        log("setup failed", type(x).__name__)


def main():
    c = db()
    setup()
    off = int((c.execute("SELECT v FROM kv WHERE k='offset'").fetchone() or [0])[0])
    last, seen = 0, {}
    log("alertbot up")
    while True:
        try:
            r = tg("getUpdates", offset=off, timeout=25, allowed_updates=["message", "callback_query"])
            for u in r.get("result", []):
                off = u["update_id"] + 1
                m, q = u.get("message"), u.get("callback_query")
                chat = (m or (q or {}).get("message") or {}).get("chat", {})
                if chat.get("type") != "private":
                    continue
                cid = chat["id"]
                seen[cid] = [t for t in seen.get(cid, []) if t > time.time() - 60] + [time.time()]
                if len(seen[cid]) > 30:  # simple flood guard
                    continue
                try:
                    on_message(c, m) if m else on_callback(c, q)
                except Exception as x:
                    log("handler error", type(x).__name__)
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
