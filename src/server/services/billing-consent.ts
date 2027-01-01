import { sql } from "drizzle-orm";
import type { Actor } from "../actor";
import { audit } from "../audit";
import type { DbOrTx } from "../db";
import type { purchases } from "../db/schema";

export async function billingConsent(tx: DbOrTx, actor: Actor, sale: typeof purchases.$inferSelect, phone = "") {
  if (!phone && !sale.imei1) return;
  const result = await tx.execute(sql`
    WITH proof AS (
      SELECT c.id, c.mobile, d.details->'marketing' AS evidence
      FROM customers c LEFT JOIN irongmara_drafts d
        ON NOT d.discarded AND d.details->>'imei'=${sale.imei1}
        AND d.details->>'date'=${sale.purchaseDate}
        AND d.details->>'mobile'=c.mobile
        AND (d.details->>'customerId' IS NULL OR d.details->>'customerId'=c.id::text)
      WHERE c.id=${sale.customerId}
    )
    UPDATE customers c SET offers_opt_in=true, offers_opt_in_at=now(),
      offers_opt_in_source=CASE WHEN ${phone}<>'' THEN 'Billing: explicit WhatsApp greetings and offers'
        ELSE 'Matched bill: explicit WhatsApp greetings and offers' END
    FROM proof p WHERE c.id=p.id AND c.mobile=p.mobile AND c.archived_at IS NULL
      AND NOT c.offers_opt_in AND c.opted_out_at IS NULL AND c.offers_withdrawn_at IS NULL
      AND NOT EXISTS (SELECT FROM inbound_events i WHERE i.is_opt_out AND (i.from_mobile=c.mobile OR i.customer_id=c.id))
      AND ((${phone}<>'' AND c.mobile=${phone}) OR
        (${phone}='' AND p.evidence->>'agreed'='true' AND p.evidence->>'actor' IS NOT NULL AND p.evidence->>'at' IS NOT NULL))
    RETURNING c.id,p.evidence,c.offers_opt_in_source AS source`);
  const proof = result.rows[0];
  if (proof) await audit(tx,actor,{action:"customer.updated",entity:"customer",entityId:sale.customerId,
    customerId:sale.customerId,after:{offersOptIn:true,offersOptInSource:proof.source,purchaseId:sale.id,
      recorded:phone ? actor.id : proof.evidence}});
}
