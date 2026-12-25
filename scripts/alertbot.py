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
import base64, hashlib, html, json, os, re, socket, sqlite3, ssl, time, urllib.parse, urllib.request

TOKEN = open(os.environ.get("TOKEN_FILE", "/etc/vp-alertbot/token")).read().strip()
DB = os.environ.get("DB", "/var/lib/vp-alertbot/bot.db")
RBN = os.environ.get("RBN_API", "http://127.0.0.1:8790").rstrip("/")
HMND = os.environ.get("HMND_API", "http://127.0.0.1:8791").rstrip("/")
GL1 = os.environ.get("GL1_REST", "https://api.gl1infra.online").rstrip("/")
CHECK = int(os.environ.get("CHECK_SEC", "300"))
# Private ops questions ("why is Vicky busy?"): only these Telegram user ids, data from the ops dashboard on this server
ADMINS = {int(x) for x in os.environ.get("ADMIN_IDS", "").replace(" ", "").split(",") if x.isdigit()}
OPS = os.environ.get("OPS_API", "http://127.0.0.1:8795").rstrip("/")
SITE = "https://vickypulsican.com"
EXPLORER = "https://explorer.vickypulsican.com/#"
MAX_WATCH = 10
TG = "https://api.telegram.org/bot" + TOKEN + "/"
CHAINS = {"redbelly": "Redbelly", "humanode": "Humanode", "genesisl1": "GenesisL1"}
ICON = {"redbelly": "⛓", "humanode": "🧬", "genesisl1": "🔷"}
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
    c.execute("CREATE TABLE IF NOT EXISTS prefs(chat INTEGER PRIMARY KEY, daily INTEGER DEFAULT 0)")
    return c


# ---------- reading each chain ----------
ONE = 10 ** 18


def rpc(url, method, params=None, timeout=8):
    ctx = ssl.create_default_context()
    req = urllib.request.Request(url, data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params or []}).encode(),
                                 headers={"Content-Type": "application/json", "User-Agent": "vp-alertbot"})
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
        return json.load(r).get("result")


def cert_days(host, port, timeout=6):
    """days until the node's TLS certificate expires (None if it could not be read)"""
    try:
        ctx = ssl.create_default_context()
        with socket.create_connection((host, port), timeout=timeout) as sk, ctx.wrap_socket(sk, server_hostname=host) as ss:
            return int((ssl.cert_time_to_seconds(ss.getpeercert()["notAfter"]) - time.time()) // 86400)
    except Exception:
        return None


def rb_lookup(q):
    q = q.lower()
    if re.fullmatch(r"0x[0-9a-f]{40}", q):
        return q, None
    g = get(RBN + "/v1/nodes", 60)
    for n in g.get("nodes", []) + g.get("jailed", []) + g.get("tombstoned", []):
        if n.get("host", "").lower() == q:
            return n["address"].lower(), n["host"]
    return None, None


def rb_state(a, cache=None):
    cache = {} if cache is None else cache
    n = get(f"{RBN}/v1/node/{a}", 60)
    if "tip" not in cache:
        try:
            cache["tip"] = get(RBN + "/v1/status", 15).get("tip")
        except Exception:
            cache["tip"] = None
        try:
            g = get(RBN + "/v1/nodes", 60)
            cache["limit"] = g.get("paid_candidate_limit")
        except Exception:
            cache["limit"] = None
    st = {"role": n.get("role"), "jailings": n.get("jailings"), "faulty": n.get("faulty_downgrades"), "host": n.get("host"), "queue": n.get("queue"),
          "stake": int(n.get("stake") or 0) / ONE, "withdrawable": int(n.get("withdrawable") or 0) / ONE, "owed": int(n.get("owed") or 0) / ONE,
          "last_gov": n.get("last_governor"), "limit": cache.get("limit"), "tip": cache.get("tip"),
          "identity_set": n.get("identity_set"), "bls_set": n.get("bls_set"), "put_forward": n.get("authorized")}
    for k, who in (("signer_bal", n.get("signer")), ("node_bal", n.get("address"))):
        try:
            st[k] = int(get(f"{RBN}/v1/address/{who}", 15).get("balance") or 0) / ONE
        except Exception:
            st[k] = None
    host, port, cport = n.get("host"), n.get("rpc_port") or 8545, n.get("consensus_port") or 1888
    st["height"], st["p2p"], st["cert"] = None, None, None
    if host:
        # the consensus port has to be open for the node to work; the RPC port is often private
        try:
            socket.create_connection((host, cport), timeout=6).close()
            st["p2p"] = True
        except Exception:
            st["p2p"] = False
        try:
            st["height"] = int(rpc(f"https://{host}:{port}", "eth_blockNumber"), 16)
        except Exception:
            pass
        st["cert"] = cert_days(host, cport) if st["p2p"] else None
        if st["cert"] is None and st["height"] is not None:
            st["cert"] = cert_days(host, port)
    st["behind"] = (st["tip"] - st["height"]) if st["tip"] and st["height"] else None
    return st


def hm_state(a, cache):
    if "hm" not in cache:
        cache["hm"] = {v["address"]: v for v in get(HMND + "/v1/validators").get("validators", [])}
        try:
            r = get(HMND + "/v1/rewards", 30)
            on = [x["n"] for x in r.get("cycles", []) if x.get("ongoing")]
            cache["cyc"] = {x["n"]: x for x in r.get("cycles", []) if x.get("n") is not None}
            cache["live"] = get(HMND + f"/v1/rewards?cycle={on[0]}", 30) if on else None
            cache["done"] = r
        except Exception:
            cache["cyc"], cache["live"], cache["done"] = {}, None, None
    v = cache["hm"].get(a)
    st = {"in_set": bool(v), "exp": (v or {}).get("bioauth_expires"), "blocks_1h": (v or {}).get("blocks_1h"), "disabled": bool((v or {}).get("disabled"))}
    lv = cache.get("live")
    if lv:
        me = next((x for x in lv.get("validators", []) if x.get("address") == a), None)
        st["cycle"], st["pass"], st["fail"] = lv.get("cycle"), (me or {}).get("pass"), (me or {}).get("fail")
        st["est"] = (me or {}).get("estimate")
    dn = cache.get("done")
    if dn:
        me = next((x for x in dn.get("validators", []) if x.get("address") == a), None)
        c = cache["cyc"].get(dn.get("cycle"), {})
        st["last_cycle"] = {"n": dn.get("cycle"), "eligible": bool((me or {}).get("eligible")), "pass": (me or {}).get("pass"),
                            "reward": (me or {}).get("reward") or (me or {}).get("estimate"), "paid": c.get("paid"), "pending": c.get("pending"),
                            "approvals": c.get("approvals"), "threshold": c.get("threshold")} if me else None
        st["price"] = dn.get("price_usd")
    return st


def _bech32(hrp, data):
    CH = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
    def poly(v):
        g, c = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3], 1
        for d in v:
            b = c >> 25; c = (c & 0x1ffffff) << 5 ^ d
            for i in range(5):
                c ^= g[i] if (b >> i) & 1 else 0
        return c
    acc, bits, out = 0, 0, []
    for x in data:
        acc = (acc << 8) | x; bits += 8
        while bits >= 5:
            bits -= 5; out.append((acc >> bits) & 31)
    if bits:
        out.append((acc << (5 - bits)) & 31)
    hx = [ord(x) >> 5 for x in hrp] + [0] + [ord(x) & 31 for x in hrp]
    pm = poly(hx + out + [0] * 6) ^ 1
    return hrp + "1" + "".join(CH[d] for d in out + [(pm >> 5 * (5 - i)) & 31 for i in range(6)])


