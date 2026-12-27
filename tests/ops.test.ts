import { beforeAll, afterAll, it, expect } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import request from "supertest";
import { openDatabase, type Store } from "../server/database.js";
import { enroll } from "../server/ops/seed.js";
import { reviewApp, workspace } from "../server/ops/router.js";
import { isolated } from "./restart.mjs";
import type { Case } from "../server/ops/shipments.js";
import { ist, allowed } from "../server/agent/rules.js";
import { mask } from "../server/ops/conversations.js";
const key = randomBytes(32),
  access = randomBytes(24).toString("hex"),
  origin = "http://127.0.0.1:5199",
  tenant = "fixture-console";
let replica: MongoMemoryReplSet,
  db: Store,
  app: ReturnType<typeof workspace>,
  agent: ReturnType<typeof request.agent>,
  rows: Case[];
beforeAll(async () => {
  const exe = resolve("work/mongod/mongod.exe");
  replica = await MongoMemoryReplSet.create({
    binary: {
      version: "8.0.12",
      downloadDir: resolve("work/replica-binaries"),
      systemBinary: existsSync(exe) ? exe : undefined,
    },
    replSet: { count: 1, storageEngine: "wiredTiger", ip: "127.0.0.1" },
  });
  db = await openDatabase(isolated(replica.getUri()));
  await enroll(db.models, tenant, key, 12);
  app = workspace(db.models, tenant, key, access, origin, db.ready);
  agent = request.agent(app);
  await agent
    .post("/api/session")
    .set("Origin", origin)
    .send({ code: access })
    .expect(200);
  rows = (await agent.get("/api/ops/shipments?size=12").expect(200)).body.rows;
}, 60000);
afterAll(async () => {
  await db?.close();
  await replica?.stop();
}, 30000);
const path = (i: number) => "/api/ops/conversations/" + rows[i].id;
const row = async (i: number) =>
  (await agent.get(path(i)).expect(200)).body.row as Case;
const post = (url: string, data: object) =>
  agent.post(url).set("Origin", origin).send(data);
