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

## Server and domain

| Item | Recorded value |
| --- | --- |
| Vultr instance | Delhi NCR, Ubuntu 24.04 LTS x64, 1 vCPU, 1 GB RAM, 25 GB SSD. Automatic backups showed enabled. |
| Server access | `ssh root@139.84.162.24` from Souvik's Mac. Key-based login was tested successfully. |
| Client domain | `mobilegharsil.in`, registered with GoDaddy. The dashboard showed pending .in KYC. |
| Proposed app hostname | `app.mobilegharsil.in`. The A record was not visible in public DNS at last check. |
| Fallback | Use a subdomain Souvik controls. Exact hostname still to be chosen. |

## Finish remotely

1. Choose the hostname and create an A record pointing to `139.84.162.24`. If using the client's domain, the registrant must complete GoDaddy KYC. [GoDaddy .in verification](https://www.godaddy.com/en-in/help/about-in-domains-5835)
2. Set `APP_DOMAIN` to that hostname and `APP_URL` to its HTTPS URL. Configure the Gupshup values above, generate a private `GUPSHUP_WEBHOOK_TOKEN`, and deploy using the [deployment guide](deploy.md). Verify `/api/health` over HTTPS.
3. Have the client or an authorized Gupshup admin save `https://<hostname>/api/whatsapp/gupshup/<GUPSHUP_WEBHOOK_TOKEN>` under **mobileGhar → Webhooks** for incoming messages and delivery events. Share the completed URL privately. Update it if the hostname changes.
4. Keep sends in allowlist mode for the first test. Verify a delivery receipt and an incoming reply before enabling live sends.
