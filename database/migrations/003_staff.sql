BEGIN;
SET LOCAL search_path=amana,public;
CREATE TABLE staff (
 login text PRIMARY KEY, digest text NOT NULL, role text NOT NULL CHECK(role IN ('admin','intake','review','supervisor')),
 enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE sessions (key text PRIMARY KEY, login text REFERENCES staff NOT NULL, expires timestamptz NOT NULL);
ALTER TABLE policies ADD vehicle text UNIQUE, ADD active boolean NOT NULL DEFAULT true, ADD balance numeric(14,2) NOT NULL DEFAULT 0 CHECK(balance>=0);
ALTER TABLE policy_periods ADD starts date, ADD ends date, ADD CHECK(ends>=starts);
ALTER TABLE claims ADD creator text REFERENCES staff, ADD revision int NOT NULL DEFAULT 0, ADD reviewer text REFERENCES staff, ADD handover timestamptz, ADD garage text, ADD assessor text;
CREATE TABLE checklist_rules (version int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, names text[] NOT NULL);
INSERT INTO checklist_rules(names) VALUES(ARRAY['Incident statement','Vehicle record','Damage report']);
CREATE TABLE checklist(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),claim uuid NOT NULL REFERENCES claims,rule int REFERENCES checklist_rules, name text NOT NULL,UNIQUE(claim,name));
CREATE TABLE uploads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),item uuid NOT NULL REFERENCES checklist,version int NOT NULL,filename text NOT NULL,author text NOT NULL REFERENCES staff,created timestamptz DEFAULT now(),UNIQUE(item,version));
CREATE TABLE verifications(upload uuid PRIMARY KEY REFERENCES uploads,actor text NOT NULL REFERENCES staff,accepted boolean NOT NULL,note text NOT NULL,created timestamptz DEFAULT now());
CREATE TABLE estimates(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),claim uuid NOT NULL REFERENCES claims,version int NOT NULL,author text NOT NULL REFERENCES staff,tax numeric(5,2) CHECK(tax BETWEEN 0 AND 100),created timestamptz DEFAULT now(),UNIQUE(claim,version));
CREATE TABLE line_items(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,estimate uuid NOT NULL REFERENCES estimates,description text NOT NULL,qty integer NOT NULL CHECK(qty>0),price numeric(14,2) NOT NULL CHECK(price>=0));
CREATE TABLE reviews(estimate uuid PRIMARY KEY REFERENCES estimates,actor text NOT NULL REFERENCES staff,note text NOT NULL,created timestamptz DEFAULT now());
CREATE TABLE decisions(estimate uuid PRIMARY KEY REFERENCES reviews,actor text NOT NULL REFERENCES staff,outcome text NOT NULL CHECK(outcome IN ('approved','rejected','changes_requested')),note text NOT NULL,created timestamptz DEFAULT now());
CREATE TABLE timeline(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,actor text NOT NULL REFERENCES staff,subject text NOT NULL,action text NOT NULL,note text NOT NULL,created timestamptz DEFAULT clock_timestamp());
CREATE FUNCTION amana.retain() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'History is append only'; END $$;
DO $$ DECLARE rel text; BEGIN FOREACH rel IN ARRAY ARRAY['timeline','audit_events','uploads','verifications','estimates','line_items','decisions','reviews','checklist','checklist_rules'] LOOP
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON amana.%I FOR EACH ROW EXECUTE FUNCTION amana.retain()',rel);
END LOOP;END $$;
CREATE VIEW document_status AS SELECT k.*,u.id upload,u.version,u.filename,u.author,v.accepted,v.note FROM checklist k LEFT JOIN LATERAL (SELECT * FROM uploads WHERE item=k.id ORDER BY version DESC LIMIT 1) u ON true LEFT JOIN verifications v ON v.upload=u.id;
CREATE VIEW workload AS SELECT assigned_officer_id,stage,count(*) AS files FROM claims GROUP BY 1,2;
CREATE VIEW renewal_queue AS SELECT l.*,p.vehicle,p.active,p.balance,d.starts::text,d.ends::text,
(SELECT count(*)::int FROM claims c WHERE c.policy_id=p.id AND c.handover IS NULL) outstanding
FROM policy_lookup l JOIN policies p USING(id) JOIN policy_periods d ON d.policy_id=p.id AND d.is_current WHERE p.vehicle IS NOT NULL;
CREATE INDEX claims_stage ON claims(stage,registered_at);
CREATE INDEX history_subject ON timeline(subject,id);
CREATE INDEX claims_policy ON claims(policy_id) WHERE handover IS NULL;
COMMIT;
