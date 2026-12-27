import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import type { Models } from "./models.js";
import { ingestion, counters, type Scope } from "./ingestion.js";
import { Failure, validate, type Reader, type Row } from "./tms.js";
const options = z.strictObject({
  status: z.enum(["open", "closed"]).default("open"),
  size: z.int().min(1).max(50).default(50),
  limit: z.int().min(1).max(200).default(50),
  interval: z.int().min(1000).max(86400000).optional(),
  sample: z.boolean().default(false),
});
const lease = 30000;
export function poller(
  m: Models,
  scope: Scope,
  client: Reader,
  input: z.input<typeof options> = {},
) {
  const o = options.parse(input),
    tenant = scope.tenant;
  if (
    client.tenant !== undefined &&
    (client.tenant !== tenant || !o.sample || o.limit > 2 || o.size > 5)
  )
    throw new Failure("auth");
  const filter = {
    tenant,
    stream: [o.sample ? "sample" : "scan", o.status, o.size, o.limit].join("-"),
  };
  const repo = ingestion(m, scope);
  const interval = o.interval ?? (o.status === "open" ? 180000 : 1800000);
  const col = m.feeds.db.db!.collection("feeds");
  const nowPlus = (ms: number) => ({ $add: ["$$NOW", ms] });
  const due = {
    $expr: {
      $and: [
        { $lte: ["$nextRunAt", "$$NOW"] },
        { $lte: [{ $ifNull: ["$leaseUntil", new Date(0)] }, "$$NOW"] },
      ],
    },
  };
  async function status() {
    try {
      const b = await col.findOne(filter, {
        projection: {
          _id: 0,
          page: 1,
          lastCompleteAt: 1,
          lastFailureAt: 1,
          lastProgressAt: 1,
          leaseUntil: 1,
          nextRunAt: 1,
          paused: 1,
          cycle: 1,
          failures: 1,
          totals: 1,
        },
      });
      return { ready: true, ...b };
    } catch {
      return { ready: false };
    }
  }
  async function run(signal: AbortSignal, observe?: (rows: Row[]) => void) {
    signal.throwIfAborted();
    try {
      await col.updateOne(
        filter,
        {
          $setOnInsert: {
            page: 1,
            nextRunAt: new Date(0),
            signatures: [],
            cycle: 0,
            failures: 0,
            fence: 0,
          },
        },
        { upsert: true },
      );
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
    }
    const job = await col.findOneAndUpdate(
      { ...filter, ...due, paused: { $ne: true } },
      [
        {
          $set: { leaseUntil: nowPlus(lease), fence: { $add: ["$fence", 1] } },
        },
      ],
      { returnDocument: "after" },
    );
    if (!job) return null;
    const owner = {
      ...filter,
      fence: job.fence,
      $expr: { $gt: ["$leaseUntil", "$$NOW"] },
    };
    let page: number = job.page;
    const seen = new Set<string>(job.signatures);
    const counts = counters();
    const abort = new AbortController();
    const active = AbortSignal.any([signal, abort.signal]);
    let timer: NodeJS.Timeout | undefined;
    const heartbeat = () => {
      timer = setInterval(async () => {
        try {
          if (
            !(
              await col.updateOne(owner, [
                { $set: { leaseUntil: nowPlus(lease) } },
              ])
            ).matchedCount
          )
            abort.abort();
        } catch {
          abort.abort();
        }
      }, 10000);
    };
    try {
      for (;;) {
        active.throwIfAborted();
        heartbeat();
        const p = validate(
          await client.list(page, o.size, o.status, active),
          page,
          o.size,
        );
        clearInterval(timer);
        active.throwIfAborted();
        const signature = scope.hash(
          "page",
          JSON.stringify(p.data.map((r) => r.ndr_id).sort()),
        );
        if (
          seen.has(signature) ||
          page > o.limit ||
          (!o.sample && p.next_page !== null && page === o.limit)
        )
          throw new Failure("pagination");
        const done = p.next_page === null || (o.sample && page === o.limit);
        const update = await m.feeds.db.transaction(async (session) => {
          const delta = counters();
          for (const r of p.data) {
            active.throwIfAborted();
            await repo.put(r, session, delta, o.status === "closed");
          }
          active.throwIfAborted();
          const set = done
            ? {
                lastCompleteAt: "$$NOW",
                nextRunAt: nowPlus(interval),
                cycle: { $add: ["$cycle", 1] },
                page: 1,
                signatures: [],
                leaseUntil: new Date(0),
              }
            : {
                page: p.next_page,
                signatures: [...seen, signature],
                leaseUntil: nowPlus(lease),
              };
          const result = await col.updateOne(
            { ...owner, page },
            [
              {
                $set: {
                  ...set,
                  lastProgressAt: "$$NOW",
                  failures: 0,
                  ...Object.fromEntries(
                    Object.entries({ ...delta, pages: 1 }).map(([k, v]) => [
                      "totals." + k,
                      { $add: [{ $ifNull: ["$totals." + k, 0] }, v] },
                    ]),
                  ),
                },
              },
            ],
            { session },
          );
          if (!result.matchedCount) throw new Failure("storage");
          return delta;
        });
        counts.pages++;
        counts.discovered += update.discovered;
        counts.inserted += update.inserted;
        counts.duplicates += update.duplicates;
        counts.updated += update.updated;
        counts.holds += update.holds;
        observe?.(p.data);
        if (done) return counts;
        seen.add(signature);
        page = p.next_page!;
      }
    } catch (error) {
      const kind = error instanceof Failure ? error.kind : "storage";
      await col
        .updateOne(owner, [
          {
            $set: {
              lastFailureAt: "$$NOW",
              failures: { $add: ["$failures", 1] },
              paused: kind === "auth",
              leaseUntil: new Date(0),
              nextRunAt: nowPlus(
                Math.min(900000, 5000 * 2 ** Math.min(8, job.failures)),
              ),
            },
          },
        ])
        .catch(() => undefined);
      throw new Failure(kind);
    } finally {
      clearInterval(timer);
    }
  }
  async function loop(enabled: boolean, signal: AbortSignal) {
    if (enabled !== true || o.sample) throw new Failure("invalid");
    let backoff = 1000;
    while (!signal.aborted) {
      try {
        await run(signal);
        backoff = 1000;
      } catch {
        backoff = Math.min(60000, backoff * 2);
      }
      await wait(backoff, undefined, { signal }).catch(() => undefined);
    }
  }
  return { run, loop, status };
}
