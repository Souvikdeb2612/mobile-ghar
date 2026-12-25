# WhatsApp: rules, limits and costs

Researched in November 2026. Meta changes prices and rules often, so check Meta's current rate card and docs before go-live. Prices in the app are admin settings for this reason.

## Setup

1. **Meta Business portfolio**, owned by Mobile Ghar. Aestheria Studio is added as a partner or developer.
2. **Business verification** in Meta Business Manager. This raises the messaging limit (see Limits) and should be started in Week 1, because it can take time.
3. **Gupshup account** (self-serve, gupshup.io), in Mobile Ghar's name, with Aestheria Studio added as a team member. Gupshup is a Meta Business Solution Provider; it passes Meta's charges on at cost and adds a small fee per message (SPEC §8). Decided 18 November 2026 (SPEC §9 question 16, `docs/decisions.md`).
4. **The shop's existing number, via coexistence.** In Gupshup, create a WhatsApp app and connect the shop's WhatsApp Business app number to it. The owner does this with the shop's phone: Facebook login with access to the Business portfolio, then a QR code scanned in the WhatsApp Business app. The shop keeps using the app to chat. Once connected, the app's broadcast lists become read-only and linked devices are signed out, so all bulk sends go through this system. A coexistence number has a fixed throughput of 20 messages a second, which is plenty here.

   Why a partner: Meta's [coexistence guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users), checked 6 November 2026, says: "You must already be a Solution Partner or Tech Provider."

   For testing before that, Meta's own test number also works: the app can send through Meta's Cloud API directly.
5. **App settings**: `WHATSAPP_PROVIDER=gupshup`, with `GUPSHUP_API_KEY` (Gupshup console, account API key), `GUPSHUP_APP_NAME` (the app's name in Gupshup) and `GUPSHUP_SOURCE_NUMBER` (the shop's number).
6. **Templates** are created in the Gupshup console, which submits them to Meta. Once approved, register each one in Settings → Templates with its **Gupshup template ID** (one per language).
7. **Callbacks**: in the Gupshup console, under the app's webhooks, add the callback URL `https://<app domain>/api/whatsapp/gupshup/<GUPSHUP_WEBHOOK_TOKEN>` for message events (sent, delivered, read, failed) and incoming messages. Gupshup doesn't sign callbacks, so the secret token in the URL is what proves a callback is Gupshup's; any other token gets 404. To change it, set a new token on the server and update the URL in Gupshup.
8. **Opt-in at Gupshup**: Gupshup refuses templates to numbers it hasn't marked as opted in (errors 1006 and 1008). The app sends only to customers who agreed, so it marks each recipient as opted in with Gupshup just before sending. That call isn't in the docs we could read; see `docs/deploy.md` section 6 for checking it on the first send.

With `WHATSAPP_PROVIDER=meta` the app instead sends through Meta's Cloud API directly (for Meta's test number): its webhook is `https://<app domain>/api/whatsapp/webhook`, each request is verified with the app secret, and Meta's subscription check is answered with the verify token.

## Message categories and prices (India)

Meta's INR rate card, effective 1 October 2026. Charged per delivered message.

| Category | Used for | Price per message | With 18% GST |
| --- | --- | --- | --- |
| Utility | EMI reminders | ₹0.115 | ≈ ₹0.14 |
| Marketing | Offers, launches, festive messages, any promotion | ₹0.8631 | ≈ ₹1.02 |
| Authentication | OTPs (not used) | ₹0.115 | ≈ ₹0.14 |
| Service | Replies within 24 hours of a customer's message | First 1,000 a month per number free, then ₹0.115 | ≈ ₹0.14 |

- **Category decides the price, not content type.** An image, video or link costs the same as text in the same category.
- **No bulk discount on marketing.** Every marketing message is charged in full.
- **Mixed templates cost more.** A utility template with any promotional content is classed and billed as marketing. Keep EMI reminders purely informational.
- **Undelivered messages aren't charged.**
- **Click-to-WhatsApp ads:** chats started from one are free for 72 hours if the shop replies within 24 hours. Not in scope, but useful later.

### Cost estimate shown before sending

```
estimated cost = recipients × category price × (1 + GST rate)
```

Read prices and the GST rate from settings. Spend so far this month uses actual delivered counts once statuses arrive, and estimates until then.

### Reference figures

