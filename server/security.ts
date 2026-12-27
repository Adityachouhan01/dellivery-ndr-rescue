import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Express, Request, RequestHandler, Response } from "express";
import { z } from "zod";
import type { Models } from "./models.js";

export function localOnly(env: NodeJS.ProcessEnv) {
  if (
    !["development", "test", undefined].includes(env.NODE_ENV) ||
    (env.TRUST_PROXY && env.TRUST_PROXY !== "false")
  )
    throw Error("Local-only configuration");
}
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
// Offline only. A failed vault delivery leaves an inactive identity.
export async function provisionPrincipal(
  m: Models,
  tenant: string,
  subject: string,
  role: "manager" | "operator",
  deliver: (credential: string) => Promise<void>,
) {
  z.string()
    .regex(/^[a-zA-Z0-9_-]{3,80}$/)
    .parse(subject);
  const credential = randomBytes(32).toString("base64url");
  const credentialHash = hash(credential);
  const identity = { tenant, subject, credentialHash };
  await new m.principals({ ...identity, role, enabled: false }).save();
  try {
    await deliver(credential);
  } catch {
    throw Error("Provisioning unavailable");
  }
  const activated = await m.principals.updateOne(
    { ...identity, enabled: false },
    { $set: { enabled: true } },
  );
  if (activated.modifiedCount !== 1) throw Error("Provisioning unavailable");
}
export function limit(max: number, windowMs = 60000): RequestHandler {
  // Each listener is local and dedicated. Do not trust forwarding headers.
  let next = 0,
    used = 0;
  return (_, res, done) => {
    const now = Date.now();
    if (now >= next) {
      next = now + windowMs;
      used = 0;
    }
    if (++used > max) {
      res
        .set("Retry-After", String(Math.ceil((next - now) / 1000)))
        .status(429)
        .json({ error: "Retry later" });
      return;
    }
    done();
  };
}
export function headers(app: Express) {
  app.disable("x-powered-by");
  app.set("trust proxy", false);
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
    });
    if (req.secure) res.set("Strict-Transport-Security", "max-age=31536000");
    res.setTimeout(85000, () => {
      if (!res.headersSent) res.status(503).end();
      else res.destroy();
    });
    next();
  });
}
type Scope = "staff" | "customer";
export type Auth =
  | string
  | { mode: "individual" }
  | { mode: "controlled"; code: string; subject: string; id: string };
