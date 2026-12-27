import axios from "axios";
import { createHash, randomUUID, createHmac } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { Models } from "./models.js";
import { sharedBudget, type Budget, type Priority } from "./budget.js";
export const origin = "https://d2fx6o52qv8n2b.cloudfront.net";
const code = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const positive = z.int().positive();
export const row = z.object({
  ndr_id: code,
  awb: code,
  brand: z.string().min(1),
  cod_amount: z.number().nonnegative().optional().catch(undefined),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(100),
        sku: code.max(40),
        qty: positive,
      }),
    )
    .max(30)
    .optional()
    .catch(undefined),
  reason_code: code,
  attempt_no: positive,
  attempted_at: z.iso.datetime({ offset: true }),
  payment_mode: code,
  customer: z.object({
    phone: z.string().min(1),
    preferred_language: z.string().nullish(),
  }),
});
export type Row = z.infer<typeof row>;
export const envelope = z.object({
  data: z.array(row),
  page: positive,
  per_page: positive,
  total: z.int().nonnegative(),
  next_page: positive.nullable(),
});
export type Page = z.infer<typeof envelope>;
export function validate(p: Page, n: number, size: number) {
  if (
    p.page !== n ||
    p.per_page !== size ||
    p.data.length > size ||
    p.total < p.data.length ||
    (p.next_page !== null && (p.next_page !== n + 1 || !p.data.length))
  )
    throw new Failure("pagination");
  return p;
}
const detail = z.object({
  awb: code,
  status: code,
  payment_mode: code,
  opted_out: z.boolean(),
  address: z
    .object({
      pincode: z.string(),
      city: z.string().optional(),
      line1: z.string().optional(),
      landmark: z.string().nullish(),
    })
    .nullish(),
  next_attempt: z.object({ date: z.string(), slot: code }).nullish(),
  timeline: z.array(z.object({ at: z.string(), event: code })),
});
const pin = z.object({
  pincode: z.string(),
  valid: z.boolean(),
  serviceable: z.boolean(),
});
export class Failure extends Error {
  constructor(
    readonly kind:
      | "auth"
      | "invalid"
      | "missing"
      | "schema"
      | "temporary"
      | "limited"
      | "pagination"
      | "ambiguous"
      | "deadline"
      | "storage"
      | "cap",
  ) {
    super(kind);
  }
}
export function retryAfter(value?: string) {
  const s = value?.trim() ?? "";
  const ms = /^\d+$/.test(s)
    ? Number(s) * 1000
    : /GMT$/i.test(s)
      ? Date.parse(s) - Date.now()
      : NaN;
  return Number.isFinite(ms) && ms >= 0
    ? Math.min(ms, 8640000000000)
    : 60000 + Math.floor(Math.random() * 251);
}
export function binding(master: Buffer, token: string) {
  if (master.length !== 32 || !/^\S{8,512}$/.test(token))
    throw new Failure("auth");
  const digest = (x: string) =>
    createHmac("sha256", master).update(x).digest("hex");
  const tenant = digest("credential:" + token);
  return {
    tenant,
    hash: (type: string, value: string) =>
      digest(JSON.stringify([tenant, type, value])),
  };
}
type Reply = { status: number; data: unknown; retry?: string };
export type Transport = (
  path: string,
  query: Record<string, string | number>,
  signal: AbortSignal,
  trace: string,
) => Promise<Reply>;
function observe(
  status: number,
  data: unknown,
  headers: Record<string, unknown>,
  action: string,
) {
  if (process.env.TMS_TRACE !== "sanitized") return;
  const body =
    data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const e =
    typeof body.error === "object" && body.error
      ? (body.error as Record<string, unknown>)
      : body;
  const code = e.code ?? body.error_code;
  const trace =
    headers["x-request-id"] ??
    headers["x-amzn-requestid"] ??
    e.request_id ??
    body.request_id ??
    headers["x-amz-cf-id"];
  const recognized =
    typeof code === "string" && /^[A-Z_]{3,40}$/.test(code) ? code : undefined;
  const category =
    status < 400
      ? undefined
      : /internal server error|internal error/i.test(
            String(e.message ?? body.error ?? data),
          )
        ? "internal error"
        : "other";
  console.log(
    JSON.stringify({
      at: new Date().toISOString(),
      action,
      status,
      category,
      code: recognized,
      trace: trace
        ? createHash("sha256").update(String(trace)).digest("hex").slice(0, 10)
        : undefined,
      errorFields:
        status >= 400
          ? ["error", "message", "code", "detail", "request_id"].filter(
              (k) => k in body,
            )
          : undefined,
    }),
  );
}
function transport(token: string, base: string): Transport {
  if (base !== origin || !/^\S{8,512}$/.test(token))
    throw new Failure("invalid");
  const http = axios.create({
    baseURL: base,
    allowAbsoluteUrls: false,
    proxy: false,
    maxRedirects: 0,
    timeout: 5000,
    maxContentLength: 2097152,
    validateStatus: () => true,
  });
  return async (path, params, signal, trace) => {
    const r = await http.get(path, {
      params,
      signal,
      headers: { Authorization: "Bearer " + token, "X-Request-ID": trace },
    });
    observe(
      r.status,
      r.data,
      r.headers,
      path === "/v1/ndr"
        ? "list"
        : path.includes("/pincodes/")
          ? "pincode"
          : "shipment",
    );
    return { status: r.status, data: r.data, retry: r.headers["retry-after"] };
  };
}
export function sandbox(
  token: string,
  base: string,
  master: Buffer,
  m: Models,
) {
  const send = transport(token, base);
  const { tenant } = binding(master, token);
  if (m.feeds.db.name !== "ndr_phase6_sample_" + tenant.slice(0, 16))
    throw new Failure("auth");
  return { ...reader(send, sharedBudget(m, tenant), 12), tenant };
}
export function reader(
  send: Transport,
  budget: Budget,
  cap = Infinity,
  delay = (ms: number, s: AbortSignal) => sleep(ms, undefined, { signal: s }),
) {
  const stats = {
    requests: 0,
    retries: 0,
    temporary: 0,
    cooldowns: 0,
    cooldownMs: 0,
    malformed: 0,
  };
  async function get<T>(
    path: string,
    query: Record<string, string | number>,
    schema: z.ZodType<T>,
    priority: Priority,
    cancel?: AbortSignal,
  ) {
    const signal = AbortSignal.any([
      AbortSignal.timeout(30000),
      ...(cancel ? [cancel] : []),
    ]);
    const trace = randomUUID();
    for (let i = 0; ; i++) {
      if (stats.requests >= cap) throw new Failure("cap");
      let kind: "temporary" | "limited" | "schema" = "temporary";
      let wait = 1000 * 2 ** i + Math.floor(Math.random() * 251);
      const release = await budget.acquire(priority, signal).catch(() => {
        throw new Failure(signal.aborted ? "deadline" : "storage");
      });
      try {
        if (signal.aborted) throw new Failure("deadline");
        if (stats.requests >= cap) throw new Failure("cap");
        stats.requests++;
        if (i) stats.retries++;
        let r: Reply | undefined;
        try {
          r = await send(
            path,
            query,
            AbortSignal.any([signal, AbortSignal.timeout(5000)]),
            trace,
          );
        } catch {
          if (signal.aborted) throw new Failure("deadline");
        }
        if (r) {
          if (r.status === 200) {
            const out = schema.safeParse(r.data);
            if (out.success) return out.data;
            stats.malformed++;
            kind = "schema";
          } else if (r.status === 429) {
            kind = "limited";
            wait = retryAfter(r.retry);
            stats.cooldowns++;
            stats.cooldownMs = wait;
            await budget.cool(wait);
          } else if (r.status === 401 || r.status === 403)
            throw new Failure("auth");
          else if (r.status === 404) throw new Failure("missing");
          else if (r.status < 500 || r.status > 599)
            throw new Failure("invalid");
        }
      } finally {
        await release();
      }
      stats.temporary++;
      if (i === 3 || wait >= 30000) throw new Failure(kind);
      await delay(wait, signal).catch(() => {
        throw new Failure("deadline");
      });
    }
  }
  async function list(
    page: number,
    size: number,
    status: "open" | "closed",
    signal?: AbortSignal,
    awb?: string,
  ) {
    if (
      !positive.safeParse(page).success ||
      !positive.max(50).safeParse(size).success ||
      !["open", "closed"].includes(status) ||
      (awb !== undefined && !code.safeParse(awb).success)
    )
      throw new Failure("invalid");
    const found = await get(
      "/v1/ndr",
      { page, per_page: size, status, ...(awb ? { awb } : {}) },
      envelope,
      "poll",
      signal,
    );
    return validate(found, page, awb && found.per_page === 1 ? 1 : size);
  }
  return {
    tenant: undefined as string | undefined,
    stats,
    list,
    async lookup(awb: string, signal?: AbortSignal) {
      if (!code.safeParse(awb).success) throw new Failure("invalid");
      let match: Row | undefined;
      for (let n = 1; n <= 5; n++) {
        const p = await list(n, 5, "open", signal, awb);
        for (const r of p.data) {
          if (match || r.awb !== awb) throw new Failure("ambiguous");
          match = r;
        }
        if (p.next_page === null) {
          if (!match) throw new Failure("missing");
          return match;
        }
      }
      throw new Failure("pagination");
    },
    async shipment(awb: string, signal?: AbortSignal) {
      if (!code.safeParse(awb).success) throw new Failure("invalid");
      const s = await get(
        "/v1/shipments/" + encodeURIComponent(awb),
        {},
        detail,
        "stop",
        signal,
      );
      if (s.awb !== awb) throw new Failure("schema");
      return s;
    },
    async pincode(value: string, signal?: AbortSignal) {
      if (!/^[1-9]\d{5}$/.test(value)) throw new Failure("invalid");
      const p = await get("/v1/pincodes/" + value, {}, pin, "confirm", signal);
      if (p.pincode !== value) throw new Failure("schema");
      return p.valid && p.serviceable;
    },
  };
}
export type Reader = ReturnType<typeof reader>;

