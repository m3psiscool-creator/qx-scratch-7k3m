import contextlib
import hashlib
import hmac
import json
import os
import time
import unittest
from unittest import mock

from fngameanalyzer import billing, droplab, paywall

NET, NET2 = "1" * 32, "2" * 32
DEV, DEV2, DEV3 = "a" * 32, "b" * 32, "c" * 32
ME = {"sub": "1", "email": "a@example.com", "via": "google"}
OTHER = {"sub": "2", "email": "b@example.com", "via": "google"}


class Base(unittest.TestCase):
    def setUp(self):
        self.kv = {"paywall": {"on": True}}
        self.windows = {}
        patches = [mock.patch.object(paywall.storage, "kv_get", lambda k: json.loads(json.dumps(self.kv.get(k)))),
                   mock.patch.object(paywall.storage, "kv_set", self.kv.__setitem__),
                   mock.patch.object(paywall.storage, "locked", lambda *a: contextlib.nullcontext()),
                   mock.patch.object(paywall.storage, "get_window", lambda w: self.windows.get(w)),
                   mock.patch.dict(os.environ, {"STRIPE_SECRET_KEY": "sk_test_x", "STRIPE_WEBHOOK_SECRET": "whsec_test", "DROPLAB_SECRET": "test-only"})]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        paywall._on["at"] = 0.0


class Uses(Base):
    def test_three_uses_reopening_is_free(self):
        for i in range(3):
            self.assertEqual(paywall.unlock(ME, "cutoff", f"w{i}", NET, DEV), 2 - i)
        paywall.unlock(ME, "cutoff", "w0", NET, DEV)
        with self.assertRaises(PermissionError):
            paywall.unlock(ME, "cutoff", "w3", NET, DEV)
        self.assertEqual(paywall.left(ME, NET, DEV, "rotation"), 3)
        self.assertTrue(paywall.may_see(ME, "cutoff", "w2"))
        self.assertFalse(paywall.may_see(ME, "cutoff", "w3"))

    def test_second_account_on_same_network_or_browser_gets_nothing_new(self):
        for i in range(3):
            paywall.unlock(ME, "cutoff", f"w{i}", NET, DEV)
        for net, dev in ((NET, DEV2), (NET2, DEV)):
            self.assertEqual(paywall.left(OTHER, net, dev, "cutoff"), 0)
            with self.assertRaises(PermissionError):
                paywall.unlock(OTHER, "cutoff", "w9", net, dev)
        self.assertFalse(paywall.may_see(OTHER, "cutoff", "w0"))
        # the same account elsewhere does not get a fresh set either
        self.assertEqual(paywall.left(ME, NET2, DEV3, "cutoff"), 0)

    def test_finished_tournaments_cost_nothing(self):
        now = time.time()
        self.windows = {"old": {"final": 1, "end": now - 9e5}, "ended": {"final": 0, "end": now - 7200},
                        "grace": {"final": 0, "end": now - 60}, "next": {"final": 0, "end": now + 7200}}
        self.assertEqual([paywall.may_see(ME, "cutoff", w) for w in ("old", "ended", "grace", "next", "unknown")],
                         [True, True, False, False, False])
        self.assertFalse(paywall.may_see(ME, "rotation", "old"))
        self.assertEqual(paywall.left(ME, NET, DEV, "cutoff"), 3)

    def test_needs_identifiers(self):
        with self.assertRaises(ValueError):
            paywall.unlock(ME, "cutoff", "w", NET, "")

    def test_network_id(self):
        self.assertEqual(paywall.network_id("2001:db8:1:2::1"), paywall.network_id("2001:db8:1:2:ffff::9"))
        self.assertNotEqual(paywall.network_id("203.0.113.5"), paywall.network_id("198.51.100.9"))
        self.assertEqual(paywall.network_id("junk"), "")


