"""Who may open Droplab (droplab.fncslab.com), and the short ticket that lets them in.

The owner keeps a list of Google account emails (on /admin). A signed-in visitor on the list gets a ticket valid for
one minute, signed with DROPLAB_SECRET (the same Vercel env var on both projects); droplab/middleware.js checks it and
sets its own 12-hour cookie. Removing someone therefore takes effect within 12 hours."""
import base64
import hashlib
import hmac
import json
import os
import re
import time

from . import storage

URL = "https://droplab.fncslab.com/api/enter"
KEY = "droplab_allow"
TICKET_SECONDS = 60


def allowed_emails():
    return sorted(storage.kv_get(KEY) or [])


def allowed(user):
    """Only a Google sign-in whose verified email is on the list."""
    email = str((user or {}).get("email", "")).strip().lower()
    return bool(email) and user.get("via") == "google" and email in allowed_emails()


def set_access(email, allow):
    email = str(email or "").strip().lower()
    if len(email) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise ValueError("Enter a full Google account email address.")
    have = set(allowed_emails())
    have.add(email) if allow else have.discard(email)
    storage.kv_set(KEY, sorted(have))
    return overview()


def overview():
    """For /admin: the list, and the people who have signed in to the site (so the owner can pick them)."""
    users = storage.kv_get("users") or {}
    seen = sorted(users.values(), key=lambda u: -u.get("last_seen", 0))[:100]
    return {"configured": bool(os.environ.get("DROPLAB_SECRET", "")), "allowed": allowed_emails(),
            "users": [{"email": u.get("email", ""), "name": u.get("name", "")} for u in seen if u.get("email")]}


def _b64(b):
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def ticket(user, now=None, end=None, party=None):
    secret = os.environ.get("DROPLAB_SECRET", "").strip()
    if not secret:
        raise ValueError("Droplab access is not set up yet.")
    p = {"k": "ticket", "sub": user["sub"], "exp": int(now or time.time()) + TICKET_SECONDS}
    if end:
        p["end"] = int(end)   # access ends then (trial, paid month): Droplab's cookie must not outlive it
    if party:
        p["party"] = str(party)[:12]   # Droplab opens with this squad
    body = _b64(json.dumps(p, separators=(",", ":")).encode())
    return body + "." + _b64(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest())
