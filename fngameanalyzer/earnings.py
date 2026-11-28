"""Strongest players: total prize money, for the current season, the current chapter or everything stored.

A finish earns what Epic's event data lists for that rank, in US dollars, counted for every player on the team. These
are listed prizes, not payout records. Combined multi-day boards the site builds itself are left out (their reward
table is a copy of day one's)."""
import re
import time

from . import storage

# first competitive season number (the S43 in event ids) of each chapter; add the next chapter when it starts
CHAPTER_STARTS = {7: 39, 8: 44}
PERIODS = ("season", "chapter", "all")
TTL = 3600
_cache = {}


def season_of(w):
    for text in (w.get("window_id"), w.get("event_id")):
        m = re.search(r"(?<![A-Za-z0-9])S(\d{2})_", text or "")
        if m:
            return int(m.group(1))
    return None


def chapter_of(season):
    return max((c for c, first in CHAPTER_STARTS.items() if season is not None and first <= season), default=None)


def pick(windows, period):
    """(finished windows of the period, current season number, current chapter number)."""
    done = [w for w in windows if w["final"] and not (w.get("meta") or {}).get("cumulative")]
    now = max((season_of(w) for w in done if season_of(w) is not None), default=None)
    chapter = chapter_of(now)
    if period == "season":
        done = [w for w in done if now is not None and season_of(w) == now]
    elif period == "chapter":
        done = [w for w in done if chapter is not None and chapter_of(season_of(w)) == chapter]
    return done, now, chapter


def top(period="season", limit=100):
    """[{id, usd, paid, best}] plus what the period covers. Kept for an hour: it reads every stored finish."""
    if period not in PERIODS:
        raise ValueError("Unknown period.")
    hit = _cache.get((period, limit))
    if hit and time.time() - hit[0] < TTL:
        return hit[1]
    windows, season, chapter = pick(storage.window_list(), period)
    rows = storage.earnings_sql([w["window_id"] for w in windows], limit) if windows else []
    out = {"period": period, "season": season, "chapter": chapter, "since": min((w["begin"] for w in windows), default=None),
           "players": [{"id": a, "usd": float(usd), "paid": n, "best": best} for a, usd, n, best in rows]}
    _cache[(period, limit)] = (time.time(), out)
    return out
