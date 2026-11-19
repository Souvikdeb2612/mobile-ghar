# Mobile Ghar client setup

Recorded on 19 November 2026 for the developer continuing setup remotely. Account details come from the client's dashboards, the sender number from Souvik, and the SSH result from a login test on Souvik's Mac.

## Gupshup and WhatsApp

| Item | Recorded value |
| --- | --- |
| Provider and account | Gupshup self-serve, client-owned. The dashboard showed **Live**. |
| App name (`GUPSHUP_APP_NAME`) | `mobileGhar` (case-sensitive) |
| App ID | `d4da8967-109a-48f7-974c-32b7bc249c26` |
| WhatsApp Business Account ID | `1578105296972363` |
| Gupshup customer ID for support | `4000390264` |
| Template namespace | `17e8bb38_a4fe_42e8_bc43_6a57116e41b6` |
| Shop WhatsApp sender (`GUPSHUP_SOURCE_NUMBER`) | `+918721043024`. Souvik supplied `8721043024`; country code `+91` inferred from the shop's location in India. Verify the sender on the first test delivery. |
| API key (`GUPSHUP_API_KEY`) | Saved in Souvik's password manager. Retrieve it there when configuring the server. |
| Messaging limit shown during setup | 250 customers per 24 hours. Check the current dashboard limit before a campaign. |

Both templates were **Pending** in the last dashboard screenshot. The example phone model and dates used for review are sample values.

| Template | Category and language | Parameters in order |
| --- | --- | --- |
| `emi_reminder` | Utility, English | Customer name, EMI amount, phone model, lender, due date |
| `new_model_offer` | Marketing, Bengali | Customer name, phone model, offer end date. “No Cost EMI” and “Zero Down Payment” are fixed text. |

After approval, retrieve the Gupshup template ID for each language using the app ID and saved API key. Enter those IDs in **Mobile Ghar → Settings → Templates**. [Gupshup template list API](https://docs.gupshup.io/reference/get-all-templates-for-an-app)

## Deployment on 19 November 2026

| Item | Verified state |
| --- | --- |
| Vultr | Delhi NCR, Ubuntu 24.04 LTS x64, 1 vCPU, 1 GB RAM, 25 GB SSD. The existing plan showed $5/month plus $1/month for automatic backups. |
| Server access | `ssh root@139.84.162.24` from Souvik's Mac using its SSH key. |
| Application | Running on the existing VPS using `mobile-ghar:sha-d0625d8`, built from the application commit that passed CI. Postgres and the background worker started successfully. |
| Owner account | Username `owner`. The initial password is in `/root/mobile-ghar-owner-initial-password` on the server, readable by root. Bootstrap password removed from the app environment. |
| Checks passed | Database health, owner sign-in, dashboard, customers, EMIs, offer creation screen, template settings, staff settings, and inbound callback token validation. |
| Backups | Nightly 02:30 Asia/Kolkata, 30-day retention on existing server disk under `/var/backups/mobile-ghar`. A database dump and scratch restore passed. Vultr automatic backups showed enabled in the client's dashboard. |
| Public hostname | `mobileghar.aestheria.xyz` configured in the app and Caddy. Public DNS and trusted HTTPS pending at the time of this handoff update. |
| Client's own domain | `mobilegharsil.in` is optional. GoDaddy showed pending owner KYC on the client's account. |
| Messaging | English reminder and Bengali offer registered locally as inactive drafts. The promotion's new model and end date are entered for each campaign. No outbound recipients configured. |

## Finish the handoff

1. In GoDaddy DNS for **aestheria.xyz**, save an A record with name `mobileghar`, value `139.84.162.24`, and default TTL. Once it resolves, verify `https://mobileghar.aestheria.xyz/api/health` returns `{"ok":true}` with a trusted certificate.
2. To copy the owner's initial password to the Mac clipboard, run `ssh root@139.84.162.24 'cat /root/mobile-ghar-owner-initial-password' | pbcopy`. Share it privately. The owner can change it in **Settings → Users**.
3. Retrieve the Gupshup API key from Souvik's password manager. To stage it privately from a terminal, run `ssh -t root@139.84.162.24 'umask 077; systemd-ask-password "Mobile Ghar Gupshup API key" > /root/mobile-ghar-gupshup-api-key'`. The key stays out of shell history and Git. The operator can use it to look up approved template IDs and configure `GUPSHUP_API_KEY` on the server.
4. After DNS and HTTPS work, configure **mobileGhar → Webhooks** for incoming messages and delivery updates. To copy the callback URL privately on the Mac, run the command below. The URL contains a secret.

   ```sh
   ssh root@139.84.162.24 'docker exec mobile-ghar-app-1 printenv APP_URL GUPSHUP_WEBHOOK_TOKEN' | awk 'NR == 1 {url=$0} NR == 2 {printf "%s/api/whatsapp/gupshup/%s", url, $0}' | pbcopy
   ```

5. Souvik requested approval before anything that adds to the client's bill. Obtain approval for a specific paid WhatsApp test before adding a recipient. Confirm a delivery receipt and incoming reply before enabling customer sends. Paid storage and infrastructure upgrades also require approval.
