import gzip, json, os, time, unittest
from unittest import mock

from fastapi.testclient import TestClient

import index
from fngameanalyzer import collector, drops


def W(region, end, goal=True):
    return {"window_id": f"{region}{end}", "region": region, "begin": end - 10800, "end": end, "final": 0,
            "meta": {"goal": {"rank": 100, "kind": "cash"}} if goal else {}}


class FinalStretchTest(unittest.TestCase):
    def stretch(self, rows, now, ahead=0):
        with mock.patch.object(collector.storage, "window_list", return_value=rows):
            return [w["window_id"] for w in collector.final_stretch(now, ahead)]

    def test_half_hour_before_to_twenty_after(self):
        end = 1_000_000
        rows = [W("NAE", end)]
        for dt, on in ((-31 * 60, False), (-30 * 60, True), (0, True), (20 * 60, True), (21 * 60, False)):
            self.assertEqual(bool(self.stretch(rows, end + dt)), on, dt)
        self.assertTrue(self.stretch(rows, end - 33 * 60, ahead=300))

    def test_only_tracked_tournaments_with_prizes(self):
        self.assertFalse(self.stretch([W("BR", 1000), W("EU", 1000, goal=False)], 900))

    def test_fast_polls_every_30_seconds(self):
        clock, snaps = [1000.0], []
        with mock.patch.object(collector, "final_stretch", return_value=[{"window_id": "a"}]), \
             mock.patch.object(collector, "_snap", side_effect=lambda e, w: snaps.append(clock[0])), \
             mock.patch.object(collector, "Epic"), mock.patch.object(collector.auth, "Session"), \
             mock.patch.object(collector.storage, "egress_flush"), \
             mock.patch.object(collector.time, "time", side_effect=lambda: clock[0]), \
             mock.patch.object(collector.time, "sleep", side_effect=lambda s: clock.__setitem__(0, clock[0] + s)):
            self.assertEqual(collector.run_fast(1285.0), 10)
        self.assertEqual([t - 1000 for t in snaps], list(range(0, 300, 30)))


class GzipTest(unittest.TestCase):
    def test_gzipped_upload_and_answer(self):
        seen = {}
        body = {"window_id": "x", "matches": ["m" * 100] * 100}
        with mock.patch.dict(os.environ, {"ADMIN_KEY": "k"}), mock.patch.object(drops, "ingest", side_effect=lambda b: seen.update(b) or {"echo": b["matches"]}):
            c = TestClient(index.app)
            r = c.post("/api/admin/drops", content=gzip.compress(json.dumps(body).encode()),
                       headers={"x-admin-key": "k", "content-encoding": "gzip", "content-type": "application/json"})
            self.assertEqual(r.status_code, 200, r.text)
            self.assertEqual(seen, body)
            self.assertEqual(r.headers.get("content-encoding"), "gzip")
            self.assertEqual(r.json()["echo"], body["matches"])
            plain = c.post("/api/admin/drops", json=body, headers={"x-admin-key": "k"})   # the old way still works
            self.assertEqual(plain.status_code, 200)


class FastRouteTest(unittest.TestCase):
    def test_needs_the_key(self):
        self.assertEqual(TestClient(index.app).get("/api/tick/fast").status_code, 401)


if __name__ == "__main__":
    unittest.main()