async function open(i: number) {
  await post(path(i) + "/preview", {}).expect(200);
  return (await agent.get("/api/chat").expect(200)).body;
}
const input = (r: Case, text: string) => ({
  text,
  version: r.version,
  revision: r.revision,
  clientId: randomUUID(),
  session: r.id,
});
it("blocks missing staff, customer and wrong credentials", async () => {
  await request(app).get("/api/ops/metrics").expect(401);
  await request(app).get("/api/chat").expect(401);
  await request(app)
    .post("/api/session")
    .set("Origin", origin)
    .send({ code: "wrong" })
    .expect(401);
});
it("rejects foreign origins and tenant parameters", async () => {
  await agent
    .post(path(0) + "/preview")
    .set("Origin", "http://example.org")
    .send({})
    .expect(403);
  await agent.get("/api/ops/shipments?tenant=foreign").expect(400);
});
it("conceals other tenants' case and message records", async () => {
  const other = await db.scope("fixture-other").create({
    ndrId: "fixture-t",
    awb: "fixture-test",
    contact: "fixture-isolated",
  });
  await agent.get("/api/ops/shipments/" + other).expect(404);
  await post("/api/ops/conversations/" + other + "/preview", {}).expect(403);
  expect((await agent.get("/api/ops/metrics")).body.total).toBe(12);
});
it("paginates in stable order and bounds queries", async () => {
  const { body } = await agent
    .get("/api/ops/shipments?page=2&size=3")
    .expect(200);
  expect(body.rows).toEqual(rows.slice(3, 6));
  await agent.get("/api/ops/shipments?size=2000").expect(400);
});
it("combines AWB, owner, language, reason, brand and date", async () => {
  const { body } = await agent.get(
    "/api/ops/shipments?q=DL84972631&brand=boAt&language=en&owner=BOT&reason=FUTURE_DELIVERY_REQUESTED&from=2020-01-01",
  );
  expect(body.total).toBe(1);
  expect((await agent.get("/api/ops/shipments?q=unknown")).body.total).toBe(0);
  expect(JSON.stringify(body)).not.toMatch(
    /identity|draft|payload|secret|tokenHash/,
  );
});
it("aggregates actual cases without counting STOP as recovery", async () => {
  const { body } = await agent.get("/api/ops/metrics").expect(200);
  expect(body).toMatchObject({
    total: 12,
    open: 8,
    resolved: 4,
    verified: 3,
    holds: 1,
    initiated: 11,
    review: 2,
    responses: 7,
  });
  expect((await agent.get("/api/ops/metrics?brand=missing")).body.total).toBe(
    0,
  );
});
it("returns chronological history and a single verified event", async () => {
  const { body } = await agent.get(
    "/api/ops/shipments/" + rows[10].id + "/timeline",
  );
  const seq = body.events.map((e: { seq: number }) => e.seq);
  expect(seq).toEqual([...new Set(seq)].sort((a, b) => Number(a) - Number(b)));
  expect(
    body.events.filter((e: { kind: string }) => e.kind === "TMS_VERIFIED"),
  ).toHaveLength(1);
  expect(
    (
      await agent.get(
        "/api/ops/shipments/" + rows[10].id + "/timeline?after=" + seq.at(-1),
      )
    ).body.events,
  ).toEqual([]);
});
it("reports holds and suppression without enabling manual override", async () => {
  expect(
    (await agent.get("/api/ops/exceptions")).body.total,
  ).toBeGreaterThanOrEqual(4);
  for (const i of [7, 8])
    await post(path(i) + "/takeover", { version: rows[i].version }).expect(409);
  const c = await open(7);
  expect(c.restriction).toBe("Hold");
  await post("/api/chat/messages", input(rows[7], "hello")).expect(409);
});
it("keeps the operator and customer credentials separate", async () => {
  await open(0);
  await post("/api/chat/messages", input(rows[3], "hello")).expect(409);
  expect((await agent.get("/api/chat")).body).not.toHaveProperty("identity");
});
it("prevents unowned replies and serializes concurrent takeovers", async () => {
  const r = rows[3],
    base = path(3);
  await post(base + "/reply", {
    version: r.version,
    clientId: randomUUID(),
    revision: 0,
    text: "Test",
  }).expect(409);
  const race = await Promise.all(
    [1, 2].map(() => post(base + "/takeover", { version: r.version })),
  );
  expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await row(3)).mine).toBe(true);
});
it("pauses AI, persists human replies and revalidates handback", async () => {
  const r = await row(3);
  await open(3);
  await post("/api/chat/messages", input(r, "yes")).expect(200);
  const managed = await row(3);
  expect(managed.owner).toBe("HUMAN");
  await post(path(3) + "/reply", {
    version: managed.version,
    clientId: randomUUID(),
    revision: managed.revision,
    text: "Test reply",
  }).expect(200);
  expect((await agent.get("/api/chat")).body.items.at(-1).sender).toBe(
    "operator",
  );
  await post(path(3) + "/resume", { version: r.version }).expect(409);
  await post(path(3) + "/resume", { version: (await row(3)).version }).expect(
    200,
  );
  expect((await row(3)).owner).toBe("BOT");
});
it("makes STOP win despite stale takeover version", async () => {
  const r = rows[1];
  await open(1);
  await post(path(1) + "/takeover", { version: r.version }).expect(200);
  await post("/api/chat/messages", input(r, "STOP")).expect(200);
  const blocked = await row(1);
  expect(blocked.restriction).toBe("Suppressed");
  await post(path(1) + "/resume", { version: blocked.version }).expect(409);
});
it("customer confirms once, agent executes and operator receives verified evidence", async () => {
  await open(0);
  const day = [1, 2, 3]
    .map((d) => ist(Date.now(), d))
    .find((d) => allowed(d, Date.now()));
  const first = input(rows[0], day + " morning");
  await post("/api/chat/messages", first).expect(200);
  await post("/api/chat/messages", first).expect(200);
  const proposal = await row(0);
  expect(proposal.state).toBe("CONFIRMING");
  expect((await agent.get("/api/chat")).body.verified).toBe("");
  const yes = input(proposal, "yes");
  await post("/api/chat/messages", yes).expect(200);
  await post("/api/chat/messages", yes).expect(200);
  expect((await row(0)).evidence).toBe("REATTEMPT_SCHEDULED");
  expect((await agent.get("/api/chat")).body.verified).toContain("scheduled");
  expect(
    await db.models.actions.countDocuments({
      tenant,
      conversationId: rows[0].id,
    }),
  ).toBe(1);
});
it("validates manager policy and prevents forbidden reservations", async () => {
  const endpoint = "/api/ops/brands/boAt";
  const brand = {
    supportName: "Dellivery Support",
    languages: ["en", "hi", "ta", "hinglish"],
    actions: [],
    version: 0,
    tone: "friendly",
  };
  await agent
    .patch(endpoint)
    .set("Origin", origin)
    .send({ ...brand, stop: false })
    .expect(400);
  await agent.patch(endpoint).set("Origin", origin).send(brand).expect(200);
  await agent.patch(endpoint).set("Origin", origin).send(brand).expect(409);
  await open(5);
  await post(
    "/api/chat/messages",
    input(rows[5], "online pay karna hai"),
  ).expect(200);
  expect((await row(5)).state).toBe("REVIEW");
  expect((await row(5)).action).toBe("NONE");
});
it("does not allow a staff operator to change brand settings", async () => {
  const token = randomUUID();
  await new db.models.principals({
    tenant,
    subject: "reader",
    role: "operator",
  }).save();
  await new db.models.sessions({
    tenant,
    scope: "staff",
    principalId: "reader",
    tokenHash: createHash("sha256").update(token).digest("hex"),
    expiresAt: new Date(Date.now() + 10000),
  }).save();
  await request(app)
    .patch("/api/ops/brands/boAt")
    .set("Cookie", "ndr_staff=" + token)
    .set("Origin", origin)
    .send({})
    .expect(403);
});
it("keeps disabled evaluation and synthetic snapshot APIs separate", async () => {
  await agent.post("/api/eval/conversations").send({}).expect(503);
  await agent.get("/api/snapshot").expect(404);
  await agent.get("/api/ops/evidence").expect(403);
});
it("presents real job counts and masks private staff text", async () => {
  const { body } = await agent.get("/api/ops/automation").expect(200);
  expect(body.jobs.length).toBeGreaterThan(0);
  expect(body.lastSync).toBeNull();
  expect(mask("call 0000000000")).not.toContain("0000000000");
  expect(mask("12 Test Road")).not.toContain("Test Road");
});
it("invalidates the staff session on logout", async () => {
  await post("/api/ops/logout", {}).expect(200);
  await agent.get("/api/ops/metrics").expect(401);
});
it("rejects revoked and expired staff sessions before any listing", async () => {
  for (const expired of [false, true]) {
    const token = randomUUID();
    await new db.models.sessions({
      tenant,
      scope: "staff",
      tokenHash: createHash("sha256").update(token).digest("hex"),
      principalId: "local-manager",
      expiresAt: new Date(Date.now() + (expired ? -1000 : 60000)),
      revoked: !expired,
    }).save();
    await request(app)
      .get("/api/ops/shipments")
      .set("Cookie", "ndr_staff=" + token)
      .expect(401);
  }
});
it("rotates local cookies and revokes linked customer previews on logout", async () => {
  const staff = request.agent(app);
  const login = () =>
    staff.post("/api/session").set("Origin", origin).send({ code: access });
  const old = (
    (await login().expect(200)).headers["set-cookie"] as unknown as string[]
  )
    .find((s: string) => s.startsWith("ndr_staff="))!
    .split(";")[0];
  await login().expect(200);
  await request(app).get("/api/ops/session").set("Cookie", old).expect(401);
  const preview = await staff
    .post(path(2) + "/preview")
    .set("Origin", origin)
    .send({})
    .expect(200);
  const token = preview.headers["set-cookie"][0].split(";")[0];
  await request(app).get("/api/ops/metrics").set("Cookie", token).expect(401);
  await staff
    .post("/api/ops/logout")
    .set("Origin", origin)
    .send({})
    .expect(200);
  await request(app).get("/api/chat").set("Cookie", token).expect(401);
});
it("rejects untrusted input, missing origins, oversized messages and unsafe pagination", async () => {
  const client = request.agent(app);
  await client.post("/api/session").send({ code: access }).expect(403);
  await client
    .post("/api/session")
    .set("Origin", origin)
    .send({ code: access })
    .expect(200);
  await client
    .post("/api/session")
    .set("Origin", origin)
    .send({ code: "x".repeat(9000) })
    .expect(413);
  for (const suffix of [
    "?q%5Bfield%5D=test",
    "?sort=arbitrary",
    "?page=-1",
    "?from=unknown",
  ])
    await client.get("/api/ops/shipments" + suffix).expect(400);
  await client
    .post(path(2) + "/preview")
    .set("Origin", origin)
    .send({ tenant: "other" })
    .expect(400);
  const r = await client.get("/api/ops/session").expect(200);
  expect(r.headers["x-frame-options"]).toBe("DENY");
  expect(r.headers["referrer-policy"]).toBe("no-referrer");
});
it("bounds login attempts independently of conversation access", async () => {
  const limited = workspace(db.models, tenant, key, access, origin, db.ready);
  for (let n = 0; n < 8; n++)
    await request(limited)
      .post("/api/session")
      .set("Origin", origin)
      .send({ code: "invalid" })
      .expect(401);
  await request(limited)
    .post("/api/session")
    .set("Origin", origin)
    .send({ code: "invalid" })
    .expect(429)
    .expect("Retry-After", /\d+/);
});
it("binds the controlled browser to one case and refuses general workspace access", async () => {
  const id = rows[2].id;
  const bound = workspace(
    db.models,
    tenant,
    key,
    {
      mode: "controlled",
      id,
      subject: "local-manager",
      code: access,
      submit: async () => {
        throw Error("Unavailable");
      },
    },
    origin,
    db.ready,
  );
  await request(bound)
    .post("/api/session")
    .set("Origin", origin)
    .send({ code: access })
    .expect(403);
  const client = request.agent(bound).set("Host", new URL(origin).host);
  await client
    .post("/api/session")
    .set("Origin", origin)
    .send({ code: access })
    .expect(200);
  await client.get(path(2)).expect(200);
  await client.get(path(3)).expect(403);
  await client.get("/api/ops/metrics").expect(403);
  await client
    .post(path(2) + "/takeover")
    .set("Origin", origin)
    .send({ version: 1 })
    .expect(403);
  await client
    .post(path(2) + "/preview")
    .set("Origin", origin)
    .send({})
    .expect(200);
  await client
    .post("/api/chat/messages")
    .set("Origin", origin)
    .send(input(rows[2], "yes"))
    .expect(409);
  expect((await client.get("/api/chat")).body.verified).toBe("");
});
it("keeps other tenant jobs, actions and timeline outside authorized writes", async () => {
  const isolatedApp = workspace(
    db.models,
    tenant,
    key,
    access,
    origin,
    db.ready,
  );
  const client = request.agent(isolatedApp);
  await client
    .post("/api/session")
    .set("Origin", origin)
    .send({ code: access })
    .expect(200);
  const id = await db
    .scope("fixture-neighbor")
    .create({ ndrId: "fixture-n", awb: "fixture-s", contact: "fixture-c" });
  const response = await client
    .get("/api/ops/shipments/" + id + "/timeline")
    .expect(200);
  expect(response.body.events).toHaveLength(0);
  await client
    .post("/api/ops/conversations/" + id + "/takeover")
    .set("Origin", origin)
    .send({ version: 0 })
    .expect(409);
  expect(
    await db.models.actions.countDocuments({ tenant: "fixture-neighbor" }),
  ).toBe(0);
  expect(
    await db.models.jobs.countDocuments({
      tenant: "fixture-neighbor",
      state: "READY",
    }),
  ).toBe(1);
});

