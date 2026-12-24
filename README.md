# Quorum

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

## The public site

https://shailpatel36.github.io/quorum/ shows real companies without a server or any keys. Sales, profit and reports come from the
SEC, and live prices and news come from TradingView's free widgets. It never uses Alpaca or Finnhub data, because their terms
don't allow showing it to the public. To refresh the figures and build the site into `demo/` (needs `SEC_CONTACT` in `.env`):

    python export_public.py companies
    python export_public.py search
    cd site && npm run build:open

Then publish `demo/` to the `gh-pages` branch. Companies whose sales figure looks incomplete at the SEC are left out.

## Put a demo online

`compose.yaml` runs a public copy with sample data. It reads no keys, has no agents or trading, refuses anything but looking,
and limits each visitor to 120 requests a minute. On a server with Docker, point your web address at it, then:

    SITE=demo.example.com docker compose up -d --build

Without Docker, never set `QUORUM_PUBLIC` on your own computer: it lets others on your network open the app.

## How the forecast works

- It learns from trends, price swings and trading volume across all the stocks together.
- It is tested on past dates using only what was known then.
- Its view on a stock is used only if it clearly beats two simpler guesses. Otherwise you see the plain range.
- Every forecast is saved and scored when its date arrives.

News and filings do not change the forecast itself. The judge's odds are shown beside the model's, and Track record, in Stocks,
shows whether they turn out closer. An AI can't be tested fairly on the past, so only new verdicts count.

Company facts leave a figure empty when the SEC's data for it is old or incomplete. After a stock split, company value
and price to earnings can be wrong until the next filing, because the share count is from before the split. Analyst
views come from Finnhub. Profit against estimates is left out when Finnhub answers for another listing of the company.

A stock whose six-month range would reach past +300% shows "Too unstable to forecast" instead of odds, and can't be used for a
practice trade. Its forecasts are still saved and scored, so Track record isn't flattered.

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
