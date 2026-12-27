BEGIN;

ALTER TABLE amana.policy_reference_versions
    ADD COLUMN IF NOT EXISTS previous_reference text,
    ADD COLUMN IF NOT EXISTS changed_at timestamptz,
    ADD COLUMN IF NOT EXISTS changed_by text;

ALTER TABLE amana.claims
    ADD COLUMN IF NOT EXISTS document_set jsonb;

COMMIT;
