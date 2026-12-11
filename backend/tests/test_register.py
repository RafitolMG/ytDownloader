"""Sign-up from inside the app: the HomeAuth call and the /api/auth/register route."""
import json

import httpx
import pytest
from fastapi import HTTPException, Response

from src import auth, config, db, homeauth, rate_limit
from src.api import auth_routes

GOOD = {
    "username": "nora",
    "name": "Nora",
    "surname": "Vidal",
    "email": "nora@example.com",
    "password": "long-enough-pass",
    "code": "123456",
}


def _fake_homeauth(monkeypatch, handler):
    """Point homeauth._client at an in-memory HomeAuth."""
    seen = []

    def wrapped(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    monkeypatch.setattr(homeauth, "_client", lambda: httpx.Client(
        base_url="http://homeauth.test", transport=httpx.MockTransport(wrapped)))
    return seen


def _created(request: httpx.Request) -> httpx.Response:
    body = json.loads(request.content)
    return httpx.Response(
        201,
        json={"accessToken": "at-new", "expiresIn": 900,
              "user": {"id": "u-nora", "username": body["username"], "role": "USER"}},
        headers={"set-cookie": "homeauth_refresh=rt-new; Path=/auth; HttpOnly"},
    )


@pytest.fixture
def signup(monkeypatch):
    """Call the route like FastAPI would: (status, detail or body, session id)."""
    # A fresh shared cap per test: the module one would carry attempts over.
    monkeypatch.setattr(auth_routes, "_register_limiter", rate_limit.SlidingWindowLimiter(
        config.REGISTER_RATELIMIT_MAX, config.REGISTER_RATELIMIT_WINDOW_SEC))

    def call(**over):
        response = Response()
        try:
            out = auth_routes.register(auth_routes.RegisterRequest(**{**GOOD, **over}), response)
        except HTTPException as e:
            return e.status_code, e.detail, None, e.headers or {}
        cookie = response.headers.get("set-cookie", "")
        sid = cookie.split(";")[0].split("=", 1)[1] if cookie.startswith(config.SESSION_COOKIE_NAME + "=") else None
        return 201, out.model_dump(), sid, {}
    return call


def test_register_sends_the_code_as_a_header(monkeypatch):
    seen = _fake_homeauth(monkeypatch, _created)
    out = homeauth.register(**GOOD)
    assert out.user_id == "u-nora" and out.refresh_cookie == "rt-new"
    req = seen[0]
    assert req.url.path == "/auth/register"
    assert req.headers["X-MFA-Code"] == "123456"
    assert json.loads(req.content) == {k: v for k, v in GOOD.items() if k != "code"}


@pytest.mark.parametrize("status,body,reason", [
    (403, {"message": "Invalid or expired MFA code"}, "bad_code"),
    (409, {"message": "Username already in use"}, "username_taken"),
    (409, {"message": "Email already in use"}, "email_taken"),
    (400, {"message": "Validation failed", "fieldErrors": {"email": "must be a well-formed email address"}}, "invalid"),
])
def test_register_names_what_went_wrong(monkeypatch, status, body, reason):
    _fake_homeauth(monkeypatch, lambda r: httpx.Response(status, json=body))
    with pytest.raises(homeauth.HomeAuthError) as exc:
        homeauth.register(**GOOD)
    assert exc.value.reason == reason


def test_signing_up_signs_you_in(signup, monkeypatch):
    _fake_homeauth(monkeypatch, _created)
    code, body, sid, _ = signup()
    assert code == 201
    assert body == {"user_id": "u-nora", "username": "nora", "role": "USER"}
    session = db.get_session(sid)
    assert session["user_id"] == "u-nora" and session["refresh_cookie"] == "rt-new"
    assert auth.current_user(ytdl_session=sid).username == "nora"


def test_bad_fields_never_reach_homeauth(signup, monkeypatch):
    seen = _fake_homeauth(monkeypatch, _created)
    code, detail, _, _ = signup(username="no", email="nope", code="12a456")
    assert (code, detail) == (400, "invalid:username,email,code")
    assert seen == []


@pytest.mark.parametrize("status,body,code,detail", [
    (403, {"message": "Invalid or expired MFA code"}, 403, "bad_code"),
    (409, {"message": "Email already in use"}, 409, "email_taken"),
    (400, {"fieldErrors": {"password": "size must be between 8 and 100"}}, 400, "invalid:password"),
    (500, {}, 502, "auth service error: 500"),
])
def test_homeauth_refusals_come_back_as_short_reasons(signup, monkeypatch, status, body, code, detail):
    _fake_homeauth(monkeypatch, lambda r: httpx.Response(status, json=body))
    got_code, got_detail, sid, _ = signup()
    assert (got_code, got_detail) == (code, detail)
    assert sid is None


def test_unreachable_homeauth_is_a_503(signup, monkeypatch):
    def down(request):
        raise httpx.ConnectError("refused", request=request)
    _fake_homeauth(monkeypatch, down)
    assert signup()[0] == 503


def test_attempts_are_capped_for_everyone(signup, monkeypatch):
    seen = _fake_homeauth(monkeypatch, lambda r: httpx.Response(403, json={}))
    for _ in range(config.REGISTER_RATELIMIT_MAX):
        assert signup()[0] == 403
    code, _, _, headers = signup(username="someone-else")
    assert code == 429 and "Retry-After" in headers
    assert len(seen) == config.REGISTER_RATELIMIT_MAX


def test_config_says_sign_up_happens_in_the_app():
    assert auth_routes.auth_config()["register"] is True
