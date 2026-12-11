"""Who may see what. Everything here is enforced on the server; the page only draws the lock.

Off until the owner switches it on (/admin), which needs Stripe to be set up. When on:
- free: leaderboards, the home page, every finished tournament, and every tool without predictions or drop data;
- FREE_USES upcoming or live tournaments (predictions + strategy) and FREE_USES rotation matches, once, never refilled;
- drop data (Dropspots) and Droplab: Pro only; Droplab also has one TRIAL_SECONDS free trial (after connecting Discord,
  once that is set up);
- accounts the owner listed on /admin have everything for free.

"One per person": uses are counted over the account, the network and the browser together, so a second account on the
same connection or browser gets nothing new. Network addresses are stored only as keyed hashes."""
import hashlib
import hmac
import ipaddress
import os
import re
import time

from . import config, droplab, storage

FREE_USES = 3
TRIAL_SECONDS = 86400
KINDS = ("cutoff", "rotation")
PRICES = {"month": 500, "life": 5000}   # US cents, before tax

# paths that need one of the viewer's unlocked items: path -> (kind, query parameter holding the item)
NEEDS_USE = {**{"/api/" + p: ("cutoff", "window") for p in ("predict", "bubble", "safety", "pace", "ladder", "profile", "tempo")},
             "/api/tracks/game": ("rotation", "session")}
NEEDS_PRO = {"/api/drops/" + p for p in ("grid", "area", "areas", "hotspots", "loot", "mapdata")}
FILTERED = {"/api/fncs", "/api/tracks/playerwindow"}   # open to all, locked parts removed from the answer

_on = {"at": 0.0, "v": False}


def settings():
    return storage.kv_get("paywall") or {}


def on():
    if time.time() - _on["at"] > 20:
        _on.update(v=bool(settings().get("on")), at=time.time())
    return _on["v"]


def set_settings(**changes):
    s = {**settings(), **{k: bool(v) for k, v in changes.items() if v is not None}}
    storage.kv_set("paywall", s)
    _on["at"] = 0.0
    return s


def account(sub):
    return storage.kv_get("pw:acct:" + sub) or {}


def update(sub, fn):
    """Change one account record without two requests overwriting each other."""
    with storage.locked("paywall"):
        rec = account(sub)
        fn(rec)
        storage.kv_set("pw:acct:" + sub, rec)
    return rec


def network_id(ip):
    """A keyed hash of the visitor's network: the IPv4 address, or the /64 of an IPv6 one (a home line changes the rest)."""
    try:
        a = ipaddress.ip_address(str(ip or "").strip())
    except ValueError:
        return ""
    if a.version == 6:
        a = a.ipv4_mapped or ipaddress.ip_network(f"{a}/64", strict=False).network_address
    # keyed by CRON_SECRET, not the admin keys: the owner changing their key must not reset everyone's free uses
    key = hashlib.sha256(("fnlab-net|" + os.environ.get("CRON_SECRET", "")).encode()).digest()
    return hmac.new(key, str(a).encode(), hashlib.sha256).hexdigest()[:32]


def device_id(raw):
    raw = str(raw or "").strip().lower()
    return raw if re.fullmatch(r"[a-f0-9]{32}", raw) else ""


def _paid(rec, now=None):
    p = rec.get("pro") or {}
    return not rec.get("blocked") and (p.get("kind") == "life" or p.get("until", 0) > (now or time.time()))


def settle(rec, now=None):
    """Free time earned by inviting friends: {bank, start, until}. While a monthly plan renews, it is saved in `bank`;
    otherwise it runs, starting when any paid time ends. So paid and free time never overlap."""
    now = int(now or time.time())
    f = rec.get("free")
    if not f:
        return
    p = rec.get("pro") or {}
    paid_until = p.get("until", 0) if p.get("kind") == "month" else 0
    left_over = max(0, f.get("until", 0) - max(now, f.get("start", 0)))
    total = max(0, f.get("bank", 0) + left_over)
    if paid_until > now and not p.get("ending"):
        rec["free"] = {"bank": total, "start": 0, "until": 0}
    else:
        start = max(now, paid_until)
        rec["free"] = {"bank": 0, "start": start, "until": start + total if total else 0}


def add_free(sub, seconds):
    def apply(rec):
        f = rec.setdefault("free", {"bank": 0, "start": 0, "until": 0})
        f["bank"] = f.get("bank", 0) + seconds   # may go below zero for a moment: settle takes it from the running time
        settle(rec)
    update(sub, apply)


def _free(rec, now=None):
    return not rec.get("blocked") and (rec.get("free") or {}).get("until", 0) > (now or time.time())


def free_status(rec):
    f = rec.get("free") or {}
    return {"saved_days": round(f.get("bank", 0) / 86400), "until": f.get("until", 0) if _free(rec) else 0}


def is_pro(user, rec=None):
    if not user:
        return False
    if droplab.allowed(user):
        return True
    rec = account(user["sub"]) if rec is None else rec
    return _paid(rec) or _free(rec)


