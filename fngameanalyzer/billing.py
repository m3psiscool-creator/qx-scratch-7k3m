"""Stripe: Checkout for Pro (monthly or one-time) and the webhook.

Sales go through Stripe Managed Payments: Link (a Stripe company) is the seller of record, so it adds, files and pays
every sales tax and VAT, sends the receipts and handles payment questions and disputes. It must be activated in the
Stripe Dashboard (Settings, Managed Payments) and each product needs an eligible tax code; until then Stripe refuses
the checkout and the reason shows on /admin.

Needs the Vercel env var STRIPE_SECRET_KEY (typed into Vercel by the owner). The webhook's signing secret comes from
STRIPE_WEBHOOK_SECRET if set; otherwise switching paid plans on creates the webhook in Stripe and keeps the secret in
the database (one per test/live mode, never sent to a browser). Card details only ever go to Stripe's own page. Access is granted by the signed webhook, never by what a browser says."""
import hashlib
import hmac
import json
import os
import time

import requests

from . import paywall, referral, storage

API = "https://api.stripe.com/v1/"
VERSION = "2026-04-22.dahlia"   # pinned: Managed Payments and branding_settings need it, and answers keep one shape
SITE = "https://fncslab.com/"
ICON = SITE + "brand/icon.png"
# how Stripe's pages look: the site's dark theme (tokens at the top of web/style.css)
LOOK = {"branding_settings[display_name]": "FNCS Lab",
        "branding_settings[logo][type]": "url", "branding_settings[logo][url]": SITE + "brand/logo-dark.png",
        "branding_settings[icon][type]": "url", "branding_settings[icon][url]": ICON,
        "branding_settings[background_color]": "#0b0d14", "branding_settings[button_color]": "#7c6cff",
        "branding_settings[font_family]": "inter", "branding_settings[border_style]": "rounded"}
EVENTS = ("checkout.session.completed", "checkout.session.async_payment_succeeded", "customer.subscription.updated",
          "customer.subscription.deleted", "invoice.paid", "charge.refunded", "charge.dispute.created")
TAX_CODE = "txcd_10103000"   # software as a service, personal use
GRACE = 86400
# The products in the Stripe account (made 27 Nov 2026); their amounts must equal paywall.PRICES. A mode without an
# entry (test keys) sells with a price described in the request.
PRICE_IDS = {"live": {"month": "price_1UgdVFBjvEEArfsM85MuyXeU", "life": "price_1UgdVGBjvEEArfsMpJWskARb"}}


def _key():
    return os.environ.get("STRIPE_SECRET_KEY", "").strip()


def _hook_secret():
    return os.environ.get("STRIPE_WEBHOOK_SECRET", "").strip() or (storage.kv_get(_hook_name()) or {}).get("secret", "")


def _hook_name():
    return "stripe_hook:" + str(mode())


def configured():
    return bool(_key() and _hook_secret())


def mode():
    return "live" if "_live_" in _key() else "test" if _key() else None


def _call(method, path, data=None):
    if not _key():
        raise ValueError("Payments are not set up yet.")
    try:
        r = requests.request(method, API + path, auth=(_key(), ""), timeout=15, headers={"Stripe-Version": VERSION},
                             **({"params": data} if method == "GET" else {"data": data}))
        body = r.json()
    except Exception:
        raise ValueError("Could not reach the payment service. Try again.")
    if r.status_code >= 400:
        err = (body.get("error") or {}).get("message", "unknown error")
        storage.kv_set("stripe_error", {"at": int(time.time()), "path": path, "message": err[:300]})   # shown on /admin only
        raise ValueError("The payment service refused the request. The owner can see why on the admin page.")
    return body


def _session(data):
    """A Checkout page in the site's look. If Stripe rejects the styling, sell with the plain page rather than not at all
    (the reason stays visible on /admin). Managed Payments is never dropped: without it we would be the seller and owe
    the taxes ourselves."""
    try:
        return _call("POST", "checkout/sessions", {**data, **LOOK})["url"]
    except ValueError:
        return _call("POST", "checkout/sessions", data)["url"]


def connect_webhook():
    """Tell Stripe where to report payments, and keep the secret it signs them with."""
    if _hook_secret():
        return
    url = SITE + "api/stripe/webhook"
    if any(h.get("url") == url for h in _call("GET", "webhook_endpoints", {"limit": 100}).get("data", [])):
        raise ValueError("Stripe already has a webhook for this site, but its secret is not known here. "
                         "Delete it in Stripe (Developers, Webhooks), then switch on again.")
    made = _call("POST", "webhook_endpoints", {"url": url, "description": "FNCS Lab",
                                               **{f"enabled_events[{i}]": e for i, e in enumerate(EVENTS)}})
    storage.kv_set(_hook_name(), {"secret": made["secret"], "id": made["id"], "events": list(EVENTS)})


