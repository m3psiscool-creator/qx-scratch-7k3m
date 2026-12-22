"""Authenticated upload API and leased parser-worker endpoints."""

import logging
import os

import requests
from fastapi import APIRouter, Header, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from . import personal_replays as store

log = logging.getLogger(__name__)
DISPATCH_URL = (
    "https://api.github.com/repos/m3psiscool-creator/qx-scratch-7k3m"
    "/actions/workflows/personal-replays.yml/dispatches"
)


def dispatch_worker():
    """The job is already durable. The scheduled worker can pick it up if dispatch fails."""
    token = os.environ.get("REPLAY_DISPATCH_TOKEN", "").strip()
    if not token:
        return
    try:
        response = requests.post(
            DISPATCH_URL,
            headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"},
            json={"ref": "main"},
            timeout=(2, 3),
            allow_redirects=False,
        )
        if response.status_code not in (200, 204):
            log.warning("Replay worker dispatch returned HTTP %s", response.status_code)
    except requests.RequestException as exc:
        log.warning("Replay worker dispatch failed (%s)", type(exc).__name__)


class Upload(BaseModel):
    size: int
    digest: str = Field(max_length=64)
    selected: list[str] = Field(default_factory=lambda: list(store.METRICS), max_length=len(store.METRICS))


def mount(app, admin_check):
    router = APIRouter()

    @app.exception_handler(store.Problem)
    async def rejected(req, exc):
        return JSONResponse(
            {"error": str(exc)}, status_code=exc.status, headers={"Cache-Control": "no-store"}
        )

    def account(req):
        sub = (getattr(req.state, "user", None) or {}).get("sub")
        if not sub:
            raise store.Problem("Sign in to manage your replays.", 401)
        return sub

    def admin(key):
        if not admin_check(key):
            raise store.Problem("Unauthorized.", 401)

    @router.get("/api/personal-replays")
    def history(req: Request):
        return JSONResponse(store.history(account(req)), headers={"Cache-Control": "private, no-store"})

    @router.post("/api/personal-replays")
    def start(req: Request, body: Upload):
        result = store.begin(account(req), body.size, body.digest, body.selected)
        if result.pop("dispatch", False):
            dispatch_worker()
        return result

    @router.get("/api/personal-replays/{rid}")
    def report(req: Request, rid: str):
        return JSONResponse(store.report(account(req), rid), headers={"Cache-Control": "private, no-store"})

    @router.get("/api/personal-replays/{rid}/parts/{n}")
    def download_part(req: Request, rid: str, n: int):
        return Response(
            store.download_part(account(req), rid, n),
            media_type="application/octet-stream",
            headers={"Cache-Control": "private, no-store"},
        )

    @router.put("/api/personal-replays/{rid}/parts/{n}")
    async def upload_part(req: Request, rid: str, n: int):
        owner = account(req)
        data = bytearray()
        async for chunk in req.stream():
            if len(data) + len(chunk) > store.CHUNK:
                raise store.Problem("Upload part too large.", 413)
            data.extend(chunk)
        result = await run_in_threadpool(store.part, owner, rid, n, bytes(data))
        if result["status"] == "queued":
            await run_in_threadpool(dispatch_worker)
        return result

    @router.post("/api/admin/personal-replays/claim")
    def claim(x_admin_key: str = Header(default="")):
        admin(x_admin_key)
        return store.claim()

    @router.get("/api/admin/personal-replays/{rid}/parts/{n}")
    def read(rid: str, n: int, x_lease: str = Header(default=""), x_admin_key: str = Header(default="")):
        admin(x_admin_key)
        return Response(
            store.read_part(rid, x_lease, n),
            media_type="application/octet-stream",
            headers={"Cache-Control": "no-store"},
        )

    @router.post("/api/admin/personal-replays/{rid}/finish")
    def finish(
        rid: str, body: dict, x_lease: str = Header(default=""), x_admin_key: str = Header(default="")
    ):
        admin(x_admin_key)
        return store.finish(rid, x_lease, body)

    app.include_router(router)
