// Isolated process harness. The server has no public test operations.
import { boot } from "../server/runtime.ts";
const phase = process.argv[2];
let service;
try {
  service = await boot(process.env, true);
  const db = service.db;
  if (!db) throw Error();
  const url = "http://127.0.0.1:" + service.port;
  for (const path of ["/health", "/ready"]) {
    const response = await fetch(url + path);
    if (
      response.status !== 200 ||
      (await response.json()).mode !== "foundation"
    )
      throw Error();
  }
  if ((await fetch(url + "/api/demo")).status !== 404) throw Error();
  const a = db.scope("fixture-alpha"),
    b = db.scope("fixture-beta");
  const f = {
    ndrId: "fixture-restart",
    awb: "fixture-first",
    contact: "fixture-contact",
  };
  if (phase === "before") {
    await a.create(f);
    await a.create({ ...f, ndrId: "fixture-second", awb: "fixture-second" });
    await a.append(f.ndrId, "fixture-msg", 0);
    await a.stop(f.ndrId);
  } else if (phase === "after") {
    const first = await a.snapshot(f.ndrId),
      second = await a.snapshot("fixture-second");
    if (
      !first?.blocked ||
      first.state !== "OPTED_OUT" ||
      first.messages[0] !== "Synthetic message" ||
      !second?.blocked ||
      (await b.snapshot(f.ndrId))
    )
      throw Error();
    await a.create({ ...f, ndrId: "fixture-later", awb: "fixture-later" });
    if (!(await a.snapshot("fixture-later"))?.blocked) throw Error();
    let denied = 0;
    try {
      await a.create(f);
    } catch (e) {
      if (e.code === 11000) denied++;
    }
    try {
      await a.append("fixture-second", "fixture-blocked", second.version);
    } catch (e) {
      if (e.message === "Suppressed or missing identity") denied++;
    }
    if (denied !== 2) throw Error();
  } else throw Error();
  if (process.argv[3] === "agent") {
    const repo = db.scope("fixture-restart-agent");
    const now = Date.parse("2026-12-21T04:00Z");
    const ndrId = "fixture-agent";
    if (phase === "before") {
      await repo.create({ ...f, ndrId });
      await repo.agent({
        kind: "open",
        reason: "CUSTOMER_NOT_REACHABLE",
        language: "en",
        now,
        ndrId,
        clientId: "first",
        version: 0,
      });
      await repo.agent({
        kind: "message",
        text: "tomorrow morning",
        version: 1,
        clientId: "date",
        now,
        ndrId,
      });
    } else {
      const result = await repo.agent({
        kind: "message",
        text: "yes",
        revision: 1,
        version: 2,
        clientId: "confirm",
        now,
        ndrId,
      });
      if (
        result.state !== "PENDING" ||
        (await repo.snapshot(ndrId)).messages.length !== 5
      )
        throw Error();
    }
  }
  console.log(phase + " backend checks passed");
} catch {
  console.error("Isolated backend verification failed at " + phase);
  process.exitCode = 1;
} finally {
  await service?.close();
}
