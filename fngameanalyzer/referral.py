"""Invite friends. Only a friend who PAYS counts, and the inviter picks the reward:
- "month": FREE_DAYS of Pro, once per paying friend;
- "cash": SHARE of the list price of every payment that friend makes, paid out by the owner through Stripe.

Money is only recorded here (nothing is sent by the site). It waits HOLD seconds, a refund or dispute takes it back,
and the owner pays balances of at least MIN_PAYOUT and marks them paid on /admin. Rewards come from Stripe's signed
webhook only (billing.py), never from a browser.

kv: ref:code:<code> {sub} · ref:acct:<sub> {code, reward, adult, dev, net, friends, items} · ref:list {subs}
The friend's own paywall record holds "invited_by"."""
import secrets
import time

from . import paywall, storage

SHARE = 0.20
FREE_DAYS = 30
HOLD = 30 * 86400
MIN_PAYOUT = 1000   # US cents
REWARDS = ("month", "cash")
CODE_LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"


def _rec(sub):
    return storage.kv_get("ref:acct:" + sub) or {}


def _save(sub, rec):
    storage.kv_set("ref:acct:" + sub, rec)


def commission(plan):
    """US cents for one payment, from the list price: tax and the buyer's currency never change it."""
    return int(round(paywall.PRICES[plan] * SHARE))


def balance(rec, now=None):
    now = now or time.time()
    out = {"waiting": 0, "ready": 0, "paid": 0}
    for i in rec.get("items", []):
        if i.get("paid_at"):
            out["paid"] += i["amount"]
        elif i.get("void"):
            continue
        elif i["amount"] < 0 or i["at"] + HOLD <= now:   # money taken back counts at once
            out["ready"] += i["amount"]
        else:
            out["waiting"] += i["amount"]
    return out


def _mine(user):
    """This account's record, creating its code the first time."""
    sub = user["sub"]
    rec = _rec(sub)
    if not rec.get("code"):
        code = "".join(secrets.choice(CODE_LETTERS) for _ in range(8))
        while storage.kv_get("ref:code:" + code):
            code = "".join(secrets.choice(CODE_LETTERS) for _ in range(8))
        storage.kv_set("ref:code:" + code, {"sub": sub})
        rec.update(code=code, reward="month")
        subs = (storage.kv_get("ref:list") or {}).get("subs", [])
        storage.kv_set("ref:list", {"subs": subs + [sub]})
    if user.get("email"):
        rec["email"] = user["email"]
    return rec


