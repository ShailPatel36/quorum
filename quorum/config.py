"""Settings, read once from .env and the environment."""
import math
import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCAL = ("localhost", "127.0.0.1")


def load_env(path=ROOT / ".env"):
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


@dataclass(frozen=True)
class Limits:
    """Trading limits for Alpaca's paper account. No agent can change them."""
    max_order_usd: float = 2000
    risk_per_trade_pct: float = 0.5
    max_position_pct: float = 10
    max_exposure_pct: float = 50
    daily_loss_limit_pct: float = 2
    max_trades_per_day: int = 5
    max_quote_age_seconds: int = 900

    def __post_init__(self):
        for name, value in vars(self).items():
            if not math.isfinite(value) or value <= 0:
                raise ValueError(f"The limit {name} must be a number above zero")
            if name.endswith("_pct") and value > 100:
                raise ValueError(f"The limit {name} cannot be above 100")


@dataclass(frozen=True)
class Settings:
    key: str = field(default="", repr=False)
    secret: str = field(default="", repr=False)
    sec_contact: str = ""
    finnhub_key: str = field(default="", repr=False)
    gemini_key: str = field(default="", repr=False)
    gemini_model: str = "gemini-helium"
    chat_model: str = "gemini-3.5-flash-lite"      # free limits are per model, so chatting leaves the agents' limit alone
    research_per_day: int = 20
    chat_per_day: int = 50
    history_years: float = 10
    min_weekly_dollars: float = 5e6
    embeddings: str = "local"
    quote_feed: str = "iex"
    quote_refresh_seconds: int = 15
    port: int = 8000
    data: Path = ROOT / "data"
    limits: Limits = Limits()
    public: bool = False          # a view-only demo: sample data, no keys, no agents, no trading
    hosts: tuple = LOCAL
    accounts: bool = True
    smtp_host: str = ""
    smtp_port: int = 465
    smtp_from: str = ""
    smtp_user: str = field(default="",repr=False)
    smtp_password: str = field(default="",repr=False)
    forecast_process: bool = False
    vector_url: str = field(default="", repr=False)
    redis_url: str = field(default="", repr=False)
    database_url: str = field(default="", repr=False)

    def __post_init__(self):
        if self.quote_feed not in ("iex", "sip"):
            raise ValueError("ALPACA_DATA_FEED must be iex or sip")
        if not 10 <= self.quote_refresh_seconds <= 300:
            raise ValueError("QUOTE_REFRESH_SECONDS must be between 10 and 300")

    @property
    def sample(self):
        return not (self.key and self.secret)


def from_env():
    load_env()
    get = lambda key, default="": os.environ.get(key, "").strip() or default
    public = get("QUORUM_PUBLIC") == "1"
    mine = lambda key: "" if public else get(key)       # a public demo never even reads the keys
    extra = tuple(h.strip().lower() for h in get("QUORUM_HOSTS").split(",") if h.strip()) if public else ()
    accounts = get("QUORUM_ACCOUNTS", "0" if public else "1") == "1"
    database = get("QUORUM_DATABASE_URL") if accounts else ""
    if accounts and public and not database:
        raise ValueError("Hosted accounts require QUORUM_DATABASE_URL")
    return Settings(forecast_process=get("QUORUM_FORECAST_PROCESS") == "1",
                    vector_url=get("QUORUM_VECTOR_URL"), redis_url=get("QUORUM_REDIS_URL"), smtp_host=get("QUORUM_SMTP_HOST") if accounts else "",
                    smtp_port=int(get("QUORUM_SMTP_PORT","465")) if accounts else 465,
                    smtp_from=get("QUORUM_SMTP_FROM") if accounts else "",
                    smtp_user=get("QUORUM_SMTP_USER") if accounts else "",
                    smtp_password=get("QUORUM_SMTP_PASSWORD") if accounts else "",
                    accounts=accounts, database_url=database, key=mine("ALPACA_PAPER_KEY"), secret=mine("ALPACA_PAPER_SECRET"), public=public, hosts=LOCAL + extra,
                    sec_contact=mine("SEC_CONTACT"), finnhub_key=mine("FINNHUB_API_KEY"), gemini_key=mine("GEMINI_API_KEY"),
                    gemini_model=get("GEMINI_MODEL", "gemini-helium"), research_per_day=int(get("RESEARCH_PER_DAY", "20")),
                    chat_model=get("GEMINI_CHAT_MODEL", "gemini-3.5-flash-lite"),
                    chat_per_day=int(get("CHAT_PER_DAY", "50")),
                    history_years=float(get("HISTORY_YEARS", "10")),
                    min_weekly_dollars=float(get("MIN_WEEKLY_DOLLARS", "5000000")),
                    embeddings=get("QUORUM_EMBEDDINGS", "local"), quote_feed=get("ALPACA_DATA_FEED", "iex"),
                    quote_refresh_seconds=int(get("QUOTE_REFRESH_SECONDS", "15")), port=int(get("PORT", "8000")))
