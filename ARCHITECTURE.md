# Quorum server architecture

Cloudflare Pages serves the public dashboard and static practice workspace. Run the Python server for connected features.
Install optional dependencies with `python -m pip install -r requirements-services.txt`.
The original in-memory and SQLite defaults work without extra infrastructure.

```mermaid
flowchart LR
  UI[React dashboard] --> API[FastAPI]
  Agent[MCP client] --> Bridge[Local stdio tools]
  Bridge --> API
  API --> E[Market engine]
  E --> R[Redis snapshots]
  E --> A[Alpaca or sample feed]
  A --> WS[Shared trade WebSocket]
  WS --> UI
  E --> Jobs[Forecast worker]
  E --> Search[BM25 and dense retrieval]
  Search --> DB[pgvector or NumPy]
  Search --> AI[Optional Gemini briefing]
  API --> Accounts[SQLite or PostgreSQL accounts]
```

## MCP

Start Quorum first. Configure the MCP client to launch the virtual environment's
Python with arguments `-m quorum.mcp_server`, working directory the repository root,
and environment variable `QUORUM_MCP_PORT` matching the local HTTP port (default 8000).
The bridge uses stdio and only calls loopback. It has no order or wallet tools.

| Tool | Inputs | Output |
|---|---|---|
| market_status | none | Feed, sample flag, market clock and refresh time |
| stock_snapshot | symbol | Current snapshot and weekly forecasts |
| company_news | symbol | Headlines |
| search_sources | symbol, question | Hybrid results and source references |

Inspect sample and quote timestamps before interpreting prices. These are snapshots.
Continuous individual trades still travel through the existing browser WebSocket.

## Optional services

- `QUORUM_REDIS_URL` enables shared quote snapshots. Keys include feed and ticker set.
  The refresh interval determines expiry. A bounded lock reduces concurrent misses.
  A subscriber on `quorum:v1:iex:updates` (or sample or sip) receives the snapshot key.
  Redis failures fall back to direct fetches. This does not multiplex trade streams across replicas.
- `QUORUM_VECTOR_URL` selects a PostgreSQL database initialized by `init-vector.sql`.
  Use a private database and an application role with table creation and DML privileges.
  The cache stores provider passage embeddings by model version and text digest.
  Exact inner product search is restricted to eligible documents. BM25 remains in memory.
  Uploaded documents use an independent local index. Old vectors persist until pruned.
  A configured database outage can interrupt retrieval. Unset the URL and restart for local search.
- `QUORUM_DATABASE_URL` remains separate for accounts. Back up account data independently.
- `QUORUM_FORECAST_PROCESS=1` runs each forecast batch in one spawned process.
  Allow additional memory for history copies. Refresh waits for training while HTTP stays responsive.
  There is no distributed job queue. Keep only one market engine per writable data directory.

## Checks and operations

Scrape `/metrics` on a private local server for response time buckets, readiness,
request and cache counters. Public mode exposes only the existing health summary.
Metrics reset on restart. Inspect logs for slow responses and failed refreshes.
Run `python -m proof.load --port 8000` for a small read-only loopback benchmark.
Run `python evaluate_studio.py` for a ten-question regression check of ranking and latency.
Use disposable databases for TEST_VECTOR_URL, TEST_REDIS_URL and QUORUM_TEST_DATABASE_URL.
The CI services job demonstrates the integration checks.

## Keyless deployment

On a Docker host set SITE to the DNS name and VECTOR_PASSWORD to a fresh random
alphanumeric secret in the host environment. Allow HTTP and HTTPS to Caddy.
Use a dedicated project and persist its named volumes.

```sh
docker compose -f compose.yaml -f compose.services.yaml config --quiet
docker compose -f compose.yaml -f compose.services.yaml up -d --build --wait
```

The overlay starts Redis and a separate pgvector database on the internal network.
It uses sample data without broker keys or hosted accounts. Check /api/health,
then /api/state and a sample search before accepting traffic. To roll back, set
QUORUM_IMAGE to the prior tested image tag and repeat with --no-build instead
of --build. Keep the same volumes. The manual deploy workflow targets the base
Compose configuration unless the remote host sets COMPOSE_FILE to include the overlay.
Never expose the personal live server directly.