class Trial(Base):
    def discord(self, user, who):
        paywall.update(user["sub"], lambda r: r.update(discord=who))

    def test_runs_a_day_once_without_any_payment_details(self):
        end = paywall.start_trial(ME, NET, DEV)
        self.assertAlmostEqual(end, time.time() + 86400, delta=5)
        self.assertEqual(paywall.droplab_until(ME), end)
        self.assertFalse(paywall.is_pro(ME))   # a Droplab trial does not open drop data
        with self.assertRaises(PermissionError):
            paywall.start_trial(ME, NET2, DEV2)

    def test_no_second_trial_by_network_browser_or_discord(self):
        self.discord(ME, "d1")
        paywall.start_trial(ME, NET, DEV)
        for who, net, dev in (("d2", NET, DEV2), ("d2", NET2, DEV), ("d1", NET2, DEV2)):
            self.discord(OTHER, who)
            with self.assertRaises(PermissionError):
                paywall.start_trial(OTHER, net, dev)

    def test_discord_required_once_set_up(self):
        from fngameanalyzer import discordid
        with mock.patch.dict(os.environ, {"DISCORD_CLIENT_ID": "1", "DISCORD_CLIENT_SECRET": "test-only"}):
            with self.assertRaises(PermissionError):
                paywall.start_trial(ME, NET, DEV)
            state = discordid.link(ME).split("state=")[1]
            old = str((int((time.time() - 90 * 86400) * 1000) - 1420070400000) << 22)
            new = str((int((time.time() - 86400) * 1000) - 1420070400000) << 22)
            with mock.patch.object(discordid, "_fetch_id", return_value=old):
                with self.assertRaises(ValueError):
                    discordid.connect(OTHER, "c", state)   # someone else's approval link
                discordid.connect(ME, "c", state)
            with mock.patch.object(discordid, "_fetch_id", return_value=new), self.assertRaises(ValueError):
                discordid.connect(ME, "c", state)
            self.assertTrue(paywall.start_trial(ME, NET, DEV))

    def test_ends(self):
        self.kv["pw:acct:1"] = {"trial": {"start": int(time.time()) - 86401}}
        self.assertEqual(paywall.droplab_until(ME), 0)


