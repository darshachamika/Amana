<div align="center">

<img src="docs/readme-mark.svg" width="112" alt="Amana icon" />

# Amana

### Follow a motor claim from intake to handover.

An academic staff workspace for registering incidents, checking documents and reviewing repair estimates. Use synthetic policies and files only.

<img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-d97706?style=for-the-badge&amp;logo=typescript&amp;logoColor=white" />
<img alt="Node.js" src="https://img.shields.io/badge/Node.js-24334B?style=for-the-badge&amp;logo=nodedotjs&amp;logoColor=white" />
<img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-3949AB?style=for-the-badge&amp;logo=postgresql&amp;logoColor=white" />

[Walkthrough](#walkthrough) · [Architecture](#architecture) · [Run locally](#run-locally) · [Report an issue](https://github.com/darshachamika/Amana/issues)

</div>

---

## Walkthrough

### When an estimate changes

A reviewer finds a missing document. Intake needs to see what to correct, and the supervisor needs to know which estimate is ready for a decision.

1. Intake registers the incident against a synthetic policy and uploads the supporting files.
2. The assigned reviewer verifies the current documents or returns them with notes.
3. A supervisor reviews the latest referred estimate, records a decision and tracks handover.

## Architecture

```mermaid
flowchart TD
    A["Policy reference"] --> B["Incident intake"]
    B["Incident intake"] --> C["Document review"]
    C["Document review"] --> D["Correction"]
    D["Correction"] --> C["Document review"]
    C["Document review"] --> E["Estimate referral"]
    E["Estimate referral"] --> F["Supervisor decision"]
    F["Supervisor decision"] --> G["Handover if approved"]
```

The Node.js service uses PostgreSQL for staff access, policy versions, documents and claim history.

## Run locally

Independent CS304.3 staff project. Use synthetic records and files only. The application has no embedded users, simulated sign-in or in-memory storage fallback. It does not issue insurance, determine real coverage, send messages or make payments.

### Set up the workspace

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
