import type { Models } from "../models.js";
import { scope, type Query } from "./shipments.js";
export type Bucket = { name: string; value: number };
type Totals = {
  total: number;
  open: number;
  initiated: number;
  responses: number;
  resolved: number;
  verified: number;
  review: number;
  holds: number;
  failed: number;
  exceptions: number;
  median: number | null;
};
type Stats = {
  totals: Totals[];
  reason: Bucket[];
  language: Bucket[];
  state: Bucket[];
  brand: Bucket[];
  trend: Bucket[];
};
const count = (condition: unknown) => ({ $sum: { $cond: [condition, 1, 0] } });
const groups = (field: string) => [
  { $group: { _id: "$" + field, value: { $sum: 1 } } },
  { $sort: { value: -1 as const, _id: 1 as const } },
  { $limit: 30 },
  { $project: { _id: 0, name: "$_id", value: 1 } },
];
export async function metrics(m: Models, tenant: string, q: Partial<Query>) {
  const [result] = await m.conversations
    .aggregate<Stats>([
      ...scope(tenant, q),
      {
        $set: {
          done: { $in: ["$state", ["VERIFIED", "CLOSED", "OPTED_OUT"]] },
          end: {
            $ifNull: [
              "$closedAt",
              {
                $cond: [
                  { $eq: ["$state", "OPTED_OUT"] },
                  "$who.stoppedAt",
                  null,
                ],
              },
            ],
          },
        },
      },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                open: count({ $not: ["$done"] }),
                initiated: count("$contactedAt"),
                responses: count("$repliedAt"),
                resolved: count("$done"),
                verified: count({
                  $and: [
                    { $eq: ["$action", "VERIFIED"] },
                    { $in: ["$a.kind", ["address", "prepaid", "reattempt"]] },
                  ],
                }),
                review: count({ $in: ["$owner", ["QUEUE", "HUMAN"]] }),
                holds: count({ $eq: ["$restriction", "Hold"] }),
                failed: count({
                  $in: [
                    "$action",
                    ["REVIEW", "UNCERTAIN", "REJECTED", "DISPATCHING"],
                  ],
                }),
                exceptions: count({ $ne: ["$exception", ""] }),
                median: {
                  $median: {
                    input: {
                      $cond: [
                        {
                          $and: [
                            "$done",
                            "$end",
                            { $gte: ["$end", "$firstSeenAt"] },
                          ],
                        },
                        { $subtract: ["$end", "$firstSeenAt"] },
                        null,
                      ],
                    },
                    method: "approximate",
                  },
                },
              },
            },
          ],
          reason: groups("reason"),
          language: groups("language"),
          state: groups("state"),
          brand: groups("brand"),
          trend: [
            { $match: { done: true, end: { $type: "date" } } },
            {
              $group: {
                _id: {
                  $dateToString: {
                    date: "$end",
                    format: "%Y-%m-%d",
                    timezone: "Asia/Kolkata",
                  },
                },
                value: { $sum: 1 },
              },
            },
            { $sort: { _id: -1 } },
            { $limit: 30 },
            { $project: { _id: 0, name: "$_id", value: 1 } },
          ],
        },
      },
    ])
    .option({ maxTimeMS: 6000 });
  const { totals, ...charts } = result;
  return {
    ...charts,
    ...(totals[0] ?? {
      total: 0,
      open: 0,
      initiated: 0,
      responses: 0,
      resolved: 0,
      verified: 0,
      review: 0,
      holds: 0,
      failed: 0,
      exceptions: 0,
      median: null,
    }),
  };
}
export async function health(m: Models, tenant: string) {
  const [feed, budget, jobs, unresolved] = await Promise.all([
    m.feeds.findOne({ tenant }).sort({ lastCompleteAt: -1 }),
    m.budgets.findOne({ tenant }),
    m.jobs.aggregate<{
      state: string;
      kind: string;
      n: number;
      retries: number;
    }>([
      { $match: { tenant } },
      {
        $group: {
          _id: { state: "$state", kind: "$kind" },
          n: { $sum: 1 },
          retries: { $sum: { $max: [0, { $subtract: ["$tries", 1] }] } },
        },
      },
      {
        $project: {
          _id: 0,
          kind: "$_id.kind",
          state: "$_id.state",
          n: 1,
          retries: 1,
        },
      },
    ]),
    m.actions.countDocuments({
      tenant,
      state: { $in: ["UNCERTAIN", "DISPATCHING"] },
    }),
  ]);
  const date = (v: unknown) => (v instanceof Date ? v.toISOString() : null);
  return {
    lastSync: date(feed?.get("lastCompleteAt")),
    failedSync: date(feed?.get("lastFailureAt")),
    jobs,
    unresolved,
    cooldown: date(budget?.get("blockedUntil")),
    used: budget
      ? (budget.get("starts") as Date[]).filter(
          (t) => t.getTime() > Date.now() - 60000,
        ).length
      : null,
  };
}