class Stripe(Base):
    def signed(self, body, at=None):
        t = str(int(at or time.time()))
        return f"t={t},v1=" + hmac.new(b"whsec_test", t.encode() + b"." + body, hashlib.sha256).hexdigest()

    def test_signature(self):
        body = b'{"type":"x"}'
        self.assertEqual(billing.verify(body, self.signed(body))["type"], "x")
        for header in ("", "t=1,v1=00", self.signed(body, time.time() - 900), self.signed(b"other")):
            with self.assertRaises(ValueError):
                billing.verify(body, header)

    def done(self, **o):
        billing.handle({"type": "checkout.session.completed", "data": {"object": {"metadata": {"sub": "1", "plan": "life"}, **o}}})

    def test_lifetime_only_when_paid(self):
        self.done(mode="payment", payment_status="unpaid", customer="cus_1")
        self.assertFalse(paywall.is_pro(ME))
        self.done(mode="payment", payment_status="paid", customer="cus_1")
        self.assertTrue(paywall.is_pro(ME))
        self.assertIsNone(paywall.droplab_until(ME))
        with mock.patch.object(billing, "_call", return_value={"customer": "cus_1"}):
            billing.handle({"type": "charge.dispute.created", "data": {"object": {"charge": "ch_1"}}})
        self.assertFalse(paywall.is_pro(ME))

    def test_subscription_states(self):
        end = int(time.time()) + 3600
        s = {"metadata": {"sub": "1"}, "customer": "cus_1", "status": "active", "items": {"data": [{"current_period_end": end}]}}
        ev = {"type": "customer.subscription.updated", "data": {"object": {"id": "sub_1"}}}
        with mock.patch.object(billing, "_call", return_value=s):
            billing.handle(ev)
            self.assertTrue(paywall.is_pro(ME))
            paid_until = paywall.account("1")["pro"]["until"]
            s.update(status="past_due", items={"data": [{"current_period_end": end + 2_600_000}]})
            billing.handle(ev)
            self.assertEqual(paywall.account("1")["pro"]["until"], paid_until)   # an unpaid month adds nothing
            s["status"] = "canceled"
            billing.handle(ev)
            self.assertFalse(paywall.is_pro(ME))

    def test_checkout_rules(self):
        with self.assertRaises(ValueError):
            billing.checkout(ME, "month", False)
        with mock.patch.object(billing, "_call", return_value={"url": "https://checkout.stripe.com/x"}) as call:
            billing.checkout(ME, "month", True)
        data = call.call_args[0][2]
        self.assertEqual((data["mode"], data["line_items[0][price_data][unit_amount]"], data["metadata[sub]"]), ("subscription", 500, "1"))
        self.assertEqual(data["managed_payments[enabled]"], "true")   # Stripe is the seller and handles the taxes
        self.assertNotIn("automatic_tax[enabled]", data)
        self.assertFalse([k for k in data if k.startswith("custom_text")])   # Managed Payments refuses it
        self.assertEqual(data["branding_settings[display_name]"], "FNCS Lab")

    def test_checkout_survives_rejected_styling(self):
        self.kv["stripe_hook:test"] = {"events": list(billing.EVENTS)}   # the webhook is already up to date
        sent = []

        def stripe(method, path, data=None):
            sent.append(data)
            if "branding_settings[display_name]" in data:
                raise ValueError("no")
            return {"url": "https://checkout.stripe.com/x"}
        with mock.patch.object(billing, "_call", stripe):
            self.assertTrue(billing.checkout(ME, "life", True))
        self.assertEqual(len(sent), 2)
        self.assertEqual(sent[1]["managed_payments[enabled]"], "true")

    def test_live_checkout_uses_the_listed_price_or_builds_one(self):
        sent, refuse = [], []

        def stripe(method, path, data=None):
            sent.append(data)
            if refuse and "line_items[0][price]" in data:
                raise ValueError("no such price")
            return {"url": "https://checkout.stripe.com/x"}
        with mock.patch.dict(os.environ, {"STRIPE_SECRET_KEY": "sk_live_x"}), mock.patch.object(billing, "_call", stripe):
            billing.checkout(ME, "life", True)
            self.assertEqual(sent[-1]["line_items[0][price]"], billing.PRICE_IDS["live"]["life"])
            self.assertNotIn("line_items[0][price_data][unit_amount]", sent[-1])
            refuse.append(True)
            self.assertTrue(billing.checkout(ME, "life", True))
        self.assertEqual(sent[-1]["line_items[0][price_data][unit_amount]"], 5000)
        self.assertNotIn("line_items[0][price]", sent[-1])
        self.assertEqual(paywall.PRICES, {"month": 500, "life": 5000})   # the listed prices were made with these

    def test_cannot_switch_on_without_stripe(self):
        with mock.patch.dict(os.environ, {"STRIPE_SECRET_KEY": ""}):
            with self.assertRaises(ValueError):
                billing.admin_set(on=True)

    def test_switching_on_creates_the_webhook_once(self):
        calls = []

        def stripe(method, path, data=None):
            calls.append(method)
            return {"data": []} if method == "GET" else {"id": "we_1", "secret": "whsec_new"}
        with mock.patch.dict(os.environ, {"STRIPE_WEBHOOK_SECRET": ""}), mock.patch.object(billing, "_call", stripe):
            with self.assertRaises(ValueError):
                billing.checkout(ME, "life", True)   # no webhook yet: never take money
            out = billing.admin_set(on=True)
            billing.admin_set(on=True)
            self.assertEqual(calls, ["GET", "POST"])
            self.assertTrue(out["webhook"])
            self.assertNotIn("whsec_new", json.dumps(out))

    def test_ticket_carries_the_end(self):
        t = droplab.ticket(ME, end=123)
        import base64
        body = t.split(".")[0]
        self.assertEqual(json.loads(base64.urlsafe_b64decode(body + "=="))["end"], 123)


if __name__ == "__main__":
    unittest.main()
