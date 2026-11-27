"""Cutoff alerts posted to one Discord channel through a webhook the owner pastes on /admin.

For each live tournament with a goal rank, the latest stored prediction is posted when it first appears, around the
half and near the end. The webhook address is a secret: it is stored, never returned and never logged."""
import re
import time

import requests

from . import config, storage

KEY = "discord_webhook"
STAGES = ((0.0, "Early estimate"), (0.5, "Halfway"), (0.85, "Final stretch"))
WEBHOOK = re.compile(r"https://(?:(?:ptb|canary)\.)?discord(?:app)?\.com/api/webhooks/\d+/[A-Za-z0-9_\-]+")


def status():
    return {"connected": bool(storage.kv_get(KEY))}


def _post(url, text):
    try:
        r = requests.post(url, json={"content": text[:1900], "allowed_mentions": {"parse": []}}, timeout=5)
    except requests.RequestException:
        raise ValueError("Discord could not be reached.")    # the original message would contain the secret address
    if r.status_code >= 300:
        raise ValueError(f"Discord refused the message (HTTP {r.status_code}).")


def connect(url):
    """Save a webhook after a test message reaches it; an empty value disconnects."""
    url = str(url or "").strip()
    if not url:
        storage.kv_set(KEY, "")
        return status()
    if not WEBHOOK.fullmatch(url):
        raise ValueError("That is not a Discord webhook address (https://discord.com/api/webhooks/...).")
    _post(url, "FNCS Lab is connected. Cutoff alerts will appear here during tournaments.")
    storage.kv_set(KEY, url)
    return status()


def stage_of(progress):
    return max(i for i, (at, _) in enumerate(STAGES) if (progress or 0) >= at)


def message(name, region, rank, row, stage):
    return (f"**{name}** ({region}) · {STAGES[stage][1]}\n"
            f"Top {rank:,} cutoff: **{row['likely']:,}** points (low {row['low']:,}, safe {row['safe']:,})\n"
            f"Estimate, not a guarantee · https://fncslab.com")


def run(budget):
    """Post whatever is due. Returns the number of messages sent."""
    url = storage.kv_get(KEY)
    if not url:
        return 0
    from . import collector, service
    t0 = now = time.time()
    sent = 0
    for w in storage.live_windows(now, config.POST_END_GRACE):
        if time.time() - t0 > budget:
            break
        if w["region"] not in config.TRACKED_REGIONS or not collector.prized(w) or now > w["end"]:
            continue
        meta = w.get("meta") or {}
        goal = service.goal_of(meta)
        rank = goal["rank"] if goal else min((r for r, _ in (meta.get("advance") or [])), default=None)
        if not rank:
            continue
        key = "dsent:" + w["window_id"]
        done = storage.kv_get(key)
        if done == len(STAGES) - 1:
            continue
        rows = [p for p in storage.predictions_for(w["window_id"]) if p["rank"] == rank and p["ts"] >= w["begin"] + 600]
        if not rows:
            continue
        row = rows[-1]
        stage = stage_of(row["progress"])
        if done is not None and stage <= done:
            continue
        storage.kv_set(key, stage)    # claimed first, so overlapping passes never post twice
        try:
            _post(url, message(service.window_info(w)["name"], w["region"], rank, row, stage))
            sent += 1
        except ValueError:
            storage.kv_set(key, done)
            break
    return sent
