"""Bounded loopback smoke benchmark. No external providers or writes."""
import argparse
import asyncio
import statistics
import time

import httpx


async def run(port):
    async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}", trust_env=False, timeout=15) as client:
        health = (await client.get("/api/health")).raise_for_status().json()
        if not health["ready"]:
            raise RuntimeError("Wait for the market to finish loading")
        for path in ("/api/state", "/api/stocks"):
            async def measure():
                start = time.perf_counter()
                (await client.get(path)).raise_for_status()
                return 1000 * (time.perf_counter() - start)
            await measure()
            times = []
            for _ in range(5):
                times.extend(await asyncio.gather(*(measure() for _ in range(4))))
            print(f"{path}  n=20  concurrency=4  median={statistics.median(times):.1f}ms  p95={sorted(times)[18]:.1f}ms")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8000)
    asyncio.run(run(parser.parse_args().port))