def gl1_state(a, cache=None):
    cache = {} if cache is None else cache
    v = get(f"{GL1}/cosmos/staking/v1beta1/validators/{a}")["validator"]
    st = {"jailed": bool(v.get("jailed")), "status": v.get("status"), "moniker": v.get("description", {}).get("moniker"),
          "tokens": int(v.get("tokens") or 0) / ONE, "commission": round(float(v.get("commission", {}).get("commission_rates", {}).get("rate") or 0) * 100, 2)}
    if "gl1_rank" not in cache:
        try:
            vs = get(GL1 + "/cosmos/staking/v1beta1/validators?status=BOND_STATUS_BONDED&pagination.limit=300", 30).get("validators", [])
            vs.sort(key=lambda x: -int(x.get("tokens") or 0))
            cache["gl1_rank"] = {x["operator_address"]: i + 1 for i, x in enumerate(vs)}
            cache["gl1_total"] = sum(int(x.get("tokens") or 0) for x in vs) / ONE
            cache["gl1_window"] = int(get(GL1 + "/cosmos/slashing/v1beta1/params", 15)["params"]["signed_blocks_window"])
        except Exception:
            cache["gl1_rank"], cache["gl1_total"], cache["gl1_window"] = {}, None, None
    st["rank"] = cache["gl1_rank"].get(a)
    st["power"] = round(st["tokens"] / cache["gl1_total"] * 100, 2) if cache.get("gl1_total") and st["status"] == "BOND_STATUS_BONDED" else None
    st["window"] = cache.get("gl1_window")
    try:
        raw = base64.b64decode(v["consensus_pubkey"]["key"])
        vc = _bech32("genesisvalcons", hashlib.sha256(raw).digest()[:20])
        st["missed"] = int(get(f"{GL1}/cosmos/slashing/v1beta1/signing_infos/{vc}", 15)["val_signing_info"].get("missed_blocks_counter") or 0)
    except Exception:
        st["missed"] = None
    return st


def state_of(chain, a, cache=None):
    cache = {} if cache is None else cache
    return rb_state(a, cache) if chain == "redbelly" else hm_state(a, cache) if chain == "humanode" else gl1_state(a, cache)


def link(chain, a):
    return {"redbelly": f"{EXPLORER}/redbelly/node/{a}", "humanode": f"{EXPLORER}/humanode/account/{a}", "genesisl1": f"{EXPLORER}/genesisl1/validator/{a}"}[chain]


def left(ms):
    s = ms / 1000 - time.time()
    if s <= 0:
        return "expired"
    return f"{int(s // 86400)}d {int(s % 86400 // 3600)}h" if s >= 86400 else f"{int(s // 3600)}h {int(s % 3600 // 60)}m"


def num(x, d=2):
    return "—" if x is None else f"{x:,.{d}f}"


def badge(chain, st):
    """one short status line for a node"""
    if not st:
        return "⚪ status unknown"
    if chain == "redbelly":
        r = st.get("role")
        icon = {"governor": "👑", "candidate": "🪪", "jailed": "🚨", "tombstoned": "⛔"}.get(r, "•")
        q = f" · queue #{st['queue']}" if r == "candidate" and st.get("queue") else ""
        sync = (f" · ⏳ {st['behind']} behind" if (st.get("behind") or 0) > 20 else " · synced" if st.get("behind") is not None
                else " · online" if st.get("p2p") else " · not reachable" if st.get("p2p") is False else "")
        return f"{icon} {e(str(r or 'registered')).capitalize()}{q}{sync}"
    if chain == "humanode":
        if not st.get("in_set"):
            return "⛔ Not in the validator set"
        if not st.get("exp"):
            return "🛡 In the set (fixed set)"
        ms = st["exp"] - time.time() * 1000
        cy = f" · {st['pass']}/42 epochs" if st.get("pass") is not None else ""
        return f"{'🚨' if ms < 7200000 else '⏰' if ms < 86400000 else '🧬'} Bioauth {left(st['exp'])}{cy}"
    if st.get("jailed"):
        return "🚨 Jailed"
    if st.get("status") != "BOND_STATUS_BONDED":
        return "⚪ Not in the active set"
    return f"✅ Active · rank #{st.get('rank') or '—'}" + (f" · missed {st['missed']}" if st.get("missed") else "")


