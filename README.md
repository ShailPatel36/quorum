# Quorum Research Desk

[Architecture, MCP tools, service configuration and deployment](ARCHITECTURE.md)

[Open the public Quorum website](https://quorum-finance.pages.dev/) for US stock search, TradingView market widgets and a dated SEC financial snapshot. Quotes can be delayed. The [practice workspace](https://quorum-finance.pages.dev/?practice=1#dashboard) uses invented prices and companies for simulated trades and forecasts.
The [company explorer](https://quorum-finance.pages.dev/markets.html) has real US companies, SEC reports and market charts.
[Hybrid search](https://quorum-finance.pages.dev/#research-hybrid) displays saved SEC results for 30 companies and six questions.

To refresh Cloudflare Pages, build the site and run `python export_preview.py --pages PATH` with a separate gh-pages worktree. Copy only the public HTML, referenced assets, fonts, license, theme, navigation, manifest, icon, company and sample JSON, and search files to a clean staging directory. Review the files and run `wrangler pages deploy STAGING_DIRECTORY --project-name quorum-finance --branch main`. Never upload the repository root.

For the full research desk, practice portfolio, alerts and forecasts, run the Python server locally.

Open **Start-Quorum.cmd** in Windows after extracting the ZIP. Install Python 3.10+ first.
The launcher creates a virtual environment and installs the listed dependencies. Open the address
printed in the terminal, normally http://localhost:8000. Keep that terminal open. For macOS or
Linux use the terminal instructions below. No Node build or API keys are needed for sample mode.

## Explore the market workspace

Open `/index.html#dashboard` on the running server. **Customize** controls which dashboard
panels appear in this browser. Hiding the alerts panel leaves existing alert rules active.

- **Stocks → Filters** screens the full list by price, daily move, weekly returns, volatility,
  trend, dollar volume and watchlist membership. Save filters keeps one market filter set in
  this browser. The financial check separately loads up to ten matches in the current sort
  order and applies the P/E, sales growth and profit margin limits to that group only.
- On a company page, **Stock health** shows the inputs, thresholds and coverage behind its
  illustrative score. At least four measures are required. The score does not forecast returns.
- **Portfolio** simulates hypothetical stock and crypto moves without modifying holdings.
  The SPY chart compares dollar gains on active days with available prices. It accounts for
  net cash movements at the next observed price and excludes ETF dividends.

Run the client calculation tests with Node 22.6+ from the repository root using
`node --experimental-strip-types --test site/tests/analytics.test.mjs site/tests/indicators.test.mjs`.

For an isolated browser check, build the frontend with `npm run build` in `site` first.
From the repository root, install the optional test dependencies with
`python -m pip install pytest playwright` and run `python -m playwright install chromium`.
Then run `python -m pytest tests/test_browser.py -q`. The test uses a temporary sample
database, a random loopback port and a clean browser profile. It checks the phone layout,
backtest, account sign-in and sign-out, journal entries and model comparisons.

## Run a retrieval experiment

1. Search the default revenue question. Click a numbered citation to locate its highlighted passage.
2. Open **Advanced Search** to compare Keyword, Vector and Hybrid side by side. Expand any result to read the passage. Counts show both candidate pools, including overlap.
   Only the selected method determines the final ranking. Try changing vector weight and Top K.
3. Choose a different company or search a UTF-8 TXT or Markdown document. The document replaces
   company sources for the current search. Remove it to return to market data. The ticker remains
   a workspace label. The app sends the file to the local Python server for each query, builds an
   isolated in-memory index and does not log the text or send it to Gemini. Limit 150,000 characters.
4. Export JSON for the current query, settings, source passages, scores and timing. Treat these
   exports as sensitive if they include private text.

The desk uses the existing paragraph splitter, BM25 with financial synonyms, weighted GloVe
windows, and reciprocal rank fusion. A local selector picks sentences covering distinct query
terms. Local excerpts can be incomplete or miss paraphrases. With GEMINI_API_KEY configured,
expand Generate a synthesis to request a model answer for company sources. Each point must cite
a returned passage, supply an exact quote and pass the number and unit check. This checks provenance,
not meaning. The question and supporting text go to Google and are logged locally in the runs table
against the chat budget. The public demo disables uploads and generation.

The desk lives in quorum/studio and runs directly under FastAPI. The React market app remains
at /index.html#home. Run python -m unittest discover -s tests -p test_studio.py for the new tests.
This standalone package includes the runtime, frontend sources and new tests. Original benchmark
files and unrelated repository tooling are available in the upstream repository.

Run `python evaluate_studio.py` to compare mean reciprocal rank at 5, recall at 3 and median search time for ten sample questions. This small regression check cannot establish performance on real filings.

## Original market application

A stock research app for US-listed companies. It shows a one-month and a six-month price range for each stock, the
chance of a rise, and a search over news and filings. It runs on your own computer. Buying, selling, deposits and
withdrawals use pretend money kept in your browser. With Alpaca paper keys it can also place practice trades with fake money.
Nothing real is traded or charged.

## Start it

You need Python 3.10 or newer (python.org). Open a terminal in this folder:

    python -m venv .venv
    source .venv/bin/activate        # Windows: .venv\Scripts\activate
    pip install -r requirements.txt
    python -m quorum

Then open http://localhost:8000. It starts with invented sample companies.

## Use the real market

1. Create a free account at https://alpaca.markets and make **paper trading** API keys.
2. Copy `.env.example` to `.env`, and paste the key and secret into it.
3. Put your name and email in `SEC_CONTACT` to include company filings, sales, profit and company value. The SEC asks
   for this contact, and Quorum sends it only to the SEC.
4. For analyst ratings, results against estimates and the next report date, put a free key from https://finnhub.io in
   `FINNHUB_API_KEY`. The free plan is for personal use and has no price targets. Only the ticker is sent.
5. Restart. The first run downloads years of weekly prices, which can take several minutes.

Stock snapshots are polled every 15 seconds by default on the server and both pages. Set `QUOTE_REFRESH_SECONDS` (10 to 300) to change this. This is polling, not tick-by-tick streaming. `ALPACA_DATA_FEED=iex` uses the free single-exchange feed; `sip` requires the corresponding Alpaca subscription. Each stock carries the actual provider trade timestamp; prices older than 15 minutes are labeled as last trades, and a missing quote is explicitly labeled as a weekly close. API keys stay on the local Python server.

Never share `.env`. Live prices on Alpaca's free plan come from one exchange, IEX, so they can differ a little
from other sites.

## Turn on the agents

Get a free Gemini key at https://aistudio.google.com/api-keys, put it in `.env` as `GEMINI_API_KEY`, and restart. Then open
a stock and choose **Research**. It works with the sample companies too.

1. Gemini suggests searches. Code adds one for bad news if there isn't one.
2. Code runs them over the company's news and filings.
3. Gemini reads the results and makes claims, each with a source and an exact quote.
4. Code drops any claim whose source, quote or numbers don't match. If nothing is left, the page says so.
5. The bull and bear agents each argue from those checked claims, without seeing each other's answer. Code drops any
   point that cites no claim, or uses a number its claims don't have. You see both cases or neither.
6. The judge agent weighs both sides. It picks a direction and a strength, and code moves the forecast model's odds by
   1, 3 or 5 points. If its answer fails a check, the odds don't move.
7. The risk agent allows the full size, half, a quarter or nothing. It can't make a trade bigger. If its answer fails a check,
   there is no trade.

One stock takes six requests. In December 2026 the free limit for `gemini-helium` was 20 requests a day, so about three stocks.
`GEMINI_MODEL=gemini-3.5-flash-lite` has a separate limit.

**Ask** uses the lighter model in `GEMINI_CHAT_MODEL`. Gemini picks what to look up, code looks it up, and an answer is shown only
if it cites that evidence and its numbers are in it. It can fill in an order, but only from an amount you typed. Your question goes
to Google and is saved in the `runs` table. Your balance and holdings are never sent. If Gemini can't answer, the built-in helper does.

The checks show that the quote is real, not that the claim reads it fairly, so open the source for anything important.
Every run is saved in the `runs` table in `data/`, with its sources, answers, time and what it would cost on the paid tier.

## Better search

`pip install fastembed`, set `QUORUM_EMBEDDINGS=fastembed` in `.env`, and restart. A small model on your computer then rereads the
best 20 results. In a test on real filings it put the right answer in the top 3 for 15 of 18 questions, against 6 without it. It
downloads once to `data/models` and adds about a second to each search. If it can't load, search runs without it.

## Practice trades

With Alpaca paper keys, a stock that has been through the risk agent shows **Plan a practice trade**. Code works out the number of
shares, a stop-loss at twice the stock's usual weekly swing, and a target twice as far away. It needs odds of at least 55% for one
month. You approve each plan, and every limit is checked again with fresh numbers before it is sent.

| Limit | Value |
|---|---|
| One order | $2,000 |
| Planned loss if the stop is hit | 0.5% of the account |
| One stock | 10% of the account |
| Everything held | 50% of the account |
| Loss in a day before buying stops | 2% |
| Trades in a day | 5 |
| Age of the latest price | 15 minutes |

They are set in `Limits` in `quorum/config.py`. My money shows the paper account, with a button that stops all buying. Selling is never
blocked by a loss limit. The address in `quorum/trading.py` is Alpaca's paper account, so it can't reach real money.
If Alpaca doesn't confirm an order, Quorum doesn't send it again: check your Alpaca account.

## Put a demo online

`compose.yaml` runs a public copy with sample data. It reads no keys, has no agents or trading, refuses anything but looking,
and limits each visitor to 120 requests a minute. On a server with Docker, point your web address at it, then:

    SITE=demo.example.com docker compose up -d --build

Without Docker, never set `QUORUM_PUBLIC` on your own computer: it lets others on your network open the app.

## How the forecast works

- Every four weeks, the model fits a regularized regression on historical trend, volatility and turnover ranks. It estimates residual quantiles separately for five groups ranked by annual volatility. The 25th and 75th percentiles define the inner range, the 10th and 90th the outer one.
- The 1, 4, 13 and 26 week forecasts are tested separately. Each test fits only on completed outcomes. After at least eight completed test dates, the model's estimated median is used if its average absolute price error per $100 beats both an unchanged close and a common trend scaled by volatility by more than one standard error of the paired differences for each comparison. Otherwise the point stays at the weekly close, and the ranges and rise frequency use pooled historical returns adjusted for volatility.
- Forecast Accuracy scores the choices made at each historical date. Each observation counts once in the published errors. Selection weights each date equally. Small improvements may be noise, especially with overlapping windows. Company-level errors appear after 12 observations.
- Every forecast is saved and scored when its date arrives.

News and filings do not change the forecast itself. The judge's odds are shown beside the model's, and Forecast Accuracy shows
whether they turn out closer. An AI can't be tested fairly on the past, so only new verdicts count.

Company facts leave a figure empty when the SEC's data for it is old or incomplete. After a stock split, company value
and price to earnings can be wrong until the next filing, because the share count is from before the split. Analyst
views come from Finnhub. Profit against estimates is left out when Finnhub answers for another listing of the company.

A stock whose six-month range would reach past +300% shows "Too unstable to forecast" instead of odds, and can't be used for a
practice trade. Its forecasts are still saved and scored, so Forecast Accuracy isn't flattered.

Known gaps: companies that have since failed are missing from the past data, which flatters the tests. Stocks with
under a year of history, or very little trading, get no forecast.

## Files

| File | Job |
|---|---|
| `quorum/market.py` | Prices, news and filings, plus the sample market |
| `quorum/facts.py` | Sales, profit and share counts from the SEC's structured data |
| `quorum/analysts.py` | Analyst ratings, results against estimates and report dates from Finnhub |
| `quorum/forecast.py` | The forecasting model and its tests against the past |
| `quorum/rag.py` | Hybrid search |
| `quorum/research.py` | The research agent and its checks |
| `quorum/cases.py` | The bull and bear agents |
| `quorum/judge.py` | The judge agent, its cap and its score |
| `quorum/risk_agent.py` | The risk agent |
| `quorum/helper.py` | The chatbot |
| `quorum/trading.py` | Practice trades in Alpaca's paper account |
| `quorum/gemini.py` | The connection to Gemini |
| `quorum/engine.py` | Runs everything and keeps the scorecard |
| `quorum/app.py` | The web server |
| `quorum/risk.py` | The hard trading limits, checked twice |
| `site/` | The website's source: React and TypeScript |
| `web/` | The built website that the server shows |
| `proof/` | Search questions on invented and real filings, one agent against several, and the results |
| `export_preview.py` | Saves sample data for the online preview |

## Change the website

You need Node 22 or newer.

    cd site
    npm install
    npm run dev        # live editing, while the Python server is running
    npm run build      # updates ../web

The demo cards are Stripe's public test numbers. Never add a box for real card numbers: that needs a payment
company's own form.

To add another country later, write a class with the same methods as `Alpaca` in `market.py`. Currencies and
trading hours will also need work.

Run the tests with `pip install pytest`, then `python -m pytest`.

Word vectors: GloVe (public domain licence), from the MIT-licensed wink-embeddings-sg-100d package.
Font: Geist, under the Open Font License.
Not financial advice.

## Research and strategy tools

From Dashboard, open Morning briefing to explore followed stocks and practice holdings.
The date is local. The brief uses the latest available daily changes, including the previous
session when closed. Select a ticker to read cited excerpts. Gemini runs only on an explicit
summary request and receives the question and source passages. Journal notes stay separate.

A stock's Strategy backtest compares a long/cash rule against buy and hold over the same
completed weekly closes. Inspect each week with the slider. Forecast Accuracy compares
three models across the same test dates. Market regimes use the median prior 13-week
log return of stocks with usable observations in today's universe. These tests cannot
remove survivorship bias. Changing the backtest parameters does not train a new forecast.

## Portfolio insights, chart studies and news

Portfolio insights applies each stock forecast to the current practice quantity at the
forecast's weekly closing price. The low and high columns are individual scenarios.
Cash, crypto and holdings without forecasts are omitted. Choose a stock to review its
sources or compare up to four companies. Gemini runs only on explicit request and
receives public passages and the question. Keep private details out of questions.

The live stock chart remembers indicator selections on this browser. EMA 9/21 uses
exponentially weighted closes, VWMA 20 weights closing prices by volume, and ATR 14
uses Wilder smoothing on the true range including gaps. Periods count chart bars.
Missing values indicate insufficient history or zero volume for VWMA.

News > For you merges the active watchlist and stock holdings, six companies at a
time. Dashboard > Alerts can also check held stocks and filter titles by comma-separated
phrases. Checks rotate through five companies every five minutes while the app is open.
The initial fetch establishes a baseline. Refreshing the app resets this baseline.

Forecast Accuracy > Compare models tests a fixed 50/50 price blend of the unchanged
close and model median against the method selected at each historical date. Results
cover all eligible dates and the latest 12. This experiment does not change live forecasts.

## Practice performance and activity

Portfolio separates profit or loss from sales (realized) and remaining holdings (open).
Sales use the average cost of the position and round the remaining basis to cents.
The lifetime realized result includes older trades using cash plus remaining cost
minus net deposits. Individual sale results and ticker search apply to new trades.
Search older trades by company name. Manual dividends remain separate.

Use Trade history in Portfolio or Deposits and withdrawals in Money to filter by
description, direction and inclusive local dates. Download CSV exports every matching
row, including those beyond the current page, with UTC timestamps and USD amounts.
Cash change measures money moving through the practice wallet. A sale can increase
cash even if it realizes a loss.

## Journal accounts and operations

Local accounts use data/accounts.db by default. Set QUORUM_ACCOUNTS=0 to disable
them or QUORUM_DATABASE_URL to a PostgreSQL connection URI for journal storage.
Journal entries belong to the signed-in account. In Journal > Account settings, choose
**Import browser workspace** to copy local practice data or **Start fresh** to create
a separate practice portfolio. Confirm with **Enable sync**. Signing out restores the
original local workspace. Other devices on the same server check for updates every
30 seconds. On conflicting edits, download the unsaved copy before reloading.
Account settings also provides JSON export and password-confirmed deletion.
Demo payment sources and browser permissions stay on the device.
Market research, model quotas and broker access are shared server resources.
Keep the live server on loopback. Journal login does not secure the rest of that server.
Sessions expire in 12 hours. Generate a one-use recovery code under Profile and recovery
and store it privately. For email verification and reset codes, configure QUORUM_SMTP_HOST,
QUORUM_SMTP_FROM and optionally QUORUM_SMTP_USER and QUORUM_SMTP_PASSWORD in the server
environment. QUORUM_SMTP_PORT defaults to 465 with implicit TLS. Restart after changes.
Email codes expire after 15 minutes. A password reset revokes all existing sessions.
Back up the notebook database separately before upgrades.

The public Docker image uses invented market data and disables account creation by default.
Only enable hosted journal registration on a controlled demo behind HTTPS. Supply SITE
and an alphanumeric random POSTGRES_PASSWORD in a private server environment file.
Run docker compose -f compose.yaml -f compose.accounts.yaml up -d --build to add PostgreSQL.
The database has no published port. Use a persistent volume and maintain database backups.
The local market cache and forecast ledger remain separate from accounts.

GET /api/health reports readiness, degraded status, and process-local request, error and
slow-response counts (over two seconds). Server-Timing provides per-request elapsed time.
Monitor ready and degraded as well as HTTP status during startup.

The manual Deploy Quorum demo workflow runs on main with a production environment.
Prepare a Linux Docker Compose host with compose.yaml in /opt/quorum, SITE in its private
.env file, ports 80 and 443 available and DNS configured. For hosted accounts also install
compose.accounts.yaml and set COMPOSE_FILE=compose.yaml:compose.accounts.yaml there.
Configure GitHub environment secrets DEPLOY_HOST (user@hostname), DEPLOY_KNOWN_HOSTS
(verified SSH host key line) and DEPLOY_SSH_KEY (dedicated deployment identity).
Restrict this environment to trusted deployments. The workflow transfers the tested
container and leaves host secrets on the host. To roll back, run
QUORUM_IMAGE=quorum:PREVIOUS_SHA docker compose up -d --no-build --wait on the host.
A static-only host cannot run the API, the database or account sessions.
