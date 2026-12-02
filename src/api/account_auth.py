from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import time
from typing import Any

from fastapi import HTTPException, Request, Response, status
from pydantic import BaseModel

from src.api.config import Settings, get_settings

AUTH_COOKIE_NAME = "glc_session"
SESSION_SECONDS = 60 * 60 * 24 * 7
_SCRYPT_N = 1 << 14
_SCRYPT_R = 8
_SCRYPT_P = 1


class AuthenticatedUser(BaseModel):
    """Verified account identity extracted from the signed session cookie."""

    id: str
    email: str


def normalize_email(email: str) -> str:
    """Normalize and validate an account email address."""
    normalized = email.strip().lower()
    if len(normalized) > 254 or not re.fullmatch(
        r"[^@\s]+@[^@\s]+\.[^@\s]+", normalized
    ):
        raise ValueError("Enter a valid email address.")
    return normalized


def hash_password(password: str) -> str:
    """Hash a password with scrypt and a unique random salt."""
    if len(password) < 12:
        raise ValueError("Password must be at least 12 characters.")
    if len(password) > 1024:
        raise ValueError("Password is too long.")
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode(),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=64,
    )
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored_hash: str | None) -> bool:
    """Verify a password hash without revealing account existence."""
    if stored_hash is None:
        return False
    try:
        algorithm, n, r, p, salt_hex, digest_hex = stored_hash.split("$")
        if (
            algorithm != "scrypt"
            or int(n) != _SCRYPT_N
            or int(r) != _SCRYPT_R
            or int(p) != _SCRYPT_P
        ):
            return False
        expected = bytes.fromhex(digest_hex)
        actual = hashlib.scrypt(
            password.encode(),
            salt=bytes.fromhex(salt_hex),
            n=_SCRYPT_N,
            r=_SCRYPT_R,
            p=_SCRYPT_P,
            dklen=len(expected),
        )
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(actual, expected)


def create_session_token(user_id: str, email: str, secret: str) -> str:
    """Create a signed, expiring HS256 account session token."""
    issued_at = int(time.time())
    header = _encode_json({"alg": "HS256", "typ": "JWT"})
    payload = _encode_json(
        {
            "sub": user_id,
            "email": email,
            "iat": issued_at,
            "exp": issued_at + SESSION_SECONDS,
            "iss": "ghana-law-companion",
        }
    )
    signing_input = f"{header}.{payload}".encode()
    signature = hmac.new(secret.encode(), signing_input, hashlib.sha256).digest()
    return f"{header}.{payload}.{_encode_bytes(signature)}"


def read_session_token(token: str, secret: str) -> AuthenticatedUser:
    """Verify a signed session token and return its account identity."""
    try:
        header_part, payload_part, signature_part = token.split(".")
        header = json.loads(_decode_bytes(header_part))
        payload: dict[str, Any] = json.loads(_decode_bytes(payload_part))
        if header != {"alg": "HS256", "typ": "JWT"}:
            raise ValueError("Unsupported token header.")
        expected = hmac.new(
            secret.encode(),
            f"{header_part}.{payload_part}".encode(),
            hashlib.sha256,
        ).digest()
        if not hmac.compare_digest(expected, _decode_bytes(signature_part)):
            raise ValueError("Invalid token signature.")
        if payload.get("iss") != "ghana-law-companion":
            raise ValueError("Invalid token issuer.")
        if not isinstance(payload.get("exp"), int) or payload["exp"] <= int(time.time()):
            raise ValueError("Expired token.")
        return AuthenticatedUser(
            id=str(payload["sub"]),
            email=normalize_email(str(payload["email"])),
        )
    except (ValueError, TypeError, KeyError, json.JSONDecodeError) as error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sign in to continue.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from error


def get_current_user(request: Request) -> AuthenticatedUser:
    """Require a valid account session cookie."""
    token = request.cookies.get(AUTH_COOKIE_NAME)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sign in to continue.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    secret = _get_auth_secret(get_settings())
    return read_session_token(token, secret)


def set_session_cookie(
    response: Response,
    user: dict[str, Any],
    settings: Settings,
) -> None:
    """Issue an HTTP-only session cookie for an authenticated account."""
    secret = _get_auth_secret(settings)
    response.set_cookie(
        key=AUTH_COOKIE_NAME,
        value=create_session_token(str(user["id"]), str(user["email"]), secret),
        max_age=SESSION_SECONDS,
        httponly=True,
        secure=settings.app_environment == "production",
        samesite="lax",
        path="/",
    )


def _get_auth_secret(settings: Settings) -> str:
    if settings.auth_secret is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is not configured.",
        )
    return settings.auth_secret.get_secret_value()


def _encode_json(value: dict[str, Any]) -> str:
    return _encode_bytes(json.dumps(value, separators=(",", ":")).encode())


def _encode_bytes(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode()


def _decode_bytes(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