def health(chain, st):
    """🟢 all good · 🟠 needs attention · 🔴 problem"""
    if not st:
        return "⚪"
    if chain == "redbelly":
        if st.get("role") in ("jailed", "tombstoned") or st.get("p2p") is False:
            return "🔴"
        if st.get("bls_set") is False or st.get("identity_set") is False or st.get("put_forward") is False or (st.get("behind") or 0) > 100 or (st.get("signer_bal") is not None and st["signer_bal"] < 1) or (st.get("cert") is not None and st["cert"] <= 14):
            return "🟠"
        return "🟢"
    if chain == "humanode":
        if not st.get("in_set") or st.get("disabled"):
            return "🔴"
        if st.get("blocks_1h") == 0 or (st.get("exp") and st["exp"] - time.time() * 1000 < 86400000):
            return "🟠"
        return "🟢"
    if st.get("jailed"):
        return "🔴"
    return "🟢" if st.get("status") == "BOND_STATUS_BONDED" else "🟠"


def bar(ms, total=7 * 86400000, n=10):
    f = max(0, min(n, round(ms / total * n)))
    return "▰" * f + "▱" * (n - f)


def details(chain, st, a):
    """the full status block used by node cards and daily reports"""
    if not st:
        return "<i>status not available right now</i>"
    if chain == "redbelly":
        online = "✅ online (consensus port answers)" if st.get("p2p") else "❌ not reachable" if st.get("p2p") is False else "—"
        sync = ("✅ in sync" if (st.get("behind") or 0) <= 20 else f"⏳ {st['behind']} blocks behind") if st.get("height") is not None else "🔒 RPC is private, sync can't be read from outside"
        paid = ""
        if st.get("role") == "candidate" and st.get("queue") and st.get("limit"):
            paid = " · in the paid set" if st["queue"] <= st["limit"] else " · outside the paid set"
        cert = "" if st.get("cert") is None else f"\n🔐 TLS cert:  <b>{st['cert']} days</b> left"
        qtxt = f" · queue #{st['queue']}" if st.get("queue") else ""
        yn = lambda v: "✅" if v else "❌" if v is False else "—"
        ready = f"\n🗳 Draw ready:  identity {yn(st.get('identity_set'))} · BLS {yn(st.get('bls_set'))} · put forward {yn(st.get('put_forward'))}"
        return (f"👑 Role:  <b>{e(str(st.get('role')))}</b>{qtxt}{paid}\n"
                f"📡 Node:  {online}\n🔗 Chain block:  <b>{num(st.get('tip'), 0)}</b>\n🖥 Node block:  <b>{num(st.get('height'), 0) if st.get('height') is not None else '—'}</b>\n🔄 Sync:  {sync}{cert}\n\n"
                f"💎 Stake:  <b>{num(st.get('stake'))}</b> RBNT\n💵 Withdrawable:  <b>{num(st.get('withdrawable'))}</b> RBNT\n"
                f"💰 Rewards wallet:  <b>{num(st.get('node_bal'), 4)}</b> RBNT\n🕓 Owed, not paid yet:  <b>{num(st.get('owed'), 4)}</b> RBNT\n"
                f"🔏 Signing balance:  <b>{num(st.get('signer_bal'), 4)}</b> RBNT\n\n"
                f"🚨 Jailings:  <b>{st.get('jailings') or 0}/5</b> · ⚠️ Faulty:  <b>{st.get('faulty') or 0}/5</b>{ready}")
    if chain == "humanode":
        out = []
        if st.get("exp"):
            ms = st["exp"] - time.time() * 1000
            out.append(f"🧬 Bioauth:  {bar(ms)} <b>{left(st['exp'])}</b>\n⏰ Expires:  <b>{time.strftime('%d %b · %H:%M UTC', time.gmtime(st['exp'] / 1000))}</b>")
        out.append(f"🛡 In set:  <b>{'yes' if st.get('in_set') else 'no'}</b>{' · ⚠️ disabled' if st.get('disabled') else ''}\n⛏ Blocks last hour:  <b>{st.get('blocks_1h') if st.get('blocks_1h') is not None else '— (data being indexed)'}</b>")
        if st.get("cycle"):
            est = f" · est. <b>{num(st.get('est'), 1)}</b> HMND" if st.get("est") else ""
            out.append(f"📅 Cycle #{st['cycle']}:  <b>{st.get('pass') or 0}/42</b> epochs passed{est}")
        lc = st.get("last_cycle")
        if lc:
            pay = "✅ paid" if lc.get("paid") else f"⏳ multisig {lc.get('approvals')}/{lc.get('threshold')}" if lc.get("pending") else "🕓 not paid yet"
            out.append(f"🏁 Last cycle #{lc['n']}:  {'✅ eligible' if lc.get('eligible') else '❌ not eligible'} · {lc.get('pass')}/42"
                       + (f" · ~{num(lc.get('reward'), 1)} HMND" if lc.get("eligible") and lc.get("reward") else "") + f"\n💰 Payout:  {pay}")
        return "\n".join(out)
    miss = "—" if st.get("missed") is None else f"{st['missed']}" + (f" of last {st['window']:,}" if st.get("window") else "")
    return (f"🛡 Status:  <b>{'jailed' if st.get('jailed') else 'active' if st.get('status') == 'BOND_STATUS_BONDED' else 'inactive'}</b>\n"
            f"🏅 Rank:  <b>#{st.get('rank') or '—'}</b>" + (f" · {st['power']}% voting power" if st.get("power") else "") + "\n"
            f"💎 Bonded:  <b>{num(st.get('tokens'), 0)}</b> L1\n💼 Commission:  <b>{st.get('commission')}%</b>\n⛔ Missed blocks:  <b>{miss}</b>")