import { provisionPrincipal, hash } from "../server/security.js";
it("activates named credentials only after private delivery and stores the digest", async () => {
  let delivered = "";
  await provisionPrincipal(
    db.models,
    tenant,
    "secure-operator",
    "operator",
    async (value) => {
      delivered = value;
    },
  );
  const p = await db.models.principals
    .findOne({ tenant, subject: "secure-operator", enabled: true })
    .orFail();
  expect(delivered.length).toBe(43);
  expect(p.get("credentialHash") === hash(delivered)).toBe(true);
  expect(JSON.stringify(p).includes(delivered)).toBe(false);
  await expect(
    provisionPrincipal(
      db.models,
      tenant,
      "disabled-operator",
      "operator",
      async () => {
        throw Error("synthetic failure");
      },
    ),
  ).rejects.toThrow("Provisioning unavailable");
  expect(
    await db.models.principals.exists({
      tenant,
      subject: "disabled-operator",
      enabled: true,
    }),
  ).toBeNull();
});
it("denies a preview after expiry or loss of its parent role", async () => {
  const test = "fixture-expiration",
    code = randomBytes(32).toString("hex");
  await enroll(db.models, test, key, 1);
  const client = request.agent(
    workspace(db.models, test, key, code, origin, db.ready),
  );
  await client
    .post("/api/session")
    .set("Origin", origin)
    .send({ code })
    .expect(200);
  const id = (await client.get("/api/ops/conversations")).body.rows[0].id;
  const preview = () =>
    client
      .post("/api/ops/conversations/" + id + "/preview")
      .set("Origin", origin)
      .send({});
  await preview().expect(200);
  await db.models.sessions.updateOne(
    { tenant: test, scope: "customer" },
    { $set: { expiresAt: new Date(0) } },
  );
  await client.get("/api/chat").expect(401);
  await preview().expect(200);
  await db.models.principals.updateOne(
    { tenant: test, subject: "local-manager" },
    { $set: { role: "operator" } },
  );
  await client.get("/api/chat").expect(401);
  await client.get("/api/ops/automation").expect(403);
  await preview().expect(403);
});
it("still honors scoped STOP after ordinary turn capacity is spent", async () => {
  const test = "fixture-stop",
    code = randomBytes(32).toString("hex");
  await enroll(db.models, test, key, 1);
  const client = request.agent(
    workspace(db.models, test, key, code, origin, db.ready),
  );
  const send = (path: string, data: object) =>
    client
      .post("/api/" + path)
      .set("Origin", origin)
      .send(data);
  await send("session", { code }).expect(200);
  const r = (await client.get("/api/ops/conversations")).body.rows[0];
  await send("ops/conversations/" + r.id + "/preview", {}).expect(200);
  for (let n = 0; n < 60; n++)
    await send("chat/messages", {
      ...input(r, "hello"),
      session: randomUUID(),
    }).expect(409);
  await send("chat/messages", input(r, "hello")).expect(429);
  await send("chat/messages", input(r, "STOP")).expect(200);
  expect((await client.get("/api/chat")).body.restriction).toBe("Suppressed");
}, 15000);

