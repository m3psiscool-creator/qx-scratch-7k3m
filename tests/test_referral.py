import time
import unittest
from unittest import mock

from fngameanalyzer import billing, paywall, referral

from tests.test_paywall import DEV, DEV2, ME, NET, NET2, OTHER, Base

DAY = 86400


class Invites(Base):
    def setUp(self):
        super().setUp()
        for target in (referral.storage,):
            self.assertIs(target, paywall.storage)   # one patched store serves both modules
        self.code = referral.overview(ME, NET, DEV)["code"]

    def join(self, **kw):
        return referral.claim(OTHER, self.code, kw.get("net", NET2), kw.get("dev", DEV2))

    def test_claim_rules(self):
        with self.assertRaises(ValueError):
            referral.claim(ME, self.code, NET2, DEV2)   # own link
        with self.assertRaises(ValueError):
            self.join(dev=DEV)   # the browser it came from
        with self.assertRaises(ValueError):
            referral.claim(OTHER, "nope", NET2, DEV2)
        self.assertTrue(self.join()["counted"])
        third = {"sub": "3", "email": "c@example.com"}
        other_code = referral.overview(third, NET, "d" * 32)["code"]
        self.assertFalse(referral.claim(OTHER, other_code, NET2, DEV2)["counted"])   # first link wins

    def test_someone_who_paid_before_does_not_count(self):
        paywall.update(OTHER["sub"], lambda r: r.update(pro={"kind": "month", "until": 0}))
        self.assertFalse(self.join()["counted"])

    def test_signup_alone_earns_nothing_and_payment_gives_one_month(self):
        self.join()
        self.assertFalse(paywall.is_pro(ME))
        referral.paid(OTHER["sub"], "in_1", "month")
        referral.paid(OTHER["sub"], "in_2", "month")
        self.assertTrue(paywall.is_pro(ME))
        self.assertAlmostEqual(paywall.droplab_until(ME), time.time() + 30 * DAY, delta=5)
        self.assertEqual(referral.overview(ME, NET, DEV)["months"], 1)
        referral.reverse(OTHER["sub"])
        self.assertFalse(paywall.is_pro(ME))

    def test_months_wait_while_a_monthly_plan_renews(self):
        now = int(time.time())
        paywall.update(ME["sub"], lambda r: r.update(pro={"kind": "month", "until": now + 10 * DAY, "sub_id": "s"}))
        self.join()
        referral.paid(OTHER["sub"], "in_1", "month")
        self.assertEqual(paywall.free_status(paywall.account(ME["sub"])), {"saved_days": 30, "until": 0})

        def stop(r):
            r["pro"]["ending"] = True
            paywall.settle(r)
        paywall.update(ME["sub"], stop)
        self.assertAlmostEqual(paywall.account(ME["sub"])["free"]["until"], now + 40 * DAY, delta=5)

        def resume(r):
            r["pro"]["ending"] = False
            paywall.settle(r)
        paywall.update(ME["sub"], resume)
        self.assertEqual(paywall.free_status(paywall.account(ME["sub"]))["saved_days"], 30)

    def test_cash_needs_an_adult_and_pays_a_fifth(self):
        with self.assertRaises(ValueError):
            referral.choose(ME, "cash")
        referral.choose(ME, "cash", True)
        self.join()
        for payment in ("in_1", "in_1", "in_2"):
            referral.paid(OTHER["sub"], payment, "month")
        referral.paid(OTHER["sub"], "cs_1", "life")
        self.assertFalse(paywall.is_pro(ME))
        self.assertEqual(referral.overview(ME, NET, DEV)["cash"], {"waiting": 1200, "ready": 0, "paid": 0})
        later = time.time() + 31 * DAY
        person = referral.admin_list(later)["people"][0]
        self.assertEqual((person["ready"], person["due"]), (1200, True))
        with self.assertRaises(ValueError):
            referral.mark_paid(ME["sub"], person["ids"], 999, later)
        referral.mark_paid(ME["sub"], person["ids"], 1200, later)
        with self.assertRaises(ValueError):
            referral.mark_paid(ME["sub"], person["ids"], 1200, later)
        # a refund after paying is taken from later earnings
        referral.reverse(OTHER["sub"], int(later))
        self.assertEqual(referral.balance(self.kv["ref:acct:" + ME["sub"]], later), {"waiting": 0, "ready": -1200, "paid": 1200})

    def test_under_the_minimum_cannot_be_marked_paid(self):
        referral.choose(ME, "cash", True)
        self.join()
        referral.paid(OTHER["sub"], "in_1", "month")
        later = time.time() + 31 * DAY
        person = referral.admin_list(later)["people"][0]
        self.assertFalse(person["due"])
        with self.assertRaises(ValueError):
            referral.mark_paid(ME["sub"], person["ids"], 100, later)

    def test_webhook_payments_reach_the_inviter_and_refunds_take_them_back(self):
        referral.choose(ME, "cash", True)
        self.join()
        invoice = {"id": "in_9", "amount_paid": 535, "customer": "cus_f",
                   "parent": {"subscription_details": {"subscription": "sub_f", "metadata": {"sub": OTHER["sub"]}}}}
        billing.handle({"type": "invoice.paid", "data": {"object": invoice}})
        billing.handle({"type": "invoice.paid", "data": {"object": {**invoice, "id": "in_0", "amount_paid": 0}}})
        self.assertEqual(referral.overview(ME, NET, DEV)["cash"]["waiting"], 100)
        with mock.patch.object(billing, "_call", return_value={"customer": "cus_f"}):
            billing.handle({"type": "charge.refunded", "data": {"object": {"id": "ch_1", "refunded": True}}})
        self.assertEqual(referral.overview(ME, NET, DEV)["cash"]["waiting"], 0)

    def test_older_webhook_learns_the_new_event_once(self):
        calls = []

        def stripe(method, path, data=None):
            calls.append((method, path))
            return {"data": [{"id": "we_1", "url": billing.SITE + "api/stripe/webhook"}]}
        with mock.patch.object(billing, "_call", stripe):
            billing.sync_webhook()
            billing.sync_webhook()
        self.assertEqual(calls, [("GET", "webhook_endpoints"), ("POST", "webhook_endpoints/we_1")])


if __name__ == "__main__":
    unittest.main()