def trial_end(rec):
    t = rec.get("trial")
    return t["start"] + TRIAL_SECONDS if t and not rec.get("blocked") else 0


def finished(window_id):
    """No more games can count: such a tournament costs no free use. Live ones include the games still finishing."""
    w = storage.get_window(window_id) if window_id else None
    return bool(w) and bool(w["final"] or time.time() > w["end"] + config.POST_END_GRACE)


def may_see(user, kind, item, rec=None):
    if not on():
        return True
    if not user:
        return False
    rec = account(user["sub"]) if rec is None else rec
    return item in rec.get(kind, []) or is_pro(user, rec) or (kind == "cutoff" and finished(item))


def _cluster(sub, net, dev):
    return ["pw:acct:" + sub] + (["pw:net:" + net] if net else []) + (["pw:dev:" + dev] if dev else [])


def _spent(keys, kind):
    """Every item ever unlocked by this account, this network or this browser."""
    out = set()
    for k in keys:
        out.update((storage.kv_get(k) or {}).get(kind, []))
    return out


def left(user, net, dev, kind):
    return max(0, FREE_USES - len(_spent(_cluster(user["sub"], net, dev), kind)))


def unlock(user, kind, item, net, dev):
    """Spend one free use on `item` (already unlocked items are free to open again). Returns the uses left."""
    if kind not in KINDS:
        raise ValueError("Unknown kind of unlock.")
    if not net or not dev:
        raise ValueError("Reload the page and try again (this browser or connection could not be identified).")
    with storage.locked("paywall"):
        keys = _cluster(user["sub"], net, dev)
        spent = _spent(keys, kind)
        if item not in spent and len(spent) >= FREE_USES:
            raise PermissionError(f"All {FREE_USES} free uses are used. They are limited to one set per person, network and browser.")
        for k in keys:
            rec = storage.kv_get(k) or {}
            # the account keeps only what it opened; network and browser remember it too, so a new account starts from there
            if item not in rec.get(kind, []):
                rec[kind] = rec.get(kind, []) + [item]
                storage.kv_set(k, rec)
        return max(0, FREE_USES - len(spent | {item}))


def _trial_keys(rec, net, dev):
    return (["pw:trial:net:" + net, "pw:trial:dev:" + dev] + (["pw:trial:discord:" + rec["discord"]] if rec.get("discord") else []))


def needs_discord():
    return bool(os.environ.get("DISCORD_CLIENT_ID", "").strip() and os.environ.get("DISCORD_CLIENT_SECRET", "").strip())


def trial_blocked(user, rec, net, dev):
    """Why this person cannot start a trial, or "" if they can (they may still have to connect Discord)."""
    if rec.get("blocked"):
        return "This account cannot start a trial."
    if rec.get("trial"):
        return "This account has already used its free trial."
    if not net or not dev:
        return "Reload the page and try again."
    for k in _trial_keys(rec, net, dev):
        had = storage.kv_get(k)
        if had and had.get("sub") != user["sub"]:
            return "A free trial was already used on this network, browser or Discord account."
    return ""


def start_trial(user, net, dev):
    with storage.locked("paywall"):
        rec = account(user["sub"])
        why = trial_blocked(user, rec, net, dev)
        if why:
            raise PermissionError(why)
        if needs_discord() and not rec.get("discord"):
            raise PermissionError("Connect your Discord account first.")
        rec["trial"] = {"start": int(time.time())}
        storage.kv_set("pw:acct:" + user["sub"], rec)
        for k in _trial_keys(rec, net, dev):
            storage.kv_set(k, {"sub": user["sub"], "start": rec["trial"]["start"]})
    return trial_end(rec)


def droplab_until(user):
    """When this person's Droplab access ends (None = no end), or 0 for no access."""
    if droplab.allowed(user):
        return None
    if not on() or not user or user.get("via") != "google":
        return 0
    rec = account(user["sub"])
    free = rec["free"]["until"] if _free(rec) else 0
    if _paid(rec):
        p = rec["pro"]
        return None if p["kind"] == "life" else max(p["until"], free)
    if free:
        return free
    end = trial_end(rec)
    return end if end > time.time() else 0


def status(user, net, dev):
    """Everything the page needs to draw locks and the Pro page."""
    out = {"paywall": on(), "prices": PRICES, "free_uses": FREE_USES}
    if not user:
        return out
    rec = account(user["sub"])
    pro = rec.get("pro") or {}
    end = trial_end(rec)
    return {**out, "pro": is_pro(user, rec), "free_access": droplab.allowed(user), "unlimited": droplab.allowed(user),
            "plan": pro.get("kind") if _paid(rec) else None, "until": pro.get("until"), "ending": bool(pro.get("ending")), "free_time": free_status(rec),
            "cutoff": rec.get("cutoff", []), "rotation": rec.get("rotation", []),
            "left": {k: left(user, net, dev, k) for k in KINDS},
            "trial": {"active_until": end if end > time.time() else 0, "used": bool(rec.get("trial")), "verify": needs_discord() and not rec.get("discord"),
                      "why_not": trial_blocked(user, rec, net, dev)}}
