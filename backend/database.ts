import postgres from "postgres";
import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
if (!process.env.DATABASE_URL)
  throw Error("Set DATABASE_URL. No in-memory storage is available.");
export const db = postgres(process.env.DATABASE_URL, {
  connection: { search_path: "amana,public" },
  connect_timeout: 10,
});
export const token = () => randomBytes(32).toString("hex");
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export async function digest(password: string, salt = token()) {
  const key = await new Promise<Buffer>((ok, no) =>
    scrypt(
      password,
      salt,
      64,
      { N: 32768, r: 8, p: 3, maxmem: 67108864 },
      (e, k) => (e ? no(e) : ok(k)),
    ),
  );
  return salt + ":" + key.toString("hex");
}
export async function matches(password: string, value: string) {
  const actual = await digest(password, value.split(":")[0]);
  return (
    actual.length === value.length &&
    timingSafeEqual(Buffer.from(actual), Buffer.from(value))
  );
}
