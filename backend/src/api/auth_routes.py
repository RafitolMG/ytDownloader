"""
Authentication endpoints. Talk to HomeAuth server-side and translate the
result into a ytdl_session cookie that the browser carries on every request.

The browser never sees the JWT nor the HomeAuth refresh cookie — both are
held only in the server-side `sessions` table.
"""
from __future__ import annotations

import logging
import re
import secrets
import threading
import time
from collections import OrderedDict
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel

from src import auth, config, db, homeauth, media_token as media_token_mod, rate_limit
from src.auth import CurrentUser, current_user

router = APIRouter(prefix="/api/auth", tags=["auth"])

log = logging.getLogger(__name__)

# Brute-force throttles for /login (see config for rationale). Per-account keys
# the submitted identifier; the global limiter (key "*") bounds username-rotation
# spraying that would slip past any single per-account key.
_login_limiter = rate_limit.SlidingWindowLimiter(
    config.LOGIN_RATELIMIT_MAX, config.LOGIN_RATELIMIT_WINDOW_SEC
)
_login_global_limiter = rate_limit.SlidingWindowLimiter(
    config.LOGIN_RATELIMIT_GLOBAL_MAX, config.LOGIN_RATELIMIT_WINDOW_SEC
)

# Sign-ups need HomeAuth's current access code, six digits that rotate every
# few minutes. One shared cap keeps this endpoint from becoming a way to guess
# it: HomeAuth sees every request come from here, so it can't tell clients apart.
_register_limiter = rate_limit.SlidingWindowLimiter(
    config.REGISTER_RATELIMIT_MAX, config.REGISTER_RATELIMIT_WINDOW_SEC
)

# Identifiers that have completed a login on this process. They are exempt from
# the global cap so a username-rotation flood can't lock out the people who
# actually use the box. Only a *successful* login adds one, so it can't be
# seeded without valid credentials, and the per-account cap still applies.
_KNOWN_ACCOUNTS_MAX = 256
_known_accounts: "OrderedDict[str, None]" = OrderedDict()
_known_lock = threading.Lock()


def _is_known_account(ident: str) -> bool:
    with _known_lock:
        return ident in _known_accounts


def _remember_account(ident: str) -> None:
    with _known_lock:
        _known_accounts[ident] = None
        _known_accounts.move_to_end(ident)
        while len(_known_accounts) > _KNOWN_ACCOUNTS_MAX:
            _known_accounts.popitem(last=False)


# ── Request / response models ─────────────────────────────────────────────────

class LoginRequest(BaseModel):
    usernameOrEmail: str
    password: str


class RegisterRequest(BaseModel):
    username: str = ""
    name: str = ""
    surname: str = ""
    email: str = ""
    password: str = ""
    code: str = ""


_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _register_problems(body: RegisterRequest) -> list[str]:
    """The fields HomeAuth would refuse, checked here first (same limits) so a
    typo costs neither an upstream call nor one of the shared attempts."""
    bad = []
    if not 3 <= len(body.username.strip()) <= 50:
        bad.append("username")
    if not 1 <= len(body.name.strip()) <= 100:
        bad.append("name")
    if not 1 <= len(body.surname.strip()) <= 100:
        bad.append("surname")
    if len(body.email.strip()) > 255 or not _EMAIL.match(body.email.strip()):
        bad.append("email")
    if not 8 <= len(body.password) <= 100:
        bad.append("password")
    if not re.fullmatch(r"\d{6}", body.code.strip()):
        bad.append("code")
    return bad


class WhoAmIResponse(BaseModel):
    user_id: str
    username: str
    role: str


# ── Helpers ───────────────────────────────────────────────────────────────────

def _new_session_id() -> str:
    # 32 bytes = 256 bits of entropy. URL-safe so it survives cookies cleanly.
    return secrets.token_urlsafe(32)


def _expires_at(seconds_ahead: int) -> str:
    return (datetime.now(timezone.utc) + timedelta(seconds=seconds_ahead)).isoformat(timespec="seconds")


def _set_session_cookie(response: Response, session_id: str) -> None:
    response.set_cookie(
        key=config.SESSION_COOKIE_NAME,
        value=session_id,
        max_age=config.SESSION_TTL_DAYS * 86400,
        path="/",
        httponly=True,
        secure=config.SESSION_COOKIE_SECURE,
        samesite=config.SESSION_COOKIE_SAMESITE,
    )


def _start_session(response: Response, result: homeauth.AuthResult) -> None:
    session_id = _new_session_id()
    db.create_session(
        session_id=session_id,
        user_id=result.user_id,
        username=result.username,
        role=result.role,
        access_token=result.access_token,
        refresh_cookie=result.refresh_cookie,
        access_expires_at=_expires_at(result.expires_in),
    )
    _set_session_cookie(response, session_id)


def _clear_session_cookie(response: Response) -> None:
    response.set_cookie(
        key=config.SESSION_COOKIE_NAME,
        value="",
        max_age=0,
        path="/",
        httponly=True,
        secure=config.SESSION_COOKIE_SECURE,
        samesite=config.SESSION_COOKIE_SAMESITE,
    )


# ── Routes ────────────────────────────────────────────────────────────────────

