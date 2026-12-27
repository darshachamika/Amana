import { db, digest } from "./database";
const login = process.env.ADMIN_LOGIN || "",
  password = process.env.ADMIN_PASSWORD || "";
if (!/^[a-z0-9._-]{3,40}$/.test(login) || password.length < 12 || password.length > 256)
  throw Error(
    "Provide ADMIN_LOGIN and ADMIN_PASSWORD (12+ characters) for initial provisioning.",
  );
const encoded = await digest(password);
await db.begin(async (sql) => {
  await sql`SELECT pg_advisory_xact_lock(701936)`;
  if ((await sql`SELECT 1 FROM staff LIMIT 1`).length)
    throw Error("Staff already configured");
  await sql`INSERT INTO staff VALUES (${login},${encoded},'admin',true)`;
});
await db.end();