const readCookie = (req: Request, scope: Scope) => {
  const entries = (req.headers.cookie ?? "")
    .split(/;\s*/)
    .filter((x) => x.startsWith("ndr_" + scope + "="));
  if (entries.length !== 1) return;
  const v = entries[0].slice(entries[0].indexOf("=") + 1);
  if (v && v.length <= 128) return hash(v);
};
export function accessControl(
  app: Express,
  m: Models,
  tenant: string,
  auth: Auth,
  origin: string,
) {
  const individual = typeof auth !== "string" && auth.mode === "individual";
  const controlled =
    typeof auth !== "string" && auth.mode === "controlled" ? auth : undefined;
  const code = typeof auth === "string" ? auth : controlled?.code;
  const host = new URL(origin);
  const channel = controlled
    ? "controlled"
    : individual
      ? "individual"
      : "local";
  if (
    host.origin !== origin ||
    (individual && host.protocol !== "https:") ||
    (!individual &&
      (!["localhost", "127.0.0.1"].includes(host.hostname) ||
        !code ||
        code.length < 20))
  )
    throw Error("Authentication configuration refused");
  if (!individual) localOnly(process.env);
  const cookie = {
    sameSite: "strict" as const,
    secure: host.protocol === "https:",
    httpOnly: true,
    path: "/api",
  };
  const revoke = async (req: Request, scope: Scope) => {
    const tokenHash = readCookie(req, scope);
    if (tokenHash)
      await m.sessions.updateMany(
        {
          tenant,
          channel,
          $or: [
            { scope, tokenHash },
            ...(scope === "staff" ? [{ parentHash: tokenHash }] : []),
          ],
        },
        { $set: { revoked: true } },
      );
  };
  async function issue(req: Request, res: Response, scope: Scope, id: string) {
    await revoke(req, scope);
    const token = randomBytes(32).toString("hex");
    const maxAge = controlled
      ? 600000
      : scope === "customer"
        ? 1800000
        : 28800000;
    const fields =
      scope === "staff"
        ? { principalId: id }
        : { conversationId: id, parentHash: res.locals.token };
    await new m.sessions({
      tenant,
      scope,
      channel,
      tokenHash: hash(token),
      expiresAt: new Date(Date.now() + maxAge),
      ...fields,
    }).save();
    res.cookie("ndr_" + scope, token, { ...cookie, maxAge });
  }
  app.use("/api", (req, res, next) => {
    if (individual && !req.secure) return res.sendStatus(403);
    if (controlled && req.headers.host !== host.host)
      return res.sendStatus(403);
    if (
      req.method !== "GET" &&
      (req.headers.origin !== origin ||
        !req.is("application/json") ||
        req.headers["sec-fetch-site"] === "cross-site")
    )
      return res.sendStatus(403);
    if (m.jobs.db.readyState !== 1) return res.sendStatus(503);
    next();
  });
  app.post("/api/session", limit(8), async (req, res) => {
    const input = z.strictObject({ code: z.string().max(128) }).parse(req.body);
    const digest = hash(input.code);
    if (code && !timingSafeEqual(Buffer.from(hash(code)), Buffer.from(digest)))
      return res.sendStatus(401);
    if (individual && !/^[A-Za-z0-9_-]{43}$/.test(input.code))
      return res.sendStatus(401);
    const p = await m.principals.findOne({
      tenant,
      enabled: true,
      ...(individual
        ? { credentialHash: digest }
        : { subject: controlled?.subject ?? "local-manager" }),
    });
    if (!p) return res.sendStatus(401);
    await revoke(req, "customer");
    res.clearCookie("ndr_customer", cookie);
    await issue(req, res, "staff", String(p.get("subject")));
    res.json({ ok: true });
  });
  const guard =
    (scope: Scope): RequestHandler =>
    async (req, res, next) => {
      const tokenHash = readCookie(req, scope);
      if (!tokenHash) return res.sendStatus(401);
      const now = new Date();
      const session = await m.sessions.findOne({
        tenant,
        scope,
        tokenHash,
        channel,
        expiresAt: { $gt: now },
        revoked: false,
      });
      if (!session) return res.sendStatus(401);
      if (scope === "staff") {
        const p = await m.principals.findOne({
          tenant,
          subject: session.get("principalId"),
          enabled: true,
        });
        if (!p || (controlled && p.get("subject") !== controlled.subject))
          return res.sendStatus(403);
        res.locals.actor = p.get("subject");
        res.locals.role = p.get("role");
      } else {
        const parent = session.get("parentHash");
        if (!parent) return res.sendStatus(401);
        const staff = await m.sessions.findOne({
          tenant,
          scope: "staff",
          tokenHash: parent,
          channel,
          revoked: false,
          expiresAt: { $gt: now },
        });
        if (
          !staff ||
          (controlled && staff.get("principalId") !== controlled.subject) ||
          !(await m.principals.exists({
            tenant,
            subject: staff.get("principalId"),
            enabled: true,
            role: "manager",
          }))
        )
          return res.sendStatus(401);
        res.locals.id = session.get("conversationId");
        if (controlled && res.locals.id !== controlled.id)
          return res.sendStatus(403);
      }
      res.locals.token = tokenHash;
      next();
    };
  const logout: RequestHandler = async (req, res) => {
    await revoke(req, "staff");
    await revoke(req, "customer");
    res
      .clearCookie("ndr_staff", cookie)
      .clearCookie("ndr_customer", cookie)
      .json({ ok: true });
  };
  return { guard, issue, logout, controlled };
}
