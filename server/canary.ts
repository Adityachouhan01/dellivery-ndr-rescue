import { config } from "dotenv";
import { readFileSync } from "node:fs";
import { credential } from "./fixture-access.js";
import express from "express";
import { once } from "node:events";
import { z } from "zod";
import { openSample } from "./database.js";
import { binding, Failure } from "./tms.js";
import { controlled, gate, outcome } from "./controlled.js";
import { evaluator } from "./eval/router.js";
import { allowed, ist } from "./agent/rules.js";
import type { Language } from "./llm/schema.js";
import type { Write } from "./ledger.js";
config({ quiet: true });
const mode = process.argv[2];
const controller = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.once(sig, () => controller.abort());
async function run() {
  gate(process.env);
  if (!["direct", "evaluator", "recover", "siblings"].includes(mode))
    throw Error();
  const master = readFileSync("work/phase6.key"),
    primary = credential(master, "direct"),
    token =
      mode === "evaluator" ||
      (mode === "recover" && process.env.PHASE8_RECOVER === "evaluator")
        ? credential(master, "evaluator")
        : primary;
  if (mode === "evaluator") {
    if (primary === token) throw Error();
    const prev = binding(master, primary);
    const proof = await openSample({
      TEST_DB_NAME: "ndr_phase6_sample_" + prev.tenant.slice(0, 16),
      TEST_DATA_KEY: master.toString("hex"),
      MONGODB_URI: process.env.MONGODB_URI ?? "",
    });
    try {
      const target = controlled(
        proof.models,
        master,
        primary,
        controller.signal,
      );
      if (
        (
          await proof.models.actions.distinct("kind", {
            tenant: target.tenant,
            state: "VERIFIED",
          })
        ).length !== 5
      )
        throw Error();
    } finally {
      await proof.close();
    }
  }
  const scope = binding(master, token);
  const db = await openSample({
    TEST_DB_NAME: "ndr_phase6_sample_" + scope.tenant.slice(0, 16),
    TEST_DATA_KEY: master.toString("hex"),
    MONGODB_URI: process.env.MONGODB_URI ?? "",
  });
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(360000),
  ]);
  const app = controlled(db.models, master, token, signal);
  const { handler, api, engine, tenant } = app;
  const m = db.models;
  const verifiedKinds = async () =>
    await m.actions.distinct("kind", { tenant, state: "VERIFIED" });
  let failed = false;
  const held = () =>
    m.identities.countDocuments({ tenant: scope.tenant, syncState: "hold" });
  try {
    console.log("held identities", await held());
    if (mode === "siblings") {
      if (
        process.env.PHASE8_SYNC !== "approved-four" ||
        (await verifiedKinds()).length !== 5
      )
        throw Error();
      const batch = await m.actions.find({
        tenant,
        kind: "opt-out",
        state: "RESERVED",
        active: true,
        attempts: 0,
      });
      if (batch.length > 4) throw Error();
      for (const a of batch) {
        const result = await app.resume(
          "opt-out",
          "ta",
          String(a.get("actionId")),
        );
        console.log("sibling", result);
        if (result !== "VERIFIED") {
          process.exitCode = 1;
          break;
        }
      }
      return;
    }
    if (mode === "recover") {
      const pending = await m.actions
        .find({ tenant, state: { $in: ["DISPATCHING", "UNCERTAIN"] } })
        .limit(6);
      for (const a of pending)
        console.log("recovery", await engine.run(String(a.get("actionId"))));
      return;
    }
    const menu: { kind: Write["kind"]; l: Language }[] = [
      { kind: "reattempt", l: "en" },
      { kind: "address", l: "en" },
      { kind: "prepaid", l: "hinglish" },
      { kind: "rto", l: "hi" },
      { kind: "opt-out", l: "ta" },
    ];
    const server =
      mode === "evaluator"
        ? express()
            .use(express.json({ limit: "8kb" }))
            .use("/api/eval", evaluator(handler))
            .listen(0, "127.0.0.1")
        : undefined;
    try {
      let url = "";
      if (server) {
        await once(server, "listening");
        const info = server.address();
        if (!info || typeof info === "string") throw Error();
        url = "http://127.0.0.1:" + info.port + "/api/eval/conversations";
      }
      async function post(path: string, data: object) {
        const r = await fetch(url + path, {
          method: "POST",
          redirect: "error",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
          signal: AbortSignal.any([signal, AbortSignal.timeout(80000)]),
        });
        if (r.status !== 200) throw Error();
        return r.json();
      }
      const messages = z.array(z.strictObject({ text: z.string().min(1) }));
      const response = z.strictObject({ messages });
      for (const { kind, l } of server
        ? [{ kind: "reattempt", l: "ta" } as const]
        : menu) {
        if (!(await db.ready()) || signal.aborted) throw Error();
        const done = await verifiedKinds();
        if (done.includes(kind)) continue;
        if (!server && kind !== "opt-out") {
          const resumed = await app.resume(kind, l);
          if (resumed) {
            console.log("resumed", kind, resumed);
            if (resumed !== "VERIFIED") failed = true;
            continue;
          }
        }
        if (kind === "opt-out" && done.length !== 4) {
          console.log("STOP deferred");
          failed = true;
          continue;
        }
        if (
          await m.actions.exists({
            tenant,
            kind,
            state: { $in: ["DISPATCHING", "UNCERTAIN", "RESERVED", "REVIEW"] },
          })
        ) {
          console.log("review before additional test", kind);
          failed = true;
          continue;
        }
        let stage = "create";
        try {
          const awb = await app.create(kind, l);
          stage = "lookup";
          const body = { awb, tms_api_key: token };
          if (server) {
            const denied = await fetch(url, {
              method: "POST",
              redirect: "error",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ awb, tms_api_key: primary }),
              signal,
            });
            console.log("cross-key rejection", denied.status);
            if (denied.status !== 503) throw Error();
          }
          const start = server
            ? z
                .strictObject({ conversation_id: z.uuid(), messages })
                .parse(await post("", body))
            : await handler.start(body);
          if (messages.parse(start.messages).length !== 1) throw Error();
          async function turn(text: string) {
            if ("turn" in start) return messages.parse(await start.turn(text));
            return response.parse(
              await post("/" + start.conversation_id + "/messages", { text }),
            ).messages;
          }
          stage = "input";
          const date = [1, 2, 3]
            .map((d) => ist(Date.now(), d))
            .find((d) => allowed(d, Date.now()));
          const text =
            kind === "address"
              ? await app.address(await api.port.read(awb))
              : kind === "rto"
                ? "वापस ले जाइए"
                : kind === "opt-out"
                  ? "நிறுத்து"
                  : kind === "prepaid"
                    ? "online pay karna hai"
                    : date + (l === "ta" ? " காலை" : " morning");
          stage = "proposal";
          const first = await turn(text);
          if (kind !== "opt-out") {
            const c = await m.conversations.findOne({
              tenant,
              awb: "fixture-" + scope.hash("awb", awb).slice(0, 40),
            });
            if (
              first.length !== 1 ||
              c?.get("state") !== "CONFIRMING" ||
              c.get("intent") !== (kind === "address" ? "address_update" : kind)
            )
              throw Error();
            stage = "confirmation";
            const final = await turn(
              l === "hi"
                ? "हाँ"
                : l === "ta"
                  ? "ஆம்"
                  : l === "hinglish"
                    ? "haan"
                    : "yes",
            );
            if (final.length !== 1 || final[0].text !== outcome(kind, l))
              throw Error();
          } else if (first.length !== 0) throw Error();
          console.log("verified", kind, l, server ? "HTTP" : "direct");
        } catch (e) {
          console.error(
            "incomplete",
            kind,
            stage,
            e instanceof Failure ? e.kind : "guard",
          );
          failed = true;
        }
      }
    } finally {
      server?.close();
    }
    console.log("held after", await held());
    if (failed) process.exitCode = 1;
  } finally {
    console.log(
      JSON.stringify({
        mode,
        reads: api.reads.stats,
        posts: api.stats,
        metrics: engine.metrics,
      }),
    );
    await db.close();
  }
}
run().catch(() => {
  console.error(
    "Canary unavailable. Check gates, private configuration, acceptance and database readiness.",
  );
  process.exitCode = 1;
});
