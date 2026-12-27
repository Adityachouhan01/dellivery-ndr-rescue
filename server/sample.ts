import { config } from "dotenv";
import { readFileSync } from "node:fs";
import {
  binding,
  origin,
  sandbox,
  Failure,
  type Row,
  type Reader,
} from "./tms.js";
import { openSample } from "./database.js";

import { poller } from "./poll.js";
import { ingestion } from "./ingestion.js";

config({ quiet: true });
const abort = new AbortController();
process.once("SIGINT", () => abort.abort());
process.once("SIGTERM", () => abort.abort());
let db: Awaited<ReturnType<typeof openSample>> | undefined,
  client: Reader | undefined,
  stage = "config";
try {
  if (
    process.argv[2] !== "--bounded" ||
    [
      "ENABLE_TMS_POLLING",
      "ENABLE_TMS_WRITES",
      "ENABLE_EVAL_HOOKS",
      "ENABLE_LLM",
    ].some((k) => (process.env[k] ?? "false") !== "false")
  )
    throw new Failure("invalid");
  const key = readFileSync("work/phase6.key"),
    token = process.env.TMS_API_KEY ?? "",
    scope = binding(key, token);
  const { tenant } = scope;
  stage = "database";
  db = await openSample({
    TEST_DB_NAME: "ndr_phase6_sample_" + tenant.slice(0, 16),
    TEST_DATA_KEY: key.toString("hex"),
    MONGODB_URI: process.env.MONGODB_URI ?? "",
  });
  if (!(await db.ready())) throw new Failure("storage");
  const m = db.models;
  client = sandbox(token, process.env.TMS_BASE_URL || origin, key, m);
  const sample = poller(m, scope, client, {
    sample: true,
    size: 5,
    limit: 2,
    interval: 1000,
  });
  const count = async () => ({
    cases: await m.conversations.countDocuments({ tenant }),
    shipments: await m.shipments.countDocuments({ tenant }),
    receipts: await m.receipts.countDocuments({ tenant }),
    events: await m.timeline.countDocuments({ tenant }),
  });
  console.log("before", await count(), await sample.status());
  stage = "sample";
  const rows: Row[] = [];
  const counts = await sample.run(abort.signal, (batch) => rows.push(...batch));
  console.log("sample", counts, await count(), await sample.status());
  if (!counts || !rows.length) throw new Failure("pagination");
  const reasons = [
    "CUSTOMER_NOT_REACHABLE",
    "CUSTOMER_REFUSED",
    "ADDRESS_ISSUE",
    "COD_NOT_READY",
    "FUTURE_DELIVERY_REQUESTED",
  ];
  console.log(
    "observed reasons",
    reasons.filter((code) => rows.some((r) => r.reason_code === code)),
  );
  if (counts.inserted > 0 || process.argv.includes("--details")) {
    const r = rows[0];
    stage = "lookup";
    const match = await client.lookup(r.awb, abort.signal);
    if (match.ndr_id !== r.ndr_id) throw new Failure("ambiguous");
    stage = "shipment";
    const repo = ingestion(m, scope);
    const s = await client.shipment(r.awb, abort.signal).catch(async (e) => {
      await repo.reconcile(r, null);
      throw e;
    });
    console.log(
      "exact match",
      true,
      "status",
      ["NDR", "RTO_CONFIRMED", "REATTEMPT_SCHEDULED"].includes(s.status)
        ? s.status
        : "unknown",
      "updated",
      await repo.reconcile(r, s),
    );
    stage = "pincode";
    console.log(
      "serviceable",
      await client.pincode(s.address?.pincode ?? "452001", abort.signal),
    );
    stage = "closed";
    const closed = await client.list(1, 5, "closed", abort.signal);
    console.log(
      "closed",
      closed.data.length,
      "terminal",
      closed.next_page === null,
    );
  }
  console.log("completed");
} catch (e) {
  console.error(
    "stopped",
    stage,
    e instanceof Failure
      ? e.kind
      : typeof (e as { code?: unknown })?.code === "number"
        ? (e as { code: number }).code
        : "unavailable",
  );
  process.exitCode = 1;
} finally {
  console.log(client?.stats ?? { requests: 0 });
  await db?.close().catch(() => {
    process.exitCode = 1;
  });
}
