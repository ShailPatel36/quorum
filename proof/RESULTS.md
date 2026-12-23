# Results

Measured on December 22, 2026. Everything here uses invented companies.

## Search: 50 questions with known answers

`python -m proof.search` searches 30 short documents. Twenty questions use exact words from a document, such as "Item 4.01". Thirty
ask in other words, such as "is it being sued".

| Method | Right document first | In the top 3 |
|---|---|---|
| Words only | 24 of 50 | 27 of 50 |
| Meaning only | 26 of 50 | 36 of 50 |
| Hybrid | 28 of 50 | 41 of 50 |
| Hybrid with `fastembed` and its reranker | 39 of 50 | 46 of 50 |

- Hybrid finds the most, but it isn't best at everything. For exact words, words only was perfect (20 of 20) and hybrid put 18 first.
- For questions in other words, meaning only put 14 of 30 first and hybrid 10. Hybrid did better in the top 3, by 22 to 21.
- `fastembed` is clearly stronger. It needs an extra install and downloads two small models.
- The search was not adjusted after seeing these results.

The same author wrote the documents, the questions and the answers, so real filings will be harder. The next test should use real ones.

## One agent or several

`python -m proof.agents 6` gives the same checked claims to both, for six companies, using `gemini-3.5-flash-lite`. The sample news is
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
