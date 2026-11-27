import os
import unittest
from unittest import mock

from fngameanalyzer import droplab


class DroplabAccess(unittest.TestCase):
    def setUp(self):
        self.kv = {}
        p = [mock.patch.object(droplab.storage, "kv_get", self.kv.get), mock.patch.object(droplab.storage, "kv_set", self.kv.__setitem__),
             mock.patch.dict(os.environ, {"DROPLAB_SECRET": "test-only"})]
        for x in p:
            x.start()
            self.addCleanup(x.stop)

    def test_only_listed_google_accounts(self):
        me = {"sub": "1", "email": "A@Example.com", "via": "google"}
        self.assertFalse(droplab.allowed(me))
        droplab.set_access("a@example.com", True)
        self.assertTrue(droplab.allowed(me))
        self.assertFalse(droplab.allowed({**me, "via": "key"}))
        self.assertFalse(droplab.allowed(None))
        droplab.set_access("a@example.com", False)
        self.assertFalse(droplab.allowed(me))

    def test_bad_email_refused(self):
        with self.assertRaises(ValueError):
            droplab.set_access("nobody", True)

    def test_no_secret_no_ticket(self):
        with mock.patch.dict(os.environ, {"DROPLAB_SECRET": ""}):
            with self.assertRaises(ValueError):
                droplab.ticket({"sub": "1"})


if __name__ == "__main__":
    unittest.main()
