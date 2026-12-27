# Amana • Motor claims workspace

Independent CS304.3 staff project. Use synthetic records and files only. The application has no embedded users, simulated sign-in or in-memory storage fallback. It does not issue insurance, determine real coverage, send messages or make payments.

## Start

1. Install Node 24 and PostgreSQL 17. Run `npm ci` including dev dependencies (the TypeScript runtime uses tsx).
2. Follow [database setup](database/README.md). Copy .env.example to .env, configure DATABASE_URL and private storage. Do not commit credentials.
3. For an empty staff table only, supply ADMIN_LOGIN and ADMIN_PASSWORD through your shell or secret manager. Use a lowercase login of 3–40 characters and a unique password of 12–256 characters. Run `npm run bootstrap` and remove both variables afterwards.
4. Run `npm run build` then `npm start`. Open http://127.0.0.1:3001. Development uses npm run dev:api plus npm run dev:web. Run the built app behind HTTPS with NODE_ENV=production and HOST configured for your private host. Serve UI and API on the same origin. GET /health checks database availability.

## Staff flow

- Admin creates separate supervisor, intake and review logins and manages required document names. Disable accounts to revoke sessions. Keep credentials individual.
- Supervisor adds an existing synthetic policy record with an alias, period and balance. Corrections create reference versions. Use Renewals to advance an eligible period.
- Intake opens Policies, expands a record and registers an incident. A supervisor assigns a reviewer in the queue. Staff can add follow-ups.
- Intake uploads synthetic PDFs or images up to 2 MiB. Assigned reviewers download and verify current versions or return them with notes.
- Intake submits estimate lines and tax. The assigned reviewer refers the latest version. A supervisor can request revision, approve or reject the estimate and record handover. Reports includes a queue CSV and the last 500 activity entries.

## Checks

Run npm run build. For integration tests only, use an empty disposable database with migrations installed. Set DATABASE_URL in the environment, TEST_EMPTY_DB=yes, a temporary DOCUMENT_DIR and a free port 3001, then run npm run test:workflow. The test creates records and restarts the server. Do not point it at a shared database.

Academic rules only. Before any real-data pilot, obtain approved requirements and organizational authorization, perform privacy and security review, add malware scanning, configure recovery and monitoring, and verify backups and access policies.
