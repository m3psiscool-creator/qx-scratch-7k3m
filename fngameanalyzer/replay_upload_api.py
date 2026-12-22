"""Authenticated upload API and leased parser-worker endpoints."""

from fastapi import APIRouter, Header, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from . import personal_replays as store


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
        return store.begin(account(req), body.size, body.digest, body.selected)

    @router.get("/api/personal-replays/{rid}")
    def report(req: Request, rid: str):
        return JSONResponse(store.report(account(req), rid), headers={"Cache-Control": "private, no-store"})

    @router.put("/api/personal-replays/{rid}/parts/{n}")
    async def upload_part(req: Request, rid: str, n: int):
        owner = account(req)
        data = bytearray()
        async for chunk in req.stream():
            if len(data) + len(chunk) > store.CHUNK:
                raise store.Problem("Upload part too large.", 413)
            data.extend(chunk)
        return await run_in_threadpool(store.part, owner, rid, n, bytes(data))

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