it("rejects local cookies on a controlled listener even with a matching manager and tenant", async () => {
  const bound = workspace(
    db.models,
    tenant,
    key,
    {
      mode: "controlled",
      id: rows[0].id,
      subject: "local-manager",
      code: access,
      submit: async () => {
        throw Error();
      },
    },
    origin,
    db.ready,
  );
  const token = randomUUID();
  await new db.models.sessions({
    tenant,
    scope: "staff",
    channel: "local",
    principalId: "local-manager",
    tokenHash: hash(token),
    expiresAt: new Date(Date.now() + 60000),
  }).save();
  await request(bound)
    .get("/api/ops/session")
    .set("Host", new URL(origin).host)
    .set("Cookie", "ndr_staff=" + token)
    .expect(401);
});

async function trial(view = "operator") {
  const c = request.agent(
    workspace(db.models, tenant, key, access, origin, db.ready),
  );
  const prefix = "/api/review";
  const send = (path: string, data: object) =>
    c
      .post(prefix + path)
      .set("Origin", origin)
      .send(data);
  const { body } = await send("/start", { view }).expect(200);
  const get = (path: string) => c.get(prefix + path);
  const chat = async () => (await get("/chat").expect(200)).body;
  const turn = (text: string, r: Case) => ({
    text,
    clientId: randomUUID(),
    session: body.id,
    version: r.version,
    revision: r.revision,
  });
  const base = "/ops/conversations/" + body.id;
  return { c, send, chat, get, turn, base, id: body.id };
}
it("starts a scoped standalone customer without operator access and binds the paired browser", async () => {
  const t = await trial("customer");
  expect((await t.chat()).session).toBe(t.id);
  await t.get("/ops/session").expect(401);
  await t.c.get("/api/chat").expect(401);
  expect((await t.send("/start", { view: "operator" })).body.id).toBe(t.id);
  await t.get("/ops/automation").expect(403);
  await t.get("/ops/evidence").expect(403);
  await t.send(t.base + "/preview", {}).expect(403);
  await t.c.get("/api/ops/session").expect(401);
  await t.send("/ops/logout", {}).expect(200);
  await t.get("/chat").expect(401);
}, 20000);
it("isolates reviewers across reads, writes, selection and customer IDs", async () => {
  const a = await trial(),
    b = await trial();
  await a.get(b.base).expect(404);
  await a.send(b.base + "/select", {}).expect(404);
  await a.send(b.base + "/takeover", { version: 1 }).expect(409);
  await a.send("/chat/messages", b.turn("yes", await b.chat())).expect(409);
  await a
    .send("/start", { view: "operator", tenant: "fixture-other" })
    .expect(400);
}, 25000);
it("delivers encrypted order cards, protects operator notes and requires ownership for invitations", async () => {
  const t = await trial();
  const command = async (choice: string, note?: string) => {
    const r = await t.chat();
    return t.send(t.base + "/card", {
      choice,
      note,
      version: r.version,
      revision: r.revision,
      clientId: randomUUID(),
    });
  };
  expect((await command("order")).status).toBe(409);
  await t.send(t.base + "/takeover", { version: 1 }).expect(200);
  expect((await command("order")).status).toBe(200);
  expect((await command("note", "Staff only sample")).status).toBe(200);
  const chat = await t.chat();
  expect(chat.items.at(-1).card.type).toBe("order");
  expect(JSON.stringify(chat)).not.toContain("Staff only sample");
  expect((await t.get(t.base)).body.items.at(-1).internal).toBe(true);
  const stored = await db.models.messages
    .findOne({
      conversationId: t.id,
      card: { $exists: true },
      sender: "operator",
    })
    .orFail();
  expect(String(stored.get("card"))).not.toContain("WAVE");
  expect((await command("address")).status).toBe(200);
  expect((await t.chat()).owner).toBe("BOT");
  expect((await t.chat()).items.at(-1).card.kind).toBe("address");
  expect((await command("prepaid")).status).toBe(409);
}, 20000);
it.each(["prepaid", "address", "rto", "reattempt"])(
  "binds and verifies a %s card once",
  async (kind) => {
    const t = await trial();
    const state = await t.chat();
    const text =
      kind === "address"
        ? "12 Demo Road, near school, city Demo, PIN 110001"
        : kind === "rto"
          ? "Return this order"
          : kind === "prepaid"
            ? "I want to pay online"
            : state.dates[0] + " morning";
    const first = t.turn(text, state);
    await t.send("/chat/messages", first).expect(200);
    await t.send("/chat/messages", first).expect(200);
    const proposal = await t.chat();
    expect(proposal.items.at(-1).card).toMatchObject({ type: "confirm", kind });
    expect(
      await db.models.actions.countDocuments({ conversationId: t.id }),
    ).toBe(0);
    const yes = t.turn("yes", proposal);
    await t.send("/chat/messages", yes).expect(200);
    await t.send("/chat/messages", yes).expect(200);
    const done = await t.chat();
    expect(done.items.at(-1).card).toMatchObject({ type: "result", kind });
    expect(
      await db.models.actions.countDocuments({
        conversationId: t.id,
        state: "VERIFIED",
        attempts: 1,
      }),
    ).toBe(1);
    if (kind === "prepaid") {
      expect(done.order.payment).toBe("PREPAID_PENDING");
      expect(done.verified).not.toMatch(/payment completed/i);
      expect(done).not.toHaveProperty("payment_link");
    }
    if (kind === "reattempt") expect(done.order.next.date).toBe(state.dates[0]);
  },
  20000,
);
it("declines return, rejects stale yes, denies unserviceable PIN and preserves STOP", async () => {
  const t = await trial();
  const sendText = async (text: string) =>
    t.send("/chat/messages", t.turn(text, await t.chat()));
  await sendText("Return this order");
  const old = t.turn("yes", await t.chat());
  await sendText("decline change");
  await t.send("/chat/messages", old).expect(409);
  await sendText("12 Test Road, near school, city Demo, PIN 999999");
  expect((await t.chat()).state).not.toBe("CONFIRMING");
  await sendText("STOP");
  expect((await t.chat()).restriction).toBe("Suppressed");
  expect(
    await db.models.actions.countDocuments({
      conversationId: t.id,
      business: true,
    }),
  ).toBe(0);
}, 20000);

