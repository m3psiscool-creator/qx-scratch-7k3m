import unittest
from unittest import mock

from fngameanalyzer import earnings, storage


def window(wid, begin=0, **meta):
    return {"window_id": wid, "event_id": "epicgames_" + wid, "final": 1, "begin": begin, "meta": meta}


ALL = [window("S43_Cup_Event1_EU", 300), window("S42_Cup_Event1_EU", 200), window("S38_Cup_Event1_EU", 100),
       window("S43_Cup_DaysCumulative_EU", 300, cumulative=True), {**window("S43_Cup_Event2_EU", 400), "final": 0}]


class Periods(unittest.TestCase):
    def ids(self, period):
        return [w["window_id"][:3] for w in earnings.pick(ALL, period)[0]]

    def test_season_chapter_all(self):
        self.assertEqual(self.ids("season"), ["S43"])
        self.assertEqual(self.ids("chapter"), ["S43", "S42"])
        self.assertEqual(self.ids("all"), ["S43", "S42", "S38"])
        self.assertEqual(earnings.pick(ALL, "all")[1:], (43, 7))

    def test_unknown_period(self):
        with self.assertRaises(ValueError):
            earnings.top("week")


@unittest.skipIf(storage.earnings_sql.__module__.endswith("storage_pg"), "local database only")
class Money(unittest.TestCase):
    def test_every_team_member_earns_the_listed_prize(self):
        cash = lambda lo, hi, usd: {"kind": "rank", "from": lo, "upto": hi, "items": [{"type": "cash", "usd": usd}]}
        tiers = [cash(1, 1, 500), cash(2, 2, 100)]
        row = lambda a, rank: [a, rank, 0, 0, 0, 0, None]
        data = [{"window_id": "a", "meta": {"rewards": {"tiers": tiers}}, "prow": [row("x", 1), row("y", 1), row("z", 2), row("n", 3)]},
                {"window_id": "b", "meta": {"rewards": {"tiers": tiers}}, "prow": [row("z", 1), row("x", 2)]},
                {"window_id": "skipped", "meta": {"rewards": {"tiers": tiers}}, "prow": [row("n", 1)]}]
        with mock.patch.object(storage, "player_rows", lambda: data):
            self.assertEqual(storage.earnings_sql(["a", "b"], 10), [("x", 600, 2, 1), ("z", 600, 2, 1), ("y", 500, 1, 1)])


if __name__ == "__main__":
    unittest.main()