import type { Write } from "./ledger.js";
export type Shipment = z.infer<typeof detail>;
export type Gate = () => Promise<void>;
export interface MutationPort {
  read: (awb: string) => Promise<Shipment>;
  pin: (pin: string) => Promise<boolean>;
  send: (
    awb: string,
    request: Write,
    key: string,
    gate: Gate,
  ) => Promise<number>;
}
// Dedicated sandbox sessions only. Routes cannot be supplied by the caller.
export function controlledTms(
  token: string,
  master: Buffer,
  m: Models,
  enabled: boolean,
  signal: AbortSignal,
) {
  const scope = binding(master, token);
  if (
    enabled !== true ||
    m.feeds.db.name !== "ndr_phase6_sample_" + scope.tenant.slice(0, 16)
  )
    throw new Failure("auth");
  const budget = sharedBudget(m, scope.tenant);
  const reads = reader(transport(token, origin), budget, 65);
  const stats = { creation: 0, mutation: 0, creationStatus: 0 };
  const fresh = new Set<string>();
  const http = axios.create({
    baseURL: origin,
    allowAbsoluteUrls: false,
    proxy: false,
    maxRedirects: 0,
    timeout: 5000,
    maxContentLength: 2097152,
    validateStatus: () => true,
  });
  async function post(path: string, body: object, key?: string) {
    const res = await http.post(path, body, {
      headers: {
        Authorization: "Bearer " + token,
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      signal,
    });
    observe(res.status, res.data, res.headers, key ? "mutation" : "creation");
    if (res.status === 429)
      await budget.cool(retryAfter(res.headers["retry-after"]));
    return res;
  }
  async function create(reason: string) {
    if (
      stats.creation >= 9 ||
      ![
        "CUSTOMER_NOT_REACHABLE",
        "CUSTOMER_REFUSED",
        "COD_NOT_READY",
        "ADDRESS_ISSUE",
        "FUTURE_DELIVERY_REQUESTED",
      ].includes(reason)
    )
      throw new Failure("cap");
    const release = await budget.acquire("poll", signal);
    try {
      stats.creation++;
      const r = await post("/v1/sandbox/ndr", {
        reason_code: reason,
        language: "en",
        customer_name: "Synthetic QA " + randomUUID().slice(0, 8),
      });
      stats.creationStatus = r.status;
      const created = z.object({ awb: code, ndr_id: code }).safeParse(r.data);
      if (r.status !== 201 || !created.success)
        throw new Failure(r.status >= 500 ? "temporary" : "schema");
      fresh.add(created.data.awb);
      return created.data;
    } finally {
      await release();
    }
  }
  const port: MutationPort = {
    read: (awb) => reads.shipment(awb, signal),
    pin: (pin) => reads.pincode(pin, signal),
    async send(awb, w, key, gate) {
      if (
        !fresh.has(awb) ||
        !code.safeParse(awb).success ||
        !z.uuid().safeParse(key).success ||
        stats.mutation >= 6
      )
        throw new Failure("auth");
      const release = await budget.acquire(
        w.kind === "opt-out" ? "stop" : "confirm",
        signal,
      );
      try {
        signal.throwIfAborted();
        await gate();
        signal.throwIfAborted();
        stats.mutation++;
        const route = w.kind === "prepaid" ? "payment-mode" : w.kind;
        return (
          await post(
            "/v1/shipments/" + encodeURIComponent(awb) + "/" + route,
            w.body,
            key,
          )
        ).status;
      } finally {
        await release();
      }
    },
  };
  return {
    port,
    create,
    reads,
    stats,
    scope,
    async restoreFresh(awb: string, kind: Write["kind"]) {
      const tenant =
        "fixture-live-" +
        scope.tenant
          .slice(0, 32)
          .replace(/[0-9]/g, (n) => String.fromCharCode(103 + Number(n)));
      const sourceId = "fixture-" + scope.hash("awb", awb).slice(0, 40);
      if (kind === "opt-out") {
        if (process.env.PHASE8_SYNC !== "approved-four") throw Error();
        await m.actions
          .findOne({
            tenant,
            awb: sourceId,
            kind: { $in: ["address", "prepaid", "rto", "reattempt"] },
            state: "VERIFIED",
          })
          .orFail();
      }
      await m.receipts
        .findOne({
          tenant,
          kind: "fresh",
          sourceId,
          ...(kind === "opt-out" ? {} : { outcome: kind }),
        })
        .orFail();
      await m.actions
        .findOne({
          tenant,
          awb: sourceId,
          kind,
          active: true,
          state: "RESERVED",
          attempts: 0,
        })
        .orFail();
      fresh.add(awb);
    },
  };
}
