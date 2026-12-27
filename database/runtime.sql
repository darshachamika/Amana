-- Execute as owner after creating a dedicated, non-owner amana_runtime role.
GRANT USAGE ON SCHEMA amana TO amana_runtime;
GRANT SELECT ON ALL TABLES IN SCHEMA amana TO amana_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA amana TO amana_runtime;
GRANT INSERT ON amana.staff,amana.sessions,amana.timeline,amana.checklist_rules,amana.policies,amana.policy_periods,amana.policy_reference_versions,amana.claims,amana.checklist,amana.uploads,amana.verifications,amana.estimates,amana.line_items,amana.reviews,amana.decisions,amana.audit_events TO amana_runtime;
GRANT UPDATE ON amana.policies,amana.claims TO amana_runtime;
GRANT UPDATE(enabled) ON amana.staff TO amana_runtime;
GRANT UPDATE(is_current) ON amana.policy_reference_versions,amana.policy_periods TO amana_runtime;
GRANT DELETE ON amana.sessions TO amana_runtime;