@router.post("/login", response_model=WhoAmIResponse)
def login(body: LoginRequest, response: Response):
    """
    Exchange credentials → HomeAuth login → server-side session row → set ytdl_session cookie.
    """
    # Throttle before touching HomeAuth so a brute-force is both rejected here and
    # never forwarded upstream. Key on the account (not client IP — the proxy
    # collapses every client to one IP) plus a global cap.
    ident = body.usernameOrEmail.strip().lower()
    # Rotating garbage usernames exhausts the global cap without ever tripping a
    # per-account one, which used to refuse every real user too. Known accounts
    # skip it, so a flood now denies only first-time logins.
    if not _is_known_account(ident):
        ok_global, retry_g = _login_global_limiter.check("*")
        if not ok_global:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="too many login attempts — try again in a moment",
                headers={"Retry-After": str(retry_g)},
            )
    ok_account, retry_a = _login_limiter.check(ident)
    if not ok_account:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="too many login attempts — try again in a moment",
            headers={"Retry-After": str(retry_a)},
        )
    try:
        result = homeauth.login(body.usernameOrEmail, body.password)
    except homeauth.HomeAuthError as e:
        if e.unreachable:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="auth service unreachable",
            ) from e
        if e.status_code == 401:
            # Add a small delay on a bad credential to slow guessing that stays
            # under the rate cap (runs in the threadpool, off the event loop).
            if config.LOGIN_FAIL_DELAY_SEC > 0:
                time.sleep(config.LOGIN_FAIL_DELAY_SEC)
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="invalid credentials") from e
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(e)) from e

    _start_session(response, result)
    _remember_account(ident)
    log.info("login user=%s role=%s", result.user_id, result.role)
    return WhoAmIResponse(user_id=result.user_id, username=result.username, role=result.role)


@router.post("/register", response_model=WhoAmIResponse, status_code=status.HTTP_201_CREATED)
def register(body: RegisterRequest, response: Response):
    """
    Create a HomeAuth account from inside the app and sign it in, like /login.
    Errors carry a short reason the client turns into a message:
    `invalid:<field,...>`, `bad_code`, `username_taken`, `email_taken`.
    """
    bad = _register_problems(body)
    if bad:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid:" + ",".join(bad))
    ok, retry = _register_limiter.check("*")
    if not ok:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="too many sign-up attempts — try again in a moment",
            headers={"Retry-After": str(retry)},
        )
    try:
        result = homeauth.register(
            username=body.username.strip(),
            name=body.name.strip(),
            surname=body.surname.strip(),
            email=body.email.strip(),
            password=body.password,
            code=body.code.strip(),
        )
    except homeauth.HomeAuthError as e:
        if e.unreachable:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="auth service unreachable") from e
        if e.reason == "bad_code":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="bad_code") from e
        if e.reason in ("username_taken", "email_taken"):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=e.reason) from e
        if e.reason == "invalid":
            detail = "invalid:" + ",".join(sorted(e.fields)) if e.fields else "invalid"
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail) from e
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(e)) from e

    _start_session(response, result)
    _remember_account(body.username.strip().lower())
    log.info("register user=%s", result.user_id)
    return WhoAmIResponse(user_id=result.user_id, username=result.username, role=result.role)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(response: Response, user: CurrentUser = Depends(current_user)):
    """Revoke the refresh upstream (best effort), then drop the local session."""
    session = db.get_session(user.session_id)
    if session is not None:
        homeauth.logout(session.get("refresh_cookie"))
        db.delete_session(user.session_id)
    # Forget the per-session refresh lock too — delete_session drops the row but
    # the in-memory lock map would otherwise keep an entry per logged-out session.
    auth._drop_refresh_lock(user.session_id)
    _clear_session_cookie(response)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/whoami", response_model=WhoAmIResponse)
def whoami(user: CurrentUser = Depends(current_user)):
    return WhoAmIResponse(user_id=user.user_id, username=user.username, role=user.role)


@router.get("/media-token")
def media_token(
    scope: str = media_token_mod.SCOPE_STREAM,
    user: CurrentUser = Depends(current_user),
):
    """Hand the authenticated client a short-lived, signed, media-scoped token to
    append to media URLs.

    Native (Capacitor) builds serve the SPA from a different origin than the API,
    so the <audio>/download requests can't carry the httponly session cookie. JS
    can't read the cookie either, so it asks here — over a normal cookie-authed
    request — for a token to put in the `mt` query param. The token is NOT the
    session id: it's HMAC-signed, carries only user/role + an expiry, and dies on
    its own, so a leaked media URL can't be replayed as a session. The client
    re-fetches before it expires. The web app never calls this (cookie suffices).

    `scope` picks the route class: "stream" (default, an hour — the <audio>
    element re-uses one URL for a whole track) or "file", a seconds-long token
    for fetching one finished job, so a leaked streaming token can't reach it."""
    try:
        token, expires_in = media_token_mod.mint(user.user_id, user.session_id, scope)
    except ValueError:
        raise HTTPException(status_code=400, detail="unknown media token scope")
    return {"token": token, "expires_in": expires_in}


@router.get("/config")
def auth_config():
    """
    Public — exposes only the upstream URLs the SPA needs (no secrets).
    Must return the *public* URL (browser-reachable), never the internal
    service-name URL the backend uses for server-to-server calls.
    """
    return {
        "homeauth_base_url": config.HOMEAUTH_PUBLIC_URL,
        "register_url": f"{config.HOMEAUTH_PUBLIC_URL}/register",
        # Accounts are created in the app itself (POST /api/auth/register);
        # register_url stays for clients from before that.
        "register": True,
    }


@router.get("/ping")
def auth_ping():
    """
    Public connectivity probe. Returns whether the backend can reach
    HomeAuth and whether the API key is accepted. Safe to expose: leaks no
    secrets — only base URL (which is already in /config) and a status code.
    Intended for post-deploy smoke testing from a browser or curl.
    """
    result = homeauth.ping()
    return {
        "reachable": result.reachable,
        "api_key_valid": result.api_key_valid,
        "latency_ms": result.latency_ms,
        "status_code": result.status_code,
        # The browser-facing URL, never the internal service-name one the
        # backend dials — this route is unauthenticated.
        "base_url": config.HOMEAUTH_PUBLIC_URL,
        "error": result.error,
    }