def sync_webhook():
    """A webhook made earlier must also report events added since (invoice.paid pays referral rewards)."""
    name = _hook_name()
    kept = storage.kv_get(name) or {}
    if kept.get("events") == list(EVENTS):
        return
    hook = kept.get("id") or next((h["id"] for h in _call("GET", "webhook_endpoints", {"limit": 100}).get("data", [])
                                   if h.get("url") == SITE + "api/stripe/webhook"), None)
    if not hook:
        return
    _call("POST", "webhook_endpoints/" + hook, {f"enabled_events[{i}]": e for i, e in enumerate(EVENTS)})
    storage.kv_set(name, {**kept, "id": hook, "events": list(EVENTS)})


def _price(data, plan):
    p = "line_items[0][price_data]"
    data.update({"line_items[0][quantity]": 1, p + "[product_data][images][0]": ICON,
                 p + "[product_data][description]": "Every prediction, strategy plan and rotation match, Dropspots and Droplab. "
                 + ("Renews monthly until cancelled." if plan == "month" else "One payment, for as long as FNCS Lab runs."), p + "[currency]": "usd", p + "[unit_amount]": paywall.PRICES[plan],
                 p + "[product_data][name]": "FNCS Lab Pro, " + ("monthly" if plan == "month" else "one-time lifetime"),
                 p + "[product_data][tax_code]": TAX_CODE, p + "[tax_behavior]": "exclusive"})
    if plan == "month":
        data[p + "[recurring][interval]"] = "month"


def checkout(user, plan, agreed):
    """A Stripe Checkout page for one plan; returns its address."""
    if plan not in paywall.PRICES:
        raise ValueError("Pick a plan.")
    if not agreed:
        raise ValueError("Tick the box to agree to the Terms first.")
    if not (paywall.on() and configured()):   # without the webhook a payment would never grant access
        raise ValueError("Payments are not open yet.")
    rec = paywall.account(user["sub"])
    pro = rec.get("pro") or {}
    if rec.get("blocked"):
        raise ValueError("This account cannot buy Pro. Contact the owner.")
    if pro.get("kind") == "life" or (plan == "month" and paywall._paid(rec)):
        raise ValueError("This account already has that.")
    paywall.update(user["sub"], lambda r: r.update(agreed={"at": int(time.time()), "plan": plan}))
    try:
        sync_webhook()
    except Exception:
        pass   # the reason shows on /admin; a sale is not held up for it
    meta = {"metadata[sub]": user["sub"], "metadata[plan]": plan}
    data = {"mode": "subscription" if plan == "month" else "payment", "client_reference_id": user["sub"],
            "success_url": SITE + "#/plans/thanks", "cancel_url": SITE + "#/plans",
            "managed_payments[enabled]": "true",
            **meta}
    if pro.get("customer"):
        data["customer"] = pro["customer"]
    elif user.get("email"):
        data["customer_email"] = user["email"]
    if plan == "month":
        data["subscription_data[metadata][sub]"] = user["sub"]
        data["subscription_data[description]"] = "FNCS Lab Pro, monthly"
    else:
        data["payment_intent_data[description]"] = "FNCS Lab Pro, lifetime"
        if not pro.get("customer"):
            data["customer_creation"] = "always"
    listed = PRICE_IDS.get(mode(), {}).get(plan)
    if listed:
        try:
            return _session({**data, "line_items[0][quantity]": 1, "line_items[0][price]": listed})
        except ValueError:
            pass   # the price was archived or this key may not use it: sell with the price built here
    _price(data, plan)
    return _session(data)


def cancel(user):
    """Stop renewing: access stays until the end of the paid month."""
    pro = paywall.account(user["sub"]).get("pro") or {}
    if pro.get("kind") != "month" or not pro.get("sub_id"):
        raise ValueError("There is no monthly plan to cancel.")
    _call("POST", "subscriptions/" + pro["sub_id"], {"cancel_at_period_end": "true"})

    def ending(r):
        r.get("pro", {}).update(ending=True)
        paywall.settle(r)
    paywall.update(user["sub"], ending)
    return {"ok": True}


