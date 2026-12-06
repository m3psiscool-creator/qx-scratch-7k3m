"""Games tab: the games of a tournament window that are being played right now, and who is in them.
Epic's leaderboard answers with a `liveSessions` field when asked with showLiveSessions. The exact shape is read tolerantly:
every 32-character account/team id found under a session is a player or team in that game."""
import re
import time
from concurrent.futures import ThreadPoolExecutor

from . import auth, config, storage
from .epic_api import Epic

LIMIT = 25          # the tab lists the games and their players only when this many or fewer are live
GRACE = config.POST_END_GRACE   # games that started before the end can still finish
_ID = re.compile(r"^[0-9a-f]{32}$")
_cache = {}         # window id -> (time, board entries); the whole board is read only every few seconds
BOARD_TTL = 15


def _ids(x, out):
    if isinstance(x, str):
        if _ID.match(x):
            out.add(x)
    elif isinstance(x, dict):
        for k, v in x.items():
            _ids(k, out)
            _ids(v, out)
    elif isinstance(x, (list, tuple, set)):
        for v in x:
            _ids(v, out)


def parse_sessions(raw):
    """{session id: set of ids in it} from Epic's liveSessions (a dict keyed by session id, or a list of dicts with a sessionId)."""
    out = {}
    if isinstance(raw, dict):
        for sid, v in raw.items():
            ids = set()
            _ids(v, ids)
            ids.discard(sid)
            out[str(sid)] = ids
    elif isinstance(raw, list):
        for n, v in enumerate(raw):
            sid = str((v.get("sessionId") or v.get("id") or n) if isinstance(v, dict) else n)
            ids = set()
            _ids(v, ids)
            ids.discard(sid)
            out[sid] = ids
    return out


def _board(epic, w, first):
    """Every leaderboard entry of the window (pages read in parallel), kept for BOARD_TTL seconds."""
    hit = _cache.get(w["window_id"])
    if hit and time.time() - hit[0] < BOARD_TTL:
        return hit[1]
    total = first.get("totalPages", 1) or 1
    pages = {0: first}

    def get(p):
        try:
            return epic.page(w["event_id"], w["window_id"], p)
        except Exception:
            return None
    with ThreadPoolExecutor(max_workers=6) as ex:
        for p, d in zip(range(1, total), ex.map(get, range(1, total))):
            if d is not None:
                pages[p] = d
    entries = [e for p in sorted(pages) for e in pages[p].get("entries", [])]
    _cache[w["window_id"]] = (time.time(), entries)
    if len(_cache) > 20:
        _cache.pop(next(iter(_cache)))
    return entries


def games(window_id):
    w = storage.get_window(window_id)
    if not w:
        raise ValueError("Unknown window")
    now = time.time()
    if not (w["begin"] <= now <= w["end"] + GRACE):
        return {"window": window_id, "live": False, "state": "upcoming" if now < w["begin"] else "finished", "limit": LIMIT}
    epic = Epic(auth.Session())
    first = epic.page(w["event_id"], window_id, 0)
    sessions = parse_sessions(first.get("liveSessions"))
    out = {"window": window_id, "live": True, "limit": LIMIT, "count": len(sessions), "updated": first.get("updatedTime"), "ts": now}
    if not sessions or len(sessions) > LIMIT:
        out["games"] = None if sessions else []
        return out
    entries = _board(epic, w, first)
    index = {}
    for e in entries:
        for a in (e.get("teamAccountIds") or []) + [e.get("teamId")]:
            if a:
                index[a] = e
    games_out, ids = [], set()
    for sid, members in sessions.items():
        teams, seen = [], set()
        for a in members:
            e = index.get(a)
            if e is None or id(e) in seen:
                continue
            seen.add(id(e))
            teams.append(e)
            ids.update(e.get("teamAccountIds") or [])
        teams.sort(key=lambda e: e.get("rank", 10 ** 9))
        games_out.append({"id": sid, "teams": teams, "unmatched": len([a for a in members if a not in index])})
    names = storage.names_get(sorted(ids))
    missing = [i for i in ids if i not in names]
    if missing:
        try:
            got = epic.display_names(missing)
            names.update(got)
            storage.names_set(got)
        except Exception:
            pass   # names are a nicety
    out["games"] = [{
        "id": g["id"][:8], "players": sum(len(t.get("teamAccountIds") or []) for t in g["teams"]), "unmatched": g["unmatched"],
        "teams": [{"rank": t.get("rank"), "points": t.get("pointsEarned", 0), "games": len(t.get("sessionHistory") or []),
                   "players": [{"id": a, "name": names.get(a, a[:8])} for a in t.get("teamAccountIds") or []]} for t in g["teams"]],
    } for g in games_out]
    out["games"].sort(key=lambda g: min((t["rank"] or 10 ** 9 for t in g["teams"]), default=10 ** 9))
    return out
