import { z } from "zod";
import type { PipelineStage } from "mongoose";
import type { Models } from "../models.js";
const term = z.string().trim().max(60).optional();
export const filters = z.strictObject({
  q: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{0,48}$/i)
    .optional(),
  brand: term,
  reason: term,
  language: term,
  status: term,
  state: term,
  owner: term,
  action: term,
  restriction: term,
  exception: term,
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  size: z.coerce.number().int().min(1).max(50).default(10),
});
export type Query = z.infer<typeof filters>;
export interface Case {
  id: string;
  awb: string;
  brand: string;
  reason: string;
  language: string;
  status: string;
  state: string;
  owner: string;
  mine: boolean;
  action: string;
  kind: string;
  evidence: string;
  restriction: string;
  exception: string;
  payment: string;
  attempt: number;
  at: string;
  updated: string;
  version: number;
  revision: number;
  intent: string;
}
const eq = (a: string, b: string | boolean) => ({ $eq: ["$" + a, b] });
function join(
  tenant: string,
  from: string,
  field: string,
  as: string,
): PipelineStage.FacetPipelineStage[] {
  return [
    {
      $lookup: {
        from,
        localField: field,
        foreignField: field,
        pipeline: [
          { $match: { tenant } },
          ...(from === "actions"
            ? [{ $sort: { createdAt: -1 as const } }, { $limit: 1 }]
            : []),
        ],
        as,
      },
    },
    { $set: { [as]: { $first: "$" + as } } },
  ];
}
export function scope(
  tenant: string,
  q: Partial<Query>,
  id?: string,
): PipelineStage.FacetPipelineStage[] {
  const match: Record<string, unknown> = { tenant };
  if (id) match.conversationId = id;
  if (q.q)
    match.awb = {
      $regex: "^fixture-" + q.q.toLowerCase().replace(/^fixture-/, ""),
    };
  for (const k of ["reason", "language", "owner", "state"] as const)
    if (q[k]) match[k] = q[k];
  if (q.from || q.to)
    match.attemptedAt = {
      ...(q.from ? { $gte: new Date(q.from + "T00:00:00+05:30") } : {}),
      ...(q.to
        ? { $lt: new Date(Date.parse(q.to + "T00:00:00+05:30") + 86400000) }
        : {}),
    };
  const after: Record<string, unknown> = {};
  for (const k of [
    "brand",
    "status",
    "action",
    "restriction",
    "exception",
  ] as const)
    if (q[k])
      after[k] = k === "exception" && q[k] === "all" ? { $ne: "" } : q[k];
  return [
    { $match: match },
    { $sort: { attemptedAt: -1, conversationId: 1 } },
    ...join(tenant, "shipments", "awb", "s"),
    ...join(tenant, "identities", "identity", "who"),
    ...join(tenant, "actions", "conversationId", "a"),
    {
      $set: {
        brand: "$s.brandId",
        status: "$s.status",
        action: { $ifNull: ["$a.state", "NONE"] },
        restriction: {
          $switch: {
            branches: [
              {
                case: {
                  $or: [
                    "$who.suppressed",
                    "$s.optedOut",
                    eq("state", "OPTED_OUT"),
                  ],
                },
                then: "Suppressed",
              },
              {
                case: {
                  $and: [
                    eq("who.syncState", "none"),
                    eq("who.suppressed", false),
                    eq("s.optedOut", false),
                  ],
                },
                then: "Eligible",
              },
            ],
            default: "Hold",
          },
        },
      },
    },
    {
      $set: {
        exception: {
          $switch: {
            branches: [
              {
                case: { $in: ["$action", ["UNCERTAIN", "DISPATCHING"]] },
                then: "Reconciliation",
              },
              {
                case: { $in: ["$action", ["REJECTED", "REVIEW"]] },
                then: "Failed action",
              },
              { case: eq("restriction", "Hold"), then: "Eligibility unknown" },
              { case: eq("restriction", "Suppressed"), then: "Suppressed" },
              { case: { $in: ["$state", ["CLOSED", "VERIFIED"]] }, then: "" },
              { case: eq("intent", "no_reply"), then: "No response" },
              {
                case: {
                  $and: [
                    eq("intent", "address_update"),
                    eq("state", "COLLECTING"),
                  ],
                },
                then: "Check address or PIN",
              },
              {
                case: { $in: ["$owner", ["QUEUE", "HUMAN"]] },
                then: "Human review",
              },
            ],
            default: "",
          },
        },
      },
    },
    { $match: after },
  ];
}
export async function list(
  m: Models,
  tenant: string,
  actor: string,
  q: Query,
  id?: string,
) {
  // Only filters on joined documents require expansion before counting and paging.
  const pipeline = scope(tenant, q, id);
  const enrich =
    q.brand || q.status || q.action || q.restriction || q.exception
      ? []
      : pipeline.splice(2);
  const [r] = await m.conversations
    .aggregate<{ rows: Case[]; count: { total: number }[] }>([
      ...pipeline,
      {
        $facet: {
          count: [{ $count: "total" }],
          rows: [
            { $skip: (q.page - 1) * q.size },
            { $limit: q.size },
            ...enrich,
            {
              $project: {
                _id: 0,
                id: "$conversationId",
                awb: { $toUpper: { $substrCP: ["$awb", 8, 48] } },
                brand: 1,
                reason: 1,
                language: 1,
                status: 1,
                state: 1,
                owner: 1,
                mine: eq("operatorId", actor),
                action: 1,
                kind: { $ifNull: ["$a.kind", ""] },
                evidence: { $ifNull: ["$a.evidence", ""] },
                restriction: 1,
                exception: 1,
                payment: "$s.paymentMode",
                attempt: "$attemptNo",
                at: "$attemptedAt",
                updated: "$updatedAt",
                version: 1,
                revision: 1,
                intent: { $ifNull: ["$intent", ""] },
              },
            },
          ],
        },
      },
    ])
    .option({ maxTimeMS: 6000 });
  return {
    rows: r.rows,
    total: r.count[0]?.total ?? 0,
    page: q.page,
    size: q.size,
  };
}
export async function history(
  m: Models,
  tenant: string,
  conversationId: string,
  after: number,
) {
  const key = { tenant, conversationId, seq: { $gt: after } };
  const [log, msg] = await Promise.all([
    m.timeline
      .find(key, { _id: 0, seq: 1, kind: 1, at: 1 })
      .sort({ seq: 1 })
      .limit(41)
      .lean(),
    m.messages
      .find(key, { _id: 0, seq: 1, sender: 1, createdAt: 1 })
      .sort({ seq: 1 })
      .limit(41)
      .lean(),
  ]);
  const all = [
    ...log.map((x) => ({
      seq: Number(x.seq),
      kind: String(x.kind),
      at: String(new Date(String(x.at)).toISOString()),
    })),
    ...msg.map((x) => ({
      seq: Number(x.seq),
      kind: String(x.sender).toUpperCase() + "_MESSAGE",
      at: new Date(String(x.createdAt)).toISOString(),
    })),
  ].sort((a, b) => a.seq - b.seq);
  return { events: all.slice(0, 40), more: all.length > 40 };
}
