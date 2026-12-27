import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Models } from "./models.js";

export type Priority = "stop" | "confirm" | "poll";
export interface Budget {
  acquire(
    priority: Priority,
    signal: AbortSignal,
  ): Promise<() => Promise<void>>;
  cool(ms: number): Promise<void>;
}
type Ticket = { id: string; priority: Priority; expires: Date };
export function choose(queue: Ticket[], used: number) {
  const first = (priority: Priority) =>
    queue.find((q) => q.priority === priority);
  return (
    first("stop") ??
    (used % 5 === 4 ? first("poll") : undefined) ??
    first("confirm") ??
    queue[0]
  );
}
// FIFO within each class. Contenders atomically compare the inspected queue revision.
export function sharedBudget(m: Models, fingerprint: string): Budget {
  const col = m.budgets.db.db!.collection("budgets");
  const key = { fingerprint, tenant: fingerprint };
  const alive = {
    $filter: {
      input: { $ifNull: ["$tickets", []] },
      as: "t",
      cond: { $gt: ["$$t.expires", "$$NOW"] },
    },
  };
  const starts = {
    $filter: {
      input: { $ifNull: ["$starts", []] },
      as: "t",
      cond: { $gt: ["$$t", { $subtract: ["$$NOW", 60000] }] },
    },
  };
  const inc = { $add: [{ $ifNull: ["$serial", 0] }, 1] };
  const epoch = new Date(0);
  return {
    async cool(ms) {
      await col.updateOne(
        key,
        [
          {
            $set: {
              blockedUntil: {
                $max: ["$blockedUntil", { $add: ["$$NOW", ms] }],
              },
              serial: inc,
            },
          },
        ],
        { upsert: true },
      );
    },
    async acquire(priority, signal) {
      signal.throwIfAborted();
      const id = randomUUID();
      const drop = async () => {
        await col.updateOne(key, [
          {
            $set: {
              serial: inc,
              tickets: {
                $filter: {
                  input: alive,
                  as: "t",
                  cond: { $ne: ["$$t.id", id] },
                },
              },
            },
          },
        ]);
      };
      const enqueue = () =>
        col.updateOne(
          key,
          [
            {
              $set: {
                serial: inc,
                tickets: {
                  $concatArrays: [
                    alive,
                    [{ id, priority, expires: { $add: ["$$NOW", 65000] } }],
                  ],
                },
              },
            },
          ],
          { upsert: true },
        );
      try {
        try {
          await enqueue();
        } catch (e) {
          if ((e as { code?: number }).code !== 11000) throw e;
          await enqueue();
        }
        for (;;) {
          signal.throwIfAborted();
          const [b] = await col
            .aggregate([
              { $match: key },
              {
                $project: {
                  tickets: alive,
                  serial: 1,
                  used: 1,
                  wait: {
                    $subtract: [
                      {
                        $max: [
                          "$blockedUntil",
                          "$nextSlot",
                          "$busyUntil",
                          "$$NOW",
                        ],
                      },
                      "$$NOW",
                    ],
                  },
                },
              },
            ])
            .toArray();
          if (!b?.tickets.some((t: Ticket) => t.id === id))
            throw Error("Budget expired");
          if (!b.wait && choose(b.tickets, b.used ?? 0)?.id === id) {
            const start = performance.now();
            const won = await col.updateOne(
              {
                ...key,
                serial: b.serial,
                $expr: { $lt: [{ $size: starts }, 25] },
              },
              [
                {
                  $set: {
                    serial: inc,
                    used: { $add: [{ $ifNull: ["$used", 0] }, 1] },
                    starts: { $concatArrays: [starts, ["$$NOW"]] },
                    nextSlot: { $add: ["$$NOW", 2400] },
                    busyUntil: { $add: ["$$NOW", 6000] },
                    holder: id,
                    tickets: {
                      $filter: {
                        input: alive,
                        as: "t",
                        cond: { $ne: ["$$t.id", id] },
                      },
                    },
                  },
                },
              ],
            );
            if (won.modifiedCount) {
              const release = async () => {
                await col.updateOne(
                  { ...key, holder: id },
                  { $set: { busyUntil: epoch }, $inc: { serial: 1 } },
                );
              };
              if (performance.now() - start > 800 || signal.aborted) {
                await release();
                throw Error("Permit expired");
              }
              return release;
            }
          }
          await sleep(Math.min(2400, Math.max(80, b.wait)), undefined, {
            signal,
          });
        }
      } catch (e) {
        await drop().catch(() => undefined);
        throw e;
      }
    },
  };
}
