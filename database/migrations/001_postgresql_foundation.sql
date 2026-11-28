-- PostgreSQL foundation for the Amana Motor Workflow prototype.
-- Run in the local amana database. The seed uses synthetic data.
BEGIN;

CREATE SCHEMA IF NOT EXISTS amana;

CREATE TABLE IF NOT EXISTS amana.policies (
    id text PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS amana.policy_periods (
    policy_id text REFERENCES amana.policies(id),
    id text,
    is_current boolean NOT NULL DEFAULT true,
    PRIMARY KEY (policy_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS policy_periods_one_current
    ON amana.policy_periods (policy_id) WHERE is_current;

CREATE TABLE IF NOT EXISTS amana.policy_reference_versions (
    policy_id text REFERENCES amana.policies(id),
    id text,
    reference text NOT NULL CHECK (reference ~ '^[A-Z0-9-]{3,40}$'),
    is_current boolean NOT NULL DEFAULT true,
    PRIMARY KEY (policy_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS policy_references_one_current
    ON amana.policy_reference_versions (policy_id) WHERE is_current;

CREATE UNIQUE INDEX IF NOT EXISTS policy_references_unique_current
    ON amana.policy_reference_versions (reference) WHERE is_current;

CREATE SEQUENCE IF NOT EXISTS amana.claim_number_seq;

CREATE TABLE IF NOT EXISTS amana.claims (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    claim_number bigint NOT NULL UNIQUE DEFAULT nextval('amana.claim_number_seq'),
    policy_id text NOT NULL,
    policy_period_id text NOT NULL,
    reference_version_id text NOT NULL,
    registration_key text NOT NULL UNIQUE CHECK (btrim(registration_key) <> ''),
    incident_date date NOT NULL,
    incident_description text NOT NULL CHECK (btrim(incident_description) <> ''),
    assigned_officer_id text,
    stage text NOT NULL DEFAULT 'awaiting_documents'
        CHECK (stage IN ('awaiting_documents', 'ready_for_estimate', 'under_review', 'decision_recorded')),
    pending_reason text,
    next_follow_up date,
    registered_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (policy_id, policy_period_id) REFERENCES amana.policy_periods (policy_id, id),
    FOREIGN KEY (policy_id, reference_version_id) REFERENCES amana.policy_reference_versions (policy_id, id)
);

ALTER SEQUENCE amana.claim_number_seq OWNED BY amana.claims.claim_number;

CREATE TABLE IF NOT EXISTS amana.audit_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    table_name text NOT NULL,
    operation text NOT NULL CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
    record_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE OR REPLACE FUNCTION amana.audit_claim_write()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        INSERT INTO amana.audit_events (table_name, operation, record_id)
        VALUES (TG_TABLE_NAME, TG_OP, OLD.id);
        RETURN OLD;
    END IF;

    INSERT INTO amana.audit_events (table_name, operation, record_id)
    VALUES (TG_TABLE_NAME, TG_OP, NEW.id);
    RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER claims_audit
    AFTER INSERT OR UPDATE OR DELETE ON amana.claims
    FOR EACH ROW EXECUTE FUNCTION amana.audit_claim_write();

CREATE OR REPLACE VIEW amana.policy_lookup AS
SELECT p.id, r.reference, pp.id AS "policyPeriodId", r.id AS "referenceVersionId"
FROM amana.policies p
JOIN amana.policy_periods pp ON pp.policy_id = p.id AND pp.is_current
JOIN amana.policy_reference_versions r ON r.policy_id = p.id AND r.is_current;

CREATE OR REPLACE VIEW amana.staff_work_queue AS
SELECT c.id,
       'CLM-' || lpad(c.claim_number::text, greatest(5, length(c.claim_number::text)), '0') AS "claimNumber",
       r.reference AS "policyReference",
       c.stage,
       c.assigned_officer_id AS "assignedOfficer",
       c.pending_reason AS "pendingReason",
       c.next_follow_up AS "nextFollowUp"
FROM amana.claims c
JOIN amana.policy_reference_versions r
  ON r.policy_id = c.policy_id AND r.id = c.reference_version_id;

INSERT INTO amana.policies (id) VALUES ('demo-policy')
ON CONFLICT (id) DO NOTHING;

INSERT INTO amana.policy_periods (policy_id, id)
VALUES ('demo-policy', 'demo-period')
ON CONFLICT (policy_id, id) DO NOTHING;

INSERT INTO amana.policy_reference_versions (policy_id, id, reference)
VALUES ('demo-policy', 'demo-reference-v1', 'DEMO-MOTOR-001')
ON CONFLICT (policy_id, id) DO NOTHING;

COMMIT;
