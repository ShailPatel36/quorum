# Results

Search was measured on December 23, 2026, and the agents on December 22.

## Search: real company filings

`python -m proof.filings blind` downloads the latest reports and news and asks plain questions, such as "Did the dividend go up?".
An answer counts only if the excerpt holds the matching sentence. The 18 blind questions (Caterpillar, Costco, Pfizer) were written
before any search was run on those companies.

| Blind questions | First | In the top 3 | In the top 6 |
|---|---|---|---|
| Search before these changes | 5 of 18 | 6 of 18 | 10 of 18 |
| `local` | 3 of 18 | 6 of 18 | 11 of 18 |
| `fastembed`: rereads the best 20 | 7 of 18 | 15 of 18 | 16 of 18 |

On the 36 questions used to improve the search, the top 6 held 20 before, then 22 with `local` and 26 with `fastembed`.

- Rereading is what helps. The other changes alone made little difference to the blind questions.
- It still misses some. "How did services revenue change?" for Apple is one, because Apple writes "net sales".
- Eighteen questions are few, and one author wrote both the questions and the patterns. Live filings change, so a rerun can differ.

## Search: 50 questions on an invented company

`python -m proof.search` searches 30 short documents. Twenty questions use exact words, such as "Item 4.01". Thirty ask in other words.

| Method | Right document first | In the top 3 |
|---|---|---|
| Words only | 25 of 50 | 29 of 50 |
| Meaning only | 26 of 50 | 36 of 50 |
| Hybrid | 30 of 50 | 41 of 50 |
| Hybrid with `fastembed` | 38 of 50 | 45 of 50 |

An earlier `fastembed` mode also gave every excerpt a neural vector. It scored 46 of 50 here, but took 35 seconds to prepare Apple's
filings alone and did no better on them, so it was replaced.

## One agent or several

This test uses invented companies. `python -m proof.agents 6` gives the same checked claims to both, for six companies, using `gemini-3.5-flash-lite`. The sample news is
written as good or bad, so a fair reading should lean that way.

| | Bull, bear and judge | One agent |
|---|---|---|
| Passed the checks | 6 of 6 | 6 of 6 |
| Leaned the expected way | 6 of 6 | 6 of 6 |
| Tokens for each company | 2,189 | 638 |
| Cost for each company on the paid tier | $0.0015 | $0.0005 |

On this test, three agents were no better than one and used about three times the tokens. What they add is two separate cases to
read. Six easy companies can't settle it, and this says nothing about beating the market. Only new forecasts can show that, and
Track record keeps that score.

An earlier run found a bug: the judge passed only 1 of 6, because the check for made-up numbers read labels such as "P1" as the number
1. It is fixed, and `tests/test_labels.py` covers it.
