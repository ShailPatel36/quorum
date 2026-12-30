"""One shared quote snapshot per feed and universe. Never cache user data."""
import hashlib
import json
import logging

from redis.asyncio import Redis
from redis.exceptions import RedisError


class QuoteCache:
    def __init__(self, url, feed, ttl):
        self.client = Redis.from_url(url, socket_connect_timeout=1, socket_timeout=2,
                                     retry_on_timeout=False, decode_responses=True)
        self.prefix = f"quorum:v1:{feed}"
        self.ttl = ttl
        self.hits = self.failures = 0

    def key(self, symbols):
        digest = hashlib.sha256(",".join(sorted(symbols)).encode()).hexdigest()
        return f"{self.prefix}:{digest}"

    async def fetch(self, symbols, provider):
        key = self.key(symbols)
        fresh = None
        try:
            cached = await self.client.get(key)
            if cached:
                self.hits += 1
                return json.loads(cached)
            async with self.client.lock(key + ":lock", timeout=30, blocking_timeout=3):
                cached = await self.client.get(key)
                if cached:
                    self.hits += 1
                    return json.loads(cached)
                fresh = await provider(symbols)
                if fresh:
                    async with self.client.pipeline() as tx:
                        tx.set(key, json.dumps(fresh, allow_nan=False), ex=self.ttl)
                        tx.publish(self.prefix + ":updates", key)
                        await tx.execute()
                return fresh
        except (RedisError, json.JSONDecodeError):
            self.failures += 1
            logging.getLogger(__name__).warning("Quote cache unavailable, using direct feed")
            return fresh if fresh is not None else await provider(symbols)
