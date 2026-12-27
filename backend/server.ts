import express, { type ErrorRequestHandler } from "express";
import { db, changeReference, findClaim, listClaims, registerClaim } from "./database";
import { randomUUID } from "node:crypto";
import { stageLabels, type Claim, type Policy, type PolicyReferenceHistory } from "../shared/contracts";

const app = express();
app.use(express.json({ limit: "16kb" }));

let policy: Policy = {
  id: "demo-policy",
  reference: "DEMO-MOTOR-001",
  policyPeriodId: "demo-period",
  referenceVersionId: "demo-reference-v1",
};
const policyReferenceHistory: PolicyReferenceHistory[] = [];
const claims = new Map<string, Claim>();

const registrations = new Map<string, Claim>();

function validIncidentDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

app.get("/api/policies", async (req, res) => {
  const reference = req.query.reference;
  const normalized = typeof reference === "string" ? reference.trim().toUpperCase() : "";
  const match = db
    ? (await db<Policy[]>`SELECT * FROM amana.policy_lookup WHERE reference = ${normalized}`)[0]
    : normalized === policy.reference ? policy : undefined;
  if (!match) {
    res.status(404).json({ message: "No policy matches that reference." });
    return;
  }
  res.json(match);
});

app.get("/api/policies/:id/history", async (req, res) => {
  if (db) {
    const [match] = await db`SELECT id FROM amana.policies WHERE id = ${req.params.id}`;
    if (!match) { res.status(404).json({ message: "Policy not found." }); return; }
    res.json(await db`
      SELECT id, policy_id AS "policyId", previous_reference AS "previousReference",
             reference AS "newReference", changed_at AS "changedAt", changed_by AS "changedBy"
      FROM amana.policy_reference_versions WHERE policy_id = ${req.params.id} AND changed_at IS NOT NULL
      ORDER BY changed_at DESC, id
    `);
    return;
  }
  if (req.params.id !== policy.id) { res.status(404).json({ message: "Policy not found." }); return; }
  res.json(policyReferenceHistory.filter((entry) => entry.policyId === policy.id));
});

app.patch("/api/policies/:id/reference", async (req, res) => {
  if (!db && req.params.id !== policy.id) { res.status(404).json({ message: "Policy not found." }); return; }
  const reference = typeof req.body?.reference === "string" ? req.body.reference.trim().toUpperCase() : "";
  if (!/^[A-Z0-9-]{3,40}$/.test(reference)) {
    res.status(400).json({ message: "Enter a policy reference using 3–40 letters, numbers, or hyphens." });
    return;
  }
  if (db) {
    const result = await changeReference(req.params.id, reference);
    res.status(result.status).json(result.body);
    return;
  }
  if (reference === policy.reference) {
    res.status(400).json({ message: "The corrected reference must be different from the current reference." });
    return;
  }
  const previousReference = policy.reference;
  const changedAt = new Date().toISOString();
  policy = { ...policy, reference, referenceVersionId: `demo-reference-${randomUUID()}` };
  policyReferenceHistory.unshift({
    id: randomUUID(), policyId: policy.id, previousReference, newReference: reference,
    changedAt, changedBy: "Sara Ahmed",
  });
  res.json({ policy, history: policyReferenceHistory.filter((entry) => entry.policyId === policy.id) });
});

