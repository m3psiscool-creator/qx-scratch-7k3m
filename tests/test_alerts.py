import unittest
from unittest import mock

from fngameanalyzer import alerts


class AlertsTest(unittest.TestCase):
    def test_only_discord_webhooks_are_accepted(self):
        for bad in ("http://discord.com/api/webhooks/1/a", "https://evil.test/api/webhooks/1/a",
                    "https://discord.com.evil.test/api/webhooks/1/a", "https://discord.com/api/webhooks/1/a?x=1"):
            with mock.patch.object(alerts.requests, "post") as post, self.assertRaises(ValueError):
                alerts.connect(bad)
            post.assert_not_called()

    def test_stages(self):
        self.assertEqual([alerts.stage_of(p) for p in (None, 0.2, 0.5, 0.8, 0.9)], [0, 0, 1, 1, 2])

    def test_posts_each_stage_once(self):
        kv = {alerts.KEY: "https://discord.com/api/webhooks/1/a"}
        window = {"window_id": "w", "region": "EU", "family": "CASHCUP", "begin": 0, "end": 2e12, "meta": {"advance": [(500, "x")]}}
        row = {"ts": 700, "rank": 500, "low": 1, "likely": 2, "safe": 3, "progress": 0.6}
        with mock.patch.object(alerts.storage, "kv_get", kv.get), \
             mock.patch.object(alerts.storage, "kv_set", kv.__setitem__), \
             mock.patch.object(alerts.storage, "live_windows", return_value=[window]), \
             mock.patch.object(alerts.storage, "predictions_for", return_value=[row]), \
             mock.patch("fngameanalyzer.service.goal_of", return_value=None), \
             mock.patch("fngameanalyzer.service.window_info", return_value={"name": "Cup"}), \
             mock.patch.object(alerts.config, "TRACKED_REGIONS", ["EU"]), \
             mock.patch.object(alerts, "_post") as post:
            self.assertEqual(alerts.run(5), 1)
            self.assertEqual(alerts.run(5), 0)
        self.assertEqual(post.call_count, 1)
        self.assertIn("Top 500", post.call_args[0][1])


if __name__ == "__main__":
    unittest.main()
