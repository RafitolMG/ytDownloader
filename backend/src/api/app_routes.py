"""What the installed apps ask to find out about new versions. Public: an app
checks before anyone has signed in, and nothing here is private."""
from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response

from src import app_releases

router = APIRouter(prefix="/api/app", tags=["app"])

_CACHE = "public, max-age=300"


def _matches(if_none_match: str | None, etag: str) -> bool:
    if not if_none_match:
        return False
    tags = [t.strip().removeprefix("W/") for t in if_none_match.split(",")]
    return "*" in tags or etag in tags


def _answer(request: Request, got: tuple[bytes, str] | None) -> Response:
    if got is None:
        return JSONResponse({"detail": "releases unavailable"}, status_code=503, headers={"Retry-After": "60"})
    body, etag = got
    headers = {"ETag": etag, "Cache-Control": _CACHE}
    if _matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=304, headers=headers)
    return Response(body, media_type="application/json", headers=headers)


@router.get("/releases")
def releases(request: Request) -> Response:
    return _answer(request, app_releases.response_body())


@router.get("/sidestore.json")
def sidestore_source(request: Request) -> Response:
    """Added once to SideStore, which then offers the iPhone app and its updates."""
    return _answer(request, app_releases.source_body())
