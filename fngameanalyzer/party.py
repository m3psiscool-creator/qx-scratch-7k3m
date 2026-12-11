"""Droplab squads: up to MAX_MEMBERS people plan their drops together on one shared bus route.

The host (someone with Droplab access) makes a squad and shares its link. Teammates sign in with Google and must have
connected a Discord account (30+ days old, see discordid.py); they then get a Droplab pass that lasts only as long as the
squad. Everyone marks their own landing spot; the bus route is shared (anyone may move it).

Droplab's own pages reach this module through droplab/middleware.js, which forwards the request with the person's
Droplab cookie in `x-droplab-cookie`; the cookie is checked here with the same DROPLAB_SECRET."""
import base64
import hashlib
import hmac
import json
import os
import secrets
import time

from . import droplab, paywall, storage

MAX_MEMBERS = 4
TTL = 8 * 3600
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # no 0/O/1/I
COLORS = ["#fb923c", "#a3e635", "#f472b6", "#2dd4bf"]
LIMIT = 1_000_000   # world coordinates are well inside this
KEY = "party:"


class NeedDiscord(ValueError):
    pass


def _b64d(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def cookie_sub(token):
    """The account behind a Droplab cookie, or None. Same format as droplab/middleware.js."""
    secret = os.environ.get("DROPLAB_SECRET", "").strip()
    try:
        body, sig, extra = (str(token or "").split(".") + [None])[:3]
        if not secret or not body or not sig or extra is not None:
            return None
        want = base64.urlsafe_b64encode(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest()).decode().rstrip("=")
        if not hmac.compare_digest(want, sig):
            return None
        p = json.loads(_b64d(body))
        return p["sub"] if p.get("k") == "cookie" and p.get("exp", 0) > time.time() else None
    except Exception:
        return None


def _profile(sub):
    return (storage.kv_get("users") or {}).get(sub) or {}


def _first(sub):
    u = _profile(sub)
    n = (u.get("name") or u.get("email", "").split("@")[0] or "Player").split()
    return (n[0] if n else "Player")[:16]


def _mid(sub):
    return hashlib.sha256(("party|" + sub).encode()).hexdigest()[:8]


def _may_host(sub):
    """Hosts need Droplab access of their own (a squad pass does not let you start more squads)."""
    u = _profile(sub)
    return paywall.droplab_until({"sub": sub, "email": u.get("email", ""), "via": "google"}) != 0


_memo = {}


def _load(code):
    code = str(code or "").strip().upper()
    if not code or len(code) > 12 or any(c not in ALPHABET for c in code):
        raise ValueError("That squad code is not valid.")
    hit = _memo.get(code)
    if hit and time.time() - hit[0] < 1.5:
        s = hit[1]
    else:
        s = storage.kv_get(KEY + code)
        _memo[code] = (time.time(), s)
    if not s or s.get("ended") or s.get("exp", 0) < time.time():
        raise ValueError("That squad has ended or the code is wrong.")
    return s


def _change(code, fn):
    code = str(code or "").strip().upper()
    with storage.locked(KEY + code):
        _memo.pop(code, None)
        s = _load(code)
        out = fn(s)
        s["rev"] = s.get("rev", 0) + 1
        storage.kv_set(KEY + code, s)
        _memo[code] = (time.time(), s)
    return out


def _point(p):
    if p is None:
        return None
    try:
        x, y = float(p["x"]), float(p["y"])
    except Exception:
        raise ValueError("That point is not valid.")
    if not (abs(x) < LIMIT and abs(y) < LIMIT):
        raise ValueError("That point is not on the map.")
    return {"x": round(x, 1), "y": round(y, 1)}


def _view(s, sub, code):
    me = _mid(sub)
    return {"code": code, "rev": s["rev"], "exp": s["exp"], "me": me, "host": s["host"] == sub, "max": MAX_MEMBERS, "bus": s.get("bus", []), "bus_by": s.get("bus_by", ""),
            "members": [{"id": _mid(k), "name": m["name"], "color": m["color"], "target": m.get("target"), "host": k == s["host"]} for k, m in s["members"].items()]}


def create(sub):
    if not _may_host(sub):
        raise PermissionError("Only accounts with Droplab access can start a squad.")
    now = int(time.time())
    for _ in range(8):
        code = "".join(secrets.choice(ALPHABET) for _ in range(6))
        if not storage.kv_get(KEY + code):
            break
    else:
        raise ValueError("Try again.")
    s = {"code": code, "host": sub, "created": now, "exp": now + TTL, "rev": 1, "bus": [],
         "members": {sub: {"name": _first(sub), "color": COLORS[0], "joined": now}}}
    storage.kv_set(KEY + code, s)
    return _view(s, sub, code)


def join(sub, code):
    """Add a person to a squad (again is fine). Everyone but the host must have connected Discord."""
    code = str(code or "").strip().upper()

    def add(s):
        if sub in s["members"]:
            return
        if not paywall.account(sub).get("discord"):
            raise NeedDiscord("Connect your Discord account to join a squad.")
        if len(s["members"]) >= MAX_MEMBERS:
            raise ValueError(f"This squad is full ({MAX_MEMBERS} players).")
        used = {m["color"] for m in s["members"].values()}
        s["members"][sub] = {"name": _first(sub), "color": next((c for c in COLORS if c not in used), COLORS[0]), "joined": int(time.time())}
    _change(code, add)
    return state(sub, code)


def state(sub, code, since=None):
    s = _load(code)
    if sub not in s["members"]:
        raise PermissionError("You are not in this squad.")
    if since is not None and int(since) == s["rev"]:
        return {"same": True, "rev": s["rev"]}
    return _view(s, sub, str(code).strip().upper())


def mark(sub, code, body):
    """body: {target: point|null (own landing spot), bus: [point, point]|[] (shared route), both optional}."""
    def apply(s):
        if sub not in s["members"]:
            raise PermissionError("You are not in this squad.")
        if "target" in body:
            s["members"][sub]["target"] = _point(body["target"])
        if "bus" in body:
            bus = body["bus"] or []
            if not isinstance(bus, list) or len(bus) not in (0, 2):
                raise ValueError("The bus route needs two points.")
            bus = [_point(p) for p in bus]
            if bus != s.get("bus", []):
                s["bus"], s["bus_by"] = bus, _mid(sub)
    _change(code, apply)
    return state(sub, code)


def leave(sub, code):
    def apply(s):
        if s["host"] == sub:
            s["ended"] = True
        else:
            s["members"].pop(sub, None)
    _change(code, apply)
    return {"ok": True}


def kick(sub, code, who):
    def apply(s):
        if s["host"] != sub:
            raise PermissionError("Only the host can remove players.")
        for k in list(s["members"]):
            if _mid(k) == who and k != sub:
                del s["members"][k]
    _change(code, apply)
    return state(sub, code)


def ticket(user, code):
    """A Droplab pass for a squad member, valid until the squad ends, opening Droplab with the squad."""
    join(user["sub"], code)
    s = _load(code)
    return {"ticket": droplab.ticket(user, end=s["exp"], party=str(code).strip().upper()), "url": droplab.URL}


def handle(action, token, query, body):
    """The /api/public/party/<action> endpoints used by Droplab's page."""
    sub = cookie_sub(token)
    if not sub:
        raise PermissionError("Your Droplab session ended. Open Droplab again.")
    code = body.get("code") or query.get("code")
    if action == "create":
        return create(sub)
    if action == "state":
        return state(sub, code, query.get("since"))
    if action == "join":
        return join(sub, code)
    if action == "mark":
        return mark(sub, code, body)
    if action == "leave":
        return leave(sub, code)
    if action == "kick":
        return kick(sub, code, str(body.get("who", ""))[:16])
    raise ValueError("Unknown action.")
