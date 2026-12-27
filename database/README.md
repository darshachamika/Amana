# PostgreSQL handoff

H T Alokya (Thisandu) owns the PostgreSQL migrations and synthetic seed. The first integration needs a policy reference, a stable policy ID, and its current period and reference version. It also needs claim registration and a queue projection. See [API contract](../docs/api-contract.md) for the fields the application consumes.

## Run with PostgreSQL

1. Create a local database named `amana`. In pgAdmin Query Tool, execute
   `migrations/001_postgresql_foundation.sql` followed by `migrations/002_api_persistence.sql`.
2. Copy `.env.example` to `.env` in the repository root. Replace the placeholders
   in `DATABASE_URL` with your local credentials. Percent-encode URL special
   characters in the username and password. Keep `.env` out of Git.
3. Run `npm ci`, then run `npm run dev:api` and `npm run dev:web` in separate terminals.
4. Look up `DEMO-MOTOR-001`, register a synthetic claim and open the Work Queue.
   Restart the API and check that the claim and its document checklist persist.

With no `DATABASE_URL`, the API uses the original in-memory demo. With a
connection configured, policy lookup and reference history, claim intake and
the work queue, and document checklist metadata use PostgreSQL. The standalone
renewal and estimate demo routes still use in-memory records.
