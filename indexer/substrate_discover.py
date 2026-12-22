#!/usr/bin/env python3
"""Read-only look at a Substrate node (first: Humanode) to plan its explorer pages.
Only reads: metadata, a few storage values, the latest block. Changes nothing."""
import json, sys
from substrateinterface import SubstrateInterface

url = sys.argv[1] if len(sys.argv) > 1 else "ws://127.0.0.1:9944"
s = SubstrateInterface(url=url)
print("chain:", s.chain, "| runtime:", s.runtime_version, "| ss58:", s.ss58_format, "| token:", s.token_symbol, s.token_decimals)

md = s.get_metadata()
want = ("Bioauth", "Session", "Babe", "Balances", "Staking", "ImOnline", "Grandpa", "System", "Evm", "Ethereum",
        "BootnodesApi", "Bootnodes", "BioauthBalances", "Treasury", "Vesting", "TokenClaims", "Timestamp")
print("\npallets:", ", ".join(p.name for p in md.pallets))
for p in md.pallets:
    if p.name not in want or not p.storage:
        continue
    print(f"\n[{p.name}] storage:", ", ".join(x.name for x in p.storage))

def q(mod, fn, params=None):
    try:
        v = s.query(mod, fn, params or []).value
        t = json.dumps(v, default=str)
        return t if len(t) < 600 else t[:600] + f"... ({len(v) if hasattr(v, '__len__') else '?'} items)"
    except Exception as e:
        return f"ERR {e}"

print()
for mod, fn in [("Session", "Validators"), ("Session", "CurrentIndex"), ("Babe", "EpochIndex"), ("Babe", "CurrentSlot"),
                ("Bioauth", "ActiveAuthentications"), ("Balances", "TotalIssuance"), ("System", "Number")]:
    print(f"{mod}.{fn} =", q(mod, fn))

h = s.get_chain_head()
blk = s.get_block(block_hash=h)
print("\nlatest block", blk["header"]["number"], "extrinsics:", len(blk["extrinsics"]))
for x in blk["extrinsics"][:6]:
    v = x.value
    print("  ", v["call"]["call_module"], v["call"]["call_function"], "signed" if v.get("address") else "")
ev = s.get_events(block_hash=h)
print("events:", len(ev))
for e in ev[:10]:
    v = e.value
    print("  ", v["module_id"], v["event_id"])
old = s.get_block_hash(s.get_block_number(h) - 5000)
try:
    print("\nevents 5000 blocks ago:", len(s.get_events(block_hash=old)))
except Exception as e:
    print("\nevents 5000 blocks ago: not available (pruned):", str(e)[:120])
