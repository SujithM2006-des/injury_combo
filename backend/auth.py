import hashlib
import hmac
import os
from datetime import datetime, timedelta
from jose import jwt, JWTError
from passlib.context import CryptContext


def _signing_key():
    """ATHLETEGUARD_JWT_SECRET if set, else derived from the data key (crypto_store.py) - never a fixed string.
    One login token opens both the match pages and RehabRep, so it must not be forgeable."""
    if os.environ.get("ATHLETEGUARD_JWT_SECRET"):
        return os.environ["ATHLETEGUARD_JWT_SECRET"]
    from crypto_store import _load_keys  # noqa: F401  (raises a clear error when the key is missing)
    from crypto_store import _read_env_key
    _load_keys()
    return hmac.new(_read_env_key().encode(), b"athleteguard-jwt-v1", hashlib.sha256).hexdigest()


SECRET_KEY = _signing_key()
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 480

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return pwd_context.verify(plain_password, hashed_password)


def create_access_token(data: dict):
    to_encode = data.copy()
    expire = datetime.utcnow() + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


def decode_access_token(token: str):
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        return payload
    except JWTError:
        return None