app.post("/api/claims", async (req, res) => {
  const { policyId, policyPeriodId, referenceVersionId, incidentDate, incidentDescription } = req.body ?? {};
  if (typeof policyId !== "string" || typeof policyPeriodId !== "string" ||
      typeof referenceVersionId !== "string" || (!db && (policyId !== policy.id ||
      policyPeriodId !== policy.policyPeriodId || referenceVersionId !== policy.referenceVersionId))) {
    res.status(400).json({ message: "Select a valid policy reference and period." });
    return;
  }
  if (typeof incidentDescription !== "string" || !incidentDescription.trim() ||
      incidentDescription.trim().length > 1000) {
    res.status(400).json({ message: "Enter an incident description of 1–1000 characters." });
    return;
  }
  if (!validIncidentDate(incidentDate)) {
    res.status(400).json({ message: "Enter a valid incident date." });
    return;
  }
  const key = req.get("Idempotency-Key");
  if (!key || !/^[A-Za-z0-9_-]{1,128}$/.test(key)) {
    res.status(400).json({ message: "Supply a valid registration request key." });
    return;
  }
  if (db) {
    const result = await registerClaim({
      policyId, policyPeriodId, referenceVersionId, incidentDate,
      incidentDescription: incidentDescription.trim(), key,
    });
    res.status(result.status).json(result.body);
    return;
  }
  const previous = registrations.get(key);
  if (previous) {
    if (previous.incidentDate !== incidentDate || previous.incidentDescription !== incidentDescription.trim() ||
        previous.policyReference !== policy.reference) {
      res.status(409).json({ message: "This request key already identifies a different registration." });
      return;
    }
    res.json(previous);
    return;
  }
  const id = randomUUID();
  const claim: Claim = {
    id,
    claimNumber: `CLM-${String(claims.size + 1).padStart(5, "0")}`,
    policyReference: policy.reference,
    stage: "awaiting_documents",
    assignedOfficer: null,
    pendingReason: "Supporting documents required",
    nextFollowUp: null,
    incidentDate,
    incidentDescription: incidentDescription.trim(),
  };
  claims.set(id, claim);
  registrations.set(key, claim);
  res.status(201).json(claim);
});

app.get("/api/claims", async (req, res) => {
  const stage = req.query.stage;
  if (stage !== undefined && (typeof stage !== "string" || !Object.hasOwn(stageLabels, stage))) {
    res.status(400).json({ message: "Unknown workflow stage." });
    return;
  }
  if (db) {
    res.json(await listClaims((stage as Claim["stage"] | undefined) ?? null));
    return;
  }
  const items = [...claims.values()].reverse()
    .filter((claim) => stage === undefined || claim.stage === stage)
    .map(({ incidentDate, incidentDescription, ...item }) => item);
  res.json(items);
});

app.get("/api/claims/:id", async (req, res) => {
  const claim = db ? await findClaim(req.params.id) : claims.get(req.params.id);
  if (!claim) {
    res.status(404).json({ message: "Claim not found." });
    return;
  }
  res.json(claim);
});


