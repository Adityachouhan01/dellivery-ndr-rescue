import { setTimeout as sleep } from "node:timers/promises";
import type { ClientSession } from "mongoose";
import type { Models } from "./models.js";
import type { Repository } from "./repository.js";
import type { Dependencies } from "./agent/session.js";

export type Job = {
  tenant: string;
  kind: string;
  dedupKey: string;
  targetId: string;
  fence: number;
  tries: number;
  dueAt: Date;
};
export function jobs(m: Models, tenant: string) {
  const collection = m.jobs.db.db!.collection("jobs");
  async function claim(kinds: string[], targetId?: string) {
    const job = await collection.findOneAndUpdate(
      {
        tenant,
        kind: { $in: kinds },
        ...(targetId ? { targetId } : {}),
        $or: [
          { state: "READY", $expr: { $lte: ["$dueAt", "$$NOW"] } },
          { state: "RUNNING", $expr: { $lte: ["$leaseUntil", "$$NOW"] } },
        ],
      },
      [
        {
          $set: {
            leaseUntil: { $add: ["$$NOW", 90000] },
            state: "RUNNING",
            tries: { $add: ["$tries", 1] },
            fence: { $add: ["$fence", 1] },
          },
        },
      ],
      { returnDocument: "after", sort: { dueAt: 1 } },
    );
    return job as unknown as Job | null;
  }
  const filter = (j: Job) => ({
    tenant,
    dedupKey: j.dedupKey,
    fence: j.fence,
    state: "RUNNING",
    $expr: { $gt: ["$leaseUntil", "$$NOW"] },
  });
  async function settle(
    j: Job,
    state: "READY" | "DONE" | "DEAD" | "CANCELED" | "RUNNING",
    session?: ClientSession,
  ) {
    const delay =
      Math.min(300000, 2000 * 2 ** Math.min(j.tries, 8)) +
      Math.floor(Math.random() * 500);
    const result = await collection.updateOne(
      filter(j),
      [
        {
          $set: {
            state,
            updatedAt: "$$NOW",
            ...(state === "READY" ? { dueAt: { $add: ["$$NOW", delay] } } : {}),
            ...(state === "RUNNING"
              ? { leaseUntil: { $add: ["$$NOW", 90000] } }
              : {}),
          },
        },
      ],
      { session },
    );
    if ((!result.modifiedCount && state !== "RUNNING") || !result.matchedCount)
      throw Error("Lost fence");
  }
  async function reminder(repo: Repository, deps: Dependencies = {}) {
    const job = await claim(["remind", "handover"]);
    if (!job) return false;
    try {
      const c = await m.conversations
        .findOne({ tenant, conversationId: job.targetId })
        .orFail();
      if (
        c.get("owner") !== "BOT" ||
        c.get("state") !== (job.kind === "remind" ? "CONTACTED" : "REMINDED")
      ) {
        await settle(job, "CANCELED");
        return false;
      }
      await repo.agent(
        {
          kind: "tick",
          version: Number(c.get("version")),
          clientId: "timer-" + job.targetId + "-" + job.kind,
          now: Date.now(),
          ndrId: String(c.get("ndrId")),
        },
        { ...deps, claim: { fence: job.fence, dedupKey: job.dedupKey } },
      );
      return true;
    } catch {
      await settle(job, job.tries >= 4 ? "DEAD" : "READY").catch(
        () => undefined,
      );
      return false;
    }
  }
  return { claim, settle, reminder };
}
export async function worker(
  signal: AbortSignal,
  ready: () => Promise<boolean>,
  tasks: (() => Promise<unknown>)[],
  enabled = false,
) {
  if (!enabled) throw Error("Worker disabled");
  let delay = 1000;
  while (!signal.aborted) {
    try {
      if (!(await ready())) throw Error("Offline");
      for (const run of tasks) {
        if (signal.aborted) break;
        await run();
      }
      delay = 1000;
    } catch {
      delay = Math.min(delay * 2, 30000);
    }
    await sleep(delay, undefined, { signal }).catch(() => undefined);
  }
}
