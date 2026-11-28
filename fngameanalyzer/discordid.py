"""The "connect Discord" check before a Droplab free trial: one trial per Discord account, which must be MIN_AGE_DAYS old.

Active only when the owner has put DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET in Vercel (a Discord application whose
redirect address is REDIRECT). Only the account's id is read (scope "identify"); it is stored as a hash."""
import hashlib
import hmac
import os
import time
import urllib.parse

import requests

from . import paywall, signin

AUTHORIZE = "https://discord.com/oauth2/authorize"
API = "https://discord.com/api/v10/"
REDIRECT = "https://fncslab.com/plans"
MIN_AGE_DAYS = 30


def _sig(sub, exp):
    return hmac.new(signin._secret(), f"discord|{sub}|{exp}".encode(), hashlib.sha256).hexdigest()


def link(user, now=None):
    """Discord's approval page. The state ties the answer to this signed-in account for ten minutes."""
    if not paywall.needs_discord():
        raise ValueError("Discord verification is not set up.")
    exp = int(now or time.time()) + 600
    return AUTHORIZE + "?" + urllib.parse.urlencode({"client_id": os.environ["DISCORD_CLIENT_ID"].strip(), "response_type": "code",
                                                     "redirect_uri": REDIRECT, "scope": "identify", "state": f"{exp}.{_sig(user['sub'], exp)}"})


def created(discord_id):
    """When a Discord account was made: it is written into the id."""
    return ((int(discord_id) >> 22) + 1420070400000) / 1000


def _fetch_id(code):
    auth = (os.environ["DISCORD_CLIENT_ID"].strip(), os.environ["DISCORD_CLIENT_SECRET"].strip())
    try:
        t = requests.post(API + "oauth2/token", auth=auth, timeout=10,
                          data={"grant_type": "authorization_code", "code": code, "redirect_uri": REDIRECT}).json()
        me = requests.get(API + "users/@me", timeout=10, headers={"Authorization": "Bearer " + t["access_token"]}).json()
        return str(int(me["id"]))
    except Exception:
        raise ValueError("Discord did not confirm the account. Try again.")


def connect(user, code, state):
    exp, _, sig = str(state or "").partition(".")
    if not paywall.needs_discord() or not exp.isdigit() or int(exp) < time.time() or not hmac.compare_digest(sig, _sig(user["sub"], int(exp))):
        raise ValueError("That Discord approval expired or belongs to another account. Press Connect Discord again.")
    did = _fetch_id(str(code or "")[:200])
    if time.time() - created(did) < MIN_AGE_DAYS * 86400:
        raise ValueError(f"The Discord account must be at least {MIN_AGE_DAYS} days old.")
    hashed = hashlib.sha256(("discord|" + did).encode()).hexdigest()[:32]
    paywall.update(user["sub"], lambda r: r.update(discord=hashed))
    return {"ok": True}