type RenewalPolicy = {
  id: string; reference: string; insured: string; vehicle: string;
  periodId: string; periodStart: string; periodEnd: string;
  status: "active" | "cancelled"; outstandingBalance: boolean;
  openClaims: number; coverage: string; sumInsured: number; annualContribution: number;
};
type RenewalException = { id: string; policyId: string; policyReference: string; reason: string; recordedAt: string; status: "open" };
type RenewalRecord = { id: string; policyId: string; policyReference: string; previousPeriodId: string; newPeriodId: string; startDate: string; endDate: string; createdAt: string };
const renewalPolicies: RenewalPolicy[] = [
  { id: "renewal-policy-1", reference: "MT-10045872", insured: "Mohamed Rizan", vehicle: "Toyota Corolla (CBD-4821)", periodId: "period-10045872-2026", periodStart: "2025-12-01", periodEnd: "2026-11-30", status: "active", outstandingBalance: false, openClaims: 0, coverage: "Comprehensive", sumInsured: 5500000, annualContribution: 52800 },
  { id: "renewal-policy-2", reference: "MT-10045873", insured: "Nimali Perera", vehicle: "Honda Fit (CAB-1234)", periodId: "period-10045873-2026", periodStart: "2025-12-10", periodEnd: "2026-12-09", status: "active", outstandingBalance: true, openClaims: 0, coverage: "Third Party", sumInsured: 3200000, annualContribution: 38500 },
  { id: "renewal-policy-3", reference: "MT-10045874", insured: "Kasun Silva", vehicle: "Suzuki Alto (CBB-7788)", periodId: "period-10045874-2026", periodStart: "2025-11-01", periodEnd: "2026-10-31", status: "active", outstandingBalance: false, openClaims: 1, coverage: "Comprehensive", sumInsured: 4100000, annualContribution: 44200 },
];
const renewalExceptions: RenewalException[] = [];
const renewalRecords = new Map<string, RenewalRecord>();
const renewalRequests = new Map<string, RenewalRecord>();
function renewalEligibility(policy: RenewalPolicy) {
  const reasons: string[] = [];
  if (policy.status !== "active") reasons.push("Policy is not active.");
  if (policy.outstandingBalance) reasons.push("Outstanding contribution balance must be settled.");
  if (policy.openClaims > 0) reasons.push("Open claims must be resolved before renewal.");
  return { eligible: reasons.length === 0, reasons };
}
app.get("/api/renewals", (req, res) => {
  const days = Math.min(365, Math.max(0, Number(req.query.withinDays ?? 60)));
  if (!Number.isFinite(days)) { res.status(400).json({ message: "withinDays must be a number." }); return; }
  const today = new Date().toISOString().slice(0, 10);
  const cutoff = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const items = renewalPolicies.filter((p) => p.periodEnd >= today && p.periodEnd <= cutoff)
    .map((p) => ({ ...p, ...renewalEligibility(p), renewed: renewalRecords.has(p.id) }));
  res.json({ items, exceptions: renewalExceptions });
});
app.post("/api/renewals/:policyId/exceptions", (req, res) => {
  const policy = renewalPolicies.find((p) => p.id === req.params.policyId);
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!policy) { res.status(404).json({ message: "Policy not found." }); return; }
  if (!reason || reason.length > 500) { res.status(400).json({ message: "Enter an exception reason of 1–500 characters." }); return; }
  const exception: RenewalException = { id: randomUUID(), policyId: policy.id, policyReference: policy.reference, reason, recordedAt: new Date().toISOString(), status: "open" };
  renewalExceptions.unshift(exception);
  res.status(201).json(exception);
});
app.post("/api/renewals/:policyId/process", (req, res) => {
  const policy = renewalPolicies.find((p) => p.id === req.params.policyId);
  if (!policy) { res.status(404).json({ message: "Policy not found." }); return; }
  const key = req.get("Idempotency-Key");
  if (!key || !/^[A-Za-z0-9_-]{1,128}$/.test(key)) { res.status(400).json({ message: "Supply a valid renewal request key." }); return; }
  const priorRequest = renewalRequests.get(key);
  if (priorRequest) {
    if (priorRequest.policyId !== policy.id) { res.status(409).json({ message: "This request key belongs to another policy." }); return; }
    res.json({ renewal: priorRequest, created: false }); return;
  }
  const existing = renewalRecords.get(policy.id);
  if (existing) { renewalRequests.set(key, existing); res.json({ renewal: existing, created: false }); return; }
  const eligibility = renewalEligibility(policy);
  if (!eligibility.eligible) {
    const reason = eligibility.reasons.join(" ");
    renewalExceptions.unshift({ id: randomUUID(), policyId: policy.id, policyReference: policy.reference, reason, recordedAt: new Date().toISOString(), status: "open" });
    res.status(409).json({ message: "Policy is not eligible for renewal.", reasons: eligibility.reasons });
    return;
  }
  const start = new Date(policy.periodEnd + "T00:00:00Z");
  start.setUTCDate(start.getUTCDate() + 1);
  const end = new Date(start);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  end.setUTCDate(end.getUTCDate() - 1);
  const renewal: RenewalRecord = { id: randomUUID(), policyId: policy.id, policyReference: policy.reference, previousPeriodId: policy.periodId, newPeriodId: randomUUID(), startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10), createdAt: new Date().toISOString() };
  renewalRecords.set(policy.id, renewal);
  renewalRequests.set(key, renewal);
  res.status(201).json({ renewal, created: true });
});
app.get("/api/renewals/exceptions", (_req, res) => res.json(renewalExceptions));