# ---------- what changed ----------
def diff(chain, label, old, new):
    """returns ([(title, body)], state to keep)"""
    out, name = [], f"<b>{e(label)}</b>"
    keep = dict(new)
    o = old or {}
    for k in ("ready_warned", "w24", "w2", "unreach", "behind_on", "low_sig", "cert_warned", "noblock", "noblock_on", "miss_on", "cyc_done", "cyc_paid", "gov_since"):
        if k in o and k not in keep:
            keep[k] = o[k]
    if chain == "redbelly":
        if old and o.get("role") != new.get("role"):
            icon = {"governor": "👑", "candidate": "🟢", "jailed": "🚨", "tombstoned": "⛔"}.get(new.get("role"), "ℹ️")
            extra = ""
            if o.get("role") == "governor" and o.get("gov_since"):
                extra = f"\n⏱ Governor term: <b>{(time.time() - o['gov_since']) / 3600:.1f} h</b>"
            out.append((f"{icon} Role changed", f"{name} is now <b>{e(str(new.get('role')))}</b>\n<i>was {e(str(o.get('role')))}</i>{extra}"))
            keep["gov_since"] = time.time() if new.get("role") == "governor" else None
        missing = [x for x, ok in (("identity key", new.get("identity_set")), ("BLS key", new.get("bls_set")), ("put forward for the governor draw", new.get("put_forward"))) if ok is False]
        if missing and o.get("ready_warned") != missing:
            out.append(("🗳 Not ready for the governor draw", f"{name}: missing <b>{', '.join(missing)}</b>.\nOnly authorized governors are paid as candidates from early 2027. Set it in the Node Operator dApp.\n\n💡 Also check your service has <code>--bls.privKeyFile</code>: since Coogee a governor without it signs nothing."))
            keep["ready_warned"] = missing
        elif not missing:
            if o.get("ready_warned"):
                out.append(("✅ Ready for the governor draw", f"{name}: identity key, BLS key and put forward are all set."))
            keep["ready_warned"] = None
        if old and (new.get("jailings") or 0) > (o.get("jailings") or 0):
            out.append(("🚨 Node jailed", f"{name} was jailed.\nJailings: <b>{new['jailings']}/5</b>"))
        if old and (new.get("faulty") or 0) > (o.get("faulty") or 0):
            out.append(("⚠️ Faulty downgrade", f"{name} got a faulty downgrade.\nCount: <b>{new['faulty']}/5</b>"))
        if new.get("host"):
            if new.get("p2p") is False:
                keep["unreach"] = (o.get("unreach") or 0) + 1
                if keep["unreach"] == 3:  # 3 checks in a row (~15 min) so a short blip or a restart is not reported
                    out.append(("🔌 Node not reachable", f"{name} has not answered on its consensus port for ~15 minutes.\nCheck that the node is running."))
            elif new.get("p2p"):
                if (o.get("unreach") or 0) >= 3:
                    out.append(("✅ Node reachable again", f"{name} answers again."))
                keep["unreach"] = 0
            if new.get("height") is not None:
                b = new.get("behind")
                if b is not None and b > 100 and not o.get("behind_on"):
                    out.append(("⏳ Node falling behind", f"{name} is <b>{b:,}</b> blocks behind the chain.\nNode block: {new['height']:,} · chain: {new['tip']:,}"))
                    keep["behind_on"] = True
                elif b is not None and b <= 20 and o.get("behind_on"):
                    out.append(("✅ Back in sync", f"{name} caught up with the chain."))
                    keep["behind_on"] = False
            cd = new.get("cert")
            if cd is not None and cd <= 14 and o.get("cert_warned") != cd // 7:
                out.append(("🔐 TLS certificate expiring", f"{name}: certificate expires in <b>{cd} days</b>.\nRenew it (certbot renew) before the node stops answering."))
                keep["cert_warned"] = cd // 7
        sb = new.get("signer_bal")
        if sb is not None and sb < 1 and not o.get("low_sig"):
            out.append(("⚠️ Low signing balance", f"{name}: signing address holds only <b>{sb:.4f}</b> RBNT.\nTop it up so the node can keep signing."))
            keep["low_sig"] = True
        elif sb is not None and sb >= 1:
            keep["low_sig"] = False
        if old and (new.get("owed") or 0) > (o.get("owed") or 0) + 1e-9:
            out.append(("💰 Rewards credited", f"{name} received <b>+{new['owed'] - (o.get('owed') or 0):,.4f}</b> RBNT\nCredited total: <b>{new['owed']:,.4f}</b> RBNT"))
        lim = new.get("limit")
        if old and lim and new.get("role") == "candidate" and o.get("queue") and new.get("queue"):
            if o["queue"] > lim >= new["queue"]:
                out.append(("🎯 Entered the paid set", f"{name} moved to queue <b>#{new['queue']}</b> (first {lim} are paid)."))
            elif o["queue"] <= lim < new["queue"]:
                out.append(("⚠️ Left the paid set", f"{name} moved to queue <b>#{new['queue']}</b> (first {lim} are paid)."))
    elif chain == "humanode":
        exp = new.get("exp")
        if old and o.get("exp") and exp and exp > o["exp"] + 3600000:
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
        if old and o.get("in_set") and not new.get("in_set"):
            out.append(("⛔ Left the validator set", f"{name} is no longer in the set (bioauth expired or not bonded).\nScan again in the Humanode app."))
        if old and not o.get("in_set") and new.get("in_set"):
            out.append(("✅ Back in the set", f"{name} is back in the validator set."))
        if new.get("blocks_1h") is None:  # explorer says the last hour is not fully indexed: no verdict, start counting again
            keep["noblock"] = 0
        elif new.get("in_set") and not new.get("disabled") and new.get("blocks_1h") == 0:
            keep["noblock"] = (o.get("noblock") or 0) + 1
            if keep["noblock"] == 3 and not o.get("noblock_on"):
                out.append(("⛏ No blocks produced", f"{name} has made <b>no blocks in the last hour</b> while in the set.\nCheck that the node is running and synced."))
                keep["noblock_on"] = True
        elif (new.get("blocks_1h") or 0) > 0:
            if o.get("noblock_on"):
                out.append(("✅ Producing blocks again", f"{name} made {new['blocks_1h']} blocks in the last hour."))
            keep["noblock"], keep["noblock_on"] = 0, False
        if old and new.get("disabled") and not o.get("disabled"):
            out.append(("⚠️ Validator disabled", f"{name} was disabled for this session (offline or missed heartbeats)."))
        lc = new.get("last_cycle")
        if lc and lc.get("n"):
            done, paid = list(o.get("cyc_done") or []), list(o.get("cyc_paid") or [])
            if old and lc["n"] not in done:
                out.append((f"🏁 Cycle #{lc['n']} complete", f"{name}: {'✅ eligible' if lc.get('eligible') else '❌ not eligible'} · <b>{lc.get('pass')}/42</b> epochs"
                            + (f"\nReward (estimate): <b>~{num(lc.get('reward'), 1)}</b> HMND" if lc.get("eligible") and lc.get("reward") else "")))
            if lc["n"] not in done:
                done.append(lc["n"])
            if lc.get("paid") and lc["n"] not in paid:
                if old and lc.get("eligible"):
                    px = new.get("price")
                    out.append((f"💰 Cycle #{lc['n']} paid", f"{name} received <b>{num(lc.get('reward'), 1)}</b> HMND" + (f" (≈ ${lc['reward'] * px:,.2f})" if px and lc.get("reward") else "")))
                paid.append(lc["n"])
            keep["cyc_done"], keep["cyc_paid"] = done[-10:], paid[-10:]
        return out, keep
    elif chain == "genesisl1":
        if old and not o.get("jailed") and new.get("jailed"):
            out.append(("🚨 Validator jailed", f"{name} was <b>jailed</b>."))
        if old and o.get("jailed") and not new.get("jailed"):
            out.append(("✅ Unjailed", f"{name} is unjailed."))
        if old and o.get("status") != new.get("status") and not (new.get("jailed") and not o.get("jailed")):
            st = {"BOND_STATUS_BONDED": "in the active set", "BOND_STATUS_UNBONDING": "out of the active set (unbonding)", "BOND_STATUS_UNBONDED": "unbonded"}
            out.append(("ℹ️ Set status changed", f"{name} is now {st.get(new.get('status'), e(str(new.get('status'))))}."))
        m0, m1 = o.get("missed"), new.get("missed")
        if old and m0 is not None and m1 is not None:
            if m1 - m0 >= 20 and not o.get("miss_on"):
                out.append(("⛔ Missing blocks", f"{name} missed <b>{m1 - m0}</b> blocks since the last check.\nMissed in window: {m1}" + (f" of {new['window']:,}" if new.get("window") else "")))
                keep["miss_on"] = True
            elif m1 <= m0 and o.get("miss_on"):
                out.append(("✅ Signing again", f"{name} stopped missing blocks."))
                keep["miss_on"] = False
        if old and o.get("commission") is not None and new.get("commission") != o.get("commission"):
            out.append(("💼 Commission changed", f"{name}: <b>{o['commission']}% → {new['commission']}%</b>"))
    return out, keep


