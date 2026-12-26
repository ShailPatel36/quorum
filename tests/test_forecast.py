import unittest

import numpy as np

from quorum import forecast as f


class ForecastTests(unittest.TestCase):
    def test_selection_waits_for_maturity_and_both_comparisons(self):
        scores = [(4*i, [2, 1.5, 1]) for i in range(8)]
        self.assertEqual(f._select(scores, 53, 26), "still")
        self.assertEqual(f._select(scores, 54, 26), "model")
        self.assertEqual(f._select(scores + [(32, [2, 0, 10])], 58, 26), "still")

    def test_bands_and_record(self):
        rng = np.random.default_rng(100)
        logs = rng.normal(.001, .04, (270, 20)).cumsum(0)
        volume = np.full_like(logs, 1e7)
        for weeks in f.HORIZONS.values():
            fit, card = f.train(logs, volume, weeks, 1e6)
            self.assertEqual(card['forecasts'], 20 * card['dates'])
            self.assertEqual(card["blend_test"]["all"]["dates"], card["dates"])
            recent = card["blend_test"]["recent"]
            self.assertEqual(recent["dates"], min(12, card["dates"]))
            self.assertTrue(0 <= recent["wins"] <= recent["dates"])
            self.assertLessEqual(card['central_pct'], card['inside_pct'])
            for method in ('still', 'model'):
                rows = f.predict(fit, method, logs, volume, weeks, 1e6)
                self.assertEqual(len(rows), 20)
                for col, row in rows.items():
                    band = [row[k] for k in ('low','q25','q75','high')]
                    self.assertEqual(band, sorted(band))
                    self.assertTrue(row['low'] <= row['mid'] <= row['high'])
                    self.assertTrue(0 <= row['up'] <= 1)
                    self.assertEqual(row['record']['tests'], card['dates'])
                    self.assertEqual(len(row['record']['replay']), 12)
                    for t, _, close in row['record']['replay']:
                        self.assertLess(t, len(logs))
                        self.assertEqual(close, round(float(np.exp(logs[t, col])), 2))

    def test_error_is_per_hundred_of_starting_price(self):
        result = f._summary(np.log([1.1, .98]), np.log([1., 1.]))
        self.assertEqual(result, dict(tests=2, median_error=6, within_5_pct=50))
