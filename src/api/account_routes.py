from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field, field_validator

from src.api.account_auth import (
    AuthenticatedUser,
    get_current_user,
    hash_password,
    normalize_email,
    set_session_cookie,
    verify_password,
)
from src.api.config import get_settings
from src.api.persistence import (
    DuplicateEmailError,
    PostgresPersistence,
    get_persistence_for_app,
)

router = APIRouter(prefix="/api/v1/auth", tags=["authentication"])


class RegisterRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=12, max_length=1024)

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        return normalize_email(value)


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=1024)

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        return normalize_email(value)


class AccountResponse(BaseModel):
    id: str
    email: str


def get_persistence(request: Request) -> PostgresPersistence:
    return get_persistence_for_app(request.app)


@router.post("/register", response_model=AccountResponse, status_code=201)
def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
) -> AccountResponse:
    """Create an email/password account and sign the user in."""
    settings = get_settings()
    if settings.auth_secret is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is not configured.",
        )
    try:
        user = get_persistence(request).create_user(
            payload.email,
            hash_password(payload.password),
        )
    except DuplicateEmailError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account already exists for that email.",
        ) from error
    set_session_cookie(response, user, settings)
    return AccountResponse(id=str(user["id"]), email=str(user["email"]))


@router.post("/login", response_model=AccountResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
) -> AccountResponse:
    """Authenticate an email/password account."""
    settings = get_settings()
    if settings.auth_secret is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is not configured.",
        )
    user = get_persistence(request).get_user_by_email(payload.email)
    password_hash = user.get("password_hash") if user else None
    if user is None or not verify_password(payload.password, password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    set_session_cookie(response, user, settings)
    return AccountResponse(id=str(user["id"]), email=str(user["email"]))


@router.post("/logout", status_code=204)
def logout(response: Response) -> Response:
    """Clear the current browser's account session cookie."""
    response.delete_cookie(
        key="glc_session",
        httponly=True,
        secure=get_settings().app_environment == "production",
        samesite="lax",
        path="/",
    )
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.get("/me", response_model=AccountResponse)
def current_account(
    user: AuthenticatedUser = Depends(get_current_user),
) -> AccountResponse:
    """Return the identity associated with the current session."""
    return AccountResponse(id=user.id, email=user.email)


def _google_client(request: Request) -> Any:
    settings = get_settings()
    if (
        settings.auth_secret is None
        or settings.google_client_id is None
        or settings.google_client_secret is None
        or settings.google_redirect_uri is None
    ):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google sign-in is not configured.",
        )
    from authlib.integrations.starlette_client import OAuth

    oauth = OAuth()
    oauth.register(
        name="google",
        client_id=settings.google_client_id,
        client_secret=settings.google_client_secret.get_secret_value(),
        server_metadata_url=(
            "https://accounts.google.com/.well-known/openid-configuration"
        ),
        client_kwargs={"scope": "openid email profile"},
    )
    return oauth.create_client("google")


@router.get("/google/login")
async def google_login(request: Request) -> Response:
    """Start Google OpenID Connect sign-in."""
    settings = get_settings()
    google = _google_client(request)
    return await google.authorize_redirect(
        request,
        redirect_uri=settings.google_redirect_uri,
    )


@router.get("/google/callback")
async def google_callback(request: Request) -> Response:
    """Validate Google's identity response and sign the account in."""
    google = _google_client(request)
    token = await google.authorize_access_token(request)
    user_info = token.get("userinfo")
    if not isinstance(user_info, dict):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google did not return a verified account.",
        )
    subject = user_info.get("sub")
    email = user_info.get("email")
    email_verified = user_info.get("email_verified")
    if not isinstance(subject, str) or not isinstance(email, str) or email_verified is not True:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google did not return a verified account.",
        )
    try:
        normalized_email = normalize_email(email)
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google did not return a valid email address.",
        ) from error

    user = get_persistence(request).get_or_create_google_user(
        subject,
        normalized_email,
    )
    response = RedirectResponse("/", status_code=status.HTTP_303_SEE_OTHER)
    set_session_cookie(response, user, get_settings())
    return response
