CREATE TABLE device_moves (
 id uuid PRIMARY KEY, imei text NOT NULL CHECK (imei ~ '^[0-9]{15}$'),
 revision integer NOT NULL CHECK(revision>0), UNIQUE(imei,revision),
 destination text NOT NULL CHECK(destination IN ('Silchar','Irongmara','Removed')),
 action text NOT NULL CHECK(action IN ('Transfer','Adjust out','Restore','Return')),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 250),
 actor text NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE meta_delivery_receipts (
 message_hash bytea PRIMARY KEY,
 status text NOT NULL CHECK(status IN ('sent','delivered','read','failed')),
 precedence integer NOT NULL,
 event_at timestamptz NOT NULL,
 failure_code integer
);