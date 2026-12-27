# Database operation

Use PostgreSQL 17. As migration owner, run the four files under migrations once in number order with stop-on-error. For an existing PR #10 installation, back up and restore into a staging database first, then apply only 003 and 004. No migration deletes earlier data. Legacy rows without vehicle aliases, period dates or recorded creators are intentionally excluded from the new UI. Reconcile them separately before cutover. Never invent a creator or turn synthetic data into insurer data.

Create a separate login called amana_runtime without schema ownership or role management. Run runtime.sql as owner. Use that login for DATABASE_URL. Set a persistent private DOCUMENT_DIR outside the static root. Configure verified TLS for remote databases. Preserve the original schema owner for migrations only.

Back up PostgreSQL and private storage together with writes stopped. Restore into a separate environment and verify the latest timeline ID, record counts and sample downloads before switching. File writes use unique paths and rollback cleanup. A crash may leave unreferenced files. Reconcile these against uploads.id before any cleanup.

The queue uses claims joined to their original reference version. The application keeps operational events in timeline and row changes in audit_events. Views include pending_documents, workload, renewal_exceptions and latest_estimate_decision. Checklist versions apply only to future files. Estimate totals use PostgreSQL numeric arithmetic in LKR. Period exceptions are advisory. No rule determines liability or payment.
