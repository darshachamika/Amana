import postgres from "postgres";
import { randomUUID } from "node:crypto";
import type { Claim, Policy, PolicyReferenceHistory, Stage } from "../shared/contracts";

const connectionString = process.env.DATABASE_URL;
export const db = connectionString ? postgres(connectionString, { connect_timeout: 5 }) : undefined;

export async function findClaim(id: string) {
  if (!db) return undefined;
  const [claim] = await db<Claim[]>`
    SELECT q.*, c.incident_date::text AS "incidentDate", c.incident_description AS "incidentDescription"
    FROM amana.staff_work_queue q JOIN amana.claims c USING (id)
    WHERE c.id::text = ${id}
  `;
  return claim;
}

export async function registerClaim(input: {
  policyId: string; policyPeriodId: string; referenceVersionId: string;
  incidentDate: string; incidentDescription: string; key: string;
}) {
  if (!db) throw new Error("Database unavailable");
  return db.begin(async (sql) => {
    const [created] = await sql<{ id: string }[]>`
      INSERT INTO amana.claims
        (policy_id, policy_period_id, reference_version_id, incident_date, incident_description,
         registration_key, pending_reason)
      SELECT id, "policyPeriodId", "referenceVersionId", ${input.incidentDate}::date,
             ${input.incidentDescription}, ${input.key}, 'Supporting documents required'
      FROM amana.policy_lookup
      WHERE id = ${input.policyId} AND "policyPeriodId" = ${input.policyPeriodId}
        AND "referenceVersionId" = ${input.referenceVersionId}
      ON CONFLICT (registration_key) DO NOTHING
      RETURNING id
    `;
    const [registered] = await sql<(Claim & {
      policyId: string; policyPeriodId: string; referenceVersionId: string;
    })[]>`
      SELECT q.*, c.incident_date::text AS "incidentDate", c.incident_description AS "incidentDescription",
             c.policy_id AS "policyId", c.policy_period_id AS "policyPeriodId",
             c.reference_version_id AS "referenceVersionId"
      FROM amana.claims c JOIN amana.staff_work_queue q USING (id)
      WHERE c.registration_key = ${input.key}
    `;
    if (!registered) return { status: 400, body: { message: "Select a valid policy reference and period." } };
    const { policyId, policyPeriodId, referenceVersionId, ...claim } = registered;
    if (policyId !== input.policyId || policyPeriodId !== input.policyPeriodId ||
        referenceVersionId !== input.referenceVersionId || claim.incidentDate !== input.incidentDate ||
        claim.incidentDescription !== input.incidentDescription) {
      return { status: 409, body: { message: "This request key already identifies a different registration." } };
    }
    return { status: created ? 201 : 200, body: claim };
  });
}

export async function changeReference(id: string, reference: string) {
  if (!db) throw new Error("Database unavailable");
  try {
    return await db.begin(async (sql) => {
      await sql`SELECT id FROM amana.policies WHERE id = ${id} FOR UPDATE`;
      const [current] = await sql<Policy[]>`SELECT * FROM amana.policy_lookup WHERE id = ${id}`;
      if (!current) return { status: 404, body: { message: "Policy not found." } };
      if (reference === current.reference) {
        return { status: 400, body: { message: "The corrected reference must be different from the current reference." } };
      }
      const version = randomUUID();
      await sql`UPDATE amana.policy_reference_versions SET is_current = false WHERE policy_id = ${id} AND is_current`;
      await sql`
        INSERT INTO amana.policy_reference_versions (policy_id, id, reference, previous_reference, changed_at, changed_by)
        VALUES (${id}, ${version}, ${reference}, ${current.reference}, now(), 'Sara Ahmed')
      `;
      const history = await sql<PolicyReferenceHistory[]>`
        SELECT id, policy_id AS "policyId", previous_reference AS "previousReference", reference AS "newReference",
               changed_at AS "changedAt", changed_by AS "changedBy"
        FROM amana.policy_reference_versions WHERE policy_id = ${id} AND changed_at IS NOT NULL
        ORDER BY changed_at DESC, id
      `;
      return { status: 200, body: { policy: { ...current, reference, referenceVersionId: version }, history } };
    });
  } catch (error) {
    if (error instanceof postgres.PostgresError && error.code === "23505") {
      return { status: 409, body: { message: "That policy reference is already in use." } };
    }
    throw error;
  }
}

export async function listClaims(stage: Stage | null) {
  if (!db) return [];
  return db`
    SELECT q.* FROM amana.staff_work_queue q JOIN amana.claims c USING (id)
    WHERE (${stage}::text IS NULL OR q.stage = ${stage})
    ORDER BY c.claim_number DESC
  `;
}