// Estimate review records are held in memory in this academic prototype.
type EstimateLineItem = { id: string; description: string; quantity: number; unitPrice: number; lineTotal: number };
type EstimateVersion = {
  id: string; version: number; lineItems: EstimateLineItem[];
  subtotal: number; taxRate: number; taxAmount: number; total: number; createdAt: string; createdBy: string;
};
type EstimateComment = {
  id: string; estimateId: string; version: number; action: "comment" | "approve" | "amend" | "return";
  comment: string; reviewer: string; createdAt: string;
};
type EstimateDecision = { id: string; estimateId: string; version: number; action: "approve" | "reject" | "request_changes"; reason: string; officer: string; timestamp: string };
type EstimateRecord = { id: string; claimReference: string; status: "pending" | "approved" | "rejected" | "changes_requested"; currentVersion: number; versions: EstimateVersion[]; comments: EstimateComment[]; decisions: EstimateDecision[] };
const estimates = new Map<string, EstimateRecord>();
const demoEstimateLines: EstimateLineItem[] = [
  { id: randomUUID(), description: "Front bumper repair and paint", quantity: 1, unitPrice: 87500, lineTotal: 87500 },
  { id: randomUUID(), description: "Headlamp assembly replacement", quantity: 1, unitPrice: 62000, lineTotal: 62000 },
  { id: randomUUID(), description: "Front fender repair", quantity: 1, unitPrice: 24500, lineTotal: 24500 },
  { id: randomUUID(), description: "Bumper clips and fittings", quantity: 1, unitPrice: 7500, lineTotal: 7500 },
  { id: randomUUID(), description: "Paint and finishing", quantity: 1, unitPrice: 28000, lineTotal: 28000 },
];
const demoEstimateSubtotal = demoEstimateLines.reduce((sum, item) => sum + item.lineTotal, 0);
const demoEstimateTax = Math.round(demoEstimateSubtotal * 0.18 * 100) / 100;
const demoEstimate: EstimateRecord = {
  id: randomUUID(), claimReference: "MC-2025-01487", status: "pending", currentVersion: 1,
  versions: [{ id: randomUUID(), version: 1, lineItems: demoEstimateLines, subtotal: demoEstimateSubtotal, taxRate: 18, taxAmount: demoEstimateTax, total: demoEstimateSubtotal + demoEstimateTax, createdAt: new Date().toISOString(), createdBy: "City Auto Repairs" }],
  comments: [],
  decisions: [],
};
estimates.set(demoEstimate.claimReference, demoEstimate);

function estimateSnapshot(record: EstimateRecord) {
  const current = record.versions.find((version) => version.version === record.currentVersion)!;
  return { ...record, current };
}

app.get("/api/estimates/:claimReference", (req, res) => {
  const record = estimates.get(req.params.claimReference);
  if (!record) { res.status(404).json({ message: "Estimate not found for this claim." }); return; }
  res.json(estimateSnapshot(record));
});

app.put("/api/estimates/:claimReference", (req, res) => {
  const record = estimates.get(req.params.claimReference);
  if (!record) { res.status(404).json({ message: "Estimate not found for this claim." }); return; }
  if (!Array.isArray(req.body?.lineItems) || req.body.lineItems.length < 1 || req.body.lineItems.length > 50) {
    res.status(400).json({ message: "An estimate must contain between 1 and 50 line items." }); return;
  }
  const lineItems: EstimateLineItem[] = [];
  for (const item of req.body.lineItems as Array<Record<string, unknown>>) {
    const description = typeof item.description === "string" ? item.description.trim() : "";
    const quantity = Number(item.quantity);
    const unitPrice = Number(item.unitPrice);
    if (!description || description.length > 160 || !Number.isSafeInteger(quantity) || quantity < 1 ||
        !Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 1000000000) {
      res.status(400).json({ message: "Each line needs a description, a whole quantity above zero, and a valid non-negative unit price." }); return;
    }
    const lineTotal = Math.round(quantity * unitPrice * 100) / 100;
    if (!Number.isFinite(lineTotal) || lineTotal > 1000000000) {
      res.status(400).json({ message: "A line total is outside the supported range." }); return;
    }
    lineItems.push({ id: typeof item.id === "string" && item.id ? item.id : randomUUID(), description, quantity, unitPrice, lineTotal });
  }
  const subtotal = Math.round(lineItems.reduce((sum, item) => sum + item.lineTotal, 0) * 100) / 100;
  const taxRate = 18;
  const taxAmount = Math.round(subtotal * taxRate) / 100;
  const version: EstimateVersion = {
    id: randomUUID(), version: record.currentVersion + 1, lineItems, subtotal, taxRate, taxAmount,
    total: Math.round((subtotal + taxAmount) * 100) / 100, createdAt: new Date().toISOString(), createdBy: "Sara Ahmed",
  };
  record.versions.push(version);
  record.currentVersion = version.version;
  record.status = "pending";
  res.status(201).json(estimateSnapshot(record));
});

