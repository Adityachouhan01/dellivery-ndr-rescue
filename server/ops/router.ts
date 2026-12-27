import { orderFor, requestChoice } from "../agent/cards.js";
import { allowed, ist } from "../agent/rules.js";
import { normalize } from "../agent/privacy.js";
import { stop } from "../agent/intents.js";
import express, { type Router } from "express";
import { reviews } from "./review.js";
import { accessControl, limit, type Auth } from "../security.js";
import { z } from "zod";
import type { Models } from "../models.js";
import { errors, httpBase } from "../http.js";
import { repository } from "../repository.js";
import { conversations, turn } from "./conversations.js";
import { simulator } from "./simulator.js";
import { metrics, health } from "./metrics.js";
import { filters, history, list } from "./shipments.js";
import { brands, save } from "./brands.js";
import { outcome } from "../controlled.js";
import { evaluator } from "../eval/router.js";
import type { Evidence } from "./evidence.js";
type Binding = Extract<Auth, { mode: "controlled" }> & {
  submit: (input: z.infer<typeof turn>) => Promise<void>;
};
const parseId = z.uuid();
const cursor = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export function workspace(
  m: Models,
  tenant: string,
  key: Buffer,
  access: Exclude<Auth, { mode: "controlled" }> | Binding,
  origin: string,
  ready: () => Promise<boolean>,
  evidence?: () => Promise<Evidence[]>,
) {
  const app = httpBase(origin, "foundation", ready);
  app.use("/api/eval", evaluator());
  const { guard, issue, logout, controlled } = accessControl(
    app,
    m,
    tenant,
    access,
    origin,
  );
  const bridge =
    typeof access !== "string" && access.mode === "controlled"
      ? access
      : undefined;
  if (typeof access === "string") attachReviews(app, m, key, false);
  mount(
    app,
    m,
    tenant,
    key,
    { guard, issue, logout, controlled },
    bridge,
    evidence,
  );
  app.use(errors);
  return app;
}
function mount(
  app: Router,
  m: Models,
  tenant: string,
  key: Buffer,
  { guard, issue, logout, controlled }: ReturnType<typeof accessControl>,
  bridge?: Binding,
  evidence?: () => Promise<Evidence[]>,
) {
  const repo = repository(m.jobs.db, m, tenant, key);
  const service = conversations(
    m,
    tenant,
    key,
    bridge ? undefined : simulator(m, tenant, repo.codec),
  );
  const before = (query: unknown) =>
    z
      .strictObject({ before: cursor.default(Number.MAX_SAFE_INTEGER) })
      .parse(query).before;
  const actions = limit(45),
    diagnostics = limit(6);
  const ops = express.Router();
  app.use("/api/ops", guard("staff"), ops);
  ops.get("/session", (_, res) =>
    res.json({
      role: res.locals.role,
      review: !!res.locals.review,
      expires: res.locals.expires,
      mode: controlled ? "controlled" : "persistent-fixtures",
      caseId: controlled?.id,
      archive: !!evidence,
    }),
  );
  ops.post("/logout", logout);
  ops.use((req, res, next) => {
    if (controlled) {
      const id = controlled.id;
      const allow =
        req.method === "GET"
          ? [
              "/shipments/" + id,
              "/conversations/" + id,
              "/shipments/" + id + "/timeline",
            ]
          : ["/conversations/" + id + "/preview"];
      if (!allow.includes(req.path)) return res.sendStatus(403);
    }
    if (req.method !== "GET") return actions(req, res, next);
    next();
  });
  ops.get("/metrics", async (req, res) =>
    res.json(await metrics(m, tenant, filters.parse(req.query))),
  );
  ops.get("/automation", async (_, res) =>
    res.locals.role === "manager"
      ? res.json(await health(m, tenant))
      : res.sendStatus(403),
  );
  ops.get("/evidence", diagnostics, async (_, res) => {
    if (!evidence || res.locals.role !== "manager") return res.sendStatus(403);
    try {
      res.json(await evidence());
    } catch {
      res.sendStatus(503);
    }
  });
  ops.get("/brands", async (_, res) => res.json(await brands(m, tenant)));
  ops.patch("/brands/:brand", async (req, res) => {
    if (res.locals.role !== "manager") return res.sendStatus(403);
    if (!(await save(m, tenant, req.params.brand, req.body)))
      return res.sendStatus(409);
    res.json({ ok: true });
  });
  ops.get(["/shipments", "/conversations", "/exceptions"], async (req, res) => {
    const q = filters.parse(req.query);
    if (req.path === "/exceptions") q.exception = q.exception || "all";
    res.json(await list(m, tenant, res.locals.actor, q));
  });
  ops.get("/shipments/:id/timeline", async (req, res) =>
    res.json(
      await history(
        m,
        tenant,
        parseId.parse(req.params.id),
        z.strictObject({ after: cursor.default(0) }).parse(req.query).after,
      ),
    ),
  );
  ops.get(["/shipments/:id", "/conversations/:id"], async (req, res) => {
    const id = parseId.parse(req.params.id);
    const [row] = (
      await list(m, tenant, res.locals.actor, filters.parse({}), id)
    ).rows;
    if (!row) return res.sendStatus(404);
    res.json({
      row,
      order: await orderFor(m, tenant, repo.codec, row),
      ...(await service.messages(id, false, before(req.query))),
    });
  });
  ops.post("/conversations/:id/card", async (req, res) => {
    const id = parseId.parse(req.params.id);
    const input = z
      .strictObject({
        version: z.int().nonnegative(),
        revision: z.int().nonnegative(),
        clientId: z.uuid(),
        choice: requestChoice,
        note: z.string().trim().min(1).max(500).optional(),
      })
      .parse(req.body);
    if ((input.choice === "note") !== !!input.note) return res.sendStatus(400);
    try {
      await service.manual(
        id,
        res.locals.actor,
        "reply",
        input.version,
        { ...input, text: input.note ?? input.choice },
        input.choice,
      );
      res.json({ ok: true });
    } catch {
      res.sendStatus(409);
    }
  });
  ops.post("/conversations/:id/:op", async (req, res) => {
    const id = parseId.parse(req.params.id);
    const op = z
      .enum(["takeover", "resume", "reply", "preview"])
      .parse(req.params.op);
    if (op === "preview") {
      if (
        res.locals.role !== "manager" ||
        !(await m.conversations.exists({ tenant, conversationId: id }))
      )
        return res.sendStatus(403);
      z.strictObject({ version: z.int().nonnegative().optional() }).parse(
        req.body,
      );
      await issue(req, res, "customer", id);
      return res.json({ ok: true });
    }
    const input = op === "reply" ? turn.parse(req.body) : undefined;
    const version =
      input?.version ??
      z.strictObject({ version: z.int().nonnegative() }).parse(req.body)
        .version;
    try {
      await service.manual(id, res.locals.actor, op, version, input);
      res.json({ ok: true });
    } catch {
      res.sendStatus(409);
    }
  });
  app.use("/api/chat", guard("customer"));
  app.get("/api/chat", async (req, res) => {
    const id = res.locals.id;
    const [row] = (await list(m, tenant, "", filters.parse({}), id)).rows;
    if (!row) return res.sendStatus(404);
    const {
      brand,
      awb,
      version,
      revision,
      restriction,
      state,
      owner,
      language,
    } = row;
    const b = controlled
      ? undefined
      : (await brands(m, tenant)).find((x) => x.label === brand);
    const verified =
      row.action === "VERIFIED" && state === "VERIFIED" && row.evidence
        ? outcome(
            row.kind as Parameters<typeof outcome>[0],
            language as Parameters<typeof outcome>[1],
          )
        : "";
    res.json({
      controlled: !!controlled,
      review: !!res.locals.review,
      expires: res.locals.expires,
      order: await orderFor(m, tenant, repo.codec, row),
      dates: [0, 1, 2, 3]
        .map((n) => ist(Date.now(), n))
        .filter((d) => allowed(d, Date.now())),
      action: row.action,
      evidence: row.evidence,
      kind: row.kind,
      session: id,
      reason: row.reason,
      intent: row.intent,
      brand,
      awb,
      version,
      revision,
      restriction,
      state,
      owner,
      language,
      verified,
      support: controlled ? "Dellivery Support" : (b?.supportName ?? brand),
      tone: b?.tone,
      ...(await service.messages(id, true, before(req.query))),
    });
  });
  const turns = limit(60);
  app.post(
    "/api/chat/messages",
    (req, res, next) => {
      const text: unknown = req.body?.text;
      if (
        typeof text === "string" &&
        text.length <= 800 &&
        stop(normalize(text))
      )
        return next();
      return turns(req, res, next);
    },
    async (req, res) => {
      const { session, ...input } = turn
        .extend({ session: z.uuid() })
        .parse(req.body);
      if (res.locals.id !== session) return res.sendStatus(409);
      try {
        if (bridge) await bridge.submit(input);
        else await service.receive(session, input);
        res.json({ ok: true });
      } catch {
        res.sendStatus(409);
      }
    },
  );
  app.use("/api", (_, res) => res.sendStatus(404));
}

