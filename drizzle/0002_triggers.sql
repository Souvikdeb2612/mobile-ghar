-- An IMEI is unique across all purchases, in either slot (SPEC §3.2).
-- purchase_imeis has the IMEI as its primary key; this trigger keeps it in step
-- with purchases.imei1 and purchases.imei2, so a duplicate raises a unique
-- violation on purchase_imeis_pkey even under concurrent inserts.
CREATE OR REPLACE FUNCTION sync_purchase_imeis() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.imei1 IS NOT DISTINCT FROM OLD.imei1
     AND NEW.imei2 IS NOT DISTINCT FROM OLD.imei2 THEN
    RETURN NEW;
  END IF;
  DELETE FROM purchase_imeis WHERE purchase_id = NEW.id;
  IF NEW.imei1 IS NOT NULL THEN
    INSERT INTO purchase_imeis (imei, purchase_id, slot) VALUES (NEW.imei1, NEW.id, 1);
  END IF;
  IF NEW.imei2 IS NOT NULL THEN
    INSERT INTO purchase_imeis (imei, purchase_id, slot) VALUES (NEW.imei2, NEW.id, 2);
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER purchases_sync_imeis
AFTER INSERT OR UPDATE OF imei1, imei2 ON purchases
FOR EACH ROW EXECUTE FUNCTION sync_purchase_imeis();
--> statement-breakpoint

-- The activity log is append-only (SPEC §3.6): nobody can edit or delete entries.
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
END
$$;
--> statement-breakpoint
CREATE TRIGGER audit_log_no_update_delete
BEFORE UPDATE OR DELETE ON audit_log
FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER audit_log_no_truncate
BEFORE TRUNCATE ON audit_log
FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();