| Scenario | Monthly cost (incl. GST) |
| --- | --- |
| 300 EMI reminders | ≈ ₹40 |
| 30,000 EMI reminders | ≈ ₹4,070 |
| One offer to 200 selected customers | ≈ ₹200 |
| One offer to all 30,000 customers | ≈ ₹30,500 (which is why this isn't the plan) |

## Templates

- Messages the business starts must use a template approved in WhatsApp Manager. Free-form text is only allowed inside a 24-hour service window, and those replies happen in the WhatsApp Business app.
- Each template is needed in English, Hindi, Bengali and Assamese. Each customer gets their own language, falling back to English.
- **Assamese isn't one of Meta's template languages** (checked November 2026; Bengali is, as `bn`). Submit the Assamese text as its own template, for example `emi_reminder_as` under Bengali, and register it in the app with the language Assamese. If Meta rejects that, Assamese customers get English (SPEC §9 question 14).
- Templates can have an image or video header, variables and buttons (e.g. a link to a YouTube video).

**Draft EMI reminder (utility).** Final wording is agreed in Week 1 and checked against the lenders' rules:

> Hi {{1}}, this is a reminder from Mobile Ghar that the EMI of ₹{{2}} for your {{3}} with {{4}} is due on {{5}}. Thank you.

It's an informational reminder from the dealer, not a collection notice. It contains no offers.

**Draft offer (marketing):**

> Hi {{1}}, the new {{2}} is now at Mobile Ghar, Ambikapatty. Show this message at the counter for {{3}}. Reply STOP to stop offers.
> Header: image. Button: "Watch video" (link).

Note on the wording: an opt-out keyword stops *all* messages, EMI reminders included (SPEC §3.4), so "Reply STOP to stop all messages from Mobile Ghar" describes it more accurately than "stop offers". Agree the wording in Week 1.

## Limits

- **Messaging limit**: the number of different customers the business can *start* conversations with in 24 hours. It applies to the whole Meta Business portfolio.
  - **New and unverified**: 250 a day.
  - **After business verification**: 2,000 a day.
  - **Higher tiers**: 10,000, 100,000 and unlimited, unlocked by sustained quality and volume. Meta reviews upgrades every few hours.
- **Throughput**: the default is about 80 messages per second per number, which is far above our needs.
- **Pacing**: the send queue must stay under the daily limit in settings and send reminders before offers. With many EMIs due on the same date, reminders start a few days early.
- **Quality**: blocks and spam reports lower the quality rating, which can cut the limit. Only message customers who agreed, and honour opt-outs at once.
- **Marketing frequency**: Meta also caps how many marketing messages each person receives. Messages blocked by this cap aren't delivered or charged.

## Opt-in and opt-out

- **Offers** need opt-in, recorded with date and source (counter, a "YES" reply, a form).
- **EMI reminders** need opt-in too: Meta's rules cover every template message, utility ones included. It's recorded with date and source on the customer form (asked at every finance sale), or imported from the shop's sheet. Only customers who agreed get reminders, and they stop if the customer opts out.
- **A name is needed too.** Customers from a Tally bill without a buyer name get no reminders or offers until their name is added, because every template starts with it.
- **Opt-out keywords** set `opted_out_at` immediately and stop every message. Defaults are `STOP` and `UNSUBSCRIBE`, plus local-language equivalents in settings.
- When Meta reports error 131050 (the person stopped marketing messages from the business inside WhatsApp), the app turns offers off for that customer and records when, so an import can't turn them back on. EMI reminders continue unless they opt out.

## Not used, and why

- **Unofficial tools** (browser extensions, WhatsApp Web scripts) break WhatsApp's terms, and accounts using them get restricted or banned. Even sending by hand to 20–30 new contacts in a short time can restrict the app.
- **WhatsApp Business app broadcasts**: lists hold at most 256 contacts and only reach people who saved the shop's number. In India there's a small free monthly allowance, then paid credits at the same marketing price. They're also read-only after coexistence.
- **WhatsApp Channel**: free and unlimited, but it has no API, no targeting and is muted by default. The shop posts offers there by hand to reach everyone for free. It's outside this app.

## Possible add-ons (not in scope)

- **SMS (DLT)**: promotional SMS costs about ₹0.12–0.30 each plus GST, after a one-time DLT registration of about ₹5,000 plus GST. Promotional SMS is limited to 9am–9pm and doesn't reach DND numbers.
- **RCS**: promotional messages cost about ₹0.25–0.30 each. Phones without RCS get an SMS instead.
- **Meta ads to a customer list**: upload a customer group as a Custom Audience and run Click-to-WhatsApp ads. Chats from the ad are free for 72 hours.