def daily_on(c, chat):
    r = c.execute("SELECT daily FROM prefs WHERE chat=?", (chat,)).fetchone()
    return bool(r and r[0])


def daily_reports(c):
    """one status card per node, once a day at 03:00 UTC (08:00 PKT), for chats that turned it on"""
    day = time.strftime("%Y-%m-%d", time.gmtime())
    if time.gmtime().tm_hour < 3 or (c.execute("SELECT v FROM kv WHERE k='daily'").fetchone() or [""])[0] == day:
        return
    c.execute("INSERT OR REPLACE INTO kv VALUES('daily', ?)", (day,)); c.commit()
    cache = {}
    for (chat,) in c.execute("SELECT chat FROM prefs WHERE daily=1").fetchall():
        for wid, ch, a, l in c.execute("SELECT id, chain, addr, label FROM watch WHERE chat=? ORDER BY id", (chat,)).fetchall():
            try:
                st = state_of(ch, a, cache)
            except Exception:
                st = None
            say(chat, f"📅 <b>Daily report</b>\n{LINE}\n{health(ch, st)} <b>{e(l)}</b> · {CHAINS[ch]}\n{badge(ch, st)}\n\n{details(ch, st, a)}\n\n<i>{time.strftime('%d %b %Y · %H:%M UTC', time.gmtime())}</i>",
                kb([("🔍 Open in explorer", "url:" + link(ch, a))], [("📋 My nodes", "nodes"), ("📅 Daily report off", "daily")]))


