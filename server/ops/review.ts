import { Router, type Request, type Response } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Models } from "../models.js";
import { hash, limit } from "../security.js";
import { repository } from "../repository.js";
import { list, filters } from "./shipments.js";
import { orderFor } from "../agent/cards.js";
import { enroll, catalog, reasons } from "./seed.js";

const path = "/api/review",
  channel = "review";
const random = () => randomBytes(32).toString("hex");
function digest(req: Request, name: string) {
  const parts = (req.headers.cookie ?? "")
    .split(/;\s*/)
    .filter((x) => x.startsWith(name + "="));
  if (parts.length !== 1) return "";
  const v = parts[0].slice(name.length + 1);
  return /^[a-f0-9]{64}$/.test(v) ? hash(v) : "";
}
export function reviews(
  m: Models,
  key: Buffer,
  make: (tenant: string) => Router,
  secure = false,
) {
  const api = Router();
  const select = limit(30);
  const updating = new Set<string>();
  const cache = new Map<string, Router>();
  let creating = false;
  const active = () => ({
    channel,
    revoked: false,
    expiresAt: { $gt: new Date() },
  });
  const cookie = (res: Response, name: string, token: string, expires: Date) =>
    res.cookie(name, token, {
      secure,
      httpOnly: true,
      sameSite: "strict",
      expires,
      path: name === "demo_pair" ? path + "/start" : path,
    });
  api.post("/start", limit(12), async (req, res) => {
    const { view, fresh } = z
      .strictObject({
        view: z.enum(["customer", "operator"]),
        fresh: z.boolean().optional(),
      })
      .parse(req.body);
    const pair = digest(req, "demo_pair");
    let owner = pair
      ? await m.sessions.findOne({
          ...active(),
          tokenHash: pair,
          scope: "staff",
          principalId: "pair",
        })
      : null;
    if (!owner || fresh) {
      if (creating) return res.sendStatus(429);
      creating = true;
      try {
        if (
          (await m.sessions.countDocuments({
            ...active(),
            principalId: "pair",
          })) >= 40 ||
          (await m.principals.countDocuments({ subject: "reviewer" })) >= 300
        )
          return res.sendStatus(429);
        const tenant =
          "fixture-demo-" +
          Array.from(randomBytes(24), (n) =>
            String.fromCharCode(97 + (n % 26)),
          ).join("");
        await enroll(m, tenant, key, 4);
        await new m.principals({
          tenant,
          subject: "reviewer",
          role: "operator",
          enabled: true,
        }).save();
        const expiresAt = new Date(Date.now() + 1800000),
          token = random();
        if (owner)
          await m.sessions.updateMany(
            { tenant: owner.get("tenant"), channel },
            { $set: { revoked: true } },
          );
        owner = await new m.sessions({
          tenant,
          channel,
          scope: "staff",
          principalId: "pair",
          expiresAt,
          tokenHash: hash(token),
        }).save();
        cookie(res, "demo_pair", token, expiresAt);
      } finally {
        creating = false;
      }
    }
    const tenant = String(owner.get("tenant")),
      expiresAt = owner.get("expiresAt") as Date;
    const id = String(
      (
        await m.conversations
          .findOne({ tenant, ndrId: "fixture-local-0" })
          .orFail()
      ).get("conversationId"),
    );
    for (const scope of view === "operator"
      ? ["staff", "customer"]
      : ["customer"]) {
      const name = "demo_" + scope,
        known = digest(req, name);
      if (
        known &&
        (await m.sessions.exists({
          ...active(),
          scope,
          tenant,
          tokenHash: known,
          parentHash: owner.get("tokenHash"),
        }))
      )
        continue;
      const token = random();
      await new m.sessions({
        tenant,
        scope,
        channel,
        expiresAt,
        tokenHash: hash(token),
        parentHash: owner.get("tokenHash"),
        ...(scope === "staff"
          ? { principalId: "reviewer" }
          : { conversationId: id }),
      }).save();
      cookie(res, name, token, expiresAt);
    }
    const selected = await m.sessions.findOne({
      ...active(),
      tenant,
      scope: "customer",
      tokenHash: digest(req, "demo_customer"),
      parentHash: owner.get("tokenHash"),
    });
    res.json({ id: selected?.get("conversationId") ?? id });
  });
  api.use(async (req, res, next) => {
    const scope = /^\/chat(?:\/|$)/.test(req.path)
      ? "customer"
      : /^\/ops(?:\/|$)/.test(req.path)
        ? "staff"
        : undefined;
    if (!scope) return res.sendStatus(404);
    const tokenHash = digest(req, "demo_" + scope);
    if (!tokenHash) return res.sendStatus(401);
    const session = await m.sessions.findOne({
      ...active(),
      scope,
      tokenHash,
      ...(scope === "staff" ? { principalId: "reviewer" } : {}),
    });
    if (!session) return res.sendStatus(401);
    const tenant = String(session.get("tenant"));
    if (
      !/^fixture-demo-[a-z]{24}$/.test(tenant) ||
      !(await m.sessions.exists({
        ...active(),
        tenant,
        scope: "staff",
        principalId: "pair",
        tokenHash: session.get("parentHash"),
      }))
    )
      return res.sendStatus(401);
    if (
      scope === "staff" &&
      !(await m.principals.exists({
        tenant,
        subject: "reviewer",
        role: "operator",
        enabled: true,
      }))
    )
      return res.sendStatus(403);
    if (scope === "customer" && req.path.startsWith("/chat/demo/")) {
      const current = String(session.get("conversationId"));
      const repo = repository(m.jobs.db, m, tenant, key);
      const max = 16;
      if (req.method === "GET" && req.path === "/chat/demo/orders") {
        const { rows } = await list(
          m,
          tenant,
          "",
          filters.parse({ size: max }),
        );
        const orders = await Promise.all(
          rows.map(async (r) => ({
            id: r.id,
            reason: r.reason,
            language: r.language,
            state: r.state,
            restriction: r.restriction,
            order: await orderFor(m, tenant, repo.codec, r),
          })),
        );
        return res.json({
          current,
          orders,
          catalog,
          reasons,
          max,
          expires: session.get("expiresAt"),
        });
      }
      if (req.method !== "POST") return res.sendStatus(404);
      const cmd = z
        .discriminatedUnion("op", [
          z.strictObject({
            op: z.literal("create"),
            sku: z.enum(catalog.map((p) => p.sku)),
            language: z.enum(["en", "hi", "hinglish", "ta"]),
            reason: z.enum(reasons),
            current: z.uuid(),
          }),
          z.strictObject({
            op: z.literal("select"),
            id: z.uuid(),
            current: z.uuid(),
          }),
          z.strictObject({
            op: z.literal("tick"),
            version: z.int().nonnegative(),
            current: z.uuid(),
          }),
        ])
        .parse(req.body);
      if (req.path !== "/chat/demo/" + cmd.op) return res.sendStatus(404);
      if (current !== cmd.current || updating.has(tenant))
        return res.sendStatus(409);
      updating.add(tenant);
      try {
        if (cmd.op === "tick") {
          const c = await m.conversations.findOne({
            tenant,
            conversationId: current,
            version: cmd.version,
            owner: "BOT",
            state: { $in: ["CONTACTED", "REMINDED"] },
          });
          const j = await m.jobs.findOne({
            tenant,
            targetId: current,
            kind: { $in: ["remind", "handover"] },
            state: "READY",
          });
          if (!c || !j) return res.sendStatus(409);
          await repo.agent({
            kind: "tick",
            ndrId: String(c.get("ndrId")),
            version: cmd.version,
            clientId: random(),
            now: new Date(String(j.get("dueAt"))).getTime() + 1000,
          });
          return res.json({ ok: true });
        }
        let id: string | undefined;
        if (cmd.op === "create") {
          if ((await m.conversations.countDocuments({ tenant })) >= max)
            return res.sendStatus(429);
          id = await enroll(m, tenant, key, 1, cmd);
        } else {
          id = cmd.id;
          if (!(await m.conversations.exists({ tenant, conversationId: id })))
            return res.sendStatus(404);
        }
        if (!id) return res.sendStatus(409);
        const change = await m.sessions.updateOne(
          { ...active(), tenant, tokenHash, scope, conversationId: current },
          { $set: { conversationId: id } },
        );
        if (!change.matchedCount) return res.sendStatus(409);
        return res.json({ id });
      } finally {
        updating.delete(tenant);
      }
    }
    const choose = req.path.match(
      /^\/ops\/conversations\/([0-9a-f-]+)\/select$/,
    );
    if (scope === "staff" && req.method === "POST" && choose) {
      const conversationId = z.uuid().parse(choose[1]);
      z.strictObject({}).parse(req.body);
      if (!(await m.conversations.exists({ tenant, conversationId })))
        return res.sendStatus(404);
      return select(req, res, async () => {
        try {
          const changed = await m.sessions.updateOne(
            {
              ...active(),
              tenant,
              scope: "customer",
              tokenHash: digest(req, "demo_customer"),
              parentHash: session.get("parentHash"),
            },
            { $set: { conversationId } },
          );
          if (!changed.matchedCount) return res.sendStatus(401);
          res.json({ ok: true });
        } catch {
          res.sendStatus(503);
        }
      });
    }
    res.locals.review = true;
    res.locals.expires = session.get("expiresAt");
    res.locals.scope = scope;
    res.locals.actor = "reviewer";
    res.locals.role = "operator";
    res.locals.id = session.get("conversationId");
    let routes = cache.get(tenant);
    if (!routes) {
      if (cache.size >= 40) cache.delete(cache.keys().next().value!);
      routes = make(tenant);
      cache.set(tenant, routes);
    }
    req.url = "/api" + req.url;
    routes(req, res, next);
  });
  return api;
}
