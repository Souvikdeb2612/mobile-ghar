CREATE TABLE care_template_events (
 waba text NOT NULL,
 template_id text NOT NULL,
 status text NOT NULL,
 event_at bigint NOT NULL,
 PRIMARY KEY(waba,template_id)
);
