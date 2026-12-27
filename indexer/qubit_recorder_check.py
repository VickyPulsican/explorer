#!/usr/bin/env python3
"""Telegram alert when the Qubit recorder stops or falls behind the node.

Run from cron every 5 minutes with BOT_TOKEN and CHAT_ID in the environment
(the same env file as the Qubit monitor bot). Read-only: it never restarts anything.
One message when a problem starts, one when it is fixed.
"""
import json, os, subprocess, urllib.parse, urllib.request

TOKEN, CHAT = os.environ.get("BOT_TOKEN", ""), os.environ.get("CHAT_ID", "")
API = os.environ.get("RECORDER_API", "http://127.0.0.1:8810")
MAX_BEHIND = int(os.environ.get("MAX_BEHIND", "30"))  # blocks (about 2.5 minutes)
STATE = os.environ.get("STATE_FILE", "/var/tmp/qubit-recorder-check.state")


def send(text):
    if not (TOKEN and CHAT):
        print(text)
        return
    data = urllib.parse.urlencode({"chat_id": CHAT, "text": text}).encode()
    urllib.request.urlopen(f"https://api.telegram.org/bot{TOKEN}/sendMessage", data, timeout=15).read()


def problem():
    if subprocess.run(["systemctl", "is-active", "--quiet", "qubit-recorder"]).returncode != 0:
        return "qubit-recorder service is not running"
    try:
        with urllib.request.urlopen(API + "/v1/status", timeout=15) as r:
            s = json.loads(r.read())
    except Exception as e:
        return f"recorder API not answering ({e.__class__.__name__})"
    behind = (s.get("height") or 0) - (s.get("recorded_to") or 0)
    if behind > MAX_BEHIND:
        return f"recorder is {behind} blocks behind the node (node {s.get('height')}, saved {s.get('recorded_to')})"
    return None


def main():
    now = problem()
    try:
        before = open(STATE).read().strip()
    except OSError:
        before = ""
    if now and not before:
        send(f"⚠️ Qubit recorder: {now}.\nThe explorer will lag until it catches up. Node itself is not affected.\nCheck: journalctl -u qubit-recorder -n 30")
    elif not now and before:
        send("✅ Qubit recorder is back in sync.")
    with open(STATE, "w") as f:
        f.write(now or "")


if __name__ == "__main__":
    main()