const scenarioInput = (current: string) => ({
  op: "create",
  current,
  sku: "PACK-02",
  language: "ta",
  reason: "ADDRESS_ISSUE",
});
it("repeats with unique orders, preserving STOP and blocking stale selection", async () => {
  const t = await trial();
  const original = await t.chat();
  await t.send("/chat/messages", t.turn("STOP", original)).expect(200);
  const create = (current: string) =>
    t.send("/chat/demo/create", scenarioInput(current));
  const a = (await create(t.id).expect(200)).body.id;
  const first = await t.chat();
  expect(first.order.product.sku).toBe("PACK-02");
  expect(first.language).toBe("ta");
  expect(first.reason).toBe("ADDRESS_ISSUE");
  expect(first.items[0].text).toMatch(/[அ-௿]/);
  await create(t.id).expect(409);
  const b = (await create(a).expect(200)).body.id;
  expect(a).not.toBe(b);
  expect((await t.chat()).awb).not.toBe(first.awb);
  expect((await t.get("/ops/conversations/" + b)).body.row.state).toBe(
    "CONTACTED",
  );
  await t
    .send("/chat/demo/select", { op: "select", current: b, id: t.id })
    .expect(200);
  expect((await t.chat()).restriction).toBe("Suppressed");
}, 20000);
it("limits the catalog to this demo and rejects expired sessions", async () => {
  const a = await trial(),
    b = await trial();
  await a
    .send("/chat/demo/select", { op: "select", current: a.id, id: b.id })
    .expect(404);
  await a
    .send("/chat/demo/create", { ...scenarioInput(a.id), sku: "unknown" })
    .expect(400);
  expect((await a.get("/chat/demo/orders")).body.orders).toHaveLength(4);
  const c = await db.models.conversations
    .findOne({ conversationId: a.id })
    .orFail();
  await db.models.sessions.updateMany(
    { tenant: c.get("tenant") },
    { $set: { expiresAt: new Date(0) } },
  );
  await a.get("/chat/demo/orders").expect(401);
  await b.get("/chat/demo/orders").expect(200);
}, 20000);
it("advances only the active synthetic unanswered conversation", async () => {
  const a = await trial();
  for (const state of ["REMINDED", "REVIEW"]) {
    await a
      .send("/chat/demo/tick", {
        op: "tick",
        current: a.id,
        version: (await a.chat()).version,
      })
      .expect(200);
    expect((await a.chat()).state).toBe(state);
  }
  expect((await a.chat()).owner).toBe("QUEUE");
}, 20000);
it("bounds new fixtures, keeps previous orders and never dispatches a business action on creation", async () => {
  const t = await trial();
  const { max, reasons } = (await t.get("/chat/demo/orders")).body;
  let id = t.id;
  for (let n = 4; n < max; n++) {
    const reason = reasons[n % 5];
    id = (
      await t
        .send("/chat/demo/create", { ...scenarioInput(id), reason })
        .expect(200)
    ).body.id;
    const r = await t.chat();
    expect(r.reason).toBe(reason);
    expect(r.action).toBe("NONE");
  }
  await t.send("/chat/demo/create", scenarioInput(id)).expect(429);
  expect((await t.get("/chat/demo/orders")).body.orders).toHaveLength(max);
  await t.get(t.base).expect(200);
}, 30000);