function attachReviews(app: Router, m: Models, key: Buffer, secure: boolean) {
  app.use(
    "/api/review",
    reviews(
      m,
      key,
      (scope) => {
        const routes = express.Router();
        mount(routes, m, scope, key, {
          guard: (kind) => (_, res, next) =>
            res.locals.scope === kind ? next() : res.sendStatus(403),
          issue: async () => {
            throw Error("Preview unavailable");
          },
          logout: async (_, res) => {
            await m.sessions.updateMany(
              { tenant: scope, channel: "review" },
              { $set: { revoked: true } },
            );
            res.json({ ok: true });
          },
          controlled: undefined,
        });
        return routes;
      },
      secure,
    ),
  );
}
export function reviewApp(
  m: Models,
  key: Buffer,
  origin: string,
  ready: () => Promise<boolean>,
) {
  const app = httpBase(origin, "review", ready);
  app.use((req, res, next) => {
    res.set("Strict-Transport-Security", "max-age=31536000");
    res.once("finish", () => {
      if (res.statusCode >= 400)
        console.warn(
          JSON.stringify({ event: "review_error", status: res.statusCode }),
        );
    });
    next();
  });
  app.use("/api/eval", evaluator());
  app.use("/api/review", async (req, res, next) => {
    if (!["GET", "HEAD"].includes(req.method)) {
      if (req.get("origin") !== origin) return res.sendStatus(403);
      if (!req.is("application/json")) return res.sendStatus(415);
    }
    if (!(await ready())) return res.sendStatus(503);
    next();
  });
  attachReviews(app, m, key, true);
  app.use((_req, res) => res.sendStatus(404));
  app.use(errors);
  return app;
}
