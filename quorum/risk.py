"""The hard limits. Plain code, run twice: when a trade is proposed and again when it is sent.

No model output can loosen anything here. Quorum only buys with cash it has, never shorts,
and gives every purchase a stop-loss.
"""
import math

STOP_RANGE = (0.02, 0.12)
TARGET_RANGE = (0.03, 0.40)


def clamp(value, low, high):
    return min(high, max(low, value))


def size(price, stop_pct, account, held_value, limits, factor=1.0):
    """Whole shares, so that hitting the stop costs about risk_per_trade_pct of the account."""
    equity = account["equity"]
    if not (price > 0 and equity > 0 and stop_pct > 0):
        return 0
    risk_budget = equity * limits.risk_per_trade_pct / 100 / stop_pct
    room = equity * limits.max_position_pct / 100 - held_value
    dollars = min(risk_budget, limits.max_order_usd, room, account["cash"]) * clamp(factor, 0, 1)
    # Priced at the order's limit, a little above the last trade, so the caps still hold.
    return max(0, math.floor(dollars / (price * 1.002)))


def check(order, account, positions, orders, limits, *, halted, trades_today, market_open,
          quote_age, watchlist):
    """Every reason this order may not be sent. An empty list means it passes."""
    why = []
    equity, symbol, side = account["equity"], order["symbol"], order["side"]
    held = {p["symbol"]: p for p in positions}
    if side == "sell":      # selling only lowers risk, so no loss or count limit may trap you in a position
        if account.get("blocked"):
            why.append("The broker has blocked trading on this account")
        if not market_open:
            why.append("The market is closed")
        if symbol not in held or held[symbol]["qty"] <= 0:
            why.append(f"You hold no {symbol} to sell")
        return why
    if halted:
        why.append("Trading is stopped")
    if symbol not in watchlist:
        why.append(f"{symbol} is not on your watchlist")
    if account.get("blocked"):
        why.append("The broker has blocked trading on this account")
    if not market_open:
        why.append("The market is closed")
    if not 0 <= quote_age <= limits.max_quote_age_seconds:
        why.append("The latest price is too old")
    if trades_today >= limits.max_trades_per_day:
        why.append(f"The limit of {limits.max_trades_per_day} trades a day is used up")
    if day_loss_pct(account) >= limits.daily_loss_limit_pct:
        why.append(f"The daily loss limit of {limits.daily_loss_limit_pct:g}% is reached")
    if side != "buy":
        return why + ["Unknown side"]

    qty, limit = order["qty"], order["limit_price"]
    if not isinstance(qty, int) or qty < 1:
        return why + ["One share is above what the limits allow"]
    if not (0 < order["stop_price"] < limit < order["target_price"]):
        why.append("The stop and target must sit on either side of the price")
    cost = qty * limit
    waiting = [o for o in orders if o["side"] == "buy"]
    if any(o["symbol"] == symbol for o in waiting):
        why.append(f"A buy order for {symbol} is already waiting")
    reserved = sum(o["value"] for o in waiting)
    if cost > limits.max_order_usd:
        why.append(f"${cost:,.0f} is above the ${limits.max_order_usd:,.0f} order limit")
    if cost > account["cash"] - reserved:
        why.append("There is not enough cash, and Quorum never borrows")
    position = held.get(symbol, {}).get("value", 0) + cost
    if position > equity * limits.max_position_pct / 100:
        why.append(f"{symbol} would be above {limits.max_position_pct:g}% of the account")
    exposure = sum(abs(p["value"]) for p in positions) + reserved + cost
    if exposure > equity * limits.max_exposure_pct / 100:
        why.append(f"Total holdings would be above {limits.max_exposure_pct:g}% of the account")
    return why


def day_loss_pct(account):
    start = account["day_start"]
    return max(0.0, (start - account["equity"]) / start * 100) if start > 0 else 0.0