def gl1_proposals(c):
    """tell everyone who watches a GenesisL1 validator about each new proposal in its voting period, once"""
    try:
        P = get(GL1 + "/cosmos/gov/v1beta1/proposals?proposal_status=2", 20).get("proposals", [])
    except Exception:
        return
    seen = set(json.loads((c.execute("SELECT v FROM kv WHERE k='gl1props'").fetchone() or ["[]"])[0]))
    first = not c.execute("SELECT 1 FROM kv WHERE k='gl1props'").fetchone()
    chats = [r[0] for r in c.execute("SELECT DISTINCT chat FROM watch WHERE chain='genesisl1'").fetchall()]
    for p in P:
        pid = str(p.get("proposal_id"))
        if pid in seen:
            continue
        seen.add(pid)
        if first:
            continue
        title = (p.get("content") or {}).get("title") or f"Proposal #{pid}"
        end = p.get("voting_end_time", "")[:16].replace("T", " ")
        for chat in chats:
            say(chat, f"🗳 <b>New GenesisL1 proposal #{pid}</b>\n{LINE}\n<b>{e(title)}</b>\n\n⏳ Voting ends: <b>{e(end)} UTC</b>\n\nValidators: don't forget to vote.",
                kb([("🔍 Open in explorer", "url:" + EXPLORER + "/genesisl1/governance")]))
    c.execute("INSERT OR REPLACE INTO kv VALUES('gl1props', ?)", (json.dumps(sorted(seen)[-200:]),)); c.commit()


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
    lines = "\n".join(f"{health(ch, json.loads(s) if s else None)} <b>{e(l)}</b> · {CHAINS[ch]}\n      {badge(ch, json.loads(s) if s else None)}" for ch, l, s in L) or "<i>No nodes yet. Tap ➕ to add one.</i>"
    text = (f"🛡 <b>Vicky_Pulsican · Node Alerts</b>\n{LINE}\n{hi}Get a message the moment something changes on your node.\n\n"
            f"📡 <b>Your watchlist</b> ({len(L)}/{MAX_WATCH})\n{lines}\n\n"
            f"🟢 all good · 🟠 needs a look · 🔴 problem\n⏱ Checked every {CHECK // 60} min · 🔒 public chain data only")
    return text, kb([("➕ Redbelly", "add:redbelly"), ("➕ Humanode", "add:humanode"), ("➕ GenesisL1", "add:genesisl1")],
                    [("📋 My nodes", "nodes"), ("📊 Network status", "net")],
                    [("🔔 What you get", "what"), (f"📅 Daily report: {'ON' if daily_on(c, chat) else 'OFF'}", "daily")],
                    [("❓ Help", "help")],
                    [("🔍 Explorer", "url:" + EXPLORER + "/"), ("🌐 Website", "url:" + SITE)],
                    [("🔄 Refresh", "home")])


def nodes_screen(c, chat):
    L = c.execute("SELECT id, chain, addr, label, state FROM watch WHERE chat=? ORDER BY id", (chat,)).fetchall()
    if not L:
        return f"📋 <b>My nodes</b>\n{LINE}\n<i>You are not watching anything yet.</i>", kb([("➕ Add a node", "addmenu")], [("⬅️ Back", "home")])
    body = "\n\n".join(f"{i}. {health(ch, json.loads(s) if s else None)} <b>{e(l)}</b> · {CHAINS[ch]}\n      {badge(ch, json.loads(s) if s else None)}" for i, (_, ch, a, l, s) in enumerate(L, 1))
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
    text = (f"{health(ch, st)} <b>{e(l)}</b>\n{LINE}\n{ICON[ch]} {CHAINS[ch]} · <code>{e(a)}</code>\n\n{badge(ch, st)}\n\n{details(ch, st, a)}"
            f"\n\n<i>live · {time.strftime('%d %b · %H:%M UTC', time.gmtime())}</i>")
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
        "🔴 <b>Redbelly</b>\n"
        "      👑 governor / candidate changes (with term length)\n      🚨 jailed · ⛔ tombstoned · ⚠️ faulty downgrades\n"
        "      🔌 node RPC not reachable · ⏳ falling behind\n      🔐 TLS certificate expiring · ⚠️ low signing balance\n"
        "      💰 rewards credited · 🎯 in / out of the paid set\n      🗳 identity / BLS key or put forward missing\n\n"
        "🧬 <b>Humanode</b>\n"
        "      ⏰ bioauth 1 day and 🚨 2 hours before expiry\n      ✅ renewed · ⛔ left / back in the set\n"
        "      ⛏ no blocks for an hour · ⚠️ disabled\n      🏁 cycle result · 💰 cycle paid\n\n"
        "🔷 <b>GenesisL1</b>\n"
        "      🚨 jailed · ✅ unjailed · ℹ️ active set changes\n      ⛔ missing blocks · 💼 commission changes\n      🗳 new governance proposals\n\n"
        "📅 <b>Daily report</b> (optional): a full status card for each node every morning.\n"
        "<i>Every alert links to your node in the explorer.</i>")
