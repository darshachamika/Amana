import { useState, useEffect, type ReactNode, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { Panel, Badge, Table } from "./ui";
import "./style.css";
import "./workspace.css";

type Row = Record<string, any>;
const pretty = (s: string) => s.replaceAll("_", " ");
const day = () => new Date().toISOString().slice(0, 10);
async function request(path: string, data?: Row) {
  const r = await fetch("/api/" + path, {
    method: data ? "POST" : "GET",
    headers: { "Content-Type": "application/json", "X-Workspace": "staff" },
    body: data ? JSON.stringify(data) : undefined,
  });
  const j = await r.json();
  if (!r.ok) throw Error(j.message || "Unable to complete request");
  return j;
}
function field(
  name: string,
  title: string,
  type = "text",
  value = "",
  optional = false,
) {
  return (
    <label>
      {title}
      <input
        name={name}
        type={type}
        required={!optional}
        defaultValue={value}
        min={type === "number" ? 0 : undefined}
        step={type === "number" ? "0.01" : undefined}
      />
    </label>
  );
}
const note = (
  <label>
    Reason or notes
    <textarea name="note" required maxLength={500} />
  </label>
);
function App() {
  const [w, W] = useState<Row | null>(),
    [file, F] = useState<Row>(),
    [page, P] = useState("Queue"),
    [id, I] = useState(""),
    [message, M] = useState(""),
    [busy, B] = useState(false),
    [search, Q] = useState(""),
    [lines, L] = useState(1),
    [stage, T] = useState("");
  const [key, K] = useState(() => crypto.randomUUID());
  async function load(selected: string) {
    const next = await request("work");
    const detail = selected ? await request("file/" + selected) : undefined;
    W(next);
    F(detail);
  }
  useEffect(() => {
    load("").catch((e) => {
      W(null);
      if (!e.message.includes("Sign in")) M(e.message);
    });
  }, []);
  const role = w?.role,
    supervisor = role === "supervisor",
    intake = role === "intake",
    admin = role === "admin";
  const claims: Row[] = w?.claims || [],
    policies: Row[] = w?.policies || [];
  const c = claims.find((x) => x.id === id),
    reviewer = role === "review" && c?.reviewer === w?.login;
  const latest = file?.estimates[0];
  const due = claims.filter(
    (x) =>
      x.nextFollowUp && x.nextFollowUp.slice(0, 10) <= day() && !x.handover,
  );
  async function move(to: string, selected = "") {
    if (busy) return;
    M("");
    B(true);
    try {
      await load(selected);
      P(to);
      I(selected);
      Q("");
      T("");
      K(crypto.randomUUID());
      L(1);
      window.scrollTo(0, 0);
    } catch (e) {
      M((e as Error).message);
    } finally {
      B(false);
    }
  }
  function submit(action: string, extra: Row = {}) {
    return async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (busy) return;
      const form = e.currentTarget,
        data = new FormData(form);
      B(true);
      M("");
      try {
        const body: Row = { ...Object.fromEntries(data), ...extra, action };
        if (action === "verify")
          body.accepted = data.get("choice") === "Verify";
        if (action === "status") body.active = data.has("enabled");
        if (action === "upload") {
          const upload = data.get("file") as File;
          if (upload.size > 2097152) throw Error("Maximum file size is 2 MB.");
          body.filename = upload.name;
          body.data = await new Promise((ok, no) => {
            const reader = new FileReader();
            reader.onload = () => ok(String(reader.result).split(",")[1]);
            reader.onerror = no;
            reader.readAsDataURL(upload);
          });
          delete body.file;
        }
        if (action === "estimate")
          body.items = Array.from({ length: lines }, (_, i) => ({
            description: data.get("desc" + i),
            qty: data.get("qty" + i),
            price: data.get("price" + i),
          }));
        const result = await request(
          ["login", "logout"].includes(action) ? action : "action",
          body,
        );
        if (action === "logout") {
          location.reload();
          return;
        }
        const selected = result.id || id;
        await load(selected);
        form.reset();
        K(crypto.randomUUID());
        L(1);
        if (selected) {
          I(selected);
          P("File");
        }
        if (action === "login") P("Queue");
        else M("Saved · " + pretty(action));
      } catch (e) {
        const msg = (e as Error).message;
        if (msg.includes("Sign in with")) W(null);
        M(msg);
      } finally {
        B(false);
        window.scrollTo(0, 0);
      }
    };
  }
  function form(
    action: string,
    title: string,
    children: ReactNode,
    extra: Row = {},
  ) {
    return (
      <form
        className="stack action"
        onSubmit={submit(action, {
          ...(c ? { id, revision: c.revision } : {}),
          ...extra,
        })}
      >
        {children}
        <button disabled={busy}>{title}</button>
      </form>
    );
  }
  const notice = message && (
    <p
      role="status"
      className={message.startsWith("Saved") ? "notice" : "error"}
    >
      {message}
    </p>
  );
  if (w === undefined) return <p>Checking session…</p>;
  if (!w)
    return (
      <main className="sign-in">
        <section className="sign-art">
          <strong>AMANA　/　MOTOR</strong>
          <div className="sign-art-copy">
            <h1>
              Motor claims
              <br />
              workspace
            </h1>
            <p>Policy records, file reviews and handovers.</p>
          </div>
        </section>
        <section className="sign-form">
          <div>
            <small>STAFF ACCESS</small>
            <h1>Sign in</h1>
            {notice}
            {form(
              "login",
              "Sign in",
              <>
                {field("login", "Staff username")}
                {field("password", "Password", "password")}
              </>,
            )}
            <p>Independent academic workspace · Synthetic records only</p>
          </div>
        </section>
      </main>
    );
  const sections = admin
    ? ["Administration"]
    : ["Queue", "Policies", "Renewals", ...(supervisor ? ["Reports"] : [])];
  const rowList = (rows: Row[]) => (
    <Table columns={["Claim", "Policy", "Stage", "Assigned", "Follow-up"]}>
      {rows.map((x) => (
        <tr key={x.id}>
          <td>
            <button onClick={() => move("File", x.id)}>{x.claimNumber}</button>
          </td>
          <td>{x.policyReference}</td>
          <td>{x.handover ? "Handed over" : <Badge stage={x.stage} />}</td>
          <td>{x.assignedOfficer || "Unassigned"}</td>
          <td>{x.nextFollowUp?.slice(0, 10) || "—"}</td>
        </tr>
      ))}
    </Table>
  );
  const matches = (...fields: string[]) =>
    fields.join(" ").toLowerCase().includes(search.toLowerCase().trim());
  const events = (rows: Row[]) => (
    <Panel title="Activity history">
      {rows.map((x) => (
        <div key={x.id} className="event">
          <strong>
            {x.actor} · {x.action}
          </strong>
          <p>{x.note}</p>
          <small>
            {new Date(x.created).toLocaleString()} · {x.subject}
          </small>
        </div>
      ))}
    </Panel>
  );
  return (
    <div className="desk">
      <aside className="sidebar">
        <h2>Amana Motor</h2>
        <nav>
          {sections.map((n) => (
            <button
              className={page === n ? "selected" : "secondary"}
              key={n}
              onClick={() => move(n)}
            >
              {n}
            </button>
          ))}
        </nav>
        <p>
          {w.login} · {role}
        </p>
        {form("logout", "Sign out", null)}
      </aside>
      <main className="staffBody">
        <small>STAFF WORKSPACE　/　SYNTHETIC RECORDS ONLY</small>
        <div className="tools">
          <h1>{admin ? "Administration" : c?.claimNumber || page}</h1>
          <button className="secondary" onClick={() => move(page, id)}>
            Refresh
          </button>
        </div>
        {notice}
        {admin ? (
          <>
            <Panel title="Provision staff">
              {form(
                "staff",
                "Create account",
                <>
                  {field("name", "Username (3–40 lowercase characters)")}
                  {field("password", "Password · 12+ characters", "password")}
                  <label>
                    Role
                    <select name="role">
                      {["intake", "review", "supervisor", "admin"].map((r) => (
                        <option key={r}>{r}</option>
                      ))}
                    </select>
                  </label>
                </>,
              )}
            </Panel>
            <Panel title="Access">
              {w.staff.map((u: Row) => (
                <div className="tools" key={u.login}>
                  {u.login} · {u.role}
                  {!u.enabled
                    ? "Disabled"
                    : u.login !== w.login &&
                      form("disable", "Disable", null, { name: u.login })}
                </div>
              ))}
            </Panel>
            <Panel title="Required documents for new files">
              {form(
                "rules",
                "Publish new version",
                field(
                  "names",
                  "Comma-separated names",
                  "text",
                  w.rules[0].names.join(", "),
                ),
              )}
            </Panel>
          </>
        ) : (
          <>
            {!id && page !== "Reports" && (
              <input
                type="search"
                value={search}
                onChange={(e) => Q(e.target.value)}
                placeholder="Search by policy, vehicle or claim"
                aria-label="Search"
              />
            )}
            {page === "Queue" && (
              <>
                <div className="tools">
                  <b>
                    {claims.length} files · {due.length} follow-ups due
                  </b>
                  <select
                    aria-label="Stage"
                    value={stage}
                    onChange={(e) => T(e.target.value)}
                  >
                    <option value="">All files</option>
                    {[
                      "awaiting_documents",
                      "ready_for_estimate",
                      "under_review",
                      "decision_recorded",
                      "due",
                      "closed",
                    ].map((s) => (
                      <option key={s} value={s}>
                        {pretty(s)}
                      </option>
                    ))}
                  </select>
                </div>
                {claims.length ? (
                  rowList(
                    claims.filter(
                      (x) =>
                        matches(x.claimNumber, x.policyReference) &&
                        (!stage ||
                          (stage === "due"
                            ? due.includes(x)
                            : stage === "closed"
                              ? x.handover
                              : !x.handover && x.stage === stage)),
                    ),
                  )
                ) : (
                  <Panel title="No registered files">
                    <button onClick={() => move("Policies")}>
                      Open policies
                    </button>
                  </Panel>
                )}
              </>
            )}
            {["Policies", "Renewals"].includes(page) && (
              <>
                {page === "Policies" && supervisor && (
                  <Panel title="Add policy record">
                    {form(
                      "policy",
                      "Save policy",
                      <>
                        {field("reference", "Policy reference")}
                        {field("vehicle", "Vehicle alias")}
                        {field("starts", "Starts", "date")}
                        {field("ends", "Ends", "date")}
                        {field("balance", "Outstanding balance", "number", "0")}
                      </>,
                    )}
                  </Panel>
                )}
                {page === "Renewals" && (
                  <p>
                    Academic rule · Active records with zero balance and no open
                    files can advance one year. Earliest expiry first.
                  </p>
                )}
                {!policies.length && (
                  <p>No policies yet. A supervisor can add a policy record.</p>
                )}
                {policies
                  .filter((p) => matches(p.reference, p.vehicle))
                  .map((p) => {
                    const target = {
                      id: p.id,
                      period: p.policyPeriodId,
                      version: p.referenceVersionId,
                    };
                    return (
                      <details
                        className="panel"
                        key={p.id + p.policyPeriodId + p.referenceVersionId}
                      >
                        <summary>
                          {p.reference} · {p.vehicle} ·{" "}
                          {p.ends < day() ? "Expired" : "Ends"} {p.ends}
                        </summary>
                        <p>
                          {p.starts} → {p.ends} ·{" "}
                          {p.active ? "Active" : "Suspended"} · Rs. {p.balance}{" "}
                          outstanding · {p.outstanding} open claims
                        </p>
                        {intake &&
                          page === "Policies" &&
                          form(
                            "register",
                            "Register claim",
                            <>
                              {field("incident", "Incident date", "date")}
                              {field("description", "Incident description")}
                              {field(
                                "garage",
                                "Garage alias",
                                "text",
                                "",
                                true,
                              )}
                              {field(
                                "assessor",
                                "Assessor alias",
                                "text",
                                "",
                                true,
                              )}
                            </>,
                            { ...target, key },
                          )}
                        {supervisor &&
                          (page === "Renewals" ? (
                            form("renew", "Process renewal", note, target)
                          ) : (
                            <>
                              {form(
                                "correct",
                                "Correct reference",
                                <>
                                  {field("reference", "New reference")}
                                  {note}
                                </>,
                                target,
                              )}
                              {form(
                                "status",
                                "Update record",
                                <>
                                  {field(
                                    "balance",
                                    "Outstanding balance",
                                    "number",
                                    p.balance,
                                  )}
                                  {note}
                                  <label>
                                    <input
                                      type="checkbox"
                                      name="enabled"
                                      defaultChecked={p.active}
                                    />{" "}
                                    Active
                                  </label>
                                </>,
                                target,
                              )}
                            </>
                          ))}
                      </details>
                    );
                  })}
              </>
            )}

            {c && file && (
              <section key={id + c.revision}>
                <Panel title={c.policyReference + " · " + c.incident}>
                  <Badge stage={c.stage} />
                  <p>{c.description}</p>
                  <p>
                    {c.garage} {c.assessor}
                  </p>
                  <p>
                    {c.handover ? "Handed over" : c.pendingReason} · Reviewer:{" "}
                    {c.reviewer || "Unassigned"}
                  </p>
                  {!c.handover && (
                    <>
                      {supervisor &&
                        form(
                          "assign",
                          "Assign reviewer",
                          <>
                            <label>
                              Reviewer
                              <select name="reviewer" required>
                                {w.staff
                                  .filter(
                                    (u: Row) =>
                                      u.enabled && u.role === "review",
                                  )
                                  .map((u: Row) => (
                                    <option key={u.login}>{u.login}</option>
                                  ))}
                              </select>
                            </label>
                            {note}
                          </>,
                        )}
                      <details>
                        <summary>Follow-up and notes</summary>
                        {form(
                          "note",
                          "Save note",
                          <>
                            {field(
                              "follow",
                              "Follow-up date",
                              "date",
                              c.nextFollowUp?.slice(0, 10),
                              true,
                            )}
                            {note}
                          </>,
                        )}
                      </details>
                    </>
                  )}
                </Panel>
                <Panel title="Document checklist">
                  {file.docs.map((d: Row) => (
                    <div className="event" key={d.id}>
                      <strong>
                        {d.name} ·{" "}
                        {!d.upload
                          ? "Missing"
                          : d.accepted === null
                            ? "Awaiting verification"
                            : d.accepted
                              ? "Verified"
                              : "Rejected"}
                      </strong>
                      {file.versions
                        .filter((v: Row) => v.item === d.id)
                        .map((v: Row) => (
                          <p key={v.id}>
                            <a href={"/api/download/" + v.id}>
                              v{v.version} · {v.filename}
                            </a>{" "}
                            · {v.author} {v.note}
                          </p>
                        ))}
                      {c.stage === "awaiting_documents" &&
                        intake &&
                        !d.accepted &&
                        form(
                          "upload",
                          "Upload version",
                          <label>
                            PDF, PNG or JPEG · 2 MB maximum
                            <input
                              required
                              type="file"
                              accept=".pdf,.jpg,.jpeg,.png"
                              name="file"
                            />
                          </label>,
                          { item: d.id },
                        )}
                      {reviewer &&
                        d.upload &&
                        d.accepted === null &&
                        form(
                          "verify",
                          "Record verification",
                          <>
                            <select aria-label="Verification" name="choice">
                              <option>Verify</option>
                              <option>Reject</option>
                            </select>
                            {note}
                          </>,
                          { item: d.id },
                        )}
                    </div>
                  ))}
                </Panel>
                {intake && c.stage === "ready_for_estimate" && (
                  <Panel title="New estimate">
                    {form(
                      "estimate",
                      "Submit for review",
                      <>
                        {Array.from({ length: lines }, (_, i) => (
                          <div key={i} className="items">
                            {field("desc" + i, "Work or part")}
                            {field("qty" + i, "Quantity", "number", "1")}
                            {field("price" + i, "Unit price (LKR)", "number")}
                          </div>
                        ))}
                        <div>
                          <button type="button" onClick={() => L(lines + 1)}>
                            Add line
                          </button>
                          {lines > 1 && (
                            <button type="button" onClick={() => L(lines - 1)}>
                              Remove last
                            </button>
                          )}
                        </div>
                        {field("tax", "Tax %", "number", "0")}
                      </>,
                    )}
                  </Panel>
                )}
                {file.estimates.map((e: Row) => (
                  <Panel
                    key={e.id}
                    title={"Estimate v" + e.version + " · Rs. " + e.total}
                  >
                    {e.items.map((line: Row) => (
                      <p key={line.id}>
                        {line.description} · {line.qty} × {line.price}
                      </p>
                    ))}
                    <small>
                      Tax {e.tax}% · Submitted by {e.author}
                    </small>
                    <p>
                      {e.reviewed_by} {e.review}
                    </p>
                    <p>
                      {pretty(e.outcome || "")} {e.reason}
                    </p>
                    {latest.id === e.id &&
                      !e.review &&
                      reviewer &&
                      form("review", "Refer to supervisor", note)}
                    {latest.id === e.id &&
                      e.review &&
                      !e.outcome &&
                      supervisor &&
                      form(
                        "decision",
                        "Record estimate decision",
                        <>
                          <label>
                            Outcome
                            <select required name="outcome">
                              <option value="">Select outcome</option>
                              <option value="changes_requested">
                                Request changes
                              </option>
                              <option value="approved">Approve estimate</option>
                              <option value="rejected">Reject estimate</option>
                            </select>
                          </label>
                          {note}
                        </>,
                      )}
                  </Panel>
                ))}
                {supervisor &&
                  !c.handover &&
                  c.stage === "decision_recorded" && (
                    <Panel title="Complete internal handover">
                      {form("handover", "Complete handover", note)}
                    </Panel>
                  )}
                {events(file.events)}
              </section>
            )}
            {page === "Reports" && supervisor && (
              <>
                <Panel title="Queue summary">
                  <p>
                    {claims.length} claims · {due.length} reminders due
                  </p>
                  <a
                    className="button"
                    download="queue.csv"
                    href={
                      "data:text/csv;charset=utf-8," +
                      encodeURIComponent(
                        [
                          "Claim,Stage,Officer,Closed",
                          ...claims.map((x) =>
                            [
                              x.claimNumber,
                              x.stage,
                              x.assignedOfficer,
                              !!x.handover,
                            ].join(","),
                          ),
                        ].join("\n"),
                      )
                    }
                  >
                    Download CSV
                  </a>
                </Panel>
                {events(w.audit)}
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
