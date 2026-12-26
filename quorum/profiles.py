"""Account-owned workspace snapshots and account settings."""
from email.message import EmailMessage
from hashlib import sha256
import json
import secrets
import smtplib
import ssl
import time
from typing import Annotated, Literal

from argon2.exceptions import VerificationError
from fastapi import HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, SecretStr


Ticker = Annotated[str, Field(pattern=r"^[A-Z0-9.-]{1,12}$")]
Label = Annotated[str, Field(max_length=120)]
Money = Annotated[int, Field(ge=-9007199254740991, le=9007199254740991)]
Password = Annotated[SecretStr, Field(min_length=12, max_length=128)]


class Data(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Position(Data):
    qty: float = Field(gt=0, le=1e12)
    cost: Money = Field(ge=0)


class Transaction(Data):
    text: str = Field(max_length=500)
    detail: str = Field(max_length=500)
    at: str = Field(pattern=r"^\d{4}-\d\d-\d\dT[0-9:.]+Z$")
    amount: Money
    symbol: Ticker | None = None
    qty: float | None = Field(default=None, gt=0)
    price: float | None = Field(default=None, gt=0)
    realized: Money | None = None


class Wallet(Data):
    cash: Money = Field(ge=0)
    put: Money
    owned: dict[Ticker, Position] = Field(max_length=5000)
    log: list[Transaction] = Field(max_length=10000)


class ListData(Data):
    name: Label
    symbols: list[Ticker]


class Alert(Data):
    id: Label
    symbol: Ticker
    kind: Literal["above","below","move","earnings"]
    value: Label
    fired: Label | None = None


class Dividend(Data):
    id: Label
    symbol: Ticker
    date: Label
    cents: Money


class Preferences(Data):
    watch: list[Ticker]
    compare: list[Ticker]
    rules: list[Alert]
    otherLists: list[ListData] = []
    hidden: list[Label] = []
    dividends: list[Dividend] = []
    active: Label = "Favorites"
    newsAlerts: bool = False
    newsKeywords: Label = ""
    newsHoldings: bool = False
    notifications: bool = False


class Point(Data):
    date: str = Field(pattern=r"^\d{4}-\d\d-\d\d$")
    equity: float | None = None
    profit: float
    spy: float | None = None


class Snapshot(Data):
    wallet: Wallet
    prefs: Preferences
    history: list[Point] = Field(max_length=365)


class Save(Data):
    revision: int = Field(ge=0, le=2**62)
    data: Snapshot


class Name(Data):
    display: str = Field(max_length=48)


class Confirm(Data):
    password: Password


class Email(Confirm):
    email: str = Field(max_length=254,pattern=r"^[a-zA-Z0-9_.+%-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$")


class Code(Data):
    code: SecretStr = Field(min_length=12,max_length=128)


class Recover(Data):
    username: str = Field(pattern=r"^[a-zA-Z0-9_-]{3,32}$")


class Reset(Recover,Code):
    password: Password


def hashed(value):
    return sha256(value.encode()).hexdigest()


def send(settings, address, code, purpose):
    message=EmailMessage()
    message["From"]=settings.smtp_from
    message["To"]=address
    message["Subject"]="Quorum email verification" if purpose=="verify" else "Quorum password reset"
    message.set_content(f"Enter this one-time code in Quorum within 15 minutes.\n\n{code}\n\nIf you did not request this, ignore this email.")
    with smtplib.SMTP_SSL(settings.smtp_host,settings.smtp_port,context=ssl.create_default_context(),timeout=10) as client:
        if settings.smtp_user:
            client.login(settings.smtp_user,settings.smtp_password)
        client.send_message(message)


def mount_profiles(app, settings, store, identity, hasher, slots, market):
    mail=bool(settings.smtp_host and settings.smtp_from)
    with store.connection() as sql:
        sql("CREATE TABLE IF NOT EXISTS profiles (username TEXT PRIMARY KEY REFERENCES notebooks(username), display TEXT DEFAULT '', email TEXT, recovery TEXT)")
        sql("CREATE TABLE IF NOT EXISTS workspaces (username TEXT REFERENCES notebooks(username),market TEXT, revision BIGINT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(username,market))")
        sql("CREATE TABLE IF NOT EXISTS confirmations (username TEXT REFERENCES notebooks(username),purpose TEXT, email TEXT, digest TEXT, expires BIGINT, PRIMARY KEY(username,purpose))")

    def owner(sql,request):
        name=identity(sql,request)
        if request.headers.get("x-quorum-user")!=name:
            raise HTTPException(409,"Account changed. Reload to continue.")
        return name

    def recheck(sql,name,body):
        if not slots.acquire(blocking=False):
            raise HTTPException(429,"Try again shortly.")
        try:
            stored=sql("SELECT password_hash FROM notebooks WHERE username=?",(name,)).fetchone()
            hasher.verify(stored[0],body.password.get_secret_value())
        except VerificationError:
            raise HTTPException(403,"Check your password.") from None
        finally:
            slots.release()

    def profile(sql,name):
        sql("INSERT INTO profiles(username) VALUES (?) ON CONFLICT(username) DO NOTHING",(name,))

    @app.get("/api/account/profile")
    def read(request:Request, revision:int=-1, username:str=""):
        with store.connection() as sql:
            name=identity(sql,request)
            details=sql("SELECT display,email,recovery FROM profiles WHERE username=?",(name,)).fetchone() or ("",None,None)
            row=sql("SELECT revision,payload FROM workspaces WHERE username=? AND market=?",(name,market)).fetchone()
            version=row[0] if row else 0
            result=dict(username=name,display=details[0],email=details[1],hasRecovery=bool(details[2]),mail=mail,revision=version)
            if row and (username!=name or revision!=version):
                result["data"]=json.loads(row[1])
            return result

    @app.put("/api/account/profile")
    def rename(body:Name,request:Request):
        with store.connection() as sql:
            name=owner(sql,request)
            profile(sql,name)
            sql("UPDATE profiles SET display=? WHERE username=?",(body.display.strip(),name))
        return {"ok":True}

    @app.put("/api/account/workspace")
    def sync(body:Save,request:Request):
        payload=body.data.model_dump_json(exclude_none=True)
        if len(payload.encode())>2000000:
            raise HTTPException(413,"Workspace exceeds 2 MB. Export a backup before continuing.")
        with store.connection() as sql:
            name=owner(sql,request)
            if body.revision==0:
                ok=sql("INSERT INTO workspaces VALUES (?,?,1,?) ON CONFLICT(username,market) DO NOTHING",(name,market,payload))
            else:
                ok=sql("UPDATE workspaces SET revision=revision+1,payload=? WHERE username=? AND market=? AND revision=?",(payload,name,market,body.revision))
            if not ok.rowcount:
                raise HTTPException(409,"Another session saved changes. Reload the latest version.")
        return {"revision":body.revision+1}

    @app.get("/api/account/export")
    def export(request:Request):
        with store.connection() as sql:
            name=owner(sql,request)
            personal=sql("SELECT display,email FROM profiles WHERE username=?",(name,)).fetchone() or ("",None)
            rows=sql("SELECT market,symbol,note,price,created FROM journal WHERE username=? ORDER BY created",(name,)).fetchall()
            spaces=sql("SELECT market,payload FROM workspaces WHERE username=?",(name,)).fetchall()
            return dict(username=name,display=personal[0],email=personal[1],workspaces={k:json.loads(v) for k,v in spaces},
                        journal=[dict(zip(("market","symbol","note","price","created"),r)) for r in rows])

    @app.delete("/api/account/profile")
    def remove(body:Confirm,request:Request,response:Response):
        with store.connection() as sql:
            name=owner(sql,request)
            recheck(sql,name,body)
            for table in ("sessions","journal","confirmations","workspaces","profiles","notebooks"):
                sql(f"DELETE FROM {table} WHERE username=?",(name,))
        response.delete_cookie("quorum_session",path="/api/account")
        return {"ok":True}

    @app.post("/api/account/security/recovery")
    def recovery(body:Confirm,request:Request):
        with store.connection() as sql:
            name=owner(sql,request)
            recheck(sql,name,body)
            profile(sql,name)
            code=secrets.token_urlsafe(24)
            sql("UPDATE profiles SET recovery=? WHERE username=?",(hashed(code),name))
            return {"code":code}

    def issue(sql,name,address,purpose):
        if not mail:
            raise HTTPException(503,"Email delivery is not configured.")
        now=int(time.time())
        code=secrets.token_urlsafe(18)
        sent=sql("INSERT INTO confirmations VALUES (?,?,?,?,?) ON CONFLICT(username,purpose) DO UPDATE SET email=excluded.email,digest=excluded.digest,expires=excluded.expires WHERE confirmations.expires<=?",
                 (name,purpose,address,hashed(code),now+900,now+840))
        if sent.rowcount:
            try:
                send(settings,address,code,purpose)
            except (OSError,smtplib.SMTPException):
                raise HTTPException(503,"Email delivery failed. Try again later.") from None

    @app.post("/api/account/security/email")
    def email(body:Email,request:Request):
        with store.connection() as sql:
            name=owner(sql,request)
            recheck(sql,name,body)
            issue(sql,name,body.email,"verify")
        return {"ok":True}

    @app.post("/api/account/security/verify")
    def verify(body:Code,request:Request):
        with store.connection() as sql:
            name=owner(sql,request)
            row=sql("DELETE FROM confirmations WHERE username=? AND purpose='verify' AND digest=? AND expires>? RETURNING email",
                    (name,hashed(body.code.get_secret_value()),int(time.time()))).fetchone()
            if not row:
                raise HTTPException(400,"Invalid or expired code.")
            profile(sql,name)
            sql("UPDATE profiles SET email=? WHERE username=?",(row[0],name))
            sql("DELETE FROM confirmations WHERE username=?",(name,))
        return {"ok":True}

    @app.post("/api/account/security/request")
    def request_reset(body:Recover):
        if not mail:
            raise HTTPException(503,"Email recovery is unavailable. Use a saved recovery code.")
        with store.connection() as sql:
            name=body.username.lower()
            row=sql("SELECT email FROM profiles WHERE username=?",(name,)).fetchone()
            if row and row[0]:
                issue(sql,name,row[0],"reset")
        return {"ok":True}

    @app.post("/api/account/security/reset")
    def reset(body:Reset):
        name=body.username.lower()
        value=hashed(body.code.get_secret_value())
        with store.connection() as sql:
            valid=sql("UPDATE profiles SET recovery=NULL WHERE username=? AND recovery=?",(name,value)).rowcount
            if not valid:
                valid=sql("DELETE FROM confirmations WHERE username=? AND purpose='reset' AND digest=? AND expires>?",(name,value,int(time.time()))).rowcount
            if not valid:
                raise HTTPException(400,"Invalid or expired recovery code.")
            if not slots.acquire(blocking=False):
                raise HTTPException(429,"Try again shortly.")
            try:
                encoded=hasher.hash(body.password.get_secret_value())
            finally:
                slots.release()
            sql("UPDATE notebooks SET password_hash=? WHERE username=?",(encoded,name))
            sql("UPDATE profiles SET recovery=NULL WHERE username=?",(name,))
            sql("DELETE FROM confirmations WHERE username=?",(name,))
            sql("DELETE FROM sessions WHERE username=?",(name,))
        return {"ok":True}
