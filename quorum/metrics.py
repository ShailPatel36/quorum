"""Prometheus text metrics with fixed labels. No paths, users or query strings."""
import logging

log = logging.getLogger(__name__)


class Metrics:
    def __init__(self):
        self.buckets = {bound: 0 for bound in (.01, .05, .1, .5, 1, 2, 5)}
        self.total = self.count = 0

    def observe(self, seconds):
        self.count += 1
        self.total += seconds
        for upper in self.buckets:
            self.buckets[upper] += int(seconds <= upper)
        if seconds > 2:
            log.warning("Slow HTTP response (%.2fs)", seconds)

    def render(self, engine, counters):
        name = "quorum_response_seconds"
        lines = [f"# TYPE {name} histogram"]
        for upper, count in self.buckets.items():
            lines.append(f'{name}_bucket{{le="{upper}"}} {count}')
        lines.extend([f'{name}_bucket{{le="+Inf"}} {self.count}', f"{name}_count {self.count}",
                      f"{name}_sum {self.total:.6f}", f"quorum_ready {int(bool(engine.rows))}",
                      f"quorum_degraded {int(bool(engine.error))}"])
        for key, value in counters.items():
            lines.append(f"quorum_http_{key}_total {value}")
        cache = engine.quote_cache
        if cache:
            lines.extend([f"quorum_cache_hits_total {cache.hits}", f"quorum_cache_failures_total {cache.failures}"])
        return "\n".join(lines) + "\n"
