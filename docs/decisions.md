# Decisions

Add new entries at the bottom, giving the date, the decision and the reason.

---

**2026-11-03: Phase 1 scope is the approved one-page proposal (`docs/proposal.pdf`).**
That covers the dashboard, customer CRM, WhatsApp reminders and offers, rewards, the activity log, access and handover. The price is ₹40,000:
- ₹15,000 advance;
- ₹15,000 on the first working demo;
- ₹10,000 after go-live and staff training.

Handover is four weeks out, by the end of November 2026. Live testing and training happen after that. Free bug fixing runs for 15 days after go-live.
*Why:* The client's original brief describes a much larger system. Phase 1 covers what fits the budget and the timeline.

**2026-11-03: No live TallyPrime sync. Data comes in through imports of Tally exports and Excel files, and we never write to Tally.**
*Why:*
- TallyPrime is a Windows desktop app. It can only be read over its local XML/HTTP interface while it's running with the company open.
- The client has 13 company data sets, and it isn't confirmed which fields they hold.
- Imports are safer, cheaper and enough for Phase 1. A live sync can be quoted later.

**2026-11-03: WhatsApp uses the official Cloud API directly with Meta (no BSP), on the shop's existing number via coexistence.**
*Why:* There's no monthly platform fee, and the shop keeps using the WhatsApp Business app for chats. Unofficial automation risks a ban on the shop's main number.

**2026-11-03: Paid WhatsApp is used for EMI reminders and small targeted offers only. Offers meant for everyone go out free on a WhatsApp Channel, posted by hand, and possibly by SMS later as an add-on.**
*Why:* A marketing message costs ₹0.8631 plus GST, about ₹1.02, so one offer to 30,000 customers would cost about ₹30,500. EMI reminders are utility messages at about ₹0.14 each.

**2026-11-03: Offers show recipients and estimated cost before sending, and a monthly spending cap blocks overspending. EMI reminders are never blocked by the cap.**
*Why:* The client was worried about WhatsApp costs. Confirm with Souvik whether this was promised to the client in writing (SPEC §9, question 13).

**2026-11-04: Hosting is a DigitalOcean droplet in Singapore (SGP1) with daily backups, plus a nightly off-site database dump. The client pays at cost, about ₹900 a month.**
*Why:* It's cheap and simple. DigitalOcean's daily backups aren't offered in the Bangalore region. An off-site copy guards against losing the DigitalOcean account.

**2026-11-04: The interface is English only. Message templates come in English, Hindi, Bengali and Assamese.**
*Why:* A multilingual interface is out of scope. Messages in the customer's own language matter more.

**2026-11-04: Source code and data belong to Mobile Ghar on full payment.**
*Why:* This is in the agreed terms. Keep the repo free of anything that shouldn't be handed to the client.