it("requires a fresh proposal after a product question interrupts confirmation", async () => {
  const t = await trial();
  for (const text of ["Return this order", "Show my order", "yes"]) {
    await t.send("/chat/messages", t.turn(text, await t.chat())).expect(200);
  }
  expect((await t.chat()).action).toBe("NONE");
  expect((await t.get("/ops/session")).body.expires).toBeTruthy();
}, 20000);

import express from "express";
import { evaluator } from "../server/eval/router.js";
it.each(["reattempt", "address", "prepaid", "rto", "opt-out"])(
  "exercises evaluator HTTP contract through isolated local ledger for %s",
  async (kind) => {
    const t = await trial();
    const first = await t.chat();
    const app = express()
      .use(express.json())
      .use(
        "/api/eval",
        evaluator({
          async start({ awb, tms_api_key }) {
            if (awb !== first.awb || tms_api_key !== "synthetic-" + kind)
              throw Error();
            return {
              messages: [{ text: first.items[0].text }],
              async turn(text) {
                const current = await t.chat();
                if (current.action === "VERIFIED") return [];
                await t
                  .send("/chat/messages", t.turn(text, current))
                  .expect(200);
                const next = await t.chat();
                if (next.action === "VERIFIED") {
                  const log = (
                    await t.get("/ops/shipments/" + t.id + "/timeline")
                  ).body;
                  if (
                    !log.events.some(
                      (e: { kind: string }) => e.kind === "TMS_VERIFIED",
                    )
                  )
                    throw Error();
                  return kind === "opt-out" ? [] : [{ text: next.verified }];
                }
                return [{ text: next.items.at(-1).text }];
              },
            };
          },
        }),
      );
    const path = "/api/eval/conversations",
      auth = { awb: first.awb, tms_api_key: "synthetic-" + kind };
    await request(app)
      .post(path)
      .send({ ...auth, tms_api_key: "unknown" })
      .expect(503);
    await request(app)
      .post(path)
      .send({ ...auth, awb: "missing" })
      .expect(503);
    const { body } = await request(app).post(path).send(auth).expect(200);
    expect(body).toEqual({
      conversation_id: expect.any(String),
      messages: [{ text: expect.any(String) }],
    });
    const send = (text: string) =>
      request(app)
        .post(path + "/" + body.conversation_id + "/messages")
        .send({ text })
        .expect(200);
    const text =
      kind === "reattempt"
        ? first.dates[0] + " evening"
        : kind === "address"
          ? "12 Test Road, near School, city Demo, PIN 110001"
          : kind === "prepaid"
            ? "switch to prepaid"
            : kind === "rto"
              ? "return this order"
              : "STOP";
    const proposal = await send(text);
    if (kind !== "opt-out") {
      expect((await t.chat()).state).toBe("CONFIRMING");
      expect((await send("yes")).body).toEqual({
        messages: [{ text: expect.any(String) }],
      });
      expect((await send("yes")).body).toEqual({ messages: [] });
    } else expect(proposal.body).toEqual({ messages: [] });
    expect(
      await db.models.actions.countDocuments({
        conversationId: t.id,
        kind,
        state: "VERIFIED",
        attempts: 1,
      }),
    ).toBe(1);
  },
  20000,
);