app.post("/api/estimates/:claimReference/decisions", (req, res) => {
  const record = estimates.get(req.params.claimReference);
  if (!record) { res.status(404).json({ message: "Estimate not found for this claim." }); return; }
  const { action, expectedVersion } = req.body ?? {};
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!["approve", "reject", "request_changes"].includes(action)) {
    res.status(400).json({ message: "Choose approve, reject, or request changes." }); return;
  }
  if (!Number.isInteger(expectedVersion) || expectedVersion !== record.currentVersion) {
    res.status(409).json({ message: "The estimate has changed since it was reviewed. Reload the latest version before recording a decision." }); return;
  }
  if (!reason || reason.length > 500) {
    res.status(400).json({ message: "Enter a decision reason of 1–500 characters." }); return;
  }
  const decision: EstimateDecision = {
    id: randomUUID(), estimateId: record.id, version: record.currentVersion,
    action, reason, officer: "Sara Ahmed", timestamp: new Date().toISOString(),
  };
  record.decisions.unshift(decision);
  record.status = action === "approve" ? "approved" : action === "reject" ? "rejected" : "changes_requested";
  res.status(201).json({ decision, estimate: estimateSnapshot(record) });
});

app.post("/api/estimates/:claimReference/comments", (req, res) => {
  const record = estimates.get(req.params.claimReference);
  if (!record) { res.status(404).json({ message: "Estimate not found for this claim." }); return; }
  const action = req.body?.action;
  const comment = typeof req.body?.comment === "string" ? req.body.comment.trim() : "";
  if (!["comment", "approve", "amend", "return"].includes(action)) {
    res.status(400).json({ message: "Choose a valid reviewer action." }); return;
  }
  if (!comment || comment.length > 500) {
    res.status(400).json({ message: "Enter a reviewer comment of 1–500 characters." }); return;
  }
  const reviewerComment: EstimateComment = {
    id: randomUUID(), estimateId: record.id, version: record.currentVersion,
    action, comment, reviewer: "Sara Ahmed", createdAt: new Date().toISOString(),
  };
  record.comments.unshift(reviewerComment);
  if (action === "approve") record.status = "approved";
  else if (action === "amend") record.status = "changes_requested";
  else if (action === "return") record.status = "changes_requested";
  res.status(201).json({ comment: reviewerComment, estimate: estimateSnapshot(record) });
});


// Document checklist, synthetic upload versions, and verification outcomes.
type DocumentVersion = { id: string; version: number; fileName: string; uploadedAt: string; uploadedBy: string; verification: "pending" | "verified" | "rejected"; verifiedAt: string | null; verifiedBy: string | null; outcome: string | null };
type ClaimDocument = { id: string; name: string; required: boolean; versions: DocumentVersion[]; currentVersion: number };
type DocumentSet = { claimId: string; documents: ClaimDocument[] };
const requiredDocumentNames = ["Completed claim form", "National identity card", "Vehicle registration", "Accident photographs"];
const documentSets = new Map<string, DocumentSet>();
function createDocumentSet(claimId: string): DocumentSet {
  return { claimId, documents: requiredDocumentNames.map((name, index) => {
      const id = `document-${index + 1}`;
      const fileName = ["claim-form.pdf", "identity-card.pdf", "vehicle-registration.pdf", "accident-photos.zip"][index];
      return { id, name, required: true, currentVersion: 1, versions: [{
        id: randomUUID(), version: 1, fileName, uploadedAt: new Date().toISOString(), uploadedBy: "Synthetic demo upload",
        verification: "pending", verifiedAt: null, verifiedBy: null, outcome: null,
      }] };
    }) };
}

