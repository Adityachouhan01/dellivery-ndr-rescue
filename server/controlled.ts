import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import type { Models } from "./models.js";
import { binding, controlledTms, type Row, type Shipment } from "./tms.js";
import { repository } from "./repository.js";
import { execution, timeline } from "./execution.js";
import type { Handler } from "./eval/router.js";
import { say } from "./agent/language.js";
import type { Language } from "./llm/schema.js";
import type { Write } from "./ledger.js";
import { normalize } from "./agent/privacy.js";
import { stop } from "./agent/intents.js";
type Kind = Write["kind"];
const reasons = {
  reattempt: "FUTURE_DELIVERY_REQUESTED",
  address: "ADDRESS_ISSUE",
  prepaid: "COD_NOT_READY",
  rto: "CUSTOMER_REFUSED",
  "opt-out": "CUSTOMER_NOT_REACHABLE",
};
export function outcome(kind: Kind, l: Language) {
  const t = (...args: [string, string, string, string]) => say(l, ...args);
  switch (kind) {
    case "reattempt":
      return t(
        "A new delivery attempt is scheduled.",
        "डिलीवरी का नया प्रयास तय हुआ है।",
        "Nayi delivery attempt schedule hui hai.",
        "மீண்டும் டெலிவரி செய்ய நேரம் உறுதியானது.",
      );
    case "prepaid":
      return t(
        "Payment link initiated. Payment is not confirmed.",
        "भुगतान लिंक की प्रक्रिया शुरू हुई। भुगतान की पुष्टि नहीं हुई।",
        "Payment link initiate hua. Payment confirm nahi hui.",
        "கட்டண இணைப்பு தொடங்கப்பட்டது. பணம் உறுதியாகவில்லை.",
      );
    case "address":
      return t(
        "The delivery address was updated.",
        "डिलीवरी का पता बदल गया है।",
        "Delivery address update hua.",
        "டெலிவரி முகவரி மாற்றப்பட்டது.",
      );
    case "rto":
      return t(
        "Return to sender confirmed.",
        "वापसी की पुष्टि हुई।",
        "Return confirm hua.",
        "திருப்பி அனுப்புவது உறுதிசெய்யப்பட்டது.",
      );
    case "opt-out":
      return "";
  }
}
export function gate(env: NodeJS.ProcessEnv) {
  if (
    env.PHASE8_MODE !== "fresh-sandbox" ||
    [
      "ENABLE_TMS_POLLING",
      "ENABLE_TMS_WRITES",
      "ENABLE_EVAL_HOOKS",
      "ENABLE_LLM",
    ].some((k) => (env[k] ?? "false") !== "false")
  )
    throw Error("Disabled");
}
export function controlled(
  m: Models,
  master: Buffer,
  token: string,
  signal: AbortSignal,
) {
  const api = controlledTms(token, master, m, true, signal);
  const { scope } = api;
  const tenant =
    "fixture-live-" +
    scope.tenant
      .slice(0, 32)
      .replace(/[0-9]/g, (n) => String.fromCharCode(103 + Number(n)));
  const key = Buffer.from(scope.hash("key", "phase8"), "hex");
  const repo = repository(m.jobs.db, m, tenant, key);
  const alias = (v: string) => "fixture-" + v.slice(0, 40);
  const awbId = (awb: string) => alias(scope.hash("awb", awb));
  async function resolve(awb: string) {
    const r = await m.receipts
      .findOne({ tenant, kind: "fresh", sourceId: awb })
      .orFail();
    const packet = Buffer.from(String(r.get("resultRef")), "base64");
    const d = createDecipheriv("aes-256-gcm", key, packet.subarray(0, 12));
    d.setAAD(Buffer.from(awb));
    d.setAuthTag(packet.subarray(-16));
    const value = Buffer.concat([
      d.update(packet.subarray(12, -16)),
      d.final(),
    ]).toString();
    if (awbId(value) !== awb) throw Error("Invalid binding");
    return value;
  }
  const engine = execution(
    m,
    tenant,
    key,
    {
      ...api.port,
      async send(awb, w, id, gate) {
        if (permitted.get(awb)?.kind !== w.kind) throw Error("Not authorized");
        return api.port.send(awb, w, id, gate);
      },
    },
    resolve,
  );
  const permitted = new Map<
    string,
    { kind: Kind; language: Language; ndr: string }
  >();
  async function create(kind: Kind, language: Language) {
    const x = await api.create(reasons[kind]);
    const awb = awbId(x.awb);
    if (
      (await m.shipments.exists({
        tenant: scope.tenant,
        awb: scope.hash("awb", x.awb),
      })) ||
      (await m.receipts.exists({ tenant, sourceId: awb, kind: "fresh" }))
    )
      throw Error("Existing shipment");
    const iv = randomBytes(12),
      c = createCipheriv("aes-256-gcm", key, iv);
    c.setAAD(Buffer.from(awb));
    const resultRef = Buffer.concat([
      iv,
      c.update(x.awb),
      c.final(),
      c.getAuthTag(),
    ]).toString("base64");
    await new m.receipts({
      tenant,
      kind: "fresh",
      sourceId: awb,
      outcome: kind,
      resultRef,
    }).save();
    permitted.set(x.awb, { kind, language, ndr: x.ndr_id });
    return x.awb;
  }
  type ConfirmedInput = {
    clientId: string;
    version: number;
    revision: number;
    text: string;
  };
  let staged:
    | {
        id: string;
        awb: string;
        submit: (turn: ConfirmedInput) => Promise<void>;
      }
    | undefined;
  const handler: Handler = {
    async start({ awb, tms_api_key }) {
      const entry = permitted.get(awb);
      if (!entry || binding(master, tms_api_key).tenant !== scope.tenant)
        throw Error("Not authorized");
      const { kind, language, ndr } = entry;
      // The supplied key must match the pinned session. Every lookup uses the supplied value.
      const isolated = controlledTms(tms_api_key, master, m, true, signal);
      let row: Row;
      try {
        row = await isolated.reads.lookup(awb, signal);
      } finally {
        for (const k of [
          "requests",
          "retries",
          "temporary",
          "cooldowns",
        ] as const)
          api.reads.stats[k] += isolated.reads.stats[k];
      }
      if (row.ndr_id !== ndr || row.reason_code !== reasons[kind])
        throw Error("Binding");
      const s = await api.port.read(awb);
      if (
        s.status !== "NDR" ||
        s.opted_out ||
        s.timeline.length !== 1 ||
        s.timeline[0].event !== "DELIVERY_FAILED" ||
        (kind === "prepaid" && s.payment_mode.toUpperCase() !== "COD")
      )
        throw Error("Ineligible");
      const digits = row.customer.phone
        .replace(/[^0-9]/g, "")
        .replace(/^(?:91|0)(?=\d{10}$)/, "");
      if (!/^\d{10}$/.test(digits)) throw Error("Identity");
      const identity = scope.hash("phone", digits);
      if (await m.identities.exists({ tenant: scope.tenant, identity }))
        throw Error("Existing identity");
      const ndrId = alias(scope.hash("ndr", ndr));
      const conversationId = await repo.create({
        ndrId,
        awb: awbId(awb),
        contact: alias(identity),
      });
      const lines = row.items?.map((x) => ({
        name: x.name,
        sku: x.sku,
        quantity: x.qty,
      }));
      const product =
        lines?.length && row.cod_amount !== undefined
          ? { ...lines[0], amount: row.cod_amount, more: lines.slice(1) }
          : undefined;
      const ref = awbId(awb);
      await m.shipments.updateOne(
        { tenant, awb: ref },
        {
          $set: {
            brandId: row.brand,
            paymentMode: s.payment_mode,
            ...(product
              ? {
                  product: repo.codec.seal(
                    JSON.stringify(product),
                    ref + ":product",
                  ),
                }
              : {}),
          },
        },
      );
      const opening = await repo.agent({
        kind: "open",
        ndrId,
        language,
        reason: row.reason_code,
        version: 0,
        clientId: randomUUID(),
        now: Date.now(),
      });
      let version = 1;
      async function turn(text: string, input?: ConfirmedInput) {
        const stopping = stop(normalize(text));
        const next = await repo.agent(
          {
            kind: "message",
            text,
            version: input?.version ?? version,
            clientId: input?.clientId ?? randomUUID(),
            revision: input?.revision,
            now: Date.now(),
            ndrId,
          },
          {
            serviceable: api.port.pin,
            order: {
              brand: row.brand,
              awb: ref.slice(8).toUpperCase(),
              status: s.status,
              payment: s.payment_mode,
              product,
            },
          },
        );
        version++;
        if (next.state !== "PENDING" && !stopping)
          return next.reply ? [{ text: next.reply }] : [];
        const expected = stopping ? "opt-out" : kind;
        const a = await m.actions
          .findOne({ tenant, conversationId, kind: expected })
          .orFail();
        const target = String(a.get("actionId"));
        let result = await engine.run(target);
        for (let i = 0; i < 5 && result === "IDLE"; i++) {
          await new Promise((r) => setTimeout(r, 1000));
          result = await engine.run(target);
        }
        if (result !== "VERIFIED") throw Error("Unverified");
        const log = await timeline(m, tenant, conversationId);
        if (log.filter((x) => x.kind === "TMS_VERIFIED").length !== 1)
          throw Error("Timeline");
        if (stopping) return [];
        if (
          !(await m.conversations.exists({
            tenant,
            conversationId,
            state: "VERIFIED",
            owner: "BOT",
          }))
        )
          throw Error("Held");
        return [{ text: outcome(kind, language) }];
      }
      if (kind === "reattempt")
        staged = {
          id: conversationId,
          awb,
          async submit(input) {
            if (!stop(normalize(input.text)) && version !== input.version)
              throw Error("Stale input");
            await turn(input.text, input);
          },
        };
      return { messages: [{ text: opening.reply }], turn };
    },
  };
  async function address(s: Shipment) {
    const p = s.address?.pincode,
      city = s.address?.city;
    if (!p || !city || !(await api.port.pin(p)))
      throw Error("Address service unavailable");
    return "12 test road, near test school, city " + city + ", PIN " + p;
  }
  async function resume(kind: Kind, language: Language, actionId?: string) {
    if (
      kind === "opt-out" &&
      (!actionId || process.env.PHASE8_SYNC !== "approved-four")
    )
      throw Error();
    const a = await m.actions.findOne({
      ...(actionId ? { actionId } : {}),
      tenant,
      kind,
      state: "RESERVED",
      active: true,
    });
    if (!a) return;
    const alias = String(a.get("awb"));
    await m.receipts
      .findOne({
        tenant,
        kind: "fresh",
        sourceId: alias,
        ...(kind === "opt-out" ? {} : { outcome: kind }),
      })
      .orFail();
    const awb = await resolve(alias);
    await api.restoreFresh(awb, kind);
    permitted.set(awb, { kind, language, ndr: "" });
    return engine.run(String(a.get("actionId")));
  }
  async function browserCase() {
    if (staged) throw Error("Already bound");
    const awb = await create("reattempt", "en");
    await handler.start({ awb, tms_api_key: token });
    const opened = staged as
      | {
          id: string;
          awb: string;
          submit: (turn: ConfirmedInput) => Promise<void>;
        }
      | undefined;
    if (!opened || opened.awb !== awb) throw Error("Binding");
    return {
      id: opened.id,
      submit: opened.submit,
      read: () => api.port.read(awb),
    };
  }
  return { handler, api, engine, create, address, tenant, resume, browserCase };
}