it("isolates cloud reviewers across re-mounts and refuses privileged surfaces", async () => {
  const origin = "https://example.vercel.app";
  const make = () => request(reviewApp(db.models, key, origin, db.ready));
  const cloud = make();
  const start = "/api/review/start";
  await cloud.get("/health").expect(200, { ok: true, mode: "review" });
  await cloud.get("/ready").expect(200);
  await cloud.post("/api/session").set("Origin", origin).send({}).expect(404);
  await cloud.get("/api/ops/session").expect(404);
  await cloud.post("/api/eval/conversations").send({}).expect(503);
  await cloud.post("/api/eval/conversations/id/messages").send({}).expect(503);
  await cloud.post(start).send({ view: "operator" }).expect(403);
  await cloud
    .post(start)
    .set("Origin", "https://other.vercel.app")
    .send({})
    .expect(403);
  await cloud
    .post(start)
    .set("Origin", origin)
    .type("form")
    .send({ view: "operator" })
    .expect(415);
  const create = async () => {
    const r = await cloud
      .post(start)
      .set("Origin", origin)
      .send({ view: "operator" })
      .expect(200);
    const cookies = r.headers["set-cookie"] as unknown as string[];
    expect(cookies.length).toBe(3);
    for (const cookie of cookies)
      for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Expires="])
        expect(cookie.includes(flag)).toBe(true);
    return {
      id: r.body.id,
      cookie: cookies.map((c) => c.split(";")[0]).join("; "),
    };
  };
  const a = await create(),
    b = await create();
  expect(a.id).not.toEqual(b.id);
  const get = (path: string) =>
    make()
      .get("/api/review/" + path)
      .set("Cookie", a.cookie);
  await get("ops/session").expect("Cache-Control", "no-store").expect(200);
  await get("ops/evidence").expect(403);
  await get("ops/shipments/" + b.id).expect(404);
  expect((await get("chat").expect(200)).body.session).toEqual(a.id);
  await cloud
    .post("/api/review/ops/logout")
    .set("Cookie", a.cookie)
    .set("Origin", origin)
    .send({})
    .expect(200);
  await get("chat").expect(401);
  await request(reviewApp(db.models, key, origin, async () => false))
    .get("/ready")
    .expect(503);
}, 30000);
