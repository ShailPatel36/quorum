"""Account sessions and journals. Practice sync is opt-in."""
from contextlib import contextmanager
from hashlib import sha256
from .profiles import mount_profiles
import secrets
import sqlite3
from threading import BoundedSemaphore
import time

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import HTTPException, Request, Response
from pydantic import BaseModel, Field, SecretStr

COOKIE = "quorum_session"
LIFETIME = 12 * 3600


class Login(BaseModel):
    username: str = Field(pattern=r"^[a-zA-Z0-9_-]{3,32}$")
    password: SecretStr = Field(min_length=12, max_length=128)


class Entry(BaseModel):
    symbol: str = Field(pattern=r"^[A-Z0-9.-]{1,12}$")
    note: str = Field(min_length=1, max_length=1500)
    price: float = Field(gt=0, le=1e10, allow_inf_nan=False)


class Store:
    def __init__(self, settings):
        self.dsn = settings.database_url
        self.file = settings.data / "accounts.db"
        with self.connection() as sql:
            sql("CREATE TABLE IF NOT EXISTS notebooks (username TEXT PRIMARY KEY, password_hash TEXT NOT NULL)")
            sql("CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES notebooks(username), expires BIGINT NOT NULL)")
            sql("CREATE TABLE IF NOT EXISTS journal (id TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES notebooks(username), market TEXT NOT NULL, symbol TEXT NOT NULL, note TEXT NOT NULL, price DOUBLE PRECISION NOT NULL, created BIGINT NOT NULL)")
            sql("CREATE INDEX IF NOT EXISTS by_owner ON journal(username,market,created)")

    @contextmanager
    def connection(self):
        if self.dsn:
            import psycopg
            db = psycopg.connect(self.dsn, connect_timeout=5)
        else:
            db = sqlite3.connect(self.file)
        try:
            with db:
                yield lambda statement, args=(): db.execute(statement.replace("?", "%s") if self.dsn else statement, args)
        finally:
            db.close()


def digest(request):
    return sha256(request.cookies.get(COOKIE, "").encode()).hexdigest()


def mount_accounts(app, settings):
    store = Store(settings)
    hasher = PasswordHasher()
    slots = BoundedSemaphore(2)
    market = "demo" if settings.sample else "market"

    def identity(sql, request):
        row = sql("SELECT username FROM sessions WHERE digest=? AND expires>?",
                  (digest(request), int(time.time()))).fetchone()
        if not row:
            raise HTTPException(401, "Sign in to open your journal.")
        return row[0]

    mount_profiles(app,settings,store,identity,hasher,slots,market)

    @app.post("/api/account/{action}")
    def authenticate(action: str, body: Login, request: Request, response: Response):
        if action not in ("register", "login"):
            raise HTTPException(404)
        name = body.username.lower()
        password = body.password.get_secret_value()
        if not slots.acquire(blocking=False):
            raise HTTPException(429, "Please retry shortly.")
        try:
            with store.connection() as sql:
                if action == "register":
                    if not sql("INSERT INTO notebooks VALUES (?,?) ON CONFLICT(username) DO NOTHING",
                               (name, hasher.hash(password))).rowcount:
                        raise HTTPException(409, "Choose another username.")
                else:
                    row = sql("SELECT password_hash FROM notebooks WHERE username=?", (name,)).fetchone()
                    try:
                        if not row:
                            hasher.hash(password)
                            raise HTTPException(401, "Check your username and password.")
                        hasher.verify(row[0], password)
                    except VerificationError:
                        raise HTTPException(401, "Check your username and password.") from None
                token = secrets.token_urlsafe(32)
                now = int(time.time())
                sql("DELETE FROM sessions WHERE digest=? OR expires<=?", (digest(request), now))
                sql("INSERT INTO sessions VALUES (?,?,?)", (sha256(token.encode()).hexdigest(), name, now+LIFETIME))
        finally:
            slots.release()
        response.set_cookie(COOKIE, token, max_age=LIFETIME, path="/api/account",
                            httponly=True, secure=settings.public or request.url.scheme=="https", samesite="strict")
        return {"username": name}

    @app.delete("/api/account/session")
    def logout(request: Request, response: Response):
        with store.connection() as sql:
            sql("DELETE FROM sessions WHERE digest=?", (digest(request),))
        response.delete_cookie(COOKIE, path="/api/account")
        return {"ok": True}

    @app.get("/api/account/journal")
    def journal(request: Request):
        with store.connection() as sql:
            name = identity(sql, request)
            rows = sql("SELECT id,symbol,note,price,created FROM journal WHERE username=? AND market=? ORDER BY created DESC,id DESC LIMIT 200", (name,market)).fetchall()
        return {"username": name, "entries": [dict(zip(("id","symbol","note","price","created"), row)) for row in rows]}

    @app.put("/api/account/journal")
    def write(body: Entry, request: Request):
        if not body.note.strip():
            raise HTTPException(400, "Write a note first.")
        with store.connection() as sql:
            name = identity(sql, request)
            if request.headers.get("x-quorum-user") != name:
                raise HTTPException(409, "Account changed. Reopen your journal.")
            sql("INSERT INTO journal VALUES (?,?,?,?,?,?,?)",
                (secrets.token_hex(16), name, market, body.symbol, body.note.strip(), body.price, int(time.time()*1000)))
        return {"ok": True}

    @app.delete("/api/account/journal/{entry_id}")
    def remove(entry_id: str, request: Request):
        with store.connection() as sql:
            name = identity(sql,request)
            if not sql("DELETE FROM journal WHERE id=? AND username=? AND market=?", (entry_id,name,market)).rowcount:
                raise HTTPException(404, "Entry not found.")
        return {"ok": True}
