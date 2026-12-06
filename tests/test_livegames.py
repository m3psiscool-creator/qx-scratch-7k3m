import time
import unittest
from unittest import mock

from fngameanalyzer import livegames

A, B, C, D = "a" * 32, "b" * 32, "c" * 32, "d" * 32


class Parse(unittest.TestCase):
    def test_dict_of_lists_and_nested(self):
        r = livegames.parse_sessions({"s1": [A, B], "s2": {"teams": [{"teamAccountIds": [C]}], "startTime": "2026-12-06T00:00:00Z"}})
        self.assertEqual(r, {"s1": {A, B}, "s2": {C}})

    def test_list_form(self):
        self.assertEqual(livegames.parse_sessions([{"sessionId": "x", "accounts": [A]}]), {"x": {A}})

    def test_empty(self):
        self.assertEqual(livegames.parse_sessions({}), {})
        self.assertEqual(livegames.parse_sessions(None), {})


def entry(rank, ids, pts, n=2):
    return {"rank": rank, "teamAccountIds": ids, "teamId": ids[0], "pointsEarned": pts, "sessionHistory": [{}] * n}


class Games(unittest.TestCase):
    def run_games(self, live, now_in_window=True):
        w = {"window_id": "W", "event_id": "E", "begin": time.time() - 100, "end": time.time() + 1000 if now_in_window else time.time() - 99999}
        page = {"totalPages": 1, "updatedTime": "t", "liveSessions": live, "entries": [entry(1, [A, B], 120), entry(2, [C], 90, 3)]}
        epic = mock.Mock(); epic.page.return_value = page; epic.display_names.return_value = {}
        livegames._cache.clear()
        with mock.patch.object(livegames.storage, "get_window", return_value=w), mock.patch.object(livegames, "Epic", return_value=epic), \
                mock.patch.object(livegames.auth, "Session"), mock.patch.object(livegames.storage, "names_get", return_value={A: "Ann", B: "Bo", C: "Cy"}), \
                mock.patch.object(livegames.storage, "names_set"):
            return livegames.games("W")

    def test_players_and_points(self):
        g = self.run_games({"s1": [A, C], "s2": [B, D]})
        self.assertEqual(g["count"], 2)
        first = g["games"][0]
        self.assertEqual([t["points"] for t in first["teams"]], [120, 90])
        self.assertEqual([p["name"] for p in first["teams"][0]["players"]], ["Ann", "Bo"])
        self.assertEqual(g["games"][1]["unmatched"], 1)

    def test_more_than_limit_hides_players(self):
        live = {f"s{i:02d}": [A] for i in range(livegames.LIMIT + 1)}
        g = self.run_games(live)
        self.assertEqual(g["count"], livegames.LIMIT + 1)
        self.assertIsNone(g["games"])

    def test_exactly_limit_shows(self):
        g = self.run_games({f"s{i:02d}": [A] for i in range(livegames.LIMIT)})
        self.assertEqual(len(g["games"]), livegames.LIMIT)

    def test_no_games(self):
        self.assertEqual(self.run_games({})["games"], [])

    def test_finished_window(self):
        g = self.run_games({"s": [A]}, now_in_window=False)
        self.assertFalse(g["live"])
        self.assertEqual(g["state"], "finished")


if __name__ == "__main__":
    unittest.main()
