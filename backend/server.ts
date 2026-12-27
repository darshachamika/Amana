import express, { type ErrorRequestHandler } from "express";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { db, token, hash, digest, matches } from "./database";
const app = express(),
  secure = process.env.NODE_ENV === "production";
const folder = resolve(process.env.DOCUMENT_DIR || ".private-documents");
const cookie = {
  httpOnly: true,
  secure,
  sameSite: "strict" as const,
  path: "/",
};
function fail(message: string, status = 400): never {
  throw Object.assign(Error(message), { status });
}
function str(v: unknown, max = 500) {
  if (typeof v !== "string" || !v.trim() || v.trim().length > max)
    fail("Check required fields and lengths.");
  return v.trim();
}
function date(v: string) {
  if (
    !/^\d{4}-\d\d-\d\d$/.test(v) ||
    !Number.isFinite(Date.parse(v)) ||
    new Date(v).toISOString().slice(0, 10) !== v
  )
    fail("Invalid date.");
  return v;
}
function ref(v: string) {
  const s = str(v, 40).toUpperCase();
  if (!/^[A-Z0-9-]{3,40}$/.test(s)) fail("Use letters, numbers and hyphens.");
  return s;
}
const today = () => new Date().toISOString().slice(0, 10);
const limits = new Map<string, number>();
setInterval(() => limits.clear(), 60000).unref();
app.disable("x-powered-by");
app.use(
  "/api",
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Content-Type-Options", "nosniff");
    if (
      req.method !== "GET" &&
      (!req.is("application/json") ||
        req.get("X-Workspace") !== "staff" ||
        req.get("sec-fetch-site") === "cross-site")
    )
      fail("Request not allowed", 403);
    next();
  },
  express.json({ limit: "3mb" }),
);
app.get("/health", async (_, res) => {
  await db`SELECT login FROM staff LIMIT 0`;
  res.json({ ok: true });
});
app.post("/api/login", async (req, res) => {
  const ip = req.ip || "local",
    count = 1 + (limits.get(ip) || 0);
  limits.set(ip, count);
  if (count > 12) fail("Wait one minute before retrying.", 429);
  const [u] =
    await db`SELECT * FROM staff WHERE login=${str(req.body.login, 40).toLowerCase()} AND enabled`;
  const pw = req.body.password;
  if (
    typeof pw !== "string" ||
    pw.length > 256 ||
    !(await matches(pw, u?.digest || "unknown:invalid")) ||
    !u
  )
    fail("Invalid staff credentials.", 401);
  const key = token();
  await db`DELETE FROM sessions WHERE expires<=now()`;
  await db`INSERT INTO sessions VALUES(${hash(key)},${u.login},now()+interval '8 hours')`;
  res.cookie("amana", key, cookie).json({ login: u.login });
});
app.use("/api", async (req, res, next) => {
  const key = hash(
    req.headers.cookie?.match(/(?:^|; *)amana=([a-f0-9]{64})/)?.[1] || "",
  );
  const [u] =
    await db`SELECT login,role FROM staff JOIN sessions USING(login) WHERE key=${key} AND enabled AND expires>now()`;
  if (!u) fail("Sign in with a staff account.", 401);
  res.locals = { ...u, key };
  next();
});
app.post("/api/logout", async (_, res) => {
  await db`DELETE FROM sessions WHERE key=${res.locals.key}`;
  res.clearCookie("amana", cookie).json({});
});
app.get("/api/work", async (_, res) => {
  const { login, role } = res.locals;
  const staff = await db`SELECT login,role,enabled FROM staff ORDER BY login`;
  const rules =
    await db`SELECT * FROM checklist_rules ORDER BY version DESC LIMIT 1`;
  if (role === "admin") {
    res.json({ login, role, staff, rules });
    return;
  }
  const policies = await db`SELECT * FROM renewal_queue ORDER BY ends`;
  const claims =
    await db`SELECT q.*,c.revision,c.creator,c.reviewer,c.handover,c.garage,c.assessor,c.incident_date::text incident,c.incident_description description,c.policy_id FROM staff_work_queue q JOIN claims c USING(id) WHERE c.creator IS NOT NULL ORDER BY c.registered_at DESC`;
  const audit =
    role === "supervisor"
      ? await db`SELECT * FROM timeline ORDER BY id DESC LIMIT 500`
      : [];
  res.json({ login, role, staff, policies, claims, audit });
});
app.get("/api/file/:id", async (req, res) => {
  if (res.locals.role === "admin") fail("Staff role required", 403);
  const id = req.params.id;
  const docs =
    await db`SELECT * FROM document_status WHERE claim=${id} ORDER BY name`;
  const versions =
    await db`SELECT u.*,v.accepted,v.note FROM uploads u JOIN checklist k ON k.id=u.item LEFT JOIN verifications v ON v.upload=u.id WHERE k.claim=${id} ORDER BY u.created DESC`;
  const estimates =
    await db`SELECT e.*,r.note review,r.actor reviewed_by,d.outcome,d.note reason,d.actor decided_by,(SELECT json_agg(l ORDER BY l.id) FROM line_items l WHERE l.estimate=e.id) items,(SELECT round(sum(qty*price)*(1+e.tax/100),2) FROM line_items WHERE estimate=e.id) total FROM estimates e LEFT JOIN reviews r ON r.estimate=e.id LEFT JOIN decisions d ON d.estimate=e.id WHERE e.claim=${id} ORDER BY version DESC`;
  const events =
    await db`SELECT * FROM timeline WHERE subject=${id} ORDER BY id DESC`;
  res.json({ docs, versions, estimates, events });
});
app.get("/api/download/:id", async (req, res) => {
  if (res.locals.role === "admin") fail("Staff role required", 403);
  const [u] =
    await db`SELECT id,filename FROM uploads WHERE id=${req.params.id}`;
  if (!u) fail("Unknown version", 404);
  res.download(resolve(folder, u.id), u.filename);
});
app.post("/api/action", async (req, res) => {
  const { login, role } = res.locals,
    b = req.body,
    a = str(b.action, 40);
  function allow(...roles: string[]) {
    if (!roles.includes(role))
      fail("This action requires another staff role.", 403);
  }
  let saved = "";
  try {
    const result = await db.begin(async (s) => {
      async function log(subject: string, note: string) {
        await s`INSERT INTO timeline(actor,subject,action,note) VALUES(${login},${subject},${a},${note})`;
      }
      if (a === "staff" || a === "disable" || a === "rules") {
        allow("admin");
        if (a === "rules") {
          const names = [
            ...new Set(
              str(b.names)
                .split(",")
                .map((x) => str(x, 70)),
            ),
          ];
          await s`INSERT INTO checklist_rules(names) VALUES(${names})`;
          await log("rules", names.join(", "));
          return {};
        }
        const name = str(b.name, 40).toLowerCase();
        if (!/^[a-z0-9._-]{3,40}$/.test(name) || login === name)
          fail("Choose a different valid staff login.");
        if (a === "disable") {
          await s`UPDATE staff SET enabled=false WHERE login=${name}`;
          await s`DELETE FROM sessions WHERE login=${name}`;
        } else {
          if (
            !["intake", "review", "supervisor", "admin"].includes(b.role) ||
            typeof b.password !== "string" ||
            b.password.length < 12 ||
            b.password.length > 256
          )
            fail("Check role and password length (12–256).");
          await s`INSERT INTO staff(login,digest,role) VALUES(${name},${await digest(b.password)},${b.role})`;
        }
        await log(name, a === "staff" ? b.role : "disabled");
        return {};
      }
      if (a === "policy") {
        allow("supervisor");
        const id = randomUUID();
        await s`INSERT INTO policies(id,vehicle,balance) VALUES(${id},${ref(b.vehicle)},${b.balance})`;
        await s`INSERT INTO policy_periods(policy_id,id,starts,ends) VALUES(${id},${randomUUID()},${date(b.starts)},${date(b.ends)})`;
        await s`INSERT INTO policy_reference_versions(policy_id,id,reference) VALUES(${id},${randomUUID()},${ref(b.reference)})`;
        await log(id, ref(b.reference));
        return {};
      }
      const id = str(b.id, 64);
      if (["register", "renew", "correct", "status"].includes(a)) {
        await s`SELECT id FROM policies WHERE id=${id} FOR UPDATE`;
        const [p] = await s`SELECT * FROM renewal_queue WHERE id=${id}`;
        if (
          !p ||
          p.policyPeriodId !== b.period ||
          p.referenceVersionId !== b.version
        )
          fail("Policy changed. Refresh before retrying.", 409);
        if (a === "register") {
          allow("intake");
          const key = str(b.key, 80),
            desc = str(b.description, 1000),
            incident = date(b.incident);
          if (incident > today()) fail("Incident date is in the future.");
          const [old] =
            await s`SELECT * FROM claims WHERE registration_key=${key}`;
          if (old) {
            if (
              old.creator !== login ||
              old.policy_id !== id ||
              old.incident_description !== desc ||
              old.incident_date.toISOString().slice(0, 10) !== incident
            )
              fail("Registration key reused.", 409);
            return { id: old.id };
          }
          const warning =
            incident < p.starts || incident > p.ends || !p.active
              ? "Period or status requires review"
              : "Documents required";
          const [c] =
            await s`INSERT INTO claims(policy_id,policy_period_id,reference_version_id,registration_key,incident_date,incident_description,creator,assigned_officer_id,pending_reason,garage,assessor) VALUES(${id},${b.period},${b.version},${key},${incident},${desc},${login},${login},${warning},${b.garage || null},${b.assessor || null}) RETURNING id`;
          await log(c.id, warning);
          return { id: c.id };
        }
        allow("supervisor");
        const reason = str(b.note);
        if (a === "correct") {
          const val = ref(b.reference);
          if (val === p.reference) fail("Reference unchanged");
          await s`UPDATE policy_reference_versions SET is_current=false WHERE policy_id=${id} AND is_current`;
          await s`INSERT INTO policy_reference_versions(policy_id,id,reference,previous_reference,changed_at,changed_by) VALUES(${id},${randomUUID()},${val},${p.reference},now(),${login})`;
          await log(id, p.reference + " → " + val + " · " + reason);
        } else if (a === "status") {
          if (typeof b.active !== "boolean") fail("Select a status");
          await s`UPDATE policies SET active=${b.active},balance=${b.balance} WHERE id=${id}`;
          await log(
            id,
            (b.active ? "Active" : "Suspended") +
              " · " +
              b.balance +
              " · " +
              reason,
          );
        } else {
          if (!p.active || Number(p.balance) > 0 || p.outstanding || !p.ends)
            fail("Resolve policy exceptions before renewal.");
          await s`SELECT process_renewal(${id},${b.period},${login})`;
          await log(id, p.ends + " · " + reason);
        }
        return {};
      }
      const [c] =
        await s`SELECT * FROM claims WHERE id=${id} AND creator IS NOT NULL FOR UPDATE`;
      if (!c || c.revision !== b.revision || c.handover)
        fail("Closed or changed file. Refresh before retrying.", 409);
      if (a === "assign") {
        allow("supervisor");
        const [officer] =
          await s`SELECT login FROM staff WHERE login=${str(b.reviewer)} AND enabled AND role='review'`;
        if (!officer) fail("Choose a reviewer.");
        await s`UPDATE claims SET reviewer=${officer.login},assigned_officer_id=${officer.login} WHERE id=${id}`;
        await log(id, officer.login + " · " + str(b.note));
      } else if (a === "note") {
        allow("intake", "review", "supervisor");
        await s`UPDATE claims SET next_follow_up=${b.follow ? date(b.follow) : null} WHERE id=${id}`;
        await log(id, str(b.note));
      } else if (a === "upload" || a === "verify") {
        if (c.stage !== "awaiting_documents") fail("Checklist locked.");
        const [d] =
          await s`SELECT * FROM document_status WHERE claim=${id} AND id=${str(b.item)}`;
        if (!d) fail("Unknown item.");
        if (a === "upload") {
          allow("intake");
          if (d.accepted === true) fail("Already verified");
          const filename = str(b.filename, 120);
          if (!/^[a-zA-Z0-9 _.-]+\.(pdf|png|jpe?g)$/i.test(filename))
            fail("Select PDF, PNG or JPEG.");
          const bytes = Buffer.from(str(b.data, 2900000), "base64");
          const signature = bytes.subarray(0, 4).toString("hex");
          if (
            bytes.length > 2097152 ||
            !(/\.pdf$/i.test(filename)
              ? signature === "25504446"
              : /\.png$/i.test(filename)
                ? signature === "89504e47"
                : signature.startsWith("ffd8ff"))
          )
            fail("Invalid or oversized file.");
          const uid = randomUUID();
          await mkdir(folder, { recursive: true, mode: 0o700 });
          const path = resolve(folder, uid);
          await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
          saved = path;
          await s`INSERT INTO uploads(id,item,version,filename,author) VALUES(${uid},${d.id},${(d.version || 0) + 1},${filename},${login})`;
          await log(id, d.name + " · " + filename);
        } else {
          allow("review");
          if (
            login !== c.reviewer ||
            login === d.author ||
            login === c.creator ||
            !d.upload ||
            d.accepted !== null ||
            typeof b.accepted !== "boolean"
          )
            fail("Review assignment or version invalid.", 403);
          await s`INSERT INTO verifications(upload,actor,accepted,note) VALUES(${d.upload},${login},${b.accepted},${str(b.note)})`;
          await log(
            id,
            d.name +
              " · " +
              (b.accepted ? "Verified" : "Rejected") +
              " · " +
              b.note,
          );
          await s`UPDATE claims SET stage='ready_for_estimate',pending_reason='Estimate required',assigned_officer_id=creator WHERE id=${id} AND NOT EXISTS(SELECT 1 FROM document_status WHERE claim=${id} AND accepted IS NOT TRUE)`;
        }
      } else if (a === "estimate") {
        allow("intake");
        if (
          c.stage !== "ready_for_estimate" ||
          !Array.isArray(b.items) ||
          !b.items.length ||
          b.items.length > 100
        )
          fail("Check stage and line items.");
        const [e] =
          await s`INSERT INTO estimates(claim,author,version,tax) SELECT ${id},${login},count(*)+1,${str(b.tax, 6)} FROM estimates WHERE claim=${id} RETURNING id,version`;
        for (const line of b.items)
          await s`INSERT INTO line_items(estimate,description,qty,price) VALUES(${e.id},${str(line.description)},${str(line.qty, 6)},${str(line.price, 15)})`;
        await s`UPDATE claims SET stage='under_review',pending_reason='Review required',assigned_officer_id=reviewer WHERE id=${id}`;
        await log(id, "Version " + e.version);
      } else if (a === "review" || a === "decision") {
        const [e] =
          await s`SELECT * FROM estimates WHERE claim=${id} ORDER BY version DESC LIMIT 1`;
        if (
          !e ||
          c.stage !== "under_review" ||
          login === e.author ||
          login === c.creator
        )
          fail("Independent review required.");
        const note = str(b.note);
        if (a === "review") {
          allow("review");
          if (login !== c.reviewer) fail("Assigned reviewer only.", 403);
          await s`INSERT INTO reviews(estimate,actor,note) VALUES(${e.id},${login},${note})`;
          await s`UPDATE claims SET pending_reason='Supervisor decision required',assigned_officer_id=null WHERE id=${id}`;
        } else {
          allow("supervisor");
          if (
            !(
              await s`SELECT 1 FROM reviews WHERE estimate=${e.id} AND actor<>${login}`
            ).length
          )
            fail("Complete review first.");
          await s`INSERT INTO decisions(estimate,actor,outcome,note) VALUES(${e.id},${login},${str(b.outcome)},${note})`;
        }
        await log(id, (b.outcome || "Review") + " · " + note);
      } else if (a === "handover" && c.stage === "decision_recorded") {
        allow("supervisor");
        await s`SELECT complete_handover(${id},${login})`;
        await log(id, str(b.note));
      } else fail("Action unavailable.");
      await s`UPDATE claims SET revision=revision+1 WHERE id=${id}`;
      return { id };
    });
    res.json(result);
  } catch (e) {
    if (saved) await unlink(saved).catch(() => {});
    throw e;
  }
});
app.use("/api", (_, res) => res.sendStatus(404));
app.use(express.static("frontend/dist"));
const errors: ErrorRequestHandler = (err, _req, res, _next) => {
  if (
    err instanceof Error &&
    "status" in err &&
    typeof err.status === "number" &&
    err.status < 500
  ) {
    res
      .status(err.status)
      .json({
        message: err instanceof SyntaxError ? "Invalid request" : err.message,
      });
    return;
  }
  const invalid = /^(22|23)/.test(err.code || "");
  res
    .status(invalid ? 409 : 500)
    .json({
      message: invalid
        ? "Duplicate or invalid record. Check values and refresh."
        : "Unable to complete request.",
    });
};
app.use(errors);
app.listen(Number(process.env.PORT || 3001), process.env.HOST || "127.0.0.1");
