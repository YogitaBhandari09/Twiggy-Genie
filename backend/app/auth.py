from datetime import datetime, timedelta, timezone
import secrets
import bcrypt
import jwt
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import Address, User
from app.schemas import (
    AddressOut,
    EvalTokenRequest,
    LoginRequest,
    SignupRequest,
    TokenResponse,
    UserOut,
    UserProfileUpdate,
)

router = APIRouter(prefix="/api", tags=["Auth & Profile"])
bearer_scheme = HTTPBearer(auto_error=False)

# City center fallback coordinates when a user/eval profile has no explicit lat/lng
CITY_DEFAULT_COORDS: dict[str, tuple[float, float]] = {
    "bengaluru": (12.9716, 77.5946),
    "mumbai": (19.0760, 72.8777),
    "delhi": (28.6139, 77.2090),
    "hyderabad": (17.3850, 78.4867),
    "chennai": (13.0827, 80.2707),
    "pune": (18.5204, 73.8567),
}


def city_coords(city: str) -> tuple[float, float]:
    return CITY_DEFAULT_COORDS.get(city.strip().lower(), CITY_DEFAULT_COORDS["bengaluru"])


def normalize_allergens(allergens: list[str]) -> list[str]:
    from app.guardrails import normalize_allergen

    return sorted({normalize_allergen(a) for a in allergens if a and a.strip()})


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))


def create_access_token(user: User) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user.id,
        "email": user.email,
        "is_eval_user": user.is_eval_user,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=settings.JWT_EXPIRE_HOURS)).timestamp()),
    }
    return jwt.encode(payload, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Authorization: Bearer <token> header",
        )
    try:
        payload = jwt.decode(
            credentials.credentials,
            settings.JWT_SECRET,
            algorithms=[settings.JWT_ALGORITHM],
        )
        user_id = payload.get("sub")
        if not user_id:
            raise HTTPException(status_code=401, detail="Invalid token payload")
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(status_code=401, detail="Token has expired") from exc
    except jwt.PyJWTError as exc:
        raise HTTPException(status_code=401, detail="Invalid bearer token") from exc

    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=401, detail="User not found for token")
    return user


def get_default_address(db: Session, user: User) -> Address | None:
    addr = db.scalar(
        select(Address)
        .where(Address.user_id == user.id)
        .order_by(Address.is_default.desc(), Address.created_at.desc())
    )
    return addr


def _serialize_user(db: Session, user: User) -> UserOut:
    addr = get_default_address(db, user)
    return UserOut(
        id=user.id,
        email=user.email,
        name=user.name,
        diet=user.diet,
        allergens=list(user.allergens or []),
        city=user.city,
        default_budget=user.default_budget,
        is_eval_user=user.is_eval_user,
        default_address=AddressOut.model_validate(addr) if addr else None,
    )


@router.post("/auth/signup", response_model=TokenResponse, status_code=201)
def signup(body: SignupRequest, db: Session = Depends(get_db)) -> TokenResponse:
    existing = db.scalar(select(User).where(User.email == body.email.lower()))
    if existing:
        raise HTTPException(status_code=409, detail="Email is already registered")

    user = User(
        email=body.email.lower(),
        name=body.name.strip(),
        password_hash=hash_password(body.password),
        diet=body.diet,
        allergens=normalize_allergens(body.allergens),
        city=body.city.strip(),
        default_budget=body.default_budget,
        is_eval_user=False,
    )
    db.add(user)
    db.flush()  # Assigns user.id inside the same atomic transaction

    if body.address:
        addr = Address(
            user_id=user.id,
            label=body.address.label,
            line1=body.address.line1,
            city=body.address.city,
            lat=body.address.lat,
            lng=body.address.lng,
            is_default=True,
        )
    else:
        lat, lng = city_coords(user.city)
        addr = Address(
            user_id=user.id,
            label="Home",
            line1=f"{user.city} City Center",
            city=user.city,
            lat=lat,
            lng=lng,
            is_default=True,
        )
    db.add(addr)
    db.commit()
    db.refresh(user)
    return TokenResponse(token=create_access_token(user))


@router.post("/auth/login", response_model=TokenResponse)
def login(body: LoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    return TokenResponse(token=create_access_token(user))


@router.get("/me", response_model=UserOut)
def get_me(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserOut:
    return _serialize_user(db, current_user)


@router.patch("/me", response_model=UserOut)
def update_me(
    body: UserProfileUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserOut:
    if body.name is not None:
        current_user.name = body.name.strip()
    if body.diet is not None:
        current_user.diet = body.diet
    if body.allergens is not None:
        current_user.allergens = normalize_allergens(body.allergens)
    if body.city is not None:
        current_user.city = body.city.strip()
    if body.default_budget is not None:
        current_user.default_budget = body.default_budget

    if body.address is not None:
        # Unset previous default addresses for this user only
        prev_defaults = db.scalars(
            select(Address).where(Address.user_id == current_user.id, Address.is_default.is_(True))
        ).all()
        for prev in prev_defaults:
            prev.is_default = False
        db.add(
            Address(
                user_id=current_user.id,
                label=body.address.label,
                line1=body.address.line1,
                city=body.address.city,
                lat=body.address.lat,
                lng=body.address.lng,
                is_default=True,
            )
        )

    db.commit()
    db.refresh(current_user)
    return _serialize_user(db, current_user)


@router.post("/eval/token", response_model=TokenResponse, status_code=201)
def create_eval_token(body: EvalTokenRequest, db: Session = Depends(get_db)) -> TokenResponse:
    """
    Required evaluator contract:
    Atomically creates a fresh isolated user with the requested profile
    and returns {"token": "<jwt>"} usable as Authorization: Bearer <token>.
    """
    nonce = secrets.token_hex(6)
    user = User(
        email=f"eval_{nonce}@twiggy.local",
        name=f"Eval User {nonce}",
        password_hash=hash_password(secrets.token_urlsafe(24)),
        diet=body.diet,
        allergens=normalize_allergens(body.allergens),
        city=body.city.strip(),
        default_budget=body.budget,
        is_eval_user=True,
    )
    db.add(user)
    db.flush()

    lat, lng = city_coords(user.city)
    db.add(
        Address(
            user_id=user.id,
            label="Eval Default",
            line1=f"{user.city} City Center",
            city=user.city,
            lat=lat,
            lng=lng,
            is_default=True,
        )
    )
    db.commit()
    db.refresh(user)
    return TokenResponse(token=create_access_token(user))