async function editDocuments(claimId: string, edit?: (set: DocumentSet) => boolean) {
  function apply(claim: Claim, set: DocumentSet) {
    if (edit && !edit(set)) return undefined;
    if (edit || !db) {
      const verified = set.documents.filter((doc) => doc.required).every((doc) =>
        doc.versions.find((version) => version.version === doc.currentVersion)?.verification === "verified");
      claim.stage = verified ? "ready_for_estimate" : "awaiting_documents";
      claim.pendingReason = verified ? null : "Required documents must be uploaded and verified";
    }
    return { ...set, claim };
  }

  if (!db) {
    const claim = claims.get(claimId);
    if (!claim) return undefined;
    const set = documentSets.get(claimId) ?? createDocumentSet(claimId);
    const result = apply(claim, set);
    if (result) documentSets.set(claimId, set);
    return result;
  }

  return db.begin(async (sql) => {
    const [row] = await sql<{ documentSet: DocumentSet | null }[]>`
      SELECT document_set AS "documentSet" FROM amana.claims WHERE id::text = ${claimId} FOR UPDATE
    `;
    if (!row) return undefined;
    const [claim] = await sql<Claim[]>`
      SELECT q.*, c.incident_date::text AS "incidentDate", c.incident_description AS "incidentDescription"
      FROM amana.staff_work_queue q JOIN amana.claims c USING (id)
      WHERE c.id::text = ${claimId}
    `;
    const set = row.documentSet ?? createDocumentSet(claimId);
    const result = apply(claim, set);
    if (result && (edit || !row.documentSet)) {
      await sql`
        UPDATE amana.claims SET document_set = ${JSON.stringify(set)}::jsonb,
          stage = ${claim.stage}, pending_reason = ${claim.pendingReason}
        WHERE id = ${claim.id}
      `;
    }
    return result;
  });
}

app.get("/api/documents/:claimId", async (req, res) => {
  const result = await editDocuments(req.params.claimId);
  if (!result) { res.status(404).json({ message: "Claim not found." }); return; }
  res.json(result);
});

app.post("/api/documents/:claimId/:documentId/uploads", async (req, res) => {
  const fileName = typeof req.body?.fileName === "string" ? req.body.fileName.trim() : "";
  if (!fileName || fileName.length > 120 || !/^[\w .()-]+\.(pdf|jpg|jpeg|png|zip)$/i.test(fileName)) {
    res.status(400).json({ message: "Enter a valid synthetic file name ending in PDF, JPG, PNG, or ZIP." }); return;
  }
  const result = await editDocuments(req.params.claimId, (set) => {
    const document = set.documents.find((item) => item.id === req.params.documentId);
    if (!document) return false;
    document.versions.push({
      id: randomUUID(), version: document.currentVersion + 1, fileName, uploadedAt: new Date().toISOString(),
      uploadedBy: "Sara Ahmed", verification: "pending", verifiedAt: null, verifiedBy: null, outcome: null,
    });
    document.currentVersion++;
    return true;
  });
  if (!result) { res.status(404).json({ message: "Claim document not found." }); return; }
  res.status(201).json(result);
});

app.post("/api/documents/:claimId/:documentId/verification", async (req, res) => {
  const outcome = req.body?.outcome;
  const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
  if (outcome !== "verified" && outcome !== "rejected") { res.status(400).json({ message: "Choose verified or rejected." }); return; }
  if (!note || note.length > 500) { res.status(400).json({ message: "Enter a verification note of 1–500 characters." }); return; }
  const result = await editDocuments(req.params.claimId, (set) => {
    const document = set.documents.find((item) => item.id === req.params.documentId);
    const version = document?.versions.find((item) => item.version === document.currentVersion);
    if (!version) return false;
    version.verification = outcome;
    version.verifiedAt = new Date().toISOString();
    version.verifiedBy = "Sara Ahmed";
    version.outcome = note;
    return true;
  });
  if (!result) { res.status(404).json({ message: "Claim document not found." }); return; }
  res.status(201).json(result);
});

const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) { next(error); return; }
  if (error?.status === 400 || error?.status === 413) {
    res.status(error.status).json({ message: "Invalid request body." });
    return;
  }
  console.error("Request failed");
  res.status(500).json({ message: "The API could not complete the request." });
};
app.use(handleError);

if (db) {
  try {
    await db`SELECT document_set FROM amana.claims LIMIT 0`;
  } catch {
    console.error("PostgreSQL startup check failed. Check DATABASE_URL and apply both migrations.");
    await db.end({ timeout: 1 });
    process.exit(1);
  }
}

app.listen(3001, "127.0.0.1", () => console.log("Demo API running on http://127.0.0.1:3001"));

