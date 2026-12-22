import hashlib
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from fngameanalyzer import config, personal_replays as uploads


class PersonalReplayTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        override = patch.object(config, "DB_FILE", Path(tmp.name) / "data.db")
        override.start()
        self.addCleanup(override.stop)
        uploads.storage.db().close()

    def reserve(self, data):
        return uploads.begin("player", len(data), hashlib.sha256(data).hexdigest(), ["kills"])

    def test_finished_jobs_are_private_durable_and_idempotent(self):
        data = uploads.MAGIC + bytes(uploads.CHUNK)
        job = self.reserve(data)
        rid = job["id"]
        for _ in range(2):
            self.assertEqual(uploads.part("player", rid, 0, data[:-4])["status"], "uploading")
        with self.assertRaises(uploads.Problem):
            uploads.part("other", rid, 1, data[-4:])
        self.assertEqual(uploads.part("player", rid, 1, data[-4:])["status"], "queued")
        claim = uploads.claim()
        self.assertEqual(uploads.claim(), {})
        self.assertEqual(uploads.read_part(rid, claim["lease"], 0), data[:-4])
        result = {"schema": 4, "stats": {"kills": 2}, "team": []}
        uploads.finish(rid, claim["lease"], result)
        self.assertEqual(self.reserve(data), {"id": rid, "status": "ready"})
        self.assertEqual(uploads.report("player", rid)["result"], result)
        self.assertEqual(uploads.report("player", rid.replace("-", ""))["id"], rid)
        with self.assertRaises(uploads.Problem):
            uploads.report("other", rid)
        with self.assertRaises(uploads.Problem):
            uploads.read_part(rid, claim["lease"], 0)
        self.assertEqual(uploads.history("player")["remaining"], 2)
        with self.assertRaises(uploads.Problem):
            uploads.download_part("other", rid, 0)
        file = uploads.report("player", rid)["file"]
        self.assertEqual(file["parts"], 2)
        with patch.object(uploads.time, "time", return_value=file["retain_until"] - 1):
            uploads.claim()
            self.assertEqual(
                uploads.download_part("player", rid, 0) + uploads.download_part("player", rid, 1), data
            )
        with patch.object(uploads.time, "time", return_value=file["retain_until"] + 1):
            uploads.claim()
            self.assertIsNone(uploads.report("player", rid)["file"])
            self.assertEqual(uploads.report("player", rid)["result"], result)
            with self.assertRaises(uploads.Problem):
                uploads.download_part("player", rid, 0)

    def test_concurrent_quota_and_week_rollover(self):
        def submit(i):
            try:
                self.reserve(uploads.MAGIC + bytes([i]) * 4)
                return True
            except uploads.Problem as err:
                self.assertEqual(err.status, 429)
                return False

        with ThreadPoolExecutor(5) as pool:
            self.assertEqual(sum(pool.map(submit, range(5))), 3)
        with patch.object(uploads.time, "time", return_value=uploads.history("player")["reset"]):
            self.assertEqual(uploads.history("player")["remaining"], 3)

    def test_failed_parse_releases_weekly_slot(self):
        data = uploads.MAGIC + b"test"
        rid = self.reserve(data)["id"]
        uploads.part("player", rid, 0, data)
        job = uploads.claim()
        uploads.finish(rid, job["lease"], {"error": "Unsupported replay."})
        self.assertEqual(uploads.history("player")["remaining"], 3)

    def test_old_report_can_be_reanalyzed_without_losing_stats(self):
        data = uploads.MAGIC + b"test"
        rid = self.reserve(data)["id"]
        uploads.part("player", rid, 0, data)
        first = uploads.claim()
        previous = {"schema": 3, "stats": {"kills": 2}}
        uploads.finish(rid, first["lease"], previous)
        self.assertEqual(self.reserve(data), {"id": rid, "status": "queued", "dispatch": True})
        second = uploads.claim()
        self.assertEqual(uploads.read_part(rid, second["lease"], 0), data)
        uploads.finish(rid, second["lease"], {"error": "Worker error"})
        self.assertEqual(uploads.report("player", rid)["result"], previous)
        self.assertEqual(uploads.history("player")["remaining"], 2)
        expiry = uploads.report("player", rid)["file"]["retain_until"]
        with patch.object(uploads.time, "time", return_value=expiry + 10):
            self.assertEqual(self.reserve(data), {"id": rid, "status": "uploading"})
            uploads.part("player", rid, 0, data)
            third = uploads.claim()
            self.assertEqual(uploads.read_part(rid, third["lease"], 0), data)

    def test_same_match_teammate_pov_stays_with_uploading_account(self):
        def save(owner, number, result):
            data = uploads.MAGIC + number.to_bytes(4, "little")
            rid = uploads.begin(owner, len(data), hashlib.sha256(data).hexdigest(), ["kills"])["id"]
            uploads.part(owner, rid, 0, data)
            job = uploads.claim()
            self.assertEqual(job["id"], rid)
            uploads.finish(rid, job["lease"], result)
            return rid

        teammate = {"account": "duo", "kills": 2, "alive": 456}
        rid = save("player", 1, {"match_id": "game", "recorder": "lead", "team": [teammate]})
        pov = {"match_id": "game", "recorder": "duo", "stats": {"damage": 650}}
        save("other", 2, pov)
        save("player", 3, {**pov, "match_id": "another-game"})
        self.assertEqual(uploads.report("player", rid)["result"]["team"][0], teammate)
        save(
            "player", 4, {**pov, "report_stats": {"accuracy": 0.25}, "stats": {"damage": 650, "alive": None}}
        )
        merged = uploads.report("player", rid)["result"]["team"][0]
        self.assertEqual(
            (merged["damage"], merged["alive"], merged["report_stats"]["accuracy"]), (650, 456, 0.25)
        )
        self.assertTrue(merged["linked_pov"])