def overview(user, net, dev):
    with storage.locked("referral"):
        rec = _mine(user)
        # remembered so that an invite opened in the inviter's own browser does not count
        for key, value in (("dev", dev), ("net", net)):
            if value and value not in rec.get(key, []):
                rec[key] = (rec.get(key, []) + [value])[-20:]
        _save(user["sub"], rec)
    pro = paywall.account(user["sub"])
    friends = rec.get("friends", {}).values()
    return {"code": rec["code"], "reward": rec["reward"], "adult": bool(rec.get("adult")), "paywall": paywall.on(),
            "friends": len(friends), "months": sum(1 for f in friends if f["reward"] == "month" and not f.get("void")),
            "free": paywall.free_status(pro), "lifetime": (pro.get("pro") or {}).get("kind") == "life",
            "cash": balance(rec), "share": SHARE, "per_month": commission("month"), "per_life": commission("life"),
            "minimum": MIN_PAYOUT, "hold_days": HOLD // 86400}


def choose(user, reward, adult=False):
    """Applies to friends who pay from now on; earlier friends keep the reward they started with."""
    if reward not in REWARDS:
        raise ValueError("Pick a reward.")
    with storage.locked("referral"):
        rec = _mine(user)
        if reward == "cash" and not (adult is True or rec.get("adult")):
            raise ValueError("Tick the box to confirm you are 18 or older and agree to the referral rules.")
        if reward == "cash":
            rec.setdefault("adult", int(time.time()))
        rec["reward"] = reward
        _save(user["sub"], rec)
    return {"ok": True}


def claim(user, code, net, dev):
    """A signed-in visitor arrived through someone's link. The first link wins."""
    owner = (storage.kv_get("ref:code:" + str(code or "").strip().lower()[:16]) or {}).get("sub")
    if not owner:
        raise ValueError("That invite link is not valid.")
    if owner == user["sub"]:
        raise ValueError("You cannot use your own invite link.")
    inviter = _rec(owner)
    if dev and dev in inviter.get("dev", []):
        raise ValueError("An invite does not count in the browser it came from.")
    done = {}

    def apply(rec):
        if rec.get("invited_by") or rec.get("pro"):
            return   # already invited, or has paid before: not a new customer
        rec["invited_by"] = owner
        if net and net in inviter.get("net", []):
            rec["invite_same_network"] = True   # allowed (friends share Wi-Fi), shown to the owner before paying out
        done["ok"] = True
    paywall.update(user["sub"], apply)
    return {"ok": True, "counted": bool(done)}


def paid(friend, payment, plan, now=None):
    """One real payment by `friend`. Safe to call twice for the same payment."""
    now = int(now or time.time())
    buyer = paywall.account(friend)
    owner = buyer.get("invited_by")
    if not owner or plan not in paywall.PRICES:
        return
    grant = False
    with storage.locked("referral"):
        rec = _rec(owner)
        if not rec:
            return
        friends = rec.setdefault("friends", {})
        first = friend not in friends
        if first:
            reward = rec.get("reward", "month")
            friends[friend] = {"reward": reward, "at": now, "same_network": bool(buyer.get("invite_same_network"))}
            grant = reward == "month"
        entry = friends[friend]
        items = rec.setdefault("items", [])
        if entry["reward"] == "cash" and not entry.get("void") and not any(i["id"] == payment for i in items):
            items.append({"id": payment, "friend": friend, "amount": commission(plan), "at": now})
        _save(owner, rec)
    if grant:
        paywall.add_free(owner, FREE_DAYS * 86400)


def reverse(friend, now=None):
    """The friend's money was taken back (refund or dispute): so is what it earned."""
    now = int(now or time.time())
    owner = paywall.account(friend).get("invited_by")
    if not owner:
        return
    take = False
    with storage.locked("referral"):
        rec = _rec(owner)
        entry = rec.get("friends", {}).get(friend)
        if not entry or entry.get("void"):
            return
        entry["void"] = now
        take = entry["reward"] == "month"
        for i in list(rec.get("items", [])):
            if i["friend"] != friend or i["amount"] < 0:
                continue
            if i.get("paid_at"):   # already sent: taken from later earnings
                rec["items"].append({"id": "back:" + i["id"], "friend": friend, "amount": -i["amount"], "at": now})
            else:
                i["void"] = now
        _save(owner, rec)
    if take:
        paywall.add_free(owner, -FREE_DAYS * 86400)


def admin_list(now=None):
    """Everyone with money recorded, the ones due a payment first."""
    out = []
    for sub in (storage.kv_get("ref:list") or {}).get("subs", []):
        rec = _rec(sub)
        b = balance(rec, now)
        if not any(b.values()):
            continue
        due = [i for i in rec.get("items", []) if not i.get("paid_at") and not i.get("void")
               and (i["amount"] < 0 or i["at"] + HOLD <= (now or time.time()))]
        out.append({"sub": sub, "email": rec.get("email"), **b, "due": b["ready"] >= MIN_PAYOUT,
                    "ids": [i["id"] for i in due], "friends": len(rec.get("friends", {})),
                    "same_network": sum(1 for f in rec.get("friends", {}).values() if f.get("same_network"))})
    return {"minimum": MIN_PAYOUT, "people": sorted(out, key=lambda p: (not p["due"], -p["ready"]))}


def mark_paid(sub, ids, amount, now=None):
    """The owner sent `amount` cents for exactly these entries. Refused if the balance changed since the page loaded."""
    now = int(now or time.time())
    with storage.locked("referral"):
        rec = _rec(str(sub))
        chosen = [i for i in rec.get("items", []) if i["id"] in set(ids or []) and not i.get("paid_at") and not i.get("void")]
        total = sum(i["amount"] for i in chosen)
        if total != amount or total < MIN_PAYOUT:
            raise ValueError("The balance changed or is under the minimum. Reload the page and check again.")
        for i in chosen:
            i["paid_at"] = now
        _save(str(sub), rec)
    return admin_list(now)
