"""A small client for Google's Gemini. It sends text, and gets back an answer in a fixed shape checked by code.

On the free tier Google may use what is sent to improve its products, so callers pass public documents only:
never holdings, balances or anything about the person using the app.
"""
import asyncio
import time

import httpx
from pydantic import BaseModel, ValidationError

URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
PATIENCE = 45      # seconds to keep trying one question, waits included
# Dollars per million tokens (read, written) on the paid tier, checked in December 2026. The free tier costs nothing.
PRICES = {"gemini-helium": (1.50, 7.50), "gemini-4-hydrogen": (1.50, 7.50), "gemini-3.5-flash-lite": (.30, 2.50)}


class ModelProblem(RuntimeError):
    """Something went wrong with the model. The message is safe to show on the page."""


class Gemini:
    def __init__(self, key, model, client=None, pause=2.0, patience=PATIENCE):
        self.key, self.model, self.pause, self.patience = key, model, pause, patience
        self.http = client or httpx.AsyncClient(timeout=60)

    async def ask(self, rules, text, shape: type[BaseModel]):
        """(answer, tokens read, tokens written). The answer is always a valid `shape`, or this raises ModelProblem."""
        body = {"model": self.model, "input": text, "system_instruction": rules, "store": False,
                "generation_config": {"thinking_level": "low"},
                "response_format": {"type": "text", "mime_type": "application/json", "schema": shape.model_json_schema()}}
        reply = await self._post(body)
        try:
            if reply.get("status") != "completed":
                raise ModelProblem("Gemini did not finish its answer. Try again")
            last = [s for s in reply["steps"] if s.get("type") == "model_output"][-1]
            answer = "".join(c["text"] for c in last["content"] if c.get("type") == "text")
            used = reply.get("usage") or {}
            count = lambda k: int(used.get(f"total_{k}_tokens") or 0)
            return shape.model_validate_json(answer), count("input"), count("output") + count("thought")
        except (KeyError, IndexError, TypeError, AttributeError, ValidationError) as e:
            raise ModelProblem("Gemini’s answer was not in the expected shape, so it was thrown away") from e

    async def _post(self, body):
        stop, r = time.monotonic() + self.patience, None
        for attempt in range(3):
            left = stop - time.monotonic()
            if left <= 1:
                break
            try:
                r = await self.http.post(URL, json=body, timeout=left,
                                         headers={"x-goog-api-key": self.key, "Api-Revision": "2026-05-20"})
            except httpx.TransportError:
                r = None
            if r is not None and r.status_code == 200:
                try:
                    return r.json()
                except ValueError as e:
                    raise ModelProblem("Gemini sent an answer that could not be read") from e
            if r is not None and r.status_code != 429 and r.status_code < 500:
                raise ModelProblem("Gemini refused the request. Check GEMINI_API_KEY and GEMINI_MODEL in .env")
            asked = r.headers.get("retry-after", "") if r is not None else ""
            wait = max(self.pause * 2 ** attempt, float(asked) if asked.isdigit() else 0)
            if attempt == 2 or time.monotonic() + wait >= stop:      # no point waiting past the end
                break
            await asyncio.sleep(wait)
        if r is not None and r.status_code == 429:
            raise ModelProblem("Google’s limit for this Gemini model is used up. Try again later, or set another GEMINI_MODEL in .env")
        if r is not None:
            raise ModelProblem("Google’s Gemini is overloaded right now. Try again in a few minutes")
        raise ModelProblem("Gemini did not answer. Try again in a minute")

    def cost(self, read, written):
        """What the tokens would cost on the paid tier, or None for a model without a known price."""
        price = PRICES.get(self.model)
        return round((read * price[0] + written * price[1]) / 1e6, 6) if price else None