HELP = (f"❓ <b>Help</b>\n{LINE}\n"
        "Tap <b>➕</b> on the home screen and send your node's address, or use commands:\n\n"
        "<code>/watch redbelly 0x…</code>  or a hostname\n<code>/watch humanode hm…</code>\n<code>/watch genesisl1 genesisvaloper1…</code>\n\n"
        "/nodes — your nodes\n/status — network status\n/stop — remove everything\n\n"
        "⛓ <b>Redbelly tip:</b> since Coogee a governor signs superblocks with its BLS key. Make sure your service has <code>--bls.privKeyFile=/etc/redbelly/.blsprivkey</code> and that <code>rbbc deriveBlsPubKey</code> matches the key in the dApp. Without it the node signs nothing.\n\n"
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
    warn, keep = diff(chain, label, None, st)
    try:
        c.execute("INSERT INTO watch(chat, chain, addr, label, state, added) VALUES(?,?,?,?,?,?)", (chat, chain, a, label, json.dumps(keep), int(time.time())))
        c.commit()
    except sqlite3.IntegrityError:
        return say(chat, f"ℹ️ You already watch <b>{e(label)}</b>.", kb([("📋 My nodes", "nodes")]))
    wid = c.execute("SELECT id FROM watch WHERE chat=? AND chain=? AND addr=?", (chat, chain, a)).fetchone()[0]
    heads = ("\n\n⚠️ <b>Heads-up</b>\n" + "\n".join(f"• {t}" for t, _ in warn)) if warn else ""
    say(chat, f"✅ <b>Now watching</b>\n{LINE}\n{health(chain, st)} <b>{e(label)}</b> · {CHAINS[chain]}\n{badge(chain, st)}{heads}\n\n<i>I will message you the moment it changes. Tap 📋 My nodes for the full status.</i>",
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
    if d == "daily":
        on = not daily_on(c, chat)
        c.execute("INSERT OR REPLACE INTO prefs(chat, daily) VALUES(?,?)", (chat, int(on))); c.commit()
        try:
            tg("answerCallbackQuery", callback_query_id=q["id"], text="Daily report ON: every day at 08:00 PKT (03:00 UTC)" if on else "Daily report OFF")
        except Exception:
            pass
        return edit(chat, mid, *home(c, chat, q.get("from", {}).get("first_name")))
    if d == "what":
        return edit(chat, mid, WHAT, BACK)
    if d == "help":
        return edit(chat, mid, HELP, BACK)
    if d == "addmenu":
        return edit(chat, mid, f"➕ <b>Add a node</b>\n{LINE}\nWhich network?", kb([("⛓ Redbelly", "add:redbelly"), ("🧬 Humanode", "add:humanode"), ("🔷 GenesisL1", "add:genesisl1")], [("⬅️ Back", "home")]))
    if d.startswith("add:") and d[4:] in CHAINS:
        c.execute("INSERT OR REPLACE INTO pending VALUES(?,?,?)", (chat, d[4:], int(time.time()))); c.commit()
        return say(chat, f"{ICON[d[4:]]} {ASK[d[4:]]}", {"force_reply": True, "input_field_placeholder": "paste the address here"})
    if d.startswith("rm:"):
        r = c.execute("SELECT label FROM watch WHERE id=? AND chat=?", (int(d[3:]), chat)).fetchone()
        if r:
            c.execute("DELETE FROM watch WHERE id=? AND chat=?", (int(d[3:]), chat)); c.commit()
        return edit(chat, mid, *nodes_screen(c, chat))


# ---------- private: why is a VPS busy? (admins only, read-only) ----------
FRIEND = {"genesisd": "GenesisL1 node", "genesisd-rpc": "GenesisL1 RPC node", "rbbc": "Redbelly node", "humanode-peer": "Humanode node", "luxad": "LUXA node",
          "atlasd": "Atlas node", "mucoind": "MuCoin node", "worrelld": "Worrell node", "python": "Python program (on Vicky: explorer API / indexer)", "python3": "a Python script",
          "dockerd": "Docker", "containerd": "Docker", "apache2": "Apache (websites)", "chromium": "GenLayer webdriver", "jbd2": "disk journal", "kworker": "kernel disk work"}


def friend(n):
    b = re.sub(r"/.*$", "", n or "")
    return FRIEND.get(b) or FRIEND.get(b.split("-")[0]) or b


def mb(x):
    return f"{x / 1e6:.1f} MB/s" if x >= 1e5 else f"{x / 1e3:.0f} KB/s"


def diag(h, issues):
    """Plain answer from the agent's last report: what is busy, and why."""
    x, p = h.get("host", {}), h.get("host", {}).get("pressure", {}) or {}
    cores, ld = x.get("cores") or 1, (x.get("load") or [0])[0]
    mem = 100 - (x.get("mem_avail") or 0) * 100 / (x.get("mem_total") or 1)
    io = p.get("io") or []
    slow = [d for d in io if max(d.get("r_ms", 0), d.get("w_ms", 0)) > 50 and (d.get("r_s", 0) + d.get("w_s", 0)) > 1]
    dw = p.get("dwait") or []; dwn = sum(c for _, c in dw)
    tc, ti = p.get("topcpu") or [], p.get("topio") or []
    cpu_used = sum(t["cpu"] for t in tc) / cores
    out = [f"🖥 <b>{e(h['name'])}</b>  ·  load <b>{ld:.1f}</b> on {cores} cores  ·  CPU {x.get('cpu', 0):.0f}%  ·  RAM {mem:.0f}%"]
    if p.get("iowait") is not None:
        out[0] += f"  ·  waiting on disk {p['iowait']:.0f}%"
    out.append(LINE)
    # verdict first
    if ld < cores * 0.8 and not slow and dwn < 3:
        v = "✅ <b>Normal.</b> Nothing is overloaded."
    elif slow or dwn >= 5 or (p.get("iowait") or 0) > 20:
        d = max(slow or io or [{}], key=lambda d: max(d.get("r_ms", 0), d.get("w_ms", 0)), default={})
        who = friend(dw[0][0]) if dw else (friend(ti[0]["name"]) if ti else "?")
        disk = ("SAN" if d.get("mount") not in (None, "/") else "NVMe") if d else "a disk"
        v = (f"💾 <b>The disk is the bottleneck, not the CPU.</b>\n{disk} is answering slowly"
             + (f" ({max(d.get('r_ms', 0), d.get('w_ms', 0)):.0f} ms per request)" if d else "") + f", so work queues up and load rises."
             + f"\nMost of the waiting is <b>{e(who)}</b>" + (f" ({dw[0][1]} threads)" if dw else "") + ".")
    elif x.get("cpu", 0) > 85 or cpu_used > 0.85:
        v = f"🔥 <b>The CPU is busy.</b> Biggest user: <b>{e(friend(tc[0]['name']))}</b> ({tc[0]['cpu']:.0f}% of a core)." if tc else "🔥 <b>The CPU is busy.</b>"
    elif mem > 92:
        v = "🧠 <b>Memory is almost full.</b> The system is swapping or dropping cache."
    else:
        v = "⏳ <b>Load is high but CPU and disks look fine.</b> Usually a short spike; ask again in a minute."
    out.append(v)
    if tc:
        out.append("\n<b>CPU right now</b> (last minute)\n" + "\n".join(f"  • {e(friend(t['name']))} <code>{e(t['name'])}</code> {t['cpu']:.0f}%" for t in tc[:4]))
    if io:
        out.append("\n<b>Disks</b>\n" + "\n".join(
            f"  • {'NVMe' if d['mount'] == '/' else 'SAN ' + e(d['mount'])}: {d['r_s']:.0f} reads/s {d['r_ms']:.0f} ms · {d['w_s']:.0f} writes/s {d['w_ms']:.0f} ms · busy {d['busy']:.0f}%"
            + (" ⚠️" if d in slow else "") for d in io))
    if ti:
        out.append("\n<b>Reading / writing the most</b>\n" + "\n".join(f"  • {e(friend(t['name']))} <code>{e(t['name'])}</code> read {mb(t['read'])} · write {mb(t['write'])}" for t in ti[:3]))
    if dw:
        out.append("\n<b>Waiting on the disk</b>\n" + "\n".join(f"  • {e(friend(n))} <code>{e(n)}</code>: {c}" for n, c in dw))
    mine = [i for i in issues if i.get("where") == h["name"] and i.get("level") != "info"]
    if mine:
        out.append("\n<b>Open on the dashboard</b>\n" + "\n".join(f"  • {'🔴' if i['level'] == 'red' else '🟠'} {e(i['what'])}" for i in mine[:6]))
    age = int(time.time() - h.get("received", 0))
    out.append(f"\n<i>From the agent's report {age}s ago · read-only, nothing was changed.</i>")
    return "\n".join(out)


def ops_answer(text):
    try:
        st = get(OPS + "/api/state", 15)
    except Exception as x:
        return f"⚠️ Cannot reach the ops dashboard on this server ({e(type(x).__name__)})."
    hosts, issues = st.get("hosts", []), st.get("issues", [])
    want = [h for h in hosts if h["name"].lower() in text.lower()]
    if want:
        return "\n\n".join(diag(h, issues) for h in want)
    rows = []
    for h in hosts:
        x = h.get("host", {}); c = x.get("cores") or 1; ld = (x.get("load") or [0])[0]
        dot = "🔴" if ld > c * 2 else "🟠" if ld > c * 0.8 else "🟢"
        rows.append(f"{dot} <b>{e(h['name'])}</b>  load {ld:.1f}/{c}  ·  CPU {x.get('cpu', 0):.0f}%")
    red = sum(1 for i in issues if i.get("level") == "red"); amb = sum(1 for i in issues if i.get("level") == "amber")
    return (f"🛰 <b>Servers</b>\n{LINE}\n" + "\n".join(rows) + f"\n\nDashboard: {red} problem(s), {amb} to check."
            + "\n\nAsk about one: <code>/why Vicky</code> or just write \"Vicky load kyun?\"")


def on_message(c, m):
    chat, text = m["chat"]["id"], (m.get("text") or "").strip()
    first = m.get("from", {}).get("first_name")
    if not text:
        return
    admin = m.get("from", {}).get("id") in ADMINS and m["chat"].get("type") == "private"
    if admin and not text.startswith("/") and re.search(r"\b(load|cpu|ram|disk|san|slow|busy|kyun|kiun|why|server|servers|vps)\b", text, re.I):
        return say(chat, ops_answer(text))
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
            return say(chat, f"➕ <b>Add a node</b>\n{LINE}\nWhich network?", kb([("⛓ Redbelly", "add:redbelly"), ("🧬 Humanode", "add:humanode"), ("🔷 GenesisL1", "add:genesisl1")]))
        return add(c, chat, ALIAS.get(p[0].lower(), ""), p[1])
    if cmd in ("/nodes", "/list"):
        return say(chat, *nodes_screen(c, chat))
    if cmd == "/status":
        return say(chat, *net_screen())
    if cmd == "/help":
        return say(chat, HELP, BACK)
    if cmd == "/myid":
        return say(chat, f"Your Telegram id: <code>{m.get('from', {}).get('id')}</code>")
    if cmd in ("/why", "/vps") and admin:
        return say(chat, ops_answer(rest))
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
            for job in (check_all, gl1_proposals, daily_reports):
                try:
                    job(c)
                except Exception as x:
                    log(job.__name__, "error", type(x).__name__)


if __name__ == "__main__":
    main()
