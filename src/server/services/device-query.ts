// An ambiguous dual-SIM line is not two available phones. Always check both sale slots.
export const query=`WITH lots AS (
 SELECT code.imei, i->>'name' model,v.voucher_no,v.voucher_date,v.voucher_date<s.start_date AS earlier,
 CASE WHEN jsonb_array_length(i->'imeis')=(i->>'quantity')::numeric THEN 1 ELSE 0 END units
 FROM tally_supplier_vouchers v JOIN tally_sources s ON s.id=v.source_id
 CROSS JOIN LATERAL jsonb_array_elements(v.items) i
 CROSS JOIN LATERAL jsonb_array_elements_text(i->'imeis') code(imei)
 WHERE v.status='saved' AND s.token_hash IS NOT NULL AND upper(trim(s.company))='MOBILE GHAR'
 ), devices AS (
 SELECT imei,bool_or(earlier) earlier,min(model) model,min(units) units,count(*)::int "sourceCount",
 string_agg(DISTINCT voucher_no,', ') invoice,min(voucher_date)::text AS day
 FROM lots GROUP BY imei), observed AS (
 SELECT d.*,p.bill_no bill, (p.id IS NOT NULL AND p.archived_at IS NULL) sold,
 m.destination AS last,coalesce(m.revision,0) revision,
 EXISTS(SELECT 1 FROM device_moves x WHERE x.imei=d.imei AND x.action='Return' AND x.created_at>=p.archived_at) returned
 FROM devices d LEFT JOIN purchase_imeis pi ON pi.imei=d.imei LEFT JOIN purchases p ON p.id=pi.purchase_id
 LEFT JOIN LATERAL (SELECT revision,destination FROM device_moves WHERE imei=d.imei ORDER BY revision DESC LIMIT 1) m ON true
 ), balances AS (
 SELECT i->>'name' model,(i->>'qty')::numeric qty FROM tally_stock b
 JOIN tally_sources s ON s.id=b.source_id LEFT JOIN tally_stock_health h ON h.source_id=s.id
 CROSS JOIN LATERAL jsonb_array_elements(b.items) i
 WHERE s.token_hash IS NOT NULL AND upper(trim(s.company))='MOBILE GHAR'
 AND b.as_of=(now() AT TIME ZONE 'Asia/Kolkata')::date AND (h.checked_at IS NULL OR h.checked_at<=b.synced_at)
 ), counted AS (
 SELECT o.*,count(*) FILTER(WHERE NOT sold AND last IS DISTINCT FROM 'Removed') OVER(PARTITION BY o.model) AS devices FROM observed o
 )
 SELECT c.*,b.qty::text AS quantity,(b.qty IS NULL OR b.qty<>c.devices) AS mismatch
 FROM counted c LEFT JOIN balances b ON b.model=c.model
 WHERE ($1::text IS NULL OR c.imei=$1) ORDER BY c.day DESC,c.imei`;
