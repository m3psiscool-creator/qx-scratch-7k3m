import base64
import contextlib
import hashlib
import hmac
import json
import os
import time
import unittest
from unittest import mock

from fngameanalyzer import droplab, party, paywall


def cookie(sub, exp=None, secret="test-only", kind="cookie"):
    body = base64.urlsafe_b64encode(json.dumps({"k": kind, "sub": sub, "exp": exp or int(time.time()) + 600}).encode()).decode().rstrip("=")
    return body + "." + base64.urlsafe_b64encode(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest()).decode().rstrip("=")


class Squads(unittest.TestCase):
    def setUp(self):
        self.kv = {"users": {s: {"name": n, "email": e} for s, n, e in
                             (("h", "Hana Host", "host@x.com"), ("a", "Ann Aaa", "a@x.com"), ("b", "Bo Bbb", "b@x.com"),
                              ("c", "Cy Ccc", "c@x.com"), ("d", "Di Ddd", "d@x.com"), ("e", "Ed Eee", "e@x.com"))},
                   "droplab_allow": ["host@x.com"]}
        ps = [mock.patch.object(party.storage, "kv_get", lambda k: json.loads(json.dumps(self.kv.get(k)))),
              mock.patch.object(party.storage, "kv_set", self.kv.__setitem__),
              mock.patch.object(party.storage, "locked", lambda *a: contextlib.nullcontext()),
              mock.patch.object(paywall.storage, "kv_get", lambda k: json.loads(json.dumps(self.kv.get(k)))),
              mock.patch.dict(os.environ, {"DROPLAB_SECRET": "test-only"})]
        for p in ps:
            p.start()
            self.addCleanup(p.stop)
        party._memo.clear()

    def verified(self, *subs):
        for s in subs:
            self.kv["pw:acct:" + s] = {"discord": "hash" + s}

    def test_cookie_check(self):
        self.assertEqual(party.cookie_sub(cookie("a")), "a")
        self.assertIsNone(party.cookie_sub(cookie("a", secret="other")))
        self.assertIsNone(party.cookie_sub(cookie("a", exp=int(time.time()) - 5)))
        self.assertIsNone(party.cookie_sub(cookie("a", kind="ticket")))
        self.assertIsNone(party.cookie_sub(""))
        with mock.patch.dict(os.environ, {"DROPLAB_SECRET": ""}):
            self.assertIsNone(party.cookie_sub(cookie("a")))

    def test_only_droplab_accounts_start_squads(self):
        with self.assertRaises(PermissionError):
            party.create("a")
        self.assertEqual(party.create("h")["host"], True)

    def test_teammates_need_discord(self):
        code = party.create("h")["code"]
        with self.assertRaises(party.NeedDiscord):
            party.join("a", code)
        self.verified("a")
        s = party.join("a", code)
        self.assertEqual([m["name"] for m in s["members"]], ["Hana", "Ann"])
        self.assertEqual(len({m["color"] for m in s["members"]}), 2)

    def test_full_squad_and_rejoin(self):
        code = party.create("h")["code"]
        self.verified("a", "b", "c", "d")
        for s in "abc":
            party.join(s, code)
        with self.assertRaises(ValueError):
            party.join("d", code)
        self.assertEqual(len(party.join("a", code)["members"]), 4)   # already in: fine

    def test_marks_are_shared(self):
        code = party.create("h")["code"]
        self.verified("a")
        party.join("a", code)
        bus = [{"x": 0, "y": 0}, {"x": 1000.123, "y": 5}]
        party.mark("a", code, {"target": {"x": 5, "y": 6}, "bus": bus})
        s = party.state("h", code)
        self.assertEqual(s["bus"][1], {"x": 1000.1, "y": 5.0})
        self.assertEqual(s["bus_by"], party._mid("a"))
        self.assertEqual([m["target"] for m in s["members"]], [None, {"x": 5.0, "y": 6.0}])
        self.assertTrue(party.state("h", code, since=s["rev"])["same"])
        party.mark("h", code, {"target": {"x": 1, "y": 2}})   # no bus key: the route stays
        self.assertEqual(len(party.state("a", code)["bus"]), 2)
        party.mark("h", code, {"bus": []})
        self.assertEqual(party.state("a", code)["bus"], [])

    def test_bad_input(self):
        code = party.create("h")["code"]
        with self.assertRaises(ValueError):
            party.mark("h", code, {"target": {"x": "no", "y": 1}})
        with self.assertRaises(ValueError):
            party.mark("h", code, {"target": {"x": 1e12, "y": 1}})
        with self.assertRaises(ValueError):
            party.mark("h", code, {"bus": [{"x": 1, "y": 1}]})
        with self.assertRaises(ValueError):
            party.state("h", "bad code!")

    def test_outsiders_see_nothing(self):
        code = party.create("h")["code"]
        with self.assertRaises(PermissionError):
            party.state("e", code)
        with self.assertRaises(PermissionError):
            party.mark("e", code, {"target": None})

    def test_kick_leave_end(self):
        code = party.create("h")["code"]
        self.verified("a", "b")
        party.join("a", code)
        party.join("b", code)
        with self.assertRaises(PermissionError):
            party.kick("a", code, party._mid("b"))
        self.assertEqual(len(party.kick("h", code, party._mid("b"))["members"]), 2)
        with self.assertRaises(PermissionError):
            party.state("b", code)
        party.leave("a", code)
        self.assertEqual(len(party.state("h", code)["members"]), 1)
        party.leave("h", code)
        with self.assertRaises(ValueError):
            party.state("h", code)

    def test_expired(self):
        code = party.create("h")["code"]
        self.kv["party:" + code]["exp"] = int(time.time()) - 1
        party._memo.clear()
        with self.assertRaises(ValueError):
            party.state("h", code)

    def test_ticket_carries_squad_and_end(self):
        code = party.create("h")["code"]
        self.verified("a")
        t = party.ticket({"sub": "a", "email": "a@x.com", "via": "google"}, code)
        body = json.loads(base64.urlsafe_b64decode(t["ticket"].split(".")[0] + "=="))
        self.assertEqual(body["party"], code)
        self.assertEqual(body["k"], "ticket")
        self.assertTrue(body["end"] > time.time())

    def test_handle_needs_cookie(self):
        with self.assertRaises(PermissionError):
            party.handle("create", "", {}, {})
        self.assertEqual(party.handle("create", cookie("h"), {}, {})["host"], True)

    def test_room_sharing_choices(self):
        code = party.create("h", share_bus=False, share_drops=True)["code"]
        self.verified("a")
        party.join("a", code)
        s = party.mark("a", code, {"target": {"x": 1, "y": 2}, "bus": [{"x": 0, "y": 0}, {"x": 5, "y": 5}]})
        self.assertEqual(s["bus"], [])   # the bus is not shared
        self.assertEqual(party.state("h", code)["members"][1]["target"], {"x": 1.0, "y": 2.0})
        party.settings("h", code, {"share_drops": False, "share_bus": True})
        party.mark("a", code, {"target": {"x": 3, "y": 4}, "bus": [{"x": 0, "y": 0}, {"x": 5, "y": 5}]})
        s = party.state("h", code)
        self.assertEqual(len(s["bus"]), 2)
        self.assertTrue(all(m["target"] is None for m in s["members"]))   # drops hidden from others
        self.assertEqual(party.state("a", code)["members"][1]["target"], None)
        with self.assertRaises(PermissionError):
            party.settings("a", code, {"share_bus": False})

    def test_room_lasts_four_hours(self):
        s = party.create("h")
        self.assertAlmostEqual(s["exp"] - time.time(), 4 * 3600, delta=5)

    def test_free_access_flag(self):
        with mock.patch.object(droplab.storage, "kv_get", lambda k: self.kv.get(k)):
            self.assertTrue(droplab.allowed({"sub": "h", "email": "host@x.com", "via": "google"}))


if __name__ == "__main__":
    unittest.main()