def verify(payload, header, now=None):
    """The event, only if Stripe signed exactly these bytes in the last five minutes."""
    secret = _hook_secret()
    parts = [p.split("=", 1) for p in str(header or "").split(",") if "=" in p]
    stamp = next((v for k, v in parts if k == "t"), "")
    if not secret or not stamp.isdigit() or abs((now or time.time()) - int(stamp)) > 300:
        raise ValueError("bad signature")
    want = hmac.new(secret.encode(), stamp.encode() + b"." + payload, hashlib.sha256).hexdigest()
    if not any(k == "v1" and hmac.compare_digest(want, v) for k, v in parts):
        raise ValueError("bad signature")
    return json.loads(payload)


def _remember(customer, sub):
    if customer:
        storage.kv_set("pw:cust:" + customer, {"sub": sub})


def _sync_subscription(sub_id):
    """Read the subscription as it is now (events can arrive late or out of order) and set the access from it."""
    s = _call("GET", "subscriptions/" + sub_id)
    sub = (s.get("metadata") or {}).get("sub")
    if not sub:
        return
    items = (s.get("items") or {}).get("data") or [{}]
    end = s.get("current_period_end") or items[0].get("current_period_end") or 0
    status = s.get("status")

    def apply(rec):
        old = rec.get("pro") or {}
        if old.get("kind") == "life" or (old.get("sub_id") not in (None, sub_id) and status not in ("active", "trialing")):
            return   # a lifetime purchase, or an old subscription ending, never takes access away
        if status in ("active", "trialing"):
            until = end + GRACE
        elif status == "past_due":
            until = old.get("until", 0)   # keep what was paid for, nothing more
        else:
            until = 0
        rec["pro"] = {"kind": "month", "until": until, "sub_id": sub_id, "customer": s.get("customer"),
                      "ending": bool(s.get("cancel_at_period_end"))}
        paywall.settle(rec)
    paywall.update(sub, apply)
    _remember(s.get("customer"), sub)


def _paid_once(session, sub):
    old = (paywall.account(sub).get("pro") or {})
    paywall.update(sub, lambda r: r.update(pro={"kind": "life", "customer": session.get("customer"), "since": int(time.time())}))
    _remember(session.get("customer"), sub)
    if old.get("kind") == "month" and old.get("sub_id") and old.get("until", 0) > time.time():
        _call("POST", "subscriptions/" + old["sub_id"], {"cancel_at_period_end": "true"})   # never bill monthly after a lifetime purchase


def _block(charge_id):
    """Money taken back (refund or dispute): Pro ends."""
    ch = _call("GET", "charges/" + charge_id)
    who = storage.kv_get("pw:cust:" + str(ch.get("customer")))
    if who:
        paywall.update(who["sub"], lambda r: r.update(blocked=True))
        referral.reverse(who["sub"])


def _invoice_paid(inv):
    """Each monthly payment, the first one included, counts for whoever invited the buyer."""
    details = (inv.get("parent") or {}).get("subscription_details") or {}
    sub_id = details.get("subscription") or inv.get("subscription")
    if not sub_id or not inv.get("amount_paid"):
        return
    buyer = (details.get("metadata") or {}).get("sub")
    if not buyer:
        buyer = (_call("GET", "subscriptions/" + sub_id).get("metadata") or {}).get("sub")
    if buyer:
        _remember(inv.get("customer"), buyer)   # so a later refund finds the buyer, whichever event came first
        referral.paid(buyer, inv["id"], "month")


def handle(event):
    kind, o = event.get("type"), (event.get("data") or {}).get("object") or {}
    if kind in ("checkout.session.completed", "checkout.session.async_payment_succeeded"):
        sub = (o.get("metadata") or {}).get("sub")
        if not sub:
            return
        if o.get("payment_status") == "paid":
            if o.get("mode") == "subscription":
                _sync_subscription(o["subscription"])
            elif (o.get("metadata") or {}).get("plan") == "life":
                _paid_once(o, sub)
                if o.get("amount_total"):
                    referral.paid(sub, o["id"], "life")
    elif kind == "invoice.paid":
        _invoice_paid(o)
    elif kind in ("customer.subscription.updated", "customer.subscription.deleted"):
        _sync_subscription(o["id"])
    elif kind == "charge.refunded" and o.get("refunded"):
        _block(o["id"])
    elif kind == "charge.dispute.created" and o.get("charge"):
        _block(o["charge"])


def admin_status():
    s = paywall.settings()
    return {"on": bool(s.get("on")), "key": bool(_key()), "webhook": configured(), "mode": mode(),
            "last_error": storage.kv_get("stripe_error")}


def admin_set(on=None):
    if on:
        if not _key():
            raise ValueError("Add STRIPE_SECRET_KEY in Vercel and redeploy first.")
        connect_webhook()
    paywall.set_settings(on=on)
    return admin_status()
