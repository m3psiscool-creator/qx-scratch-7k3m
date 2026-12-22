"""Private player replay reports and 30-day storage for completed files."""

import contextlib
import json
import re
import time
import uuid

from . import storage

CHUNK = 1024 * 1024
MAX_FILE = 64 * CHUNK
MAX_STAGED = 256 * CHUNK
LIMIT = 3
WEEK = 7 * 86400
FILE_RETENTION = 30 * 86400
MAGIC = bytes.fromhex("7fe2a21c")
METRICS = ("kills", "damage", "taken", "ratio", "alive", "assists", "revives", "placement")


class Problem(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


@contextlib.contextmanager
def transaction(write=True):
    c = storage.db()
    pg = hasattr(c, "transaction")
    try:
        with c.transaction() if pg else c:
            if write:
                if pg:
                    c.execute("SELECT pg_advisory_xact_lock(189371026)")
                else:
                    c.execute("BEGIN IMMEDIATE")

            def query(sql, params=()):
                return c.execute(sql.replace("?", "%s") if pg else sql, params)

            yield query
    finally:
        c.close()


def cleanup(q, now):
    cond = "status IN ('uploading','queued','processing') AND until_ts<=? AND (status!='processing' OR attempts>=3)"
    q(
        "DELETE FROM personal_replay_parts WHERE replay IN (SELECT id FROM personal_replays WHERE "
        + cond
        + ") AND replay NOT IN (SELECT replay FROM personal_replay_files)",
        (now,),
    )
    q(
        "UPDATE personal_replays SET status=CASE WHEN result IS NULL THEN 'expired' ELSE 'ready' END, "
        "lease=NULL WHERE " + cond,
        (now,),
    )
    q(
        "DELETE FROM personal_replay_parts WHERE replay IN (SELECT replay FROM personal_replay_files WHERE retain_until<=?)",
        (now,),
    )
    q("DELETE FROM personal_replay_files WHERE retain_until<=?", (now,))


def week_start(now):
    return ((now + 3 * 86400) // WEEK) * WEEK - 3 * 86400


def used(q, owner, now):
    return q(
        "SELECT count(*) FROM personal_replays WHERE owner=? AND created>=? AND status NOT IN ('failed','expired') "
        "AND (status!='uploading' OR until_ts>?)",
        (owner, week_start(now), now),
    ).fetchone()[0]


def history(owner):
    now = int(time.time())
    with transaction(False) as q:
        rows = q(
            "SELECT id,created,status,until_ts FROM personal_replays WHERE owner=? ORDER BY created DESC,id LIMIT 100",
            (owner,),
        ).fetchall()
        return {
            "remaining": max(0, LIMIT - used(q, owner, now)),
            "reset": week_start(now) + WEEK,
            "items": [
                {
                    "id": i,
                    "created": t,
                    "status": "expired" if s == "uploading" and end <= now else s,
                }
                for i, t, s, end in rows
            ],
        }


def report(owner, rid):
    try:
        rid = str(uuid.UUID(rid))
    except ValueError:
        raise Problem("Replay not found.", 404) from None
    with transaction(False) as q:
        row = q(
            "SELECT created,status,selected,result,until_ts,retain_until,size FROM personal_replays "
            "LEFT JOIN personal_replay_files ON replay=id WHERE id=? AND owner=?",
            (rid, owner),
        ).fetchone()
        if row and row[1] == "ready" and row[3]:
            data = json.loads(row[3])
            add_teammate_stats(q, owner, rid, data)
        else:
            data = json.loads(row[3]) if row and row[3] else None
    if not row:
        raise Problem("Replay not found.", 404)
    created, status, selected, _, end, retain_until, size = row
    return {
        "id": rid,
        "created": created,
        "status": "expired" if status == "uploading" and end <= time.time() else status,
        "selected": json.loads(selected),
        "result": data,
        "file": (
            {"retain_until": retain_until, "parts": (size + CHUNK - 1) // CHUNK}
            if retain_until and retain_until > time.time()
            else None
        ),
    }


def add_teammate_stats(q, owner, rid, result):
    """Use only player POVs uploaded by this account for the same match and roster."""
    match_id = result.get("match_id")
    teammates = {
        p["account"]: p
        for p in result.get("team", [])
        if p.get("account") and not p.get("is_recorder") and p["account"] != result.get("recorder")
    }
    if not match_id or not teammates:
        return
    # Match ids may be read from a user-supplied replay. The LIKE condition
    # just narrows the candidates, so the parsed match and roster must still agree.
    rows = q(
        "SELECT result FROM personal_replays WHERE owner=? AND status='ready' AND id<>? "
        "AND result LIKE ? ORDER BY created DESC,id DESC",
        (owner, rid, "%" + json.dumps(match_id)[1:-1] + "%"),
    )
    for (raw,) in rows:
        pov = json.loads(raw)
        player = pov.get("recorder")
        target = teammates.get(player)
        if pov.get("match_id") != match_id or not target:
            continue
        stats = {
            key: value
            for key, value in (pov.get("stats") or {}).items()
            if key in METRICS and value is not None
        }
        if not stats:
            continue
        target.update(stats)
        target["report_stats"] = pov.get("report_stats") or {}
        target["recording_ms"] = pov.get("recording_ms")
        target["linked_pov"] = True
        if not target.get("name"):
            source = next((p for p in pov.get("team", []) if p.get("account") == player), {})
            target["name"] = source.get("name")
        del teammates[player]
        if not teammates:
            break


def begin(owner, size, digest, selected):
    if not 8 <= size <= MAX_FILE or not re.fullmatch("[0-9a-f]{64}", digest):
        raise Problem("Choose a completed .replay file up to 64 MiB.")
    if not selected or not set(selected) <= set(METRICS):
        raise Problem("Select at least one supported statistic.")
    now = int(time.time())
    with transaction() as q:
        cleanup(q, now)
        old = q(
            "SELECT id,status,retain_until,result,size FROM personal_replays "
            "LEFT JOIN personal_replay_files ON replay=id "
            "WHERE owner=? AND digest=?",
            (owner, digest),
        ).fetchone()
        upgrade = bool(old and old[1] == "ready" and old[3] and json.loads(old[3]).get("schema", 0) < 4)
        if old and not upgrade and (old[1] != "expired" or old[2] is not None):
            return {"id": old[0], "status": old[1]}
        if not upgrade and used(q, owner, now) >= LIMIT:
            raise Problem("All three replay slots for this week are in use.", 429)
        staged = q(
            "SELECT COALESCE(SUM(size),0) FROM personal_replays WHERE status IN ('uploading','queued','processing')"
        ).fetchone()[0]
        if staged + size > MAX_STAGED:
            raise Problem("Replay processing is at capacity. Try again later.", 503)
        if upgrade:
            rid, _, retained, _, previous_size = old
            if size != previous_size:
                raise Problem("Select the original replay file.")
            if retained and retained > now + 86400:
                q(
                    "UPDATE personal_replays SET status='queued',attempts=0,until_ts=? WHERE id=?",
                    (now + 86400, rid),
                )
                return {"id": rid, "status": "queued", "dispatch": True}
            if retained:
                return {"id": rid, "status": "ready"}
            q("DELETE FROM personal_replay_parts WHERE replay=?", (rid,))
            q(
                "UPDATE personal_replays SET status='uploading',attempts=0,until_ts=? WHERE id=?",
                (now + 3600, rid),
            )
            return {"id": rid, "status": "uploading"}
        attempts = q(
            "SELECT count(*) FROM personal_replays WHERE owner=? AND created>=?", (owner, week_start(now))
        ).fetchone()[0]
        if attempts >= 15:
            raise Problem("Too many upload attempts this week.", 429)
        rid = old[0] if old else str(uuid.uuid4())
        if old:
            q("DELETE FROM personal_replays WHERE id=?", (rid,))
        q(
            "INSERT INTO personal_replays(id,owner,digest,size,created,until_ts,status,selected) VALUES(?,?,?,?,?,?,'uploading',?)",
            (rid, owner, digest, size, now, now + 3600, json.dumps(list(dict.fromkeys(selected)))),
        )
        return {"id": rid, "status": "uploading"}


def part(owner, rid, n, data):
    with transaction() as q:
        row = q(
            "SELECT size,status,until_ts FROM personal_replays WHERE id=? AND owner=?", (rid, owner)
        ).fetchone()
        if not row or row[1] != "uploading" or row[2] <= time.time():
            raise Problem("Upload closed. Select the file again to check its status.", 409)
        size = row[0]
        if (
            n < 0
            or n * CHUNK >= size
            or len(data) != min(CHUNK, size - n * CHUNK)
            or (n == 0 and not data.startswith(MAGIC))
        ):
            raise Problem("Invalid Fortnite replay chunk.")
        q(
            "INSERT INTO personal_replay_parts VALUES(?,?,?) ON CONFLICT(replay,part) DO UPDATE SET data=excluded.data",
            (rid, n, data),
        )
        total = (size + CHUNK - 1) // CHUNK
        if q("SELECT count(*) FROM personal_replay_parts WHERE replay=?", (rid,)).fetchone()[0] == total:
            now = int(time.time())
            q("INSERT INTO personal_replay_files VALUES(?,?)", (rid, now + FILE_RETENTION))
            q(
                "UPDATE personal_replays SET status='queued',until_ts=? WHERE id=?",
                (now + 86400, rid),
            )
            return {"status": "queued"}
        return {"status": "uploading"}


def claim():
    now = int(time.time())
    with transaction() as q:
        cleanup(q, now)
        row = q(
            "SELECT id,size,digest FROM personal_replays WHERE status='queued' OR (status='processing' AND until_ts<=?) ORDER BY created LIMIT 1",
            (now,),
        ).fetchone()
        if not row:
            return {}
        rid, size, digest = row
        lease = uuid.uuid4().hex
        q(
            "UPDATE personal_replays SET status='processing',lease=?,attempts=attempts+1,until_ts=? WHERE id=?",
            (lease, now + 900, rid),
        )
        return {"id": rid, "lease": lease, "digest": digest, "parts": (size + CHUNK - 1) // CHUNK}


def read_part(rid, lease, n):
    with transaction(False) as q:
        row = q(
            "SELECT data FROM personal_replay_parts JOIN personal_replays ON replay=id WHERE id=? AND lease=? AND part=? AND status='processing'",
            (rid, lease, n),
        ).fetchone()
        if not row:
            raise Problem("Part unavailable.", 404)
        return bytes(row[0])


def download_part(owner, rid, n):
    with transaction(False) as q:
        row = q(
            "SELECT data FROM personal_replay_parts JOIN personal_replay_files USING(replay) "
            "JOIN personal_replays ON id=replay WHERE owner=? AND id=? AND part=? AND retain_until>?",
            (owner, rid, n, int(time.time())),
        ).fetchone()
    if not row:
        raise Problem("Replay file unavailable.", 404)
    return bytes(row[0])


def finish(rid, lease, result):
    with transaction() as q:
        encoded = json.dumps(result, allow_nan=False)
        if "error" in result:
            # A failed reanalysis leaves the previously saved report readable.
            changed = q(
                "UPDATE personal_replays SET status=CASE WHEN result IS NULL THEN 'failed' ELSE 'ready' END, "
                "result=COALESCE(result,?),lease=NULL WHERE id=? AND lease=? AND status='processing'",
                (encoded, rid, lease),
            ).rowcount
        else:
            changed = q(
                "UPDATE personal_replays SET status='ready',result=?,lease=NULL WHERE id=? AND lease=? AND status='processing'",
                (encoded, rid, lease),
            ).rowcount
        if not changed:
            raise Problem("Worker lease expired.", 409)
        # In-flight uploads from earlier deployments have no retention record.
        q(
            "INSERT INTO personal_replay_files VALUES(?,?) ON CONFLICT(replay) DO NOTHING",
            (rid, int(time.time()) + FILE_RETENTION),
        )
    return {"ok": True}
