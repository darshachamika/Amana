import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
if (process.env.TEST_EMPTY_DB !== "yes")
  throw Error("Run against a disposable empty database only");
const password = randomBytes(24).toString("hex");
process.env.ADMIN_LOGIN = "root";
process.env.ADMIN_PASSWORD = password;
function run(file) {
  return spawn(
    process.execPath,
    ["--import", "tsx", "backend/" + file + ".ts"],
    { stdio: "inherit" },
  );
}
assert.equal((await once(run("setup"), "exit"))[0], 0);
const cookies = {};
let proc;
async function start() {
  proc = run("server");
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 150));
    try {
      if ((await fetch("http://127.0.0.1:3001/health")).ok) return;
    } catch {}
  }
  throw Error("Server failed");
}
async function req(actor, body, path = "action", status = 200) {
  const r = await fetch("http://127.0.0.1:3001/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "content-type": "application/json",
      "X-Workspace": "staff",
      cookie: cookies[actor] || "",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.headers.has("set-cookie"))
    cookies[actor] = r.headers.get("set-cookie").split(";")[0];
  const result = await r.json();
  assert.equal(
    r.status,
    status,
    path + " " + body?.action + " " + JSON.stringify(result),
  );
  return result;
}
try {
  await start();
  await req("guest", null, "work", 401);
  await req("root", { login: "root", password }, "login");
  for (const role of ["review", "intake", "supervisor"]) {
    await req("root", { action: "staff", name: role, role, password });
    await req(role, { login: role, password }, "login");
  }
  await req("supervisor", {
    action: "policy",
    reference: "SYN-123",
    vehicle: "TEST-123",
    starts: "2025-01-01",
    ends: "2025-12-31",
    balance: "0",
  });
  const [p] = (await req("intake", null, "work")).policies;
  const policy = {
    id: p.id,
    period: p.policyPeriodId,
    version: p.referenceVersionId,
    note: "test",
  };
  const input = {
    ...policy,
    action: "register",
    incident: "2025-05-05",
    description: "Synthetic incident",
    key: randomUUID(),
  };
  const [{ id }, retry] = await Promise.all([
    req("intake", input),
    req("intake", input),
  ]);
  assert.equal(id, retry.id);
  await req("supervisor", { ...policy, action: "renew" }, "action", 400);
  let rev = 0;
  const act = async (actor, action, other = {}, status = 200) => {
    await req(
      actor,
      { id, action, revision: rev, note: "test", ...other },
      "action",
      status,
    );
    if (status === 200) rev++;
  };
  const file = () => req("intake", null, "file/" + id);
  await act("supervisor", "assign", { reviewer: "review" });
  const list = (await file()).docs;
  assert.equal(list.length, 3);
  for (const doc of list) {
    const item = doc.id;
    await act("intake", "upload", {
      item,
      data: Buffer.from("%PDF-1.4 synthetic").toString("base64"),
      filename: "test.pdf",
    });
    await act("intake", "verify", { item, accepted: true }, 403);
    await act("review", "verify", { item, accepted: true });
  }
  for (const outcome of ["changes_requested", "approved"]) {
    await act("intake", "estimate", {
      tax: "10",
      items: [{ description: "Test", qty: "2", price: "30" }],
    });
    await act("supervisor", "decision", { outcome }, 400);
    await act("review", "review");
    await act("root", "decision", { outcome }, 403);
    await act("supervisor", "decision", { outcome });
  }
  await act("supervisor", "handover");
  await req("supervisor", { ...policy, action: "renew" });
  await req("supervisor", { ...policy, action: "renew" }, "action", 409);
  proc.kill();
  await once(proc, "exit");
  await start();
  const f = await file();
  assert.equal(f.estimates.length, 2);
  assert.equal(Number(f.estimates[0].total), 66);
  assert.equal(f.versions.length, 3);
  await req("intake", {}, "logout");
  await req("intake", null, "work", 401);
  console.log("Workflow integration passed");
} finally {
  proc?.kill();
}
