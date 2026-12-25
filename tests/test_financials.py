from datetime import date
import unittest

from quorum import facts


class FinancialTests(unittest.TestCase):
    def test_only_complete_years_and_matching_debt(self):
        periods = [('2025-01-01', '2025-03-31'), ('2025-04-01', '2025-06-30'),
                   ('2025-07-01', '2025-09-30'), ('2025-10-01', '2025-12-31')]
        def row(value, end, **extra):
            return dict(val=value, end=end, form='10-K', filed='2026-02-01', accn='123', **extra)

        gaap = {tag: {'units': {'USD': [row(v, end, start=start) for start, end in periods]}}
                for tag, v in [('Revenues', 100), ('NetIncomeLoss', -5)]}
        debt = row(90, periods[-1][1])
        gaap['LongTermDebtNoncurrent'] = {'units': {'USD': [debt]}}
        def read():
            return facts.show(facts.read({'facts': {'us-gaap': gaap}}, date(2026, 2, 3)), 50)

        result = read()
        self.assertEqual(result['revenue'], 400)
        self.assertEqual(len(result['financial_history']), 4)
        self.assertEqual(result['financial_history'][0]['period'], '2025-03-31')
        self.assertEqual(result['financial_history'][0]['income'], -5)
        self.assertEqual(result['net_income'], -20)
        self.assertEqual(result['noncurrent_debt'], 90)
        self.assertEqual(result['margin'], -5)
        self.assertIsNone(result['pe'])
        debt['accn'] = 'other'
        gaap['Revenues']['units']['USD'].pop(1)
        result = read()
        self.assertIsNone(result['revenue'])
        self.assertNotIn('noncurrent_debt', result)
