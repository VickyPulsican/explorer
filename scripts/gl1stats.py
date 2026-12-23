#!/usr/bin/env python3
"""GL1Infra public-endpoint stats for the explorer.

Runs from cron on each GenesisL1 public RPC node. Reads this node's Apache access logs for the
last 24 hours (requests, unique client IPs, data served, per hour) and, where HOLDERS=1, counts
L1 holders (wallet balance + staked) from the node's own REST (every 6 hours). Writes one small JSON file that Apache serves
at /gl1-stats.json on the node's api vhost. Read-only on the node; no IPs are published, only counts.

Environment (all optional):
  NODE_LABEL   name shown on the explorer, e.g. "GL1Infra #1"
  LOGS         service=logfile pairs, e.g. "rpc=rpc_access.log,api=api_access.log,evm=evm_access.log,wss=wss_access.log"
  LOG_DIR      default /var/log/apache2
  OUT          default /var/lib/gl1stats/stats.json
  HOLDERS      1 to count holders (do it on one node only)
  REST         default http://127.0.0.1:1317
  DENOM        default el1
"""
import gzip, json, os, re, time, urllib.parse, urllib.request
from datetime import datetime

LABEL = os.environ.get("NODE_LABEL", "GL1Infra")
LOG_DIR = os.environ.get("LOG_DIR", "/var/log/apache2")
LOGS = dict(x.split("=", 1) for x in os.environ.get(
    "LOGS", "rpc=rpc_access.log,api=api_access.log,evm=evm_access.log,wss=wss_access.log").split(",") if "=" in x)
OUT = os.environ.get("OUT", "/var/lib/gl1stats/stats.json")
REST = os.environ.get("REST", "http://127.0.0.1:1317").rstrip("/")
DENOM = os.environ.get("DENOM", "el1")
LINE = re.compile(r'^(\S+) \S+ \S+ \[([^\]]+)\] "[^"]*" (\d{3}) (\d+|-)')
SELF_PATH = "/gl1-stats.json"


def read_lines(path):
    for p in (path + ".1", path):  # yesterday's rotated file first, then today's
        if os.path.exists(p):
            with open(p, "rb") as f:
                for raw in f:
                    yield raw.decode("utf-8", "replace")
        elif os.path.exists(p + ".gz"):
            with gzip.open(p + ".gz", "rb") as f:
                for raw in f:
                    yield raw.decode("utf-8", "replace")


def traffic(now):
    since = now - 86400
    total_ips, total = set(), {"requests": 0, "bytes": 0}
    hours = [0] * 24
    per = {}
    for svc, fn in LOGS.items():
        ips, req, byt = set(), 0, 0
        for line in read_lines(os.path.join(LOG_DIR, fn)):
            m = LINE.match(line)
            if not m or SELF_PATH in line:
                continue
            try:
                t = datetime.strptime(m.group(2), "%d/%b/%Y:%H:%M:%S %z").timestamp()
            except ValueError:
                continue
            if t < since or t > now + 60:
                continue
            req += 1
            ips.add(m.group(1))
            if m.group(4) != "-":
                byt += int(m.group(4))
            hours[min(23, int((t - since) // 3600))] += 1
        per[svc] = {"requests": req, "unique_ips": len(ips), "bytes": byt}
        total["requests"] += req
        total["bytes"] += byt
        total_ips |= ips
    total["unique_ips"] = len(total_ips)
    return {"total": total, "services": per, "hourly": hours}


def _get(path):
    with urllib.request.urlopen(REST + path, timeout=60) as r:
        return json.load(r)


def _paged(path, field, limit=1000):
    key, pages = None, 0
    while True:
        url = f"{path}{'&' if '?' in path else '?'}pagination.limit={limit}"
        if key:
            url += "&pagination.key=" + urllib.parse.quote(key)
        j = _get(url)
        yield from j.get(field, [])
        key = (j.get("pagination") or {}).get("next_key")
        pages += 1
        if not key or pages > 1000:
            return
        time.sleep(0.3)  # gentle on the node


def holders(prev):
    # v2 = wallet balance + staked L1 per address; recount every 6 hours
    if prev and prev.get("v") == 2 and time.time() - prev.get("at", 0) < 6 * 3600:
        return prev
    one = 10 ** 18
    liquid, staked = {}, {}
    for o in _paged(f"/cosmos/bank/v1beta1/denom_owners/{DENOM}", "denom_owners"):
        liquid[o["address"]] = int(o["balance"]["amount"])
    for v in _paged("/cosmos/staking/v1beta1/validators", "validators", 500):
        if int(v.get("tokens") or 0) == 0:
            continue
        op = v["operator_address"]
        for d in _paged(f"/cosmos/staking/v1beta1/validators/{op}/delegations", "delegation_responses"):
            amt = int(float(d["balance"]["amount"]))
            if amt:
                who = d["delegation"]["delegator_address"]
                staked[who] = staked.get(who, 0) + amt
    tot = dict(liquid)
    for k, a in staked.items():
        tot[k] = tot.get(k, 0) + a
    vals = list(tot.values())
    return {"v": 2, "at": int(time.time()), "any": len(vals),
            "at_least_1": sum(a >= one for a in vals), "at_least_1000": sum(a >= 1000 * one for a in vals),
            "stakers": len(staked)}


def main():
    import fcntl
    lock = open("/tmp/gl1stats.lock", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)  # a long holder count must not overlap the next cron run
    except OSError:
        return
    now = time.time()
    prev = {}
    try:
        with open(OUT) as f:
            prev = json.load(f)
    except Exception:
        pass
    out = {"node": LABEL, "updated": int(now), "window_hours": 24, "traffic": traffic(now)}
    if os.environ.get("HOLDERS") == "1":
        try:
            out["holders"] = holders(prev.get("holders"))
        except Exception as e:
            out["holders"] = prev.get("holders")
            out["holders_error"] = str(e)[:200]
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    tmp = OUT + ".tmp"
    with open(tmp, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    os.chmod(tmp, 0o644)
    os.replace(tmp, OUT)


if __name__ == "__main__":
    main()
